# Friel Function Kit 1.0.0

The Function Kit builds and runs a single typed function. It includes a Java library, command-line interface, local editor, synthetic examples and independent Rune compilation checks. For the full desktop app, see the [repository build guide](../README.md).

## Start

Use a Unix-like host with the pinned JDK 21.0.12.1, Python 3.12 and curl. The language runtime is FINOS Rune 10.10.0. The build uses the JDK tools on PATH. The build downloads 39 pinned Java dependencies. Running the kit requires a JDK. The build uses no Maven settings or repository cache.

From the source distribution, install the dependencies from Maven Central and build the library.

```sh
python3 -B build.py
```

After building, open the local editor.

```sh
python3 -B editor/launch.py
```

Read [the editor guide](editor/README.md) for the exact editable subset. Each launch creates its own local loopback session. No network connection is required after installation. The editor can save a portable JSON definition and export the corresponding Rune. Review labels, literals and formulas for confidential text before sharing any file.

## Library and CLI

[The v1 API](API.md) includes data types, request and response formats, diagnostics and verification semantics. [The example](examples/two-fees.json) uses whole units, a signed tariff, a named condition, a local calculation and an ordered decision. The supplied [inputs](examples/inputs.json) produce 24.

```sh
printf '{}\n' | bin/function-kit describeCapabilities
python3 -B - <<'PY' | bin/function-kit runFunction
import json
from pathlib import Path
def load(file):
    return json.loads((Path("examples") / file).read_text())
print(json.dumps(dict(definition=load("two-fees.json"), inputs=load("inputs.json"))))
PY
```

## Rebuild and check a source distribution

```sh
python3 -B build.py --offline
python3 -B tests/acceptance.py
python3 -B tests/boundary.py
python3 -B editor/smoke.py
```

The library checksum must match `integrity.py`. The API tests invoke a separate Java caller and compile each verification case twice in fresh JVMs. No container runtime is needed. The boundary tests deliberately simulate an unexpected file, a forbidden dependency, a changed JAR and a hidden marker inside a nested archive. They use temporary copies.

The source file list in `source-inventory.json` pins the reviewed inputs. Do not refresh digests automatically to resolve a build failure. Review each intended change, update only its inventory entry and verify the output independently. The package script is a local development utility. Its archives omit the top-level project notices and are outside the source release.

## Dependencies

[The lock file](dependencies.lock.json) records exact Maven Central paths and SHA-256 values. [The inventory](DEPENDENCIES.csv) reports upstream licence evidence. See [third-party terms](../THIRD_PARTY.md) before distributing builds.

The optional development browser test uses Node.js and Playwright. Generated code executes in a bounded local Java process. This single-user tool does not provide an operating-system sandbox for hostile code.
