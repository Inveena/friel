# Third-party materials

The repository licence covers original project code. Keep the following attributions and upstream terms with the material they cover.

| Material | Where it appears | Source and terms |
| --- | --- | --- |
| Geist variable font, Latin and Latin Extended | Embedded in the three desktop HTML pages for the workspace, functions and code view | [Fontsource Geist 5.3.1](https://registry.npmjs.org/@fontsource-variable/geist/-/geist-5.3.1.tgz) · [SIL Open Font License 1.1](LICENSES/Geist-OFL.txt) |
| Interface icons | Inline drawings in the desktop interface | Credited conservatively under the [Lucide and Feather notices](LICENSES/Lucide.txt) from [Lucide](https://lucide.dev/license). Some artwork is specific to this project. |
| 178 currency identifiers | [ContractTestSchema.java](studio/java/org/finos/cdm/author/workspace/ContractTestSchema.java) | FINOS Common Domain Model Working Group, [Common Domain Model 7.14.0, ISOCurrencyCodeEnum](https://github.com/finos/common-domain-model/blob/7.14.0/rosetta-source/src/main/rosetta/base-staticdata-asset-common-enum.rosetta) · [Community Specification License 1.0](LICENSES/CDM-Community-Specification-1.0.md) · [upstream notice](https://github.com/finos/common-domain-model/blob/7.14.0/NOTICE.md) |

Only the currency identifiers and their order are retained. Descriptions, the catalogue and CDM Java distribution are excluded. These fixed choices are for compatibility. Check the appropriate currency and applicable conventions for your use.

The Friel name and logo identify the project. No right to present a fork as an official release is granted. Refer to section 6 of [the Apache licence](LICENSE). No endorsement by FINOS or the other projects is implied.

## Dependencies acquired at build time

The [inventory](function-kit/DEPENDENCIES.csv) records the Maven coordinates, SHA-256, upstream licence evidence and original download URL for all 39 libraries. The [lock](function-kit/dependencies.lock.json) controls the build. These files identify dependencies, without including their binaries or source. Metadata describes upstream declarations. It does not establish every obligation for a binary release.

The Mac builder uses local JDK tools and a Python framework. It creates a reduced Java runtime and a relocated Python interpreter. A built app contains these components and the downloaded libraries. Before distributing any binaries, review the precise runtime distributions, modifications, source availability and notices, including the scope of the ANTLR 3.2 source headers. The [Mac beta](https://github.com/Inveena/friel/releases/tag/v0.5.4-macos-beta.1) includes a separate source and notices archive with the runtime sources, build recipes and library notices. The [Windows beta](https://github.com/Inveena/friel/releases/tag/v0.5.4-windows-beta.2) provides its own companion archive.
