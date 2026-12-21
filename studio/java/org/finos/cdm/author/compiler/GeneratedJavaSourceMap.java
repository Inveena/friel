package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.sun.source.tree.*;
import com.sun.source.util.*;
import javax.tools.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;

/** Companion proof evidence from unmodified Java syntax; calls are not resolved targets. */
public final class GeneratedJavaSourceMap {
    private static final ObjectMapper J=new ObjectMapper();
    private GeneratedJavaSourceMap() { }

    public static ObjectNode enrich(Path generated,Path rosetta,Path mappings) throws Exception {
        Path root=generated.toRealPath();
        byte[] mappingBytes=Files.readAllBytes(mappings),rosettaBytes=Files.readAllBytes(rosetta);
        JsonNode original=J.readTree(mappingBytes);
        if(!original.isArray())throw new IllegalArgumentException("MAP-001: Mapping array required");
        ObjectNode index=J.createObjectNode();
        try(var files=Files.walk(root)) {
            for(Path file:files.filter(p->p.toString().endsWith(".java")).sorted().toList()) {
                if(Files.isSymbolicLink(file)||!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)||!file.toRealPath().startsWith(root))
                    throw new IllegalArgumentException("MAP-001: Unsafe generated source");
                index.set(root.relativize(file).toString().replace('\\','/'),parse(file));
            }
        }
        ObjectNode evidence=J.createObjectNode().put("version","friel-generated-java-map/0.1")
            .put("mappingSha256",hash(mappingBytes)).put("rosettaSha256",hash(rosettaBytes))
            .put("invocationMeaning","syntactic; runtime targets are not resolved");
        ArrayNode enriched=evidence.putArray("mappings");
        List<String> lines=new String(rosettaBytes,java.nio.charset.StandardCharsets.UTF_8).lines().toList();
        for(JsonNode m:original) {
            if(!m.isObject())throw new IllegalArgumentException("MAP-001: Mapping object required");
            String path=m.path("javaPath").asText(),function=m.path("function").asText();
            Path relative=Path.of(path);
            if(path.isBlank()||relative.isAbsolute()||!relative.normalize().equals(relative)||path.contains("\\")||relative.startsWith(".."))
                throw new IllegalArgumentException("MAP-001: Unsafe mapped Java path");
            JsonNode target=index.get(path);
            int start=m.path("rosettaStartLine").asInt(),end=m.path("rosettaEndLine").asInt();
            if(function.isBlank()||start<1||end<start||end>lines.size()||!lines.get(start-1).equals("func "+function+":"))
                throw new IllegalArgumentException("MAP-001: Rosetta function span mismatch");
            if(target==null||!target.path("topLevelClasses").has(function)||!path.equals(target.path("package").asText().replace('.','/')+"/"+function+".java"))
                throw new IllegalArgumentException("MAP-001: Missing generated function "+path);
            ObjectNode row=(ObjectNode)m.deepCopy();row.put("javaSha256",target.path("sha256").asText());
            ArrayNode methods=row.putArray("javaMethods");boolean evaluate=false,implementation=false;
            for(JsonNode method:target.path("methods")) {
                if(!method.path("owner").asText().equals(function)&&!method.path("owner").asText().startsWith(function+"."))continue;
                methods.add(method.deepCopy());evaluate|=method.path("name").asText().equals("evaluate")&&method.path("hasBody").asBoolean();
                implementation|=method.path("name").asText().equals("doEvaluate")&&method.path("hasBody").asBoolean();
            }
            if(!evaluate||!implementation)throw new IllegalArgumentException("MAP-001: Incomplete generated function methods "+path);
            enriched.add(row);
        }
        evidence.set("generatedFiles",index);return evidence;
    }

    private static ObjectNode parse(Path file) throws Exception {
        byte[] bytes=Files.readAllBytes(file);String text=new String(bytes,java.nio.charset.StandardCharsets.UTF_8);
        JavaCompiler compiler=ToolProvider.getSystemJavaCompiler();
        if(compiler==null)throw new IllegalStateException("MAP-001: Pinned JDK parser unavailable");
        DiagnosticCollector<JavaFileObject> diagnostics=new DiagnosticCollector<>();
        JavaFileObject source=new SimpleJavaFileObject(java.net.URI.create("string:///Evidence.java"),JavaFileObject.Kind.SOURCE) {
            @Override public CharSequence getCharContent(boolean ignoreEncodingErrors){return text;}
        };
        try(StandardJavaFileManager manager=compiler.getStandardFileManager(diagnostics,Locale.ROOT,java.nio.charset.StandardCharsets.UTF_8)) {
            JavacTask task=(JavacTask)compiler.getTask(null,manager,diagnostics,List.of("-proc:none"),null,List.of(source));
            CompilationUnitTree unit=task.parse().iterator().next();
            if(diagnostics.getDiagnostics().stream().anyMatch(d->d.getKind()==Diagnostic.Kind.ERROR))
                throw new IllegalArgumentException("MAP-001: Malformed generated Java "+file.getFileName());
            SourcePositions positions=Trees.instance(task).getSourcePositions();
            ObjectNode result=J.createObjectNode().put("sha256",hash(bytes)).put("byteLength",bytes.length)
                .put("package",unit.getPackageName()==null?"":unit.getPackageName().toString());
            ObjectNode top=result.putObject("topLevelClasses");ArrayNode methods=result.putArray("methods");
            new TreePathScanner<Void,Void>() {
                final Deque<String> owners=new ArrayDeque<>();ObjectNode active=null;
                ObjectNode span(Tree tree) {
                    long first=positions.getStartPosition(unit,tree),last=positions.getEndPosition(unit,tree);
                    if(first<0||last<=first)throw new IllegalArgumentException("MAP-001: Unavailable Java span");
                    return J.createObjectNode().put("startLine",unit.getLineMap().getLineNumber(first))
                        .put("startColumn",unit.getLineMap().getColumnNumber(first))
                        .put("endLine",unit.getLineMap().getLineNumber(last-1)).put("endColumn",unit.getLineMap().getColumnNumber(last-1))
                        .put("startOffset",first).put("endOffsetExclusive",last);
                }
                @Override public Void visitClass(ClassTree tree,Void unused) {
                    String name=tree.getSimpleName().toString();if(owners.isEmpty())top.set(name,span(tree));
                    owners.addLast(name);ObjectNode previous=active;active=null;
                    super.visitClass(tree,unused);active=previous;owners.removeLast();return null;
                }
                @Override public Void visitMethod(MethodTree tree,Void unused) {
                    ObjectNode previous=active;active=span(tree).put("owner",String.join(".",owners))
                        .put("name",tree.getName().toString()).put("hasBody",tree.getBody()!=null);
                    ArrayNode parameters=active.putArray("parameterTypes");for(VariableTree p:tree.getParameters())parameters.add(p.getType().toString());
                    active.putArray("invocations");methods.add(active);super.visitMethod(tree,unused);active=previous;return null;
                }
                @Override public Void visitMethodInvocation(MethodInvocationTree tree,Void unused) {
                    if(active!=null)((ArrayNode)active.get("invocations")).add(span(tree).put("selector",tree.getMethodSelect().toString()));
                    return super.visitMethodInvocation(tree,unused);
                }
            }.scan(unit,null);
            return result;
        }
    }
    private static String hash(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }
}
