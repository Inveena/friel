package org.finos.cdm.author.function;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.math.BigDecimal;
import java.util.*;
import java.util.regex.Pattern;
import org.finos.cdm.author.function.RuneFunctions.Failure;

/** Closed Rune scalar admission and editor diagnostics. Never evaluates expressions. */
public final class ScalarDefinitions {
    private static final ObjectMapper J=new ObjectMapper();
    public static final Set<String> TYPES=Set.of("number","string","boolean","int");
    public static final Set<String> BINARY=Set.of("add","subtract","multiply","divide","concat","eq","ne","lt","le","gt","ge","and","or");
    public static final Set<String> UNARY=Set.of("not","exists","absent");
    public record Info(String type,boolean optional) { }
    public record Analysis(ArrayNode findings,ObjectNode types) { }
    private final Set<String> ids=new HashSet<>();
    private final Map<String,Info> inputs=new LinkedHashMap<>(),aliases=new LinkedHashMap<>();
    private final ArrayNode findings=J.createArrayNode();
    private final ObjectNode types=J.createObjectNode();
    private int count;
    private boolean revisiting,checkingCondition;
    private final Map<String,JsonNode> aliasBodies=new LinkedHashMap<>();
    private Info output;
    private String outputId;
    private ScalarDefinitions() { }
    public static Analysis analyse(JsonNode step) {return new ScalarDefinitions().inspect(step);}
    public static void closed(JsonNode n,String... keys) {
        if(!n.isObject())throw fail("SCHEMA-001","A structured record is required.","");
        Set<String> allowed=Set.of(keys);
        n.fieldNames().forEachRemaining(k->{if(!allowed.contains(k))throw fail("PROFILE-001","Unsupported scalar field: "+k,"");});
    }
    public static Failure fail(String code,String message,String owner){return new Failure(400,code,message,owner);}
    private void own(JsonNode n) {if(revisiting)return;String id=n.asText();try{if(!UUID.fromString(id).toString().equals(id))throw new Exception();}catch(Exception e){throw fail("IDENTITY-001","A valid stable identity is required.",id);}if(!ids.add(id))throw fail("IDENTITY-001","Duplicate declaration, rule or expression identity.",id);}
    private void finding(String id,String text){findings.addObject().put("ownerId",id).put("message",text);}
    private void name(JsonNode value,String owner,int length,boolean required){if(!value.isTextual()||value.asText().length()>length)throw fail("INPUT-001","Use text within the supported length.",owner);if(required&&value.asText().isBlank())finding(owner,"Name this value.");}
    private Analysis inspect(JsonNode s) {
        closed(s,"id","name","purpose","rune");own(s.path("id"));String id=s.path("id").asText();name(s.path("name"),id,120,true);name(s.path("purpose"),id,2000,false);
        if(s.path("name").asText().equals("Untitled function"))finding(id,"Give this function a name.");
        if(s.path("purpose").asText().isBlank())finding(id,"Describe what this function does.");
        JsonNode r=s.path("rune");closed(r,"inputs","output","localTypes","aliases","conditions","set","postconditions");
        for(String a:List.of("inputs","localTypes","aliases","conditions","postconditions"))if(!r.path(a).isArray())throw fail("SCHEMA-001","A declaration list is required: "+a,id);
        if(!r.path("localTypes").isEmpty())throw fail("PROFILE-001","Local structured types belong to Stage 3.",id);
        if(r.path("inputs").size()>32||r.path("aliases").size()+r.path("conditions").size()+r.path("postconditions").size()>32)throw fail("LIMIT-001","Use at most 32 inputs and 32 named calculations/checks.",id);
        for(JsonNode p:r.path("inputs"))inputs.put(p.path("id").asText(),port(p));
        output=port(r.path("output"));outputId=r.path("output").path("id").asText();
        Set<String> present=new HashSet<>(),aliasPresence=new HashSet<>();for(JsonNode c:r.path("conditions"))aliasPresence.addAll(established(c.path("expression")));
        for(JsonNode a:r.path("aliases")){closed(a,"id","name","expression");own(a.path("id"));name(a.path("name"),a.path("id").asText(),120,true);Info info=expression(a.path("expression"),aliasPresence,false,0);aliases.put(a.path("id").asText(),info);aliasBodies.put(a.path("id").asText(),a.path("expression"));}
        for(JsonNode c:r.path("conditions")){check(c,present,false);present.addAll(established(c.path("expression")));}
        JsonNode set=r.path("set");closed(set,"id","target","expression");own(set.path("id"));if(!set.path("target").asText().equals(outputId))throw fail("REF-001","The assignment must target the declared result.",set.path("id").asText());
        Info actual=expression(set.path("expression"),present,false,0);compatible(actual,output,set.path("expression").path("nodeId").asText());
        for(JsonNode c:r.path("postconditions")){check(c,present,true);present.addAll(established(c.path("expression")));}
        return new Analysis(findings,types);
    }
    private Info port(JsonNode p){
        closed(p,"id","name","type","min","max","constraints");own(p.path("id"));String id=p.path("id").asText();name(p.path("name"),id,120,true);
        String type=p.path("type").asText();if(!TYPES.contains(type)||!p.path("min").isInt()||!Set.of(0,1).contains(p.path("min").asInt())||!p.path("max").isInt()||p.path("max").asInt()!=1)throw fail("PROFILE-001","Choose a supported scalar, Required or Optional.",id);
        constraints(p);return new Info(type,p.path("min").asInt()==0);
    }
    private void constraints(JsonNode p) {
        JsonNode c=p.path("constraints");String id=p.path("id").asText(),type=p.path("type").asText();
        if(c.isMissingNode())return;
        Set<String> allowed=switch(type){case "number"->Set.of("digits","fractionalDigits","min","max");case "int"->Set.of("digits","min","max");case "string"->Set.of("minLength","maxLength","pattern");default->Set.of();};
        if(!c.isObject())throw fail("SCHEMA-001","Constraint rules must be a record.",id);
        c.fieldNames().forEachRemaining(k->{if(!allowed.contains(k))throw fail("PROFILE-001","This rule is unavailable for "+type+": "+k,id);});
        try {
            for(String k:List.of("digits","fractionalDigits","minLength","maxLength"))if(c.has(k)) {
                String t=c.path(k).asText();if(!t.matches("[0-9]{1,4}"))throw new IllegalArgumentException("Enter a whole number for "+k+".");int n=Integer.parseInt(t);
                int max=type.equals("int")?9:k.endsWith("Length")?4096:1000,min=Set.of("digits","fractionalDigits").contains(k)?1:0;
                if(k.equals("fractionalDigits")&&n==0)throw new IllegalArgumentException("Zero decimal places uses native bounded-integer execution and is unavailable for Number here. Use Whole number for values/comparisons, or omit this rule for Number arithmetic.");if(n<min||n>max)throw new IllegalArgumentException(k+" must be between "+min+" and "+max+".");
            }
            if(c.has("digits")&&c.has("fractionalDigits")&&c.path("fractionalDigits").asInt()>=c.path("digits").asInt())throw new IllegalArgumentException("Decimal places must be less than total digits.");
            if(c.has("minLength")&&c.has("maxLength")&&c.path("minLength").asInt()>c.path("maxLength").asInt())throw new IllegalArgumentException("Minimum length cannot exceed maximum length.");
            BigDecimal min=c.has("min")?numeric(c.path("min"),type,id):null,max=c.has("max")?numeric(c.path("max"),type,id):null;
            if(min!=null&&max!=null&&min.compareTo(max)>0)throw new IllegalArgumentException("Minimum cannot exceed maximum.");
            if(c.has("pattern")){if(!c.path("pattern").isTextual()||c.path("pattern").asText().length()>256)throw new IllegalArgumentException("Use a pattern of at most 256 characters.");Pattern.compile(c.path("pattern").asText());}
        }catch(IllegalArgumentException e){finding(id,e.getMessage());}
    }
    private void check(JsonNode c,Set<String> present,boolean post){closed(c,"id","name","expression");own(c.path("id"));String id=c.path("id").asText();name(c.path("name"),id,120,true);checkingCondition=true;Info i;try{i=expression(c.path("expression"),present,post,0);}finally{checkingCondition=false;}compatible(i,new Info("boolean",false),id);}
    private Info expression(JsonNode e,Set<String> present,boolean post,int depth) {
        if(depth>32||(!revisiting&&++count>128))throw fail("LIMIT-001","Use at most 128 values/rules and 32 nesting levels.",e.path("nodeId").asText());
        own(e.path("nodeId"));String id=e.path("nodeId").asText(),k=e.path("kind").asText();Info info;
        if(BINARY.contains(k)) {
            closed(e,"nodeId","kind","left","right");Info a=expression(e.path("left"),present,post,depth+1),b=expression(e.path("right"),present,post,depth+1);
            String wanted=Set.of("and","or").contains(k)?"boolean":k.equals("concat")?"string":a.type();
            if(Set.of("add","subtract","multiply","divide").contains(k))wanted="number";
            if(!wanted.isEmpty()){compatible(a,new Info(wanted,false),id);compatible(b,new Info(wanted,false),id);}
            if(Set.of("lt","le","gt","ge").contains(k)&&!Set.of("number","int","").contains(a.type()))finding(id,"Order comparisons need two Numbers or two Whole numbers.");
            info=new Info(Set.of("eq","ne","lt","le","gt","ge","and","or").contains(k)?"boolean":wanted,false);
        }else if(UNARY.contains(k)) {
            closed(e,"nodeId","kind","value");Info a=expression(e.path("value"),present,post,depth+1);if(k.equals("not"))compatible(a,new Info("boolean",false),id);info=new Info("boolean",false);
        }else switch(k) {
            case "hole"->{closed(e,"nodeId","kind");finding(id,"Choose a value for this unfinished expression.");info=new Info("",true);}
            case "reference","alias"->{String key=k.equals("reference")?"inputId":"aliasId";closed(e,"nodeId","kind",key);String ref=e.path(key).asText();Info found=(k.equals("reference")?inputs:aliases).get(ref);if(found==null){finding(id,k.equals("reference")?"Choose an existing input.":"Choose an earlier named calculation; forward and cyclic references are unavailable.");info=new Info("",true);}else{if(k.equals("alias")&&checkingCondition&&aliasBodies.containsKey(ref)){boolean prior=revisiting;revisiting=true;try{found=expression(aliasBodies.get(ref),present,post,depth+1);}finally{revisiting=prior;}}info=new Info(found.type(),found.optional()&&!present.contains(ref));}}
            case "result"->{closed(e,"nodeId","kind","outputId");if(!post||!e.path("outputId").asText().equals(outputId))finding(id,"The result is available only to result checks.");info=new Info(output.type(),output.optional()&&!present.contains(outputId));}
            case "number","int","string","boolean"->{closed(e,"nodeId","kind","value");try{value(e.path("value"),k,id);}catch(Failure f){finding(id,f.getMessage());}info=new Info(k,false);}
            case "empty"->{closed(e,"nodeId","kind","type");String t=e.path("type").asText();if(!TYPES.contains(t))throw fail("PROFILE-001","Choose the type of this empty value.",id);info=new Info(t,true);}
            case "if"->{
                closed(e,"nodeId","kind","rules","otherwise");if(!e.path("rules").isArray())throw fail("SCHEMA-001","Decision rules must be an ordered list.",id);if(e.path("rules").isEmpty())finding(id,"Add at least one When / Then rule.");Info combined=null;
                for(JsonNode rule:e.path("rules")){if(!revisiting&&++count>128)throw fail("LIMIT-001","Use at most 128 values/rules.",id);closed(rule,"id","when","then");own(rule.path("id"));Info when=expression(rule.path("when"),present,post,depth+1);compatible(when,new Info("boolean",false),rule.path("id").asText());Set<String> branch=new HashSet<>(present);branch.addAll(established(rule.path("when")));Info then=expression(rule.path("then"),branch,post,depth+1);combined=merge(combined,then,id);}
                Info fallback=expression(e.path("otherwise"),present,post,depth+1);info=merge(combined,fallback,id);
            }
            default->throw fail("PROFILE-001","Unsupported scalar operation: "+k,id);
        }
        types.putObject(id).put("type",info.type()).put("optional",info.optional());return info;
    }
    private Info merge(Info a,Info b,String id){if(a==null||a.type().isEmpty())return b;if(!b.type().isEmpty()&&!a.type().equals(b.type()))finding(id,"Every decision result must have the same type.");return new Info(a.type(),a.optional()||b.optional());}
    private void compatible(Info actual,Info expected,String id){if(!actual.type().isEmpty()&&!actual.type().equals(expected.type()))finding(id,"Needs "+label(expected.type())+"; this value is "+label(actual.type())+". Choose a compatible value.");if(!actual.type().isEmpty()&&actual.optional()&&!expected.optional())finding(id,"This value may be absent. Check it exists and supply an Otherwise value, or make the result Optional.");}
    public static String label(String t){return switch(t){case "number"->"Number";case "int"->"Whole number";case "string"->"Text";case "boolean"->"Yes / No";default->"value";};}
    private static Set<String> established(JsonNode e){Set<String> r=new HashSet<>();if(e.path("kind").asText().equals("exists")){JsonNode v=e.path("value");if(v.path("kind").asText().equals("reference"))r.add(v.path("inputId").asText());if(v.path("kind").asText().equals("alias"))r.add(v.path("aliasId").asText());if(v.path("kind").asText().equals("result"))r.add(v.path("outputId").asText());}if(e.path("kind").asText().equals("and")){r.addAll(established(e.path("left")));r.addAll(established(e.path("right")));}return r;}
    private static BigDecimal numeric(JsonNode v,String type,String owner){if(type.equals("int")){value(v,type,owner);return new BigDecimal(v.asText());}return RuneFunctions.decimal(v,owner);}
    public static void value(JsonNode v,String type,String owner){
        switch(type){
            case "number"->RuneFunctions.decimal(v,owner);
            case "int"->{if(!v.isTextual()||!v.asText().matches("-?(?:0|[1-9][0-9]{0,8})"))throw fail("INTEGER-001","Use a Whole number from -999999999 to 999999999. Arithmetic on Whole numbers is unavailable.",owner);}
            case "string"->{if(!v.isTextual()||v.asText().length()>4096)throw fail("TEXT-001","Supply Text of at most 4096 characters.",owner);}
            case "boolean"->{if(!v.isBoolean())throw fail("BOOLEAN-001","Choose Yes or No.",owner);}
            default->throw fail("PROFILE-001","Unsupported scalar type.",owner);
        }
    }
    public static void validateInputs(JsonNode step,JsonNode values){if(!values.isObject())throw fail("INPUT-001","Supply named scalar inputs.","");Set<String> allowed=new HashSet<>();for(JsonNode p:step.path("rune").path("inputs")){String id=p.path("id").asText();allowed.add(id);if(!values.has(id)){if(p.path("min").asInt()==1)throw fail("REQUIRED-001","Supply "+p.path("name").asText()+".",id);}else value(values.path(id),p.path("type").asText(),id);}values.fieldNames().forEachRemaining(k->{if(!allowed.contains(k))throw fail("INPUT-001","This input is not declared by the tested function.",k);});}
    public static void expected(JsonNode expected,JsonNode output){closed(expected,"present","value");if(!expected.path("present").isBoolean())throw fail("INPUT-001","Choose supplied or absent for the expected result.","expected");if(expected.path("present").asBoolean())value(expected.path("value"),output.path("type").asText(),"expected");else if(expected.has("value")||output.path("min").asInt()!=0)throw fail("INPUT-001","Only an Optional result can be absent.","expected");}
    public static Map<String,String> roles(JsonNode s){Map<String,String> r=new LinkedHashMap<>();String f=s.path("id").asText();r.put(f,"function");JsonNode rune=s.path("rune");for(JsonNode p:rune.path("inputs"))r.put(p.path("id").asText(),"input:"+f);String out=rune.path("output").path("id").asText(),set=rune.path("set").path("id").asText();r.put(out,"output:"+f);r.put(set,"set:"+out);expressionRoles(rune.path("set").path("expression"),"expression:"+set,r);for(String group:List.of("aliases","conditions","postconditions"))for(JsonNode a:rune.path(group)){String id=a.path("id").asText();r.put(id,group+":"+f);expressionRoles(a.path("expression"),"expression:"+id,r);}return r;}
    private static void expressionRoles(JsonNode e,String owner,Map<String,String> r){r.put(e.path("nodeId").asText(),owner);String k=e.path("kind").asText();if(BINARY.contains(k)){expressionRoles(e.path("left"),owner,r);expressionRoles(e.path("right"),owner,r);}else if(UNARY.contains(k))expressionRoles(e.path("value"),owner,r);else if(k.equals("if")){for(JsonNode rule:e.path("rules")){r.put(rule.path("id").asText(),"rule:"+e.path("nodeId").asText());expressionRoles(rule.path("when"),owner,r);expressionRoles(rule.path("then"),owner,r);}expressionRoles(e.path("otherwise"),owner,r);}}
}
