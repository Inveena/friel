package org.finos.cdm.author.compiler;

// This exact catalogue is also compiled into the two pinned, isolated compilers.
public final class HybridRounding {
    public static final boolean ENABLED = true;
    public static final String NAME = "RoundQuotientHalfUpV1";
    public static final String DECLARATION = """
        func RoundQuotientHalfUpV1:
            [codeImplementation]
            inputs:
                numerator number (1..1)
                denominator number (1..1)
                places int (1..1)
            output:
                rounded number (1..1)

        """;
    public static boolean required(String rune) {
        return rune.contains("\nfunc " + NAME + ":\n");
    }

    // No user-provided Java or identifiers. Only a validated package name varies.
    public static String module(Iterable<String> models) {
        var spaces = new java.util.TreeSet<String>();
        for (var model : models) {
            if (!required(model)) continue;
            String ns = model.lines().findFirst().orElseThrow().substring(10).strip();
            if (!ns.matches("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)*")
                    || !model.contains(DECLARATION) || !spaces.add(ns))
                throw new IllegalArgumentException("Invalid rounding declaration or namespace");
        }
        var classes = new StringBuilder();
        var bindings = new StringBuilder();
        var checks = new StringBuilder();
        var examples = new StringBuilder();
        int index = 0;
        for (String ns : spaces) {
            String base = ns + ".functions." + NAME;
            String impl = "Exact" + (++index);
            classes.append("""
                    public static final class %s extends %s {
                        @Override protected BigDecimal doEvaluate(BigDecimal n, BigDecimal d, Integer places) {
                            return round(n,d,places);
                        }
                    }
                """.formatted(impl, base));
            bindings.append("        bind("+base+".class).to("+impl+".class);\n");
            examples.append("        example(injector.getInstance("+base+".class)::evaluate);\n");
            checks.append("        if (injector.getInstance("+base+".class).getClass() != "+impl+".class) throw new IllegalStateException(\"Missing exact rounding binding\");\n");
        }
        return """
            package friel.runtime;
            import java.math.*;
            import com.google.inject.*;
            public final class FrielBindings extends AbstractModule {
                protected void configure() {
            %s    }
                public static void verify(Injector injector) {
            %s    }
            %s    interface DecimalOperation {BigDecimal apply(BigDecimal n,BigDecimal d,Integer p);}
                static void example(DecimalOperation operation) {
                    for(String[] x:new String[][]{{"0.505","1","2","0.51"},{"-0.505","1","2","-0.51"},{"1","-6","2","-0.17"},{"0","1","0","0"},{"1","3","18","0.333333333333333333"}}) {
                        var actual = operation.apply(new BigDecimal(x[0]),new BigDecimal(x[1]),Integer.valueOf(x[2]));
                        if (actual==null || actual.compareTo(new BigDecimal(x[3]))!=0) throw new IllegalStateException("Rounding check failed");
                    }
                }
                public static void main(String[] args) {
                    var injector = Guice.createInjector(new FrielBindings());
                    verify(injector);
            %s        System.out.println("Verified exact rounding bindings");
                }
                public static BigDecimal round(BigDecimal n, BigDecimal d, Integer places) {
                    if (places == null || places < 0 || places > 18)
                        throw new IllegalArgumentException("Use 0 to 18 decimal places");
                    if (d.signum() == 0) throw new ArithmeticException("Zero divisor");
                    BigDecimal result = n.divide(d, places, RoundingMode.HALF_UP);
                    if (result.unscaledValue().abs().bitLength() > 96)
                        throw new ArithmeticException("Rounded result is outside the exact range");
                    return result;
                }
            }
            """.formatted(bindings, checks, classes, examples);
    }
    static void generate(java.nio.file.Path input, java.nio.file.Path output) throws Exception {
        var models = new java.util.ArrayList<String>();
        try (var paths = java.nio.file.Files.walk(input)) {
            for (var p : paths.filter(f -> f.toString().endsWith(".rosetta")).toList())
                models.add(java.nio.file.Files.readString(p));
        }
        java.nio.file.Files.writeString(output.resolve("FrielBindings.java"), module(models));
    }
}
