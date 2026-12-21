package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.*;
import org.finos.cdm.author.workspace.WorkflowService;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.io.*;
import java.util.zip.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Draft export resolves exact completed definitions without borrowing approval evidence. */
public final class WorkflowRuneExport {
    private static final List<String> PROFILES=List.of("native-number-addition/1","native-scalars/2","native-structures/3","native-collections/4","native-local/5","native-general/6","native-connected/7","native-connected/9");
    private final Path repository,storage;
    private final NativeFunctionRevisions revisions;
    private final WorkflowService workflows;
    private final ProvisionalRuneExport.Compiler compiler;
    private final Map<String,Candidate> candidates=new LinkedHashMap<>();
    private record Candidate(String owner,String definitionHash,ObjectNode response,SortedMap<String,String> sources,long created){}
    public WorkflowRuneExport(Path repository,Path storage,NativeFunctionRevisions revisions,WorkflowService workflows){this(repository,storage,revisions,workflows,new ProvisionalRuneCompiler(repository));}
    public WorkflowRuneExport(Path repository,Path storage,NativeFunctionRevisions revisions,WorkflowService workflows,ProvisionalRuneExport.Compiler compiler){this.repository=repository;this.storage=storage;this.revisions=revisions;this.workflows=workflows;this.compiler=compiler;}
    private ObjectNode definition(String id,JsonNode request)throws Exception {
        uuid(id);if(request.has("definition")&&!request.path("definition").isObject())throw failure("SCHEMA-001","Supply an exact workflow definition record.");ObjectNode value=request.has("definition")?(ObjectNode)request.path("definition").deepCopy():(ObjectNode)workflows.view(id).path("definition").deepCopy();
        if(!value.path("workflowId").asText().equals(id))throw failure("IDENTITY-001","The draft belongs to another workflow.");return value;
    }
    private static void issue(ArrayNode findings,String owner,String code,String message){findings.addObject().put("ownerId",owner).put("code",code).put("message",message);}
    private static String mode(JsonNode request){String mode=request.path("mode").asText("contract");if(!Set.of("contract","function").contains(mode))throw failure("INPUT-001","Choose a whole workflow or individual function.");if(mode.equals("function"))uuid(request.path("occurrenceId").asText());return mode;}
    private ObjectNode checkFunction(JsonNode ref)throws Exception {
        if(!ref.path("kind").asText().equals("definition"))throw failure("INCOMPLETE-001","Complete this function before generating its source.");
        int p=PROFILES.indexOf(ref.path("featureProfile").asText());if(p<0)throw failure("PROFILE-001","This exact function profile is unsupported.");
        ObjectNode d=revisions.resolve(ref);ArrayNode f=revisions.findings(d.path("step"),p);if(!f.isEmpty())throw failure("INCOMPLETE-001",f.get(0).path("message").asText());
        if(!d.path("dependencyLock").equals(revisions.lock(p)))throw failure("PIN-001","The exact native implementation for this source is unavailable.");
        return d;
    }
    private ProvisionalRuneGenerator.Function function(JsonNode ref)throws Exception {
        ObjectNode d=checkFunction(ref);int p=PROFILES.indexOf(ref.path("featureProfile").asText());
        String text;ArrayNode sourceMap;int revision=ref.path("revision").asInt();JsonNode step=d.path("step");
        switch(p){
            case 0->{var s=new NativeRuneExecution(repository).emit(step,revision);text=s.rune();sourceMap=s.sourceMap();}
            case 1->{var s=new ScalarRuneExecution(repository).emit(step,revision);text=s.rune();sourceMap=s.sourceMap();}
            case 2->{var s=new StructuredRuneExecution(repository).emit(step,revision);text=s.rune();sourceMap=s.sourceMap();}
            case 3->{var s=new CollectionRuneExecution(repository).emit(step,revision);text=s.rune();sourceMap=s.sourceMap();}
            case 4->{var s=new LocalRuneExecution(repository).emit(step,revision);text=s.rune();sourceMap=s.sourceMap();}case 6->{var s=new ConnectedRuneExecution(repository).emit(step,revision);text=s.rune();sourceMap=s.sourceMap();}case 7->{
                d=d.deepCopy();
                var wire=new CollectionWire(step);
                step=wire.definition();
                if(!wire.supplied().isEmpty())d.set("collectionInputs",JSON.valueToTree(wire.supplied()));
                d.set("step",step);
                var s=new ValueRuneExecution(repository).emitCompiled(step,revision);text=s.rune();sourceMap=s.sourceMap();}default->{var s=new GeneralRuneExecution(repository).emit(step,revision);text=s.rune();sourceMap=s.sourceMap();}
        }
        String ns="friel.local.f_"+ref.path("functionId").asText().replace("-","")+".r_"+revision;
        return new ProvisionalRuneGenerator.Function(d,ref.deepCopy(),object().put("status","not required for draft source"),text,ns,p,sourceMap);
    }
    ProvisionalRuneGenerator.Function resolvedStep(JsonNode ref)throws Exception{return function(ref);}
    /** Generate one saved calculation without coercing observations or Java siblings into Rune functions. */
    public ObjectNode stepSource(JsonNode definition,JsonNode step)throws Exception {
        var fn=function(step.path("function"));
        return BusinessRuneSource.generate(definition,step,fn);
    }
    public ObjectNode domainStepSource(JsonNode definition,JsonNode step)throws Exception {
        JsonNode annotated=definition.deepCopy();
        JsonNode metadata=new org.finos.cdm.author.workspace.FrameworkInputStore(storage).read(definition).path("inputs");
        for(JsonNode fact:annotated.path("externalInputs"))
            ((ObjectNode)fact).put("origin",FrameworkRuneCoordinator.inputOrigin(fact,metadata));
        return BusinessRuneNames.generateDomain(annotated,step,function(step.path("function")));
    }

    /** Versioned readable projection for new CDM contributions; historical defaults stay exact. */
    public ObjectNode readableStepSource(JsonNode definition,JsonNode step)throws Exception {
        var fn = function(step.path("function"));
        try { return BusinessRuneNames.generate(definition, step, fn); }
        catch (RuneFunctions.Failure unsupported) {
            if (!unsupported.code.startsWith("EXPORT-")) throw unsupported;
            // Keep the exact individual native function when a grouped export wrapper cannot
            // preserve a potentially empty structure. The CDM interface supplies presence markers.
            java.util.regex.Matcher match = java.util.regex.Pattern.compile("(?m)^func ([A-Za-z_][A-Za-z_0-9]*):").matcher(fn.source());
            String entry = ""; while (match.find()) entry = match.group(1);
            if (entry.isEmpty()) throw unsupported;
            ObjectNode out = object().put("namespace", fn.namespace()).put("entryPoint", entry).put("entryClass", fn.namespace() + ".functions." + entry)
                .put("source", fn.source()).put("sourceSha256", NativeRuneExecution.hash(fn.source().getBytes(StandardCharsets.UTF_8)))
                .put("exactNativeSource", true).put("namingNote", "Exact individual native source retained; grouped wrapper would lose empty-value presence.");
            out.set("sourceMap", fn.sourceMap().deepCopy()); return out;
        }
    }
    public ObjectNode preview(String id,JsonNode request)throws Exception {
        ObjectNode d=definition(id,request),out=object().put("packageId",id).put("name",d.path("name").asText()).put("revision",d.path("revision").asInt()).put("contentHash",hash(d)).put("artifactMode",mode(request)).put("draft",true);
        ArrayNode functions=out.putArray("functions"),findings=out.putArray("findings");boolean selectedFound=!mode(request).equals("function");
        for(JsonNode step:d.path("steps")){
            String occurrence=step.path("occurrenceId").asText();ObjectNode row=functions.addObject().put("occurrenceId",occurrence).put("name",step.path("name").asText()).put("revision",step.path("function").path("revision").asInt()).put("eligible",false);
            boolean selected=!mode(request).equals("function")||request.path("occurrenceId").asText().equals(occurrence);if(selected)selectedFound=true;
            try{if(org.finos.cdm.author.workspace.WorkflowPlaceholders.is(step)){row.set("placeholder",step.path("placeholder").deepCopy());row.put("implementationStatus","To implement");throw failure("PLACEHOLDER-001","To implement: "+step.path("name").asText()+". Its specification and simulated output do not provide executable Rune logic.");}checkFunction(step.path("function"));row.put("eligible",true);}catch(Exception e){row.put("reason",e.getMessage());if(selected)issue(findings,occurrence,e instanceof RuneFunctions.Failure f?f.code:"SOURCE-001",Objects.toString(e.getMessage(),"The exact source is unavailable."));}
        }
        if(!selectedFound)issue(findings,id,"REF-001","The selected function is no longer in this workflow.");
        if(mode(request).equals("contract")){JsonNode validation=workflows.validate(d);for(JsonNode f:validation.path("findings"))findings.add(f);for(JsonNode step:d.path("steps"))if(!step.path("kind").asText("function").equals("function"))issue(findings,step.path("occurrenceId").asText(),"EXPORT-CONTROL-001","Generate the individual function source; this control requires its workflow runtime adapter.");}
        out.put("eligible",findings.isEmpty()).put("packageEligible",workflows.validate(d).path("ready").asBoolean());out.set("definition",d);return out;
    }
    private static String stable(String seed){return UUID.nameUUIDFromBytes(seed.getBytes(StandardCharsets.UTF_8)).toString();}
    private static ObjectNode legacy(ObjectNode d){
        String id=d.path("workflowId").asText();ObjectNode doc=object().put("packageId",id).put("packageRevision",Math.max(1,d.path("revision").asInt())),c=doc.putObject("composition").put("id",stable(id+"/composition")).put("name",d.path("name").asText()),ins=doc.putObject("instruction").put("id",stable(id+"/instruction")).put("name","Sequential workflow");
        ArrayNode inputs=c.putArray("inputs"),steps=ins.putArray("stepOccurrences"),bindings=ins.putArray("bindings");
        for(JsonNode i:d.path("externalInputs")){ObjectNode p=inputs.addObject().put("id",i.path("id").asText()).put("instructionInputId",i.path("id").asText()).put("name",i.path("name").asText());p.set("contractRef",i.path("contractRef").deepCopy());}
        for(JsonNode s:d.path("steps")){String occurrence=s.path("occurrenceId").asText();steps.addObject().put("id",occurrence).put("name",s.path("name").asText()).set("function",s.path("function").deepCopy());s.path("reads").fields().forEachRemaining(e->{ObjectNode b=bindings.addObject().put("id",stable(id+"/"+occurrence+"/"+e.getKey()));b.putObject("destination").put("occurrenceId",occurrence).put("inputPortId",e.getKey());b.set("source",e.getValue().deepCopy());});}
        ins.putArray("exports").addObject().set("source",d.path("finalOutput").deepCopy());return doc;
    }
    public synchronized ObjectNode generate(String id,JsonNode request)throws Exception {
        return generate(id,request,false);
    }
    public synchronized ObjectNode generateDomain(String id,JsonNode request)throws Exception {
        return generate(id,request,true);
    }
    private ObjectNode generate(String id,JsonNode request,boolean domain)throws Exception {
        ObjectNode view=preview(id,request);if(!view.path("eligible").asBoolean())return view;
        ObjectNode d=(ObjectNode)view.path("definition");
        ObjectNode executable=d.deepCopy();
        executable.set("externalInputs",FrameworkRuneCoordinator.executableInputs(d));
        ObjectNode doc=legacy(executable);Map<String,ProvisionalRuneGenerator.Function> functions=new LinkedHashMap<>();List<String> order=new ArrayList<>();for(JsonNode occurrence:d.path("sequence"))order.add(occurrence.asText());
        for(JsonNode s:d.path("steps"))if(!mode(request).equals("function")||s.path("occurrenceId").equals(request.path("occurrenceId")))functions.put(s.path("occurrenceId").asText(),function(s.path("function")));
        for(JsonNode fact:executable.path("externalInputs")){JsonNode owner=fact.path("contractRef").path("function");if(functions.values().stream().noneMatch(fn->fn.reference().equals(owner)))functions.put("input/"+fact.path("id").asText(),function(owner));}
        ProvisionalRuneGenerator.Generated generated=mode(request).equals("function")?ProvisionalRuneGenerator.functionArtifact(doc,request.path("occurrenceId").asText(),functions.get(request.path("occurrenceId").asText())):new ProvisionalRuneGenerator(doc,doc,functions,order).generate();
        if(domain)generated=NativeRuneSpecification.workflow(executable,functions,generated,request.path("occurrenceId").asText());
        SortedMap<String,String> files=new TreeMap<>(generated.files());ObjectNode manifest=generated.manifest().deepCopy();manifest.put("draft",true).put("approvalGranted",false).put("nativeInvocationPerformed",false).put("sourceResolution","exact-completed-definition/1");manifest.set("workflowDefinition",d.deepCopy());manifest.put("workflowDefinitionHash",hash(d));
        if(!domain&&mode(request).equals("contract"))appendTransitions(files,manifest,d,functions,order);
        ObjectNode hashes=object();int total=0;for(var e:files.entrySet()){total+=e.getValue().getBytes(StandardCharsets.UTF_8).length;hashes.put(e.getKey(),NativeRuneExecution.hash(e.getValue().getBytes(StandardCharsets.UTF_8)));}if(total>4_194_304)throw failure("LIMIT-001","Draft source exceeds the bounded 4 MiB source limit.");
        String generation=UUID.randomUUID().toString(),bundleHash=hash(hashes);ObjectNode out=view.deepCopy().put("generationId",generation).put("bundleHash",bundleHash).put("compiled",false);out.remove("definition");out.set("manifest",manifest);out.set("sources",generated.sources());ObjectNode fileView=out.putObject("files");files.forEach(fileView::put);out.put("sourceStatus","Generated draft; compiler check available");
        prune();while(candidates.size()>=4)candidates.remove(candidates.keySet().iterator().next());candidates.put(generation,new Candidate(id,hash(d),out.deepCopy(),files,System.nanoTime()));return out;
    }
    private static String symbol(JsonNode manifest,ProvisionalRuneGenerator.Function fn,String kind,String id){for(JsonNode s:manifest.path("symbolMappings"))if(s.path("kind").asText().equals("coreSymbol")&&s.path("symbolKind").asText().equals(kind)&&s.path("declarationId").asText().equals(id)&&s.path("function").equals(fn.reference()))return s.path("symbol").asText();throw failure("EXPORT-SYMBOL-001","A typed transition source symbol is unavailable.");}
    private static String declaration(JsonNode manifest,ProvisionalRuneGenerator.Function fn,JsonNode port){String text=ProvisionalRuneGenerator.declaration(fn,port);if(LocalTypes.BUILTINS.contains(port.path("type").asText()))return text;String before=fn.namespace()+".T_"+port.path("type").asText().replace("-","");if(!text.startsWith(before))throw failure("EXPORT-TYPE-001","A transition type differs from its exact function declaration.");return symbol(manifest,fn,"localType",port.path("type").asText())+text.substring(before.length());}
    /** Typed transitions make retained fields explicit. The coordinator must call these in order. */
    static void appendTransitions(SortedMap<String,String> files,ObjectNode m,JsonNode d,Map<String,ProvisionalRuneGenerator.Function> f,List<String> order){
        String prefix="FrielW"+hash(d).substring(0,8),source=files.get("rune/contract.rosetta");StringBuilder code=new StringBuilder(source).append("\n// Typed accumulated state. Invoke each transition once using a durable coordinator.\n");Map<String,JsonNode> steps=new HashMap<>();for(JsonNode s:d.path("steps"))steps.put(s.path("occurrenceId").asText(),s);Map<String,Integer> indexes=new HashMap<>();for(int i=0;i<order.size();i++)indexes.put(order.get(i),i+1);ArrayNode transitions=m.putArray("transitions");
        for(int n=1;n<=order.size();n++){
            String occurrence=order.get(n-1);JsonNode step=steps.get(occurrence);var fn=f.get(occurrence);String state=prefix+"State"+n,advance=prefix+"Advance"+n;code.append("\ntype ").append(state).append(":\n    completedStep int (1..1)\n");
            for(int j=1;j<=n;j++){var producer=f.get(order.get(j-1));code.append("    value").append(j).append(" ").append(declaration(m,producer,producer.definition().path("step").path("rune").path("output"))).append("\n");}
            code.append("\nfunc ").append(advance).append(":\n");List<JsonNode> facts=new ArrayList<>();Set<String> seen=new HashSet<>();for(JsonNode read:step.path("reads"))if(read.path("kind").asText().equals("input")&&seen.add(read.path("inputId").asText())){JsonNode fact=null;for(JsonNode i:d.path("externalInputs"))if(i.path("id").equals(read.path("inputId")))fact=i;if(fact==null)throw failure("EXPORT-INPUT-001","A transition scenario fact is unavailable.");facts.add(fact);}
            if(n>1||!facts.isEmpty()){code.append("    inputs:\n");if(n>1)code.append("        previous ").append(prefix).append("State").append(n-1).append(" (1..1)\n");for(JsonNode fact:facts){var owner=f.values().stream().filter(x->x.reference().equals(fact.path("contractRef").path("function"))).findFirst().orElseThrow();JsonNode port=null;for(JsonNode p:owner.definition().path("step").path("rune").path("inputs"))if(p.path("id").equals(fact.path("contractRef").path("inputId")))port=p;code.append("        fact").append(fact.path("id").asText().replace("-","")).append(" ").append(declaration(m,owner,port)).append("\n");}}
            code.append("    output:\n        result ").append(state).append(" (1..1)\n");StringJoiner args=new StringJoiner(", ");for(JsonNode p:fn.definition().path("step").path("rune").path("inputs")){JsonNode read=step.path("reads").path(p.path("id").asText());String expression=switch(read.path("kind").asText()){case "input"->"fact"+read.path("inputId").asText().replace("-","");case "absent"->"empty";case "output"->{Integer index=indexes.get(read.path("occurrenceId").asText());if(index==null||index>=n)throw failure("ORDER-001","A transition reads a value before it exists.");StringBuilder e=new StringBuilder("previous -> value"+index);var producer=f.get(read.path("occurrenceId").asText());for(JsonNode field:read.path("fieldPath"))e.append(" -> ").append(symbol(m,producer,"field",field.asText()));yield "("+e+")";}default->throw failure("EXPORT-INPUT-001","A transition input is unresolved.");};args.add(expression);}
            code.append("    alias calculated: ").append(symbol(m,fn,"function",fn.definition().path("step").path("id").asText())).append("(").append(args).append(")\n");if(n>1)code.append("    condition PreviousStepComplete:\n        previous -> completedStep = ").append(n-1).append("\n");code.append("    set result: ").append(state).append(" { completedStep: ").append(n);for(int j=1;j<=n;j++)code.append(", value").append(j).append(": ").append(j==n?"calculated":"previous -> value"+j);code.append(" }\n");
            transitions.addObject().put("occurrenceId",occurrence).put("position",n).put("stateType",m.path("namespace").asText()+"."+state).put("entryClass",m.path("namespace").asText()+".functions."+advance).put("requiresPreviousState",n>1);
        }
        if(code.length()>1_048_576)throw failure("LIMIT-001","Typed transition source exceeds its one MiB bound.");files.put("rune/contract.rosetta",code.toString());m.put("stateTransitionSemantics","typed-cumulative-transitions/1").put("durableCoordinatorIncluded",false).put("everyComponentExecutionGuaranteed",false).put("executionEnvironmentIncluded",false).put("workflowReplayVerified",false);m.put("runtimeRequirement","Call transition entry classes sequentially with their previous typed state; persist output and progress before advancing. The calculation entry alone does not execute every transition.");
    }
    private Candidate candidate(String id,JsonNode request){prune();Candidate c=candidates.get(uuid(request.path("generationId").asText()));if(c==null||!c.owner.equals(uuid(id))||!c.response.path("bundleHash").equals(request.path("bundleHash")))throw new RuneFunctions.Failure(409,"EXPORT-STALE-001","This draft expired or belongs to another workflow. Generate it again.");return c;}
    public synchronized ObjectNode compile(String id,JsonNode request)throws Exception {Candidate c=candidate(id,request);ObjectNode verification=compiler.validate(c.sources);ObjectNode out=c.response.deepCopy().put("compiled",true).put("sourceStatus","Draft compiler checked; no approval granted");out.set("verification",verification);candidates.put(request.path("generationId").asText(),new Candidate(c.owner,c.definitionHash,out.deepCopy(),c.sources,c.created));return out;}
    public synchronized byte[] download(String id,JsonNode request)throws Exception {Candidate c=candidate(id,request);SortedMap<String,String> files=new TreeMap<>(c.sources);files.put("manifest.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(c.response.path("manifest")));files.put("verification.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(c.response.path("verification")));files.put("README.md","# Draft Rune source\n\nThis package is a draft, not an approval. Compile all Rune files together with the identified Rune 10.10.0 toolchain. Typed transition functions retain prior results; their runtimeRequirement in manifest.json describes the required durable coordinator. The source calculation entry does not guarantee every-component execution. No private scenario values are included.\n");ObjectNode hashes=object();files.forEach((name,text)->hashes.put(name,NativeRuneExecution.hash(text.getBytes(StandardCharsets.UTF_8))));files.put("file-hashes.json",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(hashes));ByteArrayOutputStream out=new ByteArrayOutputStream();try(ZipOutputStream zip=new ZipOutputStream(out,StandardCharsets.UTF_8)){for(var e:files.entrySet()){ZipEntry item=new ZipEntry(e.getKey());item.setTimeLocal(LocalDateTime.of(1980,1,1,0,0));zip.putNextEntry(item);zip.write(e.getValue().getBytes(StandardCharsets.UTF_8));zip.closeEntry();}}if(out.size()>12_582_912)throw failure("LIMIT-001","The draft archive exceeds its 12 MiB limit.");return out.toByteArray();}
    public byte[] packageArchive(String id,JsonNode request)throws Exception {
        closed(request,"definition","approved","mode","occurrenceId");if(mode(request).equals("function"))throw failure("INPUT-001","Choose the whole workflow to export its replay runtime.");ObjectNode d=definition(id,request);JsonNode validation=workflows.validate(d);if(!validation.path("ready").asBoolean())throw failure("INCOMPLETE-001",validation.path("findings").isEmpty()?"Implement the placeholder functions before exporting an executable workflow package. Simulated outputs are test evidence only.":validation.path("findings").get(0).path("message").asText());JsonNode approval=null;
        if(request.path("approved").asBoolean()){
            var approvals=new org.finos.cdm.author.workspace.WorkflowApprovals(storage,workflows,revisions);ObjectNode check=approvals.inspect(id);if(!check.path("approved").asBoolean()||!workflows.view(id).path("definition").equals(d)||!check.path("definitionHash").equals(d.path("contentHash")))throw failure("APPROVAL-001","Approve this exact saved workflow and its selected functions after its completed test before exporting an approved package.");approval=check.path("approval");
        }
        byte[] archive=new WorkflowReplayPackage(repository,storage,revisions).archive(d,approval);
        if(request.path("approved").asBoolean()){ObjectNode check=new org.finos.cdm.author.workspace.WorkflowApprovals(storage,workflows,revisions).inspect(id);if(!check.path("approved").asBoolean()||!check.path("approval").equals(approval)||!workflows.view(id).path("definition").equals(d))throw new RuneFunctions.Failure(409,"EXPORT-STALE-001","The approved subject changed during packaging. Refresh and retry.");}
        return archive;
    }
    private void prune(){long now=System.nanoTime();candidates.entrySet().removeIf(e->now-e.getValue().created>600_000_000_000L);}
}
