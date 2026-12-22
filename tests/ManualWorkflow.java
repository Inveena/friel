package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.finos.cdm.author.compiler.ContractExports;
import org.finos.cdm.author.compiler.WorkflowRuneExport;
import org.finos.cdm.author.function.NativeFunctionRevisions;
import org.finos.cdm.author.function.RuneFunctionWorkspace;
import org.finos.cdm.author.function.RuneFunctions;
import org.finos.cdm.author.persistence.NativeCompositionRecords;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Synthetic approval test. Runs in a fresh process for each lifecycle stage. */
public final class ManualWorkflow {
    private static String id() { return UUID.randomUUID().toString(); }
    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
    private static ObjectNode node(String kind) { return object().put("kind",kind).put("nodeId",id()); }

    public static void main(String[] args) throws Exception {
        Path repo = Path.of(".").toRealPath();
        Path storage = repo.resolveSibling("synthetic").toRealPath();
        check(storage.getParent().equals(repo.getParent()) && Files.exists(repo.resolveSibling("proof")),
            "Use the manual assembly's disposable root.");
        String profile = args[1];
        check(Set.of("native-connected/7","native-connected/9").contains(profile), "Unknown profile");
        var functions = new RuneFunctionWorkspace(storage,repo);
        var revisions = new NativeFunctionRevisions(storage,repo,functions);
        var records = new NativeCompositionRecords(storage,repo);
        try (var composer = new ComposerWorkflowApi(storage,repo,records,revisions);
             var legacy = new WorkflowService(storage,repo,records,revisions)) {
            Path file = storage.resolve("witness.json");
            if (args[0].equals("author")) {
                check(!Files.exists(file),"Expected a fresh test workspace");
                ObjectNode state = author(composer,functions,revisions,records,profile);
                Files.writeString(file,state.toString());
                System.out.println("Saved two connected Studio functions.");
                return;
            }
            JsonNode state = JSON.readTree(file.toFile());
            String workflow = state.path("id").asText();
            JsonNode reopened = composer.current(workflow);
            check(reopened.path("definition").equals(state.path("definition")), "Saved definition changed");
            check(reopened.at("/validation/ready").asBoolean(), "Saved connection did not validate");
            System.out.println("Reopened the exact saved revision in a fresh process.");
            
            
            try (var tests = new ContractTests(storage,new ContractTestSchema(storage,repo,composer,legacy,records),composer,legacy)) {
                var logic = new ContractLogicReview(storage,composer,tests);
                if (args[0].equals("reopen") || args[0].equals("boundary")) {
                    var schema = tests.describe(object().put("kind","composer-workflow").put("id",workflow)
                            .set("definition",state.path("definition")));
                    var codes = new java.util.ArrayList<String>();
                    for(JsonNode n : schema.path("currencies")) codes.add(n.asText());
                    check(codes.size()==178 && org.finos.cdm.author.function.NativeRuneExecution.hash(
                        String.join(" ",codes).getBytes(java.nio.charset.StandardCharsets.US_ASCII)).equals("62185bf8d74197e249d7a609a697f81820def9ca894cc3e9121c82497358f453"),"Currency list changed");
                    check(!logic.view(workflow,0).path("outputs").isEmpty(),"Missing output");
                    if (args[0].equals("reopen")) {
                        System.out.println("Review and 178 currency choices match the reference list.");
                        return;
                    }
                    // Write only to the scratch fixture once all lifecycle checks have finished.
                    Path marker = storage.resolve("native-compositions").resolve(workflow).resolve(".studio-origin.json");
                    Files.writeString(marker,"{}",java.nio.file.StandardOpenOption.CREATE_NEW);
                    try {
                        logic.view(workflow,0);
                        throw new AssertionError("Source-dependent review opened in manual mode");
                    } catch (RuneFunctions.Failure e) {
                        check("REVIEW-SOURCE".equals(e.code),"Unexpected restriction "+e.code);
                    }
                    check(TestedRuneReleases.selectionIssue(object(), object()).isEmpty(),"Manual selection blocked");
                    for (String key : List.of("business","independentReview")) {
                        ObjectNode model=object();
                        model.putObject("originalReading").putObject(key);
                        check(!TestedRuneReleases.selectionIssue(model,object()).isEmpty(),"Missing review accepted");
                    }
                    System.out.println("Source-dependent review and release selections refused.");
                    return;
                }
                check(args[0].equals("test"),"Unknown stage");
                var exports = new ContractExports(repo,storage,composer,new WorkflowRuneExport(repo,storage,revisions,legacy),
                        new ScenarioResultReviews(storage,composer,legacy).withContractTests(tests),Runnable::run,revisions);
                var releases = new TestedRuneReleases(storage,logic,tests,exports,Runnable::run);
                try {
                    check(!releases.readiness(workflow).path("status").asText().equals("READY"), "Untested revision admitted");
                    var denied=object().put("definitionHash",state.at("/definition/contentHash").asText())
                        .put("approvalHash","0".repeat(64)).put("artifact","source");
                    try { releases.download(workflow,denied);throw new AssertionError("Untested download"); }
                    catch (RuneFunctions.Failure f) {check(f.status==409,f.code);}
                    run(tests,releases,state,"-1","0");
                    run(tests,releases,state,"0","0");
                    var request = run(tests,releases,state,"3","24");
                    var ready = releases.readiness(workflow);
                    check(ready.path("status").asText().equals("READY"), ready.toString());
                    request.put("flowBasis",logic.view(workflow,0).path("flowBasis").asText())
                           .put("evidenceHash",ready.path("evidenceHash").asText());
                    check(ready.path("cases").size()==3,"Missing cases");
                    for(var row:ready.path("cases")){
                        var trace=row.path("observed");
                        var arms=trace.path("arms");
                        check(trace.path("calls").size()==2 && arms.size()==1 &&
                            arms.elements().next().asInt(-1)==(row.path("name").asText().equals("Units 3")?0:1),"Incorrect branch");
                    }
                    for(String field:java.util.List.of("proofHash","evidenceHash")){
                        try { releases.approve(workflow,request.deepCopy().put(field,"0".repeat(64)));throw new AssertionError(field); }
                        catch (RuneFunctions.Failure f) {check(f.status==409,f.code);}
                    }
                    var approval = releases.approve(workflow,request);
                    check(releases.readiness(workflow).path("status").asText().equals("APPROVED"),"Approval missing");
                    ObjectNode download=object().put("definitionHash",request.path("definitionHash").asText())
                            .put("approvalHash",approval.path("contentHash").asText()).put("artifact","source");
                    try { releases.download(workflow,denied);throw new AssertionError("Wrong approval accepted"); }
                    catch (RuneFunctions.Failure f) {check(f.status==409,f.code);}
                    byte[] source = releases.download(workflow,download).bytes();
                    check(source.length>0,"Missing source");
                    var reopenedReleases = new TestedRuneReleases(storage,logic,tests,exports,Runnable::run);
                    try {
                        check(Arrays.equals(source,reopenedReleases.download(workflow,download).bytes()),"Reopened export differs");
                    } finally { reopenedReleases.close(); }
                    run(tests,releases,state,"2","17");
                    try { releases.download(workflow,download);throw new AssertionError("Outdated export accepted"); }
                    catch (RuneFunctions.Failure f) {check(f.status==409,f.code);}
                    System.out.println("Branch traces, mismatch and stale evidence controls passed.");
                    System.out.println("Synthetic approval passed. Reopened verified Rune bytes " + source.length);
                } finally { releases.close(); }
            }
        }
    }

    private static ObjectNode author(ComposerWorkflowApi composer, RuneFunctionWorkspace functions,
                                     NativeFunctionRevisions revisions, NativeCompositionRecords records,String profile) throws Exception {
        var studio = new NativeCompositionWorkspace(records,revisions);
        var origin = studio.create(object().put("kind","native").put("name","Two service charges"));
        String workflow = origin.path("packageId").asText();
        for (String name : List.of("Count two services per unit","Apply a fixed price of four")) {
            origin = studio.edit(workflow,object().put("expectedRevision",origin.path("packageRevision").asInt())
                    .put("action","addComponent").put("name",name));
        }
        var def = composer.frameworks.prepare(workflow);
        String external = id();
        var facts = def.putArray("externalInputs");
        ObjectNode source = object().put("kind","input").put("inputId",external);
        check(def.path("steps").size()==2,"Expected two steps");
        for (JsonNode entry : def.path("steps")) {
            ObjectNode step = (ObjectNode)entry;
            boolean first = facts.isEmpty();
            String name = step.path("name").asText(), occurrence = step.path("occurrenceId").asText();
            var fresh = functions.create(object().put("featureProfile",profile).put("name",name));
            String fid = fresh.path("id").asText();
            ObjectNode fn = object().put("id",fid).put("name",name).put("purpose",name);
            var r = fn.putObject("rune");
            for (String field : List.of("localTypes","aliases","conditions","postconditions","additions")) r.putArray(field);
            var in = RuneFunctions.newPort(id(),first ? "Units" : "Services");
            var out = RuneFunctions.newPort(id(),first ? "Services" : "Charge");
            String port = in.path("id").asText(), output = out.path("id").asText();
            r.putArray("inputs").add(in);
            r.set("output",out);
            var product = node("multiply");
            product.set("left",node("reference").put("inputId",port));
            product.set("right",node("number").put("value",first ? "2" : "4"));
            if (first) {
                var guard=node("gt");
                guard.set("left",node("reference").put("inputId",port));
                guard.set("right",node("number").put("value","0"));
                var decision=node("if");
                var rule=decision.putArray("rules").addObject().put("id",id());
                rule.set("when",guard);
                rule.set("then",product);
                decision.set("otherwise",node("number").put("value","0"));
                product=decision;
            }
            r.putObject("set").put("id",id()).put("target",output).set("expression",product);
            StudioFunctions.validate(fn,profile);
            var saved = functions.save(fid,object().put("expectedDraftRevision",1).set("step",fn));
            var selected = revisions.select(fid,2,saved.path("definitionHash").asText());
            step.remove("placeholder");
            step.put("kind","function").set("function",selected);
            step.putObject("reads").set(port,source);
            if (first) {
                ObjectNode fact=facts.addObject().put("id",external).put("name","Units").put("scope",occurrence)
                        .put("unit","").put("businessScope","Number of units supplied");
                fact.set("contract",in);
                fact.putArray("localTypes");
                fact.putObject("contractRef").put("inputId",port).set("function",selected);
            }
            source=object().put("kind","output").put("occurrenceId",occurrence).put("outputPortId",output);
            source.putArray("fieldPath");
        }
        def.set("finalOutput",source);
        def.remove("contentHash");
        def.put("contentHash",hash(def));
        var saved = composer.handle("POST",workflow+"/save",object().put("expectedRevision",0).put("requestId",id()).set("definition",def));
        check(saved.at("/validation/ready").asBoolean(),saved.path("validation").toString());
        return object().put("id",workflow).put("input",external).set("definition",saved.path("definition"));
    }

    private static ObjectNode run(ContractTests tests, TestedRuneReleases releases, JsonNode state,
                                  String units, String expected) throws Exception {
        String workflow = state.path("id").asText(), hash = state.at("/definition/contentHash").asText();
        String test = id(), path = "composer-workflow/" + workflow + "/" + test;
        var schema=tests.describe(object().put("kind","composer-workflow").put("id",workflow));
        var inputs=object().put(state.path("input").asText(),units);
        var draft=object().put("revision",0).put("requestId",id()).put("definitionHash",hash).put("name","Units "+units);
        draft.set("inputs",inputs);
        draft.set("expectedBasis",ContractTestSchema.basis(schema,inputs));
        draft.putObject("expectation").put("actual",expected).put("present",true).put("considered",true);
        draft.putObject("review").put("author","Synthetic regression").put("confirmed",true)
                .put("rationale","Two services per unit at four per service.");
        tests.handle("POST",path,draft);
        tests.handle("POST",path+"/submit",object().put("revision",1).put("sourceHash",hash));
        JsonNode report=object();
        for (int i=0;i<1250;i++) {
            report=tests.handle("GET",path+"/result",object());
            if (!Set.of("QUEUED","RUNNING").contains(report.path("status").asText())) break;
            Thread.sleep(120);
        }
        if(!report.path("status").asText().equals("COMPLETED")) System.out.println(report.findValues("message"));
        check(report.path("status").asText().equals("COMPLETED"),report.path("status")+" "+report.path("message"));
        if(units.equals("2")){
            check(report.at("/comparison/status").asText().equals("DIFFERENT"),"Wrong expectation accepted");
            var status=releases.readiness(workflow).path("status").asText();
            check(!status.equals("APPROVED")&&!status.equals("READY"),"Mismatch admitted "+status);
            return object();
        }
        check(report.at("/comparison/status").asText().equals("MATCHES"),"Exact comparison did not pass");
        check(new BigDecimal(expected).compareTo(new BigDecimal(report.at("/wholeOutput/actual").asText()))==0,"Wrong amount");
        var request=object().put("definitionHash",hash).put("testId",test).put("reportHash",report.path("reportHash").asText());
        releases.start(workflow,request);
        var replay = releases.status(workflow,hash,test);
        check(replay.path("status").asText().equals("TESTED"),replay.toString());
        System.out.println("Native and verified export matched "+units+" units => "+expected);
        return request.put("proofHash",replay.path("contentHash").asText());
    }
}
