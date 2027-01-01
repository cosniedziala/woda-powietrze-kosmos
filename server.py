#!/usr/bin/env python3
"""Mały serwer gadżetu: podaje stronę i pośredniczy w pobieraniu samolotów.
Uruchom:  python3 server.py   (bez instalowania czegokolwiek)
"""
import calendar, csv, gzip, io, json, math, os, re, socket, threading, time, urllib.error, urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import board, city, extra, klucze, live, places, rail, vessel
extra.FEEDS.update(live.FEEDS)
extra.MORE.update(live.MORE)
try:                        # kolejne warstwy z osobnego pliku, opcjonalnie
    import extra2
    extra.FEEDS.update(getattr(extra2, "FEEDS", {}))
    extra.NEAR.update(getattr(extra2, "NEAR", {}))
except ModuleNotFoundError as e:
    if e.name != "extra2":
        raise

PORT = int(os.environ.get("PORT", 8080))
HOST = os.environ.get("HOST", "0.0.0.0")
STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
AGENT = "woda-powietrze-kosmos/0.1 (projekt domowy, niekomercyjny)"
# adsb.fi: tylko użytek osobisty, 1 zapytanie na sekundę. adsb.lol: otwarte dane (ODbL).
SOURCES = [
    ("adsb.fi", "https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{r}"),
    ("adsb.lol", "https://api.adsb.lol/v2/lat/{lat}/lon/{lon}/dist/{r}"),
]
FRESH = 4.5     # tyle sekund odpowiedź służy wszystkim ekranom
GAP = float(os.environ.get("GAP", 1.2))   # odstęp między zapytaniami na zewnątrz

lock = threading.Lock()
cache = {}
last_call = 0.0


def slim(a):
    """Zostawia tylko pola, których używa ekran, w metrach i km/h."""
    ground = a.get("alt_baro") == "ground"
    alt = a.get("alt_baro") if isinstance(a.get("alt_baro"), (int, float)) else a.get("alt_geom")
    rate = a.get("baro_rate", a.get("geom_rate"))
    return {
        "id": a.get("hex"), "call": (a.get("flight") or "").strip(), "reg": a.get("r"),
        "type": a.get("t"), "desc": a.get("desc"), "lat": a["lat"], "lon": a["lon"],
        "alt": 0 if ground else (None if alt is None else round(alt * 0.3048)),
        "kmh": None if a.get("gs") is None else round(a["gs"] * 1.852),
        "track": a.get("track", a.get("true_heading")),
        "vs": None if rate is None else round(rate * 0.00508, 1),
        "ground": ground, "age": a.get("seen_pos", 0),
        "cat": a.get("category"), "mil": bool((a.get("dbFlags") or 0) & 1),
    }


def fetch(lat, lon, r):
    global last_call
    key = (round(lat, 2), round(lon, 2), r)
    if not lock.acquire(timeout=9):
        raise RuntimeError("Za dużo zapytań naraz")
    try:
        hit = cache.get(key)
        if hit and time.time() - hit["time"] < FRESH:
            return hit
        errors = []
        for name, url in SOURCES:
            time.sleep(max(0, GAP - (time.time() - last_call)))
            last_call = time.time()
            try:
                req = urllib.request.Request(
                    url.format(lat=key[0], lon=key[1], r=r),
                    headers={"User-Agent": AGENT, "Accept-Encoding": "gzip"})
                with urllib.request.urlopen(req, timeout=8) as res:
                    raw = res.read()
                    if res.headers.get("Content-Encoding") == "gzip":
                        raw = gzip.decompress(raw)
                rows = json.loads(raw).get("ac") or []
                out = {"source": name, "time": time.time(), "aircraft": [
                    slim(a) for a in rows if a.get("lat") is not None and a.get("lon") is not None
                    and a.get("t") != "TWR" and not str(a.get("category", "")).startswith("C")]}
                cache.clear() if len(cache) > 50 else None
                cache[key] = out
                return out
            except Exception as e:  # następne źródło
                errors.append(f"{name}: {e}")
        raise RuntimeError("; ".join(errors))
    finally:
        lock.release()


# ---------- szczegóły lotu: trasa i godzina startu ----------
# Trasy: adsbdb.com i hexdb.io. To bazy społeczności, więc bywają nieaktualne:
# trasę pokazujemy tylko wtedy, gdy pasuje do położenia i kursu samolotu.
# Start: pierwszy punkt śladu z OpenSky (niekomercyjnie, z dziennym limitem).
memo = {}
memo_lock = threading.Lock()
outside = threading.Semaphore(3)
sky = {"day": "", "used": 0}
SKY_LIMIT = 90


def remember(key, ttl, make):
    with memo_lock:
        hit = memo.get(key)
    if hit and time.time() < hit[0]:
        return hit[1]
    value, ok = make()
    with memo_lock:
        if len(memo) > 3000:
            memo.clear()
        memo[key] = (time.time() + (ttl if ok else 300), value)
    return value


def get_json(url):
    """Zwraca (dane, czy_odpowiedź_ostateczna)."""
    if not outside.acquire(timeout=8):
        return None, False
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": AGENT}), timeout=7) as res:
            return json.loads(res.read()), True
    except urllib.error.HTTPError as e:
        return None, e.code == 404
    except Exception:
        return None, False
    finally:
        outside.release()


def km(a, b, c, d):
    a, b, c, d = map(math.radians, (a, b, c, d))
    h = math.sin((c - a) / 2) ** 2 + math.cos(a) * math.cos(c) * math.sin((d - b) / 2) ** 2
    return 12742 * math.asin(min(1, math.sqrt(h)))


def bearing(a, b, c, d):
    a, b, c, d = map(math.radians, (a, b, c, d))
    return math.degrees(math.atan2(math.sin(d - b) * math.cos(c),
        math.cos(a) * math.sin(c) - math.sin(a) * math.cos(c) * math.cos(d - b))) % 360


def fits(route, lat, lon, track):
    """Czy samolot w tym miejscu i z tym kursem może lecieć tą trasą?"""
    o, d = route["from"], route["to"]
    whole = km(o["lat"], o["lon"], d["lat"], d["lon"])
    left = km(lat, lon, d["lat"], d["lon"])
    done = km(o["lat"], o["lon"], lat, lon)
    if whole < 30 or done + left - whole > max(90, whole * .12):
        return False
    if track is not None and left > 90 and done > 90:
        off = abs((bearing(lat, lon, d["lat"], d["lon"]) - track + 180) % 360 - 180)
        return off < 60
    return True


def from_adsbdb(call):
    data, ok = get_json("https://api.adsbdb.com/v0/callsign/" + call)
    try:
        r = data["response"]["flightroute"]
        side = lambda p: {"iata": p["iata_code"], "city": p["municipality"], "name": p["name"],
                          "lat": p["latitude"], "lon": p["longitude"]}
        return {"from": side(r["origin"]), "to": side(r["destination"]),
                "airline": (r.get("airline") or {}).get("name")}, True
    except (KeyError, TypeError):
        return None, ok


def airport(icao):
    data, ok = get_json("https://hexdb.io/api/v1/airport/icao/" + icao)
    try:
        return {"iata": data["iata"], "city": None, "name": data["airport"],
                "lat": data["latitude"], "lon": data["longitude"]}, True
    except (KeyError, TypeError):
        return None, ok


def from_hexdb(call):
    data, ok = get_json("https://hexdb.io/api/v1/route/icao/" + call)
    codes = str((data or {}).get("route", "")).split("-")
    if len(codes) < 2 or not all(re.fullmatch("[A-Z]{4}", c) for c in codes):
        return None, ok
    ends = [remember(("port", c), 30 * 86400, lambda c=c: airport(c)) for c in (codes[0], codes[-1])]
    return ({"from": ends[0], "to": ends[1], "airline": None}, True) if all(ends) else (None, False)


def takeoff(icao):
    def ask():
        day = time.strftime("%F", time.gmtime())
        with memo_lock:
            if sky["day"] != day:
                sky.update(day=day, used=0)
            if sky["used"] >= SKY_LIMIT:
                return None, False
            sky["used"] += 1
        data, ok = get_json("https://opensky-network.org/api/tracks/all?time=0&icao24=" + icao)
        try:
            t, lat, lon, alt = data["path"][0][:4]
        except (KeyError, TypeError, IndexError, ValueError):
            return None, ok
        low = alt is not None and alt < 1500
        return ({"time": t, "lat": lat, "lon": lon} if low and time.time() - t < 20 * 3600 else None), True
    return remember(("sky", icao), 1200, ask)


# ---------- godziny z rozkładu (FlightByte, wymaga klucza) ----------
# Klucz z zakładki „Ustawienia” (klucze.py) albo ze zmiennej FLIGHTBYTE_KEY, nigdy w kodzie ani w odpowiedziach.
# FlightByte szuka po numerze lotu, a samolot nadaje znak radiowy. Pytamy więc tylko
# o znaki z samymi cyframi (KLC1341 -> KL1341) i tylko gdy znamy trasę do porównania.
FB_DAY, FB_MONTH = 6, 110        # darmowy plan: 120 zapytań miesięcznie
FB_FILE = os.path.join(os.environ.get("STATE_DIRECTORY", "/tmp"), "flightbyte.json")
fb_lock = threading.Lock()
IATA = dict(x.split(":") for x in (
    "LOT:LO RYR:FR WZZ:W6 WMT:W4 WUK:W9 DLH:LH KLM:KL KLC:KL AFR:AF BAW:BA EZY:U2 EJU:EC EZS:DS NOZ:DY NSZ:D8 "
    "SAS:SK FIN:AY BTI:BT AUA:OS SWR:LX BEL:SN EWG:EW THY:TK PGT:PC SXS:XQ TKJ:VF TAP:TP IBE:IB VLG:VY AEA:UX "
    "AEE:A3 ITY:AZ VOE:V7 TRA:HV TVF:TO EXS:LS CFG:DE UAE:EK QTR:QR ETD:EY FDB:FZ SIA:SQ AIC:AI TVS:QS EIN:EI "
    "UAL:UA DAL:DL AAL:AA ACA:AC KAL:KE AAR:OZ EVA:BR ETH:ET ELY:LY ICE:FI LGL:LG CTN:OU ASL:JU ROT:RO SEH:GQ "
    "HYS:H4 CAI:XC OCN:4Y KZR:KC").split())


def number(call):
    m = re.fullmatch(r"([A-Z]{3})0*(\d{1,4})", call)
    return (IATA[m[1]], m[2]) if m and m[1] in IATA else None


def spend():
    """Odlicza jedno zapytanie z puli. False, gdy pula na dziś lub miesiąc się skończyła."""
    day = time.strftime("%F", time.gmtime())
    with fb_lock:
        try:
            with open(FB_FILE) as f:
                used = json.load(f)
        except FileNotFoundError:
            used = {}
        except ValueError:
            return False
        d = used.get(day, 0)
        m = sum(n for k, n in used.items() if k[:7] == day[:7])
        if d >= FB_DAY or m >= FB_MONTH:
            return False
        used = {k: n for k, n in used.items() if k[:7] == day[:7]}
        used[day] = d + 1
        with open(FB_FILE + ".new", "w") as f:
            json.dump(used, f)
        os.replace(FB_FILE + ".new", FB_FILE)
        return True


def fb_used():
    try:
        with open(FB_FILE) as f:
            used = json.load(f)
    except (OSError, ValueError):
        used = {}
    month = time.strftime("%Y-%m", time.gmtime())
    return f"Sprawdzenia w tym miesiącu: {sum(n for k, n in used.items() if k[:7] == month)} z {FB_MONTH}"


def fb_check(key):
    """Lista obserwowanych lotów nie szuka żadnego lotu, a zły klucz dostaje na niej 401."""
    try:
        req = urllib.request.Request("https://api.flightbyte.dev/v1/subscriptions",
                                     headers={"x-api-key": key, "User-Agent": AGENT, "Accept": "application/json"})
        urllib.request.urlopen(req, timeout=12).close()
    except urllib.error.HTTPError as e:
        print("FlightByte, sprawdzenie klucza: HTTP", e.code)
        if e.code == 401:
            raise klucze.Bad("FlightByte nie przyjmuje tego klucza, nic nie zapisałem")
    except Exception as e:
        print("FlightByte, sprawdzenie klucza:", type(e).__name__)


def timetable(d):
    """Z odpowiedzi FlightByte zostawia to, co pokazuje karta. Pola, których linia nie podała, są puste."""
    dep, arr, status, plane = d["departure"], d["arrival"], d.get("status") or {}, d.get("equipment") or {}
    utc = lambda side, k: ((side.get("times") or {}).get(k) or {}).get("utc")
    text = lambda v: str(v).strip()[:60] or None if isinstance(v, (str, int)) and not isinstance(v, bool) else None
    late = arr.get("delayMinutes")
    return {"departure": utc(dep, "scheduledGate"), "arrival": utc(arr, "scheduledGate"),
            "expected": utc(arr, "actualGate") or utc(arr, "estimatedGate"),
            "phase": text(status.get("phase")), "status": text(status.get("label")),
            "late": round(late) if isinstance(late, (int, float)) and not isinstance(late, bool) else None,
            "from": {"terminal": text(dep.get("terminal")), "gate": text(dep.get("gate"))},
            "to": {"terminal": text(arr.get("terminal")), "gate": text(arr.get("gate")), "belt": text(arr.get("baggage"))},
            "plane": text(plane.get("name")) or text(plane.get("iata")), "tail": text(plane.get("tailNumber"))}


def schedule(call, icao, lat, lon, track):
    found = flight(call, icao, lat, lon, track)
    nr, r = number(call), found["route"]
    fb_key = klucze.get("flightbyte")
    if not (fb_key and nr and r and r["from"]["iata"] and r["to"]["iata"]):
        return {"error": "Nie da się ustalić numeru tego lotu"}
    # data wylotu w miejscu startu, w przybliżeniu z długości geograficznej
    left = found["takeoff"] or time.time() - km(r["from"]["lat"], r["from"]["lon"], lat, lon) / 780 * 3600
    date = time.strftime("%F", time.gmtime(left + r["from"]["lon"] / 15 * 3600))

    def ask():
        if not spend():
            return {"error": "Limit sprawdzeń rozkładu na dziś się skończył"}, False
        url = f"https://api.flightbyte.dev/v1/flights/{nr[0]}/{nr[1]}/{date}?origin={r['from']['iata']}&destination={r['to']['iata']}"
        try:
            req = urllib.request.Request(url, headers={"x-api-key": fb_key, "User-Agent": AGENT, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=12) as res:
                d = json.loads(res.read())
        except urllib.error.HTTPError as e:
            print("FlightByte HTTP", e.code)
            return {"error": {404: "Tego lotu nie ma w rozkładzie", 401: "Klucz FlightByte nie działa",
                              403: "Klucz FlightByte nie działa", 402: "Pula FlightByte się skończyła",
                              429: "Pula FlightByte się skończyła"}.get(e.code, "FlightByte nie odpowiada")}, e.code == 404
        except Exception as e:
            print("FlightByte", type(e).__name__)
            return {"error": "FlightByte nie odpowiada"}, False
        try:
            if (d["departure"]["airport"]["iata"], d["arrival"]["airport"]["iata"]) != (r["from"]["iata"], r["to"]["iata"]):
                return {"error": "Rozkład nie pasuje do tej trasy"}, True
            return {"number": nr[0] + " " + nr[1], **timetable(d)}, True
        except (KeyError, TypeError, AttributeError):
            print("FlightByte: nieznany format odpowiedzi")
            return {"error": "Nie rozumiem odpowiedzi FlightByte"}, False
    return remember(("fb", nr, date, r["from"]["iata"]), 1800, ask)


def flight(call, icao, lat, lon, track):
    start = takeoff(icao) if re.fullmatch("[0-9a-f]{6}", icao) else None
    route = None
    if re.fullmatch(r"[A-Z]{3}\d[0-9A-Z]{0,4}", call):
        for name, find in (("adsbdb", from_adsbdb), ("hexdb", from_hexdb)):
            r = remember((name, call), 6 * 3600, lambda: find(call))
            if not r or not fits(r, lat, lon, track):
                continue
            if start and km(start["lat"], start["lon"], r["from"]["lat"], r["from"]["lon"]) > 40:
                continue        # wystartował skądinąd, więc trasa jest nieaktualna
            route = r
            break
    return {"route": route, "takeoff": start and start["time"],
            "timetable": bool(route and number(call) and klucze.get("flightbyte"))}


# ---------- statki: Open Waters AIS ----------
SEA = "https://ais.openwaters.io/v1/vessels"
SEA_AGENT = city.AGENT
sea_lock = threading.Lock()
sea_cache = {}
sea_last = 0.0


def sea_get(url):
    """Limit bez konta to 20 zapytań o obszar na minutę, trzymamy odstęp 3,2 s."""
    global sea_last
    time.sleep(max(0, 3.2 - (time.time() - sea_last)))
    sea_last = time.time()
    req = urllib.request.Request(url, headers={"User-Agent": SEA_AGENT, "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=12) as res:
        raw = res.read()
        return json.loads(gzip.decompress(raw) if res.headers.get("Content-Encoding") == "gzip" else raw)


def age(seen):
    try:
        return max(0, time.time() - calendar.timegm(time.strptime(seen[:19], "%Y-%m-%dT%H:%M:%S")))
    except (TypeError, ValueError):
        return 1e9


def ships(lat, lon, r):
    half = r / 111.2
    wide = min(6, half / max(.2, math.cos(math.radians(lat))))
    half = min(3.5, half)
    box = (math.floor((lat - half) * 5) / 5, math.floor((lon - wide) * 5) / 5,
           math.ceil((lat + half) * 5) / 5, math.ceil((lon + wide) * 5) / 5)
    box = (max(-90, box[0]), max(-180, box[1]), min(90, box[2]), min(180, box[3]))
    if not sea_lock.acquire(timeout=12):
        raise RuntimeError("Za dużo zapytań naraz")
    try:
        hit = sea_cache.get(box)
        if not hit or time.time() - hit["time"] > 25:
            out = []
            for f in sea_get(SEA + "?bbox=" + ",".join(f"{x:.1f}" for x in box)).get("features", []):
                p, (x, y) = f["properties"], f["geometry"]["coordinates"][:2]
                old, kn = age(p.get("seen")), p.get("sog")
                moving = kn is not None and .7 <= kn < 60 and p.get("nav_status") not in (1, 5)
                if p.get("kind") != "vessel" or old > (1200 if moving else 86400):
                    continue
                out.append({"id": str(f["id"]), "name": p.get("name"), "kind": p.get("type"), "lat": y, "lon": x,
                            "kn": kn if moving else 0, "track": p.get("cog"), "head": p.get("heading"),
                            "nav": p.get("nav_status"), "len": p.get("length"), "flag": p.get("flag"),
                            "moving": moving, "seen": time.time() - old})
            if len(sea_cache) > 40:
                sea_cache.clear()
            hit = sea_cache[box] = {"time": time.time(), "ships": out}
        t = time.time()
        return {"source": "Open Waters AIS", "ships": [{**s, "age": round(t - s["seen"])} for s in hit["ships"]]}
    finally:
        sea_lock.release()


def ship_track(mmsi):
    """Skąd płynie: dwa tygodnie historii, a gdy to za mało, dwa miesiące w rzadszych odstępach."""
    def ask():
        out = {}
        for days, gap in ((14, "20m"), (60, "90m")):
            if not sea_lock.acquire(timeout=12):
                return out, False
            try:
                since = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - days * 86400))
                out = vessel.voyage(sea_get(f"{SEA}/{mmsi}/track?interval={gap}&from={since}")) or out
            except Exception:
                return out, False
            finally:
                sea_lock.release()
            if out.get("from"):
                break
        return out, True
    return remember(("track", mmsi), 900, ask)


def ship_photo(imo, name):
    def get(url):
        if not outside.acquire(timeout=8):
            return None, False
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": SEA_AGENT}), timeout=9) as res:
                return json.loads(res.read()), True
        except Exception:
            return None, False
        finally:
            outside.release()
    return remember(("photo", imo), 7 * 86400, lambda: vessel.photo(imo, name, get))


def ship(mmsi):
    def ask():
        if not sea_lock.acquire(timeout=10):
            return {}, False
        try:
            p = sea_get(f"{SEA}/{mmsi}")["properties"]
            more = p.get("particulars") or {}
            return {**{k: p.get(k) for k in ("name", "destination", "eta", "draught", "length", "beam", "imo", "near", "callsign")},
                    "goal": vessel.goal(p.get("destination")), "built": more.get("year_built"), "tonnage": more.get("gross_tonnage"),
                    "owner": more.get("operator") or more.get("owner")}, True
        except Exception:
            return {}, False
        finally:
            sea_lock.release()
    return remember(("ship", mmsi), 600, ask)


# ---------- orbity: CelesTrak ----------
# Dane zmieniają się co 2 godziny. Pobieramy najwyżej co 3 i trzymamy na dysku.
ORB_FILE = os.path.join(os.environ.get("STATE_DIRECTORY", "/tmp"), "orbity.json")
orb_lock = threading.Lock()
orb = {"time": 0, "tried": 0, "sats": []}
ORB_KEYS = ("OBJECT_NAME", "OBJECT_ID", "EPOCH", "MEAN_MOTION", "ECCENTRICITY", "INCLINATION", "RA_OF_ASC_NODE",
            "ARG_OF_PERICENTER", "MEAN_ANOMALY", "NORAD_CAT_ID", "ELEMENT_SET_NO", "REV_AT_EPOCH", "BSTAR",
            "MEAN_MOTION_DOT", "MEAN_MOTION_DDOT", "EPHEMERIS_TYPE", "CLASSIFICATION_TYPE")


def orbits():
    global orb
    with orb_lock:
        if not orb["sats"]:
            try:
                with open(ORB_FILE) as f:
                    orb = json.load(f)
            except (OSError, ValueError):
                pass
        t = time.time()
        if t - orb["time"] > 3 * 3600 and t - orb["tried"] > 1800:
            orb["tried"] = t
            try:
                sats = {}
                for group in ("stations", "visual"):
                    req = urllib.request.Request(f"https://celestrak.org/NORAD/elements/gp.php?GROUP={group}&FORMAT=csv",
                                                 headers={"User-Agent": SEA_AGENT})
                    with urllib.request.urlopen(req, timeout=15) as res:
                        for row in csv.DictReader(io.StringIO(res.read().decode())):
                            nr = row["NORAD_CAT_ID"]
                            # ze stacji tylko główne moduły ISS i Tiangong, bez statków przy nich
                            if group == "visual" or nr in ("25544", "48274"):
                                sats[nr] = {k: row.get(k) for k in ORB_KEYS}
                if sats:
                    orb = {"time": t, "tried": t, "sats": list(sats.values())}
                    with open(ORB_FILE + ".new", "w") as f:
                        json.dump(orb, f)
                    os.replace(ORB_FILE + ".new", ORB_FILE)
            except Exception as e:
                print("CelesTrak", type(e).__name__)
        if not orb["sats"]:
            raise RuntimeError("Brak danych o orbitach")
        return {"time": orb["time"], "sats": orb["sats"]}


class Handler(SimpleHTTPRequestHandler):
    def do_POST(self):          # jedyny zapis: klucze do źródeł
        if urlparse(self.path).path != "/api/keys":
            return self.reply(404, {"error": "Nie ma takiego adresu"})
        # JSON z tej samej strony: obca strona nie wyśle go bez zgody serwera
        if self.headers.get("Content-Type", "").split(";")[0] != "application/json" or self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin":
            return self.reply(403, {"error": "Zapis tylko z tej strony"})
        user = self.headers.get("X-User")
        if not klucze.owner(user):
            return self.reply(403, {"error": "Klucze może zmieniać tylko właściciel strony"})
        try:
            n = int(self.headers.get("Content-Length", 0))
            if not 0 < n <= 4000:
                raise klucze.Bad("Nieprawidłowe dane")
            klucze.save(json.loads(self.rfile.read(n)), {"flightbyte": fb_check, "windy": live.windy_check, "aerodatabox": board.sky_check})
        except klucze.Bad as e:
            return self.reply(400, {"error": str(e)})
        except ValueError:
            return self.reply(400, {"error": "Nieprawidłowe dane"})
        except Exception as e:
            print("klucze", type(e).__name__)
            return self.reply(500, {"error": "Nie udało się zapisać klucza"})
        self.reply(200, klucze.listing(user, {"flightbyte": fb_used(), "aerodatabox": board.sky_used()}))

    def do_GET(self):
        u = urlparse(self.path)
        if u.path in ("/api/flight", "/api/schedule"):
            return self.flight(parse_qs(u.query), flight if u.path == "/api/flight" else schedule)
        if u.path == "/api/sources":
            return self.safe(lambda: klucze.listing(self.headers.get("X-User"), {"flightbyte": fb_used(), "aerodatabox": board.sky_used()}))
        if u.path == "/api/orbits":
            return self.safe(orbits)
        if u.path == "/api/ship":
            mmsi = parse_qs(u.query).get("id", [""])[0]
            return self.safe(lambda: ship(mmsi)) if re.fullmatch(r"\d{5,9}", mmsi) else self.reply(400, {"error": "id"})
        if u.path == "/api/voyage":
            mmsi = parse_qs(u.query).get("id", [""])[0]
            return self.safe(lambda: ship_track(mmsi)) if re.fullmatch(r"\d{5,9}", mmsi) else self.reply(400, {"error": "id"})
        if u.path == "/api/photo":
            q = parse_qs(u.query)
            imo = q.get("imo", [""])[0]
            return self.safe(lambda: ship_photo(imo, q.get("name", [""])[0][:40])) if re.fullmatch(r"\d{7}", imo) else self.reply(400, {"error": "imo"})
        if u.path == "/api/stops":  # rozkład jednego tramwaju lub autobusu
            one = parse_qs(u.query).get("id", [""])[0]
            return self.safe(lambda: city.ride(one)) if re.fullmatch(r"[a-z]{3}:[tb][\w./ -]{1,60}", one) else self.reply(400, {"error": "id"})
        if u.path == "/api/ride":   # przystanki jednego pociągu lub autokaru
            trip = parse_qs(u.query).get("id", [""])[0]
            return self.safe(lambda: rail.ride(trip)) if re.fullmatch(r"\d{8}_\d\d:\d\d_[\w.:|/+ -]{1,160}", trip) else self.reply(400, {"error": "id"})
        if u.path == "/api/town":   # karta miasta: ludność, dworce, lotniska
            try:
                q = parse_qs(u.query)
                lat, lon, pop, geo = (float(q.get(k, ["0"])[0]) for k in ("lat", "lon", "pop", "geo"))
                if not (abs(lat) <= 90 and abs(lon) <= 180 and 0 <= pop < 1e9 and 0 <= geo < 1e12):
                    raise ValueError
            except ValueError:
                return self.reply(400, {"error": "lat, lon"})
            return self.safe(lambda: board.town(int(geo), lat, lon, pop, q.get("name", [""])[0][:80]))
        if u.path == "/api/board":  # odjazdy albo przyjazdy z jednego dworca na dobę
            q = parse_qs(u.query)
            stop = q.get("stop", [""])[0]
            return self.safe(lambda: board.trains(stop, q.get("arrive", [""])[0] == "1")) if re.fullmatch(r"[\w.:|/+() -]{1,200}", stop) else self.reply(400, {"error": "stop"})
        if u.path == "/api/flights":
            port = parse_qs(u.query).get("port", [""])[0]
            return self.safe(lambda: board.flights(port)) if re.fullmatch("[A-Z]{3}", port) and board.known(port) else self.reply(400, {"error": "port"})
        if u.path == "/api/find":   # miejscowości i lotniska; środek mapy tylko układa kolejność
            q = parse_qs(u.query)
            try:
                at = [float(q[k][0]) for k in ("lat", "lon")] if "lat" in q else [None, None]
                if at[0] is not None and not (abs(at[0]) <= 90 and abs(at[1]) <= 180):
                    raise ValueError
            except (KeyError, ValueError):
                return self.reply(400, {"error": "lat, lon"})
            return self.safe(lambda: places.find(q.get("q", [""])[0][:80], *at))
        if u.path not in ("/api/aircraft", "/api/ships", "/api/city", "/api/points", "/api/rail"):
            return super().do_GET()
        try:
            q = parse_qs(u.query)
            lat, lon, r = (float(q[k][0]) for k in ("lat", "lon", "r"))
            if not (all(map(math.isfinite, (lat, lon, r))) and abs(lat) <= 90 and abs(lon) <= 180):
                raise ValueError
        except (KeyError, ValueError):
            return self.reply(400, {"error": "Podaj lat, lon i r"})
        if u.path == "/api/ships":
            return self.safe(lambda: ships(lat, lon, min(250, max(20, r))))
        if u.path == "/api/rail":
            return self.safe(lambda: rail.near(lat, lon, min(900, max(5, r))))
        if u.path == "/api/points":
            layer = q.get("layer", [""])[0]
            if layer not in extra.FEEDS and layer not in extra.NEAR:
                return self.reply(400, {"error": "layer"})
            return self.safe(lambda: extra.points(layer, lat, lon, min(21000, max(1, r))))
        if u.path == "/api/city":   # tu promień w kilometrach
            return self.safe(lambda: city.near(lat, lon, min(150, max(2, r))))
        try:
            # promień w milach morskich, źródła pozwalają na najwyżej 250
            data = fetch(lat, lon, min(250, max(10, math.ceil(r / 10) * 10)))
            self.reply(200, {**data, "delay": round(time.time() - data["time"], 1)})
        except Exception as e:
            self.reply(502, {"error": str(e)})

    def safe(self, make):
        try:
            self.reply(200, make())
        except Exception as e:
            print(self.path.split("?")[0], type(e).__name__)
            self.reply(502, {"error": type(e).__name__})

    def flight(self, q, find):
        try:
            one = lambda k: q.get(k, [""])[0]
            lat, lon = float(one("lat")), float(one("lon"))
            track = float(one("track")) if one("track") else None
            if not (abs(lat) <= 90 and abs(lon) <= 180 and (track is None or math.isfinite(track))):
                raise ValueError
        except ValueError:
            return self.reply(400, {"error": "Podaj lat i lon"})
        try:
            self.reply(200, find(one("call").upper()[:8], one("id").lower()[:6], lat, lon, track))
        except Exception as e:
            self.reply(502, {"error": type(e).__name__})

    def reply(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    threading.Thread(target=city.keep_plans_fresh, daemon=True).start()
    threading.Thread(target=places.keep_fresh, daemon=True).start()
    srv = ThreadingHTTPServer((HOST, PORT), partial(Handler, directory=STATIC))
    print(f"Na tym komputerze:  http://localhost:{PORT}")
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("192.0.2.1", 9))
        print(f"Na telefonie (to samo Wi-Fi):  http://{s.getsockname()[0]}:{PORT}")
    except OSError:
        pass
    print("Koniec: Ctrl+C")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
