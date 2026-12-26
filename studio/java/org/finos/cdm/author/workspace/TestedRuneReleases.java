package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.finos.cdm.author.compiler.ContractExports;
import org.finos.cdm.author.function.NativeRuneExecution;
import org.finos.cdm.author.function.RuneFunctions;

import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Publishes only the saved source bytes that passed a named run and a human approval. */
public final class TestedRuneReleases {
    // Approval policy is separate from the format and validation of an individual replay.
    private static final String APPROVAL_POLICY = "friel-community-approval/1";
    private static final int MAX_SOURCE = 128 * 1024 * 1024;
    private static final int MAX_PACKAGE_RECORD = 32 * 1024 * 1024;
    private static final int MAX_JOBS = 24;

    private final Path root;
    private final ContractLogicReview logic;
    private final ContractTests tests;
    private final ContractExports exports;
    private final Executor executor;
    private final LinkedHashMap<Check, ObjectNode> jobs = new LinkedHashMap<>();
    private record Check(String id, String definition, String test) {}

    public TestedRuneReleases(Path workspace, ContractLogicReview logic, ContractTests tests, ContractExports exports, Executor executor) {
        this.root = workspace.resolve("tested-rune");
        this.logic = logic;
        this.tests = tests;
        this.exports = exports;
        this.executor = executor;
    }

    // The submission and the published receipt are durable. Only the wait for the runner is transient.
    private final java.util.concurrent.ScheduledExecutorService waiting =
            java.util.concurrent.Executors.newSingleThreadScheduledExecutor(task -> {
                Thread thread = new Thread(task, "friel-runner-watch");
                thread.setDaemon(true);
                return thread;
            });
    private final Set<Check> watching = java.util.concurrent.ConcurrentHashMap.newKeySet();

    public void close() { waiting.shutdownNow(); }

    public void follow(String id, String version, String testId) {
        Check key = key(id, version, testId);
        if (watching.add(key)) waitForRun(key, 0);
    }

    private void waitForRun(Check key, int attempt) {
        waiting.schedule(() -> {
            boolean rescheduled = false;
            try {
                ObjectNode report = tests.recordedBatchReport("composer-workflow",key.id(),key.test());
                if (!report.path("sourceHash").asText().equals(key.definition())) return;
                String comparison = report.at("/comparison/status").asText();
                if (Set.of("RUNNING","QUEUED").contains(report.path("status").asText()) || comparison.equals("CHECKING_WORDING")) {
                    if (attempt < 900) {
                        waitForRun(key, attempt + 1);
                        rescheduled = true;
                    }
                } else if (!report.has("batchId") && !ContractTestScope.local(report.path("testSchema")) && (report.path("status").asText().equals("COMPLETED")||report.at("/conditionEvidence/matched").asBoolean())
                        && Set.of("MATCHES","NOT_REQUESTED").contains(comparison)) {
                    start(key.id(), object().put("definitionHash",key.definition()).put("testId",key.test())
                            .put("reportHash",report.path("reportHash").asText()));
                }
            } catch (RuneFunctions.Failure failure) {
                // Export shares a single worker with a synchronous handoff. If another
                // case is compiling, keep this check queued and revalidate before retrying.
                if ("RUNE-BUSY".equals(failure.code) && attempt < 900 && !waiting.isShutdown()) {
                    waitForRun(key, attempt + 1);
                    rescheduled = true;
                }
            } catch (Exception interrupted) {
                // An unfinished check remains retryable from its original immutable submission.
            } finally {
                if (!rescheduled) watching.remove(key);
            }
        }, attempt == 0 ? 100 : 900, java.util.concurrent.TimeUnit.MILLISECONDS);
    }

    /** Persist the exact set reviewed, excluding scratch calculations, batch cases and linked predecessors. */
    private ArrayNode currentCases(JsonNode model) {
        Set<String> replaced = new java.util.HashSet<>();
        for (JsonNode item : model.path("samples"))
            if (!item.has("batchId") && !item.has("variationOf") && item.has("replacesTest"))
                replaced.add(item.path("replacesTest").asText());
        ArrayNode current = JSON.createArrayNode();
        for (JsonNode item : model.path("samples"))
            if (!item.has("batchId") && !item.has("variationOf") && !replaced.contains(item.path("id").asText()))
                current.add(item);
        return current;
    }

    /** Read only. No provider request, compilation or approval is initiated by a status lookup. */
    public ObjectNode readiness(String id) throws Exception {
        return assess(id,logic.view(id,0),"",true);
    }

    ObjectNode batchReadiness(String id,String batchId) throws Exception {
        return assess(id,logic.view(id,0),uuid(batchId),false);
    }

    static String selectionIssue(JsonNode model, JsonNode definition) {
        return model.path("originalReading").has("business") || model.path("originalReading").has("independentReview")
            ? "This workspace requires its original review environment." : "";
    }

    private ObjectNode assess(String id,JsonNode model,String batchId,boolean published) throws Exception {
        return assess(id,model,batchId,published,false,APPROVAL_POLICY);
    }

    private ObjectNode assess(String id,JsonNode model,String batchId,boolean published,boolean historical,String policy) throws Exception {
        boolean legacy = !APPROVAL_POLICY.equals(policy);
        String version = model.path("definitionHash").asText();
        ObjectNode state = object().put("definitionHash",version).put("flowBasis",model.path("flowBasis").asText())
                .put("revision",model.path("revision").asInt()).put("name",model.path("name").asText());
        ArrayNode cases = state.putArray("cases");
        if(model.has("originalReading"))state.set("originalReading",model.path("originalReading"));
        ArrayNode reviewed=state.putArray("reviewedSteps");
        for(JsonNode step:model.path("functions")){
            var row=reviewed.addObject();
            for(String field:java.util.List.of("id","name","assessment","limitation","references","output"))
                if(step.has(field))row.set(field,step.path(field));
        }
        ObjectNode approved = published?approval(id,model):null;
        state.put("policy",policy).put("coverageAdvisory",!legacy);
        if(!batchId.isEmpty())state.put("batchId",batchId);
        if (approved != null) {
            state.set("approval",approved);
            state.put("policy",approved.path("policy").asText("friel-contract-evidence/1"));
            state.put("coverageAdvisory",APPROVAL_POLICY.equals(state.path("policy").asText()));
        }
        for (JsonNode run : model.path("runs")) {
            if (!run.has("variationOf") && !run.has("batchId") && !run.path("definitionHash").asText().equals(version)) {
                state.put("previous",run.path("id").asText());
                break;
            }
        }
        for (JsonNode step : model.path("functions")) {
            JsonNode decisions = step.path("decisions");
            if (decisions.isEmpty()) decisions = step.path("earlierDecisions");
            if (!decisions.isEmpty() && decisions.get(decisions.size()-1).path("decision").asText().equals("FLAG"))
                return state.put("status","FLAGGED").put("step",step.path("id").asText()).put("detail",step.path("name").asText());
        }
        if (!model.path("gaps").isEmpty()) {
            JsonNode gap=model.path("gaps").path(0);
            return state.put("status","INCOMPLETE").put("step",gap.path("occurrenceId").asText())
                    .put("detail",gap.path("message").asText("Complete the remaining rules in Design Studio."));
        }
        JsonNode schema=approved==null?tests.describe(object().put("kind","composer-workflow").put("id",id)):null;
        if(schema!=null&&(!version.equals(schema.path("sourceHash").asText())||!schema.path("ready").asBoolean()
                ||!schema.at("/view/validation/ready").asBoolean()||schema.path("outputs").size()!=1
                ||!schema.at("/outputs/0/source").equals(schema.at("/sourceDefinition/finalOutput"))))
            return state.put("status","INCOMPLETE").put("detail","Complete the contract and select its final result in Design Studio.");
        if (!historical && schema != null) {
            String issue = selectionIssue(model,schema.path("sourceDefinition"));
            if (!issue.isEmpty()) return state.put("status","INCOMPLETE").put("detail",issue);
        }
        ArrayNode evidence = JSON.createArrayNode();
        String source = "";
        Set<String> covered = new java.util.HashSet<>();
        Set<String> witnesses=new java.util.LinkedHashSet<>();
        ObjectNode obligations=object();
        if(schema!=null&&!historical)obligations.setAll((ObjectNode)schema.path("requiredEvidence"));
        ObjectNode witnessMap=state.putObject("witnesses");
        ObjectNode checks=state.putObject("obligations");
        checks.setAll(obligations);
        if(model.has("approvalUnavailable"))state.put("approvalUnavailable",true);
        ArrayNode active=currentCases(model);
        if(!batchId.isEmpty())for(JsonNode item:model.path("samples"))
            if(batchId.equals(item.path("batchId").asText()))active.add(item);
        boolean batchIncluded=batchId.isEmpty();
        FixedTermEvidence.Receipt fixedReceipt = null;
        ArrayNode guidanceInputs = JSON.createArrayNode();
        for (JsonNode sample : active) {
            String testId = sample.path("id").asText();
            ObjectNode row = cases.addObject().put("testId",testId).put("name",sample.path("name").asText());
            if (sample.has("replacesTest")) row.set("replacesTest",sample.path("replacesTest"));
            ObjectNode report;
            try {
                report = tests.recordedBatchReport("composer-workflow",id,testId);
            } catch (Exception unreadable) {
                row.put("status","UNAVAILABLE");
                continue;
            }
            if (!report.path("sourceHash").asText().equals(version)) throw conflict();
            String comparison = report.at("/comparison/status").asText();
            row.set("testScope",ContractTestScope.request(report.at("/testSchema/testScope")));
            if(ContractTestScope.local(report.path("testSchema")))throw conflict();
            row.put("comparison",comparison).put("reportHash",report.path("reportHash").asText());
            for (String key : java.util.List.of("wholeOutput","expectation"))
                if (report.hasNonNull(key)) {
                    JsonNode item=report.path(key);
                    ObjectNode brief=row.putObject(key).put("present",item.path("present").asBoolean());
                    JsonNode value = item.path("actual");
                    if (value.isValueNode()) brief.set("actual",value);
                    else if ("87c21e55-2abe-427d-9ca2-000000000003".equals(value.path("typeId").asText())) {
                        JsonNode amount=value.at("/fields/87c21e55-2abe-427d-9ca2-000000000004");
                        String currency=value.at("/fields/87c21e55-2abe-427d-9ca2-000000000005/fields/87c21e55-2abe-427d-9ca2-000000000002").asText();
                        if(amount.isValueNode() && currency.matches("[A-Z]{3}"))
                            brief.put("display",currency+" "+amount.asText());
                    }
                }
            JsonNode output=report.at("/testSchema/finalContract");
            String unit=output.path("unit").asText();
            for (JsonNode alias:report.at("/testSchema/finalLocalTypes")) {
                if (!alias.path("id").equals(output.path("type")) || !"typeAlias".equals(alias.path("kind").asText())) continue;
                String name=alias.path("name").asText();
                if ("Percentage as fraction".equals(name)) unit="%";
                if (name.matches("Amount in [A-Z]{3}")) unit=name.substring(name.length()-3);
            }
            row.put("unit",unit).put("output",output.path("name").asText());
            // Only summarise comparable scalars. Keep structured and missing outcomes in the inspector.
            if (comparison.equals("DIFFERENT") && report.at("/expectation/present").asBoolean()
                    && report.at("/wholeOutput/present").asBoolean()) {
                String type=output.path("type").asText();
                for (JsonNode alias:report.at("/testSchema/finalLocalTypes"))
                    if (alias.path("id").asText().equals(type) && "typeAlias".equals(alias.path("kind").asText()))
                        type=alias.path("type").asText();
                String a=report.at("/wholeOutput/actual").asText(), b=report.at("/expectation/actual").asText();
                if (Set.of("number","int","integer").contains(type)
                        && a.matches("-?[0-9]+([.][0-9]+)?") && b.matches("-?[0-9]+([.][0-9]+)?")) {
                    var delta=new java.math.BigDecimal(a).subtract(new java.math.BigDecimal(b));
                    String suffix=unit.isEmpty()?"":" "+unit;
                    if ("%".equals(unit)) {
                        delta=delta.movePointRight(2);
                        suffix=delta.abs().compareTo(java.math.BigDecimal.ONE)==0?" percentage point":" percentage points";
                    }
                    if (delta.signum()!=0) row.put("difference",delta.abs().stripTrailingZeros().toPlainString()+suffix
                            +(delta.signum()>0?" above":" below")+" the expected result");
                }
            }
            String run = report.path("status").asText();
            row.set("runId", report.path("runId"));
            if (ContractTests.busyRefusal(report)) row.put("busyBeforeDispatch", true);
            if (Set.of("QUEUED","RUNNING").contains(run) || comparison.equals("CHECKING_WORDING")) {
                row.put("status","RUNNING");
                continue;
            }
            boolean negative=report.at("/conditionEvidence/matched").asBoolean();
            boolean admission=report.path("status").asText().equals("INPUT_ERROR");
            row.put("execution",run).put("business",comparison);
            row.put("businessVerified",ContractTestEvidence.qualified(report));
            if(report.at("/evidencePlan/review").isObject())row.set("review",report.at("/evidencePlan/review"));
            row.put("ran", !admission && !report.path("components").isEmpty()
                    && (run.equals("COMPLETED")||run.equals("FAILED")||run.equals("REJECTED")));
            row.put("rune",admission?"NOT_EXECUTED":"UNTESTED");
            if(report.has("conditionEvidence"))row.set("conditionEvidence",report.path("conditionEvidence"));
            if(report.has("inputError"))row.set("inputError",report.path("inputError"));
            if(!run.equals("COMPLETED")&&!negative&&!admission){
                row.put("status","FAILED_RUN");
                continue;
            }
            if(!Set.of("MATCHES","NOT_REQUESTED").contains(comparison)){
                row.put("status",comparison.equals("NEEDS_REVIEW")?"UNVERIFIED":"DIFFERENT");
                continue;
            }
            ObjectNode check;
            try { check=admission?object().put("status","NOT_EXECUTED"):status(id,version,testId); }
            catch(Exception invalid){row.put("status","UNAVAILABLE");continue;}
            String phase=check.path("status").asText();
            if(phase.equals("UNTESTED")&&watching.contains(key(id,version,testId)))phase="QUEUED";
            row.put("rune",phase);
            if(check.has("message"))row.set("message",check.path("message"));
            if(comparison.equals("NOT_REQUESTED")&&!ContractTestEvidence.reviewable(report)){
                // Legacy scratch runs are never evidence. A failed check still needs attention.
                row.put("status",phase.equals("FAILED")?"FAILED":"EXPLORATORY");
                continue;
            }
            if(!ContractTestEvidence.reviewable(report)){
                row.put("status","UNVERIFIED").put("message","Review this result and rerun the whole contract.");
                continue;
            }
            if(sample.has("batchId"))batchIncluded=true;
            JsonNode plan=report.path("evidencePlan");
            if(schema!=null&&(!schema.path("sourceRevision").equals(plan.path("revision"))
                    ||!schema.path("policyHash").equals(report.at("/testSchema/policyHash"))
                    ||!schema.path("executionDefinition").equals(report.at("/testSchema/executionDefinition"))
                    ||!(historical?ContractTestEvidence.obligations(schema,false):schema.path("requiredEvidence")).equals(plan.path("obligations")))){
                row.put("status","INCONSISTENT");continue;
            }
            if (!historical && schema != null) {
                try { TestBindings.captured(schema,report.path("testSchema")); }
                catch (RuneFunctions.Failure changed) { row.put("status","INCONSISTENT"); continue; }
            }
            if(!historical&&schema!=null&&!ContractTestScope.pin(schema).equals(plan.path("execution"))){
                row.put("status","UNVERIFIED").put("message","Rerun this earlier test to record its execution scope.");
                continue;
            }
            if(obligations.isEmpty())obligations.setAll((ObjectNode)plan.path("obligations"));
            if(!obligations.equals(plan.path("obligations"))){
                row.put("status","INCONSISTENT");continue;
            }
            ObjectNode pin=evidence.addObject().put("testId",testId).put("suiteHash",plan.path("suiteHash").asText())
                .put("reportHash",report.path("reportHash").asText());
            if(!historical){
                for(String field:java.util.List.of("inputHash","expectationHash","expectationRevision","basisHash","comparison","outcome","replacesTest","caseHash"))
                    if(plan.has(field))pin.set(field,plan.path(field));
                if(plan.has("reviewMode"))pin.set("reviewMode",plan.path("reviewMode"));
                pin.put("reviewHash",hash(plan.path("review")));
                if(plan.has("replacesTest")){
                    JsonNode original=tests.recordedBatchReport("composer-workflow",id,plan.path("replacesTest").asText());
                    if(!original.path("sourceHash").asText().equals(version))throw conflict();
                    pin.set("previousReport",original.path("reportHash"));
                }
            }
            if(admission){
                if(!tests.admissionCurrent(report)){row.put("status","INCONSISTENT");continue;}
                row.put("status","ADMISSION").put("message","Input rejected before execution. No executable path covered.");
                continue;
            }
            row.put("status",phase);
            if(!phase.equals("TESTED"))continue;
            Check key=key(id,version,testId);
            try{
                sameReport(key,check,verifiedReport(key,report.path("reportHash").asText()));
                ObjectNode candidate=checkedCandidate(key,check);
                checkedBytes(proofDirectory(key).resolve("source.bin"),check.path("sourceHash").asText(),MAX_SOURCE);
                if(source.isEmpty())source=check.path("sourceHash").asText();
                if(!source.equals(check.path("sourceHash").asText())||!check.path("policy").asText().equals(ContractTestEvidence.POLICY)
                    ||!check.path("suiteHash").equals(plan.path("suiteHash"))){
                    row.put("status","INCONSISTENT");continue;
                }
                if(!historical){
                    JsonNode compiler=candidate.at("/checks/compilerEvidence");
                    JsonNode actual=compiler.at("/comparisons/0");
                    if(!compiler.path("compiled").asBoolean()||!compiler.path("generatedJavaCompiled").asBoolean()
                        ||!compiler.path("containerCleanupVerified").asBoolean()||!compiler.path("nativeInvocationPerformed").asBoolean()
                        ||!"MATCHES".equals(actual.path("status").textValue())||!actual.path("runId").equals(report.path("runId"))
                        ||!actual.path("runHash").equals(report.path("reportHash")))throw conflict();
                    if(!plan.at("/execution/functions").isEmpty()&&!actual.has("executionTrace")
                        &&!candidate.path("manifest").path("functions").isEmpty()
                        &&requiresObservation(report))throw conflict();
                    pin.put("toolchain",hash(compiler.path("compilerSourcePins"))).put("runtime",compiler.path("image").asText())
                        .put("compilerVersion",compiler.path("runeVersion").asText()).put("comparisonReceipt",hash(actual))
                        .put("sourceHash",source).set("buildHash",check.path("buildHash"));
                    if(actual.has("executionTrace"))row.set("observed",actual.path("executionTrace"));
                }
                var verifiedRows=tests.verifiedRows(id,report);
                var seen=ContractTestEvidence.witnessed(report,verifiedRows);
                if (legacy && !historical && schema != null && "COMPLETED".equals(run)) {
                    guidanceInputs.add(report.path("inputs"));
                    if (fixedReceipt == null && seen.contains("positive"))
                        fixedReceipt = new FixedTermEvidence.Receipt(check, candidate, report, verifiedRows);
                }
                for(String obligation:ContractTestEvidence.keys(obligations))if(seen.contains(obligation)){
                    witnesses.add(obligation);
                    witnessMap.withArray(obligation).add(testId);
                }
            }catch(Exception invalid){
                row.put("status","UNAVAILABLE");continue;
            }
            if(!negative && run.equals("COMPLETED") && !state.has("primaryTest"))state.put("primaryTest",testId);
            row.put("proofHash",check.path("contentHash").asText());
            pin.set("proofHash",check.path("contentHash"));
            for(JsonNode alternative:check.path("alternatives")){
                String path=alternative.path("occurrenceId").asText()+"/"+alternative.path("alternativeId").asText();
                covered.add(path);
                witnessMap.withArray("route/"+path).add(testId);
            }
        }
        ArrayNode missing = state.putArray("missing"), matched = state.putArray("covered");
        if (approved != null) {
            covered.clear();
            for (JsonNode replay : approved.path("verifiedReplays")) for (JsonNode a : replay.path("alternatives"))
                covered.add(a.path("occurrenceId").asText()+"/"+a.path("alternativeId").asText());
        }
        // The execution plan and the selected alternatives have separate
        // witnesses. Show both in the denominator, using only the approved
        // set for a signed review. Never rewrite its historical manifest.
        boolean showRoutes=approved==null||approved.at("/manifest/witnesses").isObject();
        if(approved!=null&&showRoutes){
            checks.setAll((ObjectNode)approved.at("/manifest/obligations"));
            state.set("witnesses",approved.at("/manifest/witnesses"));
        }
        for (JsonNode choice : model.path("choices")) for (JsonNode alt : choice.path("alternatives")) {
            String path=choice.path("occurrenceId").asText()+"/"+alt.path("id").asText();
            if(showRoutes)checks.put("route/"+path,"Route · "+alt.path("name").asText());
            boolean found=covered.contains(path);
            (found ? matched : missing).add(alt.path("name").asText());
        }
        // Keep compiler safeguards and comparison boundaries out of the author's review.
        ArrayNode outcomes=state.putArray("authoredOutcomes");
        for(String path:ContractTestEvidence.keys(checks)){
            if(!path.startsWith("route/") &&
               !path.matches("[^/]+/(set|aliases|additions)/.*/((rules|cases)/[0-9]+|otherwise)") &&
               !path.matches("[^/]+/set/expression/(true|false)"))continue;
            ObjectNode outcome=outcomes.addObject().put("id",path).put("label",checks.path(path).asText());
            JsonNode matches=state.path("witnesses").path(path);
            if(matches.isArray())outcome.set("tests",matches);
            else outcome.putArray("tests");
        }
        // Impossibility is established by the binding of this version and a verified
        // replay. It never becomes an observed witness or discharges a route.
        ObjectNode impossible = state.putObject("impossible");
        ObjectNode reachable = state.putObject("reachable");
        reachable.setAll(checks);
        if (approved != null) {
            if (approved.at("/manifest/impossible") instanceof ObjectNode pinned) {
                impossible.setAll(pinned);
                state.set("fixedChecks", pinned.deepCopy());
                for (String key : ContractTestEvidence.keys(pinned)) reachable.remove(key);
            }
            return state.put("status","APPROVED");
        }
        if (legacy && !historical && schema != null && witnesses.size() < obligations.size()) {
            ObjectNode details = FixedTermEvidence.explain(schema, model, witnesses, fixedReceipt);
            state.set("fixedChecks", details);
            if (fixedReceipt != null && witnesses.contains("positive") && state.has("primaryTest"))
                for (String key : ContractTestEvidence.keys(details)) {
                    JsonNode entry = details.path(key);
                    if (obligations.has(key) && !witnessMap.has(key) && !"positive".equals(key)
                            && !key.startsWith("route/") && "FIXED".equals(entry.path("status").asText())
                            && key.equals(entry.path("obligation").asText())) {
                        impossible.set(key, entry);
                        reachable.remove(key);
                    }
                }
        }
        for(String obligation:ContractTestEvidence.keys(obligations))
            if(!witnesses.contains(obligation) && !impossible.has(obligation))missing.add(obligations.path(obligation));
        state.put("checkedCases",evidence.size());
        if (legacy && !historical && schema != null && !missing.isEmpty())
            state.set("testGuidance", TestGuidance.describe(schema, reachable, witnesses, guidanceInputs));
        if(!batchIncluded)return state.put("status","UNVERIFIED");
        for (String problem : java.util.List.of("DIFFERENT","FAILED_RUN","UNVERIFIED","UNAVAILABLE","INCONSISTENT","FAILED","RUNNING","CHECKING","QUEUED","UNTESTED"))
            for (JsonNode row:cases) if (row.path("status").asText().equals(problem))
                return state.put("status",problem).put("testId",row.path("testId").asText());
        if (cases.isEmpty()) return state.put("status","NEW");
        if(evidence.isEmpty())return state.put("status","UNCHECKED");
        if(!state.has("primaryTest"))return state.put("status","UNCHECKED");
        if(legacy && !missing.isEmpty())return state.put("status","MISSING");
        ObjectNode manifest=object().put("policy",policy).put("definitionHash",version)
                .put("flowBasis",model.path("flowBasis").asText()).put("revision",model.path("revision").asInt())
                .put("batchId",batchId).put("sourceHash",source);
        manifest.set("cases",evidence);manifest.set("obligations",obligations);
        if(!historical){
            manifest.put("format",ContractTestScope.VERSION);
            manifest.set("execution",ContractTestScope.pin(schema));
            manifest.set("witnesses",witnessMap);
            // Keep byte-for-byte compatibility with all previously approvable manifests.
            if (!impossible.isEmpty()) manifest.set("impossible",impossible.deepCopy());
            manifest.put("reviewBasis",hash(model.path("stepHashes")));
            if(model.has("originalReading"))manifest.put("originalReadingHash",hash(model.path("originalReading")));
        }
        state.set("manifest",manifest);
        return state.put("status","READY").put("evidenceHash",hash(manifest));
    }

    private static boolean requiresObservation(JsonNode report){
        for(JsonNode step:report.at("/definition/steps"))
            if("definition".equals(step.at("/function/kind").asText()))return true;
        return false;
    }

    /**
     * A completed Composer report supplies the exact input values and typed expected output for an independent Rune replay.
     * The caller can select the report, but cannot supply materials to the compiler or a purported compiler result.
     */
    public ObjectNode start(String id, JsonNode request) throws Exception {
        closed(request, "definitionHash", "testId", "reportHash");
        Check key = key(id, request.path("definitionHash").asText(), request.path("testId").asText());
        String reportHash = digest(request.path("reportHash").asText());
        logic.requireCurrent(key.id(), key.definition(), null);
        ObjectNode report = verifiedReport(key, reportHash);
        synchronized (jobs) {
            ObjectNode receipt = proof(key);
            if (receipt != null) {
                sameReport(key, receipt, report);
                return receipt;
            }
            ObjectNode pending = jobs.get(key);
            if (active(pending)) return pending.deepCopy();
            if (jobs.size() >= MAX_JOBS) jobs.entrySet().removeIf(entry -> !active(entry.getValue()));
            if (jobs.size() >= MAX_JOBS)
                throw new RuneFunctions.Failure(429, "RUNE-BUSY", "Rune testing is busy. Try again shortly.");
            ObjectNode queued = progress(key, "QUEUED").put("reportHash", reportHash);
            jobs.put(key, queued);
            try {
                executor.execute(() -> check(key, report));
            } catch (RejectedExecutionException busy) {
                jobs.remove(key);
                throw new RuneFunctions.Failure(429, "RUNE-BUSY", "Rune testing is busy. Try again shortly.");
            }
            return queued.deepCopy();
        }
    }

    public ObjectNode status(String id, String definition, String test) throws Exception {
        Check key = key(id, definition, test);
        synchronized (jobs) {
            ObjectNode receipt = proof(key);
            if (receipt != null) return receipt;
            ObjectNode pending = jobs.get(key);
            return pending == null ? progress(key, "UNTESTED") : pending.deepCopy();
        }
    }

    private void check(Check key, ObjectNode report) {
        synchronized (jobs) {
            jobs.put(key, progress(key, "CHECKING").put("reportHash", report.path("reportHash").asText()));
        }
        try {
            ContractExports.TestedPackage checked = exports.testPackage(key.id(), report);
            byte[] candidate = JSON.writeValueAsBytes(checked.candidate());
            if (candidate.length > MAX_PACKAGE_RECORD || checked.source().length > MAX_SOURCE)
                throw failure("RUNE-LIMIT", "The tested Rune package exceeds the size limit.");
            JsonNode code = checked.candidate();
            ObjectNode receipt = progress(key, "TESTED")
                    .put("schemaVersion", "friel-tested-rune/1")
                    .put("verifiedAt", Instant.now().toString())
                    .put("revision", report.path("sourceRevision").asInt())
                    .put("runId", report.path("runId").asText())
                    .put("reportHash", report.path("reportHash").asText())
                    .put("inputHash", hash(report.path("inputs")))
                    .put("resultHash", hash(report.path("wholeOutput")))
                    .put("buildHash", code.path("buildHash").asText())
                    .put("bundleHash", code.path("bundleHash").asText())
                    .put("candidateHash", NativeRuneExecution.hash(candidate))
                    .put("sourceHash", NativeRuneExecution.hash(checked.source()));
            if(report.has("evidencePlan"))receipt.put("policy",ContractTestEvidence.POLICY)
                .put("suiteHash",report.at("/evidencePlan/suiteHash").asText());
            receipt.set("downloads", code.path("downloads").deepCopy());
            if(WorkflowChoices.routed(report.path("sourceDefinition")))
                receipt.set("alternatives", selectedAlternatives(report));
            publish(key, receipt, candidate, checked.source());
            synchronized (jobs) { jobs.remove(key); }
        } catch (Exception failure) {
            String code = failure instanceof RuneFunctions.Failure known ? known.code : "RUNE-TEST";
            String message = failure instanceof RuneFunctions.Failure known ? known.getMessage() : "Friel could not test the Rune code. Try again.";
            synchronized (jobs) {
                jobs.put(key, progress(key, "FAILED").put("reportHash", report.path("reportHash").asText())
                        .put("code", code).put("message", message));
            }
        }
    }

    private void publish(Check key, ObjectNode receipt, byte[] payload, byte[] source) throws Exception {
        Path directory = proofDirectory(key);
        Files.createDirectories(directory);
        Path lock = directory.resolve(".lock");
        safe(lock);
        // The marker is published last. A stopped worker leaves only incomplete bytes that a retry can replace.
        synchronized (jobs) {
            try (var channel = FileChannel.open(lock, StandardOpenOption.CREATE, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
                 var ignored = channel.lock()) {
                if (proof(key) != null) return;
                saveBytes(directory.resolve("package.json"), payload);
                saveBytes(directory.resolve("source.bin"), source);
                write(directory.resolve("test.json"), receipt, true);
            }
        }
    }

    public ObjectNode approve(String id, JsonNode request) throws Exception {
        return approve(id, request, null);
    }

    ObjectNode approveBatch(String id, JsonNode request, JsonNode replays) throws Exception {
        return approve(id, request, replays);
    }

    void validateReplays(String id,String definition,JsonNode replays,String source)throws Exception{
        if(!replays.isArray()||replays.isEmpty())throw conflict();
        for(JsonNode replay:replays){
            Check item=key(id,definition,replay.path("testId").asText());
            ObjectNode evidence=requiredProof(item);
            if(!replay.path("status").asText().equals("TESTED")||!evidence.path("contentHash").equals(replay.path("contentHash"))
                || !source.equals(evidence.path("sourceHash").asText()))throw conflict();
            sameReport(item,evidence,verifiedReport(item,replay.path("reportHash").asText()));
            checkedBytes(proofDirectory(item).resolve("source.bin"),source,MAX_SOURCE);
            checkedCandidate(item,evidence);
        }
    }

    // Only receipts issued under the earlier policy require all routes.
    private void requireLegacyAlternatives(JsonNode model,JsonNode receipts) throws Exception {
        java.util.Set<String> verified=new java.util.HashSet<>();
        for(JsonNode r:receipts)for(JsonNode a:r.path("alternatives"))
            verified.add(a.path("occurrenceId").asText()+"/"+a.path("alternativeId").asText());
        for(JsonNode c:model.path("choices"))for(JsonNode a:c.path("alternatives"))
            if(!verified.contains(c.path("occurrenceId").asText()+"/"+a.path("id").asText()))
                throw new RuneFunctions.Failure(409,"RUNE-ROUTE","Replay every alternative on this version before approving the whole contract.");
    }

    private ObjectNode approve(String id, JsonNode request, JsonNode replays) throws Exception {
        boolean batch=replays!=null;
        closed(request, "definitionHash", "flowBasis", "testId", "reportHash", "proofHash", "evidenceHash");
        Check key = key(id, request.path("definitionHash").asText(), request.path("testId").asText());
        String basis = digest(request.path("flowBasis").asText());
        String reportHash = digest(request.path("reportHash").asText());
        String proofHash = digest(request.path("proofHash").asText());
        logic.requireCurrent(key.id(), key.definition(), basis);
        ObjectNode report = verifiedReport(key, reportHash);
        if (report.has("batchId") && !batch)
            throw new RuneFunctions.Failure(409, "RUNE-BATCH-REVIEW", "Approve this test from its Owen test batch.");
        ObjectNode proof = requiredProof(key);
        sameReport(key, proof, report);
        if (!proof.path("contentHash").asText().equals(proofHash)) throw conflict();
        checkedBytes(proofDirectory(key).resolve("source.bin"), proof.path("sourceHash").asText(), MAX_SOURCE);
        checkedCandidate(key, proof);
        ObjectNode selected=logic.requireCurrent(key.id(),key.definition(),basis);
        String batchId=batch?uuid(report.path("batchId").asText()):"";
        ObjectNode decision=assess(id,selected,batchId,false);
        if(!"READY".equals(decision.path("status").asText()))
            throw new RuneFunctions.Failure(409,"RUNE-EVIDENCE","Run a successful whole-contract test, resolve any issues and wait for the generated code to match.");
        if(!"COMPLETED".equals(report.path("status").asText()))throw conflict();
        if(!decision.path("evidenceHash").equals(request.path("evidenceHash")))throw conflict();
        ArrayNode receipts=JSON.createArrayNode();
        boolean included=false;
        Set<String> expectedBatch=new java.util.HashSet<>();
        for(JsonNode item:decision.path("cases")){
            if(!item.hasNonNull("proofHash"))continue;
            String tid=item.path("testId").asText();
            if(tid.equals(key.test()))included=true;
            ObjectNode receipt=requiredProof(key(id,key.definition(),tid));
            if(!receipt.path("contentHash").equals(item.path("proofHash")))throw conflict();
            receipts.add(receipt);
            if(batch)for(JsonNode sample:selected.path("samples"))
                if(sample.path("id").asText().equals(tid)&&batchId.equals(sample.path("batchId").asText()))expectedBatch.add(tid);
        }
        if(!included)throw conflict();
        if(batch){
            for(JsonNode r:replays)if(!expectedBatch.remove(r.path("testId").asText()))throw conflict();
            if(!expectedBatch.isEmpty())throw conflict();
        }
        validateReplays(id,key.definition(),receipts,proof.path("sourceHash").asText());
        return (ObjectNode) WorkflowSaveRecovery.delegateSave(() -> {
            ObjectNode checked=assess(id,logic.requireCurrent(key.id(),key.definition(),basis),batchId,false);
            if(!checked.path("evidenceHash").equals(request.path("evidenceHash")))throw conflict();
            Path file = decisionPath(key.id(),key.definition(),basis,selected,true);
            Path lock = file.getParent().resolve(".lock");
            safe(lock);
            Files.createDirectories(file.getParent());
            try (var channel = FileChannel.open(lock, StandardOpenOption.CREATE, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
                 var ignored = channel.lock()) {
                if (Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
                    ObjectNode previous = read(file);
                    if (!previous.path("proofHash").asText().equals(proofHash)||!previous.path("evidenceHash").equals(request.path("evidenceHash")))
                        throw new RuneFunctions.Failure(409, "RUNE-APPROVED", "The current version already has an approved Rune download. Reopen the review to see it.");
                    return previous;
                }
                ObjectNode approval = object().put("schemaVersion", "friel-tested-rune-approval/1")
                        .put("workflowId", key.id()).put("definitionHash", key.definition())
                        .put("flowBasis", basis).put("revision", proof.path("revision").asInt())
                        .put("testId", key.test()).put("runId", proof.path("runId").asText())
                        .put("reportHash", reportHash).put("proofHash", proofHash)
                        .put("buildHash", proof.path("buildHash").asText())
                        .put("sourceHash", proof.path("sourceHash").asText())
                        .put("bundleHash", proof.path("bundleHash").asText())
                        .put("approvedAt", Instant.now().toString());
                if (batch && report.has("batchId")) approval.set("batchId",report.path("batchId"));
                approval.put("policy",APPROVAL_POLICY).put("evidenceHash",checked.path("evidenceHash").asText());
                approval.set("manifest",checked.path("manifest"));
                if(!receipts.isEmpty())approval.set("verifiedReplays",receipts.deepCopy());
                approval.set("downloads", proof.path("downloads").deepCopy());
                write(file, approval, true);
                return read(file);
            }
        });
    }

    /** A history view can show its saved approval. Only the current Canvas and reading may serve a download. */
    public ObjectNode approval(String id, JsonNode view) throws Exception {
        ObjectNode receipt=lookup(id,view);
        if(receipt==null||!view.path("current").asBoolean())return receipt;
        try{
            requireRelease(key(id,receipt.path("definitionHash").asText(),receipt.path("testId").asText()),receipt);
            return receipt;
        }catch(Exception stale){
            if(view instanceof ObjectNode state)state.put("approvalUnavailable",true);
            return null;
        }
    }

    private ObjectNode lookup(String id, JsonNode view) throws Exception {
        String definition = digest(view.path("definitionHash").asText()), basis = digest(view.path("flowBasis").asText());
        Path file=decisionPath(id,definition,basis,view,true);
        boolean currentPolicy=Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS);
        if(!currentPolicy)file=decisionPath(id,definition,basis,view,false);
        if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))file=approvalPath(id,definition,basis);
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return null;
        ObjectNode approval = read(file);
        if(currentPolicy!=APPROVAL_POLICY.equals(approval.path("policy").asText()))throw conflict();
        if (!approval.path("workflowId").asText().equals(id) ||
                !approval.path("definitionHash").asText().equals(definition) ||
                !approval.path("flowBasis").asText().equals(basis)) throw conflict();
        return approval;
    }

    // A revised independent suite receives its own immutable decision. Old readers
    // continue to resolve only the receipt issued for their original evidence.
    private Path decisionPath(String id,String definition,String basis,JsonNode view,boolean currentPolicy)throws Exception{
        var named=JSON.createArrayNode();
        for(JsonNode sample:currentCases(view))if(!sample.path("exploratory").asBoolean())named.add(sample.path("id").asText());
        ObjectNode selection=object().put("format",ContractTestScope.VERSION).put("basis",basis);
        if(currentPolicy)selection.put("policy",APPROVAL_POLICY);
        selection.set("named",named);
        return approvalPath(id,definition,hash(selection));
    }

    /** A read-only view of the checked source. No approval, download ticket or generator. */
    public ObjectNode draftSource(String id,JsonNode request)throws Exception {
        return exports.draftSource(id,request);
    }
    public ContractExports.Download draftZip(String id,JsonNode request)throws Exception {
        return exports.draftZip(id,request);
    }

    public ObjectNode preview(String id, JsonNode request) throws Exception {
        closed(request,"definitionHash","evidenceHash","batchId");
        String definition=digest(request.path("definitionHash").asText());
        String evidence=digest(request.path("evidenceHash").asText());
        String batch=request.path("batchId").asText("");
        if(!batch.isEmpty())batch=uuid(batch);
        ObjectNode state=assess(id,logic.requireCurrent(id,definition,null),batch,false);
        if(!"READY".equals(state.path("status").asText()) || !state.path("evidenceHash").asText().equals(evidence))
            throw conflict();
        Check key=key(id,definition,state.path("primaryTest").asText());
        ObjectNode proof=requiredProof(key);
        sameReport(key,proof,verifiedReport(key,proof.path("reportHash").asText()));
        if(!state.at("/manifest/sourceHash").equals(proof.path("sourceHash")))throw conflict();
        checkedBytes(proofDirectory(key).resolve("source.bin"),proof.path("sourceHash").asText(),MAX_SOURCE);
        var candidate=checkedCandidate(key,proof);
        var preview=object().put("definitionHash",definition).put("evidenceHash",evidence)
                            .put("mainFile",candidate.path("mainFile").asText());
        var files=preview.putObject("files");
        // Only pass the labels used by the read-only viewer. Never mutate the approved candidate.
        var functions=preview.putArray("functions");
        for(var function:candidate.path("manifest").path("functions")){
            var row=functions.addObject();
            for(String field:java.util.List.of("file","occurrenceId","name"))
                if(function.path(field).isTextual())row.put(field,function.path(field).asText());
        }
        var sources=preview.putArray("sourceFiles");
        for(var entry:candidate.path("sourceFiles")){
            String path=entry.path("path").asText();
            if((path.endsWith(".rosetta")||path.equals("tools/FrielBindings.java")||((path.startsWith("java/")||path.startsWith("support/"))&&path.endsWith(".java")))&&candidate.path("files").path(path).isTextual()){
                files.set(path,candidate.path("files").get(path));
                sources.addObject().put("path",path).put("label",entry.path("label").asText(""));
            }
        }
        if(files.isEmpty())throw conflict();
        var current=assess(id,logic.requireCurrent(id,definition,null),batch,false);
        if(!evidence.equals(current.path("evidenceHash").asText()) || !"READY".equals(current.path("status").asText()))
            throw conflict();
        return preview;
    }

    public ObjectNode exportView(String id) throws Exception {
        ObjectNode view = logic.view(id, 0);
        ObjectNode approval = lookup(id, view);
        if (approval == null) throw new RuneFunctions.Failure(409, "RUNE-APPROVAL", "Test and approve the current calculation before downloading Rune.");
        String definition = approval.path("definitionHash").asText();
        String approvalHash = approval.path("contentHash").asText();
        Check key = key(id, definition, approval.path("testId").asText());
        ObjectNode proof = requireRelease(key, approval);
        ObjectNode candidate = checkedCandidate(key, proof);
        currentApproval(id, definition, approvalHash);
        ObjectNode response = object();
        response.set("approval", approval);
        response.set("candidate", candidate);
        return response;
    }

    /** Read the same approval and source evidence used to open the reviewed Rune export. */
    ObjectNode canvasApproval(String id, String definition) throws Exception {
        ObjectNode status = object().put("definitionHash", definition).put("approved", false);
        ObjectNode current = logic.requireCurrent(id, definition, null);
        ObjectNode approval = lookup(id, current);
        if (approval == null) return status;
        Check key = key(id, definition, approval.path("testId").asText());
        ObjectNode proof = requireRelease(key, approval);
        checkedCandidate(key, proof);
        checkedBytes(proofDirectory(key).resolve("source.bin"), proof.path("sourceHash").asText(), MAX_SOURCE);
        currentApproval(id, definition, approval.path("contentHash").asText());
        return status.put("approved", true).put("revision", approval.path("revision").asInt());
    }

    public ContractExports.Download download(String id, JsonNode request) throws Exception {
        closed(request, "definitionHash", "approvalHash", "artifact");
        String definition = digest(request.path("definitionHash").asText());
        String approvalHash = digest(request.path("approvalHash").asText());
        String kind = request.path("artifact").asText();
        if (!Set.of("source", "developer").contains(kind)) throw failure("RUNE-ARTIFACT", "Choose Rune source or the developer package.");
        ObjectNode approval = lookup(id,logic.requireCurrent(id,definition,null));
        if (approval==null || !approval.path("contentHash").asText().equals(approvalHash)) throw conflict();
        Check key = key(id, definition, approval.path("testId").asText());
        ObjectNode proof = requireRelease(key, approval);
        ContractExports.Download result;
        if (kind.equals("source")) {
            byte[] bytes = checkedBytes(proofDirectory(key).resolve("source.bin"), proof.path("sourceHash").asText(), MAX_SOURCE);
            JsonNode file = proof.path("downloads").path("source");
            result = new ContractExports.Download(bytes, file.path("mediaType").asText(), file.path("filename").asText());
        } else {
            result = exports.approvedDeveloperArchive(checkedCandidate(key, proof), approval);
        }
        // Verify again inside the save guard before returning the already checked bytes.
        WorkflowSaveRecovery.delegateSave(() -> currentApproval(id, definition, approvalHash));
        return result;
    }

    private ObjectNode currentApproval(String id, String definition, String approvalHash) throws Exception {
        ObjectNode view = logic.requireCurrent(id, definition, null);
        ObjectNode current = approval(id, view);
        if (current == null || !current.path("contentHash").asText().equals(approvalHash)) throw conflict();
        return current;
    }

    private ObjectNode requireRelease(Check key, ObjectNode approval) throws Exception {
        String policy=approval.path("policy").asText();
        boolean modern=APPROVAL_POLICY.equals(policy);
        ObjectNode current=logic.requireCurrent(key.id(),key.definition(),approval.path("flowBasis").asText());
        if(approval.has("policy")){
            if(!modern&&!ContractTestEvidence.POLICY.equals(policy))throw conflict();
            boolean historical=!approval.path("manifest").has("format");
            if(modern&&(historical||!approval.path("revision").equals(current.path("revision"))))throw conflict();
            ObjectNode checked=assess(key.id(),current,approval.path("batchId").asText(""),false,historical,policy);
            if(!"READY".equals(checked.path("status").asText())
                ||!checked.path("evidenceHash").equals(approval.path("evidenceHash"))
                ||!checked.path("manifest").equals(approval.path("manifest")))throw conflict();
            if(modern){
                ArrayNode replays=JSON.createArrayNode();
                for(JsonNode item:checked.path("cases"))if(item.hasNonNull("proofHash"))
                    replays.add(requiredProof(key(key.id(),key.definition(),item.path("testId").asText())));
                if(!replays.equals(approval.path("verifiedReplays")) || !checked.at("/manifest/sourceHash").equals(approval.path("sourceHash")))throw conflict();
            }
        }else{
            // Pre-manifest decisions may serve their original cases only.
            Set<String> original=new java.util.HashSet<>();
            original.add(key.test());
            for(JsonNode replay:approval.path("verifiedReplays"))original.add(replay.path("testId").asText());
            for(JsonNode sample:currentCases(current))if(!original.contains(sample.path("id").asText()))throw conflict();
        }
        ObjectNode proof = requiredProof(key);
        if (!proof.path("contentHash").equals(approval.path("proofHash")) ||
                !proof.path("buildHash").equals(approval.path("buildHash")) ||
                !proof.path("sourceHash").equals(approval.path("sourceHash")) ||
                !proof.path("bundleHash").equals(approval.path("bundleHash"))) throw conflict();
        ObjectNode report=verifiedReport(key,approval.path("reportHash").asText());
        sameReport(key,proof,report);
        if(!modern)requireLegacyAlternatives(current,approval.path("verifiedReplays"));
        if(approval.has("verifiedReplays")) validateReplays(key.id(),key.definition(),approval.path("verifiedReplays"),approval.path("sourceHash").asText());
        else if(report.has("batchId")) throw new RuneFunctions.Failure(409,"RUNE-REPLAY","This earlier batch lacks full replay evidence. Review the original approval in history and retest in a new revision.");
        return proof;
    }

    private ObjectNode verifiedReport(Check key, String expected) throws Exception {
        String base = "composer-workflow/" + key.id() + "/" + key.test();
        ObjectNode report = (ObjectNode) tests.handle("GET", base + "/result", object());
        if (!report.path("sourceHash").asText().equals(key.definition()) ||
                !report.path("reportHash").asText().equals(expected)) throw conflict();
        if (!tests.handle("GET", base + "/review", object()).path("replayable").asBoolean())
            throw new RuneFunctions.Failure(409, "RUNE-TEST-RESULT", "Use a completed test for the current calculation. Resolve any difference from the expected result first.");
        return report;
    }

    private void sameReport(Check key, JsonNode proof, JsonNode report) {
        if (!proof.path("testId").asText().equals(key.test()) ||
                !proof.path("reportHash").equals(report.path("reportHash")) ||
                !proof.path("runId").equals(report.path("runId")) ||
                !proof.path("inputHash").asText().equals(hash(report.path("inputs"))) ||
                !proof.path("resultHash").asText().equals(hash(report.path("wholeOutput"))) ||
                WorkflowChoices.routed(report.path("sourceDefinition"))&&!proof.path("alternatives").equals(selectedAlternatives(report))) throw conflict();
    }

    private static ArrayNode selectedAlternatives(JsonNode report){
        ArrayNode result=JSON.createArrayNode();
        for(JsonNode selection:report.path("selectedAlternatives"))
            if(selection.hasNonNull("alternativeId")){
                ObjectNode item=result.addObject();
                item.set("occurrenceId",selection.path("occurrenceId"));item.set("alternativeId",selection.path("alternativeId"));
            }
        return result;
    }

    public ArrayNode coverage(String id,JsonNode model)throws Exception{
        ArrayNode result=JSON.createArrayNode();
        if(!model.has("choices"))return result;
        String version=model.path("definitionHash").asText();
        java.util.Set<String> verified=new java.util.HashSet<>();
        for(JsonNode sample:currentCases(model)){
            Check key=key(id,version,sample.path("id").asText());
            ObjectNode receipt=proof(key);
            if(receipt==null)continue;
            ObjectNode report=tests.recordedBatchReport("composer-workflow",id,key.test());
            if(!ContractTestEvidence.reviewable(report)||!receipt.path("policy").asText().equals(ContractTestEvidence.POLICY)
                ||!receipt.path("suiteHash").equals(report.at("/evidencePlan/suiteHash")))continue;
            sameReport(key,receipt,verifiedReport(key,report.path("reportHash").asText()));
            checkedCandidate(key,receipt);
            checkedBytes(proofDirectory(key).resolve("source.bin"),receipt.path("sourceHash").asText(),MAX_SOURCE);
            for(JsonNode alternative:receipt.path("alternatives"))
                verified.add(alternative.path("occurrenceId").asText()+"/"+alternative.path("alternativeId").asText());
        }
        for(JsonNode choice:model.path("choices")){
            String occurrence=choice.path("occurrenceId").asText();
            for(JsonNode alternative:choice.path("alternatives")){
                String key=alternative.path("id").asText();
                result.addObject().put("occurrenceId",occurrence).put("id",key).put("name",alternative.path("name").asText())
                    .put("status",verified.contains(occurrence+"/"+key)?"MATCHING_REPLAY":"UNTESTED");
            }
        }
        return result;
    }

    private ObjectNode requiredProof(Check key) throws Exception {
        ObjectNode proof = proof(key);
        if (proof == null)
            throw new RuneFunctions.Failure(409, "RUNE-UNTESTED", "The Rune code must reproduce this test before it can be approved.");
        return proof;
    }

    private ObjectNode proof(Check key) throws Exception {
        Path file = proofDirectory(key).resolve("test.json");
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return null;
        ObjectNode proof = read(file);
        if (!proof.path("workflowId").asText().equals(key.id()) ||
                !proof.path("definitionHash").asText().equals(key.definition()) ||
                !proof.path("testId").asText().equals(key.test()) || !proof.path("status").asText().equals("TESTED")) throw conflict();
        return proof;
    }

    private ObjectNode checkedCandidate(Check key, JsonNode proof) throws Exception {
        byte[] bytes = checkedBytes(proofDirectory(key).resolve("package.json"), proof.path("candidateHash").asText(), MAX_PACKAGE_RECORD);
        JsonNode json = JSON.readTree(bytes);
        if (!(json instanceof ObjectNode candidate) || !candidate.path("buildHash").equals(proof.path("buildHash")) ||
                !candidate.path("bundleHash").equals(proof.path("bundleHash")) ||
                !candidate.path("definitionHash").asText().equals(key.definition())) throw conflict();
        return candidate;
    }

    private static byte[] checkedBytes(Path file, String pin, int max) throws Exception {
        safe(file);
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > max)
            throw new RuneFunctions.Failure(409, "RUNE-PACKAGE", "The exact tested Rune package is unavailable.");
        byte[] bytes;
        try(var input=Files.newInputStream(file,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)){
            bytes=input.readNBytes(max+1);
        }
        if (bytes.length > max || !NativeRuneExecution.hash(bytes).equals(digest(pin)))
            throw new RuneFunctions.Failure(409, "RUNE-PACKAGE", "The saved Rune package differs from the tested package.");
        return bytes;
    }

    private static void saveBytes(Path file, byte[] bytes) throws Exception {
        safe(file);
        Path temp = Files.createTempFile(file.getParent(), ".rune-", ".tmp");
        try {
            Files.write(temp, bytes);
            try (var channel = FileChannel.open(temp, StandardOpenOption.WRITE)) { channel.force(true); }
            Files.move(temp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally { Files.deleteIfExists(temp); }
    }

    private Path proofDirectory(Check key) throws Exception {
        Path path = root.resolve(key.id()).resolve(key.definition()).resolve("tests").resolve(key.test());
        safe(path);
        return path;
    }

    private Path approvalPath(String id, String definition, String basis) throws Exception {
        Path path = root.resolve(uuid(id)).resolve(digest(definition)).resolve("approvals").resolve(digest(basis) + ".json");
        safe(path);
        return path;
    }

    private static Check key(String id, String definition, String test) { return new Check(uuid(id), digest(definition), uuid(test)); }
    private static String digest(String pin) {
        if (!pin.matches("[a-f0-9]{64}")) throw failure("RUNE-PIN", "Choose the saved contract and its recorded test.");
        return pin;
    }
    private static boolean active(JsonNode status) { return status != null && Set.of("QUEUED", "CHECKING").contains(status.path("status").asText()); }
    private static ObjectNode progress(Check key, String status) {
        return object().put("workflowId", key.id()).put("definitionHash", key.definition()).put("testId", key.test()).put("status", status);
    }
    private static RuneFunctions.Failure conflict() {
        return new RuneFunctions.Failure(409, "RUNE-CONFLICT", "The calculation or its approval changed. Reopen the current version to review it.");
    }
}
