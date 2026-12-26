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
import java.nio.file.*;
import java.util.*;

/** Export-only bounded multi-resource compiler. The historical RuneCompile stays exact. */
public final class ProvisionalRuneCompile {
  public static void main(String[] args) throws Exception {
    Injector injector=new RosettaStandaloneSetup().createInjectorAndDoEMFRegistration();
    injector.getInstance(com.regnosys.rosetta.config.file.RuneConfigurationFileProvider.class).setConfigFile(args[2]);
    injector.getInstance(com.regnosys.rosetta.utils.RuneConfigurationHolder.class).reload();
    XtextResourceSet resources=injector.getInstance(XtextResourceSet.class);
    RosettaBuiltinsService builtins=injector.getInstance(RosettaBuiltinsService.class);
    resources.getResource(builtins.basicTypesURI,true);resources.getResource(builtins.annotationsURI,true);
    List<Resource> models=new ArrayList<>();
    try(var files=Files.walk(Path.of(args[0]))){for(Path file:files.filter(p->p.toString().endsWith(".rosetta")).sorted().toList())models.add(resources.getResource(URI.createFileURI(file.toAbsolutePath().toString()),true));}
    EcoreUtil.resolveAll(resources);boolean errors=false;
    for(Resource model:models)for(var issue:injector.getInstance(IResourceValidator.class).validate(model,CheckMode.ALL,CancelIndicator.NullImpl)){
      System.err.println(model.getURI().lastSegment()+" "+issue.getSeverity()+" "+issue.getLineNumber()+":"+issue.getColumn()+" "+issue.getMessage());errors|=issue.getSeverity()==Severity.ERROR;
    }
    if(errors)throw new IllegalArgumentException("Rosetta validation failed");
    JavaIoFileSystemAccess out=injector.getInstance(JavaIoFileSystemAccess.class);out.setOutputPath(args[1]+"/");
    RosettaGenerator generator=injector.getInstance(RosettaGenerator.class);GeneratorContext context=new GeneratorContext();context.setCancelIndicator(CancelIndicator.NullImpl);
    generator.beforeAllGenerate(resources,out,context);
    for(Resource model:models){generator.beforeGenerate(model,out,context);generator.doGenerate(model,out,context);generator.afterGenerate(model,out,context);}
    // INCLUDE_EXACT_ROUNDING
        generator.afterAllGenerate(resources,out,context);System.out.println("ALL_MODELS_VALIDATED_AND_GENERATED "+models.size());
  }
}
