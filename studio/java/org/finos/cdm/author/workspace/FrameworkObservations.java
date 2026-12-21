package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.util.*;
import org.finos.cdm.author.function.LocalDefinitions;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** A typed observation publishes a supplied fact without a calculation function. */
public final class FrameworkObservations {
    private FrameworkObservations() {}

    public static void port(JsonNode port, JsonNode locals) {
        uuid(port.path("id").asText());
        if (!port.path("name").isTextual() || port.path("name").asText().isBlank() || port.path("name").asText().length() > 120 || !Set.of(0, 1).contains(port.path("min").asInt(-1)) || !Set.of("1", "*").contains(port.path("max").asText()) || !locals.isArray() || locals.size() > 32) throw failure("OBSERVATION-TYPE", "Declare a bounded observation type and cardinality.");
        LocalDefinitions.analyse(signature(port, locals));
    }

    private static ObjectNode signature(JsonNode port, JsonNode locals) {
        // The existing native type validator checks the declaration. This expression is only
        // a validation envelope and is never persisted or executed as a function.
        ObjectNode step = object().put("id", UUID.randomUUID().toString()).put("name", "Observation contract").put("purpose", "Validate a typed fact");
        ObjectNode rune = step.putObject("rune");
        rune.putArray("inputs").add(port.deepCopy());
        ObjectNode output = port.deepCopy(); output.put("id", FrameworkInputs.stable(port.path("id").asText(), "validation-output")); rune.set("output", output);
        rune.set("localTypes", locals.deepCopy());
        for (String key : List.of("aliases", "conditions", "postconditions", "additions")) rune.putArray(key);
        rune.putObject("set").put("id", UUID.randomUUID().toString()).put("target", output.path("id").asText()).putObject("expression").put("nodeId", UUID.randomUUID().toString()).put("kind", "reference").put("inputId", port.path("id").asText());
        return step;
    }

    public static void validate(JsonNode node) {
        if (node.has("function") || node.has("childDefinition") || node.has("placeholder")) throw failure("OBSERVATION-DESIGN", "An observation carries its declared fact and output.");
        JsonNode spec = node.path("observation");
        closed(spec, "inputs", "output", "localTypes", "inputId");
        if (!spec.path("inputs").isArray() || spec.path("inputs").size() > 32) throw failure("OBSERVATION-DESIGN", "Use bounded observation inputs.");
        port(spec.path("output"), spec.path("localTypes"));
        boolean found = false; Set<String> ids = new HashSet<>();
        for (JsonNode input : spec.path("inputs")) {
            port(input, spec.path("localTypes"));
            if (!ids.add(input.path("id").asText())) throw failure("OBSERVATION-DESIGN", "Observation input identities must be distinct.");
            if (input.path("id").equals(spec.path("inputId"))) {
                for (String key : List.of("type", "min", "max")) if (!input.path(key).equals(spec.path("output").path(key))) throw failure("OBSERVATION-TYPE", "The observed fact and published output must share their type.");
                found = true;
            }
        }
        if (!found) throw failure("OBSERVATION-DESIGN", "Choose the fact this observation publishes.");
    }

    public static ObjectNode outcome(JsonNode node, JsonNode values) {
        JsonNode spec = node.path("observation"), value = values.get(spec.path("inputId").asText());
        if (value == null && spec.path("output").path("min").asInt() > 0) throw failure("OBSERVATION-MISSING", "Supply the observation for " + node.path("name").asText() + ".");
        ObjectNode result = object().put("status", "COMPLETED").put("present", value != null).put("outputType", spec.path("output").path("type").asText());
        if (value != null) { LocalDefinitions.portValue(value, spec.path("output"), spec.path("localTypes"), 0); result.set("actual", value.deepCopy()); }
        return result;
    }
}
