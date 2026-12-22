import CryptoKit
import AppKit
import Foundation
import Security
import Darwin

// One foreground session, one dedicated library and one short-lived local server.
private let fm = FileManager.default
private let marker = Data("Friel Community Desktop 1\n".utf8)
private struct StartError: LocalizedError {
    var reason: String
    init(_ reason: String) { self.reason = reason }
    var errorDescription: String? { reason }
}
private func kind(_ url: URL) -> FileAttributeType? {
    (try? fm.attributesOfItem(atPath: url.path)[.type]) as? FileAttributeType
}

// Reject missing, modified and extra executable content before opening a workspace.
// The inventory checks integrity locally. A distributor signature is still required for release.
private func verifyAssets(_ bundle: URL, _ assets: URL) throws {
    let index = assets.appendingPathComponent("inventory.json")
    let damaged = StartError("Community is incomplete or has changed. Use a fresh copy of the application.")
    // The outer signature seals the launcher and inventory. Signing changes
    // the executable, so its unsigned digest cannot be in the resource list.
    var code: SecStaticCode?
    guard SecStaticCodeCreateWithPath(bundle as CFURL, [], &code) == errSecSuccess,
          let code = code,
          SecStaticCodeCheckValidity(code, [], nil) == errSecSuccess,
          kind(bundle.appendingPathComponent("Contents/MacOS/FrielCommunity")) == .typeRegular,
          kind(bundle.appendingPathComponent("Contents/_CodeSignature/CodeResources")) == .typeRegular
          else { throw damaged }
    guard kind(index) == .typeRegular,
          let items = try? JSONDecoder().decode([String:String].self, from:Data(contentsOf:index)),
          let listing = fm.enumerator(at:bundle, includingPropertiesForKeys:[.isRegularFileKey,.isSymbolicLinkKey])
          else { throw damaged }
    var seen=0
    for case let file as URL in listing {
        let type=kind(file)
        if type == .typeDirectory || file.path==index.path { continue }
        if file.lastPathComponent==".DS_Store" && type == .typeRegular {continue}
        let relative=String(file.path.dropFirst(bundle.path.count+1))
        // Apple staples its notarisation ticket here after signing. Never follow links.
        if relative == "Contents/CodeResources" && type == .typeRegular { continue }
        if relative == "Contents/MacOS/FrielCommunity" ||
            relative == "Contents/_CodeSignature/CodeResources" { continue }
        guard type == .typeRegular, let expected=items[relative] else {throw damaged}
        let digest=SHA256.hash(data:try Data(contentsOf:file,options:.mappedIfSafe))
        guard digest.map({String(format:"%02x",$0)}).joined()==expected else { throw damaged }
        seen+=1
    }
    guard seen==items.count else {throw damaged}
}

private final class Session {
    let child = Process(), input = Pipe(), output = Pipe()
    var temporary: URL?
    var url: URL?
    func start() throws {
        let bundle = Bundle.main.bundleURL.resolvingSymlinksInPath()
        let assets = bundle.appendingPathComponent("Contents/Resources")
        try verifyAssets(bundle, assets)
        let data = bundle.deletingLastPathComponent().appendingPathComponent("Friel Community Data", isDirectory:true)
        let label = data.appendingPathComponent(".community-desktop")
        if kind(data) == nil {
            try fm.createDirectory(at:data, withIntermediateDirectories:false, attributes:[.posixPermissions:0o700])
            try marker.write(to:label, options:.withoutOverwriting)
        }
        guard kind(data) == .typeDirectory, kind(label) == .typeRegular, (try? Data(contentsOf:label)) == marker,
              !data.path.contains(":"), !bundle.path.contains(":") else {
            throw StartError("Place Friel Community in a separate, writable folder. Its library is kept beside the app.")
        }
        for key in ["library","home"] {
            let folder = data.appendingPathComponent(key)
            if kind(folder) == nil { try fm.createDirectory(at:folder,withIntermediateDirectories:false) }
            guard kind(folder) == .typeDirectory else { throw StartError("Community needs its own local storage.") }
        }
        let temp = data.appendingPathComponent("Session-" + UUID().uuidString)
        try fm.createDirectory(at:temp, withIntermediateDirectories:false)
        temporary = temp
        let app = temp.appendingPathComponent("application")
        try fm.copyItem(at:assets.appendingPathComponent("application"), to:app)
        try fm.createDirectory(at:app.appendingPathComponent("p0-evidence/target"), withIntermediateDirectories:true)
        let home = data.appendingPathComponent("home")
        let env = ["HOME":home.path, "TMPDIR":temp.path, "LANG":"en_US.UTF-8",
                   "PYTHONDONTWRITEBYTECODE":"1","PYTHONNOUSERSITE":"1",
                   "PATH":assets.appendingPathComponent("python/bin").path]
        let local = assets.appendingPathComponent("runtime/bin/java")
        child.executableURL = local
        child.environment = env
        child.currentDirectoryURL = app
        child.standardInput = input
        child.standardOutput = output
        child.standardError = FileHandle.standardError
        child.arguments = ["-Djava.awt.headless=true","-Xmx760m","-Xss8m","-Dcommunity.session=true","-Duser.home="+home.path,
                           "-Djava.io.tmpdir="+temp.path,"-cp",assets.path+"/classes:"+assets.path+"/kit.jar:"+app.path+"/toolchain/lib/*",
                           "org.finos.cdm.author.ui.CommunityDesktop",assets.path+"/web"]
        try child.run()
        let line = String(decoding:output.fileHandleForReading.availableData,as:UTF8.self).trimmingCharacters(in:.whitespacesAndNewlines)
        guard line.hasPrefix("READY "), let address = URL(string:String(line.dropFirst(6))), address.host == "127.0.0.1",
              address.scheme == "http", address.port != nil else {
            throw StartError("Friel could not open this library. Check whether another copy is already running.")
        }
        self.url = address
    }
    func finish() {
        try? input.fileHandleForWriting.close()
        if child.isRunning { child.waitUntilExit() }
        if let temp = temporary {
            // The local compiler makes its cache read-only. Only unlock directories
            // in this session, after the service has stopped. Never touch the library.
            let cache=temp.appendingPathComponent("application/p0-evidence/target/native-function-cache")
            if kind(cache) == .typeDirectory,
               let files=fm.enumerator(at:cache,includingPropertiesForKeys:nil) {
                for case let dir as URL in files where kind(dir) == .typeDirectory {
                    try? fm.setAttributes([.posixPermissions:0o700],ofItemAtPath:dir.path)
                }
            }
            do { try fm.removeItem(at:temp) }
            catch { FileHandle.standardError.write(Data("Temporary compiler files remain in this session.\n".utf8)) }
            temporary=nil
        }
    }
    deinit { finish() }
}

import WebKit
@MainActor private final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let session:Session
    var window:NSWindow!
    var web:WKWebView!
    init(_ session:Session){ self.session=session }
    @objc func reopen(){
        window.deminiaturize(nil)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
    }
    func applicationDidFinishLaunching(_ note:Notification){
        let main=NSMenu()
        func menu(_ name:String)->NSMenu {
            let m=NSMenu(title:name)
            main.setSubmenu(m,for:main.addItem(withTitle:name,action:nil,keyEquivalent:""))
            return m
        }
        let app=menu("Friel Community")
        app.addItem(withTitle:"Hide Friel Community",action:#selector(NSApplication.hide(_:)),keyEquivalent:"h")
        app.addItem(withTitle:"Quit Friel Community",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let edit=menu("Edit")
        for (title,key,action) in [("Undo","z","undo:"),("Redo","Z","redo:"),("Cut","x","cut:"),("Copy","c","copy:"),("Paste","v","paste:"),("Select All","a","selectAll:")] {
            edit.addItem(withTitle:title,action:NSSelectorFromString(action),keyEquivalent:key)
        }
        let w=menu("Window")
        w.addItem(withTitle:"Show Friel Community",action:#selector(reopen),keyEquivalent:"o").target=self
        w.addItem(withTitle:"Minimise",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        w.addItem(withTitle:"Close",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        NSApp.mainMenu=main
        let c=WKWebViewConfiguration()
        c.websiteDataStore = .nonPersistent()
        web=WKWebView(frame:.zero,configuration:c)
        web.navigationDelegate=self
        web.uiDelegate=self
        let size=NSScreen.main?.visibleFrame.size ?? NSSize(width:1280,height:800)
        window=NSWindow(contentRect:NSMakeRect(0,0,min(1400,size.width*0.94),min(900,size.height*0.9)),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        window.title="Friel Community"
        window.isReleasedWhenClosed=false
        window.contentMinSize=NSSize(width:640,height:440)
        window.contentView=web
        window.center()
        window.setFrameAutosaveName("Friel Community")
        session.child.terminationHandler={ _ in DispatchQueue.main.async { NSApp.terminate(nil) } }
        web.load(URLRequest(url:session.url!))
        reopen()
    }
    func webView(_ v:WKWebView,decidePolicyFor a:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        guard let u=a.request.url,let base=session.url else {decisionHandler(.cancel);return}
        let local=u.scheme==base.scheme && u.host==base.host && u.port==base.port
        let blob=u.absoluteString.hasPrefix("blob:http://127.0.0.1:"+String(base.port!)+"/")
        if a.shouldPerformDownload && (local || blob) { decisionHandler(.download);return }
        if local && a.targetFrame==nil {decisionHandler(.cancel);v.load(a.request);return}
        decisionHandler(local || u.absoluteString=="about:blank" ? .allow : .cancel)
    }
    func webView(_ v:WKWebView,navigationAction:WKNavigationAction,didBecome download:WKDownload){download.delegate=self}
    func download(_ d:WKDownload,decideDestinationUsing response:URLResponse,suggestedFilename:String,completionHandler:@escaping(URL?)->Void){
        let p=NSSavePanel()
        p.nameFieldStringValue=(suggestedFilename as NSString).lastPathComponent
        p.beginSheetModal(for:window){r in completionHandler(r == .OK ? p.url:nil)}
    }
    func webView(_ v:WKWebView,runOpenPanelWith p:WKOpenPanelParameters,initiatedByFrame:WKFrameInfo,completionHandler:@escaping([URL]?)->Void){
        let panel=NSOpenPanel()
        panel.allowsMultipleSelection=p.allowsMultipleSelection
        panel.beginSheetModal(for:window){r in completionHandler(r == .OK ? panel.urls:nil)}
    }
    func dialog(_ s:String,_ cancel:Bool)->NSAlert{
        let a=NSAlert();a.messageText=s;a.addButton(withTitle:"OK")
        if cancel {a.addButton(withTitle:"Cancel")}
        return a
    }
    func webView(_ v:WKWebView,runJavaScriptAlertPanelWithMessage s:String,initiatedByFrame:WKFrameInfo,completionHandler:@escaping()->Void){
        dialog(s,false).beginSheetModal(for:window){_ in completionHandler()}
    }
    func webView(_ v:WKWebView,runJavaScriptConfirmPanelWithMessage s:String,initiatedByFrame:WKFrameInfo,completionHandler:@escaping(Bool)->Void){
        dialog(s,true).beginSheetModal(for:window){r in completionHandler(r == .alertFirstButtonReturn)}
    }
    func webView(_ v:WKWebView,runJavaScriptTextInputPanelWithPrompt s:String,defaultText:String?,initiatedByFrame:WKFrameInfo,completionHandler:@escaping(String?)->Void){
        let a=dialog(s,true),t=NSTextField(frame:NSMakeRect(0,0,330,26))
        t.stringValue=defaultText ?? "";a.accessoryView=t;a.window.initialFirstResponder=t
        a.beginSheetModal(for:window){r in completionHandler(r == .alertFirstButtonReturn ? t.stringValue:nil)}
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool { reopen();return true }
    func applicationWillTerminate(_ note:Notification) { session.child.terminationHandler=nil;session.finish() }
}
umask(0o077)
private let check = CommandLine.arguments.dropFirst().first == "--check"
private let session = Session()
do {
    try session.start()
    if check {
        print("READY "+session.url!.absoluteString)
        fflush(stdout)
        _=readLine()
        session.finish()
    } else {
        let app=NSApplication.shared, delegate=MainActor.assumeIsolated { Desktop(session) }
        app.setActivationPolicy(.regular)
        app.delegate=delegate
        withExtendedLifetime(delegate){ app.run() }
    }
} catch {
    session.finish()
    if check { FileHandle.standardError.write(Data((error.localizedDescription+"\n").utf8)) }
    else {
        let app=NSApplication.shared
        app.setActivationPolicy(.regular)
        let alert=NSAlert()
        alert.messageText="Friel Community could not start"
        alert.informativeText=error.localizedDescription
        alert.runModal()
    }
    exit(1)
}
