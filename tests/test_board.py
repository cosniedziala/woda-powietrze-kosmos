import json, os, sys, tempfile, time, unittest, urllib.error
os.environ["STATE_DIRECTORY"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import board, klucze
from rail import iso


def stop(name, parent, lat, modes, weight=.001):
    return {"name": name, "stopId": parent + "_1", "parentId": parent, "lat": lat, "lon": 16.9, "importance": weight, "modes": modes}


class Trains(unittest.TestCase):
    def test_stations(self):
        s = [stop("Miasto Główne", "a", 52.40, ["REGIONAL_RAIL"]), stop("Miasto Główne", "a", 52.401, ["BUS"]), stop("Dworzec autobusowy", "b", 52.41, ["COACH"], .002), stop("Daleko", "c", 52.50, ["REGIONAL_RAIL"]), stop("Tramwaj", "d", 52.4, ["TRAM"])]
        self.assertEqual([(g["id"], g["rail"]) for g in board.group(s, 52.4, 16.9, 5)], [("a", True), ("b", False)])
        self.assertEqual([g["name"] for g in board.group(s[3:], 52.4, 16.9, 5)], ["Daleko"])
        s = [stop("Obce Główne", "a", 52.42, ["REGIONAL_RAIL"], .003), stop("Miasto koło Obcego", "b", 52.40, ["REGIONAL_RAIL"], .001)]
        self.assertEqual(board.group(s, 52.4, 16.9, 5, "Miasto")[0]["id"], "b")

    def row(self, now, **more):
        place = {"parentId": "x", "tz": "Europe/Warsaw", "scheduledDeparture": iso(now + 600), "departure": iso(now + 900), "scheduledArrival": iso(now + 500), "arrival": iso(now + 800), "track": "3", **more.pop("place", {})}
        return {"place": place, "mode": "LONG_DISTANCE", "realTime": True, "headsign": "Kraków", "displayName": "IC 1234 Nazwa", "tripFrom": {"name": "Gdynia"}, "tripTo": {"name": "Kraków Główny"}, **more}

    def test_board(self):
        now = float(int(time.time()))
        data = [self.row(now), self.row(now, displayName="EC 1234"), self.row(now, place={"departure": iso(now - 900), "scheduledDeparture": iso(now - 900)}), self.row(now, displayName="R 9", headsign="Piła", tripCancelled=True, realTime=False),
                self.row(now, mode="TRAM"), self.row(now, displayName="X 7", headsign="Koniec", place={"pickupType": "NOT_ALLOWED"})]
        d = board.timetable(data, False, now)
        self.assertEqual([(r["line"], r["name"], r["late"], r["off"]) for r in d["rows"]], [("IC 1234 Nazwa", "Kraków", 5, False), ("R 9", "Piła", None, True)])
        self.assertEqual(d["tz"], "Europe/Warsaw")
        self.assertEqual([(r["name"], r["at"]) for r in board.timetable(data[:1], True, now)["rows"]], [("Gdynia", now + 500)])


class Flights(unittest.TestCase):
    def setUp(self):
        self.old, self.calls = board.sky, []
        klucze.get = lambda name: "klucz"
        board.time.sleep = lambda s: None
        board.sky_save({"used": {}, "ports": {}})

    def tearDown(self):
        board.sky = self.old

    def answer(self, path, key, **q):
        self.calls.append(q)
        if q["offsetMinutes"]:
            return {}
        f = lambda **m: {"number": "LO 3941", "status": "Expected", "codeshareStatus": "IsOperator", "airline": {"name": "LOT"}, "movement": {"airport": {"iata": "WAW", "name": "Warsaw"}, "scheduledTime": {"utc": "2027-01-01 14:05Z"}, "revisedTime": {"utc": "2027-01-01 14:15Z"}, "gate": "4"}, **m}
        return {"departures": [f(), f(), f(codeshareStatus="IsCodeshared", number="LH 1")], "arrivals": [f(status="Canceled")]}

    def test_rows_and_cache(self):
        board.sky = self.answer
        d = board.flights("POZ")
        self.assertEqual([(r["line"], r["name"], r["late"], r["gate"]) for r in d["departures"]], [("LO 3941", "Warsaw", 10, "4")]); self.assertTrue(d["arrivals"][0]["off"])
        board.flights("POZ"); self.assertEqual([q["offsetMinutes"] for q in self.calls], [0, 720]); self.assertIn("1 z 95", board.sky_used())

    def test_budget_and_errors(self):
        board.sky = self.answer
        for i in range(20):
            last = board.flights(f"A{chr(65 + i)}A")
        self.assertIn("pula", last["error"]); self.assertEqual(len(self.calls), 30)

    def test_bad_key(self):
        def no(*a, **k):
            raise urllib.error.HTTPError("x", 403, "", {}, None)
        board.sky = no
        self.assertIn("nie działa", board.flights("POZ")["error"])
        with self.assertRaises(klucze.Bad):
            board.sky_check("zły")
        klucze.get = lambda name: ""
        self.assertEqual(board.flights("POZ"), {"error": "key"})


class People(unittest.TestCase):
    def test_newest(self):
        old = board.get
        b = lambda p, d=None: {"p": {"value": p}, **({"d": {"value": d}} if d else {})}
        try:
            board.get = lambda *a, **k: json.dumps({"results": {"bindings": [b("9"), b("540000", "2016-01-01T00:00:00Z"), b("546859", "2021-03-31T00:00:00Z")]}})
            self.assertEqual(board.people(1), {"n": 546859, "year": "2021"})
            board.get = lambda *a, **k: '{"results": {"bindings": []}}'
            self.assertIsNone(board.people(1))
        finally:
            board.get = old


if __name__ == "__main__":
    unittest.main()
