package org.finos.cdm.author.ui;

import java.io.*;
import java.nio.file.*;
import java.nio.channels.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.sun.net.httpserver.*;
import org.finos.cdm.author.function.RuneFunctions;
import org.finos.cdm.author.workspace.*;
import org.finos.cdm.author.compiler.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Community has a dedicated, loopback-only entry point and explicit application routes. */
public final class CommunityDesktop implements AutoCloseable {
    private final Path storage, web;
    private final LibraryActions catalog;
    private final java.util.concurrent.locks.ReentrantReadWriteLock libraryGate=new java.util.concurrent.locks.ReentrantReadWriteLock(true);
    // One rule and its independent replay can compile together. Each has
    // its own directory, pinned definition, worker budget and cleanup proof.
    private final Semaphore preparation=new Semaphore(2);
    private final HttpServer server;
    private static final boolean windows=File.separatorChar!= '/';
    private static String secret(){
        byte[] random=new byte[32];
        new java.security.SecureRandom().nextBytes(random);
        return HexFormat.of().formatHex(random);
    }
    private final String key=secret();
    private final String launch=secret();
    private final long issued=System.nanoTime();
    private final java.util.concurrent.atomic.AtomicBoolean claimed=new java.util.concurrent.atomic.AtomicBoolean();
    private static boolean matches(Headers headers,String name,String expected){
        var values=headers.get(name);
        return values!=null && values.size()==1 && java.security.MessageDigest.isEqual(
            expected.getBytes(java.nio.charset.StandardCharsets.US_ASCII),
            values.get(0).getBytes(java.nio.charset.StandardCharsets.US_ASCII));
    }
    private final ExecutorService requests=new ThreadPoolExecutor(4,12,30,TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(64),new ThreadPoolExecutor.CallerRunsPolicy());
    private final ExecutorService exports=Executors.newFixedThreadPool(2);
    private final ContractLogicReview logicReview;
    private final ComposerStatusService status;
    private final ContractTests contractTests;
    private final TestedRuneReleases testedRune;
    private final ScenarioResultReviews scenarioReviews;
    private final Path repository;
    private final org.finos.cdm.author.workspace.WorkbenchPresentation presentation;
    private final org.finos.cdm.author.function.RuneFunctionWorkspace functions, trials;
    private final org.finos.cdm.author.persistence.NativeCompositionRecords nativeRecords;
    private final org.finos.cdm.author.function.NativeFunctionRevisions nativeRevisions;
    private final org.finos.cdm.author.function.SavedFunctionTests savedFunctionTests;
    private final org.finos.cdm.author.function.SavedFunctionApprovals savedFunctionApprovals;
    private final org.finos.cdm.author.workspace.NativeCompositionWorkspace nativeWorkspace;
    private final org.finos.cdm.author.workspace.NativeFunctionCompositionAuthoring nativeAuthoring;
    private final org.finos.cdm.author.workspace.NativeComponentCleanup nativeCleanup;
    private final org.finos.cdm.author.workspace.NativeSetupSuggestions nativeSetup;
    private final org.finos.cdm.author.workspace.NativeRuntimeInputs nativeRuntime;
    private final org.finos.cdm.author.workspace.NativeCanvasPresentation nativeCanvas;
    private final org.finos.cdm.author.compiler.NativeCompositionRun nativeRuns;
    private final org.finos.cdm.author.workspace.WorkflowService workflows;
    private final org.finos.cdm.author.compiler.WorkflowRuneExport workflowRune;
    private final org.finos.cdm.author.workspace.ComposerWorkflowApi composerWorkflows;
    private final org.finos.cdm.author.workspace.WorkflowFunctionAuthoring workflowFunctionAuthoring;

    public CommunityDesktop(Path repository,Path storage,Path web) throws Exception {
        this.storage=storage;
        this.web=web.toRealPath();
        this.repository=repository;
        presentation = new org.finos.cdm.author.workspace.WorkbenchPresentation(this.storage);
        functions = new org.finos.cdm.author.function.RuneFunctionWorkspace(this.storage, repository);
        Path trialsDir=storage.resolve("quick-tests");
        safe(trialsDir);
        Files.createDirectories(trialsDir);
        trials = new org.finos.cdm.author.function.RuneFunctionWorkspace(trialsDir,repository);
        nativeRecords = new org.finos.cdm.author.persistence.NativeCompositionRecords(this.storage, repository);
        nativeRevisions = new org.finos.cdm.author.function.NativeFunctionRevisions(this.storage, repository, functions);
        savedFunctionTests = new org.finos.cdm.author.function.SavedFunctionTests(this.storage, nativeRevisions);
        savedFunctionApprovals = new org.finos.cdm.author.function.SavedFunctionApprovals(this.storage, repository, nativeRevisions, functions, savedFunctionTests);
        nativeWorkspace = new org.finos.cdm.author.workspace.NativeCompositionWorkspace(nativeRecords, nativeRevisions);
        nativeAuthoring = new org.finos.cdm.author.workspace.NativeFunctionCompositionAuthoring(nativeRecords, nativeRevisions, nativeWorkspace);
        nativeCleanup = new org.finos.cdm.author.workspace.NativeComponentCleanup(nativeRecords, nativeRevisions, nativeWorkspace);
        nativeSetup = new org.finos.cdm.author.workspace.NativeSetupSuggestions(nativeRecords, nativeRevisions, nativeWorkspace);
        nativeRuntime = new org.finos.cdm.author.workspace.NativeRuntimeInputs(nativeRecords,nativeRevisions,nativeWorkspace);
        nativeCanvas = new org.finos.cdm.author.workspace.NativeCanvasPresentation(this.storage);
        nativeRuns = new org.finos.cdm.author.compiler.NativeCompositionRun(nativeRecords, nativeRevisions);
        workflows = new org.finos.cdm.author.workspace.WorkflowService(this.storage,repository,nativeRecords,nativeRevisions);
        workflowRune = new org.finos.cdm.author.compiler.WorkflowRuneExport(repository,this.storage,nativeRevisions,workflows);
        composerWorkflows = new org.finos.cdm.author.workspace.ComposerWorkflowApi(this.storage,repository,nativeRecords,nativeRevisions);
        workflowFunctionAuthoring = new org.finos.cdm.author.workspace.WorkflowFunctionAuthoring(this.storage,composerWorkflows,nativeRevisions);
        scenarioReviews=new ScenarioResultReviews(storage,composerWorkflows,workflows);
        var contractExports=new ContractExports(repository,storage,composerWorkflows,workflowRune,scenarioReviews,exports,nativeRevisions);
        catalog=new LibraryActions(storage,nativeRecords,composerWorkflows,functions,nativeRevisions,repository);
        contractTests=new ContractTests(storage,new ContractTestSchema(storage,repository,composerWorkflows,workflows,nativeRecords),composerWorkflows,workflows);
        scenarioReviews.withContractTests(contractTests);
        logicReview=new ContractLogicReview(storage,composerWorkflows,contractTests);
        testedRune=new TestedRuneReleases(storage,logicReview,contractTests,contractExports,exports);
        status=new ComposerStatusService(nativeWorkspace,nativeRevisions,savedFunctionApprovals,workflows,new WorkflowApprovals(storage,workflows,nativeRevisions),composerWorkflows)
          .withScenarioReviews(scenarioReviews).withFunctionEvidence(new ComposerFunctionEvidence(storage)).withContractTests(contractTests).withTestedRune(testedRune);
        server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.setExecutor(requests);
        server.createContext("/",this::handle);
    }
    public void close() {
        server.stop(1);
        requests.shutdown();
        try { requests.awaitTermination(7,TimeUnit.SECONDS); } catch(InterruptedException e){Thread.currentThread().interrupt();}
        testedRune.close();
        contractTests.close();
        composerWorkflows.close();
        workflows.close();
        exports.shutdown();
    }
    public static void main(String[] args) throws Exception {
        Path root=Path.of(".").toRealPath();
        Path data=Boolean.getBoolean("community.session") ? root.getParent().getParent() : root.getParent();
        Path dir=data.resolve("library");
        if(!Files.isRegularFile(data.resolve(".community-desktop"),LinkOption.NOFOLLOW_LINKS))
            throw new IOException("Start the isolated Community launcher.");
        safe(dir);
        Files.createDirectories(dir);
        try(var channel=FileChannel.open(dir.resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);
            var lock=channel.tryLock()){
            if(lock==null)throw new IOException("This library is open in another window.");
            try(var desktop=new CommunityDesktop(root,dir,Path.of(args[0]))){
                desktop.server.start();
                System.out.println("READY http://127.0.0.1:"+desktop.server.getAddress().getPort()+"/"+(windows?"launch#"+desktop.launch:""));
                System.out.flush();
                System.in.read();
            }
        }
        System.exit(0);
    }
    private void handle(HttpExchange x) throws IOException {
        var headers=x.getResponseHeaders();
        headers.set("Cache-Control","no-store");
        headers.set("X-Content-Type-Options","nosniff");
        headers.set("Referrer-Policy","no-referrer");
        headers.set("Content-Security-Policy","default-src 'self'; object-src 'none'; base-uri 'none'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'");
        try {
            String method=x.getRequestMethod(),path=x.getRequestURI().getRawPath();
            var h=x.getRequestHeaders();
            String host="127.0.0.1:"+server.getAddress().getPort(),origin=h.getFirst("Origin");
            boolean write=!method.equals("GET");
            if(!host.equals(h.getFirst("Host")) || ((write||origin!=null)&&!("http://"+host).equals(origin)))
                throw new RuneFunctions.Failure(403,"ACCESS","Use the active local window.");
            if(!path.matches("/[a-zA-Z0-9_./-]*")||path.contains("..")||path.contains("//"))
                throw new RuneFunctions.Failure(404,"PATH","Page unavailable.");
            if(windows && path.equals("/launch")){
                if(!write){
                    String html="<!doctype html><html lang=en><title>Friel Community</title><body>Opening Friel…<script src=/assets/session.js></script></body></html>";
                    bytes(x,200,"text/html; charset=utf-8",html.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                }else if(method.equals("POST") && System.nanoTime()-issued<TimeUnit.MINUTES.toNanos(2)
                      && matches(h,"X-Friel-Launch",launch) && claimed.compareAndSet(false,true)){
                    bytes(x,200,"text/plain",key.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                }else error(x,403,"ACCESS","Open Friel from the desktop.");
                return;
            }
            if(!write && (path.equals("/")||path.equals("/functions")||path.equals("/blocks")||path.equals("/rune-workspace"))){
                String page=path.equals("/")?"workbench":path.substring(1);
                var q=x.getRequestURI().getRawQuery();
                if(q!=null && q.matches(".*(?:view=decomposer|desk=owen|configure=1|view=cdm-|view=domain-).*"))
                    throw new RuneFunctions.Failure(404,"PATH","Page unavailable.");
                if(!windows)headers.add("Set-Cookie","FrielCommunity"+server.getAddress().getPort()+"="+key+"; HttpOnly; SameSite=Strict; Path=/");
                bytes(x,200,"text/html; charset=utf-8",Files.readAllBytes(web.resolve(page+".html")));return;
            }
            if(!write&&path.equals("/favicon.ico")){x.sendResponseHeaders(204,-1);return;}
            if(!write&&path.matches("/assets/[A-Za-z0-9_-]+[.](css|js|png)")){
                var asset=web.resolve(path.substring(8));
                if(Files.isRegularFile(asset,LinkOption.NOFOLLOW_LINKS)){
                    bytes(x,200,path.endsWith(".js")?"text/javascript; charset=utf-8":path.endsWith(".css")?"text/css; charset=utf-8":"image/png",Files.readAllBytes(asset));return;
                }
            }
            if(!path.startsWith("/api/"))throw new RuneFunctions.Failure(404,"PATH","Page unavailable.");
            if(!configurationAccess(x,write))throw new RuneFunctions.Failure(403,"ACCESS","Reopen the Community desktop.");
            java.util.concurrent.locks.Lock gate=path.equals("/api/catalog")?libraryGate.writeLock():libraryGate.readLock();
            gate.lock();
            try { dispatch(x,method,path); } finally { gate.unlock(); }
        }catch(RuneFunctions.Failure e){functionError(x,e);}
        catch(NoSuchFileException e){error(x,404,"REF-001","That item is unavailable. Reopen the library.");}
        catch(IllegalArgumentException e){error(x,400,"INPUT","Check the information supplied.");}
        catch(Exception e){System.err.println("Local request failed: "+e.getClass().getSimpleName());e.printStackTrace(System.err);
            error(x,500,"LOCAL","This action could not finish. Reopen the saved item and try again.");}
        finally{x.close();}
    }
    private static void error(HttpExchange x,int status,String code,String message)throws IOException{
        json(x,status,object().put("code",code).put("message",message));
    }
    private static void json(HttpExchange x,int status,JsonNode n)throws IOException{
        bytes(x,status,"application/json; charset=utf-8",JSON.writeValueAsBytes(n));
    }
    private static void bytes(HttpExchange x,int status,String mime,byte[] b)throws IOException{
        x.getResponseHeaders().set("Content-Type",mime);
        x.sendResponseHeaders(status,b.length);
        x.getResponseBody().write(b);
    }
    private static JsonNode body(HttpExchange x)throws IOException{return functionBody(x);}
    private boolean configurationAccess(HttpExchange exchange,boolean write){
        String host=exchange.getRequestHeaders().getFirst("Host"),origin=exchange.getRequestHeaders().getFirst("Origin");
        int port=server.getAddress().getPort();
        if(!Set.of("127.0.0.1:"+port,"localhost:"+port).contains(Objects.toString(host,"")))return false;
        if((write||origin!=null)&&!("http://"+host).equals(origin))return false;
        if(windows)return claimed.get() && matches(exchange.getRequestHeaders(),"X-Friel-Session",key)
            && (!write||Objects.toString(exchange.getRequestHeaders().getFirst("Content-Type"),"").toLowerCase(java.util.Locale.ROOT).startsWith("application/json"));
        String cookie=Objects.toString(exchange.getRequestHeaders().getFirst("Cookie"),"");
        if(Arrays.stream(cookie.split(";")).map(String::strip).noneMatch(value->value.equals("FrielCommunity"+port+"="+key)))return false;
        return !write||Objects.toString(exchange.getRequestHeaders().getFirst("Content-Type"),"").toLowerCase(java.util.Locale.ROOT).startsWith("application/json");
    }
    private static JsonNode functionBody(HttpExchange x) throws IOException {
        if (!"application/json".equals(x.getRequestHeaders().getFirst("Content-Type")))
            throw new IllegalArgumentException("Send JSON form data.");
        byte[] bytes=x.getRequestBody().readNBytes(4_194_305);
        if(bytes.length>4_194_304)throw new IllegalArgumentException("Function data exceeds the 4 MiB request limit.");
        try{JsonNode n=JSON.readTree(bytes);if(n==null||!n.isObject())throw new IllegalArgumentException();return n;}
        catch(IOException e){throw new IllegalArgumentException("Function data is not valid JSON.");}
    }

    private volatile boolean verifierStarted;
    private synchronized boolean compilerAvailable() {
        if(verifierStarted)return true;
        try {
            return verifierStarted=tool("python3","-BS",repository.resolve("p0-evidence/src/test/compiler/isolated_proof.py").toString());
        } catch(Exception e){return false;}
    }
    private static boolean tool(String... command)throws Exception{
        Process p=new ProcessBuilder(command).redirectOutput(ProcessBuilder.Redirect.DISCARD)
            .redirectError(ProcessBuilder.Redirect.DISCARD).start();
        try{
            p.getOutputStream().close();
            return p.waitFor(12,TimeUnit.SECONDS)&&p.exitValue()==0;
        } finally {if(p.isAlive())p.destroyForcibly();}
    }
    // Explicit, immutable working copies. These never confer a run or approval.
    private synchronized JsonNode playgroundCopies(JsonNode input,String id) throws IOException {
        Path root=storage.resolve("playground-copies");
        if(!Files.exists(root,LinkOption.NOFOLLOW_LINKS))Files.createDirectory(root);
        if(!Files.isDirectory(root,LinkOption.NOFOLLOW_LINKS))throw new IOException("Invalid draft directory");
        if(input!=null){
            closed(input,"title","draft","contract","occurrence","revision");
            if(input.hasNonNull("contract"))uuid(input.path("contract").asText());
            if(input.hasNonNull("occurrence"))uuid(input.path("occurrence").asText());
            String title=input.path("title").asText("").strip();
            if(title.isEmpty()||title.length()>100||!input.path("draft").isTextual())
                throw new IllegalArgumentException();
            String key=UUID.randomUUID().toString();
            var copy=object().put("id",key).put("title",title).put("saved",System.currentTimeMillis())
                .put("draft",input.path("draft").textValue());
            for(String field:List.of("contract","occurrence","revision"))if(input.hasNonNull(field))copy.set(field,input.path(field));
            Path tmp=Files.createTempFile(root,"working-",".tmp");
            try {
                Files.write(tmp,JSON.writeValueAsBytes(copy));
                Files.move(tmp,root.resolve(key+".json"),StandardCopyOption.ATOMIC_MOVE);
            } finally { Files.deleteIfExists(tmp); }
            copy.remove("draft"); return copy;
        }
        if(id!=null){
            Path file=root.resolve(UUID.fromString(id)+".json");
            if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))throw new NoSuchFileException(id);
            return JSON.readTree(Files.readAllBytes(file));
        }
        var list=JSON.createArrayNode();
        try(var files=Files.newDirectoryStream(root,"*.json")){
            for(Path file:files)if(Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)){
                try {
                    JsonNode copy=JSON.readTree(Files.readAllBytes(file));
                    if(copy instanceof ObjectNode entry && file.getFileName().toString().equals(entry.path("id").asText()+".json")){
                        entry.remove("draft");
                        list.add(entry);
                    }
                } catch(IOException corrupted){ /* Keep other drafts accessible. */ }
            }
        }
        return list;
    }
    // Visual documents are editing aids. Execution, revision pinning and approval
    // always use the ordinary native definition and the saved workflow.
    private synchronized ObjectNode publishBlocks(JsonNode request)throws Exception {
        closed(request,"name","document","rune");
        if(!request.path("document").isTextual() || !request.path("rune").isObject())throw new IllegalArgumentException();
        String name=request.path("name").asText("").strip();
        if(name.isEmpty() || name.length()>100)throw new IllegalArgumentException();
        Path dir=storage.resolve("visual-definitions");
        safe(dir);Files.createDirectories(dir);
        var draft=functions.create(object().put("featureProfile","native-connected/9").put("name",name));
        String id=uuid(draft.path("id").asText());
        var edit=object().put("expectedDraftRevision",draft.path("editRevision").asInt());
        edit.putObject("step").put("name",name).put("id",id)
            .put("purpose","Calculate "+request.at("/rune/output/name").asText()).set("rune",request.path("rune"));
        var saved=functions.save(id,edit);
        if(!saved.path("findings").isEmpty())throw failure("RULE-001",saved.at("/findings/0/message").asText());
        var ref=nativeRevisions.select(id,saved.path("editRevision").asInt(),saved.path("definitionHash").asText());
        if(!ref.path("kind").asText().equals("definition"))throw failure("RULE-001","Complete the function before applying it.");
        var metadata=object().put("document",request.path("document").textValue());
        metadata.set("reference",ref);
        write(dir.resolve(id+".json"),metadata,true);
        return ref;
    }
    private ArrayNode visible(ArrayNode rows,String key)throws Exception{
        ArrayNode result=JSON.createArrayNode();
        for(JsonNode row:rows)if(!catalog.hidden(row.path(key).asText()))result.add(row);
        return result;
    }
    private void dispatch(HttpExchange x,String method,String path)throws Exception{
        boolean get=method.equals("GET"),post=method.equals("POST");
        if(post&&path.equals("/api/catalog")){json(x,200,catalog.change(functionBody(x)));return;}
        if(get&&path.matches("/api/catalog/(contracts|functions|trash)")){
            json(x,200,catalog.list(path.substring(13)));return;
        }
        for(String part:path.split("/"))if(part.matches("[a-f0-9-]{36}")&&catalog.hidden(part)
                && !path.startsWith("/api/visual-functions/"))
            throw new RuneFunctions.Failure(409,"TRASH","Restore this item from Trash first.");
        if((get||post)&&path.equals("/api/playground-copies")){
            json(x,200,post?playgroundCopies(functionBody(x),null):visible((ArrayNode)playgroundCopies(null,null),"id"));return;
        }
        if(get&&path.matches("/api/playground-copies/[a-f0-9-]{36}")){
            json(x,200,playgroundCopies(null,path.substring(path.lastIndexOf('/')+1)));return;
        }
        if(get&&path.matches("/api/visual-contracts/[a-f0-9-]{36}")){
            String id=uuid(path.substring(path.lastIndexOf('/')+1));
            if(!nativeRecords.exists(id))throw new NoSuchFileException(id);
            json(x,200,composerWorkflows.frameworks.existsSaved(id)
                ?composerWorkflows.current(id):composerWorkflows.frameworks.view(id));return;
        }
        if(post&&path.equals("/api/visual-functions")){
            json(x,200,publishBlocks(functionBody(x)));return;
        }
        if(get&&path.matches("/api/visual-functions/[a-f0-9-]{36}")){
            String id=uuid(path.substring(path.lastIndexOf('/')+1));
            Path file=storage.resolve("visual-definitions").resolve(id+".json");safe(file);
            ObjectNode visual=Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)?read(file):object();
            if(visual.has("document"))visual.put("libraryName",functions.state(id).at("/step/name").asText());
            json(x,200,visual);return;
        }
        if((post&&path.equals("/api/quick-functions"))||
           (method.equals("PUT")&&path.matches("/api/quick-functions/[a-f0-9-]{36}/draft"))||
           (post&&path.matches("/api/quick-functions/[a-f0-9-]{36}/playground-(prepare|run)"))){
            json(x,200,functionAction(method,path.replace("/quick-functions","/functions"),functionBody(x),trials));return;
        }
        if(get&&path.equals("/api/desktop")){json(x,200,object().put("compiler",compilerAvailable()));return;}
        if(get&&path.equals("/api/edition")){json(x,200,object().put("edition","community").put("enterprise",false));return;}
        if(path.equals("/api/functions")||path.equals("/api/functions/import")||path.matches("/api/functions/[a-f0-9-]{36}(/.*)?")){
                JsonNode request=method.equals("GET")?JSON.createObjectNode():functionBody(x);
                if(method.equals("GET")&&path.endsWith("/review")&&x.getRequestURI().getRawQuery()!=null){String query=x.getRequestURI().getRawQuery();if(!query.matches("compositionId=[a-f0-9-]{36}&occurrenceId=[a-f0-9-]{36}"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(400,"INPUT-001","Select an exact component review context.");String[] context=query.split("&");((ObjectNode)request).put("compositionId",context[0].substring("compositionId=".length())).put("occurrenceId",context[1].substring("occurrenceId=".length()));}

            json(x,200,functionAction(method,path,request,functions));return;
        }
        if(path.equals("/api/documents") && (get||post)){
            json(x,200,LocalLibrary.documents(storage,null,post?functionBody(x):null));return;
        }
        if(path.matches("/api/documents/[a-f0-9-]{36}") && get){
            json(x,200,LocalLibrary.documents(storage,path.substring("/api/documents/".length()),null));return;
        }
        if(path.equals("/api/workbench/compositions")){
            if(get){
                var rows=visible(nativeWorkspace.list(),"packageId");
                for(JsonNode row:rows){
                    String saved=composerWorkflows.savedName(row.path("packageId").asText());
                    if(!saved.isBlank() && row instanceof ObjectNode item){
                        if(item.path("name").equals(item.path("purpose")))item.put("purpose","");
                        item.put("name",saved);
                    }
                }
                json(x,200,rows);return;
            }
            if(post){var q=functionBody(x);if(!q.path("kind").asText().equals("native"))throw new RuneFunctions.Failure(400,"KIND","Choose a manual contract.");
                json(x,201,nativeWorkspace.create(q));return;}
        }
        if(path.startsWith("/api/workbench/compositions/")){
                String[] segments=path.substring("/api/workbench/compositions/".length()).split("/");String id=segments[0];
                if(nativeRecords.exists(id)) {
                    if(!configurationAccess(x,!method.equals("GET"))){error(x,403,"ACCESS-001","Open the active Friel window.");return;}
                    if(segments.length==1&&method.equals("GET")){json(x,200,nativeWorkspace.state(id));return;}

                    if(segments.length==2 && segments[1].equals("notes") && (get||post)){
                        json(x,200,LocalLibrary.notes(storage,nativeWorkspace.state(id),post?functionBody(x):null));return;
                    }
                    if(segments.length==2&&segments[1].equals("function-context")&&method.equals("POST")){json(x,200,nativeAuthoring.preview(id,functionBody(x)));return;}
                    if(segments.length==2&&segments[1].equals("apply-function")&&method.equals("POST")){json(x,200,nativeAuthoring.apply(id,functionBody(x)));return;}
                    if(segments.length==2&&segments[1].equals("connection-options")&&method.equals("POST")){JsonNode request=body(x);org.finos.cdm.author.persistence.NativeCompositionRecords.closed(request,"occurrenceId","inputPortId");json(x,200,nativeWorkspace.connectionOptions(id,request.path("occurrenceId").asText(),request.path("inputPortId").asText()));return;}
                    if(segments.length==2&&segments[1].equals("output-options")&&method.equals("POST")){JsonNode request=body(x);org.finos.cdm.author.persistence.NativeCompositionRecords.closed(request,"occurrenceId");json(x,200,nativeWorkspace.outputOptions(id,request.path("occurrenceId").asText()));return;}
                    if(segments.length==3&&segments[1].equals("component-cleanup")&&method.equals("POST")){
                        if(segments[2].equals("preview")){json(x,200,nativeCleanup.preview(id,functionBody(x)));return;}
                        if(segments[2].equals("apply")){json(x,200,nativeCleanup.apply(id,functionBody(x)));return;}
                    }
                    if(segments.length==3&&segments[1].equals("setup")&&method.equals("POST")){
                        if(segments[2].equals("preview")){json(x,200,nativeSetup.preview(id,functionBody(x)));return;}
                        if(segments[2].equals("apply")){json(x,200,nativeSetup.apply(id,functionBody(x)));return;}
                        if(segments[2].equals("apply-implicit")){json(x,200,nativeSetup.applyImplicit(id,functionBody(x)));return;}
                    }
                    if(segments.length==3&&segments[1].equals("runtime")&&method.equals("POST")){
                        if(segments[2].equals("preview")){json(x,200,nativeRuntime.preview(id,functionBody(x)));return;}
                        if(segments[2].equals("prepare")){json(x,200,nativeRuntime.prepare(id,functionBody(x)));return;}
                    }
                    if(segments.length==4&&segments[1].equals("runtime")&&segments[2].equals("requests")&&method.equals("GET")){json(x,200,nativeRuntime.status(id,segments[3]));return;}
                    if(segments.length==2&&segments[1].equals("canvas-layout")){if(method.equals("GET")){json(x,200,nativeCanvas.load(id));return;}if(method.equals("PUT")){json(x,200,nativeCanvas.save(id,nativeWorkspace.state(id),functionBody(x)));return;}}
                    if(segments.length==4&&segments[1].equals("runs")&&segments[3].equals("snapshot")&&method.equals("GET")){json(x,200,nativeCleanup.snapshot(id,segments[2],nativeRuns.status(id,segments[2])));return;}
                    if(segments.length==2&&segments[1].equals("edit")&&method.equals("POST")){json(x,200,nativeCleanup.edit(id,functionBody(x)));return;}
                    if(segments.length==2&&segments[1].equals("presentation")){ObjectNode view=nativeWorkspace.state(id);if(method.equals("GET")){json(x,200,presentation.load(id,view));return;}if(method.equals("PUT")){json(x,200,presentation.save(id,view,body(x)));return;}}
                    if(segments.length==2&&segments[1].equals("runs")){if(method.equals("POST")){json(x,202,nativeRuns.start(id,functionBody(x)));return;}if(method.equals("GET")){json(x,200,nativeRuns.history(id));return;}}
                    if(segments.length==5&&segments[1].equals("runs")&&segments[3].equals("components")&&method.equals("GET")){json(x,200,nativeRuns.component(id,segments[2],segments[4]));return;}
                    if(segments.length==3&&segments[1].equals("runs")&&method.equals("GET")){json(x,200,nativeRuns.status(id,segments[2]));return;}

            }
            throw new RuneFunctions.Failure(404,"NOT-FOUND","Contract unavailable.");
        }
            if(path.startsWith("/api/workbench/composer-context/")&&method.equals("GET")){
                if(!configurationAccess(x,false)){error(x,403,"ACCESS-001","Open the active local Friel window.");return;}
                String id=path.substring("/api/workbench/composer-context/".length());org.finos.cdm.author.persistence.NativeCompositionRecords.uuid(id);
                JsonNode v;String kind="composer-workflow";try{v=composerWorkflows.handle("GET",id,JSON.createObjectNode());}catch(org.finos.cdm.author.function.RuneFunctions.Failure missing){if(missing.status!=404)throw missing;v=workflows.view(id);kind="workflow";}
                ObjectNode out=JSON.createObjectNode().put("contextKind",kind).put("saved",v.path("saved").asBoolean());out.set("definition",v.path("definition"));out.set("validation",v.path("validation"));out.set("steps",v.path("steps"));json(x,200,out);return;
            }
            if(path.startsWith("/api/workbench/logic-review/")) {
                if(!configurationAccess(x,!method.equals("GET"))){error(x,403,"ACCESS-001","Open the active local Friel window.");return;}
                String[] parts=path.substring("/api/workbench/logic-review/".length()).split("/",-1);
                String id = org.finos.cdm.author.persistence.NativeCompositionRecords.uuid(parts[0]);
                if (method.equals("GET") && (parts.length == 1 ||
                        parts.length == 3 && parts[1].equals("versions") && parts[2].matches("[1-9][0-9]{0,8}"))) {
                    var model = logicReview.view(id, parts.length == 1 ? 0 : Integer.parseInt(parts[2]));
                    var approval = testedRune.approval(id, model);
                    if (approval != null) model.set("runeApproval", approval);
                    if (model.has("choices")) model.set("runeCoverage", testedRune.coverage(id, model));
                    json(x, 200, model);
                    return;
                }
                if (method.equals("GET") && parts.length == 3 && parts[1].equals("samples")) {
                    json(x, 200, contractTests.reviewSample(id, parts[2])); return;
                }
                if (method.equals("GET") && parts.length == 4 && parts[1].equals("rune-tests")) {
                    json(x, 200, testedRune.status(id, parts[2], parts[3])); return;
                }
                if (method.equals("POST") && parts.length == 2 && parts[1].equals("verify-rune")) {
                    json(x, 202, testedRune.start(id, functionBody(x))); return;
                }
                if (method.equals("POST") && parts.length == 2 && parts[1].equals("approve-flow")) {
                    json(x, 200, testedRune.approve(id, functionBody(x))); return;
                }
                if (method.equals("GET") && parts.length == 2 && parts[1].equals("readiness")) {
                    json(x,200,testedRune.readiness(id)); return;
                }
                if (method.equals("POST") && parts.length == 2 && parts[1].equals("preview-rune")) {
                    json(x, 200, testedRune.preview(id, functionBody(x))); return;
                }
                if (method.equals("GET") && parts.length == 2 && parts[1].equals("rune-export")) {
                    json(x, 200, testedRune.exportView(id)); return;
                }
                if (method.equals("POST") && parts.length == 2 && parts[1].equals("download-rune")) {
                    var bundle = testedRune.download(id, functionBody(x));
                    x.getResponseHeaders().set("Content-Disposition", "attachment; filename=" + bundle.filename());
                    bytes(x, 200, bundle.mediaType(), bundle.bytes());
                    return;
                }
                if (method.equals("POST") && parts.length == 2 && parts[1].equals("decisions")) {
                    json(x, 200, logicReview.record(id, functionBody(x))); return;
                }
                error(x,405,"REVIEW-METHOD","Choose a supported contract logic review action.");return;
            }
            if(path.startsWith("/api/workbench/contract-tests/")) {
                if(!configurationAccess(x,!method.equals("GET"))){error(x,403,"ACCESS-001","Open the active local Friel window.");return;}
                String tail=path.substring("/api/workbench/contract-tests/".length());
                JsonNode body = method.equals("GET") ? JSON.createObjectNode() : functionBody(x);
                JsonNode result = contractTests.handle(method,tail,body);
                if(method.equals("GET")&&tail.endsWith("/result"))result=contractTests.displayedResult(result);
                if (method.equals("POST") && tail.startsWith("composer-workflow/") && (tail.endsWith("/submit") || tail.endsWith("/retry-busy"))
                        && result.path("submitted").asBoolean()) {
                    String[] parts = tail.split("/");
                    testedRune.follow(parts[1],body.path("sourceHash").asText(),result.path("testId").asText(parts[2]));
                }
                json(x,200,result);return;
            }
            if(path.startsWith("/api/workbench/contract-review/")) {
                if(!configurationAccess(x,!method.equals("GET"))){error(x,403,"ACCESS-001","Open the active local Friel window.");return;}
                String[] parts=path.substring("/api/workbench/contract-review/".length()).split("/");
                var queue=new org.finos.cdm.author.workspace.ContractReviewCases(storage,composerWorkflows);
                if(parts.length==1&&method.equals("GET")){json(x,200,queue.list(parts[0]));return;}
                if(parts.length==3&&parts[1].equals("runs")&&method.equals("GET")){json(x,200,queue.testQuestions(parts[0],parts[2]));return;}
                JsonNode request=functionBody(x);
                if(parts.length==2&&parts[1].equals("open")&&method.equals("POST")){json(x,200,queue.create(parts[0],request));return;}
                if(parts.length==3&&parts[2].equals("resolve")&&method.equals("POST")){json(x,200,queue.resolve(parts[0],parts[1],request));return;}
                error(x,405,"REVIEW-METHOD","Choose a supported contract review action.");return;
            }
            if(path.startsWith("/api/workbench/testing-library/")) {
                if(!configurationAccess(x,!method.equals("GET"))){error(x,403,"ACCESS-001","Open the active local Friel window.");return;}
                String scope=path.substring("/api/workbench/testing-library/".length());
                var library=new org.finos.cdm.author.workspace.TestingLibrary(storage,nativeRecords);
                if(scope.equals("input-groups")&&method.equals("POST")){JsonNode q=functionBody(x);org.finos.cdm.author.persistence.NativeCompositionRecords.closed(q,"definition");composerWorkflows.viewDefinition(q.path("definition"));json(x,200,library.groups(q.path("definition")));return;}
                if(!Set.of("GET","POST").contains(method)){error(x,405,"METHOD-001","Choose a test library action.");return;}
                json(x,200,library.handle(method,scope,method.equals("GET")?JSON.createObjectNode():functionBody(x)));return;
            }

        if(path.startsWith("/api/workbench/")){
            JsonNode q=get?object():functionBody(x);
            if(post && path.equals("/api/workbench/composer-status/preview")){json(x,200,status.preview(q));return;}
                if(path.startsWith("/api/workbench/workflow-function-applications/")&&method.equals("POST")){String id=path.substring("/api/workbench/workflow-function-applications/".length());json(x,200,workflowFunctionAuthoring.apply(id,q));return;}
                if(path.startsWith("/api/workbench/test-result-reviews/")){
                    String[] parts=path.substring("/api/workbench/test-result-reviews/".length()).split("/",-1);
                    if(parts.length!=3){error(x,404,"REF-001","Test result not found.");return;}
                    json(x,200,scenarioReviews.handle(method,parts[0],parts[1],parts[2],q));return;
                }
                if(path.equals("/api/workbench/provided-functions")&&method.equals("GET")){json(x,200,composerWorkflows.catalogue());return;}
                if(path.equals("/api/workbench/provided-functions/test")&&method.equals("POST")){json(x,200,composerWorkflows.testProvided(q));return;}
                if(path.startsWith("/api/workbench/provided-functions/tests/")&&method.equals("GET")){json(x,200,composerWorkflows.testProvidedStatus(path.substring("/api/workbench/provided-functions/tests/".length())));return;}
                if(path.equals("/api/workbench/provided-functions/review")&&method.equals("POST")){json(x,200,composerWorkflows.inspectProvided(q.path("reference")));return;}
                if(path.equals("/api/workbench/provided-functions/approval")&&method.equals("POST")){json(x,200,composerWorkflows.approveProvided(q));return;}

            if(path.startsWith("/api/workbench/workflows/")){
                String tail=path.substring("/api/workbench/workflows/".length());
                if((get && tail.matches("[a-f0-9-]{36}(/layout|/history|/scenarios)?"))||(post&&tail.matches("[a-f0-9-]{36}/layout"))){
                    json(x,200,workflows.handle(method,tail,q));return;
                }
            }
            if(path.startsWith("/api/workbench/composer-workflows/")){
                String tail=path.substring("/api/workbench/composer-workflows/".length());
                JsonNode response=composerWorkflows.handle(method,tail,q);
                var store=new FrameworkInputStore(storage);
                if(post&&tail.endsWith("/save"))store.copy(q.path("definition"),response.path("definition"));
                if(response instanceof ObjectNode o && response.path("definition").has("contentHash"))
                    o.set("businessInputs",store.read(response.path("definition")).path("inputs"));
                json(x,200,response);return;
            }
        }
        throw new RuneFunctions.Failure(404,"NOT-FOUND","This action is unavailable.");
    }
    private JsonNode functionAction(String method,String path,JsonNode request,org.finos.cdm.author.function.RuneFunctionWorkspace functions)throws Exception {
        if(path.equals("/api/functions")){if(method.equals("GET"))return visible(functions.list(),"id");if(method.equals("POST"))return functions.create(request);}
        if(path.equals("/api/functions/import")&&method.equals("POST"))return functions.importFunction(request);
        String[] parts=path.split("/");
        if(parts.length>=4){String id=parts[3];if(parts.length==4&&method.equals("GET"))return functions.state(id);
            if(parts.length==7&&parts[4].equals("revisions")&&java.util.Set.of("run","compare","review","review-comparison","approve").contains(parts[6])) {
                int revision;try{revision=Integer.parseInt(parts[5]);}catch(NumberFormatException e){throw new org.finos.cdm.author.function.RuneFunctions.Failure(400,"REF-001","Select a positive saved revision.");}
                if(parts[6].equals("review")){if(!method.equals("GET"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use GET to review a saved version.");return savedFunctionApprovals.review(id,revision,request);}
                if(!method.equals("POST"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use POST for this saved-version action.");
                return switch(parts[6]){case "run"->savedFunctionTests.run(id,revision,request);case "compare"->savedFunctionTests.compare(id,revision,request);case "review-comparison"->savedFunctionApprovals.compare(id,revision,request);default->savedFunctionApprovals.approve(id,revision,request);};
            }
            if(parts.length==6&&parts[4].equals("revisions")&&method.equals("GET")) { ArrayNode rows=nativeRevisions.list(id); for(JsonNode row:rows)if(row.path("revision").asText().equals(parts[5])){ObjectNode ref=row.deepCopy();ref.remove(java.util.List.of("name","approved"));ObjectNode result=nativeRevisions.inspect(ref);result.set("reference",ref);return result;} throw new org.finos.cdm.author.function.RuneFunctions.Failure(404,"REF-001","The exact revision is unavailable."); }
            if(parts.length==5 && parts[4].equals("cases")) return FunctionCases.handle(storage,nativeRevisions,id,method,request);
            if(parts.length==5)return switch(parts[4]){
                case "playground-prepare"->{
                    if(!method.equals("POST"))throw new RuneFunctions.Failure(405,"METHOD-001","Use POST to prepare a rule.");
                    org.finos.cdm.author.persistence.NativeCompositionRecords.closed(request,"expectedDraftRevision","definitionHash");
                    var draft=functions.state(id);
                    if(!"native-connected/9".equals(draft.path("featureProfile").asText()) ||
                        !draft.path("editRevision").equals(request.path("expectedDraftRevision")) ||
                        !draft.path("definitionHash").equals(request.path("definitionHash")))
                        throw new RuneFunctions.Failure(409,"STALE-001","The rule changed.");
                    // Only new, complete, untested playground functions need warming.
                    // A busy computer simply uses the ordinary full test path.
                    var receipt=object().put("prepared",false);
                    if(draft.path("editRevision").asInt()==2 && draft.path("findings").isEmpty() &&
                       !draft.has("lastRun") && preparation.tryAcquire()){
                        try{
                            var engine=new org.finos.cdm.author.function.ValueRuneExecution(repository);
                            receipt.put("prepared",engine.prepareFirst(draft.path("step")));
                        }finally{preparation.release();}
                    }
                    yield receipt;
                }
                case "playground-run"->{
                    if(!method.equals("POST"))throw new RuneFunctions.Failure(405,"METHOD-001","Use POST to test a function.");
                    var draft=functions.state(id);
                    if(!"native-connected/9".equals(draft.path("featureProfile").asText()))
                        throw new RuneFunctions.Failure(400,"PROFILE-001","Use the playground editor.");
                    var run=functions.run(id,request);
                    if(!draft.path("definitionHash").equals(run.path("definitionHash")) ||
                       !draft.path("editRevision").equals(run.path("draftRevision")))
                        throw new RuneFunctions.Failure(409,"STALE-001","The function changed. Test it again.");
                    var reply=object().set("run",run);
                    if("COMPLETED".equals(run.at("/outcome/status").asText())){
                        var engine=new org.finos.cdm.author.function.ValueRuneExecution(repository);
                        var source=engine.emit(draft.path("step"),run.at("/definition/revision").asInt()).rune();
                        var hash=org.finos.cdm.author.function.NativeRuneExecution.hash(source.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                        if(!hash.equals(run.at("/outcome/runeSourceHash").asText()))
                            throw new RuneFunctions.Failure(409,"PIN-001","The generated code could not be matched to this test.");
                        ((ObjectNode)reply).put("source",source);
                        if(request.hasNonNull("expected")){
                            var comparison=functions.state(id).path("comparison");
                            if(!comparison.path("runId").equals(run.path("runId")) || !comparison.path("passed").isBoolean())
                                throw new RuneFunctions.Failure(409,"STALE-001","The comparison is no longer current.");
                            ((ObjectNode)reply).put("passed",comparison.path("passed").asBoolean());
                        }
                    }
                    yield reply;
                }
                case "revisions"->{if(method.equals("GET"))yield nativeRevisions.list(id);if(method.equals("POST")){org.finos.cdm.author.persistence.NativeCompositionRecords.closed(request,"expectedDraftRevision","definitionHash");yield nativeRevisions.select(id,request.path("expectedDraftRevision").asInt(),request.path("definitionHash").asText());}throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use GET or POST for revisions.");}
                case "draft"->{if(!method.equals("PUT"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use PUT to save a draft.");yield functions.save(id,request);}
                case "layout"->{if(!method.equals("PUT"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use PUT to save layout.");yield functions.layout(id,request);}
                case "run"->{if(!method.equals("POST"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use POST to run.");yield functions.run(id,request);}
                case "compare"->{if(!method.equals("POST"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use POST to compare.");yield functions.compare(id,request);}
                case "approve"->{if(!method.equals("POST"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use POST to approve.");yield functions.approve(id,request);}
                case "export"->{if(!method.equals("POST"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use POST to export.");yield functions.exportFunction(id,request);}
                case "handoff"->{if(!method.equals("GET"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use GET to inspect the integration descriptor.");yield functions.handoff(id);}
                case "example"->{if(!method.equals("POST"))throw new org.finos.cdm.author.function.RuneFunctions.Failure(405,"METHOD-001","Use POST to save an example.");yield functions.example(id,request);}
                default->throw new org.finos.cdm.author.function.RuneFunctions.Failure(404,"NOT-FOUND","This function action is unavailable.");};
        }
        throw new org.finos.cdm.author.function.RuneFunctions.Failure(404,"NOT-FOUND","This function action is unavailable.");
    }
    private static void functionError(HttpExchange x,org.finos.cdm.author.function.RuneFunctions.Failure e)throws IOException {
        ObjectNode n=JSON.createObjectNode().put("code",e.code).put("message",e.getMessage()).put("ownerId",e.owner);json(x,e.status,n);
    }
}
