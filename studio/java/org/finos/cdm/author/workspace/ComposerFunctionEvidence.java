package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Bounded read-only facts about the latest exact Rune attempt. Never approves or assigns status colours. */
public final class ComposerFunctionEvidence {
 private static final Map<String,String> STORES=Map.of("native-number-addition/1","native-functions","native-scalars/2","native-scalar-functions","native-structures/3","native-structured-functions","native-collections/4","native-collection-functions","native-local/5","native-local-functions","native-general/6","native-general-functions","native-connected/7","native-connected-functions","native-connected/9","native-value-functions");
 private final Path storage;
 public ComposerFunctionEvidence(Path storage)throws Exception {Path selected=storage.toAbsolutePath().normalize();if(Files.isSymbolicLink(selected))throw failure("PATH-001","The workspace cannot be a symbolic link.");this.storage=selected.toRealPath();safe(this.storage);}
 private record Selected(ObjectNode run,Path comparisons,String source){}
 private static Instant time(JsonNode record){try{return Instant.parse(record.path("createdAt").asText());}catch(Exception invalid){throw failure("EVIDENCE-001","A recorded evidence time could not be verified.");}}
 private static String identity(JsonNode record,String field){String id=record.path(field).asText();uuid(id);return id;}
 private static boolean later(JsonNode left,JsonNode right,String key){int order=time(left).compareTo(time(right));return order>0||order==0&&left.path(key).asText().compareTo(right.path(key).asText())>0;}
 private static List<Path> records(Path directory)throws Exception {
  safe(directory);if(!Files.exists(directory,LinkOption.NOFOLLOW_LINKS))return List.of();if(!Files.isDirectory(directory,LinkOption.NOFOLLOW_LINKS))throw failure("PATH-001","The evidence directory is unavailable.");
  try(var files=Files.list(directory)){List<Path> paths=files.filter(p->p.getFileName().toString().endsWith(".json")).limit(513).toList();if(paths.size()>512)throw failure("LIMIT-001","The evidence directory exceeds its bounded inspection limit.");for(Path path:paths){String name=path.getFileName().toString();if(!name.matches("[a-f0-9-]{36}\\.json"))throw failure("IDENTITY-001","A saved evidence identity is invalid.");uuid(name.substring(0,36));safe(path);}return paths;}
 }
 private static boolean exact(JsonNode run,JsonNode reference){
  if(run.has("reference")&&!run.path("reference").equals(reference))return false;
  if(run.has("reference")&&!run.has("definition"))return true;
  JsonNode d=run.path("definition");return d.path("id").equals(reference.path("functionId"))&&d.path("revision").equals(reference.path("revision"))&&d.path("contentHash").equals(reference.path("contentHash"))&&run.path("dependencyLock").equals(reference.path("dependencyLock"));
 }
 private static void runIdentity(ObjectNode run,Path file){String id=identity(run,"runId");if(!file.getFileName().toString().equals(id+".json"))throw failure("IDENTITY-001","The recorded attempt has a different identity.");time(run);if(!run.path("outcome").isObject()||run.path("outcome").path("status").asText().isBlank())throw failure("EVIDENCE-001","A saved attempt has no recorded outcome.");}
 private static ObjectNode comparison(JsonNode candidate,ObjectNode run,JsonNode reference,boolean embedded)throws Exception {
  if(!candidate.isObject())throw failure("EVIDENCE-001","A recorded comparison is unavailable.");
  String runId=identity(candidate,"runId");if(!runId.equals(run.path("runId").asText()))throw failure("PIN-001","The comparison belongs to another attempt.");
  if(candidate.has("reference")&&!candidate.path("reference").equals(reference))throw failure("PIN-001","The comparison belongs to another function version.");
  if(candidate.has("runHash")&&!candidate.path("runHash").equals(run.path("contentHash")))throw failure("PIN-001","The comparison belongs to different recorded evidence.");
  if(candidate.has("recordHash")&&!candidate.path("recordHash").equals(run.path("contentHash")))throw failure("PIN-001","The comparison's record hash differs.");
  if(!embedded&&!candidate.has("reference")&&!candidate.has("runHash"))throw failure("PIN-001","The comparison has no exact version/evidence binding.");
  if(candidate.has("definition")&&!exact(candidate,reference))throw failure("PIN-001","The comparison's selected version differs.");
  identity(candidate,"id");time(candidate);return (ObjectNode)candidate;
 }
 private static ObjectNode projectComparison(JsonNode raw){ObjectNode out=object();for(String key:List.of("id","runId","runHash","reference","createdAt","supplied","passed","status","considered","suggestedBy","proposalId"))if(raw.has(key))out.set(key,raw.path(key).deepCopy());return out;}
 private static ObjectNode projectRun(ObjectNode raw,JsonNode reference,String source){ObjectNode out=object().put("recordHash",raw.path("contentHash").asText()).put("evidenceSource",source);for(String key:List.of("runId","createdAt","definition","definitionHash","savedRevision","draftRevision"))if(raw.has(key))out.set(key,raw.path(key).deepCopy());out.set("reference",reference.deepCopy());ObjectNode outcome=out.putObject("outcome");for(String key:List.of("status","phase","code","message"))if(raw.path("outcome").has(key))outcome.set(key,raw.path("outcome").path(key).deepCopy());return out;}
 public ObjectNode inspect(JsonNode reference){
  ObjectNode out=object();
  try {
   closed(reference,"kind","functionId","featureProfile","revision","contentHash","dependencyLock");if(!reference.path("kind").asText().equals("definition")||!reference.path("revision").isInt()||reference.path("revision").asInt()<1||!reference.path("contentHash").asText().matches("[a-f0-9]{64}")||!reference.path("dependencyLock").isObject())throw failure("REF-001","Choose an exact saved function version.");
   String id=uuid(reference.path("functionId").asText()),store=STORES.get(reference.path("featureProfile").asText());if(store==null)throw failure("PROFILE-001","This function profile cannot be inspected.");out.set("reference",reference.deepCopy());
   Path saved=storage.resolve("saved-function-tests").resolve(id).resolve(Integer.toString(reference.path("revision").asInt())),nativeArea=storage.resolve(store).resolve(id);Selected latest=null;
   for(Path area:List.of(saved,nativeArea))for(Path path:records(area.resolve("runs"))){ObjectNode run=read(path);runIdentity(run,path);if(!exact(run,reference))continue;if(run.has("dependencyLock")&&!run.path("dependencyLock").equals(reference.path("dependencyLock")))throw failure("PIN-001","The exact attempt's implementation differs.");if(run.has("savedRevision")&&run.path("savedRevision").asInt()!=reference.path("revision").asInt())throw failure("PIN-001","The saved test revision differs.");if(latest==null||later(run,latest.run(),"runId"))latest=new Selected(run,area.resolve("comparisons"),area.equals(saved)?"saved-function-test":"native-function-test");}
   if(latest==null){for(Path comparisons:List.of(saved.resolve("comparisons"),nativeArea.resolve("comparisons")))for(Path path:records(comparisons)){ObjectNode c=read(path);String cid=identity(c,"id");if(!path.getFileName().toString().equals(cid+".json"))throw failure("IDENTITY-001","The comparison identity differs.");identity(c,"runId");time(c);}out.put("unavailable",false);return out;}
   ObjectNode run=latest.run(),chosen=null;JsonNode initial=run.path("comparison");if(!initial.isMissingNode()&&!initial.isNull())chosen=comparison(initial,run,reference,true);
   // Comparisons are scoped to the selected store and exact latest run; another store can reuse a UUID without rebinding evidence.
   for(Path comparisonArea:List.of(saved.resolve("comparisons"),nativeArea.resolve("comparisons")))for(Path path:records(comparisonArea)){ObjectNode c=read(path);String cid=identity(c,"id");if(!path.getFileName().toString().equals(cid+".json"))throw failure("IDENTITY-001","The comparison identity differs.");identity(c,"runId");time(c);if(!comparisonArea.equals(latest.comparisons())||!c.path("runId").equals(run.path("runId")))continue;c=comparison(c,run,reference,false);if(chosen==null||later(c,chosen,"id"))chosen=c;}
   out.set("latestTest",projectRun(run,reference,latest.source()));if(chosen!=null)out.set("comparison",projectComparison(chosen));out.put("unavailable",false);return out;
  }catch(Exception unavailable){out.remove("latestTest");out.remove("comparison");out.put("unavailable",true).put("message","Current function evidence could not be verified. Earlier saved work and approvals are preserved.");return out;}
 }
}
