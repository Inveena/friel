package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.JsonNode;
import org.finos.cdm.author.workspace.WorkflowMeasures;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/**
 * A second, typed interface to the exact same function. Unit declarations are
 * fixed by the contract. A caller cannot change a rate by changing its label.
 */
final class MeasuredRune {
    private final Set<String> names;
    private final Map<String,String> symbols=new LinkedHashMap<>();
    private final StringBuilder types=new StringBuilder(),inputs=new StringBuilder(),checks=new StringBuilder();
    private final List<String> args=new ArrayList<>();
    private MeasuredRune(Set<String> reserved){names=new HashSet<>(reserved);}
    private String symbol(String name){return BusinessRuneSource.business(name,true,"Measured",names);}
    private static String quote(String value){
        try{return JSON.writeValueAsString(value);}catch(Exception e){throw new IllegalArgumentException(e);}
    }
    private static Map<String,String> attributes(String unit){
        var result=new LinkedHashMap<String,String>();
        var parts=unit.split(" per ",2);
        String key=Set.of("decimal fraction","percentage points").contains(unit)?"rateScale":"unitName";
        if(parts[0].matches("[A-Z]{3}")){
            try{Currency.getInstance(parts[0]);key="currency";}catch(IllegalArgumentException unknown){/* an ordinary unit */}
        }
        result.put(key,parts[0]);
        if(parts.length>1)result.put("perUnit",parts[1]);
        return result;
    }
    private String type(String unit,String number){
        return symbols.computeIfAbsent(number+":"+unit,unused->{
            var fields=attributes(unit);
            String kind=fields.containsKey("perUnit")?"Price":fields.containsKey("currency")?"Money":
                fields.containsKey("rateScale")?"Rate":"Quantity";
            String type=symbol(kind+" "+unit+" "+number);
            types.append("\ntype ").append(type).append(":\n    value ").append(number).append(" (1..1)\n");
            for(String field:fields.keySet())types.append("    ").append(field).append(" string (1..1)\n");
            return type;
        });
    }
    private static boolean scalar(JsonNode p){
        return p.path("max").asText().equals("1")&&Set.of("number","int").contains(p.path("type").asText());
    }
    private void input(JsonNode input,String name,String declaration){
        var p=input.path("contract");
        String unit=input.path("unit").asText();
        if(unit.isBlank()||!scalar(p)){
            inputs.append("        ").append(name).append(" ").append(declaration).append("\n");
            args.add(name);return;
        }
        String kind=type(unit,p.get("type").asText());
        boolean optional=p.path("min").asInt()==0;
        inputs.append("        ").append(name).append(" ").append(kind).append(optional?" (0..1)\n":" (1..1)\n");
        var constraints=new StringJoiner(" and ");
        attributes(unit).forEach((k,v)->constraints.add("("+name+" -> "+k+" = "+quote(v)+")"));
        checks.append("    condition ").append(symbol("Check "+name+" measure")).append(":\n        ");
        if(optional)checks.append("if ").append(name).append(" exists then ");
        checks.append(constraints).append(optional?" else True\n":"\n");
        args.add("("+name+" -> value)");
    }
    static String write(JsonNode d,JsonNode last,JsonNode output,String declaration,String field,
                        String entry,Map<String,String> labels,Map<String,String> forms,Set<String> reserved){
        if(last==null||!last.has("measureProfile"))return "";
        var g=new MeasuredRune(reserved);
        for(var fact:d.path("externalInputs")){
            var id=fact.get("id").asText();
            g.input(fact,labels.get(id),forms.get(id));
        }
        String unit=WorkflowMeasures.project(last,d.get("finalOutput"));
        String entryName=g.symbol("Measured "+entry);
        String resultName=BusinessRuneSource.business("business result",false,"result",g.names);
        String call=entry+"("+String.join(", ",g.args)+") -> "+field;
        String expression=call;
        if(!unit.isEmpty()&&scalar(output)){
            String type=g.type(unit,output.get("type").asText());
            var fields=new StringJoiner(", ");
            fields.add("value: "+call);
            attributes(unit).forEach((key,value)->fields.add(key+": "+quote(value)));
            boolean optional=output.path("min").asInt()==0;
            declaration=type+(optional?" (0..1)":" (1..1)");
            expression=type+" { "+fields+" }";
            if(optional)expression="if ("+call+") exists then "+expression+" else empty";
        }
        if(g.types.isEmpty())return "";
        return g.types+"\nfunc "+entryName+":\n"+(g.args.isEmpty()?"":"    inputs:\n"+g.inputs)
            +"    output:\n        "+resultName+" "+declaration+"\n"+g.checks
            +"    set "+resultName+":\n        "+expression+"\n";
    }
}
