package org.friel.functions.v3;

import com.google.inject.Injector;
import com.regnosys.rosetta.RosettaStandaloneSetup;
import com.regnosys.rosetta.builtin.RosettaBuiltinsService;
import com.regnosys.rosetta.generator.RosettaGenerator;
import java.nio.file.Path;
import org.eclipse.emf.common.util.URI;
import org.eclipse.emf.ecore.resource.Resource;
import org.eclipse.emf.ecore.util.EcoreUtil;
import org.eclipse.xtext.diagnostics.Severity;
import org.eclipse.xtext.generator.GeneratorContext;
import org.eclipse.xtext.generator.JavaIoFileSystemAccess;
import org.eclipse.xtext.resource.XtextResourceSet;
import org.eclipse.xtext.util.CancelIndicator;
import org.eclipse.xtext.validation.CheckMode;
import org.eclipse.xtext.validation.IResourceValidator;

/** Validate Rune before generating and compiling the unmodified Java sources. */
final class CompilerWorker {
  public static void main(String[] args) throws Exception {
    Injector injector = new RosettaStandaloneSetup().createInjectorAndDoEMFRegistration();
    Path folder = Path.of(args[0]);
    Path config = folder.resolve("compiler.yml");
    Path generated = folder.resolve("generated");
    Path classes = folder.resolve("classes");
    injector
        .getInstance(com.regnosys.rosetta.config.file.RuneConfigurationFileProvider.class)
        .setConfigFile(config.toString());
    injector.getInstance(com.regnosys.rosetta.utils.RuneConfigurationHolder.class).reload();
    XtextResourceSet resources = injector.getInstance(XtextResourceSet.class);
    RosettaBuiltinsService builtins = injector.getInstance(RosettaBuiltinsService.class);
    resources.getResource(builtins.basicTypesURI, true);
    resources.getResource(builtins.annotationsURI, true);
    Resource proof =
        resources.getResource(
            URI.createFileURI(folder.resolve("function.rosetta").toAbsolutePath().toString()),
            true);
    EcoreUtil.resolveAll(resources);
    var issues =
        injector
            .getInstance(IResourceValidator.class)
            .validate(proof, CheckMode.ALL, CancelIndicator.NullImpl);
    boolean errors = false;
    for (var issue : issues) {
      System.err.println(
          issue.getSeverity()
              + " "
              + issue.getLineNumber()
              + ":"
              + issue.getColumn()
              + " "
              + issue.getMessage());
      errors |= issue.getSeverity() == Severity.ERROR;
    }
    if (errors) throw new IllegalArgumentException("Rosetta validation failed");
    JavaIoFileSystemAccess output = injector.getInstance(JavaIoFileSystemAccess.class);
    output.setOutputPath(generated.toAbsolutePath().toString() + "/");
    RosettaGenerator generator = injector.getInstance(RosettaGenerator.class);
    GeneratorContext context = new GeneratorContext();
    context.setCancelIndicator(CancelIndicator.NullImpl);
    generator.beforeAllGenerate(resources, output, context);
    generator.beforeGenerate(proof, output, context);
    generator.doGenerate(proof, output, context);
    generator.afterGenerate(proof, output, context);
    generator.afterAllGenerate(resources, output, context);
    var compiler = javax.tools.ToolProvider.getSystemJavaCompiler();
    if (compiler == null) throw new IllegalStateException("A JDK is required");
    try (var files =
            compiler.getStandardFileManager(null, null, java.nio.charset.StandardCharsets.UTF_8);
        var paths = java.nio.file.Files.walk(generated)) {
      var sources =
          files.getJavaFileObjectsFromPaths(
              paths.filter(p -> p.toString().endsWith(".java")).sorted().toList());
      var options = java.util.List.of("--release", "21", "-proc:none", "-d", classes.toString());
      if (!compiler.getTask(null, files, null, options, null, sources).call())
        throw new IllegalStateException("Rune-generated Java did not compile");
    }
    ConnectedRuneInvocation.main(
        new String[] {
          folder.resolve("request.json").toString(), folder.resolve("outcome.json").toString()
        });
  }
}
