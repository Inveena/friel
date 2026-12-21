package org.finos.cdm.author.ui;

import java.nio.file.*;
import java.util.*;
import java.time.Instant;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;
import org.finos.cdm.author.function.RuneFunctions.Failure;

/** Local reference documents have opaque storage identifiers. They never become executable inputs. */
final class LocalLibrary {
    static synchronized JsonNode notes(Path root, JsonNode view, JsonNode change) throws Exception {
        Path path=root.resolve("step-notes").resolve(uuid(view.path("packageId").asText())+".json");
        safe(path);
        ObjectNode notes=Files.exists(path)?read(path):object();
        ObjectNode steps=notes.withObject("/components");
        if(change!=null){
            closed(change,"occurrenceId","previous","description");
            String id=uuid(change.path("occurrenceId").asText());
            boolean found=false;
            for(var s:view.path("steps"))if(s.path("occurrenceId").asText().equals(id))found=true;
            if(!found || !steps.path(id).path("description").asText("").equals(change.path("previous").asText()))
                throw new Failure(409,"NOTES","Reopen the latest step before changing its description.");
            if(!change.path("description").isTextual()||change.path("description").asText().length()>2000)
                throw failure("NOTE","Use a description of at most 2,000 characters.");
            steps.putObject(id).put("description",change.path("description").asText());
            write(path,notes,false);
        }
        return notes;
    }
    static synchronized JsonNode documents(Path root,String id,JsonNode change) throws Exception {
        Path folder=root.resolve("documents");
        safe(folder);
        Files.createDirectories(folder);
        if(id!=null)return read(folder.resolve(uuid(id)+".json"));
        if(change==null){
            var rows=JSON.createArrayNode();
            try(var stream=Files.newDirectoryStream(folder,"*.json")){
                for(Path f:stream){
                    var meta=read(f); meta.remove(List.of("contentHash","data"));rows.add(meta);
                }
            }
            return rows;
        }
        closed(change,"name","data");
        String name=change.path("name").asText().strip();
        if(!name.matches("(?i)[^/\\\\\\p{Cntrl}]{1,155}[.](pdf|docx|txt|md)"))
            throw failure("DOCUMENT","Choose a PDF, Word (.docx), Markdown or text document.");
        byte[] data=Base64.getDecoder().decode(change.path("data").asText());
        if(data.length==0||data.length>3_000_000)throw failure("SIZE","Choose a non-empty file of up to 3 MB.");
        String key=UUID.randomUUID().toString();
        var doc=object().put("id",key).put("name",name).put("size",data.length).put("created",Instant.now().toString());
        doc.put("data",Base64.getEncoder().encodeToString(data));
        write(folder.resolve(key+".json"),doc,true);
        return object().put("id",key);
    }
}
