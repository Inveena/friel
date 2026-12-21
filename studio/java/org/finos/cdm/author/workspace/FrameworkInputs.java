package org.finos.cdm.author.workspace;
import com.fasterxml.jackson.databind.JsonNode;import com.fasterxml.jackson.databind.node.*;import java.util.*;import java.nio.charset.StandardCharsets;import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
/** Versioned business-input metadata. Never a physical/CDM binding or execution implementation. */
public final class FrameworkInputs {
 public static final Set<String> TYPES=Set.of("number","int","boolean","string","date","record");
 public static final Set<String> ORIGINS=Set.of("agreement","position","market","lifecycle","prior-output","unclassified");
 public static String stable(String scope,String key){return UUID.nameUUIDFromBytes(("framework-input/1/"+scope+"/"+key).getBytes(StandardCharsets.UTF_8)).toString();}
 private static String text(JsonNode n,int max){if(!n.isTextual()||n.asText().length()>max)throw failure("FRAMEWORK-INPUT","Use bounded business input descriptions.");return n.asText().strip();}
 public static void validateStep(ObjectNode step){
  if(!step.has("inputContracts"))return;
  if(!step.path("inputContracts").isArray()||step.path("inputContracts").size()>32)throw failure("FRAMEWORK-INPUT","Use at most 32 business inputs.");
  Set<String> keys=new HashSet<>(),names=new HashSet<>();for(JsonNode raw:step.path("inputContracts")){closed(raw,"key","name","description","type","min","max","unit","businessScope","origin","sourceStep","sourceOutput","sourceField","evidence","fields","sourcing","agreementTerm");AgreementTermIdentity.check(raw);String key=text(raw.path("key"),80),name=text(raw.path("name"),120);if(!key.matches("[A-Za-z][A-Za-z0-9_]*")||!keys.add(key)||!names.add(name)||name.isBlank())throw failure("FRAMEWORK-INPUT","Business inputs need distinct identities and names.");port(raw);for(String k:List.of("description","evidence"))text(raw.path(k),600);text(raw.path("unit"),120);text(raw.path("businessScope"),120);if(!ORIGINS.contains(raw.path("origin").asText()))throw failure("FRAMEWORK-INPUT","Choose a business input category.");String prior=text(raw.path("sourceStep"),40);text(raw.path("sourceOutput"),120);if(!prior.isBlank()&&!raw.path("origin").asText().equals("prior-output"))throw failure("FRAMEWORK-INPUT","An internal connection must identify a previous output.");if(prior.isBlank()&&raw.path("origin").asText().equals("prior-output"))throw failure("FRAMEWORK-INPUT","Name the producing component for a calculated input.");
   if (raw.has("sourceField") && (prior.isBlank() || !text(raw.path("sourceField"), 80).matches("[A-Za-z][A-Za-z0-9_]*")))
    throw failure("FRAMEWORK-INPUT", "Name a declared field of an earlier step's result.");
  }
  Set<String> declared=new HashSet<>();for(JsonNode n:step.path("inputs"))declared.add(n.asText());if(!declared.equals(names))throw failure("FRAMEWORK-INPUT","Typed business inputs must match the proposed input names.");
  JsonNode result=step.path("outputContract");closed(result,"type","min","max","unit","businessScope","fields");port(result);text(result.path("unit"),120);text(result.path("businessScope"),120);
  if(!step.path("unresolvedRules").isArray()||step.path("unresolvedRules").size()>12)throw failure("FRAMEWORK-INPUT","Use a bounded list of unresolved calculation rules.");for(JsonNode n:step.path("unresolvedRules"))text(n,1000);
  FrameworkStepDesign.validate(step);step.put("frameworkVersion",step.has("operation")?"business-inputs/2":"business-inputs/1");
 }
 private static void port(JsonNode port) {
  cardinality(port);
  fields(port.path("fields"), port.path("type").asText(), 0);
 }

 private static void cardinality(JsonNode port) {
  if(!TYPES.contains(port.path("type").asText()) || !port.path("min").isInt()
      || !Set.of(0,1).contains(port.path("min").asInt()) || !Set.of("1","*").contains(port.path("max").asText()))
   throw failure("FRAMEWORK-INPUT","Declare a supported type and cardinality.");
 }

 private static void fields(JsonNode fields, String type, int level) {
  if(!fields.isArray() || fields.size()>16 || type.equals("record")!=!fields.isEmpty())
   throw failure("FRAMEWORK-INPUT","Record inputs need their declared fields.");
  Set<String> keys=new HashSet<>();
  for(JsonNode field:fields){
   closed(field,"key","name","type","min","max","origin","description","fields","agreementTerm");
   AgreementTermIdentity.check(field);
   if(field.has("origin")&&!ORIGINS.contains(field.path("origin").asText()))
    throw failure("FRAMEWORK-INPUT","Use a supported record-field business origin.");
   if(field.has("description"))text(field.path("description"),600);
   String key=text(field.path("key"),80);
   if(!key.matches("[A-Za-z][A-Za-z0-9_]*") || !keys.add(key) || text(field.path("name"),120).isBlank())
    throw failure("FRAMEWORK-INPUT","Declare distinct supported record fields.");
   cardinality(field);
   if(field.path("type").asText().equals("record")){
    if(level!=0) throw failure("FRAMEWORK-INPUT","Use a single level of records inside the initial source record.");
    fields(field.path("fields"),"record",level+1);
   }else if(field.has("fields")){
    throw failure("FRAMEWORK-INPUT","Declare child fields only on records.");
   }
  }
 }

 static String fieldType(String recordType, String field) {
  return field.isBlank() ? recordType : stable(recordType,"field-type/"+field);
 }

 public static void validatePlan(ObjectNode plan) {
  JsonNode planSteps = plan.path("steps");
  Map<String,JsonNode> steps = new LinkedHashMap<>();
  boolean typed = false;
  for (JsonNode step : planSteps) {
   steps.put(step.path("key").asText(), step);
   typed |= step.has("inputContracts");
  }
  if (typed && !plan.path("questions").isEmpty())
   throw failure("FRAMEWORK-INPUT", "Keep unresolved calculation rules with the affected component instead of a sourcing questionnaire.");

  Map<String,JsonNode> facts = new HashMap<>();
  for (JsonNode step : planSteps) {
   for (JsonNode port : step.path("inputContracts")) {
    String source = port.path("sourceStep").asText();
    if (!source.isBlank()) {
     validateConnection(step, port, steps.get(source));
     continue;
    }
    JsonNode existing = facts.putIfAbsent(port.path("key").asText(), port);
    if (existing != null && (!compatible(existing, port) || !existing.path("origin").equals(port.path("origin"))))
     throw failure("FRAMEWORK-INPUT", "A shared logical input key has conflicting business contracts.");
   }
  }

  if (plan.has("finalStep") && !steps.containsKey(plan.path("finalStep").asText()))
   throw failure("FRAMEWORK-DEPENDENCY", "Choose an existing component as the requested overall result.");
  List<JsonNode> ordered = new ArrayList<>();
  Set<String> done = new HashSet<>();
  while (ordered.size() < steps.size()) {
   boolean added = false;
   for (JsonNode step : planSteps) {
    String key = step.path("key").asText();
    if (done.contains(key)) continue;
    boolean ready = true;
    for (JsonNode dependency : step.path("dependencies")) if (!done.contains(dependency.asText())) ready = false;
    if (ready) {
     ordered.add(step);
     done.add(key);
     added = true;
    }
   }
   if (!added) throw failure("FRAMEWORK-DEPENDENCY", "Component dependencies are cyclic or unavailable.");
  }
  plan.putArray("steps").addAll(ordered);
 }

 private static void validateConnection(JsonNode consumer, JsonNode port, JsonNode producer) {
  String source = port.path("sourceStep").asText();
  String input = "Input “%s” in “%s”".formatted(port.path("name").asText(), consumer.path("name").asText());
  boolean dependency = false;
  for (JsonNode entry : consumer.path("dependencies")) if (entry.asText().equals(source)) dependency = true;
  if (producer == null || !dependency || !producer.path("output").asText().equals(port.path("sourceOutput").asText()))
   throw failure("FRAMEWORK-DEPENDENCY", input + " must name its producing step and result and list the step as a dependency.");
  ObjectNode output = producerPort(producer, port);
  if (compatible(output, port)) return;

  String result = "the result “%s” of “%s”".formatted(producer.path("output").asText(), producer.path("name").asText());
  if (!port.has("sourceField") && output.path("type").asText().equals("record")
      && output.path("max").asText().equals("1") && !port.path("type").asText().equals("record")) {
   StringJoiner fields = new StringJoiner(", ");
   for (JsonNode field : output.path("fields")) fields.add(field.path("key").asText());
   throw failure("FRAMEWORK-DEPENDENCY", input + " declares a " + port.path("type").asText()
       + " but " + result + " is a record. For an individual field, use {key, name, sourceStep, sourceField} with sourceStep "
       + source + " and choose one of its declared field keys: " + fields + ".");
  }
  throw failure("FRAMEWORK-DEPENDENCY", input + " must match the type, cardinality, unit and business meaning of " + result + ".");
 }

 /** Resolve the checked business shape before constructing native port identities. */
 static ObjectNode producerPort(JsonNode producer, JsonNode input) {
  if (!(producer.path("outputContract") instanceof ObjectNode declared))
   throw failure("FRAMEWORK-DEPENDENCY", "The earlier result needs a declared type.");
  ObjectNode output = declared.deepCopy();
  if (!input.has("sourceField")) return output;
  if (!output.path("type").asText().equals("record") || !output.path("max").asText().equals("1"))
   throw failure("FRAMEWORK-DEPENDENCY", "Reference a field on a single earlier record. Keep repeating records together.");
  for (JsonNode field : output.path("fields")) {
   if (!field.path("key").equals(input.path("sourceField"))) continue;
   output.set("type", field.path("type"));
   output.put("min", Math.min(output.path("min").asInt(), field.path("min").asInt()));
   output.set("max", field.path("max"));
   if (field.path("type").asText().equals("record")) output.set("fields",field.path("fields").deepCopy());
   else output.putArray("fields");
   return output;
  }
  throw failure("FRAMEWORK-DEPENDENCY", "The earlier result does not declare the selected field.");
 }
 public static boolean compatible(JsonNode a,JsonNode b){for(String key:List.of("type","min","max","unit","businessScope","fields"))if(!a.path(key).equals(b.path(key)))return false;return true;}
 public static String originLabel(String value){return switch(value){case "agreement"->"Agreement terms";case "position"->"Trade, position or collateral data";case "market"->"Market observation";case "lifecycle"->"Lifecycle information";case "prior-output"->"Earlier calculated result";default->"Business input";};}
 public static String inferOrigin(String name){String s=name.toLowerCase(Locale.ROOT);if(s.matches(".*(rate|price|fixing|observation).*"))return "market";if(s.matches(".*(balance|principal|quantity|notional|exposure|position).*"))return "position";if(s.matches(".*(date|period|settlement|event).*"))return "lifecycle";if(s.matches(".*(threshold|increment|currency|benchmark|basis|election|minimum transfer).*"))return "agreement";return "unclassified";}
 public static ArrayNode overview(JsonNode note){ArrayNode result=JSON.createArrayNode();if(note.path("inputContracts").isArray())for(JsonNode n:note.path("inputContracts")){ObjectNode row=n.deepCopy();row.put("originLabel",originLabel(row.path("origin").asText())).put("classification","suggested");result.add(row);}else for(JsonNode n:note.path("inputs"))result.addObject().put("name",n.asText()).put("origin",inferOrigin(n.asText())).put("originLabel",originLabel(inferOrigin(n.asText()))).put("classification","suggested");return result;}
 public static ObjectNode schema(){ObjectNode p=object();for(String k:List.of("key","name","description","type","max","unit","businessScope","origin","sourceStep","sourceOutput","evidence"))p.putObject(k).put("type","string");p.putObject("min").put("type","integer").putArray("enum").add(0).add(1);((ObjectNode)p.path("type")).putArray("enum").addAll((ArrayNode)JSON.valueToTree(new TreeSet<>(TYPES)));((ObjectNode)p.path("max")).putArray("enum").add("1").add("*");((ObjectNode)p.path("origin")).putArray("enum").addAll((ArrayNode)JSON.valueToTree(new TreeSet<>(ORIGINS)));p.set("fields",fieldsSchema());return shape(p);}
 /** Planning uses compact references for connected inputs and full declarations for boundary facts. */
 static ObjectNode planningInputSchema(ObjectNode boundary) {
  ObjectNode properties = (ObjectNode) boundary.path("properties");
  for (String key : List.of("sourceStep", "sourceOutput")) ((ObjectNode) properties.path(key)).putArray("enum").add("");
  Set<String> boundaryOrigins = new TreeSet<>(ORIGINS);
  boundaryOrigins.remove("prior-output");
  ((ObjectNode) properties.path("origin")).set("enum", JSON.valueToTree(boundaryOrigins));

  ObjectNode reference = object();
  for (String key : List.of("key", "name", "sourceStep")) reference.putObject(key).put("type", "string");
  ObjectNode fieldReference = reference.deepCopy();
  fieldReference.putObject("sourceField").put("type", "string");
  return object().set("anyOf", JSON.createArrayNode().add(boundary).add(shape(reference)).add(shape(fieldReference)));
 }
 public static ObjectNode outputSchema(){ObjectNode all=(ObjectNode)schema().path("properties").deepCopy();all.remove(List.of("key","name","description","origin","sourceStep","sourceOutput","evidence"));return shape(all);}
 public static ObjectNode fieldsSchema(){
  ObjectNode field=fieldProperties();
  ((ObjectNode)field.path("type")).putArray("enum").add("number").add("int").add("boolean").add("date").add("string");
  return object().put("type","array").put("maxItems",16).set("items",shape(field));
 }

 static ObjectNode planningFieldsSchema(){
  ObjectNode atomic=fieldProperties();
  atomic.set("agreementTerm", AgreementTermIdentity.schema());
  ((ObjectNode)atomic.path("type")).putArray("enum").add("number").add("int").add("boolean").add("string").add("date");
  ObjectNode record=fieldProperties();
  ((ObjectNode)record.path("type")).putArray("enum").add("record");
  record.set("fields",object().put("type","array").put("maxItems",16).set("items",shape(atomic.deepCopy())));
  ObjectNode item=object();
  item.putArray("anyOf").add(shape(atomic)).add(shape(record));
  return object().put("type","array").put("maxItems",16).set("items",item);
 }

 private static ObjectNode fieldProperties(){
  ObjectNode field=object();
  for(String key:List.of("key","name","type","max","origin","description"))field.putObject(key).put("type","string");
  ((ObjectNode)field.path("origin")).putArray("enum").addAll((ArrayNode)JSON.valueToTree(new TreeSet<>(ORIGINS)));
  ((ObjectNode)field.path("max")).putArray("enum").add("1").add("*");
  field.putObject("min").put("type","integer").putArray("enum").add(0).add(1);
  return field;
 }
 public static ObjectNode shape(ObjectNode p){ObjectNode out=object().put("type","object").put("additionalProperties",false);out.set("properties",p);ArrayNode required=out.putArray("required");p.fieldNames().forEachRemaining(required::add);return out;}
}
