package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.finos.cdm.author.function.RuneFunctions;

import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.util.Comparator;
import java.util.Map;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;

import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Read-only projection of saved definitions and a separate ledger for interpretations. */
public final class ContractLogicReview {
    private static final Object DECISION_LOCK = new Object();
    private final Path storage;
    private final ComposerWorkflowApi workflows;
    private final ContractTests tests;
    private final FrameworkInputStore plans;

    public ContractLogicReview(Path storage, ComposerWorkflowApi workflows, ContractTests tests) throws Exception {
        this.storage = storage;
        this.workflows = workflows;
        this.tests = tests;
        this.plans = new FrameworkInputStore(storage);
    }

    public ObjectNode view(String workflowId, int revision) throws Exception {
        workflowId = uuid(workflowId);
        List<Path> paths = revisions(workflowId);
        if (paths.isEmpty()) throw new RuneFunctions.Failure(404, "REVIEW-SAVED", "Save a calculation sequence to review its logic.");
        JsonNode current = workflows.current(workflowId).path("definition");
        JsonNode definition = revision == 0 ? current : read(revisionPath(workflowId, revision));
        int selected = definition.path("revision").asInt();
        String definitionHash = definition.path("contentHash").asText();
        ObjectNode response = object().put("name", definition.path("name").asText())
                .put("revision", selected).put("definitionHash", definitionHash)
                .put("current", definitionHash.equals(current.path("contentHash").asText()))
                .put("latestRevision", current.path("revision").asInt());
        ArrayNode history = response.putArray("versions");
        paths.forEach(path -> history.add(number(path)));

        ObjectNode plan = plan(definition, paths);
        ObjectNode recovered = plan.isEmpty() ? creationSource(definition, paths) : object();
        JsonNode validation=workflows.viewDefinition(definition).path("validation");
        response.set("gaps",WorkflowGaps.assess(definition,validation,plan));
        if(WorkflowChoices.routed(definition))response.set("choices",validation.path("choices"));
        ArrayNode functions = response.putArray("functions");
        for (JsonNode step : definition.path("steps")) {
            String id = step.path("occurrenceId").asText();
            JsonNode note = plan.path("components").path(id);
            ObjectNode out = functions.addObject().put("id", id)
                    .put("name", step.path("name").asText()).put("kind", step.path("kind").asText())
                    .put("assessment", note.path("description").asText())
                    .put("output", note.path("output").asText()).put("limitation", note.path("limitation").asText());
            if (out.path("assessment").asText().isBlank() && step.path("function").isObject()) {
                try {
                    JsonNode saved = workflows.describe(step.path("function"));
                    out.put("assessment", saved.path("step").path("purpose").asText(saved.path("purpose").asText()));
                } catch (RuneFunctions.Failure unavailable) {
                    if (unavailable.status >= 500) throw unavailable;
                }
            }
            ArrayNode inputs = out.putArray("inputs");
            note.path("inputs").forEach(inputs::add);
            ArrayNode dependencies = out.putArray("dependencies");
            LinkedHashSet<String> upstream = new LinkedHashSet<>();
            step.path("reads").forEach(binding -> producer(binding, upstream));
            for (String key : List.of("collection", "condition", "whenFalse")) producer(step.path(key), upstream);
            if(WorkflowChoices.isChoice(step)){
                for(JsonNode control:WorkflowChoices.controls(step))producer(control,upstream);
                for(JsonNode alternative:step.path("choice").path("alternatives"))producer(alternative.path("result"),upstream);
                out.set("choice",step.path("choice"));
            }
            upstream.forEach(dependencies::add);
            out.set("references", references(note));
            ArrayNode restored = references(recovered.path("components").path(id));
            String earlierBasis = null;
            if (!restored.isEmpty()) {
                earlierBasis = hash(out);
                out.set("references", restored);
            }
            out.put("basis", hash(out));
            ArrayNode decisions = out.putArray("decisions");
            loadDecisions(decisionDirectory(workflowId, id, out.path("basis").asText(), definitionHash), decisions);
            if (earlierBasis != null) {
                ArrayNode earlier = JSON.createArrayNode();
                loadDecisions(decisionDirectory(workflowId, id, earlierBasis, definitionHash), earlier);
                if (!earlier.isEmpty()) out.set("earlierDecisions", earlier);
            }
        }
        ArrayNode outputs = response.putArray("outputs");
        JsonNode finalOutput = definition.path("finalOutput");
        try {
            for (JsonNode output : tests.describe(object().put("kind", "composer-workflow").put("id", workflowId)
                    .set("definition", definition)).path("outputs")) {
                outputs.addObject().put("name", output.path("name").asText())
                        .put("id", output.path("source").path("occurrenceId").asText())
                        .put("outputId", output.path("id").asText());
            }
        } catch (RuneFunctions.Failure unavailable) {
            if (unavailable.status >= 500) throw unavailable;
        }
        if (outputs.isEmpty() && finalOutput.path("occurrenceId").isTextual()) {
            String id = finalOutput.path("occurrenceId").asText();
            for (JsonNode step : functions) if (step.path("id").asText().equals(id))
                outputs.addObject().put("id", id).put("name", step.path("name").asText());
        }
        ArrayNode runs = tests.reviewSamples(workflowId, null);
        response.set("runs", runs);
        ArrayNode samples = response.putArray("samples");
        for (JsonNode run : runs) {
            if (run.path("definitionHash").asText().equals(definitionHash)) samples.add(run);
        }
        // Keep original approval identities unchanged. The new review manifest
        // separately pins this comparison and private reading, when present.
        original(response,definition,workflowId,paths);
        String flowBasis=hash(functions);
        response.put("flowBasis",flowBasis);
        ObjectNode pins=response.putObject("stepHashes");
        for(JsonNode step:definition.path("steps"))pins.put(step.path("occurrenceId").asText(),hash(step));
        if(response.path("current").asBoolean()){
            Path approval=flowPath(workflowId,definitionHash,flowBasis);
            if(Files.isRegularFile(approval,LinkOption.NOFOLLOW_LINKS))response.set("flowApproval",read(approval));
        }
        return response;
    }

    private void original(ObjectNode response,JsonNode definition,String id,List<Path> paths)throws Exception{
        if(paths.isEmpty())return;
        int first=paths.stream().mapToInt(p->number(p)).min().orElseThrow();
        if(first>definition.path("revision").asInt())return;
        JsonNode initial=read(revisionPath(id,first));
        ObjectNode basis=response.putObject("originalReading").put("revision",first)
                .put("definitionHash",initial.path("contentHash").asText());
        Path marker=storage.resolve("native-compositions").resolve(id).resolve(".studio-origin.json");
        Path file=marker.resolveSibling(".reviewed-reading.json");
        Path peer=storage.resolve("composer-workflows").resolve(id).resolve(".studio-origin.json");
        safe(marker);safe(peer);safe(file);
        if (Files.exists(file,LinkOption.NOFOLLOW_LINKS) ||
            Files.exists(marker,LinkOption.NOFOLLOW_LINKS) || Files.exists(peer,LinkOption.NOFOLLOW_LINKS)) {
            throw failure("REVIEW-SOURCE","Use the original application to review this workspace.");
        }
        Map<String,JsonNode> steps=new HashMap<>();
        for(JsonNode step:initial.path("steps"))steps.put(step.path("occurrenceId").asText(),step);
        ArrayNode changes=basis.putArray("changes");
        for(JsonNode step:definition.path("steps")){
            JsonNode before=steps.remove(step.path("occurrenceId").asText());
            if(!step.equals(before)){
                var change=changes.addObject().put("name",step.path("name").asText()).put("change",before==null?"Added":"Updated");
                if(before!=null)change.put("original",before.path("name").asText());
            }
        }
        for(JsonNode step:initial.path("steps"))if(steps.containsKey(step.path("occurrenceId").asText()))
            changes.addObject().put("name",step.path("name").asText()).put("change","Removed");
        for(String field:List.of("sequence","externalInputs","finalOutput"))if(!initial.path(field).equals(definition.path(field)))
            changes.addObject().put("change","Updated").put("name",switch(field){
                case "sequence"->"step order";case "externalInputs"->"contract inputs";default->"final output";});
    }

    private Path flowPath(String id,String version,String basis)throws Exception {
        Path path=storage.resolve("contract-flow-approvals").resolve(uuid(id)).resolve(version).resolve(basis+".json");
        safe(path);
        return path;
    }

    public boolean hasSavedCalculation(String id) throws Exception { return !revisions(uuid(id)).isEmpty(); }

    public ObjectNode requireCurrent(String id, String definitionHash, String basis) throws Exception {
        ObjectNode current = view(id, 0);
        if (!current.path("definitionHash").asText().equals(definitionHash) ||
                (basis != null && !current.path("flowBasis").asText().equals(basis))) throw conflict();
        if (basis != null) {
            for (JsonNode step : current.path("functions")) {
                JsonNode decisions = step.path("decisions");
                if (decisions.isEmpty()) decisions = step.path("earlierDecisions");
                if (!decisions.isEmpty() && decisions.get(decisions.size() - 1).path("decision").asText().equals("FLAG"))
                    throw failure("REVIEW-FLAG", "Resolve the flagged reading for " + step.path("name").asText() + " before approving the Rune code.");
            }
        }
        return current;
    }

    /** Context for a single rule. The browser supplies identities, never quotations or business facts. */
    ObjectNode ruleContext(JsonNode pin, JsonNode source, JsonNode rule) throws Exception {
        ObjectNode result = object();
        ArrayNode wording = result.putArray("wording");
        ArrayNode inputs = result.putArray("inputSources");
        ArrayNode consumers = result.putArray("usedBy");
        if (pin.isMissingNode() || pin.isNull()) return result;
        String id = uuid(pin.path("workflowId").asText());
        String occurrence = uuid(pin.path("occurrenceId").asText());
        String digest = digest(pin.path("definitionHash"));
        List<Path> paths = revisions(id);
        JsonNode definition = null;
        for (Path path : paths) {
            if (pin.path("revision").asInt() > 0 && number(path) != pin.path("revision").asInt()) continue;
            JsonNode version = read(path);
            if (version.path("contentHash").asText().equals(digest)) { definition = version; break; }
        }
        if (definition == null) throw failure("OWEN-SOURCE", "Reopen the rule from its saved calculation sequence.");
        JsonNode selected = null;
        Map<String,String> names = new HashMap<>();
        for (JsonNode port : definition.path("externalInputs")) names.put(port.path("id").asText(),port.path("name").asText());
        for (JsonNode step : definition.path("steps")) {
            String stepId = step.path("occurrenceId").asText();
            names.put(stepId,step.path("name").asText());
            if (stepId.equals(occurrence)) selected = step;
            if (readsFrom(step, occurrence)) consumers.add(step.path("name").asText());
        }
        if (selected == null || !selected.path("function").path("functionId").equals(source.path("functionId"))
                || (source.has("reference") && !selected.path("function").equals(source.path("reference"))))
            throw failure("OWEN-SOURCE", "This step uses a different saved function. Reopen it from the Canvas.");
        result.put("workflow",definition.path("name").asText()).set("workflowRevision",definition.path("revision"));
        result.put("step",selected.path("name").asText());
        result.put("contractResult",readsFrom(definition.path("finalOutput"),occurrence));
        for (JsonNode port : rule.path("rune").path("inputs")) {
            JsonNode binding = selected.path("reads").path(port.path("id").asText());
            String producer = binding.path("occurrenceId").asText(binding.path("inputId").asText());
            ObjectNode input = inputs.addObject().put("name",port.path("name").asText());
            input.put("origin",binding.path("kind").asText("unconnected"));
            if (names.containsKey(producer)) input.put("source",names.get(producer));
            String scope = selected.path("inputScopes").path(port.path("id").asText()).asText();
            if (!scope.isBlank()) input.put("scope",scope);
        }
        JsonNode plan = plan(definition,paths);
        if (plan.isEmpty()) plan = creationSource(definition,paths);
        JsonNode note = plan.path("components").path(occurrence);
        result.set("plannedOutcome",note.path("description"));
        result.set("scopeLimit",note.path("limitation"));
        JsonNode answers = note.path("agreementContext").path("authorClarifications");
        if (answers.isArray()) result.set("recordedAnswers",answers);
        for (JsonNode ref : references(note)) {
            if (!ref.has("passage") || wording.size() >= 12) continue;
            String label = String.join(" · ", java.util.stream.Stream.of("documentName","clause","blockId")
                    .map(key -> ref.path(key).asText()).filter(value -> !value.isBlank()).toList());
            wording.addObject().put("id",ref.path("id").asText()).put("label",label).put("quote",ref.path("quote").asText());
        }
        return result;
    }

    private static boolean readsFrom(JsonNode value,String occurrence) {
        if (value.path("kind").asText().equals("output") && value.path("occurrenceId").asText().equals(occurrence)) return true;
        for (JsonNode child : value) if (child.isContainerNode() && readsFrom(child,occurrence)) return true;
        return false;
    }

    private static void producer(JsonNode binding, LinkedHashSet<String> upstream) {
        if (binding.path("kind").asText().equals("output")) upstream.add(binding.path("occurrenceId").asText());
    }

    private ObjectNode plan(JsonNode definition, List<Path> paths) throws Exception {
        ObjectNode exact = plans.plan(definition);
        if (!exact.isEmpty()) return exact;
        for (Path path : paths) {
            if (number(path) >= definition.path("revision").asInt()) continue;
            JsonNode previous = read(path);
            if (!sameCalculation(previous, definition)) return exact;
            ObjectNode earlier = plans.plan(previous);
            if (!earlier.isEmpty() && sameSource(previous.path("sourceComposition"), definition.path("sourceComposition"))) return earlier;
        }
        return exact;
    }

    private static boolean sameCalculation(JsonNode previous, JsonNode definition) {
        for (String key : List.of("steps", "sequence", "externalInputs", "finalOutput", "profileLock"))
            if (!previous.path(key).equals(definition.path(key))) return false;
        return true;
    }

    /** Old first-pass jobs retained the preparation pin even when their review plan was not copied. */
    private ObjectNode creationSource(JsonNode definition, List<Path> paths) throws Exception {
        String id = definition.path("workflowId").asText();
        if (!id.equals(definition.path("sourceComposition").path("id").asText())) return object();
        Path receiptPath = storage.resolve("composer-creation-jobs").resolve(uuid(id)).resolve("current.json");
        safe(receiptPath);
        if (!Files.isRegularFile(receiptPath, LinkOption.NOFOLLOW_LINKS)) return object();
        ObjectNode job = read(receiptPath);
        int planRevision = job.path("planningRevision").asInt();
        int workflowRevision = job.path("workflowRevision").asInt();
        if (!job.path("compositionId").asText().equals(id) || planRevision < 1
                || workflowRevision < 1 || workflowRevision > definition.path("revision").asInt()) return object();

        Path savedPath = paths.stream().filter(path -> number(path) == workflowRevision).findFirst().orElse(null);
        if (savedPath == null) return object();
        JsonNode saved = workflowRevision == definition.path("revision").asInt() ? definition : read(savedPath);
        JsonNode source = saved.path("sourceComposition");
        if (!job.path("_savedDefinitionHash").equals(saved.path("contentHash"))
                || !source.equals(job.path("_definition").path("sourceComposition"))
                || !source.path("revision").equals(job.path("compositionRevision"))
                || !sameCalculation(saved, definition) || !sameSource(source, definition.path("sourceComposition"))) return object();

        Path composition = storage.resolve("native-compositions").resolve(id).resolve("revisions")
                .resolve(source.path("revision").asInt() + ".json");
        Path planPath = storage.resolve("composition-planning").resolve(id).resolve(planRevision + ".json");
        safe(composition);
        safe(planPath);
        if (!Files.isRegularFile(composition, LinkOption.NOFOLLOW_LINKS)
                || !Files.isRegularFile(planPath, LinkOption.NOFOLLOW_LINKS)
                || !read(composition).path("contentHash").equals(source.path("contentHash"))) return object();

        ObjectNode retained = read(planPath);
        if (retained.path("revision").asInt() != planRevision) return object();
        ObjectNode context = object();
        if (retained.path("extractedText").isArray()) context.set("documentBlocks", retained.path("extractedText"));
        if (retained.path("source").path("name").isTextual()) context.set("documentName", retained.path("source").path("name"));
        ObjectNode result = object();
        ObjectNode components = result.putObject("components");
        for (JsonNode step : definition.path("steps")) {
            String occurrence = step.path("occurrenceId").asText();
            JsonNode note = retained.path("components").path(occurrence);
            if (note.path("sourceReferences").isArray() && !note.path("sourceReferences").isEmpty()) {
                ObjectNode reviewNote = components.putObject(occurrence);
                reviewNote.set("sourceReferences", note.path("sourceReferences"));
                reviewNote.set("agreementContext", context);
            }
        }
        return result;
    }

    private boolean sameSource(JsonNode first, JsonNode second) throws Exception {
        if (first.isMissingNode() || second.isMissingNode() || !first.path("id").equals(second.path("id"))) return false;
        if (first.equals(second)) return true;
        Path directory = storage.resolve("native-compositions").resolve(uuid(first.path("id").asText())).resolve("revisions");
        Path before = directory.resolve(first.path("revision").asInt() + ".json");
        Path after = directory.resolve(second.path("revision").asInt() + ".json");
        safe(before);
        safe(after);
        if (!Files.isRegularFile(before) || !Files.isRegularFile(after)) return false;
        ObjectNode a = read(before), b = read(after);
        return a.path("contentHash").equals(first.path("contentHash"))
                && b.path("contentHash").equals(second.path("contentHash"))
                && a.path("composition").equals(b.path("composition"))
                && a.path("instruction").equals(b.path("instruction"));
    }

    private static ArrayNode references(JsonNode note) {
        ArrayNode result = JSON.createArrayNode();
        JsonNode context = note.path("agreementContext"), blocks = context.path("documentBlocks");
        for (JsonNode reference : note.path("sourceReferences")) {
            if (!reference.isObject()) continue;
            ObjectNode ref = reference.deepCopy();
            ref.put("id", hash(reference));
            for (JsonNode block : blocks) {
                if (!ref.path("blockId").equals(block.path("id"))) continue;
                String quote = ref.path("quote").asText().strip();
                String passage = block.path("text").asText();
                String normalized = passage.replaceAll("\\s+", " ").strip();
                if (!quote.isEmpty() && normalized.contains(quote.replaceAll("\\s+", " "))) {
                    ref.put("passage", passage);
                }
                for (String key : List.of("documentName", "documentRole"))
                    if (block.path(key).isTextual()) ref.set(key, block.path(key));
                break;
            }
            if (!ref.hasNonNull("documentName")) {
                String title = context.path("documentName").asText(context.path("title").asText());
                if (title.isBlank() && blocks.path(0).path("text").asText().contains("CREDIT SUPPORT ANNEX")) {
                    title = "Credit Support Annex";
                    ref.put("documentRole", "Agreement");
                }
                if (!title.isBlank()) ref.put("documentName", title);
            }
            if (!ref.hasNonNull("documentRole") && context.path("documentRole").isTextual())
                ref.set("documentRole", context.path("documentRole"));
            if (java.util.stream.StreamSupport.stream(result.spliterator(), false).noneMatch(r -> r.path("id").equals(ref.path("id"))))
                result.add(ref);
        }
        return result;
    }

    public ObjectNode record(String workflowId, JsonNode request) throws Exception {
        closed(request, "definitionHash", "occurrenceId", "basis", "decision", "referenceId", "note",
                "testId", "reportHash", "requestId", "expectedRevision");
        String id = uuid(workflowId), occurrence = uuid(request.path("occurrenceId").asText());
        String basis = digest(request.path("basis")), definitionHash = digest(request.path("definitionHash"));
        String requestId = uuid(request.path("requestId").asText());
        String requestHash = hash(request);
        Path directory = decisionDirectory(id, occurrence, basis, definitionHash);
        synchronized (DECISION_LOCK) {
            Files.createDirectories(directory);
            try (var channel = FileChannel.open(directory.resolve(".lock"), StandardOpenOption.CREATE,
                    StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS); var lock = channel.lock()) {
                ArrayNode history = JSON.createArrayNode();
                loadDecisions(directory, history);
                for (JsonNode decision : history) if (decision.path("requestId").asText().equals(requestId)) {
                    if (!decision.path("requestHash").asText().equals(requestHash)) throw conflict();
                    return (ObjectNode) decision;
                }
                if (!request.path("expectedRevision").isIntegralNumber() || request.path("expectedRevision").asInt() != history.size()) throw conflict();
                ObjectNode view = view(id, 0);
                if (!view.path("definitionHash").asText().equals(definitionHash)) throw conflict();
                JsonNode function = null;
                for (JsonNode step : view.path("functions")) if (step.path("id").asText().equals(occurrence)) function = step;
                if (function == null || !function.path("basis").asText().equals(basis)) throw conflict();
                String decision = request.path("decision").asText(), reference = request.path("referenceId").asText();
                String note = request.path("note").asText().strip();
                if (!List.of("AGREE", "FLAG").contains(decision) || note.length() > 2000 || decision.equals("FLAG") && note.isBlank())
                    throw failure("REVIEW-DECISION", "Choose Agree or enter a reason for the issue.");
                if (decision.equals("AGREE") && (function.path("assessment").asText().isBlank() ||
                        java.util.stream.StreamSupport.stream(function.path("references").spliterator(), false)
                                .noneMatch(ref -> ref.path("status").asText().equals("matched") && !ref.path("quote").asText().isBlank())))
                    throw failure("REVIEW-DECISION", "Record the missing wording or assessment as an issue.");
                if (!reference.isBlank() && java.util.stream.StreamSupport.stream(function.path("references").spliterator(), false)
                        .noneMatch(ref -> ref.path("id").asText().equals(reference))) throw conflict();
                ObjectNode receipt = object().put("schemaVersion", "friel-contract-logic-decision/1").put("workflowId", id)
                        .put("revision", history.size() + 1).put("definitionHash", definitionHash).put("occurrenceId", occurrence)
                        .put("basis", basis).put("decision", decision).put("note", note).put("referenceId", reference)
                        .put("requestId", requestId).put("requestHash", requestHash).put("recordedAt", Instant.now().toString());
                ObjectNode snapshot = ((ObjectNode) function).deepCopy();
                snapshot.remove(List.of("decisions", "earlierDecisions"));
                snapshot.path("references").forEach(ref -> ((ObjectNode) ref).remove("passage"));
                receipt.set("reading", snapshot);
                if (request.hasNonNull("testId")) {
                    String testId = uuid(request.path("testId").asText());
                    JsonNode report = tests.handle("GET", "composer-workflow/" + id + "/" + testId + "/result", object());
                    if (!report.path("reportHash").asText().equals(digest(request.path("reportHash")))
                            || !report.path("sourceHash").asText().equals(definitionHash)) throw conflict();
                    receipt.putObject("sample").put("testId", testId).put("runId", report.path("runId").asText())
                            .put("reportHash", report.path("reportHash").asText());
                }
                if (!workflows.current(id).path("definition").path("contentHash").asText().equals(definitionHash)) throw conflict();
                Path file = directory.resolve(receipt.path("revision").asInt() + ".json");
                write(file, receipt, true);
                return read(file);
            }
        }
    }

    private static RuneFunctions.Failure conflict() {
        return new RuneFunctions.Failure(409, "REVIEW-CONFLICT", "The saved review changed. Reopen the latest version and check your decision.");
    }

    private static String digest(JsonNode node) {
        String value = node.asText();
        if (!value.matches("[a-f0-9]{64}")) throw failure("REVIEW-PIN", "Choose an exact recorded version.");
        return value;
    }

    private Path decisionDirectory(String workflow, String occurrence, String basis, String version) throws Exception {
        Path path = storage.resolve("contract-logic-decisions").resolve(uuid(workflow)).resolve(version).resolve(uuid(occurrence)).resolve(basis);
        safe(path);
        return path;
    }

    private static void loadDecisions(Path directory, ArrayNode result) throws Exception {
        if (!Files.isDirectory(directory)) return;
        try (var paths = Files.list(directory)) {
            for (Path path : paths.filter(ContractLogicReview::numbered).sorted(Comparator.comparingInt(ContractLogicReview::number)).toList())
                result.add(read(path));
        }
    }

    private Path revisionPath(String id, int revision) throws Exception {
        Path path = storage.resolve("composer-workflows").resolve(id).resolve("revisions").resolve(revision + ".json");
        safe(path);
        if (!Files.isRegularFile(path)) throw new RuneFunctions.Failure(404, "REVIEW-SAVED", "This saved version is unavailable.");
        return path;
    }

    private List<Path> revisions(String id) throws Exception {
        Path directory = storage.resolve("composer-workflows").resolve(id).resolve("revisions");
        safe(directory);
        if (!Files.isDirectory(directory)) return List.of();
        try (var paths = Files.list(directory)) {
            return paths.filter(ContractLogicReview::numbered).sorted(Comparator.comparingInt(ContractLogicReview::number).reversed()).toList();
        }
    }

    private static boolean numbered(Path path) { return path.getFileName().toString().matches("[1-9][0-9]{0,8}\\.json"); }
    private static int number(Path path) { return Integer.parseInt(path.getFileName().toString().split("\\.")[0]); }
}
