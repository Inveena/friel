package org.finos.cdm.author.workspace;
import com.fasterxml.jackson.databind.JsonNode;import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.file.*;import java.net.*;import java.lang.reflect.*;import java.util.*;
import org.finos.cdm.author.function.NativeRuneExecution;import org.finos.cdm.author.function.RuneFunctions;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
/** Exact former runtime for historic workflow locks. No pin substitution or approval migration. */
final class LegacyWorkflowRuntime implements AutoCloseable {
 private static final String MANIFEST="4e864a891b2caf4337cb65586a4ed6c7195447ccdb5bf0bfa04db67c2d404201";
 private static final String REVISIONS="66e26c5520e92f5926d97b80b7d5ca151fcc0745183c13e52f616c4c79ae4ba5";
 private final ChildLoader loader;private final Object api;private final Class<?> apiType;
 static boolean accepts(JsonNode d){return d.path("profileLock").path("legacyDependencyLock").path("implementationHashes").path("p0-evidence/src/main/java/org/finos/cdm/author/function/NativeFunctionRevisions.java").asText().equals(REVISIONS)&&!hasGeneral(d);}
 private static boolean hasGeneral(JsonNode d){if(d.path("featureProfile").asText().equals("native-general/6"))return true;for(JsonNode child:d)if(child.isContainerNode()&&hasGeneral(child))return true;return false;}
 private static final class ChildLoader extends URLClassLoader {
  ChildLoader(URL url){super(new URL[]{url},LegacyWorkflowRuntime.class.getClassLoader());}
  @Override protected synchronized Class<?> loadClass(String name,boolean resolve)throws ClassNotFoundException {if(!name.startsWith("org.finos.cdm.author."))return super.loadClass(name,resolve);Class<?> c=findLoadedClass(name);if(c==null)c=findClass(name);if(resolve)resolveClass(c);return c;}
  @Override public URL getResource(String name){if(name.startsWith("org/finos/cdm/author/")){URL own=findResource(name);if(own!=null)return own;}return super.getResource(name);}
 }
 LegacyWorkflowRuntime(Path storage,Path repository)throws Exception {
  Path release=repository.toAbsolutePath().normalize().getParent().resolve("compatibility/review86"),manifest=release.resolve("manifest.json");
  if(!Files.isRegularFile(manifest)||!NativeRuneExecution.hash(Files.readAllBytes(manifest)).equals(MANIFEST))throw failure("PIN-001","The exact historic workflow runtime is unavailable.");
  JsonNode files=JSON.readTree(manifest.toFile()).path("files");for(var it=files.fields();it.hasNext();){var entry=it.next();Path p=release.resolve(entry.getKey()).normalize();if(!p.startsWith(release)||Files.isSymbolicLink(p)||!Files.isRegularFile(p)||!NativeRuneExecution.hash(Files.readAllBytes(p)).equals(entry.getValue().asText()))throw failure("PIN-001","Historic runtime integrity differs.");}
  loader=new ChildLoader(release.resolve("classes").toUri().toURL());Path repo=release.resolve("application");
  Class<?> f=loader.loadClass("org.finos.cdm.author.function.RuneFunctionWorkspace"),r=loader.loadClass("org.finos.cdm.author.function.NativeFunctionRevisions"),records=loader.loadClass("org.finos.cdm.author.persistence.NativeCompositionRecords");
  Object functions=f.getConstructor(Path.class,Path.class).newInstance(storage,repo),revisions=r.getConstructor(Path.class,Path.class,f).newInstance(storage,repo,functions),store=records.getConstructor(Path.class,Path.class).newInstance(storage,repo);
  apiType=loader.loadClass("org.finos.cdm.author.workspace.ComposerWorkflowApi");api=apiType.getConstructor(Path.class,Path.class,records,r).newInstance(storage,repo,store,revisions);
 }
 Object call(String method,Class<?>[] types,Object... arguments)throws Exception {try{return apiType.getMethod(method,types).invoke(api,arguments);}catch(InvocationTargetException error){Throwable e=error.getCause();if(e.getClass().getName().equals(RuneFunctions.Failure.class.getName())){Class<?> t=e.getClass();throw new RuneFunctions.Failure(t.getField("status").getInt(e),(String)t.getField("code").get(e),e.getMessage(),(String)t.getField("owner").get(e));}if(e instanceof Exception x)throw x;throw new IllegalStateException("The historic workflow runtime could not complete.",e);}}
 ObjectNode current(String id)throws Exception{return (ObjectNode)call("current",new Class<?>[]{String.class},id);}
 ObjectNode view(JsonNode definition,boolean saved)throws Exception{return (ObjectNode)call("viewDefinition",new Class<?>[]{JsonNode.class,boolean.class},definition,saved);}
 JsonNode handle(String method,String tail,JsonNode request)throws Exception{return (JsonNode)call("handle",new Class<?>[]{String.class,String.class,JsonNode.class},method,tail,request);}
 @Override public void close(){try{call("close",new Class<?>[]{});}catch(Exception ignored){}try{loader.close();}catch(Exception ignored){}}
}
