package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.LocalTypes;
import org.finos.cdm.author.function.LocalDefinitions;

import java.math.BigDecimal;
import java.util.*;

import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Business evidence is frozen before dispatch. A translation receipt alone is never an expectation. */
public final class ContractTestEvidence {
    static final String POLICY = "friel-contract-evidence/2";
    private static final String VALIDATION = "NATIVE-VALIDATION-001";
    private static final Set<String> COMPARISONS = Set.of("eq","ne","lt","le","gt","ge");
    // Frozen reports without an observer keep their original coverage semantics on reopen.
    private static final String INTEGER_OBSERVER = "typed-int/1";
    private static final String ROUTE_OBSERVER = "typed-route/2";
    private static final String DEMAND_OBSERVER = "typed-route/3";
    private static boolean routes(String key) {
        return ROUTE_OBSERVER.equals(key)||DEMAND_OBSERVER.equals(key);
    }
    public static boolean observesDemand(JsonNode report) {
        return DEMAND_OBSERVER.equals(report.at("/evidencePlan/observer").textValue());
    }
    private static final ContractTestEvidence ORIGINAL = new ContractTestEvidence(false);
    private static final ContractTestEvidence CURRENT = new ContractTestEvidence(true);
    private static final ContractTestEvidence SCOPED = new ContractTestEvidence(true,true);
    // A new proof may establish additional routes. Never credit these routes to a historical review.
    private static final ContractTestEvidence ROUTES = new ContractTestEvidence(true,true,true);
    // Used only for a new compilation comparison, never when scoring saved reports.
    private static final ContractTestEvidence EXPORT = new ContractTestEvidence(true,true,true);
    private final boolean typedInteger, scoped, typedRoutes;

    private ContractTestEvidence(boolean typedInteger) { this(typedInteger,false); }
    private ContractTestEvidence(boolean typedInteger,boolean scoped) { this(typedInteger,scoped,false); }
    private ContractTestEvidence(boolean typedInteger,boolean scoped,boolean typedRoutes) {
        this.typedInteger=typedInteger; this.scoped=scoped; this.typedRoutes=typedRoutes;
    }

    static boolean confirmed(JsonNode review) {
        return review.path("confirmed").isBoolean() && review.path("confirmed").asBoolean()
                && text(review.path("author"),120) && text(review.path("rationale"),2000);
    }
    private static boolean text(JsonNode value,int max) {
        return value.isTextual() && !value.asText().isBlank() && value.asText().length()<=max;
    }

    static ArrayNode predicates(JsonNode schema) {
        ArrayNode result=JSON.createArrayNode();
        JsonNode def=schema.path("executionDefinition");
        WorkflowChoices.Graph graph=WorkflowChoices.routed(def)?new WorkflowChoices.Graph(def):null;
        for(JsonNode step:def.path("steps")) {
            JsonNode fn=step.path("function");
            if(!"definition".equals(fn.path("kind").asText())||fn.path("revision").asInt()<=0)continue;
            String oid=step.path("occurrenceId").asText();
            JsonNode rule=rule(schema,oid);
            for(String phase:List.of("conditions","postconditions"))for(JsonNode guard:rule.path(phase)) {
                if(guard.path("id").asText().isBlank())continue;
                ObjectNode pin=object().put("schemaVersion","friel-condition-expectation/1")
                        .put("definitionHash",schema.path("sourceHash").asText()).put("occurrenceId",oid)
                        .put("ownerId",guard.path("id").asText()).put("code",VALIDATION).put("phase",phase)
                        .put("functionId",fn.path("functionId").asText()).put("functionRevision",fn.path("revision").asInt())
                        .put("functionHash",fn.path("contentHash").asText());
                pin.set("route",graph==null?JSON.createArrayNode():JSON.valueToTree(WorkflowChoices.Graph.path(graph,step)));
                result.addObject().put("step",step.path("name").asText()).put("name",guard.path("name").asText()).set("predicate",pin);
            }
        }
        return result;
    }

    static boolean knownRule(JsonNode schema,JsonNode expected) {
        for(JsonNode check:predicates(schema)) {
            JsonNode pin=check.path("predicate");
            if(pin.equals(expected.path("predicate"))&&pin.path("occurrenceId").equals(expected.path("occurrenceId"))
                    &&(!expected.has("code")||pin.path("code").equals(expected.path("code"))))return true;
        }
        return false;
    }

    static boolean inputError(JsonNode expected) { return "inputError".equals(expected.path("kind").asText()); }
    static boolean matchesInput(JsonNode expected,JsonNode error) {
        return inputError(expected)&&error.isObject()&&!error.path("inputId").asText().isBlank()
                &&!"expected".equals(error.path("inputId").asText()) && expected.path("inputId").equals(error.path("inputId"))
                &&expected.path("path").equals(error.path("path"))&&error.path("code").isTextual()
                &&expected.path("code").equals(error.path("code"));
    }

    static final String OBSERVED = "whole-output-review/1";
    static ObjectNode freeze(JsonNode claim) {
        JsonNode schema=claim.path("schema"),draft=claim.path("draft"),expected=draft.path("expectation");
        String type=expected.isMissingNode()||expected.isNull()?"exploratory":inputError(expected)?"inputError":
                "rejection".equals(expected.path("kind").asText())?"rejection":expected.path("present").asBoolean()?"value":"absence";
        ObjectNode plan=object().put("policy",POLICY).put("outcome",type).put("testId",claim.path("testId").asText())
                .put("runId",claim.path("runId").asText()).put("definitionHash",schema.path("sourceHash").asText())
                .put("revision",schema.path("sourceRevision").asInt()).put("contextHash",schema.path("contextHash").asText())
                .put("calculation",hash(schema.path("executionDefinition"))).put("inputHash",hash(draft.path("inputs")))
                .put("scope",hash(schema.path("outputs"))).put("resultTypeHash",hash(schema.path("finalLocalTypes")))
                .put("expectationHash",hash(expected)).put("comparison",claim.path("comparisonPolicy").asText("exact"))
                .put("confirmed",confirmed(draft.path("review"))&&!draft.has("variationOf")&&!type.equals("exploratory")
                        &&draft.path("definitionHash").equals(schema.path("sourceHash"))
                        &&draft.path("expectedBasis").equals(ContractTestSchema.basis(schema,draft.path("inputs")))
                        &&(draft.has("batchId")||expected.path("considered").asBoolean()));
        if(type.equals("exploratory") && OBSERVED.equals(claim.path("reviewMode").asText())){
            plan.put("reviewMode",OBSERVED).put("outcome","observed");
        }
        if(draft.has("review"))plan.set("review",draft.path("review"));
        if(draft.has("caseHash"))plan.set("caseHash",draft.path("caseHash"));
        if(schema.has("testScope")){
            plan.set("execution",ContractTestScope.pin(schema));
            plan.put("basisHash",hash(plan.has("reviewMode")?ContractTestSchema.basis(schema,draft.path("inputs")):draft.path("expectedBasis")));
            plan.put("expectationRevision",draft.path("revision").asInt());
            if(draft.has("replacesTest"))plan.set("replacesTest",draft.path("replacesTest"));
            if(draft.has("batchId"))plan.set("batchId",draft.path("batchId"));
        }
        plan.set("result",schema.path("finalContract"));
        plan.set("obligations",obligations(schema));
        String recorded=claim.at("/evidencePlan/observer").textValue();
        if (!claim.has("evidencePlan"))plan.put("observer",schema.has("testScope")?DEMAND_OBSERVER:INTEGER_OBSERVER);
        else if(INTEGER_OBSERVER.equals(recorded)||schema.has("testScope")&&routes(recorded))
            plan.put("observer",recorded);
        plan.put("suiteHash",hash(plan));
        return plan;
    }

    static boolean qualified(JsonNode report) { return validated(report,false); }
    static boolean reviewable(JsonNode report) { return validated(report,true); }
    private static boolean validated(JsonNode report,boolean allowObserved) {
        JsonNode plan=report.path("evidencePlan"),schema=report.path("testSchema"),expected=report.path("expectation");
        boolean actualReview=allowObserved && OBSERVED.equals(plan.path("reviewMode").asText())
            && "observed".equals(plan.path("outcome").asText()) && schema.has("testScope") && !ContractTestScope.local(schema)
            && !report.hasNonNull("expectation") && !report.has("batchId") && !plan.path("confirmed").asBoolean()
            && "NOT_REQUESTED".equals(report.at("/comparison/status").asText());
        if((plan.has("observer") && !INTEGER_OBSERVER.equals(plan.path("observer").textValue())
                && !(schema.has("testScope")&&routes(plan.path("observer").textValue())))
                ||!POLICY.equals(plan.path("policy").asText())||(!actualReview&&(!plan.path("confirmed").asBoolean()||!confirmed(plan.path("review"))))
                ||(!actualReview&&!"MATCHES".equals(report.at("/comparison/status").asText()))||!plan.path("testId").equals(report.path("testId"))
                ||!plan.path("runId").equals(report.path("runId"))||!plan.path("revision").equals(report.path("sourceRevision"))
                ||!plan.path("definitionHash").equals(report.path("sourceHash"))||!schema.path("sourceHash").equals(report.path("sourceHash"))
                ||!plan.path("contextHash").equals(schema.path("contextHash"))||!plan.path("result").equals(schema.path("finalContract"))
                ||!plan.path("expectationHash").asText().equals(hash(expected))
                ||!plan.path("inputHash").asText().equals(hash(report.path("inputs")))||!schema.path("ready").asBoolean()
                ||!schema.at("/view/validation/ready").asBoolean()||report.path("simulated").asBoolean()||report.hasNonNull("simulation"))return false;
        ObjectNode copy=plan.deepCopy();copy.remove("suiteHash");
        if(!hash(copy).equals(plan.path("suiteHash").asText()))return false;
        if(schema.has("testScope")||plan.has("execution")){
            if(!schema.has("testScope")||!plan.path("execution").equals(ContractTestScope.pin(schema))
                    ||!plan.path("calculation").asText().equals(hash(schema.path("executionDefinition")))
                    ||!plan.path("scope").asText().equals(hash(schema.path("outputs")))
                    ||!plan.path("resultTypeHash").asText().equals(hash(schema.path("finalLocalTypes")))
                    ||!plan.path("basisHash").asText().equals(hash(ContractTestSchema.basis(schema,report.path("inputs"))))
                    ||!obligations(schema).equals(plan.path("obligations"))
                    ||!plan.path("batchId").equals(report.path("batchId")))return false;
            if("value".equals(plan.path("outcome").asText())){
                JsonNode actual=report.at("/wholeOutput/actual"),wanted=expected.path("actual");
                JsonNode port=schema.path("finalContract"),types=schema.path("finalLocalTypes");
                try{
                    LocalDefinitions.portValue(actual,port,types,0);
                    LocalDefinitions.portValue(wanted,port,types,0);
                    if(!LocalDefinitions.equal(actual,wanted,port.path("type").asText(),types))return false;
                }catch(RuntimeException invalid){return false;}
            }
            if("absence".equals(plan.path("outcome").asText())&&report.at("/wholeOutput").hasNonNull("actual"))return false;
            if("rejection".equals(plan.path("outcome").asText())){
                JsonNode pin=expected.path("predicate"),observed=report.path("conditionEvidence");
                for(String key:List.of("definitionHash","occurrenceId","functionId","functionRevision","functionHash","phase","ownerId","code","route"))
                    if(!pin.path(key).equals(observed.path(key)))return false;
                if(!observed.path("runId").equals(report.path("runId")))return false;
            }
        }
        return switch(plan.path("outcome").asText()) {
            case "observed" -> actualReview && "COMPLETED".equals(report.path("status").asText())
                    && !report.path("components").isEmpty() && report.at("/wholeOutput/present").isBoolean()
                    && (report.at("/wholeOutput/present").asBoolean()?report.path("wholeOutput").hasNonNull("actual")
                        :!report.path("wholeOutput").hasNonNull("actual")&&schema.at("/finalContract/min").asInt(1)==0);
            case "rejection" -> knownRule(schema,expected)&&report.at("/conditionEvidence/matched").asBoolean()
                    &&"FAILED".equals(report.path("status").asText())&&!report.has("wholeOutput");
            case "inputError" -> "INPUT_ERROR".equals(report.path("status").asText())&&!report.has("wholeOutput")
                    &&report.path("components").isEmpty()&&matchesInput(expected,report.path("inputError"));
            case "value","absence" -> "COMPLETED".equals(report.path("status").asText())&&expected.path("present").isBoolean()
                    &&expected.path("present").equals(report.at("/wholeOutput/present"))
                    &&(expected.path("present").asBoolean()?expected.hasNonNull("actual")&&report.path("wholeOutput").hasNonNull("actual")
                        :!expected.hasNonNull("actual")&&schema.at("/finalContract/min").asInt(1)==0);
            default -> false;
        };
    }

    private static JsonNode rule(JsonNode schema,String id) {
        for(JsonNode typed:schema.at("/view/steps"))if(id.equals(typed.path("occurrenceId").asText()))return typed.at("/step/rune");
        return MissingNode.getInstance();
    }

    /** An obligation is always server-derived. Clients cannot waive a route or invent a witness. */
    static ObjectNode obligations(JsonNode schema) {
        return obligations(schema,schema.has("testScope"));
    }
    static ObjectNode obligations(JsonNode schema,boolean scoped) {
        ObjectNode needs=object().put("positive","A present result");
        if(schema.at("/finalContract/min").asInt(1)==0)needs.put("absent","An absent result");
        optionalFields(schema.path("finalContract"),schema.path("finalLocalTypes"),"",needs,0,scoped);
        for(JsonNode item:predicates(schema)){
            JsonNode pin=item.path("predicate");
            needs.put("reject/"+pin.path("occurrenceId").asText()+"/"+pin.path("phase").asText()+"/"+pin.path("ownerId").asText(),
                    item.path("step").asText()+" · "+item.path("name").asText()+" rejected");
        }
        for(JsonNode step:schema.at("/executionDefinition/steps")) {
            String id=step.path("occurrenceId").asText();
            JsonNode fn=rule(schema,id);
            for(String p:parts(scoped))
                (scoped?SCOPED:ORIGINAL).trace(fn.path(p),id+"/"+p,step.path("name").asText(),fn,null,needs,new int[]{2048});
        }
        return needs;
    }
    private static List<String> parts(boolean scoped){
        return scoped?List.of("set","aliases","conditions","postconditions","additions"):List.of("set","aliases","conditions","postconditions");
    }
    private static void optionalFields(JsonNode port,JsonNode locals,String path,ObjectNode needs,int depth,boolean scoped) {
        if(depth>16||!scoped&&!port.path("max").asText("1").equals("1"))return;
        if(scoped&&!port.path("max").asText("1").equals("1")&&port.path("min").asInt()==0){
            needs.put("empty"+path,port.path("name").asText()+" empty collection");
            needs.put("items"+path,port.path("name").asText()+" with items");
        }
        for(JsonNode field:ContractTestSchema.declaration(port,locals).path("fields")){
            String key=path+"/"+field.path("id").asText();
            if(field.path("min").asInt(1)==0){
                needs.put("with"+key,field.path("name").asText()+" present");
                needs.put("without"+key,field.path("name").asText()+" absent");
            }
            optionalFields(field,locals,key,needs,depth+1,scoped);
        }
    }
    private static void fieldWitness(JsonNode value,String path,ObjectNode needs,Set<String> seen){
        if(value.isArray()){
            String key=(value.isEmpty()?"empty":"items")+path;
            if(needs.has(key))seen.add(key);
            for(JsonNode item:value)fieldWitness(item,path,needs,seen);
            return;
        }
        if(!value.path("fields").isObject())return;
        for(String key:keys(needs))if(key.startsWith("without"+path+"/")){
            String id=key.substring(("without"+path+"/").length());
            if(!id.contains("/")&&!value.path("fields").has(id))seen.add(key);
        }
        value.path("fields").fields().forEachRemaining(f->{
            String key=path+"/"+f.getKey();
            seen.add("with"+key);
            fieldWitness(f.getValue(),key,needs,seen);
        });
    }
    static Set<String> keys(JsonNode object){
        var result=new LinkedHashSet<String>();object.fieldNames().forEachRemaining(result::add);return result;
    }
    static Set<String> witnessed(JsonNode report,Map<String,JsonNode> rows) {
        Set<String> seen=new HashSet<>();
        JsonNode schema=report.path("testSchema");
        if(!reviewable(report)||ContractTestScope.local(schema)||"INPUT_ERROR".equals(report.path("status").asText()))return seen;
        JsonNode needs=report.at("/evidencePlan/obligations");
        if(report.has("wholeOutput")){
            if(report.at("/wholeOutput/present").asBoolean()){
                seen.add("positive");fieldWitness(report.at("/wholeOutput/actual"),"", (ObjectNode)needs,seen);
            }else seen.add("absent");
        }
        ContractTestEvidence observer = routes(report.at("/evidencePlan/observer").textValue())?ROUTES:
                schema.has("testScope")?SCOPED:report.path("evidencePlan").has("observer") ? CURRENT : ORIGINAL;
        ObjectNode trace=object();
        for(JsonNode step:schema.at("/executionDefinition/steps")){
            String id=step.path("occurrenceId").asText();
            JsonNode row=rows.get(id);
            if(row==null)continue;
            JsonNode rule=rule(schema,id);
            if("COMPLETED".equals(row.path("status").asText())){
                for(String part:parts(observer.scoped)){
                    if (part.equals("aliases") && observesDemand(report)) {
                        // Keep all obligations. Credit only uses reached on this run.
                        var reached=activeAliases(rule,row);
                        if(reached.isEmpty())continue;
                        int index=0;
                        for(var item:rule.path(part)){
                            if(reached.get().contains(item.path("id").asText()))
                                observer.trace(item,id+"/"+part+"/"+index,"",rule,row,trace,new int[]{2048});
                            index++;
                        }
                    }else observer.trace(rule.path(part),id+"/"+part,"",rule,row,trace,new int[]{2048});
                }
            }else if(report.at("/conditionEvidence/matched").asBoolean()&&id.equals(report.at("/conditionEvidence/occurrenceId").asText())){
                String phase=report.at("/conditionEvidence/phase").asText(),owner=report.at("/conditionEvidence/ownerId").asText();
                seen.add("reject/"+id+"/"+phase+"/"+owner);
                int index=0;
                for(JsonNode guard:rule.path(phase)){
                    if(guard.path("id").asText().equals(owner))
                        observer.trace(guard,id+"/"+phase+"/"+index,"",rule,row,trace,new int[]{2048});
                    index++;
                }
            }
        }
        seen.addAll(keys(trace));
        return seen;
    }

    // Only collect an arm if the preceding guards did not match. Unknown predicates leave coverage open.
    private void trace(JsonNode expression,String path,String name,JsonNode fn,JsonNode row,ObjectNode out,int[] budget) {
        if(!expression.isContainerNode())return;
        boolean collecting=row!=null;
        if(--budget[0]<0) {
            if(!collecting)out.put(path+"/limit",name+" · Coverage exceeds the supported analysis limit");
            return;
        }
        if(expression.isArray()){
            int i=0;
            for(JsonNode item:expression)trace(item,path+"/"+i++,name,fn,row,out,budget);
            return;
        }
        if(scoped&&"switch".equals(expression.path("kind").asText())){
            if(!collecting){
                int i=0;
                for(JsonNode arm:expression.path("cases"))out.put(path+"/cases/"+i++,name+" · Alternative "+i);
                if(expression.has("otherwise"))out.put(path+"/otherwise",name+" · Otherwise");
            }
            return; // A structural choice needs an independently observable arm.
        }
        if("if".equals(expression.path("kind").asText())) {
            int i=0;
            for(JsonNode arm:expression.path("rules")){
                String id=path+"/rules/"+i++;
                String label=name+" · Alternative "+i;
                if(!collecting)out.put(id,label);
                trace(arm.path("when"),id+"/when",name,fn,row,out,budget);
                JsonNode match=collecting?observed(arm.path("when"),fn,row,0,new int[]{256}):null;
                if(collecting&& !match.isBoolean())return;
                if(!collecting||match.asBoolean()){
                    if(collecting)out.put(id,true);
                    trace(arm.path("then"),id+"/then",name,fn,row,out,budget);
                    if(collecting)return;
                }
            }
            out.put(path+"/otherwise",name+" · Otherwise");
            trace(expression.path("otherwise"),path+"/otherwise",name,fn,row,out,budget);
            return;
        }
        String kind=expression.path("kind").asText();
        if(COMPARISONS.contains(kind)){
            boolean ordered=!Set.of("eq","ne").contains(kind);
            if(!collecting){
                out.put(path+"/true",name+" · Comparison holds");
                out.put(path+"/false",name+" · Comparison does not hold");
                if(ordered){
                    out.put(path+"/boundary",name+" · At the boundary");
                    if(scoped){
                        out.put(path+"/below",name+" · Below the boundary");
                        out.put(path+"/above",name+" · Above the boundary");
                    }
                }
            }else {
                JsonNode value=observed(expression,fn,row,0,new int[]{256});
                if(value.isBoolean()){
                    out.put(path+"/"+value.asBoolean(),true);
                    if(ordered){
                        Integer order=order(expression,fn,row,0,new int[]{256});
                        if(Integer.valueOf(0).equals(order))out.put(path+"/boundary",true);
                        else if(scoped&&order!=null)out.put(path+(order<0?"/below":"/above"),true);
                    }
                }
            }
        }
        if("literal".equals(kind))return;
        expression.fields().forEachRemaining(f->trace(f.getValue(),path+"/"+f.getKey(),name,fn,row,out,budget));
    }

    /** Index dictated by the recorded native inputs, independent of both output values. */
    // The standalone compiler evaluates named expressions on demand. Determine
    // reachability independently, from the frozen rule and the observed inputs.
    // An undecidable branch is never evidence that its children were skipped.
    public static Optional<Set<String>> activeAliases(JsonNode fn,JsonNode row){
        class Demand {
            final Set<String> reached=new HashSet<>();
            int remaining=8192;
            boolean visit(JsonNode n){
                if(--remaining<0)return false;
                if(!n.isContainerNode())return true;
                var kind=n.path("kind").asText();
                if("alias".equals(kind)){
                    String id=n.path("aliasId").asText();
                    if(!reached.add(id))return true;
                    var body=alias(n,fn);
                    return body.isObject()&&visit(body);
                }
                if("if".equals(kind)){
                    if(n.findValues("aliasId").isEmpty())return true;
                    int selected=ROUTES.arm(fn,row,n);
                    if(selected<0)return false;
                    int i=0;
                    for(var arm:n.path("rules")){
                        if(!visit(arm.path("when")))return false;
                        if(selected==i++)return visit(arm.path("then"));
                    }
                    return visit(n.path("otherwise"));
                }
                if(Set.of("group","filter","extract","switch").contains(kind)&&!n.findValues("aliasId").isEmpty())
                    return false;
                for(var child:n)if(!visit(child))return false;
                return true;
            }
        }
        var walk=new Demand();
        for(String part:List.of("set","additions","conditions","postconditions"))
            if(!walk.visit(fn.path(part)))return Optional.empty();
        return Optional.of(Set.copyOf(walk.reached));
    }

    /** Bind a saved list element as a scalar port for the existing typed predicate observer.
     * Nothing here evaluates the result of an arm or changes a stored definition. */
    public record Iteration(JsonNode rule,JsonNode body,JsonNode values,String itemId){
        public JsonNode transition(JsonNode row,int index){
            ObjectNode scoped=object();
            ObjectNode inputs=row.path("inputs").deepCopy();
            inputs.set(itemId,values.get(index));
            scoped.set("inputs",inputs);
            return scoped;
        }
    }
    public static Optional<Iteration> iteration(JsonNode rule,JsonNode row,JsonNode loop,boolean active){
        String item=loop.path("itemId").asText();
        JsonNode source=loop.path("source"),port=declaration(source,rule,0);
        if(item.isBlank()||port==null||!"*".equals(port.path("max").asText()))return Optional.empty();
        for(var input:rule.path("inputs"))if(item.equals(input.path("id").asText()))return Optional.empty();
        JsonNode values=active?EXPORT.observed(source,rule,row,0,new int[]{256}):JSON.createArrayNode();
        if(!values.isArray()||values.size()>1024)return Optional.empty();
        for(JsonNode value:values)if(value.isNull()||value.isArray())return Optional.empty();
        ObjectNode fn=rule.deepCopy(),scalar=port.deepCopy();
        scalar.put("id",item).put("min",1).put("max",1);
        ((ArrayNode)fn.get("inputs")).add(scalar);
        JsonNode body=loop.path("kind").asText().equals("filter")?loop.path("predicate"):loop.path("expression");
        body=body.deepCopy();
        bind(body,item);
        return Optional.of(new Iteration(fn,body,values,item));
    }
    private static void bind(JsonNode node,String item){
        if(node instanceof ObjectNode ref && "item".equals(ref.path("kind").asText()) && item.equals(ref.path("itemId").asText())){
            ref.remove("itemId");
            ref.put("kind","reference").put("inputId",item);
        }else for(var child:node)bind(child,item);
    }

    public static int selectedArm(JsonNode fn,JsonNode row,JsonNode expression){
        return EXPORT.arm(fn,row,expression);
    }
    private int arm(JsonNode fn,JsonNode row,JsonNode expression){
        int i=0;
        for(JsonNode arm:expression.path("rules")){
            JsonNode match=observed(arm.path("when"),fn,row,0,new int[]{256});
            if(!match.isBoolean())return -1;
            if(match.booleanValue())return i;
            i++;
        }
        return i;
    }

    private static JsonNode alias(JsonNode e,JsonNode fn){
        for(JsonNode item:fn.path("aliases"))if(item.path("id").equals(e.path("aliasId")))return item.path("expression");
        return MissingNode.getInstance();
    }

    private String type(JsonNode e,JsonNode fn,int depth) {
        if(depth>24)return "";
        return switch(e.path("kind").asText()){
            case "alias" -> type(alias(e,fn),fn,depth+1);
            case "literal" -> e.path("type").asText();
            case "int" -> typedInteger ? "int" : "";
            case "number","date","boolean","string" -> scoped?e.path("kind").asText():"";
            case "result" -> scoped?LocalTypes.base(fn.at("/output/type").asText(),fn.path("localTypes")):"";
            case "add","subtract","multiply" -> "number";
            case "divide" -> this==EXPORT?"number":"";
            case "sum","min","max" -> typedRoutes?"number":"";
            case "field" -> {
                JsonNode port=typedRoutes?declaration(e,fn,depth):null;
                yield port==null?"":LocalTypes.base(port.path("type").asText(),fn.path("localTypes"));
            }
            case "reference" -> {
                String result="";
                for(JsonNode p:fn.path("inputs"))if(p.path("id").equals(e.path("inputId")))
                    result=LocalTypes.base(p.path("type").asText(),fn.path("localTypes"));
                yield result;
            }
            default -> "";
        };
    }
    private Integer order(JsonNode e,JsonNode fn,JsonNode row,int depth,int[] budget){
        JsonNode a=observed(e.path("left"),fn,row,depth+1,budget),b=observed(e.path("right"),fn,row,depth+1,budget);
        if(a.isMissingNode()||b.isMissingNode()||a.isNull()||b.isNull())return null;
        String type=type(e.path("left"),fn,0);
        if(type.isBlank())type=type(e.path("right"),fn,0);
        try{
            if(Set.of("int","number","integer").contains(type))return new BigDecimal(a.asText()).compareTo(new BigDecimal(b.asText()));
            if("date".equals(type))return java.time.LocalDate.parse(a.asText()).compareTo(java.time.LocalDate.parse(b.asText()));
            if(Set.of("eq","ne").contains(e.path("kind").asText())&&(a.isBoolean()||"string".equals(type)||a.has("enumId")))
                return a.equals(b)?0:1;
        }catch(IllegalArgumentException|java.time.DateTimeException ignored){ /* Unverified. */ }
        return null;
    }
    private static boolean declaredType(String name,JsonNode fn){
        return !name.isBlank() && (LocalTypes.BUILTINS.contains(name) || LocalTypes.declaration(fn.path("localTypes"),name)!=null);
    }

    private static JsonNode declaration(JsonNode expr,JsonNode fn,int depth){
        if(depth>24)return null;
        String id;
        JsonNode fields;
        switch(expr.path("kind").asText()){
            case "alias" -> {return declaration(alias(expr,fn),fn,depth+1);}
            case "reference" -> {id=expr.path("inputId").asText("");fields=fn.path("inputs");}
            case "field" -> {
                JsonNode parent=declaration(expr.path("value"),fn,depth+1);
                if(parent==null)return null;
                id=expr.path("fieldId").asText("");
                fields=ContractTestSchema.declaration(parent,fn.path("localTypes")).path("fields");
            }
            default -> {return null;}
        }
        if(id.isBlank())return null;
        JsonNode port=null;
        for(JsonNode item:fields)if(id.equals(item.path("id").textValue())){
            if(port!=null)return null;
            port=item;
        }
        return port!=null&&declaredType(port.path("type").asText(""),fn)?port:null;
    }

    // A missing optional input on an authenticated transition means absence. A missing
    // transition, required input or declaration cannot prove either presence or absence.
    private static JsonNode readPort(JsonNode expr,JsonNode fn,JsonNode values,String id){
        JsonNode port=declaration(expr,fn,0);
        if(port==null||!values.isObject())return NullNode.instance;
        JsonNode value=values.path(id);
        if(value.isMissingNode())return port.path("min").isIntegralNumber()&&port.path("min").asInt(-1)==0
                ?MissingNode.getInstance():NullNode.instance;
        boolean many=!"1".equals(port.path("max").asText("1"));
        if(many!=value.isArray())return NullNode.instance;
        return value;
    }

    // Evaluate only an observed numeric collection. Never manufacture a zero for
    // an unavailable collection. Charge the bounded predicate walk for each member.
    private JsonNode aggregate(String operation,JsonNode source,JsonNode fn,JsonNode row,int depth,int[] budget){
        JsonNode items=observed(source,fn,row,depth+1,budget);
        if(!items.isArray() || items.size()>budget[0] || !"number".equals(type(source,fn,0)))return NullNode.instance;
        try{
            BigDecimal sum=operation.equals("sum")?BigDecimal.ZERO:null;
            if(sum==null && items.isEmpty())return NullNode.instance;
            for(JsonNode item:items){
                budget[0]--;
                if(!(item.isTextual()||item.isNumber())||item.asText().length()>1024)return NullNode.instance;
                var n=new BigDecimal(item.asText());
                if(n.precision()>1000||Math.abs((long)n.scale())>1000)return NullNode.instance;
                sum=sum==null?n:switch(operation){case "min"->sum.min(n);case "max"->sum.max(n);default->sum.add(n);};
                if(sum.precision()>1000)return NullNode.instance;
            }
            return TextNode.valueOf(sum.toPlainString());
        }catch(NumberFormatException|ArithmeticException ignored){return NullNode.instance;}
    }

    /** Observe branch predicates on authenticated transition inputs. Never use this to generate expected outputs. */
    private JsonNode observed(JsonNode e,JsonNode fn,JsonNode row,int depth,int[] budget){
        JsonNode unknown=NullNode.instance;
        if(depth>24||--budget[0]<0)return unknown;
        String k=e.path("kind").asText();
        return switch(k){
            case "reference" -> typedRoutes?readPort(e,fn,row.path("inputs"),e.path("inputId").asText()):
                    row.path("inputs").path(e.path("inputId").asText());
            // MissingNode is proved absence. NullNode is unknown and cannot select an arm.
            case "empty" -> typedRoutes&&declaredType(e.path("type").asText(""),fn)?MissingNode.getInstance():unknown;
            case "sum","min","max" -> typedRoutes?aggregate(e.path("kind").asText(),e.path("value"),fn,row,depth,budget):unknown;
            case "field" -> {
                JsonNode parent=observed(e.path("value"),fn,row,depth+1,budget);
                if(typedRoutes){
                    if(parent.isMissingNode())yield declaration(e,fn,depth)!=null?parent:unknown;
                    yield readPort(e,fn,parent.path("fields"),e.path("fieldId").asText());
                }
                yield parent.isNull()?unknown:parent.path("fields").path(e.path("fieldId").asText());
            }
            case "literal" -> e.path("value");
            case "number","date","string","boolean" -> scoped?e.path("value"):unknown;
            case "result" -> scoped&&"COMPLETED".equals(row.path("status").asText())
                    &&fn.at("/output/id").equals(e.path("outputId"))?row.at("/outcome/actual"):unknown;
            case "int" -> typedInteger && e.path("value").isTextual()
                    && e.path("value").asText().matches("-?(?:0|[1-9][0-9]{0,8})") ? e.get("value") : unknown;
            case "alias" -> observed(alias(e,fn),fn,row,depth+1,budget);
            case "if" -> {
                if(!scoped)yield unknown;
                for(JsonNode arm:e.path("rules")){
                    JsonNode when=observed(arm.path("when"),fn,row,depth+1,budget);
                    if(!when.isBoolean())yield unknown;
                    if(when.booleanValue())yield observed(arm.path("then"),fn,row,depth+1,budget);
                }
                yield observed(e.path("otherwise"),fn,row,depth+1,budget);
            }
            case "not","absent","exists" -> {
                JsonNode v=observed(e.path("value"),fn,row,depth+1,budget);
                if(v.isNull())yield unknown;
                if(k.equals("not"))yield v.isBoolean()?BooleanNode.valueOf(!v.asBoolean()):unknown;
                yield BooleanNode.valueOf(v.isMissingNode()==k.equals("absent"));
            }
            case "and","or" -> {
                JsonNode a=observed(e.path("left"),fn,row,depth+1,budget),b=observed(e.path("right"),fn,row,depth+1,budget);
                if(!a.isBoolean()||!b.isBoolean())yield unknown;
                yield BooleanNode.valueOf(k.equals("and")?a.asBoolean()&&b.asBoolean():a.asBoolean()||b.asBoolean());
            }
            case "divide" -> {
                // Require exact equality with the runtime decimal. Never guess a
                // rounded quotient or use the expected / returned business result.
                if(this!=EXPORT||e.has("quotient"))yield unknown;
                try{
                    var a=new BigDecimal(observed(e.path("left"),fn,row,depth+1,budget).asText());
                    var b=new BigDecimal(observed(e.path("right"),fn,row,depth+1,budget).asText());
                    if(b.signum()==0||Math.abs((long)a.scale())>1000||Math.abs((long)b.scale())>1000||
                       a.precision()>1000||b.precision()>1000)yield unknown;
                    var exact=a.divide(b);
                    if(Math.abs((long)exact.scale())>1000||
                       exact.compareTo(a.divide(b,java.math.MathContext.DECIMAL128))!=0)yield unknown;
                    yield TextNode.valueOf(exact.toPlainString());
                }catch(NumberFormatException|ArithmeticException invalid){yield unknown;}
            }
            case "add","subtract","multiply" -> {
                try{
                    BigDecimal a=new BigDecimal(observed(e.path("left"),fn,row,depth+1,budget).asText());
                    BigDecimal b=new BigDecimal(observed(e.path("right"),fn,row,depth+1,budget).asText());
                    BigDecimal result=k.equals("add")?a.add(b):k.equals("subtract")?a.subtract(b):a.multiply(b);
                    yield result.precision()>1000||Math.abs((long)result.scale())>1000?unknown:TextNode.valueOf(result.toPlainString());
                }catch(NumberFormatException|ArithmeticException ignored){yield unknown;}
            }
            case "eq","ne","lt","le","ge","gt" -> {
                Integer n=order(e,fn,row,depth,budget);
                yield n==null?unknown:BooleanNode.valueOf(switch(k){
                    case "eq" -> n==0; case "ne" -> n!=0; case "lt" -> n<0;
                    case "le" -> n<=0; case "ge" -> n>=0; default -> n>0;
                });
            }
            default -> unknown;
        };
    }
}
