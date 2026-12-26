import http.client, json, os, stat, sys, tempfile, threading, unittest
from functools import partial
from http.server import ThreadingHTTPServer
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import klucze, server

KEY = "frk_test_0123456789abWXYZ"


class Keys(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        klucze.FILE, klucze.OWNERS = os.path.join(self.dir.name, "klucze.json"), {"ja@example.com"}
        self.check, server.fb_check = server.fb_check, lambda key: None
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(server.Handler, directory=server.STATIC))
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown(); self.srv.server_close(); server.fb_check = self.check; self.dir.cleanup()

    def call(self, method, path, body=None, user="ja@example.com", **head):
        c = http.client.HTTPConnection("127.0.0.1", self.srv.server_port, timeout=5)
        c.request(method, path, body and json.dumps(body), {"Content-Type": "application/json", **({"X-User": user} if user else {}), **{k.replace("_", "-"): v for k, v in head.items()}})
        r = c.getresponse(); text = r.read().decode(); c.close()
        return r.status, text

    def test_save_replace_remove(self):
        code, text = self.call("POST", "/api/keys", {"id": "flightbyte", "key": " " + KEY + "\n"})
        self.assertEqual(code, 200); self.assertNotIn(KEY, text); self.assertIn('"tail": "WXYZ"', text)
        self.assertEqual(klucze.get("flightbyte"), KEY)
        self.assertEqual(stat.S_IMODE(os.stat(klucze.FILE).st_mode), 0o600)
        self.call("POST", "/api/keys", {"id": "flightbyte", "key": KEY + "2"}); self.assertEqual(klucze.get("flightbyte"), KEY + "2")
        self.call("POST", "/api/keys", {"id": "flightbyte", "key": ""}); self.assertEqual(klucze.get("flightbyte"), "")

    def test_only_owner(self):
        self.call("POST", "/api/keys", {"id": "flightbyte", "key": KEY})
        for user in ("inna@example.com", None):
            self.assertEqual(self.call("POST", "/api/keys", {"id": "flightbyte", "key": ""}, user)[0], 403)
            code, text = self.call("GET", "/api/sources", None, user)
            self.assertEqual(code, 200); self.assertNotIn("WXYZ", text); self.assertFalse(json.loads(text)["can"])
        self.assertEqual(klucze.get("flightbyte"), KEY)
        klucze.OWNERS = set()
        self.assertEqual(self.call("POST", "/api/keys", {"id": "flightbyte", "key": ""})[0], 403)

    def test_foreign_page(self):
        for head in ({"Content_Type": "text/plain"}, {"Sec_Fetch_Site": "cross-site"}):
            self.assertEqual(self.call("POST", "/api/keys", {"id": "flightbyte", "key": KEY}, **head)[0], 403)

    def test_bad(self):
        for body in ({"id": "flightbyte", "key": "frk_live_AS1Q…"}, {"id": "flightbyte", "key": "a b c d e f"}, {"id": "zle", "key": KEY}, {"key": KEY}, {"id": 1}, [1]):
            self.assertEqual(self.call("POST", "/api/keys", body)[0], 400, body)
        self.assertFalse(os.path.exists(klucze.FILE))

    def test_rejected_key_keeps_old(self):
        self.call("POST", "/api/keys", {"id": "flightbyte", "key": KEY})
        def no(key): raise klucze.Bad("nie")
        server.fb_check = no
        self.assertEqual(self.call("POST", "/api/keys", {"id": "flightbyte", "key": KEY + "2"})[0], 400)
        self.assertEqual(klucze.get("flightbyte"), KEY)

    def test_new_source(self):
        self.call("POST", "/api/keys", {"name": "Nowe źródło", "key": KEY})
        x = json.loads(self.call("GET", "/api/sources")[1])["keys"][-1]
        self.assertEqual((x["name"], x["id"], x["tail"]), ("Nowe źródło", "w1", "WXYZ"))
        self.call("POST", "/api/keys", {"id": "w1", "key": KEY + "9"})
        self.assertEqual(klucze.load()["w1"]["name"], "Nowe źródło")


if __name__ == "__main__":
    unittest.main()
