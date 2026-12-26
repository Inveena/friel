package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.NativeRuneExecution;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Versioned export-only alpha projection; the legacy native and business emitters stay unchanged. */
final class BusinessRuneNames {
    static final String POLICY="readable-business-symbols/2";
    private record Edit(int start,int end,String value){}
    private final Map<String,String> names=new LinkedHashMap<>(),scopes=new HashMap<>();
    private final Map<String,Set<String>> occupied=new HashMap<>();
    private final Map<String,String> typeNames=new HashMap<>();
    private final Set<String> validatorClasses=new HashSet<>();
    private String allocate(String label,boolean upper,String fallback,String scope){
        Set<String> used=occupied.computeIfAbsent(scope,k->new HashSet<>());
        String base=ProvisionalRuneGenerator.base(label,upper,fallback,Set.of()),name=base;int ordinal=2;
        while(used.contains(name.toLowerCase(Locale.ROOT))){String tail=Integer.toString(ordinal++);name=base.substring(0,Math.min(base.length(),64-tail.length()))+tail;}
        used.add(name.toLowerCase(Locale.ROOT));return name;
    }
    private void bind(String original,String target,String scope){
        if(original.isEmpty()||names.putIfAbsent(original,target)!=null)throw failure("EXPORT-NAME-002","The saved export symbol bindings are ambiguous.");
        scopes.put(original,scope);
    }
    private static boolean generic(String label){return Set.of("","frameworkrecord","frameworkchoice","frameworkenum","frameworkalias","record","choice","enum","type","localtype").contains(label.replaceAll("[^A-Za-z0-9]","").toLowerCase(Locale.ROOT));}
    private static void role(JsonNode port,String label,JsonNode locals,Map<String,String> roles){
        String id=port.path("type").asText();JsonNode type=null;for(JsonNode t:locals)if(t.path("id").asText().equals(id))type=t;
        if(type!=null)roles.putIfAbsent(id,label);
    }
    static String boundaryDeclarations(String source, JsonNode locals, String rootType, String rootName,
                                       Set<String> namespaceNames, ArrayNode mappings) {
        BusinessRuneNames naming = new BusinessRuneNames();
        naming.occupied.put("namespace", namespaceNames);
        Map<String,String> roles = new LinkedHashMap<>();
        roles.put(rootType, rootName);
        nestedRoles(locals, roles);
        for (JsonNode type : locals) {
            String id = type.path("id").asText();
            String label = type.path("name").asText();
            if (generic(label)) {
                label = roles.getOrDefault(id, "Input type");
                if (type.path("kind").asText().equals("record") && namespaceNames.contains(
                        ProvisionalRuneGenerator.base(label, true, "InputRecord", Set.of()).toLowerCase(Locale.ROOT)))
                    label += " Record";
            }
            naming.boundarySymbol(mappings, "localType", "T_", type, label, true, "InputType", "namespace");
            String fieldScope = "field:" + id;
            naming.occupied.put(fieldScope, new HashSet<>(Set.of("frielpresent")));
            for (JsonNode field : type.path("fields"))
                naming.boundarySymbol(mappings, "field", "v_", field, field.path("name").asText(), false, "field", fieldScope);
            for (JsonNode member : type.path("members"))
                naming.boundarySymbol(mappings, "enumMember", "M_", member, member.path("name").asText(), true, "Member", "enum:" + id);
        }
        return apply(source, naming.tokenEdits(source, 0, false));
    }

    private void boundarySymbol(ArrayNode mappings, String kind, String prefix, JsonNode value, String label,
                                boolean upper, String fallback, String scope) {
        String id = uuid(value.path("id").asText());
        String original = ProvisionalRuneGenerator.symbol(prefix, id);
        String target = allocate(label, upper, fallback, scope);
        bind(original, target, scope);
        mappings.addObject().put("symbolKind", kind).put("declarationId", id)
            .put("originalSymbol", original).put("symbol", target);
    }

    private static void nestedRoles(JsonNode locals, Map<String,String> roles) {
        // Root roles take precedence over nested field paths, independently of declaration order.
        for (int depth = 0; depth < 17; depth++) {
            int before = roles.size();
            for (JsonNode type : locals) {
                String label = roles.get(type.path("id").asText());
                if (label == null) continue;
                for (JsonNode field : type.path("fields"))
                    role(field, label + " " + field.path("name").asText(), locals, roles);
                if (type.path("kind").asText().equals("typeAlias")) role(type, label + " value", locals, roles);
                for (JsonNode alternative : type.path("alternatives")) role(alternative, label + " option", locals, roles);
            }
            if (roles.size() == before) break;
        }
    }
    static ObjectNode generate(JsonNode definition,JsonNode selected,ProvisionalRuneGenerator.Function fn){
        return generate(definition,selected,fn,ExportRecordProof.NONE);
    }
    static ObjectNode generate(JsonNode definition,JsonNode selected,ProvisionalRuneGenerator.Function fn,ExportRecordProof proof){
        return new BusinessRuneNames().project(BusinessRuneSource.generate(definition,selected,fn,proof),fn);
    }
    static final String DOMAIN_POLICY="contract-specification/1";
    static ObjectNode generateDomain(JsonNode definition,JsonNode selected,ProvisionalRuneGenerator.Function fn){
        return new BusinessRuneNames().project(BusinessRuneSource.generate(definition,selected,fn,ExportRecordProof.NONE,true),fn);
    }
    private ObjectNode project(ObjectNode answer,ProvisionalRuneGenerator.Function fn){
        boolean domain=answer.path("domainSource").asBoolean();
        String policy=domain?DOMAIN_POLICY:POLICY;
        if(domain)occupied.put("namespace",new HashSet<>(Set.of("wholevalueasnumber","roundquotienthalfupv1")));
        JsonNode rule=fn.definition().path("step").path("rune"),locals=rule.path("localTypes");
        Map<String,String> roles=new LinkedHashMap<>(),owners=new HashMap<>();
        role(rule.path("output"),rule.path("output").path("name").asText(),locals,roles);
        for(JsonNode p:rule.path("inputs"))role(p,p.path("name").asText(),locals,roles);
        nestedRoles(locals, roles);

        for(JsonNode t:locals)for(String kind:List.of("fields","members","conditions"))for(JsonNode p:t.path(kind))owners.put(p.path("id").asText(),t.path("id").asText());
        // Legacy core tokens are globally distinct and already bound to IDs. Grouped-input access
        // is finished before this pass. Never rescan shortened replacement names as source tokens.
        ArrayNode mappings=(ArrayNode)answer.path("symbolMappings");
        String entry=answer.path("entryPoint").asText();
        Map<String,Integer> order=new HashMap<>();int ordinal=0;order.put(fn.definition().path("step").path("id").asText(),ordinal++);
        for(JsonNode t:locals){order.put(t.path("id").asText(),ordinal++);for(String group:List.of("fields","members","conditions"))for(JsonNode field:t.path(group))order.put(field.path("id").asText(),ordinal++);}
        for(String group:List.of("inputs","aliases","conditions","postconditions"))for(JsonNode value:rule.path(group))order.put(value.path("id").asText(),ordinal++);
        List<JsonNode> core=new ArrayList<>();for(JsonNode row:mappings)if(row.path("kind").asText().equals("coreSymbol"))core.add(row);
        List<String> roleOrder=new ArrayList<>(roles.keySet());
        core.sort(Comparator.comparingInt((JsonNode row)->row.path("symbolKind").asText().equals("function")?0:row.path("symbolKind").asText().equals("localType")?(generic(row.path("authoredName").asText())?2:1):3)
            .thenComparingInt(row->row.path("symbolKind").asText().equals("localType")&&generic(row.path("authoredName").asText())&&roleOrder.contains(row.path("declarationId").asText())?roleOrder.indexOf(row.path("declarationId").asText()):order.getOrDefault(row.path("declarationId").asText(),Integer.MAX_VALUE))
            .thenComparingInt(row->order.getOrDefault(row.path("declarationId").asText(),Integer.MAX_VALUE)).thenComparing(row->row.path("originalSymbol").asText()));
        for(JsonNode row:core){
            String kind=row.path("symbolKind").asText(),id=row.path("declarationId").asText(),label=row.path("authoredName").asText();
            String scope=switch(kind){case "field","enumMember","typeCondition"->kind+":"+owners.getOrDefault(id,"missing");case "input"->domain?"function":"inputs";case "function","localType"->"namespace";default->"function";};
            if(scope.endsWith(":missing"))throw failure("EXPORT-NAME-002","A saved field owner is unavailable.");
            boolean upper=Set.of("function","localType","enumMember","conditions","postconditions","typeCondition").contains(kind);
            String fallback=switch(kind){case "function"->"Calculation";case "localType"->"LocalType";case "field"->"field";case "input"->"input";case "enumMember"->"Member";case "collectionItem"->"element";case "alias"->"value";default->"Rule";};
            if(kind.equals("localType")&&generic(label))label=roles.getOrDefault(id,"Local type");
            String target=allocate(label,upper,fallback,scope);
            if(kind.equals("typeCondition")){String owner=typeNames.get(owners.get(id));if(owner==null)throw failure("EXPORT-NAME-002","A condition's saved type binding is unavailable.");
                while(!validatorClasses.add((owner+target).toLowerCase(Locale.ROOT)))target=allocate(label,upper,fallback,scope);
            }
            if(kind.equals("localType"))typeNames.put(id,target);
            bind(row.path("symbol").asText(),target,scope);
        }
        String newEntry=names.get(entry);if(newEntry==null)throw failure("EXPORT-NAME-002","The saved entry binding is unavailable.");
        String inputType=answer.path("inputType").asText(),parameter=answer.path("inputParameter").asText(),output=answer.path("outputName").asText();
        if(!inputType.isEmpty())bind(inputType,allocate(newEntry+" Inputs",true,"FunctionInputs","namespace"),"namespace");
        if(!parameter.isEmpty())bind(parameter,allocate("supplied values",false,"suppliedValues","function"),"function");
        bind(output,allocate(rule.path("output").path("name").asText(),false,"outputValue","function"),"function");
        String source=answer.path("source").asText();
        int header=source.indexOf("\n\n");if(header<0)throw failure("EXPORT-NAME-002","The saved source header is unavailable.");
        List<Edit> edits=tokenEdits(source,header+2,domain);
        if(domain) simplifyGrouping(rule,answer.path("sourceMap"),source,edits);
        String projected=apply(source,edits);
        for(JsonNode row:mappings)if(row.path("kind").asText().equals("coreSymbol")){ObjectNode r=(ObjectNode)row;String token=r.path("symbol").asText();r.put("symbol",names.get(token)).put("scope",scopes.get(token)).put("namingPolicy",policy);}
        for(JsonNode f:answer.path("inputFields")){ObjectNode r=(ObjectNode)f;r.put("field",names.get(f.path("field").asText()));r.put("declaration",declaration(f.path("declaration").asText()));}
        for(JsonNode row:answer.path("sourceMap")){ObjectNode r=(ObjectNode)row;
            if(row.path("kind").asText().equals("coreExpression")){int start=shift(row.path("generatedStartOffset").asInt(),edits),end=shift(row.path("generatedEndOffset").asInt(),edits);r.put("generatedStartOffset",start).put("generatedEndOffset",end).put("generatedStartLine",1+(int)projected.substring(0,start).chars().filter(c->c=='\n').count());}
            else if(row.path("kind").asText().equals("businessInput")){r.put("field",names.get(row.path("field").asText())).put("inputType",names.get(inputType));}
            else if(row.path("kind").asText().equals("businessOutput"))r.put("name",names.get(output));
        }
        answer.put("source",projected).put("sourceSha256",NativeRuneExecution.hash(projected.getBytes(StandardCharsets.UTF_8))).put("namingPolicy",policy)
            .put("entryPoint",newEntry).put("entryClass",answer.path("namespace").asText()+".functions."+newEntry).put("inputType",inputType.isEmpty()?"":names.get(inputType)).put("inputParameter",parameter.isEmpty()?"":names.get(parameter)).put("outputName",names.get(output)).put("outputDeclaration",declaration(answer.path("outputDeclaration").asText()));
        return answer;
    }
    // Only the coordinator we have just constructed is eligible. Resolve imports
    // from the emitted declarations, never from fragments of user descriptions.
    static String importReferences(String source, Collection<ObjectNode> functions) {
        Set<String> declared = new HashSet<>();
        for (JsonNode fn : functions) {
            declared.add(fn.path("namespace").asText()+"."+fn.path("entryPoint").asText());
            for (JsonNode row : fn.path("symbolMappings"))
                if ("localType".equals(row.path("symbolKind").asText()))
                    declared.add(BusinessRuneSource.typeNamespace(fn)+"."+row.path("symbol").asText());
        }
        int body = source.indexOf("\n\n")+2;
        if (body < 2 || declared.isEmpty()) return source;
        var references = new ArrayList<Edit>();
        Map<String,Set<String>> targets = new TreeMap<>();
        Set<String> local = new HashSet<>();
        for (int i=body;i<source.length();) {
            char ch=source.charAt(i);
            if (ch=='"') {
                i++;
                while (i<source.length()) {
                    char next=source.charAt(i++);
                    if (next=='\\') i++;
                    else if (next=='"') break;
                }
            } else if (source.startsWith("//",i)) {
                int next=source.indexOf('\n',i+2);
                i=next<0?source.length():next+1;
            } else if (source.startsWith("/*",i)) {
                int next=source.indexOf("*/",i+2);
                if (next<0) return source;
                i=next+2;
            } else if (Character.isJavaIdentifierStart(ch)) {
                int start=i++;
                while (i<source.length() && (Character.isJavaIdentifierPart(source.charAt(i))
                        || source.charAt(i)=='.' && i+1<source.length() && Character.isJavaIdentifierStart(source.charAt(i+1)))) i++;
                String token=source.substring(start,i);
                if (!declared.contains(token)) { local.add(token); continue; }
                String symbol=token.substring(token.lastIndexOf('.')+1);
                targets.computeIfAbsent(symbol,k->new TreeSet<>()).add(token);
                references.add(new Edit(start,i,symbol));
            } else i++;
        }
        // Preserve qualification for real collisions, including coordinator declarations.
        targets.entrySet().removeIf(e->local.contains(e.getKey()) || e.getValue().size()!=1);
        if (targets.isEmpty()) return source;
        var imports=new StringBuilder();
        targets.values().stream().flatMap(Set::stream).sorted().forEach(n->imports.append("import ").append(n).append('\n'));
        var edits=new ArrayList<Edit>();
        edits.add(new Edit(body,body,imports.append('\n').toString()));
        for (Edit ref : references) if (targets.containsKey(ref.value)) edits.add(ref);
        return apply(source,edits);
    }

    // Immutable IDs issued by BlockKit.measure. A matching spelling alone is
    // insufficient. User-authored aliases use independent declaration IDs.
    // Pin BlockKit's catalogue instead of depending on the host JDK's currency data.
    private static final Set<String> CURRENCIES=Set.of((
        "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BOV BRL BSD BTN BWP BYN BZD "+
        "CAD CDF CHE CHF CHW CLF CLP CNY COP COU CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP "+
        "GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR "+
        "KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN "+
        "MXV MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD "+
        "SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX "+
        "USD USN UYI UYU UYW UZS VED VES VND VUV WST XAD XAF XAG XAU XBA XBB XBC XBD XCD XCG XDR XOF XPD "+
        "XPF XPT XSU XUA YER ZAR ZMW ZWG").split(" "));
    private static String currencyId(String code) {
        return switch(code) {
            case "USD" -> "2f53d136-df4a-4a7d-8ff9-16ddbadfa0fe";
            case "GBP" -> "24d1040b-8a0d-494f-9e10-9cf99a76e475";
            case "EUR" -> "a04358bc-34cd-4d70-b208-127d7a71cd4c";
            default -> "cbd6cc4a-25cd-4ea3-87f8-000000"+HexFormat.of().formatHex(code.getBytes(StandardCharsets.US_ASCII));
        };
    }
    private static boolean canonicalPort(JsonNode port,String id,String unit,String code) {
        if (!id.equals(port.path("type").asText())) return true;
        return code.equals(unit) && port.path("min").isInt() && port.path("min").intValue()==1
            && port.path("max").isInt() && port.path("max").intValue()==1
            && (!port.has("constraints") || port.path("constraints").equals(object()));
    }
    // Only a single generated scalar alias per file. This leaves records, nested
    // declarations, structured money and independent semantic types untouched.
    static void shareAliases(Map<String,FrameworkRuneCoordinator.Context> contexts, Map<String,JsonNode> steps) {
        Map<String,List<ObjectNode>> groups=new LinkedHashMap<>();
        for (var entry:contexts.entrySet()) {
            ObjectNode fn=entry.getValue().projected();
            JsonNode step=steps.get(entry.getKey());
            if (step==null || !"definition".equals(step.at("/function/kind").asText())
                    || !"native-connected/9".equals(fn.at("/function/featureProfile").asText())
                    || fn.path("localTypes").size()!=1) continue;
            JsonNode type=fn.at("/localTypes/0");
            String label=type.path("name").asText();
            if (!label.matches("Amount in [A-Z]{3}")) continue;
            String code=label.substring(10), id=currencyId(code);
            if (!CURRENCIES.contains(code)) continue;
            ObjectNode expected=object().put("id",id).put("name",label).put("kind","typeAlias").put("type","number");
            expected.putObject("constraints");
            if (!type.equals(expected)) continue;
            boolean used=id.equals(fn.at("/outputContract/type").asText());
            boolean compatible=canonicalPort(fn.path("outputContract"),id,step.path("outputUnit").asText(),code);
            for (JsonNode field:fn.path("inputFields")) {
                used|=id.equals(field.at("/contract/type").asText());
                compatible&=canonicalPort(field.path("contract"),id,
                    step.path("inputUnits").path(field.path("inputId").asText()).asText(),code);
            }
            if (!used || !compatible) continue;
            String symbol="AmountIn"+code.charAt(0)+code.substring(1).toLowerCase(Locale.ROOT);
            boolean bound=false;
            for(JsonNode row:fn.path("symbolMappings"))
                if("localType".equals(row.path("symbolKind").asText()) && id.equals(row.path("declarationId").asText())
                        && symbol.equals(row.path("symbol").asText())) bound=true;
            if(!bound) continue;
            String schema="typeAlias "+symbol+": number\n\n";
            if (!fn.path("source").asText().startsWith("namespace "+fn.path("namespace").asText()
                    +"\nversion \"1\"\n\n"+schema+"func ")) continue;
            groups.computeIfAbsent(symbol,k->new ArrayList<>()).add(fn);
        }
        for (var group:groups.entrySet()) {
            var members=group.getValue();
            if (members.size()<2 || members.stream().map(f->f.path("namespace").asText()).distinct().count()!=members.size()) continue;
            String ns=members.get(0).path("namespace").asText(), symbol=group.getKey();
            for (ObjectNode member:members.subList(1,members.size())) {
                member.put("aliasNamespace",ns);
                replaceHeader(member,"typeAlias "+symbol+": number\n\n","import "+ns+"."+symbol+"\n\n");
            }
        }
    }
    // BlockKit.measures owns this exact record pair and its five stable declaration IDs.
    private static final String MEASURE = "87c21e55-2abe-427d-9ca2-00000000000";
    private static final String MONEY = MEASURE+"3";
    private static ObjectNode field(int id,String label,String type) {
        return object().put("id",MEASURE+id).put("name",label).put("type",type).put("min",1).put("max",1);
    }
    private static ArrayNode amountTypes() {
        var types=JSON.createArrayNode();
        var unit=types.addObject().put("kind","record").put("id",MEASURE+"1").put("name","Unit Type");
        unit.putArray("fields").add(field(2,"Currency","string"));
        unit.putArray("conditions");
        var money=types.addObject().put("kind","record").put("id",MONEY).put("name","Money");
        money.putArray("fields").add(field(4,"Value","number")).add(field(5,"Unit",MEASURE+"1"));
        money.putArray("conditions");
        return types;
    }
    private static final ArrayNode AMOUNT_TYPES=amountTypes();
    static boolean generatedAmount(JsonNode fn) {
        return "definition".equals(fn.at("/function/kind").asText())
            && "native-connected/9".equals(fn.at("/function/featureProfile").asText())
            && MONEY.equals(fn.at("/outputContract/type").asText())
            && AMOUNT_TYPES.equals(fn.path("localTypes"));
    }
    private static boolean amountBindings(JsonNode fn) {
        var expected=new HashMap<>(Map.of(MEASURE+"1","UnitType",MEASURE+"2","currency",
            MONEY,"Money",MEASURE+"4","value",MEASURE+"5","unit"));
        for(JsonNode row:fn.path("symbolMappings")){
            String kind=row.path("symbolKind").asText();
            if(!Set.of("localType","field").contains(kind))continue;
            String id=row.path("declarationId").asText();
            if("localType".equals(kind)!=(MONEY.equals(id)||(MEASURE+"1").equals(id))
                    ||!row.path("symbol").asText().equals(expected.remove(id)))return false;
        }
        return expected.isEmpty();
    }
    // Check the saved, typed currency guard as well as the published unit. Its
    // label and the generated identifier alone are not evidence of currency.
    private static boolean guardedAmount(JsonNode rule,String input,String unit) {
        for(JsonNode row:rule.path("conditions")){
            JsonNode expr=row.path("expression"), test=expr.path("right");
            if("and".equals(expr.path("kind").asText()) && "eq".equals(test.path("kind").asText())
                && "field".equals(test.at("/left/kind").asText()) && (MEASURE+"2").equals(test.at("/left/fieldId").asText())
                && "field".equals(test.at("/left/value/kind").asText()) && (MEASURE+"5").equals(test.at("/left/value/fieldId").asText())
                && "reference".equals(test.at("/left/value/value/kind").asText()) && input.equals(test.at("/left/value/value/inputId").asText())
                && "string".equals(test.at("/right/kind").asText()) && unit.equals(test.at("/right/value").asText()))return true;
        }
        return false;
    }
    private static boolean consistentUnits(JsonNode node,String unit) {
        if(!node.isContainerNode())return true;
        if("construct".equals(node.path("kind").asText())&&(MEASURE+"1").equals(node.path("typeId").asText()))
            return node.path("fields").size()==1 && (MEASURE+"2").equals(node.at("/fields/0/fieldId").asText())
                && "string".equals(node.at("/fields/0/expression/kind").asText())
                && unit.equals(node.at("/fields/0/expression/value").asText());
        for(JsonNode child:node)if(!consistentUnits(child,unit))return false;
        return true;
    }

    // Preserve adapters unless the entire group has the same generated identities,
    // required scalar ports, currency and declaration shape. Built-ins own no local type.
    static void shareAmounts(Map<String,FrameworkRuneCoordinator.Context> contexts,Map<String,JsonNode> steps) {
        if(contexts.size()<2)return;
        final String schema="type UnitType:\n    currency string (1..1)\n\ntype Money:\n    value number (1..1)\n    unit UnitType (1..1)\n\n";
        var owner=contexts.values().iterator().next();
        var first=owner.projected();
        var origin=steps.get(contexts.keySet().iterator().next());
        if(origin==null)return;
        String unit=origin.path("outputUnit").asText();
        if(!CURRENCIES.contains(unit))return;
        String ns=first.path("namespace").asText();
        Set<String> unique=new HashSet<>();
        for(var entry:contexts.entrySet()){
            var ctx=entry.getValue();
            var fn=ctx.projected();
            var step=steps.get(entry.getKey());
            String src=fn.path("source").asText();
            JsonNode rule=ctx.original().definition().at("/step/rune");
            if(step==null||fn.path("namespace").asText().isBlank()||!unique.add(fn.path("namespace").asText())
                    ||!fn.path("domainSource").asBoolean()||!generatedAmount(fn)||!amountBindings(fn)
                    ||!ctx.original().reference().equals(fn.path("function"))
                    ||!step.path("function").equals(fn.path("function"))
                    ||!AMOUNT_TYPES.equals(rule.path("localTypes"))||!consistentUnits(rule,unit)
                    ||!rule.path("output").equals(fn.path("outputContract"))
                    ||!step.path("outputScope").asText("").isBlank()
                    ||rule.path("inputs").size()!=fn.path("inputFields").size()
                    ||!canonicalPort(fn.path("outputContract"),MONEY,step.path("outputUnit").asText(),unit)
                    ||!fn.path("revision").equals(first.path("revision"))
                    ||!src.startsWith("namespace "+fn.path("namespace").asText()+"\nversion \"1\"\n\n"+schema+"func "))return;
            int index=0;
            for(JsonNode field:fn.path("inputFields")){
                JsonNode port=field.path("contract");
                String type=port.path("type").asText();
                String id=field.path("inputId").asText();
                if(!port.equals(rule.path("inputs").path(index++))||!id.equals(port.path("id").asText()))return;
                String code=step.path("inputUnits").path(id).asText();
                if(MONEY.equals(type)){
                    if(!canonicalPort(port,MONEY,code,unit)||!guardedAmount(rule,id,unit)
                            ||!step.path("inputScopes").path(id).asText("").isBlank())return;
                }else if(!org.finos.cdm.author.function.LocalTypes.BUILTINS.contains(type)
                        ||!code.isEmpty()||!canonicalPort(port,type,code,""))return;
            }
        }
        for(var ctx:contexts.values()){
            var fn=ctx.projected();
            if(ctx==owner)continue;
            fn.put("measureNamespace",ns);
            String src=fn.path("source").asText();
            int offset=src.indexOf(schema);
            replaceHeader(fn,schema,"import "+ns+".Money\n"+(src.substring(offset+schema.length()).matches("(?s).*\\bUnitType\\s*\\{.*")?"import "+ns+".UnitType\n":"")+"\n");
        }
    }
    private static void replaceHeader(ObjectNode fn,String schema,String replacement) {
        String src=fn.path("source").asText();
        int offset=src.indexOf(schema);
        var edits=List.of(new Edit(offset,offset+schema.length(),replacement));
        String linked=apply(src,edits);
        for(JsonNode row:fn.path("sourceMap"))if("coreExpression".equals(row.path("kind").asText())){
            int start=shift(row.path("generatedStartOffset").asInt(),edits);
            ((ObjectNode)row).put("generatedStartOffset",start)
                .put("generatedEndOffset",shift(row.path("generatedEndOffset").asInt(),edits))
                .put("generatedStartLine",1+(int)linked.substring(0,start).chars().filter(ch->ch=='\n').count());
        }
        fn.put("source",linked).put("sourceSha256",NativeRuneExecution.hash(linked.getBytes(StandardCharsets.UTF_8)));
    }
    // Only remove delimiters belonging to a known expression. Parentheses in
    // literals, signatures, casts, synthetic checks and precision helpers stay intact.
    private static int precedence(String kind) {
        return switch(kind){
            case "or","and" -> 1; // keep explicit grouping between logical operators
            case "eq","ne","gt","lt","ge","le","exists","absent" -> 2;
            case "add","subtract" -> 3;
            case "multiply","divide" -> 4;
            case "field" -> 5;
            default -> 0;
        };
    }
    private static void candidates(JsonNode e,String parent,String edge,Set<String> ids){
        if(e.isArray()){
            for(JsonNode part:e)candidates(part,parent,edge,ids);
            return;
        }
        if(!e.isObject())return;
        String kind=e.path("kind").asText();
        int child=precedence(kind),outer=precedence(parent);
        boolean root=edge.equals("expression")||edge.equals("predicate")||edge.equals("when");
        boolean cleanPath=kind.equals("field") && Set.of("reference","alias","item","field").contains(e.path("value").path("kind").asText());
        // Arithmetic binds more tightly than comparisons. In particular never
        // erase the right-hand grouping in a - (b - c) or a / (b / c).
        boolean safe=root || cleanPath || outer>0 && child>outer && !parent.equals("exists") && !parent.equals("absent");
        if((child>0 && safe && (!kind.equals("field")||cleanPath)) ||
                kind.equals("if") && root && edge.equals("expression") && parent.isEmpty()){
            if(e.hasNonNull("nodeId"))ids.add(e.path("nodeId").asText());
        }
        for(var f:e.properties())candidates(f.getValue(),kind,f.getKey(),ids);
    }
    private static void simplifyGrouping(JsonNode rule,JsonNode locations,String source,List<Edit> edits){
        Set<String> ids=new HashSet<>();
        candidates(rule,"","",ids);
        Set<Integer> removed=new TreeSet<>();
        for(JsonNode loc:locations){
            if(!loc.path("kind").asText().equals("coreExpression")||!ids.contains(loc.path("nodeId").asText()))continue;
            int a=loc.path("generatedStartOffset").asInt(-1),b=loc.path("generatedEndOffset").asInt(-1)-1;
            if(a>=0&&b>a&&b<source.length()&&source.charAt(a)=='('&&source.charAt(b)==')'){
                removed.add(a);removed.add(b);
            }
        }
        for(int index:removed)edits.add(new Edit(index,index+1,""));
        edits.sort(Comparator.comparingInt(Edit::start));
    }
    private List<Edit> tokenEdits(String source,int offset,boolean readable){
        int depth=0, parentheses=0;
        List<Edit> edits=new ArrayList<>();Set<String> seen=new HashSet<>();
        for(int i=offset;i<source.length();){char c=source.charAt(i);
            if(c=='"'){i++;boolean closed=false;while(i<source.length()){char q=source.charAt(i++);if(q=='\\'){if(i<source.length())i++;}else if(q=='"'){closed=true;break;}}if(!closed)throw failure("EXPORT-NAME-002","Unterminated saved source literal.");continue;}
            if(Character.isLetter(c)||c=='_'){int start=i++;while(i<source.length()&&(Character.isLetterOrDigit(source.charAt(i))||source.charAt(i)=='_'))i++;String token=source.substring(start,i),target=names.get(token);
                // ConnectedRuneExecution materialises each record to avoid wildcard capture.
                // Give the generated iterator a scoped name just like the authored binders.
                if(readable && target==null && token.startsWith("material_") && token.matches("material_[a-f0-9]{32}")){
                    target=allocate("row",false,"row","function");
                    bind(token,target,"function");
                }
                if(target!=null){edits.add(new Edit(start,i,target));seen.add(token);}}
            else if(c=='('){parentheses++;i++;}
            else if(c==')'){parentheses--;i++;}
            // Change whitespace outside literals in the same pass as symbol edits.
            // The existing shift calculation then accounts for the new line breaks.
            else if(readable && c==' ' && i>0 && i+1<source.length()){
                char before=source.charAt(i-1),after=source.charAt(i+1);
                if(before=='{')depth++;
                if(after=='}')depth=Math.max(0,depth-1);
                boolean split=before=='{'||after=='}'||(before==','&&depth>0&&parentheses==0);
                boolean continuation=source.startsWith(" and ",i)||source.startsWith(" else ",i)
                    ||source.startsWith(" then ",i)&&!source.startsWith(" then sum",i)&&!source.startsWith(" then min",i)&&!source.startsWith(" then max",i)&&!source.startsWith(" then count",i);
                if(split||continuation)edits.add(new Edit(i,i+1,"\n"+"    ".repeat(2+depth+(continuation?1:0))));
                i++;
            }
            else if(c=='\'')throw failure("EXPORT-NAME-002","Unexpected token in the saved source.");else i++;
        }
        if(!seen.equals(names.keySet()))throw failure("EXPORT-NAME-002","A saved declaration binding is absent from its source.");
        return edits;
    }
    private static String apply(String source,List<Edit> edits){
        StringBuilder out=new StringBuilder();int cursor=0;
        for(Edit edit:edits){out.append(source,cursor,edit.start).append(edit.value);cursor=edit.end;}
        return out.append(source,cursor,source.length()).toString();
    }
    private String declaration(String value){int space=value.indexOf(' ');String token=space<0?value:value.substring(0,space);return names.getOrDefault(token,token)+(space<0?"":value.substring(space));}
    private static int shift(int offset,List<Edit> edits){int delta=0;for(Edit e:edits){if(offset>e.start&&offset<e.end)throw failure("EXPORT-NAME-002","A source range intersects a symbol.");if(e.end<=offset)delta+=e.value.length()-(e.end-e.start);}return offset+delta;}
}
