package org.finos.cdm.author.workspace;
import com.fasterxml.jackson.databind.*;import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;
import org.finos.cdm.author.function.*;import org.finos.cdm.author.persistence.NativeCompositionRecords;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
/** Public adapter for the separately versioned native-aware Composer path. */
public final class ComposerWorkflowApi implements AutoCloseable {
 public static boolean requiresHistoricRuntime(JsonNode definition){return LegacyWorkflowRuntime.accepts(definition)||PreviousWorkflowRuntime.accepts(definition);}

 private PreviousWorkflowRuntime build282;
 private synchronized PreviousWorkflowRuntime retained(JsonNode definition)throws Exception{
  if(PreviousWorkflowRuntime.acceptsClassic(definition))return classic();
  if(!PreviousWorkflowRuntime.accepts282(definition))throw failure("PIN-001","No matching historic workflow reader.");
  if(build282==null)build282=PreviousWorkflowRuntime.build282(storage,repository);
  return build282;
 }
 private PreviousWorkflowRuntime classic;
 private synchronized PreviousWorkflowRuntime classic()throws Exception{
  if(classic==null)classic=new PreviousWorkflowRuntime(storage,repository,true);return classic;
 }
 public String savedName(String id)throws Exception {
  return savedDefinition(id).path("name").asText("");
 }
 private JsonNode savedDefinition(String id)throws Exception{
  Path directory=storage.resolve("composer-workflows").resolve(uuid(id)).resolve("revisions");safe(directory);
  if(Files.isDirectory(directory))try(var paths=Files.list(directory)){
   Path latest=paths.filter(p->p.getFileName().toString().matches("[1-9][0-9]*\\.json"))
    .max(java.util.Comparator.comparingInt(p->Integer.parseInt(p.getFileName().toString().replace(".json","")))).orElse(null);
   if(latest!=null)return read(latest);
  }
  return object();
 }
 private JsonNode runDefinition(String id,String runId)throws Exception{
  Path ticket=storage.resolve("composer-workflows").resolve(uuid(id)).resolve("run-requests").resolve(uuid(runId)+".json");safe(ticket);
  return Files.isRegularFile(ticket)?read(ticket).path("definition"):object();
 }
 private PreviousWorkflowRuntime previous;
 private synchronized PreviousWorkflowRuntime previous()throws Exception{if(previous==null)previous=new PreviousWorkflowRuntime(storage,repository);return previous;}
 private boolean previousSaved(String id)throws Exception{Path directory=storage.resolve("composer-workflows").resolve(uuid(id)).resolve("revisions");if(!Files.isDirectory(directory))return false;try(var paths=Files.list(directory)){Path latest=paths.filter(p->p.getFileName().toString().matches("[1-9][0-9]*\\.json")).max(java.util.Comparator.comparingInt(p->Integer.parseInt(p.getFileName().toString().replace(".json","")))).orElse(null);return latest!=null&&PreviousWorkflowRuntime.accepts(read(latest));}}
 private LegacyWorkflowRuntime historic;
 private synchronized LegacyWorkflowRuntime historic()throws Exception{if(historic==null)historic=new LegacyWorkflowRuntime(storage,repository);return historic;}
 private boolean historicSaved(String id)throws Exception{Path dir=storage.resolve("composer-workflows").resolve(uuid(id)).resolve("revisions");if(!Files.isDirectory(dir))return false;try(var files=Files.list(dir)){Path last=files.filter(f->f.getFileName().toString().matches("[1-9][0-9]*\\.json")).max(java.util.Comparator.comparingInt(f->Integer.parseInt(f.getFileName().toString().replace(".json","")))).orElse(null);return last!=null&&LegacyWorkflowRuntime.accepts(read(last));}}
 private final NativeCompositionRecords sourceRecords;private final CompilationPreparation compilation;private final Path storage,repository;private final NativeFunctionRevisions functions;
 public final FrameworkWorkflowService frameworks;private final FrameworkWorkflowApprovals frameworkApprovals;public final ComposerWorkflowService workflows;public final ComposerWorkflowApprovals approvals;public final ProvidedFunctions provided;public final ProvidedFunctionTests tests;
 public ComposerWorkflowApi(Path storage,Path repository,NativeCompositionRecords records,NativeFunctionRevisions functions)throws Exception {this.sourceRecords=records;this.storage=storage.toRealPath();this.repository=repository;this.functions=functions;compilation=new CompilationPreparation(repository,functions);provided=new ProvidedFunctions(repository,functions);workflows=new ComposerWorkflowService(storage,repository,records,functions);frameworks=new FrameworkWorkflowService(storage,repository,records,functions);tests=new ProvidedFunctionTests(storage,repository,provided);approvals=new ComposerWorkflowApprovals(storage,workflows,functions,provided,tests);frameworkApprovals=new FrameworkWorkflowApprovals(storage,frameworks,functions,provided,tests);}
 /** Run-only dispatch pinned to the captured definition, including status/component reads. */
 public JsonNode handleCapturedRun(String method,String tail,JsonNode request,JsonNode definition)throws Exception {
  String id=uuid(definition.path("workflowId").asText());String[] parts=tail.split("/");
  boolean start=method.equals("POST")&&tail.equals(id+"/run");
  boolean read=method.equals("GET")&&(parts.length==3||parts.length==5&&parts[3].equals("components"))&&parts[0].equals(id)&&parts[1].equals("runs");
  if(!start&&!read)throw failure("CDM-RUN-ROUTE","The captured runtime only admits this definition's run and recorded-result reads.");
  if(read){uuid(parts[2]);if(parts.length==5)uuid(parts[4]);}
  if(start&&(!request.has("definition")||!request.path("definition").equals(definition)))throw failure("CDM-RUN-IDENTITY","The captured execution definition differs.");
  if(PreviousWorkflowRuntime.retained(definition))return retained(definition).handle(method,tail,request);
  if(PreviousWorkflowRuntime.accepts(definition))return previous().handle(method,tail,request);
  if(LegacyWorkflowRuntime.accepts(definition))return historic().handle(method,tail,request);
  return modern(definition)?frameworks.handle(method,tail,request):workflows.handle(method,tail,request);
 }
 public ObjectNode prepareCompilation(JsonNode definition)throws Exception{if(PreviousWorkflowRuntime.retained(definition))return (ObjectNode)retained(definition).call("prepareCompilation",new Class<?>[]{JsonNode.class},definition);if(PreviousWorkflowRuntime.accepts(definition))return (ObjectNode)previous().call("prepareCompilation",new Class<?>[]{JsonNode.class},definition);return compilation.prepare(definition);}
 public ObjectNode resultContract(JsonNode definition)throws Exception{if(PreviousWorkflowRuntime.retained(definition))return (ObjectNode)retained(definition).call("resultContract",new Class<?>[]{JsonNode.class},definition);if(PreviousWorkflowRuntime.accepts(definition))return (ObjectNode)previous().call("resultContract",new Class<?>[]{JsonNode.class},definition);if(LegacyWorkflowRuntime.accepts(definition))return (ObjectNode)historic().call("resultContract",new Class<?>[]{JsonNode.class},definition);return modern(definition)?frameworks.resultContract(definition):workflows.resultContract(definition);}
 public ObjectNode describe(JsonNode reference)throws Exception{return provided.describe(reference);}
 public ObjectNode viewDefinition(JsonNode definition)throws Exception{if(PreviousWorkflowRuntime.retained(definition))return retained(definition).view(definition,false);if(PreviousWorkflowRuntime.accepts(definition))return previous().view(definition,false);if(LegacyWorkflowRuntime.accepts(definition))return historic().view(definition,false);return modern(definition)?frameworks.viewDefinition(definition,false):workflows.viewDefinition(definition,false);}
 public byte[] exportPackage(JsonNode definition)throws Exception{if(PreviousWorkflowRuntime.retained(definition))return (byte[])retained(definition).call("exportPackage",new Class<?>[]{JsonNode.class},definition);if(PreviousWorkflowRuntime.accepts(definition))return (byte[])previous().call("exportPackage",new Class<?>[]{JsonNode.class},definition);ObjectNode view=viewDefinition(definition,false);if(!view.path("validation").path("ready").asBoolean())throw failure("INCOMPLETE-001","Finish the executable operation before downloading its independent replay.");JsonNode approval=com.fasterxml.jackson.databind.node.MissingNode.getInstance();String id=definition.path("workflowId").asText();if(modern(definition)?frameworks.existsSaved(id):workflows.existsSaved(id)){ObjectNode a=(ObjectNode)handle("GET",id+"/approval",object());if(a.path("approved").asBoolean()&&a.path("definitionHash").equals(definition.path("contentHash")))approval=a.path("approval");}return new org.finos.cdm.author.compiler.ComposerWorkflowReplayPackage(repository,storage,functions).archive(definition,approval);}
 public ObjectNode catalogue()throws Exception{return provided.catalogue();}
 public ObjectNode prepareDefinition(JsonNode definition)throws Exception{return PreviousWorkflowRuntime.retained(definition)?retained(definition).view(definition,false):(LegacyWorkflowRuntime.accepts(definition)||PreviousWorkflowRuntime.accepts(definition))?frameworks.rebaseDefinition(definition):frameworks.prepareDefinition(definition);}
 ObjectNode routeDefinition(JsonNode definition)throws Exception{return frameworks.routeDefinition(definition);}
 public ObjectNode viewDefinition(JsonNode definition,boolean saved)throws Exception{if(PreviousWorkflowRuntime.retained(definition))return retained(definition).view(definition,saved);if(PreviousWorkflowRuntime.accepts(definition))return previous().view(definition,saved);if(LegacyWorkflowRuntime.accepts(definition))return historic().view(definition,saved);return modern(definition)?frameworks.viewDefinition(definition,saved):workflows.viewDefinition(definition,saved);}
 public ObjectNode testProvided(JsonNode request)throws Exception{return tests.test(request);}
 public ObjectNode testProvidedStatus(String runId)throws Exception{return tests.status(runId);}
 public ObjectNode approveProvided(JsonNode request)throws Exception{return tests.approve(request);}
 public ObjectNode inspectProvided(JsonNode reference)throws Exception{return tests.inspect(reference);}
 public JsonNode handle(String method,String tail,JsonNode request)throws Exception {String[] p=tail.replaceFirst("^/","").split("/");String id=uuid(p[0]);
  if(method.equals("POST")&&p.length==2&&p[1].equals("run")&&!request.has("simulation"))
   TestBindings.workflow(current(id).path("definition"),request);
  if(method.equals("POST")&&p.length==2&&p[1].equals("save")){
   if(PreviousWorkflowRuntime.retained(request.path("definition")))
    return WorkflowSaveRecovery.delegateSave(()->retained(request.path("definition")).handle(method,tail,request));
   if(PreviousWorkflowRuntime.accepts(request.path("definition")))
    return WorkflowSaveRecovery.delegateSave(()->previous().handle(method,tail,request));
   JsonNode saved=new WorkflowSaveRecovery(storage).save("composer-workflows",id,request,
       ()->handleUnrecovered(method,tail,request),definition->viewDefinition(definition,true));
   if(WorkflowChoices.routed(saved.path("definition")))
    new FrameworkInputStore(storage).copy(request.path("definition"),saved.path("definition"));
   return saved;
  }
  return handleUnrecovered(method,tail,request);
 }
 private JsonNode handleUnrecovered(String method,String tail,JsonNode request)throws Exception {String[] p=tail.replaceFirst("^/","").split("/");String id=uuid(p[0]);
  if(p.length>=3&&p[1].equals("runs")){
   JsonNode run=runDefinition(id,p[2]);
   if(PreviousWorkflowRuntime.retained(run))return retained(run).handle(method,tail,request);
   if(PreviousWorkflowRuntime.accepts(run))return previous().handle(method,tail,request);
   if(LegacyWorkflowRuntime.accepts(run))return historic().handle(method,tail,request);
   if(modern(run))return frameworks.handle(method,tail,request);
  }
  if(!(p.length==2&&java.util.Set.of("prepare","compilation").contains(p[1]))){
   JsonNode selected=request.has("definition")?request.path("definition"):savedDefinition(id);
   if(PreviousWorkflowRuntime.retained(selected))return retained(selected).handle(method,tail,request);
  }
  if(!(p.length==2&&java.util.Set.of("prepare","compilation").contains(p[1]))&&(request.has("definition")?PreviousWorkflowRuntime.accepts(request.path("definition")):previousSaved(id)))return previous().handle(method,tail,request);
  if(!(p.length==2&&java.util.Set.of("prepare","compilation").contains(p[1]))&&(request.has("definition")?LegacyWorkflowRuntime.accepts(request.path("definition")):historicSaved(id)))return historic().handle(method,tail,request);
  if(method.equals("GET")&&p.length==3&&p[1].equals("source-steps")&&p[2].matches("[1-9][0-9]{0,8}")){
   ObjectNode source=sourceRecords.load(id,Integer.parseInt(p[2]));ObjectNode result=object().put("id",id).put("revision",source.path("packageRevision").asInt()).put("contentHash",source.path("contentHash").asText());
   ArrayNode ids=result.putArray("occurrences");for(JsonNode item:source.path("instruction").path("stepOccurrences"))ids.add(item.path("id").asText());return result;
  }
  if(method.equals("GET")&&p.length==2&&p[1].equals("recover-steps"))return WorkflowEditRecovery.preview(storage,id,this);
  if(p.length==1&&method.equals("GET")&&!workflows.existsSaved(id))throw new RuneFunctions.Failure(404,"REF-001","No provided-function version of this operation has been saved.");
  if(p.length==2&&p[1].equals("compilation")&&method.equals("POST")){closed(request,"definition");JsonNode d=request.path("definition");if(!d.path("workflowId").asText().equals(id))throw failure("IDENTITY-001","The selected operation differs.");viewDefinition(d);return prepareCompilation(d);}
  if(p.length==2&&p[1].equals("prepare")&&method.equals("POST")){closed(request,"definition");if(!request.path("definition").path("workflowId").asText().equals(id))throw failure("IDENTITY-001","The selected operation differs.");return prepareDefinition(request.path("definition"));}
  if(p.length==2&&p[1].equals("validate")&&method.equals("POST")&&!request.path("definition").path("workflowId").asText().equals(id))throw failure("IDENTITY-001","The operation identity differs.");
  if(p.length==2&&java.util.Set.of("bindings","events","facts").contains(p[1])&&method.equals("POST"))return new FrameworkBindings(storage).handle(p[1],current(id).path("definition"),request);
  if(p.length==2&&p[1].equals("approval")){if(method.equals("GET"))return savedModern(id)?frameworkApprovals.inspect(id):approvals.inspect(id);if(method.equals("POST"))return savedModern(id)?frameworkApprovals.approve(id,request):approvals.approve(id,request);}
  try{return (request.has("definition")?modern(request.path("definition")):savedModern(id))?frameworks.handle(method,tail,request):workflows.handle(method,tail,request);}catch(RuneFunctions.Failure invalid){if(invalid.code.equals("INTEGER-001"))throw new RuneFunctions.Failure(invalid.status,invalid.code,invalid.getMessage().replace(" Arithmetic on Whole numbers is unavailable.",""),invalid.owner);throw invalid;}
 }
 public ObjectNode current(String id)throws Exception{JsonNode selected=savedDefinition(id);return PreviousWorkflowRuntime.retained(selected)?retained(selected).current(id):previousSaved(id)?previous().current(id):historicSaved(id)?historic().current(id):savedModern(id)?frameworks.view(id):workflows.view(id);}
 private boolean modern(JsonNode d){return FrameworkWorkflowService.isFramework(d);}
 private boolean savedModern(String id)throws Exception{Path dir=storage.resolve("composer-workflows").resolve(uuid(id)).resolve("revisions");if(!Files.isDirectory(dir))return false;try(var files=Files.list(dir)){Path last=files.filter(f->f.getFileName().toString().matches("[1-9][0-9]*\\.json")).max(java.util.Comparator.comparingInt(f->Integer.parseInt(f.getFileName().toString().replace(".json","")))).orElse(null);return last!=null&&modern(read(last));}}
 @Override public void close(){compilation.close();workflows.close();frameworks.close();if(historic!=null)historic.close();if(previous!=null)previous.close();if(classic!=null)classic.close();if(build282!=null)build282.close();}
}
