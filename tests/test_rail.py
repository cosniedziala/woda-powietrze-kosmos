import os, sys, tempfile, time, unittest
os.environ.setdefault("STATE_DIRECTORY", tempfile.mkdtemp())
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import rail


class Rail(unittest.TestCase):
    def test_decode_google_example(self):
        lat, lon, total = rail.decode("_p~iF~ps|U_ulLnnqC_mqNvxq`@")
        self.assertEqual([round(x, 3) for x in lat], [38.5, 40.7, 43.252])
        self.assertEqual([round(x, 3) for x in lon], [-120.2, -120.95, -126.453])
        self.assertTrue(0 == total[0] < total[1] < total[2])

    def test_along(self):
        line = [52, 52.1, 52.2], [17, 17, 17], [0, 11.12, 22.24]
        self.assertEqual(rail.along(line, 0)[:2], (52, 17))
        y, x, deg = rail.along(line, .5)
        self.assertAlmostEqual(y, 52.1, 3)
        self.assertEqual(deg, 0)
        self.assertAlmostEqual(rail.along(line, 7)[0], 52.2)
        rail.along(([52, 52], [17, 17], [0, 0]), .5)        # postój w miejscu nie dzieli przez zero

    def test_tidy(self):
        self.assertEqual(rail.tidy("IC 38122/3 Sukiennice (P31)"), "IC 38122/3 Sukiennice")
        self.assertEqual(rail.tidy("IC 145 Wigry (Px04)"), "IC 145 Wigry")
        self.assertEqual(rail.tidy("EIP 3506/7 Ex03"), "EIP 3506/7")

    def test_current(self):
        a, b = {"start": 100, "end": 200}, {"start": 220, "end": 300}
        for now, want in ((50, a), (150, a), (210, a), (230, b), (400, b)):
            self.assertIs(rail.current([a, b], now), want)

    def test_near(self):
        now = time.time()
        stop = lambda name, lat: {"name": name, "lat": lat, "lon": 17}
        leg = {"mode": "REGIONAL_RAIL", "realTime": True, "polyline": "_wg|H_ogfB_pR?", "departure": rail.iso(now - 300), "arrival": rail.iso(now + 300), "scheduledArrival": rail.iso(now),
               "from": stop("A", 52.3), "to": stop("B", 52.4), "trips": [{"tripId": "x", "displayName": "KW 1"}]}
        rail.trips, rail.time_ = rail.segments([leg, {**leg, "mode": "BUS"}, {**leg, "trips": [{"tripId": "y", "displayName": "KW 1"}]}]), now
        rail.ready.set()
        got = rail.near(52.35, 17, 400)["vehicles"]
        self.assertEqual(len(got), 1)       # autobus odpada, a ten sam pociąg z drugiego kraju nie jest liczony dwa razy
        self.assertEqual((got[0]["kind"], got[0]["delay"], got[0]["to"]["name"]), ("local", 300, "B"))


unittest.main()
