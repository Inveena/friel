package org.finos.cdm.author.workspace;
import com.fasterxml.jackson.databind.*;import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;import java.time.Instant;import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
/** Recoverable test-list membership. Execution records and scenario revisions stay immutable. */
public final class TestingLibrary {
 private final Path root,storage;private final org.finos.cdm.author.persistence.NativeCompositionRecords records;private static final Object MUTATION=new Object();
 public TestingLibrary(Path storage,org.finos.cdm.author.persistence.NativeCompositionRecords records)throws Exception{this.records=records;this.storage=storage.toRealPath();root=this.storage.resolve("testing-library");}
 public JsonNode handle(String method,String scope,JsonNode q)throws Exception{
  if(!scope.matches("(?:workflow|composition|function)/[a-f0-9-]{36}"))throw failure("IDENTITY-001","Choose a test library.");String[] parts=scope.split("/");uuid(parts[1]);Path dir=root.resolve(parts[0]).resolve(parts[1]);safe(dir);
  if(method.equals("GET")){ArrayNode rows=JSON.createArrayNode();if(Files.isDirectory(dir))try(var files=Files.list(dir)){for(Path p:files.filter(p->p.getFileName().toString().matches("[a-f0-9-]{36}\\.json")).sorted().toList())rows.add(read(p));}return rows;}
  closed(q,"id","revision","deleted","example");String id=uuid(q.path("id").asText());if(!q.path("deleted").isBoolean()||!q.path("revision").isIntegralNumber())throw failure("INPUT-001","Choose delete or restore for this test.");Path file=dir.resolve(id+".json");safe(file);Files.createDirectories(dir);synchronized(MUTATION){try(var channel=java.nio.channels.FileChannel.open(dir.resolve(".lock"),StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);var lock=channel.lock()){ObjectNode prior=Files.exists(file)?read(file):null;int revision=prior==null?0:prior.path("revision").asInt();if(q.path("revision").asInt()!=revision)throw new org.finos.cdm.author.function.RuneFunctions.Failure(409,"CONFLICT-001","This test list changed. Reload it before deleting or restoring.");
  ObjectNode row=object().put("id",id).put("revision",revision+1).put("deleted",q.path("deleted").asBoolean()).put("updatedAt",Instant.now().toString());
  if(q.has("example")){if(!q.path("example").isObject()||q.path("example").toString().length()>262144)throw failure("LIMIT-001","Use a test within 256 KiB.");row.set("example",q.path("example").deepCopy());}else if(prior!=null&&prior.has("example"))row.set("example",prior.path("example"));
  write(file,row,false);return read(file);}}
 }
 // Only declared planning dependencies establish shared business inputs. Names alone never join tests.
 public ArrayNode groups(JsonNode d)throws Exception{
  ArrayNode groups=JSON.createArrayNode();JsonNode notes=new CompositionPlanning(storage,records).read(d.path("workflowId").asText()).path("components");
  for(JsonNode producer:d.path("steps")){if(!producer.path("kind").asText().equals("observation")||producer.path("reads").size()!=1)continue;JsonNode input=producer.path("reads").elements().next();if(!input.path("kind").asText().equals("input"))continue;String fid=input.path("inputId").asText();JsonNode fact=null;for(JsonNode f:d.path("externalInputs"))if(f.path("id").asText().equals(fid))fact=f;if(fact==null)continue;
   ArrayNode ids=JSON.createArrayNode();ids.add(fid);for(JsonNode consumer:d.path("steps")){boolean dep=false;for(JsonNode n:notes.path(consumer.path("occurrenceId").asText()).path("dependencies"))if(n.equals(producer.path("occurrenceId")))dep=true;if(!dep)continue;
    for(JsonNode source:consumer.path("reads"))if(source.path("kind").asText().equals("input"))for(JsonNode other:d.path("externalInputs"))if(other.path("id").equals(source.path("inputId"))&&!other.path("id").asText().equals(fid)&&other.path("name").asText().equalsIgnoreCase(fact.path("name").asText()))ids.add(other.path("id"));
   }if(ids.size()>1)groups.add(ids);
  }return groups;
 }
}
