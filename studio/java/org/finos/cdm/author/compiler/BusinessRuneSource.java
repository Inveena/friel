package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.NativeRuneExecution;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Export-only projection. Native calculation source, literals, constraints and authoring identities remain unchanged. */
public final class BusinessRuneSource {
    private record Edit(int start,int end,String text) {}
    private BusinessRuneSource(){}
    static String business(String text,boolean upper,String fallback,Set<String> used){
        String base=ProvisionalRuneGenerator.base(text,upper,fallback,used),name=base;int n=2;
        while(used.contains(name.toLowerCase(Locale.ROOT)))name=base+n++;
        used.add(name.toLowerCase(Locale.ROOT));return name;
    }
    static String namespace(JsonNode definition,JsonNode selected){
        String root=ProvisionalRuneGenerator.base(definition.path("name").asText(),false,"contract",Set.of()).toLowerCase(Locale.ROOT);
        String part=ProvisionalRuneGenerator.base(selected.path("name").asText(),false,"calculation",Set.of()).toLowerCase(Locale.ROOT);
        Map<String,SortedSet<String>> groups=new TreeMap<>();
        for(JsonNode step:definition.path("steps")){
            if(!Set.of("definition","supplied-java").contains(step.at("/function/kind").asText()))continue;
            String base=ProvisionalRuneGenerator.base(step.path("name").asText(),false,"calculation",Set.of()).toLowerCase(Locale.ROOT);
            groups.computeIfAbsent(base,k->new TreeSet<>()).add(step.path("occurrenceId").asText());
        }
        // Reserve every authored base before allocating suffixes. Fee1 may already exist.
        Set<String> taken=new HashSet<>(groups.keySet());
        for(var group:groups.entrySet()){
            if(group.getValue().size()<2)continue;
            int number=0;
            for(String key:group.getValue()){
                String candidate;
                do{candidate=group.getKey()+(++number);}while(!taken.add(candidate));
                if(key.equals(selected.path("occurrenceId").asText()))part=candidate;
            }
        }
        return "friel.generated."+root+".v"+definition.path("revision").asInt()+"."+part;
    }
    private static String quote(String value){try{return JSON.writeValueAsString(value);}catch(Exception e){throw new IllegalArgumentException(e);}}
    static String description(JsonNode node){String s=node.path("description").asText("");return s.isBlank()?"":" <"+quote(s)+">";}
    private static String declared(ProvisionalRuneGenerator.Function fn, JsonNode port, Map<String,String> types, boolean domain){
        String d=domain?ProvisionalRuneGenerator.domainDeclaration(fn,port):ProvisionalRuneGenerator.declaration(fn,port);
        String prefix=fn.namespace()+".T_";
        if(!d.startsWith(prefix))return d;int end=prefix.length()+32;String token=d.substring(fn.namespace().length()+1,end),to=types.get(token);
        if(to==null)throw failure("EXPORT-TYPE-001","This Rune type could not be resolved.");return to+d.substring(end);
    }
    private static int shifted(int offset,List<Edit> edits){int n=offset;for(Edit edit:edits){
        if(offset>edit.start&&offset<edit.end)throw failure("EXPORT-MAP-001","An expression crosses a replaced declaration.");
        if(edit.end<=offset)n+=edit.text.length()-(edit.end-edit.start);
    }return n;}
    private static String rewrite(String source,List<Edit> edits){
        edits.sort(Comparator.comparingInt(Edit::start));StringBuilder out=new StringBuilder();int end=0;
        for(Edit e:edits){if(e.start<end)throw failure("EXPORT-MAP-001","Overlapping source changes.");out.append(source,end,e.start).append(e.text);end=e.end;}
        return out.append(source,end,source.length()).toString();
    }
    /** Explicit opt-in to the versioned readable export policy; legacy generate is unchanged. */
    public static ObjectNode generateReadable(JsonNode definition,JsonNode selected,ProvisionalRuneGenerator.Function fn){return BusinessRuneNames.generate(definition,selected,fn);}
    public static ObjectNode generate(JsonNode definition,JsonNode selected,ProvisionalRuneGenerator.Function fn){
        return generate(definition,selected,fn,ExportRecordProof.NONE);
    }
    static ObjectNode generate(JsonNode definition,JsonNode selected,ProvisionalRuneGenerator.Function fn,ExportRecordProof proof){
        return generate(definition, selected, fn, proof, false);
    }
    static ObjectNode generate(JsonNode definition,JsonNode selected,ProvisionalRuneGenerator.Function fn,ExportRecordProof proof,boolean domain){
        String oid=uuid(selected.path("occurrenceId").asText());ObjectNode original=object().put("packageId",uuid(definition.path("workflowId").asText())).put("packageRevision",definition.path("revision").asInt());
        original.putObject("composition").put("id",definition.path("workflowId").asText()).put("name",definition.path("name").asText());
        original.putObject("instruction").put("id",definition.path("workflowId").asText()).put("name",definition.path("name").asText()).putArray("stepOccurrences")
            .addObject().put("id",oid).put("name",selected.path("name").asText()).set("function",fn.reference().deepCopy());
        String ns=namespace(definition,selected);
        var projected=domain?ProvisionalRuneCore.domainFunction(fn,ns)
            :ProvisionalRuneGenerator.functionArtifact(original,oid,fn,proof);
        String code=projected.files().get("rune/contract.rosetta"),oldNamespace=projected.manifest().path("namespace").asText(),entry=projected.manifest().path("entryPoint").asText();
        Map<String,String> inputs=new LinkedHashMap<>(),types=new HashMap<>();Set<String> used=new HashSet<>();
        for(JsonNode symbol:projected.manifest().path("symbolMappings")){
            if(!symbol.path("kind").asText().equals("coreSymbol"))continue;
            String token=symbol.path("originalSymbol").asText(),to=symbol.path("symbol").asText();used.add(to.toLowerCase(Locale.ROOT));
            if(symbol.path("symbolKind").asText().equals("input"))inputs.put(symbol.path("declarationId").asText(),to);
            if(symbol.path("symbolKind").asText().equals("localType"))types.put(token,to);
        }
        JsonNode rule=fn.definition().path("step").path("rune"),out=rule.path("output");
        String inputType=domain||inputs.isEmpty()?"":business(out.path("name").asText()+" Inputs",true,"FunctionInputs",used);
        String parameter=domain||inputs.isEmpty()?"":business("supplied values",false,"suppliedValues",used);
        String result=business(out.path("name").asText(),false,"outputValue",used);
        int functionAt=code.indexOf("\nfunc "+entry+":");if(functionAt<0)throw failure("EXPORT-MAP-001","The Rune function declaration is missing.");functionAt++;
        int outputAt=code.indexOf("\n    output:\n",functionAt),bodyAt=code.indexOf("\n",code.indexOf("\n        result ",outputAt)+1)+1;
        if(outputAt<0||bodyAt<=outputAt)throw failure("EXPORT-MAP-001","The Rune function signature is unavailable.");
        String before=code.substring(functionAt,bodyAt),expected="func "+entry+":\n";
        if(!inputs.isEmpty()){expected+="    inputs:\n";for(JsonNode p:rule.path("inputs"))expected+="        "+inputs.get(p.path("id").asText())+" "+declared(fn,p,types,domain)+"\n";}
        expected+="    output:\n        result "+declared(fn,out,types,domain)+"\n";
        if(!expected.equals(before))throw failure("EXPORT-MAP-001","The function does not match its saved typed signature.");
        StringBuilder signature=new StringBuilder();ArrayNode fields=JSON.createArrayNode();
        if(!domain&&!inputs.isEmpty())signature.append("type ").append(inputType).append(":\n");
        for(JsonNode p:rule.path("inputs")){
            String field=inputs.get(p.path("id").asText());
            String declaration=declared(fn,p,types,domain);
            if(!domain)signature.append("    ").append(field).append(" ").append(declaration).append(description(p)).append("\n");
            fields.addObject().put("inputId",p.path("id").asText()).put("name",p.path("name").asText()).put("field",field)
                .put("declaration",declaration).set("contract",p.deepCopy());
        }
        if(!domain&&!inputs.isEmpty())signature.append("\n");
        signature.append("func ").append(entry).append(":\n");
        if(!inputs.isEmpty()){
            signature.append("    inputs:\n");
            if(domain)for(JsonNode field:fields)signature.append("        ").append(field.path("field").asText()).append(" ")
                .append(field.path("declaration").asText()).append(inputDescription(definition,selected,field)).append("\n");
            else signature.append("        ").append(parameter).append(" ").append(inputType).append(" (1..1)\n");
        }
        signature.append("    output:\n        ").append(result).append(" ").append(declared(fn,out,types,domain)).append(domain && selected.at("/scope/outputDescription").isTextual()
                ? description(object().put("description", FrameworkRuneCoordinator.cleanNote(selected.at("/scope/outputDescription").asText())))
                : description(out)).append("\n");
        List<Edit> edits=new ArrayList<>();edits.add(new Edit(10,10+oldNamespace.length(),ns));edits.add(new Edit(functionAt,bodyAt,signature.toString()));
        Map<String,String> tokens=new HashMap<>();if(!domain)inputs.forEach((id,name)->tokens.put(name,"("+parameter+" -> "+name+")"));tokens.put("result",result);
        // Only change declared tokens in the function body. Preserve strings and local type declarations verbatim.
        for(int i=bodyAt;i<code.length();){
            char c=code.charAt(i);
            if(c=='"'){i++;boolean closed=false;while(i<code.length()){char q=code.charAt(i++);if(q=='\\'){if(i<code.length())i++;}else if(q=='"'){closed=true;break;}}if(!closed)throw failure("EXPORT-MAP-001","Unterminated Rune literal.");continue;}
            if(Character.isLetter(c)||c=='_'){int start=i++;while(i<code.length()&&(Character.isLetterOrDigit(code.charAt(i))||code.charAt(i)=='_'))i++;String to=tokens.get(code.substring(start,i));if(to!=null)edits.add(new Edit(start,i,to));}
            else i++;
        }
        String source=rewrite(code,edits);ArrayNode map=JSON.createArrayNode();
        for(JsonNode row:projected.sourceMap())if(row.path("kind").asText().equals("coreExpression")){
            ObjectNode value=(ObjectNode)row.deepCopy();int start=shifted(row.path("generatedStartOffset").asInt(),edits),end=shifted(row.path("generatedEndOffset").asInt(),edits);
            value.put("generatedFile","rune/contract.rosetta").put("generatedStartOffset",start).put("generatedEndOffset",end).put("generatedStartLine",1+(int)source.substring(0,start).chars().filter(c->c=='\n').count());map.add(value);
        }
        for(JsonNode field:fields)map.addObject().put("kind","businessInput").put("inputId",field.path("inputId").asText()).put("field",field.path("field").asText()).put("inputType",inputType);
        map.addObject().put("kind","businessOutput").put("outputId",out.path("id").asText()).put("name",result);
        ObjectNode answer=object().put("occurrenceId",oid).put("definitionHash",definition.path("contentHash").asText()).put("name",selected.path("name").asText())
            .put("source",source).put("sourceSha256",NativeRuneExecution.hash(source.getBytes(StandardCharsets.UTF_8)))
            .put("originalSourceSha256",NativeRuneExecution.hash(fn.source().getBytes(StandardCharsets.UTF_8)))
            .put("namespace",ns).put("entryPoint",entry).put("entryClass",ns+".functions."+entry).put("inputType",inputType).put("inputParameter",parameter)
            .put("outputName",result).put("outputDeclaration",declared(fn,out,types,domain)).put("file","rune/contract.rosetta").put("revision",fn.reference().path("revision").asInt());
        if(domain)answer.put("domainSource",true);
        answer.set("function",fn.reference().deepCopy());answer.set("inputFields",fields);answer.set("symbolMappings",projected.manifest().path("symbolMappings").deepCopy());answer.set("sourceMap",map);
        answer.set("localTypes",rule.path("localTypes").deepCopy());answer.set("outputContract",out.deepCopy());return answer;
    }
    private static String inputDescription(JsonNode definition,JsonNode step,JsonNode field){
        JsonNode source=step.path("reads").path(field.path("inputId").asText());
        String note=FrameworkRuneCoordinator.inputNote(step,field.path("inputId").asText());
        switch(source.path("kind").asText()){
            case "input" -> {
                for(JsonNode fact:definition.path("externalInputs"))if(fact.path("id").equals(source.path("inputId"))){
                    String calendar=FrameworkRuneCoordinator.calendarNote(step,field.path("inputId").asText());
                    if(!calendar.isEmpty())note=calendar;
                    return description(object().put("description",FrameworkRuneCoordinator.originDescription(fact.path("origin").asText("unclassified"),fact,note)));
                }
            }
            case "output" -> {
                for(JsonNode producer:definition.path("steps"))if(producer.path("occurrenceId").equals(source.path("occurrenceId")))
                    return description(object().put("description",(note.isEmpty()?"":note+" · ")+"Result from "+producer.path("name").asText()));
            }
            case "election","literal" -> {return description(object().put("description","Contract term"));}
        }
        return description(field.path("contract"));
    }

    /** Use the same projected declarations for connectors; never infer types from labels. */
    static String qualifiedDeclaration(ProvisionalRuneGenerator.Function fn,JsonNode projected,JsonNode port){
        Map<String,String> types=new HashMap<>();
        for(JsonNode s:projected.path("symbolMappings"))if(s.path("symbolKind").asText().equals("localType"))types.put(s.path("originalSymbol").asText(),s.path("symbol").asText());
        String text=declared(fn,port,types,projected.path("domainSource").asBoolean());
        return projected.path("coordinatorLocal").asBoolean()||org.finos.cdm.author.function.LocalTypes.BUILTINS.contains(port.path("type").asText())?text:typeNamespace(projected)+"."+text;
    }
    static String typeNamespace(JsonNode fn){
        return fn.path("aliasNamespace").asText(fn.path("measureNamespace").asText(fn.path("namespace").asText()));
    }
    static String call(JsonNode function, List<String> arguments) {
        String target=function.path("namespace").asText()+"."+function.path("entryPoint").asText();
        if(arguments.isEmpty()||function.path("inputType").asText().isEmpty())return target+"("+String.join(", ",arguments)+")";
        StringJoiner fields=new StringJoiner(", ");
        int position=0;
        for(JsonNode input:function.path("inputFields"))fields.add(input.path("field").asText()+": "+arguments.get(position++));
        return target+"("+function.path("namespace").asText()+"."+function.path("inputType").asText()+" { "+fields+" })";
    }
    static String fieldSymbol(JsonNode projected,String id){
        for(JsonNode s:projected.path("symbolMappings"))if(s.path("symbolKind").asText().equals("field")&&s.path("declarationId").asText().equals(id))return s.path("symbol").asText();
        throw failure("EXPORT-FIELD-001","The saved field is not in this function's source mapping.");
    }
}
