package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Contractual questions with immutable case history, pinned to a saved definition. */
public final class ContractReviewCases {
    private final Path root;
    private final FrameworkInputStore inputs;
    private final ComposerWorkflowApi workflows;

    public ContractReviewCases(Path storage, ComposerWorkflowApi workflows) throws Exception {
        root=storage.toRealPath().resolve("contract-review-cases");
        inputs=new FrameworkInputStore(storage);
        this.workflows=workflows;
    }

    private ObjectNode definition(String id,String expected) throws Exception {
        ObjectNode current=(ObjectNode)workflows.current(uuid(id)).path("definition").deepCopy();
        if(expected!=null&&!expected.equals(current.path("contentHash").asText()))
            throw new org.finos.cdm.author.function.RuneFunctions.Failure(409,"REVIEW-STALE","The contract version changed. Reopen the review for this version.");
        return current;
    }

    private Path area(String id) throws Exception {Path p=root.resolve(uuid(id));safe(p);return p;}
    private static String text(JsonNode value,int maximum) {
        if(!value.isTextual()||value.asText().isBlank()||value.asText().length()>maximum)
            throw failure("REVIEW-INPUT","Supply a bounded question, explanation or supporting provision.");
        return value.asText().strip();
    }

    private ObjectNode latest(Path directory) throws Exception {
        safe(directory);int revision=0;
        if(Files.isDirectory(directory))try(var paths=Files.list(directory)) {
            revision=paths.map(p->p.getFileName().toString()).filter(n->n.matches("[1-9][0-9]*\\.json"))
                .mapToInt(n->Integer.parseInt(n.substring(0,n.length()-5))).max().orElse(0);
        }
        return revision==0?object():read(directory.resolve(revision+".json"));
    }

    public ObjectNode list(String id) throws Exception {
        ObjectNode definition=definition(id,null),result=object().put("definitionHash",definition.path("contentHash").asText());
        ArrayNode cases=result.putArray("cases"),questions=result.putArray("questions");Path directory=area(id);
        if(Files.isDirectory(directory))try(var paths=Files.list(directory)) {
            for(Path path:paths.filter(Files::isDirectory).sorted().limit(1000).toList()) {
                ObjectNode row=latest(path);
                if(!row.isEmpty()) {row.put("currentVersion",row.path("definitionHash").equals(definition.path("contentHash")));cases.add(row);}
            }
        }
        ObjectNode plan=inputs.plan(definition);
        for(JsonNode step:definition.path("steps")) {
            JsonNode note=plan.path("components").path(step.path("occurrenceId").asText());
            if(!note.path("authoringPolicy").asText().equals("declared-inputs/2")||!step.path("kind").asText().equals("placeholder"))continue;
            int index=0;for(JsonNode rule:note.path("unresolvedRules")){boolean exists=false;for(JsonNode item:cases)if(item.path("currentVersion").asBoolean()&&item.path("occurrenceId").equals(step.path("occurrenceId"))&&item.path("ruleIndex").asInt()==index&&item.path("runId").asText().isBlank())exists=true;if(exists){index++;continue;}questions.addObject()
                .put("occurrenceId",step.path("occurrenceId").asText()).put("name",step.path("name").asText())
                .put("ruleIndex",index++).put("question",rule.asText());}
        }
        return result;
    }

    private static void sampleSummary(JsonNode value,JsonNode port,JsonNode locals,String label,ArrayNode result,int depth) {
        if(depth>16||result.size()>4096)throw failure("REVIEW-LIMIT","The test input summary exceeds the supported size.");
        if(value.isArray()){if(value.isEmpty())result.addObject().put("name",label).put("value","Empty list");for(int i=0;i<value.size();i++)sampleSummary(value.get(i),port,locals,label+" ["+(i+1)+"]",result,depth+1);return;}
        if(value.isMissingNode()||value.isNull()){result.addObject().put("name",label).put("value","Not supplied");return;}
        String type=org.finos.cdm.author.function.LocalTypes.base(port.path("type").asText(),locals);JsonNode declaration=org.finos.cdm.author.function.LocalTypes.declaration(locals,type);
        if(declaration!=null&&declaration.path("kind").asText().equals("record")){
            if(value.path("fields").isEmpty())result.addObject().put("name",label).put("value","Present record with no values");
            for(JsonNode field:declaration.path("fields"))if(value.path("fields").has(field.path("id").asText()))sampleSummary(value.path("fields").path(field.path("id").asText()),field,locals,label+" · "+field.path("name").asText(),result,depth+1);
        }else result.addObject().put("name",label).put("value",value.isBoolean()?(value.asBoolean()?"Yes":"No"):value.isValueNode()?value.asText():"Structured value");
    }

    public static ArrayNode ruleBindings(JsonNode preview,JsonNode step) {
        ArrayNode result=JSON.createArrayNode();List<JsonNode> guards=new ArrayList<>();
        for(JsonNode check:preview.path("ruleAssessments"))if(check.path("disposition").asText().equals("guard"))guards.add(check);
        JsonNode conditions=step.path("rune").path("conditions");int offset=conditions.size()-guards.size();
        if(offset<0)throw failure("REVIEW-RULE","The rule checks differ from their recorded conditions.");
        for(int i=0;i<guards.size();i++)result.addObject().put("ruleIndex",guards.get(i).path("ruleIndex").asInt())
            .put("conditionId",conditions.get(offset+i).path("id").asText()).put("question",guards.get(i).path("question").asText());
        return result;
    }

    private static boolean sameTestDefinition(JsonNode recorded,JsonNode current) {
        ObjectNode a=recorded.deepCopy(),b=current.deepCopy();a.remove(List.of("finalOutput","contentHash"));b.remove(List.of("finalOutput","contentHash"));return a.equals(b);
    }

    public ObjectNode testQuestions(String id,String runId) throws Exception {
        ObjectNode definition=definition(id,null);JsonNode run=workflows.handle("GET",id+"/runs/"+uuid(runId),object());
        ObjectNode result=object().put("definitionHash",definition.path("contentHash").asText());ArrayNode questions=result.putArray("questions");
        if(!sameTestDefinition(run.path("definition"),definition))return result;
        JsonNode plan=inputs.plan(definition);
        for(JsonNode summary:run.path("components")) {
            if(!Set.of("FAILED","REJECTED").contains(summary.path("status").asText()))continue;
            String occurrence=summary.path("occurrenceId").asText();JsonNode note=plan.path("components").path(occurrence);
            if(!note.path("authoringPolicy").asText().equals("declared-inputs/2"))continue;
            JsonNode row=workflows.handle("GET",id+"/runs/"+runId+"/components/"+occurrence,object());
            for(JsonNode binding:note.path("reviewBindings"))if(binding.path("conditionId").equals(row.path("outcome").path("ownerId")))
                questions.addObject().put("occurrenceId",occurrence).put("name",row.path("name").asText())
                    .put("ruleIndex",binding.path("ruleIndex").asInt()).put("question",binding.path("question").asText());
        }
        return result;
    }

    /** A test case can expose a missing contract rule. Tests enqueue a review only after explicit author confirmation. */
    public synchronized ObjectNode create(String id,JsonNode request) throws Exception {
        closed(request,"definitionHash","occurrenceId","ruleIndex","runId","sampleCaseConfirmed");
        ObjectNode definition=definition(id,request.path("definitionHash").asText());String occurrence=uuid(request.path("occurrenceId").asText());
        JsonNode note=inputs.plan(definition).path("components").path(occurrence);
        if(!note.path("authoringPolicy").asText().equals("declared-inputs/2"))throw failure("REVIEW-PROFILE","Use a contract created with declared inputs for this review workflow.");
        JsonNode step=null;for(JsonNode candidate:definition.path("steps"))if(candidate.path("occurrenceId").asText().equals(occurrence))step=candidate;
        if(step==null)throw failure("REVIEW-REF","The affected calculation is unavailable.");
        int index=request.path("ruleIndex").asInt(-1);
        if(!request.path("ruleIndex").isInt()||index<0||index>=note.path("unresolvedRules").size())throw failure("REVIEW-RULE","Select a recorded contractual question.");
        String runId=request.path("runId").asText(),question=text(note.path("unresolvedRules").get(index),1000);
        ObjectNode evidence=object();
        if(!runId.isBlank()) {
            if(!request.path("sampleCaseConfirmed").isBoolean()||!request.path("sampleCaseConfirmed").asBoolean())throw failure("REVIEW-FACTS","Confirm that these sample inputs represent a valid contract case before requesting review.");
            JsonNode run=workflows.handle("GET",id+"/runs/"+uuid(runId),object());
            if(!sameTestDefinition(run.path("definition"),definition))throw failure("REVIEW-STALE","Use a case for the current contract version.");
            JsonNode row=workflows.handle("GET",id+"/runs/"+runId+"/components/"+occurrence,object());
            boolean matched=false;for(JsonNode binding:note.path("reviewBindings"))if(binding.path("ruleIndex").asInt()==index&&binding.path("conditionId").equals(row.path("outcome").path("ownerId")))matched=true;
            if(!Set.of("FAILED","REJECTED").contains(row.path("status").asText())||!matched)
                throw failure("REVIEW-RULE","Select the contractual question exposed by this test.");
            evidence.set("runHash",run.path("contentHash"));evidence.set("inputs",row.path("inputs"));evidence.set("outcome",row.path("outcome"));
            JsonNode signature=workflows.describe(step.path("function"));JsonNode ports=signature.has("inputs")?signature.path("inputs"):signature.path("step").path("rune").path("inputs");JsonNode locals=signature.has("localTypes")?signature.path("localTypes"):signature.path("step").path("rune").path("localTypes");
            ArrayNode summary=evidence.putArray("inputSummary");for(JsonNode port:ports)sampleSummary(row.path("inputs").path(port.path("id").asText()),port,locals,port.path("name").asText(),summary,0);
        } else if(!step.path("kind").asText().equals("placeholder"))throw failure("REVIEW-RULE","This hypothetical case can be checked in a test. Escalate it when a decision about the contract rule is needed.");
        String key=UUID.nameUUIDFromBytes((id+"/"+definition.path("contentHash").asText()+"/"+occurrence+"/"+index+"/"+runId).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
        Path contract=area(id);Files.createDirectories(contract);
        synchronized(ContractReviewCases.class) {try(var channel=FileChannel.open(contract.resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var ignored=channel.lock()) {
            definition(id,request.path("definitionHash").asText());Path directory=contract.resolve(key);ObjectNode prior=latest(directory);if(!prior.isEmpty())return prior;
            ObjectNode value=object().put("schemaVersion","contract-review-case/1").put("id",key).put("workflowId",id)
                .put("definitionHash",definition.path("contentHash").asText()).put("revision",1).put("state","OPEN")
                .put("occurrenceId",occurrence).put("name",step.path("name").asText()).put("ruleIndex",index)
                .put("question",question).put("runId",runId).put("createdAt",Instant.now().toString());
            value.set("sourceReferences",note.path("sourceReferences").deepCopy());value.set("evidence",evidence);
            write(directory.resolve("1.json"),value,true);return read(directory.resolve("1.json"));
        }}
    }

    public synchronized ObjectNode resolve(String id,String caseId,JsonNode request) throws Exception {
        closed(request,"definitionHash","expectedRevision","state","basis","provision","requestId");
        ObjectNode definition=definition(id,request.path("definitionHash").asText());Path contract=area(id);Files.createDirectories(contract);
        synchronized(ContractReviewCases.class) {try(var channel=FileChannel.open(contract.resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var ignored=channel.lock()) {
            definition(id,request.path("definitionHash").asText());Path directory=contract.resolve(uuid(caseId));ObjectNode current=latest(directory);
            if(current.isEmpty()||!current.path("definitionHash").equals(definition.path("contentHash")))throw failure("REVIEW-STALE","Reopen the case for its current contract version.");
            String requestId=uuid(request.path("requestId").asText()),requestHash=hash(request);Path receipt=directory.resolve("requests/"+requestId+".json");
            if(Files.exists(receipt)){ObjectNode prior=read(receipt);if(!prior.path("requestHash").asText().equals(requestHash))throw failure("REVIEW-CONFLICT","This request identity already belongs to another decision.");return read(directory.resolve(prior.path("revision").asInt()+".json"));}
            try(var history=Files.list(directory)) {
                for(Path revision:history.filter(p->p.getFileName().toString().matches("[1-9][0-9]*\\.json")).toList()){
                    ObjectNode prior=read(revision);if(!prior.path("requestId").asText().equals(requestId))continue;
                    if(!prior.path("requestHash").asText().equals(requestHash))throw failure("REVIEW-CONFLICT","This request identity already belongs to another decision.");
                    write(receipt,object().put("requestHash",requestHash).put("revision",prior.path("revision").asInt()),true);return prior;
                }
            }
            if(current.path("revision").asInt()!=request.path("expectedRevision").asInt(-1))throw failure("REVIEW-CONFLICT","The review changed. Reload the latest decision.");
            String state=request.path("state").asText();if(!Set.of("RESOLVED","REFERRED").contains(state))throw failure("REVIEW-STATE","Record a resolution or referral.");
            String basis=text(request.path("basis"),2000),provision=text(request.path("provision"),2000);
            int next=current.path("revision").asInt()+1;current.remove("contentHash");current.put("revision",next).put("state",state).put("basis",basis).put("provision",provision).put("recordedBy","local reviewer").put("recordedAt",Instant.now().toString()).put("requestHash",requestHash).put("requestId",requestId);
            write(directory.resolve(next+".json"),current,true);write(receipt,object().put("requestHash",requestHash).put("revision",next),true);return read(directory.resolve(next+".json"));
        }}
    }
}
