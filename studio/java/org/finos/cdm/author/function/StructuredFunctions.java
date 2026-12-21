package org.finos.cdm.author.function;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.io.IOException;
import org.finos.cdm.author.function.RuneFunctions.Failure;
import java.math.BigDecimal;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/** Native Step/package workspace. No catalogue or AEL services and no expression evaluator. */
public final class StructuredFunctions {
    private static final ObjectMapper J=new ObjectMapper();
    private static final Map<Path,Object> MONITORS=new ConcurrentHashMap<>();
    private final Path root;
    private final StructuredRuneExecution nativeExecution;
    private final Executor executor;
    @FunctionalInterface public interface Executor {ObjectNode execute(ObjectNode executable,ObjectNode inputs,Path artifacts)throws Exception;}
    @FunctionalInterface private interface Work<T>{T run()throws Exception;}
    public StructuredFunctions(Path storage,Path repository)throws Exception{this(storage,repository,null);}
    /** Executor injection is for focused tests; the HTTP application always uses the pinned native executor. */
    public StructuredFunctions(Path storage,Path repository,Executor executor)throws Exception {
        Path selected=storage.toAbsolutePath().normalize();if(Files.isSymbolicLink(selected))throw new IOException("Workspace symlinks are unsupported");Files.createDirectories(selected);
        this.root=selected.toRealPath().resolve("native-structured-functions");safe(root);Files.createDirectories(root);
        this.nativeExecution=new StructuredRuneExecution(repository);this.executor=executor==null?nativeExecution::execute:executor;
    }
    private <T>T guarded(Work<T> work)throws Exception {
        synchronized(MONITORS.computeIfAbsent(root,k->new Object())) {
            safe(root);try(var channel=FileChannel.open(root.resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var ignored=channel.lock()){return work.run();}
        }
    }
    private static void safe(Path p)throws IOException {for(Path v=p;v!=null;v=v.getParent())if(Files.isSymbolicLink(v))throw new IOException("Workspace symlinks are unsupported");}
    private Path area(String id)throws IOException {uuid(id);Path p=root.resolve(id);safe(p);return p;}
    private static void uuid(String id){try{if(!UUID.fromString(id).toString().equals(id))throw new Exception();}catch(Exception e){throw new Failure(400,"IDENTITY-001","A valid stable identity is required.");}}
    private static ObjectNode obj(){return J.createObjectNode();}
    private static ArrayNode arr(){return J.createArrayNode();}
    public static String fingerprint(JsonNode n){return NativeRuneExecution.hash(canonical(n).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));}
    private static JsonNode canonical(JsonNode n){if(n.isObject()){ObjectNode r=obj();List<String> keys=new ArrayList<>();n.fieldNames().forEachRemaining(keys::add);Collections.sort(keys);for(String k:keys)r.set(k,canonical(n.get(k)));return r;}if(n.isArray()){ArrayNode r=arr();n.forEach(v->r.add(canonical(v)));return r;}return n;}
    private static ObjectNode sealed(ObjectNode n){n.remove("contentHash");n.put("contentHash",fingerprint(n));return n;}
    private static void write(Path p,ObjectNode n,boolean immutable)throws Exception {
        safe(p);Files.createDirectories(p.getParent());if(immutable&&Files.exists(p))throw new Failure(409,"CONFLICT-001","This immutable record already exists.");
        byte[] bytes=J.writeValueAsBytes(sealed(n));if(bytes.length>4_194_304)throw new Failure(400,"LIMIT-001","This scalar record exceeds the 4 MiB workspace limit. Your saved revision is preserved.");
        Path pending=p.resolveSibling("."+UUID.randomUUID()+".tmp");
        try{Files.write(pending,bytes,StandardOpenOption.CREATE_NEW);Files.move(pending,p,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);}finally{Files.deleteIfExists(pending);}
    }
    private static ObjectNode read(Path p)throws Exception {
        safe(p);if(!Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS))throw new Failure(404,"REF-001","The saved record is unavailable.");
        if(Files.size(p)>4_194_304)throw new Failure(400,"RECORD-001","Saved scalar record exceeds the 4 MiB workspace limit.");
        ObjectNode n=(ObjectNode)J.readTree(p.toFile());String h=n.path("contentHash").asText();ObjectNode copy=n.deepCopy();copy.remove("contentHash");
        if(!h.equals(fingerprint(copy)))throw new Failure(409,"PIN-001","Saved record integrity differs from its exact pin.");return n;
    }
    private static List<ObjectNode> records(Path p)throws Exception {
        if(!Files.exists(p))return List.of();safe(p);List<ObjectNode> r=new ArrayList<>();try(var files=Files.list(p)){for(Path f:files.filter(v->v.getFileName().toString().endsWith(".json")).toList())r.add(read(f));}
        r.sort(Comparator.<ObjectNode,Instant>comparing(n->Instant.parse(n.path("createdAt").asText())).thenComparing(n->n.path("contentHash").asText()));return r;
    }
    private static ObjectNode last(List<ObjectNode> rows){return rows.isEmpty()?null:rows.get(rows.size()-1);}
    private static void closed(JsonNode n,String...keys){if(!n.isObject())throw new Failure(400,"SCHEMA-001","A structured record is required.");Set<String> allowed=Set.of(keys);n.fieldNames().forEachRemaining(k->{if(!allowed.contains(k))throw new Failure(400,"SCHEMA-001","Unsupported field: "+k);});}
    private static String text(JsonNode n,int max){if(!n.isTextual()||n.asText().length()>max)throw new Failure(400,"INPUT-001","Use supported text values.");return n.asText();}
    public static BigDecimal decimal(JsonNode n,String owner){
        if(!n.isTextual()||n.asText().length()>2102||!n.asText().strip().matches("[-+]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)"))throw new Failure(400,"NUMBER-001","Enter a Number, such as 2 or 0.1.",owner);
        BigDecimal d=new BigDecimal(n.asText().strip());if(d.stripTrailingZeros().precision()>1000||Math.abs(d.scale())>1000)throw new Failure(400,"LIMIT-001","Use a Number with at most 1000 significant digits and decimal places.",owner);return d;
    }
    private static void own(JsonNode id,Set<String> ids){String s=id.asText();uuid(s);if(!ids.add(s))throw new Failure(400,"IDENTITY-001","Duplicate declaration or expression identity.",s);}
    public static ArrayNode findings(JsonNode step){return StructuredDefinitions.analyse(step).findings();}
    private static Map<String,String> identityRoles(JsonNode step){return StructuredDefinitions.roles(step);}
    private static void registerIdentities(ObjectNode draft){ObjectNode owners=draft.has("identityOwners")?(ObjectNode)draft.path("identityOwners"):draft.putObject("identityOwners");for(var role:identityRoles(draft.path("step")).entrySet())owners.putObject(role.getKey()).put("owner",role.getValue()).put("lastSeenRevision",draft.path("editRevision").asInt());}
    private ObjectNode draft(String id)throws Exception{ObjectNode d=read(area(id).resolve("draft.json"));if(!d.path("schemaVersion").asText().equals("rune-function-draft/3"))throw new Failure(409,"PROFILE-001","Saved scalar profile is unsupported.");if(!d.path("id").asText().equals(id)||!d.path("step").path("id").asText().equals(id))throw new Failure(409,"PIN-001","Draft identity mismatch.");findings(d.path("step"));return d;}
    public ObjectNode create(JsonNode request)throws Exception{return guarded(()->{
        closed(request,"name");String id=UUID.randomUUID().toString();ObjectNode d=obj().put("schemaVersion","rune-function-draft/3").put("id",id).put("editRevision",1);ObjectNode step=d.putObject("step").put("id",id).put("name",request.has("name")?text(request.path("name"),120):"Untitled function").put("purpose",request.has("name")?request.path("name").asText():"");
        ObjectNode r=step.putObject("rune");r.putArray("inputs");r.putArray("localTypes");r.putArray("aliases");r.putArray("conditions");r.putArray("postconditions");String output=UUID.randomUUID().toString();r.set("output",newPort(output,"Result"));ObjectNode set=r.putObject("set").put("id",UUID.randomUUID().toString()).put("target",output);set.set("expression",obj().put("nodeId",UUID.randomUUID().toString()).put("kind","hole"));findings(step);registerIdentities(d);write(area(id).resolve("draft.json"),d,true);return stateUnlocked(id);
    });}
    public static ObjectNode newPort(String id,String name){return obj().put("id",id).put("name",name).put("type","number").put("min",1).put("max",1);}
    public ArrayNode list()throws Exception{return guarded(()->{ArrayNode out=arr();try(var dirs=Files.list(root)){for(Path p:dirs.filter(Files::isDirectory).sorted().toList()){if(!p.getFileName().toString().matches("[a-f0-9-]{36}"))continue;ObjectNode s=stateUnlocked(p.getFileName().toString());ObjectNode row=out.addObject().put("id",s.path("id").asText()).put("name",s.path("step").path("name").asText()).put("approved",s.has("approval"));row.put("editRevision",s.path("editRevision").asInt());}}return out;});}
    public ObjectNode state(String id)throws Exception{return guarded(()->stateUnlocked(id));}
    private ObjectNode stateUnlocked(String id)throws Exception {
        ObjectNode d=draft(id);d.remove("contentHash");var analysis=StructuredDefinitions.analyse(d.path("step"));d.set("findings",analysis.findings());d.set("expressionTypes",analysis.types());d.put("featureProfile","native-structures/3");d.put("definitionHash",fingerprint(d.path("step")));
        Path a=area(id);if(Files.exists(a.resolve("layout.json")))d.set("layout",read(a.resolve("layout.json")).path("layout"));
        ObjectNode run=last(records(a.resolve("runs")));if(run!=null){d.set("lastRun",run);ObjectNode comparison=latestComparison(a,run.path("runId").asText());if(comparison!=null)d.set("comparison",comparison);}
        ArrayNode examples=d.putArray("examples");for(ObjectNode example:records(a.resolve("examples")))examples.add(example);
        for(ObjectNode approval:records(a.resolve("approvals")))if(approval.path("definitionHash").asText().equals(d.path("definitionHash").asText())&&approval.path("draftRevision").asInt()==d.path("editRevision").asInt()&&approval.path("dependencyLock").equals(nativeExecution.lock()))d.set("approval",approval);
        return d;
    }
    private static void expected(ObjectNode d,JsonNode request){if(!request.path("expectedDraftRevision").isInt()||d.path("editRevision").asInt()!=request.path("expectedDraftRevision").asInt())throw new Failure(409,"CONFLICT-001","A newer draft was saved. Your local edits are retained; reopen explicitly to use that version.");}
    public ObjectNode save(String id,JsonNode request)throws Exception{return guarded(()->{
        closed(request,"expectedDraftRevision","step","restoredFrom");ObjectNode d=draft(id);expected(d,request);JsonNode step=request.path("step");findings(step);if(!step.path("id").asText().equals(id))throw new Failure(400,"IDENTITY-001","The function identity cannot change.");
        JsonNode restoration=request.has("restoredFrom")?request.path("restoredFrom"):obj();if(!restoration.isObject())throw new Failure(400,"IDENTITY-001","Undo must identify the original draft records.");
        Map<String,String> old=identityRoles(d.path("step")),next=identityRoles(step);JsonNode owners=d.path("identityOwners");
        for(var role:next.entrySet())if(owners.has(role.getKey())){
            if(!owners.path(role.getKey()).path("owner").asText().equals(role.getValue()))throw new Failure(400,"IDENTITY-001","An identity cannot be assigned to another owning record.",role.getKey());
            if(!old.containsKey(role.getKey())){JsonNode rev=restoration.get(role.getKey());if(rev==null||!rev.isInt()||rev.asInt()<1||rev.asInt()>d.path("editRevision").asInt())throw new Failure(400,"IDENTITY-001","Removed identities cannot be recycled; Undo must reference their original draft.",role.getKey());ObjectNode historical=read(area(id).resolve("draft-history/"+rev.asInt()+".json"));if(!role.getValue().equals(identityRoles(historical.path("step")).get(role.getKey())))throw new Failure(400,"IDENTITY-001","Undo does not identify the original owning record.",role.getKey());}
        }
        Path history=area(id).resolve("draft-history/"+d.path("editRevision").asInt()+".json");if(!Files.exists(history))write(history,d.deepCopy(),true);else if(!read(history).path("contentHash").equals(d.path("contentHash")))throw new Failure(409,"PIN-001","Draft history differs from its original record.");
        d.set("step",step.deepCopy());d.put("editRevision",d.path("editRevision").asInt()+1);registerIdentities(d);write(area(id).resolve("draft.json"),d,false);return stateUnlocked(id);
    });}
    public ObjectNode layout(String id,JsonNode request)throws Exception{return guarded(()->{
        closed(request,"layout");ObjectNode d=draft(id);JsonNode layout=request.path("layout");closed(layout,"arrangement","order");if(!Set.of("roomy","compact").contains(layout.path("arrangement").asText()))throw new Failure(400,"INPUT-001","Choose a supported layout.");
        if(layout.has("order")){if(!layout.path("order").isArray())throw new Failure(400,"INPUT-001","A presentation order is required.");Set<String> available=new HashSet<>(),seen=new HashSet<>();for(JsonNode p:d.path("step").path("rune").path("inputs"))available.add(p.path("id").asText());for(JsonNode p:layout.path("order"))if(!p.isTextual()||!available.contains(p.asText())||!seen.add(p.asText()))throw new Failure(400,"IDENTITY-001","Layout must reference distinct existing inputs.");}
        write(area(id).resolve("layout.json"),obj().set("layout",layout),false);return stateUnlocked(id);
    });}
    private ObjectNode executable(String id,ObjectNode d)throws Exception {
        Path a=area(id);ObjectNode lock=nativeExecution.lock(),latest=null;int revision=0;
        for(ObjectNode n:records(a.resolve("definitions")))if(n.path("revision").asInt()>revision){latest=n;revision=n.path("revision").asInt();}
        if(latest!=null&&latest.path("step").equals(d.path("step"))&&latest.path("dependencyLock").equals(lock))return latest;
        ObjectNode n=obj().put("schemaVersion","author-definition/0.3").put("language","Rune").put("packageId",id).put("revision",revision+1).put("createdAt",Instant.now().toString());n.putObject("rootDefinition").put("kind","StepDefinition").put("id",id);n.set("step",d.path("step").deepCopy());n.set("dependencyLock",lock);write(a.resolve("definitions/"+(revision+1)+".json"),n,true);return n;
    }
    public ObjectNode run(String id,JsonNode request)throws Exception {
        closed(request,"expectedDraftRevision","definitionHash","requestId","inputs","expected");String runId=request.path("requestId").asText();uuid(runId);StructuredDefinitions.inputEnvelope(request.path("inputs"));
        ObjectNode ticket=guarded(()->{
            ObjectNode d=draft(id);expected(d,request);if(!fingerprint(d.path("step")).equals(request.path("definitionHash").asText()))throw new Failure(409,"CONFLICT-001","The function changed before this run.");
            ArrayNode findings=findings(d.path("step"));if(!findings.isEmpty())throw new Failure(400,"INCOMPLETE-001",findings.get(0).path("message").asText(),findings.get(0).path("ownerId").asText());
            if(request.has("expected")&&!request.path("expected").isNull())StructuredDefinitions.expected(request.path("expected"),d.path("step").path("rune").path("output"),d.path("step").path("rune").path("localTypes"));
            Path a=area(id),saved=a.resolve("runs/"+runId+".json");String requestHash=fingerprint(request);
            if(Files.exists(saved)){ObjectNode prior=read(saved);if(!prior.path("requestHash").asText().equals(requestHash))throw new Failure(409,"CONFLICT-001","Run identity already belongs to another request.");if(prior.hasNonNull("expected")&&prior.path("outcome").path("status").asText().equals("COMPLETED")&&latestComparison(a,runId)==null)compareUnlocked(id,prior,prior.path("expected"));return obj().set("previous",prior);}
            if(Files.exists(a.resolve("requests/"+runId+".json")))throw new Failure(409,"RUNNING-001","This exact run is already in progress; it will remain in Run details.");
            ObjectNode e=executable(id,d),t=obj().put("runId",runId).put("requestHash",requestHash).put("definitionHash",fingerprint(d.path("step"))).put("draftRevision",d.path("editRevision").asInt());t.set("executable",e);t.set("inputs",request.path("inputs").deepCopy());if(request.has("expected"))t.set("expected",request.path("expected"));write(a.resolve("requests/"+runId+".json"),t,true);return t;
        });
        if(ticket.has("previous"))return (ObjectNode)ticket.path("previous");
        ObjectNode outcome;
        try {
            StructuredDefinitions.validateInputs(ticket.path("executable").path("step"),ticket.path("inputs"));
            outcome=executor.execute((ObjectNode)ticket.path("executable"),(ObjectNode)ticket.path("inputs"),area(id).resolve("artifacts/"+runId));
            if(outcome.path("status").asText().equals("COMPLETED")) {
                JsonNode contract=ticket.path("executable").path("step").path("rune").path("output");
                if(!outcome.path("present").isBoolean()||!outcome.path("outputType").asText().equals(contract.path("type").asText()))throw new IllegalStateException("Native output contract differs from the saved declaration");
                if(outcome.path("present").asBoolean())StructuredDefinitions.value(outcome.path("actual"),contract.path("type").asText(),contract.path("id").asText(),ticket.path("executable").path("step").path("rune").path("localTypes"),0);
                else if(contract.path("min").asInt()!=0)throw new IllegalStateException("Required native result is absent");
            }
        }catch(Failure f){outcome=obj().put("status","FAILED").put("phase","input").put("code",f.code).put("message",f.getMessage()).put("ownerId",f.owner);}
        catch(Exception e){outcome=obj().put("status","FAILED").put("phase","infrastructure").put("code","EXECUTION-001").put("message",Objects.toString(e.getMessage(),"The native run could not complete."));}
        ObjectNode run=ticket.deepCopy();run.remove("executable");ObjectNode definition=(ObjectNode)ticket.path("executable");run.put("schemaVersion","rune-function-run/3").put("createdAt",Instant.now().toString());run.putObject("definition").put("id",id).put("revision",definition.path("revision").asInt()).put("contentHash",definition.path("contentHash").asText());run.set("dependencyLock",definition.path("dependencyLock"));run.set("outputContract",definition.path("step").path("rune").path("output"));run.set("inputContract",definition.path("step").path("rune").path("inputs"));run.set("localTypes",definition.path("step").path("rune").path("localTypes"));run.set("outcome",outcome);run.put("inputHash",fingerprint(ticket.path("inputs")));
        return guarded(()->{write(area(id).resolve("runs/"+runId+".json"),run,true);if(ticket.has("expected")&&run.path("outcome").path("status").asText().equals("COMPLETED"))compareUnlocked(id,run,ticket.path("expected"));return read(area(id).resolve("runs/"+runId+".json"));});
    }
    private ObjectNode latestComparison(Path a,String runId)throws Exception {ObjectNode found=null;for(ObjectNode c:records(a.resolve("comparisons")))if(c.path("runId").asText().equals(runId))found=c;return found;}
    private ObjectNode compareUnlocked(String id,ObjectNode run,JsonNode expected)throws Exception {
        if(!run.path("outcome").path("status").asText().equals("COMPLETED"))throw new Failure(400,"RUN-001","An actual successful run is required.");
        String key=UUID.randomUUID().toString();ObjectNode c=obj().put("id",key).put("runId",run.path("runId").asText()).put("runHash",run.path("contentHash").asText()).put("createdAt",Instant.now().toString()).put("supplied",!expected.isNull());
        if(!expected.isNull()) {
            StructuredDefinitions.expected(expected,run.path("outputContract"),run.path("localTypes"));c.set("expected",expected);
            boolean present=run.path("outcome").path("present").asBoolean(),same=present==expected.path("present").asBoolean();
            if(same&&present){JsonNode actual=run.path("outcome").path("actual"),wanted=expected.path("value");same=StructuredDefinitions.equal(actual,wanted,run.path("outputContract").path("type").asText(),run.path("localTypes"));}
            c.put("passed",same);
        }else c.put("passed",true);
        write(area(id).resolve("comparisons/"+key+".json"),c,true);return c;
    }
    public ObjectNode compare(String id,JsonNode request)throws Exception{return guarded(()->{
        closed(request,"runId","expected");uuid(request.path("runId").asText());if(!request.has("expected"))throw new Failure(400,"INPUT-001","Supply or explicitly remove the expected result.");return compareUnlocked(id,read(area(id).resolve("runs/"+request.path("runId").asText()+".json")),request.path("expected"));
    });}
    public ObjectNode approve(String id,JsonNode request)throws Exception{return guarded(()->{
        closed(request,"runId","comparisonId","expectedDraftRevision","definitionHash","requestId");String key=request.path("requestId").asText(),runId=request.path("runId").asText();uuid(key);uuid(runId);Path a=area(id),target=a.resolve("approvals/"+key+".json");
        if(Files.exists(target)){ObjectNode prior=read(target);if(!prior.path("requestHash").asText().equals(fingerprint(request)))throw new Failure(409,"CONFLICT-001","Approval identity already belongs to another request.");return prior;}
        ObjectNode d=draft(id);expected(d,request);String hash=fingerprint(d.path("step"));ObjectNode run=read(a.resolve("runs/"+runId+".json"));
        if(!hash.equals(request.path("definitionHash").asText())||!hash.equals(run.path("definitionHash").asText())||d.path("editRevision").asInt()!=run.path("draftRevision").asInt())throw new Failure(409,"STALE-001","Run this current function revision before approving it.");
        ObjectNode definition=read(a.resolve("definitions/"+run.path("definition").path("revision").asInt()+".json"));
        if(!run.path("definition").path("contentHash").equals(definition.path("contentHash"))||!run.path("dependencyLock").equals(definition.path("dependencyLock"))||!definition.path("dependencyLock").equals(nativeExecution.lock()))throw new Failure(409,"PIN-001","The run no longer matches the exact saved dependency/artifact contract.");
        if(!run.path("outcome").path("status").asText().equals("COMPLETED")||!run.path("outcome").path("artifactHash").asText().matches("[a-f0-9]{64}")||!run.path("outcome").path("isolation").path("cleanup").path("removed").asBoolean())throw new Failure(400,"RUN-001","A successful native run with verified evidence is required.");
        ObjectNode comparison=latestComparison(a,runId);if(comparison==null&&run.hasNonNull("expected"))throw new Failure(409,"EVIDENCE-001","The expected-result comparison was not stored. Apply or explicitly remove it before approval.");
        if(comparison!=null&&!comparison.path("runHash").equals(run.path("contentHash")))throw new Failure(409,"PIN-001","Comparison evidence belongs to a different run.");
        String selected=request.path("comparisonId").asText("");if((comparison==null&&!selected.isEmpty())||(comparison!=null&&!comparison.path("id").asText().equals(selected)))throw new Failure(409,"STALE-001","Review the latest expected-result comparison before approval.");
        if(comparison!=null&&!comparison.path("passed").asBoolean())throw new Failure(400,"ASSERTION-001","The selected expected result must pass or be explicitly removed.");
        ObjectNode approval=obj().put("schemaVersion","rune-function-approval/3").put("id",key).put("requestHash",fingerprint(request)).put("createdAt",Instant.now().toString()).put("actor","local owner").put("runId",runId).put("runHash",run.path("contentHash").asText()).put("definitionHash",hash).put("draftRevision",d.path("editRevision").asInt()).put("purpose",d.path("step").path("purpose").asText());approval.set("definition",run.path("definition"));approval.set("dependencyLock",run.path("dependencyLock"));if(comparison!=null)approval.put("comparisonId",comparison.path("id").asText()).put("comparisonHash",comparison.path("contentHash").asText());write(target,approval,true);return approval;
    });}
    public ObjectNode example(String id,JsonNode request)throws Exception{return guarded(()->{closed(request,"runId");String runId=request.path("runId").asText();uuid(runId);ObjectNode run=read(area(id).resolve("runs/"+runId+".json"));ObjectNode e=obj().put("id",UUID.randomUUID().toString()).put("createdAt",Instant.now().toString()).put("runId",runId);e.set("definition",run.path("definition"));e.set("inputs",run.path("inputs"));e.set("inputContract",run.path("inputContract"));e.set("outputContract",run.path("outputContract"));e.set("localTypes",run.path("localTypes"));ObjectNode c=latestComparison(area(id),runId);if(c!=null)e.set("comparison",c);write(area(id).resolve("examples/"+e.path("id").asText()+".json"),e,true);return e;});}
}
