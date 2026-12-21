package org.friel.functions.v3;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.math.BigInteger;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Exact numeric lowering. No Java prediction or rewriting of a result.
 * Only Rune performs arithmetic on business inputs, in both compiled paths. */
final class ExactRules {
    private static final BigInteger LIMIT=BigInteger.ONE.shiftLeft(96);
    private static final JsonNodeFactory JSON=JsonNodeFactory.instance;
    private final ArrayNode guards=JSON.arrayNode();
    private int serial;
    private String id(){
        if(++serial>4096)throw invalid("Precision checks exceed the supported expression size.");
        return UUID.nameUUIDFromBytes(("friel.exact/1/"+serial).getBytes(StandardCharsets.UTF_8)).toString();
    }
    private static Failure invalid(String message){return new Failure(422,"PRECISION-001",message);}
    private ObjectNode number(String n){return JSON.objectNode().put("kind","number").put("value",n);}
    private ObjectNode op(String kind,JsonNode a,JsonNode b){
        var result=JSON.objectNode().put("kind",kind);
        result.set("left",a);
        result.set("right",b);
        return result;
    }
    private ObjectNode copy(JsonNode n) {
        if(!n.isObject())throw invalid("Expected a scalar calculation.");
        var result=JSON.objectNode().put("nodeId",id());
        for(var entry:n.properties()){
            String key=entry.getKey();
            if(key.equals("nodeId"))continue;
            var v=entry.getValue();
            if(v.isArray())throw invalid("Separate this operation before applying precision.");
            result.set(key,v.isObject()?copy(v):v);
        }
        return result;
    }
    private void guard(String reason,JsonNode condition){
        guards.addObject().put("id",id()).put("name",reason).set("expression",copy(condition));
    }
    private record Fraction(JsonNode n,JsonNode d){}
    private Fraction split(JsonNode e){
        String kind=e.path("kind").asText();
        if(Set.of("reference","number","int","alias").contains(kind))return new Fraction(e,number("1"));
        if(!Set.of("add","subtract","multiply","divide").contains(kind))
            throw invalid("Round an arithmetic result of scalar inputs. Separate any earlier decision first.");
        var a=split(e.path("left"));
        var b=split(e.path("right"));
        if(kind.equals("divide")){
            notZero(b.n);
            return new Fraction(product(a.n,b.d),product(a.d,b.n));
        }
        var n=kind.equals("multiply")?product(a.n,b.n):op(kind,product(a.n,b.d),product(b.n,a.d));
        return new Fraction(n,product(a.d,b.d));
    }
    private JsonNode product(JsonNode x,JsonNode y){
        if("number".equals(x.path("kind").asText())&&"1".equals(x.path("value").asText()))return y;
        if("number".equals(y.path("kind").asText())&&"1".equals(y.path("value").asText()))return x;
        return op("multiply",x,y);
    }
    private void notZero(JsonNode divisor){
        guard("The divisor must be nonzero",op("ne",divisor,number("0")));
    }
    private void visit(JsonNode e){
        if(!e.isObject())return;
        switch(e.path("kind").asText()){
            case "halfUp" -> {
                int places=scale(e);
                var ratio=split(e.path("value"));
                // D squared is positive for either sign. Compute the score before
                // rounding, without any finite-precision division or double rounding.
                JsonNode score=product(product(ratio.n,ratio.d),number(BigInteger.TEN.pow(places).toString()));
                JsonNode divisor=product(ratio.d,ratio.d);
                String bound=new BigDecimal(LIMIT).subtract(new BigDecimal("0.5")).toPlainString();
                guard("The rounded result must fit the exact decimal range", op("and",
                        op("lt",score,product(divisor,number(bound))),
                        op("gt",score,product(divisor,number("-"+bound)))));
                ((ObjectNode)e).set("value",copy(op("divide",score,divisor)));
            }
            case "add","multiply","subtract","divide" -> {
                visit(e.path("left"));visit(e.path("right"));
                if(e.path("kind").asText().equals("divide")){
                    JsonNode divisor=e.path("right");
                    notZero(divisor);
                    // The existing Rune division operator uses DECIMAL128. Only an
                    // explicitly authorised final quotient can use that precision.
                    if(!"platform".equals(e.path("quotient").textValue()))
                        guard("An exact quotient is unavailable. Confirm the rounding rule before proceeding",
                        op("eq",op("multiply",e,divisor),e.path("left")));
                }
            }
            case "construct" -> { for(var f:e.path("fields"))visit(f.path("expression")); }
            default -> unsupported(e);
        }
    }
    private static boolean special(JsonNode e){
        for(var n:e.findValues("kind"))if(Set.of("halfUp","divide").contains(n.asText()))return true;
        return false;
    }
    private static void unsupported(JsonNode e){
        if(special(e))throw invalid("Separate this conditional or repeated calculation before applying precision.");
    }
    static void prepare(ObjectNode rune){
        if(!special(rune))return;
        var plan=new ExactRules();
        for(var key:List.of("conditions","localTypes","postconditions","additions"))unsupported(rune.path(key));
        for(var a:rune.path("aliases"))plan.visit(a.path("expression"));
        plan.visit(rune.at("/set/expression"));
        rune.withArray("conditions").addAll(plan.guards);
    }
    private static int scale(JsonNode e){
        if(!e.path("scale").isTextual()||!e.path("scale").asText().matches("(?:[0-9]|1[0-8])"))
            throw invalid("Give a whole number from 0 to 18 for the agreed decimal places.");
        return e.path("scale").asInt();
    }

    // Find the highest integer k whose lower rounding boundary is met.
    // A tie at k - 0.5 belongs to k for k > 0 and k - 1 otherwise.
    static String rune(JsonNode e,String score,String divisor){
        StringBuilder list=new StringBuilder("[-").append(LIMIT).append(".0");
        for(BigInteger bit=LIMIT;bit.signum()>0;bit=bit.shiftRight(1))list.append(", ").append(bit).append(".0");
        String next="(roundedUnits + incrementUnits)";
        String cut="(("+next+" - 0.5) * ("+divisor+"))";
        String accept="(("+cut+" < ("+score+")) or (("+next+" > 0.0) and ("+cut+" = ("+score+"))))";
        int scale=scale(e);
        // All candidates are integral with one fractional zero. This identity
        // division removes the representation-only zero exactly (at most 29 digits).
        String factor=scale==0?"":" * "+BigDecimal.ONE.movePointLeft(scale).toPlainString();
        return "(("+list+"] reduce roundedUnits, incrementUnits [ if "+accept+" then "+next+
            " else roundedUnits ]) / 1.0"+factor+")";
    }
}
