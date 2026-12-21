package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.finos.cdm.author.function.LocalDefinitions;
import org.finos.cdm.author.function.NativeRuneExecution;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.*;

import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/**
 * Per-obligation proofs for unreachable input checks in one saved workflow.
 *
 * Derive constancy solely from the current, validated graph. A verified positive
 * receipt confirms that the same binding was compiled and used. Seeing the same
 * value repeatedly never establishes constancy. Only FIXED facts can exclude
 * one specified outcome. They are neither observed tests nor human decisions.
 */
final class FixedTermEvidence {
    private static final String VERSION = "fixed-term-reachability/1";
    private static final Map<String,String> SIGNS = Map.of(
            "eq","=", "ne","≠", "lt","<", "le","≤", "gt",">", "ge","≥");

    /** Only created after the service verifies the native rows, report, compiled package and source bytes. */
    record Receipt(JsonNode check, JsonNode candidate, JsonNode report, Map<String,JsonNode> rows) {}
    private record Step(JsonNode node, JsonNode fn, int order) {
        String id() { return node.path("occurrenceId").asText(); }
        String unit(String input) { return node.path("inputUnits").path(input).asText(); }
    }
    private record Hop(Step step, JsonNode port, JsonNode source) {}
    private record Literal(Step step, JsonNode expression, boolean producer) {}
    private record Binding(String type, BigDecimal value, String unit, String name, String evidence, List<Hop> hops, Literal literal) {}

    private final JsonNode schema, model;
    private final Map<String,Step> steps = new LinkedHashMap<>();
    private final Set<String> verifiedFiles = new HashSet<>();
    private Boolean verifiedPackage;
    private Set<String> observations = Set.of();
    private final Set<String> witnessed;
    private final Receipt receipt;
    private final ObjectNode diagnostics = object();
    private int remaining = 4096;

    private FixedTermEvidence(JsonNode schema, JsonNode model, Set<String> witnesses, Receipt receipt) {
        this.schema = schema;
        this.model = model;
        this.witnessed = witnesses;
        this.receipt = receipt;
    }

    static ObjectNode explain(JsonNode schema, JsonNode model, Set<String> witnesses, Receipt receipt) {
        try {
            return new FixedTermEvidence(schema, model, witnesses, receipt).analyse();
        } catch (RuntimeException unsupported) {
            // A damaged, old or unsupported descriptor must leave every requirement open.
            return object();
        }
    }

    private ObjectNode analyse() {
        JsonNode d = schema.path("executionDefinition");
        if (!"whole".equals(schema.at("/testScope/mode").textValue())
                || !"composer-workflow".equals(schema.path("kind").textValue())
                || !schema.path("ready").asBoolean() || !schema.at("/view/validation/ready").asBoolean()
                || !schema.path("sourceDefinition").equals(d)
                || !schema.path("sourceHash").equals(d.path("contentHash"))
                || !schema.path("sourceHash").equals(model.path("definitionHash"))
                || !schema.path("sourceRevision").equals(model.path("revision"))
                || !model.path("current").asBoolean() || d.path("steps").size() > 512) return diagnostics;
        Map<String,JsonNode> typed = new HashMap<>(), nodes = new HashMap<>();
        for (var step : schema.at("/view/steps"))
            if (typed.put(step.path("occurrenceId").asText(), step) != null) return diagnostics;
        for (var node : d.path("steps"))
            if (nodes.put(node.path("occurrenceId").asText(), node) != null) return diagnostics;
        int order = 0;
        for (var key : d.path("sequence")) {
            String id = key.asText();
            var node = nodes.get(id);
            var view = typed.get(id);
            if (node == null || view == null || steps.containsKey(id)) return diagnostics;
            if (!"function".equals(node.path("kind").asText()) || node.has("branch")
                    || node.has("condition") || node.has("collection") || node.has("childDefinition")
                    || !"definition".equals(node.at("/function/kind").asText())
                    || !node.path("function").equals(view.path("function"))
                    || !node.path("reads").equals(view.path("reads"))) continue;
            steps.put(id, new Step(node, view.at("/step/rune"), order++));
        }
        for (Step step : steps.values()) {
            int index = 0;
            for (JsonNode guard : step.fn.path("conditions")) {
                if (--remaining < 0 || diagnostics.size() >= 128) return diagnostics;
                inspect(step, guard, index++);
            }
        }
        return diagnostics;
    }

    private static JsonNode unique(JsonNode items, String key, String id) {
        if (id.isBlank()) return null;
        JsonNode match = null;
        for (JsonNode item : items) if (id.equals(item.path(key).textValue())) {
            if (match != null) return null;
            match = item;
        }
        return match;
    }

    // Match only the direct sources this proof understands. A later schema may add
    // transformations or runtime overrides that pass older type and unit checks.
    private static boolean direct(JsonNode source) {
        Set<String> fields = switch (source.path("kind").asText()) {
            case "election" -> Set.of("kind","value","contract","localTypes","unit","evidence");
            case "literal" -> Set.of("kind","value","unit");
            case "output" -> Set.of("kind","occurrenceId","outputPortId","fieldPath");
            default -> null;
        };
        if (fields == null) return false;
        for (var entry : source.properties()) if (!fields.contains(entry.getKey())) return false;
        return true;
    }

    private static boolean required(JsonNode port) {
        return port != null && port.path("min").isIntegralNumber() && port.path("min").asInt() == 1
                && port.path("max").isIntegralNumber() && port.path("max").asInt() == 1;
    }

    private static boolean same(JsonNode port, JsonNode other) {
        return required(port) && required(other) && port.path("type").equals(other.path("type"))
                && port.path("constraints").equals(other.path("constraints"));
    }

    private static BigDecimal exact(JsonNode n, String type) {
        if (!n.isTextual() || n.textValue().length() > 128) return null;
        String s = n.textValue();
        if ("int".equals(type) && s.matches("-?(?:0|[1-9][0-9]{0,8})")) return new BigDecimal(s);
        if (!"number".equals(type) || !s.matches("-?(?:0|[1-9][0-9]*)(?:[.][0-9]+)?")) return null;
        var value = new BigDecimal(s);
        return value.precision() <= 34 && value.scale() <= 34 ? value : null;
    }

    private static BigDecimal constant(JsonNode expression, String type) {
        String kind = expression.path("kind").asText();
        if (!type.equals("literal".equals(kind) ? expression.path("type").asText() : kind)
                || expression.path("nodeId").asText().isBlank()) return null;
        for (var entry : expression.properties())
            if (!Set.of("nodeId","kind","type","value","unit").contains(entry.getKey())) return null;
        return exact(expression.path("value"), type);
    }

    /** Walk backwards only through required, exact references and constructor fields. */
    private Binding binding(Step step, String inputId) {
        List<Hop> hops = new ArrayList<>();
        JsonNode expected = null;
        String unit = step.unit(inputId);
        while (step != null && hops.size() < 16 && --remaining >= 0) {
            var port = unique(step.fn.path("inputs"), "id", inputId);
            var source = step.node.path("reads").path(inputId);
            if (!required(port) || (expected != null && !same(expected, port)) || !step.unit(inputId).equals(unit)
                    || step.node.path("inputScopes").has(inputId) || !direct(source)) return null;
            String type = port.path("type").asText();
            if (!Set.of("int","number").contains(type)) return null;
            hops.add(new Hop(step, port, source));
            switch (source.path("kind").asText()) {
                case "election", "literal" -> {
                    boolean elected = "election".equals(source.path("kind").asText());
                    if (elected && (!same(port, source.path("contract"))
                            || !port.path("id").equals(source.at("/contract/id"))
                            || source.path("evidence").asText().isBlank())) return null;
                    if (!elected && !"number".equals(type)) return null;
                    if (!unit.equals(source.path("unit").asText())) return null;
                    BigDecimal number = exact(source.path("value"), type);
                    if (number == null) return null;
                    LocalDefinitions.portValue(source.path("value"), port, step.fn.path("localTypes"), 0);
                    return new Binding(type, number, unit, port.path("name").asText(),
                            source.path("evidence").asText("Fixed value in Design Studio"), List.copyOf(hops), null);
                }
                case "output" -> {
                    Step producer = steps.get(source.path("occurrenceId").asText());
                    if (producer == null || producer.order >= step.order
                            || !unit.equals(WorkflowMeasures.project(producer.node,source))) return null;
                    JsonNode fn = producer.fn, output = fn.path("output"), path = source.path("fieldPath");
                    if (!required(output) || !output.path("id").equals(source.path("outputPortId"))
                            || !fn.at("/set/target").equals(output.path("id")) || !fn.path("additions").isEmpty()
                            || !path.isArray() || path.size() > 1) return null;
                    JsonNode expr = fn.at("/set/expression");
                    expected = output;
                    if (path.size() == 1) {
                        JsonNode declaration = unique(fn.path("localTypes"), "id", output.path("type").asText());
                        if (declaration == null || !"record".equals(declaration.path("kind").asText())
                                || !"construct".equals(expr.path("kind").asText())
                                || !output.path("type").equals(expr.path("typeId"))) return null;
                        expected = unique(declaration.path("fields"), "id", path.get(0).asText());
                        JsonNode field = unique(expr.path("fields"), "fieldId", path.get(0).asText());
                        if (field == null) return null;
                        expr = field.path("expression");
                    }
                    if (!same(port, expected)) return null;
                    if (!"reference".equals(expr.path("kind").asText())) {
                        BigDecimal fixed = constant(expr, type);
                        if (fixed == null || !unit.equals(expr.path("unit").asText()) || !path.isEmpty()) return null;
                        LocalDefinitions.portValue(expr.path("value"), port, step.fn.path("localTypes"), 0);
                        return new Binding(type, fixed, unit, port.path("name").asText(),
                                "Fixed by “" + producer.node.path("name").asText() + "”", List.copyOf(hops),
                                new Literal(producer, expr, true));
                    }
                    inputId = expr.path("inputId").asText();
                    step = producer;
                }
                default -> { return null; }
            }
        }
        return null;
    }

    private void inspect(Step step, JsonNode guard, int index) {
        var expr = guard.path("expression");
        String operator = expr.path("kind").asText();
        if (!SIGNS.containsKey(operator) || guard.path("id").asText().isBlank()) return;
        boolean reversed = "reference".equals(expr.at("/right/kind").asText());
        JsonNode ref = expr.path(reversed ? "right" : "left"), literal = expr.path(reversed ? "left" : "right");
        String type = literal.path("kind").asText();
        if ("literal".equals(type)) type = literal.path("type").asText();
        BigDecimal limit = constant(literal, type);
        if (limit == null) return;
        boolean reference = "reference".equals(ref.path("kind").asText());
        Binding binding;
        if (reference) binding = binding(step, ref.path("inputId").asText());
        else {
            BigDecimal fixed = constant(ref, type);
            if (fixed == null) return;
            binding = new Binding(type, fixed, ref.path("unit").asText(), "First value in the check",
                    "Fixed in the rule “" + guard.path("name").asText() + "”", List.of(), new Literal(step, ref, false));
        }
        if (binding == null || !type.equals(binding.type)) return;
        // A typed zero is invariant across compatible measures. A non-zero limit
        // on a measured input needs its own reviewed measure to be demonstrable.
        if (literal.has("unit") && !binding.unit.equals(literal.path("unit").asText())) return;
        if (!binding.unit.isEmpty() && limit.signum() != 0 && !literal.has("unit")) return;
        int order = reversed ? limit.compareTo(binding.value) : binding.value.compareTo(limit);
        boolean holds = switch (operator) {
            case "gt" -> order > 0;
            case "ge" -> order >= 0;
            case "lt" -> order < 0;
            case "le" -> order <= 0;
            case "eq" -> order == 0;
            default -> order != 0;
        };
        String value = binding.value.toPlainString(), threshold = limit.toPlainString();
        String rule = (reversed ? threshold : reference ? binding.name : value) + " " + SIGNS.get(operator) + " "
                + (reversed ? binding.name : threshold);
        String key = step.id() + "/conditions/" + index + "/expression/";
        String rejection = "reject/" + step.id() + "/conditions/" + guard.path("id").asText();
        ObjectNode data = object().put("policy",VERSION).put("step",step.node.path("name").asText())
                .put("rule",rule).put("ownerId",guard.path("id").asText()).put("occurrenceId",step.id())
                .put("operator",operator).put("name",binding.name).put("value",value).put("unit",binding.unit)
                .put("source",binding.evidence).put("definitionHash",schema.path("sourceHash").asText())
                .put("revision",schema.path("sourceRevision").asInt()).put("type",type)
                .put("conditionHash",hash(guard)).put("flowBasis",model.path("flowBasis").asText())
                .put("reviewBasis",hash(model.path("stepHashes"))).put("contextHash",schema.path("contextHash").asText());
        if (model.has("originalReading")) data.put("readingHash",hash(model.path("originalReading")));
        var chain = data.putArray("bindings");
        for (var hop : binding.hops) {
            var link = chain.addObject().put("occurrenceId",hop.step.id())
                    .put("functionHash",hop.step.node.at("/function/contentHash").asText())
                    .put("inputId",hop.port.path("id").asText()).put("sourceHash",hash(hop.source));
            if (hop.source.has("fieldPath")) link.set("fieldPath",hop.source.path("fieldPath"));
        }
        if (binding.literal != null) {
            var origin = binding.literal;
            chain.addObject().put("occurrenceId",origin.step.id())
                    .put("functionHash",origin.step.node.at("/function/contentHash").asText())
                    .put("nodeId",origin.expression.path("nodeId").asText()).put("sourceHash",hash(origin.expression))
                    .put("kind",origin.producer ? "outputLiteral" : "ruleLiteral");
        }
        String fixed = reference ? "This contract fixes “" + binding.name + "” at " + value + ". "
                : "The check “" + rule + "” always uses " + value + " as its first value. ";
        if (!holds) {
            data.put("status","INVALID");
            add(data, "positive", fixed + "That fails the required check “" + rule + "”. Review the agreed term and the rule.");
            return;
        }
        var impossible = new LinkedHashMap<String,String>();
        impossible.put(rejection, "The rule “" + rule + "” cannot reject it.");
        impossible.put(key + "false", "The comparison “" + rule + "” always holds.");
        if (!Set.of("eq","ne").contains(operator)) {
            if (order != 0) impossible.put(key + "boundary", "It cannot equal " + threshold + ".");
            if (order >= 0) impossible.put(key + "below", "It cannot be " + (reversed ? "above " : "below ") + threshold + ".");
            if (order <= 0) impossible.put(key + "above", "It cannot be " + (reversed ? "below " : "above ") + threshold + ".");
        }
        if (impossible.keySet().stream().anyMatch(witnessed::contains)) return;
        String outcome = key + (order < 0 ? "below" : order > 0 ? "above" : "boundary");
        if (receipt != null && witnessed.contains("positive") && matchingRun(binding) && matchingGuard(step,guard)
                && observations.contains("positive") && observations.contains(key + "true")
                && (Set.of("eq","ne").contains(operator) || observations.contains(outcome))) {
            data.put("status","FIXED").put("buildHash",receipt.check.path("buildHash").asText())
                    .put("packageHash",receipt.check.path("sourceHash").asText())
                    .put("testId",receipt.report.path("testId").asText())
                    .put("runId",receipt.report.path("runId").asText())
                    .put("reportHash",receipt.report.path("reportHash").asText())
                    .put("suiteHash",receipt.check.path("suiteHash").asText())
                    .put("candidateHash",receipt.check.path("candidateHash").asText())
                    .put("compilerHash",hash(receipt.candidate.at("/checks/compilerEvidence")))
                    .put("proofHash",receipt.check.path("contentHash").asText());
            impossible.forEach((id, reason) -> add(data, id, fixed + reason));
        } else {
            data.put("status","UNVERIFIED");
            add(data, rejection, "The saved value for " + binding.name + " is " + value
                    + ". Friel still needs to verify that the contract and the generated code use the same fixed value.");
        }
    }

    private void add(ObjectNode data, String id, String reason) {
        if (diagnostics.size() >= 128 || witnessed.contains(id) || !schema.path("requiredEvidence").has(id) || diagnostics.has(id)) return;
        var entry = data.deepCopy().put("obligation",id).put("reason",reason);
        entry.put("diagnosticHash",hash(entry));
        diagnostics.set(id,entry);
    }

    /** Check the compiled coordinator and each actual transition independently of its business output. */
    private boolean currentPackage() {
        var report = receipt.report;
        var check = receipt.check;
        var candidate = receipt.candidate;
        var manifest = candidate.path("manifest");
        var compiler = candidate.at("/checks/compilerEvidence");
        var replay = compiler.at("/comparisons/0");
        if (!ContractTestEvidence.qualified(report) || ContractTestScope.local(report.path("testSchema"))
                || !"COMPLETED".equals(report.path("status").textValue())
                || !report.at("/wholeOutput/present").asBoolean()
                || !report.at("/testSchema/executionDefinition").equals(schema.path("executionDefinition"))
                || !report.at("/testSchema/sourceDefinition").equals(schema.path("sourceDefinition"))
                || !report.at("/testSchema/fields").equals(schema.path("fields"))
                || !report.at("/testSchema/requiredEvidence").equals(schema.path("requiredEvidence"))
                || !report.path("definition").equals(schema.path("executionDefinition"))
                || !check.path("definitionHash").equals(schema.path("sourceHash"))
                || !check.path("revision").equals(schema.path("sourceRevision"))
                || !check.path("reportHash").equals(report.path("reportHash"))
                || !check.path("testId").equals(report.path("testId"))
                || !report.at("/testSchema/contextHash").equals(schema.path("contextHash"))
                || !report.path("sourceDefinition").equals(schema.path("sourceDefinition"))
                || !schema.path("sourceHash").equals(manifest.path("definitionHash"))
                || !schema.path("sourceRevision").equals(manifest.path("revision"))
                || !"TESTED".equals(check.path("status").textValue())
                || !ContractTestEvidence.POLICY.equals(check.path("policy").textValue())
                || !candidate.path("buildHash").equals(check.path("buildHash"))
                || !check.path("runId").equals(report.path("runId"))
                || !replay.path("runId").equals(report.path("runId"))
                || !replay.path("runHash").equals(report.path("reportHash"))
                || !"MATCHES".equals(replay.path("status").textValue())
                || !compiler.path("compiled").asBoolean() || !compiler.path("generatedJavaCompiled").asBoolean()
                || !compiler.path("nativeInvocationPerformed").asBoolean() || !compiler.path("containerCleanupVerified").asBoolean()
                || !manifest.path("sourceHashes").equals(compiler.path("sourceHashes"))) return false;
        Set<String> external = new HashSet<>();
        for (var item : schema.at("/executionDefinition/externalInputs")) external.add(item.path("id").asText());
        for (var item : manifest.path("inputBindings"))
            if (!external.remove(item.path("inputId").asText())) return false;
        if (!external.isEmpty() || !checkedFile(candidate.path("mainFile").asText())) return false;
        observations = ContractTestEvidence.witnessed(report, receipt.rows);
        return true;
    }

    private boolean matchingRun(Binding binding) {
        if (verifiedPackage == null) verifiedPackage = currentPackage();
        if (!verifiedPackage) return false;
        var candidate = receipt.candidate;
        var manifest = candidate.path("manifest");
        String coordinator = candidate.path("files").path(candidate.path("mainFile").asText()).asText();
        if (binding.literal != null && binding.literal.producer) {
            var origin = binding.literal;
            var fn = checkedStep(origin.step);
            if (fn == null) return false;
            String text = emitted(fn,origin.expression);
            if (!sameNumber(text,origin.expression)) return false;
            String line = "\n    set " + fn.path("outputName").asText() + ":\n        " + text + "\n";
            if (!candidate.path("files").path(fn.path("file").asText()).asText().contains(line)) return false;
        }
        for (var hop : binding.hops) {
            String id = hop.step.id(), input = hop.port.path("id").asText();
            var row = receipt.rows.get(id);
            var fn = checkedStep(hop.step);
            var field = fn == null ? null : unique(fn.path("inputFields"),"inputId",input);
            if (field == null || !hop.port.equals(field.path("contract"))
                    || !hop.source.equals(row.path("inputSources").path(input))
                    || !binding.value.equals(exact(row.path("inputs").path(input), binding.type))
                    || !bindingMatches(hop,fn,manifest,coordinator)) return false;
            if ("output".equals(hop.source.path("kind").asText())) {
                var producer = receipt.rows.get(hop.source.path("occurrenceId").asText());
                if (producer == null || !producer.at("/outcome/present").asBoolean()) return false;
                var actual = producer.at("/outcome/actual");
                for (var path : hop.source.path("fieldPath")) actual = actual.path("fields").path(path.asText());
                if (!binding.value.equals(exact(actual,binding.type))) return false;
            }
        }
        return true;
    }

    private JsonNode checkedStep(Step step) {
        String id = step.id();
        var fn = unique(receipt.candidate.at("/manifest/functions"),"occurrenceId",id);
        var row = receipt.rows.get(id);
        var tested = unique(receipt.report.at("/testSchema/view/steps"), "occurrenceId", id);
        if (fn == null || row == null || tested == null || !step.fn.equals(tested.at("/step/rune"))
                || !"COMPLETED".equals(row.path("status").asText())
                || !row.path("runId").equals(receipt.report.path("runId"))
                || !step.node.path("function").equals(row.path("function"))
                || !step.node.path("function").equals(fn.path("function"))
                || fn.path("entryClass").asText().isBlank()
                || !fn.path("entryClass").equals(receipt.candidate.at("/checks/compilerEvidence/comparisons/0/executionTrace/calls").path(id))
                || !checkedFile(fn.path("file").asText())) return null;
        return fn;
    }

    private String emitted(JsonNode fn, JsonNode node) {
        var location = unique(fn.path("sourceMap"),"nodeId",node.path("nodeId").asText());
        if (location == null || !"coreExpression".equals(location.path("kind").asText())) return "";
        String source = receipt.candidate.path("files").path(fn.path("file").asText()).asText();
        int start = location.path("generatedStartOffset").asInt(-1), end = location.path("generatedEndOffset").asInt(-1);
        return start < 0 || end <= start || end > source.length() ? "" : source.substring(start,end);
    }

    private static boolean sameNumber(String text, JsonNode literal) {
        if (text.length() > 128 || !text.matches("-?[0-9]+(?:[.][0-9]+)?")) return false;
        return new BigDecimal(text).compareTo(new BigDecimal(literal.path("value").asText())) == 0;
    }

    /** Check the exact compiled operands and comparison independently of a matching final result. */
    private boolean matchingGuard(Step step, JsonNode guard) {
        var fn = checkedStep(step);
        if (fn == null) return false;
        var symbol = unique(fn.path("symbolMappings"),"declarationId",guard.path("id").asText());
        if (symbol == null || !"conditions".equals(symbol.path("symbolKind").asText())) return false;
        var expr = guard.path("expression");
        for (String side : List.of("left","right")) {
            var operand = expr.path(side);
            String actual = emitted(fn,operand);
            if ("reference".equals(operand.path("kind").asText())) {
                var port = unique(fn.path("inputFields"),"inputId",operand.path("inputId").asText());
                if (port == null || actual.isEmpty() || !actual.equals(port.path("field").asText())) return false;
            } else if (!sameNumber(actual,operand)) return false;
        }
        String op = switch (expr.path("kind").asText()) {
            case "le" -> "<=";
            case "ge" -> ">=";
            case "ne" -> "<>";
            default -> SIGNS.get(expr.path("kind").asText());
        };
        String actual = emitted(fn,expr);
        if (!actual.equals("(" + emitted(fn,expr.path("left")) + " " + op + " " + emitted(fn,expr.path("right")) + ")")) return false;
        String declaration = "\n    condition " + symbol.path("symbol").asText() + ":\n        " + actual + "\n";
        String code = receipt.candidate.path("files").path(fn.path("file").asText()).asText();
        return code.contains(declaration) && code.indexOf(declaration) == code.lastIndexOf(declaration);
    }

    private boolean checkedFile(String path) {
        if (verifiedFiles.contains(path)) return true;
        var text = receipt.candidate.path("files").path(path);
        boolean verified = path.endsWith(".rosetta") && text.isTextual()
                && NativeRuneExecution.hash(text.textValue().getBytes(StandardCharsets.UTF_8))
                    .equals(receipt.candidate.at("/manifest/sourceHashes").path(path).textValue());
        if (verified) verifiedFiles.add(path);
        return verified;
    }

    /**
     * Restrict proofs to the straight-line generated contract form. Match
     * the same argument position in the checked entry point and the recorded
     * step binding. A new emitter shape, adapter or ambiguous call stays open.
     */
    private boolean bindingMatches(Hop hop, JsonNode fn, JsonNode manifest, String coordinator) {
        String id = hop.step.id(), input = hop.port.path("id").asText();
        int matches = 0;
        for (var link : manifest.path("stepInputs"))
            if (id.equals(link.path("occurrenceId").textValue()) && input.equals(link.path("inputPortId").textValue())) {
                if (!hop.source.equals(link.path("source"))) return false;
                matches++;
            }
        if (matches != 1) return false;
        var state = unique(manifest.path("stateFields"), "occurrenceId", id);
        if (state == null) return false;
        String call = "\n    set contractState -> " + state.path("field").asText() + ":\n        "
                + fn.path("namespace").asText() + "." + fn.path("entryPoint").asText() + "(";
        int start = coordinator.indexOf(call), end = coordinator.indexOf(")\n", start + call.length());
        if (start < 0 || start != coordinator.lastIndexOf(call) || end < 0) return false;
        String[] args = coordinator.substring(start + call.length(),end).split(", ",-1);
        if (args.length != fn.path("inputFields").size()) return false;
        String expected;
        if (hop.source.has("value")) {
            expected = new BigDecimal(hop.source.path("value").asText()).toPlainString();
        } else {
            String producerId = hop.source.path("occurrenceId").asText();
            var parent = unique(manifest.path("stateFields"), "occurrenceId", producerId);
            var producerFn = unique(manifest.path("functions"), "occurrenceId", producerId);
            if (parent == null || producerFn == null) return false;
            var assignment = steps.get(producerId).fn.at("/set/expression");
            JsonNode selected = assignment;
            String property = "";
            expected = "(contractState -> " + parent.path("field").asText() + ")";
            for (var path : hop.source.path("fieldPath")) {
                var symbol = unique(producerFn.path("symbolMappings"),"declarationId",path.asText());
                if (symbol == null || !"field".equals(symbol.path("symbolKind").asText())) return false;
                property = symbol.path("symbol").asText();
                var field = unique(assignment.path("fields"),"fieldId",path.asText());
                if (field == null || property.isBlank()) return false;
                selected = field.path("expression");
                expected = "(" + expected + " -> " + property + ")";
            }
            // Independently pin the field copied in the producer, including the
            // case where two different fields happen to hold the same number.
            if ("reference".equals(selected.path("kind").asText())) {
                var port = unique(producerFn.path("inputFields"),"inputId",selected.path("inputId").asText());
                String token = emitted(producerFn,selected);
                if (port == null || token.isBlank() || !token.equals(port.path("field").asText())) return false;
                String body = emitted(producerFn,assignment);
                if (!property.isEmpty() && !java.util.regex.Pattern.compile("(?:\\{ |, )"
                        + java.util.regex.Pattern.quote(property + ": " + token) + "(?:, | \\})").matcher(body).find()) return false;
                String line = "\n    set " + producerFn.path("outputName").asText() + ":\n        " + body + "\n";
                if (!receipt.candidate.path("files").path(producerFn.path("file").asText()).asText().contains(line)) return false;
            }
        }
        int i = 0;
        for (var field : fn.path("inputFields")) {
            if (input.equals(field.path("inputId").textValue())) return expected.equals(args[i]);
            i++;
        }
        return false;
    }
}
