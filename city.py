"""Pojazdy komunikacji miejskiej na żywo. Każde miasto ma inny format, tu wychodzi z nich jeden.

Numer linii, kierunek i godziny na przystankach w Poznaniu, Krakowie i Łodzi są tylko w rozkładzie
(GTFS), więc raz na dobę pobieramy go w tle do małej bazy SQLite. Bez niej pojazdy i tak widać.
"""
import csv, io, json, math, os, re, sqlite3, struct, tempfile, threading, time, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

AGENT = f"woda-powietrze-kosmos/0.7 ({os.environ.get('KONTAKT') or 'projekt domowy, niekomercyjny'})"      # KONTAKT: adres strony lub repozytorium, o który proszą źródła
DB = os.path.join(os.environ.get("STATE_DIRECTORY", tempfile.gettempdir()), "rozklady.db")
TTL = 12            # tyle sekund odpowiedź miasta służy wszystkim ekranom
STALE = 120         # gdy miasto nie odpowiada, tyle pokazujemy ostatni stan
OLD = 600           # pojazd bez nowej pozycji od 10 minut pomijamy
REACH = 80          # km od centrum; dalej to błąd GPS


def get(url, data=None, timeout=10):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.read()


def km(a, b, c, d):
    a, b, c, d = map(math.radians, (a, b, c, d))
    h = math.sin((c - a) / 2) ** 2 + math.cos(a) * math.cos(c) * math.sin((d - b) / 2) ** 2
    return 12742 * math.asin(min(1, math.sqrt(h)))


# ---------- GTFS-Realtime (protobuf) bez bibliotek ----------
def fields(b):
    """Kolejne pola wiadomości protobuf jako pary (numer, wartość)."""
    i, end = 0, len(b)

    def varint():
        nonlocal i
        shift = value = 0
        while True:
            c = b[i]
            i += 1
            value |= (c & 127) << shift
            if c < 128:
                return value
            shift += 7

    while i < end:
        key = varint()
        kind = key & 7
        if kind == 0:
            value = varint()
        elif kind in (1, 5):
            n = 8 if kind == 1 else 4
            value = b[i:i + n]
            i += n
        elif kind == 2:
            n = varint()
            value = b[i:i + n]
            i += n
        else:
            raise ValueError("nieznany typ pola")
        yield key >> 3, value


def realtime(raw):
    num = lambda x: None if x is None else struct.unpack("<f", x)[0]
    word = lambda x: (x or b"").decode("utf-8", "replace")
    for nr, entity in fields(raw):
        if nr != 2:
            continue
        body = dict(fields(entity)).get(4)
        if not body:
            continue
        v = dict(fields(body))
        pos, trip, who = (dict(fields(v.get(k, b""))) for k in (2, 1, 8))
        if 1 not in pos or 2 not in pos:
            continue
        speed = num(pos.get(5))
        yield {"nr": word(who.get(2)) or word(who.get(1)), "key": word(who.get(1)) or word(dict(fields(entity)).get(1)),
               "trip": word(trip.get(1)), "route": word(trip.get(5)),
               "at": v.get(3), "lat": num(pos[1]), "lon": num(pos[2]), "track": num(pos.get(3)),
               "kmh": None if speed is None else speed * 3.6, "seen": v.get(5)}


# ---------- rozkłady: linia i kierunek ----------
def poznan_plan():
    """Poznań wydaje osobny plik na każdy okres, a domyślny bywa dopiero na jutro."""
    page = get("https://www.ztm.poznan.pl/otwarte-dane/gtfsfiles/", timeout=20).decode("utf-8", "replace")
    today = datetime.now(ZoneInfo("Europe/Warsaw")).strftime("%Y%m%d")
    good = [f for f in re.findall(r"file=(\d{8}_\d{8})\.zip", page) if f[:8] <= today <= f[9:]]
    return "https://www.ztm.poznan.pl/pl/dla-deweloperow/getGTFSFile" + (f"/?file={max(good)}.zip" if good else "")


PLANS = {
    "poz": poznan_plan,
    "krT": "https://gtfs.ztp.krakow.pl/GTFS_KRK_T.zip",
    "krA": "https://gtfs.ztp.krakow.pl/GTFS_KRK_A.zip",
    "lod": "https://otwarte.miasto.lodz.pl/wp-content/uploads/2025/06/GTFS.zip",
}


def base():
    db = sqlite3.connect(DB, timeout=20)
    db.executescript("""create table if not exists trips(plan, trip, route, head, primary key(plan, trip)) without rowid;
        create table if not exists routes(plan, route, line, tram, primary key(plan, route)) without rowid;
        create table if not exists stops(plan, nr, stop, name, primary key(plan, nr)) without rowid;
        create table if not exists times(plan, trip, list, primary key(plan, trip)) without rowid;
        create table if not exists plans(plan primary key, time, url);""")
    return db


STEP = struct.Struct("<HHH")       # numer przystanku na trasie, numer w tabeli stops, minuta odjazdu od północy


def store_times(db, plan, z):
    """Godziny na przystankach: jeden krótki zapis na kurs, bo wierszy w paczce bywa ponad milion."""
    text = lambda n: csv.reader(io.TextIOWrapper(z.open(n), "utf-8-sig", newline=""))
    rows = text("stops.txt")
    head = next(rows)
    i, j = head.index("stop_id"), head.index("stop_name")
    stops = {}
    for r in rows:
        if r and r[i] not in stops:
            stops[r[i]] = len(stops), r[j]
    db.executemany("insert into stops values(?,?,?,?)", ((plan, nr, stop, name) for stop, (nr, name) in stops.items()))

    def put(trip, data):
        old = db.execute("select list from times where plan=? and trip=?", (plan, trip)).fetchone()
        db.execute("insert or replace into times values(?,?,?)", (plan, trip, (old[0] if old else b"") + bytes(data)))

    rows = text("stop_times.txt")
    head = next(rows)
    t, d, a, s, q = (head.index(k) for k in ("trip_id", "departure_time", "arrival_time", "stop_id", "stop_sequence"))
    trip, data = None, bytearray()
    for r in rows:
        if not r or r[s] not in stops or not (r[d] or r[a]):
            continue
        if r[t] != trip:
            if trip is not None:
                put(trip, data)
            trip, data = r[t], bytearray()
        h, m = (r[d] or r[a]).split(":")[:2]
        data += STEP.pack(int(r[q]), stops[r[s]][0], int(h) * 60 + int(m))
    if trip is not None:
        put(trip, data)


def store_plan(plan, path, url=""):
    """Wczytuje z paczki GTFS tylko to, co potrzebne, wiersz po wierszu."""
    db = base()
    try:
        with zipfile.ZipFile(path) as z, db:
            read = lambda n: csv.DictReader(io.TextIOWrapper(z.open(n), "utf-8-sig", newline=""))
            db.execute("delete from trips where plan=?", (plan,))
            db.execute("delete from routes where plan=?", (plan,))
            db.executemany("insert or replace into routes values(?,?,?,?)", (
                (plan, r["route_id"], r["route_short_name"] or r["route_id"], int(r["route_type"] in ("0", "900")))
                for r in read("routes.txt")))
            db.executemany("insert or replace into trips values(?,?,?,?)", (
                (plan, r["trip_id"], r["route_id"], r.get("trip_headsign") or "") for r in read("trips.txt")))
            db.execute("delete from stops where plan=?", (plan,))
            db.execute("delete from times where plan=?", (plan,))
            if {"stops.txt", "stop_times.txt"} <= set(z.namelist()):
                store_times(db, plan, z)
            db.execute("insert or replace into plans values(?,?,?)", (plan, time.time(), url))
    finally:
        db.close()


def db_has_times(plan):
    db = base()
    try:
        return bool(db.execute("select 1 from times where plan=? limit 1", (plan,)).fetchone())
    finally:
        db.close()


def refresh_plans():
    for plan, url in PLANS.items():
        try:
            url = url() if callable(url) else url
            db = base()
            db.execute("pragma journal_mode=wal")      # zapis trwa długo, a czytać trzeba w tym czasie
            row = db.execute("select time, url from plans where plan=?", (plan,)).fetchone()
            db.close()
            full = db_has_times(plan)
            if row and full and row[1] == url and time.time() - row[0] < 20 * 3600:
                continue
            with tempfile.TemporaryFile(dir=os.path.dirname(DB)) as f:
                req = urllib.request.Request(url, headers={"User-Agent": AGENT})
                with urllib.request.urlopen(req, timeout=60) as res:
                    while chunk := res.read(1 << 18):
                        f.write(chunk)
                        if f.tell() > 90e6:
                            raise ValueError("za duży plik")
                f.seek(0)
                store_plan(plan, f, url)
        except Exception as e:
            print("Rozkład", plan, type(e).__name__, e)


def keep_plans_fresh():
    while True:
        refresh_plans()
        time.sleep(3600)


def with_plan(plan, rows):
    db = base()
    try:
        lines = {r: (line, tram) for r, line, tram in db.execute("select route, line, tram from routes where plan=?", (plan,))}
        for v in rows:
            hit = db.execute("select route, head from trips where plan=? and trip=?", (plan, v["trip"])).fetchone()
            route = v["route"] or (hit[0] if hit else "")
            line, tram = lines.get(route, (route, None))
            v.update(line=line, tram=tram, head=(hit[1] if hit else "").strip(" /"))
            yield v
    finally:
        db.close()


# ---------- miasta ----------
def small_number(line, top=100):
    return line.isdigit() and int(line) < top


def vehicle(key, line, tram, lat, lon, **more):
    return {"key": str(key), "line": str(line or "").upper(), "type": "tram" if tram else "bus", "lat": lat, "lon": lon, **more}


def from_gtfs(plan, url, tram=None):
    for v in with_plan(plan, realtime(get(url))):
        is_tram = tram if tram is not None else v["tram"] if v["tram"] is not None else small_number(v["line"])
        # w Poznaniu etykieta to linia/brygada, a numer boczny jest w identyfikatorze
        yield vehicle(v["key"], v["line"], is_tram, v["lat"], v["lon"], track=v["track"], kmh=v["kmh"], seen=v["seen"],
                      head=v["head"], nr=v["key"] if "/" in v["nr"] else v["nr"], ride=(plan, v["trip"], v["at"]))


def poznan():
    return from_gtfs("poz", "https://www.ztm.poznan.pl/pl/dla-deweloperow/getGtfsRtFile?file=vehicle_positions.pb")


def krakow():
    yield from from_gtfs("krT", "https://gtfs.ztp.krakow.pl/VehiclePositions_T.pb", True)
    yield from from_gtfs("krA", "https://gtfs.ztp.krakow.pl/VehiclePositions_A.pb", False)


def lodz():
    return from_gtfs("lod", "https://otwarte.miasto.lodz.pl/wp-content/uploads/2025/06/vehicle_positions.bin")


def stamp(text):
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()
    except (AttributeError, ValueError):
        return None


def warszawa():
    for v in json.loads(get("https://mkuran.pl/gtfs/warsaw/vehicles.json"))["positions"]:
        part = str(v.get("trip_id") or "").split(":")
        line = part[1] if len(part) > 1 else str(v["id"]).split("/")[1]
        yield vehicle(v.get("side_number") or v["id"], line, small_number(line, 80), v["lat"], v["lon"],
                      track=v.get("bearing"), nr=v.get("side_number"), seen=stamp(v.get("timestamp")))


def gdansk():
    for v in json.loads(get("https://ckan2.multimediagdansk.pl/gpsPositions?v=2"))["vehicles"]:
        line = str(v.get("routeShortName") or "")
        yield vehicle(v["vehicleId"], line, small_number(line), v["lat"], v["lon"], track=v.get("direction"), kmh=v.get("speed"),
                      head=v.get("headsign"), delay=v.get("delay"), nr=v.get("vehicleCode"), seen=stamp(v.get("generated")))


def szczecin():
    for v in json.loads(get("https://www.zditm.szczecin.pl/api/v1/vehicles"))["data"]:
        late = v.get("punctuality")         # minuty, minus oznacza spóźnienie
        yield vehicle(v["vehicle_id"], v.get("line_number"), v.get("vehicle_type") == "tram", v["latitude"], v["longitude"],
                      track=v.get("bearing"), kmh=v.get("velocity"), head=v.get("direction"), nr=v.get("vehicle_number"),
                      model=v.get("vehicle_model"), next=v.get("next_stop"), delay=None if late is None else -60 * late,
                      seen=stamp(v.get("updated_at")))


# nieoficjalny adres mapy MPK: trzeba wymienić linie, o które pytamy; nieznane pomija
WRO = urlencode([("busList[tram][]", n) for n in range(1, 50)] + [("busList[bus][]", n) for n in range(100, 1000)]
                + [("busList[bus][]", c) for c in "acdkn"]).encode()


def wroclaw():
    for v in json.loads(get("https://mpk.wroc.pl/bus_position", WRO)):
        yield vehicle(v["k"], v["name"], v["type"] == "tram", v["x"], v["y"])


CITIES = {
    "poz": ("Poznań", 52.408, 16.934, poznan), "waw": ("Warszawa", 52.232, 21.006, warszawa),
    "krk": ("Kraków", 50.062, 19.938, krakow), "wro": ("Wrocław", 51.110, 17.032, wroclaw),
    "lod": ("Łódź", 51.770, 19.457, lodz), "gda": ("Gdańsk", 54.372, 18.620, gdansk),
    "szc": ("Szczecin", 53.429, 14.553, szczecin),
}
state = {c: {"time": 0, "tried": 0, "rows": [], "ok": True, "lock": threading.Lock()} for c in CITIES}
pool = ThreadPoolExecutor(4)


def clean(city, v, now):
    """Jeden pojazd w formacie dla ekranu albo None, gdy dane są stare lub błędne."""
    _, lat, lon, _ = CITIES[city]
    try:
        seen = min(now, float(v.get("seen") or now))
        if not v["line"] or now - seen > OLD or km(lat, lon, v["lat"], v["lon"]) > REACH:
            return None
        out = {"id": f"{city}:{v['type'][0]}{v['key']}", "city": city, "line": v["line"], "type": v["type"],
               "lat": round(v["lat"], 5), "lon": round(v["lon"], 5), "seen": seen}
        if v.get("track") is not None:
            out["track"] = round(v["track"]) % 360
        if v.get("kmh") is not None:
            out["kmh"] = round(v["kmh"])
        if v.get("ride") and v["ride"][1]:
            out["ride"] = v["ride"]
        for k in ("head", "nr", "model", "next", "delay"):
            if v.get(k) not in (None, ""):
                out[k] = v[k]
        return out
    except (TypeError, ValueError, KeyError):
        return None


def load(city):
    s = state[city]
    with s["lock"]:
        now = time.time()
        if now - s["tried"] >= TTL:
            s["tried"] = now
            try:
                rows = [x for x in (clean(city, v, now) for v in CITIES[city][3]()) if x]
                s.update(rows=rows, time=now, ok=True)
            except Exception as e:
                s["ok"] = False
                print("Miasto", city, type(e).__name__, e)
                if now - s["time"] > STALE:
                    s["rows"] = []
        return s["rows"], s["ok"]


def near(lat, lon, r):
    """Pojazdy w promieniu r km od punktu, tylko z miast, które ten promień obejmuje."""
    wanted = [c for c, (_, a, b, _) in CITIES.items() if km(lat, lon, a, b) < r + 25]
    out, broken = [], []
    for c, (rows, ok) in zip(wanted, pool.map(load, wanted)):
        now = time.time()
        out += [{**{k: x for k, x in v.items() if k not in ("seen", "ride")}, "age": round(max(0, now - v["seen"]))}
                for v in rows if km(lat, lon, v["lat"], v["lon"]) <= r]
        if not ok:
            broken.append(CITIES[c][0])
    return {"vehicles": out, "cities": wanted, "broken": broken}


# ---------- rozkład jednego kursu ----------
UPDATES = {
    "poz": "https://www.ztm.poznan.pl/pl/dla-deweloperow/getGtfsRtFile?file=trip_updates.pb",
    "krT": "https://gtfs.ztp.krakow.pl/TripUpdates_T.pb", "krA": "https://gtfs.ztp.krakow.pl/TripUpdates_A.pb",
    "lod": "https://otwarte.miasto.lodz.pl/wp-content/uploads/2025/06/trip_updates.bin",
}
feeds = {p: {"time": 0, "raw": b"", "lock": threading.Lock()} for p in UPDATES}


def updates(plan):
    f = feeds[plan]
    with f["lock"]:
        if time.time() - f["time"] >= 15:
            f["time"] = time.time()
            try:
                f["raw"] = get(UPDATES[plan])
            except Exception as e:
                f["raw"] = b""
                print("Opóźnienia", plan, type(e).__name__)
        return f["raw"]


def signed(n):
    return n - (1 << 64) if n >> 63 else n


def forecast(raw, trip):
    """Zmiany w kursie: lista (numer na trasie, przystanek, opóźnienie w sekundach, godzina), brakujące pola to None."""
    out = []
    for nr, entity in fields(raw):
        if nr != 2 or trip.encode() not in entity:
            continue
        body = dict(fields(entity)).get(3)
        if not body or dict(fields(dict(fields(body)).get(1, b""))).get(1, b"").decode() != trip:
            continue
        for k, stop in fields(body):
            if k == 2:
                s = dict(fields(stop))
                event = {**dict(fields(s.get(2, b""))), **{a: b for a, b in fields(s.get(3, b"")) if b}}
                late = event.get(1)
                out.append((s.get(1), s.get(4, b"").decode() or None, None if late is None else signed(late), event.get(2) or None))
    return out


def midnight(minute, now):
    """Początek doby rozkładowej. Kurs po północy ma godziny 24 i dalej, więc należy do wczoraj."""
    day = datetime.fromtimestamp(now, ZoneInfo("Europe/Warsaw")).replace(hour=0, minute=0, second=0, microsecond=0)
    days = [(day - timedelta(days=n)).timestamp() for n in (0, 1)]
    return min(days, key=lambda t: abs(t + minute * 60 - now))


def ride(id, now=None):
    """Przystanki kursu z godzinami z rozkładu, opóźnieniem i najbliższym przystankiem."""
    now = now or time.time()
    v = next((v for v in state.get(id.split(":")[0], {"rows": []})["rows"] if v["id"] == id), None)
    if not v or not v.get("ride"):
        return {"stops": []}
    plan, trip, at = v["ride"]
    db = base()
    try:
        row = db.execute("select list from times where plan=? and trip=?", (plan, trip)).fetchone()
        steps = sorted(STEP.iter_unpack(row[0])) if row else []
        names = {n: db.execute("select stop, name from stops where plan=? and nr=?", (plan, n)).fetchone() for _, n, _ in steps}
    finally:
        db.close()
    if not steps:
        return {"stops": []}
    news = forecast(updates(plan), trip)
    start = midnight(steps[len(steps) // 2][2], now)
    stops, late, first = [], None, None
    for seq, n, minute in steps:
        plan_at = start + minute * 60
        for s, stop, delay, when in news:
            if s == seq or s is None and stop == names[n][0]:
                late = delay if delay is not None else when - plan_at if when else late
                first = seq if first is None else first
        stops.append({"name": names[n][1], "plan": plan_at, "late": late, "seq": seq})
    known = [s["late"] for s in stops if s["late"] is not None]
    if at is None:
        at = first if first is not None else next((s["seq"] for s in stops if s["plan"] >= now), steps[-1][0])
    ahead = [s for s in stops if s["seq"] >= at] or stops[-1:]
    delay = next((s["late"] for s in ahead if s["late"] is not None), known[-1] if known else None)
    if ahead[0] is stops[0] and (delay or 0) < 0:       # czeka na pętli, a nie odjeżdża przed czasem
        delay = 0
        for s in ahead:
            s["late"] = max(0, s["late"] or 0)
    return {"delay": None if delay is None else round(delay), "total": len(stops),
            "stops": [{"name": s["name"], "plan": round(s["plan"]), "at": round(s["plan"] + (s["late"] if s["late"] is not None else delay or 0))} for s in ahead]}
