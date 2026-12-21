package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import org.finos.cdm.author.function.*;
import org.finos.cdm.author.persistence.NativeCompositionRecords;
import org.finos.cdm.author.validation.NativeCompositionValidator;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Authoring preparation only. Unbound formal inputs default to distinct runtime values. */
public final class NativeRuntimeInputs {
    @FunctionalInterface public interface Committer { ObjectNode save(String id,int revision,ObjectNode value)throws Exception; }
    private record Plan(ObjectNode original,ObjectNode candidate,ObjectNode review,int count) {}
    private final NativeCompositionRecords records;private final NativeFunctionRevisions functions;private final NativeCompositionWorkspace workspace;private final NativeCompositionValidator validator;private final Committer commit;
    public NativeRuntimeInputs(NativeCompositionRecords r,NativeFunctionRevisions f,NativeCompositionWorkspace w){this(r,f,w,r::save);}
    public NativeRuntimeInputs(NativeCompositionRecords r,NativeFunctionRevisions f,NativeCompositionWorkspace w,Committer c){records=r;functions=f;workspace=w;validator=new NativeCompositionValidator(f);commit=c;}
    private static RuneFunctions.Failure stale(){return new RuneFunctions.Failure(409,"RUNTIME-STALE","The saved inputs or functions changed. Refresh setup before running.");}
    private static String stable(JsonNode doc,String role){return UUID.nameUUIDFromBytes((doc.path("packageId").asText()+"/runtime-default/"+role).getBytes(StandardCharsets.UTF_8)).toString();}
    private static ObjectNode domain(JsonNode doc){ObjectNode d=doc.deepCopy();d.remove(List.of("contentHash","createdAt","packageId","packageRevision","orchestrationLock","schemaVersion"));return d;}
    static int fill(ObjectNode doc,Map<String,ObjectNode> definitions){
        Set<String> bound=new HashSet<>();for(JsonNode b:doc.path("instruction").path("bindings"))bound.add(b.path("destination").path("occurrenceId").asText()+"/"+b.path("destination").path("inputPortId").asText());int count=0;
        for(JsonNode component:doc.path("instruction").path("stepOccurrences")){
            String occurrence=component.path("id").asText();ObjectNode definition=definitions.get(occurrence);if(definition==null)continue;
            for(JsonNode port:definition.path("step").path("rune").path("inputs")){
                String target=occurrence+"/"+port.path("id").asText();if(bound.contains(target))continue;if(++count>1000)throw failure("RUNTIME-LIMIT","Use at most 1,000 runtime inputs.");
                String identity=target+"/"+hash(component.path("function")),publicId=stable(doc,"public/"+identity),inputId=stable(doc,"instruction/"+identity);String name=port.path("name").asText();if(name.isBlank())name="Input";
                ObjectNode input=((ArrayNode)doc.path("composition").path("inputs")).addObject().put("id",publicId).put("instructionInputId",inputId).put("name",name);input.putObject("contractRef").put("inputId",port.path("id").asText()).set("function",component.path("function").deepCopy());
                ((ArrayNode)doc.path("instruction").path("inputs")).addObject().put("id",inputId).put("compositionInputId",publicId);
                if(doc.path("composition").path("instructionOccurrences").size()!=1)throw failure("RUNTIME-STRUCTURE","Review the instruction occurrence before preparing inputs.");
                ObjectNode parent=((ArrayNode)doc.path("composition").path("bindings")).addObject().put("id",stable(doc,"parent/"+identity));parent.putObject("destination").put("occurrenceId",doc.path("composition").path("instructionOccurrences").get(0).path("id").asText()).put("inputPortId",inputId);parent.putObject("source").put("kind","input").put("inputId",publicId);
                ObjectNode binding=((ArrayNode)doc.path("instruction").path("bindings")).addObject().put("id",stable(doc,"binding/"+identity));binding.putObject("destination").put("occurrenceId",occurrence).put("inputPortId",port.path("id").asText());binding.putObject("source").put("kind","input").put("inputId",inputId);
            }
        }return count;
    }
    private Plan plan(String id,JsonNode request)throws Exception{
        closed(request,"expectedRevision","contentHash");ObjectNode doc=records.load(uuid(id));if(!request.path("expectedRevision").equals(doc.path("packageRevision"))||!request.path("contentHash").equals(doc.path("contentHash")))throw stale();var analysis=validator.analyse(doc);
        for(JsonNode f:analysis.report().path("findings"))if(!f.path("code").asText().equals("INCOMPLETE-001"))throw failure("RUNTIME-INVALID","Repair the saved connection: "+f.path("message").asText());
        ObjectNode candidate=doc.deepCopy();int count=fill(candidate,analysis.definitions());for(JsonNode f:validator.analyse(candidate).report().path("findings"))if(!f.path("code").asText().equals("INCOMPLETE-001"))throw failure("RUNTIME-INVALID","The default inputs do not pass existing validation.");
        ObjectNode seal=object();seal.set("candidate",domain(candidate));ObjectNode pins=seal.putObject("definitions");analysis.definitions().forEach((key,value)->pins.put(key,hash(value)));
        ObjectNode review=object().put("packageId",id).put("expectedRevision",doc.path("packageRevision").asInt()).put("contentHash",doc.path("contentHash").asText()).put("planHash",hash(seal));return new Plan(doc,candidate,review,count);
    }
    public synchronized ObjectNode preview(String id,JsonNode request)throws Exception{
        Plan p=plan(id,request);ObjectNode subject=workspace.state(id);if(!subject.path("contentHash").equals(p.original.path("contentHash")))throw stale();
        subject.set("composition",p.candidate.path("composition").deepCopy());subject.set("instruction",p.candidate.path("instruction").deepCopy());subject.set("validation",validator.analyse(p.candidate).report());ArrayNode inputs=subject.putArray("inputContracts");
        for(JsonNode input:p.candidate.path("composition").path("inputs")){ObjectNode row=input.deepCopy();try{var c=validator.inputContract(input);row.set("port",c.port());row.set("localTypes",c.locals());}catch(Exception e){row.put("referenceError","The saved input contract is unavailable.");}inputs.add(row);}
        ObjectNode out=object().put("count",p.count);out.set("review",p.review);out.set("subject",subject);return out;
    }
    public synchronized ObjectNode prepare(String id,JsonNode request)throws Exception{
        uuid(id);closed(request,"requestId","review");String rid=uuid(request.path("requestId").asText());JsonNode review=request.path("review");closed(review,"packageId","expectedRevision","contentHash","planHash");if(!review.path("packageId").asText().equals(id)||!review.path("expectedRevision").isInt())throw stale();int expected=review.path("expectedRevision").asInt();Path area=records.area(id);safe(area);
        try(var channel=FileChannel.open(area.resolve(".runtime.lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var lock=channel.lock()){
            Path receipt=area.resolve("runtime-requests/"+rid+".json");String requestHash=hash(request);
            if(Files.exists(receipt)){ObjectNode saved=read(receipt);if(!saved.path("requestHash").asText().equals(requestHash))throw stale();if(records.load(id).path("packageRevision").asInt()>expected){if(!saved.path("candidateHash").asText().equals(hash(domain(records.load(id,expected+1)))))throw stale();return result(id,rid,expected+1,true);}}
            ObjectNode input=object().put("expectedRevision",expected).put("contentHash",review.path("contentHash").asText());Plan p=plan(id,input);if(!p.review.equals(review))throw stale();if(p.count==0)return result(id,rid,expected,false);
            if(Files.exists(receipt)&&!read(receipt).path("candidateHash").asText().equals(hash(domain(p.candidate))))throw stale();if(!Files.exists(receipt)){ObjectNode saved=object().put("requestHash",requestHash).put("candidateHash",hash(domain(p.candidate))).put("expectedRevision",expected);saved.set("review",review.deepCopy());write(receipt,saved,true);}
            commit.save(id,expected,p.candidate);return result(id,rid,expected+1,false);
        }
    }
    public synchronized ObjectNode status(String id,String request)throws Exception{
        Path receipt=records.area(uuid(id)).resolve("runtime-requests/"+uuid(request)+".json");safe(receipt);if(!Files.exists(receipt))return object().put("status","unknown");ObjectNode saved=read(receipt);int expected=saved.path("expectedRevision").asInt();if(records.load(id).path("packageRevision").asInt()<=expected)return object().put("status","pending");if(!saved.path("candidateHash").asText().equals(hash(domain(records.load(id,expected+1)))))return object().put("status","conflict");ObjectNode out=result(id,request,expected+1,true);out.put("status","ready");return out;
    }
    private ObjectNode result(String id,String request,int revision,boolean replay)throws Exception{ObjectNode out=workspace.state(id);out.putObject("runtimeResult").put("requestId",request).put("committedRevision",revision).put("replayed",replay);return out;}
}
