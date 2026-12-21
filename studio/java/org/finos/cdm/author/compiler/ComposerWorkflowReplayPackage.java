package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.*;
import org.finos.cdm.author.workspace.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.*;
import java.io.*;
import java.util.zip.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Bounded self-contained replay closure. No owner run, scenario or credential is exported. */
public final class ComposerWorkflowReplayPackage {
 private static final long MAX_RECONSTRUCTED=536870912L,MAX_ARCHIVE=134217728L,MAX_DECLARATIONS=33554432L,MAX_MEMBER=67108864L;
 static final class BoundedOutputStream extends FilterOutputStream {
  private final long limit;private long count;
  BoundedOutputStream(OutputStream out,long limit){super(out);if(limit<0)throw new IllegalArgumentException("Negative output bound");this.limit=limit;}
  private void check(long size){if(size>limit-count)throw failure("LIMIT-001","Replay output exceeds its bounded allocation.");}
  @Override public void write(int value)throws IOException{check(1);out.write(value);count++;}
  @Override public void write(byte[] bytes,int offset,int length)throws IOException{Objects.checkFromIndexSize(offset,length,bytes.length);check(length);out.write(bytes,offset,length);count+=length;}
 }
 static final class ClosureBudget {
  final long totalLimit,declarationLimit;long total,declarations;int count;
  ClosureBudget(long totalLimit,long declarationLimit){this.totalLimit=totalLimit;this.declarationLimit=declarationLimit;}
  long remainingDeclaration(){return Math.min(totalLimit-total,declarationLimit-declarations);}
  void reserve(long size,boolean declaration){if(size<0||size>totalLimit-total||declaration&&size>declarationLimit-declarations||count>=16384)throw failure("LIMIT-001","Replay closure exceeds its bounded allocation.");total+=size;if(declaration)declarations+=size;count++;}
 }
 private static final List<String> PROFILES=List.of("native-number-addition/1","native-scalars/2","native-structures/3","native-collections/4","native-local/5","native-general/6","native-connected/7","native-connected/9");
 private static final List<String> STORES=List.of("native-functions","native-scalar-functions","native-structured-functions","native-collection-functions","native-local-functions","native-general-functions","native-connected-functions","native-value-functions");
 private final Path repository,release,storage;private final NativeFunctionRevisions functions;
 public ComposerWorkflowReplayPackage(Path repository,Path storage,NativeFunctionRevisions functions){this.repository=repository.toAbsolutePath().normalize();this.release=this.repository.getParent();this.storage=storage;this.functions=functions;}
 private final Map<String,Path> disk=new TreeMap<>();private final Map<String,byte[]> memory=new TreeMap<>();private ClosureBudget budget;
 private void disk(String name,Path p)throws Exception{if(name.contains("..")||name.startsWith("/"))throw failure("PATH-001","Invalid replay member path.");safe(p);if(!Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS))throw failure("PIN-001","A required replay file is unavailable: "+name);Path old=disk.get(name);if(old!=null){if(!old.equals(p))throw failure("IDENTITY-001","A replay member has conflicting sources.");return;}long size=Files.size(p);if(size>MAX_MEMBER)throw failure("LIMIT-001","A replay member exceeds 64 MiB.");budget.reserve(size,false);disk.put(name,p);}
 private void memory(String name,JsonNode value)throws Exception{ByteArrayOutputStream bytes=new ByteArrayOutputStream();JSON.writerWithDefaultPrettyPrinter().writeValue(new BoundedOutputStream(bytes,budget.remainingDeclaration()),value);memory(name,bytes.toByteArray());}
 private void memory(String name,byte[] value){if(memory.containsKey(name))throw failure("IDENTITY-001","A replay declaration is duplicated.");budget.reserve(value.length,true);memory.put(name,value);}
 private static byte[] fileBytes(Path path)throws Exception{if(Files.size(path)>MAX_MEMBER)throw failure("LIMIT-001","A replay member exceeds 64 MiB.");ByteArrayOutputStream bytes=new ByteArrayOutputStream();try(InputStream in=Files.newInputStream(path)){in.transferTo(new BoundedOutputStream(bytes,MAX_MEMBER));}return bytes.toByteArray();}
 private void collect(JsonNode value,Map<String,JsonNode> refs){if(value.isObject()){if(value.has("function")&&(value.path("function").has("functionId")||value.path("function").has("moduleId")))refs.put(hash(value.path("function")),value.path("function"));value.fields().forEachRemaining(e->collect(e.getValue(),refs));}else if(value.isArray())value.forEach(n->collect(n,refs));}
 private void provenance(JsonNode definition)throws Exception {
  JsonNode source=definition.path("sourceComposition");if(source.isMissingNode()){for(JsonNode step:definition.path("steps"))if(step.has("childDefinition"))provenance(step.path("childDefinition"));return;}String id=uuid(source.path("id").asText());int revision=source.path("revision").asInt();if(revision<1)throw failure("PIN-001","The source composition revision is unavailable.");String relative="native-compositions/"+id+"/revisions/"+revision+".json";Path path=storage.resolve(relative);ObjectNode original=read(path);if(!original.path("packageId").asText().equals(id)||original.path("packageRevision").asInt()!=revision||!original.path("contentHash").equals(source.path("contentHash")))throw failure("PIN-001","The exact source composition provenance differs.");disk("records/"+relative,path);
  for(JsonNode step:definition.path("steps"))if(step.has("childDefinition"))provenance(step.path("childDefinition"));
 }
 public synchronized byte[] archive(JsonNode definition,JsonNode approval)throws Exception{
  disk.clear();memory.clear();budget=new ClosureBudget(MAX_RECONSTRUCTED,MAX_DECLARATIONS);Map<String,JsonNode> refs=new LinkedHashMap<>();collect(definition,refs);Set<Integer> profiles=new HashSet<>();
  memory("workflow.json",definition);ObjectNode scenarioSchema=object().put("schemaVersion","friel-workflow-scenario-inputs/1").put("workflowDefinitionHash",hash(definition));scenarioSchema.set("externalInputs",definition.path("externalInputs").deepCopy());memory("scenario-schema.json",scenarioSchema);provenance(definition);if(approval!=null&&!approval.isMissingNode())memory("approval.json",approval);
  ProvidedFunctions provided=new ProvidedFunctions(repository,functions);
  for(JsonNode ref:refs.values()){
   if(provided.isProvided(ref)){provided.descriptor(ref);for(Iterator<String> paths=ref.path("lock").path("files").fieldNames();paths.hasNext();){String path=paths.next();disk("application/"+path,repository.resolve(path));}continue;}
   int p=PROFILES.indexOf(ref.path("featureProfile").asText());if(p<0||!ref.path("kind").asText().equals("definition"))throw failure("PROFILE-001","Replay requires exact supported completed functions.");profiles.add(p);ObjectNode d=functions.resolve(ref);if(!functions.findings(d.path("step"),p).isEmpty()||!d.path("dependencyLock").equals(functions.lock(p)))throw failure("PIN-001","A selected replay function is incomplete or unavailable.");
   memory("records/"+STORES.get(p)+"/"+uuid(ref.path("functionId").asText())+"/definitions/"+ref.path("revision").asInt()+".json",d);
   String rune=switch(p){case 0->new NativeRuneExecution(repository).emit(d.path("step"),ref.path("revision").asInt()).rune();case 1->new ScalarRuneExecution(repository).emit(d.path("step"),ref.path("revision").asInt()).rune();case 2->new StructuredRuneExecution(repository).emit(d.path("step"),ref.path("revision").asInt()).rune();case 3->new CollectionRuneExecution(repository).emit(d.path("step"),ref.path("revision").asInt()).rune();case 4->new LocalRuneExecution(repository).emit(d.path("step"),ref.path("revision").asInt()).rune();case 6->new ConnectedRuneExecution(repository).emit(d.path("step"),ref.path("revision").asInt()).rune();case 7->new ValueRuneExecution(repository).emit(d.path("step"),ref.path("revision").asInt()).rune();default->new GeneralRuneExecution(repository).emit(d.path("step"),ref.path("revision").asInt()).rune();};memory("rune/functions/"+ref.path("functionId").asText().replace("-","")+"/r_"+ref.path("revision").asInt()+"/function.rosetta",rune.getBytes(StandardCharsets.UTF_8));
   for(Iterator<String> paths=ref.path("dependencyLock").path("implementationHashes").fieldNames();paths.hasNext();){String path=paths.next();disk("application/"+path,repository.resolve(path));}
  }
  boolean historic=ComposerWorkflowApi.requiresHistoricRuntime(definition);
  if(historic){
   Path prior=release.resolve("compatibility/review86"),manifestPath=prior.resolve("manifest.json");
   String manifestSha="4e864a891b2caf4337cb65586a4ed6c7195447ccdb5bf0bfa04db67c2d404201";
   if(!NativeRuneExecution.hash(fileBytes(manifestPath)).equals(manifestSha))throw failure("PIN-001","The exact historic runtime seal is unavailable for this saved contract.");
   JsonNode manifest=JSON.readTree(manifestPath.toFile());if(!manifest.path("files").isObject()||manifest.path("files").size()>10000)throw failure("PIN-001","The historic runtime closure is invalid.");
   disk("compatibility/review86/manifest.json",manifestPath);
   for(var it=manifest.path("files").fields();it.hasNext();){var entry=it.next();String name=entry.getKey();Path path=prior.resolve(name).normalize();if(!path.startsWith(prior)||!NativeRuneExecution.hash(fileBytes(path)).equals(entry.getValue().asText()))throw failure("PIN-001","The exact historic runtime closure differs.");disk("compatibility/review86/"+name,path);}
  }
  memory("provided-functions.json",provided.catalogue());
  // New coordinator/provided source closure, with original pinned classes and helpers preserved.
  for(String name:List.of("workspace/ComposerWorkflowService","workspace/ComposerWorkflowScenarios","workspace/ProvidedFunctions","workspace/ProvidedFunctionTests","operation/SuppliedNativeFunctions","operation/RoundUp","operation/RoundDown")){String relative="p0-evidence/src/main/java/org/finos/cdm/author/"+name+".java";disk("application/"+relative,repository.resolve(relative));}
  if(FrameworkWorkflowService.isFramework(definition))for(String name:List.of("FrameworkWorkflowService","FrameworkWorkflowScenarios","FrameworkObservations","WorkflowChoices")){String relative="p0-evidence/src/main/java/org/finos/cdm/author/workspace/"+name+".java";disk("application/"+relative,repository.resolve(relative));}
  for(String helper:List.of("native_rounding_run.py","native_rounding_down_run.py","isolated_proof.py","container_guard.py")){String relative="p0-evidence/src/test/compiler/"+helper;disk("application/"+relative,repository.resolve(relative));}
  // Function constructors are available for all original profiles; their exact profiles remain unchanged.
  for(int i:List.of(1,2,3,4,5,6,7,9))disk("application/p0-evidence/authoring/RuneFunctionProfile-v"+i+".json",repository.resolve("p0-evidence/authoring/RuneFunctionProfile-v"+i+".json"));
  disk("application/p0-evidence/src/main/java/org/finos/cdm/author/workspace/WorkflowService.java",repository.resolve("p0-evidence/src/main/java/org/finos/cdm/author/workspace/WorkflowService.java"));
  disk("application/p0-evidence/src/main/java/org/finos/cdm/author/workspace/WorkflowPlaceholders.java",repository.resolve("p0-evidence/src/main/java/org/finos/cdm/author/workspace/WorkflowPlaceholders.java"));
  Path scenarioSource=repository.resolve("p0-evidence/src/main/java/org/finos/cdm/author/workspace/WorkflowScenarios.java");if(Files.isRegularFile(scenarioSource))disk("application/p0-evidence/src/main/java/org/finos/cdm/author/workspace/WorkflowScenarios.java",scenarioSource);
  for(String name:List.of("persistence/NativeCompositionRecords","workspace/NativeCompositionWorkspace","function/NativeFunctionRevisions","function/NativeConnectionValues","function/RuneFunctionWorkspace","validation/NativeCompositionValidator","compiler/NativeCompositionRun")){String relative="p0-evidence/src/main/java/org/finos/cdm/author/"+name+".java";disk("application/"+relative,repository.resolve(relative));}
  for(int p:profiles){JsonNode profile=JSON.readTree(repository.resolve("p0-evidence/authoring/RuneFunctionProfile-v"+(p==7?9:p+1)+".json").toFile());String capture=profile.path("capture").asText();if(capture.contains("..")||capture.startsWith("/"))throw failure("PATH-001","Invalid pinned runtime capture.");for(JsonNode dep:profile.path("dependencies")){String relative=dep.path("path").asText();if(!relative.matches("lib/[A-Za-z0-9_.-]+\\.jar"))throw failure("PATH-001","Invalid pinned dependency.");Path file=repository.resolve(capture).resolve(relative);disk("application/"+capture+"/"+relative,file);if(!NativeRuneExecution.hash(fileBytes(file)).equals(dep.path("sha256").asText()))throw failure("PIN-001","Replay dependency differs from its native profile.");}}
  try(var paths=Files.walk(release.resolve("classes"))){for(Path p:paths.filter(x->x.toString().endsWith(".class")).toList())disk("classes/"+release.resolve("classes").relativize(p).toString().replace('\\','/'),p);}
  try(var paths=Files.list(release.resolve("lib"))){for(Path p:paths.filter(x->x.getFileName().toString().endsWith(".jar")).toList())disk("lib/"+p.getFileName(),p);}
  ObjectNode manifest=object().put("schemaVersion",historic?"friel-composer-replay-package/2":"friel-composer-replay-package/1").put("historicRuntimeIncluded",historic).put("maxMembers",16384).put("workflowDefinitionHash",hash(definition)).put("approved",approval!=null&&!approval.isMissingNode()).put("runtimeCoordinatorIncluded",true).put("sourceOfFinancialCalculation","Exact pinned Rune functions and provided Java modules").put("privateScenarioIncluded",false).put("maxReconstructedBytes",MAX_RECONSTRUCTED).put("maxArchiveBytes",MAX_ARCHIVE).put("maxDeclarationBytes",MAX_DECLARATIONS).put("maxMemberBytes",MAX_MEMBER);manifest.set("profileLock",definition.path("profileLock"));manifest.putArray("hostRequirements").add("Java 21 with exact version "+definition.path("profileLock").path("legacyDependencyLock").path("javaVersion").asText()+" from the captured orchestration lock").add("Python 3").add("Docker with the exact image declared by the included native profiles");ObjectNode members=manifest.putObject("files");long total=0;
  for(var e:disk.entrySet()){byte[] bytes=fileBytes(e.getValue());total+=bytes.length;members.put(e.getKey(),NativeRuneExecution.hash(bytes));}for(var e:memory.entrySet()){total+=e.getValue().length;members.put(e.getKey(),NativeRuneExecution.hash(e.getValue()));}if(total>536870912||members.size()>16384)throw failure("LIMIT-001","Replay runtime closure exceeds its versioned package bounds.");manifest.put("reconstructedBytes",total);byte[] manifestBytes=JSON.writerWithDefaultPrettyPrinter().writeValueAsBytes(manifest);String manifestHash=NativeRuneExecution.hash(manifestBytes);
  ByteArrayOutputStream result=new ByteArrayOutputStream();Set<String> written=new HashSet<>();try(ZipOutputStream zip=new ZipOutputStream(new BoundedOutputStream(result,MAX_ARCHIVE),StandardCharsets.UTF_8)){zip.setLevel(1);entry(zip,"package-manifest.json",manifestBytes);entry(zip,"workflow.json",memory.get("workflow.json"));entry(zip,"scenario-schema.json",memory.get("scenario-schema.json"));entry(zip,"replay.py",launcher(manifestHash,hash(definition)).getBytes(StandardCharsets.UTF_8));entry(zip,"README.md",("# Workflow replay package\n\n"+(manifest.path("approved").asBoolean()?"This exact workflow has the included scoped approval.":"This is an unapproved draft workflow package.")+"\n\nRequires Java 21 with exact version "+definition.path("profileLock").path("legacyDependencyLock").path("javaVersion").asText()+", Python 3 and Docker with the image identified in the included native profiles. It does not need a running Friel application. Run `python3 replay.py /absolute/path/to/scenario.json /absolute/path/to/new-output-directory`. The scenario is a JSON object keyed by the captured external-input IDs in scenario-schema.json; workflow.json supplies the full declaration. No populated scenario values are included.\n\nThe launcher checks the readable declarations and every captured member before creating the isolated runtime. The exact native coordinator executes sequentially, retains typed prior outputs, stops after a required failure and writes the full trace to the chosen output directory. Original Rune functions use their unchanged isolated compiler, codec and validators; provided Java modules use their exact captured isolated source and numeric contract. The package includes no provider request or operational settlement action. The workflow's financial correctness remains subject to its separate review.\n").getBytes(StandardCharsets.UTF_8));for(var e:disk.entrySet()){String h=members.path(e.getKey()).asText();if(written.add(h)){byte[] bytes=fileBytes(e.getValue());if(!NativeRuneExecution.hash(bytes).equals(h))throw failure("PIN-001","Runtime changed during replay packaging.");entry(zip,"objects/"+h,bytes);}}for(var e:memory.entrySet()){String h=members.path(e.getKey()).asText();if(written.add(h))entry(zip,"objects/"+h,e.getValue());}}
  if(result.size()>134217728)throw failure("LIMIT-001","Replay archive exceeds its 128 MiB compressed bound.");return result.toByteArray();
 }
 private static void entry(ZipOutputStream zip,String name,byte[] bytes)throws Exception{ZipEntry e=new ZipEntry(name);e.setTimeLocal(LocalDateTime.of(1980,1,1,0,0));zip.putNextEntry(e);zip.write(bytes);zip.closeEntry();}
 private static String launcher(String manifestHash,String definitionHash){return """
#!/usr/bin/env python3
import hashlib,json,pathlib,shutil,subprocess,sys,tempfile
root=pathlib.Path(__file__).resolve().parent
def digest(p):
 h=hashlib.sha256()
 with p.open('rb') as stream:
  for chunk in iter(lambda:stream.read(65536),b''):h.update(chunk)
 return h.hexdigest()
manifest=root/'package-manifest.json'
if manifest.stat().st_size>4194304:raise SystemExit('Package manifest exceeds its bound')
if digest(manifest)!='%s':raise SystemExit('Package manifest differs from its captured seal')
m=json.loads(manifest.read_text())
for name in ['workflow.json','scenario-schema.json']:
 p=root/name
 if p.is_symlink() or not p.is_file() or digest(p)!=m['files'][name]:raise SystemExit('Readable declaration differs: '+name)
if len(sys.argv)!=3:raise SystemExit('Use python3 replay.py scenario.json new-output-directory')
scenario=pathlib.Path(sys.argv[1]).resolve(strict=True)
if scenario.stat().st_size>262144:raise SystemExit('Scenario exceeds 256 KiB')
output=pathlib.Path(sys.argv[2]).absolute()
if output.exists():raise SystemExit('Choose a new output directory to preserve earlier evidence')
output.parent.mkdir(parents=True,exist_ok=True)
if output.parent.resolve()!=output.parent:raise SystemExit('Output parent must use its real filesystem path')
total=0
for name,h in m['files'].items():
 p=pathlib.PurePosixPath(name)
 if p.is_absolute() or '..' in p.parts:raise SystemExit('Invalid package member path')
 source=root/'objects'/h
 if source.is_symlink() or not source.is_file():raise SystemExit('Package member is unavailable: '+name)
 size=source.stat().st_size
 if size>m['maxMemberBytes']:raise SystemExit('Package member exceeds its bound: '+name)
 total+=size
 if total>m['maxReconstructedBytes']:raise SystemExit('Runtime exceeds captured bound')
 if digest(source)!=h:raise SystemExit('Package member differs: '+name)
with tempfile.TemporaryDirectory(prefix='friel-workflow-replay-') as temporary:
 runtime=pathlib.Path(temporary).resolve()
 for name,h in m['files'].items():
  target=runtime/name;target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(root/'objects'/h,target)
 cp=str(runtime/'classes')+':'+':'.join(str(p) for p in sorted((runtime/'lib').glob('*.jar')))
 subprocess.run(['java','-Xss16m','-Xmx768m','-cp',cp,'org.finos.cdm.author.compiler.ComposerWorkflowReplayMain',str(runtime),str(scenario),str(output),'%s'],check=True)
""".formatted(manifestHash,definitionHash);}
}
