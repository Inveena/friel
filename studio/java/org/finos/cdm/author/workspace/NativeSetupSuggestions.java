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

/** Reviewed setup authoring only; the pinned writer, connection checks and execution stay unchanged. */
public final class NativeSetupSuggestions {
    @FunctionalInterface public interface Committer { ObjectNode save(String id,int expected,ObjectNode candidate)throws Exception; }
    private record Target(JsonNode component,JsonNode definition,JsonNode port) {
        String key(){return component.path("id").asText()+"/"+port.path("id").asText();}
    }
    private record Source(String name,String label,ObjectNode value,NativeConnectionValues.Contract contract) {}
    private record Plan(ObjectNode response,ObjectNode original,Map<String,Target> targets) {}
    private final NativeCompositionRecords records;
    private final NativeFunctionRevisions functions;
    private final NativeCompositionWorkspace workspace;
    private final NativeCompositionValidator validator;
    private final Committer commit;
    public NativeSetupSuggestions(NativeCompositionRecords r,NativeFunctionRevisions f,NativeCompositionWorkspace w){this(r,f,w,r::save);}
    public NativeSetupSuggestions(NativeCompositionRecords r,NativeFunctionRevisions f,NativeCompositionWorkspace w,Committer c){records=r;functions=f;workspace=w;validator=new NativeCompositionValidator(f);commit=c;}
    private static RuneFunctions.Failure stale(String message){return new RuneFunctions.Failure(409,"SETUP-STALE",message+" Review the latest saved setup before applying.");}
    private static String key(JsonNode n){return n.path("id").asText();}
    private static String name(String n){return n.strip().replaceAll("\\s+"," ").toLowerCase(Locale.ROOT);}
    private static String stable(JsonNode doc,String role){return UUID.nameUUIDFromBytes((doc.path("packageId").asText()+"/"+doc.path("packageRevision").asInt()+"/setup/"+role).getBytes(StandardCharsets.UTF_8)).toString();}
    private static ObjectNode domain(JsonNode doc){ObjectNode n=doc.deepCopy();n.remove(List.of("contentHash","createdAt","packageId","packageRevision","orchestrationLock","schemaVersion"));return n;}
    private static String type(Target t){JsonNode p=t.port;String raw=p.path("type").asText();Map<String,String> labels=Map.of("number","Number","int","Whole number","boolean","Boolean","string","Text","date","Date","time","Time","dateTime","Date and time","zonedDateTime","Date and time with zone");return labels.getOrDefault(raw,"Local type")+" · "+p.path("min").asText()+".."+p.path("max").asText();}
    private static String contractKey(NativeConnectionValues.Contract c){ObjectNode p=c.port().deepCopy();p.remove(List.of("id","name"));if(p.path("constraints").isEmpty())p.remove("constraints");ObjectNode out=object();out.set("port",p);if(!LocalTypes.BUILTINS.contains(c.port().path("type").asText())){out.put("owner",c.owner());out.set("localTypes",c.locals());}return hash(out);}
    private static boolean compatible(Source s,Target t){try{NativeConnectionValues.compatible(s.contract,NativeConnectionValues.contract(t.definition,t.port));return true;}catch(Exception e){return false;}}
    private static Set<String> core(String value){Set<String> out=new TreeSet<>(List.of(value.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+"," ").trim().split(" +")));out.removeAll(Set.of("calculate","calculation","determine","check","round","rounded","unrounded","raw","potential","the","a","an","under","to","of","and"));return out;}
    private static boolean related(String a,String b){Set<String> x=core(a),y=core(b);return x.size()>=2&&y.size()>=2&&(x.equals(y)||y.containsAll(x));}
    private static ObjectNode target(Target t){return object().put("key",t.key()).put("occurrenceId",key(t.component)).put("componentName",t.component.path("name").asText()).put("inputPortId",key(t.port)).put("inputName",t.port.path("name").asText()).put("type",type(t));}
    private static void unresolved(ArrayNode out,Target t,String reason){ObjectNode row=target(t);row.put("reason",reason);out.add(row);}
    private void outputs(List<Source> out,JsonNode component,JsonNode definition,NativeConnectionValues.Contract contract,ArrayNode path,String label,int depth){
        if(depth>16||out.size()>=1000)throw failure("SETUP-LIMIT","Suggest setup supports at most 1,000 output choices. Split this contract into smaller parts.");
        ObjectNode s=object().put("kind","output").put("occurrenceId",key(component)).put("outputPortId",definition.path("step").path("rune").path("output").path("id").asText());s.set("fieldPath",path.deepCopy());out.add(new Source(contract.port().path("name").asText(),label,s,contract));
        JsonNode d=LocalTypes.declaration(contract.locals(),contract.type());if(contract.many()||d==null||!d.path("kind").asText().equals("record"))return;
        for(JsonNode field:d.path("fields")){ArrayNode next=path.deepCopy();next.add(key(field));outputs(out,component,definition,NativeConnectionValues.field(contract,JSON.createArrayNode().add(key(field))),next,label+" › "+field.path("name").asText(),depth+1);}
    }
    private static boolean reaches(String from,String to,Map<String,Set<String>> edges,Set<String> seen){if(from.equals(to))return true;if(!seen.add(from))return false;for(String next:edges.getOrDefault(from,Set.of()))if(reaches(next,to,edges,seen))return true;return false;}
    private Plan prepare(String id,JsonNode request)throws Exception{
        closed(request,"expectedRevision","contentHash");ObjectNode doc=records.load(uuid(id));if(!request.path("expectedRevision").isInt()||!request.path("expectedRevision").equals(doc.path("packageRevision"))||!request.path("contentHash").equals(doc.path("contentHash")))throw stale("The saved contract changed.");
        var analysis=validator.analyse(doc);for(JsonNode f:analysis.report().path("findings"))if(!f.path("code").asText().equals("INCOMPLETE-001"))throw failure("SETUP-STRUCTURE","Repair the existing invalid connections before suggesting new setup.");
        ObjectNode out=object().put("schemaVersion","suggest-setup/1");ArrayNode proposals=out.putArray("proposals"),unresolved=out.putArray("unresolved");Map<String,Target> targets=new TreeMap<>();List<Source> sources=new ArrayList<>();List<String> unavailable=new ArrayList<>();Set<String> bound=new HashSet<>();
        for(JsonNode b:doc.path("instruction").path("bindings"))bound.add(b.path("destination").path("occurrenceId").asText()+"/"+b.path("destination").path("inputPortId").asText());
        ObjectNode definitionPins=object();
        for(JsonNode component:doc.path("instruction").path("stepOccurrences")){
            ObjectNode d=analysis.definitions().get(key(component));if(d==null){unavailable.add(component.path("name").asText());unresolved.addObject().put("componentName",component.path("name").asText()).put("occurrenceId",key(component)).put("reason","No available function. This requirement still needs implementation or an explicit scope decision.");continue;}
            definitionPins.put(key(component),hash(d));for(JsonNode finding:analysis.report().path("findings"))if(finding.path("ownerId").asText().equals(key(component))&&!finding.path("message").asText().startsWith("Connect "))unresolved.addObject().put("componentName",component.path("name").asText()).put("occurrenceId",key(component)).put("reason",finding.path("message").asText());
            JsonNode rune=d.path("step").path("rune");for(JsonNode p:rune.path("inputs"))if(!bound.contains(key(component)+"/"+key(p))){Target t=new Target(component,d,p);targets.put(t.key(),t);}
            outputs(sources,component,d,NativeConnectionValues.contract(d,rune.path("output")),JSON.createArrayNode(),component.path("name").asText()+" → "+rune.path("output").path("name").asText(),0);
        }
        if(targets.size()>1000)throw failure("SETUP-LIMIT","Suggest setup supports at most 1,000 unfinished inputs. Split this contract into smaller parts.");
        for(JsonNode p:doc.path("composition").path("inputs")){NativeConnectionValues.Contract c=validator.inputContract(p);sources.add(new Source(p.path("name").asText(),"Existing test input · "+p.path("name").asText(),object().put("kind","input").put("inputId",p.path("instructionInputId").asText()),c));}
        Map<String,Source> matches=new TreeMap<>();Map<String,List<Target>> external=new TreeMap<>();
        for(Target t:targets.values()){
            String label=t.port.path("name").asText();if(name(label).isBlank()){unresolved(unresolved,t,"Name this input before suggesting a source.");continue;}
            List<Source> exact=sources.stream().filter(s->!s.value.path("occurrenceId").asText().equals(key(t.component))&&name(s.name).equals(name(label))).toList();
            if(!exact.isEmpty()){
                if(exact.size()!=1){unresolved(unresolved,t,"More than one source has this name. Choose the intended source manually.");continue;}
                Source s=exact.get(0);if(!compatible(s,t)||s.value.path("kind").asText().equals("input")&&!contractKey(s.contract).equals(contractKey(NativeConnectionValues.contract(t.definition,t.port)))){unresolved(unresolved,t,"A matching name has a different type, cardinality or input declaration. Choose a source manually.");continue;}
                matches.put(t.key(),s);continue;
            }
            if(sources.stream().anyMatch(s->s.value.path("kind").asText().equals("output")&&!s.value.path("occurrenceId").asText().equals(key(t.component))&&related(label,s.name))||unavailable.stream().anyMatch(n->related(label,n))){unresolved(unresolved,t,"A similarly named result or unavailable operation may supply this value. Confirm the source manually.");continue;}
            external.computeIfAbsent(name(label),n->new ArrayList<>()).add(t);
        }
        Map<String,Set<String>> edges=new HashMap<>();for(JsonNode b:doc.path("instruction").path("bindings"))if(b.path("source").path("kind").asText().equals("output"))edges.computeIfAbsent(b.path("source").path("occurrenceId").asText(),k->new TreeSet<>()).add(b.path("destination").path("occurrenceId").asText());
        for(var e:matches.entrySet())if(e.getValue().value.path("kind").asText().equals("output"))edges.computeIfAbsent(e.getValue().value.path("occurrenceId").asText(),k->new TreeSet<>()).add(key(targets.get(e.getKey()).component));
        for(var e:matches.entrySet()){
            Target t=targets.get(e.getKey());Source s=e.getValue();if(s.value.path("kind").asText().equals("output")&&reaches(key(t.component),s.value.path("occurrenceId").asText(),edges,new HashSet<>())){unresolved(unresolved,t,"These proposed connections would create a dependency cycle. Choose the intended source manually.");continue;}
            ObjectNode p=object().put("id",stable(doc,"connection/"+t.key())).put("kind",s.value.path("kind").asText().equals("input")?"reuse":"connection").put("name",t.port.path("name").asText()).put("type",type(t)).put("sourceLabel",s.label).put("reason","Exact name match with a compatible declared type and cardinality. Confirm that the values have the same meaning.");p.set("source",s.value.deepCopy());p.putArray("targets").add(target(t));proposals.add(p);
        }
        for(var group:external.entrySet()){
            List<Target> ts=group.getValue();Set<String> contracts=new HashSet<>();for(Target t:ts)contracts.add(contractKey(NativeConnectionValues.contract(t.definition,t.port)));if(contracts.size()!=1){for(Target t:ts)unresolved(unresolved,t,"Inputs share this name but have different declarations. Configure them separately.");continue;}
            Target first=ts.get(0);ObjectNode p=object().put("id",stable(doc,"external/"+group.getKey())).put("kind","external").put("name",first.port.path("name").asText()).put("type",type(first)).put("sourceLabel","Provided when running").put("reason",ts.size()>1?"One shared test value is proposed. Confirm that every listed component should receive the same value.":"No matching component output was found. You provide this test value; no value is invented.");ArrayNode destinations=p.putArray("targets");ts.forEach(t->destinations.add(target(t)));proposals.add(p);
        }
        ObjectNode review=object().put("packageId",id).put("expectedRevision",doc.path("packageRevision").asInt()).put("contentHash",doc.path("contentHash").asText());ObjectNode seal=object();seal.set("proposals",proposals);seal.set("unresolved",unresolved);seal.set("definitionPins",definitionPins);review.put("proposalHash",hash(seal));out.set("review",review);out.put("existingConnectionsPreserved",bound.size());out.put("finalResultPreserved",!doc.path("instruction").path("exports").isEmpty());return new Plan(out,doc,targets);
    }
    public synchronized ObjectNode preview(String id,JsonNode request)throws Exception{return prepare(id,request).response;}
    private ObjectNode candidate(Plan plan,Set<String> selected)throws Exception{
        ObjectNode doc=plan.original.deepCopy();Set<String> available=new HashSet<>();for(JsonNode p:plan.response.path("proposals"))available.add(key(p));if(!available.containsAll(selected))throw failure("SETUP-PLAN","A selected suggestion is not in this reviewed setup.");
        ArrayNode bindings=(ArrayNode)doc.path("instruction").path("bindings");Set<String> touched=new HashSet<>();
        for(JsonNode p:plan.response.path("proposals"))if(selected.contains(key(p))){
            JsonNode source=p.path("source");if(p.path("kind").asText().equals("external")){
                Target t=plan.targets.get(p.path("targets").get(0).path("key").asText());String publicId=stable(doc,"public/"+key(p)),inputId=stable(doc,"instruction-input/"+key(p));ObjectNode declared=((ArrayNode)doc.path("composition").path("inputs")).addObject().put("id",publicId).put("instructionInputId",inputId).put("name",p.path("name").asText());declared.putObject("contractRef").put("inputId",key(t.port)).set("function",t.component.path("function").deepCopy());((ArrayNode)doc.path("instruction").path("inputs")).addObject().put("id",inputId).put("compositionInputId",publicId);
                JsonNode occurrences=doc.path("composition").path("instructionOccurrences");if(occurrences.size()!=1)throw failure("SETUP-STRUCTURE","Review the instruction occurrence before applying setup.");ObjectNode parent=((ArrayNode)doc.path("composition").path("bindings")).addObject().put("id",stable(doc,"parent/"+key(p)));parent.putObject("destination").put("occurrenceId",key(occurrences.get(0))).put("inputPortId",inputId);parent.putObject("source").put("kind","input").put("inputId",publicId);source=object().put("kind","input").put("inputId",inputId);
            }
            for(JsonNode target:p.path("targets")){String destination=target.path("key").asText();if(!touched.add(destination))throw failure("SETUP-PLAN","A destination was selected more than once.");for(JsonNode b:bindings)if(b.path("destination").path("occurrenceId").equals(target.path("occurrenceId"))&&b.path("destination").path("inputPortId").equals(target.path("inputPortId")))throw stale("An input already has a source.");ObjectNode b=bindings.addObject().put("id",stable(doc,"binding/"+destination));b.putObject("destination").put("occurrenceId",target.path("occurrenceId").asText()).put("inputPortId",target.path("inputPortId").asText());b.set("source",source.deepCopy());}
        }
        for(JsonNode f:validator.analyse(doc).report().path("findings"))if(!f.path("code").asText().equals("INCOMPLETE-001"))throw failure("SETUP-VALIDATION","The selected setup does not pass the existing connection checks. Nothing was applied.");return doc;
    }
    public synchronized ObjectNode apply(String id,JsonNode request)throws Exception{return apply(id,request,false);}
    public synchronized ObjectNode applyImplicit(String id,JsonNode request)throws Exception{return apply(id,request,true);}
    private ObjectNode apply(String id,JsonNode request,boolean implicit)throws Exception{
        uuid(id);closed(request,"requestId","review","selected");String requestId=uuid(request.path("requestId").asText());JsonNode review=request.path("review");closed(review,"packageId","expectedRevision","contentHash","proposalHash");if(!review.path("packageId").asText().equals(id)||!review.path("expectedRevision").isInt()||review.path("expectedRevision").asInt()<1||!review.path("proposalHash").asText().matches("[a-f0-9]{64}"))throw failure("SETUP-PLAN","Review this contract's setup before applying it.");JsonNode selection=request.path("selected");if(!selection.isArray()||(!implicit&&selection.isEmpty())||selection.size()>1000)throw failure("SETUP-PLAN","Select one or more reviewed suggestions.");Set<String> selected=new TreeSet<>();for(JsonNode n:selection)if(!n.isTextual()||!selected.add(uuid(n.asText())))throw failure("SETUP-PLAN","Select each suggestion once.");
        Path area=records.area(id);safe(area);if(!Files.isDirectory(area))throw failure("REF-001","The contract is unavailable.");int expected=review.path("expectedRevision").asInt();
        try(var channel=FileChannel.open(area.resolve(".setup.lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var lock=channel.lock()){
            Path receipt=area.resolve("setup-requests/"+requestId+".json");String requestHash=implicit?hash(object().put("implicitRuntime",true).set("request",request)):hash(request);if(Files.exists(receipt)){
                ObjectNode saved=read(receipt);if(!saved.path("requestHash").asText().equals(requestHash))throw stale("This request identity belongs to a different setup.");if(records.load(id).path("packageRevision").asInt()>expected){ObjectNode committed=records.load(id,expected+1);if(!saved.path("candidateHash").asText().equals(hash(domain(committed))))throw stale("Another change was saved first.");return result(id,requestId,expected+1,true);}
            }
            ObjectNode options=object().put("expectedRevision",expected).put("contentHash",review.path("contentHash").asText());Plan plan=prepare(id,options);if(!plan.response.path("review").equals(review))throw stale("The available sources or function definitions changed.");if(implicit)for(JsonNode proposal:plan.response.path("proposals"))if(selected.contains(key(proposal))&&proposal.path("kind").asText().equals("external"))throw failure("SETUP-PLAN","Runtime inputs do not need review.");
            ObjectNode next=candidate(plan,selected);if(implicit){NativeRuntimeInputs.fill(next,validator.analyse(next).definitions());for(JsonNode f:validator.analyse(next).report().path("findings"))if(!f.path("code").asText().equals("INCOMPLETE-001"))throw failure("SETUP-VALIDATION","The prepared inputs failed validation.");}
            if(Files.exists(receipt)&&!read(receipt).path("candidateHash").asText().equals(hash(domain(next))))throw stale("The prepared setup no longer matches this request.");
            if(!Files.exists(receipt)){ObjectNode saved=object().put("schemaVersion","suggest-setup-request/1").put("requestId",requestId).put("requestHash",requestHash).put("candidateHash",hash(domain(next)));saved.set("review",review.deepCopy());write(receipt,saved,true);}
            commit.save(id,expected,next);return result(id,requestId,expected+1,false);
        }
    }
    private ObjectNode result(String id,String request,int revision,boolean replay)throws Exception{ObjectNode out=workspace.state(id);out.putObject("setupResult").put("requestId",request).put("committedRevision",revision).put("replayed",replay);return out;}
}
