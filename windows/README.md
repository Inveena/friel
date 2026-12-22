# Friel Community for Windows

[Download Windows public beta 2](https://github.com/Inveena/friel/releases/tag/v0.5.4-windows-beta.2) · [First calculation](../QUICKSTART.md) · [Code signing policy](../README.md#code-signing-policy)

## Upgrading to Build 20

Quit Beta 1 and back up your test library before opening Beta 2. The two installations use separate folders and shortcuts but share the library. Run only one at a time. Avoid opening the updated library with Beta 1 because it does not recognise Trash.

## Install and open

Use a standard **Windows 11 x64** account on an Intel or AMD computer. Check **Settings → System → About**. This unsigned beta is for fictional examples. Stop if Windows or your organisation displays a security warning. Keep your security settings enabled.

1. Check that the [Microsoft Visual C++ v14 x64 runtime](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist) is installed. If the installer reports it missing, obtain it from Microsoft or ask your IT team. You do not need a separate installation of Visual Studio, Docker, Java or Python.
2. On the release page, open **Assets** and download the file ending in `.exe`. The ZIP files contain source code and notices. If you previously used an engineering build, use a separate account to avoid sharing its test library.
3. Run the installer and read the [Microsoft component terms](Microsoft%20terms.txt). Select **I Agree** only if you accept them. Cancelling exits without installing the app.
4. Choose **Friel Community Beta 2** in Start. Leave the small Friel window open while using the browser. After installation you can work offline.
5. [Calculate a service fee](../QUICKSTART.md) or [test a collateral threshold](../guide/README.md). Quit from the small window and reopen the app to check your saved work.

If you get stuck, send the warning text, Windows version and the last step you completed to hello@inveena.com. Omit names, local paths, launch addresses and real contracts. [Report security concerns privately](../SECURITY.md).

## Manage your library

Under Contracts or Functions, select **•••** beside Open to rename, duplicate or move an item to Trash. Duplicates need their own approval. In Trash, choose Restore or use **••• → Delete permanently** and confirm. Friel blocks permanent deletion when other records depend on the item.

## Your files

Quit Friel before backing up your test library. Enter `%LOCALAPPDATA%\Friel Community Engineering 08` in File Explorer to find it. Keep it private. The installer refuses to overwrite an existing beta folder.

To uninstall, quit Friel, remove the **Friel Community Beta 2** shortcut from the Start menu folder (open `shell:programs`) and delete only `%LOCALAPPDATA%\Friel-Build20-Beta2`. Your library remains on the PC.

## Developer build

The [Windows workflow](../.github/workflows/windows.yml) records the pinned x64 JDK, CPython embeddable ZIP and browser driver. Follow its dependency download and digest checks on a disposable Windows build host. Use a short local path. With JDK 21 x64, a build Python interpreter and the 39 locked libraries in `C:\jars`, run from the repository root in PowerShell. Set the ZIP path to your verified copy.

~~~powershell
python -B windows/build.py --offline-cache C:\jars --python-zip C:\inputs\python.zip --sha256 4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3 --out "C:\trial\Friel Community"
~~~

The application directory includes its own Python and Java runtimes. The assembler checks the launcher twice. The inventory detects changes but cannot authenticate the publisher. For the beta installer recipe see the companion source archive on the [release page](https://github.com/Inveena/friel/releases/tag/v0.5.4-windows-beta.2).

## Isolation and verification

New Windows workspaces use a protected directory for the current user and Windows SYSTEM. Before each launch, check the owner, permissions and links on the full tree. Existing folders with inherited root permissions, extra principals or linked files are refused. Keep them intact. There is no automatic migration. Use a fresh synthetic profile when testing changes.

Start from the desktop. A short-lived, one-use fragment is exchanged for an independent session key held in the browser tab. The service does not issue Windows session cookies. Opening the local URL directly or reusing a launch link cannot authorise API access. Never share launch links. A compromised browser, extension or process already acting as the same user remains outside this boundary.

The standard AppContainer worker can still read unrelated resources deliberately shared with all app packages. The test for this is a positive control. It must also demonstrate denial for the new protected library beneath that same shared parent.

The read-only workflow checks the published installer separately from newly compiled source. It exercises fresh packages on Windows Server x64 and Windows 11 Arm with x64 emulation, including both Rune profiles, browser tests, stale approvals and privacy checks. A clean native Windows 11 x64 machine and a managed PC still need human testing. See the [release checklist](../RELEASE.md).
