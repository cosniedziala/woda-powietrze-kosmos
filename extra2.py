"""Druga porcja warstw: lotniska, wiatr, fale, pyłki, ISS, GPS, narty, Wikipedia, stacje, przyroda, czujniki, pożary, rakiety, radio.

Format punktów i klasa Feed są w extra.py. Czasy ważności są dobrane do limitów podanych przez źródła.
"""
import json, re, threading, time
from datetime import datetime
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from city import get, km, stamp
from extra import SIDES, Feed, number, pl, point

HERE = ZoneInfo("Europe/Warsaw")


def load(url, timeout=25, **query):
    return json.loads(get(url + ("?" + urlencode(query) if query else ""), timeout=timeout))


def when(t):                # 1798295400 -> 26.12 o 15:30
    return datetime.fromtimestamp(t, HERE).strftime("%d.%m o %H:%M")


def times(n, one, few, many):
    return f"{n} {one if n == 1 else few if 1 < n % 10 < 5 and not 10 < n % 100 < 20 else many}"


class Spots:
    """Dane pytane dla miejsca: odpowiedź dla kratki mapy służy ttl sekund wszystkim ekranom."""

    def __init__(self, ask, grid, ttl):
        self.ask, self.grid, self.ttl, self.old, self.lock = ask, grid, ttl, {}, threading.Lock()

    def __call__(self, lat, lon, r):
        key = round(lat / self.grid), round(lon / self.grid)
        with self.lock:
            hit = self.old.get(key)
            if not hit or time.time() - hit[0] > self.ttl:
                try:
                    hit = time.time(), list(self.ask(key[0] * self.grid, key[1] * self.grid))
                except Exception as e:
                    print("Warstwa", self.ask.__name__, type(e).__name__, e)
                    if not hit:
                        raise RuntimeError("Źródło nie odpowiada")
                    hit = time.time() - self.ttl + 120, hit[1]      # stare dane, następna próba za 2 minuty
                self.old[key] = hit
                if len(self.old) > 60:
                    del self.old[min(self.old, key=lambda k: self.old[k][0])]
        rows = sorted(((km(lat, lon, p["lat"], p["lon"]), p) for p in hit[1]), key=lambda x: x[0])
        return [p for d, p in rows if d <= max(r, 5)], 0


# ---------- pogoda ----------
SKY = {"CLR": "Bezchmurnie", "SKC": "Bezchmurnie", "NSC": "Bez istotnych chmur", "CAVOK": "Bezchmurnie", "FEW": "Małe zachmurzenie", "SCT": "Chmury do połowy nieba",
       "BKN": "Duże zachmurzenie", "OVC": "Pełne zachmurzenie", "OVX": "Niebo niewidoczne"}
RULES = {"VFR": (0, "Dobre warunki do lotów"), "MVFR": (1, "Warunki do lotów na granicy dobrych"), "IFR": (3, "Niskie chmury albo słaba widoczność"),
         "LIFR": (4, "Bardzo niskie chmury albo mgła")}


def airports():
    for a in load("https://aviationweather.gov/api/data/metar", bbox="45,5,60,30", format="json"):
        if a.get("lat") is None:
            continue
        lvl, rule = RULES.get(a.get("fltCat"), (0, None))
        t, wind, deg, gust = (number(a.get(k)) for k in ("temp", "wspd", "wdir", "wgst"))
        far, base = str(a.get("visib") or ""), next((number(c.get("base")) for c in a.get("clouds") or [] if c.get("cover") in ("BKN", "OVC")), None)
        see = "10 km i więcej" if far.endswith("+") else f"{pl(number(far) * 1.609, 1)} km" if number(far) is not None else None
        yield point("metar:" + a["icaoId"], a["lat"], a["lon"], re.sub(r" (Arpt|Airport|Intl).*|,.*", "", a.get("name") or a["icaoId"]),
                    a["icaoId"] + (f" {pl(t)}°" if t is not None else ""), lvl,
                    [rule, t is not None and f"Temperatura {pl(t)}°C", wind is not None and ("Bez wiatru" if wind == 0 else f"Wiatr {pl(wind * 1.852)} km/h" + (f" {SIDES[round(deg / 45) % 8]}" if deg is not None else "") + (f", w porywach {pl(gust * 1.852)} km/h" if gust else "")),
                     see and "Widoczność " + see, SKY.get(a.get("cover")), base is not None and f"Podstawa chmur {pl(base * .3048)} m", a.get("altim") and f"Ciśnienie {pl(a['altim'])} hPa"],
                    seen=a.get("obsTime"))


def meteo(kind, spots, fields, host="api"):   # jeden punkt wraca jako obiekt, kilka jako lista
    d = load(f"https://{host}.open-meteo.com/v1/{kind}", latitude=",".join(str(s[0]) for s in spots), longitude=",".join(str(s[1]) for s in spots), current=fields, timezone="GMT")
    for s, x in zip(spots, d if isinstance(d, list) else [d]):
        yield s, x["current"], stamp(x["current"]["time"] + "+00:00")


GRID = [(lat, lon) for lat in range(49, 56) for lon in range(14, 25)]       # 77 miejsc co godzinę: 1848 z 10 000 zapytań dziennie


def wind():
    for (lat, lon), c, seen in meteo("forecast", GRID, "wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover"):
        v, deg, gust, sky = (number(c.get(k)) for k in ("wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "cloud_cover"))
        if v is None or deg is None:
            continue
        yield point(f"wind:{lat}:{lon}", lat, lon, f"Wiatr {pl(v)} km/h", pl(v), 4 if v >= 75 else 3 if v >= 50 else 2 if v >= 38 else 1 if v >= 20 else 0,
                    [f"Wieje {SIDES[round(deg / 45) % 8]}", gust is not None and f"W porywach {pl(gust)} km/h", sky is not None and f"Chmury zasłaniają {pl(sky)}% nieba", "Obliczenie modelu pogody, nie pomiar"],
                    val=v, deg=deg, sky=sky, seen=seen)


SEA = [(54.1, 14.6, "Zatoka Pomorska"), (54.5, 15.6, "Na północ od Kołobrzegu"), (54.8, 16.6, "Na północ od Ustki"), (55.0, 17.6, "Ławica Słupska"), (54.95, 18.5, "Na północ od Helu"),
       (54.55, 18.8, "Zatoka Gdańska"), (54.6, 19.4, "Mierzeja Wiślana"), (55.3, 15.7, "Okolice Bornholmu"), (55.6, 18.5, "Środkowy Bałtyk"), (55.8, 20.2, "Wybrzeże Litwy"), (54.6, 13.0, "Okolice Rugii"), (56.6, 19.2, "Na wschód od Gotlandii")]


def waves():
    for (lat, lon, name), c, seen in meteo("marine", SEA, "wave_height,wave_direction,wave_period,sea_surface_temperature", "marine-api"):
        h, deg, gap, t = (number(c.get(k)) for k in ("wave_height", "wave_direction", "wave_period", "sea_surface_temperature"))
        if h is None:
            continue
        yield point(f"wave:{lat}:{lon}", lat, lon, name, f"{pl(h, 1)} m", 4 if h >= 4 else 3 if h >= 2.5 else 2 if h >= 1.5 else 0,
                    [f"Fala {pl(h, 1)} m", deg is not None and f"Idzie {SIDES[round(deg / 45) % 8]}", gap is not None and f"Co {pl(gap)} s", t is not None and f"Woda {pl(t, 1)}°C", "Obliczenie modelu, nie do nawigacji"], val=h, seen=seen)


TOWNS = [("Poznań", 52.41, 16.93), ("Warszawa", 52.23, 21.01), ("Kraków", 50.06, 19.94), ("Wrocław", 51.11, 17.03), ("Łódź", 51.77, 19.46), ("Gdańsk", 54.35, 18.65), ("Szczecin", 53.43, 14.55),
         ("Bydgoszcz", 53.12, 18.01), ("Lublin", 51.25, 22.57), ("Białystok", 53.13, 23.16), ("Katowice", 50.26, 19.02), ("Rzeszów", 50.04, 22.0), ("Kielce", 50.87, 20.63), ("Olsztyn", 53.78, 20.48),
         ("Opole", 50.67, 17.93), ("Zielona Góra", 51.94, 15.5)]
# ziarna w metrze sześciennym, od których stężenie jest średnie, wysokie i bardzo wysokie (przybliżenie)
PLANTS = {"alder": ("olcha", 10, 45, 80), "birch": ("brzoza", 10, 75, 155), "grass": ("trawy", 10, 50, 120), "mugwort": ("bylica", 10, 50, 70), "ragweed": ("ambrozja", 5, 20, 50)}


def pollen():
    spots = [(lat, lon, name) for name, lat, lon in TOWNS]
    for (lat, lon, name), c, seen in meteo("air-quality", spots, ",".join(k + "_pollen" for k in PLANTS), "air-quality-api"):
        rows = []
        for k, (plant, *steps) in PLANTS.items():
            v = number(c.get(k + "_pollen"))
            if v is not None:
                rows.append((sum(v >= s for s in steps), v, plant))
        if not rows:
            continue
        rows.sort(reverse=True)
        lvl, v, plant = rows[0]
        yield point("pollen:" + name, lat, lon, "Pyłki: " + name, plant if v >= 1 else "brak", lvl and lvl + 1,
                    [["Prawie nic nie pyli" if v < 1 else "Niskie stężenie", "Średnie stężenie", "Wysokie stężenie", "Bardzo wysokie stężenie"][lvl]]
                    + [f"{plant.capitalize()}: {times(round(v), 'ziarno', 'ziarna', 'ziaren')} w m³" for _, v, plant in rows if v >= 1] + ["Prognoza modelu, nie pomiar"], seen=seen)


# ---------- okolica ----------
SLOPE = {"open": "Otwarty", "closed": "Zamknięty", "no_report": "Brak raportu"}


def ski():                  # źródło prosi o najwyżej jedno pobranie na godzinę
    for r in load("https://liftradar.eu/json/index.json", timeout=40)["resorts"]:
        at, snow, lifts, runs = r.get("location") or {}, r.get("snow") or {}, r.get("lifts") or {}, r.get("slopes") or {}
        if at.get("lat") is None:
            continue
        go, cm = r["status"] == "open", snow.get("mountain_cm") if snow.get("mountain_cm") is not None else snow.get("valley_cm")
        yield point("ski:" + r["id"], at["lat"], at["lon"], r["name"], r["name"] + (f" {pl(cm)} cm" if go and cm is not None else ""), 0,
                    [SLOPE.get(r["status"]), lifts.get("total") and f"Czynne wyciągi: {lifts.get('open') or 0} z {lifts['total']}", runs.get("total_km") and f"Otwarte trasy: {pl(runs.get('open_km') or 0, 1)} z {pl(runs['total_km'], 1)} km",
                     cm is not None and f"Śnieg {pl(cm)} cm", snow.get("fresh_cm") and f"Świeży śnieg {pl(snow['fresh_cm'])} cm", (r.get("avalanche") or {}).get("danger_level") and f"Zagrożenie lawinowe {r['avalanche']['danger_level']} w skali do 5"],
                    go=go, seen=stamp(r.get("checked_at")))


def wiki(lat, lon):
    for attempt in range(3):
        d = load("https://pl.wikipedia.org/w/api.php", action="query", generator="geosearch", ggscoord=f"{lat:.4f}|{lon:.4f}", ggsradius=10000, ggslimit=200,
                 prop="coordinates|description", colimit="max", format="json", formatversion=2)
        if "error" not in d:
            break
        time.sleep(1 + attempt)         # bywa zajęta i mówi o tym z kodem 200
    else:
        raise RuntimeError(d["error"].get("code"))
    for p in d.get("query", {}).get("pages", []):
        if p.get("coordinates"):
            c, text = p["coordinates"][0], p.get("description")
            yield point(f"wiki:{p['pageid']}", c["lat"], c["lon"], p["title"], p["title"], 0, [text and text[0].upper() + text[1:]], link=f"https://pl.wikipedia.org/?curid={p['pageid']}")


def chargers():             # dane Open Charge Map podane przez Pumperly
    for f in load("https://pumperly.com/api/stations", timeout=50, bbox="14.0,48.9,24.3,55.0", fuel="EV")["features"]:
        p, (lon, lat) = f["properties"], f["geometry"]["coordinates"]
        kw = number(p.get("powerKw"))
        yield point("ev:" + p["id"], lat, lon, p.get("name") or "Ładowarka", f"{pl(kw)} kW" if kw else "?", 0,
                    [f"Moc do {pl(kw)} kW" if kw else "Moc nieznana", ", ".join(x.strip(" ,") for x in (p.get("address"), p.get("city")) if x), "Nie wiadomo, czy teraz jest wolna"], val=kw or 0)


def fuel():                 # OpenStreetMap: Pumperly bierze polskie stacje ze źródła, które tego zabrania
    q = '[out:json][timeout:50];area["ISO3166-1"="PL"][admin_level=2]->.a;nwr(area.a)[amenity=fuel];out center tags qt;'
    for e in json.loads(get("https://overpass-api.de/api/interpreter", data=urlencode({"data": q}).encode(), timeout=60))["elements"]:
        t, c = e.get("tags", {}), e.get("center") or e
        if t.get("access") in ("private", "no") or "lat" not in c:
            continue
        name = t.get("brand") or t.get("name") or t.get("operator") or "Stacja paliw"
        kinds = [label for key, label in (("fuel:lpg", "LPG"), ("fuel:cng", "CNG"), ("fuel:diesel", "olej napędowy"), ("fuel:octane_95", "95"), ("fuel:octane_98", "98")) if t.get(key) == "yes"]
        yield point(f"fuel:{e['type'][0]}{e['id']}", c["lat"], c["lon"], name, name, 0,
                    [" ".join(x for x in (t.get("addr:street"), t.get("addr:housenumber"), t.get("addr:city")) if x), "Czynna całą dobę" if t.get("opening_hours") == "24/7" else t.get("opening_hours") and "Godziny: " + t["opening_hours"], kinds and "Paliwa: " + ", ".join(kinds)])


LIFE = {"Aves": "Ptak", "Mammalia": "Ssak", "Plantae": "Roślina", "Fungi": "Grzyb", "Insecta": "Owad", "Arachnida": "Pajęczak", "Amphibia": "Płaz", "Reptilia": "Gad", "Mollusca": "Mięczak", "Actinopterygii": "Ryba", "Protozoa": "Śluzowiec lub pierwotniak"}


def wild(lat, lon):         # tylko obserwacje na otwartych licencjach, bez zdjęć
    for o in load("https://api.inaturalist.org/v1/observations", lat=round(lat, 2), lng=round(lon, 2), radius=35, order_by="observed_on", per_page=100, locale="pl", license="cc0,cc-by,cc-by-nc")["results"]:
        t = o.get("taxon") or {}
        if not o.get("location") or not t.get("name"):
            continue
        name, (a, b) = t.get("preferred_common_name") or t["name"], o["location"].split(",")
        name = name[0].upper() + name[1:]
        yield point(f"wild:{o['id']}", a, b, name, name, 0, [LIFE.get(t.get("iconic_taxon_name"), "Organizm"), t["name"] if t["name"].lower() != name.lower() else None,
                    o.get("obscured") and "Miejsce celowo podane niedokładnie", "Gatunek potwierdzony przez społeczność" if o.get("quality_grade") == "research" else "Gatunek czeka na potwierdzenie"],
                    kind=t.get("iconic_taxon_name"), seen=stamp(o.get("time_observed_at") or f"{o.get('observed_on')}T12:00:00+01:00"), link="https://www.inaturalist.org/observations/" + str(o["id"]))


DUST = (13, 35, 55, 75, 110)        # progi PM2,5 takie jak w polskim indeksie jakości powietrza


def sensors():
    places = {}
    for m in load("https://data.sensor.community/airrohr/v1/filter/country=PL", timeout=40):
        at = m["location"]
        if at.get("indoor"):
            continue
        place = places.setdefault(at["id"], {"at": at, "seen": 0})
        place["seen"] = max(place["seen"], stamp(m["timestamp"].replace(" ", "T") + "+00:00") or 0)
        for v in m["sensordatavalues"]:
            x = number(v["value"])
            if x is not None:
                place.setdefault(v["value_type"], x)
    for id, p in places.items():
        fine, thick, t, wet, noise = (p.get(k) for k in ("P2", "P1", "temperature", "humidity", "noise_LAeq"))
        fine = fine if fine is not None and 0 <= fine < 900 else None
        t = t if t is not None and -40 < t < 50 else None
        if fine is None and t is None and noise is None:
            continue
        lvl = sum(fine >= s for s in DUST) if fine is not None else 0
        yield point(f"sensor:{id}", p["at"]["latitude"], p["at"]["longitude"], "Czujnik mieszkańca", pl(fine) if fine is not None else f"{pl(t)}°" if t is not None else f"{pl(noise)} dB", lvl,
                    [fine is not None and f"Pył PM2,5: {pl(fine)} µg/m³", fine is not None and thick is not None and 0 <= thick < 1900 and f"Pył PM10: {pl(thick)} µg/m³", t is not None and f"Temperatura {pl(t, 1)}°C",
                     noise is not None and f"Hałas {pl(noise)} dB", fine is not None and (wet or 0) > 85 and "Jest bardzo wilgotno, więc wynik pyłu może być zawyżony"], seen=p["seen"] or None, dust=fine is not None)


def radio():                # na stronie https zagra tylko strumień https
    for s in load("https://de1.api.radio-browser.info/json/stations/search", countrycode="PL", has_geo_info="true", hidebroken="true", limit=1000):
        if s.get("url_resolved", "").startswith("https://") and s.get("geo_lat") is not None and not s.get("hls"):
            name = s["name"].strip()
            yield point("radio:" + s["stationuuid"], s["geo_lat"], s["geo_long"], name, name, 0, [s.get("tags") and "Gatunek: " + ", ".join(s["tags"].split(",")[:4]), s.get("bitrate") and f"Jakość {s['bitrate']} kb/s"], audio=s["url_resolved"])


# ---------- ciekawostki ----------
WAY = {"N": "na północy", "NE": "na północnym wschodzie", "E": "na wschodzie", "SE": "na południowym wschodzie", "S": "na południu", "SW": "na południowym zachodzie", "W": "na zachodzie", "NW": "na północnym zachodzie"}


def side(x):                # źródło bywa dokładniejsze, np. ENE
    return WAY.get(x) or WAY.get((x or "")[-2:]) or ""


def station(lat, lon):
    sat = load("https://starport.im/api/passes", lat=round(lat, 1), lon=round(lon, 1), hours=96)["satellites"][0]
    good = [(stamp(p["start"]), p) for p in sat.get("passes", []) if p["durationSeconds"] >= 60 and stamp(p["end"]) > time.time()]
    text = [f"{when(t)}, przez {times(max(1, round(p['durationSeconds'] / 60)), 'minutę', 'minuty', 'minut')}. Pojawi się {side(p.get('startDirection'))}, najwyżej {pl(p['peakElevationDeg'])}° nad horyzontem" for t, p in good[:4]]
    yield point("iss:next", lat, lon, "Stacja kosmiczna nad Tobą", "ISS " + datetime.fromtimestamp(good[0][0], HERE).strftime("%d.%m %H:%M") if good else "ISS: brak", 0,
                (["Widać ją gołym okiem, gdy nie ma chmur"] + text) if good else ["Przez 4 dni nie będzie jej widać"])


def jamming():
    d = load("https://starport.im/api/interference")
    for c in d["cells"]:
        lat, lon, size, share = c["lat0"], c["lon0"], c["sizeDeg"], c["share"]
        yield point(f"gps:{lat}:{lon}:{size}", lat + size / 2, lon + size / 2, "Zakłócenia GPS", f"GPS {pl(share * 100)}%", {"low": 0, "medium": 3, "high": 4}.get(c["level"], 0),
                    [{"low": "Prawie bez zakłóceń", "medium": "Średnie zakłócenia", "high": "Silne zakłócenia"}.get(c["level"]), f"Słabą dokładność pozycji zgłasza {pl(share * 100)}% samolotów", f"Sprawdzono {times(c['counted'], 'samolot', 'samoloty', 'samolotów')} w tym polu"],
                    size=size, seen=d["sampledTo"] / 1000)


def fires():
    for e in load("https://kanari.io/api/events", timeout=40, hours=24)["events"]:
        (lon, lat), mw = e["centroid"], number(e.get("maxFrp"))
        yield point("fire:" + e["id"], lat, lon, "Gorące miejsce z satelity", f"{pl(mw)} MW" if mw else "", 1, ["Może to być pożar, ale też wypalanie pól, huta albo wulkan", f"Satelity widziały je {times(e['count'], 'raz', 'razy', 'razy')} w ciągu doby", mw and f"Największa moc {pl(mw)} MW"],
                    val=mw or 0, seen=stamp(e.get("lastSeen")))


STATE = {1: "Termin potwierdzony", 2: "Termin jeszcze niepewny", 3: "Start udany", 4: "Start nieudany", 5: "Odliczanie wstrzymane", 6: "Rakieta właśnie leci", 7: "Częściowo nieudany", 8: "Termin wstępny"}


def rockets():              # bez klucza 15 zapytań na godzinę, my robimy 2
    pads = {}
    for r in load("https://ll.thespacedevs.com/2.2.0/launch/upcoming/", limit=25)["results"]:
        pad, t = r.get("pad") or {}, stamp(r["net"])
        if pad.get("latitude") is not None and t and t > time.time() - 86400:
            pads.setdefault((pad["latitude"], pad["longitude"]), []).append((t, r))
    for (lat, lon), list_ in pads.items():      # na mapie najbliższy start, kolejne z tej wyrzutni na karcie
        list_.sort(key=lambda x: x[0])
        t, r = list_[0]
        rocket, _, cargo = r["name"].partition(" | ")
        yield point("rocket:" + r["id"], lat, lon, rocket, rocket, 0,
                    [f"{'Start' if t > time.time() else 'Start był'} {when(t)}", STATE.get(r["status"]["id"], r["status"]["name"]), cargo and "Ładunek: " + cargo, (r["pad"].get("location") or {}).get("name"),
                     *(f"Potem {when(x)}: {y['name']}" for x, y in list_[1:4])],
                    link=r.get("slug") and "https://spacelaunchnow.app/launch/" + r["slug"] + "/")


FEEDS = {
    "metar": Feed("metar", airports, 900), "wind": Feed("wind", wind, 3600, retry=600), "wave": Feed("wave", waves, 3600, retry=600),
    "pollen": Feed("pollen", pollen, 3 * 3600, retry=900, keep=12 * 3600), "ski": Feed("ski", ski, 3700, retry=3700, keep=86400),
    "ev": Feed("ev", chargers, 2 * 86400, retry=3600, keep=30 * 86400), "fuel": Feed("fuel", fuel, 7 * 86400, retry=3600, keep=60 * 86400),
    "sensor": Feed("sensor", sensors, 300, retry=300, keep=3600), "radio": Feed("radio", radio, 86400, retry=3600, keep=30 * 86400),
    "gps": Feed("gps", jamming, 900, retry=300, keep=6 * 3600), "fire": Feed("fire", fires, 900, retry=300), "rocket": Feed("rocket", rockets, 1800, retry=1800, keep=12 * 3600),
}
NEAR = {"wiki": Spots(wiki, .05, 86400), "wild": Spots(wild, .2, 3600), "iss": Spots(station, .1, 3 * 3600)}
