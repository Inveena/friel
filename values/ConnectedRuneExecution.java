package org.friel.functions.v3;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.math.BigDecimal;
import java.util.*;

/** Deterministic Rune emitter for the portable syntax tree. */
public final class ConnectedRuneExecution {
  private static final ObjectMapper J = new ObjectMapper();

  public record Source(String rune, String entryClass, ArrayNode sourceMap) {}

  private final boolean readable;
  private final Map<String, String> symbols = new HashMap<>();

  public ConnectedRuneExecution() {
    this(false);
  }

  public ConnectedRuneExecution(boolean readable) {
    this.readable = readable;
  }

  private String safeName(JsonNode node) {
    String label = node.path("name").asText().replaceAll("[^A-Za-z0-9]+", "_");
    return label.substring(0, Math.min(55, label.length()));
  }

  private void names(JsonNode r) {
    symbols.clear();
    if (!readable) return;
    int ordinal = 0;
    for (String group : List.of("inputs", "aliases", "conditions", "postconditions")) {
      for (JsonNode n : r.path(group))
        symbols.put(n.path("id").asText(), safeName(n) + "_" + (++ordinal));
    }
  }

  private JsonNode emittingLocals, expressionTypes;
  private int emittedNodes;
  private final Map<String, JsonNode> caseBindings = new HashMap<>();
  private final Map<String, String> groupBindings = new HashMap<>();

  public synchronized Source emit(JsonNode step, int revision) {
    var analysis = ConnectedDefinitions.analyse(step);
    expressionTypes = analysis.types();
    if (!analysis.findings().isEmpty())
      throw new IllegalArgumentException("Unfinished scalar function cannot compile");
    String compact = step.path("id").asText().replace("-", ""),
        ns = "friel.local.f_" + compact + ".r_" + revision,
        name = "F_" + (readable ? safeName(step) : compact);
    JsonNode r = step.path("rune");
    emittingLocals = r.path("localTypes");
    names(r);
    caseBindings.clear();
    groupBindings.clear();
    emittedNodes = 0;
    StringBuilder text = new StringBuilder("namespace " + ns + "\nversion \"1\"\n\n");
    ArrayNode map = J.createArrayNode();
    for (JsonNode d : ordered(r.path("localTypes"))) {
      String type = typeName(d.path("id").asText()), kind = d.path("kind").asText();
      if (kind.equals("typeAlias")) {
        text.append("typeAlias ").append(type).append(": ").append(invocation(d)).append("\n\n");
        continue;
      }
      text.append(kind.equals("enum") ? "enum " : kind.equals("choice") ? "choice " : "type ")
          .append(type)
          .append(":\n");
      if (kind.equals("enum")) {
        for (JsonNode member : d.path("members"))
          text.append("    ").append(symbol("M", member.path("id"))).append("\n");
      } else if (kind.equals("choice")) {
        for (JsonNode a : d.path("alternatives"))
          text.append("    ").append(typeName(a.path("type").asText())).append("\n");
      } else {
        text.append("    frielPresent boolean (1..1)\n");
        for (JsonNode field : d.path("fields"))
          text.append("    ")
              .append(symbol("v", field.path("id")))
              .append(" ")
              .append(declaration(field))
              .append("\n");
        checks(d.path("conditions"), "condition", text, map);
      }
      text.append("\n");
    }
    if (!r.path("inputs").isEmpty()) {
      text.append("type InputValues:\n");
      for (JsonNode p : r.path("inputs"))
        text.append("    ")
            .append(symbol("v", p.path("id")))
            .append(" ")
            .append(declaration(p))
            .append("\n");
      text.append("\n");
    }
    text.append("type OutputValue:\n    ")
        .append(symbol("v", r.path("output").path("id")))
        .append(" ")
        .append(declaration(r.path("output")))
        .append("\n\nfunc ")
        .append(name)
        .append(":\n");
    if (!r.path("inputs").isEmpty()) {
      text.append("    inputs:\n");
      for (JsonNode p : r.path("inputs"))
        text.append("        ")
            .append(symbol("i", p.path("id")))
            .append(" ")
            .append(declaration(p))
            .append("\n");
    }
    text.append("    output:\n        result ").append(declaration(r.path("output"))).append("\n");
    for (JsonNode a : r.path("aliases")) {
      text.append("    alias ").append(symbol("a", a.path("id"))).append(":\n        ");
      append(a.path("expression"), text, map);
      text.append("\n");
    }
    checks(r.path("conditions"), "condition", text, map);
    text.append("    set result:\n        ");
    append(r.path("set").path("expression"), text, map);
    text.append("\n");
    for (JsonNode add : r.path("additions")) {
      text.append("    add result:\n        ");
      append(add.path("expression"), text, map);
      text.append("\n");
    }
    checks(r.path("postconditions"), "post-condition", text, map);
    return new Source(text.toString(), ns + ".functions." + name, map);
  }

  static String typeName(String type) {
    return ConnectedDefinitions.TYPES.contains(type) ? type : "T_" + type.replace("-", "");
  }

  private static List<JsonNode> ordered(JsonNode locals) {
    List<JsonNode> out = new ArrayList<>();
    Set<String> done = new HashSet<>();
    for (JsonNode d : locals) order(d, locals, done, out);
    return out;
  }

  private static void order(JsonNode d, JsonNode locals, Set<String> done, List<JsonNode> out) {
    if (!done.add(d.path("id").asText())) return;
    for (JsonNode f : LocalTypes.fields(d)) {
      JsonNode dependency = ConnectedDefinitions.declaration(locals, f.path("type").asText());
      if (dependency != null) order(dependency, locals, done, out);
    }
    if (d.path("kind").asText().equals("typeAlias")) {
      JsonNode dependency = ConnectedDefinitions.declaration(locals, d.path("type").asText());
      if (dependency != null) order(dependency, locals, done, out);
    }
    out.add(d);
  }

  private String symbol(String prefix, JsonNode id) {
    String raw = id.asText().replace("-", "");
    String shortName =
        Set.of("i", "a", "C").contains(prefix) ? symbols.getOrDefault(id.asText(), raw) : raw;
    return prefix + "_" + shortName;
  }

  private static String quote(String s) {
    try {
      return J.writeValueAsString(s);
    } catch (Exception e) {
      throw new IllegalArgumentException(e);
    }
  }

  private static String invocation(JsonNode p) {
    String all = declaration(p);
    return all.substring(0, all.lastIndexOf(" ("));
  }

  static String declaration(JsonNode p) {
    String type = p.path("type").asText();
    Map<String, String> args = new TreeMap<>();
    JsonNode c = p.path("constraints");
    c.fieldNames()
        .forEachRemaining(
            k ->
                args.put(
                    k,
                    k.equals("pattern")
                        ? quote(c.path(k).asText())
                        : new BigDecimal(c.path(k).asText()).toPlainString()));
    if (type.equals("int")) {
      args.putIfAbsent("digits", "9");
      args.putIfAbsent("min", "-999999999");
      args.putIfAbsent("max", "999999999");
    }
    StringJoiner joined = new StringJoiner(", ");
    args.forEach((k, v) -> joined.add(k + ": " + v));
    return typeName(type)
        + (args.isEmpty() ? "" : "(" + joined + ")")
        + " ("
        + p.path("min").asInt()
        + ".."
        + p.path("max").asText()
        + ")";
  }

  private void checks(JsonNode checks, String kind, StringBuilder s, ArrayNode map) {
    for (JsonNode c : checks) {
      s.append("    ")
          .append(kind)
          .append(" ")
          .append(symbol("C", c.path("id")))
          .append(":\n        ");
      append(c.path("expression"), s, map);
      s.append("\n");
    }
  }

  private void append(JsonNode e, StringBuilder s, ArrayNode map) {
    if (++emittedNodes > 8192 || s.length() > 1048576)
      throw new IllegalArgumentException(
          "The expanded native source exceeds the bounded generation limit");
    ObjectNode m =
        map.addObject().put("nodeId", e.path("nodeId").asText()).put("startOffset", s.length());
    String k = e.path("kind").asText();
    Map<String, String> op =
        Map.ofEntries(
            Map.entry("add", "+"),
            Map.entry("subtract", "-"),
            Map.entry("multiply", "*"),
            Map.entry("divide", "/"),
            Map.entry("concat", "+"),
            Map.entry("eq", "="),
            Map.entry("ne", "<>"),
            Map.entry("lt", "<"),
            Map.entry("le", "<="),
            Map.entry("gt", ">"),
            Map.entry("ge", ">="),
            Map.entry("and", "and"),
            Map.entry("or", "or"));
    if(k.equals("halfUp")){
      StringBuilder score=new StringBuilder(),divisor=new StringBuilder();
      appendOperand(e.at("/value/left"),score,J.createArrayNode(),true);
      appendOperand(e.at("/value/right"),divisor,J.createArrayNode(),true);
      s.append(ExactRules.rune(e,score.toString(),divisor.toString()));
    } else if (op.containsKey(k)) {
      s.append("(");
      boolean numeric = Set.of("add", "subtract", "multiply", "divide").contains(k);
      appendOperand(e.path("left"), s, map, numeric);
      s.append(" ").append(op.get(k)).append(" ");
      appendOperand(e.path("right"), s, map, numeric);
      s.append(")");
    } else
      switch (k) {
        case "field" -> {
          if (e.path("value").path("kind").asText().equals("self"))
            s.append(symbol("v", e.path("fieldId")));
          else {
            s.append("(");
            append(e.path("value"), s, map);
            s.append(" -> ").append(symbol("v", e.path("fieldId"))).append(")");
          }
        }
        case "groupKey" -> {
          String groupId = e.path("groupId").asText();
          if (!groupBindings.containsKey(groupId))
            throw new IllegalArgumentException("Missing group scope");
          s.append(symbol("item", e.path("groupId")));
        }
        case "item" -> {
          if (groupBindings.containsKey(e.path("itemId").asText())) {
            s.append(groupBindings.get(e.path("itemId").asText()));
            break;
          }
          JsonNode binding = caseBindings.get(e.path("itemId").asText());
          if (binding == null) s.append(symbol("item", e.path("itemId")));
          else {
            s.append("(");
            append(binding.path("value"), s, map);
            s.append(" as ").append(typeName(binding.path("type").asText())).append(")");
          }
        }
        case "count", "sum", "min", "max", "onlyElement" -> {
          s.append("(");
          append(e.path("value"), s, map);
          s.append(" then ").append(k.equals("onlyElement") ? "only-element" : k).append(")");
        }
        case "group" -> {
          String item = symbol("item", e.path("itemId")), group = symbol("item", e.path("groupId"));
          StringBuilder key = new StringBuilder();
          append(e.path("key"), key, J.createArrayNode());
          StringBuilder source = new StringBuilder();
          appendListSource(e.path("source"), source, J.createArrayNode());
          String members =
              "(" + source + " then filter " + item + " [ " + key + " = " + group + " ])";
          String previous = groupBindings.put(e.path("groupId").asText(), members);
          s.append("(")
              .append(source)
              .append(" then extract ")
              .append(item)
              .append(" [ ")
              .append(key)
              .append(" ] then distinct then extract ")
              .append(group)
              .append(" [ ");
          try {
            append(e.path("expression"), s, map);
          } finally {
            if (previous == null) groupBindings.remove(e.path("groupId").asText());
            else groupBindings.put(e.path("groupId").asText(), previous);
          }
          s.append(" ])");
        }
        case "filter", "extract" -> {
          s.append("(");
          appendListSource(e.path("source"), s, map);
          s.append(" then ")
              .append(k)
              .append(" ")
              .append(symbol("item", e.path("itemId")))
              .append(" [ ");
          append(e.path(k.equals("filter") ? "predicate" : "expression"), s, map);
          s.append(" ])");
        }
        case "member" ->
            s.append(typeName(e.path("enumId").asText()))
                .append(" -> ")
                .append(symbol("M", e.path("memberId")));
        case "construct" -> {
          String target = LocalTypes.base(e.path("typeId").asText(), emittingLocals);
          JsonNode declaration = LocalTypes.declaration(emittingLocals, target);
          s.append(typeName(target)).append(" { ");
          boolean first = true;
          if (declaration != null && declaration.path("kind").asText().equals("record")) {
            s.append("frielPresent: True");
            first = false;
          }
          for (JsonNode field : e.path("fields")) {
            if (!first) s.append(", ");
            first = false;
            JsonNode f = null;
            for (JsonNode candidate : LocalTypes.fields(declaration))
              if (candidate.path("id").asText().equals(field.path("fieldId").asText()))
                f = candidate;
            if (f == null) throw new IllegalArgumentException("Unknown construction field");
            s.append(LocalTypes.property(declaration, f)).append(": ");
            append(field.path("expression"), s, map);
          }
          if (declaration.path("kind").asText().equals("choice")) s.append(", ...");
          s.append(" }");
        }
        case "reference" -> s.append(symbol("i", e.path("inputId")));
        case "alias" -> s.append(symbol("a", e.path("aliasId")));
        case "result" -> s.append("result");
        case "number" -> {
          String v = new BigDecimal(e.path("value").asText().strip()).toPlainString();
          s.append(v);
          if (!v.contains(".")) s.append(".0");
        }
        case "int" -> s.append(e.path("value").asText());
        case "boolean" -> s.append(e.path("value").asBoolean() ? "True" : "False");
        case "string" -> s.append(quote(e.path("value").asText()));
        case "empty" -> s.append("empty");
        case "not" -> {
          s.append("(");
          append(e.path("value"), s, map);
          s.append(" = False)");
        }
        case "exists", "absent" -> {
          s.append("(");
          append(e.path("value"), s, map);
          s.append(k.equals("exists") ? " exists)" : " is absent)");
        }
        case "date", "time", "dateTime", "zonedDateTime" -> {
          s.append("(")
              .append(quote(e.path("value").asText()))
              .append(" ")
              .append(
                  Map.of(
                          "date",
                          "to-date",
                          "time",
                          "to-time",
                          "dateTime",
                          "to-date-time",
                          "zonedDateTime",
                          "to-zoned-date-time")
                      .get(k))
              .append(")");
        }
        case "switch" -> {
          s.append("(");
          append(e.path("value"), s, map);
          s.append(" switch ");
          for (JsonNode c : e.path("cases")) {
            JsonNode selected = null;
            for (JsonNode d : emittingLocals)
              if (d.path("kind").asText().equals("choice"))
                for (JsonNode a : d.path("alternatives"))
                  if (a.path("id").asText().equals(c.path("alternativeId").asText())) selected = a;
            if (selected == null) throw new IllegalArgumentException("Unknown choice alternative");
            String item = c.path("itemId").asText();
            ObjectNode binding = J.createObjectNode().put("type", selected.path("type").asText());
            binding.set("value", e.path("value"));
            JsonNode previous = caseBindings.put(item, binding);
            s.append(typeName(selected.path("type").asText())).append(" then ");
            try {
              append(c.path("expression"), s, map);
            } finally {
              if (previous == null) caseBindings.remove(item);
              else caseBindings.put(item, previous);
            }
            s.append(", ");
          }
          s.append("default ");
          append(e.path("otherwise"), s, map);
          s.append(")");
        }
        case "if" -> {
          s.append("(");
          for (JsonNode rule : e.path("rules")) {
            s.append("if ");
            append(rule.path("when"), s, map);
            s.append(" then ");
            append(rule.path("then"), s, map);
            s.append(" else ");
          }
          append(e.path("otherwise"), s, map);
          s.append(")");
        }
        default -> throw new IllegalArgumentException("Unsupported scalar expression");
      }
    m.put("endOffset", s.length());
  }

  /**
   * Materialise the declared record before a list operation, avoiding wildcard capture in Rune10.10
   * generated Java.
   */
  private void appendListSource(JsonNode source, StringBuilder s, ArrayNode map) {
    JsonNode info = expressionTypes.path(source.path("nodeId").asText()),
        d = LocalTypes.declaration(emittingLocals, info.path("type").asText());
    if (d == null || !d.path("kind").asText().equals("record")) {
      append(source, s, map);
      return;
    }
    String item = "material_" + source.path("nodeId").asText().replace("-", "");
    s.append("(");
    append(source, s, map);
    s.append(" then extract ")
        .append(item)
        .append(" [ ")
        .append(typeName(d.path("id").asText()))
        .append(" { frielPresent: True");
    boolean first = false;
    for (JsonNode f : d.path("fields")) {
      if (++emittedNodes > 8192 || s.length() > 1048576)
        throw new IllegalArgumentException(
            "The expanded native source exceeds the bounded generation limit");
      if (!first) s.append(", ");
      first = false;
      s.append(LocalTypes.property(d, f))
          .append(": (")
          .append(item)
          .append(" -> ")
          .append(symbol("v", f.path("id")))
          .append(")");
    }
    s.append(" } ])");
  }

  private void appendOperand(JsonNode e, StringBuilder s, ArrayNode map, boolean numeric) {
    boolean widen =
        numeric
            && expressionTypes.path(e.path("nodeId").asText()).path("type").asText().equals("int");
    if (widen) s.append("(");
    append(e, s, map);
    if (widen) s.append(" + 0.0)");
  }
}
