package org.finos.cdm.author.function;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
import org.finos.cdm.author.function.RuneFunctions.Failure;

/** Tests an immutable selection; never writes to a function's draft, approval or run store. */
public final class SavedFunctionTests {
    @FunctionalInterface interface Inspector { ObjectNode inspect(JsonNode reference) throws Exception; }
    @FunctionalInterface interface Executor { ObjectNode execute(JsonNode reference,ObjectNode inputs,Path artifacts) throws Exception; }
    private final Path root;
    private final Inspector inspector;
    private final Executor executor;
    public SavedFunctionTests(Path storage,NativeFunctionRevisions revisions)throws Exception {this(storage,revisions::inspect,revisions::execute);}
    SavedFunctionTests(Path storage,Inspector inspector,Executor executor)throws Exception {
        root=storage.toRealPath().resolve("saved-function-tests");safe(root);Files.createDirectories(root);this.inspector=inspector;this.executor=executor;
    }
    private ObjectNode selection(String id,int revision,JsonNode ref)throws Exception {
        uuid(id);closed(ref,"kind","functionId","featureProfile","revision","contentHash","dependencyLock");
        if(!ref.path("kind").asText().equals("definition")||!ref.path("functionId").asText().equals(id)||!ref.path("revision").isInt()||revision<1||ref.path("revision").asInt()!=revision)
            throw new Failure(409,"PIN-001","Test the exact saved revision currently displayed.");
        return inspector.inspect(ref);
    }
    private Path area(String id,int revision)throws Exception {uuid(id);if(revision<1)throw new Failure(400,"REF-001","Select a positive saved revision.");Path dir=root.resolve(id).resolve(Integer.toString(revision));safe(dir);return dir;}
    public synchronized ObjectNode run(String id,int revision,JsonNode request)throws Exception {
        closed(request,"reference","requestId","inputs","expected");String runId=request.path("requestId").asText();uuid(runId);
        ObjectNode definition=selection(id,revision,request.path("reference"));
        if(!request.path("inputs").isObject())throw new Failure(400,"INPUT-001","Supply named test inputs.");
        LocalDefinitions.inputEnvelope(request.path("inputs"));
        if(request.hasNonNull("expected"))validateExpected(request.path("reference").path("featureProfile").asText(),request.path("expected"),definition.path("step").path("rune").path("output"),definition.path("step").path("rune").path("localTypes"));
        try(var channel=FileChannel.open(root.resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var ignored=channel.lock()){
            Path dir=area(id,revision),saved=dir.resolve("runs/"+runId+".json"),ticket=dir.resolve("requests/"+runId+".json");String requestHash=hash(request);
            if(Files.exists(saved)){ObjectNode prior=read(saved);if(!prior.path("requestHash").asText().equals(requestHash))throw new Failure(409,"CONFLICT-001","This test identity belongs to different values or another saved revision.");return prior;}
            if(Files.exists(ticket))throw new Failure(409,"RUNNING-001","This test was already started. Review its evidence before starting a new test.");
            ObjectNode record=object().put("schemaVersion","saved-function-test/1").put("runId",runId).put("requestHash",requestHash).put("savedRevision",revision).put("definitionHash",definition.path("definitionHash").asText()).put("createdAt",Instant.now().toString());
            record.set("reference",request.path("reference").deepCopy());record.putObject("definition").put("id",id).put("revision",revision).put("contentHash",request.path("reference").path("contentHash").asText());record.set("dependencyLock",request.path("reference").path("dependencyLock").deepCopy());record.set("inputs",request.path("inputs").deepCopy());record.put("inputHash",hash(request.path("inputs")));record.set("outputContract",definition.path("step").path("rune").path("output").deepCopy());record.set("localTypes",definition.path("step").path("rune").path("localTypes").deepCopy());if(request.has("expected"))record.set("expected",request.path("expected").deepCopy());
            write(ticket,record.deepCopy(),true);
            ObjectNode outcome;
            try{outcome=executor.execute(request.path("reference"),(ObjectNode)request.path("inputs").deepCopy(),dir.resolve("artifacts/"+runId));}
            catch(Failure f){outcome=object().put("status","FAILED").put("phase",Set.of("PIN-001","PROFILE-001","REF-001").contains(f.code)?"infrastructure":"input").put("code",f.code).put("message",f.getMessage()).put("ownerId",f.owner);}
            catch(Exception e){outcome=object().put("status","FAILED").put("phase","infrastructure").put("code","EXECUTION-001").put("message",Objects.toString(e.getMessage(),"The native test could not complete."));}
            record.set("outcome",outcome);
            if(outcome.path("status").asText().equals("COMPLETED")&&request.has("expected"))record.set("comparison",comparison(record,request.path("expected")));
            write(saved,record,true);return read(saved);
        }
    }
    public synchronized ObjectNode compare(String id,int revision,JsonNode request)throws Exception {
        try(var channel=FileChannel.open(root.resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var ignored=channel.lock()){
        closed(request,"reference","runId","expected");selection(id,revision,request.path("reference"));String runId=request.path("runId").asText();uuid(runId);
        if(!request.has("expected"))throw new Failure(400,"INPUT-001","Supply or explicitly remove the expected result.");
        ObjectNode run=read(area(id,revision).resolve("runs/"+runId+".json"));if(!run.path("reference").equals(request.path("reference")))throw new Failure(409,"PIN-001","The result belongs to another saved revision.");
        ObjectNode result=comparison(run,request.path("expected"));write(area(id,revision).resolve("comparisons/"+result.path("id").asText()+".json"),result,true);return result;
        }
    }
    private static void validateExpected(String profile,JsonNode expected,JsonNode output,JsonNode locals){switch(profile){
        case "native-number-addition/1"->RuneFunctions.decimal(expected,"expected");
        case "native-scalars/2"->ScalarDefinitions.expected(expected,output);
        case "native-structures/3"->StructuredDefinitions.expected(expected,output,locals);
        case "native-collections/4"->CollectionDefinitions.expected(expected,output,locals);
        case "native-local/5","native-general/6","native-connected/7","native-connected/9"->LocalDefinitions.expected(expected,output,locals);
        default->throw new Failure(400,"PROFILE-001","Unsupported saved function profile.");
    }}
    static ObjectNode comparison(ObjectNode run,JsonNode expected){
        if(!run.path("outcome").path("status").asText().equals("COMPLETED"))throw new Failure(400,"RUN-001","A completed test is required.");
        ObjectNode result=object().put("id",UUID.randomUUID().toString()).put("runId",run.path("runId").asText()).put("supplied",!expected.isNull()).put("createdAt",Instant.now().toString());result.set("reference",run.path("reference").deepCopy());
        boolean same=true;if(!expected.isNull()){
            String profile=run.path("reference").path("featureProfile").asText(),type=run.path("outputContract").path("type").asText();JsonNode locals=run.path("localTypes"),outcome=run.path("outcome");validateExpected(profile,expected,run.path("outputContract"),locals);result.set("expected",expected.deepCopy());
            if(profile.equals("native-number-addition/1"))same=RuneFunctions.decimal(outcome.path("actual"),"result").compareTo(RuneFunctions.decimal(expected,"expected"))==0;
            else {same=outcome.path("present").asBoolean()==expected.path("present").asBoolean();if(same&&expected.path("present").asBoolean())same=switch(profile){
                case "native-scalars/2"->Set.of("number","int").contains(type)?RuneFunctions.decimal(outcome.path("actual"),"result").compareTo(RuneFunctions.decimal(expected.path("value"),"expected"))==0:outcome.path("actual").equals(expected.path("value"));
                case "native-structures/3"->StructuredDefinitions.equal(outcome.path("actual"),expected.path("value"),type,locals);
                case "native-collections/4"->CollectionDefinitions.equal(outcome.path("actual"),expected.path("value"),type,locals);
                default->LocalDefinitions.equal(outcome.path("actual"),expected.path("value"),type,locals);
            };}
        }return result.put("passed",same);
    }
}
