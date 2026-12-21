package org.finos.cdm.author.operation;
import java.math.*;
import java.nio.file.*;
/** Pure supplied arithmetic; main is the isolated transport boundary. */
public final class RoundDown {
 public static BigDecimal decimal(String s){if(s.length()>2102||!s.strip().matches("[-+]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)"))throw new IllegalArgumentException("NUMBER-001");BigDecimal d=new BigDecimal(s.strip());bounds(d);return d;}
 public static void bounds(BigDecimal d){if(d.stripTrailingZeros().precision()>1000||Math.abs(d.scale())>1000)throw new IllegalArgumentException("LIMIT-001");}
 public static BigDecimal calculate(BigDecimal amount,BigDecimal increment){bounds(amount);bounds(increment);if(amount.signum()<0)throw new IllegalArgumentException("AMOUNT-001");if(increment.signum()<=0)throw new IllegalArgumentException("INCREMENT-001");BigDecimal out=amount.divide(increment,0,RoundingMode.FLOOR).multiply(increment);bounds(out);return out;}
 public static void main(String[] args)throws Exception{String result;try{result="COMPLETED\n\n"+calculate(decimal(args[0]),decimal(args[1])).toPlainString();}catch(IllegalArgumentException e){result="REJECTED\n"+e.getMessage()+"\n";}Files.writeString(Path.of(args[2]),result);}
}
