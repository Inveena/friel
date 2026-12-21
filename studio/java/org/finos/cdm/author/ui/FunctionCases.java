package org.finos.cdm.author.ui;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;
import java.time.Instant;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** A named case copies only the inputs and optional expectation of a real run.
 * It grants no approval, changes no revision and cannot manufacture a result. */
final class FunctionCases {
    private FunctionCases() { }

    static synchronized JsonNode handle(Path storage, org.finos.cdm.author.function.NativeFunctionRevisions versions, String id, String method, JsonNode request) throws Exception {
        Path folder = storage.resolve("function-cases").resolve(uuid(id));
        safe(folder);
        if (method.equals("GET")) {
            ArrayNode cases = JSON.createArrayNode();
            if (Files.isDirectory(folder)) {
                try (var entries = Files.newDirectoryStream(folder, "*.json")) {
                    for (Path file : entries) {
                        ObjectNode row = read(file);
                        if (!row.path("functionId").asText().equals(id))
                            throw failure("PIN-001","This saved test belongs to another function.");
                        cases.add(row);
                    }
                }
            }
            return cases;
        }
        if (!method.equals("POST")) throw failure("METHOD-001","Choose a test to save.");
        closed(request,"runId","savedRevision","name");
        String runId = uuid(request.path("runId").asText());
        String name = request.path("name").asText("").strip();
        if (!request.path("name").isTextual() || name.isBlank() || name.length()>100 || name.codePoints().anyMatch(Character::isISOControl))
            throw failure("INPUT-001","Give this test a short name.");
        Path area;
        if (request.has("savedRevision")) {
            JsonNode n = request.get("savedRevision");
            if (!n.isInt() || n.intValue()<1) throw failure("REF-001","Choose a saved version.");
            area = storage.resolve("saved-function-tests").resolve(id).resolve(n.asText());
        } else {
            area = storage.resolve("native-connected-functions").resolve(id);
            Path values = storage.resolve("native-value-functions").resolve(id);
            if (java.nio.file.Files.exists(values,java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                if (java.nio.file.Files.exists(area,java.nio.file.LinkOption.NOFOLLOW_LINKS))
                    throw failure("IDENTITY-001","Duplicate function identity across profiles.");
                area = values;
            }
        }
        ObjectNode run = read(area.resolve("runs").resolve(runId+".json"));
        if (!runId.equals(run.path("runId").asText()) || !id.equals(run.path("definition").path("id").asText())
            || !run.path("outcome").path("status").asText().equals("COMPLETED")
            || !request.path("savedRevision").equals(run.path("savedRevision")))
            throw failure("PIN-001","Run this version successfully before saving a test.");
        ObjectNode row = object().put("schemaVersion","function-case/1").put("functionId",id)
            .put("name",name).put("createdAt", Instant.now().toString());
        for (String key : new String[]{"runId","definitionHash","draftRevision","savedRevision","inputs","expected","outputContract","localTypes"})
            if (run.hasNonNull(key)) row.set(key,run.get(key));
        // Input identities and units are checked again before reuse after an edit.
        JsonNode inputs = run.path("inputContract");
        if (inputs.isMissingNode()) inputs = versions.inspect(run.path("reference")).path("step").path("rune").path("inputs");
        row.set("inputContract",inputs);
        Path file = folder.resolve(runId+".json");
        if (!Files.exists(file)) write(file,row,true);
        return read(file);
    }
}
