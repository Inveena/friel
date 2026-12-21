package org.finos.cdm.author.function;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Adapter to the existing pinned Rune compiler/container facility, independent of CDM services. */
public final class NativeRuneExecution {
    public static final String PROFILE_HASH="94f9675346eec74bf47734f02043636329637239510459eb05865ebd93fecd60";
    private static final ObjectMapper J=new ObjectMapper();
    private final Path repository;
    public NativeRuneExecution(Path repository){this.repository=repository.toAbsolutePath().normalize();}
    public ObjectNode lock() throws Exception {
        Path profile=repository.resolve("p0-evidence/authoring/RuneFunctionProfile-v1.json");
        if(!hash(Files.readAllBytes(profile)).equals(PROFILE_HASH))throw new IllegalArgumentException("PIN-001: Native Rune profile differs from its approved pin");
        ObjectNode lock=J.createObjectNode().put("profile","native-number-addition/1").put("profileHash",PROFILE_HASH).put("runeVersion","10.10.0");
        ObjectNode sources=lock.putObject("implementationHashes");
        for(String rel:List.of("p0-evidence/src/test/compiler/native_rune_run.py","p0-evidence/src/test/compiler/RuneCompile.java","p0-evidence/src/main/java/org/finos/cdm/author/compiler/GeneratedJavaSourceMap.java","p0-evidence/src/main/java/org/finos/cdm/author/function/NativeRuneInvocation.java","p0-evidence/src/main/java/org/finos/cdm/author/function/NativeRuneExecution.java","p0-evidence/src/main/java/org/finos/cdm/author/function/RuneFunctions.java","p0-evidence/src/test/compiler/isolated_proof.py","p0-evidence/src/test/compiler/container_guard.py","p0-evidence/src/test/compiler/compiled_cache.py"))sources.put(rel,hash(Files.readAllBytes(repository.resolve(rel))));
        lock.put("emitter","friel-rune-number-addition/1").put("codec","friel-rune-number-decimal/1");
        return lock;
    }
    public record Source(String rune,String entryClass,ArrayNode inputOrder,ArrayNode sourceMap) { }
    public Source emit(JsonNode definition,int revision) {
        JsonNode step=definition;String compact=step.path("id").asText().replace("-","");
        String namespace="friel.local.f_"+compact+".r_"+revision,name="F_"+compact;
        StringBuilder text=new StringBuilder("namespace "+namespace+"\nversion \"1\"\n\nfunc "+name+":\n");ArrayNode order=J.createArrayNode(),map=J.createArrayNode();
        if(!step.path("rune").path("inputs").isEmpty()) {
            text.append("    inputs:\n");
            for(JsonNode input:step.path("rune").path("inputs")) {String id=input.path("id").asText();order.add(id);text.append("        i_").append(id.replace("-","")).append(" number (1..1)\n");}
        }
        text.append("    output:\n        result number (1..1)\n    set result:\n        ");
        append(step.path("rune").path("set").path("expression"),text,map);
        text.append("\n");
        return new Source(text.toString(),namespace+".functions."+name,order,map);
    }
    private void append(JsonNode e,StringBuilder text,ArrayNode map) {
        ObjectNode m=map.addObject().put("nodeId",e.path("nodeId").asText()).put("startOffset",text.length());
        switch(e.path("kind").asText()) {
            case "reference"->text.append("i_").append(e.path("inputId").asText().replace("-",""));
            case "number"->{String literal=new java.math.BigDecimal(e.path("value").asText().strip()).toPlainString();text.append(literal);if(!literal.contains("."))text.append(".0");}
            case "add"->{text.append("(");append(e.path("left"),text,map);text.append(" + ");append(e.path("right"),text,map);text.append(")");}
            default->throw new IllegalArgumentException("An unfinished or unsupported expression cannot execute");
        }
        m.put("endOffset",text.length());
    }
    public ObjectNode execute(ObjectNode executable,ObjectNode inputs,Path artifacts) throws Exception {
        if(!executable.path("dependencyLock").equals(lock()))throw new IllegalArgumentException("PIN-001: The exact saved native implementation is unavailable");
        Files.createDirectories(artifacts);Source source=emit(executable.path("step"),executable.path("revision").asInt());
        Files.writeString(artifacts.resolve("function.rosetta"),source.rune());
        Files.writeString(artifacts.resolve("source-map.json"),J.writeValueAsString(source.sourceMap()));
        ObjectNode request=J.createObjectNode().put("entryClass",source.entryClass());request.set("inputOrder",source.inputOrder());request.set("inputs",inputs);
        Files.writeString(artifacts.resolve("request.json"),J.writeValueAsString(request));
        Files.writeString(artifacts.resolve("lock.json"),J.writeValueAsString(executable.path("dependencyLock")));
        Process process=new ProcessBuilder("python3",repository.resolve("p0-evidence/src/test/compiler/native_rune_run.py").toString(),repository.toString(),artifacts.toString()).redirectErrorStream(true).redirectOutput(artifacts.resolve("adapter.log").toFile()).start();
        if(!process.waitFor(210,TimeUnit.SECONDS)){process.destroyForcibly();throw new IllegalStateException("The isolated native run timed out; its container guard remains responsible for cleanup");}
        if(!Files.isRegularFile(artifacts.resolve("result.json")))throw new IllegalStateException("The isolated native runner did not return evidence");
        ObjectNode result=(ObjectNode)J.readTree(artifacts.resolve("result.json").toFile());
        result.put("runeSourceHash",hash(source.rune().getBytes(StandardCharsets.UTF_8)));result.set("sourceMap",source.sourceMap());return result;
    }
    public static String hash(byte[] bytes){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}catch(Exception e){throw new IllegalStateException(e);}}
}
