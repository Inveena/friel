# Friel Community

**Friel Community 1.0.0 for Apple silicon (Build 37)** is signed by Inveena Limited and notarised by Apple. The minimum deployment target is macOS 27.2. Testing took place on macOS 27.3.1. Native use on 27.2 remains unverified.

[Download the Mac ZIP](https://github.com/Inveena/friel/releases/download/v1.0.0/Friel-Community-1.0.0-macOS-arm64.zip) · [Installation, backup and recovery](https://github.com/Inveena/friel/blob/v1.0.0/MAC.md) · [SHA-256 checksums](https://github.com/Inveena/friel/releases/download/v1.0.0/SHA256SUMS.txt) · [Matching source and notices](https://github.com/Inveena/friel/releases/download/v1.0.0/Friel-Community-1.0.0-macOS-arm64-sources-notices.zip)

Mac ZIP SHA-256 `6bb9ef9b1bfce477eb012cb55fb7680a3456688dc73b7f56439e89f9158611dd`

## Author and review a rule

- Define a fixed value in the sidebar and select or drag it into a position, or enter it directly in the rule. Only values placed in a saved rule persist. They do not become test inputs.
- Choose Yes or No as Boolean decision results. The result card shows progress while a test runs.
- Open the same review from **Tests** or **Generate code**. Use **View Rune** to inspect a draft. Generated Rune uses short type names where unambiguous.
- Check the inputs, actual result and untested alternatives. Marking or flagging a result is optional. **Approve for export** applies to the current version. Downloading the approved package is a separate action.

A valid saved contract can be downloaded as an unapproved draft at any time. Approval requires one successful whole-contract test reproduced by the generated Rune for this version. Expected results are optional. Resolve outstanding failures and mismatches before approving. You decide whether to test further outcomes.

Use fictional examples only. Verification covers the cases run. It does not establish legal correctness or completeness. This standalone edition uses its own generated types.

## Existing installations

Keep your previous installation and an offline backup of its library. Open this app in a separate writable folder. Leave macOS security protections enabled. This release supersedes [Mac beta 1](https://github.com/Inveena/friel/releases/tag/v0.5.4-macos-beta.1). Windows 1.0 has not been qualified and is not included. The separate [unsigned Windows beta 2](https://github.com/Inveena/friel/releases/tag/v0.5.4-windows-beta.2) remains available.

## Source and build

This tag is the Mac Build 37 source snapshot. The companion ZIP also contains dependency sources and notices. The 245 files in SOURCE.sha256 are unchanged from the build inputs. The developer preview wording in NOTICE and THIRD_PARTY.md refers to the earlier source distribution. The packaged version is 1.0.0 (37). See LICENSE, LICENSES, NOTICE and THIRD_PARTY.md for terms.

Use Apple silicon, Apple command line tools with Swift and codesign, Homebrew OpenJDK 21.0.12.1 (javac, jar and jlink) and Homebrew Python 3.12.14 (framework). From the source root, verify the manifest and build in a fresh directory with the pinned libraries from Maven Central.

```sh
shasum -a 256 -c SOURCE.sha256
python3 -B function-kit/build.py
python3 -B desktop/build.py --offline-cache function-kit/build/lib --out 'dist/Friel Community.app'
```

The local build has a local signature. Publisher signing, hardened runtime, timestamps, inventory updates, notarisation and stapling are separate steps.
