package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** A local test is a run-only projection. No edit, new function, or simulated producer. */
final class ContractTestScope {
    private ContractTestScope() {}
    static final String VERSION = "studio-test/1";

    static boolean local(JsonNode schema) {
        return schema.has("testScope") && !"whole".equals(schema.at("/testScope/mode").textValue());
    }

    static ObjectNode request(JsonNode selection) {
        if (selection.isMissingNode()) return object().put("mode","whole");
        if (!selection.isObject()) throw failure("TEST-SCOPE","Choose a test scope.");
        if ("whole".equals(selection.path("mode").textValue())) closed(selection,"mode");
        else {
            closed(selection,"mode","occurrenceId");
            if (!Set.of("function","dependencies").contains(selection.path("mode").asText()))
                throw failure("TEST-SCOPE","Choose a function, its dependencies or the whole contract.");
            uuid(selection.path("occurrenceId").asText());
        }
        return selection.deepCopy();
    }

    static void project(ObjectNode execution, ObjectNode scope, Map<String,JsonNode> typed) {
        String target=scope.path("occurrenceId").asText();
        if (target.isEmpty()) return;
        Map<String,ObjectNode> nodes=new LinkedHashMap<>();
        for(JsonNode node:execution.path("steps"))
            if(nodes.put(node.path("occurrenceId").asText(),(ObjectNode)node)!=null)
                throw failure("TEST-SCOPE","A saved step is repeated without a distinct occurrence.");
        ObjectNode node=nodes.get(target);
        JsonNode fn=typed.getOrDefault(target,MissingNode.getInstance()).at("/step/rune");
        if(node==null||!node.has("function")||!fn.at("/output/id").isTextual()||node.has("childDefinition"))
            throw failure("TEST-SCOPE","Choose an existing function in this saved contract.");
        execution.remove("intent");
        ObjectNode output=execution.putObject("finalOutput").put("kind","output").put("occurrenceId",target)
                .put("outputPortId",fn.at("/output/id").asText());
        output.putArray("fieldPath");
        Set<String> included=new LinkedHashSet<>();
        // Both local modes use the saved connections. Follow producer steps instead
        // of replacing their outputs or the agreement's elections with editable inputs.
        // Test the chosen use in its branch. Only the whole test proves the enclosing selection.
        var pending=new ArrayDeque<String>();
        pending.add(target);
        while(!pending.isEmpty()){
            String id=pending.remove();
            if(!included.add(id))continue;
            JsonNode producer=nodes.get(id);
            if(producer==null)throw failure("TEST-SCOPE","A required step is missing. Repair the link in Design Studio.");
            List<JsonNode> sources=WorkflowChoices.controls(producer);
            producer.path("reads").forEach(sources::add);
            for(String k:List.of("condition","collection","whenFalse"))sources.add(producer.path(k));
            for(JsonNode alt:producer.at("/choice/alternatives"))sources.add(alt.path("result"));
            for(JsonNode ref:sources)if("output".equals(ref.path("kind").asText()))pending.add(ref.path("occurrenceId").asText());
        }
        for(String id:included){
            ObjectNode step=nodes.get(id);
            if(step.has("branch")&&!included.contains(step.at("/branch/choiceId").asText()))step.remove("branch");
        }
        ArrayNode steps=execution.putArray("steps"),order=JSON.createArrayNode();
        for(JsonNode id:execution.path("sequence"))if(included.contains(id.asText())){
            order.add(id);steps.add(nodes.get(id.asText()));
        }
        execution.set("sequence",order);
        Set<String> used=WorkflowChoices.usedInputs(execution);
        ArrayNode facts=JSON.createArrayNode();
        for(JsonNode fact:execution.path("externalInputs"))if(used.contains(fact.path("id").asText()))facts.add(fact);
        execution.set("externalInputs",facts);
    }

    static ObjectNode pin(JsonNode schema){
        ObjectNode pin=object().put("version",VERSION).put("contractId",schema.path("id").asText());
        pin.set("selection",schema.path("testScope"));
        JsonNode d=schema.path("executionDefinition");
        pin.set("sequence",d.path("sequence"));
        pin.put("engine",hash(d.path("profileLock")));
        ObjectNode steps=pin.putObject("functions");
        for(JsonNode step:d.path("steps"))if(step.has("function"))
            steps.set(step.path("occurrenceId").asText(),step.path("function"));
        return pin;
    }
}
