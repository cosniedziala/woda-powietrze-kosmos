"""Wyszukiwarka miejscowości i lotnisk.

Nazwy: GeoNames (CC BY 4.0), w Polsce wszystkie miejscowości i dzielnice, na świecie miasta od 5 tys. mieszkańców,
oraz OurAirports (domena publiczna). Raz na miesiąc osobny proces układa z nich małą bazę SQLite,
więc wpisywane słowa nie wychodzą poza ten serwer.
"""
import csv, io, math, os, re, sqlite3, subprocess, sys, tempfile, time, unicodedata, zipfile

from city import get, km

DB = os.path.join(os.environ.get("STATE_DIRECTORY", tempfile.gettempdir()), "miejsca2.db")
GEO = "https://download.geonames.org/export/dump/"
PORTS = "https://davidmegginson.github.io/ourairports-data/airports.csv"
FRESH = 30 * 86400
LANDS = {"72": "dolnośląskie", "73": "kujawsko-pomorskie", "74": "łódzkie", "75": "lubelskie", "76": "lubuskie", "77": "małopolskie", "78": "mazowieckie", "79": "opolskie",
         "80": "podkarpackie", "81": "podlaskie", "82": "pomorskie", "83": "śląskie", "84": "świętokrzyskie", "85": "warmińsko-mazurskie", "86": "wielkopolskie", "87": "zachodniopomorskie"}
SIZE = {"large_airport": 1000000, "medium_airport": 60000, "small_airport": 800, "seaplane_base": 100, "heliport": 50}
KIND = {"large_airport": "Duże lotnisko", "medium_airport": "Lotnisko", "small_airport": "Małe lotnisko", "seaplane_base": "Lotnisko wodne", "heliport": "Lądowisko śmigłowców"}
ODD = str.maketrans({"ł": "l", "ø": "o", "đ": "d", "ð": "d", "ı": "i", "ß": "ss", "æ": "ae", "œ": "oe", "þ": "th"})


def fold(text):                 # „Łódź-Bałuty” -> „lodz baluty”
    text = unicodedata.normalize("NFKD", text.lower().translate(ODD))
    return " ".join(re.sub(r"[^\w]+", " ", "".join(c for c in text if not unicodedata.combining(c))).split())


def tails(key):                 # szukać można od początku każdego słowa
    words = key.split()
    return [" ".join(words[i:]) for i in range(len(words)) if i == 0 or len(words[i]) > 2]


def rows(data, name):           # wiersze pliku GeoNames z paczki zip
    with zipfile.ZipFile(io.BytesIO(data)) as z, z.open(name) as f:
        for line in io.TextIOWrapper(f, "utf-8"):
            yield line.rstrip("\n").split("\t")


def polish(name):               # „Wiedeń” przed „Wieden”, a „Londyn” przed „Londýn”
    odd = {c for c in name.lower() if not c.isascii()}
    return 1 if not odd else 2 if odd <= set("ąćęłńóśźż") else 0


def names(main, others):        # klucz -> nazwa do pokazania
    out = {fold(main): main}
    for x in others:
        key = fold(x)
        if re.fullmatch(r"[a-z0-9 ]+", key) and not (x.isupper() and len(x) < 5) and (key not in out or out[key] != main and polish(x) > polish(out[key])):
            out[key] = x
    return out


def store(path, poland, world, districts, ports):
    db = sqlite3.connect(path)
    db.executescript("""pragma journal_mode=off; pragma synchronous=off;
        create table spots(id integer primary key, port int, name, note, cc, lat real, lon real, pop int, code, geo int, iata, line int);
        create table keys(key, spot int, label, primary key(key, spot)) without rowid;""")
    county = {r[0]: r[1] for r in (line.split("\t") for line in districts.splitlines()) if len(r) > 1 and r[0].startswith("PL.")}

    def add(port, name, note, cc, lat, lon, pop, code, keys, geo=None, iata=None, line=0):
        spot = db.execute("insert into spots(port,name,note,cc,lat,lon,pop,code,geo,iata,line) values(?,?,?,?,?,?,?,?,?,?,?)", (port, name, note, cc, float(lat), float(lon), pop, code, geo, iata, line)).lastrowid
        db.executemany("insert or ignore into keys values(?,?,?)", ((k, spot, label) for k, label in keys))

    for home, data in ((True, poland), (False, world)):
        for r in data:
            if r[6] != "P" or r[7] in ("PPLH", "PPLQ", "PPLW") or (r[8] == "PL") != home:
                continue
            area = ""
            if home and r[1] == "Warsaw":       # jedyne polskie miasto, które GeoNames podaje po angielsku
                r[1], r[3] = "Warszawa", r[3] + ",Warsaw"
            if home:
                part = county.get(f"PL.{r[10]}.{r[11]}", "").replace("Powiat ", "powiat ")
                area = ", ".join(x for x in ("część miasta" if r[7] == "PPLX" else "", part if part != r[1] else "", LANDS.get(r[10], "")) if x)
            known = names(r[1], [r[2], *r[3].split(",")] if int(r[14] or 0) >= 5000 or not home else [r[2]])
            main = fold(r[1])
            add(0, r[1], area, r[8], r[4], r[5], int(r[14] or 0), "", [(main, None), *((t, None) for t in tails(main)[1:]), *((k, r[1] if home else v) for k, v in known.items() if k != main)], geo=int(r[0]))
    db.execute("create index known on keys(spot)")      # tylko na czas wczytywania
    for a in ports:
        size = SIZE.get(a["type"])
        if not size or a["type"] == "heliport" and a["iso_country"] != "PL":
            continue
        size = size if a["scheduled_service"] == "yes" or size < 5000 else size // 6
        icao, iata, town = a.get("icao_code") or a.get("gps_code") or a["ident"], a["iata_code"], a["municipality"]
        keys = {t for x in [a["name"], *a["keywords"].split(","), icao, iata, town] if x.strip() for t in tails(fold(x))}
        city = set()
        if size > 5000 and town:        # „Warszawa” znajdzie też „Warsaw”
            near = db.execute("select s.id, s.name, s.lat, s.lon from keys k join spots s on s.id=k.spot where k.key=? and s.cc=? and s.port=0 order by s.pop desc limit 1", (fold(town.split("(")[0].split("/")[0]), a["iso_country"])).fetchone()
            away = near and km(near[2], near[3], float(a["latitude_deg"]), float(a["longitude_deg"]))
            if near and away < 90:
                size = int(size / (1 + away / 15))      # Okęcie przed Modlinem
                city = {k for k, in db.execute("select key from keys where spot=?", near[:1])}
                town = near[1]
        code = " / ".join(dict.fromkeys(x for x in (iata, icao) if x))
        add(1, a["name"], ", ".join(x for x in (KIND[a["type"]], town if fold(town) not in fold(a["name"]) else "") if x), a["iso_country"], a["latitude_deg"], a["longitude_deg"], size, code, ((k, "miasto" if k in city else None) for k in (keys | city) - {"airport", ""}), iata=iata, line=int(a["scheduled_service"] == "yes"))
    db.execute("drop index known")
    db.commit()
    db.close()


def refresh():
    if os.path.exists(DB) and time.time() - os.path.getmtime(DB) < FRESH:
        return
    new = DB + ".new"
    if os.path.exists(new):
        os.remove(new)
    ports = csv.DictReader(io.StringIO(get(PORTS, timeout=60).decode("utf-8-sig")))
    store(new, rows(get(GEO + "PL.zip", timeout=60), "PL.txt"), rows(get(GEO + "cities5000.zip", timeout=60), "cities5000.txt"), get(GEO + "admin2Codes.txt", timeout=60).decode(), ports)
    os.replace(new, DB)
    if os.path.exists(old := DB.replace("miejsca2", "miejsca")) and old != DB:
        os.remove(old)          # poprzedni układ bazy


def keep_fresh():
    while True:
        try:
            subprocess.run([sys.executable, os.path.abspath(__file__), "miejsca"], timeout=900, preexec_fn=lambda: os.nice(10))
        except Exception as e:
            print("Miejsca", type(e).__name__)
        time.sleep(86400 if os.path.exists(DB) else 1800)


def find(text, lat=None, lon=None):
    """Miejscowości i lotniska pasujące do początku słowa: najpierw dokładna nazwa, potem większe i bliższe."""
    key = fold(text)[:60]
    only = re.match(r"(lotnisko|lotniska|airport)\b ?", key)
    key = key[only.end():] if only else key
    out = {"places": [], "airports": []}
    if len(key) < 2:
        return out
    if not os.path.exists(DB):
        return {**out, "wait": True}
    db = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    try:
        for port, name, most in ((0, "places", 6), (1, "airports", 5)):
            if only and not port:
                continue
            best = {}
            for k, label, id, title, note, cc, a, o, pop, code, geo, iata, line in db.execute(
                    """select k.key, k.label, s.id, s.name, s.note, s.cc, s.lat, s.lon, s.pop, s.code, s.geo, s.iata, s.line from keys k join spots s on s.id=k.spot
                       where k.key>=? and k.key<? and s.port=? order by k.key=? desc, s.pop desc limit 400""", (key, key + "\uffff", port, key)):
                far = km(lat, lon, a, o) if lat is not None else 300
                score = 3 * (k == key) + math.log10(pop + 50) - .8 * math.log10(far + 20) + (cc == "PL") + (.6 if port else -1.5) * bool(label)      # lotnisko tego miasta przed lotniskiem, które ma je tylko w nazwie
                if id not in best or score > best[id][0]:
                    best[id] = score, {"name": title if port else label or title, **({"real": title} if not port and label and label != title else {}), "note": note, "cc": cc, "lat": a, "lon": o, "pop": pop, **({"code": code} if code else {}), **({"geo": geo} if geo else {}), **({"iata": iata} if iata and line else {})}
            out[name] = [x for _, x in sorted(best.values(), key=lambda x: -x[0])[:most]]
    finally:
        db.close()
    return out


if __name__ == "__main__" and sys.argv[1:] == ["miejsca"]:
    refresh()
