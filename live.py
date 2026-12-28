"""Kamery na żywo i odbiorniki radiowe, których można słuchać w przeglądarce.

Kamery: OpenStreetMap (contact:webcam), a po wpisaniu klucza w Ustawieniach także Windy Webcams. Odbiorniki: katalog Receiverbook i opis pasm, który każdy OpenWebRX
sam publikuje pod /status.json. Niczego nie nagrywamy ani nie przekazujemy dalej, prowadzimy tylko na stronę właściciela.
Adresy pochodzą od obcych osób, więc serwer łączy się tylko z publicznymi komputerami.
"""
import ipaddress, json, math, re, socket, ssl, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from html import unescape
from urllib.parse import urlencode, urlparse

import klucze
from city import AGENT, get
from extra import Feed, point


# ---------- bezpieczne zaglądanie pod cudze adresy ----------
def public(url):
    u = urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise ValueError("adres")
    for x in socket.getaddrinfo(u.hostname, u.port or (443 if u.scheme == "https" else 80), type=socket.SOCK_STREAM):
        if not ipaddress.ip_address(x[4][0].split("%")[0]).is_global:
            raise ValueError("sieć wewnętrzna")


class Careful(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        public(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


OPENER = urllib.request.build_opener(Careful, urllib.request.HTTPSHandler(context=ssl.create_default_context()))      # jeden na wszystko, bo każdy trzyma kilka MB certyfikatów
CREW = 12                       # tyle adresów naraz


def peek(url, most=0, timeout=7):
    public(url)
    with OPENER.open(urllib.request.Request(url, headers={"User-Agent": AGENT}), timeout=timeout) as res:
        return res.read(most) if most else b""


# ---------- kamery ----------
OVERPASS = "https://overpass-api.de/api/interpreter"
AREA = "(35,-12,71,35)"         # Europa
JUNK = re.compile(r"googleusercontent|plus\.google|blogspot|pioupiou\.com|balisemeteo|facebook\.com|webcams\.travel", re.I)
CAM = {"road": "Kamera drogowa", "sea": "Kamera nad wodą", "hill": "Kamera w górach", "town": "Kamera"}


def cam_kind(t, url):
    zone = t.get("surveillance:zone", "")
    if zone == "traffic" or t.get("surveillance") == "traffic" or "highway" in t or re.search(r"traffic|asfinag|verkehr|vegvesen|dgt\.es|inforoute|gddkia|traxelektronik", url, re.I):
        return "road"
    if zone in ("harbour", "beach") or t.get("natural") == "beach" or t.get("leisure") in ("marina", "beach_resort") or "harbour" in t \
            or re.search(r"beach|plaż|plaz[ay]|port\b|marina|nadmorski|hel\b", f"{t.get('name', '')} {url}", re.I):
        return "sea"
    high = re.match(r"\d+", t.get("ele", ""))
    if high and int(high[0]) >= 600 or t.get("tourism") == "alpine_hut" or t.get("natural") == "peak" or re.search(r"tirol|bergfex|foto-webcam|\bski\b", url, re.I):
        return "hill"
    return "town"


def cam_list(elements):
    seen = set()
    for e in elements:
        t, at = e.get("tags", {}), e.get("center") or e
        url = t.get("contact:webcam", "").split(";")[0].strip()
        if url.startswith("www."):
            url = "https://" + url
        if not re.match(r"https?://[^\s\"'<>]+$", url) or JUNK.search(url) or "lat" not in at or (url, round(at["lat"], 3)) in seen:
            continue
        seen.add((url, round(at["lat"], 3)))
        kind = cam_kind(t, url)
        name = t.get("name") or t.get("description") or t.get("ref") or CAM[kind]
        yield point(f"cam:{e['type'][0]}{e['id']}", at["lat"], at["lon"], name[:80], name[:28], 0,
                    [CAM[kind], t.get("operator") and "Prowadzi: " + t["operator"][:60]], kind=kind, link=url,
                    photo=url if re.match(r"https://\S+\.(jpe?g|png)(\?|$)", url, re.I) else None)


def answers(url):               # odmowa dla skryptu (403) nie znaczy, że kamery nie ma
    try:
        peek(url)
        return True
    except urllib.error.HTTPError as e:
        return e.code not in (401, 404, 410) and e.code < 500
    except Exception:
        return False


def cams():
    rows = list(cam_list(json.loads(get(OVERPASS, data=urlencode({"data": f'[out:json][timeout:60];nwr["contact:webcam"]{AREA};out center tags;'}).encode(), timeout=70))["elements"]))
    hosts = {}
    for p in rows:
        hosts.setdefault(urlparse(p["link"]).netloc, []).append(p["link"])
    ask = [u for x in hosts.values() for u in dict.fromkeys(x[:3])]      # u jednego właściciela sprawdzamy trzy pierwsze
    with ThreadPoolExecutor(CREW) as pool:
        good = dict(zip(ask, pool.map(answers, ask)))
    alive = {h: any(good[u] for u in x[:3]) for h, x in hosts.items()}
    if ask and sum(good.values()) < len(ask) / 4:
        raise OSError("prawie nic nie odpowiada, to raczej nasza sieć")
    return [p for p in rows if good.get(p["link"], alive[urlparse(p["link"]).netloc])]


# ---------- kamery Windy ----------
WINDY = "https://api.windy.com/webcams/api/v3/webcams?"
SORTS = [("road", {"traffic"}), ("sea", {"beach", "coast", "port", "harbor", "marina", "bay", "lake", "river", "island", "underwater"}), ("hill", {"mountain", "ski"})]
windy_old, windy_lock = {}, threading.Lock()      # widok mapy -> (czas, kamery); tylko w pamięci, bo danych Windy nie wolno rozpowszechniać


def windy_ask(key, **query):
    req = urllib.request.Request(WINDY + urlencode(query, safe=","), headers={"User-Agent": AGENT, "x-windy-api-key": key})
    with urllib.request.urlopen(req, timeout=12) as res:
        return json.load(res)


def windy_check(key):
    try:
        windy_ask(key, limit=1)
    except urllib.error.HTTPError as e:
        print("Windy, sprawdzenie klucza: HTTP", e.code)
        if e.code in (401, 403):
            raise klucze.Bad("Windy nie przyjmuje tego klucza, nic nie zapisałem")
    except Exception as e:
        print("Windy, sprawdzenie klucza:", type(e).__name__)


def windy_cam(w):
    at, play, has = w["location"], w.get("player") or {}, {c["id"] for c in w.get("categories") or []}
    kind, live = next((k for k, x in SORTS if x & has), "town"), bool(play.get("live"))
    show = play.get("live") or play.get("day") or ""
    if w.get("status") != "active" or not show.startswith("https://webcams.windy.com/"):
        return None
    return point(f"cam:w{w['webcamId']}", at["latitude"], at["longitude"], w["title"][:80], w["title"][:28], 0,
                 ["Obraz na żywo" if live else "Zdjęcie co kilka lub kilkanaście minut, można przewinąć ostatnią dobę"], kind=kind,
                 play=show, link=f"https://www.windy.com/webcams/{w['webcamId']}")


def windy(lat, lon, r):         # do 200 najpopularniejszych kamer w oglądanym obszarze
    key = klucze.get("windy")
    if not key:
        return []
    up, side = r / 111, min(180, r / 111 / max(.1, math.cos(math.radians(lat))))
    box = ",".join(f"{x:.2f}" for x in (min(89, lat + up), min(180, lon + side), max(-89, lat - up), max(-180, lon - side)))
    with windy_lock:
        hit = windy_old.get((key, box))
    if hit and time.time() - hit[0] < 900:
        return hit[1]
    try:
        page = lambda n: windy_ask(key, limit=50, offset=n, bbox=box, include="categories,location,player", lang="pl")
        first = page(0)
        with ThreadPoolExecutor(3) as pool:
            rest = list(pool.map(page, range(50, min(200, first["total"]), 50)))
        rows = [p for d in [first, *rest] for w in d["webcams"] if (p := windy_cam(w))]
        wait = 0
    except Exception as e:      # po błędzie pytamy znowu za minutę, a na mapie zostają poprzednie
        print("Windy", type(e).__name__, getattr(e, "code", ""))
        rows, wait = hit[1] if hit else [], 840
    with windy_lock:
        if len(windy_old) > 60:
            windy_old.clear()
        windy_old[key, box] = time.time() - wait, rows
    return rows


MORE = {"cam": windy}


# ---------- nasłuch ----------
BANDS = {"air": (118e6, 136.99e6), "sea": (156e6, 157.5e6), "iss": (145.79e6, 145.81e6)}
SAYS = {"air": "Samoloty i wieże", "sea": "Statki i porty", "iss": "Radioamatorzy i ISS"}
WORDS = {"air": re.compile(r"air ?band|11[08]-1[34]\d ?mhz", re.I), "sea": re.compile(r"marine|maritime", re.I)}


def bands(status):              # {"air": ["AirBand1", ...]}: które nastawy odbiornika obejmują dane pasmo
    out = {}
    for sdr in status.get("sdrs") or []:
        for p in sdr.get("profiles") or []:
            name = re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]*>", "", str(p.get("name", ""))))).strip()
            if not name or "🔑" in name or re.search(r"\bais\b|ads-?b|noaa|acars|meteor|\bvdl", name, re.I):       # na hasło albo same dane
                continue
            half = p["sample_rate"] / 2
            for band, (lo, hi) in BANDS.items():
                if p["center_freq"] - half < hi and p["center_freq"] + half > lo and name not in out.get(band, []):
                    out.setdefault(band, []).append(name[:40])
    return out


def tidy(label):
    label = re.sub(r"[^\w\s.,/()+&'\[\]:-]", " ", unescape(re.sub(r"<[^>]*>", " ", label)))
    return re.sub(r"\s+", " ", label).strip(" -,:")[:60] or "Odbiornik"


def receivers():
    page = get("https://www.receiverbook.de/map", timeout=30).decode("utf-8", "replace")
    sites, _ = json.JSONDecoder().raw_decode(page, page.index("[", page.index("var receivers =")))
    list_ = [(s["location"]["coordinates"], r) for s in sites for r in s["receivers"]]

    def look(x):
        (lon, lat), r = x
        has = {b: [] for b, w in WORDS.items() if w.search(r["label"])}
        if r["type"] == "OpenWebRX":
            try:
                has = bands(json.loads(peek(r["url"].rstrip("/") + "/status.json", 300000)))
            except Exception:
                return None
        if not has or not re.match(r"https?://[^\s\"'<>]+$", r["url"]):
            return None
        name = tidy(r["label"])
        return point("sdr:" + r["url"], lat, lon, name, name[:24], 0,
                     ["Publiczny odbiornik radiowy, słuchasz w przeglądarce", *(f"{SAYS[b]}: " + (", ".join(p[:6]) if p else "od razu po wejściu") for b, p in has.items())],
                     bands={b: p[:6] for b, p in has.items()}, link=r["url"])

    with ThreadPoolExecutor(CREW) as pool:
        rows = [p for p in pool.map(look, list_) if p]
    return list({p["id"]: p for p in rows}.values())


FEEDS = {
    "cam": Feed("cam", cams, 7 * 86400, retry=6 * 3600, keep=60 * 86400),
    "sdr": Feed("sdr", receivers, 86400, retry=3600, keep=14 * 86400),
}
