package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.LocalDefinitions;
import org.finos.cdm.author.function.LocalTypes;
import org.finos.cdm.author.function.RuneFunctions;
import java.util.*;
import static org.finos.cdm.author.function.NativeConnectionValues.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** The scope, selection and result rules shared by workflow validation and execution. */
public final class WorkflowChoices {
    public static final String PROFILE = "friel-composer-workflow/5";
    public static final String KIND = "choice";
    private WorkflowChoices() {}

    public static boolean routed(JsonNode definition) {
        return PROFILE.equals(definition.path("profileLock").path("profile").asText());
    }

    public static boolean isChoice(JsonNode node) {
        return KIND.equals(node.path("kind").asText());
    }

    static void checkIntent(JsonNode intent, Map<String,JsonNode> nodes, ArrayNode findings, String owner) {
        closed(intent,"requestedResult","limits","requirements");
        if(!intent.path("requestedResult").isTextual()||intent.path("requestedResult").asText().isBlank()
            ||intent.path("requestedResult").asText().length()>600||!intent.path("limits").isArray()
            ||intent.path("limits").size()>12||!intent.path("requirements").isArray()||intent.path("requirements").size()>24)
            throw failure("SCHEMA-001","Use a bounded record of the requested contract result and scope.");
        for(JsonNode requirement:intent.path("requirements")){
            closed(requirement,"description","occurrences","sourceReferences");
            if(!requirement.path("description").isTextual()||requirement.path("description").asText().length()>600
                ||!requirement.path("occurrences").isArray()||requirement.path("occurrences").size()>20
                ||!requirement.path("sourceReferences").isArray()||requirement.path("sourceReferences").size()>10)
                throw failure("SCHEMA-001","Each requirement needs a bounded description and links to its calculations.");
            boolean covered=!requirement.path("occurrences").isEmpty();
            for(JsonNode occurrence:requirement.path("occurrences"))covered&=nodes.containsKey(occurrence.asText());
            if(!covered)findings.addObject().put("code","REQUIREMENT-OPEN").put("ownerId",owner)
                .put("message","The draft still needs a step for “"+requirement.path("description").asText()+"”.")
                .set("sourceReferences",requirement.path("sourceReferences"));
        }
    }

    @FunctionalInterface interface Signature { Contract of(JsonNode source) throws Exception; }
    @FunctionalInterface interface Resolver { Value of(JsonNode source) throws Exception; }

    public static Contract output(JsonNode node) {
        JsonNode choice = node.path("choice");
        return new Contract(choice.path("output"), choice.path("localTypes"), node.path("occurrenceId").asText());
    }

    public static List<JsonNode> controls(JsonNode step) {
        List<JsonNode> sources = new ArrayList<>();
        for (JsonNode alternative : step.path("choice").path("alternatives"))
            for (JsonNode test : alternative.path("when")) sources.add(test.path("source"));
        return sources;
    }

    public static Set<String> branchOnlyInputs(JsonNode definition) {
        Set<String> all = new LinkedHashSet<>(), always = new HashSet<>();
        for (JsonNode node : definition.path("steps")) {
            List<JsonNode> refs = controls(node);
            node.path("reads").forEach(refs::add);
            for (String field : List.of("condition", "collection")) refs.add(node.path(field));
            for (JsonNode ref : refs) if (ref.path("kind").asText().equals("input")) {
                String key = ref.path("inputId").asText();
                all.add(key);
                if (!node.has("branch")) always.add(key);
            }
            for (JsonNode alternative : node.path("choice").path("alternatives")) {
                JsonNode result = alternative.path("result");
                if (result.path("kind").asText().equals("input")) all.add(result.path("inputId").asText());
            }
        }
        always.add(definition.path("finalOutput").path("inputId").asText());
        all.removeAll(always);
        return all;
    }

    public static Set<String> usedInputs(JsonNode definition) {
        Set<String> used = new LinkedHashSet<>();
        for (JsonNode node : definition.path("steps")) {
            List<JsonNode> refs = controls(node);
            node.path("reads").forEach(refs::add);
            for (String field : List.of("condition", "collection")) refs.add(node.path(field));
            for (JsonNode alternative : node.path("choice").path("alternatives")) refs.add(alternative.path("result"));
            for (JsonNode ref : refs) if (ref.path("kind").asText().equals("input")) used.add(ref.path("inputId").asText());
        }
        JsonNode result = definition.path("finalOutput");
        if (result.path("kind").asText().equals("input")) used.add(result.path("inputId").asText());
        return used;
    }

    public static final class Graph {
        private final Map<String, JsonNode> nodes = new LinkedHashMap<>();
        private final Map<String, Integer> order = new HashMap<>();
        private final Map<String, Integer> first = new HashMap<>();

        public Graph(JsonNode definition) {
            int position = 0;
            for (JsonNode id : definition.path("sequence")) order.put(id.asText(), position++);
            for (JsonNode step : definition.path("steps")) {
                String id = id(step);
                nodes.put(id, step);
                first.put(id, order.getOrDefault(id, -1));
            }
            for (JsonNode step : nodes.values()) {
                int start = order.getOrDefault(id(step), -1);
                for (JsonNode branch : scope(step)) first.merge(branch.path("choiceId").asText(), start, Math::min);
            }
        }

        private List<JsonNode> scope(JsonNode node) {
            List<JsonNode> scope = new ArrayList<>();
            Set<String> seen = new HashSet<>();
            while (node != null && node.has("branch")) {
                JsonNode branch = node.path("branch");
                closed(branch, "choiceId", "alternativeId");
                String owner = uuid(branch.path("choiceId").asText());
                JsonNode choice = nodes.get(owner);
                JsonNode alternative = alternative(choice, uuid(branch.path("alternativeId").asText()));
                if (!seen.add(owner) || scope.size() >= 8 || !isChoice(choice == null ? object() : choice) || alternative == null
                    || order.getOrDefault(id(node), -1) >= order.getOrDefault(owner, -1))
                    throw failure("CHOICE-SCOPE", "Place each alternative's steps before its result and within its own choice.");
                scope.add(0, branch);
                node = choice;
            }
            return scope;
        }

        private static boolean visible(List<JsonNode> producer, List<JsonNode> consumer) {
            return producer.size() <= consumer.size() && producer.equals(consumer.subList(0, producer.size()));
        }

        public JsonNode choice(String id) { return nodes.get(id); }

        public void checkReference(JsonNode reference, JsonNode consumer) {
            checkReference(reference, scope(consumer));
        }

        private void checkReference(JsonNode reference, List<JsonNode> at) {
            if (!reference.path("kind").asText().equals("output")) return;
            JsonNode producer = nodes.get(reference.path("occurrenceId").asText());
            if (producer != null && !visible(scope(producer), at))
                throw failure("CHOICE-SCOPE", "Connect to the choice's result outside an alternative. This value only exists inside one path.");
        }

        public void checkFinal(JsonNode reference) { checkReference(reference, List.of()); }

        void validate(JsonNode node, Signature signatures, ArrayNode findings) throws Exception {
            if (node.has("function") || node.has("childDefinition") || node.has("observation") || !node.path("reads").isEmpty())
                throw failure("CHOICE-DESIGN", "A choice selects results from its alternatives.");
            JsonNode choice = node.path("choice"), alternatives = choice.path("alternatives");
            closed(choice, "selection", "alternatives", "output", "localTypes");
            String selection = choice.path("selection").asText();
            if (!Set.of("exclusive", "first-match").contains(selection) || !alternatives.isArray()
                || alternatives.isEmpty() || alternatives.size() > 32)
                throw failure("CHOICE-DESIGN", "Declare the choice's alternatives and how they are selected.");
            FrameworkObservations.port(choice.path("output"), choice.path("localTypes"));
            List<JsonNode> outer = scope(node);
            Set<String> ids = new HashSet<>();
            Set<JsonNode> conditions = new HashSet<>();
            List<Set<String>> comparableConditions = new ArrayList<>();
            boolean defaultSeen = false;
            for (JsonNode alternative : alternatives) {
                closed(alternative, "id", "name", "when", "default", "result", "question", "noAction", "sourceReferences");
                String altId = uuid(alternative.path("id").asText());
                String name = alternative.path("name").asText();
                JsonNode tests = alternative.path("when");
                boolean fallback = alternative.path("default").asBoolean();
                if (!ids.add(altId) || !alternative.path("name").isTextual() || name.isBlank() || name.length() > 120
                    || !alternative.path("default").isBoolean() || !tests.isArray() || tests.size() > 16
                    || tests.isEmpty() != fallback || (fallback && defaultSeen)
                    || alternative.has("sourceReferences") && (!alternative.path("sourceReferences").isArray()
                        || alternative.path("sourceReferences").size() > 10))
                    throw failure("CHOICE-DESIGN", "Give each alternative a distinct identity and deciding conditions or a single fallback.");
                if (fallback) defaultSeen = true;
                Set<String> termKeys = new HashSet<>();
                for (JsonNode test : tests) {
                    closed(test, "kind", "source", "value");
                    JsonNode ref = test.path("source");
                    if (!Set.of("input", "output").contains(ref.path("kind").asText()))
                        throw failure("CHOICE-DESIGN", "Use a declared observation or an earlier calculation in a deciding condition.");
                    if (ref.path("kind").asText().equals("output")
                        && order.getOrDefault(ref.path("occurrenceId").asText(), Integer.MAX_VALUE) >= first.get(id(node)))
                        throw failure("CHOICE-ORDER", "Produce the deciding value before any of the alternative calculations.");
                    checkReference(ref, outer);
                    Contract ct = signatures.of(ref);
                    String kind = test.path("kind").asText();
                    if (kind.equals("equals") && test.hasNonNull("value") && !ct.many() && LocalTypes.BUILTINS.contains(ct.type())) {
                        LocalDefinitions.portValue(test.path("value"), ct.port(), ct.locals(), 0);
                    } else if (!Set.of("present", "absent").contains(kind) || test.has("value")) {
                        throw failure("CHOICE-TYPE", "Use a typed single value or check whether the deciding value is present.");
                    }
                    termKeys.add(hash(test));
                }
                if (!fallback && selection.equals("exclusive") &&
                    (!conditions.add(tests) || comparableConditions.stream()
                        .anyMatch(terms -> terms.containsAll(termKeys) || termKeys.containsAll(terms))))
                    throw failure("CHOICE-OVERLAP", "Two alternatives use overlapping conditions. Record which rule takes precedence or make their conditions distinct.");
                if (!fallback) comparableConditions.add(termKeys);
                int outcomes = (alternative.has("result") ? 1 : 0) + (alternative.has("question") ? 1 : 0)
                    + (alternative.path("noAction").isBoolean() && alternative.path("noAction").asBoolean() ? 1 : 0);
                if (outcomes != 1) throw failure("CHOICE-DESIGN", "Declare one result, missing rule or no-action outcome for each alternative.");
                if (alternative.has("question")) {
                    String question = alternative.path("question").asText();
                    if (!alternative.path("question").isTextual() || question.isBlank() || question.length() > 600)
                        throw failure("CHOICE-DESIGN", "Ask a short question about the rule for this alternative.");
                    ObjectNode finding = findings.addObject().put("code", "RULE-NEEDED").put("ownerId", id(node))
                        .put("alternativeId", altId).put("message", question);
                    if (alternative.has("sourceReferences")) finding.set("sourceReferences", alternative.path("sourceReferences"));
                } else if (alternative.path("noAction").asBoolean()) {
                    if (output(node).min() != 0) throw failure("CHOICE-TYPE", "A no-action alternative needs an optional result.");
                } else {
                    JsonNode ref = alternative.path("result");
                    var scope = new ArrayList<>(outer);
                    scope.add(object().put("choiceId", id(node)).put("alternativeId", altId));
                    checkReference(ref, scope);
                    if (ref.path("kind").asText().equals("output")
                        && order.getOrDefault(ref.path("occurrenceId").asText(), Integer.MAX_VALUE) >= order.get(id(node)))
                        throw failure("CHOICE-ORDER", "Produce each alternative's result before the choice publishes it.");
                    JsonNode producer = nodes.get(ref.path("occurrenceId").asText());
                    if (producer != null && WorkflowPlaceholders.is(producer)) continue;
                    Contract produced = signatures.of(ref), target = output(node);
                    compatible(new Contract(produced.port(), produced.locals(), target.owner()), target);
                }
            }
        }

        public ArrayNode readiness(JsonNode findings) {
            ArrayNode result = JSON.createArrayNode();
            for (JsonNode choice : nodes.values()) if (isChoice(choice)) {
                ObjectNode row = result.addObject().put("occurrenceId", id(choice));
                ArrayNode alternatives = row.putArray("alternatives");
                for (JsonNode alt : choice.path("choice").path("alternatives")) {
                    ObjectNode entry = alternatives.addObject().put("id", alt.path("id").asText())
                        .put("name", alt.path("name").asText());
                    JsonNode route = object().put("choiceId", id(choice)).put("alternativeId", alt.path("id").asText());
                    boolean blocked = alt.has("question");
                    for (JsonNode finding : findings) {
                        JsonNode owner = nodes.get(finding.path("ownerId").asText());
                        blocked |= owner == choice && (!finding.has("alternativeId") || finding.path("alternativeId").equals(alt.path("id")))
                            || owner != null && scope(owner).contains(route);
                    }
                    for (JsonNode step : nodes.values()) if (WorkflowPlaceholders.is(step) && scope(step).contains(route)) blocked = true;
                    entry.put("ready", !blocked);
                }
            }
            return result;
        }

        boolean testable(JsonNode findings) {
            for (JsonNode finding : findings) {
                if (finding.path("code").asText().equals("RULE-NEEDED")) continue;
                JsonNode owner = nodes.get(finding.path("ownerId").asText());
                if (owner == null || !owner.has("branch") || !finding.path("code").asText().startsWith("PLACEHOLDER-")) return false;
            }
            for (JsonNode step : nodes.values())
                if (WorkflowPlaceholders.is(step) && !step.has("branch")) return false;
            return true;
        }

        public static List<JsonNode> path(Graph graph, JsonNode node) { return graph.scope(node); }
    }

    static final class Run {
        private final Graph graph;
        private final Resolver values;
        private final Signature signatures;
        private final Map<String, Selection> choices = new HashMap<>();

        Run(Graph graph, Resolver values, Signature signatures) {
            this.graph = graph;
            this.values = values;
            this.signatures = signatures;
        }

        boolean active(JsonNode step) {
            for (JsonNode branch : graph.scope(step)) {
                Selection selection = select(graph.choice(branch.path("choiceId").asText()));
                if (selection.alternative() == null || !selection.alternative().path("id").equals(branch.path("alternativeId"))) return false;
            }
            return true;
        }

        Selection select(JsonNode step) {
            return choices.computeIfAbsent(id(step), ignored -> decide(step));
        }

        private Selection decide(JsonNode step) {
            ArrayNode observations = JSON.createArrayNode();
            Map<JsonNode, Value> known = new HashMap<>();
            JsonNode fallback = null, matched = null;
            boolean first = step.path("choice").path("selection").asText().equals("first-match");
            try {
                for (JsonNode alternative : step.path("choice").path("alternatives")) {
                    if (alternative.path("default").asBoolean()) {
                        fallback = alternative;
                        continue;
                    }
                    boolean applies = true;
                    for (JsonNode test : alternative.path("when")) {
                        JsonNode source = test.path("source");
                        Value value = known.get(source);
                        Contract type = signatures.of(source);
                        if (value == null) {
                            value = values.of(source);
                            known.put(source, value);
                            ObjectNode observation = observations.addObject().put("present", value.present());
                            observation.set("source", source);
                            if (value.present()) observation.set("value", value.value());
                        }
                        if (!value.present() && type.min() > 0)
                            throw failure("CHOICE-INPUT", "Supply " + type.port().path("name").asText() + " to determine which rule applies.");
                        boolean passes = switch (test.path("kind").asText()) {
                            case "present" -> value.present();
                            case "absent" -> !value.present();
                            default -> value.present() && LocalDefinitions.equal(value.value(), test.path("value"),
                                type.port().path("type").asText(), type.locals());
                        };
                        if (!passes) { applies = false; break; }
                    }
                    if (applies) {
                        if (matched != null) throw failure("CHOICE-OVERLAP", "More than one rule applies to this case.");
                        matched = alternative;
                        if (first) break;
                    }
                }
                if (matched == null) matched = fallback;
                if (matched == null) throw failure("CHOICE-NO-MATCH", "No rule covers the observed values for " + step.path("name").asText() + ".");
                return new Selection(matched, observations, "", "");
            } catch (Exception unavailable) {
                String code = unavailable instanceof RuneFunctions.Failure failure ? failure.code : "CHOICE-INPUT";
                return new Selection(null, observations, code, Objects.toString(unavailable.getMessage(), "The deciding value could not be read."));
            }
        }

        ObjectNode outcome(JsonNode step, Selection selection) throws Exception {
            JsonNode alt = selection.alternative();
            if (alt == null) throw failure(selection.code(), selection.message());
            if (alt.has("question")) throw failure("RULE-NEEDED", alt.path("question").asText());
            Value result = alt.path("noAction").asBoolean() ? new Value(false, null) : values.of(alt.path("result"));
            Contract contract = output(step);
            if (result.present()) LocalDefinitions.portValue(result.value(), contract.port(), contract.locals(), 0);
            else if (contract.min() > 0) throw failure("REQUIRED-001", "The selected rule needs to produce " + contract.port().path("name").asText() + ".");
            ObjectNode out = object().put("status", "COMPLETED").put("present", result.present())
                .put("outputType", contract.port().path("type").asText());
            if (result.present()) out.set("actual", result.value());
            return out;
        }
    }

    record Selection(JsonNode alternative, ArrayNode observations, String code, String message) {
        ObjectNode evidence() {
            ObjectNode row = object();
            row.set("observations", observations);
            if (alternative != null) row.put("alternativeId", alternative.path("id").asText())
                .put("name", alternative.path("name").asText());
            else row.put("code", code).put("message", message);
            return row;
        }
    }

    private static JsonNode alternative(JsonNode choice, String id) {
        if (choice != null) for (JsonNode alt : choice.path("choice").path("alternatives"))
            if (alt.path("id").asText().equals(id)) return alt;
        return null;
    }

    private static String id(JsonNode step) { return step.path("occurrenceId").asText(); }
}
