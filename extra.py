"""Dodatkowe warstwy: pogoda, okolica i ciekawostki. Każda daje punkty w tym samym formacie:
id, lat, lon, name (tytuł karty), tag (krótki napis na mapie), lvl (0 spokojnie .. 5 groźnie), info (zdania na kartę).

Dane odświeża wątek w tle, więc ekran nigdy nie czeka na powolne urzędowe serwery dłużej niż za pierwszym razem.
"""
import json, math, os, tempfile, threading, time
from concurrent.futures import ThreadPoolExecutor


from city import get, km, stamp

STATE = os.environ.get("STATE_DIRECTORY", tempfile.gettempdir())


def number(x):
    try:
        x = float(x)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


def pl(x, digits=0):
    return f"{x:.{digits}f}".replace(".", ",").replace("-", "−")


def point(id, lat, lon, name, tag="", lvl=0, info=(), **more):
    return {"id": id, "lat": round(float(lat), 5), "lon": round(float(lon), 5), "name": name, "tag": tag, "lvl": lvl,
            "info": [x for x in info if x], **more}


def utc(text):              # IMGW podaje czas UTC bez strefy
    return stamp(f"{text}+00:00") if text else None


class Feed:
    """Dane z jednego źródła: ważne ttl sekund, po błędzie ponowna próba po retry, kopia na dysku."""

    def __init__(self, name, make, ttl, retry=120, keep=6 * 3600):
        self.name, self.make, self.ttl, self.retry, self.keep = name, make, ttl, retry, keep
        self.rows, self.time, self.tried, self.ok = [], 0, 0, True
        self.lock, self.ready = threading.Lock(), threading.Event()
        self.file = os.path.join(STATE, f"warstwa-{name}.json")
        try:
            with open(self.file) as f:
                old = json.load(f)
            self.rows, self.time = old["rows"], old["time"]
            self.tried = self.time
            self.ready.set()
        except (OSError, ValueError, KeyError):
            pass

    def refresh(self):
        try:
            self.rows, self.time, self.ok = list(self.make()), time.time(), True
            with open(self.file + ".new", "w") as f:
                json.dump({"rows": self.rows, "time": self.time}, f, ensure_ascii=False)
            os.replace(self.file + ".new", self.file)
        except Exception as e:
            self.ok = False
            print("Warstwa", self.name, type(e).__name__, e)
        self.ready.set()

    def get(self):
        now = time.time()
        with self.lock:
            due = now - self.time > self.ttl and now - self.tried > (self.retry if self.tried > self.time else 0)
            if due:
                self.tried = now
                threading.Thread(target=self.refresh, daemon=True).start()
        self.ready.wait(12)
        return self.rows if time.time() - self.time < self.keep else []


# ---------- pogoda ----------
IMGW = "https://danepubliczne.imgw.pl/api/data/"
SIDES = ["z północy", "z północnego wschodu", "ze wschodu", "z południowego wschodu", "z południa",
         "z południowego zachodu", "z zachodu", "z północnego zachodu"]


def weather():
    for s in json.loads(get(IMGW + "meteo", timeout=25)):
        t, seen = number(s.get("temperatura_powietrza")), utc(s.get("temperatura_powietrza_data"))
        if t is None or not seen or time.time() - seen > 3 * 3600 or not s.get("lat"):
            continue
        wind, deg, gust = (number(s.get(k)) for k in ("wiatr_srednia_predkosc", "wiatr_kierunek", "wiatr_poryw_10min"))
        wet, rain = number(s.get("wilgotnosc_wzgledna")), number(s.get("opad_10min"))
        info = [wind is not None and f"Wiatr {pl(wind * 3.6)} km/h" + (f" {SIDES[round(deg / 45) % 8]}" if deg is not None and wind > .5 else "")
                + (f", w porywach {pl(gust * 3.6)} km/h" if gust and gust > wind else ""),
                rain is not None and (f"Opad {pl(rain, 1)} mm w 10 minut" if rain > 0 else "Bez opadów"),
                wet is not None and f"Wilgotność {pl(wet)}%"]
        yield point("temp:" + s["kod_stacji"], s["lat"], s["lon"], s["nazwa_stacji"].title(), f"{pl(t)}°", 0, info,
                    val=t, wind=wind, deg=deg, seen=seen)


# środek województwa: ostrzeżenia są dla powiatów, a pokazujemy je zbiorczo
LANDS = {"02": ("dolnośląskie", 51.05, 16.4), "04": ("kujawsko-pomorskie", 53.05, 18.5), "06": ("lubelskie", 51.2, 22.9),
         "08": ("lubuskie", 52.2, 15.3), "10": ("łódzkie", 51.6, 19.4), "12": ("małopolskie", 49.85, 20.3),
         "14": ("mazowieckie", 52.35, 21.1), "16": ("opolskie", 50.6, 17.9), "18": ("podkarpackie", 49.95, 22.2),
         "20": ("podlaskie", 53.25, 22.9), "22": ("pomorskie", 54.15, 18.0), "24": ("śląskie", 50.3, 19.0),
         "26": ("świętokrzyskie", 50.75, 20.8), "28": ("warmińsko-mazurskie", 53.85, 20.8),
         "30": ("wielkopolskie", 52.3, 17.2), "32": ("zachodniopomorskie", 53.6, 15.5)}


def day(text):              # 2026-12-26 22:00:00 -> 26.12 22:00
    return f"{text[8:10]}.{text[5:7]} {text[11:16]}"


def warnings():
    lands = {}
    for w in json.loads(get(IMGW + "warningsmeteo", timeout=25)):
        if not isinstance(w, dict) or not w.get("teryt"):
            continue
        for code in {str(t)[:2] for t in w["teryt"]} & LANDS.keys():
            n = sum(str(t)[:2] == code for t in w["teryt"])
            lands.setdefault(code, []).append((int(w.get("stopien") or 1), w, n))
    for code, list_ in lands.items():
        name, lat, lon = LANDS[code]
        list_.sort(key=lambda x: -x[0])
        info = [f"{w['nazwa_zdarzenia']}, stopień {lvl}, powiatów: {n}. Od {day(w['obowiazuje_od'])} do {day(w['obowiazuje_do'])}. {w['tresc']}"
                for lvl, w, n in list_[:3]]
        yield point("warn:" + code, lat, lon, "Ostrzeżenia: " + name, list_[0][1]["nazwa_zdarzenia"], 1 + list_[0][0], info)


# ---------- okolica ----------
def mevo():
    base = "https://gbfs.urbansharing.com/rowermevo.pl/station_"
    now = {s["station_id"]: s for s in json.loads(get(base + "status.json"))["data"]["stations"]}
    for s in json.loads(get(base + "information.json"))["data"]["stations"]:
        n = (now.get(s["station_id"]) or {}).get("num_bikes_available") or 0
        yield point("bike:mevo" + s["station_id"], s["lat"], s["lon"], s["name"], str(n), 0,
                    ["Mevo", f"Rowery do wypożyczenia: {n}"], val=n)


def bikes():
    try:
        yield from mevo()
    except Exception as e:      # brak jednego systemu nie zabiera pozostałych
        print("Mevo", type(e).__name__)
    data = json.loads(get("https://maps2.nextbike.net/maps/nextbike-live.json?countries=pl", timeout=30))
    for system in data["countries"]:
        for town in system["cities"]:
            for p in town["places"]:
                if p.get("bike") or not p.get("lat"):      # pojedyncze rowery poza stacjami pomijamy
                    continue
                n = p.get("bikes_available_to_rent", p.get("bikes")) or 0
                free = p.get("free_racks")
                yield point(f"bike:{p['uid']}", p["lat"], p["lng"], p.get("name") or "Stacja rowerowa", str(n), 0,
                            [system.get("name"), f"Rowery do wypożyczenia: {n}", free is not None and f"Wolne stojaki: {free}"], val=n)


def rivers():
    for s in json.loads(get(IMGW + "hydro", timeout=25)):
        cm, seen = number(s.get("stan_wody")), utc(s.get("stan_wody_data_pomiaru"))
        if cm is None or not seen or time.time() - seen > 12 * 3600 or not s.get("lat"):
            continue
        warn, alarm = number(s.get("stan_ostrzegawczy")), number(s.get("stan_alarmowy"))
        lvl = 4 if alarm and cm >= alarm else 2 if warn and cm >= warn else 0
        t, flow = number(s.get("temperatura_wody")), number(s.get("przeplyw"))
        info = [["", "", "Powyżej stanu ostrzegawczego", "", "Powyżej stanu alarmowego"][lvl],
                alarm and warn and f"Ostrzegawczy {pl(warn)} cm, alarmowy {pl(alarm)} cm",
                flow is not None and f"Przepływ {pl(flow, 1)} m³/s", t is not None and f"Woda {pl(t, 1)}°C"]
        yield point("river:" + s["id_stacji"], s["lat"], s["lon"], f"{s['rzeka']}, {s['stacja']}", f"{pl(cm)} cm", lvl, info, seen=seen)


GIOS = "https://api.gios.gov.pl/pjp-api/v1/rest/"
smog, smog_busy = {}, set()          # numer stacji -> (czas, ocena, nazwa oceny, godzina pomiaru)
smog_pool = ThreadPoolExecutor(3)


def smog_stations():
    for s in json.loads(get(GIOS + "station/findAll?size=500", timeout=25))["Lista stacji pomiarowych"]:
        yield point(f"smog:{s['Identyfikator stacji']}", s["WGS84 φ N"], s["WGS84 λ E"], s["Nazwa stacji"], key=s["Identyfikator stacji"])


def smog_ask(key):
    try:
        a = json.loads(get(f"{GIOS}aqindex/getIndex/{key}", timeout=20))["AqIndex"]
        smog[key] = (time.time(), a.get("Wartość indeksu"), a.get("Nazwa kategorii indeksu"),
                     next((v for k, v in a.items() if k.startswith("Data danych") and v), None))
    except Exception as e:
        print("GIOŚ", key, type(e).__name__)
        smog[key] = (time.time() - 2400, *(smog.get(key) or (0, None, None, None))[1:])   # następna próba za 10 minut
    finally:
        smog_busy.discard(key)


def smog_near(rows):
    """Ocena jest osobnym zapytaniem dla każdej stacji, więc pytamy tylko o najbliższe środka i w tle."""
    out, wait = [], 0
    for s in rows[:40]:
        hit = smog.get(s["key"])
        if not hit or time.time() - hit[0] > 3000:
            wait += not hit
            if s["key"] not in smog_busy:
                smog_busy.add(s["key"])
                smog_pool.submit(smog_ask, s["key"])
        if hit and hit[1] is not None and hit[1] >= 0:
            out.append({**{k: v for k, v in s.items() if k != "key"}, "lvl": int(hit[1]), "tag": hit[2],
                        "info": [f"Jakość powietrza: {hit[2].lower()}", hit[3] and f"Pomiar z godziny {hit[3][11:16]}"]})
    return out, wait


# ---------- ciekawostki ----------
def sondes():
    for nr, s in json.loads(get("https://api.v2.sondehub.org/sondes?lat=52.1&lon=19.3&distance=650000&last=5400", timeout=25)).items():
        up, seen = number(s.get("vel_v")), stamp(s.get("datetime"))
        if number(s.get("alt")) is None or not seen:
            continue
        high = s["alt"] / 1000
        yield point("sonde:" + nr, s["lat"], s["lon"], "Balon meteorologiczny", f"{pl(high, 1)} km", 0,
                    [f"Sonda {s.get('type', '')} {nr}", up is not None and (f"Wznosi się {pl(up)} m/s" if up > 1 else f"Opada {pl(-up)} m/s" if up < -1 else "Prawie nie zmienia wysokości"),
                     number(s.get("temp")) is not None and f"Na tej wysokości jest {pl(s['temp'])}°C"],
                    seen=seen, up=up, link="https://sondehub.org/" + nr)


def quakes():
    for f in json.loads(get("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson", timeout=20))["features"]:
        p, (lon, lat, deep) = f["properties"], f["geometry"]["coordinates"]
        m = number(p.get("mag"))
        if m is None:
            continue
        yield point("quake:" + f["id"], lat, lon, "Trzęsienie ziemi", pl(m, 1), 5 if m >= 7 else 4 if m >= 6 else 3 if m >= 5 else 2 if m >= 4 else 1,
                    [f"Magnituda {pl(m, 1)}", p.get("place"), deep is not None and f"Głębokość {pl(deep)} km", p.get("tsunami") and "Możliwe tsunami, sprawdź komunikaty"],
                    val=m, seen=p["time"] / 1000, link=p.get("url"))


NATURE = {"wildfires": "Pożar", "severeStorms": "Cyklon lub silna burza", "volcanoes": "Wulkan", "seaLakeIce": "Góra lodowa",
          "floods": "Powódź", "landslides": "Osuwisko", "drought": "Susza", "dustHaze": "Pył w powietrzu", "snow": "Śnieżyca",
          "tempExtremes": "Skrajna temperatura", "waterColor": "Zmiana barwy wody", "manmade": "Zdarzenie wywołane przez ludzi"}


def nature():
    for e in json.loads(get("https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=20", timeout=30))["events"]:
        kind = e["categories"][0]["id"]
        if kind == "earthquakes" or not e.get("geometry"):       # trzęsienia mają własną warstwę
            continue
        last = e["geometry"][-1]
        spot = last["coordinates"]
        while isinstance(spot[0], list):
            spot = spot[0]
        path = [[g["coordinates"][1], g["coordinates"][0]] for g in e["geometry"] if g["type"] == "Point"][-40:]
        yield point("nature:" + e["id"], spot[1], spot[0], NATURE.get(kind, "Zjawisko"), NATURE.get(kind, "Zjawisko").split()[0], 3 if kind != "seaLakeIce" else 1,
                    [e["title"]], kind=kind, seen=stamp(last["date"]), path=path if len(path) > 1 else None,
                    link=(e.get("sources") or [{}])[0].get("url"))


def aurora():
    last = json.loads(get("https://services.swpc.noaa.gov/json/planetary_k_index_1m.json", timeout=20))[-1]
    yield {"kp": last["estimated_kp"], "seen": stamp(last["time_tag"] + "+00:00")}


FEEDS = {
    "temp": Feed("temp", weather, 600), "warn": Feed("warn", warnings, 900),
    "bike": Feed("bike", bikes, 300, retry=900, keep=3600), "river": Feed("river", rivers, 900),
    "smog": Feed("smog", smog_stations, 7 * 86400, keep=1e9), "sonde": Feed("sonde", sondes, 60, keep=1800),
    "quake": Feed("quake", quakes, 300), "nature": Feed("nature", nature, 3600, keep=86400),
    "aurora": Feed("aurora", aurora, 600),
}
NEAR = {}                   # warstwy zależne od miejsca: funkcja(lat, lon, r) -> (punkty, ile jeszcze czeka)
MORE = {}                   # punkty dokładane do warstwy z drugiego źródła: funkcja(lat, lon, r)
MOST = 500                  # tyle punktów jednej warstwy wysyłamy najwyżej


def points(layer, lat, lon, r):
    if layer in NEAR:
        rows, wait = NEAR[layer](lat, lon, r)
        return {"items": rows[:MOST], "ok": True, "total": len(rows), "wait": wait}
    feed = FEEDS[layer]
    rows = feed.get()
    if layer == "aurora":
        return {"items": rows, "ok": feed.ok}
    rows = sorted(((km(lat, lon, p["lat"], p["lon"]), p) for p in rows), key=lambda x: x[0])
    rows = [p for d, p in rows if d <= r]
    rows = MORE[layer](lat, lon, r) + rows if layer in MORE else rows
    wait = int(not feed.ready.is_set())     # pierwsze pobranie jeszcze trwa
    if layer == "smog":
        rows, wait = smog_near(rows)
    total = len(rows)
    if total > MOST:        # najpierw to, co groźne, potem równo z całego obszaru
        hot = [p for p in rows if p["lvl"] > 1][:MOST]
        calm = [p for p in rows if p["lvl"] <= 1]
        step = len(calm) / max(1, MOST - len(hot))
        rows = hot + [calm[int(i * step)] for i in range(MOST - len(hot)) if int(i * step) < len(calm)]
    return {"items": rows, "ok": feed.ok, "total": total, "wait": wait}
