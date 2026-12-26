import org.finos.cdm.author.function.LocalTypes;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.google.inject.*;
import com.rosetta.model.lib.RosettaModelObject;
import com.rosetta.model.lib.functions.*;
import com.rosetta.model.lib.expression.ComparisonResult;
import com.rosetta.model.lib.expression.ExpressionOperators;
import com.rosetta.model.lib.path.RosettaPath;
import com.rosetta.model.lib.validation.*;
import java.math.BigDecimal;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.regex.Pattern;
import com.sun.jdi.Bootstrap;
import com.sun.source.tree.*;
import com.sun.source.util.JavacTask;
import com.sun.source.util.Trees;
import javax.tools.ToolProvider;
import com.sun.jdi.event.*;

/** Exact typed transport and invocation of real generated validators. No expression evaluator. */
public final class ExportInvocation {
    private static final ObjectMapper J=new ObjectMapper()
        .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);
    private static final int WHOLE_NUMBER_LIMIT=999999999;
    private static final class BridgeFailure extends RuntimeException {BridgeFailure(String message){super(message);}}
    private static final class NativeFailure extends RuntimeException {final String phase,owner;NativeFailure(String phase,String owner,String message){super(message);this.phase=phase;this.owner=owner;}}
    private final JsonNode request,locals;
    private final String namespace;
    private String activeNamespace;
    private final ArrayNode evidence;
    private int encodedNodes;
    private ExportInvocation(JsonNode request,ArrayNode evidence){this.request=request;locals=request.path("localTypes");namespace=request.path("entryClass").asText().split("\\.functions\\.")[0];this.evidence=evidence;activeNamespace=namespace;}
    private static String symbol(String prefix,String id){return prefix+"_"+id.replace("-","");}
    private JsonNode scoped(String id){for(JsonNode d:locals)if(d.path("id").asText().equals(id)&&(!d.has("exportNamespace")||activeNamespace==null||activeNamespace.isEmpty()||d.path("exportNamespace").asText().equals(activeNamespace)))return d;return null;}
    private String base(String type){Set<String> seen=new HashSet<>();for(int i=0;i<=16;i++){JsonNode d=scoped(type);if(d==null||!d.path("kind").asText().equals("typeAlias"))return type;if(!seen.add(type))throw new BridgeFailure("Cyclic type alias");type=d.path("type").asText();}throw new BridgeFailure("Type nesting limit");}
    private JsonNode declaration(String type){JsonNode d=scoped(base(type));if(d==null)throw new BridgeFailure("The exact local declaration is unavailable");return d;}
    private Class<?> type(String declared)throws Exception {String type=base(declared);return switch(type){case "number"->BigDecimal.class;case "int"->Integer.class;case "string"->String.class;case "boolean"->Boolean.class;case "date"->com.rosetta.model.lib.records.Date.class;case "time"->LocalTime.class;case "dateTime"->LocalDateTime.class;case "zonedDateTime"->ZonedDateTime.class;default->Class.forName(typeName(type));};}
    private String mapped(String kind,String id){for(JsonNode s:request.path("symbols"))if((activeNamespace==null||activeNamespace.isEmpty()||s.path("exportNamespace").asText().equals(activeNamespace))&&s.path("symbolKind").asText().equals(kind)&&s.path("declarationId").asText().equals(id))return s.path("symbol").asText();throw new BridgeFailure("Missing projected symbol "+kind);}
    private String typeName(String id){for(JsonNode s:request.path("symbols"))if((activeNamespace==null||activeNamespace.isEmpty()||s.path("exportNamespace").asText().equals(activeNamespace))&&s.path("symbolKind").asText().equals("localType")&&s.path("declarationId").asText().equals(id))return s.path("exportNamespace").asText()+"."+s.path("symbol").asText();throw new BridgeFailure("Missing projected type");}
    private String method(String prefix,JsonNode owner,JsonNode field){String value=owner!=null&&owner.path("kind").asText().equals("choice")?mapped("localType",field.path("type").asText()):mapped("field",field.path("id").asText());return prefix+Character.toUpperCase(value.charAt(0))+value.substring(1);}
    private static boolean many(JsonNode p){return p.path("max").asText().equals("*")||p.path("max").asInt()>1;}
    private Class<?> parameter(JsonNode p)throws Exception{return many(p)?List.class:type(p.path("type").asText());}
    private Object decodePort(JsonNode port,JsonNode value,int depth)throws Exception {
        int minimum=port.path("min").asInt();
        String label=port.path("name").asText("the required value");
        if(value==null){
            if(minimum>0)throw new BridgeFailure("Supply "+label+".");
            return null;
        }
        if(!many(port))return decodeChecked(port,value,depth);
        if(!value.isArray()||value.size()>1024)throw new BridgeFailure("Supply a List within the 1024-item limit.");
        int maximum=port.path("max").asInt(1024);
        if(value.size()<minimum||value.size()>maximum)throw new BridgeFailure("Check how many values are supplied for "+label+".");
        List<Object> out=new ArrayList<>();
        for(JsonNode item:value)out.add(decodeChecked(port,item,depth));
        return out;
    }
    private Object decodeChecked(JsonNode port,JsonNode value,int depth)throws Exception{
        Object decoded=decode(port.path("type").asText(),value,depth);
        checkFormat(port,decoded);
        return decoded;
    }
    private void checkFormat(JsonNode port,Object value){
        String name=port.path("name").asText();
        List<JsonNode> rules=new ArrayList<>();
        rules.add(port.path("constraints"));
        String type=port.path("type").asText();
        JsonNode alias=scoped(type);
        for(int depth=0;alias!=null&&alias.path("kind").asText().equals("typeAlias");depth++){
            if(depth>16)throw new BridgeFailure("Type nesting limit");
            rules.add(alias.path("constraints"));
            alias=scoped(alias.path("type").asText());
        }
        for(JsonNode rule:rules){
            if(rule.isEmpty())continue;
            ComparisonResult result=null;
            if(value instanceof String text){
                Optional<Pattern> pattern=Optional.ofNullable(rule.get("pattern")).map(JsonNode::asText).map(Pattern::compile);
                result=ExpressionOperators.checkString(name,text,rule.path("minLength").asInt(),integer(rule,"maxLength"),pattern);
            }else if(value instanceof Number number){
                BigDecimal decimal=number instanceof BigDecimal n?n:new BigDecimal(number.toString());
                result=ExpressionOperators.checkNumber(name,decimal,integer(rule,"digits"),integer(rule,"fractionalDigits"),
                    decimal(rule,"min"),decimal(rule,"max"));
            }
            if(result!=null&&!Boolean.TRUE.equals(result.get()))throw new BridgeFailure(result.getError());
        }
    }
    private static Optional<Integer> integer(JsonNode rule,String name){
        return Optional.ofNullable(rule.get(name)).map(JsonNode::asInt);
    }
    private static Optional<BigDecimal> decimal(JsonNode rule,String name){
        return Optional.ofNullable(rule.get(name)).map(JsonNode::asText).map(BigDecimal::new);
    }
    private JsonNode encodePort(JsonNode p,Object value,int depth)throws Exception {if(!many(p))return encode(p.path("type").asText(),value,depth);if(value==null)return J.nullNode();if(!(value instanceof List<?> list)||list.size()>1024)throw new NativeFailure("output",p.path("id").asText(),"List result exceeds1024 items or differs from its declaration");if(++encodedNodes>4096)throw new NativeFailure("output","","The result exceeds4096 value nodes");ArrayNode out=J.createArrayNode();for(Object item:list){if(item==null)throw new BridgeFailure("Native List contains an absent item");out.add(encode(p.path("type").asText(),item,depth));}return out;}
    private Object decode(String declared,JsonNode value,int depth)throws Exception {
        if(depth>16)throw new BridgeFailure("Local value nesting limit");if(value==null)return null;if(value.isNull())throw new BridgeFailure("Supplied null is not an absent value");String type=base(declared);
        if(LocalTypes.TEMPORAL.contains(type))return LocalTypes.temporal(type,value.asText());
        return switch(type){
            case "number"->boundedNumber(value);
            case "int"->wholeNumber(value);
            case "string"->{if(!value.isTextual()||value.asText().length()>4096)throw new BridgeFailure("Supply Text of at most 4096 characters.");yield value.asText();}case "boolean"->{if(!value.isBoolean())throw new BridgeFailure("Expected Boolean");yield value.asBoolean();}
            default->{JsonNode d=declaration(type);Class<?> cls=type(type);if(d.path("kind").asText().equals("enum")){if(!value.path("enumId").asText().equals(type))throw new BridgeFailure("Foreign enum identity");String member=value.path("memberId").asText();boolean known=false;for(JsonNode m:d.path("members"))if(m.path("id").asText().equals(member))known=true;if(!known)throw new BridgeFailure("Unknown enum member");yield cls.getMethod("fromDisplayName",String.class).invoke(null,mapped("enumMember",member));}
                if(!value.path("typeId").asText().equals(type)||!value.path("fields").isObject())throw new BridgeFailure("Foreign structured identity");ObjectNode physical=value.path("fields").deepCopy();listFields(d,physical,true);Object builder=cls.getMethod("builder").invoke(null);try{builder.getClass().getMethod("setFrielPresent",Boolean.class).invoke(builder,true);}catch(NoSuchMethodException legacy){}for(JsonNode f:LocalTypes.fields(d))builder.getClass().getMethod(method("set",d,f),parameter(f)).invoke(builder,decodePort(f,physical.get(f.path("id").asText()),depth+1));yield builder.getClass().getMethod("build").invoke(builder);}
        };
    }
    private JsonNode encode(String declared,Object value,int depth)throws Exception {
        if(depth>16||++encodedNodes>4096)throw new NativeFailure("output","","The result exceeds the local value resource limit");if(value==null)return J.nullNode();String type=base(declared);if(!type(type).isInstance(value))throw new BridgeFailure("Native output differs from its declared type");
        if(LocalTypes.TEMPORAL.contains(type)){String text=LocalTypes.temporalText(type,value);LocalTypes.temporal(type,text);return J.getNodeFactory().textNode(text);}
        return switch(type){
            case "number"->{BigDecimal n=(BigDecimal)value;if(n.stripTrailingZeros().precision()>1000||Math.abs(n.scale())>1000)throw new NativeFailure("output",request.path("output").path("id").asText(),"Number resource limit exceeded");yield J.getNodeFactory().textNode(n.toPlainString());}
            case "int"->{int n=(Integer)value;if(n< -WHOLE_NUMBER_LIMIT||n>WHOLE_NUMBER_LIMIT)throw new NativeFailure("output",request.path("output").path("id").asText(),"Whole number resource limit exceeded");yield J.getNodeFactory().textNode(Integer.toString(n));}
            case "string"->{String text=(String)value;if(text.length()>4096)throw new NativeFailure("output",request.path("output").path("id").asText(),"Text resource limit exceeded");yield J.getNodeFactory().textNode(text);}
            case "boolean"->J.getNodeFactory().booleanNode((Boolean)value);
            default->{JsonNode d=declaration(type);if(d.path("kind").asText().equals("enum")){String member=null;for(JsonNode m:d.path("members")){Object candidate=type(type).getMethod("fromDisplayName",String.class).invoke(null,mapped("enumMember",m.path("id").asText()));if(candidate==value)member=m.path("id").asText();}if(member==null)throw new BridgeFailure("Unrecognised native enum value");yield J.createObjectNode().put("enumId",type).put("memberId",member);}ObjectNode record=J.createObjectNode().put("typeId",type),fields=record.putObject("fields");for(JsonNode f:LocalTypes.fields(d)){Object child=type(type).getMethod(method("get",d,f)).invoke(value);if(child!=null)fields.set(f.path("id").asText(),encodePort(f,child,depth+1));}listFields(d,fields,false);yield record;}
        };
    }
    private static BigDecimal boundedNumber(JsonNode value){
        BigDecimal number=new BigDecimal(value.asText().strip());
        if(number.stripTrailingZeros().precision()>1000||Math.abs((long)number.scale())>1000)
            throw new BridgeFailure("Number resource limit exceeded");
        return number;
    }
    private static int wholeNumber(JsonNode value){
        int result=Integer.parseInt(value.asText());
        if(result < -WHOLE_NUMBER_LIMIT || result > WHOLE_NUMBER_LIMIT)
            throw new BridgeFailure("Whole number resource limit exceeded");
        return result;
    }
    private static com.google.inject.Module providedModule(String module)throws Exception{
        if(!module.equals("FrielProvidedFunctions"))throw new BridgeFailure("Unknown supplied implementation");
        return (com.google.inject.Module)Class.forName(module).getConstructor().newInstance();
    }
    private static String accessor(String prefix,String name){
        return prefix+Character.toUpperCase(name.charAt(0))+name.substring(1);
    }
    private static final class ObservedRejection extends RuntimeException {
        final JsonNode check;
        ObservedRejection(JsonNode check){this.check=check;}
    }
    /** Same validator as the generated runtime. Resolve only explicit false results from
     * one known generated function. An exception while computing a predicate is never proof. */
    private ConditionValidator conditionObserver(){
        Map<String,Integer> next=new HashMap<>();
        DefaultConditionValidator validator=new DefaultConditionValidator();
        return (predicate,message)->{
            String owner=StackWalker.getInstance().walk(frames->frames.map(StackWalker.StackFrame::getClassName)
                .filter(name->name.contains(".functions.")).findFirst().orElse(""));
            JsonNode checks=request.path("conditionTrace").path(owner);
            int ordinal=next.getOrDefault(owner,0);
            next.put(owner,ordinal+1);
            ComparisonResult value=predicate.get();
            try{validator.validate(()->value,message);}
            catch(ConditionValidator.ConditionException rejected){
                if(!checks.path(ordinal).isObject())throw new BridgeFailure("The rejecting function or condition is unknown");
                throw new ObservedRejection(checks.path(ordinal));
            }
        };
    }
    private static JsonNode inputValue(JsonNode field,JsonNode values){
        if(!field.has("presenceOf"))return values.get(field.path("inputId").asText());
        String source=field.path("presenceOf").asText();
        if(values.has(field.path("inputId").asText())||values.has(source)&&!values.path(source).isArray())
            throw new BridgeFailure("Invalid list presence input");
        return BooleanNode.valueOf(values.has(source));
    }
    private static void listFields(JsonNode type,ObjectNode fields,boolean encode){
        Set<String> declared=new HashSet<>();
        for(var f:LocalTypes.fields(type))declared.add(f.path("id").asText());
        for(var f:LocalTypes.fields(type)){
            if(!many(f)||f.path("min").asInt()!=0)continue;
            String id=f.path("id").asText();
            String bit=UUID.nameUUIDFromBytes(("friel.collection/1/"+id).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
            if(!declared.contains(bit))throw new BridgeFailure("Unverified list presence");
            if(encode){
                if(fields.has(bit))throw new BridgeFailure("Technical list flag supplied");
                fields.put(bit,fields.has(id));
            }else{
                var value=fields.remove(bit);
                if(value==null||!value.isBoolean()||fields.has(id)&&(!fields.path(id).isArray()||
                        !value.asBoolean()&&!fields.path(id).isEmpty()))throw new BridgeFailure("Contradictory list evidence");
                if(!value.asBoolean())fields.remove(id);
                else if(!fields.has(id))fields.putArray(id);
            }
        }
    }
    // A generated record can collapse a present, empty list to null. Observe the
    // return of the very same call. Never infer presence from the expected answer,
    // the input or the size of a different result. Do not evaluate a function twice.
    private final Map<String,Optional<List<?>>> returnedLists=new HashMap<>();
    private final Map<String,String> listProducers=new HashMap<>();

    private com.google.inject.Module observeLists() {
        for(JsonNode field:request.path("traceFields")){
            if(!many(field.path("port")))continue;
            String id=field.path("occurrenceId").asText();
            for(var site:request.path("executionSites").properties()){
                if(!id.isEmpty()&&id.equals(site.getValue().path("occurrenceId").asText())){
                    if(listProducers.putIfAbsent(site.getKey(),id)!=null||Collections.frequency(listProducers.values(),id)!=1)
                        throw new BridgeFailure("Ambiguous list producer");
                }
            }
        }
        return new AbstractModule(){
            @Override protected void configure(){
                if(listProducers.isEmpty())return;
                bindInterceptor(type->type.getSuperclass()!=null&&listProducers.containsKey(type.getSuperclass().getName()),
                    method->method.getName().equals("evaluate")&&!method.isBridge()&&!method.isSynthetic()
                        &&List.class.isAssignableFrom(method.getReturnType()),
                    call->{
                        String id=listProducers.get(call.getMethod().getDeclaringClass().getName());
                        Object returned=call.proceed();
                        if(id==null||returnedLists.putIfAbsent(id,Optional.ofNullable((List<?>)returned).map(List::copyOf))!=null)
                            throw new BridgeFailure("Ambiguous calculated list");
                        return returned;
                    });
            }
        };
    }

    private Object readState(Object state,JsonNode field)throws Exception{
        Object value=state.getClass().getMethod(accessor("get",field.path("field").asText())).invoke(state);
        if(!many(field.path("port")))return value;
        String id=field.path("occurrenceId").asText();
        var raw=returnedLists.get(id);
        if(raw==null){
            if(value!=null&&listProducers.containsValue(id))throw new BridgeFailure("Missing calculated list trace");
            return value;
        }
        if(value==null&&raw.isPresent()&&raw.get().isEmpty())return List.of();
        if(!Objects.equals(value,raw.orElse(null)))throw new BridgeFailure("List changed crossing the generated state");
        return value;
    }

    private Object invoke(JsonNode values)throws Exception {
        String module=request.path("implementationModule").asText();
        var observer=observeLists();
        Class<?> bindings = Class.forName("friel.runtime.FrielBindings");
            var rounding = (com.google.inject.Module)bindings.getConstructor().newInstance();
            Injector implementation=request.has("conditionTrace")?Guice.createInjector(rounding,observer,new AbstractModule(){
            @Override protected void configure(){bind(ConditionValidator.class).toInstance(conditionObserver());}
        }):module.isEmpty()?Guice.createInjector(rounding,observer):Guice.createInjector(rounding,observer,providedModule(module));
        bindings.getMethod("verify",Injector.class).invoke(null,implementation);
        Object f=implementation.getInstance(Class.forName(request.path("entryClass").asText()));
        if(request.path("directInputs").asBoolean()){
            List<Class<?>> types=new ArrayList<>();
            List<Object> arguments=new ArrayList<>();
            for(JsonNode field:request.path("inputFields")){
                JsonNode port=field.path("contract");
                activeNamespace=field.path("typeNamespace").asText(namespace);
                types.add(parameter(port));
                arguments.add(decodePort(port,inputValue(field,values),0));
            }
            Object result=f.getClass().getMethod("evaluate",types.toArray(Class<?>[]::new)).invoke(f,arguments.toArray());
            for(JsonNode field:request.path("traceFields")){
                if(result==null)throw new BridgeFailure("The generated contract state is absent");
                Object value=readState(result,field);
                activeNamespace=field.path("namespace").asText();
                encodedNodes=0;
                JsonNode actual=encodePort(field.path("port"),value,0);
                if(!equal(field.path("port"),actual,field.path("expected")))
                    throw new BridgeFailure("A translated step result or its presence differs");
            }
            encodedNodes=0;
            if(result==null||!request.hasNonNull("outputField"))return result;
            for(JsonNode field:request.path("traceFields"))
                if(field.path("field").equals(request.path("outputField")))return readState(result,field);
            return result.getClass().getMethod(accessor("get",request.path("outputField").asText())).invoke(result);
        }
        if(request.path("inputClass").asText().isEmpty())return f.getClass().getMethod("evaluate").invoke(f);
        Class<?> group=Class.forName(request.path("inputClass").asText());Object b=group.getMethod("builder").invoke(null);
        for(JsonNode field:request.path("inputFields")){String name=field.path("field").asText();JsonNode p=field.path("contract");activeNamespace=field.path("typeNamespace").asText(namespace);b.getClass().getMethod("set"+Character.toUpperCase(name.charAt(0))+name.substring(1),parameter(p)).invoke(b,decodePort(p,inputValue(field,values),0));}
        return f.getClass().getMethod("evaluate",group).invoke(f,b.getClass().getMethod("build").invoke(b));
    }
    private static JsonNode resolve(JsonNode ref,JsonNode inputs,Map<String,JsonNode> prior){
        JsonNode value=switch(ref.path("kind").asText()){case "input"->inputs.get(ref.path("inputId").asText());case "output"->prior.get(ref.path("occurrenceId").asText());case "literal"->ref.path("value");case "absent"->null;default->throw new BridgeFailure("Unsupported saved connection");};
        for(JsonNode field:ref.path("fieldPath")){if(value==null)return null;value=value.path("fields").get(field.asText());}return value;
    }
    private static JsonNode workflow(JsonNode plan,JsonNode inputs)throws Exception {
        JsonNode d=plan.path("definition");Map<String,JsonNode> steps=new HashMap<>(),prior=new LinkedHashMap<>();for(JsonNode s:d.path("steps"))steps.put(s.path("occurrenceId").asText(),s);
        for(JsonNode oid:d.path("sequence")){
            JsonNode step=steps.get(oid.asText()),fn=plan.path("functions").path(oid.asText());JsonNode actual;
            if(step.path("kind").asText().equals("observation"))actual=resolve(step.path("reads").path(step.path("observation").path("inputId").asText()),inputs,prior);
            else if(fn.has("provided")){
                JsonNode a=resolve(step.path("reads").path("a0000000-0000-4000-8000-000000000001"),inputs,prior),i=resolve(step.path("reads").path("a0000000-0000-4000-8000-000000000002"),inputs,prior);
                if(a==null||i==null)throw new BridgeFailure("Required Java input is absent");
                String cls=fn.path("provided").asText().equals("friel.round-up-to-increment/1")?"RoundUp":"RoundDown";Object value=Class.forName("org.finos.cdm.author.operation."+cls).getMethod("calculate",BigDecimal.class,BigDecimal.class).invoke(null,new BigDecimal(a.asText()),new BigDecimal(i.asText()));actual=J.getNodeFactory().textNode(((BigDecimal)value).toPlainString());
            }else{
                ObjectNode descriptor=fn.deepCopy();
                if(fn.path("domainSource").asBoolean())descriptor.put("directInputs",true);
                descriptor.put("inputClass",fn.path("inputType").asText().isEmpty()?"":fn.path("namespace").asText()+"."+fn.path("inputType").asText());descriptor.set("symbols",fn.path("symbolMappings").deepCopy());for(JsonNode row:descriptor.path("symbols"))((ObjectNode)row).put("exportNamespace",fn.path("namespace").asText());
                ObjectNode values=J.createObjectNode();for(JsonNode field:fn.path("inputFields")){String key=field.path("inputId").asText();JsonNode value=resolve(step.path("reads").path(key),inputs,prior);if(value!=null)values.set(key,value);}
                descriptor.set("output",fn.path("outputContract"));ExportInvocation bridge=new ExportInvocation(descriptor,J.createArrayNode());actual=bridge.encodePort(fn.path("outputContract"),bridge.invoke(values),0);
            }prior.put(oid.asText(),actual);
        }return resolve(d.path("finalOutput"),inputs,prior);
    }
    private boolean equal(JsonNode port,JsonNode a,JsonNode b){
        if(a==null||a.isMissingNode()||a.isNull())return b==null||b.isMissingNode()||b.isNull();if(b==null||b.isMissingNode()||b.isNull())return false;
        if(many(port)){if(!a.isArray()||!b.isArray()||a.size()!=b.size())return false;ObjectNode one=(ObjectNode)port.deepCopy();one.put("max",1);for(int i=0;i<a.size();i++)if(!equal(one,a.get(i),b.get(i)))return false;return true;}
        String type=base(port.path("type").asText());if(type.equals("number")||type.equals("int"))return new BigDecimal(a.asText()).compareTo(new BigDecimal(b.asText()))==0;
        if(LocalTypes.BUILTINS.contains(type))return a.equals(b);
        JsonNode d=declaration(type);if(d.path("kind").asText().equals("enum"))return a.equals(b);
        if(!a.path("typeId").equals(b.path("typeId")))return false;
        for(JsonNode field:LocalTypes.fields(d))if(!equal(field,a.path("fields").get(field.path("id").asText()),b.path("fields").get(field.path("id").asText())))return false;
        return true;
    }
    private static JsonNode evaluate(JsonNode request,JsonNode inputs) throws Exception {
        if(request.has("workflow"))return workflow(request.path("workflow"),inputs);
        ExportInvocation bridge=new ExportInvocation(request,J.createArrayNode());
        Object result=bridge.invoke(inputs);
        bridge.activeNamespace=request.path("outputNamespace").asText(bridge.namespace);
        return bridge.encodePort(request.path("output"),result,0);
    }

    public static void main(String[] args)throws Exception {
        JsonNode request=J.readTree(Path.of(args[0]).toFile());ArrayNode results=J.createArrayNode();
        if(args.length==3){ObjectNode output=J.createObjectNode();try{JsonNode inputs=J.readTree(Path.of(args[1]).toFile());JsonNode actual=request.has("definition")?workflow(request,inputs):evaluate(request,inputs);boolean present=actual!=null&&!actual.isNull();output.put("status","COMPLETED").put("present",present);if(present)output.set("actual",actual);}catch(Throwable e){while(e.getCause()!=null)e=e.getCause();output.put("status","FAILED").put("message",e.getClass().getSimpleName()+": "+e.getMessage());}Files.writeString(Path.of(args[2]),output.toString());return;}
        if(request.path("cases").size()>16)throw new IllegalArgumentException("At most sixteen selected comparisons");
        for(JsonNode c:request.path("cases")){
            ObjectNode result=results.addObject().put("runId",c.path("runId").asText()).put("runHash",c.path("runHash").asText());
            try{
                JsonNode actual=evaluate(request,c.path("inputs"));
                ObjectNode comparison=request.deepCopy();
                if(request.has("workflow"))comparison.set("localTypes",request.path("outputLocalTypes"));
                ExportInvocation bridge=new ExportInvocation(comparison,J.createArrayNode());
                bridge.activeNamespace=request.path("outputNamespace").asText(bridge.namespace);
                if(c.has("expectedPresence"))result.put("present",actual!=null&&!actual.isNull());
                if(!request.path("traceFields").isEmpty())result.put("traceCount",request.path("traceFields").size());
                boolean same=!c.has("expectedRejection")&&bridge.equal(request.path("output"),actual,c.path("expected"));
                result.put("status",same?"MATCHES":"DIFFERENT");
            }catch(Throwable e){
                while(e.getCause()!=null)e=e.getCause();
                if(e instanceof ObservedRejection rejected&&c.has("expectedRejection")){
                    result.set("rejection",rejected.check);
                    result.put("status",rejected.check.equals(c.path("expectedRejection"))?"MATCHES":"DIFFERENT");
                }else result.put("status","FAILED").put("message",e.getClass().getSimpleName()+": "+e.getMessage());
            }
        }
        Files.writeString(Path.of(args[1]),results.toString());
    }
}

/** Test-side observer only. No probe code or replacement expressions in exported Rune.
 * Launch only the compiler's own one-case invocation, inside the same isolated worker. */
final class StandaloneTrace {
    private static final ObjectMapper JSON=new ObjectMapper();

    public static void main(String[] args) throws Exception {
        JsonNode request=JSON.readTree(Path.of(args[0]).toFile());
        JsonNode sites=request.path("executionSites");
        if(sites.isMissingNode()){
            ExportInvocation.main(args);
            return;
        }
        if(!sites.isObject()||sites.isEmpty()||sites.size()>200||request.path("cases").size()!=1)
            throw new IllegalArgumentException("Unsupported observation request");
        int port=Integer.getInteger("friel.trace.port",0);
        if(port<1024)throw new IllegalStateException("Missing private trace port");
        var listener=Bootstrap.virtualMachineManager().listeningConnectors().stream()
                .filter(c->c.name().equals("com.sun.jdi.SocketListen")).findFirst().orElseThrow();
        var params=listener.defaultArguments();
        params.get("localAddress").setValue("127.0.0.1");
        params.get("port").setValue(Integer.toString(port));
        params.get("timeout").setValue("10000");
        listener.startListening(params);
        Process child=null;
        com.sun.jdi.VirtualMachine vm;
        try {
            child=new ProcessBuilder(Path.of(System.getProperty("java.home"),"bin","java").toString(),
                "-agentlib:jdwp=transport=dt_socket,server=n,suspend=y,address=127.0.0.1:"+port,
                "-XX:-UsePerfData","-XX:ActiveProcessorCount=1","-XX:+DisableAttachMechanism",
                "-Xmx512m","-Xss8m","-Djava.io.tmpdir="+System.getProperty("java.io.tmpdir"),
                "-cp",System.getProperty("java.class.path"),"ExportInvocation",args[0],args[1]).inheritIO().start();
            vm=listener.accept(params);
        } catch(Exception e){if(child!=null)child.destroyForcibly();throw e;}
        finally {listener.stopListening(params);}
        ObjectNode observed=JSON.createObjectNode();
        ObjectNode calls=observed.putObject("calls"),routes=observed.putObject("routes"),arms=observed.putObject("arms");
        try {
            var manager=vm.eventRequestManager();
            Map<String,Map<Integer,List<Branch>>> lines=new HashMap<>();
            for(var it=sites.fieldNames();it.hasNext();){
                String cls=it.next();
                if(!cls.matches("[a-zA-Z_][a-zA-Z_0-9]*(\\.[a-zA-Z_][a-zA-Z_0-9]*)+"))
                    throw new IllegalArgumentException("Unknown function class");
                var prepare=manager.createClassPrepareRequest();
                prepare.addClassFilter(cls);
                prepare.enable();
                JsonNode declaration=sites.path(cls),methods=declaration.path("decisions");
                if(!methods.isEmpty()){
                    String impl=cls+"$"+cls.substring(cls.lastIndexOf('.')+1)+"Default";
                    Map<Integer,List<Branch>> points=new HashMap<>();
                    Path file=Path.of(System.getProperty("friel.generated")).resolve(cls.replace('.','/')+".java");
                    var src=Files.readAllLines(file);
                    for(var names=methods.fieldNames();names.hasNext();){
                        String method=names.next(),alias=declaration.path("aliases").path(method).asText();
                        if(methods.path(method).isArray()){
                            mapDecisions(file,method,methods.path(method),points);
                        }else{
                            Map<Integer,Branch> flat=new HashMap<>();
                            armLines(src,method,methods.path(method).asInt(),alias,flat);
                            flat.forEach((line,p)->register(points,line,List.of(p)));
                        }
                    }
                    lines.put(impl,points);
                    var body=manager.createClassPrepareRequest();
                    body.addClassFilter(impl);
                    body.enable();
                }
            }
            boolean running=true;
            int count=0;
            while(running){
                var events=vm.eventQueue().remove(30000);
                if(events==null||++count>4096)throw new IllegalStateException("No bounded route trace");
                for(var event:events){
                    if(event instanceof ClassPrepareEvent ready){
                        var type=ready.referenceType();
                        if(lines.containsKey(type.name())){
                            // A lambda name suffix is a compiler detail. Locate the unique
                            // synthetic method containing all of its mapped arm lines.
                            Map<String,com.sun.jdi.Method> iterations=new HashMap<>();
                            var table=lines.get(type.name());
                            for(var group:table.values()){
                                String tag=group.getFirst().method();
                                if(!tag.contains(":")||iterations.containsKey(tag))continue;
                                var names=tag.split(":",2);
                                var candidates=new HashSet<com.sun.jdi.Method>();
                                for(var m:type.methods())if(m.isSynthetic()&&m.name().startsWith(names[0])
                                        &&m.allLineLocations().stream().map(l->l.lineNumber()).distinct().count()>1)candidates.add(m);
                                for(var point:table.entrySet())if(point.getValue().getFirst().method().equals(tag)){
                                    var matches=new HashSet<com.sun.jdi.Method>();
                                    for(var loc:type.locationsOfLine(point.getKey()))matches.add(loc.method());
                                    candidates.retainAll(matches);
                                }
                                if(candidates.size()!=1)throw new IllegalStateException("Unmapped list decision "+tag);
                                var fn=candidates.iterator().next();
                                if(iterations.containsValue(fn))throw new IllegalStateException("List sites share a method");
                                iterations.put(tag,fn);
                                var entry=manager.createBreakpointRequest(fn.location());
                                entry.putProperty("iteration",oidFor(sites,type.name())+"/"+names[1]);
                                entry.enable();
                            }
                            for(var line:lines.get(type.name()).keySet()){
                                String tag=table.get(line).getFirst().method();
                                var at=type.locationsOfLine(line).stream()
                                    .filter(loc->iterations.containsKey(tag)?iterations.get(tag).equals(loc.method()):loc.method().name().equals(tag)).toList();
                                if(iterations.containsKey(tag)&&at.stream().anyMatch(l->l.codeIndex()==0))
                                    throw new IllegalStateException("Iteration and alternative share location");
                                // A multi-line builder assignment can map both the first call and
                                // final store to its first line. Only an AST-owned line may do this.
                                Branch mapped=lines.get(type.name()).get(line).getFirst();
                                if(at.isEmpty()||at.stream().map(loc->loc.method()).distinct().count()!=1
                                        ||at.size()!=1&&!mapped.alias().contains("/"))
                                    throw new IllegalStateException("Ambiguous alternative at "+line);
                                var first=at.stream().min(Comparator.comparingLong(loc->loc.codeIndex())).orElseThrow();
                                if(mapped.skip()!=null){
                                    // This generated form initialises a temporary to null, then
                                    // assigns it only on the true edge. Observe the JVM jump.
                                    var m=first.method();
                                    byte[] code=m.bytecodes();
                                    int pc=Math.toIntExact(first.codeIndex())-3;
                                    if(at.size()!=1||pc<0||(code[pc]&255)!=0x99)throw new IllegalStateException("Unknown conditional opcode");
                                    int target=pc+(short)(((code[pc+1]&255)<<8)|(code[pc+2]&255));
                                    var jump=m.locationOfCodeIndex(pc);
                                    if(target<=pc+3||jump==null||m.locationOfCodeIndex(target)==null||
                                            m.locationOfCodeIndex(target).lineNumber()!=mapped.skip().joinLine())
                                        throw new IllegalStateException("Unknown decision join");
                                    var req=manager.createBreakpointRequest(jump);
                                    req.putProperty("edge",new Edge(oidFor(sites,type.name()),mapped,m,pc+3,target));
                                    req.enable();
                                }else manager.createBreakpointRequest(first).enable();
                            }
                        }else{
                            var method=type.methodsByName("evaluate").stream()
                                    .filter(m->!m.isBridge()&&!m.isAbstract()&&!m.isSynthetic()).toList();
                            if(method.size()!=1)throw new IllegalStateException("Ambiguous occurrence");
                            manager.createBreakpointRequest(method.getFirst().location()).enable();
                        }
                    }else if(event instanceof StepEvent step){
                        Edge edge=(Edge)step.request().getProperty("edge");
                        manager.deleteEventRequest(step.request());
                        long bci=step.location().codeIndex();
                        if(!step.location().method().equals(edge.method())||bci!=edge.yes()&&bci!=edge.no())
                            throw new IllegalStateException("Unknown successor");
                        Branch b=edge.site();
                        observe(arms,edge.oid()+"/"+b.alias(),bci==edge.yes()?b.index():b.skip().fallback());
                    }else if(event instanceof BreakpointEvent hit){
                        if(hit.request().getProperty("iteration") instanceof String scope){
                            enter(arms,scope);
                            continue;
                        }
                        if(hit.request().getProperty("edge") instanceof Edge edge){
                            var next=manager.createStepRequest(hit.thread(),com.sun.jdi.request.StepRequest.STEP_MIN,
                                    com.sun.jdi.request.StepRequest.STEP_OVER);
                            next.putProperty("edge",edge);
                            next.addCountFilter(1);
                            next.enable();
                            continue;
                        }
                        String cls=hit.location().declaringType().name();
                        boolean arm=lines.containsKey(cls);
                        String owner=arm?cls.substring(0,cls.indexOf('$')):cls;
                        JsonNode site=sites.path(owner);
                        String oid=site.path("occurrenceId").textValue();
                        if(arm){
                            for(Branch point:lines.get(cls).get(hit.location().lineNumber())){
                                String key=point.alias().isEmpty()?oid:oid+"/"+point.alias();
                                observe(arms,key,point.index());
                            }
                        }else{
                            calls.put(oid,owner);
                            for(JsonNode branch:site.path("route")){
                                String id=branch.path("choiceId").textValue(),value=branch.path("alternativeId").textValue();
                                if(routes.has(id)&&!value.equals(routes.path(id).textValue()))
                                    throw new IllegalStateException("Contradictory routes");
                                routes.put(id,value);
                            }
                        }
                    }else if(event instanceof VMDeathEvent||event instanceof VMDisconnectEvent)running=false;
                }
                if(running)events.resume();
            }
            if(child.waitFor()!=0)throw new IllegalStateException("Standalone execution failed");
            Path out=Path.of(args[1]);
            JsonNode result=JSON.readTree(out.toFile());
            if(result.size()!=1)throw new IllegalStateException("Missing standalone result");
            ((ObjectNode)result.get(0)).set("executionTrace",observed);
            Files.writeString(out,result.toString());
        }finally{
            if(child.isAlive())child.destroyForcibly();
        }
    }

    // A call of the generated item function opens exactly one ordered slot.
    // Never use an item value as identity or infer the arm from the output.
    private static ObjectNode context(ObjectNode arms,String key){
        for(int start=key.indexOf("/each/");start>=0;start=key.indexOf("/each/",start+6)){
            int end=key.indexOf('/',start+6);
            if(end<0)break;
            var rows=arms.path(key.substring(0,end));
            if(!rows.isArray()||rows.isEmpty())throw new IllegalStateException("Missing iteration");
            arms=(ObjectNode)rows.get(rows.size()-1);
        }
        return arms;
    }
    static void enter(ObjectNode arms,String scope){
        var rows=context(arms,scope).withArray(scope);
        if(rows.size()>=1024)throw new IllegalStateException("Excess list observations");
        rows.addObject();
    }
    static void observe(ObjectNode arms,String key,int index){
        if(key.contains("/each/")){
            arms=context(arms,key);
            if(arms.has(key))throw new IllegalStateException("Repeated item decision");
        }
        if(arms.has(key)&&arms.path(key).asInt()!=index)throw new IllegalStateException("Ambiguous arm");
        arms.put(key,index);
    }
    private static String oidFor(JsonNode sites,String impl){
        return sites.path(impl.substring(0,impl.indexOf('$'))).path("occurrenceId").asText();
    }
    private record Skip(int joinLine,int fallback){}
    private record Edge(String oid,Branch site,com.sun.jdi.Method method,int yes,int no){}
    private record Branch(String method,String alias,int index,Skip skip) {
        Branch(String method,String alias,int index){this(method,alias,index,null);}
    }
    private static void register(Map<Integer,List<Branch>> points,int line,List<Branch> proof){
        if(line<1||proof.isEmpty()||points.putIfAbsent(line,List.copyOf(proof))!=null)
            throw new IllegalStateException("Ambiguous decision location");
    }

    // Parse exactly the Java compiled by the worker. Do not regenerate, modify or
    // instrument the downloaded Rune, or infer an arm from the resulting value.
    static void mapDecisions(Path file,String method,JsonNode plan,Map<Integer,List<Branch>> points)throws Exception{
        var compiler=ToolProvider.getSystemJavaCompiler();
        var errors=new javax.tools.DiagnosticCollector<javax.tools.JavaFileObject>();
        try(var files=compiler.getStandardFileManager(errors,null,java.nio.charset.StandardCharsets.UTF_8)){
            JavacTask task=(JavacTask)compiler.getTask(null,files,errors,List.of("-proc:none"),null,files.getJavaFileObjects(file));
            var unit=task.parse().iterator().next();
            if(!errors.getDiagnostics().isEmpty()||plan.isEmpty())throw new IllegalStateException("Invalid decision source");
            String name=file.getFileName().toString().replaceFirst("[.]java$","");
            BlockTree body=null;
            for(Tree type:unit.getTypeDecls())if(type instanceof ClassTree top&&top.getSimpleName().contentEquals(name))
                for(Tree m:top.getMembers())if(m instanceof ClassTree impl&&impl.getSimpleName().contentEquals(name+"Default"))
                    for(Tree member:impl.getMembers())if(member instanceof MethodTree fn&&fn.getName().contentEquals(method)){
                        if(body!=null||fn.getBody()==null)throw new IllegalStateException("Ambiguous decision method");
                        body=fn.getBody();
                    }
            if(body==null)throw new IllegalStateException("Missing decision method");
            new Correspondence(unit,Trees.instance(task).getSourcePositions(),method,points,Files.readString(file))
                .map(body.getStatements(),plan,List.of());
        }
    }
    private record Correspondence(CompilationUnitTree unit,com.sun.source.util.SourcePositions positions,
                                  String method,Map<Integer,List<Branch>> points,String source){
        List<? extends StatementTree> statements(StatementTree node){
            return node instanceof BlockTree block?block.getStatements():List.of(node);
        }
        void map(List<? extends StatementTree> body,JsonNode plan,List<Branch> carry){
            int next=0;
            for(int i=0;i<body.size();i++){
                var stmt=body.get(i);
                if(stmt instanceof VariableTree var&&var.getInitializer()==null)continue;
                if(stmt instanceof IfTree test){
                    if(next>=plan.size())throw new IllegalStateException("Unexpected generated decision");
                    JsonNode gate=plan.get(next++);
                    String key=gate.path("key").asText();
                    List<Branch> yes=new ArrayList<>(carry),no=new ArrayList<>(carry);
                    yes.add(new Branch(method,key,gate.path("index").asInt()));
                    if(gate.has("fallback"))no.add(new Branch(method,key,gate.path("fallback").asInt()));
                    var truth=statements(test.getThenStatement());
                    boolean conditionalWrite=test.getElseStatement()==null&&i>0&&i+1<body.size()
                            &&body.get(i-1) instanceof VariableTree var&&var.getInitializer() instanceof LiteralTree init
                            &&init.getValue()==null&&truth.size()==1&&truth.getFirst() instanceof ExpressionStatementTree expr
                            &&expr.getExpression() instanceof AssignmentTree assignment
                            &&assignment.getVariable() instanceof IdentifierTree ref&&ref.getName().contentEquals(var.getName())
                            &&carry.isEmpty()&&gate.has("fallback")&&gate.path("no").isEmpty()&&gate.path("yes").isEmpty();
                    if(conditionalWrite){
                        var join=positions.getStartPosition(unit,body.get(i+1));
                        if(join<0)throw new IllegalStateException("Missing conditional join");
                        var skip=new Skip(Math.toIntExact(unit.getLineMap().getLineNumber(join)),gate.path("fallback").asInt());
                        yes.set(0,new Branch(method,key,gate.path("index").asInt(),skip));
                    }
                    map(truth,gate.path("yes"),yes);
                    if(test.getElseStatement()!=null){
                        map(statements(test.getElseStatement()),gate.path("no"),no);
                    }else if(!conditionalWrite){
                        // Some alias methods return immediately on the true path.
                        var onTrue=statements(test.getThenStatement());
                        if(onTrue.isEmpty()||!(onTrue.getLast() instanceof ReturnTree))
                            throw new IllegalStateException("Unknown fallthrough");
                        map(body.subList(i+1,body.size()),gate.path("no"),no);
                        i=body.size();
                    }
                }else{
                    if(!(stmt instanceof VariableTree||stmt instanceof ExpressionStatementTree||stmt instanceof ReturnTree))
                        throw new IllegalStateException("Unexpected generated control flow");
                    // Only generated block lambdas with decisions count. Ignore inline
                    // field accessors and record-materialisation lambdas.
                    var loops=new ArrayList<LambdaExpressionTree>();
                    var operations=new ArrayList<String>();
                    new com.sun.source.util.TreeScanner<Void,Void>(){
                        @Override public Void visitMethodInvocation(MethodInvocationTree call,Void unused){
                            super.visitMethodInvocation(call,unused);
                            for(var arg:call.getArguments())if(arg instanceof LambdaExpressionTree lambda
                                    &&lambda.getBody() instanceof BlockTree body&&body.getStatements().stream().anyMatch(t->t instanceof IfTree)){
                                if(!(call.getMethodSelect() instanceof MemberSelectTree sel))throw new IllegalStateException("Unknown iteration");
                                operations.add(sel.getIdentifier().toString());
                                loops.add(lambda);
                            }
                            return null;
                        }
                        @Override public Void visitLambdaExpression(LambdaExpressionTree lambda,Void unused){return null;}
                    }.scan(stmt,null);
                    for(int n=0;n<loops.size();n++){
                        var loop=plan.path(next++);
                        String op=operations.get(n),scope=loop.path("each").asText();
                        if(scope.isEmpty()||!loop.path("body").isArray()||loops.get(n).getParameters().size()!=1||
                            !(loop.path("operation").asText().equals("extract")?Set.of("mapItem","mapItemToList"):Set.of("filterItem","filterItemNullSafe")).contains(op))
                            throw new IllegalStateException("Unrecognised generated iteration "+op);
                        String prefix=method.contains(":")?method.substring(0,method.indexOf(':')):"lambda$"+method+"$";
                        new Correspondence(unit,positions,prefix+":"+scope,points,source)
                            .map(((BlockTree)loops.get(n).getBody()).getStatements(),loop.path("body"),List.of());
                    }
                    if(!carry.isEmpty()){
                        long pos=positions.getStartPosition(unit,stmt);
                        long end=positions.getEndPosition(unit,stmt);
                        if(pos<0||end<=pos)throw new IllegalStateException("No branch location");
                        int start=Math.toIntExact(pos),after=Math.toIntExact(end);
                        int eol=source.indexOf('\n',after);
                        if(!source.substring(source.lastIndexOf('\n',start)+1,start).isBlank()
                                ||!source.substring(after,eol<0?source.length():eol).isBlank())
                            throw new IllegalStateException("Shared statement line");
                        register(points,Math.toIntExact(unit.getLineMap().getLineNumber(pos)),carry);
                    }
                }
                // A block starting directly with another if has no executable header.
                // Its first nested arm necessarily witnesses the enclosing arm too.
                carry=List.of();
            }
            if(next!=plan.size()||!carry.isEmpty())throw new IllegalStateException("Unobserved decision site");
        }
    }

    // Accept only a complete ordered decision in the mapped method. Alias methods may
    // return early from each arm, followed by a final return instead of an else.
    private static void armLines(List<String> src,String method,int count,String alias,Map<Integer,Branch> out){
        Map<Integer,Integer> sites=new LinkedHashMap<>();
        String indent=null;
        boolean inside=false,closed=false;
        for(int i=0;i<src.size();i++){
            String code=src.get(i).strip();
            if(!inside){
                if(code.startsWith("protected ")&&code.contains(" "+method+"(")&&code.endsWith("{"))inside=true;
                continue;
            }
            if(code.equals("}")&&src.get(i).startsWith("\t\t}")&&!src.get(i).startsWith("\t\t\t"))break;
            String before=src.get(i).substring(0,src.get(i).length()-src.get(i).stripLeading().length());
            if(indent==null&&code.startsWith("if (")&&code.endsWith(") {"))indent=before;
            if(indent==null||!before.equals(indent))continue;
            if(!alias.isEmpty()&&!closed&&code.startsWith("return ")&&!sites.isEmpty()){
                sites.put(i+1,sites.size());
                closed=true;
            }else if(code.startsWith("if (")||code.startsWith("} else if (")||code.equals("} else {")){
                if(closed||i+1>=src.size()||!src.get(i+1).startsWith(indent+"\t"))
                    throw new IllegalStateException("Unobservable branch");
                sites.put(i+2,sites.size());
                closed=code.equals("} else {");
            }
        }
        if(!closed||sites.size()!=count)throw new IllegalStateException("Alternative correspondence unavailable");
        sites.forEach((line,index)->{
            if(out.putIfAbsent(line,new Branch(method,alias,index))!=null)
                throw new IllegalStateException("Overlapping decision points");
        });
    }
}
