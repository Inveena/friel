# Friel Community

**Build and test contract rules without writing code.** Record the facts, describe how the contract treats them and follow a test case through each decision. When you are satisfied with the results, you can approve and export the generated Rune code.

[Try the five-minute walkthrough](guide/README.md) · [Build your first calculation](QUICKSTART.md) · [Give feedback](#give-feedback)

## Get Friel Community

| Platform | How to start |
| --- | --- |
| **Windows · Intel or AMD x64** | [Windows 1.0.0 preview (unsigned)](https://github.com/Inveena/friel/releases/tag/v1.0.0-windows-preview.1) · [Installation and removal](windows/README.md) |
| **Mac · Apple silicon · macOS 27.2 deployment target** | [Download Mac 1.0.0](https://github.com/Inveena/friel/releases/tag/v1.0.0) · [Installation and removal](https://github.com/Inveena/friel/blob/v1.0.0/MAC.md) |
| **Any browser** | [See the worked example](guide/README.md) without installing anything. |

> **Use fictional data only.** Mac 1.0.0 is signed and notarised. It was tested on macOS 27.3.1. Native use on 27.2 remains unverified. The Windows preview is unsigned and was tested on Windows Server 2025 x64. Native Windows 11 x64 desktop use remains unverified. Stop if you see a security warning and keep your protections enabled. Read the [code signing policy](#code-signing-policy).

## When does a shortfall trigger a payment?

Suppose a contract requires the full shortfall to be paid once it reaches USD 100. A dispute suspends payment. With USD 150 already posted, what happens if exposure changes by one cent?

| Exposure | In dispute? | Payment | Why |
| ---: | :---: | ---: | --- |
| USD 249.99 | No | USD 0 | The shortfall is below the threshold. |
| USD 250 | No | USD 100 | The entire shortfall becomes payable. |
| USD 250 | Yes | USD 0 | The dispute takes priority. |

1. **Observe** records exposure, the amount posted and whether there is a dispute.
2. **Determine** calculates the shortfall. A second step applies the dispute and threshold rules.
3. **Test** the three cases above. Predict the payment, then compare it with the result. Recording an expected result in Friel is optional.

![Function Builder showing the dispute exception and the USD 100 threshold](guide/Call.png)

<details>
<summary>See how the shortfall is calculated and the payment is checked</summary>

![Shortfall calculation with a zero floor](guide/Shortfall.png)

![Test of the USD 100 payment at the threshold](guide/call-Boundary.png)

</details>

[Follow the example step by step](guide/README.md)

## What verification means

Friel independently compiles and runs the generated Rune code with your test inputs. A successful comparison shows that the two calculations agree on those cases. You still need to check the rule against the agreement and decide which other cases matter.

You can view Rune and download an unapproved draft of any valid saved contract without running a test.

To download an approved package, run at least one successful whole-contract test that the generated Rune reproduces for this saved version. Resolve any outstanding failures or mismatches, then select **Approve for export**. Download the approved package separately.

## Privacy and offline use

Your work stays on your computer. On Mac, Friel opens in its own window. On Windows, it opens in your browser. Both work offline once installed. You do not need an AI account or API key. Quit the desktop app when finished. Closing the window or browser tab alone leaves the service running. [Read the security guidance](SECURITY.md).

## Give feedback

[Report a problem](https://github.com/Inveena/friel/issues/new?template=bug.md) with a short fictional example, the expected result and what happened. GitHub issues are public. For a blocked installation, tell us your operating system version and the warning text. Omit names, private paths and launch links. [Report security concerns privately](SECURITY.md).

## For developers

[Windows build and tests](windows/README.md#developer-build) · [Function Kit](function-kit/README.md) · [Contributing](CONTRIBUTING.md) · [Release checks](RELEASE.md) · [Automated checks](https://github.com/Inveena/friel/actions/workflows/windows.yml)

## Build from a fresh checkout

To build the Mac app from source, use a new writable folder and the following tools on your PATH.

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

Open your locally built app in Finder and follow the [first exercise](QUICKSTART.md). The app opens a dedicated Mac window connected to a local service. Leave macOS protections enabled. A locally signed build is for testing on the build machine. Keep the entire `dist` directory private.

## Licence

The original Friel Community code is offered under the [Apache License 2.0](LICENSE). Read [NOTICE](NOTICE) and [third-party terms](THIRD_PARTY.md) for the exceptions, including font, icon, currency and branding information. This repository contains no Java dependency binaries or bundled runtimes.

## Code signing policy

Mac 1.0.0 is signed by Inveena Limited and notarised by Apple.

The Windows 1.0.0 preview is **unsigned**. We are seeking free signing for future builds. The following attribution applies only to future releases explicitly identified as signed through the programme.

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org/).

[Inveena](https://github.com/Inveena) repository maintainers author and review changes. Inveena organisation owners approve signing requests. External contributions require review. Project members must use multi-factor authentication.

**Privacy.** Friel Community runs locally. It uses a local browser connection and does not send contract data or telemetry to Inveena. Downloads, external links and Windows security checks may use the network. Keep launch links, saved work and exports private. Use fictional data only.
