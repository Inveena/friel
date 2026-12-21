package org.friel.functions.v3;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.google.inject.*;
import com.rosetta.model.lib.RosettaModelObject;
import com.rosetta.model.lib.expression.ComparisonResult;
import com.rosetta.model.lib.functions.*;
import com.rosetta.model.lib.path.RosettaPath;
import com.rosetta.model.lib.validation.*;
import java.math.BigDecimal;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.function.Supplier;

/** Exact typed transport and invocation of real generated validators. No expression evaluator. */
public final class ConnectedRuneInvocation {
  private static final ObjectMapper J = new ObjectMapper();

  private static final class BridgeFailure extends RuntimeException {
    BridgeFailure(String message) {
      super(message);
    }
  }

  private static final class NativeFailure extends RuntimeException {
    final String phase, owner;

    NativeFailure(String phase, String owner, String message) {
      super(message);
      this.phase = phase;
      this.owner = owner;
    }
  }

  private final JsonNode request, locals;
  private final String namespace;
  private final ArrayNode evidence;
  private Injector injector;
  private int validationEntries, encodedNodes;

  private ConnectedRuneInvocation(JsonNode request, ArrayNode evidence) {
    this.request = request;
    locals = request.path("localTypes");
    namespace = request.path("entryClass").asText().split("\\.functions\\.")[0];
    this.evidence = evidence;
  }

  private static String symbol(String prefix, String id) {
    return prefix + "_" + id.replace("-", "");
  }

  private String base(String type) {
    return LocalTypes.base(type, locals);
  }

  private JsonNode declaration(String type) {
    JsonNode d = LocalTypes.declaration(locals, base(type));
    if (d == null) throw new BridgeFailure("The exact local declaration is unavailable");
    return d;
  }

  private Class<?> type(String declared) throws Exception {
    String type = base(declared);
    return switch (type) {
      case "number" -> BigDecimal.class;
      case "int" -> Integer.class;
      case "string" -> String.class;
      case "boolean" -> Boolean.class;
      case "date" -> com.rosetta.model.lib.records.Date.class;
      case "time" -> LocalTime.class;
      case "dateTime" -> LocalDateTime.class;
      case "zonedDateTime" -> ZonedDateTime.class;
      default -> Class.forName(namespace + "." + symbol("T", type));
    };
  }

  private static String method(String prefix, JsonNode owner, JsonNode field) {
    String value =
        owner == null ? symbol("v", field.path("id").asText()) : LocalTypes.property(owner, field);
    return prefix + Character.toUpperCase(value.charAt(0)) + value.substring(1);
  }

  private static boolean many(JsonNode p) {
    return p.path("max").asText().equals("*") || p.path("max").asInt() > 1;
  }

  private Class<?> parameter(JsonNode p) throws Exception {
    return many(p) ? List.class : type(p.path("type").asText());
  }

  private Object decodePort(JsonNode p, JsonNode value, int depth) throws Exception {
    if (!many(p)) return decode(p.path("type").asText(), value, depth);
    if (value == null) return null;
    if (!value.isArray() || value.size() > 1024)
      throw new BridgeFailure("Supply a List within the1024-item limit");
    List<Object> out = new ArrayList<>();
    for (JsonNode item : value) out.add(decode(p.path("type").asText(), item, depth));
    return out;
  }

  private JsonNode encodePort(JsonNode p, Object value, int depth) throws Exception {
    if (!many(p)) return encode(p.path("type").asText(), value, depth);
    if (value == null) return J.nullNode();
    if (!(value instanceof List<?> list) || list.size() > 1024)
      throw new NativeFailure(
          "output",
          p.path("id").asText(),
          "List result exceeds1024 items or differs from its declaration");
    if (++encodedNodes > 4096)
      throw new NativeFailure("output", "", "The result exceeds4096 value nodes");
    ArrayNode out = J.createArrayNode();
    for (Object item : list) {
      if (item == null) throw new BridgeFailure("Native List contains an absent item");
      out.add(encode(p.path("type").asText(), item, depth));
    }
    return out;
  }

  private Object decode(String declared, JsonNode value, int depth) throws Exception {
    if (depth > 16) throw new BridgeFailure("Local value nesting limit");
    if (value == null) return null;
    if (value.isNull()) throw new BridgeFailure("Supplied null is not an absent value");
    String type = base(declared);
    if (LocalTypes.TEMPORAL.contains(type)) return LocalTypes.temporal(type, value.asText());
    return switch (type) {
      case "number" -> new BigDecimal(value.asText().strip());
      case "int" -> Integer.valueOf(value.asText());
      case "string" -> {
        if (!value.isTextual()) throw new BridgeFailure("Expected Text");
        yield value.asText();
      }
      case "boolean" -> {
        if (!value.isBoolean()) throw new BridgeFailure("Expected Boolean");
        yield value.asBoolean();
      }
      default -> {
        JsonNode d = declaration(type);
        Class<?> cls = type(type);
        if (d.path("kind").asText().equals("enum")) {
          if (!value.path("enumId").asText().equals(type))
            throw new BridgeFailure("Foreign enum identity");
          String member = value.path("memberId").asText();
          boolean known = false;
          for (JsonNode m : d.path("members"))
            if (m.path("id").asText().equals(member)) known = true;
          if (!known) throw new BridgeFailure("Unknown enum member");
          yield cls.getMethod("fromDisplayName", String.class).invoke(null, symbol("M", member));
        }
        if (!value.path("typeId").asText().equals(type) || !value.path("fields").isObject())
          throw new BridgeFailure("Foreign structured identity");
        Object builder = cls.getMethod("builder").invoke(null);
        if (d.path("kind").asText().equals("record"))
          builder.getClass().getMethod("setFrielPresent", Boolean.class).invoke(builder, true);
        for (JsonNode f : LocalTypes.fields(d))
          builder
              .getClass()
              .getMethod(method("set", d, f), parameter(f))
              .invoke(
                  builder,
                  decodePort(f, value.path("fields").get(f.path("id").asText()), depth + 1));
        yield builder.getClass().getMethod("build").invoke(builder);
      }
    };
  }

  private JsonNode encode(String declared, Object value, int depth) throws Exception {
    if (depth > 16 || ++encodedNodes > 4096)
      throw new NativeFailure("output", "", "The result exceeds the local value resource limit");
    if (value == null) return J.nullNode();
    String type = base(declared);
    if (!type(type).isInstance(value))
      throw new BridgeFailure("Native output differs from its declared type");
    if (LocalTypes.TEMPORAL.contains(type)) {
      String text = LocalTypes.temporalText(type, value);
      LocalTypes.temporal(type, text);
      return J.getNodeFactory().textNode(text);
    }
    return switch (type) {
      case "number" -> {
        BigDecimal n = (BigDecimal) value;
        if (n.stripTrailingZeros().precision() > 1000 || Math.abs(n.scale()) > 1000)
          throw new NativeFailure(
              "output",
              request.path("output").path("id").asText(),
              "Number resource limit exceeded");
        yield J.getNodeFactory().textNode(n.toPlainString());
      }
      case "int" -> {
        int n = (Integer) value;
        if (n < -999999999 || n > 999999999)
          throw new NativeFailure(
              "output",
              request.path("output").path("id").asText(),
              "Whole number resource limit exceeded");
        yield J.getNodeFactory().textNode(Integer.toString(n));
      }
      case "string" -> {
        String text = (String) value;
        if (text.length() > 4096)
          throw new NativeFailure(
              "output", request.path("output").path("id").asText(), "Text resource limit exceeded");
        yield J.getNodeFactory().textNode(text);
      }
      case "boolean" -> J.getNodeFactory().booleanNode((Boolean) value);
      default -> {
        JsonNode d = declaration(type);
        if (d.path("kind").asText().equals("enum")) {
          String member = null;
          for (JsonNode m : d.path("members")) {
            Object candidate =
                type(type)
                    .getMethod("fromDisplayName", String.class)
                    .invoke(null, symbol("M", m.path("id").asText()));
            if (candidate == value) member = m.path("id").asText();
          }
          if (member == null) throw new BridgeFailure("Unrecognised native enum value");
          yield J.createObjectNode().put("enumId", type).put("memberId", member);
        }
        ObjectNode record = J.createObjectNode().put("typeId", type),
            fields = record.putObject("fields");
        for (JsonNode f : LocalTypes.fields(d)) {
          Object child = type(type).getMethod(method("get", d, f)).invoke(value);
          if (child != null) fields.set(f.path("id").asText(), encodePort(f, child, depth + 1));
        }
        yield record;
      }
    };
  }

  private static int valueBudget(JsonNode n) {
    int count = 1;
    if (n.isContainerNode())
      for (JsonNode child : n) {
        count += valueBudget(child);
        if (count > 4096) return count;
      }
    return count;
  }

  @SuppressWarnings({"unchecked", "rawtypes"})
  private void validate(
      String name,
      RosettaModelObject value,
      List<JsonNode> fields,
      JsonNode declaration,
      String phase,
      int depth)
      throws Exception {
    if (depth > 16) throw new BridgeFailure("Local validation nesting limit");
    JsonNode conditions =
        declaration == null ? J.createArrayNode() : declaration.path("conditions");
    boolean choice = declaration != null && declaration.path("kind").asText().equals("choice");
    int ruleCount = choice ? 1 : conditions.size();
    ValidatorFactory factory = injector.getInstance(ValidatorFactory.Default.class);
    var meta = value.metaData();
    List<Validator> validators = new ArrayList<>();
    validators.add(meta.validator(factory));
    validators.add(meta.typeFormatValidator(factory));
    List<? extends Validator<?>> rules = (List) meta.dataRules(factory);
    if (rules == null || rules.size() != ruleCount)
      throw new BridgeFailure("Missing native data/choice-rule validators");
    validators.addAll((List) rules);
    for (int i = 0; i < validators.size(); i++) {
      if (++validationEntries > 2048)
        throw new NativeFailure(
            phase, "", "This value exceeds the native validation resource limit");
      Validator validator = validators.get(i);
      if (validator == null || validator.getClass().getName().contains("NoOp"))
        throw new BridgeFailure("Missing/no-op native validator");
      List<ValidationResult<?>> results =
          validator.getValidationResults(RosettaPath.valueOf(name), value);
      int required =
          i == 0
              ? (int)
                  fields.stream()
                      .filter(f -> f.path("min").asInt() > 0 || !f.path("max").asText().equals("*"))
                      .count()
              : i == 1
                  ? (int) fields.stream().filter(f -> LocalTypes.formatRule(f, locals)).count()
                  : 1;
      if (i == 0 && declaration != null && declaration.path("kind").asText().equals("record"))
        required++;
      if (results == null || results.size() != required)
        throw new BridgeFailure("Missing native validation obligations");
      String owner =
          i >= 2
              ? (choice
                  ? declaration.path("id").asText()
                  : conditions.path(i - 2).path("id").asText())
              : "";
      evidence
          .addObject()
          .put("phase", phase)
          .put("type", name)
          .put("ownerId", owner)
          .put("validator", validator.getClass().getName())
          .put("checks", results.size());
      for (ValidationResult<?> result : results)
        if (!result.isSuccess()) {
          String message = result.getFailureReason().orElse("Native validation failed");
          for (JsonNode f : fields) {
            String property =
                declaration == null
                    ? symbol("v", f.path("id").asText())
                    : LocalTypes.property(declaration, f);
            if (message.contains(property)) {
              owner = f.path("id").asText();
              message = message.replace(property, f.path("name").asText());
            }
          }
          if (i >= 2)
            message =
                (choice
                        ? "Choose exactly one alternative"
                        : conditions.path(i - 2).path("name").asText())
                    + ": "
                    + message;
          throw new NativeFailure(phase, owner, message);
        }
    }
    Class<?> cls = value.getType();
    for (JsonNode f : fields) {
      String childType = base(f.path("type").asText());
      if (LocalTypes.BUILTINS.contains(childType)) continue;
      JsonNode d = declaration(childType);
      if (!Set.of("record", "choice").contains(d.path("kind").asText())) continue;
      Object child = cls.getMethod(method("get", declaration, f)).invoke(value);
      if (child == null) continue;
      List<JsonNode> nested = LocalTypes.fields(d);
      if (many(f)) {
        for (Object item : (List<?>) child) {
          if (!(item instanceof RosettaModelObject))
            throw new BridgeFailure("Invalid native structured item");
          validate(symbol("T", childType), (RosettaModelObject) item, nested, d, phase, depth + 1);
        }
      } else
        validate(symbol("T", childType), (RosettaModelObject) child, nested, d, phase, depth + 1);
    }
  }

  private void carrier(String name, List<JsonNode> ports, List<Object> values, String phase)
      throws Exception {
    Class<?> cls = Class.forName(namespace + "." + name);
    Object builder = cls.getMethod("builder").invoke(null);
    for (int i = 0; i < ports.size(); i++)
      builder
          .getClass()
          .getMethod(method("set", null, ports.get(i)), parameter(ports.get(i)))
          .invoke(builder, values.get(i));
    RosettaModelObject model =
        (RosettaModelObject) builder.getClass().getMethod("build").invoke(builder);
    validate(name, model, ports, null, phase, 0);
  }

  public static void main(String[] args) throws Exception {
    JsonNode request = J.readTree(Path.of(args[0]).toFile());
    ObjectNode result = J.createObjectNode();
    ArrayNode validations = result.putArray("nativeValidation"),
        checks = result.putArray("nativeChecks");
    try {
      String entry = request.path("entryClass").asText();
      if (!entry.matches(
          "friel\\.local\\.f_[a-f0-9]{32}\\.r_[1-9][0-9]*\\.functions\\.F_[A-Za-z0-9_]{1,80}"))
        throw new BridgeFailure("Invalid native entry identity");
      ConnectedRuneInvocation bridge = new ConnectedRuneInvocation(request, validations);
      int[] checkIndex = {0};
      ConditionValidator recorder =
          new ConditionValidator() {
            private final DefaultConditionValidator delegate = new DefaultConditionValidator();

            @Override
            public void validate(Supplier<ComparisonResult> predicate, String message) {
              int i = checkIndex[0]++;
              JsonNode d = request.path("checks").path(i);
              if (d.isMissingNode()) throw new BridgeFailure("Unexpected native function check");
              ObjectNode observed =
                  checks
                      .addObject()
                      .put("id", d.path("id").asText())
                      .put("phase", d.path("phase").asText());
              try {
                delegate.validate(predicate, message);
                observed.put("passed", true);
              } catch (ConditionValidator.ConditionException failure) {
                observed.put("passed", false);
                throw new NativeFailure(
                    d.path("phase").asText(),
                    d.path("id").asText(),
                    d.path("name").asText() + ": " + failure.getMessage());
              }
            }
          };
      ModelObjectValidator modelValidator =
          new ModelObjectValidator() {
            public <T extends RosettaModelObject> void validate(Class<T> cls, T value) {
              if (value == null) return;
              String local = cls.getSimpleName();
              JsonNode d = null;
              for (JsonNode candidate : bridge.locals)
                if (Set.of("record", "choice").contains(candidate.path("kind").asText())
                    && symbol("T", candidate.path("id").asText()).equals(local)) d = candidate;
              if (d == null) throw new BridgeFailure("Undeclared native validation type");
              try {
                bridge.validate(local, value, LocalTypes.fields(d), d, "output", 0);
              } catch (RuntimeException e) {
                throw e;
              } catch (Exception e) {
                throw new BridgeFailure("Native tree validation unavailable: " + e.getMessage());
              }
            }

            public <T extends RosettaModelObject> void validate(
                Class<T> cls, List<? extends T> values) {
              if (values != null) for (T value : values) validate(cls, value);
            }
          };
      bridge.injector =
          Guice.createInjector(
              new AbstractModule() {
                protected void configure() {
                  bind(ConditionValidator.class).toInstance(recorder);
                  bind(ModelObjectValidator.class).toInstance(modelValidator);
                }
              });
      List<Class<?>> signature = new ArrayList<>();
      List<Object> values = new ArrayList<>();
      List<JsonNode> ports = new ArrayList<>();
      for (JsonNode p : request.path("ports")) {
        ports.add(p);
        signature.add(bridge.parameter(p));
        values.add(bridge.decodePort(p, request.path("inputs").get(p.path("id").asText()), 0));
      }
      if (!ports.isEmpty()) bridge.carrier("InputValues", ports, values, "input");
      Object function = bridge.injector.getInstance(Class.forName(entry));
      Object value =
          function
              .getClass()
              .getMethod("evaluate", signature.toArray(Class<?>[]::new))
              .invoke(function, values.toArray());
      if (checkIndex[0] != request.path("checks").size())
        throw new BridgeFailure("A declared native function check was not executed");
      JsonNode output = request.path("output");
      bridge.carrier("OutputValue", List.of(output), Collections.singletonList(value), "output");
      JsonNode actual = bridge.encodePort(output, value, 0);
      if (valueBudget(actual) > 4096)
        throw new NativeFailure(
            "output", output.path("id").asText(), "The result exceeds4096 value nodes");
      if (actual.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 262144)
        throw new NativeFailure("output", output.path("id").asText(), "The result exceeds256 KiB");
      result
          .put("status", "COMPLETED")
          .put("present", value != null)
          .put("outputType", output.path("type").asText())
          .put("entryClass", entry)
          .set("actual", actual);
    } catch (Throwable failure) {
      Throwable cause = failure;
      while (cause.getCause() != null && !(cause instanceof NativeFailure))
        cause = cause.getCause();
      result.remove(List.of("actual", "present"));
      boolean infrastructure =
          cause instanceof BridgeFailure || cause instanceof ReflectiveOperationException;
      result
          .put("status", "FAILED")
          .put(
              "phase",
              cause instanceof NativeFailure n
                  ? n.phase
                  : infrastructure ? "infrastructure" : "execution")
          .put(
              "code",
              cause instanceof NativeFailure
                  ? "NATIVE-VALIDATION-001"
                  : infrastructure ? "ISOLATION-001" : "EXECUTION-001")
          .put(
              "message",
              cause instanceof NativeFailure
                  ? cause.getMessage()
                  : cause.getClass().getSimpleName() + ": " + cause.getMessage());
      if (cause instanceof NativeFailure n) result.put("ownerId", n.owner);
    }
    Files.writeString(Path.of(args[1]), result.toString());
  }
}
