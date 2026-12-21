package org.finos.cdm.author.validation;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.*;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
import static org.finos.cdm.author.function.NativeConnectionValues.*;

/** Native composition wiring admission. No AEL inference or Rune evaluation. */
public final class NativeCompositionValidator {
    private final NativeFunctionRevisions revisions;
    public NativeCompositionValidator(NativeFunctionRevisions revisions){this.revisions=revisions;}
    public record Analysis(ObjectNode report,Map<String,ObjectNode> definitions,List<String> order) { }
    public Contract inputContract(JsonNode input)throws Exception {JsonNode ref=input.path("contractRef");ObjectNode d=revisions.resolve(ref.path("function"));for(JsonNode p:d.path("step").path("rune").path("inputs"))if(p.path("id").equals(ref.path("inputId")))return contract(d,p);throw failure("REF-001","The composition input contract is unavailable.");}
    public Contract source(JsonNode doc,JsonNode source,Map<String,ObjectNode> definitions)throws Exception {
        switch(source.path("kind").asText()){
            case "input"->{closed(source,"kind","inputId");for(JsonNode p:doc.path("composition").path("inputs"))if(p.path("instructionInputId").equals(source.path("inputId")))return inputContract(p);throw failure("REF-001","The composition input was removed.");}
            case "output"->{closed(source,"kind","occurrenceId","outputPortId","fieldPath");ObjectNode d=definitions.get(source.path("occurrenceId").asText());if(d==null)throw failure("REF-001","The producing component is unavailable in this composition.");JsonNode p=d.path("step").path("rune").path("output");if(!p.path("id").equals(source.path("outputPortId")))throw failure("REF-001","The producing output was changed or removed.");return field(contract(d,p),source.path("fieldPath"));}
            default->throw failure("REF-001","Choose a composition input or an upstream output.");
        }
    }
    public Analysis analyse(JsonNode doc){
        ObjectNode report=object();ArrayNode findings=report.putArray("findings");Map<String,ObjectNode> definitions=new LinkedHashMap<>();Map<String,JsonNode> occurrences=new LinkedHashMap<>();
        for(JsonNode component:doc.path("instruction").path("stepOccurrences")){
            String id=component.path("id").asText();occurrences.put(id,component);
            try{if(component.path("name").asText().isBlank())throw failure("INCOMPLETE-001","Name this component.");if(!component.has("function"))throw failure("INCOMPLETE-001","Create or choose a function.");ObjectNode d=revisions.resolve(component.path("function"));definitions.put(id,d);ArrayNode f=admission(d,component.path("function"));if(!f.isEmpty())throw failure("INCOMPLETE-001",f.get(0).path("message").asText());if(component.path("function").path("kind").asText().equals("draft"))throw failure("INCOMPLETE-001","Use the completed function revision before running.");}catch(Exception e){finding(findings,id,e);}
        }
        Map<String,Integer> incoming=new TreeMap<>();Map<String,List<String>> outgoing=new HashMap<>();occurrences.keySet().forEach(id->{incoming.put(id,0);outgoing.put(id,new ArrayList<>());});Set<String> destinations=new HashSet<>();ArrayNode edges=report.putArray("edges");
        for(JsonNode binding:doc.path("instruction").path("bindings")){
            String bid=binding.path("id").asText(),consumer=binding.path("destination").path("occurrenceId").asText(),portId=binding.path("destination").path("inputPortId").asText();
            try{
                if(!destinations.add(consumer+"/"+portId))throw failure("BINDING-001","An input has more than one source.");ObjectNode d=definitions.get(consumer);if(d==null)throw failure("REF-001","The consuming component/function is unavailable.");JsonNode port=null;for(JsonNode p:d.path("step").path("rune").path("inputs"))if(p.path("id").asText().equals(portId))port=p;if(port==null)throw failure("REF-001","The connected input was removed; repair this connection explicitly.");
                JsonNode s=binding.path("source");if(s.path("kind").asText().equals("absent")){closed(s,"kind");if(port.path("min").asInt()!=0)throw failure("REQUIRED-001","A required input cannot be absent.");}
                else {Contract target=contract(d,port);compatible(source(doc,s,definitions),target);if(needsNativeValidation(target))report.withArray("nativeValidationBindings").add(bid);}
                if(s.path("kind").asText().equals("output")){String producer=s.path("occurrenceId").asText();if(producer.equals(consumer))throw failure("DAG-001","A component cannot consume its own output.");incoming.merge(consumer,1,Integer::sum);outgoing.get(producer).add(consumer);edges.addObject().put("producerOccurrenceId",producer).put("consumerOccurrenceId",consumer).put("bindingId",bid);}
            }catch(Exception e){finding(findings,bid,e);}
        }
        for(var entry:definitions.entrySet())for(JsonNode port:entry.getValue().path("step").path("rune").path("inputs"))if(!destinations.contains(entry.getKey()+"/"+port.path("id").asText()))finding(findings,entry.getKey(),failure("INCOMPLETE-001","Connect "+port.path("name").asText()+" or explicitly choose absence for an optional input."));
        PriorityQueue<String> ready=new PriorityQueue<>();incoming.forEach((id,n)->{if(n==0)ready.add(id);});List<String> order=new ArrayList<>();while(!ready.isEmpty()){String id=ready.remove();order.add(id);for(String target:outgoing.get(id))if(incoming.compute(target,(k,n)->n-1)==0)ready.add(target);}
        if(order.size()!=occurrences.size())finding(findings,doc.path("instruction").path("id").asText(),failure("DAG-001","Dependency cycle: "+incoming.entrySet().stream().filter(e->e.getValue()>0).map(Map.Entry::getKey).toList()));
        try{JsonNode exports=doc.path("instruction").path("exports");if(exports.size()!=1)throw failure("INCOMPLETE-001","Choose the composition's final output.");JsonNode selected=exports.get(0);if(!selected.path("source").path("kind").asText().equals("output"))throw failure("REF-001","Choose a component output as the final result.");source(doc,selected.path("source"),definitions);if(doc.path("composition").path("exports").size()!=1||!doc.path("composition").path("exports").get(0).path("source").path("occurrenceId").equals(doc.path("composition").path("instructionOccurrences").get(0).path("id"))||!doc.path("composition").path("exports").get(0).path("source").path("outputPortId").equals(selected.path("outputPortId")))throw failure("REF-001","The public Instruction export is unavailable.");}catch(Exception e){finding(findings,doc.path("composition").path("id").asText(),e);}
        if(occurrences.isEmpty())finding(findings,doc.path("composition").path("id").asText(),failure("INCOMPLETE-001","Add a component."));report.put("ready",findings.isEmpty());report.set("topologicalOrder",JSON.valueToTree(order));return new Analysis(report,definitions,List.copyOf(order));
    }
    private ArrayNode admission(JsonNode definition,JsonNode ref){int p=List.of("native-number-addition/1","native-scalars/2","native-structures/3","native-collections/4","native-local/5","native-general/6","native-connected/7","native-connected/9").indexOf(ref.path("featureProfile").asText());return revisions.findings(definition.path("step"),p);}
    private static void finding(ArrayNode findings,String owner,Exception e){findings.addObject().put("ownerId",owner).put("code",e instanceof RuneFunctions.Failure f?f.code:"REF-001").put("message",Objects.toString(e.getMessage(),"The reference is unavailable."));}
}
