"""Pociągi i autokary na mapie, z serwisu Transitous (transitous.org).

Transitous podaje odcinki między przystankami: trasę, odjazd i przyjazd z uwzględnieniem opóźnień.
Nie ma tam GPS, więc pozycję liczymy z czasu: ile minut odcinka minęło, tyle drogi pojazd przejechał.
"""
import bisect, json, math, re, threading, time
from array import array
from datetime import datetime, timezone
from urllib.parse import urlencode

from city import get, km, stamp

API = "https://api.transitous.org/api/v5/"
FRAME = {"min": "49.0,14.0", "max": "54.9,24.2"}    # cała Polska jednym zapytaniem
TTL = 90                    # tyle sekund jedna odpowiedź służy wszystkim ekranom
KEEP = 420                  # o tyle do przodu pytamy, więc przetrwamy kilka nieudanych prób
KINDS = {"HIGHSPEED_RAIL": "fast", "LONG_DISTANCE": "fast", "NIGHT_RAIL": "fast", "REGIONAL_FAST_RAIL": "local", "REGIONAL_RAIL": "local", "COACH": "coach"}


def decode(text, digits=5):
    """Zapisana skrótem linia (polyline) -> szerokości, długości i kilometry od początku."""
    lat, lon, total, at, scale = array("d"), array("d"), array("d"), 0, 10 ** -digits      # array zajmuje 5 razy mniej niż lista
    now = [0, 0]
    while at < len(text):
        for k in (0, 1):
            shift = value = 0
            while True:
                c = ord(text[at]) - 63
                at += 1
                value |= (c & 31) << shift
                shift += 5
                if c < 32:
                    break
            now[k] += ~(value >> 1) if value & 1 else value >> 1
        a, b = now[0] * scale, now[1] * scale
        total.append(total[-1] + km(lat[-1], lon[-1], a, b) if lat else 0)
        lat.append(a)
        lon.append(b)
    return lat, lon, total


def along(line, part):
    """Miejsce i kierunek po przejechaniu części drogi (0..1)."""
    lat, lon, total = line
    goal = total[-1] * min(1, max(0, part))
    i = min(len(total) - 1, max(1, bisect.bisect_left(total, goal)))
    step = total[i] - total[i - 1]
    k = (goal - total[i - 1]) / step if step else 0
    dy, dx = lat[i] - lat[i - 1], (lon[i] - lon[i - 1]) * math.cos(math.radians(lat[i]))
    return lat[i - 1] + (lat[i] - lat[i - 1]) * k, lon[i - 1] + (lon[i] - lon[i - 1]) * k, round(math.degrees(math.atan2(dx, dy)) % 360)


def tidy(name):             # „IC 38122/3 Sukiennice (P31)” -> „IC 38122/3 Sukiennice”
    return re.sub(r"\s*\([A-Za-z]+\d+\)|\s+Ex\d+\b", "", name or "").strip()


def spot(p):
    return {"name": p.get("name"), "track": p.get("track") or p.get("scheduledTrack")}


def segments(data):
    """Odcinki pogrupowane według kursu, w kolejności jazdy."""
    trips = {}
    for s in data:
        kind, start, end = KINDS.get(s.get("mode")), stamp(s.get("departure")), stamp(s.get("arrival"))
        if not kind or not start or not end or not s.get("polyline") or not s.get("trips"):
            continue
        plan = stamp(s.get("scheduledArrival"))
        trips.setdefault(s["trips"][0]["tripId"], []).append({
            "kind": kind, "line": tidy(s["trips"][0].get("displayName")), "start": start, "end": max(end, start + 1), "road": s["polyline"], "from": spot(s["from"]), "to": spot(s["to"]),
            "live": bool(s.get("realTime")), "delay": round(end - plan) if plan and s.get("realTime") else None,
            "box": (min(s["from"]["lat"], s["to"]["lat"]), min(s["from"]["lon"], s["to"]["lon"]), max(s["from"]["lat"], s["to"]["lat"]), max(s["from"]["lon"], s["to"]["lon"]))})
    for list_ in trips.values():
        list_.sort(key=lambda s: s["start"])
    return trips


trips, lines = {}, {}       # kurs -> odcinki; zapisana trasa -> odczytana trasa
time_, tried, busy, lock, ready = 0, 0, False, threading.Lock(), threading.Event()


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def refresh():
    global trips, lines, time_, busy
    try:
        now = time.time()
        new = segments(json.loads(get(API + "map/trips?" + urlencode({"zoom": 7, **FRAME, "startTime": iso(now - 60), "endTime": iso(now + KEEP)}), timeout=30)))
        roads = {s["road"] for list_ in new.values() for s in list_}
        trips, lines, time_ = new, {k: v for k, v in list(lines.items()) if k in roads}, now
    except Exception as e:
        print("Transitous", type(e).__name__, e)
    finally:
        busy = False
        ready.set()


def current(list_, now):
    """Odcinek, na którym kurs jest teraz: ostatni rozpoczęty, a przed odjazdem pierwszy."""
    return next((s for s in reversed(list_) if s["start"] <= now), list_[0])


def near(lat, lon, r):
    global busy, tried
    now = time.time()
    with lock:
        if now - time_ > TTL and now - tried > 30 and not busy:
            busy, tried = True, now
            threading.Thread(target=refresh, daemon=True).start()
    ready.wait(15)
    if time.time() - time_ > KEEP:
        return {"vehicles": [], "ok": False}
    now, out, seen = time.time(), [], set()
    pad, side = r / 111 + .3, r / (111 * max(.2, math.cos(math.radians(lat)))) + .5     # tory mogą wychodzić poza prostokąt przystanków
    for id, list_ in list(trips.items()):
        s = current(list_, now)
        a, b, c, d = s["box"]
        if c < lat - pad or a > lat + pad or d < lon - side or b > lon + side or s["start"] - now > 300 or now - s["end"] > 120:
            continue
        line = lines.get(s["road"])
        if line is None:
            try:
                line = lines[s["road"]] = decode(s["road"])
            except IndexError:
                line = lines[s["road"]] = ([], [], [])
        if len(line[0]) < 2:
            continue
        part = (now - s["start"]) / (s["end"] - s["start"])
        y, x, track = along(line, part)
        if km(lat, lon, y, x) > r:
            continue
        twin = s["line"], round(y, 1), round(x, 1), s["to"]["name"]      # ten sam pociąg bywa w danych dwóch krajów
        if twin in seen:
            continue
        seen.add(twin)
        go = 0 < part < 1
        out.append({"id": "r:" + id, "kind": s["kind"], "line": s["line"] or "?", "lat": round(y, 5), "lon": round(x, 5), "track": track, "kmh": round(line[2][-1] / (s["end"] - s["start"]) * 3600) if go else 0,
                    "from": s["from"], "to": s["to"], "start": s["start"], "end": s["end"], "delay": s["delay"], "live": s["live"]})
    return {"vehicles": out, "ok": now - time_ < 3 * TTL}


rides, ride_lock = {}, threading.Lock()


def ride(id):
    """Cały kurs: przewoźnik, cel i przystanki. Pytamy dopiero, gdy ktoś dotknie pociągu."""
    with ride_lock:
        hit = rides.get(id)
        if hit and time.time() - hit[0] < 60:
            return hit[1]
        leg = json.loads(get(API + "trip?" + urlencode({"tripId": id}), timeout=20))["legs"][0]
        stops = [{**spot(p), "lat": p.get("lat"), "lon": p.get("lon"), "at": stamp(p.get("arrival") or p.get("departure")), "plan": stamp(p.get("scheduledArrival") or p.get("scheduledDeparture")), "off": bool(p.get("cancelled"))}
                 for p in [leg["from"], *leg.get("intermediateStops", []), leg["to"]]]
        out = {"agency": leg.get("agencyName"), "head": leg.get("headsign") or leg["to"].get("name"), "stops": stops}
        rides[id] = time.time(), out
        if len(rides) > 40:
            del rides[min(rides, key=lambda k: rides[k][0])]
        return out
