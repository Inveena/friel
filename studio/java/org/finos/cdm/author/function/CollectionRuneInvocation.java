package org.finos.cdm.author.function;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.google.inject.*;
import com.rosetta.model.lib.RosettaModelObject;
import com.rosetta.model.lib.functions.*;
import com.rosetta.model.lib.expression.ComparisonResult;
import com.rosetta.model.lib.path.RosettaPath;
import com.rosetta.model.lib.validation.*;
import java.math.BigDecimal;
import java.nio.file.*;
import java.util.*;
import java.util.function.Supplier;

/** Typed transport and recursive calls to unmodified generated Rune validators. No expression evaluation. */
public final class CollectionRuneInvocation {
    private static final ObjectMapper J=new ObjectMapper();
    private static final class BridgeFailure extends RuntimeException {BridgeFailure(String message){super(message);}}
    private static final class NativeFailure extends RuntimeException {
        final String phase,owner;
        NativeFailure(String phase,String owner,String message){super(message);this.phase=phase;this.owner=owner;}
    }
    private final JsonNode request,locals;
    private final String namespace;
    private final ArrayNode evidence;
    private Injector injector;
    private int validationEntries,encodedNodes;
    private CollectionRuneInvocation(JsonNode request,ArrayNode evidence){this.request=request;locals=request.path("localTypes");namespace=request.path("entryClass").asText().split("\\.functions\\.")[0];this.evidence=evidence;}
    private static String symbol(String prefix,String id){return prefix+"_"+id.replace("-","");}
    private JsonNode declaration(String id){for(JsonNode d:locals)if(d.path("id").asText().equals(id))return d;throw new BridgeFailure("The local declaration is unavailable");}
    private Class<?> type(String type)throws Exception{return switch(type){case "number"->BigDecimal.class;case "int"->Integer.class;case "string"->String.class;case "boolean"->Boolean.class;default->Class.forName(namespace+"."+symbol("T",type));};}
    private static String method(String prefix,String id){String name=symbol("v",id);return prefix+Character.toUpperCase(name.charAt(0))+name.substring(1);}
    private static boolean many(JsonNode port){return port.path("max").asText().equals("*")||port.path("max").asInt()>1;}
    private Class<?> parameter(JsonNode port)throws Exception{return many(port)?List.class:type(port.path("type").asText());}
    private Object decodePort(JsonNode port,JsonNode value,int depth)throws Exception{if(!many(port))return decode(port.path("type").asText(),value,depth);if(value==null)return null;if(!value.isArray()||value.size()>1024)throw new BridgeFailure("Supply a List within the1024-item limit");List<Object> items=new ArrayList<>();for(JsonNode item:value)items.add(decode(port.path("type").asText(),item,depth));return items;}
    private JsonNode encodePort(JsonNode port,Object value,int depth)throws Exception{if(!many(port))return encode(port.path("type").asText(),value,depth);if(value==null)return J.nullNode();if(!(value instanceof List<?> items)||items.size()>1024)throw new NativeFailure("output",port.path("id").asText(),"List result exceeds1024 items or differs from its declaration");if(++encodedNodes>4096)throw new NativeFailure("output","","The result exceeds4096 value nodes");ArrayNode out=J.createArrayNode();for(Object item:items){if(item==null)throw new BridgeFailure("Native List contains an absent item");out.add(encode(port.path("type").asText(),item,depth));}return out;}
    private Object decode(String type,JsonNode value,int depth)throws Exception {
        if(depth>16)throw new BridgeFailure("Local value nesting limit");if(value==null)return null;if(value.isNull())throw new BridgeFailure("Supplied null is not an absent value");
        return switch(type){
            case "number"->new BigDecimal(value.asText().strip());
            case "int"->Integer.valueOf(value.asText());
            case "string"->{if(!value.isTextual())throw new BridgeFailure("Expected Text");yield value.asText();}
            case "boolean"->{if(!value.isBoolean())throw new BridgeFailure("Expected Boolean");yield value.asBoolean();}
            default->{JsonNode d=declaration(type);Class<?> cls=type(type);if(d.path("kind").asText().equals("enum")){if(!value.path("enumId").asText().equals(type))throw new BridgeFailure("Foreign enum identity");String member=value.path("memberId").asText();boolean known=false;for(JsonNode m:d.path("members"))if(m.path("id").asText().equals(member))known=true;if(!known)throw new BridgeFailure("Unknown enum member");yield cls.getMethod("fromDisplayName",String.class).invoke(null,symbol("M",member));}if(!value.path("typeId").asText().equals(type)||!value.path("fields").isObject())throw new BridgeFailure("Foreign record identity");Object builder=cls.getMethod("builder").invoke(null);for(JsonNode field:d.path("fields")){String id=field.path("id").asText();builder.getClass().getMethod(method("set",id),parameter(field)).invoke(builder,decodePort(field,value.path("fields").get(id),depth+1));}yield builder.getClass().getMethod("build").invoke(builder);}
        };
    }
    private JsonNode encode(String type,Object value,int depth)throws Exception {
        if(depth>16||++encodedNodes>4096)throw new NativeFailure("output","","The result exceeds the local value resource limit");if(value==null)return J.nullNode();if(!type(type).isInstance(value))throw new BridgeFailure("Native output differs from its declared type");
        return switch(type){
            case "number"->{BigDecimal d=(BigDecimal)value;if(d.stripTrailingZeros().precision()>1000||Math.abs(d.scale())>1000)throw new NativeFailure("output",request.path("output").path("id").asText(),"Number resource limit exceeded");yield J.getNodeFactory().textNode(d.toPlainString());}
            case "int"->{int i=(Integer)value;if(i < -999999999||i>999999999)throw new NativeFailure("output",request.path("output").path("id").asText(),"Whole number resource limit exceeded");yield J.getNodeFactory().textNode(Integer.toString(i));}
            case "string"->{String text=(String)value;if(text.length()>4096)throw new NativeFailure("output",request.path("output").path("id").asText(),"Text resource limit exceeded");yield J.getNodeFactory().textNode(text);}
            case "boolean"->J.getNodeFactory().booleanNode((Boolean)value);
            default->{JsonNode d=declaration(type);if(d.path("kind").asText().equals("enum")){String member=null;for(JsonNode m:d.path("members")){Object candidate=type(type).getMethod("fromDisplayName",String.class).invoke(null,symbol("M",m.path("id").asText()));if(candidate==value)member=m.path("id").asText();}if(member==null)throw new BridgeFailure("Unrecognised native enum value");yield J.createObjectNode().put("enumId",type).put("memberId",member);}ObjectNode record=J.createObjectNode().put("typeId",type),fields=record.putObject("fields");for(JsonNode f:d.path("fields")){String id=f.path("id").asText();Object child=type(type).getMethod(method("get",id)).invoke(value);if(child!=null)fields.set(id,encodePort(f,child,depth+1));}yield record;}
        };
    }
    private static int valueBudget(JsonNode n){int size=1;if(n.isContainerNode())for(JsonNode child:n){size+=valueBudget(child);if(size>4096)return size;}return size;}
    private static int formatCount(List<JsonNode> fields){return (int)fields.stream().filter(p->p.path("type").asText().equals("int")||!p.path("constraints").isMissingNode()&&!p.path("constraints").isEmpty()&&(!p.path("type").asText().equals("string")||p.path("constraints").has("maxLength")||p.path("constraints").has("pattern")||p.path("constraints").path("minLength").asInt()>0)).count();}
    @SuppressWarnings({"unchecked","rawtypes"})
    private void validate(String name,RosettaModelObject value,List<JsonNode> fields,JsonNode conditions,String phase,int depth)throws Exception {
        if(depth>16)throw new BridgeFailure("Local validation nesting limit");ValidatorFactory factory=injector.getInstance(ValidatorFactory.Default.class);var meta=value.metaData();List<Validator> validators=new ArrayList<>();validators.add(meta.validator(factory));validators.add(meta.typeFormatValidator(factory));List<? extends Validator<?>> rules=(List)meta.dataRules(factory);if(rules==null||rules.size()!=conditions.size())throw new BridgeFailure("Missing native data-rule validators");validators.addAll((List)rules);
        for(int i=0;i<validators.size();i++){if(++validationEntries>2048)throw new NativeFailure(phase,"","This value exceeds the native validation resource limit");Validator validator=validators.get(i);if(validator==null||validator.getClass().getName().contains("NoOp"))throw new BridgeFailure("Missing/no-op native validator");List<ValidationResult<?>> results=validator.getValidationResults(RosettaPath.valueOf(name),value);int required=i==0?(int)fields.stream().filter(f->f.path("min").asInt()>0||!f.path("max").asText().equals("*")).count():i==1?formatCount(fields):1;if(results==null||results.size()!=required)throw new BridgeFailure("Missing native validation obligations");String owner=i>=2?conditions.path(i-2).path("id").asText():"";evidence.addObject().put("phase",phase).put("type",name).put("ownerId",owner).put("validator",validator.getClass().getName()).put("checks",results.size());for(ValidationResult<?> result:results)if(!result.isSuccess()){String message=result.getFailureReason().orElse("Native validation failed");for(JsonNode f:fields)if(message.contains(symbol("v",f.path("id").asText()))){owner=f.path("id").asText();message=message.replace(symbol("v",owner),f.path("name").asText());}if(i>=2)message=conditions.path(i-2).path("name").asText()+": "+message;throw new NativeFailure(phase,owner,message);}}
        Class<?> cls=value.getType();for(JsonNode f:fields){String childType=f.path("type").asText();if(Set.of("number","int","string","boolean").contains(childType))continue;JsonNode d=declaration(childType);if(!d.path("kind").asText().equals("record"))continue;Object child=cls.getMethod(method("get",f.path("id").asText())).invoke(value);if(child!=null){List<JsonNode> nested=new ArrayList<>();d.path("fields").forEach(nested::add);if(many(f)){for(Object item:(List<?>)child){if(!(item instanceof RosettaModelObject))throw new BridgeFailure("Invalid native structured item");validate(symbol("T",childType),(RosettaModelObject)item,nested,d.path("conditions"),phase,depth+1);}}else validate(symbol("T",childType),(RosettaModelObject)child,nested,d.path("conditions"),phase,depth+1);}}
    }
    private void carrier(String name,List<JsonNode> ports,List<Object> values,String phase)throws Exception {Class<?> cls=Class.forName(namespace+"."+name);Object builder=cls.getMethod("builder").invoke(null);for(int i=0;i<ports.size();i++)builder.getClass().getMethod(method("set",ports.get(i).path("id").asText()),parameter(ports.get(i))).invoke(builder,values.get(i));RosettaModelObject model=(RosettaModelObject)builder.getClass().getMethod("build").invoke(builder);validate(name,model,ports,J.createArrayNode(),phase,0);}
    public static void main(String[] args)throws Exception {
        JsonNode request=J.readTree(Path.of(args[0]).toFile());ObjectNode result=J.createObjectNode();ArrayNode validations=result.putArray("nativeValidation"),checks=result.putArray("nativeChecks");
        try {
            String entry=request.path("entryClass").asText();if(!entry.matches("friel\\.local\\.f_[a-f0-9]{32}\\.r_[1-9][0-9]*\\.functions\\.F_[a-f0-9]{32}"))throw new BridgeFailure("Invalid native entry identity");CollectionRuneInvocation bridge=new CollectionRuneInvocation(request,validations);
            int[] checkIndex={0};ConditionValidator recorder=new ConditionValidator(){private final DefaultConditionValidator delegate=new DefaultConditionValidator();@Override public void validate(Supplier<ComparisonResult> predicate,String message){int i=checkIndex[0]++;JsonNode d=request.path("checks").path(i);if(d.isMissingNode())throw new BridgeFailure("Unexpected native function check");ObjectNode observed=checks.addObject().put("id",d.path("id").asText()).put("phase",d.path("phase").asText());try{delegate.validate(predicate,message);observed.put("passed",true);}catch(RuntimeException failure){observed.put("passed",false);throw new NativeFailure(d.path("phase").asText(),d.path("id").asText(),d.path("name").asText()+": "+failure.getMessage());}}};
            ModelObjectValidator modelValidator=new ModelObjectValidator(){public <T extends RosettaModelObject>void validate(Class<T> cls,T value){if(value==null)return;String local=cls.getSimpleName();JsonNode d=null;for(JsonNode candidate:bridge.locals)if(symbol("T",candidate.path("id").asText()).equals(local))d=candidate;if(d==null||!d.path("kind").asText().equals("record"))throw new BridgeFailure("Undeclared native validation type");List<JsonNode> fields=new ArrayList<>();d.path("fields").forEach(fields::add);try{bridge.validate(local,value,fields,d.path("conditions"),"output",0);}catch(RuntimeException e){throw e;}catch(Exception e){throw new BridgeFailure("Native tree validation unavailable: "+e.getMessage());}}public <T extends RosettaModelObject>void validate(Class<T> cls,List<? extends T> values){if(values!=null)for(T value:values)validate(cls,value);}};
            bridge.injector=Guice.createInjector(new AbstractModule(){protected void configure(){bind(ConditionValidator.class).toInstance(recorder);bind(ModelObjectValidator.class).toInstance(modelValidator);}});
            List<JsonNode> ports=new ArrayList<>();List<Class<?>> signature=new ArrayList<>();List<Object> values=new ArrayList<>();for(JsonNode port:request.path("ports")){ports.add(port);signature.add(bridge.parameter(port));values.add(bridge.decodePort(port,request.path("inputs").get(port.path("id").asText()),0));}
            if(!ports.isEmpty())bridge.carrier("InputValues",ports,values,"input");Object function=bridge.injector.getInstance(Class.forName(entry));Object value=function.getClass().getMethod("evaluate",signature.toArray(Class<?>[]::new)).invoke(function,values.toArray());if(checkIndex[0]!=request.path("checks").size())throw new BridgeFailure("A declared native function check was not executed");JsonNode output=request.path("output");bridge.carrier("OutputValue",List.of(output),Collections.singletonList(value),"output");result.put("status","COMPLETED").put("present",value!=null).put("outputType",output.path("type").asText()).put("entryClass",entry);JsonNode encoded=bridge.encodePort(output,value,0);if(valueBudget(encoded)>4096)throw new NativeFailure("output",output.path("id").asText(),"The result exceeds4096 value nodes");if(encoded.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length>262144)throw new NativeFailure("output",output.path("id").asText(),"The result exceeds256 KiB");result.set("actual",encoded);
        }catch(Throwable failure){Throwable cause=failure;while(cause.getCause()!=null&&!(cause instanceof NativeFailure))cause=cause.getCause();result.remove(List.of("actual","present"));boolean bridge=cause instanceof BridgeFailure||cause instanceof ReflectiveOperationException;result.put("status","FAILED").put("phase",cause instanceof NativeFailure n?n.phase:bridge?"infrastructure":"execution").put("code",cause instanceof NativeFailure?"NATIVE-VALIDATION-001":bridge?"ISOLATION-001":"EXECUTION-001").put("message",cause instanceof NativeFailure?cause.getMessage():cause.getClass().getSimpleName()+": "+cause.getMessage());if(cause instanceof NativeFailure n)result.put("ownerId",n.owner);}
        Files.writeString(Path.of(args[1]),result.toString());
    }
}
