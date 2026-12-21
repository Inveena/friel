package org.finos.cdm.author.persistence;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.LocalFunctions;
import org.finos.cdm.author.function.RuneFunctions.Failure;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;

/** Native composition records only. Never loads or changes an AEL package. */
public final class NativeCompositionRecords {
    public static final ObjectMapper JSON = new ObjectMapper().enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    public static final int MAX_BYTES = 4_194_304;
    private final Path root;
    private final Path repository;
    public NativeCompositionRecords(Path storage,Path repository) throws Exception { Path selected=storage.toAbsolutePath().normalize();if(Files.isSymbolicLink(selected))throw failure("PATH-001","Workspace symbolic links are unsupported.");Files.createDirectories(selected);root=selected.toRealPath().resolve("native-compositions");this.repository=repository;safe(root);Files.createDirectories(root); }
    public ObjectNode orchestrationLock() throws Exception {
        ObjectNode lock=object().put("profile","native-composition/1").put("runeVersion","10.10.0").put("javaVersion",System.getProperty("java.version"));ObjectNode sources=lock.putObject("implementationHashes"),classes=lock.putObject("classHashes");
        for(String name:List.of("persistence/NativeCompositionRecords","workspace/NativeCompositionWorkspace","function/NativeFunctionRevisions","function/NativeConnectionValues","function/RuneFunctionWorkspace","validation/NativeCompositionValidator","compiler/NativeCompositionRun")) {
            String relative="p0-evidence/src/main/java/org/finos/cdm/author/"+name+".java";sources.put(relative,org.finos.cdm.author.function.NativeRuneExecution.hash(Files.readAllBytes(repository.resolve(relative))));
            Class<?> type=Class.forName("org.finos.cdm.author."+name.replace('/','.'),false,NativeCompositionRecords.class.getClassLoader());pinClass(type,classes);
        }return lock;
    }
    private static void pinClass(Class<?> type,ObjectNode classes) throws Exception {
        String resource="/"+type.getName().replace('.','/')+".class";try(var input=type.getResourceAsStream(resource)){if(input==null)throw failure("PIN-001","The orchestration class is unavailable.");classes.put(resource,org.finos.cdm.author.function.NativeRuneExecution.hash(input.readAllBytes()));}
        for(Class<?> nested:type.getDeclaredClasses())pinClass(nested,classes);
    }
    public static ObjectNode object() { return JSON.createObjectNode(); }
    public static String uuid(String id) { try { if (!UUID.fromString(id).toString().equals(id)) throw new Exception(); return id; } catch(Exception e) { throw failure("IDENTITY-001","A stable UUID is required."); } }
    public static Failure failure(String code,String message) { return new Failure(400,code,message); }
    public static void closed(JsonNode value,String... fields) { if(!value.isObject())throw failure("SCHEMA-001","A record is required."); Set<String> allowed=Set.of(fields); value.fieldNames().forEachRemaining(k->{if(!allowed.contains(k))throw failure("SCHEMA-001","Unsupported field: "+k);}); }
    public static String hash(JsonNode value) { return LocalFunctions.fingerprint(value); }
    public static void safe(Path file) throws Exception { for(Path p=file.toAbsolutePath().normalize();p!=null;p=p.getParent())if(Files.isSymbolicLink(p))throw failure("PATH-001","Workspace symbolic links are unsupported."); }
    public static ObjectNode read(Path file) throws Exception {
        safe(file); if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))throw new Failure(404,"REF-001","The exact saved record is unavailable.");
        if(Files.size(file)>MAX_BYTES)throw failure("LIMIT-001","The saved record exceeds 4 MiB.");
        JsonNode parsed=JSON.readTree(file.toFile()); if(!parsed.isObject())throw failure("SCHEMA-001","Invalid saved record.");
        ObjectNode value=(ObjectNode)parsed,copy=value.deepCopy(); String expected=copy.path("contentHash").asText();copy.remove("contentHash");
        if(!expected.equals(hash(copy)))throw new Failure(409,"PIN-001","The saved record differs from its integrity pin.");return value;
    }
    public static void write(Path file,ObjectNode value,boolean immutable) throws Exception {
        safe(file); Files.createDirectories(file.getParent()); ObjectNode sealed=value.deepCopy();sealed.remove("contentHash");sealed.put("contentHash",hash(sealed));
        byte[] bytes=JSON.writeValueAsBytes(sealed);if(bytes.length>MAX_BYTES)throw failure("LIMIT-001","This record exceeds 4 MiB; saved history is preserved.");
        if(immutable&&Files.exists(file,LinkOption.NOFOLLOW_LINKS))throw new Failure(409,"CONFLICT-001","An immutable record already exists.");
        Path temp=Files.createTempFile(file.getParent(),".native-",".tmp");try{Files.write(temp,bytes);try(var c=FileChannel.open(temp,StandardOpenOption.WRITE)){c.force(true);}if(immutable)Files.move(temp,file,StandardCopyOption.ATOMIC_MOVE);else Files.move(temp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);}finally{Files.deleteIfExists(temp);}
    }
    public Path area(String id) { return root.resolve(uuid(id)); }
    public boolean exists(String id) throws Exception { Path p=area(id);safe(p);return Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS); }
    // Share save's lock. A new directory is visible before the first revision
    // has been committed, so a concurrent library refresh must not read it yet.
    public synchronized List<String> ids() throws Exception { safe(root);try(var entries=Files.list(root)){return entries.filter(p->Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS)&&p.getFileName().toString().matches("[a-f0-9-]{36}")).map(p->uuid(p.getFileName().toString())).sorted().toList();} }
    public ObjectNode load(String id) throws Exception { Path dir=area(id).resolve("revisions");safe(dir);if(!Files.isDirectory(dir))throw new Failure(404,"REF-001","The composition is unavailable.");try(var entries=Files.list(dir)){int revision=entries.map(p->p.getFileName().toString()).filter(s->s.matches("[1-9][0-9]*\\.json")).mapToInt(s->Integer.parseInt(s.replace(".json",""))).max().orElseThrow();return load(id,revision);} }
    public ObjectNode load(String id,int revision) throws Exception { if(revision<1)throw failure("REF-001","A positive revision is required.");ObjectNode d=read(area(id).resolve("revisions/"+revision+".json"));if(!d.path("packageId").asText().equals(id)||d.path("packageRevision").asInt()!=revision||!d.path("schemaVersion").asText().equals("author-definition/0.5"))throw failure("PIN-001","The composition identity or format differs.");return d; }
    public synchronized ObjectNode save(String id,int expected,ObjectNode next) throws Exception {
        Path dir=area(id);safe(dir);Files.createDirectories(dir);try(var channel=FileChannel.open(dir.resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var lock=channel.lock()){
            int actual=Files.isDirectory(dir.resolve("revisions"))?load(id).path("packageRevision").asInt():0;
            if(actual!=expected)throw new Failure(409,"CONFLICT-001","The composition changed. Your local edits are retained; reopen before retrying.");
            next=next.deepCopy();next.set("orchestrationLock",orchestrationLock());next.put("schemaVersion","author-definition/0.5").put("packageId",id).put("packageRevision",expected+1).put("createdAt",Instant.now().toString());
            write(dir.resolve("revisions/"+(expected+1)+".json"),next,true);return load(id,expected+1);
        }
    }
}
