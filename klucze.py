"""Źródła danych i klucze do nich: lista na zakładkę „Ustawienia” i zapis kluczy.

Klucze leżą w pliku poza repozytorium, z prawami tylko dla usługi. Do przeglądarki wracają
najwyżej cztery ostatnie znaki. Zmieniać je może tylko osoba z listy WLASCICIEL, rozpoznana
po nagłówku X-User, który ustawia bramka logowania. Bez tej listy zapis jest wyłączony.
"""
import json, os, re, tempfile, threading, time

FILE = os.path.join(os.environ.get("STATE_DIRECTORY", tempfile.gettempdir()), "klucze.json")
OWNERS = {x.strip().lower() for x in os.environ.get("WLASCICIEL", "").split(",") if x.strip()}   # * oznacza każdego
lock = threading.Lock()

# id, nazwa, adres strony z kluczem, opis, zmienna środowiskowa jako zapas
KEYED = [
    ("flightbyte", "FlightByte", "https://app.flightbyte.dev", "Rozkład lotu, status, terminal, bramka i taśma bagażowa na karcie samolotu", "FLIGHTBYTE_KEY"),
    ("windy", "Windy Webcams", "https://api.windy.com/keys", "Więcej kamer, z podglądem na karcie", "WINDY_KEY"),
    ("aerodatabox", "AeroDataBox", "https://rapidapi.com/aedbx-aedbx/api/aerodatabox", "Przyloty i odloty na karcie miasta i lotniska. Wybierz darmowy plan Basic i skopiuj klucz X-RapidAPI-Key", "AERODATABOX_KEY"),
    ("plk", "PKP PLK", "https://www.plk-sa.pl", "Na razie nieużywany, pociągi podaje Transitous", "PLK_KEY"),
]
FREE = [
    ("Samoloty", [("adsb.fi", "https://adsb.fi", "Pozycje samolotów"), ("adsb.lol", "https://adsb.lol", "Pozycje samolotów, zapas"),
                  ("adsbdb", "https://www.adsbdb.com", "Trasy lotów"), ("hexdb", "https://hexdb.io", "Trasy lotów, zapas"),
                  ("OpenSky", "https://opensky-network.org", "Godzina startu")]),
    ("Statki", [("Open Waters AIS", "https://openwaters.io/ais/", "Pozycje, szczegóły i historia statków"),
                ("Wikimedia Commons", "https://commons.wikimedia.org", "Zdjęcia statków"),
                ("UN/LOCODE", "https://github.com/datasets/un-locode", "Nazwy i położenie portów, plik na serwerze")]),
    ("Komunikacja i kolej", [("ZTM Poznań", "https://www.ztm.poznan.pl", "Tramwaje i autobusy"), ("mkuran.pl", "https://mkuran.pl/gtfs/", "Tramwaje i autobusy, Warszawa"),
                             ("ZTP Kraków", "https://gtfs.ztp.krakow.pl", "Tramwaje i autobusy"), ("MPK Wrocław", "https://mpk.wroc.pl", "Tramwaje i autobusy"),
                             ("Otwarte dane Wrocław", "https://open-data.cui.wroclaw.pl", "Rozkład jazdy"),
                             ("Łódź", "https://otwarte.miasto.lodz.pl", "Tramwaje i autobusy"), ("ZTM Gdańsk", "https://ckan.multimediagdansk.pl", "Tramwaje i autobusy"),
                             ("ZDiTM Szczecin", "https://www.zditm.szczecin.pl", "Tramwaje i autobusy"), ("Transitous", "https://transitous.org/sources/", "Pociągi i autokary")]),
    ("Pogoda", [("RainViewer", "https://www.rainviewer.com", "Deszcz"), ("IMGW", "https://danepubliczne.imgw.pl", "Temperatura, ostrzeżenia i stan rzek"),
                ("Open-Meteo", "https://open-meteo.com", "Wiatr i chmury, fale, pyłki"), ("NOAA AWC", "https://aviationweather.gov", "Pogoda na lotniskach")]),
    ("Okolica", [("Nextbike", "https://nextbike.net", "Rowery miejskie"), ("Mevo", "https://rowermevo.pl", "Rowery miejskie"), ("GIOŚ", "https://powietrze.gios.gov.pl", "Jakość powietrza"),
                 ("Sensor.Community", "https://sensor.community", "Czujniki mieszkańców"), ("Wikipedia", "https://pl.wikipedia.org", "Ciekawe miejsca"),
                 ("Open Charge Map", "https://openchargemap.org", "Ładowarki, przez Pumperly"), ("OpenStreetMap", "https://www.openstreetmap.org/copyright", "Stacje paliw i podkład mapy"),
                 ("LiftRadar", "https://liftradar.eu", "Narty"), ("iNaturalist", "https://www.inaturalist.org", "Zwierzęta i rośliny"), ("Radio Browser", "https://www.radio-browser.info", "Radio")]),
    ("Kamery i nasłuch", [("OpenStreetMap", "https://wiki.openstreetmap.org/wiki/Webcams", "Kamery na żywo w Europie"), ("Receiverbook", "https://www.receiverbook.de", "Publiczne odbiorniki radiowe"),
                          ("NASA", "https://www.youtube.com/@NASA/live", "Kamera na ISS")]),
    ("Ciekawostki i kosmos", [("SondeHub", "https://sondehub.org", "Balony meteorologiczne"), ("USGS", "https://earthquake.usgs.gov", "Trzęsienia ziemi"),
                              ("NASA EONET", "https://eonet.gsfc.nasa.gov", "Zjawiska na Ziemi"), ("Starport", "https://starport.im", "Zakłócenia GPS"),
                              ("kanari.io", "https://kanari.io", "Pożary z satelity"), ("CelesTrak", "https://celestrak.org", "Orbity satelitów"),
                              ("NOAA SWPC", "https://www.swpc.noaa.gov", "Zorza"), ("The Space Devs", "https://thespacedevs.com", "Starty rakiet")]),
    ("Mapa i wyszukiwarka", [("OpenFreeMap", "https://openfreemap.org", "Podkład mapy"), ("GeoNames", "https://www.geonames.org", "Nazwy miejscowości, CC BY 4.0"), ("Wikidata", "https://www.wikidata.org", "Liczba ludności"), ("OurAirports", "https://ourairports.com", "Lotniska")]),
]


class Bad(ValueError):
    """Błąd z tekstem, który można pokazać."""


def load():
    try:
        with open(FILE) as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


def get(name):
    try:
        saved = load().get(name)
    except ValueError:
        saved = None
    env = next((k[4] for k in KEYED if k[0] == name), None)
    return saved["key"] if saved else os.environ.get(env or "", "").strip()


def owner(user):
    return "*" in OWNERS or bool(user) and user.strip().lower() in OWNERS


def listing(user, notes={}):
    mine, saved = owner(user), load()
    def state(name, key, when=None):
        return {"set": bool(key), "tail": key[-4:] if key and mine else None, "saved": when, "note": notes.get(name)}
    keyed = [{"id": i, "name": n, "url": u, "what": w, **state(i, get(i), saved.get(i, {}).get("time")), "stored": i in saved} for i, n, u, w, _ in KEYED]
    own = [{"id": i, "name": s["name"], "what": "Zapisany na później, jeszcze niepodłączony do mapy", **state(i, s["key"], s["time"]), "stored": True}
           for i, s in saved.items() if s.get("name")] if mine else []
    return {"can": mine, "keys": keyed + own, "free": [{"group": g, "list": [{"name": n, "url": u, "what": w} for n, u, w in x]} for g, x in FREE]}


def save(d, check={}):
    """{id, key} zapisuje lub podmienia, pusty key usuwa, {name, key} dodaje klucz do nowego źródła."""
    if not isinstance(d, dict) or not all(isinstance(v, str) for v in d.values()):
        raise Bad("Nieprawidłowe dane")
    name, key, title = d.get("id", ""), d.get("key", "").strip(), " ".join(d.get("name", "").split())
    known = {k[0] for k in KEYED}
    if "…" in key or key.endswith("..."):
        raise Bad("Ten klucz jest ucięty. Skopiuj go w całości")
    if key and not re.fullmatch(r"[!-~]{8,500}", key):
        raise Bad("To nie wygląda na klucz")
    if not name and not (key and 0 < len(title) <= 60):
        raise Bad("Podaj nazwę źródła i klucz")
    if name and name not in known and name not in load():
        raise Bad("Nie ma takiego źródła")
    if key and name in check:
        check[name](key)               # zgłasza Bad, gdy źródło odrzuca klucz
    with lock:
        saved = load()
        if not name:
            if len(saved) >= 40:
                raise Bad("Za dużo zapisanych kluczy")
            name = "w" + str(1 + max([int(k[1:]) for k in saved if re.fullmatch(r"w\d+", k)] or [0]))
        if key:
            was = saved.get(name, {}).get("name") or (title if name not in known else None)
            saved[name] = {"key": key, "time": round(time.time()), **({"name": was} if was else {})}
        else:
            saved.pop(name, None)
        fd = os.open(FILE + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(saved, f)
        os.replace(FILE + ".new", FILE)
