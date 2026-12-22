# Windows engineering preview

Keep this internal until the Windows verification and distribution reviews pass. No installation or public download is provided. Use only fictional contracts in a disposable standard account.

## Host rehearsal

With JDK 21 x64 and Python 3.12 on the build machine, use a short local source path and an offline cache of the exact 39 dependencies. Run from the repository root.

    python -B windows/build.py --offline-cache C:\jars --rehearse

This exercises the desktop service on loopback, rejects an unexpected package file, then reopens a fresh disposable workspace. On Windows it also requests full Rune execution and approval checks on profiles 7 and 9 before opening the service. On other hosts it tests authoring and recovery only. The packaged Windows EXE requires a separate test. The optional manual public-repository workflow fetches the pinned libraries first. It publishes no artifacts. Do not enable or dispatch without approval.

## Build the private app image

Supply a reviewed Windows x64 CPython 3.12 embeddable ZIP and its independently validated SHA-256 digest. Use a matching Windows x64 JDK 21 with jpackage. Do not derive the expected hash from the download itself.

    python -B windows/build.py --offline-cache C:\jars --python-zip C:\inputs\python.zip --sha256 APPROVED_DIGEST --out C:\trial\Friel

The assembler checks the launcher twice using disposable data. The unsigned package contains the Java runtime, Python and local verifier sources. A local inventory detects corruption and does not authenticate the publisher. The experimental library lives in %LOCALAPPDATA%\Friel Community Engineering 08. Preserve its library subfolder before deleting test data. Never use real contracts.

## Release gate

Verify the runtime licences, Windows isolation, lock and junction handling, abrupt termination, scratch cleanup and cache separation. Test clean offline Windows 11 x64 with no developer prerequisites and a separate managed machine. Exercise both profiles and the complete synthetic pilot, including exact Rune execution, branch traces, mismatches, interrupted jobs, stale approvals and export bytes. Require signed packaging, install, uninstall, backup and recovery checks before release. No preview may substitute for independent verification.
