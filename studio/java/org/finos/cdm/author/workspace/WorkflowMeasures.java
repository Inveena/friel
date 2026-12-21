package org.finos.cdm.author.workspace;

import java.util.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import org.finos.cdm.author.function.LocalTypes;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Carry the reviewed measures by declaration ID, including projected record fields.
 * Keep existing numeric ports. Amounts never acquire an extra observation. */
public final class WorkflowMeasures {
    private WorkflowMeasures(){}
    private static String key(String path,String id){return path.isEmpty()?id:path+"/"+id;}
    public static String project(JsonNode producer,JsonNode source){
        if(!producer.has("fieldUnits")||source.path("fieldPath").isEmpty())return producer.path("outputUnit").asText();
        String path="";
        for(var id:source.path("fieldPath"))path=key(path,id.asText());
        return producer.path("fieldUnits").path(path).asText();
    }
    static void validate(JsonNode node,JsonNode port,JsonNode types){
        var fields=node.get("fieldUnits");
        if(fields==null)return;
        if(!fields.isObject()||fields.isEmpty()||fields.size()>4096||node.has("unit")||node.has("outputUnit"))
            throw new org.finos.cdm.author.function.RuneFunctions.Failure(400,"MEASURES","Invalid measures on a structured value.");
        for(var e:fields.properties()){
            String path=e.getKey();var field=port;
            if(path.length()>16*37||!e.getValue().isTextual()||e.getValue().asText().isBlank()||e.getValue().asText().length()>120)
                throw new org.finos.cdm.author.function.RuneFunctions.Failure(400,"MEASURES","Invalid measure declaration.");
            for(String id:path.split("/",-1)){
                var type=LocalTypes.declaration(types,field.path("type").asText());
                field=null;
                if(type!=null)for(var child:type.path("fields"))if(id.equals(child.path("id").asText())){field=child;break;}
                if(field==null)throw new org.finos.cdm.author.function.RuneFunctions.Failure(400,"MEASURES","The measured field has changed.");
            }
            if(!Set.of("number","int").contains(field.path("type").asText()))
                throw new org.finos.cdm.author.function.RuneFunctions.Failure(400,"MEASURES","A field measure requires a numeric field.");
        }
    }
}
