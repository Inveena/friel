package org.finos.cdm.author.function;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.google.inject.Guice;
import java.math.BigDecimal;
import java.nio.file.*;
import java.util.*;

/** Trusted typed transport only. Addition exists exclusively in compiler-generated Rune code. */
public final class NativeRuneInvocation {
    public static void main(String[] args) throws Exception {
        ObjectMapper j=new ObjectMapper();JsonNode request=j.readTree(Path.of(args[0]).toFile());ObjectNode result=j.createObjectNode();
        try {
            String entry=request.path("entryClass").asText();
            if(!entry.matches("friel\\.local\\.f_[a-f0-9]{32}\\.r_[1-9][0-9]*\\.functions\\.F_[a-f0-9]{32}"))throw new IllegalArgumentException("Invalid native entry identity");
            List<Class<?>> signature=new ArrayList<>();List<Object> values=new ArrayList<>();
            for(JsonNode id:request.path("inputOrder")) {
                JsonNode v=request.path("inputs").get(id.asText());
                if(v==null||!v.isTextual())throw new IllegalArgumentException("A required Number is missing: "+id.asText());
                signature.add(BigDecimal.class);values.add(new BigDecimal(v.asText().strip()));
            }
            Class<?> type=Class.forName(entry);Object function=Guice.createInjector().getInstance(type);
            Object value=type.getMethod("evaluate",signature.toArray(Class<?>[]::new)).invoke(function,values.toArray());
            if(!(value instanceof BigDecimal decimal))throw new IllegalArgumentException("Required Number output was not returned");
            if(decimal.stripTrailingZeros().precision()>1000||Math.abs(decimal.scale())>1000)throw new IllegalArgumentException("The output exceeds the admitted Number resource bounds");
            result.put("status","COMPLETED").put("actual",decimal.toPlainString()).put("entryClass",entry);
        } catch(Throwable failure) {
            Throwable cause=failure;while(cause.getCause()!=null)cause=cause.getCause();
            result.put("status","FAILED").put("phase","execution").put("code","EXECUTION-001").put("message",cause.getClass().getSimpleName()+": "+cause.getMessage());
        }
        Files.writeString(Path.of(args[1]),j.writeValueAsString(result));
    }
}
