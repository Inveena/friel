package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
import static org.finos.cdm.author.function.NativeConnectionValues.*;
import java.util.*;
import java.nio.charset.StandardCharsets;

/** Declared implementation gaps and explicit typed test substitutes; never executable financial rules. */
public final class WorkflowPlaceholders {
 private WorkflowPlaceholders(){}
 @FunctionalInterface public interface Resolver {ObjectNode resolve(JsonNode reference)throws Exception;}
 public static boolean is(JsonNode node){return node.path("kind").asText().equals("placeholder");}
 public static int count(JsonNode definition){int n=0;for(JsonNode node:definition.path("steps"))if(is(node))n++;return n;}
 public static boolean contains(JsonNode definition){return contains(definition,0);}
 private static boolean contains(JsonNode definition,int depth){if(depth>4)return true;for(JsonNode node:definition.path("steps"))if(is(node)||node.has("childDefinition")&&contains(node.path("childDefinition"),depth+1))return true;return false;}
 private static String stable(String seed){return UUID.nameUUIDFromBytes(seed.getBytes(StandardCharsets.UTF_8)).toString();}
 public static void project(ObjectNode definition,JsonNode planning){
  for(JsonNode value:definition.path("steps"))if(!value.has("function")&&!value.has("childDefinition")){
   ObjectNode node=(ObjectNode)value;String oid=node.path("occurrenceId").asText();JsonNode note=planning.path("components").path(oid);node.put("kind","placeholder");ObjectNode spec=node.putObject("placeholder");
   spec.put("description",note.path("description").asText("Implementation still to be defined for "+node.path("name").asText()+"."));ArrayNode inputs=spec.putArray("inputs");for(JsonNode input:note.path("inputs"))inputs.add(input.deepCopy());
   String classification=note.path("capability").path("kind").asText(note.path("draftability").path("kind").asText());String reason=Set.of("operation_unavailable","external_data","review_required").contains(classification)?note.path("capability").path("reason").asText(note.path("limitation").asText("Implementation is still to be supplied.")):"No executable function has been produced for this step. Supply its implementation; simulation uses an explicit assumed output.";spec.put("reason",reason);spec.putArray("localTypes");spec.putObject("output").put("id",stable(oid+"/placeholder-output")).put("name",note.path("output").asText("Result")).put("type","").put("min",1).put("max",1);
  }
 }
 private static String normal(String text){return text.strip().toLowerCase(Locale.ROOT).replaceAll("\\s+"," ");}
 private static boolean declaredDependency(JsonNode notes,String occurrence){for(JsonNode dep:notes.path("dependencies"))if(dep.asText().equals(occurrence))return true;return false;}
 /** Only a unique declared dependency and an exact output/input label establish this proposed mapping. */
 public static void connect(ObjectNode definition,JsonNode planning,JsonNode original,Resolver resolver)throws Exception{
  Map<String,ObjectNode> placeholders=new LinkedHashMap<>();for(JsonNode node:definition.path("steps"))if(is(node))placeholders.put(node.path("occurrenceId").asText(),(ObjectNode)node);
  Map<String,List<JsonNode>> desired=new HashMap<>();Map<String,List<ObjectNode>> candidates=new HashMap<>();
  for(JsonNode node:definition.path("steps"))if(node.has("function")){
   ObjectNode fn=resolver.resolve(node.path("function"));JsonNode note=planning.path("components").path(node.path("occurrenceId").asText());
   for(JsonNode port:fn.path("step").path("rune").path("inputs")){
    String pid=port.path("id").asText();JsonNode read=node.path("reads").path(pid);if(!read.path("kind").asText().equals("input"))continue;boolean explicit=false;for(JsonNode binding:original.path("instruction").path("bindings"))if(binding.path("destination").path("occurrenceId").equals(node.path("occurrenceId"))&&binding.path("destination").path("inputPortId").equals(port.path("id")))explicit=true;if(explicit)continue;
    List<ObjectNode> matching=new ArrayList<>();for(JsonNode producer:definition.path("steps"))if(declaredDependency(note,producer.path("occurrenceId").asText())){
     String outputName;if(is(producer))outputName=producer.path("placeholder").path("output").path("name").asText();else if(producer.has("function"))outputName=resolver.resolve(producer.path("function")).path("step").path("rune").path("output").path("name").asText();else continue;
     if(normal(outputName).equals(normal(port.path("name").asText())))matching.add((ObjectNode)producer);
    }
    if(matching.size()!=1||!is(matching.get(0)))continue;ObjectNode producer=matching.get(0);String oid=producer.path("occurrenceId").asText();desired.computeIfAbsent(oid,k->new ArrayList<>()).add(port);ObjectNode candidate=object().put("consumer",node.path("occurrenceId").asText()).put("port",pid);candidates.computeIfAbsent(oid,k->new ArrayList<>()).add(candidate);
   }
  }
  for(var entry:desired.entrySet()){
   JsonNode first=entry.getValue().get(0);String type=first.path("type").asText();boolean exact=LocalTypes.BUILTINS.contains(type)&&first.path("max").isIntegralNumber()&&first.path("max").asInt()==1;for(JsonNode p:entry.getValue())if(!p.path("type").asText().equals(type)||!p.path("max").isIntegralNumber()||p.path("max").asInt()!=1)exact=false;if(!exact)continue;
   ObjectNode producer=placeholders.get(entry.getKey()),spec=(ObjectNode)producer.path("placeholder"),output=(ObjectNode)spec.path("output");output.put("type",type);spec.put("typeProvenance","Declared downstream input type; source mapping follows one named planning dependency.");
   for(ObjectNode candidate:candidates.get(entry.getKey()))for(JsonNode consumer:definition.path("steps"))if(consumer.path("occurrenceId").equals(candidate.path("consumer"))){((ObjectNode)consumer.path("reads")).set(candidate.path("port").asText(),source(producer));((ObjectNode)consumer).withObject("/mappingProvenance").put(candidate.path("port").asText(),"Proposed from the exact named output of a declared placeholder dependency; review through simulation.");}
  }
 }
 public static ObjectNode source(JsonNode node){ObjectNode source=object().put("kind","output").put("occurrenceId",node.path("occurrenceId").asText()).put("outputPortId",node.path("placeholder").path("output").path("id").asText());source.putArray("fieldPath");return source;}
 public static Contract contract(JsonNode node){validate(node);return new Contract(node.path("placeholder").path("output"),JSON.createArrayNode(),node.path("occurrenceId").asText());}
 public static void validate(JsonNode node){
  JsonNode spec=node.path("placeholder");closed(spec,"description","inputs","output","localTypes","reason","typeProvenance");
  if(!spec.path("description").isTextual()||spec.path("description").asText().isBlank()||spec.path("description").asText().length()>600||!spec.path("reason").isTextual()||spec.path("reason").asText().length()>1000)throw failure("PLACEHOLDER-001","Describe what this placeholder will do and why implementation is pending.");
  if(!spec.path("inputs").isArray()||spec.path("inputs").size()>32)throw failure("PLACEHOLDER-001","Declare at most 32 expected input names.");for(JsonNode input:spec.path("inputs"))if(!input.isTextual()||input.asText().isBlank()||input.asText().length()>120)throw failure("PLACEHOLDER-001","Use a short name for each expected placeholder input.");
  if(!spec.path("localTypes").isArray()||!spec.path("localTypes").isEmpty())throw failure("PLACEHOLDER-TYPE-001","Choose a supported scalar or list output for this simulation. Implement custom structured types in a function before execution.");
  JsonNode output=spec.path("output");closed(output,"id","name","type","min","max");uuid(output.path("id").asText());if(!output.path("name").isTextual()||output.path("name").asText().isBlank()||output.path("name").asText().length()>120)throw failure("PLACEHOLDER-001","Name the placeholder's output.");
  if(!LocalTypes.BUILTINS.contains(output.path("type").asText()))throw failure("PLACEHOLDER-TYPE-001","Choose the output type for "+node.path("name").asText()+" before simulating it.");
  if(!output.path("min").isIntegralNumber()||!output.path("min").canConvertToInt()||output.path("min").asInt()<0||output.path("min").asInt()>1||!output.path("max").isIntegralNumber()||!output.path("max").canConvertToInt()||output.path("max").asInt()<1||output.path("max").asInt()>1000)throw failure("CARDINALITY-001","Choose an optional or required single result, or a list bounded to at most 1,000 items.");
 }
 private static void validateValue(JsonNode node,JsonNode supplied){
  closed(supplied,"present","actual");if(!supplied.path("present").isBoolean())throw failure("SIMULATION-001","Choose supplied or absent for each simulated output.");Contract contract=contract(node);
  if(supplied.path("present").asBoolean()){
   if(!supplied.has("actual"))throw failure("SIMULATION-001","Supply the simulated output value.");JsonNode actual=supplied.path("actual");LocalDefinitions.portValue(actual,contract.port(),contract.locals(),0);if(contract.many()&&(actual.size()<contract.min()||actual.size()>contract.max()))throw failure("CARDINALITY-001","The simulated list does not fit its declared item bounds.");
  }else if(supplied.has("actual")||contract.min()>0)throw failure("REQUIRED-001","Only an optional placeholder output can be simulated as absent.");
 }
 public static void validateSimulation(JsonNode definition,JsonNode simulation){
  closed(simulation,"outputs");if(!simulation.path("outputs").isObject()||simulation.toString().length()>262144)throw failure("LIMIT-001","Supply named placeholder outputs within 256 KiB.");Map<String,JsonNode> allowed=new LinkedHashMap<>();for(JsonNode node:definition.path("steps"))if(is(node))allowed.put(node.path("occurrenceId").asText(),node);
  if(allowed.isEmpty())throw failure("SIMULATION-001","Simulation only substitutes declared placeholders; implemented calculations always execute normally.");simulation.path("outputs").fieldNames().forEachRemaining(id->{if(!allowed.containsKey(id))throw failure("SIMULATION-001","A simulated output refers to an implemented, removed or out-of-scope step.");});for(var entry:allowed.entrySet()){if(!simulation.path("outputs").has(entry.getKey()))throw failure("REQUIRED-001","Supply a simulated output for "+entry.getValue().path("name").asText()+".");validateValue(entry.getValue(),simulation.path("outputs").path(entry.getKey()));}
 }
 public static ObjectNode outcome(JsonNode node,JsonNode supplied){validateValue(node,supplied);ObjectNode out=object().put("status","SIMULATED").put("simulated",true).put("present",supplied.path("present").asBoolean()).put("outputType",node.path("placeholder").path("output").path("type").asText());if(supplied.has("actual"))out.set("actual",supplied.path("actual").deepCopy());return out;}
 public static void recovered(JsonNode ticket,JsonNode node,JsonNode row){
  if(is(node)){if(!ticket.has("simulation")||!row.path("status").asText().equals("SIMULATED")||!row.path("simulated").asBoolean()||!row.path("outcome").equals(outcome(node,ticket.path("simulation").path("outputs").path(node.path("occurrenceId").asText()))))throw failure("PIN-001","The recovered placeholder evidence differs from this exact simulation.");}
  else if(row.path("status").asText().equals("SIMULATED")||row.path("simulated").asBoolean())throw failure("PIN-001","An implemented function cannot be restored as a simulated placeholder.");
 }
}
