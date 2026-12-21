package org.finos.cdm.author.function;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.math.BigDecimal;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Rune source and derived native validation carriers, using the certified isolated toolchain. */
public final class CollectionRuneExecution {
    public static final String PROFILE_HASH="176372b720c92e3af35bb54b4fc77465608e16197e22c3c970bd0a343aec0f35";
    private static final ObjectMapper J=new ObjectMapper();
    private final Path repository;
    public CollectionRuneExecution(Path repository){this.repository=repository.toAbsolutePath().normalize();}
    public ObjectNode lock()throws Exception {
        if(!NativeRuneExecution.hash(Files.readAllBytes(repository.resolve("p0-evidence/authoring/RuneFunctionProfile-v4.json"))).equals(PROFILE_HASH))throw new IllegalArgumentException("PIN-001: Scalar Rune profile differs from its pin");
        ObjectNode lock=J.createObjectNode().put("profile","native-collections/4").put("profileHash",PROFILE_HASH).put("runeVersion","10.10.0").put("emitter","friel-rune-collections/4").put("codec","friel-rune-collections-exact/4");ObjectNode hashes=lock.putObject("implementationHashes");
        for(String rel:List.of("p0-evidence/src/test/compiler/native_collection_run.py","p0-evidence/src/test/compiler/RuneCompile.java","p0-evidence/src/main/java/org/finos/cdm/author/compiler/GeneratedJavaSourceMap.java","p0-evidence/src/main/java/org/finos/cdm/author/function/CollectionRuneInvocation.java","p0-evidence/src/main/java/org/finos/cdm/author/function/CollectionRuneExecution.java","p0-evidence/src/main/java/org/finos/cdm/author/function/CollectionDefinitions.java","p0-evidence/src/main/java/org/finos/cdm/author/function/CollectionFunctions.java","p0-evidence/src/main/java/org/finos/cdm/author/function/RuneFunctions.java","p0-evidence/src/main/java/org/finos/cdm/author/function/NativeRuneExecution.java","p0-evidence/src/test/compiler/isolated_proof.py","p0-evidence/src/test/compiler/container_guard.py","p0-evidence/src/test/compiler/compiled_cache.py"))hashes.put(rel,NativeRuneExecution.hash(Files.readAllBytes(repository.resolve(rel))));
        return lock;
    }
    public record Source(String rune,String entryClass,ArrayNode sourceMap) { }
    public Source emit(JsonNode step,int revision) {
        var analysis=CollectionDefinitions.analyse(step);if(!analysis.findings().isEmpty())throw new IllegalArgumentException("Unfinished scalar function cannot compile");
        String compact=step.path("id").asText().replace("-",""),ns="friel.local.f_"+compact+".r_"+revision,name="F_"+compact;JsonNode r=step.path("rune");
        StringBuilder text=new StringBuilder("namespace "+ns+"\nversion \"1\"\n\n");ArrayNode map=J.createArrayNode();
        for(JsonNode d:ordered(r.path("localTypes"))){String type=typeName(d.path("id").asText());text.append(d.path("kind").asText().equals("enum")?"enum ":"type ").append(type).append(":\n");if(d.path("kind").asText().equals("enum")){for(JsonNode member:d.path("members"))text.append("    ").append(symbol("M",member.path("id"))).append("\n");}else{for(JsonNode field:d.path("fields"))text.append("    ").append(symbol("v",field.path("id"))).append(" ").append(declaration(field)).append("\n");checks(d.path("conditions"),"condition",text,map);}text.append("\n");}
        if(!r.path("inputs").isEmpty()){text.append("type InputValues:\n");for(JsonNode p:r.path("inputs"))text.append("    ").append(symbol("v",p.path("id"))).append(" ").append(declaration(p)).append("\n");text.append("\n");}
        text.append("type OutputValue:\n    ").append(symbol("v",r.path("output").path("id"))).append(" ").append(declaration(r.path("output"))).append("\n\nfunc ").append(name).append(":\n");
        if(!r.path("inputs").isEmpty()){text.append("    inputs:\n");for(JsonNode p:r.path("inputs"))text.append("        ").append(symbol("i",p.path("id"))).append(" ").append(declaration(p)).append("\n");}
        text.append("    output:\n        result ").append(declaration(r.path("output"))).append("\n");
        for(JsonNode a:r.path("aliases")){text.append("    alias ").append(symbol("a",a.path("id"))).append(":\n        ");append(a.path("expression"),text,map);text.append("\n");}
        checks(r.path("conditions"),"condition",text,map);
        text.append("    set result:\n        ");append(r.path("set").path("expression"),text,map);text.append("\n");
        for(JsonNode add:r.path("additions")){text.append("    add result:\n        ");append(add.path("expression"),text,map);text.append("\n");}
        checks(r.path("postconditions"),"post-condition",text,map);
        return new Source(text.toString(),ns+".functions."+name,map);
    }
    static String typeName(String type){return CollectionDefinitions.TYPES.contains(type)?type:"T_"+type.replace("-","");}
    private static List<JsonNode> ordered(JsonNode locals){List<JsonNode> out=new ArrayList<>();Set<String> done=new HashSet<>();for(JsonNode d:locals)order(d,locals,done,out);return out;}
    private static void order(JsonNode d,JsonNode locals,Set<String> done,List<JsonNode> out){if(!done.add(d.path("id").asText()))return;for(JsonNode f:d.path("fields")){JsonNode dependency=CollectionDefinitions.declaration(locals,f.path("type").asText());if(dependency!=null)order(dependency,locals,done,out);}out.add(d);}
    private static String symbol(String prefix,JsonNode id){return prefix+"_"+id.asText().replace("-","");}
    private static String quote(String s){try{return J.writeValueAsString(s);}catch(Exception e){throw new IllegalArgumentException(e);}}
    static String declaration(JsonNode p){String type=p.path("type").asText();Map<String,String> args=new TreeMap<>();JsonNode c=p.path("constraints");c.fieldNames().forEachRemaining(k->args.put(k,k.equals("pattern")?quote(c.path(k).asText()):new BigDecimal(c.path(k).asText()).toPlainString()));if(type.equals("int")){args.putIfAbsent("digits","9");args.putIfAbsent("min","-999999999");args.putIfAbsent("max","999999999");}StringJoiner joined=new StringJoiner(", ");args.forEach((k,v)->joined.add(k+": "+v));return typeName(type)+(args.isEmpty()?"":"("+joined+")")+" ("+p.path("min").asInt()+".."+p.path("max").asText()+")";}
    private void checks(JsonNode checks,String kind,StringBuilder s,ArrayNode map){for(JsonNode c:checks){s.append("    ").append(kind).append(" C_").append(c.path("id").asText().replace("-","")).append(":\n        ");append(c.path("expression"),s,map);s.append("\n");}}
    private void append(JsonNode e,StringBuilder s,ArrayNode map){ObjectNode m=map.addObject().put("nodeId",e.path("nodeId").asText()).put("startOffset",s.length());String k=e.path("kind").asText();
        Map<String,String> op=Map.ofEntries(Map.entry("add","+"),Map.entry("subtract","-"),Map.entry("multiply","*"),Map.entry("divide","/"),Map.entry("concat","+"),Map.entry("eq","="),Map.entry("ne","<>"),Map.entry("lt","<"),Map.entry("le","<="),Map.entry("gt",">"),Map.entry("ge",">="),Map.entry("and","and"),Map.entry("or","or"));
        if(op.containsKey(k)){s.append("(");append(e.path("left"),s,map);s.append(" ").append(op.get(k)).append(" ");append(e.path("right"),s,map);s.append(")");}
        else switch(k){
            case "field"->{if(e.path("value").path("kind").asText().equals("self"))s.append(symbol("v",e.path("fieldId")));else{s.append("(");append(e.path("value"),s,map);s.append(" -> ").append(symbol("v",e.path("fieldId"))).append(")");}}
            case "item"->s.append(symbol("item",e.path("itemId")));
            case "count","sum","onlyElement"->{s.append("(");append(e.path("value"),s,map);s.append(" then ").append(k.equals("onlyElement")?"only-element":k).append(")");}
            case "filter","extract"->{s.append("(");append(e.path("source"),s,map);s.append(" then ").append(k).append(" ").append(symbol("item",e.path("itemId"))).append(" [ ");append(e.path(k.equals("filter")?"predicate":"expression"),s,map);s.append(" ])");}
            case "member"->s.append(typeName(e.path("enumId").asText())).append(" -> ").append(symbol("M",e.path("memberId")));
            case "construct"->{s.append(typeName(e.path("typeId").asText())).append(" { ");boolean first=true;for(JsonNode field:e.path("fields")){if(!first)s.append(", ");first=false;s.append(symbol("v",field.path("fieldId"))).append(": ");append(field.path("expression"),s,map);}s.append(" }");}
            case "reference"->s.append(symbol("i",e.path("inputId")));
            case "alias"->s.append(symbol("a",e.path("aliasId")));
            case "result"->s.append("result");
            case "number"->{String v=new BigDecimal(e.path("value").asText().strip()).toPlainString();s.append(v);if(!v.contains("."))s.append(".0");}
            case "int"->s.append(e.path("value").asText());
            case "boolean"->s.append(e.path("value").asBoolean()?"True":"False");
            case "string"->s.append(quote(e.path("value").asText()));
            case "empty"->s.append("empty");
            case "not"->{s.append("(");append(e.path("value"),s,map);s.append(" = False)");}
            case "exists","absent"->{s.append("(");append(e.path("value"),s,map);s.append(k.equals("exists")?" exists)":" is absent)");}
            case "if"->{s.append("(");for(JsonNode rule:e.path("rules")){s.append("if ");append(rule.path("when"),s,map);s.append(" then ");append(rule.path("then"),s,map);s.append(" else ");}append(e.path("otherwise"),s,map);s.append(")");}
            default->throw new IllegalArgumentException("Unsupported scalar expression");
        }m.put("endOffset",s.length());
    }
    public ObjectNode execute(ObjectNode executable,ObjectNode inputs,Path artifacts)throws Exception {
        if(!executable.path("dependencyLock").equals(lock()))throw new IllegalArgumentException("PIN-001: The exact saved scalar implementation is unavailable");
        Files.createDirectories(artifacts);JsonNode step=executable.path("step"),r=step.path("rune");Source source=emit(step,executable.path("revision").asInt());Files.writeString(artifacts.resolve("function.rosetta"),source.rune());Files.writeString(artifacts.resolve("source-map.json"),source.sourceMap().toString());
        ObjectNode request=J.createObjectNode().put("entryClass",source.entryClass());request.set("ports",r.path("inputs"));request.set("output",r.path("output"));request.set("inputs",inputs);request.set("localTypes",r.path("localTypes"));ArrayNode checks=request.putArray("checks");for(String phase:List.of("conditions","postconditions"))for(JsonNode c:r.path(phase))checks.addObject().put("id",c.path("id").asText()).put("name",c.path("name").asText()).put("phase",phase);
        Files.writeString(artifacts.resolve("request.json"),request.toString());Files.writeString(artifacts.resolve("lock.json"),executable.path("dependencyLock").toString());
        Process p=new ProcessBuilder("python3",repository.resolve("p0-evidence/src/test/compiler/native_collection_run.py").toString(),repository.toString(),artifacts.toString()).redirectErrorStream(true).redirectOutput(artifacts.resolve("adapter.log").toFile()).start();
        if(!p.waitFor(210,TimeUnit.SECONDS)){p.destroyForcibly();throw new IllegalStateException("The isolated scalar run timed out; the container guard retains cleanup responsibility");}
        if(!Files.isRegularFile(artifacts.resolve("result.json")))throw new IllegalStateException("The isolated native runner did not return evidence");
        ObjectNode result=(ObjectNode)J.readTree(artifacts.resolve("result.json").toFile());result.put("runeSourceHash",NativeRuneExecution.hash(source.rune().getBytes(StandardCharsets.UTF_8)));result.set("sourceMap",source.sourceMap());return result;
    }
}
