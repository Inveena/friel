import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.security.*;
import java.util.*;
import java.awt.Desktop;
import javax.swing.JOptionPane;

public class Host {
    static void safe(Path p) throws IOException {
        var a=Files.readAttributes(p,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
        if(a.isSymbolicLink() || a.isOther()) throw new IOException("Linked files are unsupported");
    }
    static void checkTree(Path root) throws IOException {
        try(var paths=Files.walk(root)){
            for(Path p:(Iterable<Path>)paths::iterator) safe(p);
        }
    }
    static void verify(Path base) throws Exception {
        var manifest=base.resolve("app/contents.sha256");
        checkTree(base);
        var expected=new HashSet<>(Files.readAllLines(manifest));
        var hash=MessageDigest.getInstance("SHA-256");
        try(var paths=Files.walk(base)){
            for(Path p:paths.filter(Files::isRegularFile).toList()){
                if(p.equals(manifest)) continue;
                try(var in=new DigestInputStream(Files.newInputStream(p),hash)){in.transferTo(OutputStream.nullOutputStream());}
                String line=HexFormat.of().formatHex(hash.digest())+"  "+base.relativize(p).toString().replace(File.separatorChar,'/');
                if(!expected.remove(line)) throw new IOException("Unexpected or modified file "+p.getFileName());
            }
        }
        if(!expected.isEmpty()) throw new IOException("Missing files");
    }
    static void deleteSession(Path path) throws IOException {
        checkTree(path);
        try(var files=Files.walk(path)){
            for(Path p:files.sorted(Comparator.reverseOrder()).toList()) Files.delete(p);
        }
    }
    static void run(Path base,Path data,boolean check) throws Exception {
        verify(base);
        Path app=base.resolve("app"),home=data.resolve("home");
        boolean fresh=!Files.exists(data,LinkOption.NOFOLLOW_LINKS);
        if(File.separatorChar=='/') {
            if(fresh)Files.createDirectory(data);
        } else {
            var privacy=new ProcessBuilder(app.resolve("python/python.exe").toString(),"-IBS",
                app.resolve("application/p0-evidence/src/test/compiler/private_directory.py").toString(),data.toString());
            privacy.environment().clear();
            privacy.environment().put("SystemRoot",System.getenv("SystemRoot"));
            var guard=privacy.redirectError(ProcessBuilder.Redirect.INHERIT).start();
            if(guard.waitFor()!=0)throw new AccessDeniedException("Private library required");
        }
        if(fresh){
            Files.writeString(data.resolve(".community-desktop"),"Friel Windows engineering 08",StandardOpenOption.CREATE_NEW);
        }
        checkTree(data);
        if(!Files.readString(data.resolve(".community-desktop")).equals("Friel Windows engineering 08")
           || (base.toString()+data).contains(";")) throw new IOException("Unsupported folder");
        Files.createDirectories(home);
        Path temp=Files.createTempDirectory(data,"job"),work=temp.resolve("application");
        try {
            Path src=app.resolve("application");
            try(var files=Files.walk(src)){
                for(Path p:files.toList()) Files.copy(p,work.resolve(src.relativize(p)));
            }
            Files.createDirectories(work.resolve("p0-evidence/target"));
            Path python=app.resolve("python");
            if(File.separatorChar!='/'){
                Path copy=temp.resolve("python");
                try(var files=Files.walk(python)){
                    for(Path f:files.toList()) Files.copy(f,copy.resolve(python.relativize(f)));
                }
                python=copy;
                Files.writeString(copy.resolve("python312._pth"),"python312.zip\n.\n../application/p0-evidence/src/test/compiler\n");
            }
            var executable=base.resolve("runtime/bin/"+(File.separatorChar=='/'?"java":"java.exe"));
            String cp=String.join(File.pathSeparator,app+"/classes",app+"/kit.jar",work+"/toolchain/lib/*");
            var pb=new ProcessBuilder(executable.toString(),"-Djava.awt.headless=true","-Xmx760m","-Xss8m",
                "-XX:-UsePerfData","-Dcommunity.session=true","-Dfriel.python="+python.resolve("python.exe"),"-Duser.home="+home,"-Djava.io.tmpdir="+temp,"-cp",cp,
                "org.finos.cdm.author.ui.CommunityDesktop",app+"/web").directory(work.toFile());
            var env=pb.environment();
            env.clear();
            if(System.getenv("SystemRoot")!=null) env.put("SystemRoot",System.getenv("SystemRoot"));
            env.put("FRIEL_RUNTIME",base+"/runtime");
            env.put("FRIEL_KIT",app+"/kit.jar");
            env.put("PATH",python.toString()+File.pathSeparator+base+"/runtime/bin");
            env.put("HOME",home.toString());
            env.put("USERPROFILE",home.toString());
            env.put("TEMP",temp.toString()); env.put("TMP",temp.toString());
            env.put("PYTHONNOUSERSITE","1"); env.put("PYTHONDONTWRITEBYTECODE","1");
            var proc=pb.redirectError(ProcessBuilder.Redirect.INHERIT).start();
            try {
                var ready=proc.inputReader().readLine();
                String suffix=File.separatorChar=='/'?"":"launch#[a-f0-9]{64}";
                if(ready==null || !ready.matches("READY http://127[.]0[.]0[.]1:[0-9]+/"+suffix)) throw new IOException("No local service");
                URI address=URI.create(ready.substring(6));
                if(check){
                    var http=(HttpURLConnection)address.resolve(address.getPath()).toURL().openConnection(Proxy.NO_PROXY);
                    http.setInstanceFollowRedirects(false);http.setReadTimeout(10000);
                    if(http.getResponseCode()!=200) throw new IOException("Home failed");
                    http.disconnect();
                } else {
                    Desktop.getDesktop().browse(address);
                    JOptionPane.showMessageDialog(null,"Friel is open in your browser. Close this window to quit.","Friel Community",JOptionPane.PLAIN_MESSAGE);
                }
            } finally {
                proc.getOutputStream().close();
                if(!proc.waitFor(20,java.util.concurrent.TimeUnit.SECONDS)){proc.destroyForcibly().waitFor();throw new IOException("Shutdown failed");}
                if(proc.exitValue()!=0) throw new IOException("Service failed");
            }
        } finally { deleteSession(temp); }
    }
    public static void main(String[] args) throws Exception {
        boolean check=Arrays.equals(args,new String[]{"--check"});
        Path base=Path.of(System.getProperty("jpackage.app-path")).getParent();
        Path data=Path.of(System.getenv("LOCALAPPDATA")).resolve(check?"Friel-Test-"+UUID.randomUUID():"Friel Community Engineering 08");
        try { run(base,data,check); }
        catch(Exception e){
            if(!check && e instanceof AccessDeniedException)
                JOptionPane.showMessageDialog(null,"Friel could not confirm this library is private. Your files are unchanged. Ask your administrator to check folder permissions.");
            else if(!check) JOptionPane.showMessageDialog(null,"Friel could not start or close safely. Check the package and close other copies.");
            throw e;
        } finally { if(check && Files.exists(data)) deleteSession(data); }
    }
}
