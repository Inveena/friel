package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.finos.cdm.author.function.NativeConnectionValues;
import org.finos.cdm.author.function.NativeRuneExecution;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.SortedMap;
import java.util.TreeMap;

import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Projects the validated Workbench wiring to the same domain source used by Composer. */
final class NativeRuneSpecification {
    private NativeRuneSpecification() {}

    static ProvisionalRuneGenerator.Generated generate(JsonNode composition,
             Map<String,ProvisionalRuneGenerator.Function> functions,
             ProvisionalRuneGenerator.Generated previous,String selected)throws Exception {
        ObjectNode definition=object().put("workflowId",composition.path("packageId").asText())
            .put("revision",Math.max(1,composition.path("packageRevision").asInt()))
            .put("contentHash",composition.path("contentHash").asText())
            .put("name",composition.path("composition").path("name").asText());
        ArrayNode steps=definition.putArray("steps"),sequence=definition.putArray("sequence");
        Map<String,ObjectNode> occurrences=new LinkedHashMap<>();
        for(JsonNode occurrence:composition.path("instruction").path("stepOccurrences")){
            String id=occurrence.path("id").asText();
            ObjectNode step=steps.addObject().put("occurrenceId",id).put("name",occurrence.path("name").asText()).put("kind","function");
            step.set("function",occurrence.path("function").deepCopy());
            step.putObject("reads");
            occurrences.put(id,step);
        }
        ObjectNode manifest=previous.manifest().deepCopy().put("namingPolicy",BusinessRuneNames.DOMAIN_POLICY);
        SortedMap<String,String> files=new TreeMap<>();
        ArrayNode maps=JSON.createArrayNode();
        if(!selected.isEmpty()){
            ObjectNode step=occurrences.get(selected);
            if(step==null)throw failure("REF-001","The selected function is unavailable.");
            ObjectNode source=BusinessRuneNames.generateDomain(definition,step,functions.get(selected));
            files.put("rune/contract.rosetta",source.path("source").asText());
            source.path("sourceMap").forEach(maps::add);
            manifest.put("namespace",source.path("namespace").asText())
                .put("entryPoint",source.path("entryPoint").asText()).put("entryClass",source.path("entryClass").asText());
            manifest.set("symbolMappings",source.path("symbolMappings").deepCopy());
            ObjectNode row=source.deepCopy();
            row.remove("source");
            manifest.putArray("functions").add(row);
            bindManifestLocations(manifest,files);
            ArrayNode inputs=previous.sources().deepCopy();
            for(JsonNode input:inputs)
                for(JsonNode field:source.path("inputFields"))
                    if(field.path("inputId").equals(input.path("contract").path("id")))
                        ((ObjectNode)input).put("parameter",field.path("field").asText());
            manifest.set("externalInputs",inputs.deepCopy());
            return new ProvisionalRuneGenerator.Generated(files,manifest,inputs,maps);
        }

        for(JsonNode row:previous.manifest().path("occurrences"))sequence.add(row.path("occurrenceId").asText());
        ArrayNode external=definition.putArray("externalInputs");
        for(JsonNode input:previous.sources()){
            ObjectNode row=external.addObject().put("id",input.path("instructionInputId").asText()).put("name",input.path("name").asText());
            row.set("contract",input.path("contract").deepCopy());
            row.set("localTypes",locals(functions,input));
        }
        for(JsonNode binding:composition.path("instruction").path("bindings")){
            JsonNode destination=binding.path("destination");
            ObjectNode step=occurrences.get(destination.path("occurrenceId").asText());
            if(step!=null)((ObjectNode)step.path("reads")).set(destination.path("inputPortId").asText(),binding.path("source").deepCopy());
        }
        definition.set("finalOutput",composition.path("instruction").path("exports").get(0).path("source"));
        return compose(definition,functions,previous,manifest);
    }

    static ProvisionalRuneGenerator.Generated workflow(ObjectNode definition,
             Map<String,ProvisionalRuneGenerator.Function> functions,
             ProvisionalRuneGenerator.Generated previous,String selected)throws Exception{
        if(!selected.isEmpty()){
            ObjectNode copy=object().put("packageId",definition.path("workflowId").asText())
                .put("packageRevision",definition.path("revision").asInt()).put("contentHash",definition.path("contentHash").asText());
            copy.putObject("composition").put("name",definition.path("name").asText());
            ArrayNode steps=copy.putObject("instruction").putArray("stepOccurrences");
            for(JsonNode step:definition.path("steps")){
                ObjectNode row=steps.addObject().put("id",step.path("occurrenceId").asText()).put("name",step.path("name").asText());
                row.set("function",step.path("function").deepCopy());
            }
            return generate(copy,functions,previous,selected);
        }
        for(JsonNode fact:definition.path("externalInputs")){
            if(fact.has("contract"))continue;
            JsonNode ref=fact.path("contractRef");
            var owner=functions.values().stream().filter(fn->fn.reference().equals(ref.path("function"))).findFirst().orElseThrow();
            for(JsonNode port:owner.definition().path("step").path("rune").path("inputs"))
                if(port.path("id").equals(ref.path("inputId"))){
                    ((ObjectNode)fact).set("contract",port.deepCopy());
                    ((ObjectNode)fact).set("localTypes",owner.definition().path("step").path("rune").path("localTypes").deepCopy());
                    break;
                }
        }
        return compose(definition,functions,previous,previous.manifest().deepCopy().put("namingPolicy",BusinessRuneNames.DOMAIN_POLICY));
    }

    private static JsonNode locals(Map<String,ProvisionalRuneGenerator.Function> functions,JsonNode input){
        for(var function:functions.values())
            if(function.reference().equals(input.path("contractOwner")))
                return NativeConnectionValues.contract(function.definition(),input.path("contract")).locals();
        return JSON.createArrayNode();
    }

    private static ProvisionalRuneGenerator.Generated compose(ObjectNode definition,Map<String,ProvisionalRuneGenerator.Function> functions,
                 ProvisionalRuneGenerator.Generated previous,ObjectNode manifest)throws Exception{
        Map<String,FrameworkRuneCoordinator.Context> contexts=new LinkedHashMap<>();
        for(JsonNode step:definition.path("steps")){
            String id=step.path("occurrenceId").asText();
            var original=functions.get(id);
            contexts.put(id,new FrameworkRuneCoordinator.Context(original,BusinessRuneNames.generateDomain(definition,step,original)));
            ((ObjectNode)step).put("kind","function");
        }
        ObjectNode pack=FrameworkRuneCoordinator.generateResolvedDomain(definition,contexts);
        if(!pack.path("eligible").asBoolean())
            throw failure("EXPORT-WIRING-001",pack.path("reason").asText("The saved wiring could not be represented in Rune."));
        SortedMap<String,String> files=new TreeMap<>();
        pack.path("files").fields().forEachRemaining(file->files.put(file.getKey(),file.getValue().asText()));
        ArrayNode maps=JSON.createArrayNode();
        pack.path("sourceMaps").forEach(rows->rows.forEach(maps::add));
        String entryClass=pack.path("entryClass").asText();
        manifest.put("namespace",entryClass.substring(0,entryClass.indexOf(".functions.")))
            .put("entryPoint",pack.path("entryPoint").asText()).put("entryClass",entryClass)
            .put("sourceSemantics","contract-specification/1");
        for(String name:new String[]{"stateFields","outputField","inputBindings","functions"})
            if(pack.has(name))manifest.set(name,pack.path(name).deepCopy());
        bindManifestLocations(manifest,files);
        ArrayNode inputs=previous.sources().deepCopy();
        for(JsonNode input:inputs)
            for(JsonNode binding:manifest.path("inputBindings"))
                if(binding.path("inputId").equals(input.path("instructionInputId")))
                    ((ObjectNode)input).put("parameter",binding.path("field").asText());
        manifest.set("externalInputs",inputs.deepCopy());
        return new ProvisionalRuneGenerator.Generated(files,manifest,inputs,maps);
    }

    private static void bindManifestLocations(ObjectNode manifest,SortedMap<String,String> files){
        ArrayNode symbols=manifest.putArray("symbolMappings");
        Map<String,JsonNode> functions=new LinkedHashMap<>();
        for(JsonNode function:manifest.path("functions")){
            functions.put(function.path("occurrenceId").asText(),function);
            function.path("symbolMappings").forEach(symbols::add);
        }
        for(JsonNode item:manifest.path("occurrences")){
            ObjectNode row=(ObjectNode)item;
            JsonNode function=functions.get(row.path("occurrenceId").asText());
            if(function==null)continue;
            String file=function.path("file").asText();
            String declaration="func "+function.path("entryPoint").asText()+":";
            int offset=files.get(file).indexOf(declaration);
            row.remove("rawAlias");
            row.put("functionFile",file).put("functionName",function.path("entryPoint").asText())
                .put("generatedFile",file).put("generatedStartOffset",offset)
                .put("generatedStartLine",1+(int)files.get(file).substring(0,offset).chars().filter(c->c=='\n').count());
        }
        for(JsonNode item:manifest.path("dependencies")){
            ObjectNode dependency=(ObjectNode)item;
            dependency.remove("projectedFile");
            dependency.remove("projectedSourceHash");
            for(JsonNode function:functions.values()){
                if(!function.path("function").equals(dependency.path("function")))continue;
                String file=function.path("file").asText();
                dependency.put("projectedFile",file)
                    .put("projectedSourceHash",NativeRuneExecution.hash(files.get(file).getBytes(StandardCharsets.UTF_8)));
                break;
            }
        }
    }
}
