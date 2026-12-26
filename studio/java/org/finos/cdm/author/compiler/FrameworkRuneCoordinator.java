package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.workspace.FrameworkInputStore;
import org.finos.cdm.author.workspace.WorkflowChoices;
import org.finos.cdm.author.function.LocalTypes;
import org.finos.cdm.author.function.NativeConnectionValues;
import org.finos.cdm.author.function.ConnectedRuneExecution;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Readable Rune export. Observations are boundary values; only real calculations become functions. */
public final class FrameworkRuneCoordinator {
    private FrameworkRuneCoordinator(){}
    record Context(ProvisionalRuneGenerator.Function original,ObjectNode projected) {}
    private record Value(String expression,String fact,JsonNode port,Context context) {}
    private static String declaration(Value value,boolean domain){
        if(value.context!=null)return BusinessRuneSource.qualifiedDeclaration(value.context.original,value.context.projected,value.port);
        return domain?ProvisionalRuneGenerator.domainDeclaration(null,value.port):ProvisionalRuneGenerator.declaration(null,value.port);
    }
    private static Context context(JsonNode port,Collection<Context> contexts){
        if(LocalTypes.BUILTINS.contains(port.path("type").asText()))return null;
        for(Context c:contexts)if(LocalTypes.declaration(c.original.definition().path("step").path("rune").path("localTypes"),port.path("type").asText())!=null)return c;
        throw failure("EXPORT-TYPE-001","The exact local type for "+port.path("name").asText()+" could not be resolved from its saved calculation.");
    }

    /**
     * A boundary record can supply individual fields even when no calculation
     * takes the whole record. Use the native emitter for its exact type and field
     * definitions, then place those declarations in the coordinator namespace.
     */
    private static void declareObservationTypes(JsonNode definition,String namespace,Map<String,Context> contexts,
            StringBuilder declarations,ArrayNode descriptors,Set<String> symbols,boolean readable,boolean domain) {
        for(JsonNode fact:definition.path("externalInputs")){
            JsonNode port=fact.path("contract"),locals=fact.path("localTypes");
            String type=port.path("type").asText();
            if(LocalTypes.BUILTINS.contains(type)||contexts.values().stream().anyMatch(c->
                    LocalTypes.declaration(c.original.definition().path("step").path("rune").path("localTypes"),type)!=null))continue;
            String id=uuid(fact.path("id").asText());
            ObjectNode step=object().put("id",id).put("name","Declare "+port.path("name").asText()).put("purpose","Declare a workflow boundary value");
            ObjectNode rune=step.putObject("rune");
            rune.set("localTypes",locals);
            ObjectNode input=port.deepCopy(),output=port.deepCopy();
            output.put("id",org.finos.cdm.author.workspace.FrameworkInputs.stable(id,"declaration-result"));
            rune.set("output",output);rune.putArray("inputs").add(input);
            for(String key:List.of("aliases","conditions","additions","postconditions"))rune.putArray(key);
            rune.putObject("set").put("id",org.finos.cdm.author.workspace.FrameworkInputs.stable(id,"set"))
                .put("target",output.path("id").asText()).putObject("expression").put("kind","reference")
                .put("inputId",input.path("id").asText()).put("nodeId",org.finos.cdm.author.workspace.FrameworkInputs.stable(id,"reference"));
            var emitted=new ConnectedRuneExecution(java.nio.file.Path.of(".")).emit(step,1);
            String source=emitted.rune();
            int header=source.indexOf("\n\n")+2,end=source.indexOf("\ntype InputValues:\n",header);
            if(header<2||end<header)throw failure("EXPORT-CHOICE-001","The boundary record's Rune declaration could not be verified.");
            String originalNamespace=source.substring("namespace ".length(),source.indexOf('\n'));
            var declaration=new ProvisionalRuneGenerator.Function(object().set("step",step),object(),object(),source,originalNamespace,6,emitted.sourceMap());
            ObjectNode projection=object().put("namespace",namespace).put("domainSource",domain);projection.put("coordinatorLocal",true);projection.set("localTypes",locals);
            ArrayNode mappings=projection.putArray("symbolMappings");
            String typeSource = source.substring(header, end);
            if(domain)typeSource=ProvisionalRuneCore.domainTypes(typeSource,locals);
            if (readable) {
                typeSource = BusinessRuneNames.boundaryDeclarations(typeSource, locals, type,
                    fact.path("name").asText(), symbols, mappings);
            } else {
                for(JsonNode declared:locals){
                    declarationSymbol(mappings,"localType","T",declared);
                    for(JsonNode field:declared.path("fields"))declarationSymbol(mappings,"field","v",field);
                    for(JsonNode member:declared.path("members"))declarationSymbol(mappings,"enumMember","M",member);
                }
            }
            declarations.append(typeSource).append("\n\n");
            contexts.put("declaration/"+id,new Context(declaration,projection));
            descriptors.add(projection);
        }
    }

    private static void declarationSymbol(ArrayNode mappings,String kind,String prefix,JsonNode value){
        String id=uuid(value.path("id").asText()),symbol=prefix+"_"+id.replace("-","");
        mappings.addObject().put("symbolKind",kind).put("declarationId",id).put("originalSymbol",symbol).put("symbol",symbol);
    }
    private static ObjectNode blocked(ObjectNode result,String why){return result.put("eligible",false).put("reason",why);}
    private static JsonNode shape(JsonNode port){ObjectNode p=object().put("type",port.path("type").asText()).put("min",port.path("min").asInt()).put("max",port.path("max").asText());p.set("constraints",port.path("constraints").isObject()?port.path("constraints").deepCopy():object());return p;}
    private static boolean same(JsonNode a,JsonNode b){return shape(a).equals(shape(b));}
    // A single supplied value satisfies a zero-or-one parameter of the same
    // type. The reverse direction still requires a presence check.
    private static boolean fitsArgument(JsonNode from,JsonNode to){
        if(same(from,to))return true;
        if(!from.path("min").isIntegralNumber()||from.path("min").asInt()!=1
            ||!to.path("min").isIntegralNumber()||to.path("min").asInt()!=0
            ||!"1".equals(from.path("max").asText()))return false;
        ObjectNode required=to.deepCopy();
        return same(from,required.put("min",1));
    }
    // Manual steps declare their own aliases, even for the very same GBP amount.
    // Rune emits both aliases over number. Only the local declaration ID may differ.
    static boolean sameMeasure(JsonNode left,JsonNode sourceTypes,JsonNode right,JsonNode targetTypes){
        if(!"1".equals(left.path("max").asText())||!left.path("min").isIntegralNumber()
            ||!left.path("max").isIntegralNumber()||!left.path("min").equals(right.path("min"))
            ||!left.path("max").equals(right.path("max"))||left.path("min").asInt()!=1)return false;
        String from=left.path("type").asText(),to=right.path("type").asText();
        if(from.isBlank()||to.isBlank()||from.equals(to))return false;
        JsonNode a=LocalTypes.declaration(sourceTypes,from),b=LocalTypes.declaration(targetTypes,to);
        if(a==null||b==null||!"typeAlias".equals(a.path("kind").asText())||!"number".equals(a.path("type").asText())
            ||!a.path("constraints").isObject()||!a.path("constraints").isEmpty())return false;
        String label=a.path("name").asText();
        if(!label.equals("Percentage as fraction")){
            if(!label.matches("Amount in [A-Z]{3}"))return false;
            try{Currency.getInstance(label.substring(10));}catch(IllegalArgumentException e){return false;}
        }
        ObjectNode definition=a.deepCopy();definition.put("id",to);
        ObjectNode port=left.deepCopy();port.put("type",to);
        return definition.equals(b)&&same(port,right);
    }
    private static boolean measuredLink(Value value,Context target,JsonNode input){
        if(value.context==null||!value.fact.isEmpty()||value.expression.equals("empty"))return false;
        for(var c:List.of(value.context,target))if(!Set.of("native-connected/7","native-connected/9")
            .contains(c.original.reference().path("featureProfile").asText()))return false;
        return sameMeasure(value.port,value.context.original.definition().path("step").path("rune").path("localTypes"),
            input,target.original.definition().path("step").path("rune").path("localTypes"));
    }
    private static Value resolve(JsonNode ref,Map<String,Value> facts,Map<String,Value> prior,Map<String,String> ports,
                                 Collection<Context> contexts,boolean domain){
        Value value=switch(ref.path("kind").asText()){
            case "input" -> facts.get(ref.path("inputId").asText());
            case "output" -> Objects.equals(ports.get(ref.path("occurrenceId").asText()),ref.path("outputPortId").asText())?prior.get(ref.path("occurrenceId").asText()):null;
            case "absent" -> new Value("empty","",object(),null);
            case "literal" -> domain?new Value(new java.math.BigDecimal(ref.path("value").asText()).toPlainString(),"",
                object().put("type","number").put("name","Fixed amount").put("min",1).put("max",1),null):null;
            case "election" -> {
                if(!domain)yield null;
                JsonNode port=ref.path("contract");
                Context owner=context(port,contexts);
                yield new Value(constant(ref.path("value"),port,owner),"",port,owner);
            }
            default -> null;
        };
        if(value==null)return null;
        JsonNode path=ref.path("fieldPath");if(path.isMissingNode()||path.isEmpty())return value;
        if(value.context==null)return null;
        JsonNode locals=value.context.original.definition().path("step").path("rune").path("localTypes");
        var contract=new NativeConnectionValues.Contract(value.port,locals,"export");String expression=value.expression;
        for(JsonNode field:path){
            contract=NativeConnectionValues.field(contract,JSON.createArrayNode().add(field));
            expression="("+expression+" -> "+BusinessRuneSource.fieldSymbol(value.context.projected,field.asText())+")";
        }
        return new Value(expression,"",contract.port(),value.context);
    }

    private static String constant(JsonNode value,JsonNode port,Context context){
        if(value.isArray()){
            ObjectNode one=((ObjectNode)port.deepCopy()).put("min",1).put("max",1);
            StringJoiner items=new StringJoiner(", ","[","]");
            for(JsonNode item:value)items.add(constant(item,one,context));
            return value.isEmpty()?"empty":items.toString();
        }
        String type=port.path("type").asText();
        JsonNode locals=context==null?JSON.createArrayNode():context.projected.path("localTypes");
        String base=LocalTypes.base(type,locals);
        try{
            return switch(base){
                case "number","int" -> new java.math.BigDecimal(value.asText()).toPlainString();
                case "boolean" -> value.asBoolean()?"True":"False";
                case "string" -> JSON.writeValueAsString(value.asText());
                case "date","time","dateTime","zonedDateTime" -> "("+JSON.writeValueAsString(value.asText())+" "
                    +Map.of("date","to-date","time","to-time","dateTime","to-date-time","zonedDateTime","to-zoned-date-time").get(base)+")";
                default -> constantRecord(value,base,context,locals);
            };
        }catch(com.fasterxml.jackson.core.JsonProcessingException error){
            throw failure("EXPORT-ELECTION","The recorded election could not be represented in Rune.");
        }
    }

    private static String constantRecord(JsonNode value,String type,Context context,JsonNode locals){
        JsonNode declaration=LocalTypes.declaration(locals,type);
        if(declaration==null||context==null)throw failure("EXPORT-ELECTION","The recorded election's type is unavailable.");
        String qualified=context.projected.path("namespace").asText()+"."+symbolOf(context,"localType",type);
        if(declaration.path("kind").asText().equals("enum"))
            return qualified+" -> "+symbolOf(context,"enumMember",value.path("memberId").asText());
        StringJoiner fields=new StringJoiner(", ");
        if(ProvisionalRuneCore.needsPresenceMarker(declaration,locals)
            &&java.util.Set.of("native-connected/7","native-connected/9").contains(context.original.reference().path("featureProfile").asText()))
            fields.add("frielPresent: True");
        for(JsonNode field:LocalTypes.fields(declaration)){
            String id=field.path("id").asText();
            if(value.path("fields").has(id)){
                String member=declaration.path("kind").asText().equals("choice")
                    ?symbolOf(context,"localType",field.path("type").asText()):BusinessRuneSource.fieldSymbol(context.projected,id);
                fields.add(member+": "+constant(value.path("fields").path(id),field,context));
            }
        }
        fields.add("...");
        return qualified+" { "+fields+" }";
    }

    private static String symbolOf(Context context,String kind,String id){
        for(JsonNode row:context.projected.path("symbolMappings"))
            if(row.path("symbolKind").asText().equals(kind)&&row.path("declarationId").asText().equals(id))
                return row.path("symbol").asText();
        throw failure("EXPORT-ELECTION","The recorded election has an unresolved Rune symbol.");
    }

    private static String adaptRecord(Value value, Context destination, JsonNode port) {
        if (port.path("min").asInt()!=1 || !"1".equals(port.path("max").asText())) return null;
        String type=port.path("type").asText();
        JsonNode from=ExportRecordProof.flatRecord(value.context.original.definition().path("step").path("rune"),type);
        JsonNode to=ExportRecordProof.flatRecord(destination.original.definition().path("step").path("rune"),type);
        if (from==null || !from.equals(to)) return null;
        StringJoiner fields=new StringJoiner(", ");
        for (JsonNode field:to.path("fields")) {
            String id=field.path("id").asText();
            fields.add(BusinessRuneSource.fieldSymbol(destination.projected,id)+": ("+value.expression+" -> "+BusinessRuneSource.fieldSymbol(value.context.projected,id)+")");
        }
        String declared=BusinessRuneSource.qualifiedDeclaration(destination.original,destination.projected,port);
        return declared.substring(0,declared.indexOf(' '))+" { "+fields+" }";
    }

    private static final class Routing {
        private final WorkflowChoices.Graph graph;
        private final Set<String> symbols;
        private final Set<String> branchInputs;
        private final Map<String, String> selectors = new HashMap<>();
        private final Map<String, Value> facts, prior;
        private final Collection<Context> contexts;
        private final Map<String, String> ports;
        private final StringBuilder aliases, conditions = new StringBuilder();
        private final boolean domain;

        Routing(JsonNode definition, Set<String> symbols, Map<String, Value> facts, Map<String, Value> prior,
                Map<String, String> ports, StringBuilder aliases, boolean domain, Collection<Context> contexts) {
            graph = new WorkflowChoices.Graph(definition);
            branchInputs = WorkflowChoices.branchOnlyInputs(definition);
            this.symbols = symbols;
            this.facts = facts;
            this.prior = prior;
            this.ports = ports;
            this.aliases = aliases;
            this.domain = domain;
            this.contexts = contexts;
        }

        private Value resolved(JsonNode ref) {
            Value value = resolve(ref, facts, prior, ports, contexts, domain);
            if (value == null) throw failure("EXPORT-CHOICE-001", "A deciding value or alternative result could not be translated to Rune.");
            return value;
        }

        private String alias(String label, String expression) {
            // Rune 10.10 cannot generate scalar aliases over the output builder.
            if(domain)return "("+expression+")";
            String name = BusinessRuneSource.business(label, false, "choiceValue", symbols);
            aliases.append("    alias ").append(name).append(":\n        ").append(expression).append("\n");
            return name;
        }

        private void condition(String label, String expression) {
            String name = BusinessRuneSource.business(label, true, "ChoiceRequirement", symbols);
            conditions.append(domain?"    post-condition ":"    condition ").append(name).append(":\n        ").append(expression).append("\n");
        }

        private String active(JsonNode step) throws Exception {
            String active = "True";
            var scope = WorkflowChoices.Graph.path(graph, step);
            for (int i = scope.size() - 1; i >= 0; i--) {
                JsonNode branch = scope.get(i), parent = graph.choice(branch.path("choiceId").asText());
                String selected = selector(parent);
                int index = 0;
                for (JsonNode alternative : parent.path("choice").path("alternatives")) {
                    index++;
                    if (alternative.path("id").equals(branch.path("alternativeId"))) break;
                }
                active = "(if " + selected + " = " + index + " then " + active + " else False)";
            }
            return active;
        }

        void requireInputs(JsonNode step) throws Exception {
            String active = active(step);
            for (JsonNode ref : step.path("reads")) {
                if (!ref.path("kind").asText().equals("input") || !branchInputs.contains(ref.path("inputId").asText())) continue;
                Value input = resolved(ref);
                if (input.port.path("min").asInt() <= 0) continue;
                condition(step.path("name").asText() + " needs " + input.port.path("name").asText(),
                    "if " + active + " then (" + input.expression + " exists) else True");
            }
        }

        private String selector(JsonNode step) throws Exception {
            String id = step.path("occurrenceId").asText(), name = step.path("name").asText();
            String previous = selectors.get(id);
            if (previous != null) return previous;
            String active = active(step);
            JsonNode alternatives = step.path("choice").path("alternatives");
            List<String> matches = new ArrayList<>();
            List<Integer> indices = new ArrayList<>();
            int fallback = 0, position = 0;
            for (JsonNode alternative : alternatives) {
                position++;
                if (alternative.path("default").asBoolean()) {
                    fallback = position;
                    continue;
                }
                String state = "1";
                JsonNode tests = alternative.path("when");
                for (int i = tests.size() - 1; i >= 0; i--) {
                    JsonNode test = tests.get(i);
                    Value value = resolved(test.path("source"));
                    String present = "(" + value.expression + " exists)";
                    String match = switch (test.path("kind").asText()) {
                        case "present" -> present;
                        case "absent" -> "(" + value.expression + " is absent)";
                        default -> "(if " + present + " then (" + value.expression + " = " + literal(value, test.path("value")) + ") else False)";
                    };
                    state = "(if " + match + " then " + state + " else 0)";
                    if (value.port.path("min").asInt() > 0)
                        state = "(if " + present + " then " + state + " else -1)";
                }
                matches.add(alias(name + " " + alternative.path("name").asText() + " applies", state));
                indices.add(position);
            }
            boolean ordered = step.path("choice").path("selection").asText().equals("first-match");
            String selected = Integer.toString(fallback);
            for (int i = matches.size() - 1; i >= 0; i--) {
                String match = matches.get(i);
                selected = "(if " + match + " = -1 then 0 else (if " + match + " = 1 then " + indices.get(i) + " else " + selected + "))";
            }
            if (!ordered && matches.size() > 1) {
                String sum = String.join(" + ", matches.stream().map(test -> "(if " + test + " = 1 then 1 else 0)").toList());
                String resolved = String.join(" and ", matches.stream().map(test -> "(" + test + " >= 0)").toList());
                selected = "(if ((" + sum + ") <= 1) and (" + resolved + ") then " + selected + " else 0)";
            }
            String selector = alias(name + " selected alternative", selected);
            selectors.put(id, selector);
            condition(name + " resolves to a rule", "if " + active + " then (" + selector + " > 0) else True");
            return selector;
        }

        Value result(JsonNode step, Collection<Context> contexts) throws Exception {
            JsonNode out = step.path("choice").path("output");
            Context target = context(out, contexts);
            String selector = selector(step), expression = "empty";
            JsonNode alternatives = step.path("choice").path("alternatives");
            for (int i = alternatives.size() - 1; i >= 0; i--) {
                JsonNode alternative = alternatives.get(i);
                String value = "empty";
                if (!alternative.path("noAction").asBoolean()) {
                    Value result = resolved(alternative.path("result"));
                    value = result.expression;
                    if (target != null && result.context != target) {
                        if (result.context == null) throw failure("EXPORT-CHOICE-001", "The alternative's record has no saved Rune declaration.");
                        value = ConnectedRecordAdapter.adapt(value, result.context.original, result.context.projected,
                            target.original, target.projected, out);
                        if (value == null) throw failure("EXPORT-CHOICE-001", "Rune needs a record adapter for this alternative's result.");
                    }
                    if (alternative.path("result").path("kind").asText().equals("input") && result.port.path("min").asInt() > 0)
                        condition(step.path("name").asText() + " needs " + result.port.path("name").asText(),
                            "if (" + active(step) + " and " + selector + " = " + (i + 1) + ") then (" + result.expression + " exists) else True");
                }
                expression = "(if " + selector + " = " + (i + 1) + " then " + value + " else " + expression + ")";
            }
            return new Value(alias(step.path("name").asText() + " result", expression), "", out, target);
        }

        private static String literal(Value value, JsonNode term) throws Exception {
            return switch (value.port.path("type").asText()) {
                case "boolean" -> term.asBoolean() ? "True" : "False";
                case "number", "int" -> new java.math.BigDecimal(term.asText()).toPlainString();
                case "string" -> JSON.writeValueAsString(term.asText());
                case "date", "time", "dateTime", "zonedDateTime" -> "(" + JSON.writeValueAsString(term.asText()) + " "
                    + Map.of("date", "to-date", "time", "to-time", "dateTime", "to-date-time", "zonedDateTime", "to-zoned-date-time")
                        .get(value.port.path("type").asText()) + ")";
                default -> throw failure("EXPORT-CHOICE-001", "Rune cannot represent this comparison's deciding value.");
            };
        }
    }
    public static ObjectNode generateReadable(JsonNode d,JsonNode valid,FrameworkInputStore store,WorkflowRuneExport rune)throws Exception{return generate(d,valid,store,rune,true);}
    public static ObjectNode generate(JsonNode d,JsonNode valid,FrameworkInputStore store,WorkflowRuneExport rune)throws Exception{
        return generate(d,valid,store,rune,false);
    }
    static ObjectNode generate(JsonNode d,JsonNode valid,FrameworkInputStore store,WorkflowRuneExport rune,boolean readable)throws Exception{
        return generate(d,valid,store,rune,readable,ExportRecordProof.NONE);
    }
    static ObjectNode generate(JsonNode d,JsonNode valid,FrameworkInputStore store,WorkflowRuneExport rune,boolean readable,ExportRecordProof proof)throws Exception{
        return generate(d,valid,store,rune,readable,proof,false,Map.of());
    }
    public static ObjectNode generateDomain(JsonNode d,JsonNode valid,FrameworkInputStore store,WorkflowRuneExport rune)throws Exception{
        return generate(d,valid,store,rune,true,ExportRecordProof.NONE,true,Map.of());
    }
    static ObjectNode generateDomain(JsonNode d,JsonNode valid,FrameworkInputStore store,WorkflowRuneExport rune,ExportRecordProof proof)throws Exception{
        return generate(d,valid,store,rune,true,proof,true,Map.of());
    }
    static ObjectNode generateDomain(JsonNode d,JsonNode valid,FrameworkInputStore store,WorkflowRuneExport rune,
                                     Map<String,Context> provided)throws Exception{
        return generate(d,valid,store,rune,true,ExportRecordProof.NONE,true,provided);
    }
    static ObjectNode generateResolvedDomain(JsonNode definition,Map<String,Context> functions)throws Exception{
        return generate(definition,object().put("ready",true),null,null,true,ExportRecordProof.NONE,true,functions);
    }
    /** Logical parameters of the executable graph, independent of any example values.
     * Keep declaration order, cardinality, local types and the original identity.
     * The owner keeps the complete definition and its revision hash. */
    public static ArrayNode executableInputs(JsonNode definition) {
        Set<String> needed = WorkflowChoices.usedInputs(definition);
        Set<String> seen = new HashSet<>();
        ArrayNode result = JSON.createArrayNode();
        for (JsonNode fact : definition.path("externalInputs")) {
            String id = fact.path("id").asText("");
            if (id.isBlank() || !seen.add(id))
                throw failure("INPUT-001", "An input declaration is missing its identity or repeats it.");
            if (needed.remove(id)) result.add(fact.deepCopy());
        }
        if (!needed.isEmpty())
            throw failure("INPUT-001", "A step uses an input that is no longer declared.");
        return result;
    }

    // Add presence at the actual contract boundary. Never infer it from list size.
    // Physical ports are private to the compiled copy, including links across fields.
    private static void projectLists(ObjectNode d,Map<String,Context> contexts,Map<String,String> supplied,
                                     Map<String,Map<String,Value>> fixedPresence){
        var facts=d.withArray("externalInputs");
        var existing=new HashSet<String>();
        for(var fact:facts)existing.add(fact.path("id").asText());
        for(JsonNode step:d.path("steps")){
            Context ctx=contexts.get(step.path("occurrenceId").asText());
            if(ctx==null)continue;
            var ports=ctx.original.definition().path("collectionInputs");
            for(var mapping:ports.properties()){
                ObjectNode reads=(ObjectNode)step.path("reads");
                String marker=mapping.getValue().asText();
                ObjectNode link=reads.path(mapping.getKey()).deepCopy();
                if(link.has("fieldPath")&&!link.path("fieldPath").isEmpty()){
                    var path=link.withArray("fieldPath");
                    int i=path.size()-1;
                    path.set(i,TextNode.valueOf(org.finos.cdm.author.function.CollectionWire.generated(path.get(i).asText())));
                }else if(link.path("kind").asText().equals("input")){
                    String id=uuid(link.path("inputId").asText());
                    String extra=org.finos.cdm.author.function.CollectionWire.generated(id);
                    if(!existing.contains(id)||existing.contains(extra)&&!id.equals(supplied.get(extra)))
                        throw failure("EXPORT-LIST","The collection input is ambiguous.");
                    if(existing.add(extra)){
                        var fact=facts.addObject().put("id",extra).put("name","List supplied "+facts.size());
                        fact.putArray("localTypes");
                        fact.putObject("contract").put("id",extra).put("name",fact.path("name").asText())
                            .put("type","boolean").put("min",1).put("max",1);
                        supplied.put(extra,id);
                    }
                    link.put("inputId",extra);
                }else if(link.path("kind").asText().equals("absent")
                        ||link.path("kind").asText().equals("election")&&link.path("value").isArray()){
                    // Only the compiled marker for a declared optional list may supply this bit.
                    // The original read is untouched. An elected empty list is still supplied.
                    boolean present=link.path("kind").asText().equals("election");
                    var port=object().put("id",marker).put("type","boolean").put("min",1).put("max",1);
                    link=object().put("kind","election").put("value",present);
                    link.set("contract",port);
                    fixedPresence.computeIfAbsent(step.path("occurrenceId").asText(),k->new HashMap<>())
                        .put(marker,new Value(present?"True":"False","",port,null));
                }else throw failure("EXPORT-LIST","Cannot establish presence across this list connection.");
                if(reads.has(marker))throw failure("EXPORT-LIST","Ambiguous list marker.");
                reads.set(marker,link);
            }
        }
    }

    private static ObjectNode generate(JsonNode d,JsonNode valid,FrameworkInputStore store,WorkflowRuneExport rune,
                                       boolean readable,ExportRecordProof proof,boolean domain,
                                       Map<String,Context> supplied)throws Exception {
        ObjectNode result=object().put("definitionHash",d.path("contentHash").asText());if(!valid.path("ready").asBoolean())return blocked(result,"Finish the saved contract’s unresolved steps before generating its Rune code.");
        JsonNode inputMetadata=store==null?JSON.createArrayNode():store.read(d).path("inputs");
        for(JsonNode term:inputMetadata)if(!domain&&Set.of("history","fixed").contains(term.path("sourcing").path("kind").asText()))return RuneExportIssues.block(result,"This contract uses retained history or fixed elections. Its step code is available; the export must also implement those terms.",term,term.path("name").asText("Input source"),"Review how this input is supplied. Use the complete package if the contract needs its saved history or election.");
        for(JsonNode spec:(store==null?object():store.plan(d)).path("components"))if(!domain&&!spec.path("stateEffects").isEmpty())return RuneExportIssues.block(result,"This contract records state on a confirmed event. Its export needs persistent event handling.",spec,"Recorded event","Review the event on this step. The complete package supports the saved event handling.");
        if(domain){
            d=d.deepCopy();
            for(JsonNode fact:d.path("externalInputs"))((ObjectNode)fact).put("origin",inputOrigin(fact,inputMetadata));
        }
        d=d.deepCopy();
        Map<String,JsonNode> steps=new HashMap<>();d.path("steps").forEach(s->steps.put(s.path("occurrenceId").asText(),s));
        Map<String,Value> facts=new LinkedHashMap<>(),prior=new HashMap<>();Map<String,String> ports=new HashMap<>();Map<String,Set<String>> dependencies=new HashMap<>();
        Map<String,ObjectNode> functions=new LinkedHashMap<>();Map<String,List<Value>> arguments=new HashMap<>();Map<String,Context> contexts=new LinkedHashMap<>(supplied);
        for(JsonNode step:d.path("steps"))if(step.path("kind").asText("function").equals("function")&&step.path("function").path("kind").asText().equals("definition")
                &&!contexts.containsKey(step.path("occurrenceId").asText())){
            var original=rune.resolvedStep(step.path("function"));contexts.put(step.path("occurrenceId").asText(),new Context(original,domain?BusinessRuneNames.generateDomain(d,step,original)
                :readable?BusinessRuneNames.generate(d,step,original,proof):BusinessRuneSource.generate(d,step,original)));
        }
        if(domain&&supplied.isEmpty()&&!WorkflowChoices.routed(d))BusinessRuneNames.shareAmounts(contexts,steps);
        if(domain&&!WorkflowChoices.routed(d))BusinessRuneNames.shareAliases(contexts,steps);
        var suppliedLists=new LinkedHashMap<String,String>();
        var fixedPresence=new HashMap<String,Map<String,Value>>();
        projectLists((ObjectNode)d,contexts,suppliedLists,fixedPresence);
        // Resolve metadata and validate generated list marker identities against the complete
        // inventory first. Keep markers used by the physical graph alongside their owners.
        ((ObjectNode)d).set("externalInputs",FrameworkRuneCoordinator.executableInputs(d));
        Set<String> used=new HashSet<>();String inputType=BusinessRuneSource.business(d.path("name").asText()+" Inputs",true,"ContractInputs",used),parameter=BusinessRuneSource.business("supplied values",false,"suppliedValues",used);
        if(domain)used.add(ContractRuneState.OUTPUT.toLowerCase(Locale.ROOT));
        String ns="friel.generated."+ProvisionalRuneGenerator.base(d.path("name").asText(),false,"contract",Set.of()).toLowerCase(Locale.ROOT)+".v"+d.path("revision").asInt();
        StringBuilder fields=new StringBuilder(),aliases=new StringBuilder();ArrayNode bindings=JSON.createArrayNode(),requirements=JSON.createArrayNode();
        Routing routing=WorkflowChoices.routed(d)?new Routing(d,used,facts,prior,ports,aliases,domain,contexts.values()):null;
        StringBuilder declarations=new StringBuilder();ArrayNode typeDescriptors=JSON.createArrayNode();
        Set<String> typeNames = new HashSet<>(used);
        declareObservationTypes(d,ns,contexts,declarations,typeDescriptors,typeNames,readable,domain);
        Map<String,String> parameterNames=new LinkedHashMap<>(),parameterForms=new LinkedHashMap<>();
        ContractRuneState state=domain?new ContractRuneState(d.path("name").asText(),typeNames,used):null;
        StringBuilder boundaryChecks=new StringBuilder();
        for(JsonNode fact:d.path("externalInputs")){
            JsonNode port=fact.path("contract");
            Context c=context(port,contexts.values());JsonNode declared=port;
            if(routing!=null&&routing.branchInputs.contains(fact.path("id").asText()))declared=((ObjectNode)port.deepCopy()).put("min",0);
            String type=declaration(new Value("","",declared,c),domain);
            String name=BusinessRuneSource.business(fact.path("name").asText(),false,"suppliedInput",used),id=fact.path("id").asText();
            parameterNames.put(id,name);parameterForms.put(id,type);
            String origin=inputOrigin(fact,inputMetadata);
            fields.append(domain?"        ":"    ").append(name).append(" ").append(type);
            if(domain){
                String note="";
                JsonNode owner=steps.get(fact.path("scope").asText());
                if(owner!=null){
                    String pid=port.path("id").asText();
                    note=inputNote(owner,pid);
                    String calendar=calendarNote(owner,pid);
                    if(!calendar.isEmpty())note=calendar;
                    String currency=fact.path("unit").asText();
                    if("observation".equals(owner.path("kind").asText())&&"87c21e55-2abe-427d-9ca2-000000000003".equals(port.path("type").asText())
                            && currency.matches("[A-Z]{3}")&&"1".equals(port.path("max").asText())){
                        String check=BusinessRuneSource.business("Check observed "+name,true,"CheckAmount",used);
                        boolean optional=declared.path("min").asInt()==0;
                        boundaryChecks.append("    condition ").append(check).append(":\n        ");
                        if(optional)boundaryChecks.append("if ").append(name).append(" exists then ");
                        boundaryChecks.append(name).append(" -> value exists and ").append(name)
                            .append(" -> unit -> currency = \"").append(currency).append("\"")
                            .append(optional?" else True\n":"\n");
                    }
                }
                fields.append(BusinessRuneSource.description(object().put("description",originDescription(origin,fact,note))));
            }
            fields.append("\n");
            facts.put(id,new Value(domain?name:"("+parameter+" -> "+name+")",id,fact.path("contract"),c));
            ObjectNode binding=bindings.addObject().put("inputId",id).put("name",fact.path("name").asText()).put("field",name)
                .put("unit",fact.path("unit").asText()).put("businessScope",fact.path("businessScope").asText())
                .put("typeNamespace",c==null?"":BusinessRuneSource.typeNamespace(c.projected));
            if(domain)binding.put("origin",origin);
            if(declared!=port)((ObjectNode)bindings.get(bindings.size()-1)).put("branchInput",true);
        }
        for(JsonNode item:d.path("sequence")){
            String oid=item.asText();JsonNode step=steps.get(oid);if(step==null||prior.containsKey(oid))return blocked(result,"The saved sequence could not be resolved.");
            JsonNode out;Value value;
            if(routing!=null)routing.requireInputs(step);
            if(routing!=null&&WorkflowChoices.isChoice(step)){
                out=step.path("choice").path("output");value=routing.result(step,contexts.values());
            }else if(step.path("kind").asText().equals("observation")){
                JsonNode ob=step.path("observation");out=ob.path("output");value=resolve(step.path("reads").path(ob.path("inputId").asText()),facts,prior,ports,contexts.values(),domain);
                if(value==null||!same(value.port,out))return RuneExportIssues.block(result,"An observed input needs a connection or validation that this export does not yet reproduce.",step,out.path("name").asText("Observed input"),"Check the source, type and required fields of this input. Use the complete package if the connection is intentional.");
                ObjectNode requirement=requirements.addObject().put("occurrenceId",oid).put("step",step.path("name").asText())
                    .put("name",out.path("name").asText()).put("external",!value.fact.isEmpty()).put("inputId",value.fact);
                if(domain)requirement.set("source",step.path("reads").path(ob.path("inputId").asText()).deepCopy());
            }else if(step.path("kind").asText().equals("function")&&contexts.containsKey(oid)){
                Context ctx=contexts.get(oid);var fn=ctx.original;out=fn.definition().path("step").path("rune").path("output");ObjectNode projected=ctx.projected;List<Value> args=new ArrayList<>();List<String> actual=new ArrayList<>();
                for(JsonNode field:projected.path("inputFields")){
                    String inputId=field.path("inputId").asText();
                    Value arg=fixedPresence.getOrDefault(oid,Map.of()).get(inputId);
                    if(arg==null)arg=resolve(step.path("reads").path(inputId),facts,prior,ports,contexts.values(),domain);
                    if(arg==null)return RuneExportIssues.block(result,"A calculation requires an input connection that cannot yet be emitted as Rune.",step,field.path("name").asText("Input"),"Review where this input comes from and the selected field on the preceding step.");
                    boolean measured=measuredLink(arg,ctx,field.path("contract"));
                    if(!arg.expression.equals("empty")&&!fitsArgument(arg.port,field.path("contract"))&&!measured)return RuneExportIssues.block(result,"The connection to "+field.path("name").asText()+" needs a typed adapter this export cannot reproduce.",step,field.path("name").asText("Input"),"Review the connected values, their types and how many values each end accepts. Use the complete package if the conversion is required.");
                    String expression=arg.expression;
                    if(!measured&&!projected.has("measureNamespace")&&!LocalTypes.BUILTINS.contains(field.path("contract").path("type").asText())&&arg.context!=null&&!arg.context.projected.path("namespace").equals(projected.path("namespace"))){
                        expression=ConnectedRecordAdapter.adapt(arg.expression,arg.context.original,arg.context.projected,ctx.original,ctx.projected,field.path("contract"));
                        if(expression==null)expression=proof==ExportRecordProof.NONE?null:adaptRecord(arg,ctx,field.path("contract"));
                        if(expression==null) return RuneExportIssues.block(result,"The local type connection to "+field.path("name").asText()+" needs an explicit cross-function adapter.",step,field.path("name").asText("Input"),"These functions declare the record separately. Connect individual fields if that matches the contract, or use the complete package to pass the whole record.");
                    }
                    args.add(arg);actual.add(expression);
                    if(domain){
                        ObjectNode row=requirements.addObject().put("occurrenceId",oid).put("step",step.path("name").asText())
                            .put("name",field.path("name").asText()).put("inputPortId",field.path("inputId").asText());
                        row.set("source",step.path("reads").path(field.path("inputId").asText()).deepCopy());
                    }
                }
                String call=BusinessRuneSource.call(projected,actual);
                if(domain)value=new Value(call,"",out,ctx);
                else {
                    String alias=BusinessRuneSource.business(step.path("name").asText()+" result",false,"stepResult",used);
                    aliases.append("    alias ").append(alias).append(":\n        ").append(call).append("\n");
                    value=new Value(alias,"",out,ctx);
                }
                functions.put(oid,projected);arguments.put(oid,args);
            }else{
                String behaviour=step.path("function").path("kind").asText().equals("supplied-java")
                    ? " requires its supplied Java implementation. Rune source alone would be incomplete."
                    : " uses control or calculation behaviour this export does not yet reproduce.";
                return RuneExportIssues.block(result,step.path("name").asText()+behaviour,step,"Step behaviour","Review how this step runs. Use the complete package to retain the current behaviour.");
            }
            if(domain){
                String expression=value.expression;
                JsonNode statePort=value.port;
                String guard=routing==null?"True":routing.active(step);
                if(!guard.equals("True")){
                    expression="if "+guard+" then "+expression+" else empty";
                    statePort=((ObjectNode)statePort.deepCopy()).put("min",0);
                }
                String label=out.path("name").asText(step.path("name").asText());
                String stateField=state.record(oid,label,declaration(new Value("","",statePort,value.context),true),expression);
                value=new Value(stateField,value.fact,value.port,value.context);
            }
            prior.put(oid,value);ports.put(oid,out.path("id").asText());Set<String> deps=new HashSet<>();
            List<JsonNode> reads=WorkflowChoices.controls(step);step.path("reads").forEach(reads::add);
            for(JsonNode alternative:step.path("choice").path("alternatives"))reads.add(alternative.path("result"));
            for(JsonNode ref:reads)if(ref.path("kind").asText().equals("output"))deps.add(ref.path("occurrenceId").asText());
            dependencies.put(oid,deps);
        }
        Value finalValue=resolve(d.path("finalOutput"),facts,prior,ports,contexts.values(),domain);String finalId=d.path("finalOutput").path("occurrenceId").asText();if(finalValue==null||!domain&&!prior.containsKey(finalId))return RuneExportIssues.block(result,"The selected output cannot yet be exported faithfully.",d.path("finalOutput"),"Overall result","Review the selected output and field on the canvas.");
        Set<String> reached=new HashSet<>();Deque<String> queue=new ArrayDeque<>();queue.add(finalId);while(!queue.isEmpty()){String from=queue.removeFirst();if(reached.add(from))queue.addAll(dependencies.getOrDefault(from,Set.of()));}
        if(!domain&&reached.size()!=steps.size()){
            for(JsonNode step:d.path("steps"))if(!reached.contains(step.path("occurrenceId").asText()))
                RuneExportIssues.block(result,"Some steps do not feed the final value. Their execution requires the runtime sequence.",step,"Independent step",
                    "Check whether the overall result should use this step. If the step is intentionally independent, the complete package preserves it.");
            return result;
        }
        if(!domain&&functions.isEmpty()&&(routing==null||routing.selectors.isEmpty()))return blocked(result,"These business steps only declare supplied inputs. There is no Rune calculation to generate.");
        boolean single=(!domain||steps.size()==1)&&functions.size()==1&&(routing==null||routing.selectors.isEmpty())&&declarations.isEmpty();ObjectNode only=functions.values().stream().findFirst().orElse(null);String onlyId=functions.keySet().stream().findFirst().orElse("");Set<String> consumed=new HashSet<>();
        if(single){
            List<Value> args=arguments.get(onlyId);int i=0;for(JsonNode field:only.path("inputFields")){Value arg=args.get(i++);if(arg.fact.isEmpty()||!consumed.add(arg.fact)||!same(arg.port,field.path("contract")))single=false;}
            single&=consumed.equals(facts.keySet())&&finalValue.expression.equals(prior.get(onlyId).expression)&&same(finalValue.port,prior.get(onlyId).port);
        }
        ObjectNode files=object(),names=object(),map=object();ArrayNode calculations=JSON.createArrayNode();
        for(var entry:functions.entrySet()){
            ObjectNode fn=entry.getValue();String file=single?"rune/contract.rosetta":"rune/functions/"+uuid(entry.getKey()).replace("-","")+"/r_"+fn.path("revision").asInt()+"/function.rosetta";
            if(readable)for(JsonNode symbol:fn.path("symbolMappings"))((ObjectNode)symbol).put("generatedFile",file);files.put(file,fn.path("source").asText());names.put(file,fn.path("entryPoint").asText());ArrayNode locations=(ArrayNode)fn.path("sourceMap").deepCopy();for(JsonNode location:locations)((ObjectNode)location).put("generatedFile",file);map.set(file,locations);
            ObjectNode row=fn.deepCopy();row.remove("source");row.put("file",file);calculations.add(row);
        }
        // Imported aliases point to their declaration. Expression spans stay in the calling file.
        for(JsonNode fn:calculations)if(fn.has("aliasNamespace")||fn.has("measureNamespace")){
            for(JsonNode owner:calculations)if(owner.path("namespace").asText().equals(BusinessRuneSource.typeNamespace(fn)))
                for(JsonNode row:fn.path("symbolMappings"))if(Set.of("localType","field").contains(row.path("symbolKind").asText()))
                    ((ObjectNode)row).put("generatedFile",owner.path("file").asText());
        }
        String mainFile,entryPoint,entryClass;
        if(single){mainFile=only.path("file").asText();entryPoint=only.path("entryPoint").asText();entryClass=only.path("entryClass").asText();
            bindings.removeAll();int i=0;for(JsonNode field:only.path("inputFields")){Value v=arguments.get(onlyId).get(i++);JsonNode fact=object();for(JsonNode f:d.path("externalInputs"))if(f.path("id").asText().equals(v.fact))fact=f;
                bindings.addObject().put("inputId",v.fact).put("name",field.path("name").asText()).put("field",field.path("field").asText()).put("unit",fact.path("unit").asText()).put("businessScope",fact.path("businessScope").asText()).put("typeNamespace",only.path("namespace").asText());
                if(domain)((ObjectNode)bindings.get(i-1)).put("origin",inputOrigin(fact,inputMetadata));}
        }else{
            used.addAll(typeNames);
            entryPoint=BusinessRuneSource.business("Calculate "+d.path("name").asText(),true,"CalculateContract",used);entryClass=ns+".functions."+entryPoint;mainFile="rune/contract.rosetta";
            String header="namespace "+ns+"\nversion \"1\"\n\n"+declarations;
            String source;
            if(domain){
                String outputField=state.result(finalId,finalValue.port.path("name").asText("Overall result"),
                    declaration(finalValue,true),finalValue.expression);
                source=header+state.typeDeclaration()+"func "+entryPoint+":\n"
                    +(facts.isEmpty()?"":"    inputs:\n"+fields)+state.outputDeclaration(outputField)+aliases+boundaryChecks
                    +state.assignments()+(routing==null?"":routing.conditions);
                if(routing==null){
                    var reserved=new HashSet<>(typeNames);reserved.addAll(used);
                    source+=MeasuredRune.write(d,steps.get(finalId),finalValue.port,declaration(finalValue,true),
                        outputField,entryPoint,parameterNames,parameterForms,reserved);
                }
                result.put("outputField",outputField);
                result.set("stateFields",state.fields().deepCopy());
            }else source=header+(facts.isEmpty()?"":"type "+inputType+":\n"+fields+"\n")+"func "+entryPoint+":\n"
                +(facts.isEmpty()?"":"    inputs:\n        "+parameter+" "+inputType+" (1..1)\n")
                +"    output:\n        result "+declaration(finalValue,false)+"\n"+aliases
                +(routing==null?"":routing.conditions)+"    set result:\n        "+finalValue.expression+"\n";
            if(domain)source=BusinessRuneNames.importReferences(source,functions.values());
            files.put(mainFile,source);names.put(mainFile,entryPoint);
        }
        if(domain){
            result.put("namingPolicy",BusinessRuneNames.DOMAIN_POLICY).put("directInputs",true);
            result.set("externalInputs",d.path("externalInputs").deepCopy());
        }
        for(JsonNode binding:bindings){
            String owner=suppliedLists.get(binding.path("inputId").asText());
            if(owner!=null)((ObjectNode)binding).put("presenceOf",owner);
        }
        result.put("eligible",true).put("needsCoordinator",!single).put("functionCount",functions.size()).put("entryPoint",entryPoint).put("entryClass",entryClass).put("mainFile",mainFile).put("inputType",domain?"":single?only.path("inputType").asText():inputType).put("inputParameter",domain?"":single?only.path("inputParameter").asText():parameter);
        if(!typeDescriptors.isEmpty())result.set("coordinatorTypes",typeDescriptors);
        result.put("outputNamespace",finalValue.context==null?"":BusinessRuneSource.typeNamespace(finalValue.context.projected));result.set("outputContract",finalValue.port.deepCopy());result.set("outputLocalTypes",finalValue.context==null?JSON.createArrayNode():finalValue.context.projected.path("localTypes").deepCopy());result.set("files",files);result.set("names",names);result.set("sourceMaps",map);result.set("functions",calculations);result.set("inputBindings",bindings);result.set("inputRequirements",requirements);return result;
    }
    static String inputOrigin(JsonNode fact,JsonNode metadata){
        String id=fact.path("id").asText();
        for(JsonNode input:metadata){
            if(id.equals(input.path("logicalId").asText())||id.equals(input.path("source").path("inputId").asText()))
                return input.path("origin").asText("unclassified");
        }
        return fact.path("origin").asText("unclassified");
    }

    static String inputNote(JsonNode step,String port){
        JsonNode notes=step.at("/scope/inputDescriptions");
        return cleanNote(notes.path(port).asText(""));
    }
    static String calendarNote(JsonNode step,String port){
        JsonNode plan=step.at("/scope/calendars").path(port);
        if(!plan.isObject())return "";
        return "Working days from 1 January of the start year, Monday to Friday, excluding "
            +plan.path("exclusions").toString()+". Supply 530 consecutive working dates numbered from 1. See calendar-inputs.json.";
    }
    static String cleanNote(String value){
        String note=value.strip().replaceAll("[\\p{Cntrl}]+"," ");
        if(note.length()>500)throw failure("INPUT-001","Keep the input description within 500 characters.");
        return note;
    }
    static String originDescription(String origin,JsonNode fact,String meaning){
        String description=switch(origin){
            case "agreement" -> "Contract term";
            case "market", "position", "lifecycle" -> "Runtime input";
            default -> "";
        };
        if(fact.path("unit").isTextual()&&!fact.path("unit").asText().isBlank())description+=(description.isEmpty()?"Unit · ":" in ")+fact.path("unit").asText();
        if(fact.path("businessScope").isTextual()&&!fact.path("businessScope").asText().isBlank())
            description+=(description.isEmpty()?"":". ")+fact.path("businessScope").asText();
        if(!meaning.isEmpty())return meaning+(description.isEmpty()?"":" · "+description);
        return description;
    }
}
