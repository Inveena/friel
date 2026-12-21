package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Derived native wiring only. Never evaluates an authored expression or changes a definition. */
public final class ProvisionalRuneGenerator {
    public static final String VERSION="friel-provisional-rune/4";
    public record Function(ObjectNode definition,JsonNode reference,JsonNode approval,String source,String namespace,int profile,JsonNode sourceMap) { }
    public record Generated(SortedMap<String,String> files,ObjectNode manifest,ArrayNode sources,ArrayNode sourceMap) { }
    private final JsonNode original,doc;
    private final Map<String,Function> functions;
    private final List<String> order;
    private final Map<String,JsonNode> bindings=new HashMap<>();
    private final Map<String,String> parameterSymbols=new LinkedHashMap<>();
    private final Map<String,NativeConnectionValues.Contract> parameters=new LinkedHashMap<>();
    private final ArrayNode sources=JSON.createArrayNode(),map=JSON.createArrayNode();
    private final String namespace;
    private final boolean individual;
    private Set<String> provenInternalPorts = Set.of();
    private final StringBuilder code=new StringBuilder();
    private final Map<String,String> names=new HashMap<>(),fallbacks=new HashMap<>();
    private final SortedMap<String,ObjectNode> symbolRows=new TreeMap<>();
    // Rune 10.10.0 InternalRosetta.tokens, plus Java/model members used by native code generation.
    private static final Set<String> RESERVED=Arrays.stream(("ASATP E False True absent add alias all and annotation any as as-key basicType body choice condition contains corpus count default disjoint displayName distinct docReference e eligibility else empty enrich enum exists extends extract filter first flatten for from func function if import in ingest inputs is isEvent isProduct item join label last library max metaType min multiple namespace one-of only only-element optional or output override post-condition prefix projection provision rationale rationale_author real-time recordType reduce report reportedField reporting required reverse root rule ruleReference schema scope segment set single sort source structured_provision sum super switch then to-date to-date-time to-enum to-int to-number to-string to-time to-zoned-date-time type typeAlias version when with with-meta "
        +"abstract assert boolean break byte case catch char class const continue do double final finally float goto implements instanceof int interface long native new package private protected public return short static strictfp synchronized this throw throws transient try void volatile while null record sealed permits var yield number string date time dateTime zonedDateTime "
        +"result checked values meta metadata builder build toBuilder getType getClass getMetaData hasData prune process clone finalize equals hashCode toString wait notify notifyAll evaluate doEvaluate assignOutput conditionValidator modelObjectValidator "
        +"Object Class StringBuilder StringBuffer Character Integer BigDecimal BigInteger Number Math System Enum Exception RuntimeException Throwable Error List Set Map Optional Arrays Collections Objects Collectors ArrayList HashMap HashSet ImmutableList ImmutableMap Lists Function Stream Collection Iterator Comparator LocalDate LocalTime LocalDateTime ZonedDateTime ZoneId Date DateTime MapperS MapperC MapperMaths ComparisonResult CardinalityOperator ConditionValidator ModelObjectValidator RosettaFunction RosettaModelObject RosettaModelObjectBuilder RosettaMetaData RosettaPath RosettaMeta RosettaDataType RosettaAttribute RosettaDataRule RuneDataType RuneAttribute RuneChoiceType BuilderProcessor Processor Validator ValidationResult ValidatorFactory ValidatorWithArg ExistenceChecker QualifyFunctionFactory QualifyResult ChoiceRuleValidationMethod Inject Injector ImplementedBy Override Deprecated SuppressWarnings InputValues OutputValue ContractInputs").split("\\s+")).map(s->s.toLowerCase(Locale.ROOT)).collect(java.util.stream.Collectors.toUnmodifiableSet());
    public ProvisionalRuneGenerator(JsonNode original,JsonNode derived,Map<String,Function> functions,List<String> order){
        this(original,derived,functions,order,"");
    }
    private ProvisionalRuneGenerator(JsonNode original,JsonNode derived,Map<String,Function> functions,List<String> order,String suffix){
        this.original=original;this.doc=derived;this.individual=!suffix.isEmpty();this.functions=functions;this.order=order;
        namespace="friel.provisional.c_"+compact(suffix.isEmpty()?original.path("packageId").asText():suffix)+".r_"+original.path("packageRevision").asInt();
        for(JsonNode b:derived.path("instruction").path("bindings"))bindings.put(b.path("destination").path("occurrenceId").asText()+"/"+b.path("destination").path("inputPortId").asText(),b);
        initializeNames();
    }
    /** Explicit function artifact: all formal inputs are supplied by its consumer; saved wiring is untouched. */
    public static Generated functionArtifact(JsonNode original,String occurrence,Function fn){
        return functionArtifact(original,occurrence,fn,ExportRecordProof.NONE);
    }
    static Generated functionArtifact(JsonNode original,String occurrence,Function fn,ExportRecordProof proof){
        uuid(occurrence);JsonNode selected=null;for(JsonNode c:original.path("instruction").path("stepOccurrences"))if(c.path("id").asText().equals(occurrence)){if(selected!=null)throw failure("IDENTITY-001","Duplicate component identity.");selected=c;}
        if(selected==null||!selected.path("function").equals(fn.reference))throw failure("REF-001","The selected function is no longer attached to this saved component.");
        ObjectNode derived=(ObjectNode)original.deepCopy(),composition=(ObjectNode)derived.path("composition"),instruction=(ObjectNode)derived.path("instruction");
        composition.put("name",selected.path("name").asText("Function"));ArrayNode inputs=composition.putArray("inputs"),bindings=instruction.putArray("bindings");
        instruction.put("name","Function execution");instruction.putArray("stepOccurrences").add(selected.deepCopy());
        for(JsonNode p:fn.definition.path("step").path("rune").path("inputs")){
            String id=UUID.nameUUIDFromBytes((occurrence+"/"+p.path("id").asText()).getBytes(StandardCharsets.UTF_8)).toString();
            ObjectNode input=inputs.addObject().put("id",id).put("instructionInputId",id).put("name",p.path("name").asText()).put("provisionalParameter",true);
            input.putObject("contractRef").put("inputId",p.path("id").asText()).set("function",fn.reference.deepCopy());
            ObjectNode binding=bindings.addObject().put("id",id);binding.putObject("destination").put("occurrenceId",occurrence).put("inputPortId",p.path("id").asText());binding.putObject("source").put("kind","input").put("inputId",id);
        }
        ObjectNode export=instruction.putArray("exports").addObject();export.putObject("source").put("kind","output").put("occurrenceId",occurrence).put("outputPortId",fn.definition.path("step").path("rune").path("output").path("id").asText()).putArray("fieldPath");
        var generator=new ProvisionalRuneGenerator(original,derived,Map.of(occurrence,fn),List.of(occurrence),UUID.nameUUIDFromBytes((original.path("packageId").asText()+"/function/"+occurrence).getBytes(StandardCharsets.UTF_8)).toString());
        generator.provenInternalPorts=proof.ports(occurrence);
        Generated g=generator.generate();
        g.manifest.put("artifactMode","function").put("occurrenceId",occurrence).put("functionName",selected.path("name").asText());g.manifest.set("selectedFunction",fn.reference.deepCopy());
        g.manifest.put("wiringScope","Individual function: inputs are consumer-supplied; saved whole-contract connections are not executed.");
        return g;
    }
    static String compact(String id){return uuid(id).replace("-","");}
    static String symbol(String prefix,String id){return prefix+compact(id);}
    static String type(Function fn,String id){return LocalTypes.BUILTINS.contains(id)?id:fn.namespace()+".T_"+compact(id);}
    private static String words(String label){return Normalizer.normalize(label,Normalizer.Form.NFKD).replaceAll("\\p{M}+","").replaceAll("[^A-Za-z0-9]+"," ").strip();}
    private static String capital(String value){return Character.toUpperCase(value.charAt(0))+value.substring(1);}
    static String base(String label,boolean upper,String fallback,Set<String> fixed){
        StringBuilder out=new StringBuilder();for(String word:words(label).split(" +")){if(word.isEmpty())continue;if(word.equals(word.toUpperCase(Locale.ROOT)))word=word.toLowerCase(Locale.ROOT);out.append(out.isEmpty()&&!upper?Character.toLowerCase(word.charAt(0))+word.substring(1):capital(word));}
        String value=out.isEmpty()?fallback:out.toString();if(!Character.isLetter(value.charAt(0)))value=fallback+capital(value);
        if(RESERVED.contains(value.toLowerCase(Locale.ROOT))||fixed.contains(value.toLowerCase(Locale.ROOT)))value=fallback+capital(value);
        return value.substring(0,Math.min(64,value.length()));
    }
    private void request(Map<String,String> scope,String key,String kind,String id,String owner,String label,String fallback){
        if(scope.putIfAbsent(key,label)!=null||symbolRows.containsKey(key))throw failure("EXPORT-NAME-001","Duplicate generated symbol identity.");
        fallbacks.put(key,fallback);symbolRows.put(key,object().put("kind","generatedSymbol").put("symbolKind",kind).put("declarationId",id).put("ownerId",owner).put("authoredName",label));
    }
    private void allocate(Map<String,String> scope,boolean upper,Set<String> reserved){
        Set<String> occupied=new HashSet<>();reserved.forEach(s->occupied.add(s.toLowerCase(Locale.ROOT)));Map<String,String> bases=new TreeMap<>();Map<String,Integer> counts=new HashMap<>();
        scope.forEach((key,label)->{String value=base(label,upper,fallbacks.get(key),occupied);bases.put(key,value);counts.merge(value.toLowerCase(Locale.ROOT),1,Integer::sum);});
        Set<String> suffix=new HashSet<>();for(var e:bases.entrySet())if(counts.get(e.getValue().toLowerCase(Locale.ROOT))>1||words(scope.get(e.getKey())).isEmpty()||occupied.contains(e.getValue().toLowerCase(Locale.ROOT)))suffix.add(e.getKey());else occupied.add(e.getValue().toLowerCase(Locale.ROOT));
        for(var e:bases.entrySet()){String key=e.getKey(),value=e.getValue();if(suffix.contains(key)){String hash=NativeRuneExecution.hash(key.getBytes(StandardCharsets.UTF_8));int length=8;while(occupied.contains((value+"_"+hash.substring(0,length)).toLowerCase(Locale.ROOT))){if(length==64)throw failure("EXPORT-NAME-001","Generated symbol collision exceeds its deterministic bound.");length=Math.min(64,length+4);}value+="_"+hash.substring(0,length);occupied.add(value.toLowerCase(Locale.ROOT));}names.put(key,value);symbolRows.get(key).put("symbol",value);}
    }
    private String name(String kind,String id){String value=names.get(kind+"/"+id);if(value==null)throw failure("EXPORT-NAME-001","The generated symbol is unavailable.");return value;}
    private void initializeNames(){
        Map<String,String> global=new LinkedHashMap<>(),wiring=new LinkedHashMap<>();Map<String,Map<String,String>> helperScopes=new LinkedHashMap<>();String composition=doc.path("composition").path("id").asText(),instruction=doc.path("instruction").path("id").asText();
        request(global,"contract/"+composition,"contract",composition,composition,doc.path("composition").path("name").asText(),"Contract");
        request(global,"instruction/"+instruction,"instruction",instruction,composition,doc.path("instruction").path("name").asText(),"Instruction");
        for(JsonNode input:doc.path("composition").path("inputs")){String label=input.path("name").asText();if(label.isBlank()){Function fn=inputFunction(input);label=inputPort(fn,input.path("contractRef").path("inputId").asText()).path("name").asText();}request(wiring,"parameter/"+input.path("instructionInputId").asText(),"parameter",input.path("id").asText(),instruction,label,"input");}
        for(String occurrence:order){String label=componentName(occurrence);Function fn=functions.get(occurrence);request(wiring,"step/"+occurrence,"step",occurrence,instruction,label,"step");request(wiring,"check/"+occurrence,"validationAlias",occurrence,instruction,label+" validated","step");
            request(global,"forward/"+occurrence,"forwardingFunction",occurrence,instruction,"Run "+label,"RunFunction");
            request(global,"inputCheck/"+occurrence,"inputCheckType",occurrence,instruction,label+" input check","InputCheck");request(global,"outputCheck/"+occurrence,"outputCheckType",occurrence,instruction,label+" output check","OutputCheck");request(global,"validateInputs/"+occurrence,"inputValidationFunction",occurrence,instruction,"Validate "+label+" inputs","ValidateInputs");request(global,"validateStep/"+occurrence,"stepValidationFunction",occurrence,instruction,"Validate "+label+" step","ValidateStep");
            Map<String,String> ports=new LinkedHashMap<>(),fields=new LinkedHashMap<>();for(JsonNode p:fn.definition.path("step").path("rune").path("inputs")){String id=p.path("id").asText();request(ports,"helperInput/"+occurrence+"/"+id,"helperInput",id,occurrence,p.path("name").asText(),"input");if(fn.profile==0)request(fields,"inputField/"+occurrence+"/"+id,"inputCarrierField",id,occurrence,p.path("name").asText(),"input");}helperScopes.put(occurrence,ports);allocate(fields,false,Set.of());
            if(fn.profile==0){if(!fn.definition.path("step").path("rune").path("inputs").isEmpty())request(global,"inputCarrier/"+occurrence,"inputCarrierType",occurrence,instruction,label+" input values","InputValues");request(global,"outputCarrier/"+occurrence,"outputCarrierType",occurrence,instruction,label+" output value","OutputValue");JsonNode output=fn.definition.path("step").path("rune").path("output");Map<String,String> field=new LinkedHashMap<>();request(field,"outputField/"+occurrence,"outputCarrierField",output.path("id").asText(),occurrence,output.path("name").asText(),"value");allocate(field,false,Set.of());}
        }
        allocate(global,true,Set.of("ContractInputs"));Set<String> callableFields=new HashSet<>(Set.of("result","AllComponentsValidated"));
        for(var e:symbolRows.entrySet())if(Set.of("contract","instruction","inputValidationFunction","stepValidationFunction","forwardingFunction").contains(e.getValue().path("symbolKind").asText()))callableFields.add(names.get(e.getKey()));
        for(Function fn:functions.values())callableFields.add("f_"+compact(fn.reference.path("functionId").asText()));
        allocate(wiring,false,callableFields);helperScopes.values().forEach(ports->allocate(ports,false,callableFields));
    }
    public static boolean safeClosure(String type,JsonNode locals){return safeClosure(type,locals,new HashSet<>());}
    private static boolean safeClosure(String type,JsonNode locals,Set<String> path){
        if(LocalTypes.BUILTINS.contains(type))return true;
        if(!path.add(type))return false;JsonNode d=LocalTypes.declaration(locals,type);if(d==null)return false;
        boolean safe;
        switch(d.path("kind").asText()){
            case "enum"->safe=true;
            case "typeAlias"->safe=safeClosure(d.path("type").asText(),locals,path);
            case "choice"->{safe=!d.path("alternatives").isEmpty();for(JsonNode alt:d.path("alternatives"))safe&=safeClosure(alt.path("type").asText(),locals,new HashSet<>(path));}
            case "record"->{safe=false;boolean nested=true;for(JsonNode field:d.path("fields")){boolean child=safeClosure(field.path("type").asText(),locals,new HashSet<>(path));nested&=child;if(field.path("min").asInt()>0&&child)safe=true;}safe&=nested;}
            default->safe=false;
        }return safe;
    }
    public static String declaration(Function fn,JsonNode port){
        return declaration(fn, port, true);
    }
    static String domainDeclaration(Function fn, JsonNode port) {
        return declaration(fn, port, false);
    }
    private static String declaration(Function fn, JsonNode port, boolean runtimeLimits) {
        StringJoiner args=new StringJoiner(", ");TreeMap<String,String> values=new TreeMap<>();JsonNode constraints=port.path("constraints");
        constraints.fields().forEachRemaining(e->{try{values.put(e.getKey(),e.getKey().equals("pattern")?JSON.writeValueAsString(e.getValue().asText()):new BigDecimal(e.getValue().asText()).toPlainString());}catch(Exception ex){throw failure("TYPE-001","Unsupported native constraint.");}});
        if(runtimeLimits&&port.path("type").asText().equals("int")){values.putIfAbsent("digits","9");values.putIfAbsent("min","-999999999");values.putIfAbsent("max","999999999");}
        values.forEach((key,value)->args.add(key+": "+value));
        return type(fn,port.path("type").asText())+(values.isEmpty()?"":"("+args+")")+" ("+port.path("min").asInt()+".."+port.path("max").asText()+")";
    }
    private Function inputFunction(JsonNode input){return functions.values().stream().filter(f->f.reference().equals(input.path("contractRef").path("function"))).findFirst().orElseThrow(()->failure("REF-001","A public input's exact owner is unavailable."));}
    private JsonNode inputPort(Function fn,String id){for(JsonNode p:fn.definition.path("step").path("rune").path("inputs"))if(p.path("id").asText().equals(id))return p;throw failure("REF-001","An input was removed.");}
    private void parameters(){
        for(JsonNode input:doc.path("composition").path("inputs")){
            Function fn=inputFunction(input);JsonNode port=inputPort(fn,input.path("contractRef").path("inputId").asText());checkClosure(fn,port);String id=input.path("id").asText(),instructionId=input.path("instructionInputId").asText();
            parameterSymbols.put(instructionId,name("parameter",instructionId));parameters.put(instructionId,NativeConnectionValues.contract(fn.definition,port));
            ObjectNode row=sources.addObject().put("parameter",parameterSymbols.get(instructionId)).put("compositionInputId",id).put("instructionInputId",instructionId).put("name",input.path("name").asText(port.path("name").asText())).put("sourceStatus","unresolved").put("cdmMappingStatus","not mapped").put("typeOwner",fn.definition.path("step").path("id").asText()).put("type",port.path("type").asText());row.set("contractOwner",fn.reference.deepCopy());row.set("contract",port.deepCopy());row.putNull("cdmSymbol").putNull("cdmPath").putNull("businessMeaning").putNull("units").putNull("sourceContext");
            boolean synthetic=input.path("provisionalParameter").asBoolean();row.put("exportOnly",synthetic);ArrayNode consumers=row.putArray("consumers");
            for(JsonNode binding:doc.path("instruction").path("bindings"))if(binding.path("source").path("kind").asText().equals("input")&&binding.path("source").path("inputId").asText().equals(instructionId))consumers.add(binding.path("destination").deepCopy());
        }
    }
    private String parametersDeclaration(){StringBuilder out=new StringBuilder();for(var e:parameters.entrySet()){JsonNode input=null;for(JsonNode i:doc.path("composition").path("inputs"))if(i.path("instructionInputId").asText().equals(e.getKey()))input=i;Function fn=inputFunction(input);out.append("        ").append(parameterSymbols.get(e.getKey())).append(" ").append(declaration(fn,e.getValue().port())).append(" <\"External source unresolved\">\n");}return out.toString();}
    private String allArguments(){return String.join(", ",parameterSymbols.values());}
    private String sourceExpression(JsonNode source){
        return switch(source.path("kind").asText()){
            case "input"->{String p=parameterSymbols.get(source.path("inputId").asText());if(p==null)throw failure("REF-001","The public input is unavailable.");yield p;}
            case "absent"->"empty";
            case "output"->{StringBuilder out=new StringBuilder(name("step",source.path("occurrenceId").asText()));for(JsonNode field:source.path("fieldPath"))out.append(" -> ").append(symbol("v_",field.asText()));yield "("+out+")";}
            default->throw failure("REF-001","Unsupported source.");
        };
    }
    private String arguments(String occurrence){List<String> args=new ArrayList<>();for(JsonNode p:functions.get(occurrence).definition.path("step").path("rune").path("inputs")){JsonNode binding=bindings.get(occurrence+"/"+p.path("id").asText());if(binding==null)throw failure("REF-001","Missing derived parameter.");args.add(sourceExpression(binding.path("source")));}return String.join(", ",args);}
    private String fnName(Function fn){return fn.namespace()+".F_"+compact(fn.definition.path("step").path("id").asText());}
    private String rawCall(String occurrence){return name("forward",occurrence)+"("+arguments(occurrence)+")";}
    private void helpers(String occurrence){
        Function fn=functions.get(occurrence);JsonNode rune=fn.definition.path("step").path("rune"),ports=rune.path("inputs"),output=rune.path("output");
        String inputCarrier=fn.profile==0?(ports.isEmpty()?"":name("inputCarrier",occurrence)):fn.namespace+".InputValues",outputCarrier=fn.profile==0?name("outputCarrier",occurrence):fn.namespace+".OutputValue";
        String inputCheck=name("inputCheck",occurrence),outputCheck=name("outputCheck",occurrence),validateInputs=name("validateInputs",occurrence),validateStep=name("validateStep",occurrence);
        String outputField=fn.profile==0?name("outputField",occurrence):symbol("v_",output.path("id").asText());
        if(fn.profile==0){if(!ports.isEmpty()){code.append("type ").append(inputCarrier).append(":\n");for(JsonNode p:ports)code.append("    ").append(name("inputField",occurrence+"/"+p.path("id").asText())).append(" ").append(declaration(fn,p)).append("\n");}code.append("\ntype ").append(outputCarrier).append(":\n    ").append(outputField).append(" ").append(declaration(fn,output)).append("\n\n");}
        boolean required=false;for(JsonNode p:ports)required|=p.path("min").asInt()>0;
        code.append("type ").append(inputCheck).append(":\n    checked boolean (1..1)\n");if(!ports.isEmpty())code.append("    values ").append(inputCarrier).append(" (").append(required?1:0).append("..1)\n");
        code.append("\ntype ").append(outputCheck).append(":\n    checked boolean (1..1)\n    values ").append(outputCarrier).append(" (").append(output.path("min").asInt()>0?1:0).append("..1)\n\n");
        StringBuilder signature=new StringBuilder(),arguments=new StringBuilder(),fields=new StringBuilder();
        for(JsonNode p:ports){String id=p.path("id").asText(),input=name("helperInput",occurrence+"/"+id),field=fn.profile==0?name("inputField",occurrence+"/"+id):symbol("v_",id);signature.append("        ").append(input).append(" ").append(declaration(fn,p)).append("\n");if(!arguments.isEmpty()){arguments.append(", ");fields.append(", ");}arguments.append(input);fields.append(field).append(": ").append(input);}
        code.append("func ").append(validateInputs).append(":\n");if(!ports.isEmpty())code.append("    inputs:\n").append(signature);code.append("    output:\n        result ").append(inputCheck).append(" (1..1)\n    set result:\n        ").append(inputCheck).append(" { checked: True");if(!ports.isEmpty())code.append(", values: ").append(inputCarrier).append(" { ").append(fields).append(" }");code.append(" }\n\n");
        code.append("func ").append(validateStep).append(":\n");if(!ports.isEmpty())code.append("    inputs:\n").append(signature);code.append("    output:\n        result ").append(outputCheck).append(" (1..1)\n    condition InputsValidated:\n        ").append(validateInputs).append("(").append(arguments).append(") exists\n    set result:\n        ").append(outputCheck).append(" { checked: True, values: ").append(outputCarrier).append(" { ").append(outputField).append(": ").append(fnName(fn)).append("(").append(arguments).append(") } }\n\n");
    }
    private void forwarding(String occurrence){
        Function fn=functions.get(occurrence);JsonNode rune=fn.definition.path("step").path("rune");
        code.append("func ").append(name("forward",occurrence)).append(":\n");
        if(!rune.path("inputs").isEmpty()){code.append("    inputs:\n");for(JsonNode p:rune.path("inputs"))code.append("        ").append(name("helperInput",occurrence+"/"+p.path("id").asText())).append(" ").append(declaration(fn,p)).append("\n");}
        StringJoiner args=new StringJoiner(", ");for(JsonNode p:rune.path("inputs"))args.add(name("helperInput",occurrence+"/"+p.path("id").asText()));
        code.append("    output:\n        result ").append(declaration(fn,rune.path("output"))).append("\n    set result:\n        ").append(fnName(fn)).append("(").append(args).append(")\n\n");
    }
    private void boundExpansion(){Map<String,Long> cost=new HashMap<>();long total=2;for(String occurrence:order){long dependencies=0;for(JsonNode p:functions.get(occurrence).definition.path("step").path("rune").path("inputs")){JsonNode s=bindings.get(occurrence+"/"+p.path("id").asText()).path("source");if(s.path("kind").asText().equals("output"))dependencies+=cost.getOrDefault(s.path("occurrenceId").asText(),8193L);}long raw=2+dependencies;cost.put(occurrence,raw);total+=3+2*dependencies;if(raw>8192||total>8192)throw failure("LIMIT-001","This graph exceeds the certified Rune call-expansion budget. The saved contract remains unchanged.");}JsonNode source=doc.path("instruction").path("exports").get(0).path("source");total+=cost.get(source.path("occurrenceId").asText());if(total>8192)throw failure("LIMIT-001","This graph exceeds the certified Rune call-expansion budget.");}
    public Generated generate(){
        parameters();boundExpansion();SortedMap<String,String> files=new TreeMap<>();code.append("namespace ").append(namespace).append("\nversion \"1\"\n\n");
        if(!parameters.isEmpty()){code.append("type ContractInputs:\n");for(var e:parameters.entrySet()){JsonNode input=null;for(JsonNode i:doc.path("composition").path("inputs"))if(i.path("instructionInputId").asText().equals(e.getKey()))input=i;code.append("    ").append(parameterSymbols.get(e.getKey())).append(" ").append(declaration(inputFunction(input),e.getValue().port())).append("\n");}code.append("\n");}
        int helperStart=code.length();
        for(Function fn:functions.values()){String file="rune/functions/"+compact(fn.reference.path("functionId").asText())+"/r_"+fn.reference.path("revision").asInt()+"/function.rosetta";files.put(file,fn.source);}
        for(String occurrence:order){Function fn=functions.get(occurrence);JsonNode rune=fn.definition.path("step").path("rune");for(JsonNode p:rune.path("inputs"))checkClosure(fn,p);checkClosure(fn,rune.path("output"));helpers(occurrence);forwarding(occurrence);String file="rune/functions/"+compact(fn.reference.path("functionId").asText())+"/r_"+fn.reference.path("revision").asInt()+"/function.rosetta";ObjectNode row=map.addObject().put("occurrenceId",occurrence).put("name",componentName(occurrence)).put("functionFile",file).put("forwardingFunction",name("forward",occurrence)).put("qualifiedOriginal",fnName(fn)).put("rawAlias",name("step",occurrence)).put("validationAlias",name("check",occurrence)).put("inputValidationFunction",name("validateInputs",occurrence)).put("stepValidationFunction",name("validateStep",occurrence));row.set("nativeExpressionSourceMap",fn.sourceMap.deepCopy());}
        JsonNode resultSource=doc.path("instruction").path("exports").get(0).path("source");Function producer=functions.get(resultSource.path("occurrenceId").asText());NativeConnectionValues.Contract result=NativeConnectionValues.field(NativeConnectionValues.contract(producer.definition,producer.definition.path("step").path("rune").path("output")),resultSource.path("fieldPath"));
        String instruction=name("instruction",doc.path("instruction").path("id").asText()),entry=name("contract",doc.path("composition").path("id").asText());
        code.append("func ").append(instruction).append(":\n");if(!parameters.isEmpty())code.append("    inputs:\n").append(parametersDeclaration());code.append("    output:\n        result ").append(declaration(producer,result.port())).append("\n");
        for(String occurrence:order){code.append("    alias ").append(name("step",occurrence)).append(":\n        ").append(rawCall(occurrence)).append("\n");code.append("    alias ").append(name("check",occurrence)).append(":\n        ").append(name("validateStep",occurrence)).append("(").append(arguments(occurrence)).append(")\n");}
        code.append("    condition AllComponentsValidated:\n        [");StringJoiner checks=new StringJoiner(", ");for(String occurrence:order)checks.add("("+name("check",occurrence)+" exists)");code.append(checks).append("] all = True\n    set result:\n        ").append(sourceExpression(resultSource)).append("\n\n");
        code.append("func ").append(entry).append(":\n");if(!parameters.isEmpty())code.append("    inputs:\n").append(parametersDeclaration());code.append("    output:\n        result ").append(declaration(producer,result.port())).append("\n    set result:\n        ").append(instruction).append("(").append(allArguments()).append(")\n");
        int instructionStart=code.indexOf("func "+instruction+":"),contractStart=code.indexOf("func "+entry+":");String wrapper=code.substring(0,helperStart)+code.substring(contractStart)+"\n"+code.substring(instructionStart,contractStart)+code.substring(helperStart,instructionStart);
        if(wrapper.length()>1_048_576)throw failure("LIMIT-001","The generated wrapper exceeds its bounded source limit.");files.put("rune/contract.rosetta",wrapper);
        for(JsonNode item:map){ObjectNode row=(ObjectNode)item;row.put("generatedFile","rune/contract.rosetta");int offset=wrapper.indexOf("alias "+row.path("rawAlias").asText()+":");row.put("generatedStartOffset",offset).put("generatedStartLine",1+(int)wrapper.substring(0,Math.max(0,offset)).chars().filter(c->c=='\n').count());}
        ObjectNode manifest=object().put("schemaVersion","friel-provisional-rune-export/1").put("artifactMode","contract").put("generator",VERSION).put("namespace",namespace).put("entryPoint",entry).put("entryClass",namespace+".functions."+entry).put("instruction",instruction).put("cdmBindingStatus","not bound").put("contractApprovalStatus","not recorded").put("runtimeRequirement","Validate public input contracts before invocation; require fail-closed recursive native ModelObjectValidator and ConditionValidator. No runtime adapter is included.");manifest.set("composition",original.deepCopy());manifest.set("exportBindings",doc.path("instruction").path("bindings").deepCopy());manifest.set("occurrences",map.deepCopy());manifest.set("externalInputs",sources.deepCopy());manifest.set("dependencies",dependencies());manifest.put("callExpansionLimit",8192).put("componentLimit",200).put("nativeInvocationPerformed",false);manifest.set("publicOutput",result.port());
        ArrayNode symbols=JSON.createArrayNode();symbolRows.values().forEach(row->symbols.add(row.deepCopy()));manifest.set("symbolMappings",symbols);manifest.put("namingPolicy","authored-labels/1; deterministic scoped ASCII camel case, reserved-name protection and stable collision suffixes");
        manifest.put("publicInputClass",parameters.isEmpty()?"":namespace+".ContractInputs");ArrayNode sourceMap=map.deepCopy();
        manifest.put("nativeTransportRequirement","Retain each selected pinned profile's typed codec/admission and resource policies at every input, output and intermediate boundary, including numeric precision/scale, list, nesting and value-node limits. Equivalence is within that admitted bounded domain; native model validators alone do not implement codec/resource policies.");
        for(JsonNode input:sources){ObjectNode row=sourceMap.addObject().put("kind","parameter").put("symbol",input.path("parameter").asText()).put("compositionInputId",input.path("compositionInputId").asText()).put("generatedFile","rune/contract.rosetta");row.set("consumers",input.path("consumers").deepCopy());String marker="\n    "+input.path("parameter").asText()+" ";int offset=wrapper.indexOf(marker);if(offset<0)throw failure("EXPORT-NAME-001","The public input declaration location is unavailable.");offset+=5;row.put("generatedStartOffset",offset).put("generatedStartLine",1+(int)wrapper.substring(0,Math.max(0,offset)).chars().filter(c->c=='\n').count());}
        for(JsonNode binding:doc.path("instruction").path("bindings")){ObjectNode row=sourceMap.addObject().put("kind","binding").put("bindingId",binding.path("id").asText());row.set("destination",binding.path("destination").deepCopy());row.set("source",binding.path("source").deepCopy());}
        sourceMap.addAll(symbols.deepCopy());
        return ProvisionalRuneCore.project(new Generated(files,manifest,sources,sourceMap),doc,functions,order,individual);
    }
    private void checkClosure(Function fn,JsonNode p){if(!java.util.Set.of("native-connected/7","native-connected/9").contains(fn.reference().path("featureProfile").asText())&&!provenInternalPorts.contains(p.path("id").asText())&&!safeClosure(p.path("type").asText(),fn.definition.path("step").path("rune").path("localTypes")))throw failure("EXPORT-TYPE-001","Rune export cannot yet preserve this boundary type's potentially empty structured values. The existing function and approval remain valid; source generation is unavailable for this contract shape.");}
    private ArrayNode dependencies(){ArrayNode out=JSON.createArrayNode();Set<String> seen=new HashSet<>();for(Function fn:functions.values()){if(!seen.add(fn.reference.toString()))continue;ObjectNode row=out.addObject();row.set("function",fn.reference.deepCopy());row.set("approval",fn.approval.deepCopy());row.set("definition",fn.definition.deepCopy());row.put("sourceHash",NativeRuneExecution.hash(fn.source.getBytes(java.nio.charset.StandardCharsets.UTF_8)));}return out;}
    private String componentName(String occurrence){for(JsonNode c:original.path("instruction").path("stepOccurrences"))if(c.path("id").asText().equals(occurrence))return c.path("name").asText();return occurrence;}
}
