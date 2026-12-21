"""Build the portable library with JDK 21. Fetch only the public locked jars."""
import argparse
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from integrity import LIBRARY_SHA256, LOCK_SHA256, require_digest

ROOT = Path(__file__).resolve().parent
BUILD = ROOT / "build"
NAME = "friel-function-kit-1.0.0.jar"
REPOSITORY = "https://repo.maven.apache.org/maven2/"
require_digest(ROOT / "dependencies.lock.json", LOCK_SHA256)
LOCK = json.loads((ROOT / "dependencies.lock.json").read_text(encoding="utf-8"))
LIB = BUILD / "lib"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def acquire(dep, offline):
    item = dep["path"]
    if not re.fullmatch(r"[\w./-]+\.jar", item) or ".." in item or "SNAPSHOT" in item:
        raise SystemExit("Invalid coordinate")
    jar = LIB / Path(item).name
    if jar.is_symlink():
        raise SystemExit("Refusing linked dependency")
    if not jar.exists():
        if offline:
            raise SystemExit("Missing dependency " + jar.name)
        with tempfile.TemporaryDirectory(dir=LIB) as folder:
            tmp = Path(folder) / jar.name
            subprocess.run(["curl", "-q", "--fail", "--silent", "--show-error",
                            "--proto", "=https", "--max-time", "90", "--retry", "2",
                            "-o", tmp, REPOSITORY + item], check=True)
            if digest(tmp) != dep["sha256"]:
                raise SystemExit("Checksum mismatch for " + item)
            tmp.replace(jar)
    if digest(jar) != dep["sha256"]:
        raise SystemExit("Changed dependency " + jar.name)
    return jar


def classpath(offline):
    LIB.mkdir(exist_ok=True, parents=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        jars = list(pool.map(lambda row: acquire(row, offline), LOCK))
    if len(set(jars)) != len(LOCK) or set(LIB.iterdir()) != set(jars):
        raise SystemExit("Unexpected or duplicate dependencies")
    return os.pathsep.join(map(str, jars))


def build(offline):
    from package import check_sources
    check_sources()
    cp = classpath(offline)
    version = subprocess.check_output(["javac", "-version"], text=True).strip()
    if not re.fullmatch(r"javac 21(?:\..+)?", version):
        raise SystemExit("Use a JDK 21 compiler")
    with tempfile.TemporaryDirectory(dir=BUILD) as work:
        classes = Path(work) / "classes"
        sources = sorted((ROOT / "src").rglob("*.java"))
        subprocess.run(["javac", "-encoding", "UTF-8", "-g:none", "-proc:none", "--release",
                        "21", "-cp", cp, "-d", classes, *sources], check=True)
        jar = Path(work) / NAME
        subprocess.run(["jar", "--create", "--no-manifest", "--date=2025-01-01T00:00:00Z",
                        "--file", jar, "-C", classes, "."], check=True)
        require_digest(jar, LIBRARY_SHA256)
        jar.replace(BUILD / NAME)
    checksum = digest(BUILD / NAME)
    (BUILD / "SHA256SUMS").write_text(f"{checksum}  {NAME}\n")
    print(f"{version} · {len(LOCK)} pinned dependencies · {checksum}  {NAME}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true")
    build(parser.parse_args().offline)
