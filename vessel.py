"""Statki, szczegóły: skąd i dokąd płynie oraz zdjęcie.

Skąd: z historii pozycji Open Waters AIS szukamy ostatniego postoju w porcie.
Dokąd: cel wpisany przez załogę, kody portów zamieniamy na nazwy (UN/LOCODE, plik porty.tsv).
Zdjęcie: Wikimedia Commons, kategoria z numerem IMO statku, zawsze z autorem i licencją."""
import calendar
import functools
import html
import math
import os
import re
import time
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
NEAR = 12           # km: tak blisko portu postój liczy się jako postój w tym porcie
MONTH = 30 * 86400
ports = {}          # kod -> (nazwa, lat, lon, waga)


def load():
    if not ports:
        with open(os.path.join(HERE, "porty.tsv"), encoding="utf-8") as f:
            for row in f:
                code, name, lat, lon, weight = row.rstrip("\n").split("\t")
                ports[code] = (name, float(lat) if lat else None, float(lon) if lon else None, int(weight))
    return ports


def km(a, b, c, d):
    x = math.radians(d - b) * math.cos(math.radians((a + c) / 2))
    return 6371 * math.hypot(math.radians(c - a), x)


@functools.lru_cache(2000)
def near_port(lat, lon):
    """Najbliższy port. Większy port (waga) wygrywa z małą przystanią obok."""
    best, score = None, 1e9
    for code, (name, y, x, weight) in load().items():
        if y is None or abs(y - lat) > .2 or km(lat, lon, y, x) > NEAR:
            continue
        s = km(lat, lon, y, x) - 2 * weight
        if s < score:
            best, score = {"code": code, "name": name, "lat": y, "lon": x}, s
    return best


def port_at(lat, lon):
    return near_port(round(lat, 2), round(lon, 2))


def goal(text):
    """Cel wpisany przez załogę -> {text, stops: [port...]}; stops tylko wtedy, gdy kody są pewne."""
    text = re.sub(r"\s+", " ", (text or "").replace("@", " ")).strip()
    if not text:
        return None
    stops = []
    main = re.split(r" VIA ", text.upper())[0]
    for part in re.split(r"\s*(?:>+|=>|->|/|-| TO )\s*", main):
        code = re.sub(r"[ .]", "", part)
        p = load().get(code) if re.fullmatch(r"[A-Z]{2}[A-Z2-9]{3}", code) else None
        # „HAMBU” to nie kod, a pięcioliterowa nazwa portu może wyglądać jak kod innego kraju
        if not p or (" " not in part.strip() and any(x[0].upper() == code for x in ports.values())):
            stops = []
            break
        stops.append({"code": code, "name": p[0], "lat": p[1], "lon": p[2]})
    if not stops:
        same = [(c, p) for c, p in ports.items() if plain(p[0]) == plain(main) and p[1] is not None]
        same.sort(key=lambda x: -x[1][3])
        if same and all(km(*same[0][1][1:3], *p[1:3]) < 60 or same[0][1][3] - p[3] > 1 for c, p in same):       # nazwa bez dwóch znaczeń
            c, p = same[0]
            stops = [{"code": c, "name": p[0], "lat": p[1], "lon": p[2]}]
    return {"text": text, "stops": stops}


def plain(s):
    return re.sub(r"[^A-Z]", "", s.upper().translate(str.maketrans("ĄĆĘŁŃÓŚŹŻÄÖÜÅØÉ", "ACELNOSZZAOUAOE")))


def stamp(s):
    return calendar.timegm(time.strptime(s[:19], "%Y-%m-%dT%H:%M:%S"))


def voyage(track):
    """Historia pozycji -> {from, left, at, since, path}. at = port, w którym teraz stoi."""
    p = track.get("properties") or {}
    shape = track.get("geometry") or {}
    spots = shape.get("coordinates") or []
    if shape.get("type") == "Point":
        spots = [spots]
    rows = [(stamp(t), y, x, sog, nav) for t, (x, y), sog, nav in zip(p.get("times") or [], (s[:2] for s in spots), p.get("sog") or [], p.get("nav_status") or [])]
    moors = any(r[4] == 5 for r in rows)      # ta załoga zaznacza cumowanie, więc wierzymy tylko temu
    stays = []                                # postoje w portach: [port, od, do, numer ostatniego punktu]
    for i, (t, y, x, sog, nav) in enumerate(rows):
        still = sog is None or sog < .5
        if not still or nav == 1 or moors and nav != 5:
            continue
        last = stays[-1] if stays else None
        if last and km(y, x, last[4], last[5]) < 3 and all(km(r[1], r[2], y, x) < 8 for r in rows[last[3]:i]):
            last[2], last[3] = t, i
            continue
        port = port_at(y, x)
        if port:
            stays.append([port, t, t, i, y, x])
    if not stays:
        return {}
    out, here = {}, stays[-1]
    if all(km(r[1], r[2], here[4], here[5]) < 3 for r in rows[here[3]:]):     # nie odpłynął
        out.update(at=here[0], since=here[1] if here[1] > rows[0][0] else None)
        back = next((k for k in range(len(stays) - 2, -1, -1) if any(km(r[1], r[2], here[4], here[5]) > 8 for r in rows[stays[k][3]:here[3]])), None)
        if back is not None:
            out.update({"from": stays[back][0], "left": stays[back][2]})
        return out
    path = [[round(r[1], 4), round(r[2], 4)] for r in rows[here[3]:]]
    step = len(path) // 200 + 1
    out.update({"from": here[0], "left": here[2], "path": path[::step] + path[-1:]})
    return out


COMMONS = "https://commons.wikimedia.org/w/api.php?format=json&action=query&"


def photo(imo, name, get):
    """get(url) -> (json, czy odpowiedź jest ostateczna). Zwraca (zdjęcie albo {}, czy ostateczne)."""
    q = urllib.parse.quote
    d, ok = get(f"{COMMONS}list=categorymembers&cmtype=subcat|file&cmlimit=20&cmtitle={q(f'Category:IMO {imo}')}")
    if not d:
        return {}, ok
    items = [x["title"] for x in d.get("query", {}).get("categorymembers", [])]
    want = plain(name or "")
    mine = [t for t in items if want and want in plain(t)]        # statek mógł zmieniać nazwę
    cat = next((t for t in mine + items if t.startswith("Category:")), f"Category:IMO {imo}" if items else None)
    if not cat:
        return {}, ok
    d, ok = get(f"{COMMONS}generator=categorymembers&gcmtype=file&gcmlimit=30&gcmtitle={q(cat)}&prop=imageinfo&iiprop=url|mime|size"
                "|extmetadata&iiextmetadatafilter=Artist|LicenseShortName&iiurlwidth=500")
    found = []
    for x in ((d or {}).get("query", {}).get("pages") or {}).values():
        i = (x.get("imageinfo") or [{}])[0]
        meta = i.get("extmetadata") or {}
        licence = (meta.get("LicenseShortName") or {}).get("value")
        if i.get("mime") != "image/jpeg" or not licence or i["width"] < i["height"]:
            continue
        who = html.unescape(re.sub(r"<[^>]+>", "", (meta.get("Artist") or {}).get("value", ""))).strip()
        found.append((want not in plain(x["title"]), x["title"], {"src": i["thumburl"].split("?")[0], "w": i["thumbwidth"], "h": i["thumbheight"],
                      "link": i["descriptionurl"], "by": re.sub(r"\s+", " ", who)[:60] or "autor nieznany", "licence": licence}))
    return (min(found, key=lambda f: f[:2])[2] if found else {}), ok
