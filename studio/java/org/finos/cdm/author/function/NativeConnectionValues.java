package org.finos.cdm.author.function;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.util.*;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.*;

/** Contract comparison and value transport only. Does not evaluate Rune expressions. */
public final class NativeConnectionValues {
    private NativeConnectionValues() { }
    public record Contract(JsonNode port,JsonNode locals,String owner) {
        public String type(){return LocalTypes.base(port.path("type").asText(),locals);}
        public boolean many(){return port.path("max").asText().equals("*")||port.path("max").asInt()>1;}
        public int min(){return port.path("min").asInt();}
        public int max(){return port.path("max").asText().equals("*")?-1:port.path("max").asInt();}
    }
    public record Value(boolean present,JsonNode value) { }
    public static Contract contract(JsonNode definition,JsonNode port){return new Contract(port,definition.path("step").path("rune").path("localTypes"),definition.path("step").path("id").asText());}
    public static Contract field(Contract root,JsonNode path){
        if(!path.isArray()||path.size()>16)throw failure("REF-001","Choose a supported record field path.");Contract current=root;
        for(JsonNode segment:path){uuid(segment.asText());if(current.many())throw failure("TYPE-001","Project list items inside a function before connecting this field.");JsonNode declaration=LocalTypes.declaration(current.locals,current.type());if(declaration==null||!declaration.path("kind").asText().equals("record"))throw failure("TYPE-001","Only record fields can be connected; narrow choices inside the function.");JsonNode selected=null;for(JsonNode f:declaration.path("fields"))if(f.path("id").equals(segment))selected=f;if(selected==null)throw failure("REF-001","The selected output field was removed.");ObjectNode port=selected.deepCopy();if(current.min()==0)port.put("min",0);current=new Contract(port,current.locals,current.owner);}
        return current;
    }
    private static String closure(Contract value){ArrayNode out=JSON.createArrayNode();collect(value.type(),value.locals,new HashSet<>(),out);return hash(out);}
    private static void collect(String type,JsonNode locals,Set<String> seen,ArrayNode out){if(LocalTypes.BUILTINS.contains(type)||!seen.add(type))return;JsonNode d=LocalTypes.declaration(locals,type);if(d==null)throw failure("TYPE-001","The local declaration is unavailable.");out.add(d);if(d.path("kind").asText().equals("typeAlias"))collect(d.path("type").asText(),locals,seen,out);for(JsonNode f:LocalTypes.fields(d))collect(f.path("type").asText(),locals,seen,out);}
    public static void compatible(Contract from,Contract to){
        if(!from.type().equals(to.type()))throw failure("TYPE-001","The connected values have different native types.");
        if(!LocalTypes.BUILTINS.contains(from.type())&&(!from.owner.equals(to.owner)||!closure(from).equals(closure(to))))throw failure("TYPE-001","These local types have different ownership or declarations; matching names and fields do not establish compatibility.");
        if(from.many()!=to.many())throw failure("CARDINALITY-001","Single values and lists cannot be connected implicitly.");
        if(from.min()<to.min()||to.max()>=0&&(from.max()<0||from.max()>to.max()))throw failure("CARDINALITY-001","The producing cardinality does not fit the destination. Handle absence or select values inside a function.");
    }
    public static boolean needsNativeValidation(Contract c){return !c.port.path("constraints").isMissingNode()&&!c.port.path("constraints").isEmpty()||!LocalTypes.rules(c.port.path("type").asText(),c.locals).isEmpty()||!LocalTypes.BUILTINS.contains(c.type());}
    public static Value project(JsonNode outcome,JsonNode path){
        if(!outcome.path("status").asText().equals("COMPLETED"))throw failure("UPSTREAM-001","The producing component did not complete.");
        if(!outcome.path("present").isBoolean())throw failure("PIN-001","The native result has no presence evidence.");
        if(!outcome.path("present").asBoolean())return new Value(false,null);JsonNode current=outcome.path("actual");
        for(JsonNode field:path){if(!current.path("fields").has(field.asText()))return new Value(false,null);current=current.path("fields").path(field.asText());}
        if(current.isNull()||current.isMissingNode())throw failure("PIN-001","A present native value cannot be null.");return new Value(true,current.deepCopy());
    }
}
