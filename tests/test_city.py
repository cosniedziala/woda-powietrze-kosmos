import io, os, struct, sys, tempfile, time, unittest, zipfile
os.environ["STATE_DIRECTORY"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import city


def varint(n):
    out = b""
    while n > 127:
        out += bytes([n & 127 | 128]); n >>= 7
    return out + bytes([n])


def msg(*pairs):
    out = b""
    for nr, v in pairs:
        if isinstance(v, float): out += varint(nr << 3 | 5) + struct.pack("<f", v)
        elif isinstance(v, int): out += varint(nr << 3) + varint(v)
        else:
            v = v.encode() if isinstance(v, str) else v
            out += varint(nr << 3 | 2) + varint(len(v)) + v
    return out


def feed(trip, route, label, ts, lat=52.4, lon=16.9):
    v = msg((1, msg((1, trip), (5, route))), (2, msg((1, lat), (2, lon), (5, 10.0))), (5, ts), (8, msg((1, "4041"), (2, label))))
    return msg((1, msg((1, "2.0"))), (2, msg((1, "x"), (4, v))))


class City(unittest.TestCase):
    def test_realtime(self):
        v, = city.realtime(feed("t1", "401", "401/8", 1700000000))
        self.assertEqual((v["trip"], v["route"], v["nr"], v["seen"]), ("t1", "401", "401/8", 1700000000))
        self.assertAlmostEqual(v["lat"], 52.4, 4)
        self.assertAlmostEqual(v["kmh"], 36, 3)
        self.assertIsNone(v["track"])

    def test_plan_gives_line_and_direction(self):
        z = io.BytesIO()
        with zipfile.ZipFile(z, "w") as f:
            f.writestr("routes.txt", "\ufeffroute_id,route_short_name,route_type\nr2,7,900\n")
            f.writestr("trips.txt", "trip_id,route_id,trip_headsign\nt1,r2,Górka Narodowa\n")
        city.store_plan("krT", z)
        old, city.get = city.get, lambda *a, **k: feed("t1", "", "302", int(time.time()))
        try:
            v, = city.from_gtfs("krT", "")
        finally:
            city.get = old
        self.assertEqual((v["line"], v["head"], v["type"]), ("7", "Górka Narodowa", "tram"))

    def test_ride_has_times_delay_and_next_stop(self):
        z = io.BytesIO()
        with zipfile.ZipFile(z, "w") as f:
            f.writestr("routes.txt", "route_id,route_short_name,route_type\n5,5,0\n")
            f.writestr("trips.txt", "trip_id,route_id,trip_headsign\nt1,5,Górczyn\nt2,5,Górczyn\n")
            f.writestr("stops.txt", "\ufeffstop_id,stop_name\n10,Rondo\n11,Most\n12,Pętla\n")
            # wiersze kursu bywają rozdzielone innym kursem i nie po kolei
            f.writestr("stop_times.txt", "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nt1,24:20:00,24:20:00,12,2\nt2,10:00:00,10:00:00,10,0\n"
                       "t1,24:00:00,24:00:00,10,0\nt1,24:10:00,24:10:00,11,1\n")
        city.store_plan("poz", z)
        now = 1798412700.0                     # 28 grudnia 2026, 0:05 w Warszawie, kurs z 27 grudnia
        city.state["poz"]["rows"] = [{"id": "poz:t1", "ride": ("poz", "t1", 1)}, {"id": "poz:t2", "ride": ("poz", "brak", None)}]
        old, city.updates = city.updates, lambda plan: msg((2, msg((1, "x"), (3, msg((1, msg((1, "t1"))), (2, msg((1, 1), (2, msg((1, 180))))))))))
        try:
            r = city.ride("poz:t1", now)
            self.assertEqual(city.ride("poz:t2", now), {"stops": []})
            # czeka na pętli 5 minut przed odjazdem: to nie jest jazda przed czasem
            city.state["poz"]["rows"][0]["ride"] = ("poz", "t1", 0)
            city.updates = lambda plan: msg((2, msg((1, "x"), (3, msg((1, msg((1, "t1"))), (2, msg((1, 0), (2, msg((1, (1 << 64) - 300))))))))))
            wait = city.ride("poz:t1", now)
            self.assertEqual((wait["delay"], wait["stops"][0]["at"]), (0, wait["stops"][0]["plan"]))
            city.state["poz"]["rows"][0]["ride"] = ("poz", "t1", 1)
            city.updates = lambda plan: b""
            self.assertIsNone(city.ride("poz:t1", now)["delay"])
            # Kraków podaje samą godzinę i numer przystanku, bez opóźnienia
            city.updates = lambda plan: msg((2, msg((1, "x"), (3, msg((1, msg((1, "t1"))), (2, msg((3, msg((2, 1798413000 + 60))), (4, "11"))))))))
            self.assertEqual(city.ride("poz:t1", now)["delay"], 60)
        finally:
            city.updates = old
        self.assertEqual([s["name"] for s in r["stops"]], ["Most", "Pętla"])
        self.assertEqual((r["delay"], r["total"]), (180, 3))
        self.assertEqual((r["stops"][0]["plan"], r["stops"][1]["at"]), (1798413000, 1798413600 + 180))

    def test_clean_drops_old_and_far(self):
        now = 1e9
        ok = city.vehicle(1, "5", True, 52.4, 16.9, seen=now - 5, track=-90.4)
        self.assertEqual(city.clean("poz", ok, now)["track"], 270)
        self.assertIsNone(city.clean("poz", {**ok, "seen": now - 700}, now))
        self.assertIsNone(city.clean("poz", {**ok, "lat": 0.0, "lon": 0.0}, now))

    def test_broken_city_keeps_last_state(self):
        name, lat, lon, _ = city.CITIES["poz"]
        good = lambda: iter([city.vehicle(1, "5", True, 52.4, 16.9)])
        def bad(): raise OSError("cisza")
        city.CITIES["poz"] = (name, lat, lon, good); self.assertEqual(len(city.near(52.4, 16.9, 10)["vehicles"]), 1)
        city.CITIES["poz"] = (name, lat, lon, bad); city.state["poz"]["tried"] = 0
        out = city.near(52.4, 16.9, 10)
        self.assertEqual((len(out["vehicles"]), out["broken"]), (1, ["Poznań"]))
        city.state["poz"].update(tried=0, time=0)
        self.assertEqual(city.near(52.4, 16.9, 10)["vehicles"], [])


if __name__ == "__main__":
    unittest.main()
