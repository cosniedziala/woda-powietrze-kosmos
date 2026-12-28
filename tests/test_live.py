import os, sys, tempfile, unittest
os.environ["STATE_DIRECTORY"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import live


class Live(unittest.TestCase):
    def test_only_public_addresses(self):
        for url in ("http://127.0.0.1/", "http://10.0.0.5/x", "http://[::1]/", "http://169.254.169.254/", "file:///etc/passwd", "http://192.168.1.1:8073/"):
            with self.assertRaises(ValueError, msg=url):
                live.public(url)
        live.public("http://93.184.216.34/")

    def test_bands_from_status(self):
        p = lambda name, mhz, wide=2.0: {"name": name, "center_freq": mhz * 1e6, "sample_rate": wide * 1e6}
        got = live.bands({"sdrs": [{"profiles": [p("AirBand1", 120.85), p("2m", 145), p("SEA", 156.5), p("AIS", 157), p("NOAA", 136.5), p("🔑 AIR", 119), p("FM", 98)]}, {}]})
        self.assertEqual(got, {"air": ["AirBand1"], "iss": ["2m"], "sea": ["SEA"]})

    def test_cams(self):
        e = lambda id, url, **t: {"type": "node", "id": id, "lat": 54.6, "lon": 18.8 + id / 100, "tags": {"contact:webcam": url, **t}}
        rows = list(live.cam_list([e(1, "https://a.pl/x.jpg", name="Plaża Hel"), e(2, "http://b.pl/;http://c.pl", **{"surveillance:zone": "traffic"}),
                                   e(3, "javascript:alert(1)"), e(4, "yes"), e(5, "https://plus.google.com/x"), e(6, "https://g.at/", ele="2100")]))
        self.assertEqual([(r["kind"], r["link"], bool(r["photo"])) for r in rows], [("sea", "https://a.pl/x.jpg", True), ("road", "http://b.pl/", False), ("hill", "https://g.at/", False)])


    def test_windy(self):
        cam = lambda id, live, status="active", *kinds: {"title": f"K{id}", "webcamId": id, "status": status, "location": {"latitude": 52.4, "longitude": 16.9}, "categories": [{"id": k} for k in kinds],
                                                         "player": {"day": f"https://webcams.windy.com/{id}/day", **({"live": f"https://webcams.windy.com/{id}/live"} if live else {})}}
        asked = []
        def ask(key, **q):
            asked.append((key, q["offset"])); return {"total": 60, "webcams": [cam(1, True, "active", "lake"), cam(2, False), cam(3, True, "inactive")] if not q["offset"] else []}
        old = live.windy_ask, live.klucze.get
        try:
            live.windy_ask, live.klucze.get = ask, lambda name: ""
            self.assertEqual((live.windy(52, 17, 100), asked), ([], []))
            live.klucze.get = lambda name: "tajny"
            rows = live.windy(52, 17, 100); live.windy(52, 17, 100)
            self.assertEqual(asked, [("tajny", 0), ("tajny", 50)])
            self.assertEqual([(r["kind"], r["play"][-4:]) for r in rows], [("sea", "live"), ("town", "/day")])
            self.assertNotIn("tajny", str(rows))
        finally:
            live.windy_ask, live.klucze.get = old


if __name__ == "__main__":
    unittest.main()
