package org.finos.cdm.author.function;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.google.inject.*;
import com.rosetta.model.lib.functions.ConditionValidator;
import com.rosetta.model.lib.functions.DefaultConditionValidator;
import com.rosetta.model.lib.expression.ComparisonResult;
import com.rosetta.model.lib.RosettaModelObject;
import com.rosetta.model.lib.path.RosettaPath;
import com.rosetta.model.lib.validation.*;
import java.math.BigDecimal;
import java.nio.file.*;
import java.util.*;
import java.util.function.Supplier;

/** Exact scalar transport and calls to compiler-generated Rune validators/functions only. */
public final class ScalarRuneInvocation {
    private static final ObjectMapper J=new ObjectMapper();
    private static final class BridgeFailure extends RuntimeException {BridgeFailure(String message){super(message);}}
    private static final class NativeFailure extends RuntimeException {
        final String phase,owner;
        NativeFailure(String phase,String owner,String message){super(message);this.phase=phase;this.owner=owner;}
    }
    private static Class<?> type(JsonNode p){return switch(p.path("type").asText()){case "number"->BigDecimal.class;case "int"->Integer.class;case "string"->String.class;case "boolean"->Boolean.class;default->throw new IllegalArgumentException("Unsupported scalar transport");};}
    private static Object decode(JsonNode p,JsonNode v){if(v==null)return null;return switch(p.path("type").asText()){case "number"->new BigDecimal(v.asText().strip());case "int"->Integer.valueOf(v.asText());case "string"->{if(!v.isTextual())throw new IllegalArgumentException("Expected Text");yield v.asText();}case "boolean"->{if(!v.isBoolean())throw new IllegalArgumentException("Expected Boolean");yield v.asBoolean();}default->throw new IllegalArgumentException("Unsupported scalar transport");};}
    private static String field(JsonNode port){return "v_"+port.path("id").asText().replace("-","");}
    @SuppressWarnings({"unchecked","rawtypes"})
    private static void carrier(String ns,String name,List<JsonNode> ports,List<Object> values,String phase,ArrayNode evidence)throws Exception {
        Class<?> model=Class.forName(ns+"."+name);Object builder=model.getMethod("builder").invoke(null);
        for(int i=0;i<ports.size();i++){String f=field(ports.get(i));String setter="set"+Character.toUpperCase(f.charAt(0))+f.substring(1);builder.getClass().getMethod(setter,type(ports.get(i))).invoke(builder,values.get(i));}
        RosettaModelObject value=(RosettaModelObject)builder.getClass().getMethod("build").invoke(builder);
        for(String suffix:List.of("Validator","TypeFormatValidator")) {
            Class<?> cls=Class.forName(ns+".validation."+name+suffix);if(cls.getName().contains("NoOp"))throw new BridgeFailure("No-op scalar validator rejected");Validator validator=(Validator)cls.getDeclaredConstructor().newInstance();
            List<ValidationResult<?>> results=validator.getValidationResults(RosettaPath.valueOf(name),value);if(results==null)throw new BridgeFailure("Missing native validation results");
            evidence.addObject().put("phase",phase).put("validator",cls.getName()).put("checks",results.size());
            if(suffix.equals("Validator")&&results.size()!=ports.size())throw new BridgeFailure("Missing native cardinality checks");
            long requiredFormat=ports.stream().filter(p->p.path("type").asText().equals("int")||!p.path("constraints").isMissingNode()&&!p.path("constraints").isEmpty()&&(!p.path("type").asText().equals("string")||p.path("constraints").has("maxLength")||p.path("constraints").has("pattern")||p.path("constraints").path("minLength").asInt()>0)).count();
            if(suffix.equals("TypeFormatValidator")&&results.size()<requiredFormat)throw new BridgeFailure("Missing native type-format checks");
            for(ValidationResult<?> r:results)if(!r.isSuccess()){String message=r.getFailureReason().orElse("Native scalar validation failed");String owner="";for(JsonNode p:ports)if(message.contains(field(p))){owner=p.path("id").asText();message=message.replace(field(p),p.path("name").asText());}throw new NativeFailure(phase,owner,message);}
        }
    }
    public static void main(String[] args)throws Exception {
        JsonNode request=J.readTree(Path.of(args[0]).toFile());ObjectNode result=J.createObjectNode();ArrayNode validations=result.putArray("nativeValidation"),checks=result.putArray("nativeChecks");
        try {
            String entry=request.path("entryClass").asText();if(!entry.matches("friel\\.local\\.f_[a-f0-9]{32}\\.r_[1-9][0-9]*\\.functions\\.F_[a-f0-9]{32}"))throw new IllegalArgumentException("Invalid native entry identity");String ns=entry.split("\\.functions\\.")[0];
            List<Class<?>> signature=new ArrayList<>();List<Object> values=new ArrayList<>();List<JsonNode> ports=new ArrayList<>();
            for(JsonNode p:request.path("ports")){ports.add(p);signature.add(type(p));values.add(decode(p,request.path("inputs").get(p.path("id").asText())));}
            if(!ports.isEmpty())carrier(ns,"InputValues",ports,values,"input",validations);
            int[] checkIndex={0};ConditionValidator recorder=new ConditionValidator(){private final DefaultConditionValidator delegate=new DefaultConditionValidator();@Override public void validate(Supplier<ComparisonResult> predicate,String message){int i=checkIndex[0]++;JsonNode declaration=request.path("checks").path(i);if(declaration.isMissingNode())throw new BridgeFailure("Unexpected native check");ObjectNode observed=checks.addObject().put("id",declaration.path("id").asText()).put("phase",declaration.path("phase").asText());try{delegate.validate(predicate,message);observed.put("passed",true);}catch(RuntimeException failure){observed.put("passed",false);throw new NativeFailure(declaration.path("phase").asText(),declaration.path("id").asText(),declaration.path("name").asText()+": "+failure.getMessage());}}};
            Injector injector=Guice.createInjector(new AbstractModule(){@Override protected void configure(){bind(ConditionValidator.class).toInstance(recorder);}});Class<?> functionClass=Class.forName(entry);Object function=injector.getInstance(functionClass);Object value=functionClass.getMethod("evaluate",signature.toArray(Class<?>[]::new)).invoke(function,values.toArray());
            if(checkIndex[0]!=request.path("checks").size())throw new BridgeFailure("A declared native check was not executed");JsonNode output=request.path("output");carrier(ns,"OutputValue",List.of(output),Collections.singletonList(value),"output",validations);
            result.put("status","COMPLETED").put("present",value!=null).put("outputType",output.path("type").asText()).put("entryClass",entry);
            if(value==null)result.putNull("actual");else if(value instanceof BigDecimal d){if(d.stripTrailingZeros().precision()>1000||Math.abs(d.scale())>1000)throw new NativeFailure("output",output.path("id").asText(),"The result exceeds the Number resource limit");result.put("actual",d.toPlainString());}
            else if(value instanceof Integer i){if(i < -999999999||i>999999999)throw new NativeFailure("output",output.path("id").asText(),"The result exceeds the certified Whole number range");result.put("actual",i.toString());}
            else if(value instanceof Boolean b)result.put("actual",b);
            else if(value instanceof String s){if(s.length()>4096)throw new NativeFailure("output",output.path("id").asText(),"The result exceeds the Text resource limit");result.put("actual",s);}else throw new BridgeFailure("Unsupported native output");
        }catch(Throwable failure){Throwable cause=failure;while(cause.getCause()!=null&&!(cause instanceof NativeFailure))cause=cause.getCause();result.remove(List.of("actual","present"));result.put("status","FAILED").put("phase",cause instanceof NativeFailure n?n.phase:cause instanceof BridgeFailure||cause instanceof ReflectiveOperationException?"infrastructure":"execution").put("code",cause instanceof NativeFailure?"NATIVE-VALIDATION-001":cause instanceof BridgeFailure||cause instanceof ReflectiveOperationException?"ISOLATION-001":"EXECUTION-001").put("message",cause instanceof NativeFailure?cause.getMessage():cause.getClass().getSimpleName()+": "+cause.getMessage());if(cause instanceof NativeFailure n)result.put("ownerId",n.owner);}
        Files.writeString(Path.of(args[1]),result.toString());
    }
}
