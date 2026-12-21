package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import org.finos.cdm.author.function.LocalTypes;
import java.math.BigDecimal;
import java.util.*;
import java.util.function.Predicate;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Whole-workflow evidence that a flat, required intermediate record has data on every successful path. */
final class ExportRecordProof {
    static final ExportRecordProof NONE = new ExportRecordProof(Map.of(), JSON.createArrayNode());
    private final Map<String,Set<String>> ports;
    final ArrayNode producers;

    private ExportRecordProof(Map<String,Set<String>> ports, ArrayNode producers) {
        this.ports = ports;
        this.producers = producers;
    }

    Set<String> ports(String occurrence) { return ports.getOrDefault(occurrence, Set.of()); }

    static JsonNode flatRecord(JsonNode rule, String type) {
        JsonNode record = LocalTypes.declaration(rule.path("localTypes"), type);
        if (record == null || !record.path("kind").asText().equals("record") || !record.path("conditions").isEmpty()
            || record.path("fields").isEmpty()) return null;
        for (JsonNode field : record.path("fields"))
            if (!LocalTypes.BUILTINS.contains(field.path("type").asText()) || !"1".equals(field.path("max").asText())) return null;
        return record;
    }

    private static boolean single(JsonNode port) {
        return port.path("min").asInt() == 1 && "1".equals(port.path("max").asText());
    }

    static ExportRecordProof inspect(JsonNode view) {
        JsonNode definition = view.path("definition");
        if (!view.path("validation").path("ready").asBoolean()) return NONE;
        Map<String,JsonNode> steps = new HashMap<>(), records = new HashMap<>();
        Map<String,Set<String>> ports = new HashMap<>();
        ArrayNode producers = JSON.createArrayNode();
        for (JsonNode s : view.path("steps")) steps.put(s.path("occurrenceId").asText(), s);
        for (JsonNode id : definition.path("sequence")) {
            JsonNode s = steps.get(id.asText());
            if (s == null || !s.path("function").path("kind").asText().equals("definition")) continue;
            JsonNode rule = s.path("step").path("rune"), out = rule.path("output");
            for (JsonNode p : rule.path("inputs")) {
                String type = p.path("type").asText();
                if (ProvisionalRuneGenerator.safeClosure(type, rule.path("localTypes"))) continue;
                JsonNode read = s.path("reads").path(p.path("id").asText());
                JsonNode record = flatRecord(rule, type);
                if (!single(p) || record == null || !read.path("kind").asText().equals("output") || !read.path("fieldPath").isEmpty()
                    || !record.equals(records.get(read.path("occurrenceId").asText()+"/"+read.path("outputPortId").asText()))) return NONE;
                ports.computeIfAbsent(id.asText(), k -> new HashSet<>()).add(p.path("id").asText());
            }
            String type = out.path("type").asText();
            if (ProvisionalRuneGenerator.safeClosure(type, rule.path("localTypes"))) continue;
            JsonNode record = flatRecord(rule, type);
            if (!single(out) || record == null || !rule.path("additions").isEmpty() || definition.path("finalOutput").path("occurrenceId").equals(id)
                || !new Presence(rule).proves(record)) return NONE;
            for (JsonNode fact : view.path("externalInputs"))
                if (fact.path("contract").path("type").asText().equals(type)) return NONE;
            records.put(id.asText()+"/"+out.path("id").asText(), record);
            ports.computeIfAbsent(id.asText(), k -> new HashSet<>()).add(out.path("id").asText());
            producers.addObject().put("occurrenceId", id.asText()).put("step",s.path("name").asText()).put("output",out.path("name").asText());
        }
        return producers.isEmpty() ? NONE : new ExportRecordProof(ports, producers);
    }

    /** A bounded truth table. Unknown outcomes cannot supply a witness for a populated field. */
    private static final class Presence {
        private static final Predicate<Set<String>> YES = row -> true, NO = row -> false;
        private final JsonNode rule;
        private final Set<String> atoms = new LinkedHashSet<>();
        private record Field(String key, JsonNode port) {}
        Presence(JsonNode rule) { this.rule = rule; }

        boolean proves(JsonNode record) {
            JsonNode value = rule.path("set").path("expression");
            if (!value.path("kind").asText().equals("construct") || !value.path("typeId").equals(record.path("id"))) return false;
            Predicate<Set<String>> admitted = YES, populated = NO;
            for (JsonNode condition : rule.path("conditions")) {
                var known = truth(condition.path("expression"));
                if (known != null) admitted = admitted.and(known);
            }
            for (JsonNode member : value.path("fields")) populated = populated.or(present(member.path("expression")));
            if (atoms.size() > 8) return false;
            List<String> keys = List.copyOf(atoms);
            boolean reachable = false;
            for (int mask = 0; mask < 1 << keys.size(); mask++) {
                Set<String> row = new HashSet<>();
                for (int bit = 0; bit < keys.size(); bit++) if ((mask & (1 << bit)) != 0) row.add(keys.get(bit));
                if (admitted.test(row)) {
                    reachable = true;
                    if (!populated.test(row)) return false;
                }
            }
            return reachable;
        }

        private Predicate<Set<String>> atom(String key) { atoms.add(key); return row -> row.contains(key); }

        private Field field(JsonNode expression) {
            String kind = expression.path("kind").asText();
            if (!kind.equals("field") && !kind.equals("reference")) return null;
            JsonNode root = kind.equals("field") ? expression.path("value") : expression;
            if (!root.path("kind").asText().equals("reference")) return null;
            for (JsonNode port : rule.path("inputs")) {
                if (!port.path("id").equals(root.path("inputId")) || !port.path("max").asText().equals("1")) continue;
                String id = port.path("id").asText();
                if (kind.equals("reference")) return new Field(id,port);
                if (!single(port)) return null;
                JsonNode record = LocalTypes.declaration(rule.path("localTypes"), port.path("type").asText());
                if (record != null) for (JsonNode f : record.path("fields"))
                    if (f.path("id").equals(expression.path("fieldId")) && f.path("max").asText().equals("1"))
                        return new Field(id+"/"+f.path("id").asText(), f);
            }
            return null;
        }

        private Predicate<Set<String>> exists(Field field) {
            return single(field.port) ? YES : atom("present/"+field.key);
        }

        private String number(JsonNode e) {
            if (!Set.of("number","int").contains(e.path("kind").asText())) return null;
            try { return new BigDecimal(e.path("value").asText()).stripTrailingZeros().toString(); }
            catch (NumberFormatException unsupported) { return null; }
        }

        private Predicate<Set<String>> equalNumber(JsonNode left, String target) {
            if (target == null) return null;
            String literal = number(left);
            if (literal != null) return literal.equals(target) ? YES : NO;
            Field f = field(left);
            if (f == null || !single(f.port) || !Set.of("int","number").contains(f.port.path("type").asText())) return null;
            return atom("equals/"+f.key+"/"+target);
        }

        private Predicate<Set<String>> truth(JsonNode e) {
            String kind = e.path("kind").asText();
            switch (kind) {
                case "boolean": return e.path("value").asBoolean() ? YES : NO;
                case "exists", "absent": {
                    Field f = field(e.path("value"));
                    if (f == null || !LocalTypes.BUILTINS.contains(f.port.path("type").asText())) return null;
                    var value = exists(f);
                    return kind.equals("exists") ? value : value.negate();
                }
                case "eq", "ne": {
                    var value = equalNumber(e.path("left"), number(e.path("right")));
                    if (value == null) value = equalNumber(e.path("right"), number(e.path("left")));
                    return value == null || kind.equals("eq") ? value : value.negate();
                }
                case "not": { var value = truth(e.path("value")); return value == null ? null : value.negate(); }
                case "and", "or": {
                    var left = truth(e.path("left")); var right = truth(e.path("right"));
                    if (left == null || right == null) return null;
                    return kind.equals("and") ? left.and(right) : left.or(right);
                }
                default: return null;
            }
        }

        private Predicate<Set<String>> present(JsonNode e) {
            switch (e.path("kind").asText()) {
                case "number", "int", "boolean", "date": return YES;
                case "string": return e.path("value").asText().isEmpty() ? NO : YES;
                case "field", "reference": {
                    Field f = field(e);
                    return f != null && LocalTypes.BUILTINS.contains(f.port.path("type").asText()) ? exists(f) : NO;
                }
                case "divide": {
                    var zero = equalNumber(e.path("right"), "0");
                    return zero == null ? NO : present(e.path("left")).and(zero.negate());
                }
                case "add", "subtract", "multiply": return present(e.path("left")).and(present(e.path("right")));
                case "if": {
                    var result = present(e.path("otherwise"));
                    JsonNode rules = e.path("rules");
                    for (int i = rules.size()-1; i >= 0; i--) {
                        var when = truth(rules.get(i).path("when")); var then = present(rules.get(i).path("then"));
                        result = when == null ? then.and(result) : when.and(then).or(when.negate().and(result));
                    }
                    return result;
                }
                default: return NO;
            }
        }
    }
}
