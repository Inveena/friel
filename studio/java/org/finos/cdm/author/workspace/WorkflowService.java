package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.persistence.NativeCompositionRecords;
import org.finos.cdm.author.function.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
import static org.finos.cdm.author.function.NativeConnectionValues.*;
import java.nio.file.*;
import java.nio.channels.FileChannel;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

/** Versioned stateful workflow adapter. Historical composition implementations remain untouched. */
public final class WorkflowService implements AutoCloseable {
 public static final String PROFILE="friel-sequential-workflow/2";
 public interface Invoker { ObjectNode execute(JsonNode ref,ObjectNode values,Path artifacts)throws Exception; }
 private final Path root,repository,storage; private final NativeCompositionRecords records; private final NativeFunctionRevisions functions; private final Invoker invoker;
 private final Map<String,ObjectNode> progress=new ConcurrentHashMap<>();
 private final Map<String,Future<?>> tasks=new ConcurrentHashMap<>();
 private final ExecutorService queue=new ThreadPoolExecutor(1,1,0L,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<>(2),r->{Thread t=new Thread(r,"friel-workflow");t.setDaemon(true);return t;},new ThreadPoolExecutor.AbortPolicy());
 private static final List<String> PROFILES=List.of("native-number-addition/1","native-scalars/2","native-structures/3","native-collections/4","native-local/5");
 public WorkflowService(Path storage,Path repository,NativeCompositionRecords records,NativeFunctionRevisions functions)throws Exception {this(storage,repository,records,functions,functions::execute);}
 public WorkflowService(Path storage,Path repository,NativeCompositionRecords records,NativeFunctionRevisions functions,Invoker invoker)throws Exception {this.storage=storage.toRealPath();this.root=this.storage.resolve("sequential-workflows");safe(root);this.repository=repository;this.records=records;this.functions=functions;this.invoker=invoker;}
 private Path area(String id){return root.resolve(uuid(id));}
 private ObjectNode lock()throws Exception {
  ObjectNode l=object().put("profile",PROFILE).put("runeVersion","10.10.0");Path p=repository.resolve("p0-evidence/src/main/java/org/finos/cdm/author/workspace/WorkflowService.java");l.put("sourceHash",NativeRuneExecution.hash(Files.readAllBytes(p)));ObjectNode classes=l.putObject("classHashes");pin(WorkflowService.class,classes);pin(WorkflowScenarios.class,classes);pin(WorkflowPlaceholders.class,classes);l.put("placeholderSourceHash",NativeRuneExecution.hash(Files.readAllBytes(repository.resolve("p0-evidence/src/main/java/org/finos/cdm/author/workspace/WorkflowPlaceholders.java"))));l.put("scenarioSourceHash",NativeRuneExecution.hash(Files.readAllBytes(repository.resolve("p0-evidence/src/main/java/org/finos/cdm/author/workspace/WorkflowScenarios.java"))));l.set("legacyDependencyLock",records.orchestrationLock());return l;
 }
 private static void pin(Class<?> type,ObjectNode classes)throws Exception {String path="/"+type.getName().replace('.','/')+".class";try(var in=type.getResourceAsStream(path)){if(in==null)throw failure("PIN-001","The workflow implementation is unavailable.");classes.put(path,NativeRuneExecution.hash(in.readAllBytes()));}for(Class<?> nested:type.getDeclaredClasses())pin(nested,classes);}
 /** Aggregate retained schemas and expanded response payloads stay within the existing record bound. */
 private static final class MetadataBudget {
  private long bytes;
  private void reserve(int length)throws java.io.IOException {bytes+=length;if(bytes>MAX_BYTES-1024)throw new java.io.IOException("workflow-metadata-limit");}
  private static final class Counter extends java.io.OutputStream {
   private final MetadataBudget budget;Counter(MetadataBudget budget){this.budget=budget;}
   @Override public void write(int value)throws java.io.IOException {budget.reserve(1);}
   @Override public void write(byte[] bytes,int offset,int length)throws java.io.IOException {budget.reserve(length);}
  }
  void add(JsonNode value)throws Exception {
   try{JSON.writeValue(new Counter(this),value);}catch(java.io.IOException exceeded){throw failure("LIMIT-001","The expanded workflow metadata exceeds 4 MiB. Use fewer occurrences or smaller local schemas.");}
  }
 }
 private final class Resolutions {
  private final Map<String,ObjectNode> values=new HashMap<>();private final MetadataBudget budget=new MetadataBudget();
  ObjectNode get(JsonNode ref)throws Exception {String key=hash(ref);ObjectNode found=values.get(key);if(found!=null)return found;ObjectNode loaded=functions.resolve(ref);budget.add(loaded);values.put(key,loaded);return loaded;}
 }
 private static ObjectNode seal(ObjectNode d){ObjectNode c=d.deepCopy();c.remove("contentHash");c.put("contentHash",hash(c));return c;}
 private ObjectNode latest(String id)throws Exception {Path p=area(id).resolve("revisions");safe(p);if(!Files.isDirectory(p))return null;try(var s=Files.list(p)){Path f=s.filter(x->x.getFileName().toString().matches("[1-9][0-9]*\\.json")).max(Comparator.comparingInt(x->Integer.parseInt(x.getFileName().toString().replace(".json","")))).orElse(null);return f==null?null:read(f);}}
 public ObjectNode prepare(String id)throws Exception {
  ObjectNode original=records.load(id);Resolutions resolved=new Resolutions();MetadataBudget metadata=new MetadataBudget();metadata.add(original);ObjectNode d=object().put("schemaVersion","friel-workflow-definition/1").put("workflowId",id).put("revision",0).put("name",original.path("composition").path("name").asText());d.putObject("sourceComposition").put("id",id).put("revision",original.path("packageRevision").asInt()).put("contentHash",original.path("contentHash").asText());d.set("profileLock",lock());ArrayNode sequence=d.putArray("sequence"),steps=d.putArray("steps"),facts=d.putArray("externalInputs");Map<String,JsonNode> legacyInputs=new HashMap<>();for(JsonNode p:original.path("composition").path("inputs"))legacyInputs.put(p.path("instructionInputId").asText(),p);
  for(JsonNode c:original.path("instruction").path("stepOccurrences")){String oid=c.path("id").asText();sequence.add(oid);ObjectNode s=steps.addObject().put("occurrenceId",oid).put("name",c.path("name").asText()).put("kind","function");if(c.has("function"))s.set("function",c.path("function"));ObjectNode reads=s.putObject("reads");if(!c.has("function"))continue;ObjectNode fn;try{fn=resolved.get(c.path("function"));}catch(Exception e){if(e instanceof RuneFunctions.Failure f&&f.code.equals("LIMIT-001"))throw e;continue;}for(JsonNode port:fn.path("step").path("rune").path("inputs")){String pid=port.path("id").asText();JsonNode source=null;for(JsonNode b:original.path("instruction").path("bindings"))if(b.path("destination").path("occurrenceId").asText().equals(oid)&&b.path("destination").path("inputPortId").asText().equals(pid))source=b.path("source");if(source!=null&&!source.path("kind").asText().equals("input")){reads.set(pid,source.deepCopy());continue;}JsonNode old=source==null?null:legacyInputs.get(source.path("inputId").asText());String fid=old==null?UUID.nameUUIDFromBytes((oid+"/"+pid).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString():old.path("id").asText();boolean exists=false;for(JsonNode f:facts)if(f.path("id").asText().equals(fid))exists=true;if(!exists){ObjectNode fact=object().put("id",fid).put("name",old==null?port.path("name").asText():old.path("name").asText()).put("scope",oid);fact.putObject("contractRef").set("function",c.path("function"));((ObjectNode)fact.path("contractRef")).put("inputId",pid);fact.set("contract",port.deepCopy());fact.set("localTypes",fn.path("step").path("rune").path("localTypes"));metadata.add(fact);facts.add(fact);}reads.putObject(pid).put("kind","input").put("inputId",fid);}}
  JsonNode planning=new CompositionPlanning(storage,records).read(id);metadata.add(planning);WorkflowPlaceholders.project(d,planning);
  // Existing setup suggestions are proposals in this draft only. No legacy writer is invoked.
  try {
   NativeCompositionWorkspace workspace=new NativeCompositionWorkspace(records,functions);NativeSetupSuggestions suggest=new NativeSetupSuggestions(records,functions,workspace);
   ObjectNode request=object().put("expectedRevision",original.path("packageRevision").asInt()).put("contentHash",original.path("contentHash").asText());JsonNode model=suggest.preview(id,request);
   for(JsonNode proposal:model.path("proposals"))if(proposal.path("kind").asText().equals("connection"))for(JsonNode target:proposal.path("targets"))for(JsonNode node:steps)if(node.path("occurrenceId").equals(target.path("occurrenceId"))){((ObjectNode)node.path("reads")).set(target.path("inputPortId").asText(),proposal.path("source").deepCopy());((ObjectNode)node).withObject("/mappingProvenance").put(target.path("inputPortId").asText(),proposal.path("reason").asText());}
  }catch(Exception ignored){/* Invalid legacy structures retain explicit external facts and normal validation findings. */}
  WorkflowPlaceholders.connect(d,planning,original,resolved::get);
  Set<String> usedFacts=new HashSet<>();for(JsonNode node:steps)for(JsonNode src:node.path("reads"))if(src.path("kind").asText().equals("input"))usedFacts.add(src.path("inputId").asText());for(int n=facts.size()-1;n>=0;n--)if(!usedFacts.contains(facts.get(n).path("id").asText()))facts.remove(n);
  // Preserve existing dependencies in a stable proposed order; display order alone never becomes historical execution evidence.
  List<String> order=new ArrayList<>();Set<String> done=new HashSet<>();while(order.size()<steps.size()){boolean added=false;for(JsonNode s:steps){String oid=s.path("occurrenceId").asText();if(done.contains(oid))continue;boolean ready=true;for(JsonNode source:s.path("reads"))if(source.path("kind").asText().equals("output")&&!done.contains(source.path("occurrenceId").asText()))ready=false;if(ready){done.add(oid);order.add(oid);added=true;}}if(!added)break;}if(order.size()==steps.size()){sequence.removeAll();order.forEach(sequence::add);}d.set("finalOutput",original.path("instruction").path("exports").isEmpty()?object():original.path("instruction").path("exports").get(0).path("source").deepCopy());if(d.path("finalOutput").isEmpty()&&!sequence.isEmpty()){String last=sequence.get(sequence.size()-1).asText();for(JsonNode node:steps)if(node.path("occurrenceId").asText().equals(last)){if(WorkflowPlaceholders.is(node))d.set("finalOutput",WorkflowPlaceholders.source(node));else if(node.has("function")){JsonNode output=resolved.get(node.path("function")).path("step").path("rune").path("output");ObjectNode source=object().put("kind","output").put("occurrenceId",last).put("outputPortId",output.path("id").asText());source.putArray("fieldPath");d.set("finalOutput",source);}}}metadata.add(d.path("steps"));metadata.add(d.path("profileLock"));return seal(d);
 }
 public ObjectNode view(String id)throws Exception {ObjectNode d=latest(id);boolean saved=d!=null;if(d==null)d=prepare(id);return viewDefinition(d,saved);}
 public ObjectNode viewDefinition(JsonNode definition,boolean saved)throws Exception {
  MetadataBudget payload=new MetadataBudget();payload.add(definition);Map<String,ObjectNode> defs=definitions(definition);
  ObjectNode out=object().put("saved",saved);out.set("definition",definition.deepCopy());JsonNode validation=validate(definition);payload.add(validation);out.set("validation",validation);
  ArrayNode external=out.putArray("externalInputs");for(JsonNode raw:definition.path("externalInputs")) {
   // Check the expanded local declarations before retaining another view copy.
   Contract c=factContract(definition,raw.path("id").asText(),defs);payload.add(raw);payload.add(c.locals());ObjectNode fact=raw.deepCopy();fact.set("contract",c.port());fact.set("localTypes",c.locals());external.add(fact);
  }
  ArrayNode rows=out.putArray("steps");
  for(JsonNode node:definition.path("steps")) {
   payload.add(node);ObjectNode row=node.deepCopy();
   if(node.has("function")) {ObjectNode fn=defs.get(node.path("occurrenceId").asText());if(fn!=null){payload.add(fn.path("step"));row.set("step",fn.path("step"));row.put("approved",functions.approved(node.path("function")));}}
   else if(WorkflowPlaceholders.is(node)) {
    ObjectNode step=object().put("id",node.path("occurrenceId").asText()).put("name",node.path("name").asText()),rune=step.putObject("rune");rune.putArray("inputs");rune.set("output",node.path("placeholder").path("output").deepCopy());rune.putArray("localTypes");row.set("step",step);row.put("implementationStatus","To implement");
   }
   else if(node.has("childDefinition")) {
    ObjectNode step=object().put("id",node.path("occurrenceId").asText()).put("name",node.path("name").asText()),rune=step.putObject("rune");ArrayNode ports=rune.putArray("inputs");JsonNode child=node.path("childDefinition");Map<String,ObjectNode> childDefs=definitions(child);
    for(JsonNode fact:child.path("externalInputs")){Contract c=factContract(child,fact.path("id").asText(),childDefs);payload.add(c.port());ObjectNode port=c.port().deepCopy();port.put("id",fact.path("id").asText()).put("name",fact.path("name").asText());ports.add(port);}
    Contract result=outputContract(definition,node,defs);payload.add(result.locals());rune.set("output",result.port());rune.set("localTypes",result.locals());row.set("step",step);
   }
   rows.add(row);
  }
  out.putObject("capabilities").put("profile",PROFILE).put("function",true).put("conditional",true).put("forEach",true).put("aggregate",true).put("subcomposition",true).put("placeholder",true).put("simulation",true).put("nestedPlaceholderSimulation",false).put("externalWaiting",false);
  new MetadataBudget().add(out);return out;
 }
 private Map<String,JsonNode> steps(JsonNode d){Map<String,JsonNode> m=new LinkedHashMap<>();for(JsonNode s:d.path("steps")){String id=uuid(s.path("occurrenceId").asText());if(m.put(id,s)!=null)throw failure("IDENTITY-001","A workflow occurrence is duplicated.");}return m;}
 private Map<String,ObjectNode> definitions(JsonNode d)throws Exception {
  Map<String,ObjectNode> out=new HashMap<>();Resolutions resolved=new Resolutions();
  for(JsonNode node:d.path("steps"))if(node.has("function"))out.put(node.path("occurrenceId").asText(),resolved.get(node.path("function")));
  for(JsonNode fact:d.path("externalInputs")){JsonNode ref=fact.path("contractRef").path("function");out.put("contract/"+hash(ref),resolved.get(ref));}
  return out;
 }
 private Contract factContract(JsonNode d,String id)throws Exception {return factContract(d,id,definitions(d));}
 private Contract factContract(JsonNode d,String id,Map<String,ObjectNode> defs)throws Exception {
  for(JsonNode fact:d.path("externalInputs"))if(fact.path("id").asText().equals(id)) {
   ObjectNode fn=defs.get("contract/"+hash(fact.path("contractRef").path("function")));if(fn==null)throw failure("REF-001","The scenario fact definition is unavailable.");
   for(JsonNode port:fn.path("step").path("rune").path("inputs"))if(port.path("id").equals(fact.path("contractRef").path("inputId")))return contract(fn,port);
  }
  throw failure("REF-001","The scenario fact is unavailable.");
 }
 private Contract outputContract(JsonNode d,JsonNode node,Map<String,ObjectNode> defs)throws Exception {
  ObjectNode fn=defs.get(node.path("occurrenceId").asText());Contract result;
  if(WorkflowPlaceholders.is(node))result=WorkflowPlaceholders.contract(node);
  else if(fn!=null)result=contract(fn,fn.path("step").path("rune").path("output"));
  else {JsonNode child=node.path("childDefinition");result=sourceContract(child,child.path("finalOutput"),definitions(child));ObjectNode port=result.port().deepCopy();port.put("id",uuid(node.path("outputPortId").asText()));result=new Contract(port,result.locals(),result.owner());}
  if(node.path("kind").asText().equals("conditional")){ObjectNode port=result.port().deepCopy();port.put("min",0);result=new Contract(port,result.locals(),result.owner());}
  if(node.path("kind").asText().equals("forEach")){ObjectNode port=result.port().deepCopy();port.put("min",0).put("max",node.path("maxItems").asInt());result=new Contract(port,result.locals(),result.owner());}
  return result;
 }
 private Contract sourceContract(JsonNode d,JsonNode source,Map<String,ObjectNode> defs)throws Exception {
  switch(source.path("kind").asText()) {
   case "input": closed(source,"kind","inputId");return factContract(d,source.path("inputId").asText(),defs);
   case "output": {
    closed(source,"kind","occurrenceId","outputPortId","fieldPath");JsonNode node=steps(d).get(source.path("occurrenceId").asText());if(node==null)throw failure("REF-001","The producing occurrence is unavailable.");Contract value=outputContract(d,node,defs);if(!value.port().path("id").equals(source.path("outputPortId")))throw failure("REF-001","The output port differs.");return field(value,source.path("fieldPath"));
   }
   default:throw failure("REF-001","Choose a scenario fact or preceding function output.");
  }
 }
 private static void finding(ArrayNode fs,String owner,Exception e){fs.addObject().put("ownerId",owner).put("code",e instanceof RuneFunctions.Failure f?f.code:"SCHEMA-001").put("message",Objects.toString(e.getMessage(),"Workflow validation failed."));}
 public ObjectNode validate(JsonNode d)throws Exception {return validate(d,0,new HashSet<>());}
 private ObjectNode validate(JsonNode d,int depth,Set<String> ancestors)throws Exception {
  ObjectNode report=object();ArrayNode fs=report.putArray("findings");String wid=d.path("workflowId").asText();
  try {
   if(depth>4)throw failure("LIMIT-001","Use at most four nested workflow levels.");
   closed(d,"schemaVersion","workflowId","revision","name","sourceComposition","profileLock","sequence","steps","externalInputs","finalOutput","createdAt","contentHash");
   if(!d.path("schemaVersion").asText().equals("friel-workflow-definition/1"))throw failure("SCHEMA-001","Unsupported workflow definition.");uuid(wid);
   if(!d.path("revision").canConvertToInt()||d.path("revision").asInt()<0||d.path("revision").asInt()>1000000)throw failure("SCHEMA-001","Use a nonnegative bounded workflow revision.");
   if(!d.path("name").isTextual()||d.path("name").asText().isBlank()||d.path("name").asText().length()>120)throw failure("SCHEMA-001","Use a workflow name of one to 120 characters.");
   if(!d.path("steps").isArray()||!d.path("externalInputs").isArray()||d.path("externalInputs").size()>1000||!d.path("finalOutput").isObject())throw failure("SCHEMA-001","Workflow steps and scenario declarations must be bounded arrays, with a final-result source record.");
   if(d.has("sourceComposition")){JsonNode source=d.path("sourceComposition");closed(source,"id","revision","contentHash");uuid(source.path("id").asText());if(!source.path("revision").canConvertToInt()||source.path("revision").asInt()<1||!source.path("contentHash").asText().matches("[a-f0-9]{64}"))throw failure("SCHEMA-001","Use the exact original composition identity.");ObjectNode origin=records.load(source.path("id").asText(),source.path("revision").asInt());if(!origin.path("contentHash").equals(source.path("contentHash")))throw failure("PIN-001","The original composition provenance differs from its exact revision.");}
   if(!ancestors.add(wid))throw failure("SEQUENCE-001","Recursive subcompositions are unsupported.");
   if(!d.path("profileLock").equals(lock()))throw failure("PIN-001","The workflow profile differs; explicitly prepare a current workflow.");
   if(!d.path("sequence").isArray()||d.path("sequence").size()<1||d.path("steps").size()>200)throw failure("LIMIT-001","Use one to 200 workflow steps.");
   Map<String,JsonNode> nodes=steps(d);Set<String> seen=new HashSet<>();Map<String,ObjectNode> defs=definitions(d);
   for(JsonNode order:d.path("sequence")) {
    String id=order.asText();JsonNode node=nodes.get(id);if(node==null||seen.contains(id))throw failure("SEQUENCE-001","The sequence must contain each occurrence exactly once.");
    try {
     if(!node.isObject()||!node.path("reads").isObject()||node.path("reads").size()>128||!node.path("name").isTextual()||node.path("name").asText().isBlank()||node.path("name").asText().length()>120)throw failure("SCHEMA-001","Each step needs a name and a bounded input-source record.");
     for(String key:List.of("inputScopes","inputUnits"))if(node.has(key)&&!node.path(key).isObject())throw failure("SCHEMA-001","Input meaning declarations must be records.");
     closed(node,"occurrenceId","name","kind","function","reads","scope","inputScopes","outputScope","inputUnits","outputUnit","condition","childDefinition","outputPortId","collection","itemInputId","maxItems","mappingProvenance","placeholder");
     String kind=node.path("kind").asText("function");if(!kind.equals("placeholder")&&node.has("placeholder"))throw failure("PLACEHOLDER-001","Only an unimplemented placeholder carries a placeholder specification.");if(!Set.of("function","conditional","forEach","aggregate","subcomposition","placeholder").contains(kind))throw failure("CAPABILITY-001","This step kind is unsupported.");
     boolean group=node.has("childDefinition");ObjectNode fn=defs.get(id);Map<String,Contract> inputs=new LinkedHashMap<>();
     if(WorkflowPlaceholders.is(node)) {
      if(node.has("function")||group||!node.path("reads").isEmpty())throw failure("PLACEHOLDER-001","A placeholder declares its specification without an executable function or pretend input mappings.");WorkflowPlaceholders.validate(node);
     } else if(group) {
      if(!Set.of("conditional","forEach","subcomposition").contains(kind))throw failure("SCHEMA-001","Only grouped controls contain a child workflow.");
      JsonNode child=node.path("childDefinition");ObjectNode unsealed=child.deepCopy();unsealed.remove("contentHash");if(!child.path("contentHash").isTextual()||!child.path("contentHash").asText().equals(hash(unsealed)))throw failure("PIN-001","The pinned child workflow differs from its exact content hash.");if(WorkflowPlaceholders.contains(child))throw failure("PLACEHOLDER-SCOPE-001","Open the child workflow to simulate its placeholders, or implement them before grouped execution. A mock is never reused across child or collection invocations.");if(!validate(child,depth+1,new HashSet<>(ancestors)).path("ready").asBoolean())throw failure("INCOMPLETE-001","The pinned child workflow is incomplete.");
      for(JsonNode fact:child.path("externalInputs"))inputs.put(fact.path("id").asText(),factContract(child,fact.path("id").asText()));
      uuid(node.path("outputPortId").asText());
     } else {
      if(fn==null||!node.path("function").path("kind").asText().equals("definition"))throw failure("INCOMPLETE-001","Choose a complete function for "+node.path("name").asText()+".");
      int profile=PROFILES.indexOf(node.path("function").path("featureProfile").asText());if(profile<0||!functions.findings(fn.path("step"),profile).isEmpty())throw failure("INCOMPLETE-001","The selected function is incomplete.");
      for(JsonNode port:fn.path("step").path("rune").path("inputs"))inputs.put(port.path("id").asText(),contract(fn,port));
     }
     for(var entry:inputs.entrySet()) {
      String pid=entry.getKey();Contract target=entry.getValue();
      if(kind.equals("forEach")&&group&&pid.equals(node.path("itemInputId").asText()))continue;
      JsonNode src=node.path("reads").path(pid);if(src.isMissingNode())throw failure("REQUIRED-001","Choose a source for "+target.port().path("name").asText()+".");
      if(src.path("kind").asText().equals("absent")){closed(src,"kind");if(target.min()!=0)throw failure("REQUIRED-001","A required value cannot be absent.");}
      else {earlier(src,seen);compatible(sourceContract(d,src,defs),target);checkMeaning(d,node,pid,src);}
     }
     for(Iterator<String> it=node.path("reads").fieldNames();it.hasNext();)if(!inputs.containsKey(it.next()))throw failure("REF-001","An input mapping refers to a removed port.");
     if(kind.equals("conditional")){JsonNode c=node.path("condition");earlier(c,seen);Contract ct=sourceContract(d,c,defs);if(!ct.type().equals("boolean")||ct.many()||ct.min()!=1)throw failure("TYPE-001","A conditional step needs a required boolean source.");}
     if(kind.equals("forEach")) {
      if(!group)throw failure("SCHEMA-001","For each requires a scoped child workflow.");earlier(node.path("collection"),seen);Contract collection=sourceContract(d,node.path("collection"),defs);if(!collection.many())throw failure("TYPE-001","For each requires a collection source.");
      int max=node.path("maxItems").asInt();if(max<2||max>100)throw failure("LIMIT-001","Set a for-each bound between 2 and 100.");Contract item=inputs.get(node.path("itemInputId").asText());if(item==null||item.many())throw failure("TYPE-001","Choose a scalar child scenario fact for each item.");ObjectNode port=collection.port().deepCopy();port.put("min",1).put("max",1);compatible(new Contract(port,collection.locals(),collection.owner()),item);
      Contract out=sourceContract(node.path("childDefinition"),node.path("childDefinition").path("finalOutput"),definitions(node.path("childDefinition")));if(out.many()||out.min()<1)throw failure("TYPE-001","For each must publish one required scalar result per item.");
     }
     if(kind.equals("aggregate")){boolean many=false;for(JsonNode src:node.path("reads"))if(!src.path("kind").asText().equals("absent")&&sourceContract(d,src,defs).many())many=true;if(!many)throw failure("TYPE-001","Aggregate must explicitly consume a collection through its native function.");}
     if(kind.equals("subcomposition")&&!group)throw failure("SCHEMA-001","A subcomposition must pin a child definition.");
    } catch(Exception e){finding(fs,id,e);}
    seen.add(id);
   }
   if(seen.size()!=nodes.size())throw failure("SEQUENCE-001","The sequence omits an occurrence.");
   try{sourceContract(d,d.path("finalOutput"),defs);}catch(Exception e){finding(fs,wid,failure("FINAL-001","Choose the workflow's final result."));}
   Set<String> factIds=new HashSet<>();for(JsonNode fact:d.path("externalInputs")){closed(fact,"id","name","scope","businessScope","unit","contractRef","contract","localTypes");if(!fact.path("name").isTextual()||fact.path("name").asText().isBlank()||fact.path("name").asText().length()>120||!fact.path("contractRef").isObject())throw failure("SCHEMA-001","Each scenario fact needs a bounded name and exact contract reference.");if(!factIds.add(uuid(fact.path("id").asText())))throw failure("IDENTITY-001","A scenario fact is duplicated.");factContract(d,fact.path("id").asText(),defs);}
  }catch(Exception e){finding(fs,wid,e);}
  int placeholders=WorkflowPlaceholders.count(d);report.put("ready",fs.isEmpty()&&placeholders==0).put("readyToSimulate",fs.isEmpty()&&placeholders>0).put("placeholderCount",placeholders);report.set("sequence",d.path("sequence").deepCopy());return report;
 }
 private static void earlier(JsonNode src,Set<String> seen){if(src.path("kind").asText().equals("output")&&!seen.contains(src.path("occurrenceId").asText()))throw failure("SEQUENCE-001","An input must be produced before its consumer.");}
 private void checkMeaning(JsonNode d,JsonNode consumer,String portId,JsonNode source)throws Exception {
  String scope="",unit="";
  if(source.path("kind").asText().equals("output")){JsonNode producer=steps(d).get(source.path("occurrenceId").asText());scope=producer.path("outputScope").asText();unit=producer.path("outputUnit").asText();}
  else if(source.path("kind").asText().equals("input"))for(JsonNode fact:d.path("externalInputs"))if(fact.path("id").equals(source.path("inputId"))){scope=fact.path("businessScope").asText();unit=fact.path("unit").asText();}
  String expectedScope=consumer.path("inputScopes").path(portId).asText(),expectedUnit=consumer.path("inputUnits").path(portId).asText();
  if(!expectedScope.isEmpty()&&!scope.equals(expectedScope))throw failure("SCOPE-001","The source business scope differs from the declared input scope.");
  if(!expectedUnit.isEmpty()&&!unit.equals(expectedUnit))throw failure("UNIT-001","The source unit differs from the declared input unit; use an explicit conversion function.");
 }
 public synchronized ObjectNode save(String id,JsonNode request)throws Exception {closed(request,"definition","expectedRevision","requestId");uuid(id);String rid=uuid(request.path("requestId").asText());Path response=area(id).resolve("save-requests/"+rid+".json");if(Files.exists(response)){ObjectNode prior=read(response);if(!prior.path("requestHash").asText().equals(hash(request)))throw new RuneFunctions.Failure(409,"CONFLICT-001","This save identity belongs to another request.");return viewDefinition(read(area(id).resolve("revisions/"+prior.path("revision").asInt()+".json")),true);}ObjectNode next=request.path("definition").deepCopy();if(!next.path("workflowId").asText().equals(id))throw failure("IDENTITY-001","The workflow identity differs.");JsonNode validation=validate(next);if(!validation.path("ready").asBoolean()&&!validation.path("readyToSimulate").asBoolean())throw failure("INCOMPLETE-001",validation.path("findings").get(0).path("message").asText());safe(area(id));Files.createDirectories(area(id));try(var channel=FileChannel.open(area(id).resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var ignored=channel.lock()){ObjectNode old=latest(id);int current=old==null?0:old.path("revision").asInt();if(request.path("expectedRevision").asInt(-1)!=current)throw new RuneFunctions.Failure(409,"CONFLICT-001","The workflow changed; your draft is retained.");next.remove("contentHash");next.put("revision",current+1).put("createdAt",Instant.now().toString());write(area(id).resolve("revisions/"+(current+1)+".json"),next,true);write(response,object().put("requestHash",hash(request)).put("revision",current+1),true);return viewDefinition(read(area(id).resolve("revisions/"+(current+1)+".json")),true);}}
 public synchronized ObjectNode start(String id,JsonNode request)throws Exception {closed(request,"definition","expectedRevision","contentHash","inputs","requestId","expectation","scenario","simulation");String rid=uuid(request.path("requestId").asText());Path ticket=area(id).resolve("run-requests/"+rid+".json");if(Files.exists(ticket)){if(!read(ticket).path("requestHash").asText().equals(hash(request)))throw new RuneFunctions.Failure(409,"CONFLICT-001","This run identity belongs to another request.");return status(id,rid);}ObjectNode d;if(request.has("definition")){d=request.path("definition").deepCopy();if(!d.path("workflowId").asText().equals(id))throw failure("IDENTITY-001","The draft workflow identity differs.");}else{d=latest(id);if(d==null||d.path("revision").asInt()!=request.path("expectedRevision").asInt()||!d.path("contentHash").equals(request.path("contentHash")))throw new RuneFunctions.Failure(409,"CONFLICT-001","The selected workflow changed.");}JsonNode validation=validate(d);boolean simulation=request.has("simulation");if(simulation){if(!validation.path("readyToSimulate").asBoolean())throw failure("PLACEHOLDER-001",validation.path("findings").isEmpty()?"Simulation requires declared placeholder steps.":validation.path("findings").get(0).path("message").asText());validateSimulation(d,request.path("simulation"));}else if(!validation.path("ready").asBoolean())throw failure("INCOMPLETE-001",validation.path("findings").isEmpty()?"This workflow includes steps to implement. Choose Simulation and supply their outputs.":validation.path("findings").get(0).path("message").asText());validateScenario(d,request.path("inputs"));if(request.has("expectation"))validateExpectation(d,request.path("expectation"));if(request.has("scenario"))new WorkflowScenarios(storage,this).verify(id,request.path("scenario"),d,request.path("inputs"),request.path("simulation"));ObjectNode t=object().put("schemaVersion","friel-workflow-run/1").put("runId",rid).put("workflowId",id).put("requestHash",hash(request)).put("createdAt",Instant.now().toString()).put("status","QUEUED").put("draft",request.has("definition"));t.set("definition",seal(d));t.set("inputs",request.path("inputs").deepCopy());if(simulation){t.set("simulation",request.path("simulation").deepCopy());t.put("simulated",true).put("placeholderCount",WorkflowPlaceholders.count(d));}if(request.has("expectation"))t.set("expectation",request.path("expectation").deepCopy());if(request.has("scenario"))t.set("scenario",request.path("scenario").deepCopy());write(ticket,t,true);index(id,t);progress.put(id+"/"+rid,t);try{tasks.put(id+"/"+rid,queue.submit(()->execute(id,rid,t)));}catch(RejectedExecutionException e){ObjectNode failure=t.deepCopy().put("status","INTERRUPTED").put("message","The bounded run queue is full.");write(area(id).resolve("runs/"+rid+".json"),failure,true);progress.remove(id+"/"+rid);throw new RuneFunctions.Failure(429,"BUSY-001","The workflow queue is full.");}return t;}
 public void validateSimulation(JsonNode definition,JsonNode simulation)throws Exception {WorkflowPlaceholders.validateSimulation(definition,simulation);}
 public Set<String> consumedInputs(JsonNode definition){Set<String> ids=new LinkedHashSet<>();for(JsonNode step:definition.path("steps")){for(JsonNode source:step.path("reads"))if(source.path("kind").asText().equals("input"))ids.add(source.path("inputId").asText());for(String field:List.of("condition","collection"))if(step.path(field).path("kind").asText().equals("input"))ids.add(step.path(field).path("inputId").asText());}return Collections.unmodifiableSet(ids);}
 public void validateScenario(JsonNode d,JsonNode inputs)throws Exception {
if(!inputs.isObject()||inputs.toString().length()>262144)throw failure("LIMIT-001","Supply scenario facts within 256 KiB.");Set<String> consumed=new HashSet<>(),needed=new HashSet<>();for(JsonNode s:d.path("steps")){boolean inactive=s.path("kind").asText().equals("conditional")&&s.path("condition").path("kind").asText().equals("input")&&inputs.path(s.path("condition").path("inputId").asText()).isBoolean()&&!inputs.path(s.path("condition").path("inputId").asText()).asBoolean();for(JsonNode src:s.path("reads"))if(src.path("kind").asText().equals("input")){String key=src.path("inputId").asText();consumed.add(key);if(!inactive)needed.add(key);}for(String extra:List.of("condition","collection"))if(s.path(extra).path("kind").asText().equals("input")){String key=s.path(extra).path("inputId").asText();consumed.add(key);if(extra.equals("condition")||!inactive)needed.add(key);}}inputs.fieldNames().forEachRemaining(k->{if(!consumed.contains(k))throw failure("INPUT-001","An undeclared or unused scenario fact was supplied.");});for(String fid:consumed){Contract c=factContract(d,fid);if(!inputs.has(fid)){if(c.min()>0&&needed.contains(fid))throw failure("REQUIRED-001","Supply the required scenario facts.");}else LocalDefinitions.portValue(inputs.path(fid),c.port(),c.locals(),0);}
 }
 public void validateExpectation(JsonNode d,JsonNode expectation)throws Exception {
  closed(expectation,"present","actual","origin","description");if(!expectation.path("present").isBoolean()||!Set.of("user","independent").contains(expectation.path("origin").asText()))throw failure("EXPECTATION-001","Supply an explicit user or independent expected result with presence.");
  if(expectation.has("description")&&(!expectation.path("description").isTextual()||expectation.path("description").asText().length()>2000))throw failure("EXPECTATION-001","Use a bounded expectation description.");Contract result=sourceContract(d,d.path("finalOutput"),definitions(d));
  if(expectation.path("present").asBoolean()){if(!expectation.has("actual"))throw failure("EXPECTATION-001","Supply the expected result value.");LocalDefinitions.portValue(expectation.path("actual"),result.port(),result.locals(),0);}else if(expectation.has("actual")||result.min()>0)throw failure("EXPECTATION-001","Only an optional result may be expected absent.");
 }
 private ObjectNode compare(JsonNode d,JsonNode expectation,JsonNode actual)throws Exception {
  Contract result=sourceContract(d,d.path("finalOutput"),definitions(d));boolean same=expectation.path("present").equals(actual.path("present"));if(same&&expectation.path("present").asBoolean())same=LocalDefinitions.equal(actual.path("actual"),expectation.path("actual"),result.port().path("type").asText(),result.locals());
  ObjectNode comparison=object().put("status",same?"MATCHES":"DIFFERENT").put("origin",expectation.path("origin").asText()).put("expectationHash",hash(expectation));comparison.set("expected",expectation.deepCopy());return comparison;
 }
 private void execute(String id,String rid,ObjectNode ticket) {
  ObjectNode run=ticket.deepCopy().put("status","RUNNING");ArrayNode rows=run.putArray("components");
  try {
   ObjectNode outcome=runSteps(ticket.path("definition"),ticket.path("inputs"),area(id).resolve("run-artifacts/"+rid),System.nanoTime()+TimeUnit.SECONDS.toNanos(600),0,rid,()->Files.exists(area(id).resolve("cancellations/"+rid+".json")),new java.util.concurrent.atomic.AtomicInteger(),rows,()->progress.put(id+"/"+rid,run.deepCopy()),ticket.path("simulation").path("outputs"));
   run.put("status",outcome.path("status").asText());if(outcome.has("finalOutput"))run.set("finalOutput",outcome.path("finalOutput"));if(outcome.has("message"))run.set("message",outcome.path("message"));if(Set.of("COMPLETED","SIMULATED").contains(run.path("status").asText())&&ticket.has("expectation")){ObjectNode comparison=compare(ticket.path("definition"),ticket.path("expectation"),run.path("finalOutput"));if(ticket.has("simulation"))comparison.put("simulated",true);run.set("comparison",comparison);}
  }catch(Exception e){run.put("status","FAILED").put("message",Objects.toString(e.getMessage(),"Workflow execution failed."));}
  try{if(Files.exists(area(id).resolve("cancellations/"+rid+".json"))){run.put("status","CANCELLED");run.remove("finalOutput");}run.put("completedAt",Instant.now().toString());compact(run);write(area(id).resolve("runs/"+rid+".json"),run,true);index(id,run);progress.remove(id+"/"+rid);tasks.remove(id+"/"+rid);}catch(Exception e){progress.put(id+"/"+rid,run.put("status","EVIDENCE_FAILURE").put("message","The final evidence could not be committed; completed transitions remain available."));}
 }
 private ObjectNode runSteps(JsonNode d,JsonNode facts,Path artifacts,long deadline,int depth,String runId,java.util.function.BooleanSupplier cancelled,java.util.concurrent.atomic.AtomicInteger budget,ArrayNode rows,Runnable update,JsonNode simulatedOutputs)throws Exception {
  if(depth>4)throw failure("LIMIT-001","Workflow nesting limit reached.");Map<String,JsonNode> nodes=steps(d);Map<String,ObjectNode> state=new LinkedHashMap<>();String previous="";
  for(JsonNode order:d.path("sequence")) {
   if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw failure("CANCELLED-001","The workflow was cancelled.");if(System.nanoTime()>deadline)throw failure("DEADLINE-001","The workflow deadline was reached.");String oid=order.asText();if(budget.incrementAndGet()>1000)throw failure("LIMIT-001","This run exceeds 1,000 expanded step occurrences.");JsonNode node=nodes.get(oid);
   ObjectNode row=object().put("occurrenceId",oid).put("name",node.path("name").asText()).put("status","RUNNING").put("previousTransitionHash",previous).put("runId",runId).put("workflowId",d.path("workflowId").asText()).put("definitionHash",hash(d));rows.add(row);update.run();
   ObjectNode values=object();ObjectNode outcome;
   try {
    boolean skip=node.path("kind").asText().equals("conditional")&&!resolve(node.path("condition"),facts,state).value().asBoolean();
    for(Iterator<Map.Entry<String,JsonNode>> it=node.path("reads").fields();!skip&&it.hasNext();){var entry=it.next();Value v=resolve(entry.getValue(),facts,state);if(v.present())values.set(entry.getKey(),v.value());}
    row.set("inputs",values);row.set("inputSources",node.path("reads").deepCopy());row.put("inputHash",hash(values));if(node.has("function"))row.set("function",node.path("function"));
    if(skip)outcome=object().put("status","SKIPPED").put("present",false);
    else if(WorkflowPlaceholders.is(node)) {outcome=WorkflowPlaceholders.outcome(node,simulatedOutputs.path(oid));row.put("simulated",true).put("implementationStatus","To implement");}
    else if(node.has("childDefinition")) {
     Contract output=outputContract(d,node,definitions(d));ArrayNode childRuns=row.putArray("children");
     if(node.path("kind").asText().equals("forEach")) {
      Value collection=resolve(node.path("collection"),facts,state);if(!collection.present()||!collection.value().isArray())throw failure("TYPE-001","The for-each collection is unavailable.");if(collection.value().size()>node.path("maxItems").asInt())throw failure("LIMIT-001","The for-each collection exceeds its declared bound.");ArrayNode results=JSON.createArrayNode();int index=0;
      for(JsonNode item:collection.value()) {ObjectNode childFacts=values.deepCopy();childFacts.set(node.path("itemInputId").asText(),item);ObjectNode child=object().put("itemIndex",index);ArrayNode trace=child.putArray("components");ObjectNode result=runSteps(node.path("childDefinition"),childFacts,artifacts.resolve(oid+"/items/"+index),deadline,depth+1,runId,cancelled,budget,trace,()->{},object());child.set("result",result);childRuns.add(child);if(!result.path("status").asText().equals("COMPLETED"))throw failure("UPSTREAM-001","A collection item's child workflow failed.");if(!result.path("finalOutput").path("present").asBoolean())throw failure("REQUIRED-001","Each item must publish its declared result.");results.add(result.path("finalOutput").path("actual"));index++;}
      outcome=object().put("status","COMPLETED").put("present",true).put("outputType",output.port().path("type").asText());outcome.set("actual",results);
     } else {
      ObjectNode child=object();ArrayNode trace=child.putArray("components");ObjectNode result=runSteps(node.path("childDefinition"),values,artifacts.resolve(oid+"/child"),deadline,depth+1,runId,cancelled,budget,trace,()->{},object());child.set("result",result);childRuns.add(child);if(!result.path("status").asText().equals("COMPLETED"))throw failure("UPSTREAM-001","The child workflow failed.");outcome=object().put("status","COMPLETED").put("outputType",output.port().path("type").asText());outcome.set("present",result.path("finalOutput").path("present"));if(result.path("finalOutput").has("actual"))outcome.set("actual",result.path("finalOutput").path("actual"));
     }
     if(outcome.path("present").asBoolean())LocalDefinitions.portValue(outcome.path("actual"),output.port(),output.locals(),0);
    }else {if(deadline-System.nanoTime()<TimeUnit.SECONDS.toNanos(210))throw failure("DEADLINE-001","Insufficient workflow time remains for a bounded native invocation.");outcome=invoker.execute(node.path("function"),values,artifacts.resolve(oid));if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw failure("CANCELLED-001","The workflow was cancelled.");validateOutcome(node,outcome);}
   }catch(Exception e){outcome=object().put("status","FAILED").put("message",Objects.toString(e.getMessage(),"Native execution failed."));}
   row.set("outcome",outcome);row.put("status",outcome.path("status").asText()).put("completedAt",Instant.now().toString());
   if(Set.of("COMPLETED","SIMULATED").contains(row.path("status").asText()))row.putObject("stateDelta").put("producerOccurrenceId",oid).put("outputHash",hash(outcome));
   // Commit the exact delta before publishing it to a later consumer.
   write(artifacts.resolve(oid+"/transition.json"),row,true);previous=hash(row);state.put(oid,row.deepCopy());update.run();
   if(!Set.of("COMPLETED","SKIPPED","SIMULATED").contains(row.path("status").asText())) {
    for(int n=rows.size();n<d.path("sequence").size();n++)rows.addObject().put("occurrenceId",d.path("sequence").get(n).asText()).put("status","BLOCKED").put("message","A required earlier step did not complete.");return object().put("status","FAILED").put("message","A required step did not complete.");
   }
  }
  Value result=resolve(d.path("finalOutput"),facts,state);ObjectNode response=object().put("status",WorkflowPlaceholders.count(d)>0?"SIMULATED":"COMPLETED"),out=response.putObject("finalOutput").put("present",result.present());out.set("source",d.path("finalOutput"));if(result.present())out.set("actual",result.value());return response;
 }
 private void compact(ObjectNode run)throws Exception {
  if(JSON.writeValueAsBytes(run).length<MAX_BYTES-1024)return;
  for(JsonNode value:run.path("components")){ObjectNode row=(ObjectNode)value,summary=object();for(String field:List.of("occurrenceId","name","status","runId","definitionHash"))if(row.has(field))summary.set(field,row.path(field));summary.put("detailsAvailable",row.has("outcome"));row.removeAll();row.setAll(summary);}
  run.put("detailsOnDemand",true);
 }
 public ObjectNode component(String id,String rid,String occurrence)throws Exception {
  ObjectNode ticket=read(area(id).resolve("run-requests/"+uuid(rid)+".json"));if(!steps(ticket.path("definition")).containsKey(uuid(occurrence)))throw failure("REF-001","The occurrence is outside this run.");ObjectNode row=read(area(id).resolve("run-artifacts/"+rid+"/"+occurrence+"/transition.json"));if(!row.path("runId").asText().equals(rid)||!row.path("workflowId").asText().equals(id)||!row.path("definitionHash").asText().equals(hash(ticket.path("definition"))))throw failure("PIN-001","The component evidence differs from the exact run.");WorkflowPlaceholders.recovered(ticket,nodeFor(ticket.path("definition"),occurrence),row);return row;
 }
 private static JsonNode nodeFor(JsonNode definition,String occurrence){for(JsonNode node:definition.path("steps"))if(node.path("occurrenceId").asText().equals(occurrence))return node;throw failure("REF-001","The occurrence is outside this workflow.");}
 private void validateOutcome(JsonNode s,ObjectNode o)throws Exception {if(!Set.of("COMPLETED","FAILED").contains(o.path("status").asText()))throw failure("EXECUTION-001","Unsupported native outcome.");if(!o.path("status").asText().equals("COMPLETED"))return;JsonNode fn=functions.resolve(s.path("function")),port=fn.path("step").path("rune").path("output");if(!o.path("present").isBoolean()||!o.path("outputType").asText().equals(port.path("type").asText()))throw failure("PIN-001","The native result contract differs.");if(o.path("present").asBoolean())LocalDefinitions.portValue(o.path("actual"),port,fn.path("step").path("rune").path("localTypes"),0);else if(port.path("min").asInt()>0)throw failure("REQUIRED-001","A required result is absent.");}
 private Value resolve(JsonNode source,JsonNode facts,Map<String,ObjectNode> state){switch(source.path("kind").asText()){case "absent":return new Value(false,null);case "input":{JsonNode v=facts.get(source.path("inputId").asText());return new Value(v!=null,v);}case "output":{ObjectNode row=state.get(source.path("occurrenceId").asText());if(row==null)throw failure("UPSTREAM-001","A preceding output is unavailable; absence is not a successful calculation.");if(row.path("status").asText().equals("SKIPPED"))return new Value(false,null);if(row.path("status").asText().equals("SIMULATED")&&row.path("simulated").asBoolean()){ObjectNode supplied=row.path("outcome").deepCopy();supplied.put("status","COMPLETED");return project(supplied,source.path("fieldPath"));}return project(row.path("outcome"),source.path("fieldPath"));}default:throw failure("REF-001","Unsupported workflow source.");}}
 public ObjectNode status(String id,String rid)throws Exception {
  uuid(rid);Path result=area(id).resolve("runs/"+rid+".json");if(Files.exists(result))return read(result);ObjectNode live=progress.get(id+"/"+rid);if(live!=null)return live.deepCopy();
  ObjectNode ticket=read(area(id).resolve("run-requests/"+rid+".json"));if(!ticket.path("workflowId").asText().equals(id)||!ticket.path("runId").asText().equals(rid))throw failure("PIN-001","The run identity differs.");
  ticket.put("status","INTERRUPTED").put("message","The runtime stopped; completed transitions are retained. Start a fresh run explicitly.");ArrayNode rows=ticket.putArray("components");String previous="";boolean gap=false;Map<String,JsonNode> nodes=steps(ticket.path("definition"));
  for(JsonNode oid:ticket.path("definition").path("sequence")) {
   Path p=area(id).resolve("run-artifacts/"+rid+"/"+uuid(oid.asText())+"/transition.json");if(!Files.exists(p)){gap=true;continue;}if(gap)throw failure("PIN-001","The recorded transitions are not a completed prefix.");ObjectNode row=read(p);ObjectNode unsealed=row.deepCopy();unsealed.remove("contentHash");JsonNode node=nodes.get(oid.asText());
   if(!row.path("runId").asText().equals(rid)||!row.path("workflowId").asText().equals(id)||!row.path("definitionHash").asText().equals(hash(ticket.path("definition")))||!row.path("occurrenceId").equals(oid)||!row.path("previousTransitionHash").asText().equals(previous)||!row.path("inputHash").asText().equals(hash(row.path("inputs")))||node.has("function")&&!row.path("function").equals(node.path("function")))throw failure("PIN-001","A recovered transition differs from the exact run snapshot.");
   WorkflowPlaceholders.recovered(ticket,node,row);rows.add(row);previous=hash(unsealed);
  }
  return ticket;
 }
 public synchronized ObjectNode cancel(String id,String rid)throws Exception {
  ObjectNode state=status(id,rid);if(!Set.of("QUEUED","RUNNING").contains(state.path("status").asText()))return state;Path marker=area(id).resolve("cancellations/"+uuid(rid)+".json");if(!Files.exists(marker))write(marker,object().put("runId",rid).put("cancelledAt",Instant.now().toString()),true);Future<?> task=tasks.get(id+"/"+rid);if(task!=null)task.cancel(true);
  if(state.path("status").asText().equals("QUEUED")){state.put("status","CANCELLED").put("completedAt",Instant.now().toString());write(area(id).resolve("runs/"+rid+".json"),state,true);index(id,state);progress.remove(id+"/"+rid);tasks.remove(id+"/"+rid);}return status(id,rid);
 }
 private static String indexKey(JsonNode run){return java.time.format.DateTimeFormatter.ofPattern("uuuuMMdd'T'HHmmss.SSSSSSSSS'Z'").withZone(java.time.ZoneOffset.UTC).format(Instant.parse(run.path("createdAt").asText()))+"-"+uuid(run.path("runId").asText())+".json";}
 private static ObjectNode summary(JsonNode run){ObjectNode row=object();for(String key:List.of("runId","workflowId","status","createdAt","completedAt","draft","scenario","comparison","message","simulated","placeholderCount"))if(run.has(key))row.set(key,run.path(key));row.put("definitionHash",run.path("definition").path("contentHash").asText());return row;}
 private void index(String id,JsonNode run)throws Exception {write(area(id).resolve("run-index/"+indexKey(run)),summary(run),false);}
 public ObjectNode historyPage(String id,JsonNode request)throws Exception {
  closed(request,"cursor","limit");int limit=request.has("limit")?request.path("limit").asInt(-1):20;if(limit<1||limit>50)throw failure("LIMIT-001","Choose one to 50 history entries.");String cursor=request.path("cursor").asText();if(!cursor.isEmpty())uuid(cursor);Path directory=area(id).resolve("run-index");safe(directory);ObjectNode page=object();ArrayNode rows=page.putArray("runs");String before="";
  if(Files.isDirectory(directory)) {
   if(!cursor.isEmpty())try(var files=Files.list(directory)){before=files.map(p->p.getFileName().toString()).filter(n->n.endsWith("-"+cursor+".json")).findFirst().orElseThrow(()->failure("REF-001","The history cursor is unavailable."));}
   final String boundary=before;List<Path> selected;try(var files=Files.list(directory)){selected=files.filter(p->p.getFileName().toString().matches("[0-9]{8}T[0-9]{6}\\.[0-9]{9}Z-[a-f0-9-]{36}\\.json")&&(boundary.isEmpty()||p.getFileName().toString().compareTo(boundary)<0)).sorted(Comparator.comparing((Path p)->p.getFileName().toString()).reversed()).limit(limit+1L).toList();}
   for(int n=0;n<Math.min(limit,selected.size());n++){ObjectNode row=read(selected.get(n));ObjectNode live=progress.get(id+"/"+row.path("runId").asText());if(live!=null)row=summary(live);rows.add(row);}if(selected.size()>limit)page.put("nextCursor",rows.get(rows.size()-1).path("runId").asText());else page.putNull("nextCursor");
  }else {
   // Compatibility for pre-index synthetic records: bounded reads, never an unbounded replay of full histories.
   Path tickets=area(id).resolve("run-requests");if(!cursor.isEmpty())throw failure("REF-001","This older history has no indexed continuation.");if(Files.isDirectory(tickets))try(var files=Files.list(tickets)){for(Path file:files.filter(p->p.getFileName().toString().matches("[a-f0-9-]{36}\\.json")).sorted().limit(limit).toList())rows.add(summary(status(id,file.getFileName().toString().replace(".json",""))));}page.putNull("nextCursor").put("legacyHistoryBounded",true);
  }
  return page;
 }
 public ArrayNode history(String id)throws Exception {return (ArrayNode)historyPage(id,object().put("limit",50)).path("runs");}
 private synchronized ObjectNode layout(String id,String method,JsonNode request)throws Exception {Path p=area(id).resolve("layout.json");ObjectNode old=Files.exists(p)?read(p):object().put("revision",0).set("layout",object().set("nodes",object()));if(method.equals("GET"))return old;closed(request,"expectedLayoutRevision","layout");if(request.path("expectedLayoutRevision").asInt(-1)!=old.path("revision").asInt())throw new RuneFunctions.Failure(409,"CONFLICT-001","The workflow layout changed.");JsonNode v=request.path("layout");if(!v.isObject()||v.toString().length()>131072)throw failure("LIMIT-001","Use a bounded workflow layout.");Set<String> ids=steps(view(id).path("definition")).keySet();for(Iterator<String> it=v.path("nodes").fieldNames();it.hasNext();){String oid=it.next();if(!ids.contains(oid))throw failure("REF-001","A layout node is unavailable.");JsonNode point=v.path("nodes").path(oid);for(String axis:List.of("x","y"))if(!point.path(axis).isNumber()||!Double.isFinite(point.path(axis).asDouble())||Math.abs(point.path(axis).asDouble())>100000)throw failure("INPUT-001","Use finite canvas coordinates.");}ObjectNode next=object().put("revision",old.path("revision").asInt()+1);next.set("layout",v.deepCopy());write(p,next,false);return read(p);}
 public JsonNode handle(String method,String rest,JsonNode request)throws Exception {String[] parts=rest.replaceFirst("^/","").split("/");String id=uuid(parts[0]);if(parts.length==1&&method.equals("GET"))return view(id);if(parts.length==2){switch(parts[1]){case "history":if(method.equals("GET"))return historyPage(id,request);break;case "scenarios":if(method.equals("GET"))return new WorkflowScenarios(storage,this).list(id);if(method.equals("POST"))return new WorkflowScenarios(storage,this).save(id,request);break;case "preview":if(method.equals("GET"))return viewDefinition(prepare(id),false);break;case "save":if(method.equals("POST"))return save(id,request);break;case "validate":if(method.equals("POST"))return viewDefinition(request.path("definition"),false);break;case "run":if(method.equals("POST"))return start(id,request);break;case "runs":if(method.equals("GET"))return history(id);break;case "layout":if(Set.of("GET","PUT").contains(method))return layout(id,method,request);break;}}if(parts.length==3&&parts[1].equals("scenarios")&&method.equals("GET"))return new WorkflowScenarios(storage,this).load(id,parts[2],0);if(parts.length==5&&parts[1].equals("scenarios")&&parts[3].equals("revisions")&&method.equals("GET"))return new WorkflowScenarios(storage,this).load(id,parts[2],Integer.parseInt(parts[4]));if(parts.length==3&&parts[1].equals("runs")&&method.equals("GET"))return status(id,parts[2]);if(parts.length==5&&parts[1].equals("runs")&&parts[3].equals("components")&&method.equals("GET"))return component(id,parts[2],parts[4]);if(parts.length==4&&parts[1].equals("runs")&&parts[3].equals("cancel")&&method.equals("POST"))return cancel(id,parts[2]);throw new RuneFunctions.Failure(404,"REF-001","Unknown workflow action.");}
 @Override public void close(){queue.shutdownNow();}
}
