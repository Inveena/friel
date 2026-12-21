package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.rosetta.model.lib.expression.CardinalityOperator;
import com.rosetta.model.lib.expression.ExpressionOperators;
import com.rosetta.model.lib.mapper.MapperS;
import org.finos.cdm.author.function.LocalDefinitions;
import org.finos.cdm.author.function.LocalTypes;
import org.finos.cdm.author.function.NativeConnectionValues;
import org.finos.cdm.author.function.NativeConnectionValues.Contract;
import org.finos.cdm.author.function.NativeConnectionValues.Value;
import org.finos.cdm.author.function.RuneFunctions.Failure;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Projects saved input requirements for test preparation. It never evaluates a payout or a postcondition. */
final class ContractTestInputRules {
    private static final Set<String> COMPARISONS = Set.of("eq", "ne", "lt", "le", "gt", "ge");
    private static final Set<String> LOGICAL = Set.of("and", "or", "not", "exists", "absent");
    private static final Set<String> ARITHMETIC = Set.of("add", "subtract", "multiply");
    private static final JsonNode UNKNOWN = JSON.nullNode(), ABSENT = JSON.getNodeFactory().missingNode();
    private static final String COMPUTED = "TEST-RUNTIME-INPUT";

    private record Fact(String inputId, List<String> path, JsonNode port, JsonNode locals) {
        Fact field(String id) {
            try {
                var member = NativeConnectionValues.field(new Contract(port, locals, inputId), JSON.createArrayNode().add(id));
                List<String> next = new ArrayList<>(path);
                next.add(id);
                return new Fact(inputId, List.copyOf(next), member.port(), locals);
            } catch (Failure unavailable) {
                return null;
            }
        }

        String label() { return port.path("name").asText("Input"); }

        JsonNode value(JsonNode inputs) {
            JsonNode value = inputs.path(inputId);
            for (String id : path) value = value.path("fields").path(id);
            return value;
        }
    }

    private record Gate(String id, String name, JsonNode expression, boolean functionCondition) { }
    private record Allowed(Fact fact, List<JsonNode> values) { }
    private record Bound(Fact fact, JsonNode port, JsonNode locals) { }
    private record Step(JsonNode node, List<Bound> inputs, List<Gate> gates) { }

    private final Map<String, JsonNode> nodes = new LinkedHashMap<>();
    private final Map<String, JsonNode> typed = new LinkedHashMap<>();
    private final Map<String, Fact> roots = new LinkedHashMap<>();
    private final List<Step> steps = new ArrayList<>();
    private final WorkflowChoices.Graph graph;

    ContractTestInputRules(JsonNode schema) {
        this(schema.path("executionDefinition"), schema.path("view"), schema.path("fields"));
    }

    ContractTestInputRules(JsonNode definition, JsonNode view, JsonNode inputs) {
        for (JsonNode input : inputs) {
            String id = input.path("id").asText();
            roots.put(id, new Fact(id, List.of(), input.path("contract"), input.path("localTypes")));
        }
        for (JsonNode node : definition.path("steps")) nodes.put(id(node), node);
        graph = WorkflowChoices.routed(definition) ? new WorkflowChoices.Graph(definition) : null;
        for (JsonNode node : view.path("steps")) typed.put(id(node), node);
        for (JsonNode order : definition.path("sequence")) {
            JsonNode node = nodes.get(order.asText()), row = typed.get(order.asText());
            if (node == null || row == null) continue;
            String kind = node.path("kind").asText();
            if (WorkflowChoices.isChoice(node)) {
                steps.add(new Step(node, List.of(), List.of()));
                continue;
            }
            if (!Set.of("function", "observation").contains(kind)) continue;
            JsonNode rule = kind.equals("function") ? row.path("step").path("rune") : node.path("observation");
            List<Bound> bound = new ArrayList<>();
            List<Gate> gates = new ArrayList<>();
            for (JsonNode port : rule.path("inputs")) {
                Fact fact = origin(node.path("reads").path(port.path("id").asText()), 0);
                if (fact != null) {
                    bound.add(new Bound(fact, port, rule.path("localTypes")));
                    recordGates(node, fact, port, rule.path("localTypes"), gates, 0);
                }
            }
            Map<String, JsonNode> aliases = new LinkedHashMap<>();
            for (JsonNode alias : rule.path("aliases")) aliases.put(alias.path("id").asText(), alias.path("expression"));
            for (JsonNode check : rule.path("conditions")) gates.add(new Gate(check.path("id").asText(), check.path("name").asText(),
                    bind(check.path("expression"), node, aliases, 0, new int[]{256}), kind.equals("function")));
            steps.add(new Step(node, bound, gates));
        }
    }

    private static String id(JsonNode node) { return node.path("occurrenceId").asText(); }

    private Fact origin(JsonNode source, int depth) {
        if (depth >= 24) return null;
        Fact from;
        if (source.path("kind").asText().equals("input")) {
            from = roots.get(source.path("inputId").asText());
        } else if (source.path("kind").asText().equals("output")) {
            JsonNode node = nodes.get(source.path("occurrenceId").asText());
            if (node == null) return null;
            if ("function".equals(node.path("kind").asText())) return copied(node, source, depth);
            if (!node.path("kind").asText().equals("observation")) return null;
            JsonNode observation = node.path("observation");
            if (!observation.path("output").path("id").equals(source.path("outputPortId"))) return null;
            from = origin(node.path("reads").path(observation.path("inputId").asText()), depth + 1);
        } else return null;
        for (JsonNode field : source.path("fieldPath")) if (from != null) from = from.field(field.asText());
        return from;
    }

    // A recording function may copy an input into a field of its result. Follow only
    // unmodified references on an unconditional route, by saved occurrence, port and field IDs.
    private Fact copied(JsonNode node, JsonNode source, int depth) {
        if (graph != null && !WorkflowChoices.Graph.path(graph, node).isEmpty()) return null;
        JsonNode row = typed.get(id(node));
        if (row == null) return null;
        JsonNode rule = row.path("step").path("rune");
        JsonNode out = rule.path("output");
        JsonNode key = source.path("outputPortId");
        if (!key.isTextual() || !key.equals(out.path("id")) || !key.equals(rule.at("/set/target"))
                || !rule.path("additions").isEmpty() || !"1".equals(out.path("max").asText())) return null;
        JsonNode expression = rule.at("/set/expression");
        var path = source.path("fieldPath").elements();
        while ("construct".equals(expression.path("kind").asText())) {
            if (!path.hasNext()) return null;
            JsonNode field = path.next(), selected = null;
            for (JsonNode entry : expression.path("fields")) {
                if (field.equals(entry.path("fieldId"))) {
                    if (selected != null) return null;
                    selected = entry.path("expression");
                }
            }
            if (selected == null) return null;
            expression = selected;
        }
        if (!"reference".equals(expression.path("kind").asText())) return null;
        Fact fact = origin(node.path("reads").path(expression.path("inputId").asText()), depth + 1);
        while (fact != null && path.hasNext()) fact = fact.field(path.next().asText());
        return fact;
    }

    private void recordGates(JsonNode node, Fact fact, JsonNode port, JsonNode locals, List<Gate> gates, int depth) {
        if (depth > 16 || !port.path("max").asText("1").equals("1")) return;
        JsonNode type = ContractTestSchema.declaration(port, locals);
        if (!type.path("kind").asText().equals("record")) return;
        for (JsonNode check : type.path("conditions")) {
            JsonNode expression = bind(check.path("expression"), node, Map.of("self", reference(fact)), 0, new int[]{256});
            ObjectNode guarded = object().put("kind", "or");
            guarded.putObject("left").put("kind", "absent").set("value", reference(fact));
            guarded.set("right", expression);
            gates.add(new Gate(check.path("id").asText(), check.path("name").asText(), guarded, false));
        }
        for (JsonNode field : type.path("fields")) {
            Fact child = fact.field(field.path("id").asText());
            if (child != null) recordGates(node, child, field, locals, gates, depth + 1);
        }
    }

    private JsonNode bind(JsonNode expression, JsonNode node, Map<String, JsonNode> aliases, int depth, int[] remaining) {
        if (expression == null || depth > 24 || --remaining[0] < 0) return unresolved("bounded check");
        String kind = expression.path("kind").asText();
        ObjectNode result = object().put("kind", kind);
        switch (kind) {
            case "reference" -> {
                JsonNode source = node.path("reads").path(expression.path("inputId").asText());
                Fact fact = origin(source, 0);
                if (fact != null) return reference(fact);
                JsonNode producer = nodes.get(source.path("occurrenceId").asText());
                return unresolved(producer == null ? "value from execution" : producer.path("name").asText());
            }
            case "alias" -> {
                return bind(aliases.get(expression.path("aliasId").asText()), node, aliases, depth + 1, remaining);
            }
            case "self" -> { return aliases.getOrDefault("self", unresolved("record from execution")); }
            case "field" -> {
                JsonNode parent = bind(expression.path("value"), node, aliases, depth + 1, remaining);
                Fact fact = fact(parent);
                if (fact != null) {
                    Fact member = fact.field(expression.path("fieldId").asText());
                    if (member != null) return reference(member);
                }
                return parent.path("kind").asText().equals("runtime") ? parent : unresolved("field from execution");
            }
            case "member" -> {
                result.put("kind", "literal").put("type", expression.path("enumId").asText());
                result.putObject("value").put("enumId", expression.path("enumId").asText())
                        .put("memberId", expression.path("memberId").asText());
            }
            case "empty" -> { return object().put("kind", "empty"); }
            case "if" -> {
                ArrayNode rules = result.putArray("rules");
                for (JsonNode branch : expression.path("rules")) {
                    ObjectNode entry = rules.addObject();
                    entry.set("when", bind(branch.path("when"), node, aliases, depth + 1, remaining));
                    entry.set("then", bind(branch.path("then"), node, aliases, depth + 1, remaining));
                }
                result.set("otherwise", bind(expression.path("otherwise"), node, aliases, depth + 1, remaining));
            }
            default -> {
                if (LocalTypes.BUILTINS.contains(kind)) {
                    result.put("kind", "literal").put("type", kind).set("value", expression.path("value"));
                } else if (Set.of("not", "absent", "exists").contains(kind)) {
                    result.set("value", bind(expression.path("value"), node, aliases, depth + 1, remaining));
                } else if (COMPARISONS.contains(kind) || LOGICAL.contains(kind) || ARITHMETIC.contains(kind)) {
                    result.set("left", bind(expression.path("left"), node, aliases, depth + 1, remaining));
                    result.set("right", bind(expression.path("right"), node, aliases, depth + 1, remaining));
                } else return unresolved(kind.isBlank() ? "value from execution" : kind);
            }
        }
        return result;
    }

    private static ObjectNode unresolved(String name) {
        return object().put("kind", "runtime").put("name", name);
    }

    private static ObjectNode reference(Fact fact) {
        ObjectNode ref = object().put("kind", "fact").put("inputId", fact.inputId()).put("name", fact.label());
        fact.path().forEach(ref.putArray("fieldPath")::add);
        return ref;
    }

    private Fact fact(JsonNode reference) {
        if (!reference.path("kind").asText().equals("fact")) return null;
        Fact fact = roots.get(reference.path("inputId").asText());
        for (JsonNode field : reference.path("fieldPath")) if (fact != null) fact = fact.field(field.asText());
        return fact;
    }

    // Only an unconditional, exhaustive disjunction on the same required input
    // proves an admission domain. Keep the original runtime guard in all cases.
    void choices(ArrayNode fields) {
        Map<Fact,List<JsonNode>> domains=new LinkedHashMap<>();
        for (var step:steps) {
            if (!"function".equals(step.node.path("kind").asText()) ||
                (graph!=null && !WorkflowChoices.Graph.path(graph,step.node).isEmpty()))continue;
            for(var gate:step.gates) {
                if(!gate.functionCondition)continue;
                var restriction=allowed(gate.expression);
                if(restriction==null)continue;
                var leaf=restriction.fact;
                Fact cursor=roots.get(leaf.inputId);
                for(String id:leaf.path) {
                    if(!required(cursor)){cursor=null;break;}
                    cursor=cursor.field(id);
                }
                if(!required(cursor)||!"string".equals(leaf.port.path("type").asText()))continue;
                domains.computeIfAbsent(leaf,k->new ArrayList<>(restriction.values)).retainAll(restriction.values);
            }
        }
        for(var field:fields)for(var entry:domains.entrySet()){
            Fact fact=entry.getKey();
            if(!field.path("id").asText().equals(fact.inputId)||field.path("branchInput").asBoolean())continue;
            var key=String.join("/",fact.path);
            ((ObjectNode)field).withObject("controls").withObject("closedValues").set(key,JSON.valueToTree(entry.getValue()));
        }
    }
    private static boolean required(Fact fact){
        return fact!=null&&fact.port.path("min").asInt(1)==1&&"1".equals(fact.port.path("max").asText("1"));
    }

    private Allowed allowed(JsonNode expression) {
        JsonNode left = expression.path("left"), right = expression.path("right");
        if (expression.path("kind").asText().equals("or")) {
            Allowed first = allowed(left), second = allowed(right);
            if (first == null || second == null || !first.fact().equals(second.fact())) return null;
            List<JsonNode> values = new ArrayList<>(first.values());
            for (JsonNode value : second.values()) if (!values.contains(value)) values.add(value);
            return new Allowed(first.fact(), values);
        }
        if (!expression.path("kind").asText().equals("eq")) return null;
        if (left.path("kind").asText().equals("literal")) { JsonNode tmp = left; left = right; right = tmp; }
        Fact fact = fact(left);
        return fact != null && right.path("kind").asText().equals("literal") && right.path("value").isTextual()
                && right.path("type").asText().equals("string") ? new Allowed(fact, List.of(right.path("value"))) : null;
    }

    /** Explain the exact saved condition named by the runner without trying other branches. */
    ObjectNode failedCondition(JsonNode inputs, String occurrence, String condition) {
        if (condition.isBlank()) return null;
        for (Step step : steps) {
            if (!id(step.node()).equals(occurrence)) continue;
            for (Gate gate : step.gates()) {
                if (!gate.id().equals(condition)) continue;
                ObjectNode issue = object().put("occurrenceId", occurrence);
                Allowed allowed = allowed(gate.expression());
                if (allowed == null) {
                    if (explainComparison(issue, gate.expression(), inputs)) return issue;
                    return issue.put("message", "“" + step.node().path("name").asText() + "” stopped because the check “"
                            + gate.name() + "” failed.");
                }
                Fact fact = allowed.fact();
                JsonNode supplied = fact.value(inputs);
                if (!supplied.isTextual() || allowed.values().contains(supplied)) continue;
                issue.put("inputId", fact.inputId()).set("fieldPath", JSON.valueToTree(fact.path()));
                String accepted = String.join(", ", allowed.values().stream()
                        .map(value -> BatchResultIssues.quoted(value.asText(), 80)).toList());
                return issue.put("message", fact.label() + " was " + BatchResultIssues.quoted(supplied.asText(), 80)
                        + ". The saved rule accepts " + accepted + ".");
            }
        }
        return null;
    }

    private boolean explainComparison(ObjectNode issue, JsonNode comparison, JsonNode inputs) {
        String relation = switch (comparison.path("kind").asText()) {
            case "eq" -> "to equal";
            case "ne" -> "to differ from";
            case "lt" -> "to be less than";
            case "le" -> "to be at most";
            case "gt" -> "to be greater than";
            case "ge" -> "to be at least";
            default -> "";
        };
        JsonNode left = comparison.path("left"), right = comparison.path("right");
        Fact supplied = fact(left), reference = fact(right);
        if (relation.isBlank() || supplied == null || !(reference != null || right.path("kind").asText().equals("literal"))
                || !evaluate(comparison, inputs).equals(bool(false))) return false;
        JsonNode actual = supplied.value(inputs), required = reference == null ? right.path("value") : reference.value(inputs);
        if (!actual.isValueNode() || actual.isNull() || !required.isValueNode() || required.isNull()) return false;
        String actualText = BatchResultIssues.display(actual, supplied.port());
        String requiredText = BatchResultIssues.display(required, reference == null ? supplied.port() : reference.port());
        if (reference != null) requiredText = reference.label() + " (" + requiredText + ")";
        issue.put("message", supplied.label() + " was " + actualText + ". The saved rule requires it "
                + relation + " " + requiredText + ".");
        issue.put("inputId", supplied.inputId()).set("fieldPath", JSON.valueToTree(supplied.path()));
        return true;
    }

    /** A definite violation before the intended rejecting step, or before a successful result. */
    String problem(JsonNode inputs, String rejectionStep, boolean needsRule) {
        WorkflowChoices.Run routing = graph == null ? null : new WorkflowChoices.Run(graph, source -> {
            Fact fact = routeFact(source);
            JsonNode value = fact.value(inputs);
            return new Value(!value.isMissingNode(), value);
        }, source -> {
            Fact fact = routeFact(source);
            return new Contract(fact.port(), fact.locals(), fact.inputId());
        });
        for (Step step : steps) {
            if (routing != null && !routing.active(step.node())) continue;
            if (id(step.node()).equals(rejectionStep)) return "";
            if (routing != null && WorkflowChoices.isChoice(step.node())) {
                var selected = routing.select(step.node());
                if (selected.alternative() == null && !selected.code().equals(COMPUTED)) return selected.message();
                if (selected.alternative() != null) {
                    if (selected.alternative().has("question") && !needsRule) return selected.alternative().path("question").asText();
                    Fact result = origin(selected.alternative().path("result"), 0);
                    if (result != null && WorkflowChoices.output(step.node()).min() > 0 && result.value(inputs).isMissingNode())
                        return "Supply " + result.label() + " for " + selected.alternative().path("name").asText() + ".";
                }
            }
            for (Bound bound : step.inputs()) {
                JsonNode value = bound.fact().value(inputs);
                String issue = boundProblem(value, bound.port(), bound.locals(), bound.fact().label(), 0);
                if (!issue.isEmpty()) return issue + " Check the inputs for " + step.node().path("name").asText() + ".";
            }
            for (Gate gate : step.gates()) {
                JsonNode result = evaluate(gate.expression(), inputs);
                if (result.isBoolean() && !result.asBoolean()) {
                    Allowed allowed = allowed(gate.expression());
                    if (allowed != null) return allowed.fact().label() + " must use an exact saved value. Choose "
                            + String.join(", ", allowed.values().stream().map(value -> "“" + value.asText() + "”").toList()) + ".";
                    return step.node().path("name").asText() + " requires the check “" + gate.name() + "” to pass. Review the proposed inputs.";
                }
            }
        }
        return "";
    }

    private static String boundProblem(JsonNode value, JsonNode port, JsonNode locals, String label, int depth) {
        if (depth > 16) return "";
        Contract type = new Contract(port, locals, "");
        if (value.isMissingNode()) return type.min() > 0 ? "Supply " + label + "." : "";
        if (type.many() && value.isArray()) {
            if (value.size() < type.min()) return label + " must have at least " + type.min() + " items.";
            if (type.max() >= 0 && value.size() > type.max()) return label + " must have at most " + type.max() + " items.";
            ObjectNode item = port.deepCopy();
            item.put("min", 1).put("max", 1);
            for (JsonNode entry : value) {
                String issue = boundProblem(entry, item, locals, label, depth + 1);
                if (!issue.isEmpty()) return issue;
            }
            return "";
        }
        String base = type.type();
        if (base.equals("string") || Set.of("number", "int").contains(base)) {
            List<JsonNode> bounds = new ArrayList<>(LocalTypes.rules(port.path("type").asText(), locals));
            bounds.add(port.path("constraints"));
            for (JsonNode limit : bounds) {
                if (limit.isEmpty()) continue;
                if (base.equals("string") && value.isTextual()) {
                    int length = value.textValue().length();
                    if (length < limit.path("minLength").asInt(0) || length > limit.path("maxLength").asInt(Integer.MAX_VALUE))
                        return label + " must meet its saved text length limits.";
                } else if (Set.of("number", "int").contains(base)) {
                    BigDecimal number = decimal(value);
                    if (limit.has("min") && number.compareTo(decimal(limit.path("min"))) < 0)
                        return label + " must be at least " + limit.path("min").asText() + ".";
                    if (limit.has("max") && number.compareTo(decimal(limit.path("max"))) > 0)
                        return label + " must be at most " + limit.path("max").asText() + ".";
                }
            }
        }
        JsonNode record = ContractTestSchema.declaration(port, locals);
        if (value.path("fields").isObject()) for (JsonNode field : LocalTypes.fields(record)) {
            String issue = boundProblem(value.path("fields").path(field.path("id").asText()), field, locals,
                    field.path("name").asText(label), depth + 1);
            if (!issue.isEmpty()) return issue;
        }
        return "";
    }

    private Fact routeFact(JsonNode source) {
        Fact fact = origin(source, 0);
        if (fact == null) throw failure(COMPUTED, "A deciding value needs a calculation.");
        return fact;
    }

    private JsonNode evaluate(JsonNode expression, JsonNode inputs) {
        String kind = expression.path("kind").asText();
        return switch (kind) {
            case "fact" -> fact(expression).value(inputs);
            case "literal" -> expression.path("value");
            case "empty" -> ABSENT;
            case "exists", "absent", "not" -> unary(kind, evaluate(expression.path("value"), inputs));
            case "if" -> decision(expression, inputs);
            case "runtime" -> UNKNOWN;
            default -> {
                if (!COMPARISONS.contains(kind) && !LOGICAL.contains(kind) && !ARITHMETIC.contains(kind)) yield UNKNOWN;
                JsonNode left = evaluate(expression.path("left"), inputs), right = evaluate(expression.path("right"), inputs);
                if (kind.equals("and") || kind.equals("or")) yield logical(kind, left, right);
                if (left.isNull() || left.isMissingNode() || right.isNull() || right.isMissingNode()) yield UNKNOWN;
                String type = type(expression.path("left"));
                if (COMPARISONS.contains(kind)) yield comparison(kind, type, left, right);
                if (ARITHMETIC.contains(kind)) yield arithmetic(kind, left, right);
                yield UNKNOWN;
            }
        };
    }

    private JsonNode decision(JsonNode expression, JsonNode inputs) {
        for (JsonNode branch : expression.path("rules")) {
            JsonNode when = evaluate(branch.path("when"), inputs);
            if (!when.isBoolean()) return UNKNOWN;
            if (when.asBoolean()) return evaluate(branch.path("then"), inputs);
        }
        return evaluate(expression.path("otherwise"), inputs);
    }

    private static JsonNode unary(String kind, JsonNode value) {
        if (kind.equals("not")) return value.isBoolean() ? bool(!value.asBoolean()) : UNKNOWN;
        if (value.isNull()) return UNKNOWN;
        boolean present = value.isArray() ? !value.isEmpty() : !value.isMissingNode();
        return bool(kind.equals("exists") == present);
    }

    private static JsonNode logical(String kind, JsonNode left, JsonNode right) {
        boolean or = kind.equals("or");
        if (left.isBoolean() && left.asBoolean() == or || right.isBoolean() && right.asBoolean() == or) return bool(or);
        return left.isBoolean() && right.isBoolean() ? bool(!or) : UNKNOWN;
    }

    private String type(JsonNode expression) {
        Fact fact = fact(expression);
        if (fact != null) return LocalTypes.base(fact.port().path("type").asText(), fact.locals());
        if (ARITHMETIC.contains(expression.path("kind").asText())) return "number";
        if (COMPARISONS.contains(expression.path("kind").asText()) || LOGICAL.contains(expression.path("kind").asText())) return "boolean";
        return expression.path("type").asText();
    }

    private static JsonNode comparison(String kind, String type, JsonNode left, JsonNode right) {
        try {
            if (kind.equals("eq") || kind.equals("ne")) {
                boolean equal;
                if (Set.of("number", "int").contains(type)) equal = decimal(left).compareTo(decimal(right)) == 0;
                else if (LocalTypes.TEMPORAL.contains(type)) equal = LocalDefinitions.equal(left, right, type, JSON.createArrayNode());
                else if (left.isTextual() && right.isTextual() && type.equals("string") || left.isBoolean() && right.isBoolean()
                        || left.has("enumId") && right.has("enumId")) equal = left.equals(right);
                else return UNKNOWN;
                return bool(kind.equals("eq") == equal);
            }
            if (Set.of("number", "int").contains(type)) return order(kind, decimal(left), decimal(right));
            if (type.equals("date")) return order(kind, java.time.LocalDate.parse(left.asText()), java.time.LocalDate.parse(right.asText()));
            if (type.equals("zonedDateTime")) return order(kind, java.time.ZonedDateTime.parse(left.asText()), java.time.ZonedDateTime.parse(right.asText()));
        } catch (RuntimeException unreadable) {
            return UNKNOWN;
        }
        return UNKNOWN;
    }

    private static <T extends Comparable<? super T>> JsonNode order(String kind, T left, T right) {
        var a = MapperS.of(left);
        var b = MapperS.of(right);
        var all = CardinalityOperator.All;
        return bool(switch (kind) {
            case "lt" -> ExpressionOperators.lessThan(a, b, all).get();
            case "le" -> ExpressionOperators.lessThanEquals(a, b, all).get();
            case "gt" -> ExpressionOperators.greaterThan(a, b, all).get();
            default -> ExpressionOperators.greaterThanEquals(a, b, all).get();
        });
    }

    private static BigDecimal decimal(JsonNode value) { return new BigDecimal(value.asText().strip()); }

    private static JsonNode arithmetic(String kind, JsonNode left, JsonNode right) {
        try {
            BigDecimal a = decimal(left), b = decimal(right);
            BigDecimal value = switch (kind) {
                case "add" -> a.add(b);
                case "subtract" -> a.subtract(b);
                default -> a.multiply(b);
            };
            if (value.precision() <= 1_000 && Math.abs(value.scale()) <= 1_000)
                return JSON.getNodeFactory().textNode(value.toPlainString());
        } catch (NumberFormatException unreadable) {
            return UNKNOWN;
        }
        return UNKNOWN;
    }

    private static JsonNode bool(boolean value) { return JSON.getNodeFactory().booleanNode(value); }
}
