package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Business activity and deferred source declarations for accepted step interfaces. */
public final class FrameworkStepDesign {
    private FrameworkStepDesign() {}

    public static void schema(ObjectNode step, ArrayNode required) {
        ObjectNode operation = object();
        for (String key : List.of("kind", "observedInput", "authority")) operation.putObject(key).put("type", "string");
        ((ObjectNode) operation.path("kind")).putArray("enum").add("calculation").add("input").add("observation").add("determination");
        step.set("operation", FrameworkInputs.shape(operation));
        ObjectNode effect = object();
        for (String key : List.of("stateKey", "eventType", "description", "value")) effect.putObject(key).put("type", "string");
        step.set("stateEffects", object().put("type", "array").put("maxItems", 8).set("items", FrameworkInputs.shape(effect)));
        required.add("operation").add("stateEffects");
        ObjectNode sourcing = object();
        for (String key : List.of("kind", "valueJson", "stateKey", "eventType", "asOfInput")) sourcing.putObject(key).put("type", "string");
        ((ObjectNode) sourcing.path("kind")).putArray("enum").add("fixed").add("parameter").add("observation").add("history");
        ObjectNode inputs = (ObjectNode) step.path("inputContracts").path("items");
        ((ObjectNode) inputs.path("properties")).set("sourcing", FrameworkInputs.shape(sourcing));
        ((ArrayNode) inputs.path("required")).add("sourcing");
    }

    public static void validate(JsonNode step) {
        if (!step.has("operation")) return;
        JsonNode operation = step.path("operation");
        closed(operation, "kind", "observedInput", "authority");
        if (!Set.of("calculation", "input", "observation", "determination").contains(operation.path("kind").asText())) throw failure("FRAMEWORK-ACTIVITY", "Choose a supported business activity.");
        bounded(operation.path("authority"), 600);
        bounded(operation.path("observedInput"), 80);
        Set<String> keys = new HashSet<>();
        for (JsonNode input : step.path("inputContracts")) keys.add(input.path("key").asText());
        if (!operation.path("kind").asText().equals("calculation")) {
            JsonNode selected = null;
            for (JsonNode input : step.path("inputContracts")) if (input.path("key").equals(operation.path("observedInput"))) selected = input;
            if (selected == null || !FrameworkInputs.compatible(selected, step.path("outputContract"))) throw failure("FRAMEWORK-ACTIVITY", "The recorded input must match the declared output type, unit and meaning. A conversion or other change needs a calculation.");
        }
        for (JsonNode input : step.path("inputContracts")) {
            if (!input.has("sourcing")) continue;
            JsonNode source = input.path("sourcing");
            closed(source, "kind", "valueJson", "stateKey", "eventType", "asOfInput");
            if (!Set.of("fixed", "parameter", "observation", "history").contains(source.path("kind").asText())) throw failure("FRAMEWORK-SOURCE", "Choose a business source.");
            for (String key : List.of("valueJson", "stateKey", "eventType", "asOfInput")) bounded(source.path(key), key.equals("valueJson") ? 1000 : 120);
            if (source.path("kind").asText().equals("fixed") && (source.path("valueJson").asText().isBlank() || input.path("evidence").asText().isBlank())) throw failure("FRAMEWORK-SOURCE", "An elected value needs its value and source evidence.");
            if (source.path("kind").asText().equals("history") && (source.path("stateKey").asText().isBlank() || source.path("eventType").asText().isBlank() || !keys.contains(source.path("asOfInput").asText()))) throw failure("FRAMEWORK-SOURCE", "A history read needs a fact, confirmed event and as-of date input.");
        }
        if (!step.path("stateEffects").isArray() || step.path("stateEffects").size() > 8) throw failure("FRAMEWORK-STATE", "Use a bounded list of retained facts.");
        for (JsonNode effect : step.path("stateEffects")) {
            closed(effect, "stateKey", "eventType", "description", "value");
            for (String key : List.of("stateKey", "eventType", "description", "value")) bounded(effect.path(key), key.equals("description") ? 600 : 120);
            if (!effect.path("value").asText().equals("result") && !keys.contains(effect.path("value").asText())) throw failure("FRAMEWORK-STATE", "Name the input or result retained by this event.");
            if (effect.path("stateKey").asText().isBlank() || effect.path("eventType").asText().isBlank()) throw failure("FRAMEWORK-STATE", "Name the retained fact and the event that confirms it.");
        }
    }

    public static JsonNode electedValue(JsonNode input) throws Exception {
        String raw = input.path("sourcing").path("valueJson").asText();
        JsonNode value = new com.fasterxml.jackson.databind.ObjectMapper().setNodeFactory(JsonNodeFactory.withExactBigDecimals(true)).enable(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).enable(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(raw);
        return exactNumber(value, input);
    }

    private static JsonNode exactNumber(JsonNode value, JsonNode contract) {
        if (value.isArray()) {
            ArrayNode result = JSON.createArrayNode(); for (JsonNode item : value) result.add(exactNumber(item, contract)); return result;
        }
        if (value.isNumber() && Set.of("number", "int").contains(contract.path("type").asText())) {var d=value.decimalValue();if(d.stripTrailingZeros().precision()>1000||Math.abs((long)d.scale())>1000)throw failure("LIMIT-001","Use a fixed number within the supported precision.");return JSON.getNodeFactory().textNode(d.toPlainString());}
        return value;
    }

    private static void bounded(JsonNode value, int max) {
        if (!value.isTextual() || value.asText().length() > max) throw failure("FRAMEWORK-DESIGN", "Use bounded business declarations.");
    }
}
