package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.finos.cdm.author.function.LocalDefinitions;
import org.finos.cdm.author.function.LocalTypes;

import java.util.Set;

import static org.finos.cdm.author.persistence.NativeCompositionRecords.JSON;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.object;

/** Readable issues backed by a saved expectation and the checked execution report. */
final class BatchResultIssues {
    private static final Set<String> INCOMPLETE = Set.of("FAILED", "REJECTED", "INTERRUPTED", "UNAVAILABLE", "CANCELLED");
    private static final Set<String> TEMPORARY = Set.of("BATCH-RUN-TIMEOUT", "BATCH-RUN-BUSY", "DEADLINE-001",
            "BUSY-001", "NATIVE-TIMEOUT");

    private BatchResultIssues() { }

    static boolean needsExplanation(JsonNode row) {
        return Set.of("DIFFERENT", "NEEDS_REVIEW", "ERROR").contains(row.path("status").asText());
    }

    static JsonNode stoppedStep(JsonNode report) {
        for (JsonNode step : report.path("components"))
            if (INCOMPLETE.contains(step.path("status").asText()) || ContractTests.ruleRejected(step)) return step;
        return JSON.getNodeFactory().missingNode();
    }

    static ObjectNode summarize(JsonNode row, JsonNode plan, JsonNode report, JsonNode stoppedStep) {
        if (!needsExplanation(row)) return null;
        JsonNode expectation = plan.path("expectation");
        String code = stoppedStep.path("outcome").path("code").asText(row.path("code").asText()),
                status = row.path("status").asText(), runStatus = row.path("runStatus").asText();
        if (runStatus.equals("INTERRUPTED") || TEMPORARY.contains(code)) {
            return atStep(stoppedStep, row.path("retryable").asBoolean()
                    ? "The run was interrupted before it returned a result. Retry unfinished checks."
                    : "The run was interrupted before it returned a result.");
        }
        if (code.equals("RULE-NEEDED")) {
            return atStep(stoppedStep, "A rule needs clarification. " + stoppingMessage(stoppedStep, row));
        }
        if (runStatus.equals("COMPLETED") && !expectation.isObject()) {
            return issue("This test ran without an expected outcome. Review the actual result.");
        }
        if (runStatus.equals("REJECTED") || ContractTests.ruleRejected(stoppedStep)) {
            ObjectNode rejection = rejection(report, stoppedStep, row);
            if (expectation.path("kind").asText().equals("rejection")) {
                String step = stepName(report, expectation.path("occurrenceId").asText());
                if (!step.isBlank()) rejection.put("message", limited("Expected a rejection at “" + step + "”. "
                        + rejection.path("message").asText(), 450));
            }
            return rejection;
        }
        if (!runStatus.equals("COMPLETED")) {
            return atStep(stoppedStep, stoppedStep.isMissingNode() ? stoppingMessage(stoppedStep, row)
                    : "“" + stoppedStep.path("name").asText("A step") + "” stopped. " + stoppingMessage(stoppedStep, row));
        }
        if (expectation.path("kind").asText().equals("rejection")) {
            String step = stepName(report, expectation.path("occurrenceId").asText());
            return issue("Expected the contract to reject this case" + (step.isBlank() ? "" : " at “" + step + "”")
                    + ". The contract completed.");
        }
        for (JsonNode field : report.path("comparison").path("wording")) {
            String verdict = field.path("verdict").asText();
            boolean relevant = status.equals("DIFFERENT") ? verdict.equals("DIFFERENT")
                    : Set.of("UNCERTAIN", "UNAVAILABLE").contains(verdict);
            if (!relevant) continue;
            String label = field.path("label").asText("The result");
            String message = verdict.equals("DIFFERENT")
                    ? label + " has a different meaning. " + field.path("reason").asText()
                    : label + " needs review. " + field.path("reason").asText();
            return issue(message).set("fieldPath", field.path("path"));
        }
        if (!status.equals("DIFFERENT")) return issue("Review whether the actual result meets the expected outcome.");
        JsonNode actual = report.path("wholeOutput"), schema = report.path("testSchema");
        if (!actual.path("present").isBoolean() || !expectation.path("present").isBoolean())
            return issue("The actual result differs from the expected outcome.");
        if (actual.path("present").asBoolean() != expectation.path("present").asBoolean())
            return issue(expectation.path("present").asBoolean() ? "The test expected a value. The contract returned no value."
                    : "The test expected no value. The contract returned a value.");
        ObjectNode difference = difference(expectation.path("actual"), actual.path("actual"),
                schema.path("finalContract"), schema.path("finalLocalTypes"), "", JSON.createArrayNode(), 0, new int[]{16_384});
        return difference == null ? issue("The actual result differs from the expected outcome.") : difference;
    }

    private static ObjectNode rejection(JsonNode report, JsonNode step, JsonNode row) {
        String id = step.path("occurrenceId").asText(), condition = step.path("outcome").path("ownerId").asText();
        JsonNode schema = report.path("testSchema");
        if (!id.isBlank() && !condition.isBlank() && schema.isObject()) {
            ObjectNode specific = new ContractTestInputRules(schema).failedCondition(report.path("inputs"), id, condition);
            if (specific != null) {
                specific.put("message", limited(specific.path("message").asText(), 450));
                return specific;
            }
        }
        String message = stoppingMessage(step, row);
        if (step.path("outcome").path("message").isTextual())
            return atStep(step, "“" + step.path("name").asText("The calculation") + "” rejected the inputs. " + message);
        return atStep(step, step.path("name").isTextual()
                ? "“" + step.path("name").asText() + "” rejected the inputs."
                : "A rule rejected the inputs before the contract could return the expected outcome.");
    }

    private static ObjectNode difference(JsonNode expected, JsonNode actual, JsonNode port, JsonNode locals,
                                         String parent, ArrayNode path, int depth, int[] remaining) {
        if (depth > 24 || --remaining[0] < 0 || expected.equals(actual)) return null;
        String field = port.path("name").asText("Result"), label = parent.isBlank() ? field : parent;
        if (expected.isMissingNode() || actual.isMissingNode()) return outcome(label, expected, actual, port, path);
        if (expected.isArray() || actual.isArray()) {
            if (!expected.isArray() || !actual.isArray() || expected.size() != actual.size())
                return outcome(label, expected, actual, port, path);
            for (int i = 0; i < actual.size() && remaining[0] > 0; i++) {
                ObjectNode change = difference(expected.path(i), actual.path(i), port, locals,
                        label + " item " + (i + 1), path.deepCopy().add(i), depth + 1, remaining);
                if (change != null) return change;
            }
            return null;
        }
        String type = port.path("type").asText();
        JsonNode declaration = ContractTestSchema.declaration(port, locals);
        if (Set.of("record", "choice").contains(declaration.path("kind").asText())) {
            for (JsonNode member : LocalTypes.fields(declaration)) {
                String id = member.path("id").asText(), name = member.path("name").asText("Result field");
                ObjectNode change = difference(expected.path("fields").path(id), actual.path("fields").path(id), member,
                        locals, parent.isBlank() ? name : label + " › " + name, path.deepCopy().add(id), depth + 1, remaining);
                if (change != null) return change;
            }
            return null;
        }
        return LocalDefinitions.equal(actual, expected, type, locals) ? null : outcome(label, expected, actual, port, path);
    }

    private static ObjectNode outcome(String label, JsonNode expected, JsonNode actual, JsonNode port, ArrayNode path) {
        return issue(label + " differs. Expected " + display(expected, port)
                + ". The contract returned " + display(actual, port) + ".").set("fieldPath", path);
    }

    static String display(JsonNode value, JsonNode port) {
        if (value.isMissingNode()) return "no value";
        if (value.isArray()) return value.size() + (value.size() == 1 ? " item" : " items");
        if (value.isBoolean()) return value.asBoolean() ? "Yes" : "No";
        String type = port.path("type").asText(), unit = port.path("unit").asText();
        if (value.isNumber() || value.isTextual() && Set.of("number", "int", "integer").contains(type)) {
            String shown = limited(value.asText(), 90);
            return unit.isBlank() ? shown : shown + " " + limited(unit, 35);
        }
        if (value.isTextual()) return quoted(value.asText(), 90);
        return "a structured value";
    }

    private static String stepName(JsonNode report, String occurrence) {
        if (!occurrence.isBlank()) for (JsonNode step : report.path("definition").path("steps"))
            if (step.path("occurrenceId").asText().equals(occurrence)) return limited(step.path("name").asText(), 120);
        return "";
    }

    private static String stoppingMessage(JsonNode step, JsonNode row) {
        String message = step.path("outcome").path("message").asText(step.path("message").asText(row.path("message").asText()));
        message = message.strip().replaceFirst("(?s)[:\\s]+$", "");
        if (message.isBlank()) return "Friel could not complete this test.";
        return message.endsWith(".") || message.endsWith("?") || message.endsWith("!") ? message : message + ".";
    }

    private static ObjectNode atStep(JsonNode step, String text) {
        ObjectNode issue = issue(text);
        if (step.path("occurrenceId").isTextual()) issue.set("occurrenceId", step.path("occurrenceId"));
        return issue;
    }

    private static ObjectNode issue(String text) { return object().put("message", limited(text, 450)); }

    static String quoted(String text, int limit) { return "“" + limited(text, limit) + "”"; }

    private static String limited(String text, int limit) {
        String compact = text.strip().replaceAll("\\s+", " ");
        return compact.length() <= limit ? compact : compact.substring(0, limit - 1) + "…";
    }
}
