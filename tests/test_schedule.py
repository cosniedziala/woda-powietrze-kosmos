import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import server


def side(code, **more):
    return {"airport": {"iata": code}, "times": {}, **more}


class Timetable(unittest.TestCase):
    def test_full(self):
        d = {"departure": side("IST", terminal="I", gate="F7", times={"scheduledGate": {"utc": "2026-12-26T03:55:00Z"}}),
             "arrival": side("JFK", terminal="1", gate=4, baggage="7", delayMinutes=-12,
                             times={"scheduledGate": {"utc": "a"}, "estimatedGate": {"utc": "b"}, "actualGate": None}),
             "status": {"phase": "en_route", "label": "En Route"}, "equipment": {"name": "Boeing 777-300ER", "tailNumber": "TC-JJE"}}
        t = server.timetable(d)
        self.assertEqual((t["phase"], t["late"], t["expected"], t["departure"]), ("en_route", -12, "b", "2026-12-26T03:55:00Z"))
        self.assertEqual(t["from"], {"terminal": "I", "gate": "F7"})
        self.assertEqual(t["to"], {"terminal": "1", "gate": "4", "belt": "7"})
        self.assertEqual((t["plane"], t["tail"]), ("Boeing 777-300ER", "TC-JJE"))

    def test_missing(self):
        t = server.timetable({"departure": side("IST", gate={}, terminal=""), "arrival": side("JFK", baggage=None), "status": None, "equipment": {}})
        self.assertEqual(t["from"], {"terminal": None, "gate": None})
        self.assertTrue(all(t[k] is None for k in ("phase", "late", "plane", "tail", "expected")))


if __name__ == "__main__":
    unittest.main()
