package org.friel.functions.v3;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.time.format.ResolverStyle;
import java.util.*;

/**
 * Bounded declaration resolution and faithful typed transport. Never evaluates a Rune expression.
 */
public final class LocalTypes {
  private LocalTypes() {}

  public static final Set<String> BUILTINS =
      Set.of("number", "string", "boolean", "int", "date", "time", "dateTime", "zonedDateTime");
  public static final Set<String> TEMPORAL = Set.of("date", "time", "dateTime", "zonedDateTime");
  private static final JsonNodeFactory J = JsonNodeFactory.instance;

  public static JsonNode declaration(JsonNode locals, String id) {
    for (JsonNode d : locals) if (d.path("id").asText().equals(id)) return d;
    return null;
  }

  public static String base(String type, JsonNode locals) {
    Set<String> seen = new HashSet<>();
    for (int i = 0; i <= 16; i++) {
      JsonNode d = declaration(locals, type);
      if (d == null || !d.path("kind").asText().equals("typeAlias")) return type;
      if (!seen.add(type))
        throw new IllegalArgumentException("Named types cannot refer back to themselves.");
      type = d.path("type").asText();
    }
    throw new IllegalArgumentException("Named types exceed sixteen levels.");
  }

  public static List<JsonNode> rules(String type, JsonNode locals) {
    List<JsonNode> out = new ArrayList<>();
    Set<String> seen = new HashSet<>();
    for (int i = 0; i <= 16; i++) {
      JsonNode d = declaration(locals, type);
      if (d == null || !d.path("kind").asText().equals("typeAlias")) return out;
      if (!seen.add(type))
        throw new IllegalArgumentException("Named types cannot refer back to themselves.");
      out.add(d.path("constraints"));
      type = d.path("type").asText();
    }
    throw new IllegalArgumentException("Named types exceed sixteen levels.");
  }

  public static List<JsonNode> fields(JsonNode d) {
    List<JsonNode> out = new ArrayList<>();
    if (d.path("kind").asText().equals("choice")) {
      for (JsonNode a : d.path("alternatives"))
        out.add(
            J.objectNode()
                .put("id", a.path("id").asText())
                .put("name", a.path("type").asText())
                .put("type", a.path("type").asText())
                .put("min", 0)
                .put("max", 1));
    } else d.path("fields").forEach(out::add);
    return out;
  }

  public static String symbol(String type) {
    return BUILTINS.contains(type) ? type : "T_" + type.replace("-", "");
  }

  public static String property(JsonNode owner, JsonNode field) {
    return owner.path("kind").asText().equals("choice")
        ? symbol(field.path("type").asText())
        : "v_" + field.path("id").asText().replace("-", "");
  }

  public static boolean formatRule(JsonNode port, JsonNode locals) {
    String type = base(port.path("type").asText(), locals);
    if (type.equals("int")) return true;
    List<JsonNode> all = new ArrayList<>(rules(port.path("type").asText(), locals));
    all.add(port.path("constraints"));
    for (JsonNode c : all)
      if (!c.isMissingNode()
          && !c.isEmpty()
          && (!type.equals("string")
              || c.has("maxLength")
              || c.has("pattern")
              || c.path("minLength").asInt() > 0)) return true;
    return false;
  }

  public static Object temporal(String type, String value) {
    if (value == null || value.length() > 160 || !value.equals(value.strip()))
      throw new IllegalArgumentException(
          "Use an exact date or time value without surrounding spaces.");
    try {
      return switch (type) {
        case "date" -> {
          dateText(value);
          yield com.rosetta.model.lib.records.Date.of(
              LocalDate.parse(
                  value, DateTimeFormatter.ISO_LOCAL_DATE.withResolverStyle(ResolverStyle.STRICT)));
        }
        case "time" -> {
          timeText(value);
          yield LocalTime.parse(
              value, DateTimeFormatter.ISO_LOCAL_TIME.withResolverStyle(ResolverStyle.STRICT));
        }
        case "dateTime" -> {
          String[] parts = value.split("T", -1);
          if (parts.length != 2) throw new IllegalArgumentException();
          dateText(parts[0]);
          timeText(parts[1]);
          yield LocalDateTime.parse(
              value, DateTimeFormatter.ISO_LOCAL_DATE_TIME.withResolverStyle(ResolverStyle.STRICT));
        }
        case "zonedDateTime" -> {
          int bracket = value.indexOf('[');
          String local = bracket < 0 ? value : value.substring(0, bracket);
          OffsetDateTime supplied =
              OffsetDateTime.parse(
                  local,
                  DateTimeFormatter.ISO_OFFSET_DATE_TIME.withResolverStyle(ResolverStyle.STRICT));
          String[] parts = local.split("T", -1);
          if (parts.length != 2) throw new IllegalArgumentException();
          dateText(parts[0]);
          String clock = parts[1].replaceFirst("(?:Z|[+-][0-9]{2}:[0-9]{2}(?::[0-9]{2})?)$", "");
          timeText(clock);
          ZoneId zone = supplied.getOffset();
          if (bracket >= 0) {
            if (!value.endsWith("]") || value.indexOf('[', bracket + 1) >= 0)
              throw new IllegalArgumentException();
            zone = ZoneId.of(value.substring(bracket + 1, value.length() - 1));
          }
          yield ZonedDateTime.ofStrict(supplied.toLocalDateTime(), supplied.getOffset(), zone);
        }
        default -> throw new IllegalArgumentException("Unknown temporal type.");
      };
    } catch (RuntimeException failure) {
      throw new IllegalArgumentException(
          "Supply a valid "
              + type
              + " value; the date, time, zone and offset must agree. Invalid times are not"
              + " adjusted.");
    }
  }

  private static void dateText(String value) {
    if (!value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") || value.startsWith("0000"))
      throw new IllegalArgumentException();
  }

  private static void timeText(String value) {
    if (!value.matches("[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\\.[0-9]{1,9})?)?"))
      throw new IllegalArgumentException();
  }

  public static String temporalText(String type, Object value) {
    if (type.equals("date"))
      return ((com.rosetta.model.lib.records.Date) value).toLocalDate().toString();
    return value.toString();
  }
}
