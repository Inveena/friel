# Release checklist

## Current public builds

- [Windows 11 x64 beta 1](https://github.com/Inveena/friel/releases/tag/v0.5.4-windows-beta.1) is an unsigned evaluation release. The tag identifies the [original application source](https://github.com/Inveena/friel/tree/6c2e43625d98cc85d487897a926d280c274bf7d8). The companion ZIP adds the installer recipe, dependency sources and notices. Keep the tag and published files unchanged.
- [Mac public beta 1](https://github.com/Inveena/friel/releases/tag/v0.5.4-macos-beta.1) is build 20 for Apple silicon on macOS 27.2 or later. Use the release’s matching source and notices ZIP for this build. It combines the [original Mac source](https://github.com/Inveena/friel/tree/6aa5090ad83cd00822a4a0b0dc9e9742b4071361) with the dedicated Mac window and Build 20 library changes. The repository also includes subsequent Windows changes.

## Before merging

1. Use a reviewed pull request. Exclude credentials, personal paths, private libraries, real documents, test exports and build products. Check third-party rights and preserve notices.
2. Require the [Windows checks](.github/workflows/windows.yml) on the proposed revision. The worker tests cover file and network restrictions, cross-job access and cleanup. Both packaged jobs exercise the browser and independently compile and execute Rune. The separate installer job verifies the current public beta, including opt-in consent, file hashes, shortcut and launch.
3. On Mac, follow the [clean build instructions](README.md#build-from-a-fresh-checkout) and test both profiles. Use only fictional examples. Check input changes, branches, absent and zero results, precision, mismatches and stale approvals. Verify the exact bytes exported after approval. Never count a preview as a verified result.
4. Review the results on main after merging. Repository checks must not sign, publish or upload application data. Keep signing credentials separate.

## Before a new download

1. Record the exact revision, version, approved platforms and digests. Build in a fresh environment from pinned public sources. Check dependencies, source availability, branding, licences, consent and the private reporting route.
2. Test the candidate on clean and managed computers using normal protections. Include offline use, installation, restart, backup and restore, interrupted work, uninstall and upgrades. Keep the old version and library separate. Preserve evidence of failures.
3. For Windows, test cancellation, missing prerequisites, privacy boundaries and the full rule journey on native Windows 11 x64. Verify any signature and timestamp. The unsigned beta exception applies only to the existing release. For Mac, verify Developer ID, hardened runtime, notarisation, the attached ticket and Gatekeeper on the freshly unpacked download.
4. Obtain approval for the exact package. Use a new version and tag. Publish the source, notices and checksums alongside it. Verify each public download anonymously, then update the homepage, support instructions, installer URL, digest and expected inventory for future runs. Keep the previous release available for recovery.
