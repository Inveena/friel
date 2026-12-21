package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.finos.cdm.author.function.RuneFunctions;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.object;

/** Resolve saved local declarations without loading a proposal generator. */
class FrameworkSignature {
    String scope = UUID.randomUUID().toString();
    final Map<String, String> fields = new HashMap<>();
    final Map<String, String> types = new HashMap<>();
    final Map<String, String> identities = new HashMap<>();

    static ObjectNode signature(JsonNode note) {
        FrameworkSignature shape = new FrameworkSignature();
        shape.scope = note.path("outputTypeIdentity").asText(shape.scope);
        ObjectNode result = object();
        ArrayNode locals = result.putArray("localTypes");
        ArrayNode inputs = result.putArray("inputs");
        for (JsonNode spec : note.path("inputContracts")) {
            String key = spec.path("key").asText();
            if (spec.has("typeIdentity")) shape.identities.put(key, spec.path("typeIdentity").asText());
            inputs.add(shape.port(spec, key, spec.path("name").asText(), locals));
        }
        if (note.has("outputTypeIdentity")) shape.identities.put("result", note.path("outputTypeIdentity").asText());
        result.set("output", shape.port(note.path("outputContract"), "result", note.path("output").asText(), locals));
        return result;
    }

    ObjectNode port(JsonNode spec, String key, String name, ArrayNode locals) {
        String type = spec.path("type").asText();
        ObjectNode out = RuneFunctions.newPort(FrameworkInputs.stable(scope, "port/" + key), name);
        out.put("type", type).put("min", spec.path("min").asInt());
        if (spec.path("max").asText().equals("*")) out.put("max", "*");
        else out.put("max", 1);
        if (!type.equals("record")) return out;

        String tid = identities.getOrDefault(key, UUID.randomUUID().toString());
        types.put(key, tid);
        ObjectNode record = object().put("id", tid).put("name", "Framework record").put("kind", "record");
        record.putArray("conditions");
        ArrayNode declarations = record.putArray("fields");
        for (JsonNode f : spec.path("fields")) {
            String fieldKey = f.path("key").asText(), nestedKey = key + "." + fieldKey;
            if (f.path("type").asText().equals("record")) identities.put(nestedKey, FrameworkInputs.fieldType(tid, fieldKey));
            ObjectNode fp = port(f, nestedKey, f.path("name").asText(), locals);
            fp.put("id", FrameworkInputs.stable(tid, fieldKey));
            fields.put(nestedKey, fp.path("id").asText());
            declarations.add(fp);
        }
        JsonNode existing = null;
        for (JsonNode local : locals) if (local.path("id").asText().equals(tid)) existing = local;
        if (existing == null) locals.add(record);
        else if (!existing.equals(record)) throw new RuneFunctions.Failure(422, "FRAMEWORK-DRAFT",
                "A shared record identity has conflicting field declarations.");
        out.put("type", tid);
        return out;
    }
}
