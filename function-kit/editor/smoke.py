"""Exercise the loopback bridge against the current build, with no browser dependency."""
from http.client import HTTPConnection
import json
from threading import Thread
import unittest

from launch import local_server, MAX_BODY


class EditorCheck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = local_server()
        cls.worker = Thread(target=cls.app.serve_forever, daemon=True)
        cls.worker.start()

    @classmethod
    def tearDownClass(cls):
        cls.app.shutdown()
        cls.worker.join()
        cls.app.server_close()

    def send(self, path, raw=None, status=200, **headers):
        defaults = {"Origin": self.app.origin, "X-Editor-Session": self.app.token, "Content-Type": "application/json"}
        client = HTTPConnection(*self.app.server_address, timeout=12)
        try:
            client.request("POST" if raw is not None else "GET", path, raw, {**defaults, **headers})
            response = client.getresponse()
            self.assertEqual(response.status, status)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            self.assertIn("connect-src 'self'", response.getheader("Content-Security-Policy"))
            self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
            return response.read()
        finally:
            client.close()

    def engine(self, operation, raw):
        return json.loads(self.send("/api/" + operation, raw))

    def test_assets(self):
        self.assertEqual(self.app.server_address[0], "127.0.0.1")
        self.assertIn(self.app.token.encode(), self.send("/"))
        for asset in ["/editor.css", "/editor.js", "/example.json", "/inputs.json"]:
            self.assertTrue(self.send(asset))
        self.send("/launch.py", status=404)
        self.send("/api/runFunction", status=404)
        self.send("/", status=403, Host="invalid.test")

    def test_session_and_command_boundaries(self):
        path = "/api/describeCapabilities"
        for headers in [{"Origin": "null"}, {"X-Editor-Session": ""}, {"Host": "invalid.test"}]:
            self.send(path, b"{}", status=403, **headers)
        self.send(path, b"{}", status=415, **{"Content-Type": "text/plain"})
        self.send(path, b"{}", status=413, **{"Content-Length": str(MAX_BODY + 1)})
        self.send("/api/unknown", b"{}", status=404)
        self.send("/api/describeCapabilities?x", b"{}", status=404)

    def test_exact_round_trip(self):
        capabilities = self.engine("describeCapabilities", b"{}")
        self.assertTrue(capabilities["ok"])
        definition = json.loads(self.send("/example.json"))
        self.assertEqual(definition["format"], capabilities["format"])
        request = json.dumps({"definition": definition}).encode()
        digest = None
        for command in ["readFunction", "validateFunction", "writeFunction", "generateRune"]:
            response = self.engine(command, request)
            self.assertTrue(response["ok"], response.get("findings"))
            digest = digest or response["definitionDigest"]
            self.assertEqual(digest, response["definitionDigest"])
            if command in ("readFunction", "writeFunction"):
                self.assertEqual(definition, response["definition"])
            if command == "generateRune":
                self.assertIn("func ", response["source"])

    def test_bad_files(self):
        example = self.send("/example.json")
        duplicate = example.replace(b'"format"', b'"format":"unknown","format"', 1)
        for raw in [duplicate, example.replace(b'friel.function/1', b'unknown/9'), b'{"broken"']:
            response = self.engine("readFunction", b'{"definition":' + raw + b'}')
            self.assertFalse(response["ok"])
            self.assertTrue(response["findings"])
            self.assertNotIn("definition", response)


if __name__ == "__main__":
    unittest.main(verbosity=2)
