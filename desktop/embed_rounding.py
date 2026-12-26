"""Keep each isolated compiler self-contained and pin its full helper source."""
def embed_rounding(evidence):
    source = (evidence/'src/main/java/org/finos/cdm/author/compiler/HybridRounding.java').read_text()
    support = source.split('\n',1)[1].replace('public final class HybridRounding','final class HybridRounding')
    for name in ['RuneCompile.java','ProvisionalRuneCompile.java']:
        path = evidence/'src/test/compiler'/name
        compiler = path.read_text()
        assert compiler.count('// INCLUDE_EXACT_ROUNDING') == 1
        path.write_text(compiler.replace('// INCLUDE_EXACT_ROUNDING',
            'HybridRounding.generate(java.nio.file.Path.of(args[0]),java.nio.file.Path.of(args[1]));') + support)
