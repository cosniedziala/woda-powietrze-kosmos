import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import vessel

GDY, KAA = (18.55, 54.53), (15.59, 56.16)


def track(*rows):
    """(godzina, (lon, lat), węzły, status)"""
    return {"geometry": {"type": "LineString", "coordinates": [list(r[1]) for r in rows]},
            "properties": {"times": [f"2026-12-{20 + r[0] // 24}T{r[0] % 24:02}:00:00Z" for r in rows], "sog": [r[2] for r in rows], "nav_status": [r[3] for r in rows]}}


class Voyage(unittest.TestCase):
    def test_sailing(self):
        v = vessel.voyage(track((0, KAA, 0, 5), (3, KAA, 0, 5), (5, (16.5, 55.5), 15, 0), (8, (17.9, 54.95), 15, 0)))
        self.assertEqual((v["from"]["name"], v["left"]), ("Karlskrona", vessel.stamp("2026-12-20T03:00:00")))
        self.assertEqual(v["path"][-1], [54.95, 17.9])
        self.assertNotIn("at", v)

    def test_moored_after_trip(self):
        v = vessel.voyage(track((0, KAA, 0, 5), (5, (17, 55.3), 15, 0), (10, GDY, 0, 5), (12, GDY, 0, 5)))
        self.assertEqual((v["at"]["name"], v["from"]["name"]), ("Gdynia", "Karlskrona"))

    def test_round_trip_to_same_port(self):
        v = vessel.voyage(track((0, GDY, 0, 5), (5, (18.2, 55), 9, 0), (9, GDY, 0, 5)))
        self.assertEqual((v["at"]["name"], v["from"]["name"]), ("Gdynia", "Gdynia"))

    def test_anchor_is_not_port(self):
        v = vessel.voyage(track((0, KAA, 0, 5), (5, (17, 55.3), 15, 0), (9, (18.75, 54.46), 0, 1)))
        self.assertEqual(v["from"]["name"], "Karlskrona")

    def test_unknown(self):
        self.assertEqual(vessel.voyage({"geometry": None, "properties": {}}), {})
        self.assertEqual(vessel.voyage({"geometry": {"type": "Point", "coordinates": [17, 55.4]}, "properties": {"times": ["2026-12-20T00:00:00Z"], "sog": [12], "nav_status": [0]}}), {})


class Goal(unittest.TestCase):
    def names(self, s):
        return [x["name"] for x in vessel.goal(s)["stops"]]

    def test_codes_and_names(self):
        for s, want in {"PL GDY": ["Gdynia"], "SE KAA>PL GDY": ["Karlskrona", "Gdynia"], "GDANSK": ["Gdańsk"], "ROTTERDAM": ["Rotterdam"], "PARIS": ["Paris"]}.items():
            self.assertEqual(self.names(s), want, s)

    def test_unsure_stays_text(self):
        for s in ("GDY-KAA-GDY", "FISHING", "FOR ORDERS"):
            self.assertEqual((self.names(s), vessel.goal(s)["text"]), ([], s))
        self.assertIsNone(vessel.goal(" @@@ "))


class Photo(unittest.TestCase):
    def test_picks_current_name_and_licence(self):
        def get(url):
            if "list=categorymembers" in url:
                return {"query": {"categorymembers": [{"title": "Category:Old (ship, 1988)"}, {"title": "Category:New Star (ship, 1988)"}]}}, True
            self.assertIn("New%20Star", url)
            i = {"mime": "image/jpeg", "width": 900, "height": 600, "thumburl": "https://upload.wikimedia.org/a.jpg", "thumbwidth": 500, "thumbheight": 333, "descriptionurl": "https://commons.wikimedia.org/x"}
            m = {"Artist": {"value": "<a href='x'>Jan &amp; Co</a>"}, "LicenseShortName": {"value": "CC BY 4.0"}}
            return {"query": {"pages": {"1": {"title": "File:New Star.jpg", "imageinfo": [{**i, "extmetadata": m}]}, "2": {"title": "File:A.jpg", "imageinfo": [i]}}}}, True
        p, ok = vessel.photo("1234567", "NEW STAR", get)
        self.assertEqual((p["by"], p["licence"], ok), ("Jan & Co", "CC BY 4.0", True))

    def test_none(self):
        self.assertEqual(vessel.photo("1234567", "X", lambda u: ({"query": {"categorymembers": []}}, True)), ({}, True))


unittest.main()
