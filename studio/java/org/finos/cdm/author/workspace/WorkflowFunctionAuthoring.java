package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.NativeFunctionRevisions;
import org.finos.cdm.author.function.RuneFunctions;
import java.nio.file.*;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Explicit function selection into an ordered authoring draft. Never edits its source composition. */
public final class WorkflowFunctionAuthoring {
 private final Path root;private final ComposerWorkflowApi workflows;private final NativeFunctionRevisions functions;private final FrameworkInputStore metadata;
 public WorkflowFunctionAuthoring(Path storage,ComposerWorkflowApi workflows,NativeFunctionRevisions functions)throws Exception{root=storage.toRealPath().resolve("workflow-function-applications");this.workflows=workflows;this.functions=functions;metadata=new FrameworkInputStore(storage);}
 private static RuneFunctions.Failure stale(){return new RuneFunctions.Failure(409,"WORKFLOW-CHANGED","This smart contract was updated in another tab. Your function edits are saved. Select Review component, then reopen the function to apply them.");}
 private static ObjectNode step(JsonNode definition,String occurrence){for(JsonNode s:definition.path("steps"))if(s.path("occurrenceId").asText().equals(occurrence))return (ObjectNode)s;throw stale();}
 private static ObjectNode sealed(ObjectNode d){d.remove("contentHash");d.put("contentHash",hash(d));return d;}
 public synchronized ObjectNode apply(String id,JsonNode q)throws Exception{
  closed(q,"requestId","definition","expectedSavedRevision","occurrenceId","attachment","reference");uuid(id);String request=uuid(q.path("requestId").asText()),occurrence=uuid(q.path("occurrenceId").asText());Path receipt=root.resolve(id).resolve(request+".json");safe(receipt);
  if(Files.exists(receipt)){ObjectNode old=read(receipt);if(!old.path("requestHash").asText().equals(hash(q)))throw stale();return (ObjectNode)old.path("response").deepCopy();}
  if(!q.path("definition").path("workflowId").asText().equals(id)||!q.path("expectedSavedRevision").isInt())throw stale();
  ObjectNode current=workflows.current(id);if(current.path("definition").path("revision").asInt()!=q.path("expectedSavedRevision").asInt()||q.path("definition").path("revision").asInt()!=q.path("expectedSavedRevision").asInt())throw stale();
  ObjectNode before=(ObjectNode)workflows.viewDefinition(q.path("definition"),false).path("definition");if(!before.path("contentHash").equals(q.path("definition").path("contentHash")))throw stale();
  ObjectNode original=step(before,occurrence);if(!original.path("function").equals(q.path("attachment")))throw stale();
  JsonNode reference=q.path("reference");if(!Set.of("draft","definition").contains(reference.path("kind").asText()))throw failure("FUNCTION-001","Choose a saved function or its current draft.");
  ObjectNode candidate=functions.resolve(reference);
  if(reference.path("kind").asText().equals("draft")){
   ObjectNode head=functions.head(reference.path("functionId").asText());if(!head.path("editRevision").equals(reference.path("editRevision"))||!head.path("definitionHash").equals(reference.path("definitionHash")))throw stale();
   if(!head.path("findings").isEmpty())throw failure("FUNCTION-INCOMPLETE","Finish the highlighted function fields, then select Use function.");
   reference=functions.select(reference.path("functionId").asText(),reference.path("editRevision").asInt(),reference.path("definitionHash").asText());
   if(!reference.path("kind").asText().equals("definition"))throw failure("FUNCTION-INCOMPLETE","Finish the highlighted function fields, then select Use function.");
   ObjectNode check=functions.head(reference.path("functionId").asText());if(!check.path("editRevision").equals(q.path("reference").path("editRevision"))||!check.path("definitionHash").equals(q.path("reference").path("definitionHash")))throw stale();
  }
  String selectedProfile=reference.path("featureProfile").asText();
  if("native-connected/7".equals(selectedProfile)||"native-connected/9".equals(selectedProfile))
   StudioFunctions.validate(candidate.path("step"),selectedProfile);
  ObjectNode next=before.deepCopy(),target=step(next,occurrence);target.set("function",reference.deepCopy());
  if(target.path("kind").asText().equals("placeholder")){target.put("kind","function");target.remove("placeholder");}
  Set<String> inputs=new HashSet<>();for(JsonNode p:candidate.path("step").path("rune").path("inputs"))inputs.add(p.path("id").asText());
  for(String key:List.of("reads","inputUnits","inputScopes"))if(target.path(key).isObject()){List<String> removed=new ArrayList<>();target.path(key).fieldNames().forEachRemaining(k->{if(!inputs.contains(k))removed.add(k);});((ObjectNode)target.path(key)).remove(removed);}
  ObjectNode reads=target.with("reads");ArrayNode facts=(ArrayNode)next.path("externalInputs");
  for(JsonNode p:candidate.path("step").path("rune").path("inputs"))if(!reads.has(p.path("id").asText())){
   String fact=UUID.randomUUID().toString();ObjectNode f=facts.addObject().put("id",fact).put("name",p.path("name").asText()).put("scope",occurrence);f.putObject("contractRef").put("kind","framework");f.set("contract",p.deepCopy());f.set("localTypes",candidate.path("step").path("rune").path("localTypes").deepCopy());reads.putObject(p.path("id").asText()).put("kind","input").put("inputId",fact);
  }
  String output=candidate.path("step").path("rune").path("output").path("id").asText();
  for(JsonNode consumer:next.path("steps")){if(!consumer.path("reads").isObject())continue;ObjectNode r=(ObjectNode)consumer.path("reads");List<String> removed=new ArrayList<>();r.fields().forEachRemaining(e->{JsonNode s=e.getValue();if(s.path("kind").asText().equals("output")&&s.path("occurrenceId").asText().equals(occurrence)&&!s.path("outputPortId").asText().equals(output))removed.add(e.getKey());});r.remove(removed);}
  JsonNode finalOutput=next.path("finalOutput");if(finalOutput.path("occurrenceId").asText().equals(occurrence)&&!finalOutput.path("outputPortId").asText().equals(output))next.putObject("finalOutput");
  ObjectNode response=workflows.viewDefinition(sealed(next),false);JsonNode after=response.path("definition");
  if(!after.path("contentHash").equals(before.path("contentHash"))){
   ObjectNode prior=metadata.read(before);if(prior.path("available").asBoolean())metadata.save(after,prior.path("inputs"),JSON.createArrayNode());
   ObjectNode plan=metadata.plan(before);if(!plan.isEmpty()){
    JsonNode changed=plan.path("components").path(occurrence);if(changed.isObject())((ObjectNode)changed).remove(List.of("description","limitation"));
    metadata.savePlan(after,plan);
   }
  }
  response.set("businessInputs",metadata.read(after).path("inputs"));response.set("stepDefinitions",metadata.plan(after));response.putObject("application").put("requestId",request).put("changed",!after.path("contentHash").equals(before.path("contentHash"))).put("message","Function added to your smart contract draft. Select Save on the canvas to keep this change.");
  ObjectNode result=object().put("requestHash",hash(q));result.set("response",response);write(receipt,result,true);return response;
 }
}
