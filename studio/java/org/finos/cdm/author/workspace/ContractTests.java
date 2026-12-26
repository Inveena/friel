package org.finos.cdm.author.workspace;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;import java.nio.channels.FileChannel;import java.time.Instant;import java.util.*;
import org.finos.cdm.author.function.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Named drafts and a durable one-to-one test/run claim, outside pinned execution classes. */
public final class ContractTests implements AutoCloseable {
 private final Path root,storage;private final ContractTestSchema schemas;private final ComposerWorkflowApi composer;private final WorkflowService workflows;
 private final TestAdapter adapter;
 /** Optional host services. Exact comparison, execution and proof never require this adapter. */
 public interface TestAdapter extends AutoCloseable {
  void capture(ObjectNode claim,ObjectNode schema,JsonNode draft);
  void captureBatch(ObjectNode claim,String policy,JsonNode terms);
  ObjectNode compare(Path test,ObjectNode report,JsonNode claim,boolean schedule)throws Exception;
  void provenance(ObjectNode record,String id,JsonNode draft)throws Exception;
  boolean verified(String id,String hash,JsonNode origin)throws Exception;
  @Override void close();
 }
 private static final Object MUTATION=new Object();
 public ContractTests(Path storage,ContractTestSchema schemas,ComposerWorkflowApi composer,WorkflowService workflows){
  this(storage,schemas,composer,workflows,null);
 }
 public ContractTests(Path storage,ContractTestSchema schemas,ComposerWorkflowApi composer,WorkflowService workflows,
                      TestAdapter adapter){
  this.root=storage.resolve("contract-tests");this.storage=storage;this.schemas=schemas;this.composer=composer;this.workflows=workflows;
  this.adapter=adapter;
 }
 @Override public void close(){if(adapter!=null)adapter.close();}
 private Path area(String kind,String id)throws Exception{if(!Set.of("composition","workflow","composer-workflow").contains(kind))throw failure("TEST-KIND","Choose a smart contract.");Path dir=root.resolve(kind).resolve(uuid(id));safe(dir);return dir;}
 private ObjectNode schema(JsonNode q)throws Exception{return schemas.describe(q);}
 public ObjectNode describe(JsonNode request)throws Exception{return schema(request);}
 // Reopen the graph on the server. A client cannot supply a different calculation,
 // even when its definition hash, revision or expected result appears unchanged.
 private ObjectNode selected(String kind,String id,JsonNode source)throws Exception {
  var q=object().put("kind",kind).put("id",id);
  if(source.has("testScope"))q.set("testScope",source.path("testScope"));
  return schema(q);
 }
 void checkBatch(String kind,String id,JsonNode frozen)throws Exception {
  if(ContractTestScope.local(frozen))throw failure("TEST-SCOPE","Choose a whole contract for this batch.");
  TestBindings.captured(selected(kind,id,object()),frozen);
 }
 // Only the HTTP response receives these labels. Never alter a report or its frozen schema.
 public JsonNode displayedResult(JsonNode report) {
  var frozen=report.path("testSchema");
  if(!report.isObject()||!frozen.at("/view/steps").isArray()||!frozen.path("executionDefinition").isObject()
      ||!report.path("definition").equals(frozen.path("executionDefinition"))
      ||!report.path("sourceHash").equals(frozen.path("sourceHash")))return report;
  ObjectNode display=object().setAll((ObjectNode)report);
  display.set("readOnlyTerms",TestBindings.terms(frozen));
  return display;
 }
 // Public single-run APIs are separate from the exact internal test projection.
 public void checkWorkflowRun(String id,JsonNode q)throws Exception{
  if(!q.has("simulation"))TestBindings.workflow(schemas.current("workflow",id),q);
 }

 /** Take one recorded case's facts as a starting point. No report or expected value is read. */
 ObjectNode batchSeed(String kind,String id,JsonNode source)throws Exception {
  Path directory=area(kind,id);
  if(!Files.isDirectory(directory))return null;
  try(var files=Files.list(directory)){
   ObjectNode latest=null;
   for(Path test:files.filter(p->p.getFileName().toString().matches("[a-f0-9-]{36}")).toList()){
    Path file=test.resolve("submission.json");
    if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))continue;
    JsonNode ticket=read(file),draft=ticket.path("draft");
    if(!ContractTestScope.local(ticket.path("schema"))&&!draft.has("batchId")&&ticket.path("schema").path("sourceDefinition").equals(source)
        && draft.path("inputs").isObject()&&(latest==null||ticket.path("createdAt").asText().compareTo(latest.path("createdAt").asText())>0))
     latest=(ObjectNode)ticket;
   }
   return latest==null?null:latest.path("draft").path("inputs").deepCopy();
  }
 }

 /** Only the server-side batch coordinator may admit unreviewed Owen comparisons. */
 ObjectNode submitBatch(String kind,String id,String batch,String tid,ObjectNode schema,JsonNode scenario,String comparisonPolicy,JsonNode terms)throws Exception {
  if(ContractTestScope.local(schema))
   throw failure("TEST-SCOPE","A step trial cannot be submitted as a whole-contract batch case. Choose the full contract.");
  checkBatch(kind,id,schema);
  TestBindings.inputs(schema,scenario.path("inputs"));
  Path test=area(kind,id).resolve(uuid(tid));safe(test);
  synchronized(MUTATION){
   Files.createDirectories(test);
   Path lockFile=test.getParent().resolve(".lock");safe(lockFile);
   try(var channel=FileChannel.open(lockFile,StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var lock=channel.lock()){
    Path submission=test.resolve("submission.json"),file=test.resolve("draft.json");
    ObjectNode draft=object().put("schemaVersion","friel-contract-test/1").put("testId",tid).put("kind",kind)
        .put("contractId",id).put("name",scenario.path("name").asText()).put("revision",1)
        .put("batchId",uuid(batch)).put("caseHash",scenario.path("contentHash").asText())
        .put("definitionHash",schema.path("sourceHash").asText()).put("createdAt",Instant.now().toString());
    draft.set("inputs",scenario.path("inputs"));
    if(scenario.has("expectation"))draft.set("expectation",scenario.path("expectation"));
    if(scenario.has("review"))draft.set("review",scenario.path("review"));
    draft.set("expectedBasis",ContractTestSchema.basis(schema,scenario.path("inputs")));
    if(Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)){
     ObjectNode prior=read(file);
     for(String pin:List.of("testId","batchId","caseHash","definitionHash","inputs","expectation","expectedBasis","review"))
      if(!prior.path(pin).equals(draft.path(pin)))throw failure("PIN-001","This batch case differs from its recorded inputs.");
     draft=prior;
    }
    if(Files.isRegularFile(submission,LinkOption.NOFOLLOW_LINKS)){
     ObjectNode prior=read(submission);
     if(!prior.path("draft").equals(draft)||!prior.path("schema").equals(schema))
      throw failure("PIN-001","This batch case differs from its recorded version.");
     return dispatch(prior);
    }
    JsonNode expectation=scenario.get("expectation");
    ObjectNode checked=schemas.batchPreflight(schema,scenario.path("inputs"),
        expectation!=null&&expectation.path("kind").asText().equals("rejection")?null:expectation);
    if(!checked.path("valid").asBoolean())throw failure("TEST-VALUES",checked.path("errors").path(0).path("message").asText());
    if(!schema.path("ready").asBoolean())throw failure("TEST-SETUP",schema.path("blockers").path(0).path("message").asText());
    if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)){
     write(file,draft,true);draft=read(file);
    }
    ObjectNode claim=object().put("schemaVersion","friel-contract-test-submission/1").put("testId",tid)
        .put("kind",kind).put("contractId",id).put("runId",FrameworkInputs.stable(tid,"only-run/1"))
        .put("createdAt",Instant.now().toString());
    claim.set("draft",draft);claim.set("schema",schema);
    if(checked.has("inputError"))claim.set("inputError",checked.path("inputError"));
    if(expectation!=null&&expectation.has("predicate")&&!ContractTestEvidence.knownRule(schema,expectation))
     throw failure("TEST-VALUES","Choose the exact rejecting rule on this revision.");
    if(adapter!=null)adapter.captureBatch(claim,comparisonPolicy,terms);
    claim.set("evidencePlan",ContractTestEvidence.freeze(claim));
    write(submission,claim,true);
    return dispatch(read(submission));
   }
  }
 }

 public ArrayNode reviewSamples(String id,String sourceHash)throws Exception{
  String kind="composer-workflow";
  Path dir=area(kind,id);
  List<ObjectNode> samples=new ArrayList<>();
  if(Files.isDirectory(dir))try(var paths=Files.list(dir)){
   for(Path path:paths.filter(p->Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS)).toList()){
    Path submission=path.resolve("submission.json");
    if(!Files.isRegularFile(submission,LinkOption.NOFOLLOW_LINKS))continue;
    ObjectNode claim=read(submission);
    if(ContractTestScope.local(claim.path("schema")))continue;
    if(sourceHash!=null&&!claim.path("schema").path("sourceHash").asText().equals(sourceHash))continue;
    ObjectNode item=object().put("id",claim.path("testId").asText()).put("name",claim.path("draft").path("name").asText())
      .put("createdAt",claim.path("createdAt").asText())
      .put("sourceRevision",claim.path("schema").path("sourceRevision").asInt())
      .put("definitionHash",claim.path("schema").path("sourceHash").asText());
    if(!claim.path("draft").hasNonNull("expectation")&&!ContractTestEvidence.OBSERVED.equals(claim.path("reviewMode").asText()))item.put("exploratory",true);
    if(claim.path("draft").has("variationOf"))item.set("variationOf",claim.path("draft").path("variationOf"));
    for(String field:List.of("batchId","replacesTest"))if(claim.path("draft").has(field))
     item.set(field,claim.path("draft").path(field));
    samples.add(item);
   }
  }
  samples.sort(Comparator.comparing((ObjectNode n)->n.path("createdAt").asText()).reversed());
  ArrayNode result=JSON.createArrayNode();
  samples.forEach(result::add);
  return result;
 }

 public ObjectNode reviewSample(String id,String tid)throws Exception{
  String kind="composer-workflow";
  Path path=area(kind,id).resolve(uuid(tid));
  safe(path);
  ObjectNode record=report(kind,id,tid,path);
  JsonNode draft=read(path.resolve("submission.json")).path("draft");
  if(draft.has("variationOf")){
   record.set("variationOf",draft.path("variationOf"));
   String savedId=FrameworkInputs.stable(tid,"named-review-test/1");
   Path savedPath=path.getParent().resolve(savedId).resolve("draft.json");
   safe(savedPath);
   if(Files.isRegularFile(savedPath))record.set("savedTest",object().put("id",savedId).put("name",read(savedPath).path("name").asText()));
  }
  if(adapter!=null)adapter.provenance(record,id,draft);
  return record;
 }
 public JsonNode handle(String method,String tail,JsonNode q)throws Exception{
  if(method.equals("POST")&&tail.equals("schema")){
   closed(q,"kind","id","definition","contentHash","expectedRevision","testScope");
   var view=schema(q);
   view.set("readOnlyTerms",TestBindings.terms(view));
   return view;
  }
  if(method.equals("POST")&&tail.equals("preflight")){closed(q,"kind","id","definition","contentHash","expectedRevision","inputs","expectation","complete","testScope");ObjectNode s=schema(q);return schemas.preflight(s,q.path("inputs"),q.get("expectation"),!q.has("complete")||q.path("complete").asBoolean());}
  String[] p=tail.split("/",-1);if(p.length<2)throw failure("REF-001","Choose a test.");String kind=p[0],id=uuid(p[1]);Path dir=area(kind,id);
  if(p.length==2&&method.equals("GET")){ArrayNode rows=JSON.createArrayNode();if(Files.isDirectory(dir))try(var files=Files.list(dir)){for(Path file:files.filter(f->Files.isDirectory(f,LinkOption.NOFOLLOW_LINKS)&&f.getFileName().toString().matches("[a-f0-9-]{36}")).sorted().toList()){Path draft=file.resolve("draft.json");if(Files.isRegularFile(draft)){ObjectNode row=read(draft),submission=Files.isRegularFile(file.resolve("submission.json"))?read(file.resolve("submission.json")):null;if(row.has("variationOf"))continue;if(submission!=null){row.put("runId",submission.path("runId").asText()).put("submitted",true);}rows.add(row);}}}return rows;}
  if(p.length<3)throw failure("REF-001","Choose a test action.");String tid=uuid(p[2]);Path test=dir.resolve(tid);safe(test);
  if(p.length==3&&method.equals("POST"))return save(kind,id,tid,q,test);
  if(p.length==3&&method.equals("GET"))return read(test.resolve("draft.json"));
  if(p.length==4&&p[3].equals("save-as")&&method.equals("POST")&&kind.equals("composer-workflow"))return saveAs(id,tid,q,test);
  if(p.length==4&&p[3].equals("retry-busy")&&method.equals("POST")&&kind.equals("composer-workflow"))return retryBusy(id,tid,q,test);
  if(p.length==4&&p[3].equals("submit")&&method.equals("POST"))return submit(kind,id,tid,q,test);
  if(p.length==4&&p[3].equals("progress")&&method.equals("GET"))return progress(kind,id,tid,test);
  if(p.length==4&&p[3].equals("result")&&method.equals("GET"))return report(kind,id,tid,test);
  if(p.length==4&&p[3].equals("review")&&Set.of("GET","POST").contains(method))return review(kind,id,tid,test,method,q);
  throw failure("TEST-METHOD","Choose a supported test action.");
 }
 // Only the pinned runner's explicit pre-dispatch refusal is safe to repeat.
 // A timeout, failed calculation or missing record does not establish that fact.
 static boolean busyRefusal(JsonNode raw) {
  return "INTERRUPTED".equals(raw.path("status").asText())
    && "The bounded run queue is full.".equals(raw.path("message").asText())
    && raw.path("components").isEmpty() && !raw.has("finalOutput") && !raw.has("wholeOutput")
    && !raw.has("simulation") && raw.path("runId").isTextual() && raw.path("requestHash").isTextual();
 }
 private ObjectNode retryBusy(String id,String tid,JsonNode q,Path test)throws Exception {
  closed(q,"runId","reportHash","sourceHash");
  String kind="composer-workflow";
  synchronized(MUTATION) {
   var claim=read(test.resolve("submission.json"));
   var original=report(kind,id,tid,test,false);
   JsonNode draft=claim.path("draft"),prior=claim.path("schema");
   if(!busyRefusal(original)||!claim.path("testId").asText().equals(tid)
      ||!claim.path("contractId").asText().equals(id)||!claim.path("kind").asText().equals(kind)
      ||!q.path("runId").equals(original.path("runId"))||!q.path("reportHash").equals(original.path("reportHash"))
      ||!q.path("sourceHash").equals(original.path("sourceHash"))||draft.has("variationOf")||draft.has("batchId")
      ||ContractTestScope.local(prior)||!claim.has("evidencePlan")||!ContractTestEvidence.freeze(claim).equals(claim.path("evidencePlan")))
    throw failure("TEST-RETRY","Open the original interrupted test and check its status before running again.");
   var current=schema(object().put("kind",kind).put("id",id));
   for(String k:List.of("sourceRevision","sourceHash","contextHash","executionDefinition","sourceDefinition","testScope"))
    if(!current.path(k).equals(prior.path(k)))
     throw failure("TEST-RETRY","The contract changed. Review the saved inputs against the new version before running.");
   // The link has a single deterministic target across tabs, retries and restarts.
   String next=FrameworkInputs.stable(tid,"queue-refusal/1");
   Path dir=test.getParent().resolve(next);safe(dir);
   var request=object().put("requestId",FrameworkInputs.stable(next,"retry-draft/1"))
     .put("revision",0).put("replacesTest",tid).put("manual",true);
   for(String field:List.of("name","inputs","expectation","review","expectedChoices","rawValues","expectedBasis","definitionHash","testScope","sampleOrigin"))
    if(draft.has(field))request.set(field,draft.path(field));
   // Keep provenance through the original claim. The retry uses only exact local comparison.
   if(Files.exists(dir.resolve("submission.json"))) {
    var priorRetry=read(dir.resolve("submission.json"));
    if(!priorRetry.at("/draft/requestHash").asText().equals(hash(request))
       ||!priorRetry.path("testId").asText().equals(next)||!priorRetry.path("schema").equals(current))
     throw failure("TEST-RETRY","A different test is already linked. Check the test list.");
    return recoverRetry(id,next,priorRetry);
   }
   for(JsonNode sample:reviewSamples(id,current.path("sourceHash").asText()))
    if(sample.path("replacesTest").asText().equals(tid))
     throw failure("TEST-RETRY","This attempt already has a replacement. Open the latest result.");
   var saved=save(kind,id,next,request,dir);
   if(!saved.path("requestHash").asText().equals(hash(request))||saved.path("revision").asInt()!=1)
    throw failure("TEST-RETRY","The saved retry has changed. Check the test list.");
   return submit(kind,id,next,object().put("revision",1).put("sourceHash",current.path("sourceHash").asText()),dir);
  }
 }
 // A linked retry already has a durable claim. Recover its status by reading only.
 // Asking the runner to start it again could execute it twice if the runner lost its ticket.
 private ObjectNode recoverRetry(String id,String tid,JsonNode claim)throws Exception {
  if(!"composer-workflow".equals(claim.path("kind").asText())||!id.equals(claim.path("contractId").asText())
     ||!tid.equals(claim.path("testId").asText())||!FrameworkInputs.stable(tid,"only-run/1").equals(claim.path("runId").asText())
     ||!ContractTestEvidence.freeze(claim).equals(claim.path("evidencePlan")))
   throw failure("TEST-RETRY","The saved retry changed. Open the test list to check its status.");
  JsonNode raw;
  try{raw=run(claim);}catch(Exception missing){
   throw new RuneFunctions.Failure(409,"TEST-RETRY","The retry was submitted, but its status is unavailable. Refresh the test list. No further run has been started.");
  }
  if(!claim.path("runId").equals(raw.path("runId"))||!id.equals(raw.path("workflowId").asText())
     ||!raw.path("definition").equals(claim.at("/schema/executionDefinition"))||!raw.path("inputs").equals(claim.at("/draft/inputs"))
     ||raw.path("status").asText().isBlank())
   throw failure("TEST-RETRY","The saved run differs from the submitted retry. Check the original test.");
  return object().put("testId",tid).put("runId",claim.path("runId").asText()).put("status",raw.path("status").asText()).put("submitted",true);
 }
 // Keep inputs, source and execution snapshots out of polling and the history listing.
 private ObjectNode progress(String kind,String id,String tid,Path test)throws Exception{
  JsonNode claim=read(test.resolve("submission.json"));
  JsonNode raw=run(claim);
  if(!claim.path("testId").asText().equals(tid)||!claim.path("runId").equals(raw.path("runId"))
      ||!claim.path("contractId").asText().equals(id)||!kind.equals(claim.path("kind").asText()))
   throw failure("PIN-001","Reopen the original test to check this result.");
  String state=raw.path("status").asText();
  ObjectNode brief=object().put("testId",tid).put("runId",claim.path("runId").asText())
    .put("status",state).put("revision",claim.at("/schema/sourceRevision").asInt())
    .put("sourceHash",claim.at("/schema/sourceHash").asText());
  int finished=0;String stage=state.equals("QUEUED")?"Waiting to run":"Running the calculation";
  for(JsonNode row:raw.path("components")){
   if(Set.of("COMPLETED","SKIPPED").contains(row.path("status").asText()))finished++;
   if(row.path("status").asText().equals("RUNNING")){
    Path dir=storage.resolve(kind.equals("workflow")?"workflows":"composer-workflows")
      .resolve(id).resolve("run-artifacts").resolve(uuid(brief.path("runId").asText())).resolve(uuid(row.path("occurrenceId").asText()));
    if(Files.exists(dir.resolve("execution/process.json")))stage="Checking execution and cleanup";
    else if(Files.exists(dir.resolve("execution")))stage="Executing verified code";
    else if(Files.exists(dir.resolve("compilation")))stage="Preparing the calculation";
   }
  }
  brief.put("finished",finished).put("total",raw.at("/definition/sequence").size()).put("stage",stage);
  if(!Set.of("QUEUED","RUNNING").contains(state)){
   ObjectNode report=report(kind,id,tid,test);
   if(busyRefusal(report))brief.put("busyBeforeDispatch",true);
   if(report.has("conditionEvidence"))brief.set("conditionEvidence",report.path("conditionEvidence"));
   if(report.has("inputError"))brief.set("inputError",report.path("inputError"));
   brief.set("comparison",object().put("status",report.at("/comparison/status").asText()).put("method",report.at("/comparison/method").asText()));
   if(report.at("/wholeOutput/present").isBoolean()){
    JsonNode actual=report.at("/wholeOutput/actual");
    ObjectNode outcome=brief.putObject("wholeOutput").put("present",report.at("/wholeOutput/present").asBoolean());
    if(actual.isValueNode()&&actual.asText().length()<=120)outcome.set("actual",actual);
   }
   brief.put("reportHash",report.path("reportHash").asText());
   // Keep diagnostics outside the hashed test report. Older recordings may have none.
   double elapsed=0,command=0,cleanup=0;
   for(JsonNode row:raw.path("components")){
    if(!row.hasNonNull("occurrenceId"))continue;
    Path file=storage.resolve(kind.equals("workflow")?"workflows":"composer-workflows").resolve(id)
      .resolve("run-artifacts").resolve(uuid(brief.path("runId").asText())).resolve(uuid(row.path("occurrenceId").asText()))
      .resolve("execution/timings.json");
    try{
     safe(file);
     if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)||Files.size(file)>8192)continue;
     JsonNode timing=JSON.readTree(file.toFile());
     if(!timing.path("totalSeconds").isNumber()||!timing.path("startAndCommandSeconds").isNumber()
       ||!timing.path("cleanupSeconds").isNumber()||timing.path("totalSeconds").asDouble()>3600
       ||timing.path("totalSeconds").asDouble()<0||timing.path("startAndCommandSeconds").asDouble()<0
       ||timing.path("cleanupSeconds").asDouble()<0||timing.path("totalSeconds").asDouble()+0.01<
         timing.path("startAndCommandSeconds").asDouble()+timing.path("cleanupSeconds").asDouble())continue;
     elapsed+=timing.path("totalSeconds").asDouble();
     command+=timing.path("startAndCommandSeconds").asDouble();
     cleanup+=timing.path("cleanupSeconds").asDouble();
    }catch(Exception unavailable){/* optional execution telemetry */}
   }
   if(elapsed>0)brief.putObject("timings").put("total",elapsed).put("execution",command).put("cleanup",cleanup)
     .put("setup",Math.max(0d,elapsed-command-cleanup));
  }
  return brief;
 }
 private ObjectNode saveAs(String id,String tid,JsonNode q,Path test)throws Exception{
  closed(q,"name","useExpected","reportHash","requestId","expected","expectedChoices");
  uuid(q.path("requestId").asText());
  String name=q.path("name").asText().strip();
  if(name.isEmpty()||name.length()>120)throw failure("TEST-NAME","Enter a test name of up to 120 characters.");
  ObjectNode result=report("composer-workflow",id,tid,test);
  JsonNode draft=read(test.resolve("submission.json")).path("draft");
  if(Set.of("QUEUED","RUNNING").contains(result.path("status").asText())||!draft.has("variationOf")||!result.path("reportHash").equals(q.path("reportHash"))||
      !schemas.current("composer-workflow",id).equals(result.path("sourceDefinition")))throw failure("TEST-SOURCE","Open the completed sample on the current saved version.");
  String newId=FrameworkInputs.stable(tid,"named-review-test/1");
  ObjectNode request=object().put("name",name).put("revision",0).put("requestId",q.path("requestId").asText())
      .put("definitionHash",result.path("sourceHash").asText()).put("copiedFromSample",tid);
  request.set("inputs",draft.path("inputs"));
  if(draft.has("sampleOrigin"))request.set("sampleOrigin",draft.path("sampleOrigin"));
  if(q.has("expected")){
   if(!result.path("status").asText().equals("COMPLETED")||!result.path("wholeOutput").isObject())throw failure("TEST-RESULT","Choose a completed sample with a recorded output.");
   JsonNode choice=q.path("expected");
   if(!choice.isObject()||!choice.path("present").isBoolean()||q.has("expected")&&q.path("useExpected").asBoolean())
      throw failure("TEST-RESULT","Choose one expected result.");
   closed(choice,"present","actual");
   ObjectNode expected=choice.deepCopy();expected.put("considered",true).put("origin","user");
   JsonNode check=schemas.preflight((ObjectNode)result.path("testSchema"),draft.path("inputs"),expected,true);
   if(!check.path("valid").asBoolean())throw failure("TEST-RESULT",check.path("errors").path(0).path("message").asText());
   if(q.path("expectedChoices").isObject())request.set("expectedChoices",q.path("expectedChoices"));
   request.set("expectation",expected);request.set("expectedBasis",ContractTestSchema.basis(result.path("testSchema"),draft.path("inputs")));
  }
  ObjectNode saved=save("composer-workflow",id,newId,request,test.getParent().resolve(newId));
  if(q.path("useExpected").asBoolean())saved.put("message","Only the inputs were saved. Supply an independent expectation before rerunning.");
  return saved;
 }
 private ObjectNode save(String kind,String id,String tid,JsonNode q,Path test)throws Exception{
  closed(q,"revision","name","inputs","expectation","expectedChoices","expectedBasis","rawValues","definitionHash","requestId","sampleOrigin","variationOf","copiedFromSample","replacesTest","manual","review","testScope");ContractTestScope.request(q.path("testScope"));uuid(q.path("requestId").asText());if(!q.path("inputs").isObject()||q.toString().length()>524288)throw failure("TEST-INPUT","Keep the test draft within 512 KiB.");
  // Unfinished typed values remain editable. An undeclared input is never a draft fact.
  var selection=selected(kind,id,q);
  if(q.has("definitionHash")&&!q.path("definitionHash").equals(selection.path("sourceHash")))throw TestBindings.changed();
  TestBindings.inputs(selection,q.path("inputs"));
  if(q.has("review")){
   closed(q.path("review"),"author","rationale","confirmed");
   if(q.at("/review/confirmed").asBoolean()&&!ContractTestEvidence.confirmed(q.path("review")))
    throw failure("TEST-REVIEW","Record who checked the expectation and their independent basis.");
  }
  if(q.has("variationOf")){
   if(!kind.equals("composer-workflow")||!q.path("variationOf").isTextual()||q.path("revision").asInt()!=0)throw failure("TEST-SOURCE","Start a new sample from a saved workflow.");
   String parent=q.path("variationOf").asText();
   if(!parent.isEmpty()){
    JsonNode prior=read(test.getParent().resolve(uuid(parent)).resolve("submission.json"));
    if(!prior.path("schema").path("sourceHash").equals(q.path("definitionHash")))throw failure("TEST-SOURCE","The original sample belongs to another version.");
   }
  }
  if(q.has("copiedFromSample")&&!tid.equals(FrameworkInputs.stable(uuid(q.path("copiedFromSample").asText()),"named-review-test/1")))throw failure("TEST-SOURCE","The source sample differs.");
  if(q.has("sampleOrigin")&&(adapter==null||!adapter.verified(id,q.path("definitionHash").asText(),q.path("sampleOrigin"))))
   throw failure("TEST-SOURCE","Generate sample inputs for this saved contract version before linking them to this draft.");
  synchronized(MUTATION){Files.createDirectories(test);try(var channel=FileChannel.open(test.getParent().resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var lock=channel.lock()){
   Path file=test.resolve("draft.json");ObjectNode old=Files.isRegularFile(file)?read(file):null;if(old!=null&&old.has("batchId")||Files.exists(test.resolve("submission.json")))throw failure("TEST-RECORDED","This test is already recorded. Use its inputs in a new test.");
   if(old!=null&&old.path("requestId").equals(q.path("requestId"))&&old.path("requestHash").asText().equals(hash(q)))return old;
   int revision=old==null?0:old.path("revision").asInt();if(q.path("revision").asInt()!=revision)throw failure("CONFLICT-001","This test was edited in another tab. Your entries are retained. Reopen the saved test or keep your edits in a new test.");
   int number=old==null?nextNumber(kind,id,test.getParent()):old.path("number").asInt();String name=q.path("name").asText().strip();if(name.isEmpty())name=(q.has("variationOf")?"Run ":"Test ")+number;if(name.length()>120)throw failure("TEST-NAME","Use a test name of up to 120 characters.");
   ObjectNode next=object().put("schemaVersion","friel-contract-test/1").put("testId",tid).put("kind",kind).put("contractId",id).put("number",number).put("revision",revision+1).put("name",name).put("createdAt",old==null?Instant.now().toString():old.path("createdAt").asText()).put("updatedAt",Instant.now().toString()).put("requestId",q.path("requestId").asText()).put("requestHash",hash(q));
   for(String k:List.of("inputs","expectation","expectedChoices","expectedBasis","rawValues","definitionHash","sampleOrigin","variationOf","copiedFromSample","replacesTest","manual","review","testScope"))if(q.has(k))next.set(k,q.path(k));
   next.set("definitionHash",selection.path("sourceHash"));write(file,next,false);return read(file);
  }}
 }
 private int nextNumber(String kind,String id,Path dir)throws Exception{
  int max=0;try(var files=Files.list(dir)){for(Path p:files.filter(f->Files.isDirectory(f,LinkOption.NOFOLLOW_LINKS)).toList())if(Files.isRegularFile(p.resolve("draft.json")))max=Math.max(max,read(p.resolve("draft.json")).path("number").asInt());}
  if(!kind.equals("composition")){try{JsonNode list=kind.equals("composer-workflow")?composer.handle("GET",id+"/scenarios",object()):workflows.handle("GET",id+"/scenarios",object());for(JsonNode row:list){String name=row.path("name").asText();if(name.matches("Test [0-9]{1,7}"))max=Math.max(max,Integer.parseInt(name.substring(5)));}}catch(RuneFunctions.Failure unavailable){if(unavailable.status!=404)throw unavailable;}}
  // Retained native examples and deleted drafts also reserve their original Test N names.
  for(Path legacy:List.of(storage.resolve("test-examples").resolve(id),storage.resolve("testing-library").resolve(kind.equals("composition")?"composition":"workflow").resolve(id))){
   safe(legacy);if(!Files.isDirectory(legacy))continue;try(var files=Files.list(legacy)){for(Path file:files.filter(f->f.getFileName().toString().matches("[a-f0-9-]{36}\\.json")).limit(1000).toList()){
    JsonNode row=read(file);List<JsonNode> examples=new ArrayList<>();if(row.path("examples").isArray())row.path("examples").forEach(examples::add);if(row.path("example").isObject())examples.add(row.path("example"));for(JsonNode e:examples){String name=e.path("name").asText();if(name.matches("Test [0-9]{1,7}"))max=Math.max(max,Integer.parseInt(name.substring(5)));}
   }}
  }
  return max+1;
 }
 private ObjectNode submit(String kind,String id,String tid,JsonNode q,Path test)throws Exception{
  closed(q,"revision","sourceHash");synchronized(MUTATION){safe(test);Files.createDirectories(test);try(var channel=FileChannel.open(test.getParent().resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var lock=channel.lock()){
   Path ticket=test.resolve("submission.json");
   if(Files.exists(ticket)){
    var prior=read(ticket);
    String original=prior.at("/draft/replacesTest").asText("");
    if(!original.isBlank()&&FrameworkInputs.stable(original,"queue-refusal/1").equals(tid)){
     if(!q.path("revision").equals(prior.at("/draft/revision"))||!q.path("sourceHash").equals(prior.at("/schema/sourceHash")))
      throw failure("TEST-RETRY","Reopen the saved retry to check this exact version.");
     return recoverRetry(id,tid,prior);
    }
    if(!q.path("revision").equals(prior.at("/draft/revision"))||!q.path("sourceHash").equals(prior.at("/schema/sourceHash")))throw TestBindings.changed();
    return dispatch(prior);
   }
   ObjectNode draft=read(test.resolve("draft.json"));if(draft.has("batchId"))throw failure("TEST-BATCH","Resume this case from its batch.");if(draft.path("revision").asInt()!=q.path("revision").asInt())throw failure("CONFLICT-001","The saved test changed before submission. Your inputs are retained.");
   String scope=kind.equals("composition")?"composition":"workflow";Path deleted=storage.resolve("testing-library").resolve(scope).resolve(id).resolve(tid+".json");if(Files.isRegularFile(deleted)&&read(deleted).path("deleted").asBoolean())throw failure("TEST-DELETED","Restore this test before running it.");
   ObjectNode request=object().put("kind",kind).put("id",id);
   if(draft.has("testScope"))request.set("testScope",draft.path("testScope"));
   ObjectNode s=schema(request);if(!s.path("sourceHash").equals(q.path("sourceHash")))throw failure("CONFLICT-001","The contract changed before submission. Refresh the inputs for its latest version.");
   if(!draft.path("definitionHash").equals(s.path("sourceHash")))throw TestBindings.changed();
   TestBindings.inputs(s,draft.path("inputs"));
   ObjectNode pre=schemas.preflight(s,draft.path("inputs"),draft.get("expectation"),true);if(!pre.path("valid").asBoolean())throw failure("TEST-VALUES",pre.path("errors").get(0).path("message").asText());if(!s.path("ready").asBoolean())throw failure("TEST-SETUP",s.path("blockers").get(0).path("message").asText());
   if(draft.hasNonNull("expectation")&&(!draft.path("expectedBasis").equals(ContractTestSchema.basis(s,draft.path("inputs")))||!draft.path("expectation").path("considered").asBoolean()))throw failure("TEST-REVIEW","Review the whole expected outcome for the current inputs and calculation before running.");
 
   if(draft.has("replacesTest")){
    if(!kind.equals("composer-workflow"))throw failure("TEST-LINK","Choose a whole-contract test.");
    String original=uuid(draft.path("replacesTest").asText());
    Path originalPath=test.getParent().resolve(original);
    safe(originalPath);
    JsonNode prior=recordedBatchReport(kind,id,original);
    JsonNode originalDraft=read(originalPath.resolve("submission.json")).path("draft");
    if(!ContractTestScope.request(originalDraft.path("testScope")).equals(s.path("testScope")))
     throw failure("TEST-LINK","Correct the original test within the same scope.");
    // Earlier clients may rerun unconfirmed comparisons. Only a newly reviewed version can qualify.
    if(originalDraft.has("variationOf")||originalDraft.has("batchId")||!s.path("sourceHash").equals(prior.path("sourceHash"))
       ||Set.of("QUEUED","RUNNING").contains(prior.path("status").asText())
       ||prior.path("status").asText().equals("COMPLETED") &&
          (Set.of("NOT_REQUESTED","CHECKING_WORDING").contains(prior.at("/comparison/status").asText())||ContractTestEvidence.qualified(prior)))
     throw failure("TEST-LINK","Open the original result on the current version before correcting it.");
    if((prior.hasNonNull("expectation")||prior.path("status").asText().equals("COMPLETED")) && !draft.hasNonNull("expectation"))
     throw failure("TEST-LINK","Keep an expected result when correcting a comparison. Use Reuse inputs for a separate test.");
    for(JsonNode sample:reviewSamples(id,s.path("sourceHash").asText()))
     if(sample.path("replacesTest").asText().equals(original))throw failure("TEST-LINK","This result already has a correction. Open the latest test.");
   }
   ObjectNode claimed=object().put("schemaVersion","friel-contract-test-submission/1").put("testId",tid).put("kind",kind).put("contractId",id).put("runId",FrameworkInputs.stable(tid,"only-run/1")).put("createdAt",Instant.now().toString());
   claimed.set("draft",draft);claimed.set("schema",s);
   if(adapter!=null&&!ContractTestScope.local(s))adapter.capture(claimed,s,draft);
   if(pre.has("inputError"))claimed.set("inputError",pre.path("inputError"));
   // Mark only new, manual whole-contract submissions. Historical reports replay unchanged.
   if(kind.equals("composer-workflow") && s.has("testScope") && !ContractTestScope.local(s)
       && !draft.hasNonNull("expectation") && !draft.has("variationOf") && !draft.has("batchId"))
    claimed.put("reviewMode", ContractTestEvidence.OBSERVED);
   claimed.set("evidencePlan",ContractTestEvidence.freeze(claimed));
   write(ticket,claimed,true);return dispatch(read(ticket));
  }}}
 private ObjectNode dispatch(JsonNode claim)throws Exception{
  var frozen=claim.path("schema");
  var draft=claim.path("draft");
  if(!draft.path("definitionHash").equals(frozen.path("sourceHash")))throw TestBindings.changed();
  var current=selected(claim.path("kind").asText(),claim.path("contractId").asText(),draft);
  TestBindings.captured(current,frozen);
  TestBindings.inputs(current,draft.path("inputs"));
  if(claim.has("evidencePlan")&&!ContractTestEvidence.freeze(claim).equals(claim.path("evidencePlan")))
   throw failure("PIN-001","The submitted test changed. Reopen the original test before continuing.");
  if(claim.has("inputError"))
   return object().put("testId",claim.path("testId").asText()).put("runId",claim.path("runId").asText())
     .put("status","INPUT_ERROR").put("submitted",true).put("executed",false);
  String id=claim.path("contractId").asText(),rid=claim.path("runId").asText(),kind=claim.path("kind").asText();JsonNode d=claim.path("schema").path("executionDefinition");ObjectNode request=object().put("requestId",rid);request.set("definition",d);request.set("inputs",claim.path("draft").path("inputs"));
  try{JsonNode record=kind.equals("workflow")?workflows.handle("POST",id+"/run",request)
      :composer.handleCapturedRun("POST",id+"/run",request,d);return object().put("testId",claim.path("testId").asText()).put("runId",rid).put("status",record.path("status").asText()).put("submitted",true);}
  catch(RuneFunctions.Failure e){if(e.status==429)return object().put("testId",claim.path("testId").asText()).put("runId",rid).put("status","INTERRUPTED").put("submitted",true);throw e;}
 }
 private JsonNode run(JsonNode claim)throws Exception{
  if(claim.has("inputError")){
   ObjectNode raw=object().put("runId",claim.path("runId").asText()).put("status","INPUT_ERROR")
     .put("stage","admission").put("executed",false).put("code",claim.at("/inputError/code").asText())
     .put("message",claim.at("/inputError/message").asText());
   raw.set("inputError",claim.path("inputError"));raw.putArray("components");
   raw.set("inputs",claim.at("/draft/inputs"));raw.set("definition",claim.at("/schema/executionDefinition"));
   return raw;
  }
  String id=claim.path("contractId").asText(),rid=claim.path("runId").asText();return claim.path("kind").asText().equals("workflow")?workflows.status(id,rid):composer.handle("GET",id+"/runs/"+rid,object());}
 private ObjectNode report(String kind,String id,String tid,Path test)throws Exception{
  return report(kind,id,tid,test,true);
 }
 ObjectNode recordedBatchReport(String kind,String id,String tid)throws Exception {
  Path test=area(kind,id).resolve(uuid(tid));
  safe(test);
  return report(kind,id,tid,test,false);
 }
 JsonNode recordedBatchComponent(String kind,String id,JsonNode report,JsonNode summary)throws Exception {
  String runId=uuid(report.path("runId").asText()), occurrence=uuid(summary.path("occurrenceId").asText());
  JsonNode row=kind.equals("workflow")?workflows.component(id,runId,occurrence)
      :composer.handle("GET",id+"/runs/"+runId+"/components/"+occurrence,object());
  if(!row.path("runId").asText().equals(runId)||!row.path("occurrenceId").asText().equals(occurrence)
      ||!row.path("status").equals(summary.path("status"))||!row.path("definitionHash").asText().equals(hash(report.path("definition"))))
   throw failure("PIN-001","The recorded step differs from the test run.");
  return row;
 }
 private ObjectNode report(String kind,String id,String tid,Path test,boolean scheduleWording)throws Exception{
  ObjectNode claim=read(test.resolve("submission.json"));JsonNode raw=run(claim),schema=claim.path("schema"),draft=claim.path("draft");if(!raw.path("runId").equals(claim.path("runId"))||!raw.path("definition").equals(schema.path("executionDefinition"))||!raw.path("inputs").equals(draft.path("inputs")))throw failure("PIN-001","The execution record differs from this test's captured version or inputs.");
  ObjectNode result=raw.deepCopy();result.put("schemaVersion","friel-contract-test-result/1").put("testId",tid).put("name",draft.path("name").asText()).put("kind",kind).put("sourceHash",schema.path("sourceHash").asText()).put("sourceRevision",schema.path("sourceRevision").asInt()).put("executionHash",raw.path("definition").path("contentHash").asText());result.set("sourceDefinition",schema.path("sourceDefinition"));result.set("testSchema",schema);result.set("expectation",draft.path("expectation"));if(draft.has("batchId"))result.set("batchId",draft.path("batchId"));
  ArrayNode outputs=result.putArray("outputs");Map<String,JsonNode> rows=new HashMap<>();for(JsonNode row:raw.path("components"))rows.put(row.path("occurrenceId").asText(),row);
  boolean done=raw.path("status").asText().equals("COMPLETED");for(JsonNode desc:schema.path("outputs")){ObjectNode out=desc.deepCopy();JsonNode ref=desc.path("source"),row=rows.get(ref.path("occurrenceId").asText());
   if(row!=null&&row.path("detailsAvailable").asBoolean())row=kind.equals("workflow")?workflows.component(id,raw.path("runId").asText(),ref.path("occurrenceId").asText()):composer.handle("GET",id+"/runs/"+raw.path("runId").asText()+"/components/"+ref.path("occurrenceId").asText(),object());
   boolean recorded=row!=null&&Set.of("COMPLETED","SKIPPED").contains(row.path("status").asText())&&row.path("outcome").path("present").isBoolean()&&(!row.path("outcome").path("present").asBoolean()||row.path("outcome").hasNonNull("actual"));out.put("recorded",recorded);if(recorded){JsonNode outcome=row.path("outcome"),value=outcome.path("actual");for(JsonNode field:ref.path("fieldPath"))value=value.path("fields").path(field.asText());boolean present=outcome.path("present").asBoolean()&&!value.isMissingNode();out.put("present",present);if(present)out.set("actual",value);}else done=false;outputs.add(out);
  }
  ObjectNode actual=object().put("present",true);if(outputs.size()==1){actual.put("present",outputs.get(0).path("present").asBoolean());if(outputs.get(0).has("actual"))actual.set("actual",outputs.get(0).path("actual"));}else{ObjectNode value=object().put("typeId",schema.path("finalContract").path("type").asText()),fields=value.putObject("fields");for(JsonNode out:outputs)if(out.path("present").asBoolean())fields.set(out.path("id").asText(),out.path("actual"));actual.set("actual",value);}
  if(done)result.set("wholeOutput",actual);else result.remove("wholeOutput");ObjectNode comparison=result.putObject("comparison");JsonNode expected=draft.get("expectation");
  if(!done)comparison.put("status","NOT_COMPARED");else if(expected==null||expected.isNull())comparison.put("status","NOT_REQUESTED");else{boolean matches=expected.path("present").equals(actual.path("present"));if(matches&&actual.path("present").asBoolean())matches=LocalDefinitions.equal(actual.path("actual"),expected.path("actual"),schema.path("finalContract").path("type").asText(),schema.path("finalLocalTypes"));comparison.put("status",matches?"MATCHES":"DIFFERENT");}
  if(expected!=null&&expected.path("kind").asText().equals("rejection")){
   boolean matches=raw.path("status").asText().equals("REJECTED")&&expected.path("code").equals(raw.path("code"))&&expected.path("stage").equals(raw.path("stage"));
   if(draft.has("batchId")||claim.has("evidencePlan")){
    JsonNode rejected=rows.get(expected.path("occurrenceId").asText());
    if(expected.has("predicate")){
     if(rejected!=null&&rejected.path("detailsAvailable").asBoolean())
      rejected=recordedBatchComponent(kind,id,raw,rejected);
     ObjectNode evidence=conditionEvidence(expected,raw,rejected,schema);
     result.set("conditionEvidence",evidence);
     matches=evidence.path("matched").asBoolean();
    }else matches=!claim.has("evidencePlan")&&ruleRejected(rejected); // Frozen occurrence-only reports must retain their hashes.
   }
   comparison.put("status",matches?"MATCHES":"DIFFERENT");
  }
  if(claim.has("evidencePlan")){
   if(!claim.path("evidencePlan").equals(ContractTestEvidence.freeze(claim)))throw failure("PIN-001","The saved expectation differs from the submitted case.");
   result.set("evidencePlan",claim.path("evidencePlan"));
   if(claim.has("inputError"))comparison.put("status",ContractTestEvidence.matchesInput(expected,raw.path("inputError"))?"MATCHES":"DIFFERENT");
  }
  result.put("reportHash",hash(result));
  if(adapter!=null)return adapter.compare(test,result,claim,scheduleWording);
  return result;
 }
 /** Bind a negative observation to the submitted definition and transition. No message matching. */
 static ObjectNode conditionEvidence(JsonNode expected,JsonNode run,JsonNode row,JsonNode schema){
  JsonNode pin=expected.path("predicate"),definition=schema.path("executionDefinition");
  String oid=expected.path("occurrenceId").asText();
  ObjectNode evidence=object().put("schemaVersion","friel-condition-evidence/1").put("matched",false)
      .put("occurrenceId",oid).put("runId",run.path("runId").asText());
  if(row==null)return evidence;
  JsonNode actual=row.path("outcome");
  for(String key:List.of("ownerId","phase","code"))if(actual.hasNonNull(key))evidence.set(key,actual.path(key));
  if(!"friel-condition-expectation/1".equals(pin.path("schemaVersion").asText())
      ||!pin.path("definitionHash").equals(schema.path("sourceHash"))||!definition.equals(run.path("definition"))
      ||!pin.path("occurrenceId").asText().equals(oid)||!oid.equals(row.path("occurrenceId").asText())
      ||!row.path("definitionHash").asText().equals(hash(definition))||!row.path("runId").equals(run.path("runId")))
   return evidence;
  if(!run.path("status").asText().equals("FAILED")||!row.path("status").asText().equals("FAILED")
      ||!actual.path("status").asText().equals("FAILED")||row.path("simulated").asBoolean()||row.hasNonNull("simulation")
      ||!actual.path("code").asText().equals("NATIVE-VALIDATION-001")||!Set.of("conditions","postconditions").contains(actual.path("phase").asText())
      ||!pin.path("phase").equals(actual.path("phase"))||!pin.path("code").equals(actual.path("code"))
      ||pin.path("ownerId").asText().isBlank()||!pin.path("ownerId").equals(actual.path("ownerId")))
   return evidence;
  for(JsonNode step:definition.path("steps"))if(oid.equals(step.path("occurrenceId").asText())){
   JsonNode fn=step.path("function");
   boolean matched=fn.equals(row.path("function"))&&"definition".equals(fn.path("kind").asText())
       &&pin.path("functionId").equals(fn.path("functionId"))
       &&pin.path("functionRevision").asInt()>0&&pin.path("functionRevision").equals(fn.path("revision"))
       &&pin.path("functionHash").equals(fn.path("contentHash"))
       &&matchesConditionRoute(definition,step,pin.path("route"),run.path("selectedAlternatives"));
   if(matched&&schema.has("testScope")){
    evidence.set("definitionHash",schema.path("sourceHash"));
    evidence.set("functionId",fn.path("functionId"));
    evidence.set("functionRevision",fn.path("revision"));
    evidence.set("functionHash",fn.path("contentHash"));
    evidence.set("route",WorkflowChoices.routed(definition)
      ?JSON.valueToTree(WorkflowChoices.Graph.path(new WorkflowChoices.Graph(definition),step)):JSON.createArrayNode());
   }
   return evidence.put("matched",matched);
  }
  return evidence;
 }
 private static boolean matchesConditionRoute(JsonNode definition,JsonNode node,JsonNode expected,JsonNode selections){
  ArrayNode route=JSON.createArrayNode();
  if(WorkflowChoices.routed(definition))
   route.addAll(WorkflowChoices.Graph.path(new WorkflowChoices.Graph(definition),node));
  if(!route.equals(expected))return false;
  for(JsonNode branch:route){
   int seen=0;
   for(JsonNode choice:selections)if(choice.path("occurrenceId").equals(branch.path("choiceId"))){
    if(!choice.path("alternativeId").equals(branch.path("alternativeId")))return false;
    seen++;
   }
   if(seen!=1)return false;
  }
  return true;
 }
 static boolean ruleRejected(JsonNode row){
  if(row==null)return false;
  JsonNode outcome=row.path("outcome");
  return row.path("status").asText().equals("REJECTED")||
      outcome.path("code").asText().equals("NATIVE-VALIDATION-001")&&outcome.path("phase").asText().equals("conditions");
 }
 /** Independently re-read the completed transition chain; compact summaries alone cannot supply coverage. */
 private boolean verifiedComponents(String kind,String id,JsonNode report)throws Exception{
  Map<String,JsonNode> nodes=new HashMap<>();for(JsonNode step:report.path("testSchema").path("executionDefinition").path("steps"))nodes.put(step.path("occurrenceId").asText(),step);
  String previous="",rid=report.path("runId").asText();int index=0;JsonNode execution=report.path("testSchema").path("executionDefinition");
  boolean routed=WorkflowChoices.routed(execution);
  boolean rejection=report.at("/conditionEvidence/matched").asBoolean()&&ContractTestEvidence.qualified(report);
  Set<String> blocked=new HashSet<>();
  int rejected=0;
  ArrayNode selections=JSON.createArrayNode();
  Map<String,JsonNode> phases=new HashMap<>();
  for(JsonNode row:report.path("components")){
   String oid=row.path("occurrenceId").asText();if(!execution.path("sequence").path(index++).asText().equals(oid))return false;
   JsonNode detail=kind.equals("workflow")?workflows.component(id,rid,oid):composer.handle("GET",id+"/runs/"+rid+"/components/"+oid,object());
   boolean normal=completedComponent(routed,nodes.get(oid),detail);
   if(!normal&&rejection){
    if("FAILED".equals(detail.path("status").asText())){
     if(!conditionEvidence(report.path("expectation"),report,detail,report.path("testSchema")).path("matched").asBoolean())return false;
     rejected++;blocked.add(oid);
    }else if("BLOCKED".equals(detail.path("status").asText())&&blocked.contains(detail.path("causedByOccurrenceId").asText())
      &&!detail.at("/outcome/present").asBoolean()&&!detail.at("/outcome").hasNonNull("actual"))blocked.add(oid);
    else return false;
   }else if(!normal)return false;
   JsonNode node=nodes.get(oid);
   if(node==null||!detail.path("occurrenceId").asText().equals(oid)||!detail.path("status").equals(row.path("status"))
       ||!detail.path("runId").asText().equals(rid)||!detail.path("definitionHash").asText().equals(hash(execution))
       ||!detail.path("previousTransitionHash").asText().equals(previous)||detail.path("simulated").asBoolean()||detail.hasNonNull("simulation"))return false;
   boolean upstream=blocked.contains(oid)&&"BLOCKED".equals(detail.path("status").asText());
   if(upstream){
    // An upstream error can prevent the runner from constructing a component input record.
    String cause=detail.path("causedByOccurrenceId").asText();
    boolean direct=false;
    for(String slot:List.of("condition","collection"))direct|=cause.equals(node.path(slot).path("occurrenceId").asText());
    for(JsonNode source:node.path("reads"))direct|=cause.equals(source.path("occurrenceId").asText());
    if(!direct||!"UPSTREAM-001".equals(detail.at("/outcome/code").asText())||detail.has("stateDelta"))return false;
   }
   if((!upstream||detail.has("inputs")||detail.has("inputHash"))&&!detail.path("inputHash").asText().equals(hash(detail.path("inputs"))))return false;
   if((!upstream||detail.has("function"))&&node.has("function")&&!node.path("function").equals(detail.path("function")))return false;
   ObjectNode unsealed=detail.deepCopy();unsealed.remove("contentHash");if(!row.path("detailsAvailable").asBoolean()){ObjectNode recorded=row.deepCopy();recorded.remove("contentHash");if(!recorded.equals(unsealed))return false;}
   if(routed){
    phases.put(oid,detail);
    if(detail.has("selection")){
     ObjectNode selection=detail.path("selection").deepCopy();selection.put("occurrenceId",oid);selections.add(selection);
    }
   }
   previous=hash(unsealed);
  }
  if(routed){
   if(!selections.equals(report.path("selectedAlternatives")))return false;
   WorkflowChoices.Graph graph=new WorkflowChoices.Graph(execution);
   for(var entry:phases.entrySet()){
    JsonNode node=nodes.get(entry.getKey()),detail=entry.getValue();
    boolean active=true;for(JsonNode branch:WorkflowChoices.Graph.path(graph,node)){
     JsonNode decision=phases.get(branch.path("choiceId").asText());
     if(decision==null||!decision.path("selection").path("alternativeId").equals(branch.path("alternativeId"))){active=false;break;}
    }
    if(active!=("COMPLETED".equals(detail.path("status").asText())||blocked.contains(entry.getKey())))return false;
    if(active&&WorkflowChoices.isChoice(node)){
     boolean known=false;for(JsonNode alt:node.path("choice").path("alternatives"))
      known|=alt.path("id").equals(detail.path("selection").path("alternativeId"))&&!alt.has("question");
     if(!known)return false;
    }
   }
  }
  return index==nodes.size()&&(!rejection||rejected==1);
 }
 private static boolean completedComponent(boolean routed,JsonNode step,JsonNode row){
  return row.path("status").asText().equals("COMPLETED")||routed&&step!=null&&step.has("branch")
   &&row.path("status").asText().equals("SKIPPED")&&(row.path("detailsAvailable").asBoolean()
    ||row.path("outcome").path("present").isBoolean()&&!row.path("outcome").path("present").asBoolean());
 }
 boolean admissionCurrent(JsonNode report)throws Exception{
  JsonNode schema=report.path("testSchema");
  if(!"INPUT_ERROR".equals(report.path("status").asText())||!ContractTestEvidence.qualified(report))return false;
  JsonNode check=schemas.preflight((ObjectNode)schema,report.path("inputs"),report.get("expectation"),true);
  return check.path("valid").asBoolean()&&check.path("inputError").equals(report.path("inputError"));
 }
 Map<String,JsonNode> verifiedRows(String id,JsonNode report)throws Exception{
  Map<String,JsonNode> rows=new HashMap<>();
  for(JsonNode summary:report.path("components")){
   JsonNode row=recordedBatchComponent("composer-workflow",id,report,summary);
   if(rows.put(row.path("occurrenceId").asText(),row)!=null)throw failure("PIN-001","The evidence contains a duplicate step.");
  }
  return rows;
 }
 private ObjectNode review(String kind,String id,String tid,Path test,String method,JsonNode q)throws Exception{
  ObjectNode report=report(kind,id,tid,test);boolean current=schemas.current(kind,id).equals(report.path("sourceDefinition")),eligible=current&&report.path("status").asText().equals("COMPLETED")&&Set.of("MATCHES","NOT_REQUESTED").contains(report.path("comparison").path("status").asText())&&!report.path("simulated").asBoolean()&&!report.hasNonNull("simulation");
  boolean rejected=current&&ContractTestEvidence.qualified(report)&&report.at("/conditionEvidence/matched").asBoolean();
  eligible|=rejected;
  Set<String> seen=new HashSet<>();Map<String,JsonNode> nodes=new HashMap<>();JsonNode execution=report.path("testSchema").path("executionDefinition");
  for(JsonNode step:execution.path("steps"))nodes.put(step.path("occurrenceId").asText(),step);
  Set<String> known=nodes.keySet();
  for(JsonNode row:report.path("components")){
   String oid=row.path("occurrenceId").asText();
   if(!known.contains(oid)||!seen.add(oid)||!rejected&&!completedComponent(WorkflowChoices.routed(execution),nodes.get(oid),row))eligible=false;
  }
  eligible=eligible&&seen.containsAll(known)&&!known.isEmpty();boolean evidenceUnavailable=false;if(eligible)try{eligible=verifiedComponents(kind,id,report);evidenceUnavailable=!eligible;}catch(Exception unavailable){eligible=false;evidenceUnavailable=true;}boolean replayable=eligible&&!ContractTestScope.local(report.path("testSchema"));
  eligible=replayable&&ContractTestEvidence.qualified(report);
  ObjectNode answer=object().put("replayable",replayable).put("eligible",eligible).put("approved",false).put("currentDefinition",current).put("evidenceUnavailable",evidenceUnavailable);ArrayNode covered=answer.putArray("covered");for(JsonNode row:report.path("components"))if(row.path("status").asText().equals("COMPLETED"))covered.add(row.path("occurrenceId").asText());Path receipt=test.resolve("approval.json");
  if(method.equals("POST")){closed(q,"reportHash");if(!eligible||!report.path("reportHash").equals(q.path("reportHash")))throw failure("TEST-APPROVAL","Open a verified completed result for the current saved contract before approving.");synchronized(MUTATION){if(!Files.exists(receipt)){ObjectNode saved=object().put("reportHash",report.path("reportHash").asText()).put("acceptedAt",Instant.now().toString()).put("testId",tid).put("runId",report.path("runId").asText()).put("sourceHash",report.path("sourceHash").asText()).put("executionHash",report.path("executionHash").asText());saved.set("covered",covered);write(receipt,saved,true);}}}
  if(Files.exists(receipt)){JsonNode saved=read(receipt);if(!saved.path("reportHash").equals(report.path("reportHash"))||!saved.path("covered").equals(covered)||(saved.has("testId")&&(!saved.path("testId").asText().equals(tid)||!saved.path("runId").equals(report.path("runId"))||!saved.path("sourceHash").equals(report.path("sourceHash"))||!saved.path("executionHash").equals(report.path("executionHash"))))||!seen.containsAll(known))throw failure("PIN-001","The recorded approval differs from its result.");answer.put("approved",true).put("acceptedAt",saved.path("acceptedAt").asText());}return answer;
 }
 /** Only genuine approved completed results for this exact source version supply coverage. */
 public Set<String> covered(String kind,String id,JsonNode definition)throws Exception{
  Set<String> ids=new HashSet<>();Path dir=area(kind,id);if(!Files.isDirectory(dir))return ids;
  try(var files=Files.list(dir)){for(Path test:files.filter(p->Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS)&&p.getFileName().toString().matches("[a-f0-9-]{36}")).toList())if(Files.isRegularFile(test.resolve("approval.json"))){
   JsonNode claim=read(test.resolve("submission.json"));if(ContractTestScope.local(claim.path("schema"))||claim.path("draft").has("variationOf")||!claim.path("schema").path("sourceDefinition").equals(definition))continue;
   ObjectNode receipt=review(kind,id,test.getFileName().toString(),test,"GET",object());if(receipt.path("approved").asBoolean()&&receipt.path("eligible").asBoolean()&&receipt.path("currentDefinition").asBoolean())receipt.path("covered").forEach(n->ids.add(n.asText()));
  }}return ids;
 }
 /** Read-only per-component evidence, retaining distinct source and execution identities. */
 public ObjectNode evidence(String kind,String id,JsonNode definition)throws Exception{
  ObjectNode result=object();JsonNode current=schemas.current(kind,id);if(kind.equals("composition")?!current.path("contentHash").equals(definition.path("contentHash")):!current.equals(definition))return result;Path dir=area(kind,id);if(!Files.isDirectory(dir))return result;List<Path> tests;
  try(var entries=Files.list(dir)){tests=entries.filter(p->Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS)&&p.getFileName().toString().matches("[a-f0-9-]{36}")).toList();}
  for(Path test:tests){if(!Files.isRegularFile(test.resolve("submission.json")))continue;JsonNode claim=read(test.resolve("submission.json"));if(ContractTestScope.local(claim.path("schema"))||claim.path("draft").has("variationOf")||!claim.path("schema").path("sourceDefinition").equals(current))continue;
   String time=claim.path("createdAt").asText(),tid=test.getFileName().toString();ObjectNode report=null;JsonNode approval=object();boolean unavailable=false;
   try{report=report(kind,id,tid,test);approval=review(kind,id,tid,test,"GET",object());unavailable=approval.path("evidenceUnavailable").asBoolean();}catch(Exception missing){unavailable=true;}
   for(JsonNode step:definition.path("steps")){String oid=step.path("occurrenceId").asText();if(result.has(oid)&&result.path(oid).path("createdAt").asText().compareTo(time)>0)continue;
    String state="UNAPPROVED";int count=0;JsonNode component=null;if(report!=null)for(JsonNode row:report.path("components"))if(row.path("occurrenceId").asText().equals(oid)){count++;component=row;}
    if(unavailable||count>1||count==0&&report!=null&&report.path("status").asText().equals("COMPLETED"))state="UNAVAILABLE";
    else if(component!=null&&Set.of("FAILED","REJECTED").contains(component.path("status").asText()))state="FAILED";
    else if(report!=null&&report.path("comparison").path("status").asText().equals("DIFFERENT")){
     JsonNode expected=report.path("expectation"),outputs=report.path("outputs");for(JsonNode out:outputs)if(out.path("source").path("occurrenceId").asText().equals(oid)&&out.path("recorded").asBoolean()){
      JsonNode value=outputs.size()==1?expected.path("actual"):expected.path("actual").path("fields").path(out.path("id").asText());boolean present=outputs.size()==1?expected.path("present").asBoolean():!value.isMissingNode();
      boolean same=present==out.path("present").asBoolean();if(same&&present)same=LocalDefinitions.equal(out.path("actual"),value,out.path("contract").path("type").asText(),out.path("localTypes"));if(!same)state="FAILED";
     }
    }
    else if(count==1&&component.path("status").asText().equals("COMPLETED")&&approval.path("approved").asBoolean()&&approval.path("eligible").asBoolean())state="APPROVED";
    ObjectNode item=result.putObject(oid).put("state",state).put("testId",tid).put("runId",claim.path("runId").asText()).put("createdAt",time).put("sourceHash",claim.path("schema").path("sourceHash").asText()).put("executionHash",claim.path("schema").path("executionDefinition").path("contentHash").asText());if(approval.has("acceptedAt"))item.set("acceptedAt",approval.path("acceptedAt"));
   }
  }return result;
 }

}
