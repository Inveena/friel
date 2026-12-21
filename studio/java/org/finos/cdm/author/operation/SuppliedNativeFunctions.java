package org.finos.cdm.author.operation;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.finos.cdm.author.function.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
public final class SuppliedNativeFunctions {
 public static final String ID="friel.round-up-to-increment/1", AMOUNT="a0000000-0000-4000-8000-000000000001", INCREMENT="a0000000-0000-4000-8000-000000000002", OUTPUT="a0000000-0000-4000-8000-000000000003";
 private final Path repo;
 public SuppliedNativeFunctions(Path repo){this.repo=repo;}
 public ObjectNode lock()throws Exception {ObjectNode l=object().put("profile","friel-java-rounding/1").put("codec","friel-exact-decimal/1").put("image",JSON.readTree(repo.resolve("p0-evidence/authoring/RuneFunctionProfile-v1.json").toFile()).path("image").asText());ObjectNode f=l.putObject("files");for(String s:List.of("src/main/java/org/finos/cdm/author/operation/RoundUp.java","src/main/java/org/finos/cdm/author/operation/SuppliedNativeFunctions.java","src/test/compiler/native_rounding_run.py","src/test/compiler/isolated_proof.py","src/test/compiler/container_guard.py")){String n="p0-evidence/"+s;f.put(n,NativeRuneExecution.hash(Files.readAllBytes(repo.resolve(n))));}return l;}
 public ObjectNode reference()throws Exception {ObjectNode r=object().put("kind","supplied-java").put("moduleId",ID);r.set("lock",lock());return r;}
 public ObjectNode descriptor()throws Exception {ObjectNode d=object().put("name","Round upward to increment").put("purpose","Return the smallest multiple of a positive increment at least the nonnegative amount.").put("implementationKind","Supplied Java");d.set("reference",reference());ArrayNode p=d.putArray("inputs");p.add(RuneFunctions.newPort(AMOUNT,"Amount")).add(RuneFunctions.newPort(INCREMENT,"Increment"));d.set("output",RuneFunctions.newPort(OUTPUT,"Rounded amount"));d.putArray("localTypes");d.put("source",Files.readString(repo.resolve("p0-evidence/src/main/java/org/finos/cdm/author/operation/RoundUp.java")));return d;}
 public ObjectNode execute(JsonNode ref,ObjectNode values,Path artifacts)throws Exception {
  if(!ref.equals(reference()))throw failure("PIN-001","The selected native source or runtime differs.");closed(values,AMOUNT,INCREMENT);RuneFunctions.decimal(values.path(AMOUNT),AMOUNT);RuneFunctions.decimal(values.path(INCREMENT),INCREMENT);
  Files.createDirectories(artifacts);ObjectNode q=object().put("amount",values.path(AMOUNT).asText()).put("increment",values.path(INCREMENT).asText());q.set("lock",lock());Files.writeString(artifacts.resolve("request.json"),q.toString());
  Process p=new ProcessBuilder("python3",repo.resolve("p0-evidence/src/test/compiler/native_rounding_run.py").toString(),repo.toString(),artifacts.toString()).redirectErrorStream(true).redirectOutput(artifacts.resolve("adapter.log").toFile()).start();
  try{if(!p.waitFor(90,TimeUnit.SECONDS))throw new IllegalStateException("Native deadline exceeded");if(!ref.equals(reference()))throw failure("PIN-001","The native implementation changed during execution.");return (ObjectNode)JSON.readTree(artifacts.resolve("result.json").toFile());}finally{if(p.isAlive())p.destroyForcibly();}
 }
}
