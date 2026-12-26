import com.google.inject.Injector;
import com.regnosys.rosetta.RosettaStandaloneSetup;
import com.regnosys.rosetta.builtin.RosettaBuiltinsService;
import com.regnosys.rosetta.generator.RosettaGenerator;
import org.eclipse.emf.common.util.URI;
import org.eclipse.emf.ecore.resource.Resource;
import org.eclipse.emf.ecore.util.EcoreUtil;
import org.eclipse.xtext.resource.XtextResourceSet;
import org.eclipse.xtext.generator.JavaIoFileSystemAccess;
import org.eclipse.xtext.generator.GeneratorContext;
import org.eclipse.xtext.validation.IResourceValidator;
import org.eclipse.xtext.validation.CheckMode;
import org.eclipse.xtext.util.CancelIndicator;
import org.eclipse.xtext.diagnostics.Severity;
import java.nio.file.Path;

/** Invoked only by the isolated proof harness. It never modifies generated Java. */
public final class RuneCompile {
    public static void main(String[] args) throws Exception {
        Injector injector = new RosettaStandaloneSetup().createInjectorAndDoEMFRegistration();
        // Explicit pinned proof configuration; a CDM jar's generation filter must
        // not silently suppress this namespace.
        Path config=Path.of(args.length>2?args[2]:"/artifacts/src/rune-proof-config.yml");
        if(!java.nio.file.Files.isRegularFile(config))throw new IllegalArgumentException("Missing proof compiler configuration");
        injector.getInstance(com.regnosys.rosetta.config.file.RuneConfigurationFileProvider.class).setConfigFile(config.toString());
        injector.getInstance(com.regnosys.rosetta.utils.RuneConfigurationHolder.class).reload();
        XtextResourceSet resources = injector.getInstance(XtextResourceSet.class);
        RosettaBuiltinsService builtins = injector.getInstance(RosettaBuiltinsService.class);
        resources.getResource(builtins.basicTypesURI, true);
        resources.getResource(builtins.annotationsURI, true);
        Resource proof = resources.getResource(URI.createFileURI(Path.of(args[0]).toAbsolutePath().toString()), true);
        EcoreUtil.resolveAll(resources);
        var issues = injector.getInstance(IResourceValidator.class).validate(proof, CheckMode.ALL, CancelIndicator.NullImpl);
        boolean errors = false;
        for (var issue : issues) {
            System.err.println(issue.getSeverity()+" "+issue.getLineNumber()+":"+issue.getColumn()+" "+issue.getMessage());
            errors |= issue.getSeverity() == Severity.ERROR;
        }
        if (errors) throw new IllegalArgumentException("Rosetta validation failed");
        JavaIoFileSystemAccess output = injector.getInstance(JavaIoFileSystemAccess.class);
        output.setOutputPath(Path.of(args[1]).toAbsolutePath().toString()+"/");
        RosettaGenerator generator = injector.getInstance(RosettaGenerator.class);
        GeneratorContext context = new GeneratorContext();
        context.setCancelIndicator(CancelIndicator.NullImpl);
        generator.beforeAllGenerate(resources,output,context);
        generator.beforeGenerate(proof,output,context);
        generator.doGenerate(proof,output,context);
        generator.afterGenerate(proof,output,context);
        // INCLUDE_EXACT_ROUNDING
        generator.afterAllGenerate(resources,output,context);
        if(args.length>3) {
            var evidence=org.finos.cdm.author.compiler.GeneratedJavaSourceMap.enrich(Path.of(args[1]),Path.of(args[0]),Path.of(args[3]));
            java.nio.file.Files.writeString(Path.of(args[1]).resolve("source-map-evidence.json"),new com.fasterxml.jackson.databind.ObjectMapper().writerWithDefaultPrettyPrinter().writeValueAsString(evidence));
        }
    }
}
