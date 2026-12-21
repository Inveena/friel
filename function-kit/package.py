"""Inspect the allow-listed source and binary candidates. No publication operation."""
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
from integrity import LIBRARY, ROOT, runtime_files

INVENTORY = "source-inventory.json"
MARKERS = [b"FRIEL_" + b"EXCLUDED_SENTINEL", b"org/finos/" + b"cdm/author/",
           b"org.finos." + b"cdm.author.", b"/User" + b"s/", b"Ow" + b"enModel",
           b"api.open" + b"ai.com", b"sk-" + b"proj-", b"-----BEGIN " + b"PRIVATE KEY-----"]
PACKAGES = ROOT / "build/packages"


def check(ok, message):
    if not ok:
        raise SystemExit(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def inspect_data(name, data, depth=0):
    """Inspect nested compressed resources without extracting them."""
    check(depth < 8, "Unexpected archive nesting")
    check(not any(marker in data for marker in MARKERS), "Excluded reference in " + name)
    if data.startswith(b"PK\x03\x04") or name.endswith((".jar", ".zip")):
        with ZipFile(io.BytesIO(data)) as archive:
            names = set()
            for item in archive.infolist():
                path = PurePosixPath(item.filename)
                check(not path.is_absolute() and ".." not in path.parts and "\\" not in item.filename,
                      "Unexpected archive path")
                check(not stat.S_ISLNK(item.external_attr >> 16), "Unexpected link")
                if item.is_dir():
                    continue
                check(item.filename not in names, "Duplicate archive member")
                names.add(item.filename)
                if name == LIBRARY:
                    check(item.filename.startswith("org/friel/functions/") and item.filename.endswith(".class"),
                          "Unexpected engine resource")
                inspect_data(item.filename, archive.read(item), depth+1)


def check_sources(root=ROOT):
    review = json.loads((root / INVENTORY).read_bytes())
    files = review["files"]
    actual = set()
    for child in root.iterdir():
        check(not child.is_symlink(), "Top-level links are unsupported")
        if child.name in ("build", ".git") and child.is_dir():
            continue
        for path in ([child] if child.is_file() else child.rglob("*")):
            check(not path.is_symlink(), "Unexpected source link")
            if path.is_dir():
                continue
            check(path.is_file(), "Unexpected file type")
            actual.add(path.relative_to(root).as_posix())
    if "CONTENTS.json" in actual:
        actual.remove("CONTENTS.json")
        expected = {name:sha((root / name).read_bytes()) for name in actual}
        check(json.loads((root / "CONTENTS.json").read_bytes()) == expected, "Source archive changed")
    check(actual == set(files) | {INVENTORY}, "Unclassified or missing sources")
    for name, row in files.items():
        data = (root / name).read_bytes()
        inspect_data(name, data)
        check(sha(data) == row["sha256"], "Source review required for " + name)
    return files


def package(label, members):
    files = {name: (ROOT / name).read_bytes() for name in sorted(members)}
    inventory = {name: sha(data) for name, data in files.items()}
    files["CONTENTS.json"] = (json.dumps(inventory, indent=2, sort_keys=True) + "\n").encode()
    with tempfile.TemporaryDirectory(dir=PACKAGES) as tmp:
        target = Path(tmp) / ("friel-function-kit-1.0.0-" + label + ".zip")
        with ZipFile(target, "w") as archive:
            for name, data in files.items():
                item = ZipInfo(name, (2025, 1, 1, 0, 0, 0))
                item.external_attr = (0o100755 if name == "bin/function-kit" else 0o100644) << 16
                archive.writestr(item, data, compress_type=ZIP_DEFLATED)
        inspect_data(target.name, target.read_bytes())
        with ZipFile(target) as archive:
            check(set(archive.namelist()) == set(files), "Package inventory mismatch")
            for name in files:
                check(archive.read(name) == files[name], "Package data mismatch")
        checksum = sha(target.read_bytes())
        target.replace(PACKAGES / target.name)
        return f"{checksum}  {target.name}"


def main():
    files = check_sources()
    bins = runtime_files()
    check(not PACKAGES.is_symlink(), "Unexpected package link")
    check({x.name for x in (ROOT / "build").iterdir()} <=
          {"lib", Path(LIBRARY).name, "SHA256SUMS", "packages"}, "Unclassified build file")
    PACKAGES.mkdir(exist_ok=True)
    sums = [package("source", set(files) | {INVENTORY}),
            package("binary", set(bins) | {name for name, row in files.items() if row["installed"]})]
    (PACKAGES / "SHA256SUMS").write_text("\n".join(sums) + "\n")
    print(*sums, sep="\n")


if __name__ == "__main__":
    main()
