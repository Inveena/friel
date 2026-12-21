package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Compile-only preparation for immutable native revisions; never invokes a function. */
public final class CompilationPreparation implements AutoCloseable {
 private static final List<String> PROFILES=List.of("native-number-addition/1","native-scalars/2","native-structures/3","native-collections/4","native-local/5","native-general/6","native-connected/7","native-connected/9");
 private static final Set<Process> PROCESSES=ConcurrentHashMap.newKeySet();
 static {Runtime.getRuntime().addShutdownHook(new Thread(()->{for(Process p:PROCESSES)p.destroyForcibly();},"friel-compilation-cleanup"));}
 private final Set<Process> processes=new HashSet<>();
 private boolean closed;
 @Override public void close(){synchronized(processes){closed=true;for(Process p:processes)p.destroyForcibly();}}
 private final Path repository;
 private final NativeFunctionRevisions functions;
 private final ConcurrentMap<String,CompletableFuture<ObjectNode>> active=new ConcurrentHashMap<>();
 public CompilationPreparation(Path repository,NativeFunctionRevisions functions){this.repository=repository.toAbsolutePath().normalize();this.functions=functions;}
 private void collect(JsonNode definition,Map<String,JsonNode> refs){collect(definition,refs,0);}
 private void collect(JsonNode definition,Map<String,JsonNode> refs,int depth){
  if(depth>16)throw failure("LIMIT-001","Compilation groups exceed the nested workflow bound.");
  for(JsonNode step:definition.path("steps")){
   JsonNode ref=step.path("function");
   if(ref.path("kind").asText().equals("definition")&&PROFILES.contains(ref.path("featureProfile").asText()))refs.put(hash(ref),ref);
   if(step.has("childDefinition"))collect(step.path("childDefinition"),refs,depth+1);
  }
 }
 private ObjectNode request(JsonNode ref)throws Exception {
  int p=PROFILES.indexOf(ref.path("featureProfile").asText());ObjectNode d=functions.resolve(ref);
  if(!functions.findings(d.path("step"),p).isEmpty()||!d.path("dependencyLock").equals(functions.lock(p)))throw failure("PIN-001","The exact selected native compilation is unavailable.");
  String source,entry;JsonNode step=d.path("step");int revision=d.path("revision").asInt();
  switch(p){
   case 0->{var s=new NativeRuneExecution(repository).emit(step,revision);source=s.rune();entry=s.entryClass();}
   case 1->{var s=new ScalarRuneExecution(repository).emit(step,revision);source=s.rune();entry=s.entryClass();}
   case 2->{var s=new StructuredRuneExecution(repository).emit(step,revision);source=s.rune();entry=s.entryClass();}
   case 3->{var s=new CollectionRuneExecution(repository).emit(step,revision);source=s.rune();entry=s.entryClass();}
   case 4->{var s=new LocalRuneExecution(repository).emit(step,revision);source=s.rune();entry=s.entryClass();}
   case 6->{var s=new ConnectedRuneExecution(repository).emit(step,revision);source=s.rune();entry=s.entryClass();}case 7->{var s=new ValueRuneExecution(repository).emit(step,revision);source=s.rune();entry=s.entryClass();}
   default->{var s=new GeneralRuneExecution(repository).emit(step,revision);source=s.rune();entry=s.entryClass();}
  }
  ObjectNode item=object().put("family",p==7?9:p+1).put("source",source).put("entryClass",entry);item.set("lock",d.path("dependencyLock"));return item;
 }
 public ObjectNode prepare(JsonNode definition)throws Exception {
  String key=hash(definition);CompletableFuture<ObjectNode> fresh=new CompletableFuture<>(),prior=active.putIfAbsent(key,fresh);
  if(prior!=null)return prior.get().deepCopy();
  try{ObjectNode result=compile(definition);fresh.complete(result);return result;}
  catch(Exception e){fresh.completeExceptionally(e);throw e;}
  finally{active.remove(key,fresh);}
 }
 private ObjectNode toolPins(){ObjectNode pins=object();
  pins.put("prepare_connected_compilation.py","cc1534a1bb1bf57103efc6e01aac222f8e77d9934c379971f60662f697add866");
  return pins;
 }
 private void verifyPreparationTools()throws Exception {ObjectNode pins=toolPins();for(var fields=pins.fields();fields.hasNext();){var e=fields.next();if(!NativeRuneExecution.hash(Files.readAllBytes(repository.resolve("p0-evidence/src/test/compiler/"+e.getKey()))).equals(e.getValue().asText()))throw failure("PIN-001","Compilation preparation tool changed.");}}
 private ObjectNode compile(JsonNode definition)throws Exception {
  if(!Boolean.getBoolean("friel.compilation.preparation"))return object().put("status","NOT_REQUESTED").put("executionPerformed",false).put("approvalRecorded",false);
  verifyPreparationTools();
  Map<String,JsonNode> refs=new LinkedHashMap<>();collect(definition,refs);if(refs.size()>40)throw failure("LIMIT-001","Prepare at most 40 distinct native functions together.");
  ArrayNode items=JSON.createArrayNode();for(JsonNode ref:refs.values())items.add(request(ref));
  if(items.isEmpty())return object().put("status","READY").put("functions",0).put("compiled",0).put("reused",0).put("batches",0).put("elapsedSeconds",0).put("executionPerformed",false).put("approvalRecorded",false);
  Path target=repository.resolve("p0-evidence/target");Files.createDirectories(target);Path work=Files.createTempDirectory(target,"compile-prepare-");
  Process process=null;boolean completed=false;try{
   Path request=work.resolve("request.json"),out=work.resolve("result.json");ObjectNode envelope=object().put("schema","friel-compilation-preparation/1");envelope.set("items",items);envelope.set("tools",toolPins());Files.writeString(request,envelope.toString());
   synchronized(processes){if(closed)throw failure("COMPILE-PREPARE","Compilation preparation is closed.");process=new ProcessBuilder("python3","-B",repository.resolve("p0-evidence/src/test/compiler/prepare_connected_compilation.py").toString(),repository.toString(),request.toString(),out.toString()).redirectErrorStream(true).redirectOutput(work.resolve("preparation.log").toFile()).start();processes.add(process);PROCESSES.add(process);}
   if(!process.waitFor(360,TimeUnit.SECONDS)){process.destroyForcibly();process.waitFor(5,TimeUnit.SECONDS);throw failure("COMPILE-PREPARE","Function preparation timed out. The existing runner can compile when tested.");}
   if(!Files.isRegularFile(out))throw failure("COMPILE-PREPARE","Function preparation did not return a result.");
   verifyPreparationTools();ObjectNode result=(ObjectNode)JSON.readTree(out.toFile());result.put("definitionHash",hash(definition));
   if(result.path("executionPerformed").asBoolean(true)||result.path("approvalRecorded").asBoolean(true))throw failure("COMPILE-PREPARE","Unexpected preparation response.");
   completed=result.path("status").asText().equals("READY");return result;
  }finally{
   if(process!=null){if(process.isAlive())process.destroyForcibly();synchronized(processes){processes.remove(process);}PROCESSES.remove(process);}
   // A still-cleaning guard retains its diagnostics and working directory.
   boolean removable=completed&&(process==null||!process.isAlive());
   try(var files=Files.walk(work)){for(Path config:files.filter(p->p.getFileName().toString().equals("guard-config.json")).toList()){Path cleanup=config.resolveSibling("cleanup.json");if(!Files.isRegularFile(cleanup)||!JSON.readTree(cleanup.toFile()).path("removed").asBoolean())removable=false;}}
   catch(Exception pending){removable=false;}
   if(removable)try(var paths=Files.walk(work)){for(Path path:paths.sorted(Comparator.reverseOrder()).toList()){if(Files.isSymbolicLink(path))throw new IllegalStateException("Unexpected preparation link");Files.delete(path);}}
  }
 }
}
