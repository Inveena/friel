"""Validate executable inputs by digest before opening the command interface."""
from pathlib import Path
import hashlib
import json

ROOT = Path(__file__).resolve().parent
LIBRARY = "build/friel-function-kit-1.0.0.jar"
LIBRARY_SHA256 = "9abbf8794c07f77412596d1470c5de5df91c3973a723166cb0875a6320d3fdf6"
LOCK_SHA256 = "c8705badc163a4b9f85838958ae9c0a1572943715d70f4df519fddc3a77f3e44"


def require_digest(file, expected):
    if file.is_symlink() or not file.is_file() or hashlib.sha256(file.read_bytes()).hexdigest() != expected:
        raise SystemExit(f"Invalid or missing file {file.name}. Use a verified installation.")


def runtime_files():
    lock = ROOT / "dependencies.lock.json"
    require_digest(lock, LOCK_SHA256)
    jars = {Path(row["path"]).name: row["sha256"] for row in json.loads(lock.read_bytes())}
    require_digest(ROOT / LIBRARY, LIBRARY_SHA256)
    folder = ROOT / "build/lib"
    if folder.is_symlink() or not folder.is_dir() or {f.name for f in folder.iterdir()} != set(jars):
        raise SystemExit("Unexpected dependency set")
    for name, pin in jars.items():
        require_digest(folder / name, pin)
    return [LIBRARY, *["build/lib/" + name for name in jars]]


if __name__ == "__main__":
    runtime_files()
