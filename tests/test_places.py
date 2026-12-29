import os, sys, tempfile, unittest
os.environ["STATE_DIRECTORY"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import places


def town(name, cc, lat, lon, pop, land="86", county="3021", other="", kind="PPL"):
    return ["1", name, places.fold(name).title(), other, str(lat), str(lon), "P", kind, cc, "", land, county, "", "", str(pop)]


def port(name, icao, iata, town, lat, lon, cc="PL", type="large_airport", words=""):
    return {"ident": icao, "type": type, "name": name, "latitude_deg": str(lat), "longitude_deg": str(lon), "iso_country": cc, "municipality": town, "scheduled_service": "yes", "icao_code": icao, "gps_code": icao, "iata_code": iata, "keywords": words}


class Places(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        places.DB = os.path.join(tempfile.mkdtemp(), "m.db")
        places.store(places.DB, [town("Poznań", "PL", 52.4, 16.9, 570000, county="3064"), town("Tarnowo Podgórne", "PL", 52.46, 16.66, 4000), town("Nowa Wieś", "PL", 52.3, 16.9, 0), town("Nowa Wieś", "PL", 50, 22, 0, "80", "1801"),
                                 town("Warsaw", "PL", 52.23, 21.01, 1700000, "78", "1465", "Warszawa,Varsovie"), town("Nowy Dwór", "PL", 52.45, 20.67, 28000, "78", "1414"), town("Zakopane", "PL", 49.3, 19.95, 27000, "77", "1217"), town("Jelcz", "PL", 51.03, 17.3, 30000, "72", "0215", "Zakłady"), town("Dawna", "PL", 52, 17, 0, kind="PPLH")],
                     [town("Vienna", "AT", 48.2, 16.37, 1691468, other="Wieden,Wiedeń,Vídeň,Wien,VIE,Вена"), town("Poznań", "PL", 52.4, 16.9, 570000)], "PL.86.3021\tPowiat poznański\tx\t1\nPL.86.3064\tPoznań\tx\t2\n",
                     [port("Poznań-Ławica Airport", "EPPO", "POZ", "Poznań", 52.42, 16.82), port("Warsaw Chopin Airport", "EPWA", "WAW", "Warsaw", 52.16, 20.97, words="Okęcie"), port("Warsaw Modlin Airport", "EPMO", "WMI", "Nowy Dwór", 52.45, 20.65, words="Warszawa"), port("Stare", "XXXX", "", "", 1, 1, type="closed")])

    def names(self, q, kind="places", **at):
        return [p["name"] for p in places.find(q, **at)[kind]]

    def test_polish_letters_and_words(self):
        for q in ("Poznań", "poznan", "POZN"):
            self.assertEqual(self.names(q), ["Poznań"], q)
        self.assertEqual(self.names("podgorne"), ["Tarnowo Podgórne"]); self.assertEqual(self.names("łódź"), []); self.assertEqual(self.names("p"), []); self.assertEqual(self.names("dawna"), [])

    def test_foreign_name(self):
        p, = places.find("wiedeń")["places"]
        self.assertEqual((p["name"], p["real"], p["cc"]), ("Wiedeń", "Vienna", "AT"))
        self.assertEqual(self.names("wied"), ["Wiedeń"]); self.assertEqual(self.names("vie"), ["Vienna"]); self.assertEqual(self.names("varsovie"), ["Warszawa"])
        self.assertEqual(places.find("poznań")["places"][0]["note"], "wielkopolskie")

    def test_own_name_before_other_names(self):
        self.assertEqual(self.names("zak", lat=52.4, lon=16.9), ["Zakopane", "Jelcz"])

    def test_nearest_of_same_name(self):
        for lat, lon, land in ((52.4, 16.9, "powiat poznański, wielkopolskie"), (50, 22.1, "podkarpackie")):
            self.assertEqual(places.find("nowa wies", lat, lon)["places"][0]["note"], land)

    def test_airports(self):
        for q, want in (("epwa", "Warsaw Chopin Airport"), ("okęcie", "Warsaw Chopin Airport"), ("POZ", "Poznań-Ławica Airport"), ("lotnisko ławica", "Poznań-Ławica Airport")):
            self.assertEqual(self.names(q, "airports"), [want], q)
        for q in ("warszawa", "lotnisko warsaw"):
            self.assertEqual(self.names(q, "airports"), ["Warsaw Chopin Airport", "Warsaw Modlin Airport"], q)
        self.assertEqual(self.names("warsaw"), ["Warszawa"]); self.assertEqual(self.names("lotnisko poznań"), [])
        self.assertEqual(places.find("waw")["airports"][0]["code"], "WAW / EPWA")

    def test_odd_input(self):
        for q in ("", "%", "' or 1=1 --", "\x00\x00", "🚋🚋", "a" * 500):
            places.find(q)


if __name__ == "__main__":
    unittest.main()
