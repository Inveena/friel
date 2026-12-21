package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;
import java.util.*;
import org.finos.cdm.author.function.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** A read-only test projection. The saved contract and pinned runtime are never edited here. */
public final class ContractTestSchema {
 private final Path storage; private final ComposerWorkflowApi composer; private final WorkflowService workflows;
 private final org.finos.cdm.author.persistence.NativeCompositionRecords records;
 private ArrayNode currencies;
 public ContractTestSchema(Path storage,Path repository,ComposerWorkflowApi composer,WorkflowService workflows,org.finos.cdm.author.persistence.NativeCompositionRecords records)throws Exception{
  this.storage=storage;this.composer=composer;this.workflows=workflows;this.records=records;

 }
 private synchronized ArrayNode currencies()throws Exception{
  if(currencies==null){
   // Reproduce the previously locked currency choices exactly. No domain mapper is required.
   String codes="AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CLF CLP CNY COP COU CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD USN UYI UYU UYW UZS VED VES VND VUV WST XAD XAF XAG XAU XBA XBB XBC XBD XCD XCG XDR XOF XPD XPF XPT XSU XTS XUA XXX YER ZAR ZMW ZWG";
   ArrayNode loaded=JSON.createArrayNode();
   for(String code:codes.split(" "))loaded.add(code);
   currencies=loaded;
  }
  return currencies.deepCopy();
 }
 public ObjectNode current(String kind,String id)throws Exception{
  if(kind.equals("composition"))return records.load(uuid(id));
  return (kind.equals("composer-workflow")?composer.current(uuid(id)):workflows.view(uuid(id))).path("definition").deepCopy();
 }
 public ObjectNode describe(JsonNode request)throws Exception{
  String kind=request.path("kind").asText(),id=uuid(request.path("id").asText());
  if(!Set.of("composition","workflow","composer-workflow").contains(kind))throw failure("TEST-KIND","Choose a supported smart contract.");
  ObjectNode source,view;
  source=current(kind,id);
  TestBindings.definition(source,request);
  if(kind.equals("composition")){
   if(request.has("contentHash")&&(!source.path("contentHash").equals(request.path("contentHash"))||source.path("packageRevision").asInt()!=request.path("expectedRevision").asInt()))throw failure("CONFLICT-001","The smart contract changed. Refresh its latest version; your test inputs are retained.");
   view=(ObjectNode)composer.handle("GET",id+"/preview",object());
  }else{
   if(!source.path("workflowId").asText().equals(id))throw failure("IDENTITY-001","The test belongs to another smart contract.");
   view=kind.equals("composer-workflow")?composer.viewDefinition(source):workflows.viewDefinition(source,false);
  }
  ObjectNode execution=view.path("definition").deepCopy();ArrayNode outputs=JSON.createArrayNode(),blockers=JSON.createArrayNode();
  Map<String,JsonNode> nodes=new LinkedHashMap<>(),typed=new HashMap<>();for(JsonNode s:execution.path("steps"))nodes.put(s.path("occurrenceId").asText(),s);for(JsonNode s:view.path("steps"))typed.put(s.path("occurrenceId").asText(),s);
  ObjectNode scope=ContractTestScope.request(request.path("testScope"));
  if(scope.has("occurrenceId")&&!"composer-workflow".equals(kind))
   throw failure("TEST-SCOPE","Select a saved Design Studio contract.");
  ContractTestScope.project(execution,scope,typed);
  List<JsonNode> selected=new ArrayList<>();
  JsonNode declared=execution.path("finalOutput");
  if(declared.path("kind").asText().equals("output")&&nodes.containsKey(declared.path("occurrenceId").asText()))selected.add(declared);
  else{
   Set<String> consumed=new HashSet<>();for(JsonNode s:nodes.values())for(String part:List.of("reads","condition","collection")){JsonNode n=s.path(part);if(part.equals("reads")){for(JsonNode r:n)if(r.path("kind").asText().equals("output"))consumed.add(r.path("occurrenceId").asText());}else if(n.path("kind").asText().equals("output"))consumed.add(n.path("occurrenceId").asText());}
   for(JsonNode order:execution.path("sequence"))if(!consumed.contains(order.asText())){
    JsonNode row=typed.get(order.asText());if(row==null||row.has("branch"))continue;JsonNode port=rule(row).path("output");
    if(port.path("id").isTextual()){ObjectNode ref=object().put("kind","output").put("occurrenceId",order.asText()).put("outputPortId",port.path("id").asText());ref.putArray("fieldPath");selected.add(ref);}
   }
  }
  for(JsonNode ref:selected){JsonNode row=typed.get(ref.path("occurrenceId").asText());if(row==null)continue;JsonNode rune=rule(row),port=rune.path("output"),locals=rune.path("localTypes");
   if(!port.path("id").equals(ref.path("outputPortId")))continue;
   for(JsonNode f:ref.path("fieldPath")){JsonNode type=declaration(port,locals),next=null;for(JsonNode field:type.path("fields"))if(field.path("id").equals(f))next=field;port=next==null?JSON.getNodeFactory().missingNode():next;}
   if(!port.has("type"))continue;ObjectNode p=port.deepCopy();JsonNode node=nodes.get(ref.path("occurrenceId").asText());if(node.path("kind").asText().equals("conditional"))p.put("min",0);if(node.path("kind").asText().equals("forEach"))p.put("min",0).put("max",node.path("maxItems").asInt(1024));
   ObjectNode out=outputs.addObject().put("id",FrameworkInputs.stable(id,"test-output/"+hash(ref))).put("name",p.path("name").asText(row.path("name").asText()));out.set("source",ref);out.set("contract",p);out.set("localTypes",locals.isArray()?locals:JSON.createArrayNode());
  }
  Map<String,Integer> labels=new HashMap<>();for(JsonNode o:outputs)labels.merge(o.path("name").asText(),1,Integer::sum);for(JsonNode o:outputs)if(labels.get(o.path("name").asText())>1){JsonNode row=typed.get(o.path("source").path("occurrenceId").asText());((ObjectNode)o).put("name",row.path("name").asText()+" · "+o.path("name").asText());}
  if(outputs.isEmpty())blockers.addObject().put("code","TEST-OUTPUT").put("message","Finish the contract's output definitions in Composition Canvas before testing.");
  else execution.set("finalOutput",outputs.get(0).path("source"));
  execution.remove("contentHash");execution.put("contentHash",hash(execution));
  ObjectNode checked=kind.equals("workflow")?workflows.viewDefinition(execution,false):composer.viewDefinition(execution);
  boolean routed=WorkflowChoices.routed(execution),testable=routed&&checked.path("validation").path("testable").asBoolean();
  if(kind.equals("composer-workflow")&&WorkflowPlaceholders.contains(source)){
   Path job=storage.resolve("composer-creation-jobs").resolve(id).resolve("current.json");
   safe(job);
   if(!testable||Files.isRegularFile(job)&&read(job).has("_partialOffer"))
    blockers.addObject().put("code","TEST-INCOMPLETE").put("message","Complete the outstanding steps in Design Studio before testing this contract.");
  }
  if(!testable)for(JsonNode f:checked.path("validation").path("findings"))blockers.add(f);
  if(routed&&!testable&&blockers.isEmpty())blockers.addObject().put("code","TEST-SETUP").put("message","Finish the common calculations before testing.");
  Set<String> conditional=routed?WorkflowChoices.branchOnlyInputs(execution):Set.of();
  ArrayNode fields=JSON.createArrayNode();Set<String> used=TestBindings.used(execution);
  for(JsonNode f:checked.path("externalInputs"))if(used.contains(f.path("id").asText())){
   ObjectNode field=f.deepCopy();if(!field.has("localTypes"))field.putArray("localTypes");
   if(conditional.contains(field.path("id").asText()))field.put("branchInput",true);
   annotateCurrency(id,execution,field);fields.add(field);
  }
  ObjectNode result=object().put("schemaVersion","friel-contract-test-schema/1").put("kind",kind).put("id",id).put("sourceHash",source.path("contentHash").asText(hash(source))).put("sourceRevision",source.path(kind.equals("composition")?"packageRevision":"revision").asInt()).put("ready",blockers.isEmpty());
  if(routed)result.set("choices",checked.path("validation").path("choices"));
  result.set("sourceDefinition",source);result.set("executionDefinition",execution);result.set("fields",fields);result.set("outputs",outputs);result.set("blockers",blockers);result.set("view",checked);result.set("currencies",currencies());
  ObjectNode finalPort;ArrayNode allTypes=JSON.createArrayNode();Map<String,JsonNode> unique=new LinkedHashMap<>();for(JsonNode out:outputs)for(JsonNode type:out.path("localTypes")){JsonNode prior=unique.putIfAbsent(type.path("id").asText(),type);if(prior!=null&&!prior.equals(type))throw failure("TEST-TYPE","End results contain conflicting type identities.");}unique.values().forEach(allTypes::add);
  if(outputs.size()==1)finalPort=outputs.get(0).path("contract").deepCopy();else{
   String tid=FrameworkInputs.stable(id,"test-results/"+hash(outputs));ObjectNode rec=object().put("id",tid).put("name","Smart contract outcomes").put("kind","record");rec.putArray("conditions");ArrayNode fs=rec.putArray("fields");for(JsonNode out:outputs){ObjectNode p=out.path("contract").deepCopy();p.put("id",out.path("id").asText()).put("name",out.path("name").asText());fs.add(p);}allTypes.add(rec);finalPort=object().put("id",FrameworkInputs.stable(id,"whole-test-output")).put("name","Smart contract outcomes").put("type",tid).put("min",1).put("max",1);
  }
  result.set("finalContract",finalPort);result.set("finalLocalTypes",allTypes);ArrayNode copied=result.putArray("passthrough");
  for(JsonNode out:outputs){JsonNode row=typed.get(out.path("source").path("occurrenceId").asText()),r=rule(row);JsonNode expr=r.path("set").path("expression");List<String> prefix=outputs.size()>1?List.of(out.path("id").asText()):List.of();if(!Set.of("conditional","forEach").contains(nodes.get(out.path("source").path("occurrenceId").asText()).path("kind").asText())&&out.path("source").path("fieldPath").isEmpty())copies(expr,prefix,r,execution,typed,copied,new HashSet<>(),0);}
  result.set("testScope",scope);
  if(blockers.isEmpty()&&"composer-workflow".equals(kind))
    new ContractTestInputRules(execution,checked,fields).choices(fields);
  result.put("policyHash",hash(fields));result.put("contextHash",hash(result));
  result.set("rejectionRules",ContractTestEvidence.predicates(result));
  result.set("requiredEvidence",ContractTestEvidence.obligations(result));
  return result;
 }
 private static JsonNode rule(JsonNode row){if(row==null)return object();return row.path("step").path("rune").isObject()?row.path("step").path("rune"):row.path("observation");}
 public static JsonNode declaration(JsonNode port,JsonNode locals){String t=port.path("type").asText();Set<String> seen=new HashSet<>();for(int i=0;i<17&&seen.add(t);i++){JsonNode found=null;for(JsonNode d:locals)if(d.path("id").asText().equals(t))found=d;if(found==null)return object();if(!found.path("kind").asText().equals("typeAlias"))return found;t=found.path("type").asText();}return object();}
 private void annotateCurrency(String id,JsonNode def,ObjectNode field)throws Exception{
  Path file=storage.resolve("composition-planning").resolve(uuid(def.path("sourceComposition").path("id").asText(id))).resolve(def.path("sourceComposition").path("revision").asInt(1)+".json");if(!Files.isRegularFile(file))return;JsonNode plan=read(file),notes=plan.path("components").path(field.path("scope").asText());ObjectNode hints=field.putObject("controls");
  for(JsonNode spec:notes.path("inputContracts"))if(spec.path("logicalId").equals(field.path("id"))){JsonNode decl=declaration(field.path("contract"),field.path("localTypes"));for(JsonNode f:spec.path("fields"))if(f.path("key").asText().equals("base_currency")&&f.path("type").asText().equals("string"))for(JsonNode actual:decl.path("fields"))if(actual.path("id").asText().equals(FrameworkInputs.stable(decl.path("id").asText(),f.path("key").asText()))&&actual.path("type").asText().equals("string")){hints.putObject(actual.path("id").asText()).put("kind","currency");}}
 }
 private ObjectNode lineage(JsonNode e,JsonNode rune,JsonNode def,Map<String,JsonNode> typed,Set<String> seen,int depth){
  if(depth>24)return null;String kind=e.path("kind").asText();
  if(kind.equals("alias")){String id=e.path("aliasId").asText();if(!seen.add("a"+id))return null;for(JsonNode a:rune.path("aliases"))if(a.path("id").asText().equals(id))return lineage(a.path("expression"),rune,def,typed,seen,depth+1);}
  if(kind.equals("field")){ObjectNode base=lineage(e.path("value"),rune,def,typed,seen,depth+1);if(base!=null)((ArrayNode)base.path("inputPath")).add(e.path("fieldId").asText());return base;}
  if(kind.equals("reference"))for(JsonNode s:def.path("steps")){JsonNode row=typed.get(s.path("occurrenceId").asText());if(rule(row)!=rune&&!rule(row).equals(rune))continue;return sourceLineage(s.path("reads").path(e.path("inputId").asText()),def,typed,seen,depth+1);}
  return null;
 }
 private ObjectNode sourceLineage(JsonNode src,JsonNode def,Map<String,JsonNode> typed,Set<String> seen,int depth){
  if(depth>24)return null;ObjectNode result=null;String k=src.path("kind").asText();
  if(k.equals("input")){result=object().put("inputId",src.path("inputId").asText());result.putArray("inputPath");}
  else if(k.equals("output")){String oid=src.path("occurrenceId").asText();if(!seen.add("s"+oid))return null;for(JsonNode s:def.path("steps"))if(s.path("occurrenceId").asText().equals(oid)&&s.path("kind").asText().equals("observation")){JsonNode r=s.path("observation");result=sourceLineage(s.path("reads").path(r.path("inputId").asText()),def,typed,seen,depth+1);}}
  if(result!=null)for(JsonNode f:src.path("fieldPath"))((ArrayNode)result.path("inputPath")).add(f);return result;
 }
 private void copies(JsonNode expr,List<String> path,JsonNode rune,JsonNode def,Map<String,JsonNode> typed,ArrayNode out,Set<String> seen,int depth){
  if(depth>24)return;if(expr.path("kind").asText().equals("construct")){for(JsonNode f:expr.path("fields")){List<String> p=new ArrayList<>(path);p.add(f.path("fieldId").asText());copies(f.path("expression"),p,rune,def,typed,out,new HashSet<>(seen),depth+1);}return;}
  ObjectNode from=lineage(expr,rune,def,typed,seen,depth);if(from!=null){from.set("outputPath",JSON.valueToTree(path));out.add(from);}
 }
 public ObjectNode preflight(ObjectNode schema,JsonNode inputs,JsonNode expectation,boolean complete)throws Exception{
  return preflight(schema,inputs,expectation,complete,true);
 }
 ObjectNode batchPreflight(ObjectNode schema,JsonNode inputs,JsonNode expectation)throws Exception{
  return preflight(schema,inputs,expectation,true,false);
 }
 private ObjectNode preflight(ObjectNode schema,JsonNode inputs,JsonNode expectation,boolean complete,boolean enforcePassthrough)throws Exception{
  ObjectNode result=object();ArrayNode errors=result.putArray("errors");
  if(!inputs.isObject()||inputs.toString().length()>262144)throw failure("LIMIT-001","Supply test inputs within 256 KiB.");
  // An expected input error must never authorise an override.
  String override=TestBindings.unexpected(schema,inputs);
  if(override!=null){
   error(errors,override,"","TEST-BINDING",TestBindings.REASON);
   result.put("valid",false);result.set("basis",basis(schema,inputs));return result;
  }
  for(JsonNode f:schema.path("fields")){String id=f.path("id").asText();validate(inputs.get(id),f.path("contract"),f.path("localTypes"),id,"",f.path("name").asText(),f.path("controls"),errors,complete&&(inputs.has(id)||!f.path("branchInput").asBoolean()),0);}
  if(expectation!=null&&!expectation.isNull()){
   if(ContractTestEvidence.inputError(expectation)){
    if(errors.size()==1&&ContractTestEvidence.matchesInput(expectation,errors.path(0))){
     result.set("inputError",errors.path(0));errors.removeAll();
    }else error(errors,"expected","","This test must produce exactly the selected input error at the selected field.");
   }else if(expectation.path("kind").asText().equals("rejection")){
    if(!ContractTestEvidence.knownRule(schema,expectation))error(errors,"expected","","Choose the exact rule and step expected to reject this input.");
   }else if(!expectation.path("present").isBoolean()||!expectation.path("present").asBoolean()&&expectation.hasNonNull("actual"))
    error(errors,"expected","","Specify a value or explicitly expect an absent result.");
   else{boolean present=expectation.path("present").asBoolean();if(!present&&schema.path("finalContract").path("min").asInt()>0)error(errors,"expected","","The contract requires a result.");if(present&&!expectation.hasNonNull("actual"))error(errors,"expected","","Supply the expected value, or explicitly expect no value.");if(present)validate(expectation.get("actual"),schema.path("finalContract"),schema.path("finalLocalTypes"),"expected","","Expected outcome",object(),errors,complete,0);
    if(present&&enforcePassthrough)for(JsonNode cp:schema.path("passthrough")){JsonNode v=walkInput(inputs,cp),expected=walkFields(expectation.path("actual"),cp.path("outputPath"));if(!Objects.equals(v,expected))error(errors,"expected",join(cp.path("outputPath")),"This outcome must use the value supplied in Inputs.");}
   }
  }
  result.put("valid",errors.isEmpty());result.set("basis",basis(schema,inputs));return result;
 }
 public static ObjectNode basis(JsonNode schema,JsonNode inputs){
  ObjectNode calculation=schema.path("executionDefinition").deepCopy();for(String k:List.of("name","revision","createdAt","contentHash","sourceComposition"))calculation.remove(k);
  for(JsonNode step:calculation.path("steps"))if(step.isObject())((ObjectNode)step).remove("name");
  if(ContractTestScope.local(schema))calculation.set("testScope",schema.path("testScope"));
  return object().put("inputsHash",hash(inputs)).put("calculationHash",hash(calculation)).put("policyHash",schema.path("policyHash").asText());
 }
 public static JsonNode walkFields(JsonNode value,JsonNode path){for(JsonNode p:path)value=value.path("fields").path(p.asText());return value;}
 public static JsonNode walkInput(JsonNode inputs,JsonNode cp){return walkFields(inputs.path(cp.path("inputId").asText()),cp.path("inputPath"));}
 private static String join(JsonNode path){List<String> ids=new ArrayList<>();path.forEach(p->ids.add(p.asText()));return String.join("/",ids);}
 private static void error(ArrayNode errors,String id,String path,String text){error(errors,id,path,"TEST-VALUE",text);}
 private static void error(ArrayNode errors,String id,String path,String code,String text){
  errors.addObject().put("inputId",id).put("path",path).put("code",code).put("message",text);
 }
 private void validate(JsonNode v,JsonNode p,JsonNode locals,String id,String path,String name,JsonNode controls,ArrayNode errors,boolean complete,int depth){
  if(depth>16){error(errors,id,path,"This value is nested too deeply.");return;}if(v==null||v.isMissingNode()){if(complete&&p.path("min").asInt(1)>0)error(errors,id,path,"TEST-REQUIRED","Supply "+name+".");return;}
  if(!p.path("max").asText("1").equals("1")){if(!v.isArray()){error(errors,id,path,"Supply a list for "+name+".");return;}if(complete&&v.size()<p.path("min").asInt())error(errors,id,path,"TEST-LIST-MIN","Add the required items for "+name+".");ObjectNode one=p.deepCopy();one.put("min",1).put("max",1);for(int i=0;i<v.size();i++)validate(v.get(i),one,locals,id,path+"/"+i,name,controls,errors,complete,depth+1);return;}
  JsonNode d=declaration(p,locals);if(d.path("kind").asText().equals("record")&&v.isObject()&&v.path("typeId").equals(d.path("id"))&&v.path("fields").isObject()){Set<String> keys=new HashSet<>();for(JsonNode f:d.path("fields")){String fid=f.path("id").asText();keys.add(fid);validate(v.path("fields").get(fid),f,locals,id,path.isEmpty()?fid:path+"/"+fid,f.path("name").asText(),controls,errors,complete,depth+1);}v.path("fields").fieldNames().forEachRemaining(fid->{if(!keys.contains(fid))error(errors,id,path,"This record contains an undeclared field.");});return;}
  var choices=controls.path("closedValues").path(path);
  if(choices.isArray() && v.isTextual() && !contains(choices,v.asText())){
   error(errors,id,path,"TEST-CHOICE",name+" must match one of the permitted choices: "+choices+".");
   return;
  }
  try{LocalDefinitions.portValue(v,p,locals,0);if(p.path("type").asText().equals("string")&&p.path("min").asInt(1)>0&&v.asText().isBlank())throw new IllegalArgumentException("Supply "+name+".");String leaf=path.substring(path.lastIndexOf('/')+1);if(controls.path(leaf).path("kind").asText().equals("currency")&&!contains(currencies(),v.asText()))throw new IllegalArgumentException("Choose a listed currency code.");}
  catch(Exception bad){String text=bad.getMessage();if(p.path("type").asText().equals("date"))text="Choose a valid date using the calendar (day, month and four-digit year).";error(errors,id,path,bad instanceof RuneFunctions.Failure f?f.code:"TEST-VALUE",text==null?"Supply a valid "+name+".":text.replaceFirst("^[A-Z][A-Z0-9-]+: *",""));}
 }
 private static boolean contains(JsonNode a,String text){for(JsonNode n:a)if(n.asText().equals(text))return true;return false;}
}
