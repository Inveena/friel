package org.finos.cdm.author.ui;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.nio.file.*;
import java.util.*;
import org.finos.cdm.author.function.*;
import org.finos.cdm.author.persistence.NativeCompositionRecords;
import org.finos.cdm.author.workspace.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Local-only library. Trash markers keep pinned histories intact until explicit deletion. */
final class LibraryActions {
    private final Path root,repository;
    private final NativeCompositionRecords records;
    private final ComposerWorkflowApi workflows;
    private final RuneFunctionWorkspace functions;
    private final NativeFunctionRevisions revisions;
    private static final List<String> profiles=List.of("native-functions","native-scalar-functions","native-structured-functions",
        "native-collection-functions","native-local-functions","native-general-functions","native-connected-functions","native-value-functions");
    LibraryActions(Path root, NativeCompositionRecords records, ComposerWorkflowApi workflows,
                   RuneFunctionWorkspace functions, NativeFunctionRevisions revisions,Path repository) {
        this.repository=repository;
        this.root=root;this.records=records;this.workflows=workflows;this.functions=functions;this.revisions=revisions;
    }
    private Path path(String relative)throws Exception{
        Path p=root.resolve(relative);safe(p);return p;
    }
    private Path marker(String id)throws Exception{return path("library-trash/"+uuid(id)+".json");}
    boolean hidden(String id)throws Exception{return Files.exists(marker(id),LinkOption.NOFOLLOW_LINKS);}
    private static RuneFunctions.Failure conflict(String text){return new RuneFunctions.Failure(409,"LIBRARY",text);}
    private ObjectNode workflow(String id)throws Exception{
        Path dir=path("composer-workflows/"+id+"/revisions");
        if(!Files.isDirectory(dir))return null;
        try(var files=Files.list(dir)){
            int n=files.map(f->f.getFileName().toString()).filter(s->s.matches("[1-9][0-9]*[.]json"))
                .mapToInt(s->Integer.parseInt(s.split("[.]")[0])).max().orElse(0);
            return n==0?null:read(dir.resolve(n+".json"));
        }
    }
    private ObjectNode draft(String id)throws Exception{
        Path file=path("playground-copies/"+id+".json");
        if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))throw new NoSuchFileException(id);
        ObjectNode d=(ObjectNode)JSON.readTree(file.toFile());
        if(!id.equals(d.path("id").asText()))throw conflict("The draft has changed.");
        return d;
    }
    private ObjectNode item(String kind,String id)throws Exception {
        uuid(id);
        ObjectNode row=object().put("id",id).put("kind",kind);
        switch(kind){
            case "contract" -> {
                ObjectNode original=records.load(id),saved=workflow(id);
                String name=saved==null?original.at("/composition/name").asText():saved.path("name").asText();
                String purpose=original.at("/composition/purpose").asText();
                row.put("name",name).put("purpose",purpose.equals(name)?"":purpose)
                    .put("version",original.path("contentHash").asText()+(saved==null?"":saved.path("contentHash").asText()));
            }
            case "function" -> {
                ObjectNode state=functions.state(id);
                row.put("name",state.at("/step/name").asText()).put("version",state.path("editRevision").asText()+":"+state.path("definitionHash").asText());
            }
            case "draft" -> {
                ObjectNode d=draft(id);
                row.put("name",d.path("title").asText()).put("saved",d.path("saved").asLong()).put("version",hash(d));
                for(String k:List.of("contract","occurrence"))if(d.hasNonNull(k))row.put(k,uuid(d.path(k).asText()));
            }
            default -> throw new IllegalArgumentException();
        }
        return row;
    }
    ArrayNode list(String section)throws Exception{
        ArrayNode result=JSON.createArrayNode();
        if(section.equals("trash")){
            Path dir=path("library-trash");
            if(Files.isDirectory(dir))try(var files=Files.newDirectoryStream(dir,"*.json")){
                for(Path f:files) {
                    var m=read(f);
                    if(!marker(m.path("id").asText()).equals(f))throw conflict("Check the Trash records.");
                    result.add(m);
                }
            }
        }else if(section.equals("contracts")){
            for(String id:records.ids())if(!hidden(id))result.add(item("contract",id));
        }else if(section.equals("functions")){
            for(JsonNode r:functions.list()){
                String id=uuid(r.path("id").asText());
                if(!hidden(id))result.add(item("function",id));
            }
            Path dir=path("playground-copies");
            if(Files.isDirectory(dir))try(var files=Files.newDirectoryStream(dir,"*.json")){
                for(Path f:files){
                    String key=f.getFileName().toString();
                    if(!key.matches("[a-f0-9-]{36}[.]json"))continue;
                    String id=uuid(key.substring(0,36));
                    if(!hidden(id))result.add(item("draft",id));
                }
            }
        }else throw new IllegalArgumentException();
        return result;
    }
    ObjectNode change(JsonNode q)throws Exception{
        closed(q,"id","kind","action","name","version","confirmation");
        String id=uuid(q.path("id").asText()),kind=q.path("kind").asText(),op=q.path("action").asText();
        Path file=marker(id);
        boolean trash=hidden(id);
        if(trash!=Set.of("restore","delete").contains(op))throw conflict("The library has changed. Refresh and try again.");
        ObjectNode row=trash?read(file):item(kind,id);
        if(!id.equals(row.path("id").asText())||!kind.equals(row.path("kind").asText())||!q.path("version").equals(row.path("version")))
            throw conflict("This item changed. Reopen the library.");
        if(trash){
            if(op.equals("restore")){
                if(row.has("deleting"))throw conflict("Deletion started. Finish deleting this item.");
                item(kind,id);Files.delete(file);return object();
            }
            if(!row.path("name").equals(q.path("confirmation")))throw conflict("Confirm the item to delete.");
            if(!row.has("deleting")){
                if(!row.path("original").equals(item(kind,id).path("version")))throw conflict("This item changed. Restore it and review it first.");
                checkReferences(kind,id);
                row.put("deleting",true);write(file,row,false);
            }
            purge(kind,id);Files.delete(file);return object();
        }
        if(op.equals("trash")){
            row.put("original",row.path("version").asText()).put("version",UUID.randomUUID().toString());
            write(file,row,true);return object();
        }
        boolean copy=op.equals("duplicate");
        if(!copy&&!op.equals("rename"))throw new IllegalArgumentException();
        String name=q.path("name").asText("").strip();
        if(!q.path("name").isTextual()||name.isEmpty()||name.length()>(kind.equals("contract")?120:100)||name.codePoints().anyMatch(Character::isISOControl))
            throw conflict("Choose a short name without line breaks.");
        if(!copy&&name.equals(row.path("name").asText()))return row;
        String target=copy?UUID.randomUUID().toString():id;
        switch(kind){
            case "contract" -> contract(id,target,name);
            case "draft" -> {
                ObjectNode d=draft(id);
                d.put("id",target).put("title",name);
                if(copy)d.put("saved",System.currentTimeMillis());
                write(path("playground-copies/"+target+".json"),d,copy);
            }
            case "function" -> target=function(id,name,copy);
            default -> throw new IllegalArgumentException();
        }
        return item(kind,target);
    }
    private void contract(String id,String target,String name)throws Exception{
        ObjectNode doc=records.load(id),saved=workflow(id);
        boolean copy=!target.equals(id);
        if(!copy&&saved==null){
            ((ObjectNode)doc.path("composition")).put("name",name);
            records.save(id,doc.path("packageRevision").asInt(),doc);return;
        }
        if(copy){
            ((ObjectNode)doc.path("composition")).put("name",name).put("id",UUID.randomUUID().toString());
            doc=records.save(target,0,doc);
        }
        try{
            if(saved!=null){
                ObjectNode next=saved.deepCopy();
                next.put("name",name).put("workflowId",target);
                if(copy){
                    next.remove(List.of("contentHash","createdAt"));next.put("revision",0);
                    next.putObject("sourceComposition").put("id",target).put("revision",1).put("contentHash",doc.path("contentHash").asText());
                }
                ObjectNode request=object().put("expectedRevision",next.path("revision").asInt()).put("requestId",UUID.randomUUID().toString());
                request.set("definition",next);
                JsonNode response=workflows.handle("POST",target+"/save",request);
                new FrameworkInputStore(root).copy(saved,response.path("definition"));
            }
            if(copy)for(String key:List.of("step-notes","native-canvas-layout")){
                Path src=path(key+"/"+id+".json");
                if(Files.exists(src))write(path(key+"/"+target+".json"),read(src),true);
            }
        }catch(Exception e){if(copy)purge("contract",target);throw e;}
    }
    private String function(String id,String name,boolean copy)throws Exception{
        ObjectNode old=functions.state(id);
        String profile=old.path("featureProfile").asText();
        ObjectNode step=old.path("step").deepCopy();
        Path visual=path("visual-definitions/"+id+".json");
        ObjectNode metadata=Files.exists(visual)?read(visual):null;
        ObjectNode dest=old;
        if(copy){
            if(Files.isDirectory(path("native-functions/"+id)))dest=new RuneFunctions(root,repository).create(object().put("name",name));
            else if(Files.isDirectory(path("native-scalar-functions/"+id)))dest=functions.create(object().put("name",name));
            else dest=functions.create(object().put("name",name).put("featureProfile",profile));
        }
        String target=uuid(dest.path("id").asText());
        try{
            step.put("id",target).put("name",name);
            ObjectNode edit=object().put("expectedDraftRevision",dest.path("editRevision").asInt());edit.set("step",step);
            var updated=functions.save(target,edit);
            if(metadata!=null&&copy){
                var ref=revisions.select(target,updated.path("editRevision").asInt(),updated.path("definitionHash").asText());
                metadata.set("reference",ref);
                write(path("visual-definitions/"+target+".json"),metadata,true);
            }
            return target;
        }catch(Exception e){if(copy)purge("function",target);throw e;}
    }
    private void checkReferences(String kind,String id)throws Exception{
        if(kind.equals("contract")){
            Path dir=path("playground-copies");
            if(Files.isDirectory(dir))try(var files=Files.newDirectoryStream(dir,"*.json")){
                for(Path p:files){safe(p);if(id.equals(JSON.readTree(p.toFile()).path("contract").asText()))
                    throw conflict("Delete the linked function drafts first, including those in Trash.");}
            }
        }
        if(kind.equals("function")){
            for(String key:List.of("native-compositions","composer-workflows")){
                Path dir=path(key);
                if(!Files.isDirectory(dir))continue;
                try(var paths=Files.walk(dir)){
                    for(Path f:(Iterable<Path>)paths::iterator){
                        if(Files.isSymbolicLink(f))throw conflict("A linked folder prevents safe deletion.");
                        if(f.getFileName().toString().endsWith(".json")&&f.getParent().endsWith("revisions")&&Files.readString(f).contains(id))
                            throw conflict("A saved contract uses this function. Restore it or keep it in Trash.");
                    }
                }
            }
        }
    }
    private void purge(String kind,String id)throws Exception{
        uuid(id);
        List<Path> targets=new ArrayList<>();
        switch(kind){
            case "draft" -> targets.add(path("playground-copies/"+id+".json"));
            case "function" -> {
                for(String key:profiles)targets.add(path(key+"/"+id));
                for(String key:List.of("saved-function-tests","saved-function-reviews","saved-function-approvals"))targets.add(path(key+"/"+id));
                targets.add(path("visual-definitions/"+id+".json"));
            }
            case "contract" -> {
                for(String key:List.of("native-compositions","composer-workflows","framework-input-contracts","tested-rune",
                    "contract-flow-approvals","contract-logic-decisions","contract-tests/composition","contract-tests/composer-workflow","contract-tests/workflow"))
                    targets.add(path(key+"/"+id));
                for(String key:List.of("step-notes","native-canvas-layout"))targets.add(path(key+"/"+id+".json"));
            }
            default -> throw new IllegalArgumentException();
        }
        for(Path p:targets)if(Files.exists(p,LinkOption.NOFOLLOW_LINKS)){
            try(var stream=Files.walk(p)){
                for(Path f:stream.sorted(Comparator.reverseOrder()).toList()){
                    safe(f);Files.delete(f);
                }
            }
        }
    }
}
