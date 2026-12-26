package org.friel.functions.v3;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/** Pure JSON boundary. A call never opens or changes a user file. */
public final class FunctionKit {
  public static final String ENGINE_VERSION = "1.2.0-rc.1";
  public static final String FORMAT = "friel.function/3";
  private static final int MAX_BYTES = 2 * 1024 * 1024;
  private static final List<String> OPERATIONS =
      List.of(
          "describeCapabilities",
          "readFunction",
          "writeFunction",
          "validateFunction",
          "runFunction",
          "generateRune",
          "verifyRune");
  static final ObjectMapper JSON =
      new ObjectMapper()
          .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
          .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
  private final ObjectNode response =
      JSON.createObjectNode()
          .put("ok", true)
          .put("engineVersion", ENGINE_VERSION)
          .put("format", FORMAT);
  private final Map<String, String> paths = new java.util.HashMap<>();
  private String where = "";
  private boolean running;

  private FunctionKit() {
    response.putArray("findings");
  }

  public static String invoke(String operation, String requestJson) {
    FunctionKit call = new FunctionKit();
    try {
      if (requestJson == null || requestJson.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES)
        throw new Failure(400, "LIMIT-001", "Supply a JSON request of at most 2 MiB.");
      call.process(operation, JSON.readTree(requestJson));
    } catch (Failure error) {
      String message = error.getMessage();
      if ("PROFILE-001".equals(error.code)) {
        if (message.startsWith("Unsupported scalar field:"))
          message = "The record contains a field this format cannot preserve.";
        else if (message.startsWith("Unsupported scalar operation:"))
          message = "Choose a supported expression for this node.";
        else if (message.startsWith("This rule is unavailable for"))
          message = "This constraint is unavailable for the selected type.";
      }
      call.finding(error.code, error.owner, message);
    } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
      call.finding("BAD_JSON", "", "Supply one JSON object with no duplicate keys.");
    } catch (Exception error) {
      if (Boolean.getBoolean("friel.functions.debug")) error.printStackTrace(System.err);
      call.finding("ENGINE_ERROR", "", "The engine could not complete this operation.");
    }
    return call.response.toString();
  }

  public static void main(String[] args) throws java.io.IOException {
    var bytes = System.in.readNBytes(MAX_BYTES + 1);
    String input;
    try {
      input =
          StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes)).toString();
    } catch (java.nio.charset.CharacterCodingException invalid) {
      input = "";
    }
    System.out.println(invoke(args.length == 1 ? args[0] : "", input));
  }

  private static String digest(String value) throws Exception {
    return HexFormat.of()
        .formatHex(
            MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
  }

  private void finding(String code, String nodeId, String message) {
    if (!nodeId.matches("[0-9a-f-]{36}")) nodeId = "";
    response
        .put("ok", false)
        .withArray("findings")
        .addObject()
        .put("code", code)
        .put("nodeId", nodeId)
        .put(
            "path",
            where.equals("/inputs") && !nodeId.isEmpty()
                ? where + "/" + nodeId
                : paths.getOrDefault(nodeId, where))
        .put("message", message);
    if (running && !response.has("outcome"))
      response.putObject("outcome").put("status", "EXECUTION_ERROR").put("message", message);
  }

  private void capabilities() {
    response.set("operations", JSON.valueToTree(OPERATIONS));
    var types = new TreeSet<>(ConnectedDefinitions.TYPES);
    response.set("types", JSON.valueToTree(types));
    var expressions = new TreeSet<>(types);
    expressions.addAll(ConnectedDefinitions.BINARY);
    expressions.addAll(ConnectedDefinitions.UNARY);
    expressions.addAll(
        List.of(
            "self",
            "field",
            "member",
            "construct",
            "item",
            "count",
            "sum",
            "min",
            "max",
            "onlyElement",
            "halfUp",
            "group",
            "groupKey",
            "filter",
            "extract",
            "reference",
            "alias",
            "result",
            "empty",
            "switch",
            "if"));
    response.set("expressions", JSON.valueToTree(expressions));
    response.put("runeVersion", "10.10.0").put("profile", "native-connected/9");
    response
        .putObject("limits")
        .put("inputs", 32)
        .put("depth", 32)
        .put("nodes", 1024)
        .put("namedRules", 64)
        .put("inputBytes", 262144)
        .put("requestBytes", MAX_BYTES);
    response
        .putObject("presence")
        .put("optional", "Omit the key")
        .put("null", false)
        .put("absentStatus", "ABSENT");
    response
        .putObject("precision")
        .put("number", "Exact decimal strings")
        .put("digits", 1000)
        .put("arithmetic", "Rune 10.10.0")
        .put("customRounding",true).put("roundingMode","HALF_UP").put("maxScale",18).put("scaledBits",96)
        .put("integerMinimum", "-999999999")
        .put("integerMaximum", "999999999");
  }

  // Object order has no meaning. Arrays, literal spellings and occurrence IDs do.
  private JsonNode canonical(JsonNode n, String pointer, int depth) {
    if (depth > 160) throw new Failure(400, "LIMIT-001", "The definition is too deeply nested.");
    if (n.isObject()) {
      if (n.has("id") || n.has("nodeId"))
        paths.putIfAbsent(n.path(n.has("id") ? "id" : "nodeId").asText(), pointer);
      var ordered = JSON.createObjectNode();
      var keys = new TreeSet<String>();
      n.fieldNames().forEachRemaining(keys::add);
      for (String key : keys)
        ordered.set(key, canonical(n.get(key), pointer + "/" + key, depth + 1));
      return ordered;
    }
    if (n.isArray()) {
      var ordered = JSON.createArrayNode();
      for (int i = 0; i < n.size(); i++)
        ordered.add(canonical(n.get(i), pointer + "/" + i, depth + 1));
      return ordered;
    }
    if (n.isFloatingPointNumber() || n.isNull())
      throw new Failure(
          400, "SCHEMA-001", "Use decimal strings for exact quantities and omit absent fields.");
    return n;
  }

  private void process(String operation, JsonNode request) throws Exception {
    if (!OPERATIONS.contains(operation))
      throw new Failure(400, "OPERATION", "Choose a supported API operation.");
    if (operation.equals("describeCapabilities")) {
      ConnectedDefinitions.closed(request);
      capabilities();
      return;
    }
    switch (operation) {
      case "runFunction" -> ConnectedDefinitions.closed(request, "definition", "inputs");
      case "verifyRune" -> ConnectedDefinitions.closed(request, "definition", "inputs", "source");
      default -> ConnectedDefinitions.closed(request, "definition");
    }
    var def = request.path("definition");
    where = "/definition";
    ConnectedDefinitions.closed(def, "format", "function");
    where = "/definition/format";
    if (!FORMAT.equals(def.path("format").textValue()))
      throw new Failure(
          400,
          "UNSUPPORTED_FORMAT",
          "Expected " + FORMAT + ". The original definition is unchanged.");
    where = "/definition/function";
    var canonical = canonical(def, "/definition", 0);
    var step = canonical.path("function");
    var analysis = ConnectedDefinitions.analyse(step);
    for (var item : analysis.findings())
      finding("RULE_INVALID", item.path("ownerId").asText(), item.path("message").asText());
    if (!response.path("ok").asBoolean()) return;
    var wire = new CollectionWire(step);
    var compiled = wire.definition();
    response.put("definitionDigest", digest(canonical.toString()));
    if (operation.equals("validateFunction")) {
      response.set("expressionTypes", analysis.types());
      return;
    }
    if (operation.equals("readFunction") || operation.equals("writeFunction")) {
      response.set("definition", canonical);
      return;
    }
    var source = new ConnectedRuneExecution(true).emit(compiled, 1);
    String sourceDigest = digest(source.rune());
    response.put("sourceDigest", sourceDigest);
    if (operation.equals("generateRune")) {
      response.put("source", source.rune()).set("nodeMap", source.sourceMap());
      return;
    }
    boolean verify = operation.equals("verifyRune");
    if (verify) {
      response.put("verified", false);
      where = "/source";
      if (!source.rune().equals(request.path("source").textValue()))
        throw new Failure(
            400, "SOURCE_MISMATCH", "Use the exact Rune generated from this function revision.");
    }
    var inputs = request.path("inputs");
    where = "/inputs";
    try {
      ConnectedDefinitions.validateInputs(step, inputs);
    } catch (Failure invalid) {
      response
          .putObject("outcome")
          .put("status", "INPUT_ERROR")
          .put("message", invalid.getMessage());
      throw invalid;
    }
    running = true;
    where = "/definition/function";
    var encoded = wire.inputs(inputs);
    var nativeSource = new ConnectedRuneExecution().emit(compiled, 1);
    var nativeOutcome = outcome(step, wire.restore(RuneRunner.run(compiled, encoded, nativeSource)));
    response.set("outcome", nativeOutcome);
    if (failed(nativeOutcome)) return;
    if (verify) {
      // A separate JVM, compilation and class directory ensure exported text is executed.
      response.remove("outcome");
      var exportedOutcome = outcome(step, wire.restore(RuneRunner.run(compiled, encoded, source)));
      response.set("outcome", exportedOutcome);
      if (failed(exportedOutcome)) return;
      if (!nativeOutcome.equals(exportedOutcome))
        throw new Failure(
            422, "OUTCOME_MISMATCH", "The two compiled functions returned different outcomes.");
      response
          .put("verified", true)
          .put("runeVersion", "10.10.0")
          .put("nativeSourceDigest", digest(nativeSource.rune()))
          .put("outcomeDigest", digest(exportedOutcome.toString()))
          .put("inputsDigest", digest(canonical(inputs, "/inputs", 0).toString()));
    }
  }

  private boolean failed(JsonNode outcome) {
    String status = outcome.path("status").asText();
    if (!Set.of("INPUT_ERROR", "EXECUTION_ERROR").contains(status)) return false;
    finding(status, outcome.path("nodeId").asText(), outcome.path("message").asText());
    return true;
  }

  private ObjectNode outcome(JsonNode step, JsonNode raw) {
    var result = JSON.createObjectNode();
    result.set("checks", raw.path("nativeChecks"));
    if (raw.path("status").asText().equals("COMPLETED")) {
      boolean present = raw.path("present").asBoolean();
      result
          .put("status", present ? "RESULT" : "ABSENT")
          .put("type", raw.path("outputType").asText());
      if (present) result.set("value", raw.path("actual"));
    } else {
      String phase = raw.path("phase").asText(), id = raw.path("ownerId").asText();
      if (phase.equals("precision"))
        return result.put("status","EXECUTION_ERROR").put("code","PRECISION-001")
            .put("message",raw.path("message").asText());
      if (!id.isEmpty() && Set.of("conditions", "postconditions").contains(phase)) {
        for (var rule : step.path("rune").path(phase)) {
          if (id.equals(rule.path("id").asText()))
            return result
                .put("status", "REJECTED")
                .put("conditionId", id)
                .put("phase", phase)
                .put("message", rule.path("name").asText());
        }
        throw new Failure(500, "CONDITION_ID", "A rejected condition had no declared identity.");
      } else {
        String message =
            switch (phase) {
              case "input" -> "The supplied value violates its declared constraints.";
              case "output" -> "The calculated result violates its declared constraints.";
              case "infrastructure" -> "The generated validators or the runtime were unavailable.";
              default -> "The calculation could not be completed for these values.";
            };
        result
            .put("status", phase.equals("input") ? "INPUT_ERROR" : "EXECUTION_ERROR")
            .put("nodeId", id)
            .put("message", message);
      }
    }
    return result;
  }
}
