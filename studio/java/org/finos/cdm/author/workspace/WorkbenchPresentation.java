package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;
import java.util.*;

/** Workspace-only presentation order. It creates no semantic revision or dependency. */
public final class WorkbenchPresentation {
    private static final ObjectMapper JSON = new ObjectMapper().enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    private final Path directory;
    public WorkbenchPresentation(Path storage) { directory = storage.resolve("workbench-presentation"); }
    private Path path(String id) { return directory.resolve(UUID.fromString(id).toString() + ".json"); }
    private static void safe(Path path) { if (Files.isSymbolicLink(path)) throw new IllegalArgumentException("Symbolic links are not allowed in presentation storage."); }
    private static List<String> order(JsonNode node) {
        if (!node.isArray() || node.size() > 200) throw new IllegalArgumentException("Invalid Component presentation order.");
        List<String> result = new ArrayList<>();
        for (JsonNode value : node) {
            if (!value.isTextual() || !UUID.fromString(value.asText()).toString().equals(value.asText()) || result.contains(value.asText()))
                throw new IllegalArgumentException("Invalid or duplicate presentation identity.");
            result.add(value.asText());
        }
        return result;
    }
    private static List<String> identities(JsonNode state) {
        List<String> result = new ArrayList<>();
        state.path("steps").forEach(step -> result.add(step.path("occurrenceId").asText()));
        return result;
    }
    public synchronized ArrayNode load(String id, JsonNode state) throws Exception {
        Path path = path(id); safe(directory); safe(path);
        List<String> current = identities(state), selected = Files.exists(path) ? order(JSON.readTree(Files.readAllBytes(path))) : current;
        ArrayNode result = JSON.createArrayNode();
        selected.stream().filter(current::contains).forEach(result::add);
        current.stream().filter(value -> !selected.contains(value)).forEach(result::add);
        return result;
    }
    public synchronized ArrayNode save(String id, JsonNode state, JsonNode request) throws Exception {
        if (!request.isObject()) throw new IllegalArgumentException("Invalid presentation request.");
        request.fieldNames().forEachRemaining(field -> { if (!Set.of("expectedRevision", "order").contains(field)) throw new IllegalArgumentException("Unsupported presentation field."); });
        if (!request.path("expectedRevision").equals(state.path("packageRevision"))) throw new org.finos.cdm.author.function.RuneFunctions.Failure(409,"CONFLICT-001","Another revision was saved. Reopen before arranging Components.");
        List<String> selected = order(request.path("order")), current = identities(state);
        if (selected.size() != current.size() || !new HashSet<>(selected).equals(new HashSet<>(current))) throw new IllegalArgumentException("Presentation order must contain every current Component exactly once.");
        Path path = path(id); safe(directory); safe(path); Files.createDirectories(directory);
        Path temp = Files.createTempFile(directory, ".order-", ".tmp");
        try { Files.write(temp, JSON.writeValueAsBytes(request.path("order"))); Files.move(temp, path, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING); }
        finally { Files.deleteIfExists(temp); }
        return load(id, state);
    }
}
