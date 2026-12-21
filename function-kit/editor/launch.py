"""Serve one offline function editor. Only the published CLI can read or run definitions."""
import argparse
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import secrets
import subprocess
import webbrowser

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CLI = ROOT / "bin" / "function-kit"
MAX_BODY = 2 * 1024 * 1024
COMMANDS = frozenset(("describeCapabilities", "readFunction", "writeFunction", "validateFunction",
                      "runFunction", "generateRune", "verifyRune"))
FILES = {
    "/": (HERE / "index.html", "text/html"),
    "/editor.css": (HERE / "editor.css", "text/css"),
    "/editor.js": (HERE / "editor.js", "text/javascript"),
    "/example.json": (ROOT / "examples" / "two-fees.json", "application/json"),
    "/inputs.json": (ROOT / "examples" / "inputs.json", "application/json"),
}


def reject(code, message):
    return {"ok": False, "findings": [{"code": code, "message": message}]}


def call_engine(command, raw):
    if command not in COMMANDS:
        return reject("COMMAND", "This operation is unavailable.")
    try:
        proc = subprocess.run([str(CLI), command], cwd=ROOT, input=raw, capture_output=True,
                              timeout=90, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})
        response = json.loads(proc.stdout)
        if isinstance(response, dict) and isinstance(response.get("ok"), bool):
            return response
    except subprocess.TimeoutExpired:
        return reject("TIMEOUT", "The engine timed out. Your edits are still here.")
    except (OSError, ValueError):
        pass
    return reject("ENGINE", "The engine could not complete this request. Check the local build.")


class Editor(BaseHTTPRequestHandler):
    # Paths and user-supplied values are intentionally absent from access logs.
    def log_message(self, *_):
        pass

    def reply(self, status, content=b"", media="text/plain"):
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", media + "; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy",
                         "default-src 'none'; script-src 'self'; style-src 'self'; "
                         "connect-src 'self'; img-src 'self' data:; base-uri 'none'; "
                         "frame-ancestors 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.headers.get("Host") != self.server.host:
            return self.reply(403)
        if self.path not in FILES:
            return self.reply(404)
        path, media = FILES[self.path]
        try:
            data = path.read_bytes()
        except OSError:
            return self.reply(404)
        if self.path == "/":
            data = data.replace(b"SESSION_TOKEN", self.server.token.encode("ascii"))
        self.reply(200, data, media)

    def do_POST(self):
        if (self.headers.get("Host") != self.server.host or
                self.headers.get("Origin") != self.server.origin or
                self.headers.get("X-Editor-Session") != self.server.token):
            return self.reply(403)
        command = self.path.removeprefix("/api/")
        if self.path != "/api/" + command or command not in COMMANDS:
            return self.reply(404)
        if self.headers.get_content_type() != "application/json" or self.headers.get("Transfer-Encoding"):
            return self.reply(415)
        length = self.headers.get("Content-Length", "")
        if not length.isdecimal() or len(length) > 8 or not 0 < int(length) <= MAX_BODY:
            return self.reply(413)
        self.connection.settimeout(10)
        raw = self.rfile.read(int(length))
        if len(raw) != int(length):
            return self.reply(400)
        self.reply(200, json.dumps(call_engine(command, raw)).encode(), "application/json")


def local_server():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Editor)
    server.host = "127.0.0.1:" + str(server.server_port)
    server.origin = "http://" + server.host
    server.token = secrets.token_urlsafe(32)
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Open the local function editor")
    parser.add_argument("--no-browser", action="store_true", help="Print the local address only")
    args = parser.parse_args()
    with local_server() as app:
        print(app.origin + "/", flush=True)
        if not args.no_browser:
            webbrowser.open(app.origin + "/")
        try:
            app.serve_forever()
        except KeyboardInterrupt:
            pass
