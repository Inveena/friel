package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.finos.cdm.author.function.RuneFunctions.Failure;

import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;

import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Authoring transaction receipts around the unchanged, version-pinned workflow writers. */
public final class WorkflowSaveRecovery {
    @FunctionalInterface
    public interface Save {
        JsonNode run() throws Exception;
    }

    @FunctionalInterface
    public interface SavedView {
        JsonNode read(ObjectNode definition) throws Exception;
    }

    private static final Object SAVES = new Object();
    private final Path workspace;

    // The pinned writer owns its on-disk transaction. Share the process guard
    // with current saves so two class loaders cannot contend for the same file lock.
    static JsonNode delegateSave(Save transaction) throws Exception {
        synchronized (SAVES) {
            return transaction.run();
        }
    }

    public WorkflowSaveRecovery(Path workspace) throws Exception {
        this.workspace = workspace.toRealPath();
    }

    public JsonNode save(String area, String id, JsonNode request, Save writer,
                         SavedView savedView) throws Exception {
        if (!area.equals("composer-workflows") && !area.equals("sequential-workflows"))
            throw failure("SAVE-AREA", "Choose a supported workflow.");
        closed(request, "definition", "expectedRevision", "requestId");
        uuid(id);
        String requestId = uuid(request.path("requestId").asText());
        int expected = request.path("expectedRevision").asInt(-1);
        if (expected < 0 || expected == Integer.MAX_VALUE || !request.path("definition").isObject()
                || !request.path("definition").path("workflowId").asText().equals(id))
            return writer.run();
        Path directory = workspace.resolve(area).resolve(id);
        safe(directory);
        Files.createDirectories(directory);
        synchronized (SAVES) {
            Path lockPath = directory.resolve(".save-recovery.lock");
            safe(lockPath);
            try (var channel = FileChannel.open(lockPath, StandardOpenOption.CREATE,
                    StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
                 var ignored = channel.lock()) {
                return locked(directory, requestId, expected, request, writer, savedView);
            }
        }
    }

    private JsonNode locked(Path directory, String requestId, int expected, JsonNode request,
                            Save writer, SavedView savedView) throws Exception {
        Path transaction = directory.resolve("save-transactions").resolve(requestId + ".json");
        Path originalReceipt = directory.resolve("save-requests").resolve(requestId + ".json");
        safe(transaction);
        safe(originalReceipt);
        if (!Files.exists(transaction) && Files.isRegularFile(originalReceipt))
            return writer.run();

        String requestHash = hash(request);
        String definitionHash = definitionHash(request.path("definition"));
        ObjectNode intent;
        if (Files.exists(transaction)) {
            intent = read(transaction);
            if (!intent.path("requestHash").asText().equals(requestHash))
                throw new Failure(409, "CONFLICT-001",
                        "This save identity belongs to another request.");
            if (intent.path("revision").asInt() != expected + 1
                    || !intent.path("definitionHash").asText().equals(definitionHash))
                throw failure("SAVE-RECEIPT", "The save transaction differs from its request.");
            if (intent.path("attemptFailed").asBoolean()) {
                Path existing = directory.resolve("revisions/" + (expected + 1) + ".json");
                safe(existing);
                if (Files.exists(existing, LinkOption.NOFOLLOW_LINKS)) return writer.run();
                requireAvailableRevision(transaction, expected + 1);
                intent.remove("attemptFailed");
                write(transaction, intent, false);
            }
        } else {
            Path existingRevision = directory.resolve("revisions").resolve((expected + 1) + ".json");
            safe(existingRevision);
            if (Files.exists(existingRevision, LinkOption.NOFOLLOW_LINKS)) return writer.run();
            requireAvailableRevision(transaction, expected + 1);
            intent = object().put("schemaVersion", "friel-workflow-save/1")
                    .put("requestHash", requestHash).put("definitionHash", definitionHash)
                    .put("revision", expected + 1);
            write(transaction, intent, true);
        }

        Path revision = directory.resolve("revisions").resolve((expected + 1) + ".json");
        ObjectNode committed = matchingRevision(revision, definitionHash, intent);
        if (committed == null && intent.has("committedHash"))
            throw failure("SAVE-RECEIPT", "The committed save revision is unavailable.");
        if (committed == null) {
            try {
                writer.run();
            } catch (Exception failure) {
                committed = matchingRevision(revision, definitionHash, intent);
                if (committed == null) {
                    intent.put("attemptFailed", true);
                    write(transaction, intent, false);
                    throw failure;
                }
            }
            if (committed == null) committed = matchingRevision(revision, definitionHash, intent);
            if (committed == null)
                throw failure("SAVE-RECEIPT", "The saved revision could not be verified.");
        }

        if (!intent.has("committedHash")) {
            intent.put("committedHash", committed.path("contentHash").asText());
            write(transaction, intent, false);
        }
        return savedView.read(committed);
    }

    private void requireAvailableRevision(Path transaction, int revision) throws Exception {
        Path transactions = transaction.getParent();
        safe(transactions);
        if (!Files.isDirectory(transactions, LinkOption.NOFOLLOW_LINKS)) return;
        try (var files = Files.list(transactions)) {
            for (Path file : files.filter(p -> p.getFileName().toString().endsWith(".json")).toList()) {
                if (file.equals(transaction)) continue;
                ObjectNode other = read(file);
                if (other.path("revision").asInt() == revision && !other.has("committedHash")
                        && !other.path("attemptFailed").asBoolean())
                    throw new Failure(409, "CONFLICT-001",
                            "An earlier save was interrupted. Retry that save before submitting another edit.");
            }
        }
    }

    private ObjectNode matchingRevision(Path path, String definitionHash, JsonNode intent) throws Exception {
        safe(path);
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) return null;
        ObjectNode value = read(path);
        if (value.path("revision").asInt(-1) != intent.path("revision").asInt())
            throw failure("SAVE-RECEIPT", "The saved revision identity differs from its transaction.");
        if (!definitionHash(value).equals(definitionHash)) return null;
        if (intent.has("committedHash")
                && !intent.path("committedHash").equals(value.path("contentHash")))
            throw failure("SAVE-RECEIPT", "The saved revision differs from its transaction.");
        return value;
    }

    private static String definitionHash(JsonNode definition) {
        ObjectNode normalized = definition.deepCopy();
        normalized.remove(java.util.List.of("revision", "createdAt", "contentHash"));
        return hash(normalized);
    }
}

