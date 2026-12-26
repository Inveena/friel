package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.workspace.*;
import java.nio.file.*;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Existing pinned Java modules plus exact Rune bodies; no Java authoring. */
public final class MixedBusinessSource {
    private MixedBusinessSource(){}
    public static ObjectNode generate(Path repository,JsonNode view,WorkflowRuneExport rune,ProvidedFunctions provided,FrameworkInputStore store)throws Exception{
        return generate(repository,view,rune,provided,store,false);
    }
    static ObjectNode generateDomain(Path repository,JsonNode view,WorkflowRuneExport rune,
                                     ProvidedFunctions provided,FrameworkInputStore store)throws Exception{
        JsonNode definition=view.path("definition");
        Map<String,FrameworkRuneCoordinator.Context> contexts=new LinkedHashMap<>();
        Map<String,String> javaSources=new TreeMap<>();
        StringBuilder bindings=new StringBuilder();
        StringBuilder implementations=new StringBuilder();
        int index=0;
        for(JsonNode step:definition.path("steps")){
            JsonNode reference=step.path("function");
            if(!provided.isProvided(reference))continue;
            ObjectNode descriptor=provided.descriptor(reference);
            String host=reference.path("moduleId").asText().equals(ProvidedFunctions.UP)?"RoundUp":"RoundDown";
            String path="org/finos/cdm/author/operation/"+host+".java";
            String text=Files.readString(repository.resolve("p0-evidence/src/main/java/"+path));
            String expected=reference.path("lock").path("files").path("p0-evidence/src/main/java/"+path).asText();
            if(!org.finos.cdm.author.function.NativeRuneExecution.hash(text.getBytes(java.nio.charset.StandardCharsets.UTF_8)).equals(expected))
                throw failure("PIN-001","The supplied Java source differs from its saved module.");
            javaSources.put("java/"+path,text);
            String namespace=BusinessRuneSource.namespace(definition,step);
            Set<String> names=new HashSet<>();
            String name=BusinessRuneSource.business(step.path("name").asText(),true,"ProvidedCalculation",names);
            String target=namespace+".functions."+name;
            String implementation="Implementation"+(++index);
            ObjectNode function=object().put("occurrenceId",uuid(step.path("occurrenceId").asText()))
                .put("definitionHash",definition.path("contentHash").asText())
                .put("namespace",namespace).put("entryPoint",name).put("entryClass",target)
                .put("revision",1).put("name",step.path("name").asText()).put("domainSource",true)
                .put("implementation","External implementation");
            function.set("function",reference.deepCopy());
            function.set("localTypes",descriptor.path("localTypes").deepCopy());
            function.set("outputContract",descriptor.path("output").deepCopy());
            function.putArray("symbolMappings");
            function.putArray("sourceMap");
            ArrayNode fields=function.putArray("inputFields");
            StringBuilder source=new StringBuilder("namespace "+namespace+"\nversion \"1\"\n\nfunc "+name+":"
                +BusinessRuneSource.description(object().put("description",descriptor.path("purpose").asText()))
                +"\n    [codeImplementation]\n    inputs:\n");
            for(JsonNode input:descriptor.path("inputs")){
                String field=BusinessRuneSource.business(input.path("name").asText(),false,"input",names);
                String declaration=ProvisionalRuneGenerator.domainDeclaration(null,input);
                source.append("        ").append(field).append(" ").append(declaration).append("\n");
                fields.addObject().put("inputId",input.path("id").asText()).put("name",input.path("name").asText())
                    .put("field",field).put("declaration",declaration).set("contract",input.deepCopy());
            }
            JsonNode output=descriptor.path("output");
            String outputName=BusinessRuneSource.business(output.path("name").asText(),false,"outputValue",names);
            String outputDeclaration=ProvisionalRuneGenerator.domainDeclaration(null,output);
            source.append("    output:\n        ").append(outputName).append(" ").append(outputDeclaration).append("\n");
            function.put("outputName",outputName).put("outputDeclaration",outputDeclaration).put("source",source.toString())
                .put("file","rune/contract.rosetta").put("sourceSha256",org.finos.cdm.author.function.NativeRuneExecution.hash(
                    source.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)));
            var original=new ProvisionalRuneGenerator.Function(descriptor,reference,object(),source.toString(),namespace,0,JSON.createArrayNode());
            contexts.put(step.path("occurrenceId").asText(),new FrameworkRuneCoordinator.Context(original,function));
            bindings.append("        bind(").append(target).append(".class).to(").append(implementation).append(".class);\n");
            implementations.append("    public static final class ").append(implementation).append(" extends ")
                .append(target).append(".").append(name).append("Default {\n")
                .append("        @Override public java.math.BigDecimal evaluate(java.math.BigDecimal amount, java.math.BigDecimal increment) {\n")
                .append("            return org.finos.cdm.author.operation.").append(host).append(".calculate(amount, increment);\n")
                .append("        }\n    }\n");
        }
        ObjectNode result=FrameworkRuneCoordinator.generateDomain(definition,view.path("validation"),store,rune,contexts);
        if(!result.path("eligible").asBoolean())return result;
        result.put("mixed",true).put("implementationModule","FrielProvidedFunctions");
        javaSources.put("java/FrielProvidedFunctions.java","public final class FrielProvidedFunctions extends com.google.inject.AbstractModule {\n"
            +"    @Override protected void configure() {\n"+bindings+"    }\n"+implementations+"}\n");
        javaSources.forEach(((ObjectNode)result.path("files"))::put);
        return result;
    }
    static ObjectNode generate(Path repository,JsonNode view,WorkflowRuneExport rune,ProvidedFunctions provided,FrameworkInputStore store,boolean readable)throws Exception{
        JsonNode d=view.path("definition");ObjectNode result=object().put("eligible",false).put("mixed",true).put("definitionHash",d.path("contentHash").asText());
        if(!view.path("validation").path("ready").asBoolean())return result.put("reason","Complete the saved contract's unresolved steps before exporting.");
        for(JsonNode term:store.read(d).path("inputs"))if(Set.of("history","fixed").contains(term.path("sourcing").path("kind").asText()))return result.put("reason","This contract uses retained history or fixed elections that require additional runtime behavior.");
        for(JsonNode spec:store.plan(d).path("components"))if(!spec.path("stateEffects").isEmpty())return result.put("reason","This contract requires persistent event handling.");
        ObjectNode files=object(),names=object(),configs=object(),maps=object();ArrayNode functions=JSON.createArrayNode();
        ObjectNode executable=d.deepCopy();
        executable.set("externalInputs",FrameworkRuneCoordinator.executableInputs(d));
        ObjectNode plan=object();plan.set("definition",executable);plan.set("functions",configs);
        Map<String,JsonNode> steps=new LinkedHashMap<>();Set<String> seen=new HashSet<>();Map<String,Set<String>> deps=new HashMap<>();JsonNode output=null,outputLocals=JSON.createArrayNode();String outputNamespace="";
        for(JsonNode s:d.path("steps"))steps.put(s.path("occurrenceId").asText(),s);
        for(JsonNode item:d.path("sequence")){
            String oid=item.asText();JsonNode step=steps.get(oid);if(step==null||!seen.add(oid))return result.put("reason","The saved order could not be resolved.");
            if(!Set.of("function","observation").contains(step.path("kind").asText("function")))return RuneExportIssues.block(result,step.path("name").asText()+" uses control behavior outside this source package.",step,"Step behaviour","Review how the step runs or keep its current behaviour in the complete package.");
            Set<String> prior=new HashSet<>();for(JsonNode read:step.path("reads")){
                String kind=read.path("kind").asText();if(!Set.of("input","output","absent","literal").contains(kind))return RuneExportIssues.block(result,"A saved input connection requires unsupported runtime behavior.",step,"Input connection","Review the source of the connected value or retain the current wiring in the complete package.");
                if(kind.equals("output")){String from=read.path("occurrenceId").asText();if(!seen.contains(from)||from.equals(oid))return RuneExportIssues.block(result,"A saved connection is not to an earlier step.",step,"Step order","Review the source step and its position in the calculation sequence.");prior.add(from);}
            }deps.put(oid,prior);
            JsonNode out,locals;
            if(step.path("kind").asText().equals("observation")){out=step.path("observation").path("output");locals=step.path("observation").path("localTypes");}
            else{
                JsonNode reference=step.path("function");ObjectNode fn;
                if(reference.path("kind").asText().equals("supplied-java")){
                    ObjectNode descriptor=provided.descriptor(reference);String module=reference.path("moduleId").asText(),name=module.equals(ProvidedFunctions.UP)?"RoundUp":"RoundDown";
                    String path="java/org/finos/cdm/author/operation/"+name+".java",relative="p0-evidence/src/main/java/org/finos/cdm/author/operation/"+name+".java";
                    String text=Files.readString(repository.resolve(relative));if(!reference.path("lock").path("files").path(relative).asText().equals(org.finos.cdm.author.function.NativeRuneExecution.hash(text.getBytes(java.nio.charset.StandardCharsets.UTF_8))))throw failure("PIN-001","The supplied Java source differs from its saved module.");
                    files.put(path,text);names.put(path,name+".java");
                    fn=object().put("provided",module).put("name",step.path("name").asText()).put("file",path).put("occurrenceId",oid);
                    fn.set("function",reference.deepCopy());fn.set("inputFields",descriptor.path("inputs").deepCopy());fn.set("outputContract",descriptor.path("output").deepCopy());fn.set("localTypes",descriptor.path("localTypes").deepCopy());
                }else if(reference.path("kind").asText().equals("definition")){
                    fn=readable?BusinessRuneNames.generate(d,step,rune.resolvedStep(reference)):rune.stepSource(d,step);String path="rune/functions/"+uuid(oid).replace("-","")+"/r_"+reference.path("revision").asInt()+"/function.rosetta";
                    if(readable)for(JsonNode symbol:fn.path("symbolMappings"))((ObjectNode)symbol).put("generatedFile",path);files.put(path,fn.path("source").asText());names.put(path,fn.path("entryPoint").asText()+".rosetta");ArrayNode locations=(ArrayNode)fn.path("sourceMap").deepCopy();for(JsonNode location:locations)((ObjectNode)location).put("generatedFile",path);maps.set(path,locations);fn.remove("source");fn.put("file",path);
                }else return RuneExportIssues.block(result,step.path("name").asText()+" has no complete implementation.",step,"Implementation","Open this step to finish or select its calculation.");
                configs.set(oid,fn);functions.add(fn.deepCopy());out=fn.path("outputContract");locals=fn.path("localTypes");
            }
            if(d.path("finalOutput").path("occurrenceId").asText().equals(oid)){
                var c=new org.finos.cdm.author.function.NativeConnectionValues.Contract(out,locals,"export");c=org.finos.cdm.author.function.NativeConnectionValues.field(c,d.path("finalOutput").path("fieldPath"));output=c.port();outputLocals=locals;outputNamespace=configs.path(oid).path("namespace").asText();
            }
        }
        String finalId=d.path("finalOutput").path("occurrenceId").asText();if(output==null)return result.put("reason","The selected result could not be resolved.");
        Set<String> reached=new HashSet<>();Deque<String> queue=new ArrayDeque<>();queue.add(finalId);while(!queue.isEmpty()){String from=queue.removeFirst();if(reached.add(from))queue.addAll(deps.getOrDefault(from,Set.of()));}
        if(reached.size()!=steps.size()){
            for(JsonNode step:d.path("steps"))if(!reached.contains(step.path("occurrenceId").asText()))
                RuneExportIssues.block(result,"Some saved steps do not feed the selected result; their execution needs the workflow runtime.",step,"Independent step",
                    "Review the connection to the overall result. If the step is intentionally independent, use the complete package.");
            return result;
        }
        files.put("java/ExportInvocation.java",Files.readString(repository.resolve("p0-evidence/src/test/compiler/ExportInvocation.java")));
        files.put("java/org/finos/cdm/author/function/LocalTypes.java",Files.readString(repository.resolve("p0-evidence/src/main/java/org/finos/cdm/author/function/LocalTypes.java")));
        files.put("workflow.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(plan));
        ArrayNode bindings=JSON.createArrayNode();for(JsonNode fact:executable.path("externalInputs"))bindings.addObject().put("inputId",fact.path("id").asText()).put("name",fact.path("name").asText()).put("field",fact.path("name").asText());
        result.put("eligible",true).put("outputNamespace",outputNamespace).put("mainFile","java/ExportInvocation.java").put("entryPoint","ExportInvocation").put("entryClass","ExportInvocation").put("inputType","").put("functionCount",functions.size());
        result.set("workflow",plan);result.set("files",files);result.set("names",names);result.set("functions",functions);result.set("sourceMaps",maps);result.set("inputBindings",bindings);result.set("outputContract",output.deepCopy());result.set("outputLocalTypes",outputLocals.deepCopy());return result;
    }
}
