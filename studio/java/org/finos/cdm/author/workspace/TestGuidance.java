package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.LocalDefinitions;

import java.math.BigDecimal;
import java.util.*;

import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Advisory test inputs only. Never generates expected outcomes, observations or evidence. */
final class TestGuidance {
    private final JsonNode schema, samples;
    private final Map<String,JsonNode> steps = new HashMap<>(), rules = new HashMap<>();
    private static final Map<String,String> operators = Map.of(
        "gt","is above","lt","is below","ge","is at least","le","is at most","eq","equals","ne","differs from");
    private TestGuidance(JsonNode schema, JsonNode samples) {
        this.schema = schema;
        this.samples = samples;
        for (var s:schema.at("/executionDefinition/steps")) steps.put(s.path("occurrenceId").asText(),s);
        for (var s:schema.at("/view/steps")) rules.put(s.path("occurrenceId").asText(),s.at("/step/rune"));
    }
    static ObjectNode describe(JsonNode schema, JsonNode obligations, Set<String> witnesses, JsonNode samples) {
        ObjectNode rows=object();
        if (!schema.path("ready").asBoolean() || ContractTestScope.local(schema)) return rows;
        var guide = new TestGuidance(schema,samples);
        Set<String> groups = new LinkedHashSet<>();
        for (var it=obligations.fieldNames();it.hasNext();) {
            String id=it.next();
            if (witnesses.contains(id) || groups.size()>=64) continue;
            int end=id.lastIndexOf('/'),start=id.indexOf('/');
            if (end<=start || !Set.of("boundary","below","above","true","false").contains(id.substring(end+1))) continue;
            String group=id.substring(0,end),step=id.substring(0,start);
            if (!guide.rules.containsKey(step) || !guide.steps.containsKey(step) || !groups.add(group)) continue;
            JsonNode cmp=guide.rules.get(step).at(id.substring(start,end));
            String op=cmp.path("kind").asText();
            if (!operators.containsKey(op)) continue;
            var line=rows.putObject(group).put("occurrenceId",step).put("step",guide.steps.get(step).path("name").asText())
                .put("rule",guide.label(step,cmp.path("left"),0)+" "+operators.get(op)+" "+guide.label(step,cmp.path("right"),0));
            // Advisory only. Exclude no evidence and never infer equality from two sample values.
            JsonNode left=cmp.path("left"),right=cmp.path("right");
            String input=left.path("inputId").asText();
            JsonNode port=find(guide.rules.get(step).path("inputs"),"id",input);
            if(op.equals("eq") && !input.isEmpty() && "reference".equals(left.path("kind").asText())
                    && "reference".equals(right.path("kind").asText()) && input.equals(right.path("inputId").asText())
                    && Set.of("number","int").contains(port.path("type").asText())
                    && port.path("min").asInt()==1 && port.path("max").asInt()==1 && witnesses.contains(group+"/true")){
                line.put("note","This comparison always returns Yes because both sides use the same required number. Review the rule in Design Studio.");
                ArrayNode unreachable=line.putArray("unreachable").add(group+"/false");
                String suffix="/rules/0/when";
                if(group.endsWith(suffix)) {
                    String parent=group.substring(0,group.length()-suffix.length());
                    if(guide.rules.get(step).at(parent.substring(start)).path("rules").size()==1)
                        unreachable.add(parent+"/otherwise");
                }
                continue;
            }
            try {
                guide.suggest(group,step,cmp,line,obligations,witnesses);
            } catch (RuntimeException unsupported) {
                line.remove("examples");
                line.put("note","No single input change is clear from these values and rules. Review the comparison and choose your own inputs.");
            }
        }
        return rows;
    }
    private static JsonNode find(JsonNode array,String attr,String value) {
        for (var row:array) if (value.equals(row.path(attr).asText())) return row;
        return MissingNode.getInstance();
    }
    private String label(String step,JsonNode expr,int depth) {
        if (depth>5) return "…";
        return switch (expr.path("kind").asText()) {
            case "reference" -> find(rules.get(step).path("inputs"),"id",expr.path("inputId").asText()).path("name").asText("Input");
            case "alias" -> {
                var alias=find(rules.get(step).path("aliases"),"id",expr.path("aliasId").asText());
                yield alias.path("name").asText()+" "+label(step,alias.path("expression"),depth+1);
            }
            case "number","int","boolean","date","string" -> expr.path("value").asText();
            case "add","subtract" -> "("+label(step,expr.path("left"),depth+1)+
                ("add".equals(expr.path("kind").asText())?" + ":" − ")+label(step,expr.path("right"),depth+1)+")";
            default -> "Calculated value";
        };
    }
    private static void require(boolean valid) {
        if (!valid) throw new IllegalArgumentException("No supported suggestion");
    }
    private static BigDecimal number(JsonNode n) {
        require(n.isTextual() && n.asText().matches("-?[0-9]{1,32}(\\.[0-9]{1,16})?"));
        return new BigDecimal(n.asText());
    }
    private static String text(BigDecimal n) { return n.stripTrailingZeros().toPlainString(); }
    private static void required(JsonNode p) {
        require(p.path("min").asInt()==1 && p.path("max").asInt()==1 && p.path("constraints").isEmpty()
            && Set.of("number","int").contains(p.path("type").asText()));
    }
    // Restrict the inverse to simple addition and subtraction. Each variable may occur once.
    private static final class Sum {
        BigDecimal constant=BigDecimal.ZERO;
        Map<String,Integer> signs=new LinkedHashMap<>();
        String unit;
        int remaining=64;
        void unit(String value) {require(unit==null || unit.equals(value));unit=value;}
    }
    private void collect(Sum sum,String id,JsonNode expr,int sign) {
        require(--sum.remaining>=0);
        var step=steps.get(id);var rule=rules.get(id);
        require(step!=null && rule!=null && "function".equals(step.path("kind").asText())
            && !step.has("branch") && !step.has("condition") && rule.path("conditions").isEmpty() &&
            rule.path("postconditions").isEmpty() && rule.path("additions").isEmpty());
        switch (expr.path("kind").asText()) {
            case "number","int" -> sum.constant=sum.constant.add(number(expr.path("value")).multiply(BigDecimal.valueOf(sign)));
            case "add","subtract" -> {
                collect(sum,id,expr.path("left"),sign);
                collect(sum,id,expr.path("right"),"add".equals(expr.path("kind").asText())?sign:-sign);
            }
            case "alias" -> collect(sum,id,find(rule.path("aliases"),"id",expr.path("aliasId").asText()).path("expression"),sign);
            case "reference" -> {
                String input=expr.path("inputId").asText();
                required(find(rule.path("inputs"),"id",input));
                sum.unit(step.path("inputUnits").path(input).asText());
                JsonNode read=step.path("reads").path(input);
                switch (read.path("kind").asText()) {
                    case "input" -> {
                        String key=read.path("inputId").asText();
                        var field=find(schema.path("fields"),"id",key);
                        require(read.path("fieldPath").isEmpty() && !field.path("branchInput").asBoolean() &&
                            field.path("controls").isEmpty() && sum.signs.putIfAbsent(key,sign)==null);
                        required(field.path("contract"));sum.unit(field.path("unit").asText());
                    }
                    case "election","literal" -> {
                        required(read.path("contract"));sum.unit(read.path("unit").asText());
                        sum.constant=sum.constant.add(number(read.path("value")).multiply(BigDecimal.valueOf(sign)));
                    }
                    case "output" -> {
                        String previous=read.path("occurrenceId").asText();
                        var prior=rules.get(previous);
                        require(prior!=null && prior.at("/output/id").equals(read.path("outputPortId")) &&
                            prior.at("/output/min").asInt()==1 && prior.at("/output/max").asInt()==1);
                        var value=prior.at("/set/expression");
                        for (JsonNode key:read.path("fieldPath")) {
                            require("construct".equals(value.path("kind").asText()));
                            var record=find(prior.path("localTypes"),"id",value.path("typeId").asText());
                            require(record.path("conditions").isEmpty());
                            required(find(record.path("fields"),"id",key.asText()));
                            value=find(value.path("fields"),"fieldId",key.asText()).path("expression");
                        }
                        collect(sum,previous,value,sign);
                    }
                    default -> require(false);
                }
            }
            default -> require(false);
        }
    }
    private void suggest(String group,String step,JsonNode cmp,ObjectNode line,JsonNode obligations,Set<String> witnessed) {
        require(group.equals(step+"/set/expression/rules/0/when") && !samples.isEmpty());
        Sum sum=new Sum();
        collect(sum,step,cmp.path("left"),1);
        collect(sum,step,cmp.path("right"),-1);
        require(!sum.signs.isEmpty() && sum.signs.size()<=8);
        String input=null;
        var base=object();
        var held=new ArrayList<String>();
        for (String key:sum.signs.keySet()) {
            var original=samples.get(0).path(key);
            boolean varies=false;
            for (var sample:samples) if (!sample.path(key).equals(original)) varies=true;
            if (varies || sum.signs.size()==1) {
                require(input==null);input=key;
            } else {
                sum.constant=sum.constant.add(number(original).multiply(BigDecimal.valueOf(sum.signs.get(key))));
                base.set(key,original);
                held.add(find(schema.path("fields"),"id",key).path("name").asText()+" at "+display(sum.unit,number(original)));
            }
        }
        require(input!=null);
        JsonNode field=find(schema.path("fields"),"id",input);
        int factor=sum.signs.get(input);
        BigDecimal boundary=sum.constant.multiply(BigDecimal.valueOf(-factor));
        var examples=line.putArray("examples");
        for (String side:List.of("boundary","below","above")) {
            String key=group+"/"+side;
            if (!obligations.has(key) || witnessed.contains(key))continue;
            int direction=side.equals("boundary")?0:(side.equals("below")?-factor:factor);
            BigDecimal trial=boundary.add(BigDecimal.valueOf(direction));
            var value=TextNode.valueOf(text(trial));
            LocalDefinitions.portValue(value,field.path("contract"),field.path("localTypes"),0);
            var example=examples.addObject().put("id",key).put("input",input)
                .put("label",field.path("name").asText()+(direction==0?" at ":direction<0?" below ":" above ")+display(sum.unit,boundary))
                .put("value",display(sum.unit,trial));
            example.set("inputs",base.deepCopy().set(input,value));
        }
        require(!examples.isEmpty());
        if (!held.isEmpty()) line.put("note","Keep "+String.join(" and ",held)+" for these examples. You can edit the inputs.");
    }
    private static String display(String unit,BigDecimal value) {
        return unit==null||unit.isBlank()?text(value):unit+" "+text(value);
    }
}
