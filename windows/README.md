# Friel Community for Windows

[Windows 1.0.0 preview (unsigned)](https://github.com/Inveena/friel/releases/tag/v1.0.0-windows-preview.1) · [SHA-256 checksums](https://github.com/Inveena/friel/releases/download/v1.0.0-windows-preview.1/SHA256SUMS.txt) · [Code signing policy](../README.md#code-signing-policy)

## Before you start

**Unsigned preview for fictional data only.** Installation and functional checks ran on [Windows Server 2025 x64](https://github.com/Inveena/friel/actions/runs/52079929565). Native Windows 11 x64 desktop use, managed PCs, upgrades and rollback remain unverified. SmartScreen may warn or block the installer. Stop if you see a security warning or your organisation blocks installation. Leave Windows protections enabled.

Quit any earlier Friel version and back up your test library before opening this preview. Use a separate standard account for an isolated evaluation. Versions can share the library, so run only one at a time. Keep the original backup separate for use with the [previous unsigned beta](https://github.com/Inveena/friel/releases/tag/v0.5.4-windows-beta.2).

## Install and open

Check **Settings → System → About** for an Intel or AMD x64 processor. Use a standard user account.

1. Check that the [Microsoft Visual C++ v14 x64 runtime](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist) is installed. If the installer reports it missing, obtain it from Microsoft or ask your IT team. You do not need a separate installation of Visual Studio, Docker, Java or Python.
2. Download [`Friel-Community-1.0.0-Windows-x64.exe`](https://github.com/Inveena/friel/releases/download/v1.0.0-windows-preview.1/Friel-Community-1.0.0-Windows-x64.exe). In PowerShell, run `Get-FileHash -Algorithm SHA256 .\Friel-Community-1.0.0-Windows-x64.exe` in the download folder. Compare the result with the published checksum. Stop if it differs. A matching checksum verifies file integrity. It cannot authenticate the publisher.
3. Run the installer and read the [Microsoft component terms](Microsoft%20terms.txt). Select **I Agree** only if you accept them. Cancelling exits without installing the app.
4. Choose **Friel Community 1.0** in Start. Leave the small Friel window open while using the browser. After installation you can work offline.
5. [Calculate a service fee](../QUICKSTART.md) or [test a collateral threshold](../guide/README.md). Quit from the small window and reopen the app to check your saved work.

If you get stuck, send the warning text, Windows version and the last step you completed to hello@inveena.com. Omit names, local paths, launch addresses and real contracts. [Report security concerns privately](../SECURITY.md).

## Manage your library

Under Contracts or Functions, select **•••** beside Open to rename, duplicate or move an item to Trash. Duplicates need their own approval. In Trash, choose Restore or use **••• → Delete permanently** and confirm. Friel blocks permanent deletion when other records depend on the item.

## Your files

Quit Friel before backing up your test library. Enter `%LOCALAPPDATA%\Friel Community Engineering 08` in File Explorer to find it. Keep it private. The installer refuses to overwrite an existing application folder.

To uninstall, quit Friel, remove the **Friel Community 1.0** shortcut from the Start menu folder (open `shell:programs`) and delete only `%LOCALAPPDATA%\Friel-Community-1.0.0`. Your library remains on the PC.

## Developer build

The [matching source and notices](https://github.com/Inveena/friel/releases/download/v1.0.0-windows-preview.1/Friel-Community-1.0.0-Windows-x64-sources-notices.zip) include the frozen [Community application](https://github.com/Inveena/friel/tree/e0ed75df3a9bb728de9aa080ef034cbc077f2b2d), Windows host inputs and packaging recipe. The [candidate workflow](https://github.com/Inveena/friel/blob/8bdd2f428ab2f876aa32227312497ef48e4db64f/.github/workflows/windows-candidate.yml) records the staging, dependency checks, consent and installation tests. A rebuild can produce different installer bytes.

## Isolation and verification

New Windows workspaces use a protected directory for the current user and Windows SYSTEM. Before each launch, check the owner, permissions and links on the full tree. Existing folders with inherited root permissions, extra principals or linked files are refused. Keep them intact. There is no automatic migration. Use a fresh synthetic profile when testing changes.

Start from the desktop. A short-lived, one-use fragment is exchanged for an independent session key held in the browser tab. The service does not issue Windows session cookies. Opening the local URL directly or reusing a launch link cannot authorise API access. Never share launch links. A compromised browser, extension or process already acting as the same user remains outside this boundary.

The standard AppContainer worker can still read unrelated resources deliberately shared with all app packages. The test for this is a positive control. It must also demonstrate denial for the new protected library beneath that same shared parent.

The separate repository workflow checks the historical beta installer and builds source on Windows Server x64 and Windows 11 Arm with x64 emulation. Neither establishes native Windows 11 x64 desktop compatibility for this preview.
