package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import org.finos.cdm.author.function.RuneFunctions;
import org.finos.cdm.author.function.LocalTypes;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Test inputs come from the saved graph. A step parameter or rule constant is not an external input. */
final class TestBindings {
    private TestBindings() {}
    static final String REASON="Only the contract’s declared inputs can change in a test. To change a fixed term or a linked value, edit the contract and save a new version.";

    static RuneFunctions.Failure changed(){
        return new RuneFunctions.Failure(409,"CONFLICT-001","The calculation differs from the saved contract. Reopen its latest version and review the inputs before testing.");
    }

    static void definition(JsonNode saved,JsonNode request) {
        // Treat the request definition only as an assertion about the selected version.
        // A copied contentHash never authorises editing the submitted body.
        if (!saved.isObject() || request.has("definition") && !saved.equals(request.path("definition"))
                || request.has("contentHash") && !saved.path("contentHash").equals(request.path("contentHash"))
                || request.has("expectedRevision") && !saved.path(saved.has("packageRevision")?"packageRevision":"revision").equals(request.path("expectedRevision")))
            throw changed();
    }

    static void captured(JsonNode current, JsonNode frozen) {
        // Compare the actual source, resolved execution and contracts. Display metadata is not evidence.
        for(String key:List.of("kind","id","sourceRevision","sourceHash","sourceDefinition","executionDefinition",
                "testScope","fields","outputs","finalContract","finalLocalTypes","policyHash"))
            if(!current.path(key).equals(frozen.path(key))) throw changed();
        // An editable rule may refer to a saved function. Check the resolved rule as
        // well as the reference and ignore transient status fields such as approval.
        var typed=current.at("/view/steps");
        var prior=frozen.at("/view/steps");
        if(!typed.isArray()||!prior.isArray()||typed.size()!=prior.size())throw changed();
        for(int i=0;i<typed.size();i++)
            for(String key:List.of("occurrenceId","kind","function","reads","step","observation"))
                if(!typed.path(i).path(key).equals(prior.path(i).path(key)))throw changed();
    }

    static Set<String> used(JsonNode definition) {
        Set<String> used=WorkflowChoices.usedInputs(definition);
        Set<String> declared=new HashSet<>();
        for(JsonNode field:definition.path("externalInputs")) declared.add(field.path("id").asText());
        used.retainAll(declared);
        return used;
    }

    static String unexpected(JsonNode schema,JsonNode inputs) {
        Set<String> allowed=used(schema.path("executionDefinition"));
        Map<String,JsonNode> fields=new HashMap<>();
        for(JsonNode field:schema.path("fields"))fields.put(field.path("id").asText(),field);
        for(var it=inputs.fieldNames();it.hasNext();){
            String key=it.next();
            JsonNode field=fields.get(key);
            if(!allowed.contains(key)||field==null||extra(inputs.path(key),field.path("contract"),field.path("localTypes"),0))return key;
        }
        return null;
    }

    // Keep omissions and type errors available for ordinary drafting and error tests.
    // Reject undeclared members even when wrapped inside a collection of records.
    private static boolean extra(JsonNode value,JsonNode port,JsonNode types,int depth){
        if(depth>16||!value.isContainerNode())return false;
        if(value.isArray()){
            for(JsonNode item:value)if(extra(item,port,types,depth+1))return true;
            return false;
        }
        JsonNode type=ContractTestSchema.declaration(port,types);
        if("enum".equals(type.path("kind").asText())){
            for(var it=value.fieldNames();it.hasNext();)if(!Set.of("enumId","memberId").contains(it.next()))return true;
            return false;
        }
        if(!Set.of("record","choice").contains(type.path("kind").asText()))return value.has("fields");
        for(var it=value.fieldNames();it.hasNext();)if(!Set.of("typeId","fields").contains(it.next()))return true;
        Map<String,JsonNode> declared=new HashMap<>();
        for(JsonNode field:LocalTypes.fields(type))declared.put(field.path("id").asText(),field);
        for(var it=value.path("fields").fields();it.hasNext();){
            var member=it.next();
            JsonNode field=declared.get(member.getKey());
            if(field==null||extra(member.getValue(),field,types,depth+1))return true;
        }
        return false;
    }

    static void inputs(JsonNode schema,JsonNode inputs) {
        if(!inputs.isObject() || unexpected(schema,inputs)!=null)throw failure("TEST-BINDING",REASON);
    }

    static void workflow(JsonNode saved,JsonNode request) {
        definition(saved,request);
        if(request.has("inputs")){
            Set<String> allowed=used(saved);
            for(var it=request.path("inputs").fieldNames();it.hasNext();)
                if(!allowed.contains(it.next()))throw failure("TEST-BINDING",REASON);
        }
    }

    /** Read-only UI explanation, intentionally outside all persisted claims and approval hashes. */
    static ArrayNode terms(JsonNode schema) {
        ArrayNode result=JSON.createArrayNode();
        Map<String,JsonNode> nodes=new LinkedHashMap<>(), rules=new HashMap<>();
        for(JsonNode node:schema.at("/executionDefinition/steps")) nodes.put(node.path("occurrenceId").asText(),node);
        for(JsonNode row:schema.at("/view/steps")) rules.put(row.path("occurrenceId").asText(),row.at("/step/rune"));
        for(var entry:nodes.entrySet()){
            JsonNode step=entry.getValue(),rune=rules.getOrDefault(entry.getKey(),object());
            Map<String,String> ports=new HashMap<>();
            for(JsonNode port:rune.path("inputs")) ports.put(port.path("id").asText(),port.path("name").asText());
            for(var it=step.path("reads").fields();it.hasNext();){
                var read=it.next();
                String name=ports.getOrDefault(read.getKey(),read.getValue().at("/contract/name").asText("Value"));
                binding(result,nodes,step,name,read.getValue(),step.path("inputUnits").path(read.getKey()).asText());
            }
            for(String slot:List.of("condition","collection","whenFalse")) {
                String name=switch(slot) {case "condition"->"Condition"; case "collection"->"List"; default->"Otherwise";};
                binding(result,nodes,step,name,step.path(slot),"");
            }
            for(JsonNode ref:WorkflowChoices.controls(step))binding(result,nodes,step,"Choice",ref,"");
            for(JsonNode alt:step.at("/choice/alternatives"))
                binding(result,nodes,step,alt.path("name").asText("Alternative"),alt.path("result"),"");
            int[] index={0};
            JsonNode expression=rune.at("/set/expression");
            for(String key:List.of("aliases","conditions","set","additions","postconditions"))
                if("set".equals(key))describeReturn(result,step,rune,expression,index);
                else literals(result,step,rune.path(key),switch(key){
                    case "set"->"Formula";case "aliases"->"Calculation";case "additions"->"Additional value";
                    case "conditions"->"Input rule";default->"Result rule";},index,0);
        }
        return result;
    }

    private static ObjectNode row(ArrayNode rows,JsonNode step,String kind,String name,String origin) {
        return rows.addObject().put("kind",kind).put("name",name).put("origin",origin)
            .put("step",step.path("name").asText()).put("occurrenceId",step.path("occurrenceId").asText());
    }
    private static void binding(ArrayNode rows,Map<String,JsonNode> nodes,JsonNode step,String name,JsonNode src,String unit) {
        String kind=src.path("kind").asText();
        ObjectNode term;
        switch(kind) {
            case "election","literal" -> {
                term=row(rows,step,"fixed",name,src.path("evidence").asText("election".equals(kind)?"Agreed value":"Saved in this step"));
                if(src.has("value"))term.set("value",src.path("value").deepCopy());
            }
            case "absent" -> term=row(rows,step,"fixed",name,"No value supplied by this step");
            case "output" -> {
                JsonNode previous=nodes.get(src.path("occurrenceId").asText());
                if(previous==null||"observation".equals(previous.path("kind").asText()))return;
                term=row(rows,step,"derived",name,"From "+previous.path("name").asText("an earlier step"));
            }
            default -> { return; }
        }
        unit=src.path("unit").asText(unit);
        if(!unit.isBlank())term.put("unit",unit);
    }

    private static final Set<String> LITERALS=Set.of("number","int","integer","boolean","date","string","time","dateTime","zonedDateTime");
    private static boolean literal(JsonNode node) {
        return LITERALS.contains(node.path("kind").asText())&&node.hasNonNull("value")&&node.path("value").isValueNode();
    }
    private static void constant(ArrayNode rows,JsonNode step,JsonNode node,String label,String name) {
        ObjectNode value=row(rows,step,"fixed",name,label+" in "+step.path("name").asText("this step")).put("embedded",true);
        value.set("value",node.path("value").deepCopy());
        if(node.path("unit").isTextual())value.set("unit",node.path("unit"));
    }
    // Use exact expression locations. Equal amounts never establish a
    // relationship. Infer a count unit only from a checked price difference.
    private static void describeReturn(ArrayNode rows, JsonNode step, JsonNode rune, JsonNode expr, int[] index) {
        if(literal(expr)) {
            fixedResult(rows,step,expr,rune.at("/output/name").asText("Fixed result"),step.path("outputUnit").asText(),index);
            return;
        }
        if("if".equals(expr.path("kind").asText()) && expr.path("rules").size()==1) {
            var rule=expr.at("/rules/0");
            var value=rule.path("then");
            var prices=value.path("left");
            var factor=value.path("right");
            if("multiply".equals(value.path("kind").asText()) && literal(factor)
                && "subtract".equals(prices.path("kind").asText())
                && "reference".equals(prices.at("/left/kind").asText()) && "reference".equals(prices.at("/right/kind").asText())) {
                String one=step.path("inputUnits").path(prices.at("/left/inputId").asText()).asText();
                String two=step.path("inputUnits").path(prices.at("/right/inputId").asText()).asText();
                String out=step.path("outputUnit").asText();
                String unit=out.matches("[A-Z]{3}") && one.equals(two) && one.equals(out+" per share")?"share":"";
                literals(rows,step,rule.path("when"),"Condition",index,0);
                fixedResult(rows,step,factor,"Multiplier for "+rune.at("/output/name").asText("the result"),unit,index);
                var fallback=expr.path("otherwise");
                if(literal(fallback))fixedResult(rows,step,fallback,"Otherwise return",out,index);
                else literals(rows,step,fallback,"Otherwise",index,0);
                return;
            }
        }
        literals(rows,step,rune.path("set"),"Formula",index,0);
    }
    private static void fixedResult(ArrayNode rows,JsonNode step,JsonNode value,String name,String unit,int[] index) {
        constant(rows,step,value,"Formula",name);
        if(!unit.isBlank()&&!value.has("unit"))((ObjectNode)rows.get(rows.size()-1)).put("unit",unit);
        index[0]++;
    }
    // Minimum and maximum compile to a comparison and two copies of
    // exactly the compared expressions. Keep the two operands once.
    // Never pool terms by value, name, amount or position in the contract.
    private static boolean sameOperand(JsonNode a, JsonNode b) {
        if (a.isObject() && b.isObject()) {
            if(a.size()!=b.size())return false;
            var fields=a.fieldNames();
            while(fields.hasNext()) {
                String k=fields.next();
                if(!b.has(k))return false;
                // Compiled copies have fresh branch IDs as well as fresh node IDs.
                if ("id".equals(k) && a.has("when") && a.has("then") && b.has("when") && b.has("then"))continue;
                if(!"nodeId".equals(k) && !sameOperand(a.get(k), b.get(k)))return false;
            }
            return true;
        }
        if(a.isArray() && b.isArray() && a.size()==b.size()){
            for(int i=0;i<a.size();i++)if(!sameOperand(a.get(i),b.get(i)))return false;
            return true;
        }
        return a.equals(b);
    }

    // A generated branch-presence check has no agreed fixed values.
    private static boolean presenceOnly(JsonNode expr){
        if ("exists".equals(expr.path("kind").asText()))return true;
        if (!"if".equals(expr.path("kind").asText()) || expr.path("rules").size()!=1)return false;
        JsonNode yes=expr.at("/rules/0/then"),no=expr.path("otherwise");
        return (truthLiteral(yes)&&presenceOnly(no))||(truthLiteral(no)&&presenceOnly(yes));
    }
    private static boolean truthLiteral(JsonNode n){
        return "boolean".equals(n.path("kind").asText())&&n.path("value").isBoolean()&&n.path("value").asBoolean();
    }
    private static void literals(ArrayNode rows,JsonNode step,JsonNode node,String label,int[] index,int depth) {
        if(depth>128 || !node.isContainerNode())return;
        if ("Input rule".equals(label) && node.has("expression") && presenceOnly(node.path("expression")))return;
        if ("if".equals(node.path("kind").asText()) && node.path("rules").size()==1) {
            JsonNode test=node.at("/rules/0/when"),left=test.path("left"),right=test.path("right");
            String op=test.path("kind").asText();
            if (("lt".equals(op)||"gt".equals(op)) && left.isObject() && right.isObject()
                    && sameOperand(left,node.at("/rules/0/then")) && sameOperand(right,node.path("otherwise"))) {
                for(JsonNode operand:List.of(left,right)){
                    if(literal(operand)){
                        constant(rows,step,operand,label,"gt".equals(op)?"Minimum":"Maximum");
                        index[0]++;
                    }else literals(rows,step,operand,label,index,depth+1);
                }
                return;
            }
        }
        if(depth==1&&"Formula".equals(label)&&Set.of("add","subtract","multiply","divide").contains(node.path("kind").asText())
                &&literal(node.path("left"))&&literal(node.path("right"))){
            constant(rows,step,node.path("left"),label,"First value");
            constant(rows,step,node.path("right"),label,"Second value");
            index[0]+=2;
            return;
        }
        if(literal(node)){
            constant(rows,step,node,label,"Constant "+(++index[0]));
            return;
        }
        for(JsonNode child:node)literals(rows,step,child,label,index,depth+1);
    }
}
