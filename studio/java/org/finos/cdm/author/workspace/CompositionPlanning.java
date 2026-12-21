package org.finos.cdm.author.workspace;
import com.fasterxml.jackson.databind.*;import com.fasterxml.jackson.databind.node.*;import java.nio.file.*;import java.nio.channels.*;import java.util.*;
import org.finos.cdm.author.persistence.NativeCompositionRecords;import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
/** Separate immutable planning history; never contributes executable fields or approval. */
public final class CompositionPlanning{
 private final Path root;private final NativeCompositionRecords records;
 public CompositionPlanning(Path storage,NativeCompositionRecords records)throws Exception{storage=storage.toRealPath();root=storage.resolve("composition-planning");this.records=records;}
 private Path area(String id){return root.resolve(uuid(id));}
 public ObjectNode read(String id)throws Exception{records.load(id);return latest(id);}
 private ObjectNode latest(String id)throws Exception{Path dir=area(id);safe(dir);if(!Files.isDirectory(dir))return object().put("revision",0).set("components",object());try(var paths=Files.list(dir)){int n=paths.map(p->p.getFileName().toString()).filter(s->s.matches("[1-9][0-9]*\\.json")).mapToInt(s->Integer.parseInt(s.replace(".json",""))).max().orElse(0);return n==0?object().put("revision",0).set("components",object()):NativeCompositionRecords.read(dir.resolve(n+".json"));}}
 public synchronized void initial(String id,ObjectNode value)throws Exception{if(latest(id).path("revision").asInt()>0)return;value=value.deepCopy();value.put("revision",1);write(area(id).resolve("1.json"),value,true);}
 /** Append an explicit planning-only answer revision, retaining every executable record and prior note. */
 public synchronized ObjectNode decisions(String id,JsonNode request,ArrayNode decisions,java.util.function.BiConsumer<ObjectNode,JsonNode> apply)throws Exception{
  Path lock=records.area(id).resolve(".lock");safe(lock);try(var channel=FileChannel.open(lock,StandardOpenOption.WRITE,StandardOpenOption.CREATE,LinkOption.NOFOLLOW_LINKS);var ignored=channel.lock()){
   ObjectNode doc=records.load(id),notes=latest(id);
   if(!request.path("expectedPlanningRevision").isInt()||request.path("expectedPlanningRevision").asInt()!=notes.path("revision").asInt()||!request.path("expectedCompositionRevision").isInt()||request.path("expectedCompositionRevision").asInt()!=doc.path("packageRevision").asInt())throw new org.finos.cdm.author.function.RuneFunctions.Failure(409,"PLAN-CONFLICT","The composition or its planning notes changed. Reload before applying your answers.");
   apply.accept(notes,decisions);int next=notes.path("revision").asInt()+1;notes.put("revision",next);notes.remove("contentHash");write(area(id).resolve(next+".json"),notes,true);return read(id);
  }
 }
 public synchronized ObjectNode update(String id,JsonNode request)throws Exception{
  closed(request,"expectedRevision","expectedCompositionRevision","occurrenceId","description");String occurrence=uuid(request.path("occurrenceId").asText());
  JsonNode text=request.path("description");
  if(!text.isTextual() || text.asText().length()>600)throw new org.finos.cdm.author.function.RuneFunctions.Failure(422,"PLANNING-DESCRIPTION","Supply a description of at most 600 characters.");
  String description=text.asText();Path lock=records.area(id).resolve(".lock");safe(lock);try(var channel=FileChannel.open(lock,StandardOpenOption.WRITE,StandardOpenOption.CREATE,LinkOption.NOFOLLOW_LINKS);var ignored=channel.lock()){
   var doc=records.load(id);var notes=latest(id);if(!request.path("expectedRevision").isInt()||request.path("expectedRevision").asInt()!=notes.path("revision").asInt()||!request.path("expectedCompositionRevision").isInt()||request.path("expectedCompositionRevision").asInt()!=doc.path("packageRevision").asInt())throw new org.finos.cdm.author.function.RuneFunctions.Failure(409,"PLAN-CONFLICT","The composition or description changed. Reopen its saved details before retrying.");boolean found=false;for(JsonNode s:doc.path("instruction").path("stepOccurrences"))if(s.path("id").asText().equals(occurrence))found=true;if(!found)throw failure("PLAN-REF","This component was removed.");ObjectNode components=(ObjectNode)notes.path("components");ObjectNode note=components.has(occurrence)?(ObjectNode)components.path(occurrence):components.putObject(occurrence);note.put("description",description);int next=notes.path("revision").asInt()+1;notes.put("revision",next);notes.remove("contentHash");write(area(id).resolve(next+".json"),notes,true);return read(id);
  }
 }
}
