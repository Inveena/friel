package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.finos.cdm.author.function.LocalTypes;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Explanations for the source exporter's decisions on an already resolved workflow view. */
final class RuneExportIssues {
    private RuneExportIssues() {}

    static ObjectNode issue(String code, String owner, String title, String message, String guidance) {
        return object().put("code", code).put("occurrenceId", owner).put("title", title)
            .put("message", message).put("guidance", guidance);
    }

    static ObjectNode block(ObjectNode pack, String reason, JsonNode step, String title, String guidance) {
        pack.put("eligible", false).put("reason", reason);
        pack.withArray("issues").add(issue("SOURCE", step.path("occurrenceId").asText(), title, reason, guidance));
        return pack;
    }

    static ArrayNode explain(JsonNode view, JsonNode pack) {
        ArrayNode issues = JSON.createArrayNode();
        if (pack.path("eligible").asBoolean()) return issues;
        if (pack.path("issues").isArray()) issues.addAll((ArrayNode) pack.path("issues"));
        if (!view.path("validation").path("ready").asBoolean()) {
            Set<String> steps = new HashSet<>();
            view.path("steps").forEach(s -> steps.add(s.path("occurrenceId").asText()));
            for (JsonNode finding : view.path("validation").path("findings")) {
                String owner = finding.path("ownerId").asText();
                issues.add(issue(finding.path("code").asText(), steps.contains(owner) ? owner : "",
                    "Contract setup", finding.path("message").asText("A required part of the contract is incomplete."),
                    "Review the indicated rule, connection or overall result, then check the export again."));
            }
        }
        // Attribute only independently confirmed shapes. The original diagnostic is also returned.
        if ("EXPORT-TYPE-001".equals(pack.path("reasonCode").asText())) emptyRecords(view, issues);
        if (issues.isEmpty()) {
            issues.add(issue(pack.path("reasonCode").asText("SOURCE"), "", "Source export",
                pack.path("reason").asText("Friel could not prepare source for this definition."),
                "Review the indicated contract feature. If it is intentional and requires the workflow runtime, use the complete contract package."));
        }
        return causes(view,issues);
    }

    private static ArrayNode causes(JsonNode view,ArrayNode findings) {
        Map<String,JsonNode> steps=new LinkedHashMap<>();for(JsonNode step:view.path("steps"))steps.put(step.path("occurrenceId").asText(),step);
        Map<String,ObjectNode> result=new LinkedHashMap<>();
        for(JsonNode finding:findings){ObjectNode copy=finding.deepCopy();String owner=finding.path("occurrenceId").asText(),root=owner;
            if(finding.path("code").asText().equals("PLACEHOLDER-TYPE-001")){JsonNode step=steps.get(owner);if(step!=null)for(JsonNode source:step.path("reads")){JsonNode producer=steps.get(source.path("occurrenceId").asText());if(producer!=null&&producer.path("kind").asText().equals("placeholder")){root=producer.path("occurrenceId").asText();break;}}}
            copy.put("occurrenceId",root);String key=root+"/"+finding.path("code").asText()+"/"+finding.path("message").asText();ObjectNode existing=result.get(key);
            if(existing==null){existing=copy;existing.putArray("affectedOccurrences");result.put(key,existing);}
            if(!owner.isBlank())existing.withArray("affectedOccurrences").add(owner);
        }
        ArrayNode out=JSON.createArrayNode();result.values().forEach(out::add);return out;
    }

    private static void emptyRecords(JsonNode view, ArrayNode issues) {
        Map<String, Set<String>> outputs = new HashMap<>();
        for (JsonNode step : view.path("steps")) {
            if (!step.path("function").path("kind").asText().equals("definition")) continue;
            JsonNode rule = step.path("step").path("rune");
            Set<String> found = new HashSet<>();
            inspectPort(step, rule.path("output"), rule.path("localTypes"), Set.of(), found, issues);
            outputs.put(step.path("occurrenceId").asText(), found);
        }
        for (JsonNode step : view.path("steps")) {
            if (!step.path("function").path("kind").asText().equals("definition")) continue;
            JsonNode rule = step.path("step").path("rune");
            for (JsonNode port : rule.path("inputs")) {
                JsonNode read = step.path("reads").path(port.path("id").asText());
                Set<String> upstream = read.path("kind").asText().equals("output")
                    ? outputs.getOrDefault(read.path("occurrenceId").asText(), Set.of()) : Set.of();
                inspectPort(step, port, rule.path("localTypes"), upstream, new HashSet<>(), issues);
            }
        }
    }

    private static void inspectPort(JsonNode step, JsonNode port, JsonNode locals,
                                    Set<String> upstream, Set<String> found, ArrayNode issues) {
        String type = port.path("type").asText();
        if (ProvisionalRuneGenerator.safeClosure(type, locals)) return;
        inspectType(type, port.path("name").asText("Value"), locals, step.path("occurrenceId").asText(),
            new HashSet<>(), upstream, found, issues);
    }

    private static void inspectType(String type, String path, JsonNode locals, String owner,
                                    Set<String> visited, Set<String> upstream, Set<String> found, ArrayNode issues) {
        if (!visited.add(type) || LocalTypes.BUILTINS.contains(type)) return;
        JsonNode declared = LocalTypes.declaration(locals, type);
        if (declared == null) return;
        switch (declared.path("kind").asText()) {
            case "typeAlias" -> inspectType(declared.path("type").asText(), path, locals, owner, visited, upstream, found, issues);
            case "choice" -> {
                for (JsonNode alternative : declared.path("alternatives"))
                    inspectType(alternative.path("type").asText(), path, locals, owner, visited, upstream, found, issues);
            }
            case "record" -> {
                JsonNode fields = declared.path("fields");
                List<String> names = new ArrayList<>();
                boolean allOptional = true;
                for (JsonNode field : fields) {
                    names.add(field.path("name").asText());
                    if (field.path("min").asInt() > 0) allOptional = false;
                }
                if (allOptional && found.add(type) && !upstream.contains(type)) {
                    String detail = names.size() == 2 ? names.get(0) + " and " + names.get(1) + " are both optional."
                        : names.isEmpty() ? "This record has no fields."
                        : "Every field in this record is optional (" + String.join(", ", names) + ").";
                    issues.add(issue("EMPTY_RECORD", owner, path, detail +
                        " Rune-only export could lose the difference between a blank record and a missing record.",
                        "If every result has an outcome, add a required status field and set it on every branch. Update the receiving step to accept it, then recheck export. If a blank record is valid, keep the current definition and use the complete contract package."));
                }
                for (JsonNode field : fields)
                    inspectType(field.path("type").asText(), path + " → " + field.path("name").asText(),
                        locals, owner, visited, upstream, found, issues);
            }
        }
    }
}
