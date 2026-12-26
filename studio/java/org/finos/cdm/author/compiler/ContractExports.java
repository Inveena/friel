package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.workspace.*;
import org.finos.cdm.author.function.NativeRuneExecution;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.*;
import java.io.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Exact saved-source candidates. No owner save/run/approval or provider request. */
public final class ContractExports {
    private final Path repository,storage;
    private final ComposerWorkflowApi workflows;
    private final WorkflowRuneExport rune;
    private final ScenarioResultReviews reviews;
    private final Executor executor;
    private final ProvidedFunctions provided;
    @FunctionalInterface public interface Checker {ObjectNode validate(SortedMap<String,String> rune,ObjectNode verification,SortedMap<String,String> javaFiles)throws Exception;}
    private final Checker checker;
    private final Map<String,Job> jobs=new LinkedHashMap<>();
    private static final long TTL=15L*60*1_000_000_000;
    private static final class Job {
        final String id=UUID.randomUUID().toString(),owner,hash,key;
        final long created=System.nanoTime();
        final ObjectNode subject,approval,pins;
        volatile ObjectNode state;
        SortedMap<String,String> files;
        SortedMap<String,String> dependencies,sourceFiles;
        String sourceName,sourceType;
        Job(String owner,String hash,String key,ObjectNode subject,ObjectNode approval,ObjectNode pins){
            this.owner=owner;this.hash=hash;this.key=key;this.subject=subject;this.approval=approval;this.pins=pins;
            state=object().put("generationId",id).put("status","BUILDING").put("phase","Building source");
        }
    }
    public ContractExports(Path repository,Path storage,ComposerWorkflowApi workflows,WorkflowRuneExport rune,ScenarioResultReviews reviews,Executor executor,org.finos.cdm.author.function.NativeFunctionRevisions nativeFunctions)throws Exception{
        this(repository,storage,workflows,rune,reviews,executor,nativeFunctions,new BusinessRuneCompiler(repository)::validate);
    }
    /** Explicit checker injection for admission regressions; normal application always uses the pinned isolated compiler. */
    public ContractExports(Path repository,Path storage,ComposerWorkflowApi workflows,WorkflowRuneExport rune,ScenarioResultReviews reviews,Executor executor,org.finos.cdm.author.function.NativeFunctionRevisions nativeFunctions,Checker checker)throws Exception{
        if(Files.isSymbolicLink(storage))throw failure("PATH-001","Workspace symbolic links are unsupported.");this.repository=repository.toRealPath();this.storage=storage.toRealPath();this.workflows=workflows;this.rune=rune;this.reviews=reviews;this.executor=executor;this.provided=new ProvidedFunctions(repository,nativeFunctions);this.checker=checker;
    }
    private ObjectNode current(String id,String expected)throws Exception {
        JsonNode view=workflows.current(uuid(id)),d=view.path("definition");
        if(!view.path("saved").asBoolean())throw failure("EXPORT-SAVE-001","Save this contract on the canvas before exporting.");
        if(expected!=null&&!d.path("contentHash").asText().equals(expected))throw new org.finos.cdm.author.function.RuneFunctions.Failure(409,"CONFLICT-001","The saved version changed. Refresh export readiness.");
        return (ObjectNode)view;
    }
    private ObjectNode source(JsonNode view)throws Exception {
        ObjectNode d=view.path("definition").deepCopy();JsonNode external=view.has("externalInputs")?view.path("externalInputs"):d.path("externalInputs");d.set("externalInputs",external.deepCopy());
        ObjectNode analysis=view.deepCopy();analysis.set("definition",d);ObjectNode result;
        if(java.util.stream.StreamSupport.stream(d.path("steps").spliterator(),false).anyMatch(s->s.path("function").path("kind").asText().equals("supplied-java"))){
            var inputs=new FrameworkInputStore(storage);
            boolean hasRune=java.util.stream.StreamSupport.stream(d.path("steps").spliterator(),false)
                .anyMatch(step->step.path("function").path("kind").asText().equals("definition"));
            result=hasRune?MixedBusinessSource.generateDomain(repository,analysis,rune,provided,inputs)
                :MixedBusinessSource.generate(repository,analysis,rune,provided,inputs,true);
        } else {
            var inputs=new FrameworkInputStore(storage);
            try { result=FrameworkRuneCoordinator.generateDomain(d,view.path("validation"),inputs,rune); }
            catch (org.finos.cdm.author.function.RuneFunctions.Failure original) {
                if (!"EXPORT-TYPE-001".equals(original.code)) throw original;
                ExportRecordProof proof=ExportRecordProof.inspect(view);
                if (proof==ExportRecordProof.NONE) throw original;
                result=FrameworkRuneCoordinator.generateDomain(d,view.path("validation"),inputs,rune,proof);
                if (result.path("eligible").asBoolean()) {
                    ObjectNode repair=result.putObject("resolution").put("kind","connected-results");
                    repair.set("steps",proof.producers.deepCopy());
                }
            }
        }
        // Preserve full declaration metadata in the saved view. Verification describes
        // only the declared values the graph reads. Transport markers are separate bindings.
        result.set("externalInputs",result.path("eligible").asBoolean()
            ?FrameworkRuneCoordinator.executableInputs(d):external.deepCopy());
        return result;
    }
    private void namedExample(String id,ObjectNode row,JsonNode run)throws Exception{
        JsonNode scenario=run.path("scenario");
        if(scenario.has("id")&&scenario.path("revision").asInt()>0){
            row.set("scenario",scenario.deepCopy());Path exact=storage.resolve("composer-workflows").resolve(id).resolve("scenarios").resolve(uuid(scenario.path("id").asText())).resolve("revisions").resolve(scenario.path("revision").asInt()+".json");safe(exact);
            if(Files.isRegularFile(exact)){JsonNode saved=read(exact);if(!saved.path("contentHash").equals(scenario.path("contentHash")))throw failure("EXPORT-PIN-001","The named test revision differs from its recorded run.");row.put("name",saved.path("name").asText());}
        }
        if(!row.has("name"))row.put("name","Recorded example "+run.path("runId").asText().substring(0,8));
    }
    private ObjectNode approvals(String id,JsonNode d)throws Exception {
        ObjectNode result=object().put("formalApproved",false).put("functionsApproved",false);
        JsonNode formal=workflows.handle("GET",id+"/approval",object());
        if(!formal.path("definitionHash").equals(d.path("contentHash")))throw failure("EXPORT-PIN-001","Approval evidence belongs to a different saved version.");
        result.put("formalApproved",formal.path("approved").asBoolean()).put("functionsApproved",formal.path("functionsApproved").asBoolean());
        result.set("formal",formal.deepCopy());
        ArrayNode accepted=result.putArray("acceptedExamples");Set<String> knownRuns=new HashSet<>();
        if(formal.path("approved").asBoolean()){
            String rid=uuid(formal.path("approval").path("runId").asText());JsonNode run=workflows.handle("GET",id+"/runs/"+rid,object());knownRuns.add(rid);
            ObjectNode row=accepted.addObject().put("runId",rid).put("runHash",run.path("contentHash").asText()).put("scope","formal-workflow").put("approvalEvidenceHash",formal.path("approval").path("runHash").asText());ArrayNode covered=row.putArray("covered");for(JsonNode c:run.path("components"))if(c.path("status").asText().equals("COMPLETED"))covered.add(c.path("occurrenceId"));namedExample(id,row,run);
        }
        Path dir=storage.resolve("test-result-reviews").resolve(id).resolve(d.path("contentHash").asText());safe(dir);
        if(Files.isDirectory(dir))try(var paths=Files.list(dir)){
            List<Path> candidates=paths.filter(p->p.getFileName().toString().matches("[a-f0-9-]{36}\\.json")).sorted().toList();
            if(candidates.size()>512)throw failure("LIMIT-001","Review history exceeds the bounded export inspection.");
            for(Path p:candidates){
                String runId=p.getFileName().toString().replace(".json","");if(!knownRuns.add(runId))continue;
                JsonNode checked=reviews.handle("GET","composer-workflow",id,runId,object());
                if(checked.path("approved").asBoolean()){
                    JsonNode receipt=read(p);ObjectNode row=accepted.addObject().put("runId",runId).put("runHash",receipt.path("runHash").asText()).put("acceptedAt",receipt.path("acceptedAt").asText());
                    row.set("covered",checked.path("covered").deepCopy());
                    JsonNode run=workflows.handle("GET",id+"/runs/"+runId,object());row.put("scope","accepted-scenario");namedExample(id,row,run);
                }
                if(accepted.size()==16)break;
            }
        }
        result.put("label",result.path("formalApproved").asBoolean()?"Approval requirements met":accepted.isEmpty()?"Draft source · approval not recorded":"Approval recorded for a test");
        result.put("scope",result.path("formalApproved").asBoolean()?"Exact saved workflow under its existing approval policy.":accepted.isEmpty()?"Generating or compiling source does not approve the contract.":"Accepted examples cover their recorded completed steps, not every possible branch or reusable-function approval.");
        return result;
    }
    private ObjectNode sourceCheck(JsonNode view) throws Exception {
        try {
            return source(view);
        } catch (org.finos.cdm.author.function.RuneFunctions.Failure e) {
            return object().put("eligible", false).put("reason", e.getMessage()).put("reasonCode", e.code);
        }
    }

    /** Read-only source check. Only an explicit export action submits a compiler job. */
    private ArrayNode explain(JsonNode view,ObjectNode pack)throws Exception{
        JsonNode d=view.path("definition"),validation=view.path("validation");
        ArrayNode gaps=WorkflowGaps.assess(d,validation,new FrameworkInputStore(storage).plan(d));
        if(!validation.path("ready").asBoolean()&&!gaps.isEmpty())return gaps;
        return RuneExportIssues.explain(view,pack);
    }

    private static String reason(JsonNode pack,JsonNode issues){
        return issues.isEmpty()?pack.path("reason").asText():issues.path(0).path("message").asText(pack.path("reason").asText());
    }

    public ObjectNode canvasReadiness(JsonNode view, boolean saved) throws Exception {
        JsonNode d = view.path("definition");
        String id = d.path("workflowId").asText(), hash = d.path("contentHash").asText();
        ObjectNode pack = sourceCheck(view);
        boolean eligible = pack.path("eligible").asBoolean();
        ObjectNode result = object().put("workflowId", id).put("definitionHash", hash).put("saved", saved)
            .put("state", eligible ? "UNCHECKED" : "BLOCKED")
            .put("packageAvailable", saved && view.path("validation").path("ready").asBoolean());
        if (pack.has("resolution")) result.set("resolution",pack.path("resolution").deepCopy());
        ArrayNode issues = explain(view, pack);
        result.set("issues", issues);
        if (!eligible) result.put("reason", reason(pack, issues));
        boolean java = false, nativeRune = false;
        for (JsonNode step : d.path("steps")) {
            String kind = step.path("function").path("kind").asText();
            if ("definition".equals(kind)) nativeRune = true;
            if (!"supplied-java".equals(kind)) continue;
            java = true;
            issues.add(RuneExportIssues.issue("SUPPLIED_JAVA", step.path("occurrenceId").asText(), "Supplied Java function",
                "This step uses an existing Java implementation.", "Keep the supplied implementation in the code package, or select an equivalent Rune function if the contract requires Rune alone."));
        }
        result.put("language", java ? (nativeRune ? "Rune + Java" : "Java") : "Rune");
        if (eligible && saved) {
            JsonNode state = matchingCheck(id, hash, d, pack);
            if (state != null) {
                result.put("state", state.path("status").asText());
                if (state.path("status").asText().equals("FAILED")) {
                    String code = state.path("failureCode").asText("EXPORT_CHECK_FAILED");
                    String guidance = switch (code) {
                        case "EXPORT-INFRA-001", "EXPORT-TIMEOUT-001", "EXPORT-INTERRUPTED-001" ->
                            "Reopen Community and check the code again. If the problem continues, use a fresh copy of the app.";
                        case "EXPORT-COMPARISON-001" ->
                            "Review the generated calculation against the recorded test example and its expected result, then retry the export check.";
                        default -> "Review the reported calculation or connection, then check compilation again.";
                    };
                    issues.add(RuneExportIssues.issue(code, "", "Export check failed",
                        state.path("message").asText("The code package could not be checked."), guidance));
                }
            }
        }
        return result;
    }

    private JsonNode matchingCheck(String id, String hash, JsonNode d, ObjectNode pack) throws Exception {
        List<Job> current;
        synchronized (this) {
            current = jobs.values().stream().filter(j -> j.owner.equals(id) && j.hash.equals(hash)
                && System.nanoTime() - j.created <= TTL).toList();
        }
        if (current.isEmpty()) return null;
        ObjectNode approval = approvals(id, d);
        ObjectNode request = object().put("definitionHash", hash);
        ArrayNode runs = request.putArray("reviewedRunIds");
        for (JsonNode item : approval.path("acceptedExamples")) runs.add(item.path("runId").asText());
        String key = hash(request) + hash(approval) + hash(pack) + hash(toolchainPins());
        for (int i = current.size() - 1; i >= 0; i--) {
            Job job = current.get(i);
            if (job.key.equals(key)) return job.state;
        }
        return null;
    }

    public ObjectNode preflight(String id)throws Exception {
        ObjectNode view=current(id,null);JsonNode d=view.path("definition");
        ObjectNode out=object().put("workflowId",id).put("name",d.path("name").asText()).put("revision",d.path("revision").asInt()).put("definitionHash",d.path("contentHash").asText());
        out.set("inputs",(view.has("externalInputs")?view.path("externalInputs"):d.path("externalInputs")).deepCopy());out.set("approval",approvals(id,d));
        ArrayNode functions=out.putArray("functions");
        for(JsonNode s:d.path("steps"))if(!s.path("kind").asText().equals("observation")){
            ObjectNode f=functions.addObject().put("occurrenceId",s.path("occurrenceId").asText()).put("name",s.path("name").asText()).put("kind",s.path("function").path("kind").asText()).put("revision",s.path("function").path("revision").asInt());
            f.set("reference",s.path("function").deepCopy());
        }
        out.put("mixed",functions.findValuesAsText("kind").contains("supplied-java"));
        ObjectNode pack=sourceCheck(view);out.put("eligible",pack.path("eligible").asBoolean());
        boolean javaOnly = pack.path("eligible").asBoolean() &&
                sourceText(pack.path("files")).keySet().stream().noneMatch(name -> name.endsWith(".rosetta"));
        out.put("testedRuneRequired", !javaOnly);
        if(!pack.path("eligible").asBoolean()){
            ArrayNode issues=explain(view,pack);
            out.put("reason",reason(pack,issues));
            out.set("issues",issues);
        }
        if(!pack.has("reasonCode")){
            out.set("outputContract",pack.path("outputContract").deepCopy());out.set("outputLocalTypes",pack.path("outputLocalTypes").deepCopy());
        }
        if(pack.has("resolution"))out.set("resolution",pack.path("resolution").deepCopy());
        out.put("packageAvailable",view.path("validation").path("ready").asBoolean());
        out.put("namingPolicy",BusinessRuneNames.DOMAIN_POLICY).put("reviewEvidenceHash",hash(out.path("approval")));
        out.put("previewAvailable",functions.findValuesAsText("kind").contains("definition"));
        return out;
    }
    static ObjectNode descriptor(JsonNode d,ObjectNode pack){
        ObjectNode out=object().put("entryClass",pack.path("entryClass").asText()).put("outputNamespace",pack.path("outputNamespace").asText());
        String ns=pack.path("entryClass").asText().split("\\.functions\\.")[0];
        if(pack.path("directInputs").asBoolean())out.put("directInputs",true);
        if(pack.hasNonNull("implementationModule"))out.set("implementationModule",pack.path("implementationModule"));
        if(pack.hasNonNull("outputField"))out.set("outputField",pack.path("outputField"));
        out.put("inputClass",pack.path("inputType").asText().isEmpty()?"":ns+"."+pack.path("inputType").asText());
        ArrayNode fields=out.putArray("inputFields"),symbols=out.putArray("symbols"),locals=out.putArray("localTypes");
        Set<String> types=new HashSet<>(),symbolKeys=new HashSet<>();
        java.util.List<JsonNode> declared=new java.util.ArrayList<>();
        pack.path("functions").forEach(declared::add);pack.path("coordinatorTypes").forEach(declared::add);
        for(JsonNode fn:declared){
            // Shared declarations, including their fields, belong to the owner.
            boolean shared=fn.has("aliasNamespace")||fn.has("measureNamespace");
            if(!shared)for(JsonNode t:fn.path("localTypes"))if(types.add(fn.path("namespace").asText()+"/"+t.path("id").asText())){ObjectNode local=t.deepCopy();local.put("exportNamespace",fn.path("namespace").asText());locals.add(local);}
            for(JsonNode s:fn.path("symbolMappings"))if(symbolKeys.add(fn.path("namespace").asText()+"/"+s.path("symbolKind").asText()+"/"+s.path("declarationId").asText())){
                if(shared&&Set.of("localType","field").contains(s.path("symbolKind").asText()))continue;
                ObjectNode row=s.deepCopy();row.put("exportNamespace",fn.path("namespace").asText());row.remove("function");symbols.add(row);
            }
        }
        for(JsonNode b:pack.path("inputBindings")){
            if(b.has("presenceOf")){
                ObjectNode row=b.deepCopy();
                row.putObject("contract").put("type","boolean").put("min",1).put("max",1).put("id",b.path("inputId").asText());
                fields.add(row);
                continue;
            }
            for(JsonNode fact:pack.path("externalInputs"))if(fact.path("id").equals(b.path("inputId"))){
            ObjectNode row=b.deepCopy(), contract=fact.path("contract").deepCopy();
            if(b.path("branchInput").asBoolean())contract.put("min",0);
            row.set("contract",contract);fields.add(row);
            }
        }
        out.set("outputLocalTypes",pack.path("outputLocalTypes").deepCopy());out.set("output",pack.path("outputContract").deepCopy());if(pack.has("workflow"))out.set("workflow",pack.path("workflow").deepCopy());return out;
    }
    private ObjectNode verification(String id,JsonNode d,ObjectNode pack,JsonNode selected,ObjectNode approval)throws Exception {
        ObjectNode out=descriptor(d,pack);ArrayNode cases=out.putArray("cases");Set<String> seen=new HashSet<>();
        if(!selected.isMissingNode()&&!selected.isArray())throw failure("INPUT-001","Choose recorded reviewed examples.");
        if(selected.size()>16)throw failure("LIMIT-001","Choose at most sixteen reviewed examples.");
        for(JsonNode requested:selected){
            String rid=uuid(requested.asText());if(!seen.add(rid))throw failure("INPUT-001","Choose each example once.");
            JsonNode receipt=null;for(JsonNode r:approval.path("acceptedExamples"))if(r.path("runId").asText().equals(rid))receipt=r;
            if(receipt==null)throw failure("APPROVAL-001","Choose an accepted recorded example of this saved version.");
            JsonNode run=workflows.handle("GET",id+"/runs/"+rid,object());
            if(!run.path("definition").path("contentHash").equals(d.path("contentHash"))||!run.path("contentHash").equals(receipt.path("runHash"))||!run.path("status").asText().equals("COMPLETED"))throw failure("EXPORT-PIN-001","The selected recorded example changed.");
            ObjectNode c=cases.addObject().put("runId",rid).put("runHash",receipt.path("runHash").asText());c.set("inputs",run.path("inputs").deepCopy());c.set("expected",run.path("finalOutput").path("actual").deepCopy());
        }
        return out;
    }
    private ObjectNode toolchainPins()throws Exception{
        ObjectNode pins=object().put("namingPolicy",BusinessRuneNames.DOMAIN_POLICY).put("format","friel-business-source-package/2");
        for(String file:List.of("p0-evidence/authoring/RuneFunctionProfile-v5.json","p0-evidence/src/test/compiler/ProvisionalRuneCompile.java","p0-evidence/src/test/compiler/ExportInvocation.java","p0-evidence/src/test/compiler/business_rune_compile.py","p0-evidence/src/test/compiler/isolated_proof.py","p0-evidence/src/test/compiler/container_guard.py","p0-evidence/src/main/java/org/finos/cdm/author/function/LocalTypes.java"))pins.put(file,NativeRuneExecution.hash(Files.readAllBytes(repository.resolve(file))));
        return pins;
    }
    private void pinned(Job job)throws Exception{if(!job.pins.equals(toolchainPins()))throw new org.finos.cdm.author.function.RuneFunctions.Failure(409,"EXPORT-PIN-001","The export toolchain changed. Export the saved version again.");}
    public synchronized ObjectNode generate(String id,JsonNode request)throws Exception {
        closed(request,"definitionHash","reviewedRunIds");ObjectNode view=current(id,request.path("definitionHash").asText());JsonNode d=view.path("definition");
        ObjectNode approval=approvals(id,d),pack=source(view);if(!pack.path("eligible").asBoolean())throw failure("EXPORT-UNSUPPORTED-001",pack.path("reason").asText());
        ObjectNode check=verification(id,d,pack,request.path("reviewedRunIds"),approval);
        jobs.values().removeIf(j->System.nanoTime()-j.created>TTL&&!Set.of("BUILDING","CHECKING").contains(j.state.path("status").asText()));
        ObjectNode pins=toolchainPins();
        String key=hash(request)+hash(approval)+hash(pack)+hash(pins);
        for(Job j:jobs.values())if(j.owner.equals(id)&&j.key.equals(key)&&!j.state.path("status").asText().equals("FAILED"))return j.state.deepCopy();
        if(jobs.size()>=4){Job oldest=jobs.values().iterator().next();if(Set.of("BUILDING","CHECKING").contains(oldest.state.path("status").asText()))throw new org.finos.cdm.author.function.RuneFunctions.Failure(429,"BUSY-001","Export jobs are busy. Try again shortly.");jobs.remove(oldest.id);}
        Job job=new Job(id,d.path("contentHash").asText(),key,(ObjectNode)d.deepCopy(),approval,pins);jobs.put(job.id,job);
        try{executor.execute(()->build(job,pack,check,false));}catch(RejectedExecutionException e){jobs.remove(job.id);throw new org.finos.cdm.author.function.RuneFunctions.Failure(429,"BUSY-001","An export check is already running.");}
        return job.state.deepCopy();
    }
    /** Unverified source only. No review, test, job or approval records are created. */
    private SortedMap<String,String> roundingFiles(SortedMap<String,String> files,ObjectNode invocation,String definitionHash)throws Exception {
        var deps=new TreeMap<String,String>();
        var sources=files.entrySet().stream().filter(e->e.getKey().endsWith(".rosetta")).map(Map.Entry::getValue).toList();
        if(sources.stream().noneMatch(HybridRounding::required))return deps;
        if(invocation.has("implementationModule"))throw failure("ROUND-PACKAGE","Use rounding in a standalone Rune contract.");
        Path root=repository.resolve("p0-evidence");
        var profile=JSON.readTree(root.resolve("authoring/RuneFunctionProfile-v5.json").toFile());
        for(var lib:profile.path("dependencies"))deps.put(lib.path("path").asText(),lib.path("sha256").asText());
        String namespaces=String.join("\n",sources.stream().map(t->"  - "+t.lines().findFirst().orElseThrow().substring(10)).distinct().toList());
        files.put("tools/rune-config.yml","model:\n  name: Exported contract\n  defaultSerialisationFormat: RUNE_JSON\ndependencies:\ngenerators:\n  namespaces:\n"+namespaces+"\n");
        files.put("tools/ProvisionalRuneCompile.java",Files.readString(root.resolve("src/test/compiler/ProvisionalRuneCompile.java")));
        files.put("tools/runtime/ExportInvocation.java",Files.readString(root.resolve("src/test/compiler/ExportInvocation.java")));
        files.put("tools/runtime/LocalTypes.java",Files.readString(root.resolve("src/main/java/org/finos/cdm/author/function/LocalTypes.java")));
        files.put("tools/FrielBindings.java",HybridRounding.module(sources));
        files.put("DEPENDENCIES.csv",Files.readString(root.resolve("DEPENDENCIES.csv")));
        files.put("invocation.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(invocation));
        files.put("README.md","""
            # Exact half-up rounding
            This package uses Rune 10.10.0 and a Java helper for rounding. Keep the complete folder together.
            With JDK 21 and a POSIX shell, run `sh build.sh` from a fresh extraction. It checks the files,
            compiles the Rune and checks the injected operation with positive and negative ties offline.
            To evaluate the contract, supply your own JSON object keyed by the external IDs in invocation.json.
            Run `java -cp 'build/classes:lib/*' ExportInvocation invocation.json inputs.json result.json`.
            Keep the generated FrielBindings module installed in any other caller. The default Rune stub is incomplete.
            The helper rounds the exact numerator divided by the denominator once, away from zero on ties.
            Precision ranges from 0 to 18 decimal places. Rune checks the route, divisor, range and units.
            This local UAT package includes pinned libraries with upstream notices. See DEPENDENCIES.csv.
            """);
        files.put("build.sh","""
            #!/bin/sh
            set -eu
            cd "$(dirname "$0")"
            if command -v sha256sum >/dev/null; then sha256sum -c SHA256SUMS
            else shasum -a 256 -c SHA256SUMS
            fi
            test ! -e build || { echo 'Use a fresh extraction.' >&2; exit 1; }
            test "$(find lib rune tools -type f | wc -l)" -eq "$(grep -Ec '  (lib|rune|tools)/' SHA256SUMS)"
            mkdir -p build/bootstrap build/generated build/classes
            javac --release 21 -proc:none -cp 'lib/*' -d build/bootstrap tools/ProvisionalRuneCompile.java
            java -Xss16m -Xmx1536m -cp 'build/bootstrap:lib/*' ProvisionalRuneCompile rune build/generated tools/rune-config.yml
            cmp tools/FrielBindings.java build/generated/FrielBindings.java
            find build/generated -name '*.java' > build/sources
            javac --release 21 -proc:none -cp 'lib/*' -d build/classes @build/sources tools/runtime/*.java
            java -cp 'build/classes:lib/*' friel.runtime.FrielBindings
            """);
        ObjectNode manifest=object().put("operation","friel.round-quotient-half-up/1").put("rune","10.10.0")
            .put("java",21).put("binding","friel.runtime.FrielBindings").put("definitionHash",definitionHash)
            .put("entry",invocation.path("entryClass").asText());
        manifest.set("sources",sourceHashes(files));manifest.set("dependencies",JSON.valueToTree(deps));
        files.put("rounding.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(manifest));
        var sums=new StringBuilder();
        files.forEach((path,content)->sums.append(NativeRuneExecution.hash(content.getBytes(StandardCharsets.UTF_8))).append("  ").append(path).append("\n"));
        deps.forEach((path,digest)->sums.append(digest).append("  ").append(path).append("\n"));
        files.put("SHA256SUMS",sums.toString());
        return deps;
    }

    // Calendar rows are external inputs. Ship the same convention as the visual editor,
    // including non-trading dates, without copying the author's saved test inputs.
    private JsonNode calendarPlan(JsonNode step,JsonNode fact)throws Exception {
        String port=fact.at("/contract/id").asText();
        var stored=step.at("/scope/calendars").path(port);
        if(stored.isObject()||!"*".equals(fact.at("/contract/max").asText())
                ||!"native-connected/9".equals(step.at("/function/featureProfile").asText()))return stored;
        // Older drafts kept calendar exclusions only in the pinned visual definition.
        if(!step.path("reads").path(port).path("inputId").equals(fact.path("id")))return stored;
        Path file=storage.resolve("visual-definitions").resolve(uuid(step.at("/function/functionId").asText())+".json");
        safe(file);
        if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))return stored;
        JsonNode doc=read(file);
        if(!doc.at("/reference/contentHash").equals(step.at("/function/contentHash")))return stored;
        var root=JSON.readTree(doc.path("document").asText()).at("/s/root");
        var nodes=new ArrayDeque<JsonNode>();nodes.add(root);
        while(!nodes.isEmpty()){
            var node=nodes.removeFirst();
            if(node.path("k").asText().equals("days")&&node.path("id").asText().equals(port)){
                var plan=object();
                var start=node.at("/a/0");
                if(start.path("k").asText().equals("fixed"))plan.putObject("start").set("date",start.path("v"));
                else plan.putObject("start").set("port",start.path("id"));
                plan.set("exclusions",node.has("holidays")?node.path("holidays"):JSON.createArrayNode());
                return plan;
            }
            node.path("a").forEach(nodes::addLast);
        }
        return stored;
    }
    private void calendarInputs(JsonNode definition,JsonNode pack,Map<String,String> files)throws Exception{
        var calendars=JSON.createArrayNode();
        for(var fact:definition.path("externalInputs")){
            for(var step:definition.path("steps")){
                if(!step.path("occurrenceId").equals(fact.path("scope")))continue;
                var plan=calendarPlan(step,fact);
                if(!plan.isObject())continue;
                var item=calendars.addObject().put("function",step.path("name").asText())
                    .put("inputId",fact.path("id").asText());
                for(var binding:pack.path("inputBindings"))if(fact.path("id").equals(binding.path("inputId")))
                    item.put("parameter",binding.path("field").asText());
                if(plan.at("/start/date").isTextual())item.set("startDate",plan.at("/start/date"));
                else{
                    var src=step.path("reads").path(plan.at("/start/port").asText());
                    item.set("startSource",src);
                    for(var binding:pack.path("inputBindings"))if(src.path("inputId").equals(binding.path("inputId")))
                        item.put("startParameter",binding.path("field").asText());
                }
                item.set("exclusions",plan.path("exclusions"));
            }
        }
        if(calendars.isEmpty())return;
        files.put("calendar-inputs.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(calendars));
        files.put("CALENDAR.md","""
            For each calendar-inputs.json entry, use the indicated start date or its source value.
            Call WorkingDays.rows(start, exclusions) with ISO dates parsed as LocalDate.
            Pass the returned rows in order as Working date and Sequence, numbered from 1.
            Supply the first 530 Monday-to-Friday dates from January 1 of the start year,
            omitting every exclusion. Stop at year 9999. Call WorkingDays.validate before
            passing externally prepared rows to Rune. Rune selects the requested date.
            """);
        files.put("support/WorkingDays.java","""
            import java.time.LocalDate;
            import java.util.*;
            public final class WorkingDays {
                public record Row(LocalDate date,int sequence){}
                public static List<Row> rows(LocalDate start,Collection<LocalDate> exclusions){
                    var days=new ArrayList<Row>();
                    for(LocalDate d=start.withDayOfYear(1);days.size()<530 && d.getYear()<=9999;d=d.plusDays(1)){
                        if(d.getDayOfWeek().getValue()<=5 && !exclusions.contains(d))
                            days.add(new Row(d,days.size()+1));
                    }
                    return List.copyOf(days);
                }
                public static void validate(LocalDate start,Collection<LocalDate> exclusions,List<Row> provided){
                    if(!rows(start,exclusions).equals(provided))throw new IllegalArgumentException("Calendar rows do not match the contract");
                }
            }
            """);
    }
    private static final String PROVIDED_HELP="""
        Compile the Rune sources together with Rune 10.10.0. Compile generated Java and all
        files under java/ together with JDK 21 and the pinned Rune dependencies. Install the
        FrielProvidedFunctions Guice module when creating the injector. The declared rounding
        operations require these bindings. Use the entry class and input mapping in invocation.json.
        """;

    public ObjectNode draftSource(String id, JsonNode request) throws Exception {
        closed(request,"definitionHash");
        String version=request.path("definitionHash").asText();
        ObjectNode view=current(id,version),pack=source(view);
        if(!pack.path("eligible").asBoolean())
            throw failure("EXPORT-UNSUPPORTED-001",pack.path("reason").asText("Complete the calculation in Design Studio first."));
        ObjectNode result=object().put("definitionHash",version).put("approved",false)
                .put("mainFile",pack.path("mainFile").asText());
        result.put("resultName",pack.at("/outputContract/name").asText()).put("resultField",pack.path("outputField").asText())
            .put("mixed",pack.has("implementationModule"));
        ObjectNode files=result.putObject("files");
        for(var entry:sourceText(pack.path("files")).entrySet()){
            String path=entry.getKey();
            if(!path.endsWith(".rosetta") && !(path.startsWith("java/")&&path.endsWith(".java")))continue;
            if(!path.matches("[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*")||path.contains(".."))
                throw failure("EXPORT-PATH","Invalid source path.");
            files.put(path,entry.getValue());
        }
        if(files.isEmpty())throw failure("RUNE-UNAVAILABLE","This saved contract has no Rune calculation.");
        if(sourceText(files).values().stream().anyMatch(HybridRounding::required)){
            var invocation=descriptor(current(id,version).path("definition"),pack);
            result.set("roundingInvocation",invocation);
            files.put("tools/FrielBindings.java",HybridRounding.module(sourceText(files).values()));
        }
        if(pack.has("implementationModule")){
            files.put("PROVIDED.md",PROVIDED_HELP);
            files.put("invocation.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(descriptor(view.path("definition"),pack)));
        }
        Map<String,String> support=new TreeMap<>();
        calendarInputs(view.path("definition"),pack,support);
        support.forEach(files::put);
        current(id,version);
        return result;
    }

    public Download draftZip(String id,JsonNode request)throws Exception {
        var result=draftSource(id,request);
        var files=sourceText(result.path("files"));
        files.put("DRAFT.txt","Unapproved source. No verification or approval is implied.\nSaved revision "
            +current(id,request.path("definitionHash").asText()).at("/definition/revision").asInt()
            +" · Rune model version 1\nSaved definition "+result.path("definitionHash").asText()
            +"\nContract result: "+result.path("resultName").asText()
            +(result.path("resultField").asText().isBlank()?"":" (contractState -> "+result.path("resultField").asText()+")")
            +"\nCompile the Rune sources together with Rune 10.10.0 and Java 21."
            +(files.containsKey("PROVIDED.md")?" See PROVIDED.md for the required Java bindings.":"")
            +(files.containsKey("CALENDAR.md")?" Follow CALENDAR.md for working-day inputs.":"")
            +(result.has("roundingInvocation")?" Use the included tools and libraries as described in README.md.":""));
        var deps=result.has("roundingInvocation")?roundingFiles(files,(ObjectNode)result.path("roundingInvocation"),result.path("definitionHash").asText()):new TreeMap<String,String>();
        return archive("source","Friel-draft.zip","application/zip","",files,files,deps);
    }

    public record TestedPackage(ObjectNode candidate, byte[] source) {}

    /** Check the standalone Rune from the saved Canvas against one server-verified test report. */
    public TestedPackage testPackage(String id, JsonNode report) throws Exception {
        String definitionHash = report.path("sourceHash").asText();
        ObjectNode view = current(id, definitionHash);
        JsonNode definition = view.path("definition");
        JsonNode outputs = report.path("outputs"), actual = report.path("wholeOutput");
        boolean rejection=report.at("/conditionEvidence/matched").asBoolean()&&"FAILED".equals(report.path("status").asText());
        if (!definition.equals(report.path("sourceDefinition")) || outputs.size() != 1 ||
                !outputs.path(0).path("source").equals(definition.path("finalOutput")) ||
                !rejection && !actual.path("present").isBoolean() ||
                (actual.path("present").asBoolean() && !actual.hasNonNull("actual"))) {
            throw failure("RUNE-OUTPUT", "The test must cover the output selected on the Canvas before this Rune can be approved.");
        }
        ObjectNode pack = source(view);
        if (!pack.path("eligible").asBoolean())
            throw failure("EXPORT-UNSUPPORTED-001", pack.path("reason").asText("Rune is unavailable for this calculation."));
        if (!sourceText(pack.path("files")).keySet().stream().anyMatch(name -> name.endsWith(".rosetta")))
            throw failure("RUNE-UNAVAILABLE", "This calculation has no Rune source to test.");

        ObjectNode verification = descriptor(definition, pack);
        ObjectNode example = verification.putArray("cases").addObject()
                .put("runId", uuid(report.path("runId").asText())).put("runHash", report.path("reportHash").asText());
        example.set("inputs", report.path("inputs"));
        if(rejection){
            if(report.has("wholeOutput")||pack.has("workflow")||pack.has("implementationModule"))
                throw failure("RUNE-REJECTION","This package cannot verify the rejecting condition independently.");
            rejectionTrace(verification,example,pack,report);
        }else if (actual.path("present").asBoolean()) example.set("expected", actual.path("actual"));
        else example.putNull("expected");
        if(!rejection&&report.has("evidencePlan")){
            example.put("expectedPresence",actual.path("present").asBoolean());
            stateTrace(verification,example,pack,report);
        }

        if(report.at("/evidencePlan/execution").isObject()){
            if(!"whole".equals(report.at("/evidencePlan/execution/selection/mode").textValue()))
                throw failure("RUNE-OUTPUT","Run the whole contract before checking a package.");
            executionTrace(verification,example,pack,report,rejection);
        }

        ObjectNode pending = object().put("formalApproved", false).put("label", "Tested Rune");
        pending.put("scope", "Test evidence for the saved calculation. Human approval is recorded separately.");
        Job job = new Job(id, definitionHash, "", (ObjectNode) definition, pending, toolchainPins());
        build(job, pack, verification, true);
        if (!job.state.path("status").asText().equals("READY")) {
            throw new org.finos.cdm.author.function.RuneFunctions.Failure(
                    job.state.path("contextChanged").asBoolean() ? 409 : 422,
                    job.state.path("failureCode").asText("RUNE-TEST"), job.state.path("message").asText("The Rune test could not finish."));
        }
        return new TestedPackage(job.state, archive("source", job.sourceName, job.sourceType,
                job.state.path("downloads").path("developer").path("filename").asText(), job.sourceFiles, job.files, job.dependencies).bytes());
    }

    /** Generated class to saved use. Expected calls are never supplied as observation sites. */
    private void executionTrace(ObjectNode verification,ObjectNode example,JsonNode pack,JsonNode report,
                                boolean rejection)throws Exception{
        JsonNode definition=report.path("definition");
        var graph=WorkflowChoices.routed(definition)?new WorkflowChoices.Graph(definition):null;
        ObjectNode sites=object(),expected=object(),calls=expected.putObject("calls");
        ObjectNode routes=expected.putObject("routes"),arms=expected.putObject("arms");
        for(JsonNode selected:report.path("selectedAlternatives"))if(selected.hasNonNull("alternativeId")){
            String id=selected.path("occurrenceId").asText();
            if(routes.has(id))throw failure("RUNE-ROUTE","A choice was selected more than once.");
            routes.set(id,selected.path("alternativeId"));
        }
        Map<String,JsonNode> nodes=new HashMap<>(),rows=new HashMap<>(),rules=new HashMap<>();
        for(JsonNode node:definition.path("steps"))nodes.put(node.path("occurrenceId").asText(),node);
        for(JsonNode row:report.path("components"))rows.put(row.path("occurrenceId").asText(),row);
        for(JsonNode typed:report.at("/testSchema/view/steps"))
            rules.put(typed.path("occurrenceId").asText(),typed.at("/step/rune"));
        Set<String> seen=new HashSet<>();
        boolean stopped=false;
        for(JsonNode fn:pack.path("functions")){
            String oid=fn.path("occurrenceId").asText(),entry=fn.path("entryClass").asText();
            JsonNode node=nodes.get(oid),row=rows.get(oid),rule=rules.get(oid);
            if(node==null||row==null||!seen.add(oid)||!fn.path("function").equals(node.path("function")))
                throw failure("RUNE-TRACE","The generated function no longer matches this use.");
            if(!"definition".equals(node.at("/function/kind").asText())){
                if(node.has("branch")||rejection)throw failure("RUNE-TRACE","The external function route is unverified.");
                continue;
            }
            if(entry.isBlank()||sites.has(entry)||rule==null||!rule.isObject())
                throw failure("RUNE-TRACE","A generated function cannot be identified uniquely.");
            ObjectNode site=sites.putObject(entry).put("occurrenceId",oid);
            site.set("route",graph==null?JSON.createArrayNode():JSON.valueToTree(WorkflowChoices.Graph.path(graph,node)));
            if(!Set.of("COMPLETED","FAILED").contains(row.path("status").asText())||stopped)continue;
            calls.put(oid,entry);
            stopped=rejection&&oid.equals(report.at("/conditionEvidence/occurrenceId").asText());
            if(stopped&&"conditions".equals(report.at("/conditionEvidence/phase").asText()))continue;
            int count=0;
            for(String part:List.of("set","aliases","additions","conditions","postconditions"))
                for(JsonNode kind:rule.path(part).findValues("kind"))if("if".equals(kind.textValue()))count++;
            if(count==0)continue;
            // Keep the old keys for simple decisions. Each nested site is scoped to its
            // saved owner, occurrence and unique expression node, including repeated operands.
            Map<String,JsonNode> choices=new LinkedHashMap<>();
            if(conditionalCount(rule.at("/set/expression"))>0)
                choices.put("assignOutput",rule.at("/set/expression"));
            for(JsonNode alias:rule.path("aliases")){
                JsonNode expr=alias.path("expression");
                if(conditionalCount(expr)==0)continue;
                String id=uuid(alias.path("id").asText()),symbol="";
                for(JsonNode map:fn.path("symbolMappings"))
                    if("alias".equals(map.path("symbolKind").textValue())&&id.equals(map.path("declarationId").textValue())){
                        if(!symbol.isEmpty())throw failure("RUNE-TRACE","Ambiguous generated calculation.");
                        symbol=map.path("symbol").asText();
                    }
                if(symbol.isBlank()||choices.putIfAbsent(symbol,expr)!=null)
                    throw failure("RUNE-TRACE","The generated calculation cannot be identified.");
                site.withObject("aliases").put(symbol,id);
            }
            if(count!=choices.values().stream().mapToInt(ContractExports::conditionalCount).sum())
                throw failure("RUNE-TRACE","The compiler cannot distinguish all internal alternatives. Keep this result unverified.");
            if(row.path("detailsAvailable").asBoolean())row=workflows.handle("GET",definition.path("workflowId").asText()
                    +"/runs/"+uuid(report.path("runId").asText())+"/components/"+uuid(oid),object());
            // Retain every observation site, including those predicted to be idle.
            // An extra, missing or different observed arm must still fail exact equality.
            Set<String> reached=null;
            if (ContractTestEvidence.observesDemand(report)&&site.has("aliases"))
                reached=ContractTestEvidence.activeAliases(rule,row).orElseThrow(()->
                    failure("RUNE-TRACE","An intermediate calculation route cannot be established."));
            for(var choice:choices.entrySet()){
                String symbol=choice.getKey();
                String alias=site.path("aliases").path(symbol).asText();
                JsonNode expr=choice.getValue();
                // A Money builder assignment can map to multiple bytecode offsets on
                // one line. Use the existing node-bound plan even for one decision.
                boolean amountSet=alias.isEmpty()&&BusinessRuneNames.generatedAmount(fn);
                if(!amountSet&&conditionalCount(expr)==1&&"if".equals(expr.path("kind").asText())){
                    site.withObject("decisions").put(symbol,1+expr.path("rules").size());
                    if(!alias.isEmpty()&&reached!=null&&!reached.contains(alias))continue;
                    int index=ContractTestEvidence.selectedArm(rule,row,expr);
                    if(index<0)throw failure("RUNE-TRACE","The recorded inputs cannot establish the selected alternative.");
                    arms.put(alias.isEmpty()?oid:oid+"/"+alias,index);
                }else{
                    var plan=site.withObject("decisions").putArray(symbol);
                    var trace=new DecisionTrace(rule,row,oid,alias.isEmpty()?"set":alias,arms);
                    trace.visit(expr,plan,alias.isEmpty()||reached==null||reached.contains(alias));
                    if(trace.nodes.size()!=conditionalCount(expr))throw trace.unverified(expr);
                }
            }
        }
        for(JsonNode step:nodes.values())if("definition".equals(step.at("/function/kind").asText())
                &&!seen.contains(step.path("occurrenceId").asText()))
            throw failure("RUNE-TRACE","A saved function is missing from the standalone calculation.");
        if(!sites.isEmpty()){
            verification.set("executionSites",sites);
            example.set("expectedTrace",expected);
        }else if(!routes.isEmpty()||rejection)
            throw failure("RUNE-TRACE","This route cannot be independently observed.");
    }

    private static int conditionalCount(JsonNode value){
        int count=0;
        for(JsonNode kind:value.findValues("kind"))if("if".equals(kind.textValue()))count++;
        return count;
    }

    // Model the generator's evaluation order. The observer receives the complete
    // control tree, never a list filtered to the path we expect to see.
    private static final class DecisionTrace {
        final JsonNode rule,row;
        final String occurrence,owner;
        final ObjectNode arms;
        final Set<String> nodes=new HashSet<>();
        int[] remaining={2048};
        DecisionTrace(JsonNode rule,JsonNode row,String occurrence,String owner,ObjectNode arms){
            this.rule=rule; this.row=row; this.occurrence=occurrence; this.owner=owner; this.arms=arms;
        }
        RuntimeException unverified(JsonNode e){
            return failure("RUNE-TRACE","Cannot verify an internal decision for step "+occurrence
                    +" at "+e.path("nodeId").asText(owner)+". This route is unverified.");
        }
        void visit(JsonNode e,ArrayNode block,boolean active){
            if(conditionalCount(e)==0)return;
            String kind=e.path("kind").asText();
            if(kind.equals("extract")||kind.equals("filter")){
                // The plan describes static sites only. Each actual row gets a separate
                // expectation, even when two equal items take exactly the same path.
                String id=uuid(e.path("nodeId").asText());
                String prefix=owner+"/each/"+id;
                String key=occurrence+"/"+prefix;
                var scope=ContractTestEvidence.iteration(rule,row,e,active).orElseThrow(()->unverified(e));
                if(arms.has(key)||conditionalCount(scope.body())!=conditionalCount(e))throw unverified(e);
                var loop=block.addObject().put("each",prefix).put("operation",kind);
                var plan=loop.putArray("body");
                int size=scope.values().size();
                for(int i=0;i<Math.max(1,size);i++){
                    if(--remaining[0]<0)throw unverified(e);
                    ObjectNode expected=object();
                    var child=new DecisionTrace(scope.rule(),size==0?row:scope.transition(row,i),occurrence,prefix,expected);
                    child.remaining=remaining;
                    ArrayNode fragment=i==0?plan:JSON.createArrayNode();
                    child.visit(scope.body(),fragment,size!=0);
                    if(i==0){
                        for(String node:child.nodes)if(!nodes.add(node)||nodes.size()>256)throw unverified(e);
                    }else if(!plan.equals(fragment))throw unverified(e);
                    if(size>0)arms.withArray(key).add(expected);
                }
            }else if(kind.equals("if")){
                if(--remaining[0]<0)throw unverified(e);
                String id=uuid(e.path("nodeId").asText());
                if(!nodes.add(id)||nodes.size()>256||e.path("rules").isEmpty())throw unverified(e);
                String key=owner+"/"+id;
                int selected=active?ContractTestEvidence.selectedArm(rule,row,e):-1;
                if(active){
                    if(selected<0||arms.has(occurrence+"/"+key))throw unverified(e);
                    arms.put(occurrence+"/"+key,selected);
                }
                int i=0;
                for(JsonNode r:e.path("rules")){
                    visit(r.path("when"),block,active&&selected>=i);
                    ObjectNode gate=block.addObject().put("key",key).put("index",i);
                    visit(r.path("then"),gate.putArray("yes"),active&&selected==i);
                    block=gate.putArray("no");
                    if(++i==e.path("rules").size())gate.put("fallback",i);
                }
                visit(e.path("otherwise"),block,active&&selected==i);
            }else if(kind.equals("construct")){
                for(JsonNode field:e.path("fields"))visit(field.path("expression"),block,active);
            }else if(e.has("left")&&e.has("right")){
                visit(e.path("left"),block,active);
                visit(e.path("right"),block,active);
            }else if(e.has("value")&&e.path("value").isObject()&&!kind.equals("switch")){
                visit(e.path("value"),block,active);
            }else throw unverified(e); // unsupported constructs remain unverified
        }
    }

    // Match the native validator identity to the projected class, source declaration and
    // ordinal. No failure message or exception alone is a condition witness.
    private static void rejectionTrace(ObjectNode verification,ObjectNode example,JsonNode pack,JsonNode report){
        ObjectNode trace=verification.putObject("conditionTrace");
        JsonNode expected=report.at("/expectation/predicate");
        JsonNode target=null;
        for(JsonNode fn:pack.path("functions")){
            String entry=fn.path("entryClass").asText(),oid=fn.path("occurrenceId").asText();
            if(entry.isBlank()||trace.has(entry))throw failure("RUNE-REJECTION","The exported function is ambiguous.");
            ArrayNode projected=trace.putArray(entry);
            JsonNode rule=null;
            for(JsonNode row:report.at("/testSchema/view/steps"))if(oid.equals(row.path("occurrenceId").asText()))rule=row.at("/step/rune");
            if(rule==null)throw failure("RUNE-REJECTION","The exported function has no pinned rule.");
            String source=pack.path("files").path(fn.path("file").asText()).asText();
            int previous=source.indexOf("func "+fn.path("entryPoint").asText()+":");
            if(previous<0)throw failure("RUNE-REJECTION","The exported function cannot be identified.");
            for(String phase:List.of("conditions","postconditions"))for(JsonNode guard:rule.path(phase)){
                String symbol="";
                for(JsonNode mapping:fn.path("symbolMappings"))if(mapping.path("declarationId").equals(guard.path("id"))
                        &&phase.equals(mapping.path("symbolKind").asText()))symbol=mapping.path("symbol").asText();
                String prefix=phase.equals("conditions")?"condition ":"post-condition ";
                int position=source.indexOf("    "+prefix+symbol+":",previous);
                if(symbol.isBlank()||position<0)throw failure("RUNE-REJECTION","The exported condition order could not be verified.");
                previous=position;
                ObjectNode pin=projected.addObject().put("occurrenceId",oid).put("phase",phase).put("ownerId",guard.path("id").asText())
                    .put("functionHash",fn.at("/function/contentHash").asText()).put("entryClass",entry).put("symbol",symbol);
                if(report.at("/evidencePlan/execution").isObject()){
                    pin.set("functionId",fn.at("/function/functionId"));
                    pin.set("functionRevision",fn.at("/function/revision"));
                    pin.set("definitionHash",report.path("sourceHash"));
                    JsonNode def=report.path("definition");
                    for(JsonNode node:def.path("steps"))if(oid.equals(node.path("occurrenceId").asText()))
                        pin.set("route",WorkflowChoices.routed(def)?JSON.valueToTree(WorkflowChoices.Graph.path(new WorkflowChoices.Graph(def),node)):JSON.createArrayNode());
                }
                if(oid.equals(expected.path("occurrenceId").asText())&&phase.equals(expected.path("phase").asText())
                    &&pin.path("ownerId").equals(expected.path("ownerId"))&&pin.path("functionHash").equals(expected.path("functionHash"))){
                    if(target!=null)throw failure("RUNE-REJECTION","The rejecting condition is ambiguous.");
                    target=pin;
                }
            }
        }
        if(target==null)throw failure("RUNE-REJECTION","The selected rejection is unavailable in the exported package.");
        if(report.at("/evidencePlan/execution").isObject()){
            for(String key:List.of("functionId","functionRevision","definitionHash","route"))
                if(!target.hasNonNull(key)||!target.path(key).equals(expected.path(key)))
                    throw failure("RUNE-REJECTION","The rejecting function or route differs from this expectation.");
        }else if(!report.path("selectedAlternatives").isEmpty() && expected.path("route").isEmpty())
            throw failure("RUNE-ROUTE","The selected route is not observable before the rejection.");
        example.set("expectedRejection",target);
    }

    /** Observe the existing state result, without modifying the published Rune interface. */
    private void stateTrace(ObjectNode verification,ObjectNode example,JsonNode pack,JsonNode report)throws Exception {
        Set<String> required=new HashSet<>(),observed=new HashSet<>();
        for(JsonNode choice:report.path("selectedAlternatives"))if(choice.hasNonNull("alternativeId"))
            required.add(choice.path("occurrenceId").asText()+"/"+choice.path("alternativeId").asText());
        if(pack.hasNonNull("outputField")){
            ArrayNode fields=verification.putArray("traceFields");
            for(JsonNode fn:pack.path("functions")){
                String oid=fn.path("occurrenceId").asText();
                JsonNode result=null,step=null;
                for(JsonNode def:report.at("/definition/steps"))if(oid.equals(def.path("occurrenceId").asText()))step=def;
                for(JsonNode row:report.path("components"))if(oid.equals(row.path("occurrenceId").asText()))result=row;
                if(result==null||step==null)throw failure("RUNE-TRACE","The recorded function is missing.");
                if(result.path("detailsAvailable").asBoolean())result=workflows.handle("GET",report.at("/definition/workflowId").asText()
                    +"/runs/"+uuid(report.path("runId").asText())+"/components/"+uuid(oid),object());
                JsonNode outcome=result.path("outcome");
                boolean present="COMPLETED".equals(result.path("status").asText())&&outcome.path("present").asBoolean();
                if(present&&!outcome.hasNonNull("actual"))throw failure("RUNE-TRACE","A recorded result is missing.");
                String field="";
                for(JsonNode item:pack.path("stateFields"))if(oid.equals(item.path("occurrenceId").asText())){field=item.path("field").asText();break;}
                if(field.isEmpty())throw failure("RUNE-TRACE","The calculated step is unavailable in the standalone state.");
                ObjectNode trace=fields.addObject().put("field",field).put("occurrenceId",oid).put("namespace",BusinessRuneSource.typeNamespace(fn));
                trace.set("port",fn.path("outputContract"));
                if(present)trace.set("expected",outcome.path("actual"));else trace.putNull("expected");
                if(present&&step.has("branch"))observed.add(step.at("/branch/choiceId").asText()+"/"+step.at("/branch/alternativeId").asText());
            }
            if(!fields.isEmpty())example.put("traceCount",fields.size());
        }
        if(!report.at("/evidencePlan/execution").isObject()&&!observed.containsAll(required))throw failure("RUNE-ROUTE","The standalone result cannot distinguish the selected alternative.");
    }

    private static SortedMap<String,String> sourceText(JsonNode source) {
        SortedMap<String,String> files = new TreeMap<>();
        source.fields().forEachRemaining(entry -> files.put(entry.getKey(), entry.getValue().asText()));
        return files;
    }

    private static ObjectNode sourceHashes(Map<String,String> files) {
        ObjectNode hashes = object();
        files.forEach((name, text) -> hashes.put(name, NativeRuneExecution.hash(text.getBytes(StandardCharsets.UTF_8))));
        return hashes;
    }

    private static void requireTestEvidence(JsonNode checked, JsonNode example,
            SortedMap<String,String> runeFiles, SortedMap<String,String> javaFiles, JsonNode toolchain) {
        JsonNode comparisons = checked.path("comparisons"), comparison = comparisons.path(0);
        if (!checked.path("compiled").asBoolean() || !checked.path("generatedJavaCompiled").asBoolean() ||
                !checked.path("nativeInvocationPerformed").asBoolean() || !checked.path("containerCleanupVerified").asBoolean() ||
                !sourceHashes(runeFiles).equals(checked.path("sourceHashes")) ||
                !sourceHashes(javaFiles).equals(checked.path("javaSourceHashes")) || comparisons.size() != 1 ||
                !comparison.path("runId").equals(example.path("runId")) ||
                !comparison.path("runHash").equals(example.path("runHash"))) {
            throw failure("RUNE-EVIDENCE", "Friel could not verify that this Rune build ran the selected test.");
        }
        JsonNode pins = checked.path("compilerSourcePins");
        if (!pins.isObject() || pins.size() != 6)
            throw failure("RUNE-EVIDENCE", "The Rune compiler evidence is incomplete.");
        pins.fields().forEachRemaining(pin -> {
            if (!pin.getValue().equals(toolchain.path(pin.getKey())))
                throw failure("RUNE-EVIDENCE", "The Rune compiler evidence differs from this build.");
        });
        if(example.has("expectedTrace")&&!example.path("expectedTrace").equals(comparison.path("executionTrace"))
            ||example.has("expectedRejection")&&!example.path("expectedRejection").equals(comparison.path("rejection"))
            ||example.has("expectedPresence")&&!example.path("expectedPresence").equals(comparison.path("present"))
            ||example.has("traceCount")&&!example.path("traceCount").equals(comparison.path("traceCount")))
            throw failure("RUNE-EVIDENCE","The standalone result, route or failed condition could not be verified.");
        if (!comparison.path("status").asText().equals("MATCHES"))
            throw failure("RUNE-COMPARISON", "The Rune code did not reproduce the recorded test result. Check the calculation on the Canvas.");
    }

    private void build(Job job,ObjectNode pack,ObjectNode verification,boolean testedPackage){
        try{
            SortedMap<String,String> files=sourceText(pack.path("files"));
            job.state=job.state.deepCopy().put("status","CHECKING").put("phase",verification.path("cases").isEmpty()?"Compiling Rune source":"Compiling and comparing selected examples");
            SortedMap<String,String> runeFiles=new TreeMap<>(),javaFiles=new TreeMap<>();files.forEach((n,t)->{if(n.startsWith("rune/"))runeFiles.put(n,t);else if(n.startsWith("java/"))javaFiles.put(n,t);});
            ObjectNode checked=checker.validate(runeFiles,verification,javaFiles);
            current(job.owner,job.hash);pinned(job);
            if (testedPackage) requireTestEvidence(checked, verification.path("cases").path(0), runeFiles, javaFiles, job.pins);
            else {
                ObjectNode fresh=approvals(job.owner,job.subject);
                if(!fresh.equals(job.approval))throw new org.finos.cdm.author.function.RuneFunctions.Failure(409,"EXPORT-PIN-001","Review evidence changed during generation. Refresh export readiness.");
            }
            boolean mixed=pack.path("mixed").asBoolean();
            ObjectNode sourceHashes=sourceHashes(files);
            ObjectNode checks=object().put("compiled",checked.path("compiled").asBoolean()).put("generatedJavaCompiled",checked.path("generatedJavaCompiled").asBoolean()).put("nativeInvocationPerformed",checked.path("nativeInvocationPerformed").asBoolean());
            checks.set("sourceHashes",sourceHashes);checks.set("comparisons",checked.path("comparisons").deepCopy());checks.set("compilerEvidence",checked.deepCopy());
            boolean matches=!checked.path("comparisons").isEmpty();for(JsonNode c:checked.path("comparisons"))matches&=c.path("status").asText().equals("MATCHES");
            checks.put("examplesMatched",matches).put("exampleCount",checked.path("comparisons").size());
            if(!checked.path("comparisons").isEmpty()&&!matches){job.state=job.state.deepCopy().set("checks",checks);throw failure("EXPORT-COMPARISON-001","The generated code did not match every selected reviewed example. No complete checked package is available.");}
            boolean legacyAdapter=pack.has("workflow");
            SortedMap<String,String> sourceFiles=new TreeMap<>(files);
            if(pack.has("implementationModule")){
                ObjectNode instructions=verification.deepCopy();
                instructions.remove("cases");
                sourceFiles.put("PROVIDED.md",PROVIDED_HELP);
                sourceFiles.put("invocation.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(instructions));
            }
            calendarInputs(job.subject,pack,sourceFiles);
            boolean hybrid=runeFiles.values().stream().anyMatch(HybridRounding::required);
            if(hybrid){
                var request=verification.deepCopy();
                request.remove("cases");
                roundingFiles(sourceFiles,request,job.hash);
            }
            boolean singleRune=sourceFiles.size()==1&&runeFiles.size()==1;
            String language=hybrid?"Rune + Java":runeFiles.isEmpty()?"Java":javaFiles.isEmpty()?"Rune":"Rune + Java";
            String sourceReadme="# "+language+" source\n\nEntry point: "+pack.path("entryClass").asText()+". These are the exact checked computation sources for saved version "+job.subject.path("revision").asInt()+". Use Rune 10.10.0 and Java 21 with the dependencies identified in the developer package. Supply values when using the code. This source bundle excludes build tools and libraries.\n"+(legacyAdapter?"The workflow.json descriptor and Java adapter are required wiring. Invoke ExportInvocation with workflow.json, inputs JSON keyed by its external input IDs, and an output JSON path.\n":"Compile all Rune sources together, preserving their relative paths.\n");
            if(hybrid)sourceReadme="Exact half-up package. Use the included libraries, tools and binding as described in README.md. Run sh build.sh in a fresh extraction with JDK 21.\n";
            sourceReadme+="\nSaved revision "+job.subject.path("revision").asInt()+" · Rune model version 1\n";
            if(sourceFiles.containsKey("CALENDAR.md"))sourceReadme+="Follow CALENDAR.md for working-day inputs.\n";
            if(pack.has("implementationModule"))sourceReadme+=PROVIDED_HELP;
            if(pack.has("outputField"))sourceReadme+="Contract result: contractState -> "+pack.path("outputField").asText()+"\n";
            if(!singleRune)sourceFiles.put("SOURCE-README.md",sourceReadme);
            files.put("approvals.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(job.approval));
            files.put("source-map.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(pack.path("sourceMaps")));
            files.put("checks.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(checks));
            files.put("README.md","# Rune source package\n\nThis package contains the exact saved business computation, its typed interfaces and dependency pins. Run sh build.sh using Java 21 and the included pinned libraries to compile all Rune files together with Rune 10.10.0. See manifest.json for the entry point and approvals.json for the actual approval scope. Source compilation and example comparisons do not confer approval. Supply the declared values when using this code. Friel transport/resource checks and durable event/history orchestration are not included. No populated private scenarios are included.\n");
            String namespaces=String.join("\n",runeFiles.values().stream().map(text->"  - "+text.lines().findFirst().orElseThrow().substring("namespace ".length())).toList());
            files.put("tools/rune-config.yml","model:\n  name: Exported contract\n  defaultSerialisationFormat: RUNE_JSON\ndependencies:\ngenerators:\n  namespaces:\n"+namespaces+"\n");
            files.put("tools/ProvisionalRuneCompile.java",Files.readString(repository.resolve("p0-evidence/src/test/compiler/ProvisionalRuneCompile.java")));
            files.put("build.sh","#!/bin/sh\nset -eu\ncd \"$(CDPATH= cd -- \"$(dirname \"$0\")\" && pwd)\"\nmkdir -p build/bootstrap build/generated build/classes\njavac --release 21 -cp 'lib/*' -d build/bootstrap tools/ProvisionalRuneCompile.java\n"+(runeFiles.isEmpty()?"":"java -Xss16m -Xmx1536m -cp 'build/bootstrap:lib/*' ProvisionalRuneCompile rune build/generated tools/rune-config.yml\n")+"find build/generated -name '*.java' > build/sources\nif [ -d java ]; then find java -name '*.java' >> build/sources; fi\nif [ -s build/sources ]; then javac --release 21 -cp 'lib/*' -d build/classes @build/sources; fi\n");
            if(!legacyAdapter){
                ObjectNode invocation=verification.deepCopy();
                invocation.remove("cases");
                files.put("invocation.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(invocation));
                files.put("tools/runtime/ExportInvocation.java",Files.readString(repository.resolve("p0-evidence/src/test/compiler/ExportInvocation.java")));
                files.put("tools/runtime/LocalTypes.java",Files.readString(repository.resolve("p0-evidence/src/main/java/org/finos/cdm/author/function/LocalTypes.java")));
                files.put("build.sh",files.get("build.sh")+"javac --release 21 -cp 'build/classes:lib/*' -d build/classes tools/runtime/*.java\n");
                files.put("README.md",files.get("README.md")+"\nFor a JSON invocation through the declared input types, run:\n\n"
                    +"    java -cp 'build/classes:lib/*' ExportInvocation invocation.json inputs.json result.json\n\n"
                    +"Key the inputs by the external input IDs in invocation.json. The adapter reports unavailable required values as input errors.\n");
            }
            if(legacyAdapter)files.put("README.md","# Rune and existing Java source package\n\nRun sh build.sh using Java 21 and the included pinned libraries. The typed workflow adapter calls the exact Rune bodies and existing supplied Java implementations in their saved order. Run java -cp 'build/classes:lib/*' ExportInvocation workflow.json /absolute/path/to/inputs.json /absolute/path/to/result.json. Inputs are JSON keyed by the external input IDs in workflow.json. See approvals.json for the exact approval scope and checks.json for selected example comparisons. No populated private scenarios, provider credentials or private cache material are included. This is not a deployment service or a general Java generator.\n");
            JsonNode profile=JSON.readTree(repository.resolve("p0-evidence/authoring/RuneFunctionProfile-v5.json").toFile());
            SortedMap<String,String> deps=new TreeMap<>();for(JsonNode dep:profile.path("dependencies"))deps.put(dep.path("path").asText(),dep.path("sha256").asText());
            ObjectNode manifest=object().put("schemaVersion","friel-business-source-package/2").put("workflowId",job.owner).put("revision",job.subject.path("revision").asInt()).put("definitionHash",job.hash).put("name",job.subject.path("name").asText()).put("generationId",job.id).put("entryPoint",pack.path("entryPoint").asText()).put("entryClass",pack.path("entryClass").asText()).put("artifactMode",runeFiles.isEmpty()?"java-source":mixed?"rune-java-source":"rune-source").put("namingPolicy",BusinessRuneNames.DOMAIN_POLICY).put("approved",job.approval.path("formalApproved").asBoolean()).put("runeVersion","10.10.0").put("createdAt",Instant.now().toString());
            if(pack.has("resolution"))manifest.set("exportResolution",pack.path("resolution").deepCopy());
            manifest.putArray("hostRequirements").add("Java21").add("POSIX shell for build.sh");manifest.set("sourceHashes",sourceHashes);manifest.set("dependencies",profile.path("dependencies").deepCopy());manifest.set("functions",pack.path("functions").deepCopy());manifest.set("inputBindings",pack.path("inputBindings").deepCopy());manifest.set("output",pack.path("outputContract").deepCopy());
            if(pack.has("stateFields"))manifest.set("stateFields",pack.path("stateFields").deepCopy());
            if(pack.has("outputField"))manifest.set("outputField",pack.path("outputField"));
            if(pack.has("inputRequirements"))manifest.set("stepInputs",pack.path("inputRequirements").deepCopy());
            manifest.set("sourceInventory",JSON.valueToTree(sourceFiles.keySet()));
            files.put("SOURCE-README.md",sourceReadme);
            if(hybrid){
                manifest.put("artifactMode","rune-java-rounding");
            }
            files.putAll(sourceFiles);
            files.put("manifest.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(manifest));
            ObjectNode hashes=object();files.forEach((n,s)->hashes.put(n,NativeRuneExecution.hash(s.getBytes(StandardCharsets.UTF_8))));deps.forEach(hashes::put);
            files.put("file-hashes.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(hashes));
            hashes.put("file-hashes.json",NativeRuneExecution.hash(files.get("file-hashes.json").getBytes(StandardCharsets.UTF_8)));
            long textBytes=0;for(String text:files.values())textBytes+=text.getBytes(StandardCharsets.UTF_8).length;if(textBytes>4_194_304)throw failure("LIMIT-001","Complete source and evidence exceed the4MiB text package limit.");
            ObjectNode response=object().put("generationId",job.id).put("status","READY").put("phase",mixed?"Code package generated":"Rune code generated").put("definitionHash",job.hash).put("bundleHash",hash(hashes)).put("mainFile",pack.path("mainFile").asText());
            if (testedPackage) {
                ObjectNode identity = object().put("definitionHash", job.hash);
                if(hybrid)identity.set("roundingFiles",sourceHashes(sourceFiles));
                identity.set("sources", sourceHashes);
                identity.set("dependencies", manifest.path("dependencies"));
                identity.set("compiler", job.pins);
                ObjectNode entry = verification.deepCopy();
                entry.remove("cases");
                identity.set("entry", entry);
                response.put("buildHash", hash(identity));
            }
            response.set("manifest",manifest);response.set("checks",checks);response.set("approval",job.approval);ObjectNode visible=response.putObject("files");files.forEach(visible::put);response.set("fileHashes",hashes);
            ArrayNode visibleSources=response.putArray("sourceFiles");
            for(String path:sourceFiles.keySet())if(path.endsWith(".rosetta")||path.endsWith(".java")){
                String label=pack.path("names").path(path).asText(path.substring(path.lastIndexOf('/')+1));if(path.endsWith(".rosetta")&&!label.endsWith(".rosetta"))label+=".rosetta";
                visibleSources.addObject().put("path",path).put("label",label);
            }
            String stem=ProvisionalRuneGenerator.base(job.subject.path("name").asText(),false,"contract",Set.of())+"-v"+job.subject.path("revision").asInt();
            job.sourceName=stem+(singleRune?".rosetta":"-source.zip");job.sourceType=singleRune?"text/plain; charset=utf-8":"application/zip";
            ObjectNode downloads=response.putObject("downloads");downloads.putObject("source").put("filename",job.sourceName).put("mediaType",job.sourceType).put("singleFile",singleRune).put("language",language);
            downloads.putObject("developer").put("filename",stem+"-developer.zip").put("mediaType","application/zip");
            response.put("namingPolicy",BusinessRuneNames.DOMAIN_POLICY).put("reviewEvidenceHash",hash(job.approval));
            job.sourceFiles=Collections.unmodifiableSortedMap(sourceFiles);
            job.files=Collections.unmodifiableSortedMap(files);job.dependencies=Collections.unmodifiableSortedMap(deps);job.state=response;
        }catch(Exception e){job.state=job.state.deepCopy().put("generationId",job.id).put("status","FAILED").put("phase","Export could not be checked").put("message",Objects.toString(e.getMessage(),"Export verification failed.")).put("failureCode",e instanceof org.finos.cdm.author.function.RuneFunctions.Failure f?f.code:"EXPORT_CHECK_FAILED").put("contextChanged",e instanceof org.finos.cdm.author.function.RuneFunctions.Failure f&&f.status==409);}
    }
    private synchronized Job job(String id,String generation)throws Exception{
        Job j=jobs.get(uuid(generation));if(j==null||!j.owner.equals(uuid(id))||System.nanoTime()-j.created>TTL)throw new org.finos.cdm.author.function.RuneFunctions.Failure(410,"EXPORT-EXPIRED-001","This export expired. Generate the saved version again.");return j;
    }
    public ObjectNode status(String id,String generation)throws Exception {Job j=job(id,generation);current(id,j.hash);pinned(j);if(!approvals(id,j.subject).equals(j.approval))throw new org.finos.cdm.author.function.RuneFunctions.Failure(409,"EXPORT-PIN-001","Review evidence changed. Export this saved version again.");return j.state.deepCopy();}
    public record Download(byte[] bytes,String mediaType,String filename){}
    /** Omission retains the original developer ZIP contract for older local clients. */
    public byte[] download(String id,JsonNode request)throws Exception {return artifact(id,request).bytes();}
    public Download artifact(String id,JsonNode request)throws Exception {
        return checkedArtifact(id, request, false);
    }

    public Download workspaceArtifact(String id, JsonNode request) throws Exception {
        return checkedArtifact(id, request, true);
    }

    private Download checkedArtifact(String id, JsonNode request, boolean requireRuneApproval) throws Exception {
        closed(request,"generationId","bundleHash","artifact");
        if(request.has("artifact")&&!request.path("artifact").isTextual())throw failure("INPUT-001","Choose source or developer download.");
        String kind=request.path("artifact").asText("developer");if(!Set.of("source","developer").contains(kind))throw failure("INPUT-001","Choose source or developer download.");Job j=job(id,request.path("generationId").asText());current(id,j.hash);pinned(j);
        if(!j.state.path("status").asText().equals("READY")||!j.state.path("bundleHash").equals(request.path("bundleHash")))throw failure("EXPORT-PIN-001","Choose the exact checked export.");
        if(!approvals(id,j.subject).equals(j.approval))throw new org.finos.cdm.author.function.RuneFunctions.Failure(409,"EXPORT-PIN-001","Review evidence changed. Refresh export readiness.");
        if (requireRuneApproval && !j.state.path("manifest").path("artifactMode").asText().equals("java-source"))
            throw new org.finos.cdm.author.function.RuneFunctions.Failure(409, "RUNE-APPROVAL", "Test and approve the current calculation in Review contract logic before downloading its Rune code.");
        return archive(kind, j.sourceName, j.sourceType,
                j.state.path("downloads").path("developer").path("filename").asText(), j.sourceFiles, j.files, j.dependencies);
    }

    public Download approvedDeveloperArchive(JsonNode candidate, JsonNode approval) throws Exception {
        SortedMap<String,String> files = sourceText(candidate.path("files"));
        ObjectNode hashes = sourceHashes(files);
        SortedMap<String,String> deps = new TreeMap<>();
        for (JsonNode dep : candidate.path("manifest").path("dependencies"))
            deps.put(dep.path("path").asText(), dep.path("sha256").asText());
        deps.forEach(hashes::put);
        if (!hashes.equals(candidate.path("fileHashes")) || !hash(hashes).equals(candidate.path("bundleHash").asText()))
            throw failure("RUNE-PACKAGE", "The saved Rune files differ from the checked package.");
        String receipt = JSON.writerWithDefaultPrettyPrinter().writeValueAsString(approval);
        files.put("rune-approval.json", receipt);
        if(!files.containsKey("rounding.json"))files.put("README.md", files.get("README.md") + "\nThe exact Rune test and release approval are recorded in rune-approval.json.\n");
        files.remove("file-hashes.json");
        hashes = sourceHashes(files);
        deps.forEach(hashes::put);
        files.put("file-hashes.json", JSON.writerWithDefaultPrettyPrinter().writeValueAsString(hashes));
        return archive("developer", "", "", candidate.path("downloads").path("developer").path("filename").asText(),
                Collections.emptySortedMap(), files, deps);
    }

    private Download archive(String kind, String sourceName, String sourceType, String developerName,
            SortedMap<String,String> sourceFiles, SortedMap<String,String> files, SortedMap<String,String> dependencies) throws Exception {
        // Revalidate pins for both formats; developer downloads use the exact captured dependency bytes.
        JsonNode profile=JSON.readTree(repository.resolve("p0-evidence/authoring/RuneFunctionProfile-v5.json").toFile());
        Path capture=repository.resolve(profile.path("capture").asText());
        for(var e:dependencies.entrySet()){
            Path p=capture.resolve(e.getKey());
            if(!e.getKey().matches("lib/[A-Za-z0-9_.-]+\\.jar")||Files.isSymbolicLink(p)||!NativeRuneExecution.hash(Files.readAllBytes(p)).equals(e.getValue()))
                throw failure("PIN-001","A pinned source dependency changed.");
        }
        if(kind.equals("source")&&sourceType.startsWith("text/plain"))
            return new Download(sourceFiles.values().iterator().next().getBytes(StandardCharsets.UTF_8),sourceType,sourceName);
        SortedMap<String,String> selected=kind.equals("source")?sourceFiles:files;
        ByteArrayOutputStream out=new ByteArrayOutputStream();long total=0;
        try(ZipOutputStream zip=new ZipOutputStream(out,StandardCharsets.UTF_8)){
            for(var e:selected.entrySet()){byte[] data=e.getValue().getBytes(StandardCharsets.UTF_8);total+=data.length;if(total>4_194_304)throw failure("LIMIT-001","Source archive exceeds its limit.");ZipEntry z=new ZipEntry(e.getKey());z.setTimeLocal(LocalDateTime.of(1980,1,1,0,0));zip.putNextEntry(z);zip.write(data);zip.closeEntry();}
            if(kind.equals("developer")||selected.containsKey("rounding.json"))for(var e:dependencies.entrySet()){
                if(!e.getKey().matches("lib/[A-Za-z0-9_.-]+\\.jar"))throw failure("PATH-001","Invalid dependency path.");
                Path p=capture.resolve(e.getKey());if(Files.isSymbolicLink(p)||!NativeRuneExecution.hash(Files.readAllBytes(p)).equals(e.getValue()))throw failure("PIN-001","A pinned source dependency changed.");
                byte[] data=Files.readAllBytes(p);total+=data.length;if(total>134_217_728)throw failure("LIMIT-001","Package exceeds128MiB.");
                ZipEntry z=new ZipEntry(e.getKey());z.setTimeLocal(LocalDateTime.of(1980,1,1,0,0));zip.putNextEntry(z);zip.write(data);zip.closeEntry();
            }
        }return new Download(out.toByteArray(),"application/zip",kind.equals("source")?sourceName:developerName);
    }
}
