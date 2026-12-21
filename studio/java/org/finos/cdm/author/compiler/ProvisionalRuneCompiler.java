package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.finos.cdm.author.function.NativeRuneExecution;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Compiler-only export adapter; no generated function is invoked. */
public final class ProvisionalRuneCompiler implements ProvisionalRuneExport.Compiler {
    private final Path repository;
    public ProvisionalRuneCompiler(Path repository){this.repository=repository.toAbsolutePath().normalize();}
    public ObjectNode validate(SortedMap<String,String> sources)throws Exception{
        if(sources.size()>201)throw failure("LIMIT-001","The native source count exceeds201files.");
        Path temp=Files.createTempDirectory("friel-rune-export-");boolean retain=false;
        try{ObjectNode request=object();ObjectNode hashes=request.putObject("files");int bytes=0;Set<String> namespaces=new TreeSet<>();
            for(var e:sources.entrySet()){if(!e.getKey().matches("rune/(contract\\.rosetta|functions/[a-f0-9]{32}/r_[1-9][0-9]*/function\\.rosetta)"))throw failure("PATH-001","Invalid derived source path.");byte[] content=e.getValue().getBytes(StandardCharsets.UTF_8);bytes+=content.length;if(content.length>1_048_576||bytes>4_194_304)throw failure("LIMIT-001","The complete native source exceeds4MiB.");Path file=temp.resolve(e.getKey());Files.createDirectories(file.getParent());Files.write(file,content);hashes.put(e.getKey(),NativeRuneExecution.hash(content));String line=e.getValue().lines().findFirst().orElse("");if(!line.matches("namespace friel\\.(?:(?:local\\.f_[a-f0-9]{32}|provisional\\.c_[a-f0-9]{32})\\.r_[1-9][0-9]*|generated\\.[a-z][a-z0-9]{0,127}\\.v[1-9][0-9]*(?:\\.[a-z][a-z0-9]{0,127})?)"))throw failure("PIN-001","The exact source namespace is invalid.");namespaces.add(line.substring("namespace ".length()));}
            request.set("namespaces",JSON.valueToTree(namespaces));ObjectNode pins=request.putObject("sourcePins");for(String name:List.of("ProvisionalRuneCompile.java","provisional_rune_compile.py","isolated_proof.py","container_guard.py")){String relative="p0-evidence/src/test/compiler/"+name;pins.put(relative,NativeRuneExecution.hash(Files.readAllBytes(repository.resolve(relative))));}Files.writeString(temp.resolve("request.json"),request.toString());
            Process process=new ProcessBuilder("python3",repository.resolve("p0-evidence/src/test/compiler/provisional_rune_compile.py").toString(),repository.toString(),temp.toString()).redirectErrorStream(true).redirectOutput(temp.resolve("adapter.log").toFile()).start();
            if(!process.waitFor(155,TimeUnit.SECONDS)){process.destroyForcibly();process.waitFor(2,TimeUnit.SECONDS);for(int n=0;n<100&&!cleanupComplete(temp);n++)Thread.sleep(100);retain=Files.exists(temp.resolve("compilation/guard-config.json"))&&!cleanupComplete(temp);throw failure("EXPORT-TIMEOUT-001",retain?"The isolated compiler timed out. Its independent guard still owns cleanup; temporary evidence is retained.":"The isolated compiler timed out; no contract was invoked and the guard completed cleanup.");}
            Path result=temp.resolve("result.json");if(!Files.isRegularFile(result)||Files.size(result)>65_536){retain=Files.exists(temp.resolve("compilation/guard-config.json"))&&!cleanupComplete(temp);throw failure("EXPORT-COMPILE-001","The isolated compiler did not return bounded evidence.");}ObjectNode value=(ObjectNode)JSON.readTree(result.toFile());if(!value.path("compiled").asBoolean()){retain=Files.exists(temp.resolve("compilation/guard-config.json"))&&!cleanupComplete(temp);throw new org.finos.cdm.author.function.RuneFunctions.Failure(value.path("code").asText().equals("EXPORT-INFRA-001")?503:422,value.path("code").asText("EXPORT-COMPILE-001"),value.path("message").asText("The isolated compiler could not validate the source."));}return value;
        }finally{if(!retain)try(var files=Files.walk(temp)){for(Path p:files.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(p);}}
    }
    private static boolean cleanupComplete(Path root){try{Path file=root.resolve("compilation/cleanup.json");return Files.isRegularFile(file)&&JSON.readTree(file.toFile()).path("removed").asBoolean();}catch(Exception ignored){return false;}}
}
