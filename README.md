# Friel Community

Build contract rules by hand, test them against examples and export verified Rune code. Friel runs locally on your computer. You can record an observation, use it in a calculation and follow the result through later steps.

**0.5.4 · Windows public beta · Mac source preview · Published by Inveena**

[Download for Windows 11 x64 and read installation instructions](https://github.com/Inveena/friel/releases/tag/v0.5.4-windows-beta.1)

The Windows installer is unsigned. Stop if you see a security warning. [Code signing policy](#code-signing-policy)

The Mac preview is available as source. Use fictional data only. No AI account, API key or private repository is required.

[Five-minute walkthrough](guide/README.md) · [First calculation](QUICKSTART.md) · [Build locally](#build-from-a-fresh-checkout) · [Report a security concern](SECURITY.md)

## When does a shortfall trigger a payment?

A fictional agreement requires the full shortfall once it reaches USD 100. Disputes suspend payment. In Function Builder, each branch shows what the parties would pay.

![Function Builder showing the dispute exception and the USD 100 threshold](guide/Call.png)

[Follow the calculation](guide/README.md) and see why one cent can change the payment by USD 100.

## Build from a fresh checkout

Use a new writable folder and the following tools on your PATH.

| Requirement | Configuration used for this preview |
| --- | --- |
| Apple silicon Mac | macOS 27.2 with Apple command line tools, Swift 6.4.4 and codesign |
| Java | Homebrew OpenJDK 21.0.12.1 with javac, jar and jlink |
| Python | Homebrew Python 3.12.14 framework build, available as python3 |
| Checks | Node.js 20 and the system curl |

The compiler version matters. A different compiler can produce different bytes. The build checks the exact Function Kit library digest and stops on a mismatch. Use the tested toolchain and investigate the difference before changing any pins. Other platforms and Python framework layouts have not been qualified.

From the root of the repository, run the following command once with an internet connection.

~~~sh
python3 -B function-kit/build.py
~~~

This fetches [39 pinned Java libraries](function-kit/dependencies.lock.json) directly from Maven Central into `function-kit/build/lib`, checks each SHA-256 and builds the Function Kit. All remaining steps can run offline. Use a fresh output path for each app build.

~~~sh
python3 -B check.py --offline-cache function-kit/build/lib --native
node tests/conditional-rules.cjs
python3 -B desktop/build.py --offline-cache function-kit/build/lib --out 'dist/Friel Community.app'
~~~

The checks use disposable data. They exercise both supported test profiles, save and reopen two connected steps, compare native calculations with compiled Rune and retrieve a simulated approved export. Three units should cost 24 and zero units should cost zero. The JavaScript test checks generated rules against another evaluator. It does not run Rune.

Open your locally built app in Finder and follow the [first exercise](QUICKSTART.md). The app opens your default browser on a local loopback address. Leave macOS protections enabled. A locally signed build is for testing on the build machine. Keep the entire `dist` directory private.

## What verification means

Friel runs the rule and independently compiles and runs the generated Rune. Check the verification status before relying on a displayed result. Matching executions show agreement on the cases tested. They cannot tell you whether you chose the right contractual interpretation or covered all relevant facts. Verify those separately against independent expectations.

## Project guide

- [Function Kit](function-kit/README.md) includes a command-line interface, Java API and a smaller single-function editor.
- [Contributing and testing](CONTRIBUTING.md) explains how to reproduce an issue with fictional data.
- [Security](SECURITY.md) covers private reporting and local data handling.
- [Release checks](RELEASE.md) distinguish source releases from distributing a built application.

## Licence

The original Friel Community code is offered under the [Apache License 2.0](LICENSE). Read [NOTICE](NOTICE) and [third-party terms](THIRD_PARTY.md) for the exceptions, including font, icon, currency and branding information. This repository contains no Java dependency binaries or bundled runtimes.

## Code signing policy

This Windows beta is **unsigned**. We are seeking free signing for future builds. The following attribution applies only to future releases explicitly identified as signed through the programme.

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org/).

[Inveena](https://github.com/Inveena) repository maintainers author and review changes. Inveena organisation owners approve signing requests. External contributions require review. Project members must use multi-factor authentication.

**Privacy.** Friel Community runs locally. It uses a local browser connection and does not send contract data or telemetry to Inveena. Downloads, external links and Windows security checks may use the network. Keep launch links, saved work and exports private. Use fictional data only.
