"""Shared offline desktop runtime specification."""
def runtime_command(destination):
    return ['jlink','--add-modules','java.se,jdk.jdi,jdk.jdwp.agent,jdk.httpserver,jdk.compiler,jdk.unsupported,jdk.zipfs,jdk.charsets,jdk.crypto.ec,jdk.management,jdk.jartool,jdk.naming.dns,jdk.localedata','--exclude-files','**/libfontmanager.dylib,**/libjavajpeg.dylib,**/liblcms.dylib,**/libsplashscreen.dylib','--no-header-files','--no-man-pages','--output',destination]
