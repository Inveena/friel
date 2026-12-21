"""Run release failure checks on temporary copies only."""
from pathlib import Path
from io import BytesIO
import shutil
import sys
import tempfile
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
from package import check_sources, inspect_data, MARKERS, INVENTORY, LIBRARY
from integrity import LIBRARY_SHA256, require_digest


def blocked(fn):
    try:
        fn()
    except SystemExit:
        return
    raise AssertionError("Expected an exclusion")


approved = check_sources()
with tempfile.TemporaryDirectory() as workspace:
    tmp = Path(workspace)
    for name in [*approved, INVENTORY]:
        target = tmp / name
        target.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(root / name, target)
    check_sources(tmp)
    extra = tmp / "examples" / "unclassified.json"
    extra.write_text("{}")
    blocked(lambda: check_sources(tmp))
    extra.unlink()
    api = tmp / "src/org/friel/functions/FunctionKit.java"
    api.write_bytes(api.read_bytes() + b"\nimport " + MARKERS[2] + b"Example;\n")
    blocked(lambda: check_sources(tmp))
    blocked(lambda: inspect_data("example.java", api.read_bytes()))
    jar = tmp / Path(LIBRARY).name
    jar.write_bytes((root / LIBRARY).read_bytes() + b"\n")
    blocked(lambda: require_digest(jar, LIBRARY_SHA256))
    package = BytesIO()
    with ZipFile(package, "w") as archive:
        nested = BytesIO()
        with ZipFile(nested, "w") as inner:
            inner.writestr("script.map", MARKERS[0])
        archive.writestr("generated.jar", nested.getvalue())
    blocked(lambda: inspect_data("binary.zip", package.getvalue()))
print("PASS unknown file, forbidden import, substituted library and planted nested resource")
