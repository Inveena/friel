package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** A person's acceptance of one recorded example. This is not approval of a reusable function or export. */
public final class ScenarioResultReviews {
    private ContractTests contractTests;
    public ScenarioResultReviews withContractTests(ContractTests tests){this.contractTests=tests;return this;}
    private final Path root;
    private final ComposerWorkflowApi composer;
    private final WorkflowService workflows;
    public ScenarioResultReviews(Path storage,ComposerWorkflowApi composer,WorkflowService workflows){
        this.root=storage.resolve("test-result-reviews");this.composer=composer;this.workflows=workflows;
    }
    private Path receipt(String id,String version,String run){
        if(!version.matches("[0-9a-f]{64}"))throw failure("PIN-001","A saved version is required.");
        return root.resolve(uuid(id)).resolve(version).resolve(uuid(run)+".json");
    }
    private static boolean eligible(JsonNode run){
        return "COMPLETED".equals(run.path("status").asText())&&!run.hasNonNull("simulation")&&!run.path("simulated").asBoolean()
            &&run.path("expectation").isObject()&&run.path("finalOutput").isObject()&&"MATCHES".equals(run.path("comparison").path("status").asText());
    }
    public synchronized ObjectNode handle(String method,String kind,String id,String runId,JsonNode request)throws Exception{
        uuid(id);uuid(runId);boolean modern="composer-workflow".equals(kind);
        if(!modern&&!"workflow".equals(kind))throw failure("INPUT-001","Choose the saved workflow that was tested.");
        boolean write="POST".equals(method);if(!write&&!"GET".equals(method))throw failure("INPUT-001","Unsupported test review action.");
        closed(request,write?new String[]{"definitionHash","runHash"}:new String[0]);
        JsonNode saved=(modern?composer.current(id):workflows.view(id)).path("definition");
        JsonNode run=modern?composer.handle("GET",id+"/runs/"+runId,object()):workflows.status(id,runId);
        if(!runId.equals(run.path("runId").asText())||!id.equals(run.path("workflowId").asText()))throw failure("PIN-001","This result belongs to another test.");
        boolean current=saved.equals(run.path("definition"));String version=run.path("definition").path("contentHash").asText();
        ObjectNode answer=object().put("eligible",current&&eligible(run)).put("approved",false)
            .put("currentDefinition",current).put("definitionHash",version).put("runId",runId);
        // Historical acceptance is checked against the recorded version. Only a
        // current matching result may receive a new acceptance.
        if(write&&!answer.path("eligible").asBoolean())throw failure("REVIEW-001","Use a matching test result for the current saved version.");
        if(!eligible(run))return answer;
        ArrayNode covered=answer.putArray("covered");for(JsonNode row:run.path("components"))if("COMPLETED".equals(row.path("status").asText()))covered.add(row.path("occurrenceId").asText());
        String runHash=run.path("contentHash").asText();if(covered.isEmpty()||!runHash.matches("[a-f0-9]{64}")){if(write)throw failure("REVIEW-001","This test has no verified completed steps.");return answer.put("eligible",false);}
        if(write&&(!version.equals(request.path("definitionHash").asText())||!runHash.equals(request.path("runHash").asText())))throw failure("CONFLICT-001","The displayed test changed. Open its recorded result again.");
        Path p=receipt(id,version,runId);safe(p);
        if(write&&!Files.exists(p)){ObjectNode record=object().put("schema","test-result-review/1").put("workflowId",id).put("definitionHash",version).put("runId",runId).put("runHash",runHash).put("acceptedAt",Instant.now().toString());record.set("covered",covered.deepCopy());write(p,record,true);}
        if(Files.exists(p)){JsonNode r=read(p);if(!id.equals(r.path("workflowId").asText())||!version.equals(r.path("definitionHash").asText())||!runId.equals(r.path("runId").asText())||!runHash.equals(r.path("runHash").asText())||!covered.equals(r.path("covered")))throw failure("PIN-001","The review could not be verified.");answer.put("approved",true).put("acceptedAt",r.path("acceptedAt").asText());}
        return answer;
    }
    public Set<String> covered(String kind,String id,JsonNode definition)throws Exception{
        String version=definition.path("contentHash").asText();Path dir=receipt(id,version,id).getParent();safe(dir);
        Set<String> named=contractTests==null?Set.of():contractTests.covered(kind,id,definition);
        if(!Files.isDirectory(dir,LinkOption.NOFOLLOW_LINKS))return named;
        Set<String> covered=new HashSet<>(named);int total=definition.path("steps").size();
        try(DirectoryStream<Path> files=Files.newDirectoryStream(dir,"*.json")){
            for(Path file:files){String n=file.getFileName().toString();ObjectNode answer=handle("GET",kind,id,n.substring(0,n.length()-5),object());
                if(answer.path("approved").asBoolean()&&answer.path("currentDefinition").asBoolean())answer.path("covered").forEach(item->covered.add(item.asText()));
                if(covered.size()==total)break;}
        }return covered;
    }
}
