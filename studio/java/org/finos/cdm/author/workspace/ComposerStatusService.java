package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.*;
import org.finos.cdm.author.persistence.NativeCompositionRecords;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Read-only evidence projection. Appearance never grants execution or approval. */
public final class ComposerStatusService {
 private final NativeCompositionWorkspace compositions;
 private final NativeFunctionRevisions functions;
 private final SavedFunctionApprovals functionReviews;
 private final WorkflowService workflows;
 private final WorkflowApprovals approvals;
 private final ComposerWorkflowApi composer;
 private ComposerFunctionEvidence functionEvidence;
 private ScenarioResultReviews scenarioReviews;
 private ContractTests contractTests;
 private TestedRuneReleases testedRune;
 private java.nio.file.Path reviewStorage;
 public ComposerStatusService withContractReviews(java.nio.file.Path storage){reviewStorage=storage;return this;}
 private org.finos.cdm.author.compiler.ContractExports exports;
 public ComposerStatusService withExportReadiness(org.finos.cdm.author.compiler.ContractExports value){exports=value;return this;}
 public ComposerStatusService withContractTests(ContractTests value){contractTests=value;return this;}
 public ComposerStatusService withTestedRune(TestedRuneReleases value){testedRune=value;return this;}
 public ComposerStatusService withScenarioReviews(ScenarioResultReviews value){this.scenarioReviews=value;return this;}
 public ComposerStatusService withFunctionEvidence(ComposerFunctionEvidence value){this.functionEvidence=value;return this;}
 public ComposerStatusService(NativeCompositionWorkspace compositions,NativeFunctionRevisions functions,SavedFunctionApprovals functionReviews,WorkflowService workflows,WorkflowApprovals approvals,ComposerWorkflowApi composer){this.compositions=compositions;this.functions=functions;this.functionReviews=functionReviews;this.workflows=workflows;this.approvals=approvals;this.composer=composer;}
 private static ObjectNode status(String code,String reason){return object().put("code",code).put("label",switch(code){case "CHECKED"->"Checked";case "SCENARIO_CHECKED"->"Approved in this test";case "PROBLEM"->"Problem found";case "NOT_CHECKED"->"Not yet checked";default->"Needs attention";}).put("reason",reason);}
 private static void item(ArrayNode list,String id,String kind,String message,String action,boolean blocking){list.add(object().put("id",kind+"/"+id).put("occurrenceId",id).put("kind",kind).put("message",message).put("action",action).put("blocking",blocking));}
 public synchronized ObjectNode preview(JsonNode request)throws Exception {
  closed(request,"definition","saved","contextKind","finalResultConfirmed","includeRuneExport");String kind=request.path("contextKind").asText();if(!Set.of("workflow","composer-workflow","composition").contains(kind)||!request.path("definition").isObject())throw failure("INPUT-001","Choose a current operation to check.");
  JsonNode supplied=request.path("definition");if(supplied.toString().length()>MAX_BYTES)throw failure("LIMIT-001","The operation is too large to inspect.");
  ObjectNode canonicalDefinition=supplied.deepCopy();canonicalDefinition.remove("contentHash");canonicalDefinition.put("contentHash",hash(canonicalDefinition));String basis=canonicalDefinition.path("contentHash").asText();String echo=supplied.path("contentHash").asText(),id=kind.equals("composition")?supplied.path("packageId").asText():supplied.path("workflowId").asText();uuid(id);
  ObjectNode result=object().put("definitionHash",echo).put("contextKind",kind).put("operationId",id);ArrayNode checklist=result.putArray("checklist"),steps=result.putArray("steps");ObjectNode review=result.putObject("review");
  JsonNode definition=supplied,view;boolean current=false,saved=false,reviewed=false,canonical=true;JsonNode validation=object().put("ready",false);ArrayNode history=JSON.createArrayNode();
  try {
   if(kind.equals("composition")) {view=compositions.state(id);current=echo.equals(view.path("contentHash").asText());definition=view;validation=view.path("validation");saved=current;}
   else {
    ObjectNode unsealed=supplied.deepCopy();unsealed.remove("contentHash");canonical=echo.equals(hash(unsealed));
    view=kind.equals("composer-workflow")?composer.handle("POST",id+"/validate",object().set("definition",supplied)):workflows.viewDefinition(supplied,false);validation=view.path("validation");current=true;
    JsonNode authoritative=object();try{authoritative=kind.equals("composer-workflow")?composer.handle("GET",id,object()):workflows.view(id);}catch(org.finos.cdm.author.function.RuneFunctions.Failure missing){if(missing.status!=404)throw missing;}saved=authoritative.path("saved").asBoolean()&&authoritative.path("definition").equals(supplied);
    history=(ArrayNode)(kind.equals("composer-workflow")?composer.handle("GET",id+"/runs",object()):workflows.history(id));
    if(saved){JsonNode a=kind.equals("composer-workflow")?composer.handle("GET",id+"/approval",object()):approvals.inspect(id);reviewed=a.path("approved").asBoolean();review.set("record",a);}
   }
  } catch(Exception unavailable){
   view=object();review.put("unavailable",true);item(checklist,id,"status","Some current evidence could not be verified. Your saved work is unchanged.","inspect",false);
  }
  ObjectNode contractApproval=null;
  if(testedRune!=null&&kind.equals("composer-workflow")){
   contractApproval=object().put("definitionHash",echo).put("approved",false);
   if(current&&canonical&&saved&&request.path("saved").asBoolean()){
    try{contractApproval=testedRune.canvasApproval(id,echo);}
    catch(Exception unavailable){contractApproval.put("unavailable",true);}
   }
   result.set("contractApproval",contractApproval);
  }
  boolean contractApproved=contractApproval!=null&&contractApproval.path("approved").asBoolean();
  if (exports != null && kind.equals("composer-workflow") && request.path("includeRuneExport").asBoolean()) {
   ObjectNode exportState = object().put("state", "UNAVAILABLE").put("definitionHash", echo).put("workflowId", id);
   if (current && canonical && view.path("definition").equals(supplied)) {
    try { exportState = exports.canvasReadiness(view, saved && request.path("saved").asBoolean()); }
    catch (Exception unavailable) { /* The existing assessment and execution controls remain independent. */ }
   }
   result.set("runeExport", exportState);
  }
  if(reviewStorage!=null&&saved&&kind.equals("composer-workflow")) {
   try{JsonNode plan=new FrameworkInputStore(reviewStorage).plan(supplied);boolean available=false;
    for(JsonNode component:plan.path("components"))available|=component.path("authoringPolicy").asText().equals("declared-inputs/2");
    result.put("contractReviewAvailable",available);
   }catch(Exception unavailable){result.put("contractReviewAvailable",false);}
  }
  if(kind.equals("composer-workflow")&&view.path("definition").isObject()){
   JsonNode design=object();if(reviewStorage!=null)try{design=new FrameworkInputStore(reviewStorage).plan(definition);}catch(Exception ignored){}
   result.set("gaps",WorkflowGaps.assess(definition,validation,design));result.set("choices",validation.path("choices"));
  }
  boolean finalConfirmed=request.path("finalResultConfirmed").asBoolean(saved);boolean runnable=current&&(validation.path("ready").asBoolean()||validation.path("testable").asBoolean())&&finalConfirmed;result.put("finalResultConfirmed",finalConfirmed);result.put("runnable",runnable).put("saved",saved).put("tested",false).put("reviewed",reviewed);
  review.put("approved",reviewed).put("definitionHash",echo).put("scope","The exact version and recorded examples only");
  JsonNode rows=kind.equals("composition")?definition.path("steps"):definition.path("steps");Map<String,JsonNode> byId=new LinkedHashMap<>();for(JsonNode step:rows)byId.put(step.path("occurrenceId").asText(),step);
  boolean unfinished=false;for(JsonNode step:rows)if(draftStep(step))unfinished=true;
  Map<String,List<String>> findings=new HashMap<>();for(JsonNode f:validation.path("findings")){String occurrence=f.path("occurrenceId").asText(f.path("ownerId").asText(f.path("id").asText(id)));String msg=plain(f.path("message").asText("Review this calculation's information."));if(unfinished&&msg.contains("before simulat"))continue;findings.computeIfAbsent(occurrence,k->new ArrayList<>()).add(msg);item(checklist,occurrence,"setup",msg,action(f.path("code").asText(),msg),true);}
  Set<String> used=new HashSet<>();collectOutputUses(kind.equals("composition")?definition.path("instruction"):definition,used);String finalId=kind.equals("composition")?definition.path("instruction").path("exports").path(0).path("source").path("occurrenceId").asText():definition.path("finalOutput").path("occurrenceId").asText();if(!finalId.isEmpty())used.add(finalId);
  JsonNode latest=null;Map<String,JsonNode> newlyCommitted=new HashMap<>();for(JsonNode summary:history){if(!summary.path("definitionHash").asText().equals(basis))continue;JsonNode entry=summary;
   // The immutable result can commit just before its history index update. Read it without changing execution evidence.
   if(Set.of("QUEUED","RUNNING").contains(entry.path("status").asText()))try{JsonNode recorded=kind.equals("composer-workflow")?composer.handle("GET",id+"/runs/"+entry.path("runId").asText(),object()):workflows.status(id,entry.path("runId").asText());if(recorded.path("definition").equals(canonicalDefinition)&&!Set.of("QUEUED","RUNNING","CANCELLED","INTERRUPTED").contains(recorded.path("status").asText())){ObjectNode complete=entry.deepCopy();complete.set("status",recorded.path("status"));entry=complete;newlyCommitted.put(entry.path("runId").asText(),recorded);}}catch(Exception notCommitted){/* Continue showing evidence as unavailable until its result commits. */}
   if(Set.of("QUEUED","RUNNING","CANCELLED","INTERRUPTED").contains(entry.path("status").asText()))continue;if(latest==null||entry.path("createdAt").asText().compareTo(latest.path("createdAt").asText())>0)latest=entry;}
  JsonNode run=null;if(latest!=null)try{run=newlyCommitted.get(latest.path("runId").asText());if(run==null)run=kind.equals("composer-workflow")?composer.handle("GET",id+"/runs/"+latest.path("runId").asText(),object()):workflows.status(id,latest.path("runId").asText());if(!run.path("definition").equals(canonicalDefinition))run=null;}catch(Exception e){review.put("unavailable",true);}
  boolean assumed=run!=null&&(run.has("simulation")||run.path("simulated").asBoolean()||run.path("status").asText().equals("SIMULATED"));boolean failed=run!=null&&!assumed&&(run.path("comparison").path("status").asText().equals("DIFFERENT")||Set.of("FAILED","REJECTED").contains(run.path("status").asText())&&!run.path("comparison").path("status").asText().equals("MATCHES"));boolean matched=run!=null&&!assumed&&Set.of("COMPLETED","REJECTED").contains(run.path("status").asText())&&run.path("comparison").path("status").asText().equals("MATCHES");result.put("tested",run!=null).put("matchesExpected",matched).put("usesAssumedResults",assumed);
  if(run!=null)result.put("runId",run.path("runId").asText());
  Set<String> scenarioCovered=Set.of();
  if(scenarioReviews!=null&&!kind.equals("composition")&&!assumed&&!failed&&canonical&&current&&saved&&!review.path("unavailable").asBoolean())try{scenarioCovered=scenarioReviews.covered(kind,id,definition);}catch(Exception unavailable){/* Do not promote a tile if the attestation cannot be verified. */}
  JsonNode namedTests=object();if(contractTests!=null&&canonical&&current&&saved)try{namedTests=contractTests.evidence(kind,id,definition);}catch(Exception unavailable){for(String oid:byId.keySet())((ObjectNode)namedTests).putObject(oid).put("state","UNAVAILABLE");}
  for(var entry:byId.entrySet()) {
   String oid=entry.getKey();JsonNode step=entry.getValue(),ref=step.path("function");ObjectNode row=object().put("occurrenceId",oid).put("implementationKind",ref.path("kind").asText().equals("supplied-java")?"Provided function":step.has("childDefinition")?"Grouped calculation":step.path("kind").asText().equals("observation")?"Input-recording step":"User-created function");
   String code="NOT_CHECKED",reason="This calculation can be tried before it is reviewed.",next="test";boolean ready=true,tested=false,approved=false;
   if(draftStep(step)){code="NEEDS_ATTENTION";reason="This step needs an implementation. Review whether it records a supplied value or applies a calculation rule.";next="finish";ready=false;item(checklist,oid,"unfinished",reason,"finish",true);}
   else if(findings.containsKey(oid)){code="NEEDS_ATTENTION";reason=findings.get(oid).get(0);next="source";ready=false;
    for(JsonNode source:step.path("reads")){JsonNode producer=byId.get(source.path("occurrenceId").asText());if(producer!=null&&producer.path("kind").asText().equals("placeholder")){reason="Waiting for “"+producer.path("name").asText()+"” to be completed.";next="inspect";break;}}
   }
   else try {
    if(ref.path("kind").asText().equals("definition")){functions.resolve(ref);ObjectNode f=functionReviews.review(ref.path("functionId").asText(),ref.path("revision").asInt(),null);if(!f.path("reference").equals(ref))throw failure("PIN-001","The selected function differs.");row.set("functionReview",f);String s=f.path("status").asText();if(s.equals("INCOMPLETE")){code="NEEDS_ATTENTION";reason="This saved rule still needs a complete calculation.";next="finish";ready=false;}approved=s.equals("APPROVED");tested=approved||f.has("evidenceId");if(approved){code="CHECKED";reason="This saved function version has recorded tests and review. The operation has a separate assessment.";next="inspect";}else if(tested||s.equals("EXPECTED_RESULT_REVIEW")){code="NEEDS_ATTENTION";reason="Review the recorded result and this exact function version.";next="review";}JsonNode test=f.path("test");if(test.path("reference").equals(ref)&&(f.path("comparison").path("status").asText().equals("DIFFERENT")||f.path("comparison").has("passed")&&!f.path("comparison").path("passed").asBoolean()||Set.of("FAILED","REJECTED").contains(test.path("outcome").path("status").asText())&&!f.path("comparison").path("status").asText().equals("MATCHES")&&!f.path("comparison").path("passed").asBoolean())){code="PROBLEM";reason="A recorded attempt for this function needs attention.";next="test";}}
    else if(ref.path("kind").asText().equals("supplied-java")){JsonNode nativeReview=composer.inspectProvided(ref);if(!nativeReview.path("reference").equals(ref))throw failure("PIN-001","The provided function differs.");row.set("functionReview",nativeReview);approved=nativeReview.path("approved").asBoolean();tested=nativeReview.path("tested").asBoolean();if(approved){code="CHECKED";reason="This exact provided function has a matching positive test and recorded source review.";next="inspect";}else if(tested){code="NEEDS_ATTENTION";reason="Review the recorded example and this provided calculation's source.";next="review";}JsonNode attempt=nativeReview.path("test");if(attempt.path("comparison").path("status").asText().equals("DIFFERENT")||Set.of("FAILED","REJECTED").contains(attempt.path("outcome").path("status").asText())&&!attempt.path("comparison").path("status").asText().equals("MATCHES")){code="PROBLEM";reason="A recorded example for this provided calculation needs attention.";next="test";}}
    else if(step.has("childDefinition")){code=reviewed&&matched?"CHECKED":"NOT_CHECKED";reason="This group is checked through its exact operation and child versions.";approved=reviewed&&matched;tested=matched;}
    else if(WorkflowChoices.isChoice(step)){reason="The observed values determine which rule supplies this result.";next="inspect";}
    else if(step.path("kind").asText().equals("observation")){reason="Input defined. This step records a supplied value for use by later steps. Supply a sample value when testing.";next="inspect";}
    else throw failure("INCOMPLETE-001","The selected calculation is unavailable.");
   }catch(Exception e){code="NEEDS_ATTENTION";reason="The saved calculation or its evidence could not be verified.";next="inspect";ready=false;}
   if(ref.path("kind").asText().equals("definition")&&functionEvidence!=null){try{JsonNode facts=functionEvidence.inspect(ref);row.set("latestFunctionEvidence",facts);if(facts.path("unavailable").asBoolean()){if(code.equals("CHECKED")){code="NEEDS_ATTENTION";reason="Some current function evidence could not be verified; earlier reviews are preserved.";next="inspect";}}else if(facts.has("latestTest")){JsonNode a=facts.path("latestTest"),c=facts.path("comparison");tested=true;boolean match=c.path("status").asText().equals("MATCHES")||c.path("passed").asBoolean();if(c.path("status").asText().equals("DIFFERENT")||c.has("passed")&&!c.path("passed").asBoolean()||Set.of("FAILED","REJECTED").contains(a.path("outcome").path("status").asText())&&!match){code="PROBLEM";reason="The latest exact-version example found a problem or differed from its expected outcome.";next="test";}}}catch(Exception e){if(code.equals("CHECKED")){code="NEEDS_ATTENTION";reason="Current function evidence is unavailable; earlier review records remain unchanged.";next="inspect";}}}
   if(run!=null&&!assumed&&!run.path("comparison").path("status").asText().equals("MATCHES")){for(JsonNode recorded:run.path("components"))if(recorded.path("occurrenceId").asText().equals(oid)&&Set.of("FAILED","REJECTED").contains(recorded.path("status").asText())){code="PROBLEM";reason="This calculation encountered a problem in the current recorded example.";next="test";tested=true;}if(failed&&oid.equals(finalId)&&run.path("comparison").path("status").asText().equals("DIFFERENT")){code="PROBLEM";reason="The recorded final result differs from the expected outcome.";next="review";tested=true;}}
   if(!unfinished&&!used.contains(oid)){row.put("unusedOutput",true);item(checklist,oid,"unused-output","This result is not used by another calculation or selected as the final result. Confirm whether it is needed.","inspect",false);}
   if(assumed&&step.path("kind").asText().equals("placeholder")){code="NEEDS_ATTENTION";reason="This example uses an assumed result; the calculation is still unfinished.";}
   if(!canonical||!current||review.path("unavailable").asBoolean()){if(code.equals("CHECKED")){code="NEEDS_ATTENTION";reason="Current operation evidence could not be verified. Earlier review records are preserved.";}}
   if(scenarioCovered.contains(oid)&&ready&&code.equals("NOT_CHECKED")&&!findings.containsKey(oid)&&!row.path("latestFunctionEvidence").path("unavailable").asBoolean()){
    code="SCENARIO_CHECKED";reason="This step completed in the approved matching test for this saved version.";next="inspect";tested=true;
   }
   row.put("runnable",ready).put("tested",tested).put("reviewed",approved);row.set("status",status(code,reason));row.set("nextAction",object().put("kind",next).put("label",label(next)));steps.add(row);
   ObjectNode canvas=canvasStatus(row,step,run,canonicalDefinition,canonical&&current&&!review.path("unavailable").asBoolean(),saved);
   JsonNode namedEvidence=namedTests.path(oid);if(!namedEvidence.isMissingNode()){
    row.set("namedTestEvidence",namedEvidence);String state=namedEvidence.path("state").asText();
    if(row.path("runnable").asBoolean()&&!Set.of("TEST_FAILED","DRAFT","NEEDS_ATTENTION").contains(canvas.path("code").asText())){
     if(state.equals("APPROVED"))canvas.put("code","TEST_PASSED").put("label","Test passed").put("reason","This component completed in the explicitly approved current-version test.");
     else if(state.equals("FAILED"))canvas.put("code","TEST_FAILED").put("label","Test failed").put("reason","The recorded component or its end result failed in this test.");
     else if(state.equals("UNAVAILABLE"))canvas.put("code","NEEDS_ATTENTION").put("label","Needs information").put("reason","Named-test evidence could not be verified.");
     else canvas.put("code","READY_TO_TEST").put("label","Ready to test").put("reason","This component has no approval for its latest recorded test.");
    }
   }
   if(contractApproved){
    canvas=object().put("code","CONTRACT_APPROVED").put("label","Part of approved contract")
      .put("definitionHash",echo).put("reason","This step belongs to the approved contract version.");
   }
   row.set("canvasStatus",canvas);
   row.putObject("humanReview").put("functionReviewed",approved).put("testResultReviewed",scenarioCovered.contains(oid));
  }
  if(finalId.isEmpty()||!finalConfirmed){item(checklist,id,"final-result","Choose what the complete operation should return.","output",true);runnable=false;result.put("runnable",false);}else result.put("finalOccurrenceId",finalId);
  if(!saved)item(checklist,id,"save","You are viewing a draft. Save it before recording a review.","inspect",false);
  if(runnable&&!matched)item(checklist,id,"examples","Test with expected outcomes to check the complete operation.","test",false);
  if(runnable&&matched&&!reviewed)item(checklist,id,"review","The examples match. Review the exact current version before marking it checked.","review",false);
  boolean scopeAccepted=false;
  review.put("workflowApproved",reviewed).put("approved",reviewed&&scopeAccepted);result.put("reviewed",reviewed&&scopeAccepted);
  for(JsonNode row:steps)((ObjectNode)row.path("humanReview")).put("workflowReviewed",reviewed&&scopeAccepted);
  String code=failed?"PROBLEM":!runnable||assumed||review.path("unavailable").asBoolean()?"NEEDS_ATTENTION":reviewed&&matched&&saved&&scopeAccepted?"CHECKED":run==null?"NOT_CHECKED":"NEEDS_ATTENTION";
  for(JsonNode i:checklist){JsonNode named=byId.get(i.path("occurrenceId").asText());if(named!=null)((ObjectNode)i).put("calculationName",named.path("name").asText());}
  result.set("status",status(code,switch(code){case "CHECKED"->"The current saved version has a matching recorded test and review.";case "PROBLEM"->"A current recorded result differs from its expected outcome or could not run.";case "NOT_CHECKED"->"The operation can be tried. Testing and review are separate actions.";default->"Review the checklist. Some items prevent running; others concern saving or review.";}));return result;
 }
 /** Canvas-only projection. Existing review/export eligibility remains unchanged. */
 static ObjectNode canvasStatus(JsonNode row,JsonNode step,JsonNode run,JsonNode definition,boolean available,boolean saved){
  String code="READY_TO_TEST",reason="Required setup checks passed. This component is ready for a test.";
  boolean draft=draftStep(step);
  boolean evidence=available&&saved&&run!=null&&run.path("definition").equals(definition)&&!run.hasNonNull("simulation")&&!run.path("simulated").asBoolean();
  if(!available||row.path("latestFunctionEvidence").path("unavailable").asBoolean()){code="NEEDS_ATTENTION";reason="Current evidence is unavailable. Refresh before relying on this status.";}
  else if(row.path("status").path("code").asText().equals("PROBLEM")){code="TEST_FAILED";reason=row.path("status").path("reason").asText();}
  else if(!row.path("runnable").asBoolean()){code=draft?"DRAFT":"NEEDS_ATTENTION";reason=row.path("status").path("reason").asText();}
  else if(evidence){
   boolean completed=false,failed=false;int occurrences=0;
   for(JsonNode component:run.path("components"))if(component.path("occurrenceId").equals(row.path("occurrenceId"))){occurrences++;completed|=component.path("status").asText().equals("COMPLETED");failed|=Set.of("FAILED","REJECTED").contains(component.path("status").asText());}
   boolean matched=run.path("status").asText().equals("COMPLETED")&&run.path("comparison").path("status").asText().equals("MATCHES");
   boolean different=run.path("comparison").path("status").asText().equals("DIFFERENT")&&definition.path("finalOutput").path("occurrenceId").equals(row.path("occurrenceId"));
   if((failed&&!run.path("comparison").path("status").asText().equals("MATCHES"))||different){code="TEST_FAILED";reason="This component failed or its final result differed in the latest current-version test.";}
   else if(matched&&completed&&!failed&&occurrences==1){code="TEST_PASSED";reason="This component completed in the latest matching test for this exact saved version. Other branches and inputs may remain untested.";}
  }
  String label=switch(code){case "TEST_PASSED"->"Test passed";case "TEST_FAILED"->"Test failed";case "READY_TO_TEST"->"Ready to test";case "DRAFT"->"Draft";default->"Needs information";};
  ObjectNode result=object().put("code",code).put("label",label).put("reason",reason);
  if(evidence)result.put("runId",run.path("runId").asText()).put("definitionHash",definition.path("contentHash").asText());
  return result;
 }
 private static boolean draftStep(JsonNode step){
  return WorkflowPlaceholders.is(step)||!step.has("function")&&!step.has("childDefinition")
   &&!step.path("kind").asText().equals("observation")&&!WorkflowChoices.isChoice(step);
 }
 private static void collectOutputUses(JsonNode n,Set<String> ids){if(n.isObject()){if(n.path("kind").asText().equals("output"))ids.add(n.path("occurrenceId").asText());n.fields().forEachRemaining(e->collectOutputUses(e.getValue(),ids));}else if(n.isArray())n.forEach(e->collectOutputUses(e,ids));}
 private static String plain(String s){return s.replace("scenario fact","value for the example").replace("workflow","operation").replace("Choose a source","Choose where the information comes from").replace("placeholder","unfinished calculation").replace("To implement","Calculation not finished");}
 private static String action(String code,String msg){return code.startsWith("FINAL")||msg.contains("final result")?"output":code.startsWith("INCOMPLETE")||msg.contains("complete function")?"finish":"source";}
 private static String label(String action){return switch(action){case "finish"->"Finish this calculation";case "source"->"Choose the information used";case "output"->"Choose the operation's result";case "review"->"Review this calculation";case "test"->"Test";default->"View details";};}
}
