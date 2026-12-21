package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import org.friel.functions.v3.FunctionKit;
import org.finos.cdm.author.function.RuneFunctions.Failure;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Versioned function boundary. Only an ordinary function crosses it. */
final class StudioFunctions {
    static JsonNode inspect(JsonNode step) { return inspect(step,"native-connected/9"); }
    private static JsonNode inspect(JsonNode step,String profile) {
        boolean current=switch(profile) {
            case "native-connected/9" -> true;
            case "native-connected/7" -> false;
            default -> throw incompatible();
        };
        var request=object();
        request.putObject("definition").put("format",current?"friel.function/3":"friel.function/1").set("function",step.deepCopy());
        try {
            var result=JSON.readTree(current ? FunctionKit.invoke("validateFunction",request.toString())
                : org.friel.functions.FunctionKit.invoke("validateFunction",request.toString()));
            if (!(current?"1.2.0-rc.1":"1.0.0").equals(result.path("engineVersion").asText())) throw incompatible();
            return result;
        } catch(java.io.IOException malformed) { throw incompatible(); }
    }
    private static Failure incompatible() {
        return new Failure(422,"STUDIO-ENGINE","The installed function engine does not match this Studio version.");
    }
    static void validate(JsonNode step) { validate(step,"native-connected/9"); }
    static void validate(JsonNode step,String profile) {
        var result=inspect(step,profile);
        if (!result.path("ok").asBoolean()) {
            var issue=result.at("/findings/0");
            throw new Failure(422,"STUDIO-FUNCTION",
                step.path("name").asText()+" "+issue.path("path").asText()+" "+issue.path("message").asText("Review this calculation."));
        }
    }
}
