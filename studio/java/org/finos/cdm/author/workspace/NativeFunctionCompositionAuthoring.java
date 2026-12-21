package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.*;
import org.finos.cdm.author.persistence.NativeCompositionRecords;
import org.finos.cdm.author.validation.NativeCompositionValidator;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
import static org.finos.cdm.author.function.NativeConnectionValues.*;

/** Authoring coordination only. Kept outside the immutable orchestration implementation. */
public final class NativeFunctionCompositionAuthoring {
    private final NativeCompositionRecords records;
    private final NativeFunctionRevisions revisions;
    private final NativeCompositionWorkspace workspace;
    private final NativeCompositionValidator validator;

    public NativeFunctionCompositionAuthoring(NativeCompositionRecords records, NativeFunctionRevisions revisions,
                                               NativeCompositionWorkspace workspace) {
        this.records=records; this.revisions=revisions; this.workspace=workspace;
        validator=new NativeCompositionValidator(revisions);
    }
    private static String id(){return UUID.randomUUID().toString();}
    private static RuneFunctions.Failure conflict(String text){return new RuneFunctions.Failure(409,"CONFLICT-001",text+" Your function is saved; review the composition before applying again.");}
    private static ObjectNode component(JsonNode doc,String occurrence){
        uuid(occurrence);
        for(JsonNode c:doc.path("instruction").path("stepOccurrences"))if(c.path("id").asText().equals(occurrence))return (ObjectNode)c;
        throw conflict("The originating component was removed.");
    }
    private ObjectNode origin(String composition,JsonNode request)throws Exception {
        ObjectNode doc=records.load(composition);
        if(!request.path("expectedRevision").isInt()||request.path("expectedRevision").asInt()!=doc.path("packageRevision").asInt())throw conflict("The composition changed.");
        ObjectNode c=component(doc,request.path("occurrenceId").asText());
        JsonNode attached=c.has("function")?c.path("function"):NullNode.instance;
        if(!request.has("attachment")||!attached.equals(request.path("attachment")))throw conflict("The component's selected function changed.");
        return doc;
    }
    private static JsonNode port(JsonNode definition,String input){
        uuid(input);
        for(JsonNode p:definition.path("step").path("rune").path("inputs"))if(p.path("id").asText().equals(input))return p;
        throw failure("REF-001","This formal input was removed. Review its source explicitly.");
    }
    private void checkEdge(ObjectNode doc,String occurrence,JsonNode input,JsonNode source,Contract target,
                           Map<String,ObjectNode> definitions)throws Exception {
        if(source.path("kind").asText().equals("absent")){
            closed(source,"kind");if(target.min()!=0)throw failure("REQUIRED-001","Only an optional input may be absent.");
        }else compatible(validator.source(doc,source,definitions),target);
        if(source.path("kind").asText().equals("output")&&source.path("occurrenceId").asText().equals(occurrence))throw failure("DAG-001","A component cannot consume its own output.");
        if(source.path("kind").asText().equals("output")){
            Map<String,List<String>> edges=new HashMap<>();
            for(JsonNode e:validator.analyse(doc).report().path("edges"))edges.computeIfAbsent(e.path("producerOccurrenceId").asText(),k->new ArrayList<>()).add(e.path("consumerOccurrenceId").asText());
            String producer=source.path("occurrenceId").asText();Set<String> seen=new HashSet<>();ArrayDeque<String> todo=new ArrayDeque<>();todo.add(occurrence);
            while(!todo.isEmpty()){String at=todo.remove();if(!seen.add(at))continue;if(at.equals(producer))throw failure("DAG-001","This source would create a dependency cycle.");todo.addAll(edges.getOrDefault(at,List.of()));}
        }
        ObjectNode probe=doc.deepCopy(); bind(probe,occurrence,input.path("id").asText(),source);
        rejectCycles(probe);
    }
    private void rejectCycles(ObjectNode doc){for(JsonNode f:validator.analyse(doc).report().path("findings"))if(f.path("code").asText().equals("DAG-001"))throw failure("DAG-001","This source would create a dependency cycle.");}
    private static ObjectNode bind(ObjectNode doc,String occurrence,String input,JsonNode source){
        ArrayNode bindings=(ArrayNode)doc.path("instruction").path("bindings");ObjectNode result=null;
        for(JsonNode b:bindings)if(b.path("destination").path("occurrenceId").asText().equals(occurrence)&&b.path("destination").path("inputPortId").asText().equals(input))result=(ObjectNode)b;
        if(result==null)result=bindings.addObject().put("id",id());
        result.putObject("destination").put("occurrenceId",occurrence).put("inputPortId",input);result.set("source",source.deepCopy());return result;
    }
    private static ObjectNode portable(Contract c){
        // Do not clone local declarations, alias rules, or nominal ownership into a different function.
        if(!LocalTypes.BUILTINS.contains(c.type())||!LocalTypes.rules(c.port().path("type").asText(),c.locals()).stream().allMatch(JsonNode::isEmpty))return null;
        ObjectNode p=object().put("type",c.type()).put("min",c.min());p.set("max",c.port().path("max").deepCopy());
        if(c.port().has("constraints"))p.set("constraints",c.port().path("constraints").deepCopy());return p;
    }
    private static void admitPortableInput(ObjectNode proposed,String profile){
        boolean scalar=Set.of("number","int","string","boolean").contains(proposed.path("type").asText());
        boolean many=proposed.path("max").asText().equals("*")||proposed.path("max").asInt()>1;
        boolean original=profile.equals("native-number-addition/1");
        if(original&&(!proposed.path("type").asText().equals("number")||proposed.path("min").asInt()!=1||many||!proposed.path("constraints").isEmpty())
                ||!Set.of("native-local/5","native-general/6","native-connected/7","native-connected/9").contains(profile)&&!scalar
                ||Set.of("native-scalars/2","native-structures/3").contains(profile)&&many)
            throw failure("PROFILE-001","This function's saved profile cannot declare that input contract. Choose a compatible output or use a function with a compatible profile.");
        if(original)proposed.remove("constraints"); // Empty metadata has no rules; the original port schema is closed.
    }
    // Authoring-only export construction. Keep the execution-pinned workspace/records unchanged.
    private JsonNode defaultFinalOutputSource(ObjectNode doc,String occurrence,ObjectNode definition) {
        JsonNode components=doc.path("instruction").path("stepOccurrences");
        if(components.size()!=1||!components.get(0).path("id").asText().equals(occurrence))return NullNode.instance;
        for(String owner:List.of("composition","instruction"))for(String field:List.of("outputs","exports"))
            if(!doc.path(owner).path(field).isArray()||!doc.path(owner).path(field).isEmpty())return NullNode.instance;
        ObjectNode source=object().put("kind","output").put("occurrenceId",occurrence)
                .put("outputPortId",definition.path("step").path("rune").path("output").path("id").asText());
        source.putArray("fieldPath");
        try{validator.source(doc,source,validator.analyse(doc).definitions());return source;}
        catch(Exception unavailable){return NullNode.instance;}
    }
    private static void exposeDefaultFinalOutput(ObjectNode doc,JsonNode source) {
        // Same representation as an explicit finalOutput command, in this command's one save.
        String instructionOutput=id();ObjectNode instruction=(ObjectNode)doc.path("instruction"),composition=(ObjectNode)doc.path("composition");
        instruction.putArray("outputs").addObject().put("id",instructionOutput).put("name","Result");
        instruction.putArray("exports").addObject().put("id",id()).put("outputPortId",instructionOutput).set("source",source.deepCopy());
        String compositionOutput=id();composition.putArray("outputs").addObject().put("id",compositionOutput).put("name","Result");
        composition.putArray("exports").addObject().put("id",id()).put("outputPortId",compositionOutput).putObject("source")
                .put("kind","output").put("occurrenceId",composition.path("instructionOccurrences").get(0).path("id").asText()).put("outputPortId",instructionOutput);
    }
    public ObjectNode preview(String composition,JsonNode request)throws Exception {
        closed(request,"expectedRevision","occurrenceId","attachment","reference","inputPortId");
        ObjectNode doc=origin(composition,request),definition=revisions.resolve(request.path("reference"));
        String occurrence=request.path("occurrenceId").asText();component(doc,occurrence).set("function",request.path("reference").deepCopy());
        Map<String,ObjectNode> definitions=new LinkedHashMap<>(validator.analyse(doc).definitions());definitions.put(occurrence,definition);
        JsonNode input=request.has("inputPortId")?port(definition,request.path("inputPortId").asText()):null;
        ObjectNode out=object();out.put("firstOccurrenceId",doc.path("instruction").path("stepOccurrences").get(0).path("id").asText());out.set("defaultFinalOutputSource",defaultFinalOutputSource(doc,occurrence,definition));out.set("bindings",doc.path("instruction").path("bindings").deepCopy());out.set("compositionInputs",doc.path("composition").path("inputs").deepCopy());ArrayNode options=out.putArray("options");
        if(input!=null)for(JsonNode p:doc.path("composition").path("inputs"))options.addObject().put("label","Provided when running · "+p.path("name").asText()).putObject("source").put("kind","input").put("inputId",p.path("instructionInputId").asText());
        for(JsonNode c:doc.path("instruction").path("stepOccurrences"))if(!c.path("id").asText().equals(occurrence)&&c.has("function")){
            try{options.addAll(workspace.outputOptions(composition,c.path("id").asText()));}catch(Exception ignored){/* Broken saved references stay diagnostic on their component. */}
        }
        for(JsonNode item:options){ObjectNode option=(ObjectNode)item;
            try{Contract from=validator.source(doc,option.path("source"),definitions);option.set("port",from.port());
                if(input==null){ObjectNode proposed=portable(from);if(proposed==null)throw failure("TYPE-001","This local type cannot be copied into an independent function. Choose a primitive field or define a compatible input first.");
                    // Convey only the display unit of a portable number. The destination
                    // creates its own declaration and still passes the usual edge checks.
                    for(JsonNode alias:from.locals()) {
                        if(alias.path("id").equals(from.port().path("type")) && alias.path("kind").asText().equals("typeAlias")
                            && alias.path("type").asText().equals("number") && alias.path("constraints").isEmpty()
                            && alias.path("name").asText().matches("Percentage as fraction|Amount in [A-Z]{3}"))
                            option.put("displayUnit",alias.path("name").asText());
                    }
                    admitPortableInput(proposed,request.path("reference").path("featureProfile").asText());
                    proposed.put("id",id()).put("name",from.port().path("name").asText());checkEdge(doc,occurrence,proposed,option.path("source"),new Contract(proposed,JSON.createArrayNode(),definition.path("step").path("id").asText()),definitions);proposed.remove("id");option.set("proposedInput",proposed);
                }else checkEdge(doc,occurrence,input,option.path("source"),contract(definition,input),definitions);
                Contract accepted=input==null?new Contract(option.path("proposedInput"),JSON.createArrayNode(),definition.path("step").path("id").asText()):contract(definition,input);
                option.put("allowed",true);if(needsNativeValidation(accepted))option.put("reason","Native input validation runs when you test this connection.");
            }catch(Exception e){option.put("allowed",false).put("reason",Objects.toString(e.getMessage(),"Source unavailable."));}
        }
        return out;
    }
    public synchronized ObjectNode apply(String composition,JsonNode request)throws Exception {
        closed(request,"expectedRevision","occurrenceId","attachment","reference","sources","defaultFinalOutput","useStepResult");
        if(request.has("useStepResult")&&(!request.path("useStepResult").isBoolean()||request.has("defaultFinalOutput")))throw failure("OUTPUT-001","Choose one contract result.");
        if(request.has("defaultFinalOutput")&&!request.path("defaultFinalOutput").isBoolean())throw failure("OUTPUT-001","Use a Boolean final-output default choice.");
        ObjectNode doc=origin(composition,request);String occurrence=request.path("occurrenceId").asText();JsonNode reference=request.path("reference");ObjectNode definition=revisions.resolve(reference);
        if(reference.path("kind").asText().equals("draft")){
            ObjectNode head=revisions.head(reference.path("functionId").asText());
            if(!head.path("editRevision").equals(reference.path("editRevision"))||!head.path("definitionHash").equals(reference.path("definitionHash")))throw conflict("The function draft changed in another editor.");
        }
        if(!request.path("sources").isArray()||request.path("sources").size()>128)throw failure("INPUT-001","Supply a bounded input source plan.");
        component(doc,occurrence).set("function",reference.deepCopy());Set<String> seen=new HashSet<>(),newBindings=new HashSet<>();List<ObjectNode> exposed=new ArrayList<>();
        for(JsonNode plan:request.path("sources")){
            closed(plan,"inputPortId","source");String inputId=plan.path("inputPortId").asText();JsonNode input=port(definition,inputId);
            if(!seen.add(inputId))throw failure("BINDING-001","Choose one source per input.");JsonNode source=plan.path("source");
            if(source.path("kind").asText().equals("supplied")){
                closed(source,"kind","name");if(!source.path("name").isTextual()||source.path("name").asText().length()>120||source.path("name").asText().isBlank())throw failure("INPUT-001","Name this composition input (at most 120 characters).");
                String publicId=id(),instructionId=id();ObjectNode p=((ArrayNode)doc.path("composition").path("inputs")).addObject().put("id",publicId).put("instructionInputId",instructionId).put("name",source.path("name").asText());
                p.putObject("contractRef").put("inputId",inputId).set("function",reference.deepCopy());exposed.add(p);
                ((ArrayNode)doc.path("instruction").path("inputs")).addObject().put("id",instructionId).put("compositionInputId",publicId);
                ObjectNode parent=((ArrayNode)doc.path("composition").path("bindings")).addObject().put("id",id());parent.putObject("destination").put("occurrenceId",doc.path("composition").path("instructionOccurrences").get(0).path("id").asText()).put("inputPortId",instructionId);parent.putObject("source").put("kind","input").put("inputId",publicId);
                source=object().put("kind","input").put("inputId",instructionId);
            }
            newBindings.add(bind(doc,occurrence,inputId,source).path("id").asText());
        }
        // Only an explicit, revision-checked choice may replace the contract result.
        if(request.path("useStepResult").asBoolean(false)){
            ObjectNode source=object().put("kind","output").put("occurrenceId",occurrence)
                .put("outputPortId",definition.path("step").path("rune").path("output").path("id").asText());
            source.putArray("fieldPath");
            validator.source(doc,source,validator.analyse(doc).definitions());
            JsonNode exports=doc.path("instruction").path("exports");
            if(exports.size()>1)throw failure("OUTPUT-001","Choose a result in Design Studio for this contract.");
            if(exports.isEmpty())exposeDefaultFinalOutput(doc,source);
            else ((ObjectNode)exports.get(0)).set("source",source);
        }else if(request.path("defaultFinalOutput").asBoolean(false)){
            JsonNode source=defaultFinalOutputSource(doc,occurrence,definition);
            if(source.isNull())throw conflict("The default final output is unavailable; choose the final output explicitly.");
            exposeDefaultFinalOutput(doc,source);
        }
        // Validate only explicit new source requests. Existing incompatible references remain for repair.
        var analysis=validator.analyse(doc);for(JsonNode f:analysis.report().path("findings"))if(newBindings.contains(f.path("ownerId").asText())||f.path("code").asText().equals("DAG-001"))throw failure(f.path("code").asText(),f.path("message").asText());
        // Publication belongs only to this explicit command, after source validation.
        if(reference.path("kind").asText().equals("draft"))reference=revisions.select(reference.path("functionId").asText(),reference.path("editRevision").asInt(),reference.path("definitionHash").asText());
        component(doc,occurrence).set("function",reference.deepCopy());for(ObjectNode p:exposed)((ObjectNode)p.path("contractRef")).set("function",reference.deepCopy());
        records.save(composition,request.path("expectedRevision").asInt(),doc);
        return workspace.state(composition);
    }
}
