package org.finos.cdm.author.workspace;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.finos.cdm.author.function.*;
import org.finos.cdm.author.operation.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
/** Closed, versioned provided-function catalogue. Never evaluates provider-authored code. */
public final class ProvidedFunctions {
 public static final String UP=SuppliedNativeFunctions.ID,DOWN="friel.round-down-to-increment/1";
 public static final String AMOUNT=SuppliedNativeFunctions.AMOUNT,INCREMENT=SuppliedNativeFunctions.INCREMENT,OUTPUT=SuppliedNativeFunctions.OUTPUT;
 private final Path repo;private final NativeFunctionRevisions rune;private final SuppliedNativeFunctions up;
 public ProvidedFunctions(Path repository,NativeFunctionRevisions functions){repo=repository;rune=functions;up=new SuppliedNativeFunctions(repository);}
 public boolean isProvided(JsonNode reference){return reference.path("kind").asText().equals("supplied-java");}
 private ObjectNode downLock()throws Exception {ObjectNode l=object().put("profile","friel-java-round-down/1").put("codec","friel-exact-decimal/1").put("image",JSON.readTree(repo.resolve("p0-evidence/authoring/RuneFunctionProfile-v1.json").toFile()).path("image").asText());ObjectNode f=l.putObject("files");for(String n:List.of("src/main/java/org/finos/cdm/author/operation/RoundDown.java","src/main/java/org/finos/cdm/author/workspace/ProvidedFunctions.java","src/test/compiler/native_rounding_down_run.py","src/test/compiler/isolated_proof.py","src/test/compiler/container_guard.py")){String rel="p0-evidence/"+n;f.put(rel,NativeRuneExecution.hash(Files.readAllBytes(repo.resolve(rel))));}return l;}
 public ObjectNode reference(String module)throws Exception {if(module.equals(UP))return up.reference();if(!module.equals(DOWN))throw failure("CAPABILITY-001","This provided calculation is unavailable.");ObjectNode r=object().put("kind","supplied-java").put("moduleId",DOWN);r.set("lock",downLock());return r;}
 public ObjectNode descriptor(JsonNode ref)throws Exception {
  String module=ref.path("moduleId").asText();if(!ref.equals(reference(module)))throw failure("PIN-001","The provided calculation differs from its exact saved version.");
  ObjectNode d=object().put("name",module.equals(UP)?"Round up to a multiple":"Round down to a multiple").put("purpose",module.equals(UP)?"Return the smallest multiple of a positive rounding amount at least the supplied nonnegative amount.":"Return the largest multiple of a positive rounding amount no greater than the supplied nonnegative amount.").put("implementationKind","Provided function").put("limits","Use a nonnegative amount and a positive rounding amount. Exact multiples remain unchanged.");d.set("reference",ref.deepCopy());ArrayNode inputs=d.putArray("inputs");inputs.add(RuneFunctions.newPort(AMOUNT,"Amount")).add(RuneFunctions.newPort(INCREMENT,"Rounding amount"));d.set("output",RuneFunctions.newPort(OUTPUT,"Rounded amount"));d.putArray("localTypes");d.put("source",Files.readString(repo.resolve("p0-evidence/src/main/java/org/finos/cdm/author/operation/"+(module.equals(UP)?"RoundUp":"RoundDown")+".java")));
  ObjectNode step=d.putObject("step").put("id",UUID.nameUUIDFromBytes(module.getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString()).put("name",d.path("name").asText()).put("purpose",d.path("purpose").asText()),r=step.putObject("rune");for(String k:List.of("inputs","output","localTypes"))r.set(k,d.path(k).deepCopy());return d;
 }
 public ObjectNode describe(JsonNode ref)throws Exception {if(isProvided(ref))return descriptor(ref);ObjectNode fn=rune.resolve(ref),d=object().put("name",fn.path("step").path("name").asText()).put("purpose",fn.path("step").path("purpose").asText()).put("implementationKind","User-created function");d.set("reference",ref.deepCopy());for(String key:List.of("inputs","output","localTypes"))d.set(key,fn.path("step").path("rune").path(key).deepCopy());d.set("step",fn.path("step").deepCopy());d.put("source",fn.path("step").toPrettyString());return d;}
 public ObjectNode catalogue()throws Exception {ObjectNode out=object().put("schemaVersion","friel-provided-functions/1");ArrayNode all=out.putArray("functions");all.add(descriptor(reference(UP))).add(descriptor(reference(DOWN)));return out;}
 public ObjectNode resolve(JsonNode ref)throws Exception {if(!isProvided(ref))return rune.resolve(ref);ObjectNode descriptor=descriptor(ref),out=object().put("id",descriptor.path("step").path("id").asText());out.set("step",descriptor.path("step"));out.set("reference",ref.deepCopy());return out;}
 public ObjectNode lock()throws Exception {ObjectNode l=object().put("profile","friel-provided-catalogue/1");ArrayNode references=l.putArray("modules");references.add(reference(UP)).add(reference(DOWN));ObjectNode files=l.putObject("files");for(Class<?> c:List.of(ProvidedFunctions.class,SuppliedNativeFunctions.class,RoundUp.class,RoundDown.class)){String rel="p0-evidence/src/main/java/"+c.getName().replace('.','/')+".java";files.put(rel,NativeRuneExecution.hash(Files.readAllBytes(repo.resolve(rel))));try(var in=c.getResourceAsStream(c.getSimpleName()+".class")){if(in==null)throw failure("PIN-001","Provided implementation unavailable.");files.put(c.getName()+".class",NativeRuneExecution.hash(in.readAllBytes()));}}return l;}
 public ObjectNode execute(JsonNode ref,ObjectNode values,Path artifacts)throws Exception {
  if(!isProvided(ref))return rune.execute(ref,values,artifacts);
  descriptor(ref);if(ref.path("moduleId").asText().equals(UP))return up.execute(ref,values,artifacts);
  closed(values,AMOUNT,INCREMENT);RuneFunctions.decimal(values.path(AMOUNT),AMOUNT);RuneFunctions.decimal(values.path(INCREMENT),INCREMENT);Files.createDirectories(artifacts);ObjectNode q=object().put("amount",values.path(AMOUNT).asText()).put("increment",values.path(INCREMENT).asText());q.set("lock",downLock());Files.writeString(artifacts.resolve("request.json"),q.toString());
  Process p=new ProcessBuilder("python3",repo.resolve("p0-evidence/src/test/compiler/native_rounding_down_run.py").toString(),repo.toString(),artifacts.toString()).redirectErrorStream(true).redirectOutput(artifacts.resolve("adapter.log").toFile()).start();
  try{if(!p.waitFor(90,TimeUnit.SECONDS))throw failure("DEADLINE-001","The provided calculation reached its time limit.");descriptor(ref);return (ObjectNode)JSON.readTree(artifacts.resolve("result.json").toFile());}finally{if(p.isAlive())p.destroyForcibly();}
 }
}
