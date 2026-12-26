package org.friel.functions.v3;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.math.BigDecimal;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Closed Rune scalar/local-structure admission and editor diagnostics. Never evaluates expressions.
 */
public final class ConnectedDefinitions {
  private static final ObjectMapper J = new ObjectMapper();
  public static final Set<String> TYPES = LocalTypes.BUILTINS;
  public static final Set<String> BINARY =
      Set.of(
          "add",
          "subtract",
          "multiply",
          "divide",
          "concat",
          "eq",
          "ne",
          "lt",
          "le",
          "gt",
          "ge",
          "and",
          "or");
  public static final Set<String> UNARY = Set.of("not", "exists", "absent");

  public record Info(String type, boolean optional, int min, int max) {
    Info(String type, boolean optional) {
      this(type, optional, optional ? 0 : 1, 1);
    }

    boolean many() {
      return max < 0 || max > 1;
    }
  }

  private final Map<String, Info> groupKeys = new LinkedHashMap<>();
  private final Map<String, Info> items = new LinkedHashMap<>();

  public static boolean many(JsonNode declaration) {
    return declaration.path("max").asText().equals("*") || declaration.path("max").asInt() > 1;
  }

  private static int maximum(JsonNode declaration) {
    return declaration.path("max").asText().equals("*") ? -1 : declaration.path("max").asInt();
  }

  private Info declared(JsonNode p) {
    return new Info(
        base(p.path("type").asText()),
        p.path("min").asInt() == 0,
        p.path("min").asInt(),
        maximum(p));
  }

  public record Analysis(ArrayNode findings, ObjectNode types) {}

  private final Set<String> ids = new HashSet<>();
  private final Map<String, Info> inputs = new LinkedHashMap<>(), aliases = new LinkedHashMap<>();
  private final ArrayNode findings = J.createArrayNode();
  private final ObjectNode types = J.createObjectNode();
  private int count, proofVisits;
  private boolean revisiting, checkingCondition;
  private final Map<String, JsonNode> aliasBodies = new LinkedHashMap<>();
  private Info output;
  private String outputId;
  private final Map<String, JsonNode> declarations = new LinkedHashMap<>();
  private String selfType;
  private final Set<String> selfFieldBases = new HashSet<>();
  private final Map<String, Integer> localDepths = new HashMap<>();
  private final Set<String> depthFindings = new HashSet<>();

  private ConnectedDefinitions() {}

  public static Analysis analyse(JsonNode step) {
    return new ConnectedDefinitions().inspect(step);
  }

  public static void closed(JsonNode n, String... keys) {
    if (!n.isObject()) throw fail("SCHEMA-001", "A structured record is required.", "");
    Set<String> allowed = Set.of(keys);
    n.fieldNames()
        .forEachRemaining(
            k -> {
              if (!allowed.contains(k))
                throw fail("PROFILE-001", "Unsupported scalar field: " + k, "");
            });
  }

  public static Failure fail(String code, String message, String owner) {
    return new Failure(400, code, message, owner);
  }

  private void own(JsonNode n) {
    if (revisiting) return;
    String id = n.asText();
    try {
      if (!UUID.fromString(id).toString().equals(id)) throw new Exception();
    } catch (Exception e) {
      throw fail("IDENTITY-001", "A valid stable identity is required.", id);
    }
    if (!ids.add(id))
      throw fail("IDENTITY-001", "Duplicate declaration, rule or expression identity.", id);
  }

  private void finding(String id, String text) {
    findings.addObject().put("ownerId", id).put("message", text);
  }

  private void name(JsonNode value, String owner, int length, boolean required) {
    if (!value.isTextual() || value.asText().length() > length)
      throw fail("INPUT-001", "Use text within the supported length.", owner);
    if (required && value.asText().isBlank()) finding(owner, "Name this value.");
  }

  private Analysis inspect(JsonNode s) {
    closed(s, "id", "name", "purpose", "rune");
    own(s.path("id"));
    String id = s.path("id").asText();
    name(s.path("name"), id, 120, true);
    name(s.path("purpose"), id, 2000, false);
    if (s.path("name").asText().equals("Untitled function"))
      finding(id, "Give this function a name.");
    if (s.path("purpose").asText().isBlank()) finding(id, "Describe what this function does.");
    JsonNode r = s.path("rune");
    closed(
        r,
        "inputs",
        "output",
        "localTypes",
        "aliases",
        "conditions",
        "set",
        "additions",
        "postconditions");
    for (String a :
        List.of("inputs", "localTypes", "aliases", "conditions", "additions", "postconditions"))
      if (!r.path(a).isArray())
        throw fail("SCHEMA-001", "A declaration list is required: " + a, id);
    localDeclarations(r.path("localTypes"));
    if (r.path("inputs").size() > 32
        || r.path("aliases").size() + r.path("conditions").size() + r.path("postconditions").size()
            > 64)
      throw fail("LIMIT-001", "Use at most 32 inputs and 64 named calculations/checks.", id);
    inspectLocalConditions();
    for (JsonNode p : r.path("inputs")) inputs.put(p.path("id").asText(), port(p));
    output = port(r.path("output"));
    outputId = r.path("output").path("id").asText();
    Set<String> present = new HashSet<>(), aliasPresence = new HashSet<>();
    for (JsonNode c : r.path("conditions")) aliasPresence.addAll(established(c.path("expression")));
    for (JsonNode a : r.path("aliases")) {
      closed(a, "id", "name", "expression");
      own(a.path("id"));
      name(a.path("name"), a.path("id").asText(), 120, true);
      Info info = expression(a.path("expression"), aliasPresence, false, 0);
      aliases.put(a.path("id").asText(), info);
      aliasBodies.put(a.path("id").asText(), a.path("expression"));
    }
    for (JsonNode c : r.path("conditions")) {
      check(c, present, false);
      present.addAll(established(c.path("expression")));
    }
    JsonNode set = r.path("set");
    closed(set, "id", "target", "expression");
    own(set.path("id"));
    if (!set.path("target").asText().equals(outputId))
      throw fail(
          "REF-001", "The assignment must target the declared result.", set.path("id").asText());
    Info actual = expression(set.path("expression"), present, false, 0);
    compatible(actual, output, set.path("expression").path("nodeId").asText());
    if (r.path("additions").size() > 32)
      throw fail("LIMIT-001", "Use at most32 list additions.", id);
    for (JsonNode add : r.path("additions")) {
      closed(add, "id", "target", "expression");
      own(add.path("id"));
      if (!add.path("target").asText().equals(outputId) || !output.many())
        throw fail(
            "REF-001", "Add items only to the declared List output.", add.path("id").asText());
      Info appended = expression(add.path("expression"), present, false, 0);
      if (!appended.type().isEmpty() && !appended.type().equals(output.type()))
        finding(add.path("id").asText(), "Add items of the output's declared type.");
    }
    for (JsonNode c : r.path("postconditions")) {
      check(c, present, true);
      present.addAll(established(c.path("expression")));
    }
    return new Analysis(findings, types);
  }

  private String base(String type) {
    try {
      return LocalTypes.base(type, localArray());
    } catch (IllegalArgumentException e) {
      if (depthFindings.add(type)) finding(type, e.getMessage());
      return "";
    }
  }

  private ArrayNode localArray() {
    ArrayNode out = J.createArrayNode();
    declarations.values().forEach(out::add);
    return out;
  }

  private List<JsonNode> fields(JsonNode d) {
    return d == null ? List.of() : LocalTypes.fields(d);
  }

  private void localDeclarations(JsonNode locals) {
    if (locals.size() > 32) throw fail("LIMIT-001", "Use at most32 local types.", "");
    for (JsonNode d : locals) {
      String k = d.path("kind").asText();
      switch (k) {
        case "record" -> closed(d, "id", "kind", "name", "fields", "conditions");
        case "enum" -> closed(d, "id", "kind", "name", "members");
        case "choice" -> closed(d, "id", "kind", "name", "alternatives");
        case "typeAlias" -> closed(d, "id", "kind", "name", "type", "constraints");
        default ->
            throw fail("PROFILE-001", "Choose a supported local type.", d.path("id").asText());
      }
      own(d.path("id"));
      name(d.path("name"), d.path("id").asText(), 120, true);
      declarations.put(d.path("id").asText(), d);
    }
    int count = 0;
    for (JsonNode d : locals) {
      String id = d.path("id").asText(), kind = d.path("kind").asText();
      if (kind.equals("record")) {
        if (!d.path("fields").isArray() || !d.path("conditions").isArray())
          throw fail("SCHEMA-001", "Group fields/rules must be lists.", id);
        if (d.path("fields").isEmpty()) finding(id, "Add a field to this group.");
        for (JsonNode f : d.path("fields")) {
          if (++count > 128)
            throw fail("LIMIT-001", "Use at most128 local attributes/options.", id);
          port(f);
        }
      } else if (kind.equals("enum")) {
        if (!d.path("members").isArray()) throw fail("SCHEMA-001", "Options must be a list.", id);
        if (d.path("members").isEmpty()) finding(id, "Add an option.");
        for (JsonNode m : d.path("members")) {
          if (++count > 128)
            throw fail("LIMIT-001", "Use at most128 local attributes/options.", id);
          closed(m, "id", "name", "description");
          own(m.path("id"));
          name(m.path("name"), m.path("id").asText(), 120, true);
          if (m.has("description")) name(m.path("description"), m.path("id").asText(), 2000, false);
        }
      } else if (kind.equals("choice")) {
        if (!d.path("alternatives").isArray())
          throw fail("SCHEMA-001", "Choice alternatives must be a list.", id);
        if (d.path("alternatives").size() < 2)
          finding(id, "Add at least two distinct structured alternatives.");
        Set<String> targets = new HashSet<>();
        for (JsonNode a : d.path("alternatives")) {
          closed(a, "id", "type");
          own(a.path("id"));
          if (++count > 128)
            throw fail("LIMIT-001", "Use at most128 local attributes/options.", id);
          String target = base(a.path("type").asText());
          JsonNode value = declarations.get(target);
          if (value == null || !value.path("kind").asText().equals("record"))
            finding(
                a.path("id").asText(), "Choose an existing group of fields for this alternative.");
          if (!targets.add(target))
            finding(
                a.path("id").asText(), "Each alternative must have a different underlying type.");
        }
      } else {
        String target = d.path("type").asText();
        if (!TYPES.contains(target) && !declarations.containsKey(target))
          finding(id, "Choose an existing underlying type.");
        if (declarations.containsKey(target)
            && declarations.get(target).path("kind").asText().equals("typeAlias")
            && !d.path("constraints").isEmpty())
          finding(
              id,
              "Reuse the fixed named type without adding parameters; edit its underlying"
                  + " declaration to change rules.");
        constraints(d);
      }
    }
    for (JsonNode d : locals) localDepth(d.path("id").asText(), new HashSet<>());
  }

  private int localDepth(String id, Set<String> visiting) {
    if (localDepths.containsKey(id)) return localDepths.get(id);
    if (!visiting.add(id)) {
      if (depthFindings.add(id)) finding(id, "Local types cannot be recursive.");
      return 17;
    }
    int depth = 0;
    JsonNode d = declarations.get(id);
    if (d != null) {
      List<String> dependencies = new ArrayList<>();
      for (JsonNode f : fields(d)) dependencies.add(f.path("type").asText());
      if (d.path("kind").asText().equals("typeAlias")) dependencies.add(d.path("type").asText());
      for (String dependency : dependencies)
        if (declarations.containsKey(dependency))
          depth = Math.max(depth, 1 + localDepth(dependency, visiting));
    }
    visiting.remove(id);
    localDepths.put(id, depth);
    if (depth >= 16 && depthFindings.add(id))
      finding(id, "Local types exceed sixteen nesting levels.");
    return depth;
  }

  private void inspectLocalConditions() {
    for (JsonNode d : declarations.values())
      if (d.path("kind").asText().equals("record")) {
        selfType = d.path("id").asText();
        for (JsonNode c : d.path("conditions")) check(c, new HashSet<>(), false);
      }
    selfType = null;
  }

  private static String key(JsonNode e) {
    if (e.path("kind").asText().equals("self")) return "self";
    if (e.path("kind").asText().equals("item")) return "item:" + e.path("itemId").asText();
    if (e.path("kind").asText().equals("result")) return "result:" + e.path("outputId").asText();
    if (!Set.of("reference", "alias", "field").contains(e.path("kind").asText()))
      return "node:" + e.path("nodeId").asText();
    if (e.path("kind").asText().equals("field"))
      return key(e.path("value")) + "/" + e.path("fieldId").asText();
    return e.path("kind").asText()
        + ":"
        + e.path(e.path("kind").asText().equals("reference") ? "inputId" : "aliasId").asText();
  }

  private Info port(JsonNode p) {
    closed(p, "id", "name", "type", "min", "max", "constraints");
    own(p.path("id"));
    String id = p.path("id").asText();
    name(p.path("name"), id, 120, true);
    String type = p.path("type").asText();
    if (!TYPES.contains(type) && !declarations.containsKey(type)) {
      try {
        UUID.fromString(type);
      } catch (Exception e) {
        throw fail("PROFILE-001", "Choose a supported local or built-in type.", id);
      }
      finding(id, "Choose an existing local type.");
    }
    if (!p.path("min").isInt()
        || p.path("min").asInt() < 0
        || p.path("min").asInt() > 1024
        || !(p.path("max").isInt() && p.path("max").asInt() >= 1 && p.path("max").asInt() <= 1024
            || p.path("max").isTextual() && p.path("max").asText().equals("*"))
        || maximum(p) >= 0 && p.path("min").asInt() > maximum(p))
      throw fail(
          "PROFILE-001",
          "Choose a minimum from0 to1024 and a compatible maximum from1 to1024, or no maximum.",
          id);
    if (declarations.containsKey(type)
        && declarations.get(type).path("kind").asText().equals("typeAlias")
        && !p.path("constraints").isMissingNode()
        && !p.path("constraints").isEmpty())
      finding(id, "The named type has fixed rules. Edit that type to change its rules.");
    constraints(p);
    return declared(p);
  }

  private void constraints(JsonNode p) {
    JsonNode c = p.path("constraints");
    String id = p.path("id").asText(), type = base(p.path("type").asText());
    if (c.isMissingNode()) return;
    Set<String> allowed =
        switch (type) {
          case "number" -> Set.of("digits", "fractionalDigits", "min", "max");
          case "int" -> Set.of("digits", "min", "max");
          case "string" -> Set.of("minLength", "maxLength", "pattern");
          default -> Set.of();
        };
    if (!c.isObject()) throw fail("SCHEMA-001", "Constraint rules must be a record.", id);
    c.fieldNames()
        .forEachRemaining(
            k -> {
              if (!allowed.contains(k))
                throw fail("PROFILE-001", "This rule is unavailable for " + type + ": " + k, id);
            });
    try {
      for (String k : List.of("digits", "fractionalDigits", "minLength", "maxLength"))
        if (c.has(k)) {
          String t = c.path(k).asText();
          if (!t.matches("[0-9]{1,4}"))
            throw new IllegalArgumentException("Enter a whole number for " + k + ".");
          int n = Integer.parseInt(t);
          int max = type.equals("int") ? 9 : k.endsWith("Length") ? 4096 : 1000,
              min = Set.of("digits", "fractionalDigits").contains(k) ? 1 : 0;
          if (k.equals("fractionalDigits") && n == 0)
            throw new IllegalArgumentException(
                "Zero decimal places uses native bounded-integer execution and is unavailable for"
                    + " Number here. Use Whole number for values/comparisons, or omit this rule for"
                    + " Number arithmetic.");
          if (n < min || n > max)
            throw new IllegalArgumentException(k + " must be between " + min + " and " + max + ".");
        }
      if (c.has("digits")
          && c.has("fractionalDigits")
          && c.path("fractionalDigits").asInt() >= c.path("digits").asInt())
        throw new IllegalArgumentException("Decimal places must be less than total digits.");
      if (c.has("minLength")
          && c.has("maxLength")
          && c.path("minLength").asInt() > c.path("maxLength").asInt())
        throw new IllegalArgumentException("Minimum length cannot exceed maximum length.");
      BigDecimal min = c.has("min") ? numeric(c.path("min"), type, id) : null,
          max = c.has("max") ? numeric(c.path("max"), type, id) : null;
      if (min != null && max != null && min.compareTo(max) > 0)
        throw new IllegalArgumentException("Minimum cannot exceed maximum.");
      if (c.has("pattern")) {
        if (!c.path("pattern").isTextual() || c.path("pattern").asText().length() > 256)
          throw new IllegalArgumentException("Use a pattern of at most 256 characters.");
        Pattern.compile(c.path("pattern").asText());
      }
    } catch (IllegalArgumentException e) {
      finding(id, e.getMessage());
    }
  }

  private void check(JsonNode c, Set<String> present, boolean post) {
    closed(c, "id", "name", "expression");
    own(c.path("id"));
    String id = c.path("id").asText();
    name(c.path("name"), id, 120, true);
    checkingCondition = true;
    Info i;
    try {
      i = expression(c.path("expression"), present, post, 0);
    } finally {
      checkingCondition = false;
    }
    compatible(i, new Info("boolean", false), id);
  }

  private Info expression(JsonNode e, Set<String> present, boolean post, int depth) {
    if (depth > 32 || (!revisiting && ++count > 1024))
      throw fail(
          "LIMIT-001",
          "Use at most 1024 values/rules and 32 nesting levels.",
          e.path("nodeId").asText());
    own(e.path("nodeId"));
    String id = e.path("nodeId").asText(), k = e.path("kind").asText();
    Info info;
    if (BINARY.contains(k)) {
      if (k.equals("divide") && "platform".equals(e.path("quotient").textValue())) {
        closed(e, "nodeId", "kind", "left", "right", "quotient");
      } else {
        closed(e, "nodeId", "kind", "left", "right");
      }
      Info a = expression(e.path("left"), present, post, depth + 1),
          b =
              expression(
                  e.path("right"),
                  branchPresence(
                      present, e.path("left"), k.equals("and"), Set.of("and", "or").contains(k)),
                  post,
                  depth + 1);
      String wanted =
          Set.of("and", "or").contains(k) ? "boolean" : k.equals("concat") ? "string" : a.type();
      if (Set.of("add", "subtract", "multiply", "divide").contains(k)
          || Set.of("eq", "ne", "lt", "le", "gt", "ge").contains(k)
              && Set.of("int", "number").contains(a.type())
              && Set.of("int", "number").contains(b.type())) wanted = "number";
      if (a.many() || b.many())
        finding(id, "Choose a single value, or use a List operation first.");
      if (!wanted.isEmpty()) {
        compatible(a, new Info(wanted, false), id);
        compatible(b, new Info(wanted, false), id);
      }
      if (Set.of("eq", "ne").contains(k)
          && declarations.containsKey(a.type())
          && Set.of("record", "choice").contains(declarations.get(a.type()).path("kind").asText()))
        finding(id, "Compare individual fields of a group.");
      if (Set.of("lt", "le", "gt", "ge").contains(k)
          && !Set.of("number", "int", "date", "zonedDateTime", "").contains(a.type()))
        finding(
            id,
            "Order two compatible numbers, dates or zoned dates. Time and local date/time support"
                + " equality only.");
      info =
          new Info(
              Set.of("eq", "ne", "lt", "le", "gt", "ge", "and", "or").contains(k)
                  ? "boolean"
                  : wanted,
              false);
    } else if (UNARY.contains(k)) {
      closed(e, "nodeId", "kind", "value");
      Info a = expression(e.path("value"), present, post, depth + 1);
      if (e.path("value").path("kind").asText().equals("self"))
        finding(id, "Select a field of this group.");
      if (k.equals("not")) compatible(a, new Info("boolean", false), id);
      info = new Info("boolean", false);
    } else
      switch (k) {
        case "halfUp" -> {
          closed(e,"nodeId","kind","scale","value");
          if(!e.path("scale").isTextual()||!e.path("scale").asText().matches("(?:[0-9]|1[0-8])"))
              finding(id,"Give the agreed decimal places, from 0 to 18.");
          var operand=expression(e.path("value"),present,post,depth+1);
          compatible(operand,new Info("number",false),id);
          if(operand.many())finding(id,"Round a single number.");
          info=new Info("number",false);
        }
        case "self" -> {
          closed(e, "nodeId", "kind");
          if (selfType == null || !selfFieldBases.contains(id)) {
            finding(id, "Choose a field directly from this group.");
            info = new Info("", true);
          } else info = new Info(selfType, false);
        }
        case "field" -> {
          closed(e, "nodeId", "kind", "value", "fieldId");
          if (e.path("value").path("kind").asText().equals("self"))
            selfFieldBases.add(e.path("value").path("nodeId").asText());
          Info parent = expression(e.path("value"), present, post, depth + 1);
          JsonNode declaration = declarations.get(parent.type()), field = null;
          if (declaration != null && declaration.path("kind").asText().equals("record"))
            for (JsonNode f : declaration.path("fields"))
              if (f.path("id").asText().equals(e.path("fieldId").asText())) field = f;
          if (field == null) {
            finding(id, "Choose an existing field of this group.");
            info = new Info("", true);
          } else {
            if (parent.many()) finding(id, "Transform each item to select a field from a List.");
            boolean absent =
                (parent.optional() || field.path("min").asInt() == 0) && !present.contains(key(e));
            info =
                new Info(
                    base(field.path("type").asText()),
                    absent,
                    absent ? 0 : field.path("min").asInt(),
                    maximum(field));
          }
        }
        case "member" -> {
          closed(e, "nodeId", "kind", "enumId", "memberId");
          String enumId = e.path("enumId").asText();
          JsonNode declaration = declarations.get(enumId);
          boolean found = false;
          if (declaration != null && declaration.path("kind").asText().equals("enum"))
            for (JsonNode member : declaration.path("members"))
              if (member.path("id").asText().equals(e.path("memberId").asText())) found = true;
          if (!found) finding(id, "Choose an existing defined value.");
          info = new Info(enumId, false);
        }
        case "construct" -> {
          closed(e, "nodeId", "kind", "typeId", "fields");
          String type = base(e.path("typeId").asText());
          JsonNode declaration = declarations.get(type);
          if (!e.path("fields").isArray())
            throw fail("SCHEMA-001", "Construction fields must be an ordered list.", id);
          Set<String> supplied = new HashSet<>();
          for (JsonNode binding : e.path("fields")) {
            closed(binding, "fieldId", "expression");
            String fieldId = binding.path("fieldId").asText();
            if (!supplied.add(fieldId))
              throw fail("REF-001", "A result field can be populated only once.", id);
            JsonNode field = null;
            if (declaration != null)
              for (JsonNode f : fields(declaration))
                if (f.path("id").asText().equals(fieldId)) field = f;
            Info value = expression(binding.path("expression"), present, post, depth + 1);
            if (field == null) finding(id, "Choose an existing result field.");
            else
              compatible(
                  value, declared(field), binding.path("expression").path("nodeId").asText());
          }
          if (declaration == null
              || !Set.of("record", "choice").contains(declaration.path("kind").asText()))
            finding(id, "Choose an existing structure for this result.");
          else if (declaration.path("kind").asText().equals("choice")) {
            if (supplied.size() != 1) finding(id, "Choose exactly one alternative to construct.");
          } else
            for (JsonNode field : declaration.path("fields"))
              if (field.path("min").asInt() > 0 && !supplied.contains(field.path("id").asText()))
                finding(id, "Supply result field " + field.path("name").asText() + ".");
          info = new Info(type, false);
        }
        case "groupKey" -> {
          closed(e, "nodeId", "kind", "groupId");
          info = groupKeys.get(e.path("groupId").asText());
          if (info == null) {
            finding(id, "Choose the identifier of a group in the current calculation.");
            info = new Info("", true);
          }
        }
        case "item" -> {
          closed(e, "nodeId", "kind", "itemId");
          Info bound = items.get(e.path("itemId").asText());
          if (bound == null) {
            finding(id, "Choose the current item inside its own List operation.");
            info = new Info("", true);
          } else info = bound;
        }
        case "count", "sum", "min", "max", "onlyElement" -> {
          closed(e, "nodeId", "kind", "value");
          Info source = expression(e.path("value"), present, post, depth + 1);
          if (!source.many() && !source.type().isEmpty())
            finding(id, "Choose a List for this operation.");
          if (k.equals("count")) info = new Info("int", false);
          else if (Set.of("sum","min","max").contains(k)) {
            if (!source.type().isEmpty() && !source.type().equals("number"))
              finding(id, "Choose multiple numeric values.");
            info=new Info("number",!k.equals("sum") && source.min()==0);}else{boolean checked = present.contains("one:" + key(e.path("value")));
            info = new Info(source.type(), !checked);
          }
        }
        case "group" -> {
          closed(e, "nodeId", "kind", "source", "itemId", "key", "groupId", "expression");
          Info source = expression(e.path("source"), present, post, depth + 1);
          if (!source.many()) finding(id, "Group a List of records or values.");
          String item = e.path("itemId").asText(), group = e.path("groupId").asText();
          own(e.path("itemId"));
          own(e.path("groupId"));
          Info key;
          Info prior = items.put(item, new Info(source.type(), false));
          try {
            key = expression(e.path("key"), present, post, depth + 1);
          } finally {
            if (prior == null) items.remove(item);
            else items.put(item, prior);
          }
          if (key.optional() || key.many() || !Set.of("string", "int", "date").contains(key.type()))
            finding(
                id, "Choose one required Text, Whole number or Date identifier for each group.");
          Info body;
          Info previousKey = groupKeys.put(group, key);
          prior = items.put(group, new Info(source.type(), false, 1, source.max()));
          try {
            body = expression(e.path("expression"), present, post, depth + 1);
          } finally {
            if (previousKey == null) groupKeys.remove(group);
            else groupKeys.put(group, previousKey);
            if (prior == null) items.remove(group);
            else items.put(group, prior);
          }
          if (body.many()) finding(id, "Return one result per group.");
          info = new Info(body.type(), true, 0, source.max());
        }
        case "filter", "extract" -> {
          closed(
              e,
              "nodeId",
              "kind",
              "source",
              "itemId",
              k.equals("filter") ? "predicate" : "expression");
          Info source = expression(e.path("source"), present, post, depth + 1);
          if (!source.many() && !source.type().isEmpty())
            finding(id, "Choose a List for this operation.");
          String item = e.path("itemId").asText();
          own(e.path("itemId"));
          Info previous = items.put(item, new Info(source.type(), false));
          Info body;
          try {
            body =
                expression(
                    e.path(k.equals("filter") ? "predicate" : "expression"),
                    present,
                    post,
                    depth + 1);
          } finally {
            if (previous == null) items.remove(item);
            else items.put(item, previous);
          }
          if (k.equals("filter")) {
            compatible(body, new Info("boolean", false), id);
            info = new Info(source.type(), true, 0, source.max());
          } else {
            if (body.many())
              finding(id, "Return one value per item; nested List flattening is unavailable.");
            info =
                new Info(
                    body.type(),
                    source.min() == 0 || body.optional(),
                    body.optional() ? 0 : source.min(),
                    source.max());
          }
        }
        case "hole" -> {
          closed(e, "nodeId", "kind");
          finding(id, "Choose a value for this unfinished expression.");
          info = new Info("", true);
        }
        case "reference", "alias" -> {
          String key = k.equals("reference") ? "inputId" : "aliasId";
          closed(e, "nodeId", "kind", key);
          String ref = e.path(key).asText();
          Info found = (k.equals("reference") ? inputs : aliases).get(ref);
          if (found == null) {
            finding(
                id,
                k.equals("reference")
                    ? "Choose an existing input."
                    : "Choose an earlier named calculation; forward and cyclic references are"
                          + " unavailable.");
            info = new Info("", true);
          } else {
            if (k.equals("alias") && checkingCondition && aliasBodies.containsKey(ref)) {
              boolean prior = revisiting;
              revisiting = true;
              try {
                found = expression(aliasBodies.get(ref), present, post, depth + 1);
              } finally {
                revisiting = prior;
              }
            }
            info =
                new Info(
                    found.type(),
                    found.optional() && !present.contains(ref),
                    present.contains(ref) ? Math.max(1, found.min()) : found.min(),
                    found.max());
          }
        }
        case "result" -> {
          closed(e, "nodeId", "kind", "outputId");
          if (selfType != null) {
            finding(id, "Group rules can use only their own fields.");
            info = new Info("", true);
            break;
          }
          if (!post || !e.path("outputId").asText().equals(outputId))
            finding(id, "The result is available only to result checks.");
          info =
              new Info(
                  output.type(),
                  output.optional() && !present.contains(outputId),
                  output.min(),
                  output.max());
        }
        case "number", "int", "string", "boolean", "date", "time", "dateTime", "zonedDateTime" -> {
          closed(e, "nodeId", "kind", "value");
          try {
            value(e.path("value"), k, id);
          } catch (Failure f) {
            finding(id, f.getMessage());
          }
          info = new Info(k, false);
        }
        case "empty" -> {
          closed(e, "nodeId", "kind", "type");
          String t = e.path("type").asText();
          if (!TYPES.contains(t) && !declarations.containsKey(t)) {
            try {
              if (!UUID.fromString(t).toString().equals(t)) throw new Exception();
            } catch (Exception invalid) {
              throw fail("PROFILE-001", "Choose the type of this empty value.", id);
            }
            finding(id, "Choose an existing local type for this empty value.");
          }
          info = new Info(base(t), true, 0, 0);
        }
        case "switch" -> {
          closed(e, "nodeId", "kind", "value", "cases", "otherwise");
          Info source = expression(e.path("value"), present, post, depth + 1);
          JsonNode choice = declarations.get(source.type());
          if (source.many())
            finding(id, "Choose one choice value, or transform each list item first.");
          if (choice == null || !choice.path("kind").asText().equals("choice"))
            finding(id, "Choose a value with structured alternatives.");
          if (!e.path("cases").isArray())
            throw fail("SCHEMA-001", "Cases must be an ordered list.", id);
          if (e.path("cases").isEmpty()) finding(id, "Add a case for an alternative.");
          Set<String> selected = new HashSet<>();
          Info combined = null;
          for (JsonNode c : e.path("cases")) {
            if (!revisiting && ++count > 1024)
              throw fail("LIMIT-001", "Use at most1024 values/rules.", id);
            closed(c, "id", "alternativeId", "itemId", "expression");
            own(c.path("id"));
            own(c.path("itemId"));
            String alternative = c.path("alternativeId").asText();
            JsonNode target = null;
            if (choice != null)
              for (JsonNode a : choice.path("alternatives"))
                if (a.path("id").asText().equals(alternative)) target = a;
            if (!selected.add(alternative))
              finding(c.path("id").asText(), "Use each alternative only once.");
            if (target == null)
              finding(c.path("id").asText(), "Choose an alternative of this exact choice.");
            String item = c.path("itemId").asText();
            Info prior =
                items.put(
                    item,
                    new Info(target == null ? "" : base(target.path("type").asText()), false));
            try {
              combined =
                  merge(combined, expression(c.path("expression"), present, post, depth + 1), id);
            } finally {
              if (prior == null) items.remove(item);
              else items.put(item, prior);
            }
          }
          Info fallback = expression(e.path("otherwise"), present, post, depth + 1);
          Info result = merge(combined, fallback, id);
          info =
              new Info(
                  result.type(),
                  source.optional() || result.optional(),
                  source.optional() ? 0 : result.min(),
                  result.max());
        }
        case "if" -> {
          closed(e, "nodeId", "kind", "rules", "otherwise");
          if (!e.path("rules").isArray())
            throw fail("SCHEMA-001", "Decision rules must be an ordered list.", id);
          if (e.path("rules").isEmpty()) finding(id, "Add at least one When / Then rule.");
          Info combined = null;
          Set<String> remaining = new HashSet<>(present);
          for (JsonNode rule : e.path("rules")) {
            if (!revisiting && ++count > 1024)
              throw fail("LIMIT-001", "Use at most 1024 values/rules.", id);
            closed(rule, "id", "when", "then");
            own(rule.path("id"));
            Info when = expression(rule.path("when"), remaining, post, depth + 1);
            compatible(when, new Info("boolean", false), rule.path("id").asText());
            Set<String> branch = branchPresence(remaining, rule.path("when"), true, true);
            Info then = expression(rule.path("then"), branch, post, depth + 1);
            combined = merge(combined, then, id);
            remaining = branchPresence(remaining, rule.path("when"), false, true);
          }
          Info fallback = expression(e.path("otherwise"), remaining, post, depth + 1);
          info = merge(combined, fallback, id);
        }
        default -> throw fail("PROFILE-001", "Unsupported scalar operation: " + k, id);
      }
    types
        .putObject(id)
        .put("type", info.type())
        .put("optional", info.optional())
        .put("min", info.min())
        .put("max", info.max())
        .put("many", info.many());
    return info;
  }

  private Info merge(Info a, Info b, String id) {
    if (a == null || a.type().isEmpty()) return b;
    if (a.many() != b.many() && a.max() != 0 && b.max() != 0)
      finding(id, "Every decision result must contain the same kind of single value or List.");
    String joined =
        Set.of("int", "number").contains(a.type()) && Set.of("int", "number").contains(b.type())
            ? "number"
            : a.type();
    if (!b.type().isEmpty()
        && !joined.equals(b.type())
        && !(joined.equals("number") && b.type().equals("int")))
      finding(id, "Every decision result must have the same type.");
    return new Info(
        joined,
        a.optional() || b.optional(),
        Math.min(a.min(), b.min()),
        a.max() < 0 || b.max() < 0 ? -1 : Math.max(a.max(), b.max()));
  }

  private void compatible(Info actual, Info expected, String id) {
    if (!actual.type().isEmpty() && actual.many() != expected.many() && actual.max() != 0)
      finding(
          id,
          expected.many()
              ? "Needs a List of values."
              : "Needs a single value; choose a List operation first.");
    if (!actual.type().isEmpty()
        && !actual.type().equals(expected.type())
        && !(actual.type().equals("int") && expected.type().equals("number")))
      finding(
          id,
          "Needs "
              + label(expected.type())
              + "; this value is "
              + label(actual.type())
              + ". Choose a compatible value.");
    if (!actual.type().isEmpty() && actual.optional() && !expected.optional() && !expected.many())
      finding(
          id,
          "This value may be absent. Check it exists and supply an Otherwise value, or make the"
              + " result Optional.");
  }

  public static String label(String t) {
    return switch (t) {
      case "number" -> "Number";
      case "int" -> "Whole number";
      case "string" -> "Text";
      case "boolean" -> "Yes / No";
      default -> "value";
    };
  }

  private Set<String> branchPresence(
      Set<String> prior, JsonNode test, boolean truth, boolean enabled) {
    Set<String> facts = new HashSet<>(prior);
    if (enabled) {
      proofVisits = 0;
      facts.addAll(proof(test, truth, 0, new HashSet<>()).facts());
    }
    return facts;
  }

  private record Proof(boolean possible, Set<String> facts) {}

  private static Proof unknown() {
    return new Proof(true, Set.of());
  }

  private static Proof both(Proof a, Proof b) {
    Set<String> f = new HashSet<>(a.facts());
    f.addAll(b.facts());
    return new Proof(a.possible() && b.possible(), f);
  }

  private static Proof either(Proof a, Proof b) {
    if (!a.possible()) return b;
    if (!b.possible()) return a;
    Set<String> f = new HashSet<>(a.facts());
    f.retainAll(b.facts());
    return new Proof(true, f);
  }

  private static void presentValue(JsonNode e, Set<String> facts) {
    switch (e.path("kind").asText()) {
      case "reference" -> facts.add(e.path("inputId").asText());
      case "alias" -> facts.add(e.path("aliasId").asText());
      case "field" -> {
        facts.add(key(e));
        presentValue(e.path("value"), facts);
      }
      case "result" -> facts.add(e.path("outputId").asText());
    }
  }

  /** Facts established on every reachable path to this Boolean value. No expression evaluation. */
  private Proof proof(JsonNode e, boolean truth, int depth, Set<String> seen) {
    if (depth > 32 || ++proofVisits > 4096) return unknown();
    String k = e.path("kind").asText();
    if (k.equals("boolean")) return new Proof(e.path("value").asBoolean() == truth, Set.of());
    if (k.equals("exists") || k.equals("absent")) {
      Set<String> f = new HashSet<>();
      if (truth == k.equals("exists")) presentValue(e.path("value"), f);
      return new Proof(true, f);
    }
    if (k.equals("not")) return proof(e.path("value"), !truth, depth + 1, seen);
    if (k.equals("alias")) {
      String a = e.path("aliasId").asText();
      if (!aliasBodies.containsKey(a) || !seen.add(a)) return unknown();
      try {
        return proof(aliasBodies.get(a), truth, depth + 1, seen);
      } finally {
        seen.remove(a);
      }
    }
    if (k.equals("and")) {
      Proof yes =
          both(
              proof(e.path("left"), true, depth + 1, seen),
              proof(e.path("right"), true, depth + 1, seen));
      return truth
          ? yes
          : either(
              proof(e.path("left"), false, depth + 1, seen),
              both(
                  proof(e.path("left"), true, depth + 1, seen),
                  proof(e.path("right"), false, depth + 1, seen)));
    }
    if (k.equals("or"))
      return truth
          ? either(
              proof(e.path("left"), true, depth + 1, seen),
              both(
                  proof(e.path("left"), false, depth + 1, seen),
                  proof(e.path("right"), true, depth + 1, seen)))
          : both(
              proof(e.path("left"), false, depth + 1, seen),
              proof(e.path("right"), false, depth + 1, seen));
    if (k.equals("eq") || k.equals("ne")) {
      for (String side : List.of("left", "right")) {
        JsonNode a = e.path(side), b = e.path(side.equals("left") ? "right" : "left");
        if (b.path("kind").asText().equals("boolean"))
          return proof(
              a,
              truth == k.equals("eq") ? b.path("value").asBoolean() : !b.path("value").asBoolean(),
              depth + 1,
              seen);
        if (truth
            && k.equals("eq")
            && a.path("kind").asText().equals("count")
            && b.path("kind").asText().equals("int")
            && b.path("value").asText().equals("1"))
          return new Proof(true, Set.of("one:" + key(a.path("value"))));
      }
    }
    if (k.equals("if")) {
      Proof paths = new Proof(false, Set.of()), remaining = unknown();
      for (JsonNode r : e.path("rules")) {
        paths =
            either(
                paths,
                both(
                    both(remaining, proof(r.path("when"), true, depth + 1, seen)),
                    proof(r.path("then"), truth, depth + 1, seen)));
        remaining = both(remaining, proof(r.path("when"), false, depth + 1, seen));
      }
      return either(paths, both(remaining, proof(e.path("otherwise"), truth, depth + 1, seen)));
    }
    return unknown();
  }

  private Set<String> established(JsonNode e) {
    proofVisits = 0;
    return proof(e, true, 0, new HashSet<>()).facts();
  }

  public static BigDecimal decimal(JsonNode n, String owner) {
    if (!n.isTextual()
        || n.asText().length() > 2102
        || !n.asText().strip().matches("[-+]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)"))
      throw new Failure(400, "NUMBER-001", "Enter a Number, such as 2 or 0.1.", owner);
    BigDecimal d = new BigDecimal(n.asText().strip());
    if (d.stripTrailingZeros().precision() > 1000 || Math.abs(d.scale()) > 1000)
      throw new Failure(
          400,
          "LIMIT-001",
          "Use a Number with at most 1000 significant digits and decimal places.",
          owner);
    return d;
  }

  private static BigDecimal numeric(JsonNode v, String type, String owner) {
    if (type.equals("int")) {
      value(v, type, owner);
      return new BigDecimal(v.asText());
    }
    return decimal(v, owner);
  }

  public static void value(JsonNode v, String type, String owner) {
    switch (type) {
      case "number" -> decimal(v, owner);
      case "int" -> {
        if (!v.isTextual() || !v.asText().matches("-?(?:0|[1-9][0-9]{0,8})"))
          throw fail("INTEGER-001", "Use a Whole number from -999999999 to 999999999.", owner);
      }
      case "string" -> {
        if (!v.isTextual() || v.asText().length() > 4096)
          throw fail("TEXT-001", "Supply Text of at most 4096 characters.", owner);
      }
      case "boolean" -> {
        if (!v.isBoolean()) throw fail("BOOLEAN-001", "Choose Yes or No.", owner);
      }
      case "date", "time", "dateTime", "zonedDateTime" -> {
        if (!v.isTextual()) throw fail("TEMPORAL-001", "Supply a date/time text value.", owner);
        try {
          LocalTypes.temporal(type, v.asText());
        } catch (IllegalArgumentException e) {
          throw fail("TEMPORAL-001", e.getMessage(), owner);
        }
      }
      default -> throw fail("PROFILE-001", "Unsupported scalar type.", owner);
    }
  }

  public static void inputEnvelope(JsonNode values) {
    valueBudget(values);
    if (values.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 262144)
      throw fail("LIMIT-001", "Use at most256 KiB of supplied values per run.", "");
  }

  public static void validateInputs(JsonNode step, JsonNode values) {
    inputEnvelope(values);
    valueBudget(values);
    if (!values.isObject()) throw fail("INPUT-001", "Supply named inputs.", "");
    Set<String> allowed = new HashSet<>();
    for (JsonNode p : step.path("rune").path("inputs")) {
      String id = p.path("id").asText();
      allowed.add(id);
      if (!values.has(id)) {
        if (p.path("min").asInt() > 0)
          throw fail("REQUIRED-001", "Supply " + p.path("name").asText() + ".", id);
      } else portValue(values.path(id), p, step.path("rune").path("localTypes"), 0);
    }
    values
        .fieldNames()
        .forEachRemaining(
            k -> {
              if (!allowed.contains(k))
                throw fail("INPUT-001", "This input is not declared by the tested function.", k);
            });
  }

  public static void value(JsonNode v, String type, String owner, JsonNode locals, int depth) {
    type = LocalTypes.base(type, locals);
    if (depth > 16) throw fail("LIMIT-001", "Local values exceed sixteen nesting levels.", owner);
    if (TYPES.contains(type)) {
      value(v, type, owner);
      return;
    }
    JsonNode d = declaration(locals, type);
    if (d == null) throw fail("REF-001", "The local type is unavailable.", owner);
    if (d.path("kind").asText().equals("enum")) {
      closed(v, "enumId", "memberId");
      if (!v.path("enumId").asText().equals(type))
        throw fail("ENUM-001", "This defined value belongs to another type.", owner);
      for (JsonNode m : d.path("members"))
        if (m.path("id").asText().equals(v.path("memberId").asText())) return;
      throw fail("ENUM-001", "Choose an existing member of this defined-values type.", owner);
    }
    closed(v, "typeId", "fields");
    if (!v.path("typeId").asText().equals(type) || !v.path("fields").isObject())
      throw fail("TYPE-001", "Supply the declared group type.", owner);
    Set<String> fields = new HashSet<>();
    for (JsonNode f : LocalTypes.fields(d)) {
      String id = f.path("id").asText();
      fields.add(id);
      if (v.path("fields").has(id)) portValue(v.path("fields").path(id), f, locals, depth + 1);
      else if (f.path("min").asInt() > 0)
        throw fail("REQUIRED-001", "Supply " + f.path("name").asText() + ".", id);
    }
    v.path("fields")
        .fieldNames()
        .forEachRemaining(
            k -> {
              if (!fields.contains(k))
                throw fail("INPUT-001", "This field is not declared by the group.", k);
            });
  }

  public static JsonNode declaration(JsonNode locals, String id) {
    for (JsonNode d : locals) if (d.path("id").asText().equals(id)) return d;
    return null;
  }

  public static void expected(JsonNode expected, JsonNode output, JsonNode locals) {
    if (expected.path("value").toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length
        > 262144) throw fail("LIMIT-001", "Use at most256 KiB for the expected value.", "expected");
    closed(expected, "present", "value");
    if (!expected.path("present").isBoolean())
      throw fail("INPUT-001", "Choose supplied or absent for the expected result.", "expected");
    if (expected.path("present").asBoolean()) {
      valueBudget(expected.path("value"));
      portValue(expected.path("value"), output, locals, 0);
    } else if (expected.has("value") || output.path("min").asInt() != 0)
      throw fail("INPUT-001", "Only an Optional result can be absent.", "expected");
  }

  // Retain the date/time comparison defined by the pinned Rune runtime.
  @SuppressWarnings("deprecation")
  public static boolean equal(JsonNode actual, JsonNode wanted, String type, JsonNode locals) {
    if (actual.isArray() || wanted.isArray()) {
      if (!actual.isArray() || !wanted.isArray() || actual.size() != wanted.size()) return false;
      for (int i = 0; i < actual.size(); i++)
        if (!equal(actual.path(i), wanted.path(i), type, locals)) return false;
      return true;
    }
    type = LocalTypes.base(type, locals);
    if (LocalTypes.TEMPORAL.contains(type))
      return com.rosetta.model.lib.expression.ExpressionOperators.areEqual(
              com.rosetta.model.lib.mapper.MapperS.of(LocalTypes.temporal(type, actual.asText())),
              com.rosetta.model.lib.mapper.MapperS.of(LocalTypes.temporal(type, wanted.asText())),
              com.rosetta.model.lib.expression.CardinalityOperator.All)
          .get();
    if (Set.of("number", "int").contains(type))
      return numeric(actual, type, "result").compareTo(numeric(wanted, type, "expected")) == 0;
    if (TYPES.contains(type) || declaration(locals, type).path("kind").asText().equals("enum"))
      return actual.equals(wanted);
    for (JsonNode f : LocalTypes.fields(declaration(locals, type))) {
      String id = f.path("id").asText();
      boolean a = actual.path("fields").has(id), b = wanted.path("fields").has(id);
      if (a != b
          || a
              && !equal(
                  actual.path("fields").path(id),
                  wanted.path("fields").path(id),
                  f.path("type").asText(),
                  locals)) return false;
    }
    return true;
  }

  public static void portValue(JsonNode value, JsonNode port, JsonNode locals, int depth) {
    String id = port.path("id").asText();
    if (many(port)) {
      if (!value.isArray()) throw fail("TYPE-001", "Supply a List of values.", id);
      if (value.size() > 1024) throw fail("LIMIT-001", "Use at most1024 items in each List.", id);
      for (JsonNode item : value) value(item, port.path("type").asText(), id, locals, depth);
    } else value(value, port.path("type").asText(), id, locals, depth);
  }

  private static void valueBudget(JsonNode n) {
    if (budget(n) > 4096) throw fail("LIMIT-001", "Use at most4096 supplied value nodes.", "");
  }

  private static int budget(JsonNode n) {
    int size = 1;
    if (n.isContainerNode())
      for (JsonNode child : n) {
        size += budget(child);
        if (size > 4096) return size;
      }
    return size;
  }

  public static Map<String, String> roles(JsonNode s) {
    Map<String, String> r = new LinkedHashMap<>();
    String f = s.path("id").asText();
    r.put(f, "function");
    JsonNode rune = s.path("rune");
    for (JsonNode p : rune.path("inputs")) r.put(p.path("id").asText(), "input:" + f);
    String out = rune.path("output").path("id").asText(),
        set = rune.path("set").path("id").asText();
    r.put(out, "output:" + f);
    r.put(set, "set:" + out);
    expressionRoles(rune.path("set").path("expression"), "expression:" + set, r);
    for (JsonNode add : rune.path("additions")) {
      String id = add.path("id").asText();
      r.put(id, "addition:" + out);
      expressionRoles(add.path("expression"), "expression:" + id, r);
    }
    for (String group : List.of("aliases", "conditions", "postconditions"))
      for (JsonNode a : rune.path(group)) {
        String id = a.path("id").asText();
        r.put(id, group + ":" + f);
        expressionRoles(a.path("expression"), "expression:" + id, r);
      }
    for (JsonNode d : rune.path("localTypes")) {
      String type = d.path("id").asText();
      r.put(type, "local-type:" + f);
      for (JsonNode field : d.path("fields")) r.put(field.path("id").asText(), "field:" + type);
      for (JsonNode a : d.path("alternatives")) r.put(a.path("id").asText(), "alternative:" + type);
      for (JsonNode member : d.path("members")) r.put(member.path("id").asText(), "member:" + type);
      for (JsonNode c : d.path("conditions")) {
        String id = c.path("id").asText();
        r.put(id, "data-condition:" + type);
        expressionRoles(c.path("expression"), "expression:" + id, r);
      }
    }
    return r;
  }

  private static void expressionRoles(JsonNode e, String owner, Map<String, String> r) {
    r.put(e.path("nodeId").asText(), owner);
    String k = e.path("kind").asText();
    if (BINARY.contains(k)) {
      expressionRoles(e.path("left"), owner, r);
      expressionRoles(e.path("right"), owner, r);
    } else if (k.equals("group")) {
      r.put(e.path("itemId").asText(), "group-item:" + e.path("nodeId").asText());
      r.put(e.path("groupId").asText(), "group:" + e.path("nodeId").asText());
      for (String field : List.of("source", "key", "expression"))
        expressionRoles(e.path(field), owner, r);
    } else if (Set.of("filter", "extract").contains(k)) {
      r.put(e.path("itemId").asText(), "item:" + e.path("nodeId").asText());
      expressionRoles(e.path("source"), owner, r);
      expressionRoles(e.path(k.equals("filter") ? "predicate" : "expression"), owner, r);
    } else if (Set.of("count", "sum", "min", "max", "onlyElement").contains(k))
      expressionRoles(e.path("value"), owner, r);
    else if (UNARY.contains(k)||k.equals("halfUp")) expressionRoles(e.path("value"), owner, r);
    else if (k.equals("field")) expressionRoles(e.path("value"), owner, r);
    else if (k.equals("construct")) {
      for (JsonNode field : e.path("fields")) expressionRoles(field.path("expression"), owner, r);
    } else if (k.equals("switch")) {
      expressionRoles(e.path("value"), owner, r);
      for (JsonNode c : e.path("cases")) {
        r.put(c.path("id").asText(), "case:" + e.path("nodeId").asText());
        r.put(c.path("itemId").asText(), "case-item:" + c.path("id").asText());
        expressionRoles(c.path("expression"), owner, r);
      }
      expressionRoles(e.path("otherwise"), owner, r);
    } else if (k.equals("if")) {
      for (JsonNode rule : e.path("rules")) {
        r.put(rule.path("id").asText(), "rule:" + e.path("nodeId").asText());
        expressionRoles(rule.path("when"), owner, r);
        expressionRoles(rule.path("then"), owner, r);
      }
      expressionRoles(e.path("otherwise"), owner, r);
    }
  }
}
