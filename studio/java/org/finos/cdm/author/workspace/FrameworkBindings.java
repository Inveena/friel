package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.LocalDefinitions;
import java.nio.file.*;
import java.nio.channels.FileChannel;
import java.time.LocalDate;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Explicit instance bindings and confirmed events. Authoring and test runs never commit events. */
public final class FrameworkBindings {
    private final Path root;
    private final FrameworkInputStore annotations;

    public FrameworkBindings(Path storage) throws Exception {
        root = storage.toRealPath().resolve("framework-instances");
        annotations = new FrameworkInputStore(storage);
    }

    public ObjectNode handle(String action, JsonNode definition, JsonNode request) throws Exception {
        if (!request.path("definitionHash").equals(definition.path("contentHash"))) throw failure("BINDING-VERSION", "Use the exact saved framework version.");
        String instance = uuid(request.path("instanceId").asText());
        Path directory = root.resolve(uuid(definition.path("workflowId").asText())).resolve(instance);
        safe(directory); Files.createDirectories(directory);
        Path file = directory.resolve("current.json");
        synchronized (FrameworkBindings.class) {
        try (var channel = FileChannel.open(directory.resolve(".lock"), StandardOpenOption.CREATE, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS); var lock = channel.lock()) {
            ObjectNode state = Files.exists(file) ? read(file) : empty();
            return switch (action) {
                case "bindings" -> configure(file, state, definition, request);
                case "events" -> commit(file, state, definition, request);
                case "facts" -> resolve(state, definition, request);
                default -> throw failure("BINDING-ACTION", "Choose bindings, confirmed events or facts.");
            };
        }
    }

    }

    private static ObjectNode empty() {
        ObjectNode state = object().put("revision", 0); state.putObject("mappings"); state.putArray("events"); state.putObject("receipts"); return state;
    }

    private static JsonNode prior(JsonNode state, JsonNode request) {
        String id = uuid(request.path("requestId").asText()); JsonNode receipt = state.path("receipts").path(id);
        if (!receipt.isMissingNode() && !receipt.path("requestHash").asText().equals(hash(request))) throw failure("BINDING-CONFLICT", "This request identity already belongs to another change.");
        return receipt;
    }

    private static void revision(JsonNode state, JsonNode request) {
        if (!request.path("expectedRevision").isInt() || request.path("expectedRevision").asInt() != state.path("revision").asInt()) throw failure("BINDING-CONFLICT", "The instance changed. Reload its current revision.");
    }

    private static ObjectNode save(Path file, ObjectNode state, JsonNode request) throws Exception {
        state.put("revision", state.path("revision").asInt() + 1);
        ObjectNode response = object().put("revision", state.path("revision").asInt());
        ObjectNode receipt = response.deepCopy(); receipt.put("requestHash", hash(request)); state.withObject("/receipts").set(request.path("requestId").asText(), receipt);
        write(file, state, false); return response;
    }

    private ObjectNode configure(Path file, ObjectNode state, JsonNode d, JsonNode r) throws Exception {
        closed(r, "instanceId", "definitionHash", "requestId", "expectedRevision", "mappings");
        JsonNode previous = prior(state, r); if (!previous.isMissingNode()) return object().put("revision", previous.path("revision").asInt()); revision(state, r);
        if (!r.path("mappings").isObject() || r.path("mappings").size() > 1000) throw failure("BINDING-LIMIT", "Use bounded input mappings.");
        for (var it = r.path("mappings").fields(); it.hasNext();) {
            var mapping = it.next(); fact(d, mapping.getKey()); JsonNode spec = mapping.getValue(); closed(spec, "kind", "fieldPath");
            if (!Set.of("object", "observation").contains(spec.path("kind").asText()) || !spec.path("fieldPath").isArray() || spec.path("fieldPath").size() > 16) throw failure("BINDING-SCHEMA", "Choose a bounded object or observation field path.");
            for (JsonNode field : spec.path("fieldPath")) if (!field.isTextual() || field.asText().isBlank() || field.asText().length() > 120) throw failure("BINDING-SCHEMA", "Use named object fields.");
        }
        state.set("mappings", r.path("mappings").deepCopy()); state.set("definitionHash", d.path("contentHash")); return save(file, state, r);
    }

    private ObjectNode commit(Path file, ObjectNode state, JsonNode d, JsonNode r) throws Exception {
        closed(r, "instanceId", "definitionHash", "requestId", "expectedRevision", "eventId", "eventType", "effectiveDate", "source", "facts");
        JsonNode previous = prior(state, r); if (!previous.isMissingNode()) return object().put("revision", previous.path("revision").asInt());
        String eventId = uuid(r.path("eventId").asText());
        for (JsonNode event : state.path("events")) if (event.path("eventId").asText().equals(eventId)) {
            ObjectNode old = event.deepCopy(), proposed = event(r); old.remove("requestHash");
            if (!old.equals(proposed)) throw failure("EVENT-CONFLICT", "This event identity has different facts.");
            return object().put("revision", state.path("revision").asInt()).put("replayed", true);
        }
        revision(state, r); LocalDate.parse(r.path("effectiveDate").asText());
        if (r.path("source").asText().isBlank() || r.path("source").asText().length() > 600 || !r.path("facts").isObject() || r.path("facts").isEmpty() || r.path("facts").size() > 64 || state.path("events").size() >= 5000) throw failure("EVENT-SCHEMA", "A confirmed event needs bounded facts, an effective date and source.");
        Map<String, JsonNode> contracts = new HashMap<>();
        for (JsonNode input : annotations.read(d).path("inputs")) if (input.path("sourcing").path("eventType").equals(r.path("eventType"))) contracts.put(input.path("sourcing").path("stateKey").asText(), fact(d, input.path("source").path("inputId").asText()));
        for (JsonNode step : annotations.plan(d).path("components")) for (JsonNode effect : step.path("stateEffects")) if (effect.path("eventType").equals(r.path("eventType"))) {
            ObjectNode signature = FrameworkSignature.signature(step); JsonNode port = signature.path("output");
            if (!effect.path("value").asText().equals("result")) for (int i = 0; i < step.path("inputContracts").size(); i++) if (step.path("inputContracts").get(i).path("key").equals(effect.path("value"))) port = signature.path("inputs").get(i);
            ObjectNode contract = object(); contract.set("contract", port); contract.set("localTypes", signature.path("localTypes")); contracts.put(effect.path("stateKey").asText(), contract);
        }
        for (var it = r.path("facts").fields(); it.hasNext();) {
            var value = it.next(); JsonNode contract = contracts.get(value.getKey());
            if (contract == null) throw failure("EVENT-UNDECLARED", "Declare the retained fact and confirming event in the framework before recording it.");
            LocalDefinitions.portValue(value.getValue(), contract.path("contract"), contract.path("localTypes"), 0);
        }
        ((ArrayNode) state.path("events")).add(event(r)); return save(file, state, r);
    }

    private static ObjectNode event(JsonNode r) {
        ObjectNode event = object(); for (String key : List.of("eventId", "eventType", "effectiveDate", "source", "facts")) event.set(key, r.path(key).deepCopy()); return event;
    }

    private ObjectNode resolve(JsonNode state, JsonNode d, JsonNode r) throws Exception {
        closed(r, "instanceId", "definitionHash", "values", "object", "observations");
        if (!r.path("values").isObject() || !r.path("object").isObject() || !r.path("observations").isObject()) throw failure("BINDING-SCHEMA", "Supply value, object and observation records.");
        if (!state.path("mappings").isEmpty() && !state.path("definitionHash").equals(d.path("contentHash"))) throw failure("BINDING-VERSION", "Review mappings for this framework version.");
        ObjectNode out = object().put("revision", state.path("revision").asInt()), values = out.putObject("inputs"), provenance = out.putObject("provenance"); ArrayNode missing = out.putArray("missing");
        Map<String, JsonNode> meta = new LinkedHashMap<>(); Map<String, String> keys = new HashMap<>();
        for (JsonNode input : annotations.read(d).path("inputs")) if (input.path("source").path("kind").asText().equals("input")) { meta.put(input.path("source").path("inputId").asText(), input); keys.put(input.path("key").asText(), input.path("source").path("inputId").asText()); }
        for (JsonNode f : d.path("externalInputs")) {
            String id = f.path("id").asText(); JsonNode note = meta.getOrDefault(id, object()), sourcing = note.path("sourcing"), mapping = state.path("mappings").path(id), value = r.path("values").get(id); ObjectNode evidence = object();
            if (sourcing.path("kind").asText().equals("fixed")) { value = FrameworkStepDesign.electedValue(note); evidence.put("kind", "agreement").set("evidence", note.path("evidence")); }
            else if (!mapping.isMissingNode()) {
                JsonNode base = r.path(mapping.path("kind").asText().equals("object") ? "object" : "observations");
                for (JsonNode key : mapping.path("fieldPath")) base = base.path(key.asText());
                if (!base.isMissingNode()) { if (mapping.path("kind").asText().equals("observation")) { LocalDate.parse(base.path("effectiveDate").asText()); if (base.path("source").asText().isBlank()) throw failure("OBSERVATION-SOURCE", "Give the observation its source and effective date."); value = base.get("value"); evidence.setAll((ObjectNode) base.deepCopy()); evidence.remove("value"); } else value = base; }
            }
            if (value != null && !value.isMissingNode()) { LocalDefinitions.portValue(value, f.path("contract"), f.path("localTypes"), 0); values.set(id, value.deepCopy()); provenance.set(id, evidence); }
        }
        for (JsonNode f : d.path("externalInputs")) {
            String id = f.path("id").asText(); JsonNode note = meta.getOrDefault(id, object()), sourcing = note.path("sourcing");
            if (sourcing.path("kind").asText().equals("history")) {
                if (r.path("values").has(id)) throw failure("HISTORY-SOURCE", "Record confirmed opening history as an event before using it.");
                JsonNode asOf = values.get(keys.getOrDefault(sourcing.path("asOfInput").asText(), ""));
                if (asOf == null) { missing.addObject().put("inputId", id).put("name", f.path("name").asText()).put("reason", "Supply the as-of date for this history read."); continue; }
                LocalDate date = LocalDate.parse(asOf.asText()); JsonNode latest = null;
                for (JsonNode event : state.path("events")) if (event.path("eventType").equals(sourcing.path("eventType")) && event.path("facts").has(sourcing.path("stateKey").asText()) && !LocalDate.parse(event.path("effectiveDate").asText()).isAfter(date)) {
                    if (latest == null || event.path("effectiveDate").asText().compareTo(latest.path("effectiveDate").asText()) > 0) latest = event;
                    else if (event.path("effectiveDate").equals(latest.path("effectiveDate")) && !event.path("facts").path(sourcing.path("stateKey").asText()).equals(latest.path("facts").path(sourcing.path("stateKey").asText()))) throw failure("HISTORY-AMBIGUOUS", "Two confirmed events on the same date disagree. Review their effective ordering.");
                }
                if (latest != null) { values.set(id, latest.path("facts").path(sourcing.path("stateKey").asText()).deepCopy()); provenance.set(id, latest.deepCopy()); }
            }
            if (!values.has(id) && f.path("contract").path("min").asInt() > 0) missing.addObject().put("inputId", id).put("name", f.path("name").asText()).put("reason", "Bind or supply this required value before execution.");
        }
        out.put("ready", missing.isEmpty()); return out;
    }

    private static JsonNode fact(JsonNode d, String id) {
        for (JsonNode fact : d.path("externalInputs")) if (fact.path("id").asText().equals(id)) return fact;
        throw failure("BINDING-INPUT", "Choose an input declared by this framework.");
    }
}
