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
        return apply(source, naming.tokenEdits(source, 0));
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
        if(domain)occupied.put("namespace",new HashSet<>(Set.of("wholevalueasnumber")));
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
        List<Edit> edits=tokenEdits(source,header+2);String projected=apply(source,edits);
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
    private List<Edit> tokenEdits(String source,int offset){
        List<Edit> edits=new ArrayList<>();Set<String> seen=new HashSet<>();
        for(int i=offset;i<source.length();){char c=source.charAt(i);
            if(c=='"'){i++;boolean closed=false;while(i<source.length()){char q=source.charAt(i++);if(q=='\\'){if(i<source.length())i++;}else if(q=='"'){closed=true;break;}}if(!closed)throw failure("EXPORT-NAME-002","Unterminated saved source literal.");continue;}
            if(Character.isLetter(c)||c=='_'){int start=i++;while(i<source.length()&&(Character.isLetterOrDigit(source.charAt(i))||source.charAt(i)=='_'))i++;String token=source.substring(start,i),target=names.get(token);if(target!=null){edits.add(new Edit(start,i,target));seen.add(token);}}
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
