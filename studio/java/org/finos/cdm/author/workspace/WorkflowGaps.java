package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** A read-only explanation of the roots of authoring failures in an exact definition. */
public final class WorkflowGaps {
    private WorkflowGaps() {}

    public static ArrayNode assess(JsonNode definition, JsonNode validation, JsonNode design) {
        Map<String, JsonNode> steps = new LinkedHashMap<>();
        for (JsonNode step : definition.path("steps")) steps.put(step.path("occurrenceId").asText(), step);
        Map<String, Set<String>> consumers = new LinkedHashMap<>();
        for (var entry : steps.entrySet()) {
            for (JsonNode reference : references(entry.getValue())) {
                if (reference.path("kind").asText().equals("output"))
                    consumers.computeIfAbsent(reference.path("occurrenceId").asText(), ignored -> new LinkedHashSet<>()).add(entry.getKey());
            }
        }
        Map<String, ObjectNode> gaps = new LinkedHashMap<>();
        Set<String> unfinished = new HashSet<>();
        for (var entry : steps.entrySet()) {
            String id = entry.getKey();
            JsonNode step = entry.getValue(), note = design.path("components").path(id);
            if (!WorkflowPlaceholders.is(step)) continue;
            unfinished.add(id);
            String question = note.path("unresolvedRules").path(0).asText();
            JsonNode port = step.path("placeholder").path("output");
            String name = step.path("name").asText("This calculation");
            String result = port.path("name").asText("its result");
            ObjectNode gap = gap("IMPLEMENTATION_REQUIRED", id, name + " is unfinished",
                "This step needs a working calculation that returns " + result + ".",
                "Review the stated rule and finish this calculation.", "repair");
            if (!question.isBlank()) {
                gap.put("code", "RULE_REQUIRED").put("message", question).put("action", "answer")
                    .put("guidance", "Review the wording that governs this rule.");
            }
            if (note.path("sourceReferences").isArray()) gap.set("sourceReferences", note.path("sourceReferences").deepCopy());
            gaps.put(id, gap);
        }
        for (JsonNode finding : validation.path("findings")) {
            String owner = finding.path("ownerId").asText(), code = finding.path("code").asText();
            if (code.startsWith("PLACEHOLDER-") && unfinished.contains(owner)) continue;
            if (code.equals("FINAL-001") && pointsToPlaceholder(definition.path("finalOutput"), steps)) continue;
            if (Set.of("PLACEHOLDER-TYPE-001", "SOURCE-PENDING").contains(code)) {
                var producers = references(steps.get(owner)).stream()
                    .filter(reference -> pointsToPlaceholder(reference, steps))
                    .map(reference -> reference.path("occurrenceId").asText()).distinct().toList();
                if (producers.size() == 1) continue;
            }
            String message = finding.path("message").asText("Review this part of the contract.");
            String occurrence = steps.containsKey(owner) ? owner : "";
            String action = code.equals("FINAL-001") ? "output" : code.equals("RULE-NEEDED") ? "answer" : "inspect";
            String title = switch (action) {
                case "output" -> "Overall result needs attention";
                case "answer" -> "A rule needs your input";
                default -> "Contract setup";
            };
            ObjectNode gap = gap(code, occurrence, title, message, "", action);
            for (String field : List.of("alternativeId", "sourceReferences")) {
                if (finding.has(field)) gap.set(field, finding.path(field).deepCopy());
            }
            gaps.putIfAbsent(owner + "/" + code + "/" + gap.path("alternativeId").asText() + "/" + message, gap);
        }
        ArrayNode result = JSON.createArrayNode();
        for (ObjectNode gap : gaps.values()) {
            String occurrence = gap.path("occurrenceId").asText();
            ArrayNode affected = gap.putArray("affectedOccurrences");
            if (!occurrence.isBlank()) {
                Set<String> visited = new LinkedHashSet<>();
                Deque<String> pending = new ArrayDeque<>();
                pending.add(occurrence);
                while (!pending.isEmpty()) {
                    String id = pending.removeFirst();
                    if (visited.add(id)) pending.addAll(consumers.getOrDefault(id, Set.of()));
                }
                visited.forEach(affected::add);
                gap.put("affectsFinalResult", visited.contains(definition.path("finalOutput").path("occurrenceId").asText()));
            }
            result.add(gap);
        }
        return result;
    }

    private static boolean pointsToPlaceholder(JsonNode reference, Map<String, JsonNode> steps) {
        JsonNode producer = steps.get(reference.path("occurrenceId").asText());
        return producer != null && reference.path("kind").asText().equals("output")
            && WorkflowPlaceholders.is(producer)
            && producer.path("placeholder").path("output").path("id").equals(reference.path("outputPortId"))
            && reference.path("fieldPath").isArray() && reference.path("fieldPath").isEmpty();
    }

    private static List<JsonNode> references(JsonNode step) {
        if (step == null) return List.of();
        List<JsonNode> references = new ArrayList<>();
        step.path("reads").forEach(references::add);
        for (String key : List.of("condition", "collection")) references.add(step.path(key));
        for (JsonNode alternative : step.path("choice").path("alternatives")) {
            references.add(alternative.path("result"));
            for (JsonNode test : alternative.path("when")) references.add(test.path("source"));
        }
        return references;
    }

    private static ObjectNode gap(String code, String owner, String title, String message, String guidance, String action) {
        return object().put("code", code).put("occurrenceId", owner).put("title", title)
            .put("message", message).put("guidance", guidance).put("action", action);
    }
}
