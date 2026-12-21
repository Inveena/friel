package org.finos.cdm.author.workspace;
import com.fasterxml.jackson.databind.JsonNode;import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.file.*;import java.net.*;import java.lang.reflect.*;import java.util.*;
import org.finos.cdm.author.function.NativeRuneExecution;import org.finos.cdm.author.function.RuneFunctions;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
/** Exact former runtime for historic workflow locks. No pin substitution or approval migration. */
final class PreviousWorkflowRuntime implements AutoCloseable {
 private static final String MANIFEST="3b0631a62408294d48777a70810275786447e9286e2c565da8945b502bbd5f72";
 private static final String REVIEW_150_MANIFEST="7e955fc08e5a76494af5d747afd115cecf3fd9b7f64c8d5ca47ef4343b465548";
 private static final String REVIEW_150_WORKFLOW="427f0556f52c8aa51c4c3f5268fa2516c4c6aaf2287c1de6728acfdd24e73b93";
 // Select the original reader by its immutable native dispatch pins. The reader
 // still verifies the complete stored lock, including all class and source hashes.
 private static final String MANIFEST_282="7f3d5594065154922b8fa475babcd86ed1df30f7e2ee5ff397cbbb2f98a389e6";
 static boolean accepts282(JsonNode d){
  JsonNode pins=d.at("/profileLock/legacyDependencyLock/implementationHashes");
  String path="p0-evidence/src/main/java/org/finos/cdm/author/function/";
  return "5696282abbd0a1e9a7815e200129ae91067b9ce27068ea3b0020e29105a99c64".equals(pins.path(path+"NativeFunctionRevisions.java").asText())
      && "e35d380bedbc5c4286470b7361a9c3219b52466aa0253d06e442e6d43c6b841c".equals(pins.path(path+"RuneFunctionWorkspace.java").asText());
 }
 static boolean retained(JsonNode d){return acceptsClassic(d)||accepts282(d);}
 static boolean acceptsClassic(JsonNode d){
  JsonNode lock=d.path("profileLock");
  return FrameworkWorkflowService.PROFILE.equals(lock.path("profile").asText())&&REVIEW_150_WORKFLOW.equals(lock.path("sourceHash").asText());
 }
 private static final String REVISIONS="9ba683d9bd758d267d8b055509727f36b59bd74d3ac174e78d2c0912af90d67c";
 private final ChildLoader loader;private final Object api;private final Class<?> apiType;
 static boolean accepts(JsonNode d){return d.path("profileLock").path("legacyDependencyLock").path("implementationHashes").path("p0-evidence/src/main/java/org/finos/cdm/author/function/NativeFunctionRevisions.java").asText().equals(REVISIONS);}
 private static boolean hasGeneral(JsonNode d){if(d.path("featureProfile").asText().equals("native-general/6"))return true;for(JsonNode child:d)if(child.isContainerNode()&&hasGeneral(child))return true;return false;}
 private static final class ChildLoader extends URLClassLoader {
  ChildLoader(URL url){super(new URL[]{url},PreviousWorkflowRuntime.class.getClassLoader());}
  @Override protected synchronized Class<?> loadClass(String name,boolean resolve)throws ClassNotFoundException {if(!name.startsWith("org.finos.cdm.author."))return super.loadClass(name,resolve);Class<?> c=findLoadedClass(name);if(c==null)c=findClass(name);if(resolve)resolveClass(c);return c;}
  @Override public URL getResource(String name){if(name.startsWith("org/finos/cdm/author/")){URL own=findResource(name);if(own!=null)return own;}return super.getResource(name);}
 }
 PreviousWorkflowRuntime(Path storage,Path repository)throws Exception {this(storage,repository,false);}
 PreviousWorkflowRuntime(Path storage,Path repository,boolean classic)throws Exception {
  this(storage,repository,classic?"review150":"review141",classic?REVIEW_150_MANIFEST:MANIFEST,classic);
 }
 static PreviousWorkflowRuntime build282(Path storage,Path repository)throws Exception {
  return new PreviousWorkflowRuntime(storage,repository,"review282",MANIFEST_282,true);
 }
 private PreviousWorkflowRuntime(Path storage,Path repository,String version,String pin,boolean classic)throws Exception {
  Path release=repository.toAbsolutePath().normalize().getParent().resolve("compatibility").resolve(version),manifest=release.resolve("manifest.json");
  if(!Files.isRegularFile(manifest)||!NativeRuneExecution.hash(Files.readAllBytes(manifest)).equals(pin))throw failure("PIN-001","The exact historic workflow runtime is unavailable.");
  JsonNode files=JSON.readTree(manifest.toFile()).path("files");for(var it=files.fields();it.hasNext();){var entry=it.next();if(classic&&!entry.getKey().startsWith("application/")&&!entry.getKey().startsWith("classes/")&&!entry.getKey().startsWith("lib/"))continue;Path p=release.resolve(entry.getKey()).normalize();if(!p.startsWith(release)||Files.isSymbolicLink(p)||!Files.isRegularFile(p)||!NativeRuneExecution.hash(Files.readAllBytes(p)).equals(entry.getValue().asText()))throw failure("PIN-001","Historic runtime integrity differs.");}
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
