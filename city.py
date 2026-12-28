"""Pojazdy komunikacji miejskiej na żywo. Każde miasto ma inny format, tu wychodzi z nich jeden.

Kierunek i godziny na przystankach są tylko w rozkładzie (GTFS), więc raz na dobę osobny proces
wczytuje go do małej bazy SQLite. Bez niej pojazdy i tak widać.
"""
import csv, io, json, math, os, re, sqlite3, struct, subprocess, sys, tempfile, threading, time, urllib.request, zipfile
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


def bearing(a, b, c, d):
    return math.degrees(math.atan2((d - b) * math.cos(math.radians(a)), c - a)) % 360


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


def wroclaw_plan():
    """Pliki są na liście, data w nazwie mówi, od kiedy rozkład obowiązuje. Bierzemy ostatni, który już ruszył."""
    page = get(WRO_PLANS + "/hdb/ft/6/", timeout=20).decode("utf-8", "replace")
    today, good = datetime.now(ZoneInfo("Europe/Warsaw")).strftime("%Y%m%d"), []
    for row in re.findall(r"<tr.*?</tr>", page, re.S):
        name, link = re.search(r"GTFS_(\d\d)(\d\d)(20\d\d)\b", row), re.search(r"/hdb/download/(\d+)/", row)
        if name and link and "nieznane" not in row and name[3] + name[2] + name[1] <= today:
            good.append((name[3] + name[2] + name[1], int(link[1])))
    return f"{WRO_PLANS}/hdb/download/{max(good)[1]}/"


WRO_PLANS = "https://open-data.cui.wroclaw.pl"
PLANS = {
    "poz": poznan_plan,
    "krT": "https://gtfs.ztp.krakow.pl/GTFS_KRK_T.zip",
    "krA": "https://gtfs.ztp.krakow.pl/GTFS_KRK_A.zip",
    "lod": "https://otwarte.miasto.lodz.pl/wp-content/uploads/2025/06/GTFS.zip",
    "gda": "https://ckan.multimediagdansk.pl/dataset/c24aa637-3619-4dc2-a171-a23eec8f2172/resource/30e783e4-2bec-4a7d-bb22-ee3e3b26ca96/download/gtfsgoogle.zip",
    "szc": "https://www.zditm.szczecin.pl/storage/gtfs/gtfs.zip",
    "wro": wroclaw_plan,
    "waw": "https://mkuran.pl/gtfs/warsaw.zip",
}


def base():
    db = sqlite3.connect(DB, timeout=20)
    db.executescript("""create table if not exists trips(plan, trip, route, head, primary key(plan, trip)) without rowid;
        create table if not exists routes(plan, route, line, tram, primary key(plan, route)) without rowid;
        create table if not exists places(plan, nr, stop, name, lat, lon, primary key(plan, nr)) without rowid;
        create table if not exists runs(plan, trip, service, list, primary key(plan, trip)) without rowid;
        create table if not exists days(plan, service, day, primary key(plan, service, day)) without rowid;
        create table if not exists plans(plan primary key, time, url);""")
    return db


STEP = struct.Struct("<HHH")       # numer przystanku na trasie, numer w tabeli places, minuta odjazdu od północy


def table(z, name):
    """Wiersze pliku z paczki jako krotki wybranych kolumn: table(z, "stops.txt")("stop_id", "stop_name")."""
    rows = csv.reader(io.TextIOWrapper(z.open(name), "utf-8-sig", newline=""))
    head = next(rows)

    def pick(*names):
        at = [head.index(n) if n in head else None for n in names]
        for r in rows:
            if r:
                yield [r[i] if i is not None and i < len(r) else "" for i in at]
    return pick


def service_days(z):
    """Które kursy jeżdżą od wczoraj do pojutrza: {service_id: {data}}."""
    today = datetime.now(ZoneInfo("Europe/Warsaw")).date()
    near = [today + timedelta(days=n) for n in (-1, 0, 1, 2)]
    out, files = {}, set(z.namelist())
    if "calendar.txt" in files:
        week = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
        for service, a, b, *on in table(z, "calendar.txt")("service_id", "start_date", "end_date", *week):
            for d in near:
                if a <= d.strftime("%Y%m%d") <= b and on[d.weekday()] == "1":
                    out.setdefault(service, set()).add(d.strftime("%Y%m%d"))
    if "calendar_dates.txt" in files:
        days = {d.strftime("%Y%m%d") for d in near}
        for service, day, kind in table(z, "calendar_dates.txt")("service_id", "date", "exception_type"):
            if day in days:
                (out.setdefault(service, set()).add if kind == "1" else out.get(service, set()).discard)(day)
    return {k: v for k, v in out.items() if v}


def store_times(db, plan, z, service):
    """Godziny na przystankach: jeden krótki zapis na kurs, bo wierszy w paczce bywa kilka milionów."""
    stops = {}
    for stop, name, lat, lon in table(z, "stops.txt")("stop_id", "stop_name", "stop_lat", "stop_lon"):
        if stop not in stops:
            stops[stop] = len(stops), name, float(lat or 0), float(lon or 0)
    db.executemany("insert into places values(?,?,?,?,?,?)", ((plan, x[0], stop, *x[1:]) for stop, x in stops.items()))

    def put(trip, data):
        old = db.execute("select list from runs where plan=? and trip=?", (plan, trip)).fetchone()
        db.execute("insert or replace into runs values(?,?,?,?)", (plan, trip, service[trip], (old[0] if old else b"") + bytes(data)))

    now, data = None, bytearray()
    for trip, dep, arr, stop, seq in table(z, "stop_times.txt")("trip_id", "departure_time", "arrival_time", "stop_id", "stop_sequence"):
        if trip not in service or stop not in stops or not (dep or arr):
            continue
        if trip != now:
            if now is not None:
                put(now, data)
            now, data = trip, bytearray()
        h, m = (dep or arr).split(":")[:2]
        data += STEP.pack(int(seq), stops[stop][0], int(h) * 60 + int(m))
    if now is not None:
        put(now, data)


def store_plan(plan, path, url=""):
    """Wczytuje z paczki GTFS tylko to, co potrzebne na najbliższe dni, wiersz po wierszu."""
    db = base()
    try:
        with zipfile.ZipFile(path) as z, db:
            days, service = service_days(z), {}
            for t in ("trips", "routes", "places", "runs", "days"):
                db.execute(f"delete from {t} where plan=?", (plan,))
            db.executemany("insert or replace into routes values(?,?,?,?)", (
                (plan, route, line or route, int(kind in ("0", "900")))
                for route, line, kind in table(z, "routes.txt")("route_id", "route_short_name", "route_type")))
            for trip, route, head, s in table(z, "trips.txt")("trip_id", "route_id", "trip_headsign", "service_id"):
                if not days or s in days:           # bez kalendarza bierzemy wszystko
                    service[trip] = s
                    db.execute("insert or replace into trips values(?,?,?,?)", (plan, trip, route, head))
            db.executemany("insert into days values(?,?,?)", ((plan, s, d) for s, x in days.items() for d in x))
            if {"stops.txt", "stop_times.txt"} <= set(z.namelist()):
                store_times(db, plan, z, service)
            db.execute("insert or replace into plans values(?,?,?)", (plan, time.time(), url))
    finally:
        db.close()


def db_has_times(plan):
    db = base()
    try:
        return bool(db.execute("select 1 from runs where plan=? limit 1", (plan,)).fetchone())
    finally:
        db.close()


def refresh_plans():
    for plan, url in PLANS.items():
        try:
            url = url() if callable(url) else url
            db = base()
            db.executescript("drop table if exists stops; drop table if exists times;")     # dawny układ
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
                        if f.tell() > 250e6:
                            raise ValueError("za duży plik")
                f.seek(0)
                store_plan(plan, f, url)
        except Exception as e:
            print("Rozkład", plan, type(e).__name__, e)


def keep_plans_fresh():
    while True:
        try:                    # osobny proces: wczytywanie nie spowalnia odpowiedzi strony
            subprocess.run([sys.executable, os.path.abspath(__file__), "rozklady"], timeout=1800, preexec_fn=lambda: os.nice(10))
        except Exception as e:
            print("Rozkłady", type(e).__name__)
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


def heads(plan, trips):
    """Kierunki kursów z rozkładu."""
    db = base()
    try:
        return {t: hit[0] for t in trips if (hit := db.execute("select head from trips where plan=? and trip=?", (plan, t)).fetchone())}
    finally:
        db.close()


def warszawa():
    rows = json.loads(get("https://mkuran.pl/gtfs/warsaw/vehicles.json"))["positions"]
    head = heads("waw", {str(v.get("trip_id")) for v in rows})
    for v in rows:
        part = str(v.get("trip_id") or "").split(":")
        line = part[1] if len(part) > 1 else str(v["id"]).split("/")[1]
        yield vehicle(v.get("side_number") or v["id"], line, small_number(line, 80), v["lat"], v["lon"],
                      track=v.get("bearing"), nr=v.get("side_number"), seen=stamp(v.get("timestamp")),
                      head=head.get(v.get("trip_id")), ride=("waw", v.get("trip_id"), None))


def gdansk():
    for v in json.loads(get("https://ckan2.multimediagdansk.pl/gpsPositions?v=2"))["vehicles"]:
        line = str(v.get("routeShortName") or "")
        yield vehicle(v["vehicleId"], line, small_number(line), v["lat"], v["lon"], track=v.get("direction"), kmh=v.get("speed"),
                      head=v.get("headsign"), delay=v.get("delay"), nr=v.get("vehicleCode"), seen=stamp(v.get("generated")), ride=("gda", None, None))


def szczecin():
    for v in json.loads(get("https://www.zditm.szczecin.pl/api/v1/vehicles"))["data"]:
        late = v.get("punctuality")         # minuty, minus oznacza spóźnienie
        yield vehicle(v["vehicle_id"], v.get("line_number"), v.get("vehicle_type") == "tram", v["latitude"], v["longitude"],
                      track=v.get("bearing"), kmh=v.get("velocity"), head=v.get("direction"), nr=v.get("vehicle_number"),
                      model=v.get("vehicle_model"), next=v.get("next_stop"), delay=None if late is None else -60 * late,
                      seen=stamp(v.get("updated_at")), ride=("szc", None, None))


# nieoficjalny adres mapy MPK: trzeba wymienić linie, o które pytamy; nieznane pomija
WRO = urlencode([("busList[tram][]", n) for n in range(1, 50)] + [("busList[bus][]", n) for n in range(100, 1000)]
                + [("busList[bus][]", c) for c in "acdkn"]).encode()


moves = {}          # wrocławski pojazd -> (szerokość, długość, kiedy, kurs); miasto nie podaje, w którą stronę jedzie


def wroclaw():
    now = time.time()
    for v in json.loads(get("https://mpk.wroc.pl/bus_position", WRO)):
        lat, lon, old = v["x"], v["y"], moves.get(v["k"])
        if not old or now - old[2] > 900:
            moves[v["k"]] = lat, lon, now, None
        elif km(old[0], old[1], lat, lon) > .06:
            moves[v["k"]] = lat, lon, now, bearing(old[0], old[1], lat, lon)
        yield vehicle(v["k"], v["name"], v["type"] == "tram", lat, lon, ride=("wro", None, None))
    for k in [k for k, m in moves.items() if now - m[2] > 3600]:
        del moves[k]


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
        if v.get("ride"):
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
    "gda": "https://ckan2.multimediagdansk.pl/gtfs-rt?feed=tripUpdates", "szc": "https://www.zditm.szczecin.pl/storage/gtfs/gtfs-rt-trips.pb",
}
# w tych miastach mapa bierze pozycje z innego źródła, a numer kursu jest tylko tu
WHERE = {"gda": "https://ckan2.multimediagdansk.pl/gtfs-rt?feed=vehiclePositions", "szc": "https://www.zditm.szczecin.pl/storage/gtfs/gtfs-rt-vehicles.pb"}
feeds = {u: {"time": 0, "raw": b"", "lock": threading.Lock()} for u in (*UPDATES.values(), *WHERE.values())}


def feed(url):
    f = feeds[url]
    with f["lock"]:
        if time.time() - f["time"] >= 15:
            f["time"] = time.time()
            try:
                f["raw"] = get(url)
            except Exception as e:
                f["raw"] = b""
                print("Opóźnienia", url.split("/")[2], type(e).__name__)
        return f["raw"]


def updates(plan):
    return feed(UPDATES[plan]) if plan in UPDATES else b""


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


def on_route(steps, spots, start, lat, lon, now, course=None):
    """Miejsce pojazdu na trasie kursu: (koszt, km od trasy, spóźnienie w sekundach, indeks następnego przystanku) albo None."""
    best, k = None, math.cos(math.radians(lat))
    xy = [((spots[n][3] - lon) * k * 111.2, (spots[n][2] - lat) * 111.2) for _, n, _ in steps]
    for i in range(len(steps) - 1):
        (ax, ay), (bx, by) = xy[i], xy[i + 1]
        dx, dy = bx - ax, by - ay
        long = dx * dx + dy * dy
        if course is not None and long > .0025 and math.cos(math.atan2(dx, dy) - math.radians(course)) < .2:
            continue                # ta część trasy prowadzi w inną stronę
        f = min(1, max(0, -(ax * dx + ay * dy) / long)) if long else 0
        away = math.hypot(ax + f * dx, ay + f * dy)
        late = now - start - 60 * (steps[i][2] + f * (steps[i + 1][2] - steps[i][2]))
        cost = away / .06 + abs(late) / 300
        if not best or cost < best[0]:
            best = cost, away, None if i == len(steps) - 2 and f == 1 else late, i if i == 0 and f == 0 else i + 1
    return best if best and best[1] < .6 else None


def guess(db, plan, v, course, now):
    """Wrocław nie mówi, który to kurs. Szukamy kursu tej linii, który o tej porze jedzie tędy w tę stronę."""
    best = None
    day = datetime.fromtimestamp(now, ZoneInfo("Europe/Warsaw")).replace(hour=0, minute=0, second=0, microsecond=0)
    for d in (day, day - timedelta(days=1)):
        start = d.timestamp()
        minute = (now - start) / 60
        for trip, head, data in db.execute("""select r.trip, t.head, r.list from routes l join trips t on t.plan=l.plan and t.route=l.route
                join runs r on r.plan=t.plan and r.trip=t.trip join days d on d.plan=r.plan and d.service=r.service and d.day=?
                where l.plan=? and upper(l.line)=?""", (d.strftime("%Y%m%d"), plan, v["line"])):
            steps = sorted(STEP.iter_unpack(data))
            if not steps[0][2] - 5 <= minute <= steps[-1][2] + 20:
                continue
            hit = on_route(steps, places(db, plan, steps), start, v["lat"], v["lon"], now, course)
            if hit and hit[2] is not None and -360 < hit[2] < 1200 and (not best or hit[0] < best[0]):
                best = hit[0], trip, head
    return best and best[1:]


spots = {}          # (rozkład, numer) -> przystanek; czyszczone, gdy rozkład się zmieni


def places(db, plan, steps):
    mark = db.execute("select time from plans where plan=?", (plan,)).fetchone()
    if plan not in spots or spots[plan]["mark"] != mark:
        spots[plan] = {"mark": mark}
    mine = spots[plan]
    for _, n, _ in steps:
        if n not in mine:
            mine[n] = db.execute("select stop, name, lat, lon from places where plan=? and nr=?", (plan, n)).fetchone()
    return mine


def ride(id, now=None):
    """Przystanki kursu z godzinami z rozkładu, opóźnieniem i najbliższym przystankiem.

    how mówi, skąd opóźnienie: "city" podaje miasto, "gps" jest policzone z pozycji, "guess" to kurs dobrany przez nas.
    """
    now = now or time.time()
    v = next((v for v in state.get(id.split(":")[0], {"rows": []})["rows"] if v["id"] == id), None)
    if not v or not v.get("ride"):
        return {"stops": []}
    plan, trip, at = v["ride"]
    key, head, how = id.split(":")[1][1:], None, "city"
    if plan in WHERE:
        hit = next((x for x in realtime(feed(WHERE[plan])) if x["key"] == key), None)
        trip, at = (hit["trip"], hit["at"]) if hit else (None, None)
    db = base()
    try:
        if plan == "wro":
            course = next((m[3] for k, m in moves.items() if str(k) == key), None)
            if course is None:
                return {"stops": [], "still": True}         # kierunek poznamy, gdy pojazd ruszy
            trip, head = guess(db, plan, v, course, now) or (None, None)
            how = "guess"
        row = db.execute("select list from runs where plan=? and trip=?", (plan, trip)).fetchone()
        steps = sorted(STEP.iter_unpack(row[0])) if row else []
        names = places(db, plan, steps)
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
    if not known and v.get("lat") is not None:
        seen = min(now, v.get("seen") or now)
        hit = on_route(steps, names, start, v["lat"], v["lon"], seen, course if how == "guess" else None)
        if hit and hit[2] is None:              # stoi na końcu trasy, więc nie wiadomo, o ile się spóźnił
            at = steps[-1][0]
        elif hit and -240 < hit[2] < 3600:     # znacznie przed czasem znaczy zwykle, że trafiliśmy w inną część trasy
            known, at, how = [hit[2]], steps[hit[3]][0], "gps" if how == "city" else how
    if at is None:
        at = first if first is not None else next((s["seq"] for s in stops if s["plan"] >= now), steps[-1][0])
    ahead = [s for s in stops if s["seq"] >= at] or stops[-1:]
    delay = next((s["late"] for s in ahead if s["late"] is not None), known[-1] if known else None)
    if ahead[0] is stops[0] and (delay or 0) < 0:       # czeka na pętli, a nie odjeżdża przed czasem
        delay = 0
        for s in ahead:
            s["late"] = max(0, s["late"] or 0)
    return {"delay": None if delay is None else round(delay), "how": how if delay is not None else None, "head": head, "total": len(stops),
            "stops": [{"name": s["name"], "plan": round(s["plan"]), "at": round(s["plan"] + (s["late"] if s["late"] is not None else delay or 0))} for s in ahead]}


if __name__ == "__main__" and sys.argv[1:] == ["rozklady"]:
    refresh_plans()
