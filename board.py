"""Karta miasta: ludność, dworce z rozkładem na dobę i lotniska w pobliżu.

Ludność podaje Wikidata (CC0, najnowsza liczba z datą), pociągi i autokary Transitous,
a loty AeroDataBox. Ta ostatnia wymaga darmowego klucza z zakładki „Ustawienia”.
"""
import json, math, os, re, sqlite3, tempfile, threading, time, urllib.error, urllib.request
from urllib.parse import urlencode

import klucze, places
from city import AGENT, get, km, stamp
from rail import API, KINDS, iso, tidy

DAY = 86400
MODES = ",".join(KINDS)
RAIL = {k for k, v in KINDS.items() if v != "coach"}
memo, memo_lock = {}, threading.Lock()


def keep(key, ttl, make, most=300):      # wynik w pamięci; błąd nie jest zapamiętywany
    with memo_lock:
        hit = memo.get(key)
    if hit and time.time() < hit[0]:
        return hit[1]
    value = make()
    with memo_lock:
        memo[key] = time.time() + ttl, value
        while len(memo) > most:
            del memo[min(memo, key=lambda k: memo[k][0])]
    return value


# ---------- ludność ----------
def people(geo):
    q = ('SELECT ?p ?d WHERE { ?i wdt:P1566 "%d"; p:P1082 ?s. ?s ps:P1082 ?p. MINUS {?s wikibase:rank wikibase:DeprecatedRank} OPTIONAL {?s pq:P585 ?d} }' % geo)
    found = json.loads(get("https://query.wikidata.org/sparql?" + urlencode({"query": q, "format": "json"}), timeout=12))["results"]["bindings"]
    best = max(found, key=lambda b: (b.get("d", {}).get("value", ""), float(b["p"]["value"])), default=None)
    return {"n": round(float(best["p"]["value"])), "year": best.get("d", {}).get("value", "")[:4] or None} if best else None


# ---------- dworce ----------
def group(stops, lat, lon, reach, town=""):
    """Perony sklejone w dworce. Bierzemy te w zasięgu miejscowości, a gdy ich nie ma, dwa najbliższe."""
    out = {}
    for s in stops:
        kinds = set(s.get("modes") or []) & set(KINDS)
        id = s.get("parentId") or s.get("stopId")
        if not kinds or not id or not s.get("name"):
            continue
        name = places.fold(s["name"])
        g = out.setdefault(name, {"id": id, "name": s["name"], "km": 1e9, "rail": False, "weight": 0})
        g["km"] = min(g["km"], km(lat, lon, s["lat"], s["lon"]))
        g["rail"] |= bool(kinds & RAIL)
        g["weight"] = max(g["weight"], (s.get("importance") or 0) * (3 if kinds & RAIL else 1))
    own = places.fold(town)             # dworzec z nazwą miasta przed stacją sąsiedniego
    near = sorted((g for g in out.values() if g["km"] <= reach), key=lambda g: -g["weight"] / (1 + g["km"] / 3) * (5 if own and places.fold(g["name"]).startswith(own) else 1))[:12] or sorted(out.values(), key=lambda g: g["km"])[:2]
    return [{"id": g["id"], "name": g["name"], "rail": g["rail"], "km": round(g["km"], 1)} for g in near]


def stations(lat, lon, pop, name=""):
    reach = 12 if pop > 4e5 else 8 if pop > 1e5 else 5 if pop > 2e4 else 3.5
    far = max(15, reach)
    a, o = far / 111, far / (111 * max(.2, math.cos(math.radians(lat))))
    return group(json.loads(get(API.replace("/v5/", "/v1/") + "map/stops?" + urlencode({"min": f"{lat - a:.4f},{lon - o:.4f}", "max": f"{lat + a:.4f},{lon + o:.4f}"}), timeout=20)), lat, lon, reach, name)


def timetable(data, arrive, now):
    rows, seen, zone = [], set(), None
    for s in data:
        p, kind = s["place"], KINDS.get(s.get("mode"))
        other = (s.get("tripFrom") if arrive else s.get("tripTo")) or {}
        plan = stamp(p.get("scheduledArrival" if arrive else "scheduledDeparture"))
        real = stamp(p.get("arrival" if arrive else "departure")) or plan
        if not kind or not plan or not now - 60 <= real <= now + DAY or p.get("dropoffType" if arrive else "pickupType") == "NOT_ALLOWED":
            continue
        name = (None if arrive else s.get("headsign")) or other.get("name") or ""
        if other.get("parentId") and other["parentId"] == p.get("parentId"):
            continue                    # tu zaczyna albo kończy bieg
        line = tidy(s.get("displayName") or s.get("routeShortName"))
        digits = re.search(r"\d{3,}", line)
        twins = {(plan, places.fold(name)), (plan, digits and digits[0] or line)}       # ten sam kurs bywa w danych kilku krajów
        if twins & seen:
            continue
        seen |= twins
        zone = zone or p.get("tz")
        rows.append({"at": plan, "late": round((real - plan) / 60) if s.get("realTime") else None, "line": line, "name": name, "kind": kind,
                     "track": p.get("track") or p.get("scheduledTrack"), "off": bool(s.get("cancelled") or s.get("tripCancelled") or p.get("cancelled"))})
    return {"tz": zone, "rows": sorted(rows, key=lambda r: r["at"])}


def trains(stop, arrive):
    def ask():
        now = time.time()
        q = {"stopId": stop, "n": 1, "window": DAY, "mode": MODES, "time": iso(now + DAY if arrive else now - 60), **({"arriveBy": "true"} if arrive else {})}
        return timetable(json.loads(get(API + "stoptimes?" + urlencode(q), timeout=25))["stopTimes"], arrive, now)
    return keep(("trains", stop, arrive), 90, ask)


# ---------- lotniska i loty ----------
def airports(lat, lon):
    """Lotniska z rozkładowymi lotami: do trzech w zasięgu 70 km, a gdy ich nie ma, najbliższe do 150 km."""
    if not os.path.exists(places.DB):
        return []
    db = sqlite3.connect(f"file:{places.DB}?mode=ro", uri=True)
    try:
        side = 1.4 / max(.1, math.cos(math.radians(lat)))
        found = db.execute("select name, iata, lat, lon from spots where port=1 and line=1 and iata<>'' and lat between ? and ? and lon between ? and ?", (lat - 1.4, lat + 1.4, lon - side, lon + side)).fetchall()
    finally:
        db.close()
    found = sorted(({"name": n, "iata": i, "km": round(km(lat, lon, a, o))} for n, i, a, o in found), key=lambda p: p["km"])
    return [p for p in found if p["km"] <= 70][:3] or [p for p in found if p["km"] <= 150][:1]


def known(port):                # pytamy tylko o prawdziwe lotniska, żeby nie tracić puli
    if not os.path.exists(places.DB):
        return False
    db = sqlite3.connect(f"file:{places.DB}?mode=ro", uri=True)
    try:
        return bool(db.execute("select 1 from spots where port=1 and line=1 and iata=? limit 1", (port,)).fetchone())
    finally:
        db.close()


SKY = "https://aerodatabox.p.rapidapi.com/"
SKY_FILE = os.path.join(os.environ.get("STATE_DIRECTORY", tempfile.gettempdir()), "loty.json")
SKY_COST, SKY_DAY, SKY_MONTH = 4, 60, 380       # doba to dwa zapytania po 2 jednostki, darmowy plan ma 400 na miesiąc
SKY_TTL, SKY_OLD = 3 * 3600, 20 * 3600          # regulamin pozwala przechowywać do 7 dni
sky_lock = threading.Lock()


def sky_state():
    try:
        with open(SKY_FILE) as f:
            return json.load(f)
    except FileNotFoundError:
        return {"used": {}, "ports": {}}


def sky_save(d):
    with open(SKY_FILE + ".new", "w") as f:
        json.dump(d, f)
    os.replace(SKY_FILE + ".new", SKY_FILE)


def sky_used():
    month = time.strftime("%Y-%m", time.gmtime())
    try:
        used = sum(n for k, n in sky_state()["used"].items() if k[:7] == month)
    except ValueError:
        used = 0
    return f"Sprawdzenia lotnisk w tym miesiącu: {used // SKY_COST} z {SKY_MONTH // SKY_COST}"


def sky(path, key, **q):
    req = urllib.request.Request(SKY + path + ("?" + urlencode(q) if q else ""), headers={"x-rapidapi-key": key, "x-rapidapi-host": "aerodatabox.p.rapidapi.com", "User-Agent": AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as res:
        return json.loads(res.read() or b"{}")          # 204: w tym czasie nic nie lata


def sky_check(key):             # stan usługi dla lotniska nie zużywa puli
    try:
        sky("health/services/airports/EPPO/feeds", key)
    except urllib.error.HTTPError as e:
        print("AeroDataBox, sprawdzenie klucza: HTTP", e.code)
        if e.code in (401, 403):
            raise klucze.Bad("AeroDataBox nie przyjmuje tego klucza. Sprawdź, czy na stronie RapidAPI wybrany jest plan Basic")
    except Exception as e:
        print("AeroDataBox, sprawdzenie klucza:", type(e).__name__)


def moment(t):                  # {"utc": "2027-01-01 14:05Z"}
    return stamp(t["utc"].replace(" ", "T")) if t and t.get("utc") else None


def flight_rows(parts, side):
    rows = {}
    for f in (f for d in parts for f in d.get(side) or []):
        m = f.get("movement") or f.get("arrival" if side == "arrivals" else "departure") or {}
        port = (m if f.get("movement") else f.get("departure" if side == "arrivals" else "arrival") or {}).get("airport") or {}
        plan, real = moment(m.get("scheduledTime")), moment(m.get("runwayTime")) or moment(m.get("revisedTime"))
        if not plan or f.get("codeshareStatus") == "IsCodeshared" or f.get("isCargo"):
            continue
        rows[f.get("number"), plan] = {"at": plan, "late": round((real - plan) / 60) if real else None, "line": f.get("number") or "", "name": port.get("municipalityName") or port.get("name") or port.get("iata") or "", "code": port.get("iata"),
                                       "agency": (f.get("airline") or {}).get("name"), "gate": m.get("gate"), "terminal": m.get("terminal"), "off": f.get("status") in ("Canceled", "CanceledUncertain"), "status": f.get("status")}
    return sorted(rows.values(), key=lambda r: r["at"])


def flights(port):
    key = klucze.get("aerodatabox")
    if not key:
        return {"error": "key"}
    with sky_lock:              # jedno pytanie naraz, darmowy plan pozwala na jedno na sekundę
        now, d = time.time(), sky_state()
        hit, day = d["ports"].get(port), time.strftime("%F", time.gmtime())
        if hit and now - hit["time"] < SKY_TTL:
            return hit
        old = hit if hit and now - hit["time"] < SKY_OLD else None
        d["used"] = {k: n for k, n in d["used"].items() if k[:7] == day[:7]}
        if d["used"].get(day, 0) + SKY_COST > SKY_DAY or sum(d["used"].values()) + SKY_COST > SKY_MONTH:
            return old or {"error": "Darmowa pula sprawdzeń lotnisk na dziś lub na ten miesiąc się skończyła"}
        d["used"][day] = d["used"].get(day, 0) + SKY_COST
        sky_save(d)
        try:
            parts = []
            for start in (0, 720):
                if parts:
                    time.sleep(1.2)
                parts.append(sky("flights/airports/iata/" + port, key, offsetMinutes=start, durationMinutes=720, direction="Both", withLeg="false", withCancelled="true", withCodeshared="false", withCargo="false", withPrivate="false"))
            new = {"time": round(now), "departures": flight_rows(parts, "departures"), "arrivals": flight_rows(parts, "arrivals")}
        except urllib.error.HTTPError as e:
            print("AeroDataBox HTTP", e.code)
            return old or {"error": {401: "Klucz AeroDataBox nie działa", 403: "Klucz AeroDataBox nie działa", 404: "Tego lotniska nie ma w AeroDataBox", 429: "Pula AeroDataBox się skończyła"}.get(e.code, "AeroDataBox nie odpowiada")}
        except Exception as e:
            print("AeroDataBox", type(e).__name__)
            return old or {"error": "AeroDataBox nie odpowiada"}
        d["ports"] = {k: v for k, v in d["ports"].items() if now - v["time"] < SKY_OLD}
        d["ports"][port] = new
        sky_save(d)
        return new


def town(geo, lat, lon, pop, title=""):
    """Wszystko, co karta pokazuje od razu. Brak jednego źródła nie zabiera reszty."""
    out = {"people": None, "stations": [], "airports": [], "bad": []}
    for name, make in (("people", lambda: keep(("people", geo), 7 * DAY, lambda: people(geo)) if geo else None),
                       ("stations", lambda: keep(("stations", round(lat, 3), round(lon, 3), pop > 1e5, title), DAY, lambda: stations(lat, lon, pop, title))), ("airports", lambda: airports(lat, lon))):
        try:
            out[name] = make()
        except Exception as e:
            print("Karta miasta,", name, type(e).__name__)
            out["bad"].append(name)
    if not out["people"] and pop > 0:
        out["people"] = {"n": int(pop), "year": None}
    return out
