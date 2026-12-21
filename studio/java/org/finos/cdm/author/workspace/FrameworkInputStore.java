package org.finos.cdm.author.workspace;
import com.fasterxml.jackson.databind.JsonNode;import com.fasterxml.jackson.databind.node.*;import java.nio.file.*;import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
/** Append-only metadata keyed by an exact executable draft hash; never adds fields to pinned definitions. */
public final class FrameworkInputStore {
 private final Path root;public FrameworkInputStore(Path storage)throws Exception{root=storage.toRealPath().resolve("framework-input-contracts");}
 private Path file(JsonNode d){String hash=d.path("contentHash").asText();if(!hash.matches("[a-f0-9]{64}"))throw failure("FRAMEWORK-REF","Use the exact framework definition.");return root.resolve(uuid(d.path("workflowId").asText())).resolve(hash+".json");}
 public ObjectNode read(JsonNode d)throws Exception{Path p=file(d);safe(p);return Files.exists(p)?org.finos.cdm.author.persistence.NativeCompositionRecords.read(p):object().put("available",false).set("inputs",JSON.createArrayNode());}
 public void save(JsonNode d,JsonNode inputs,JsonNode examples)throws Exception{Path p=file(d);safe(p);ObjectNode value=object().put("schema","business-inputs/1").put("available",true).put("workflowId",d.path("workflowId").asText()).put("definitionHash",d.path("contentHash").asText());value.set("inputs",inputs.deepCopy());value.set("examples",examples.deepCopy());if(Files.exists(p)){ObjectNode prior=org.finos.cdm.author.persistence.NativeCompositionRecords.read(p);prior.remove("contentHash");ObjectNode expected=value.deepCopy();prior.remove("examples");expected.remove("examples");if(!prior.equals(expected))throw failure("FRAMEWORK-CONFLICT","The exact draft already has different business-input metadata.");return;}write(p,value,true);}
 public void saveExamples(JsonNode d,JsonNode proposal)throws Exception{Path p=file(d).resolveSibling(d.path("contentHash").asText()+"-examples.json");safe(p);if(Files.exists(p))return;write(p,(ObjectNode)proposal.deepCopy(),true);}
 public ObjectNode examples(JsonNode d)throws Exception{Path p=file(d).resolveSibling(d.path("contentHash").asText()+"-examples.json");safe(p);return Files.exists(p)?org.finos.cdm.author.persistence.NativeCompositionRecords.read(p):object().put("available",false);}
 public void savePlan(JsonNode d,JsonNode notes)throws Exception{Path p=file(d).resolveSibling(d.path("contentHash").asText()+"-plan.json");safe(p);if(!Files.exists(p)){ObjectNode compact=notes.deepCopy(),contexts=object();compact.remove("contentHash");for(JsonNode row:compact.path("components"))if(row.isObject()&&row.has("agreementContext")){ObjectNode n=(ObjectNode)row;JsonNode context=n.remove("agreementContext");String key=hash(context);contexts.set(key,context);n.put("agreementContextRef",key);}if(!contexts.isEmpty()){compact.put("planStorageVersion",2);compact.set("agreementContexts",contexts);}write(p,compact,true);}}
 public ObjectNode plan(JsonNode d)throws Exception{Path p=file(d).resolveSibling(d.path("contentHash").asText()+"-plan.json");safe(p);if(!Files.exists(p))return object();ObjectNode result=org.finos.cdm.author.persistence.NativeCompositionRecords.read(p);if(result.path("planStorageVersion").asInt()==2){JsonNode contexts=result.remove("agreementContexts");result.remove("planStorageVersion");for(JsonNode row:result.path("components"))if(row.has("agreementContextRef")){String key=row.path("agreementContextRef").asText();JsonNode context=contexts==null?null:contexts.get(key);if(context==null||!hash(context).equals(key))throw failure("FRAMEWORK-REF","The saved agreement context differs from its exact source.");((ObjectNode)row).remove("agreementContextRef");((ObjectNode)row).set("agreementContext",context.deepCopy());}}return result;}
 static String enforcementDigest(JsonNode plan){
  ObjectNode records=object();
  for(var fields=plan.path("components").fields();fields.hasNext();){
   var entry=fields.next();JsonNode note=entry.getValue();
   if(note.has("enforcement"))records.set(entry.getKey(),note.path("enforcement"));
  }
  return records.isEmpty()?"":hash(records);
 }
 public void copy(JsonNode before,JsonNode after)throws Exception{ObjectNode prior=read(before);if(prior.path("available").asBoolean())save(after,prior.path("inputs"),prior.path("examples"));ObjectNode plan=plan(before);
  if(!before.path("steps").equals(after.path("steps"))||!before.path("externalInputs").equals(after.path("externalInputs"))||
     !before.path("sequence").equals(after.path("sequence"))||!before.path("finalOutput").equals(after.path("finalOutput")))
   for(JsonNode note:plan.path("components"))if(note.isObject())((ObjectNode)note).remove("enforcement");
  if(!plan.isEmpty())savePlan(after,plan);}
}
