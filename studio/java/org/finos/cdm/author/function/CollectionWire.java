package org.finos.cdm.author.function;
import org.finos.cdm.author.function.RuneFunctions.Failure;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.JSON;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.util.*;

/**
 * The generated record collapses [] and null. Carry an explicit, typed presence
 * value through the same assignment, branch and compiled function as the list.
 * The public declaration, occurrence IDs and saved values remain business data.
 */
public final class CollectionWire {
  private final ObjectNode step;
  private final Map<String,List<String>> records = new LinkedHashMap<>();
  private final Map<String,String> markers = new LinkedHashMap<>();
  private final Map<String,JsonNode> aliases = new HashMap<>();
  private final Set<String> optionalInputs = new HashSet<>();
  private final Map<String,String> supplied = new LinkedHashMap<>();
  private int ordinal;

  public CollectionWire(JsonNode proposal) {
    step = proposal.deepCopy();
    var rune = step.withObject("/rune");
    for (JsonNode type : rune.path("localTypes")) {
      if (!type.path("kind").asText().equals("record")) continue;
      List<String> fields = new ArrayList<>();
      for (var port : type.path("fields")) if (nullableList(port)) fields.add(id(port));
      if (fields.isEmpty()) continue;
      records.put(id(type), List.copyOf(fields));
      var ports = (ArrayNode)type.get("fields");
      for (var field : fields) markers.put(field, declare(ports, field));
    }
    int original=rune.path("conditions").size();
    ExactRules.prepare(rune);
    if(records.isEmpty()&&original==rune.path("conditions").size())return;
    for (int i=original;i<rune.path("conditions").size();i++){
      var guard=rune.path("conditions").get(i);
      checks.put(id(guard),guard.path("name").asText());
    }
    for (var in : rune.path("inputs")) if (nullableList(in)) optionalInputs.add(id(in));
    for (var alias : rune.path("aliases")) aliases.put(id(alias), alias.get("expression"));
    lower(rune);
    for (var e : supplied.entrySet()) declare(rune.withArray("inputs"), e.getKey());
    // Check both the public and compiled shapes, including identity collisions and resource limits.
    var check = ValueDefinitions.analyse(step);
    if (!check.findings().isEmpty()) throw invalid("Cannot preserve the declared list or precision on every route.");
  }

  public Map<String,String> supplied(){ return Map.copyOf(supplied); }

  public JsonNode definition() { return step; }
  private static String id(JsonNode n) { return n.path("id").asText(); }
  private static Failure invalid(String reason) { return new Failure(422, "LIST_PRESENCE", reason); }
  private static boolean nullableList(JsonNode p) {
    return ValueDefinitions.many(p) && p.path("min").asInt() == 0;
  }
  public static String generated(String basis) {
    return UUID.nameUUIDFromBytes(("friel.collection/1/"+basis).getBytes(StandardCharsets.UTF_8)).toString();
  }
  private static String declare(ArrayNode ports, String owner) {
    String id = generated(owner);
    ports.addObject().put("id",id).put("name","Supplied "+owner).put("type","boolean").put("min",1).put("max",1);
    return id;
  }
  private String occurrence() {
    if (++ordinal > 1024) throw invalid("Collection presence exceeds the expression budget.");
    return generated("expression/"+ordinal);
  }
  private ObjectNode node(String kind) {
    return JSON.createObjectNode().put("kind",kind).put("nodeId",occurrence());
  }
  private JsonNode use(JsonNode source) {
    if (source.isArray()) {
      var list = JSON.createArrayNode();
      for (var item : source) list.add(use(item));
      return list;
    }
    if (!source.isObject()) return source;
    // Never duplicate a lexical declaration under an existing identity.
    if (Set.of("filter","extract","group","switch").contains(source.path("kind").asText()))
      throw invalid("Name the collection condition once before using it in a list assignment.");
    ObjectNode copy = JSON.createObjectNode();
    source.properties().forEach(e -> {
      if (e.getKey().equals("nodeId") || e.getKey().equals("id")) copy.put(e.getKey(),occurrence());
      else copy.set(e.getKey(),use(e.getValue()));
    });
    return copy;
  }

  private ObjectNode present(JsonNode value, int depth) {
    if (depth>64) throw invalid("Collection presence is too deeply nested.");
    if (value == null) return node("boolean").put("value",false);
    return switch(value.path("kind").asText()) {
      case "empty" -> node("boolean").put("value",false);
      case "reference" -> {
        String input = value.path("inputId").asText();
        if (!optionalInputs.contains(input)) yield node("boolean").put("value",true);
        yield node("reference").put("inputId",supplied.computeIfAbsent(input, CollectionWire::generated));
      }
      case "field" -> {
        String marker = markers.get(value.path("fieldId").asText());
        if (marker == null) yield node("boolean").put("value",true);
        var read = node("field").put("fieldId",marker);
        read.set("value",use(value.get("value")));
        yield read;
      }
      case "alias" -> {
        var alias = aliases.get(value.path("aliasId").asText());
        if (alias==null) throw invalid("Missing collection calculation.");
        yield present(alias,depth+1);
      }
      case "if" -> {
        var choice = node("if");
        var rules = choice.putArray("rules");
        for (var arm : value.path("rules")) {
          var row = rules.addObject().put("id",occurrence());
          row.set("when",use(arm.get("when")));
          row.set("then",present(arm.get("then"),depth+1));
        }
        choice.set("otherwise",present(value.get("otherwise"),depth+1));
        yield choice;
      }
      case "extract","filter","group" -> present(value.get("source"),depth+1);
      case "item" -> node("boolean").put("value",true); // A bound group has at least one member.
      default -> throw invalid("Cannot establish whether the collection was supplied.");
    };
  }

  private void lower(JsonNode n) {
    if (!n.isContainerNode()) return;
    for (var child : n) lower(child);
    if (!"construct".equals(n.path("kind").asText())) return;
    var fields = records.get(n.path("typeId").asText());
    if (fields == null) return;
    var bindings = (ArrayNode)n.get("fields");
    var values = new HashMap<String,JsonNode>();
    for (var field : bindings) values.put(field.path("fieldId").asText(),field.get("expression"));
    for (var field : fields)
      bindings.addObject().put("fieldId",markers.get(field)).set("expression",present(values.get(field),0));
  }

  JsonNode inputs(JsonNode source) {
    ObjectNode values = source.deepCopy();
    if (records.isEmpty()) return values;
    for (var value : values) convert(value,true);
    supplied.forEach((id,marker) -> values.put(marker,source.has(id)));
    ValueDefinitions.validateInputs(step,values);
    return values;
  }

  private final Map<String,String> checks=new HashMap<>();
  JsonNode restore(JsonNode execution) {
    String reason=checks.get(execution.path("ownerId").asText());
    if(reason!=null&&"conditions".equals(execution.path("phase").asText())){
        ((ObjectNode)execution).put("phase","precision").put("code","PRECISION-001").put("message",reason);
    }
    if (execution.has("actual") && !records.isEmpty()) convert(execution.get("actual"),false);
    return execution;
  }

  private void convert(JsonNode value, boolean encode) {
    if (value.isArray()) {
      for (var entry : value) convert(entry,encode);
      return;
    }
    if (!value.path("fields").isObject()) return;
    var fields = (ObjectNode)value.get("fields");
    for (var child : fields) convert(child,encode);
    for (var field : records.getOrDefault(value.path("typeId").asText(),List.of())) {
      var marker = markers.get(field);
      if (encode) fields.put(marker,fields.has(field));
      else {
        JsonNode bit = fields.remove(marker);
        if (bit==null || !bit.isBoolean()) throw invalid("Missing evidence of collection presence.");
        if (!bit.booleanValue()) {
          if (fields.has(field) && (!fields.get(field).isArray() || !fields.get(field).isEmpty()))
            throw invalid("Collection contents disagree with the presence value.");
          fields.remove(field);
        } else if (!fields.has(field)) fields.putArray(field);
      }
    }
  }
}
