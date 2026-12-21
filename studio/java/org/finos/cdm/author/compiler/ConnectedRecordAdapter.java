package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import org.finos.cdm.author.function.LocalTypes;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Export adapters follow saved type and field identities, including record presence. */
final class ConnectedRecordAdapter {
    private ConnectedRecordAdapter() {}

    static String adapt(String expression, ProvisionalRuneGenerator.Function source, JsonNode sourceNames,
                        ProvisionalRuneGenerator.Function target, JsonNode targetNames, JsonNode port) {
        if(!java.util.Set.of("native-connected/7","native-connected/9").contains(source.reference().path("featureProfile").asText())
                ||!java.util.Set.of("native-connected/7","native-connected/9").contains(target.reference().path("featureProfile").asText()))return null;
        return value(expression,source.definition().path("step").path("rune").path("localTypes"),sourceNames,
            target.definition().path("step").path("rune").path("localTypes"),targetNames,port,new int[]{0},0);
    }

    private static String symbol(JsonNode names,String kind,String identity) {
        for(JsonNode entry:names.path("symbolMappings"))if(entry.path("symbolKind").asText().equals(kind)&&entry.path("declarationId").asText().equals(identity))return entry.path("symbol").asText();
        throw failure("EXPORT-RECORD","A connected type symbol is unavailable.");
    }

    private static String value(String expression,JsonNode sourceLocals,JsonNode sourceNames,
                                JsonNode targetLocals,JsonNode targetNames,JsonNode port,int[] counter,int depth) {
        if(depth>16)throw failure("EXPORT-RECORD","The connected record exceeds the supported depth.");
        String sourceType=LocalTypes.base(port.path("type").asText(),sourceLocals),targetType=LocalTypes.base(port.path("type").asText(),targetLocals);
        if(!sourceType.equals(targetType))throw failure("EXPORT-RECORD","The connected record types differ.");
        if(LocalTypes.BUILTINS.contains(sourceType))return expression;
        boolean many=port.path("max").asText().equals("*")||port.path("max").asInt()>1;
        if(many){String item="connectedItem"+(counter[0]++);ObjectNode single=port.deepCopy();single.put("max",1).put("min",1);return "("+expression+" then extract "+item+" [ "+value(item,sourceLocals,sourceNames,targetLocals,targetNames,single,counter,depth+1)+" ])";}
        JsonNode source=LocalTypes.declaration(sourceLocals,sourceType),target=LocalTypes.declaration(targetLocals,targetType);
        if(source==null||target==null||!source.equals(target))throw failure("EXPORT-RECORD","The saved connected type declarations differ.");
        String targetName=targetNames.path("namespace").asText()+"."+symbol(targetNames,"localType",targetType),result;
        switch(source.path("kind").asText()) {
            case "record" -> {
                StringJoiner fields=new StringJoiner(", ");
                if(!targetNames.path("domainSource").asBoolean()||ProvisionalRuneCore.needsPresenceMarker(target,targetLocals))
                    fields.add("frielPresent: True");
                for(JsonNode field:target.path("fields")){
                    String identity=field.path("id").asText();String selected="("+expression+" -> "+symbol(sourceNames,"field",identity)+")";
                    fields.add(symbol(targetNames,"field",identity)+": "+value(selected,sourceLocals,sourceNames,targetLocals,targetNames,field,counter,depth+1));
                }
                result=targetName+" { "+fields+" }";
            }
            case "enum" -> {
                StringBuilder selection=new StringBuilder();String sourceName=sourceNames.path("namespace").asText()+"."+symbol(sourceNames,"localType",sourceType);
                for(JsonNode member:source.path("members")){
                    String identity=member.path("id").asText();selection.append("if ").append(expression).append(" = ").append(sourceName).append(" -> ").append(symbol(sourceNames,"enumMember",identity))
                        .append(" then ").append(targetName).append(" -> ").append(symbol(targetNames,"enumMember",identity)).append(" else ");
                }
                result="("+selection+"empty)";
            }
            case "choice" -> {
                StringBuilder selection=new StringBuilder("("+expression+" switch ");
                for(JsonNode alternative:source.path("alternatives")){
                    String type=alternative.path("type").asText();String from=sourceNames.path("namespace").asText()+"."+symbol(sourceNames,"localType",type);
                    ObjectNode single=object().put("type",type).put("min",1).put("max",1);
                    selection.append(from).append(" then ").append(targetName).append(" { ").append(symbol(targetNames,"localType",type)).append(": ")
                        .append(value("("+expression+" as "+from+")",sourceLocals,sourceNames,targetLocals,targetNames,single,counter,depth+1)).append(", ... }, ");
                }
                result=selection.append("default empty)").toString();
            }
            default -> throw failure("EXPORT-RECORD","The connected type is unavailable.");
        }
        return port.path("min").asInt()==0?"(if "+expression+" exists then "+result+" else empty)":result;
    }
}
