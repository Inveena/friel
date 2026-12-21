package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.finos.cdm.author.function.NativeRuneExecution;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Bounded business-source checks; selected examples run only in an isolated copy. */
public final class BusinessRuneCompiler implements ProvisionalRuneExport.Compiler {
    private final Path repository;
    public BusinessRuneCompiler(Path repository){this.repository=repository.toAbsolutePath().normalize();}
    public ObjectNode validate(SortedMap<String,String> sources)throws Exception{return validate(sources,null,new TreeMap<>());}
    public ObjectNode validate(SortedMap<String,String> sources,ObjectNode verification)throws Exception{return validate(sources,verification,new TreeMap<>());}
    public ObjectNode validate(SortedMap<String,String> sources,ObjectNode verification,SortedMap<String,String> javaFiles)throws Exception{
        if(sources.size()>201)throw failure("LIMIT-001","The native source count exceeds201files.");
        Path temp=Files.createTempDirectory("friel-business-export-");boolean retain=false;Process process=null;
        try{ObjectNode request=object();ObjectNode hashes=request.putObject("files");int bytes=0;Set<String> namespaces=new TreeSet<>();
            for(var e:sources.entrySet()){if(!e.getKey().matches("rune/(contract\\.rosetta|functions/[a-f0-9]{32}/r_[1-9][0-9]*/function\\.rosetta)"))throw failure("PATH-001","Invalid derived source path.");byte[] content=e.getValue().getBytes(StandardCharsets.UTF_8);bytes+=content.length;if(content.length>1_048_576||bytes>4_194_304)throw failure("LIMIT-001","The complete native source exceeds4MiB.");Path file=temp.resolve(e.getKey());Files.createDirectories(file.getParent());Files.write(file,content);hashes.put(e.getKey(),NativeRuneExecution.hash(content));String line=e.getValue().lines().findFirst().orElse("");if(!line.matches("namespace friel\\.generated\\.[a-z][a-z0-9]{0,127}\\.v[1-9][0-9]*(?:\\.[a-z][a-z0-9]{0,127})?"))throw failure("PIN-001","The exact source namespace is invalid.");namespaces.add(line.substring("namespace ".length()));}
            ObjectNode javaHashes=request.putObject("javaFiles");for(var e:javaFiles.entrySet()){if(!e.getKey().matches("java/(FrielProvidedFunctions\\.java|ExportInvocation\\.java|org/finos/cdm/author/(function/LocalTypes|operation/RoundUp|operation/RoundDown)\\.java)"))throw failure("PATH-001","Invalid supplied Java source path.");byte[] content=e.getValue().getBytes(StandardCharsets.UTF_8);bytes+=content.length;if(content.length>1_048_576||bytes>4_194_304)throw failure("LIMIT-001","Complete source exceeds4MiB.");Path file=temp.resolve(e.getKey());Files.createDirectories(file.getParent());Files.write(file,content);javaHashes.put(e.getKey(),NativeRuneExecution.hash(content));}request.set("namespaces",JSON.valueToTree(namespaces));ObjectNode pins=request.putObject("sourcePins");for(String name:List.of("ProvisionalRuneCompile.java","business_rune_compile.py","isolated_proof.py","container_guard.py","ExportInvocation.java","LocalTypes.java")){String relative=name.equals("LocalTypes.java")?"p0-evidence/src/main/java/org/finos/cdm/author/function/LocalTypes.java":"p0-evidence/src/test/compiler/"+name;pins.put(relative,NativeRuneExecution.hash(Files.readAllBytes(repository.resolve(relative))));}if(verification!=null)request.set("verification",verification.deepCopy());Files.writeString(temp.resolve("request.json"),request.toString());
            ProcessBuilder launch=new ProcessBuilder("python3",repository.resolve("p0-evidence/src/test/compiler/business_rune_compile.py").toString(),repository.toString(),temp.toString()).redirectErrorStream(true).redirectOutput(temp.resolve("adapter.log").toFile());launch.environment().put("PYTHONDONTWRITEBYTECODE","1");process=launch.start();
            if(!process.waitFor(155,TimeUnit.SECONDS)){process.destroyForcibly();process.waitFor(2,TimeUnit.SECONDS);for(int n=0;n<100&&!cleanupComplete(temp);n++)Thread.sleep(100);retain=Files.exists(temp.resolve("compilation/guard-config.json"))&&!cleanupComplete(temp);throw failure("EXPORT-TIMEOUT-001",retain?"The isolated compiler timed out. Its independent guard still owns cleanup; temporary evidence is retained.":"The isolated compiler timed out; no contract was invoked and the guard completed cleanup.");}
            Path result=temp.resolve("result.json");if(!Files.isRegularFile(result)||Files.size(result)>65_536){retain=Files.exists(temp.resolve("compilation/guard-config.json"))&&!cleanupComplete(temp);throw failure("EXPORT-COMPILE-001","The isolated compiler did not return bounded evidence.");}ObjectNode value=(ObjectNode)JSON.readTree(result.toFile());if(!value.path("compiled").asBoolean()){retain=Files.exists(temp.resolve("compilation/guard-config.json"))&&!cleanupComplete(temp);throw new org.finos.cdm.author.function.RuneFunctions.Failure(value.path("code").asText().equals("EXPORT-INFRA-001")?503:422,value.path("code").asText("EXPORT-COMPILE-001"),value.path("message").asText("The isolated compiler could not validate the source."));}return value;
        }catch(InterruptedException interrupted){
            if(process!=null&&process.isAlive()){process.destroyForcibly();try{process.waitFor(3,TimeUnit.SECONDS);}catch(InterruptedException again){}}
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(10);
            while(Files.exists(temp.resolve("compilation/guard-config.json"))&&!cleanupComplete(temp)&&System.nanoTime()<deadline)try{Thread.sleep(100);}catch(InterruptedException again){break;}
            retain=(process!=null&&process.isAlive())||(Files.exists(temp.resolve("compilation/guard-config.json"))&&!cleanupComplete(temp));
            Thread.currentThread().interrupt();throw new org.finos.cdm.author.function.RuneFunctions.Failure(503,"EXPORT-INTERRUPTED-001",retain?"The export check was interrupted. Its isolated guard retains responsibility for cleanup and private evidence.":"The export check was interrupted and its isolated process was stopped.");
        }finally{if(!retain)try(var files=Files.walk(temp)){for(Path p:files.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(p);}}
    }
    private static boolean cleanupComplete(Path root){try{Path file=root.resolve("compilation/cleanup.json");return Files.isRegularFile(file)&&JSON.readTree(file.toFile()).path("removed").asBoolean();}catch(Exception ignored){return false;}}
}
