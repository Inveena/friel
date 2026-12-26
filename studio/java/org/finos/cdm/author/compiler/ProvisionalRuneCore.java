package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Export-only alpha projection of verified native source. No authored expression is re-emitted. */
final class ProvisionalRuneCore {
    private record Symbol(String key,String original,String id,String kind,String label,String fallback,boolean upper) { }
    private record Edit(int start,int end,String value) { }
    private record Projection(String source,List<Edit> edits) { }
    private final Map<String,ProvisionalRuneGenerator.Function> functions;
    private final SortedMap<String,Symbol> symbols=new TreeMap<>();
    private final Map<String,String> names=new HashMap<>();
    private final String namespace;
    private final boolean individual;
    private final boolean domain;
    private final ProvisionalRuneGenerator.Generated previous;
    private final ArrayNode locations=JSON.createArrayNode();
    private static final Pattern TOP=Pattern.compile("(?dm)^(typeAlias|type|choice|enum|func) ([A-Za-z][A-Za-z0-9_]*)(?=[:\\s])");
    private static final Pattern OPAQUE=Pattern.compile("(?:F|i|a|v|T|C|M|item)_[a-f0-9]{32}");

    private ProvisionalRuneCore(ProvisionalRuneGenerator.Generated previous,Map<String,ProvisionalRuneGenerator.Function> functions,boolean individual){
        this.previous=previous;this.functions=functions;this.individual=individual;
        namespace=previous.manifest().path("namespace").asText();
        domain=false;
    }
    private ProvisionalRuneCore(String namespace){
        this.namespace=namespace;
        previous=null;
        functions=Map.of();
        individual=true;
        domain=true;
    }
    static ProvisionalRuneGenerator.Generated domainFunction(ProvisionalRuneGenerator.Function fn,String namespace){
        var core=new ProvisionalRuneCore(namespace);
        core.collect(fn);
        core.allocate(Set.of("WholeValueAsNumber"));
        String file="rune/contract.rosetta";
        SortedMap<String,String> files=new TreeMap<>();
        files.put(file,core.project(fn,file).source());
        ObjectNode manifest=object().put("namespace",namespace).put("entryPoint",core.functionName(fn));
        ArrayNode mappings=manifest.putArray("symbolMappings");
        for(JsonNode location:core.locations)if(location.path("kind").asText().equals("coreSymbol"))mappings.add(location.deepCopy());
        return new ProvisionalRuneGenerator.Generated(files,manifest,JSON.createArrayNode(),core.locations);
    }
    static ProvisionalRuneGenerator.Generated project(ProvisionalRuneGenerator.Generated previous,JsonNode doc,Map<String,ProvisionalRuneGenerator.Function> functions,List<String> order,boolean individual){
        return new ProvisionalRuneCore(previous,functions,individual).generate(doc,order);
    }
    private static String compact(String id){return ProvisionalRuneGenerator.compact(id);}
    private static String key(ProvisionalRuneGenerator.Function fn,String token){return fn.namespace()+"/"+token;}
    private void request(ProvisionalRuneGenerator.Function fn,String prefix,JsonNode node,String kind,String fallback,boolean upper){
        String id=node.path("id").asText(),token=prefix+"_"+compact(id),key=key(fn,token);
        Symbol row=new Symbol(key,token,id,kind,node.path("name").asText(),fallback,upper);
        Symbol old=symbols.putIfAbsent(key,row);if(old!=null&&!old.equals(row))throw failure("EXPORT-CORE-001","Conflicting source symbol identity.");
    }
    private void binders(ProvisionalRuneGenerator.Function fn,JsonNode node){
        if(node.isObject()){
            if(Set.of("filter","extract","group").contains(node.path("kind").asText())){
                String id=node.path("itemId").asText();ObjectNode item=object().put("id",id).put("name","element");request(fn,"item",item,"collectionItem","element",false);if(node.path("kind").asText().equals("group"))request(fn,"item",object().put("id",node.path("groupId").asText()).put("name","groupKey"),"groupKey","groupKey",false);
            }
            node.elements().forEachRemaining(child->binders(fn,child));
        }else if(node.isArray())node.forEach(child->binders(fn,child));
    }
    private void collect(ProvisionalRuneGenerator.Function fn){
        JsonNode step=fn.definition().path("step"),r=step.path("rune");request(fn,"F",step,"function","Function",true);
        for(JsonNode p:r.path("inputs"))request(fn,"i",p,"input","input",false);
        for(JsonNode a:r.path("aliases"))request(fn,"a",a,"alias","value",false);
        for(String phase:List.of("conditions","postconditions"))for(JsonNode c:r.path(phase))request(fn,"C",c,phase,"Rule",true);
        for(JsonNode d:r.path("localTypes")){
            request(fn,"T",d,"localType","Type",true);
            for(JsonNode f:d.path("fields"))request(fn,"v",f,"field","field",false);
            for(JsonNode m:d.path("members"))request(fn,"M",m,"enumMember","Member",true);
            for(JsonNode c:d.path("conditions"))request(fn,"C",c,"typeCondition","Rule",true);
        }
        binders(fn,r);
    }
    private void allocate(Set<String> reserved){
        Set<String> occupied=new HashSet<>();reserved.forEach(s->occupied.add(s.toLowerCase(Locale.ROOT)));
        Set<String> fixed=new HashSet<>(occupied);Map<String,String> bases=new TreeMap<>();Map<String,Integer> counts=new HashMap<>();
        for(Symbol s:symbols.values()){String b=ProvisionalRuneGenerator.base(s.label,s.upper,s.fallback,occupied);bases.put(s.key,b);counts.merge(b.toLowerCase(Locale.ROOT),1,Integer::sum);}
        // Reserve all unique bases before allocating suffixes, independently of traversal order.
        for(var e:bases.entrySet())if(counts.get(e.getValue().toLowerCase(Locale.ROOT))==1&&!fixed.contains(e.getValue().toLowerCase(Locale.ROOT)))occupied.add(e.getValue().toLowerCase(Locale.ROOT));
        for(Symbol s:symbols.values()){
            String b=bases.get(s.key);boolean suffix=fixed.contains(b.toLowerCase(Locale.ROOT))||counts.get(b.toLowerCase(Locale.ROOT))>1||s.label.replaceAll("[^A-Za-z0-9]","").isEmpty();
            if(suffix){String h=NativeRuneExecution.hash(s.key.getBytes(StandardCharsets.UTF_8));int n=8;while(occupied.contains((b+"_"+h.substring(0,n)).toLowerCase(Locale.ROOT))){if(n==64)throw failure("EXPORT-NAME-001","Core symbol collision exceeds its bound.");n=Math.min(64,n+4);}b+="_"+h.substring(0,n);occupied.add(b.toLowerCase(Locale.ROOT));}names.put(s.key,b);
        }
    }
    private String name(ProvisionalRuneGenerator.Function fn,String token){String value=names.get(key(fn,token));if(value==null)throw failure("EXPORT-CORE-001","An approved source symbol is unavailable.");return value;}
    private String functionName(ProvisionalRuneGenerator.Function fn){return name(fn,"F_"+compact(fn.definition().path("step").path("id").asText()));}
    private static int line(String source,int offset){return 1+(int)source.substring(0,offset).chars().filter(c->c=='\n').count();}
    private static int shifted(int offset,List<Edit> edits){int delta=0;for(Edit e:edits){if(offset<e.start)break;if(offset>e.start&&offset<e.end)throw failure("EXPORT-CORE-001","A source-map location intersects a changed token.");if(e.end<=offset)delta+=e.value.length()-(e.end-e.start);}return offset+delta;}
    private Projection project(ProvisionalRuneGenerator.Function fn,String file){
        String source=fn.source(),header="namespace "+fn.namespace()+"\nversion \"1\"\n\n";
        if(!source.startsWith(header)||fn.profile()<0||fn.profile()>7)throw failure("EXPORT-CORE-001","This source does not match a supported native emitter surface.");
        List<Edit> edits=new ArrayList<>();edits.add(new Edit(10,10+fn.namespace().length(),namespace));
        Matcher top=TOP.matcher(source);List<int[]> spans=new ArrayList<>();List<String> kinds=new ArrayList<>(),ids=new ArrayList<>();
        while(top.find()){spans.add(new int[]{top.start(),0});kinds.add(top.group(1));ids.add(top.group(2));}
        for(int i=0;i<spans.size();i++)spans.get(i)[1]=i+1<spans.size()?spans.get(i+1)[0]:source.length();
        Set<String> expected=new HashSet<>();for(JsonNode d:fn.definition().path("step").path("rune").path("localTypes"))expected.add("T_"+compact(d.path("id").asText()));
        expected.add("F_"+compact(fn.definition().path("step").path("id").asText()));
        if(fn.profile()>0){if(!fn.definition().path("step").path("rune").path("inputs").isEmpty())expected.add("InputValues");expected.add("OutputValue");}
        if (fn.profile()==7 && HybridRounding.required(source) && source.endsWith(HybridRounding.DECLARATION))
            expected.add(HybridRounding.NAME);
        Set<String> seen=new HashSet<>();List<int[]> removed=new ArrayList<>();
        for(int i=0;i<spans.size();i++){
            String id=ids.get(i);if(!expected.contains(id)||!seen.add(id))throw failure("EXPORT-CORE-001","Unexpected or duplicate approved source declaration.");
            if(id.equals("InputValues")||id.equals("OutputValue")){
                if(!kinds.get(i).equals("type"))throw failure("EXPORT-CORE-001","Unexpected validation carrier shape.");
                int[] range=spans.get(i);StringBuilder expectedCarrier=new StringBuilder("type "+id+":\n");
                if(id.equals("InputValues")){for(JsonNode port:fn.definition().path("step").path("rune").path("inputs"))expectedCarrier.append("    v_").append(compact(port.path("id").asText())).append(" ").append(nativeDeclaration(fn,port)).append("\n");}
                else{JsonNode port=fn.definition().path("step").path("rune").path("output");expectedCarrier.append("    v_").append(compact(port.path("id").asText())).append(" ").append(nativeDeclaration(fn,port)).append("\n");}
                expectedCarrier.append("\n");if(!source.substring(range[0],range[1]).equals(expectedCarrier.toString()))throw failure("EXPORT-CORE-001","An internal carrier differs from its exact declared emitter shape.");
                removed.add(range);edits.add(new Edit(range[0],range[1],""));
            }
        }
        if(!seen.equals(expected))throw failure("EXPORT-CORE-001","An approved business declaration is missing.");
        boolean decimalConversion=false;
        List<Edit> declarations=new ArrayList<>();
        if(domain){
            JsonNode rune=fn.definition().path("step").path("rune");
            for(JsonNode port:rune.path("inputs"))domainDeclaration(fn,source,declarations,
                "\n        i_"+compact(port.path("id").asText())+" ",port,false);
            domainDeclaration(fn,source,declarations,"\n        result ",rune.path("output"),false);
            domainTypes(source,rune.path("localTypes"),declarations);
            ordinaryRecordEdits(source,rune.path("localTypes"),declarations);
            edits.addAll(declarations);
            Map<String,int[]> positions=new HashMap<>();
            for(JsonNode row:fn.sourceMap())positions.put(row.path("nodeId").asText(),
                new int[]{row.path("startOffset").asInt(),row.path("endOffset").asInt()});
            decimalConversion=domainArithmetic(rune,source,positions,edits);
        }
        Set<String> encountered=new HashSet<>();
        // Closed lexical walk: quoted literals (including escaped quotes/patterns) are copied byte-for-byte.
        for(int i=header.length();i<source.length();){
            int skip=-1;for(int[] r:removed)if(i>=r[0]&&i<r[1]){skip=r[1];break;}if(skip>=0){i=skip;continue;}
            for(Edit declaration:declarations)if(i==declaration.start){skip=declaration.end;break;}
            if(skip>=0){i=skip;continue;}
            char c=source.charAt(i);
            if(c=='"'){i++;boolean closed=false;while(i<source.length()){char q=source.charAt(i++);if(q=='\\'){if(i>=source.length())break;i++;}else if(q=='"'){closed=true;break;}}if(!closed)throw failure("EXPORT-CORE-001","Unterminated approved source literal.");continue;}
            if(Character.isLetter(c)||c=='_'){
                int start=i++;while(i<source.length()&&(Character.isLetterOrDigit(source.charAt(i))||source.charAt(i)=='_'))i++;
                String token=source.substring(start,i);String target=names.get(key(fn,token));
                if(target!=null){encountered.add(key(fn,token));edits.add(new Edit(start,i,target));}
                else if(OPAQUE.matcher(token).matches()||Set.of("InputValues","OutputValue").contains(token))throw failure("EXPORT-CORE-001","An unbound generated symbol occurs in the retained business source.");
            }else if(c=='\'')throw failure("EXPORT-CORE-001","Unexpected source token outside the native emitter surface.");
            else i++;
        }
        for(Symbol s:symbols.values())if(s.key.startsWith(fn.namespace()+"/")&&!encountered.contains(s.key))throw failure("EXPORT-CORE-001","An expected approved business symbol is missing from its source.");
        edits.sort(Comparator.comparingInt(Edit::start));StringBuilder out=new StringBuilder();int cursor=0;for(Edit e:edits){if(e.start<cursor)throw failure("EXPORT-CORE-001","Overlapping source projection edits.");out.append(source,cursor,e.start).append(e.value);cursor=e.end;}out.append(source,cursor,source.length());
        if(decimalConversion)out.append("""

            func WholeValueAsNumber: <"Express a whole value as a decimal before arithmetic.">
                inputs:
                    wholeValue int (1..1)
                output:
                    decimalValue number (1..1)
                set decimalValue:
                    wholeValue
            """);
        String projected=out.toString();
        for(JsonNode expression:fn.sourceMap()){
            int start=expression.path("startOffset").asInt(-1),end=expression.path("endOffset").asInt(-1);if(start<0||end<start||end>source.length())throw failure("EXPORT-CORE-001","Invalid original expression location.");
            ObjectNode row=locations.addObject().put("kind","coreExpression").put("nodeId",expression.path("nodeId").asText()).put("originalNamespace",fn.namespace()).put("originalStartOffset",start).put("originalEndOffset",end).put("generatedFile",file).put("generatedStartOffset",shifted(start,edits)).put("generatedEndOffset",shifted(end,edits));row.put("generatedStartLine",line(projected,row.path("generatedStartOffset").asInt()));
        }
        for(Symbol s:symbols.values())if(s.key.startsWith(fn.namespace()+"/")){
            ObjectNode row=locations.addObject().put("kind","coreSymbol").put("symbolKind",s.kind).put("declarationId",s.id).put("originalNamespace",fn.namespace()).put("originalSymbol",s.original).put("authoredName",s.label).put("symbol",names.get(s.key)).put("generatedFile",file);row.set("function",fn.reference().deepCopy());
        }
        return new Projection(projected,edits);
    }
    static String domainTypes(String source,JsonNode locals){
        List<Edit> edits=new ArrayList<>();
        domainTypes(source,locals,edits);
        ordinaryRecordEdits(source,locals,edits);
        edits.sort(Comparator.comparingInt(Edit::start));
        StringBuilder result=new StringBuilder();
        int start=0;
        for(Edit edit:edits){result.append(source,start,edit.start).append(edit.value);start=edit.end;}
        return result.append(source,start,source.length()).toString();
    }

    private static void domainTypes(String source,JsonNode locals,List<Edit> declarations){
        for(JsonNode type:locals){
            if(type.path("kind").asText().equals("typeAlias"))domainDeclaration(null,source,declarations,
                "typeAlias T_"+compact(type.path("id").asText())+": ",type,true);
            for(JsonNode field:type.path("fields"))domainDeclaration(null,source,declarations,
                "\n    v_"+compact(field.path("id").asText())+" ",field,false);
        }
    }
    /** A record that always has a business value needs no compiler presence marker. */
    static boolean needsPresenceMarker(JsonNode record,JsonNode locals){
        return record.path("kind").asText().equals("record")&&!hasBusinessValue(record,locals,new HashSet<>());
    }

    private static boolean hasBusinessValue(JsonNode record,JsonNode locals,Set<String> visited){
        if(!visited.add(record.path("id").asText()))return false;
        try{
            if(record.path("kind").asText().equals("enum"))return true;
            if(record.path("kind").asText().equals("choice")){
                for(JsonNode alternative:record.path("alternatives")){
                    JsonNode type=LocalTypes.declaration(locals,LocalTypes.base(alternative.path("type").asText(),locals));
                    if(type==null||!hasBusinessValue(type,locals,visited))return false;
                }
                return !record.path("alternatives").isEmpty();
            }
            for(JsonNode field:record.path("fields")){
                if(field.path("min").asInt()==0)continue;
                String base=LocalTypes.base(field.path("type").asText(),locals);
                if(LocalTypes.BUILTINS.contains(base))return true;
                JsonNode type=LocalTypes.declaration(locals,base);
                if(type!=null&&hasBusinessValue(type,locals,visited))return true;
            }
            return false;
        }finally{
            visited.remove(record.path("id").asText());
        }
    }

    private static void ordinaryRecordEdits(String source,JsonNode locals,List<Edit> edits){
        Set<String> records=new HashSet<>();
        for(JsonNode type:locals){
            if(!type.path("kind").asText().equals("record")||needsPresenceMarker(type,locals))continue;
            String token="T_"+compact(type.path("id").asText());
            String line="type "+token+":\n";
            String marker="    frielPresent boolean (1..1)\n";
            int start=source.indexOf(line+marker);
            if(start<0)continue;
            start+=line.length();
            edits.add(new Edit(start,start+marker.length(),""));
            records.add(token);
        }
        if(records.isEmpty())return;
        Matcher tokens=Pattern.compile("\"(?:[^\"\\\\]|\\\\.)*\"|([A-Za-z][A-Za-z0-9_]*)").matcher(source);
        String field=" { frielPresent: True, ";
        while(tokens.find()){
            if(tokens.group(1)==null||!records.contains(tokens.group(1))||!source.startsWith(field,tokens.end()))continue;
            int start=tokens.end()+" { ".length();
            edits.add(new Edit(start,tokens.end()+field.length(),""));
        }
    }

    /** The authored declaration supplies constraints. Native admission may add its own limits. */
    private static void domainDeclaration(ProvisionalRuneGenerator.Function fn,String source,List<Edit> edits,
                                          String prefix,JsonNode port,boolean typeAlias){
        if(!port.path("type").asText().equals("int"))return;
        String expected=ProvisionalRuneGenerator.declaration(fn,port);
        String replacement=ProvisionalRuneGenerator.domainDeclaration(fn,port);
        if(typeAlias){
            expected=expected.substring(0,expected.lastIndexOf(" ("));
            replacement=replacement.substring(0,replacement.lastIndexOf(" ("));
        }
        if(expected.equals(replacement))return;
        int start=source.indexOf(prefix+expected+"\n");
        if(start<0&&source.endsWith(prefix+expected))start=source.length()-prefix.length()-expected.length();
        if(start<0)throw failure("EXPORT-CORE-001","The saved whole-number declaration could not be verified.");
        start+=prefix.length();
        edits.add(new Edit(start,start+expected.length(),replacement));
    }

    /** Replace only known numeric coercions at expression locations from the pinned emitter. */
    private static boolean domainArithmetic(JsonNode node,String source,Map<String,int[]> positions,List<Edit> edits){
        if(!node.isContainerNode())return false;
        boolean used=false;
        if(Set.of("add","subtract","multiply","divide").contains(node.path("kind").asText())){
            int[] left=positions.get(node.path("left").path("nodeId").asText());
            int[] right=positions.get(node.path("right").path("nodeId").asText());
            int[] parent=positions.get(node.path("nodeId").asText());
            boolean leftWhole=wholeOperand(source,parent,left),rightWhole=wholeOperand(source,parent,right);
            if(left!=null&&right!=null){
                if(leftWhole)arithmeticOperand(left,edits,rightWhole);
                if(rightWhole)arithmeticOperand(right,edits,false);
                used=leftWhole&&rightWhole;
            }
        }
        for(JsonNode child:node)used|=domainArithmetic(child,source,positions,edits);
        return used;
    }
    // Only an inserted widening wrapper lies strictly between the parent's
    // delimiters. An authored (value + 0.0) occupies the parent itself.
    private static boolean wholeOperand(String source,int[] parent,int[] range){
        return parent!=null&&range!=null&&range[0]-1>parent[0]&&range[1]+" + 0.0)".length()<parent[1]&&source.charAt(range[0]-1)=='('&&source.startsWith(" + 0.0)",range[1]);
    }
    private static void arithmeticOperand(int[] range,List<Edit> edits,boolean decimal){
        edits.add(new Edit(range[0]-1,range[0],decimal?"WholeValueAsNumber(":""));
        edits.add(new Edit(range[1],range[1]+" + 0.0)".length(),decimal?")":""));
    }

    private static String nativeDeclaration(ProvisionalRuneGenerator.Function fn,JsonNode port){String value=ProvisionalRuneGenerator.declaration(fn,port),prefix=fn.namespace()+".";return value.startsWith(prefix)?value.substring(prefix.length()):value;}
    private String declaration(ProvisionalRuneGenerator.Function fn,JsonNode port){String value=ProvisionalRuneGenerator.declaration(fn,port),id=port.path("type").asText();if(LocalTypes.BUILTINS.contains(id))return value;String token=fn.namespace()+".T_"+compact(id);if(!value.startsWith(token))throw failure("EXPORT-CORE-001","The exact declared type is unavailable.");return name(fn,"T_"+compact(id))+value.substring(token.length());}
    private ProvisionalRuneGenerator.Generated generate(JsonNode doc,List<String> order){
        ObjectNode manifest=previous.manifest().deepCopy();ArrayNode sources=previous.sources().deepCopy();
        Map<String,ProvisionalRuneGenerator.Function> unique=new TreeMap<>();functions.values().forEach(fn->unique.put(fn.namespace(),fn));unique.values().forEach(this::collect);
        Set<String> reserved=new HashSet<>();if(!individual){reserved.add(manifest.path("entryPoint").asText());}allocate(reserved);
        SortedMap<String,String> files=new TreeMap<>();Map<String,String> fnFiles=new HashMap<>();
        for(var fn:unique.values()){
            String file=individual?"rune/contract.rosetta":"rune/functions/"+compact(fn.reference().path("functionId").asText())+"/r_"+fn.reference().path("revision").asInt()+"/function.rosetta";
            files.put(file,project(fn,file).source);fnFiles.put(fn.namespace(),file);
        }
        ArrayNode occurrences=JSON.createArrayNode();Map<String,String> aliases=new HashMap<>();for(JsonNode o:previous.manifest().path("occurrences"))aliases.put(o.path("occurrenceId").asText(),"step"+Character.toUpperCase(o.path("rawAlias").asText().charAt(0))+o.path("rawAlias").asText().substring(1));
        if(individual){var fn=unique.values().iterator().next();manifest.put("entryPoint",functionName(fn));for(JsonNode source:sources){String id=source.path("contract").path("id").asText();((ObjectNode)source).put("parameter",name(fn,"i_"+compact(id)));}}
        else{
            Map<String,JsonNode> bindings=new HashMap<>();for(JsonNode b:doc.path("instruction").path("bindings"))bindings.put(b.path("destination").path("occurrenceId").asText()+"/"+b.path("destination").path("inputPortId").asText(),b);
            Set<String> callable=new HashSet<>();unique.values().forEach(fn->callable.add(functionName(fn).toLowerCase(Locale.ROOT)));Set<String> occupied=new HashSet<>(callable);occupied.add(manifest.path("entryPoint").asText().toLowerCase(Locale.ROOT));
            for(JsonNode s:sources){String value=s.path("parameter").asText();while(occupied.contains(value.toLowerCase(Locale.ROOT)))value="input"+Character.toUpperCase(value.charAt(0))+value.substring(1);occupied.add(value.toLowerCase(Locale.ROOT));((ObjectNode)s).put("parameter",value);}
            for(String occurrence:new TreeSet<>(aliases.keySet())){String value=aliases.get(occurrence);while(occupied.contains(value.toLowerCase(Locale.ROOT)))value="step"+Character.toUpperCase(value.charAt(0))+value.substring(1);occupied.add(value.toLowerCase(Locale.ROOT));aliases.put(occurrence,value);}
            Map<String,String> parameters=new HashMap<>();for(JsonNode s:sources)parameters.put(s.path("instructionInputId").asText(),s.path("parameter").asText());
            StringBuilder code=new StringBuilder("namespace "+namespace+"\nversion \"1\"\n\nfunc "+manifest.path("entryPoint").asText()+":\n");
            if(!sources.isEmpty()){code.append("    inputs:\n");for(JsonNode source:sources){var owner=unique.values().stream().filter(fn->fn.reference().equals(source.path("contractOwner"))).findFirst().orElseThrow();code.append("        ").append(source.path("parameter").asText()).append(" ").append(declaration(owner,source.path("contract"))).append("\n");}}
            JsonNode result=doc.path("instruction").path("exports").get(0).path("source");var producer=functions.get(result.path("occurrenceId").asText());var port=NativeConnectionValues.field(NativeConnectionValues.contract(producer.definition(),producer.definition().path("step").path("rune").path("output")),result.path("fieldPath")).port();
            code.append("    output:\n        result ").append(declaration(producer,port)).append("\n");
            for(String occurrence:order){var fn=functions.get(occurrence);StringJoiner args=new StringJoiner(", ");for(JsonNode p:fn.definition().path("step").path("rune").path("inputs"))args.add(expression(bindings.get(occurrence+"/"+p.path("id").asText()).path("source"),parameters,aliases));code.append("    alias ").append(aliases.get(occurrence)).append(":\n        ").append(functionName(fn)).append("(").append(args).append(")\n");}
            code.append("    set result:\n        ").append(expression(result,parameters,aliases)).append("\n");files.put("rune/contract.rosetta",code.toString());
        }
        String entry=manifest.path("entryPoint").asText();manifest.put("entryClass",namespace+".functions."+entry).put("schemaVersion","friel-provisional-rune-export/2").put("sourceSemantics","core-business-computation/1").put("projection","bound-native-symbols/1");manifest.remove(List.of("instruction","publicInputClass","runtimeRequirement","nativeTransportRequirement"));manifest.put("executionEnvironmentIncluded",false).put("frielValidationIncluded",false).put("everyComponentExecutionGuaranteed",false);
        String code=files.get("rune/contract.rosetta");for(JsonNode old:previous.manifest().path("occurrences")){
            String occurrence=old.path("occurrenceId").asText();var fn=functions.get(occurrence);ObjectNode row=occurrences.addObject().put("occurrenceId",occurrence).put("name",old.path("name").asText()).put("functionFile",fnFiles.get(fn.namespace())).put("functionName",functionName(fn)).put("qualifiedOriginal",fn.namespace()+".F_"+compact(fn.definition().path("step").path("id").asText())).put("generatedFile","rune/contract.rosetta");row.set("function",fn.reference().deepCopy());
            int offset;if(individual){offset=code.indexOf("\nfunc "+entry+":");if(offset<0)throw failure("EXPORT-CORE-001","The actual core function declaration is unavailable.");offset++;}else{row.put("rawAlias",aliases.get(occurrence));offset=code.indexOf("alias "+aliases.get(occurrence)+":");}row.put("generatedStartOffset",offset).put("generatedStartLine",line(code,offset));locations.add(row.deepCopy());
        }
        for(JsonNode input:sources){String marker="\n        "+input.path("parameter").asText()+" ";int offset=code.indexOf(marker);if(offset<0)throw failure("EXPORT-CORE-001","The core input declaration is unavailable.");offset+=9;ObjectNode row=locations.addObject().put("kind","parameter").put("symbol",input.path("parameter").asText()).put("compositionInputId",input.path("compositionInputId").asText()).put("generatedFile","rune/contract.rosetta").put("generatedStartOffset",offset).put("generatedStartLine",line(code,offset));row.set("consumers",input.path("consumers").deepCopy());}
        for(JsonNode binding:doc.path("instruction").path("bindings")){ObjectNode row=locations.addObject().put("kind","binding").put("bindingId",binding.path("id").asText());row.set("destination",binding.path("destination").deepCopy());row.set("source",binding.path("source").deepCopy());}
        ArrayNode mappings=JSON.createArrayNode();for(JsonNode row:previous.manifest().path("symbolMappings"))if(Set.of("contract","parameter","step").contains(row.path("symbolKind").asText())&&!individual){ObjectNode copy=(ObjectNode)row.deepCopy();if(copy.path("symbolKind").asText().equals("step"))copy.put("symbol",aliases.get(copy.path("declarationId").asText()));if(copy.path("symbolKind").asText().equals("parameter"))for(JsonNode input:sources)if(copy.path("declarationId").equals(input.path("compositionInputId")))copy.put("symbol",input.path("parameter").asText());mappings.add(copy);}for(JsonNode row:locations)if(row.path("kind").asText().equals("coreSymbol"))mappings.add(row.deepCopy());
        manifest.set("occurrences",occurrences);manifest.set("externalInputs",sources.deepCopy());manifest.set("symbolMappings",mappings);
        for(JsonNode d:manifest.path("dependencies")){ObjectNode dep=(ObjectNode)d;var fn=unique.values().stream().filter(f->f.reference().equals(dep.path("function"))).findFirst().orElseThrow();String file=fnFiles.get(fn.namespace());dep.put("projectedFile",file).put("projectedSourceHash",NativeRuneExecution.hash(files.get(file).getBytes(StandardCharsets.UTF_8))).put("originalSourceIncluded",false);}
        return new ProvisionalRuneGenerator.Generated(files,manifest,sources,locations);
    }
    private String expression(JsonNode source,Map<String,String> parameters,Map<String,String> aliases){return switch(source.path("kind").asText()){
        case "input"->Objects.requireNonNull(parameters.get(source.path("inputId").asText()));
        case "absent"->"empty";
        case "output"->{var fn=functions.get(source.path("occurrenceId").asText());StringBuilder out=new StringBuilder(aliases.get(source.path("occurrenceId").asText()));for(JsonNode field:source.path("fieldPath"))out.append(" -> ").append(name(fn,"v_"+compact(field.asText())));yield "("+out+")";}
        default->throw failure("EXPORT-CORE-001","Unsupported saved source.");};}
}
