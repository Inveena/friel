package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.file.Path;
import java.util.List;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Read-only recovery for a saved outline import that detached the entire implementation. */
final class WorkflowEditRecovery {
    private WorkflowEditRecovery() {}
    static ObjectNode preview(Path storage, String id, ComposerWorkflowApi api) throws Exception {
        ObjectNode none = object().put("available", false);
        ObjectNode now = (ObjectNode) api.current(id).path("definition");
        int revision = now.path("revision").asInt();
        if (revision < 2 || now.path("steps").isEmpty() || !now.path("finalOutput").isEmpty()) return none;
        for (JsonNode step : now.path("steps")) {
            if (!step.path("kind").asText().equals("placeholder") || !step.path("reads").isEmpty()
                    || !step.path("placeholder").path("output").path("type").asText().isEmpty()) return none;
        }
        // An authored unfinished rule can also have an empty output. Only replace the
        // exact blank specifications produced by this version of the source outline.
        ObjectNode outline=FrameworkWorkflowService.PROFILE.equals(now.path("profileLock").path("profile").asText())
                ? api.frameworks.prepare(id) : api.workflows.prepare(id);
        if (!outline.path("sourceComposition").equals(now.path("sourceComposition"))) return none;
        java.util.Map<String,JsonNode> specifications=new java.util.HashMap<>();
        for (JsonNode step:outline.path("steps"))
            specifications.put(step.path("occurrenceId").asText(),step.path("placeholder"));
        for (JsonNode step:now.path("steps"))
            if (!step.path("placeholder").equals(specifications.get(step.path("occurrenceId").asText()))) return none;
        // Walk a bounded part of this contract's immutable history. Never use a name match.
        for (int n = revision-1; n >= Math.max(1,revision-32); n--) {
            ObjectNode prior = read(storage.resolve("composer-workflows").resolve(uuid(id)).resolve("revisions/"+n+".json"));
            if (!prior.path("workflowId").asText().equals(id) || prior.path("revision").asInt()!=n)
                throw failure("IDENTITY-001","The saved version does not belong to this contract.");
            if (!sameSurvivingDetails(prior, now) || prior.path("finalOutput").isEmpty()) continue;
            boolean implemented = true;
            for (JsonNode s : prior.path("steps")) if (s.path("kind").asText().equals("placeholder")) implemented = false;
            if (!implemented) continue;
            ObjectNode draft=now.deepCopy();draft.remove("contentHash");
            draft.set("steps",prior.path("steps").deepCopy());draft.set("finalOutput",prior.path("finalOutput").deepCopy());
            ObjectNode checked=api.viewDefinition(draft,false);
            if (!checked.path("validation").path("ready").asBoolean()) continue;
            ObjectNode result=object().put("available",true).put("fromRevision",n).put("expectedRevision",revision)
                    .put("basisHash",now.path("contentHash").asText());
            result.set("definition",checked.path("definition"));return result;
        }
        return none;
    }
    private static boolean sameSurvivingDetails(ObjectNode prior,ObjectNode now) {
        ObjectNode a=prior.deepCopy(), b=now.deepCopy();
        for(ObjectNode item:List.of(a,b)) {
            item.remove(List.of("revision","createdAt","contentHash","sourceComposition","finalOutput"));
            for(JsonNode step:item.path("steps"))
                ((ObjectNode)step).remove(List.of("kind","reads","function","placeholder"));
        }
        return prior.path("sourceComposition").path("id").equals(now.path("sourceComposition").path("id")) && a.equals(b);
    }
}
