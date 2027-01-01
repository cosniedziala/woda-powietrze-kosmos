{
// numer wersji z adresu app.js?v=..., żeby telefon nie trzymał starych plików
const VER = '?' + ((document.currentScript?.src || '').split('?')[1] || 'v=0');
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('wpk2-' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('wpk2-' + k, JSON.stringify(v)); } catch {} },
};
const START = window.WPKS?.home || { name: 'Poznań', lat: 52.408, lon: 16.934 };   // własne miejsce: ustawienia.js
const POLL = 5000;            // co ile pytamy serwer
const LOST = 60;              // po tylu sekundach bez pozycji samolot znika
let home = store.get('home', START);
let view = store.get('view', 'map');
let demo = false, online = false, base = null, picked = null, source = '', lastOk = 0, error = '';
let range = 150;              // promień radaru w km
const fleets = { air: new Map(), sea: new Map(), city: new Map(), rail: new Map() };
// Warstwy punktowe: nazwa, co ile sekund odświeżać, czy pobieramy od razu całość
const POINTS = { nature: ['Zjawiska NASA', 1800, true], quake: ['Trzęsienia ziemi', 120, true], river: ['Stany rzek', 600], smog: ['Jakość powietrza', 600],
  bike: ['Rowery miejskie', 120], temp: ['Temperatura i wiatr', 300, true], warn: ['Ostrzeżenia IMGW', 600, true], sonde: ['Balony pogodowe', 30, true] };
for (const x of window.WPKL || []) POINTS[x.id] ??= [x.name, x.every, x.whole, x];   // warstwy dopisane w warstwy2.js
const NAMES = { air: 'Samoloty', sea: 'Statki', city: 'Tramwaje i autobusy', rail: 'Pociągi i autokary', rain: 'Deszcz', orbit: 'Satelity', stars: 'Gwiazdy i planety', ...Object.fromEntries(Object.entries(POINTS).map(([k, x]) => [k, x[0]])) };
const extra = Object.fromEntries(Object.keys(POINTS).map(L => [L, { items: new Map(), at: -1e9, key: '', busy: false, ok: true, wait: 0 }]));
let on = store.get('warstwy', null) || { ...store.get('layers', {}), air: true, sea: true, city: true, rail: true };
if ('iss' in on) { if (on.iss) on.orbit = true; delete on.iss; }      // dawna warstwa stawiała znak ISS nad domem, prawdziwa stacja jest w satelitach
let rules = WPKF.restore(store.get('filters', null));
const find = id => { if (id == null) return; if (id === 'spot') return spot?.mark ? Object.assign(spot, { id, L: 'spot' }) : undefined; for (const f of Object.values(fleets)) if (f.has(id)) return f.get(id); for (const e of Object.values(extra)) if (e.items.has(id)) return e.items.get(id); };
const visible = p => p.id === picked || WPKF.passes(p, rules);
let follow = false;
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const now = () => performance.now() / 1000;

// Miejsca do szybkiego skoku: akweny i miasta z komunikacją
const BASINS = [['Zatoka Gdańska', 54.52, 18.86], ['Świnoujście', 53.98, 14.3], ['Rotterdam', 51.95, 4.0], ['Bosfor', 41.08, 29.02], ['Gibraltar', 35.98, -5.5]]
  .map(([name, lat, lon]) => ({ name, lat, lon }));
const TOWNS = [['poz', 'Poznań', 52.408, 16.934], ['waw', 'Warszawa', 52.232, 21.006], ['krk', 'Kraków', 50.062, 19.938], ['wro', 'Wrocław', 51.11, 17.032],
  ['lod', 'Łódź', 51.77, 19.457], ['gda', 'Gdańsk', 54.372, 18.62], ['szc', 'Szczecin', 53.429, 14.553]].map(([id, name, lat, lon]) => ({ id, name, lat, lon }));
let spot = store.get('spot', null);      // wybrane miejsce z listy, inaczej patrzymy na dom
const hub = () => spot || home;

/* ---------- geometria ---------- */
const rad = Math.PI / 180, KM = 111.195;
function polar(a, b) {        // odległość w km i azymut z a do b
  const f1 = a.lat * rad, f2 = b.lat * rad, dl = (b.lon - a.lon) * rad;
  const h = Math.sin((f2 - f1) / 2) ** 2 + Math.cos(f1) * Math.cos(f2) * Math.sin(dl / 2) ** 2;
  return { km: 12742 * Math.asin(Math.sqrt(h)),
    deg: (Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)) / rad + 360) % 360 };
}
function ahead(p, s) {        // dokąd doleci w s sekund, lecąc prosto
  const d = (p.kmh || 0) / 3600 * s;
  if (p.track == null) return { lat: p.lat, lon: p.lon };
  return { lat: p.lat + d * Math.cos(p.track * rad) / KM,
    lon: p.lon + d * Math.sin(p.track * rad) / (KM * Math.cos(p.lat * rad)) };
}
function where(p) {           // pozycja teraz, z łagodną korektą po nowym odczycie
  if (p.got == null) return p;
  const t = now(), slow = p.L === 'city' ? 9 : p.L === 'rail' ? 5 : 1.5, k = Math.max(0, 1 - (t - p.got) / slow);
  const q = p.L === 'air' ? ahead(p, Math.min(t - p.t, 30)) : p.L === 'sea' ? ahead(p, Math.min(t - p.t, 300)) : p.L === 'rail' ? ahead(p, Math.min(t - p.t, 40, Math.max(0, p.end - Date.now() / 1000))) : p;
  return { lat: q.lat + (p.dLat || 0) * k, lon: q.lon + (p.dLon || 0) * k };
}
const SIDES = ['na północ', 'na północny wschód', 'na wschód', 'na południowy wschód', 'na południe', 'na południowy zachód', 'na zachód', 'na północny zachód'];
const side = d => SIDES[Math.round(d / 45) % 8];
const num = n => Math.round(n).toLocaleString('pl-PL');
function plural(n, a, b, c) {
  return n === 1 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? b : c;
}

/* ---------- mapa ---------- */
const areas = d => ({ type: 'geojson', data: d });
function offlineStyle() {     // własna mapa z pliku base.json, działa bez internetu
  const line = (id, color, w) => ({ id, type: 'line', minzoom: 3.500, source: id, layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': color, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 5, w[0], 12, w[1]] } });
  const fill = (id, color) => ({ id, type: 'fill', minzoom: id === 'world' ? 0 : 3.500, source: id, paint: { 'fill-color': color } });
  return { version: 8,
    sources: Object.fromEntries(['world', 'land', 'lakes', 'urban', 'rivers', 'borders', 'roads'].map(k => [k, areas(base[k])])),
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0d2b30' } },
      { ...fill('world', '#1f2a26'), maxzoom: 3.500 }, fill('land', '#1f2a26'), fill('urban', '#2e3a35'), fill('lakes', '#0f363b'), line('rivers', '#174a50', [.5, 5]),
      line('roads', '#47544d', [.4, 3.5]), line('borders', '#8b9a8f', [.8, 2])] };
}
let map = null;
async function startMap() {
  const [b, w] = await Promise.all(['base.json', 'world.json'].map(f => fetch(f + VER).then(r => r.json())));
  base = { ...b, world: w };
  try {
    map = new maplibregl.Map({ container: 'map', style: offlineStyle(), center: [hub().lon, hub().lat], zoom: 6.5,
      minZoom: .5, maxZoom: 17, maxPitch: 0, attributionControl: false, fadeDuration: 0 });
  } catch (e) { view = 'radar'; map = null; $('vmap').disabled = true; $('vmap').title = 'Mapa nie działa w tej przeglądarce'; return; }
  map.on('render', () => { if (view === 'map') draw(); });
  map.on('click', e => pick(e.point.x, e.point.y));
  map.on('error', () => {});
  map.on('dragstart', () => { follow = false; card(); });
  map.on('styledata', () => rainSoon());
  let timer; map.on('moveend', () => { clearTimeout(timer); timer = setTimeout(poll, 400); });
}
async function betterMap() {  // szczegółowa mapa OpenStreetMap, gdy jest internet
  try {
    const url = 'https://tiles.openfreemap.org/styles/dark';
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return;
    map.setStyle(await r.json(), { diff: false });
    map.once('styledata', () => { online = true; credit(); });
  } catch {}
}
function credit() {
  const link = (url, name) => `<a href="${url}">${name}</a>`, x = [];
  x.push(online ? `Mapa: ${link('https://openfreemap.org', 'OpenFreeMap')} © ${link('https://www.openmaptiles.org/', 'OpenMapTiles')}, dane © ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}` : 'Mapa: Natural Earth');
  if (!demo && (on.orbit || on.stars)) x.push(`Orbity: ${link('https://celestrak.org', 'CelesTrak')}`, 'Gwiazdy: d3-celestial', `Zorza: ${link('https://www.swpc.noaa.gov', 'NOAA SWPC')}`);
  if (!demo) {
    x.push(`Wyszukiwarka: ${link('https://www.geonames.org', 'GeoNames')} (CC BY 4.0), ${link('https://ourairports.com', 'OurAirports')}`);
    if (on.air) x.push(`Samoloty: ${link('https://adsb.fi', 'adsb.fi')}, ${link('https://adsb.lol', 'adsb.lol')}`, `Trasy: ${link('https://www.adsbdb.com', 'adsbdb')}, ${link('https://hexdb.io', 'hexdb')}`, `Starty: ${link('https://opensky-network.org', 'OpenSky')}`);
    if (on.sea) x.push(`Statki: ${link('https://openwaters.io/ais/', 'Open Waters AIS')} (${link('https://www.aishub.net', 'AISHub')}, Kystverket, Digitraffic, stacje ochotników). Nie do nawigacji.`, `Porty: ${link('https://github.com/datasets/un-locode', 'UN/LOCODE')}`, `Zdjęcia statków: ${link('https://commons.wikimedia.org', 'Wikimedia Commons')}`);
    if (on.city) x.push(`Komunikacja: ZTM Poznań, ZTM Warszawa przez ${link('https://mkuran.pl/gtfs/', 'mkuran.pl')}, ZTP Kraków, MPK Wrocław, Łódź, ZTM Gdańsk, ZDiTM Szczecin`);
    if (on.rail) x.push(`Pociągi i autokary: ${link('https://transitous.org/sources/', 'Transitous i źródła')}`);
    if (on.rain) x.push(`Deszcz: ${link('https://www.rainviewer.com', 'RainViewer')}`);
    if (on.temp || on.warn || on.river) x.push('Źródłem pochodzenia danych jest IMGW-PIB, dane zostały przetworzone');
    if (on.smog) x.push('Powietrze: GIOŚ'); if (on.bike) x.push('Rowery: Nextbike, Mevo');
    if (on.sonde) x.push(`Balony: ${link('https://sondehub.org', 'SondeHub')}`); if (on.quake) x.push('Trzęsienia: USGS'); if (on.nature) x.push('Zjawiska: NASA EONET');
    for (const l of window.WPKL || []) if (on[l.id] && l.credit && !x.includes(l.credit)) x.push(l.credit);
  }
  $('credit').innerHTML = x.join(' · ');
}

/* ---------- dane ---------- */
function accept(list, name) {
  const t = now();
  for (const a of list) {
    if (a.ground || a.age > LOST) continue;
    const old = fleets.air.get(a.id), p = { ...a, L: 'air', airline: LINES[a.call?.slice(0, 3)]?.name, t: t - (a.age || 0), got: t, dLat: 0, dLon: 0, trail: old ? old.trail : [] };
    if (old) {
      const o = where(old), n = ahead(p, t - p.t);
      if (polar(o, n).km < 8) { p.dLat = o.lat - n.lat; p.dLon = o.lon - n.lon; }
    }
    const last = p.trail.at(-1);
    if (!last || polar(last, a).km > .8) p.trail.push({ lat: a.lat, lon: a.lon });
    if (p.trail.length > 150) p.trail.shift();
    fleets.air.set(a.id, p);
  }
  for (const a of list) if (a.ground) fleets.air.delete(a.id);
  for (const [id, p] of fleets.air) if (t - p.t > LOST) { fleets.air.delete(id); if (picked === id) picked = null; }
  source = name; lastOk = t; error = '';
}
function area() {             // o jaki obszar pytać: to, co widać
  if (view === 'radar' || !map) return { ...hub(), km: range * 1.15 };
  const c = map.getCenter(), b = map.getBounds().getNorthEast();
  return { lat: c.lat, lon: c.lng, km: polar({ lat: c.lat, lon: c.lng }, { lat: b.lat, lon: b.lng }).km * 1.1 };
}
let busy = false, first = true;
async function poll() {
  if (document.hidden) return;
  if (on.stars) pollAurora();
  if (on.sea) pollSea(); if (on.city) pollCity(); if (on.rail) pollRail(); pollPoints(); rain();
  if (!on.air) { card(); return; }
  if (busy) return;
  busy = true;
  try {
    if (demo) accept(simulate(), 'symulacja');
    else {
      const a = first && !spot ? { ...home, km: 280 } : area();
      const lon = ((a.lon + 540) % 360) - 180;
      const r = await fetch(`api/aircraft?lat=${a.lat.toFixed(3)}&lon=${lon.toFixed(3)}&r=${Math.min(250, a.km / 1.852).toFixed(0)}`,
        { signal: AbortSignal.timeout(25000) });
      const json = (r.headers.get('content-type') || '').includes('json');
      if (!json && first) { demo = true; credit(); accept(simulate(), 'symulacja'); }
      else {
        const d = await r.json();
        if (!r.ok) throw Error(d.error);
        accept(d.aircraft.map(x => ({ ...x, age: (x.age || 0) + d.delay })), d.source);
      }
    }
    if (first) { first = false; if (!spot && touched < 0) fit(false); }
  } catch (e) {
    if (first && location.protocol === 'file:') { demo = true; credit(); }
    else { error = 'Brak połączenia z danymi, próbuję dalej'; console.warn(e.message); }
  }
  busy = false;
  card();
}

/* ---------- statki ---------- */
const KINDS = [['towarowe', '#a5d68c', k => k >= 70 && k < 80, 'Statek towarowy'], ['tankowce', '#ff7a63', k => k >= 80 && k < 90, 'Tankowiec'],
  ['pasażerskie', '#7fc0ff', k => k >= 40 && k < 50 || k >= 60 && k < 70, 'Statek pasażerski'], ['rybackie', '#ffc062', k => k === 30, 'Kuter rybacki'],
  ['jachty', '#dcaeff', k => k === 36 || k === 37, 'Jacht'], ['robocze', '#62d8cf', k => k >= 31 && k < 36 || k >= 50 && k < 60, 'Statek roboczy']];
const KIND_ICONS = ['cargo', 'tanker', 'cruise', 'fish', 'sail', 'tug'], KIND_IDS = ['cargo', 'tanker', 'people', 'fish', 'yacht', 'work'];   // te same klucze co w filters.js
const kindOf = p => KINDS.find(k => k[2](p.kind)) || ['inne', '#c3cfca', null, 'Statek'];
const NAV = { 0: 'Płynie na silniku', 1: 'Stoi na kotwicy', 2: 'Nie odpowiada za manewry', 3: 'Ma ograniczoną zdolność manewrową', 4: 'Ograniczony zanurzeniem', 5: 'Zacumowany', 6: 'Na mieliźnie', 7: 'Łowi ryby', 8: 'Płynie pod żaglami' };
const country = c => { try { return c && new Intl.DisplayNames(['pl'], { type: 'region' }).of(c); } catch { return c; } };
let seaError = '', seaBusy = false, seaAt = 0, seaFirst = true, seaKey = '';
async function pollSea() {
  const a = area(), key = [a.lat.toFixed(1), a.lon.toFixed(1), Math.round(a.km / 20)].join();
  if (seaBusy || document.hidden || demo || key === seaKey && now() - seaAt < 28) return card();
  seaBusy = true;
  try {
    const q = a, lon = ((q.lon + 540) % 360) - 180;
    const r = await fetch(`api/ships?lat=${q.lat.toFixed(3)}&lon=${lon.toFixed(3)}&r=${Math.min(250, q.km).toFixed(0)}`, { signal: AbortSignal.timeout(40000) });
    const d = await r.json(); if (!r.ok) throw Error(d.error);
    {
      const t = now(), fleet = fleets.sea, ids = new Set();
      for (const s of d.ships) {
        ids.add(s.id); const old = fleet.get(s.id);
        const p = { ...s, L: 'sea', call: s.name || '', kmh: s.kn * 1.852, t: t - s.age, got: t, dLat: 0, dLon: 0, trail: old ? old.trail : [] };
        const last = p.trail.at(-1); if (s.moving && (!last || polar(last, s).km > .1)) p.trail.push({ lat: s.lat, lon: s.lon });
        if (p.trail.length > 100) p.trail.shift();
        fleet.set(s.id, p);
      }
      for (const id of fleet.keys()) if (!ids.has(id) && id !== picked) fleet.delete(id);
      seaError = ''; seaAt = t; seaKey = key;
      seaFirst = false;
    }
  } catch (e) { seaError = 'Brak połączenia z danymi o statkach, próbuję dalej'; }
  seaBusy = false; card(); draw();
}
const vessels = new Map();    // numer statku -> szczegóły, trasa i zdjęcie, pobierane po dotknięciu
async function shipDetails(p) {
  if (vessels.has(p.id)) return; const v = { wait: true }; vessels.set(p.id, v);
  const get = async (url, use) => { try { const r = await fetch(url, { signal: AbortSignal.timeout(35000) }); if (!r.ok) throw 0; use(await r.json()); } catch { v.failed = true; } if (picked === p.id) { card(); reveal(); draw(); } };
  await Promise.all([
    get('api/ship?id=' + p.id, d => Object.assign(v, d)).then(() => v.imo && get(`api/photo?imo=${v.imo}&name=${encodeURIComponent(v.name || '')}`, d => { v.photo = d.src && d; })),
    get('api/voyage?id=' + p.id, d => { v.way = d; }).then(() => { v.wait = false; }),
  ]);
  if (picked === p.id) card(); if (v.failed) setTimeout(() => vessels.delete(p.id), 30000);
}
function drawShips(boxes) {
  const spots = gather('sea', 20), tilt = view === 'map' ? map.getBearing() : 0, near = view === 'map' ? map.getZoom() > 11.5 : range < 6, z = depth(), big = z > 13 ? 1.7 : near ? 1.4 : 1.15;
  spots.sort((a, b) => (a.p.id === picked) - (b.p.id === picked) || a.p.moving - b.p.moving);
  for (const s of spots) {
    const { p } = s, on = p.id === picked, color = kindOf(p)[1];
    const way = on && vessels.get(p.id)?.way?.path; if (way) { g.strokeStyle = color; g.lineWidth = 2.5; g.globalAlpha = .8; g.beginPath(); way.map(([lat, lon]) => project({ lat, lon })).concat(s).forEach((q, i) => i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)); g.stroke(); g.globalAlpha = 1; }
    else if (p.moving && p.trail.length) {
      g.strokeStyle = color; g.globalAlpha = .6; g.lineWidth = 2; g.beginPath();
      [...p.trail, s.at].forEach((w, i) => { const q = project(w); i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); }); g.stroke(); g.globalAlpha = 1;
    }
    g.save(); g.translate(s.x, s.y);
    if (on) { g.strokeStyle = '#f3efe6'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, 8 + 11 * big, 0, 7); g.stroke(); }
    if (p.moving || z > 8 || on) { g.rotate(((p.head != null && p.head < 360 ? p.head : p.track || 0) - tilt) * rad); const k = p.moving || on ? big : near ? big * .85 : .7; g.scale(k, k); if (!p.moving && !on) g.globalAlpha = .75; WPKI.draw(g, WPKI.ship(p), color); }
    else { g.fillStyle = color; g.globalAlpha = .7; g.beginPath(); g.arc(0, 0, 2.6, 0, 7); g.fill(); }
    g.restore();
    if (p.moving) boxes.push([s.x - 9, s.y - 9, s.x + 9, s.y + 9]);
  }
  for (const s of spots.reverse()) {
    const on = s.p.id === picked; if (!s.p.call || !(s.p.moving || near || on)) continue;
    g.font = '600 14px Barlow,sans-serif'; const w = g.measureText(s.p.call).width, gap = on ? 12 + 11 * big : 3 + 9 * big, b = [s.x + gap - 2, s.y - 9, s.x + gap + 3 + w, s.y + 9];
    if (!on && !free(boxes, b)) continue;
    boxes.push(b); text(s.p.call, s.x + gap, s.y + 5, '#f3efe6', '600 14px Barlow,sans-serif');
  }
  shown.push(...spots);
}
const dayTime = ms => new Date(ms).toLocaleString('pl-PL', { day: 'numeric', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function arrival(eta) {       // załoga wpisuje miesiąc, dzień i godzinę UTC; stare wpisy pomijamy
  const m = /^(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(eta || ''); if (!m || m[1] === '00' || m[2] === '00') return null;
  const y = new Date().getUTCFullYear(), t = [y - 1, y, y + 1].map(k => Date.UTC(k, m[1] - 1, +m[2], +m[3], +m[4])).sort((a, b) => Math.abs(a - Date.now()) - Math.abs(b - Date.now()))[0];
  return t > Date.now() - 36e5 && t < Date.now() + 70 * 864e5 ? t : null;
}
function seaRoute(p, v) {     // skąd i dokąd; zwraca dopiski pod trasą
  const w = v.way || {}, aim = v.goal, stops = aim?.stops || [], goal = stops.at(-1), docked = !p.moving && w.at, eta = arrival(v.eta);
  const from = docked ? w.from : p.moving && w.at || w.from || (stops.length > 1 ? stops[0] : null), to = docked ? w.at : goal, left = from === w.from && w.left;
  if (from || to || aim) {
    $('route').hidden = false; $('route').classList.add('sea');
    $('oi').textContent = from ? from.name : v.wait ? '…' : 'nieznany'; $('di').textContent = to ? to.name : aim ? aim.text : 'nieznany';
    $('oc').textContent = 'Skąd'; $('dc').textContent = 'Dokąd'; $('left').textContent = $('op').textContent = $('dp').textContent = $('nr').textContent = '';
    $('ot').textContent = left ? 'wypłynął ' + dayTime(left * 1000) : ''; $('dt').textContent = docked ? w.since ? 'od ' + dayTime(w.since * 1000) : 'na miejscu' : eta ? 'ok. ' + dayTime(eta) : '';
    const done = from && to?.lat != null ? polar(from, p).km : 0, rest = to?.lat != null ? polar(p, to).km : 0;
    $('bar').firstChild.style.width = docked ? '100%' : (done + rest ? Math.min(97, Math.max(3, 100 * done / (done + rest))) : 3) + '%';
  }
  return [docked && aim && !(goal?.lat != null && polar(goal, w.at).km < 40) && 'Następny cel: ' + (goal ? goal.name : aim.text), !docked && stops.length > 2 && 'Trasa: ' + stops.map(s => s.name).join(', '), !docked && aim && 'Cel wpisała załoga'];
}
function picture(f) {         // zdjęcie z Wikimedia Commons, zawsze z autorem i licencją
  $('photo').hidden = !f; if (!f || $('photo').dataset.src === f.src || !/^https:\/\/[a-z]+\.wikimedia\.org\//.test(f.src) || !/^https:\/\/commons\.wikimedia\.org\//.test(f.link)) return;
  $('photo').dataset.src = f.src; const i = $('photo').querySelector('img'); i.width = f.w; i.height = f.h; i.alt = 'Zdjęcie statku'; i.src = f.src; i.onerror = () => { $('photo').hidden = true; const v = vessels.get(picked); if (v) v.photo = null; };
  $('photo').querySelector('a').href = f.link; $('photo').querySelector('figcaption').textContent = `Fot. ${f.by}, ${f.licence}, Wikimedia Commons`;
}
function seaCard(p) {
  shipDetails(p); const v = vessels.get(p.id) || {}, len = p.len || v.length;
  $('cname').textContent = p.call || 'Bez nazwy'; $('ctype').textContent = [WPKI.nameOf(WPKI.ship(p)), country(p.flag), len && len + ' m', v.built && 'z ' + v.built + '\u00a0r.'].filter(Boolean).join(', ');
  $('l1').textContent = 'Prędkość'; $('l2').textContent = 'Kurs'; $('l3').textContent = 'Od Ciebie';
  $('calt').textContent = p.moving ? p.kn.toLocaleString('pl-PL', { maximumFractionDigits: 1 }) + ' w' : 'stoi'; if (p.moving) { const k = document.createElement('small'); k.textContent = num(p.kn * 1.852) + ' km/h'; $('calt').append(k); } $('cspd').textContent = p.moving && p.track != null ? Math.round(p.track) + '°' : '–';
  $('cdist').textContent = num(polar(home, where(p)).km) + ' km';
  $('near').textContent = NAV[p.nav] || (p.moving ? 'W ruchu' : 'Na postoju');
  const notes = seaRoute(p, v), old = Math.round((now() - p.t) / 60); picture(v.photo);
  $('info').textContent = [...notes, v.wait && 'Sprawdzam, skąd płynie', v.owner && 'Armator: ' + v.owner, v.draught && `Zanurzenie ${v.draught.toLocaleString('pl-PL')} m`, old < 2 ? 'Pozycja sprzed chwili' : old < 90 ? `Pozycja sprzed ${old} min` : `Pozycja sprzed ${Math.round(old / 60)} godz`].filter(Boolean).join('. ') + '.'; $('info').hidden = false;
  const url = 'https://www.vesselfinder.com/vessels/details/' + p.id;
  more(url, 'Więcej o statku');
}

/* ---------- miasto ---------- */
const RIDE = { tram: ['#ffd166', 'Tramwaj', 'Tramwaje'], bus: ['#7fc0ff', 'Autobus', 'Autobusy'] };
let cityBusy = false, cityAt = -1e9, cityKey = '', cityError = '', cityFar = false;
async function pollCity() {
  const a = area(), key = [a.lat.toFixed(2), a.lon.toFixed(2), Math.round(a.km)].join();
  cityFar = a.km > 120; if (cityFar) { fleets.city.clear(); cityKey = ''; return; }
  if (cityBusy || demo || key === cityKey && now() - cityAt < 9.5) return;
  cityBusy = true;
  try {
    const r = await fetch(`api/city?lat=${a.lat.toFixed(3)}&lon=${a.lon.toFixed(3)}&r=${Math.max(3, a.km * 1.15).toFixed(1)}`, { signal: AbortSignal.timeout(25000) });
    const d = await r.json(); if (!r.ok) throw Error(d.error);
    const t = now(), fleet = fleets.city, ids = new Set();
    for (const v of d.vehicles) {
      ids.add(v.id); const old = fleet.get(v.id), p = { ...v, L: 'city', t: t - v.age, got: t, dLat: 0, dLon: 0, trail: old ? old.trail : [] };
      if (old) {
        const o = where(old), km = polar(o, v).km; if (km < 2) { p.dLat = o.lat - v.lat; p.dLon = o.lon - v.lon; }
        if (p.track == null) p.track = polar(old, v).km > .02 ? polar(old, v).deg : old.track;   // nie każde miasto podaje kierunek
      }
      const last = p.trail.at(-1); if (!last || polar(last, v).km > .03) p.trail.push({ lat: v.lat, lon: v.lon });
      if (p.trail.length > 80) p.trail.shift();
      fleet.set(v.id, p);
    }
    for (const id of fleet.keys()) if (!ids.has(id)) { fleet.delete(id); if (picked === id) picked = null; }
    cityAt = t; cityKey = key; cityError = d.broken.length ? 'Nie odpowiada: ' + d.broken.join(', ') : '';
  } catch { cityError = 'Brak połączenia z danymi miast, próbuję dalej'; }
  cityBusy = false; card(); draw();
}
const wideOf = new Map();
function pill(x, y, w, h) { g.beginPath(); g.roundRect(x - w / 2, y - h / 2, w, h, 5); }
const depth = () => view === 'map' ? map.getZoom() : 15 - Math.log2(range / 2.5);   // jak bardzo jesteśmy zbliżeni
function drawCity(boxes) {
  const z = depth(), tilt = view === 'map' ? map.getBearing() : 0, spots = gather('city', 20), big = z > 13.5;
  const font = `600 ${big ? 16 : 14}px "Barlow Condensed",Barlow,sans-serif`, h = big ? 21 : 18;
  spots.sort((a, b) => (a.p.id === picked) - (b.p.id === picked));
  g.font = font;
  for (const s of spots) {
    const { p } = s, yes = p.id === picked, color = RIDE[p.type][0];
    if (yes && p.trail.length > 1) { g.strokeStyle = color; g.lineWidth = 3; g.globalAlpha = .7; g.beginPath(); [...p.trail.slice(0, -1), s.at].forEach((w, i) => { const q = project(w); i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); }); g.stroke(); g.globalAlpha = 1; }
    if (z < 10 && !yes) { g.fillStyle = color; g.beginPath(); g.arc(s.x, s.y, 2, 0, 7); g.fill(); continue; }
    if (z < 11.3 && !yes) { g.save(); g.translate(s.x, s.y); g.rotate(((p.track || 0) - tilt) * rad); g.scale(.75, .75); WPKI.draw(g, WPKI.of(p), color); g.restore(); continue; }
    const k = big + p.line, ik = big ? 17 : 14; if (!wideOf.has(k)) wideOf.set(k, g.measureText(p.line).width + 10 + ik); const w = wideOf.get(k);
    if (p.track != null) { g.save(); g.translate(s.x, s.y); g.rotate((p.track - tilt) * rad); const a = (p.track - tilt) * rad, d = Math.min(w / 2 / Math.max(.01, Math.abs(Math.sin(a))), h / 2 / Math.max(.01, Math.abs(Math.cos(a)))); g.fillStyle = color; g.strokeStyle = '#111a18'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, -d - 8); g.lineTo(5.5, -d); g.lineTo(-5.5, -d); g.closePath(); g.stroke(); g.fill(); g.restore(); }
    pill(s.x, s.y, w, h); g.fillStyle = color; g.fill(); g.strokeStyle = p.delay > 180 ? '#ff5a3c' : '#111a18'; g.lineWidth = p.delay > 180 ? 2.5 : 1.5; g.stroke();
    if (yes) { pill(s.x, s.y, w + 10, h + 10); g.strokeStyle = '#f3efe6'; g.lineWidth = 2; g.stroke(); }
    g.fillStyle = '#16201d'; g.font = font; g.textAlign = 'center'; g.fillText(p.line, s.x + ik / 2, s.y + (big ? 5.5 : 5));
    g.save(); g.translate(s.x - w / 2 + ik / 2 + 3, s.y); g.scale(ik / 20, ik / 20); WPKI.glyph(g, p.type === 'tram' ? 'tramF' : 'busF', color); g.restore(); boxes.push([s.x - w / 2, s.y - h / 2, s.x + w / 2, s.y + h / 2]);
  }
  shown.push(...spots);
}
const ago = s => s < 90 ? 'sprzed chwili' : s < 5400 ? `sprzed ${Math.round(s / 60)} min` : s < 129600 ? `sprzed ${Math.round(s / 3600)} godz.` : `sprzed ${Math.round(s / 86400)} dni`;
const hours = new Map();      // pojazd -> rozkład jego kursu, pobierany po dotknięciu
async function hourDetails(p) {
  const old = hours.get(p.id); if (old && (old.wait || now() - old.at < 20)) return;
  hours.set(p.id, { ...old, wait: true });
  try { const r = await fetch('api/stops?id=' + encodeURIComponent(p.id), { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw 0; hours.set(p.id, { ...await r.json(), at: now() }); }
  catch { hours.set(p.id, { ...old, wait: false, failed: true, at: now() - 10 }); }
  if (picked === p.id) { card(); reveal(); }
}
function cityCard(p) {
  hourDetails(p); const h = hours.get(p.id) || {}, stops = h.stops || [];
  $('cname').textContent = 'Linia ' + p.line; $('ctype').textContent = [RIDE[p.type][1], TOWNS.find(t => t.id === p.city)?.name, p.model].filter(Boolean).join(', ');
  $('l1').textContent = 'Prędkość'; $('l2').textContent = 'Rozkład'; $('l3').textContent = 'Od Ciebie';
  const delay = p.delay ?? h.delay, late = delay == null ? null : Math.round(delay / 60);
  $('calt').textContent = p.kmh == null ? '–' : p.kmh ? p.kmh + ' km/h' : 'stoi'; $('cspd').textContent = late == null ? '–' : late > 0 ? `+${late} min` : late < 0 ? `−${-late} min` : 'o czasie';
  const km = polar(home, where(p)).km; $('cdist').textContent = km < 10 ? km.toLocaleString('pl-PL', { maximumFractionDigits: 1 }) + ' km' : num(km) + ' km';
  const head = p.head || h.head; $('near').textContent = head ? 'Kierunek: ' + head : 'To miasto nie podaje kierunku';
  const list = stops.slice(0, 5).map(s => `${clock(s.at * 1000)}  ${s.name}`);
  if (stops.length > 6) list.push('...'); if (stops.length > 5) list.push(`${clock(stops.at(-1).at * 1000)}  ${stops.at(-1).name}`);
  if (list.length) list.push(h.how === 'guess' ? 'Miasto nie podaje, który to kurs. Dobrany z rozkładu po linii, miejscu i kierunku jazdy' : h.how === 'gps' ? 'Godziny z rozkładu, opóźnienie policzone z pozycji pojazdu' : delay == null ? 'Godziny z rozkładu' : 'Godziny z rozkładu, z doliczonym opóźnieniem');
  else if (h.wait) list.push('Sprawdzam rozkład'); else if (h.failed) list.push('Nie udało się sprawdzić rozkładu'); else if (h.still) list.push('Przystanki pokażę, gdy pojazd ruszy i będzie znany kierunek jazdy'); else if (h.stops) list.push('Nie udało się dopasować kursu z rozkładu');
  $('info').textContent = (list.length ? list.join('\n') + '\n' : '') + [p.next && 'Następny przystanek: ' + p.next, late > 0 ? 'Jedzie później niż w rozkładzie' : late < 0 ? 'Jedzie przed czasem' : '', p.nr && 'Numer pojazdu ' + p.nr, 'Pozycja ' + ago(now() - p.t)].filter(Boolean).join('. ') + '.'; $('info').hidden = false;
}

/* ---------- pociągi i autokary ---------- */
const TRAIN = { fast: ['#ff9d6b', 'Pociąg dalekobieżny', 'Dalekobieżne'], local: ['#7fe0c3', 'Pociąg regionalny', 'Regionalne'], coach: ['#cdb4ff', 'Autokar', 'Autokary'] };
let railBusy = false, railAt = -1e9, railKey = '', railError = '';
async function pollRail() {
  const a = area(), key = [a.lat.toFixed(1), a.lon.toFixed(1), Math.round(a.km / 10)].join();
  if (railBusy || demo || key === railKey && now() - railAt < 14.5) return;
  railBusy = true;
  try {
    const r = await fetch(`api/rail?lat=${a.lat.toFixed(3)}&lon=${(((a.lon + 540) % 360) - 180).toFixed(3)}&r=${Math.min(900, Math.max(5, a.km * 1.15)).toFixed(0)}`, { signal: AbortSignal.timeout(28000) });
    const d = await r.json(); if (!r.ok) throw Error(d.error);
    const t = now(), fleet = fleets.rail, ids = new Set();
    for (const v of d.vehicles) {
      ids.add(v.id); const old = fleet.get(v.id), p = { ...v, L: 'rail', t, got: t, dLat: 0, dLon: 0 };
      if (old) { const o = where(old); if (polar(o, v).km < 6) { p.dLat = o.lat - v.lat; p.dLon = o.lon - v.lon; } }
      fleet.set(v.id, p);
    }
    for (const id of fleet.keys()) if (!ids.has(id)) { fleet.delete(id); if (picked === id) picked = null; }
    railAt = t; railKey = key; railError = d.ok ? '' : 'Dane o pociągach są chwilowo niedostępne';
  } catch { railError = 'Brak połączenia z danymi o pociągach, próbuję dalej'; }
  railBusy = false; card(); draw();
}
const rides = new Map();      // kurs -> przystanki, pobierane po dotknięciu
async function rideDetails(p) {
  const old = rides.get(p.id); if (old && (old.wait || now() - old.at < 60)) return;
  rides.set(p.id, { ...old, wait: true });
  try { const r = await fetch('api/ride?id=' + encodeURIComponent(p.id.slice(2)), { signal: AbortSignal.timeout(25000) }); if (!r.ok) throw 0; rides.set(p.id, { ...await r.json(), at: now() }); }
  catch { rides.set(p.id, { ...old, wait: false, at: now() - 40 }); }
  if (picked === p.id) { card(); reveal(); draw(); }
}
function drawRail(boxes) {
  const z = depth(), tilt = view === 'map' ? map.getBearing() : 0, spots = gather('rail', 20), F600 = '600 14px Barlow,sans-serif', stops = rides.get(picked)?.stops;
  if (stops && fleets.rail.has(picked)) {       // przystanki wybranego kursu
    g.save(); if (view === 'radar') { const c = radar(); g.beginPath(); g.arc(c.x, c.y, c.r, 0, 7); g.clip(); }
    const at = stops.filter(s => s.lat != null).map(project), color = TRAIN[fleets.rail.get(picked).kind][0];
    g.strokeStyle = color; g.lineWidth = 2; g.globalAlpha = .55; g.setLineDash([6, 6]); g.beginPath(); at.forEach((q, i) => i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    for (const q of at) { g.fillStyle = '#111a18'; g.lineWidth = 2; g.beginPath(); g.arc(q.x, q.y, 4, 0, 7); g.fill(); g.stroke(); }
    g.restore();
  }
  spots.sort((a, b) => (a.p.id === picked) - (b.p.id === picked));
  for (const s of spots) {
    const { p } = s, yes = p.id === picked, color = TRAIN[p.kind][0], r = z < 6.5 && !yes ? 3 : 6, k = z > 11 ? 1.5 : 1.15;
    g.fillStyle = color; g.strokeStyle = p.delay > 300 ? '#ff5a3c' : '#111a18'; g.lineWidth = p.delay > 300 ? 2.5 : 1.5;
    g.save(); g.translate(s.x, s.y); g.rotate((p.track - tilt) * rad); g.beginPath();
    if (r > 5) { g.scale(k, k); WPKI.draw(g, WPKI.of(p), color, g.strokeStyle, p.delay > 300 ? 3.5 : 2); } else { g.arc(0, 0, r, 0, 7); g.stroke(); g.fill(); } g.restore();
    if (yes) { g.strokeStyle = '#f3efe6'; g.lineWidth = 2; g.beginPath(); g.arc(s.x, s.y, 8 + 12 * k, 0, 7); g.stroke(); }
    if (r > 5) boxes.push([s.x - 9, s.y - 9, s.x + 9, s.y + 9]);
  }
  g.font = F600;
  const k = z > 11 ? 1.5 : 1.15;
  for (const s of spots.slice().reverse()) {
    const yes = s.p.id === picked; if (z < 7.5 && !yes) continue;
    const w = g.measureText(s.p.line).width, d = yes ? 12 + 12 * k : 4 + 12 * k, b = [s.x + d - 2, s.y - 9, s.x + d + w + 3, s.y + 9]; if (!yes && !free(boxes, b)) continue;
    boxes.push(b); text(s.p.line, s.x + d, s.y + 5, '#f3efe6', F600);
  }
  shown.push(...spots);
}
function railCard(p) {
  rideDetails(p); const r = rides.get(p.id) || {}, late = p.delay == null ? null : Math.round(p.delay / 60), t = Date.now() / 1000;
  $('cname').textContent = p.line; $('ctype').textContent = [TRAIN[p.kind][1], r.agency].filter(Boolean).join(', ');
  $('l1').textContent = 'Średnio'; $('l2').textContent = 'Opóźnienie'; $('l3').textContent = 'Od Ciebie';
  $('calt').textContent = p.kmh ? p.kmh + ' km/h' : 'stoi'; $('cspd').textContent = late == null ? 'nieznane' : late > 0 ? `+${late} min` : late < 0 ? `−${-late} min` : 'brak';
  $('cdist').textContent = num(polar(home, where(p)).km) + ' km';
  $('near').textContent = r.head ? 'Jedzie do: ' + r.head : r.wait ? 'Sprawdzam trasę' : '';
  const track = s => s.track ? (p.kind === 'coach' ? ', stanowisko ' : ', peron ') + s.track.replace(/ t\. /, ', tor ') : '';
  const next = (r.stops || []).filter(s => s.at > t && !s.off), list = next.length ? next.slice(0, 5).map(s => `${clock(s.at * 1000)}  ${s.name}${track(s)}`) : [`${clock(p.end * 1000)}  ${p.to.name}${track(p.to)}`];
  if (next.length > 6) list.push('...'); if (next.length > 5) list.push(`${clock(next.at(-1).at * 1000)}  ${next.at(-1).name}`);
  $('info').textContent = [...list, p.live ? 'Miejsce policzone z trasy i opóźnienia, nie z GPS' : 'Miejsce policzone z samego rozkładu'].join('\n'); $('info').hidden = false;
}

/* ---------- warstwy punktowe: pogoda, okolica, ciekawostki ---------- */
function pollPoints() {
  const seen = area();
  for (const L in POINTS) {
    const s = extra[L], [, every, whole, more = {}] = POINTS[L], a = seen; if (!on[L] || s.busy || demo) continue;
    s.far = more.close && a.km > more.close; if (s.far) { s.items.clear(); s.key = ''; s.at = Math.max(s.at, 0); s.ok = true; continue; }
    const km = whole ? 21000 : Math.min(1200, Math.max(10, a.km * 1.2)), grid = km / 1100, lon = ((a.lon + 540) % 360) - 180;
    const key = whole ? 'all' : [Math.round(a.lat / grid), Math.round(lon / grid), Math.round(Math.log2(km) * 2)].join();
    if (key === s.key && now() - s.at < (!s.ok ? 30 : s.wait ? 8 : every)) continue;
    s.busy = true;
    fetch(`api/points?layer=${L}&lat=${a.lat.toFixed(3)}&lon=${lon.toFixed(3)}&r=${km.toFixed(0)}`, { signal: AbortSignal.timeout(28000) })
      .then(async r => { if (!r.ok) throw 0; return r.json(); })
      .then(d => { s.items = new Map(d.items.map(p => [p.id, { ...p, L }])); s.ok = d.ok || d.items.length > 0; s.wait = d.wait; })
      .catch(() => { s.ok = false; }).finally(() => { s.busy = false; s.at = now(); s.key = key; card(); draw(); });
  }
}
const LVL = ['#8fd694', '#c9dd7a', '#ffcf5c', '#ff9a4d', '#ff6b5e', '#e07be0'];
const HEAT = [[-20, [150, 150, 255]], [0, [150, 214, 235]], [12, [190, 230, 150]], [22, [255, 203, 120]], [35, [255, 105, 85]]];
function heat(t) { let i = 1; const v = Math.min(35, Math.max(-20, t)); while (i < 4 && v > HEAT[i][0]) i++; const [a, c] = HEAT[i - 1], [b, d] = HEAT[i], k = (v - a) / (b - a); return `rgb(${c.map((x, j) => Math.round(x + (d[j] - x) * k)).join()})`; }
const WILD = { wildfires: '#ff7a4d', severeStorms: '#b9a4ff', volcanoes: '#ff5e5e', seaLakeIce: '#bfe9ff', floods: '#5fb4ff' };
function drawPoints(boxes) {
  const z = depth(), F600 = '600 14px Barlow,sans-serif';
  for (const L in POINTS) {
    if (!on[L]) continue;
    const more = POINTS[L][3], pad = more?.area ? 900 : 20, list = []; for (const p of extra[L].items.values()) { if (!visible(p)) continue; const q = project(p); if (q.out || q.x < -pad || q.y < -pad || q.x > W + pad || q.y > H + pad) continue; list.push({ p, at: p, ...q }); }
    list.sort((a, b) => (b.p.id === picked) - (a.p.id === picked) || b.p.lvl - a.p.lvl);
    for (const s of list) {
      const { p, x, y } = s, yes = p.id === picked; let r = 6, name = p.tag, show = yes || p.lvl >= 2;
      if (L === 'temp') {
        g.font = F600; const w = g.measureText(p.tag).width / 2 + 4, b = [x - w - 2, y - 11, x + w + 2, y + 11]; if (!yes && !free(boxes, b)) { s.skip = true; continue; }
        boxes.push(b); text(p.tag, x, y + 5, heat(p.val), F600, 'center');
        if (p.wind > 1 && p.deg != null && z > 6.5) { g.save(); g.translate(x, y + 17); g.rotate((p.deg + 180 - (view === 'map' ? map.getBearing() : 0)) * rad); g.strokeStyle = '#c3cfca'; g.lineWidth = 1.6; g.beginPath(); const n = Math.min(9, 4 + p.wind / 2); g.moveTo(0, n); g.lineTo(0, -n); g.moveTo(-3, -n + 4); g.lineTo(0, -n); g.lineTo(3, -n + 4); g.stroke(); g.restore(); }
        r = 12; name = '';
      } else if (L === 'bike') {
        r = z > 13 ? 10 : 3.2; g.fillStyle = p.val ? '#9fe08a' : '#7d8a85'; g.strokeStyle = '#111a18'; g.lineWidth = 1.5; g.beginPath(); if (z > 13) g.roundRect(x - 19, y - 10, 38, 20, 6); else g.arc(x, y, r, 0, 7); g.stroke(); g.fill();
        if (z > 13) { g.save(); g.translate(x - 7, y); g.scale(.8, .8); WPKI.glyph(g, 'bike'); g.restore(); g.fillStyle = '#16201d'; g.font = '600 14px Barlow,sans-serif'; g.textAlign = 'center'; g.fillText(p.tag, x + 10, y + 5); r = 14; } name = z > 15 || yes ? p.name : ''; show = z > 15 || yes;
      } else if (L === 'warn') {
        r = 12; g.fillStyle = LVL[p.lvl]; g.strokeStyle = '#111a18'; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath(); g.moveTo(x, y - 12); g.lineTo(x + 12, y + 9); g.lineTo(x - 12, y + 9); g.closePath(); g.stroke(); g.fill(); g.fillStyle = '#16201d'; g.font = '600 15px Barlow,sans-serif'; g.textAlign = 'center'; g.fillText('!', x, y + 7); show = true;
      } else if (L === 'sonde') {
        g.save(); g.translate(x, y); g.scale(1.2, 1.2); WPKI.draw(g, 'sonde', '#ff8a5c'); g.restore(); show = true; r = 12;
      } else if (L === 'quake') {
        r = 1.5 + p.val * 1.7; g.fillStyle = LVL[p.lvl] + '55'; g.strokeStyle = LVL[p.lvl]; g.lineWidth = 2; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke(); if (r > 7) { g.save(); g.translate(x, y); g.scale(r / 15, r / 15); WPKI.draw(g, 'quake', LVL[p.lvl]); g.restore(); } show = yes || p.lvl >= 3 || z > 4;
      } else if (L === 'nature') {
        const color = WILD[p.kind] || '#e6d28f';
        if (p.path && p.kind === 'severeStorms') { g.strokeStyle = color; g.lineWidth = 2; g.globalAlpha = .6; g.beginPath(); let was = null; for (const [lat, lon] of p.path) { const q = project({ lat, lon }); was != null && Math.abs(lon - was) < 180 ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); was = lon; } g.stroke(); g.globalAlpha = 1; }
        g.save(); g.translate(x, y); WPKI.draw(g, WPKI.of(p), color); g.restore(); r = 11; show = true;
      } else if (more) {        // warstwa z warstwy2.js: własny znak albo kółko w kolorze oceny
        const d = more.draw; g.save();
        try { if (d) ({ r, label: name, show } = { r, label: p.tag, show, ...more.draw(g, p, x, y, z, yes, project) }); } catch (e) { console.warn(L, e); }
        g.restore(); if (!d) { g.fillStyle = LVL[p.lvl] || LVL[0]; g.strokeStyle = '#111a18'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); g.fill(); show ||= z > 9; }
        show ||= yes;
      } else {                  // rzeki i powietrze: kółko w kolorze oceny
        r = L === 'smog' ? 10 : p.lvl || z > 9.5 ? 9 : 3.5; WPKI.sign(g, WPKI.of(p), x, y, r, L === 'river' && !p.lvl ? '#5fb4d8' : LVL[p.lvl]); show ||= z > (L === 'smog' ? 8 : 9.5);
      }
      if (yes) { g.strokeStyle = '#f3efe6'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, r + 7, 0, 7); g.stroke(); }
      if (!show || !name) continue;
      g.font = F600; const w = g.measureText(name).width, gap = r + (yes ? 11 : 5), b = [x + gap - 1, y - 9, x + gap + w + 3, y + 9];
      if (yes || free(boxes, b)) { boxes.push(b); text(name, x + gap, y + 5, '#f3efe6', F600); }
    }
    shown.push(...list.filter(s => !s.skip));
  }
}
function pointCard(p) {
  $('cname').textContent = p.name; $('ctype').textContent = [NAMES[p.L], num(polar(home, p).km) + ' km od Ciebie'].join(', '); $('facts').hidden = true;
  $('near').textContent = p.L === 'temp' ? `${p.val.toLocaleString('pl-PL')}°C` : p.L === 'river' ? 'Stan wody ' + p.tag : p.L === 'sonde' ? 'Wysokość ' + p.tag : p.info[0] || '';
  const info = ['temp', 'river', 'sonde'].includes(p.L) ? p.info : p.info.slice(1);
  $('info').textContent = [...info, p.seen && (POINTS[p.L][3]?.stamp ?? (p.L === 'quake' || p.L === 'nature' ? '' : 'Pomiar ')) + ago(Date.now() / 1000 - p.seen)].filter(Boolean).map(s => s[0].toUpperCase() + s.slice(1)).join('\n'); $('info').hidden = !$('info').textContent;
  if (p.L === 'cam') snap(p); const web = p.L === 'cam' || p.L === 'sdr';
  if ((web ? /^https?:\/\// : /^https:\/\//).test(p.link || '')) more(p.link, p.L === 'cam' ? 'Otwórz kamerę' : p.L === 'sdr' ? 'Posłuchaj' : p.L === 'rocket' ? 'Więcej o starcie' : p.L === 'sonde' ? 'Więcej o balonie' : 'Więcej u źródła');
  $('a-play').hidden = !p.audio; $('a-play').textContent = playing === p.id ? 'Zatrzymaj radio' : 'Włącz radio';
}
function screen(p) {          // odtwarzacz Windy: jeden, tylko dopóki karta tej kamery jest otwarta
  const box = $('screen'), src = p?.play && /^https:\/\/webcams\.windy\.com\//.test(p.play) ? p.play : ''; if (box.dataset.src === src) return; box.dataset.src = src; box.hidden = !src;
  if (!src) return box.querySelector('iframe')?.remove(); const f = document.createElement('iframe'); f.src = src; f.title = 'Obraz z kamery: ' + p.name; f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin'; box.querySelector('iframe')?.remove(); box.prepend(f);
}
const blind = new Set();      // kamery, których obraz się nie wczytał
function snap(p) {            // gdy kamera podaje sam obraz, pokazujemy go na karcie i odświeżamy co minutę
  if (!p.photo || blind.has(p.id)) return; const src = p.photo + (p.photo.includes('?') ? '&' : '?') + 'm=' + Math.floor(Date.now() / 6e4); $('photo').hidden = false; if ($('photo').dataset.src === src) return;
  const i = $('photo').querySelector('img'), fresh = !$('photo').dataset.src?.startsWith(p.photo); $('photo').dataset.src = src; if (fresh) i.removeAttribute('src'); i.removeAttribute('width'); i.removeAttribute('height'); i.referrerPolicy = 'no-referrer'; i.alt = 'Obraz z kamery'; i.src = src;
  i.onerror = () => { blind.add(p.id); if (picked === p.id) $('photo').hidden = true; }; $('photo').querySelector('a').href = p.link; $('photo').querySelector('figcaption').textContent = 'Obraz z kamery, odświeżany co minutę';
}

/* ---------- nasłuch: najbliższy publiczny odbiornik, który może słyszeć obiekt ---------- */
let ears = null, earsAt = -1e9;
async function findEars() {
  if (demo || now() - earsAt < (ears ? 21600 : 60)) return; earsAt = now();
  try { const r = await fetch('api/points?layer=sdr&lat=52&lon=19&r=21000', { signal: AbortSignal.timeout(28000) }); const d = await r.json(); if (r.ok && d.items.length) { ears = d.items; card(); reveal(); } } catch {}
}
function ear(at, band, reach) {
  $('a-ear').hidden = true; findEars(); let best = null, d = reach;
  for (const e of ears || []) if (e.bands[band]) { const km = polar(at, e).km; if (km < d) { d = km; best = e; } }
  if (!best || !/^https?:\/\//.test(best.link)) return false;
  const list = best.bands[band], b = document.createElement('b'), s = document.createElement('small'); b.textContent = band === 'iss' ? 'Nasłuch 145,8 MHz' : 'Posłuchaj radia w tej okolicy';
  s.textContent = `${best.name}${band === 'iss' ? '.' : `, ${num(d)} km od obiektu.`}` + (list.length ? ` Po wejściu wybierz: ${list.slice(0, 3).join(' albo ')}` : ''); $('a-ear').replaceChildren(b, s); $('a-ear').href = best.link; $('a-ear').hidden = false; return true;
}
const airReach = p => p.alt > 100 ? Math.min(350, 3.2 * (Math.sqrt(p.alt) + 4)) : 25;     // fale tego pasma nie sięgają za horyzont
let player = null, playing = null;
function play(p) {            // jedna stacja naraz, gra dalej po zamknięciu karty
  const stop = playing === p.id; player?.pause(); if (player) player.src = ''; player = playing = null;
  if (!stop) { player = new Audio(p.audio); playing = p.id; const mine = player; mine.play().catch(() => { if (player !== mine) return; player = playing = null; card(); $('near').textContent = 'Ta stacja teraz nie odpowiada'; }); }
  $('hush').hidden = !playing; card();
}
let aurora = null, auroraAt = -1e9;
async function pollAurora() {
  if (demo || now() - auroraAt < 600) return; auroraAt = now();
  try { const r = await fetch('api/points?layer=aurora&lat=0&lon=0&r=1'); aurora = r.ok ? (await r.json()).items[0] : null; } catch {}
}
const glow = () => aurora && `Zorza: Kp ${aurora.kp.toLocaleString('pl-PL', { maximumFractionDigits: 1 })}, ${aurora.kp >= 7 ? 'jest szansa w całej Polsce' : aurora.kp >= 5 ? 'jest szansa na północy Polski' : 'w Polsce raczej niewidoczna'}`;

/* ---------- deszcz: ostatnia godzina z RainViewer ---------- */
let wet = null, wetAt = -1e9, wetStep = 0, wetSoon;
const rainSoon = () => { clearTimeout(wetSoon); wetSoon = setTimeout(rain, 150); };
async function rain() {
  if (!map) return;
  if (!on.rain) { for (const f of wet?.frames || []) if (map.getLayer(f.id)) { map.removeLayer(f.id); map.removeSource(f.id); } return; }
  if (now() - wetAt > 300) {
    wetAt = now();
    try {
      const d = await (await fetch('https://api.rainviewer.com/public/weather-maps.json', { signal: AbortSignal.timeout(9000) })).json(), old = wet;
      wet = { frames: d.radar.past.slice(-6).map(f => ({ id: 'rain' + f.time, time: f.time, url: `${d.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png` })) };
      for (const f of old?.frames || []) if (!wet.frames.some(x => x.id === f.id) && map.getLayer(f.id)) { map.removeLayer(f.id); map.removeSource(f.id); }
      wetStep = wet.frames.length - 1;
    } catch { wetAt = now() - 270; }
  }
  if (!wet || !on.rain || !map.style?._loaded) return;
  const under = map.getStyle().layers.find(l => l.type === 'symbol')?.id;
  wet.frames.forEach((f, i) => {
    if (map.getSource(f.id)) return;
    map.addSource(f.id, { type: 'raster', tiles: [f.url], tileSize: 256, maxzoom: 7 });
    map.addLayer({ id: f.id, type: 'raster', source: f.id, paint: { 'raster-opacity': i === wetStep ? .65 : 0, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 0 } }, under);
  });
}
setInterval(() => {           // powolna pętla, na końcu dłużej stoi najnowszy obraz
  if (!wet || !on.rain || view !== 'map' || document.hidden || calm) return;
  const n = wet.frames.length; wetStep = (wetStep + 1) % (n + 4); const k = Math.min(wetStep, n - 1);
  wet.frames.forEach((f, i) => { if (map.getLayer(f.id)) map.setPaintProperty(f.id, 'raster-opacity', i === k ? .65 : 0); });
  $('wet').textContent = 'Deszcz ' + clock(wet.frames[k].time * 1000);
}, 700);

/* ---------- trasa, godziny, bilety ---------- */
// Linie, które sprzedają bilety pasażerom: kod ICAO -> nazwa i strona
const LINES = Object.fromEntries(`LOT|LOT|lot.com;RYR|Ryanair|ryanair.com;RYS|Ryanair|ryanair.com;RUK|Ryanair|ryanair.com;MAY|Ryanair|ryanair.com;LDA|Ryanair|ryanair.com;WZZ|Wizz Air|wizzair.com;WMT|Wizz Air|wizzair.com;WUK|Wizz Air|wizzair.com;DLH|Lufthansa|lufthansa.com;CLH|Lufthansa|lufthansa.com;KLM|KLM|klm.com;KLC|KLM|klm.com;AFR|Air France|airfrance.com;BAW|British Airways|britishairways.com;CFE|British Airways|britishairways.com;SHT|British Airways|britishairways.com;EZY|easyJet|easyjet.com;EJU|easyJet|easyjet.com;EZS|easyJet|easyjet.com;NOZ|Norwegian|norwegian.com;NSZ|Norwegian|norwegian.com;IBK|Norwegian|norwegian.com;SAS|SAS|flysas.com;SZS|SAS|flysas.com;FIN|Finnair|finnair.com;BTI|airBaltic|airbaltic.com;AUA|Austrian|austrian.com;SWR|SWISS|swiss.com;BEL|Brussels Airlines|brusselsairlines.com;EWG|Eurowings|eurowings.com;THY|Turkish Airlines|turkishairlines.com;PGT|Pegasus|flypgs.com;SXS|SunExpress|sunexpress.com;TKJ|AJet|ajet.com;TAP|TAP Air Portugal|flytap.com;IBE|Iberia|iberia.com;VLG|Vueling|vueling.com;AEA|Air Europa|aireuropa.com;AEE|Aegean|aegeanair.com;ITY|ITA Airways|ita-airways.com;VOE|Volotea|volotea.com;TRA|Transavia|transavia.com;TVF|Transavia|transavia.com;EXS|Jet2|jet2.com;CFG|Condor|condor.com;UAE|Emirates|emirates.com;QTR|Qatar Airways|qatarairways.com;ETD|Etihad|etihad.com;FDB|flydubai|flydubai.com;SIA|Singapore Airlines|singaporeair.com;AIC|Air India|airindia.com;TVS|Smartwings|smartwings.com;EIN|Aer Lingus|aerlingus.com;UAL|United|united.com;DAL|Delta|delta.com;AAL|American Airlines|aa.com;ACA|Air Canada|aircanada.com;KAL|Korean Air|koreanair.com;AAR|Asiana|flyasiana.com;EVA|EVA Air|evaair.com;ETH|Ethiopian|ethiopianairlines.com;ELY|El Al|elal.com;ICE|Icelandair|icelandair.com;LGL|Luxair|luxair.lu;CTN|Croatia Airlines|croatiaairlines.com;ASL|Air Serbia|airserbia.com;ROT|TAROM|tarom.ro;SEH|Sky Express|skyexpress.gr;HYS|HiSky|hisky.aero;CAI|Corendon|corendonairlines.com;OCN|Discover Airlines|discover-airlines.com;KZR|Air Astana|airastana.com`
  .split(';').map(s => s.split('|')).map(([k, name, site]) => [k, { name, site }]));
const CITY = Object.fromEntries('Warsaw|Warszawa;Krakow|Kraków;Kraków|Kraków;Gdansk|Gdańsk;Poznan|Poznań;Wroclaw|Wrocław;Lodz|Łódź;Rzeszow|Rzeszów;Szczecin|Szczecin;London|Londyn;Paris|Paryż;Rome|Rzym;Milan|Mediolan;Venice|Wenecja;Naples|Neapol;Florence|Florencja;Bologna|Bolonia;Lisbon|Lizbona;Madrid|Madryt;Barcelona|Barcelona;Seville|Sewilla;Vienna|Wiedeń;Prague|Praga;Munich|Monachium;Frankfurt am Main|Frankfurt;Cologne|Kolonia;Hanover|Hanower;Nuremberg|Norymberga;Dresden|Drezno;Leipzig|Lipsk;Zurich|Zurych;Zürich|Zurych;Geneva|Genewa;Basel|Bazylea;Brussels|Bruksela;Luxembourg|Luksemburg;Copenhagen|Kopenhaga;Stockholm|Sztokholm;Gothenburg|Göteborg;Bucharest|Bukareszt;Belgrade|Belgrad;Zagreb|Zagrzeb;Ljubljana|Lublana;Athens|Ateny;Thessaloniki|Saloniki;Istanbul|Stambuł;Ankara|Ankara;Antalya|Antalya;Izmir|Izmir;Riga|Ryga;Vilnius|Wilno;Tallinn|Tallin;Kyiv|Kijów;Chisinau|Kiszyniów;Dublin|Dublin;Edinburgh|Edynburg;Lyon|Lyon;Nice|Nicea;Marseille|Marsylia;Toulouse|Tuluza;Dubai|Dubaj;Cairo|Kair;Hurghada|Hurghada;Tel Aviv|Tel Awiw;Beijing|Pekin;Shanghai|Szanghaj;Seoul|Seul;Tokyo|Tokio;Singapore|Singapur;New York|Nowy Jork;Delhi|Delhi;Reykjavik|Reykjavík;Valletta|Malta;Larnaca|Larnaka;Paphos|Pafos;Palma De Mallorca|Palma;Heraklion|Heraklion;Rhodes|Rodos;Corfu|Korfu'.split(';').map(s => s.split('|')));
const flights = new Map();    // id samolotu + znak -> szczegóły
const lineOf = p => /^[A-Z]{3}\d/.test(p.call) ? LINES[p.call.slice(0, 3)] : null;
async function details(p) {
  const key = p.id + p.call; if (flights.has(key)) return;
  flights.set(key, { wait: true });
  try {
    const at = where(p), q = new URLSearchParams({ call: p.call, id: p.id, lat: at.lat.toFixed(3), lon: at.lon.toFixed(3) });
    if (p.track != null) q.set('track', Math.round(p.track));
    if (demo) flights.set(key, p.demo || {});
    else {
      const r = await fetch('api/flight?' + q, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw 0;
      flights.set(key, await r.json());
    }
  } catch { flights.set(key, { failed: true }); setTimeout(() => flights.delete(key), 20000); }
  if (picked === p.id) { card(); reveal(); draw(); }
}
function reveal() {           // odsuwa mapę, gdy karta zasłania wybrany samolot
  const p = find(picked); if (view !== 'map' || follow || !p || $('card').hidden) return;
  const b = $('card').getBoundingClientRect(), q = project(where(p));
  if (q.x < b.right + 30 && q.y > b.top - 40) map.panBy(W > H ? [q.x - b.right - 90, 0] : [0, q.y - (110 + b.top) / 2], { duration: calm ? 0 : 500 });
}
async function timetable() {   // jedno zapytanie z małej puli, więc tylko na życzenie
  const p = fleets.air.get(picked), key = p && p.id + p.call, f = flights.get(key); if (!f || f.plan) return;
  f.plan = { wait: true }; card();
  try {
    const at = where(p), q = new URLSearchParams({ call: p.call, id: p.id, lat: at.lat.toFixed(3), lon: at.lon.toFixed(3) });
    if (p.track != null) q.set('track', Math.round(p.track));
    const r = await fetch('api/schedule?' + q, { signal: AbortSignal.timeout(40000) });
    if (!r.ok) throw 0;
    f.plan = await r.json();
  } catch { f.plan = { error: 'Nie udało się sprawdzić rozkładu' }; }
  card(); reveal();
}
$('plan').onclick = timetable;
function landing(p, to) {     // szacunek: reszta drogi przy obecnej prędkości + podejście do lądowania
  const left = polar(where(p), to).km;
  if (!p.kmh || p.kmh < 100) return null;
  const v = left > 350 && p.vs > 1.500 ? Math.max(p.kmh, 780) : p.kmh;
  const minutes = left < 120 ? left * 1.150 / Math.min(v, 420) * 60 : (left * 1.030 - 60) / v * 60 + 14;
  return { left, at: Date.now() + minutes * 6e4 };
}
const clock = ms => new Date(ms).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
const round5 = ms => Math.round(ms / 3e5) * 3e5;
const cityOf = a => CITY[a.city] || a.city || (a.name || '').replace(/ (International )?Airport$/, '');
const PHASE = { scheduled: 'Planowy', boarding: 'Wejście na pokład', departed: 'Odleciał', en_route: 'W powietrzu', landed: 'Wylądował', arrived: 'Na miejscu', cancelled: 'Odwołany', diverted: 'Leci na inne lotnisko', redirected: 'Przekierowany' };
function facts(plan) {        // szczegóły z rozkładu; pokazujemy tylko to, co podała linia
  const place = s => s && [s.terminal && 'terminal ' + s.terminal, s.gate && 'bramka ' + s.gate, s.belt && 'bagaż: taśma ' + s.belt].filter(Boolean).join(', ');
  const late = plan.late > 0 ? `opóźnienie ${plan.late} min` : plan.late < 0 ? `${-plan.late} min przed czasem` : plan.late === 0 ? 'o czasie' : '';
  const rows = plan.number ? [['Status', [PHASE[plan.phase] || plan.status, late].filter(Boolean).join(', ')], ['Odlot', place(plan.from)], ['Przylot', place(plan.to)], ['Samolot', [plan.plane, plan.tail].filter(Boolean).join(', ')]].filter(r => r[1]) : [];
  $('fly').hidden = !rows.length;
  $('fly').replaceChildren(...rows.flatMap(([a, b]) => [['dt', a], ['dd', b]].map(([t, x]) => { const e = document.createElement(t); e.textContent = x; return e; })));
}
function more(url, text) { $('a-info').href = url; $('a-info').textContent = text; $('a-info').hidden = false; }
function planeLink(p) {       // lot liniowy po znaku, prywatny po rejestracji, wojskowy tylko po numerze nadajnika
  const line = /^[A-Z]{3}\d/.test(p.call || ''), ident = line ? p.call : (p.reg || '').replace(/[^A-Z0-9]/gi, '');
  if (ident && !p.mil) return more('https://www.flightaware.com/live/flight/' + encodeURIComponent(ident), line ? 'Więcej o locie' : 'Więcej o samolocie');
  if (/^[0-9a-f]{6}$/i.test(p.id)) more('https://globe.adsb.fi/?icao=' + p.id, 'Więcej o samolocie');
}
function trip(p) {            // część karty z trasą
  planeLink(p);
  const f = flights.get(p.id + p.call) || {}, r = f.route, line = lineOf(p);
  $('route').hidden = !r; $('links').hidden = !line;
  let info = f.wait ? 'Sprawdzam trasę' : '';
  const plan = f.plan || {}; facts(plan);
  $('plan').hidden = !(r && f.timetable && (!f.plan || plan.wait)); $('plan').disabled = !!plan.wait; $('plan').textContent = plan.wait ? 'Sprawdzam rozkład' : 'Pokaż godziny z rozkładu';
  $('op').textContent = plan.departure ? 'plan ' + clock(plan.departure) : ''; $('dp').textContent = plan.arrival ? 'plan ' + clock(plan.arrival) : ''; $('nr').textContent = plan.number || '';
  if (r) {
    const eta = landing(p, r.to), done = polar(r.from, where(p)).km, left = polar(where(p), r.to).km;
    $('oi').textContent = r.from.iata || '–'; $('di').textContent = r.to.iata || '–';
    $('oc').textContent = cityOf(r.from); $('dc').textContent = cityOf(r.to);
    $('bar').firstChild.style.width = Math.min(97, Math.max(3, 100 * done / (done + left))) + '%';
    $('left').textContent = `${num(left)} km do celu`;
    $('ot').textContent = f.takeoff ? 'start ' + clock(f.takeoff * 1000) : 'start nieznany';
    $('dt').textContent = plan.expected ? 'ok. ' + clock(plan.expected) : eta ? 'ok. ' + clock(round5(eta.at)) : '';
    info = plan.error || (plan.number
      ? [plan.expected ? 'Przylot według linii.' : 'Przylot „ok.” to szacunek.', 'Godziny w Twoim czasie.'].filter(Boolean).join(' ')
      : 'Lądowanie to szacunek, nie rozkład. Godziny w Twoim czasie.');
  } else if (!f.wait) {
    info = f.failed ? 'Nie udało się sprawdzić trasy' : 'Trasa nieznana' + (f.takeoff ? `, start o ${clock(f.takeoff * 1000)}` : '');
  }
  $('info').textContent = info; $('info').hidden = !info;
  if (line) {
    const site = 'https://www.' + line.site + '/', both = r && r.from.iata && r.to.iata;
    $('buy').href = site; $('buy').textContent = 'Bilety: ' + line.name; $('cmp').hidden = !both; $('cmp').style.display = both ? '' : 'none';
    if (both) {
      const d = new Date(Date.now() + 14 * 864e5), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-');
      $('cmp').href = `https://www.kayak.pl/flights/${encodeURIComponent(r.from.iata)}-${encodeURIComponent(r.to.iata)}/${day}`;
      $('cmp').textContent = `Ceny ${r.from.iata}–${r.to.iata} za 2 tygodnie`;
    }
  }
}
function arc(a, b, n = 40) {  // łuk najkrótszej drogi po kuli
  const v = p => { const f = p.lat * rad, l = p.lon * rad; return [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)]; };
  const A = v(a), B = v(b), w = Math.acos(Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])); if (w < 1e-4) return [a, b];
  return [...Array(n + 1)].map((_, i) => {
    const s = Math.sin((1 - i / n) * w) / Math.sin(w), t = Math.sin(i / n * w) / Math.sin(w), [x, y, z] = A.map((q, j) => s * q + t * B[j]);
    return { lat: Math.atan2(z, Math.hypot(x, y)) / rad, lon: Math.atan2(y, x) / rad };
  });
}
function drawTrip() {
  const p = fleets.air.get(picked), r = p && flights.get(p.id + p.call)?.route; if (!r) return;
  g.save();
  if (view === 'radar') { const c = radar(); g.beginPath(); g.arc(c.x, c.y, c.r, 0, 7); g.clip(); }
  const line = (a, b, color, dash) => { g.beginPath(); arc(a, b).forEach((w, i) => { const q = project(w); i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); }); g.setLineDash(dash); g.strokeStyle = color; g.lineWidth = 2; g.stroke(); };
  const at = where(p); line(r.from, at, 'rgba(255,138,92,.45)', []); line(at, r.to, 'rgba(255,138,92,.95)', [7, 6]); g.setLineDash([]);
  if (view === 'map') for (const a of [r.from, r.to]) { const q = project(a); g.fillStyle = '#ff8a5c'; g.beginPath(); g.arc(q.x, q.y, 5, 0, 7); g.fill(); text(a.iata || '', q.x + 9, q.y + 5, '#ffb698', '600 15px Barlow,sans-serif'); }
  g.restore();
}

/* ---------- symulacja (tylko gdy nie ma serwera) ---------- */
let sim = null;
function simulate() {
  if (!sim) {
    const T = [['A20N', 'Airbus A320neo'], ['B38M', 'Boeing 737 MAX 8'], ['E190', 'Embraer 190'], ['A21N', 'Airbus A321neo'], ['B789', 'Boeing 787-9'], ['A333', 'Airbus A330-300'], ['AT76', 'ATR 72-600'], ['C172', 'Cessna 172']];
    // odległość km, azymut, kurs, wysokość m, km/h, wznoszenie m/s, typ
    const S = [[16, 250, 75, 1250, 330, -4, 1], [38, 110, 285, 2900, 460, 9, 0], [27, 205, 20, 850, 190, 0, 7], [62, 330, 145, 10700, 860, 0, 3], [85, 60, 250, 11300, 880, 0, 4], [98, 185, 5, 11900, 905, 0, 5], [120, 270, 92, 10400, 845, 0, 0], [74, 20, 200, 6400, 640, -8, 2], [140, 130, 305, 5200, 510, 3, 6], [165, 45, 230, 11600, 870, 0, 1], [185, 300, 118, 9800, 830, 5, 3], [210, 200, 42, 10950, 855, 0, 2], [150, 345, 170, 11100, 865, 0, 0], [230, 95, 275, 11700, 890, 0, 4]];
    sim = S.map(([km, az, track, alt, kmh, vs, k], i) => {
      const p = { id: 'sim' + i, call: 'SYM ' + (101 + i), reg: null, type: T[k][0], desc: T[k][1], track, alt, kmh, vs, ground: false };
      if (i === 7) p.demo = { route: { from: { iata: 'GDN', city: 'Gdańsk', lat: 54.378, lon: 18.466 }, to: { iata: 'MUC', city: 'Munich', lat: 48.354, lon: 11.786 } }, takeoff: Date.now() / 1000 - 1500 };
      return Object.assign(p, ahead({ ...START, track: az, kmh: 3600 * km }, 1), { at: now() });
    });
    for (const p of sim) p.back = [...Array(28)].map((_, i) => ahead(p, (i - 28) * 14));
  }
  const t = now();
  return sim.map(p => {
    let q = ahead(p, t - p.at);
    if (polar(START, q).km > 260) {           // wylatuje za daleko: wraca z drugiej strony
      const o = polar(START, q);
      q = ahead({ ...START, track: o.deg + 180, kmh: 3600 * 250 }, 1); fleets.air.delete(p.id);
    }
    if (p.vs) p.alt = Math.min(11800, Math.max(500, p.alt + p.vs * (t - p.at)));
    Object.assign(p, q, { at: t });
    if (p.back) { fleets.air.set(p.id, { ...p, t, got: t, dLat: 0, dLon: 0, trail: p.back }); p.back = null; }
    return { ...p, age: 0 };
  });
}

/* ---------- rysowanie ---------- */
const cv = $('sky'), g = cv.getContext('2d');
let W = 0, H = 0;
function size() {
  const d = Math.min(2, devicePixelRatio || 1);
  W = innerWidth; H = innerHeight; cv.width = W * d; cv.height = H * d; g.setTransform(d, 0, 0, d, 0, 0); draw();
}
const STOPS = [[0, [255, 138, 92]], [3000, [255, 203, 120]], [8000, [243, 239, 230]], [12000, [150, 214, 235]]];
function tint(alt, a = 1) {   // nisko pomarańczowy, wysoko błękitny
  let i = 1; const h = Math.min(12000, Math.max(0, alt ?? 8000));
  while (i < 3 && h > STOPS[i][0]) i++;
  const [h0, c0] = STOPS[i - 1], [h1, c1] = STOPS[i], k = (h - h0) / (h1 - h0);
  return `rgba(${c0.map((c, j) => Math.round(c + (c1[j] - c) * k)).join()},${a})`;
}
let shown = [];
function gather(L, pad = 30) { // obiekty warstwy, które mają być teraz na ekranie
  const out = [];
  for (const p of fleets[L].values()) {
    if (!visible(p)) continue; const at = where(p), q = project(at);
    if (q.out || q.x < -pad || q.y < -pad || q.x > W + pad || q.y > H + pad) continue;
    out.push({ p, at, ...q });
  }
  return out;
}
const radar = () => {
  const wide = W > H * 1.1, top = wide ? 14 : 118, low = wide ? 40 : picked ? 456 : 200, r = Math.min(W / 2 - 14, (H - top - low) / 2);
  return { x: W / 2, y: top + r, r };
};
function project(p) {
  if (view === 'map') { const q = map.project([p.lon, p.lat]); return { x: q.x, y: q.y }; }
  const c = radar(), o = polar(hub(), p), d = o.km / range * c.r;
  return { x: c.x + d * Math.sin(o.deg * rad), y: c.y - d * Math.cos(o.deg * rad), out: o.km > range, deg: o.deg };
}
function text(s, x, y, color, font, align = 'left') {
  g.font = font; g.textAlign = align; g.lineJoin = 'round';
  g.strokeStyle = 'rgba(17,26,24,.85)'; g.lineWidth = 3.500; g.strokeText(s, x, y);
  g.fillStyle = color; g.fillText(s, x, y);
}
const free = (boxes, b) => boxes.every(o => b[0] > o[2] || b[2] < o[0] || b[1] > o[3] || b[3] < o[1]);
function drawRadar(turn) {
  const c = radar();
  g.fillStyle = '#0d2b30'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#123a3f'; g.beginPath(); g.arc(c.x, c.y, c.r, 0, 7); g.fill();
  if (base) {                 // kontur wybrzeża i granic pod radarem
    g.save(); g.beginPath(); g.arc(c.x, c.y, c.r, 0, 7); g.clip();
    g.strokeStyle = 'rgba(243,239,230,.22)'; g.lineWidth = 1.200; g.stroke(outline(c)); g.restore();
  }
  if (!calm) {
    const s = g.createConicGradient(turn * rad - Math.PI / 2, c.x, c.y);
    s.addColorStop(0, 'rgba(150,214,235,0)'); s.addColorStop(.8, 'rgba(150,214,235,0)'); s.addColorStop(1, 'rgba(150,214,235,.3)');
    g.fillStyle = s; g.beginPath(); g.arc(c.x, c.y, c.r, 0, 7); g.fill();
  }
  const step = [.5, 1, 2, 5, 10, 25, 50, 100, 200].find(s => range / s <= 4.500) || 200;
  for (let k = step; k < range * .97; k += step) {
    const r = k / range * c.r; g.lineWidth = 1; g.strokeStyle = 'rgba(243,239,230,.28)'; g.beginPath(); g.arc(c.x, c.y, r, 0, 7); g.stroke();
    text(k.toLocaleString('pl-PL') + ' km', c.x + r * .707 + 3, c.y + r * .707 + 5, '#a9b8b2', '500 13px Barlow,sans-serif');
  }
  g.strokeStyle = 'rgba(243,239,230,.7)'; g.lineWidth = 2; g.beginPath(); g.arc(c.x, c.y, c.r, 0, 7); g.stroke();
  ['N', 'E', 'S', 'W'].forEach((s, i) => { const a = i * 90 * rad; text(s, c.x + Math.sin(a) * (c.r - 15), c.y - Math.cos(a) * (c.r - 15) + 5, '#f3efe6', '600 16px Barlow,sans-serif', 'center'); });
}
let outKey = '', outPath = null;
function outline(c) {         // liczony tylko po zmianie zasięgu lub miejsca
  const key = [c.x, c.y, c.r, range.toFixed(1), hub().lat, hub().lon].join();
  if (key === outKey) return outPath;
  outKey = key; outPath = new Path2D();
  const add = ring => {
    let pen = false;
    for (const [lon, lat] of ring) {
      if (Math.abs(lat - hub().lat) * KM > range * 1.500 || Math.abs(lon - hub().lon) * KM * .6 > range * 1.500) { pen = false; continue; }
      const q = project({ lat, lon }); pen ? outPath.lineTo(q.x, q.y) : outPath.moveTo(q.x, q.y); pen = true;
    }
  };
  base.land.geometry.coordinates.forEach(p => p.forEach(add)); base.borders.geometry.coordinates.forEach(add);
  return outPath;
}
function draw() {
  if (!W || (view === 'map' && !map)) return;
  g.clearRect(0, 0, W, H);
  const turn = (now() * 45) % 360, boxes = [], spots = on.air ? gather('air') : []; shown = [];
  if (view === 'radar') drawRadar(turn);
  WPK.space?.back(on.stars, boxes);
  for (const q of spots) boxes.push([q.x - 11, q.y - 11, q.x + 11, q.y + 11]);
  if (on.air) drawTrip();
  const small = '500 14px Barlow,sans-serif';
  const h = project(home), far = hub() !== home;
  boxes.push([h.x - 8, h.y - 8, h.x + 8, h.y + 8]);
  if (view === 'map') {
    g.strokeStyle = '#ff8a5c'; g.lineWidth = 2.500; g.beginPath(); g.arc(h.x, h.y, 7, 0, 7); g.stroke();
    text(home.name, h.x, h.y + 23, '#ffb698', '600 15px Barlow,sans-serif', 'center'); boxes.push([h.x - 26, h.y + 9, h.x + 26, h.y + 27]);
    if (!online && base) {
      const z = map.getZoom(), least = z < 5 ? 9e5 : z < 6 ? 4e5 : z < 7 ? 1.500e5 : z < 8 ? 5e4 : 0; let n = 0;
      for (const [name, lon, lat, pop] of base.cities) {
        if (pop < least || n > 30) break;
        const q = map.project([lon, lat]);
        if (q.x < 0 || q.y < 110 || q.x > W || q.y > H - 30) continue;
        g.font = small; const w = g.measureText(name).width / 2 + 4, low = [q.x - w, q.y - 4, q.x + w, q.y + 19], high = [q.x - w, q.y - 21, q.x + w, q.y + 3];
        const b = free(boxes, low) ? low : free(boxes, high) ? high : null;
        if (!b) continue;
        boxes.push(b); n++;
        g.fillStyle = '#c3cfca'; g.beginPath(); g.arc(q.x, q.y, 2, 0, 7); g.fill();
        text(name, q.x, b === low ? q.y + 15 : q.y - 7, '#c3cfca', small, 'center');
      }
    }
  } else if (!far) { g.fillStyle = '#ff8a5c'; g.beginPath(); g.arc(h.x, h.y, 5, 0, 7); g.fill(); }
  if (spot?.mark) {           // miejsce z wyszukiwarki
    const q = project(spot), y = q.y - 13; if (!q.out) { shown.push({ x: q.x, y, p: find('spot') }); WPKI.sign(g, spot.mark, q.x, y, 11, '#ff8a5c'); g.font = '600 15px Barlow,sans-serif'; const w = g.measureText(spot.name).width / 2 + 4; text(spot.name, q.x, y - 17, '#f3efe6', g.font, 'center'); boxes.push([q.x - 13, y - 13, q.x + 13, y + 13], [q.x - w, y - 32, q.x + w, y - 12]); }
  }
  drawPoints(boxes); if (on.rail) drawRail(boxes); if (on.city) drawCity(boxes); if (on.sea) drawShips(boxes);
  const tilt = view === 'map' ? map.getBearing() : 0;
  spots.sort((a, b) => (a.p.id === picked) - (b.p.id === picked));
  for (const s of spots) {
    const { p } = s, on = p.id === picked, tail = p.trail.slice(on ? -150 : -26);
    let a = 1;
    if (view === 'radar' && !calm && !on) a = 1 - .55 * ((turn - s.deg + 360) % 360) / 360;   // echo gaśnie po przejściu promienia
    let prev = null; g.lineWidth = on ? 3 : 2; g.lineCap = 'butt';
    [...tail, s.at].forEach((w, i, all) => {
      const q = project(w);
      if (prev && !q.out && !prev.out) { g.strokeStyle = tint(p.alt, (on ? .9 : .55) * a * i / all.length); g.beginPath(); g.moveTo(prev.x, prev.y); g.lineTo(q.x, q.y); g.stroke(); }
      prev = q;
    });
    g.save(); g.translate(s.x, s.y);
    if (on) { g.strokeStyle = '#f3efe6'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, 21, 0, 7); g.stroke(); }
    const kind = WPKI.plane(p), k = on ? 1.300 : 1.100; if (kind !== 'balloon' && kind !== 'chute') g.rotate(((p.track || 0) - tilt) * rad); g.scale(k, k); WPKI.draw(g, kind, tint(p.alt, a)); g.restore();
  }
  for (const s of spots.reverse()) {
    const { p } = s, on = p.id === picked, name = p.call || p.reg || p.type; if (!name) continue;
    g.font = '600 14px Barlow,sans-serif'; const w = g.measureText(name).width, b = [s.x + 14, s.y - 9, s.x + 20 + w, s.y + 9];
    if (!on && !free(boxes, b)) continue;
    boxes.push(b); text(name, s.x + (on ? 25 : 16), s.y + 5, '#f3efe6', '600 14px Barlow,sans-serif');
  }
  shown.push(...spots);
  WPK.space?.front(on.stars, on.orbit, boxes);
}
let lastDraw = 0;
function tick(t) {            // spokojnie 15 klatek/s, przy przesuwaniu mapy pełna płynność
  const lively = on.air || on.city || on.rail || on.sea && view === 'radar';
  if (t - lastDraw > (lively ? 66 : 250) && !document.hidden) {
    lastDraw = t; const p = follow && find(picked), still = !map?.isMoving();
    if (p && view === 'map' && still) { const at = where(p); map.jumpTo({ center: [at.lon, at.lat] }); }
    if (view === 'radar' || still) draw();
  }
  requestAnimationFrame(tick);
}

/* ---------- panel ---------- */
function pick(x, y) {
  $('place').hidden = true;
  let best = null, d = 30;
  for (const s of shown) { const k = Math.hypot(s.x - x, s.y - y) + (s.p.moving === false ? 8 : POINTS[s.p.L] ? 5 : 0); if (k < d) { d = k; best = s.p.id; } }
  const far = WPK.space?.hit(x, y, d); WPK.space?.select(far || null); choose(far ? null : best);
}
function choose(id) {
  if (id != null) WPK.space?.select(null);
  if (id !== picked) follow = false;
  picked = id; const p = find(id); if (p?.L === 'sea') shipDetails(p); if (p?.L === 'air') details(p); card(); reveal(); draw(); WPK.panel?.build();
}
function nearest(p) {         // kiedy i jak blisko przeleci, jeśli nie zmieni kursu
  const at = where(p), o = polar(home, at);
  if (!p.kmh || p.track == null) return '';
  const x = o.km * Math.sin(o.deg * rad), y = o.km * Math.cos(o.deg * rad), v = p.kmh / 60,
    vx = v * Math.sin(p.track * rad), vy = v * Math.cos(p.track * rad), t = -(x * vx + y * vy) / (v * v);
  if (t < .5) return `Oddala się, jest ${side(o.deg)} od Ciebie`;
  const km = Math.hypot(x + vx * t, y + vy * t);
  if (t > 60) return `Jest ${side(o.deg)} od Ciebie`;
  return `Najbliżej za ${Math.round(t) || 1} min, ${km < 1 ? 'prawie nad Tobą' : 'w odległości ' + num(km) + ' km'}`;
}
const COUNT = { air: ['samolot', 'samoloty', 'samolotów'], sea: ['statek', 'statki', 'statków'], city: ['pojazd miejski', 'pojazdy miejskie', 'pojazdów miejskich'], rail: ['pociąg lub autokar', 'pociągi i autokary', 'pociągów i autokarów'] };
function status() {           // co widać, skąd i jak świeże
  const live = Object.keys(COUNT).filter(L => on[L]), waiting = { air: first, sea: seaFirst, city: cityAt < 0 && !cityFar, rail: railAt < 0 && !railError }, t = now();
  const n = Object.fromEntries(live.map(L => [L, 0])); for (const s of shown) if (s.p.L in n) n[s.p.L]++;
  const text = live.filter(L => !waiting[L] && !(L === 'city' && cityFar)).map(L => `${n[L]} ${plural(n[L], ...COUNT[L])}`).join(', ');
  const loading = live.some(L => waiting[L]) || Object.keys(POINTS).some(L => on[L] && extra[L].at < 0);
  $('count').textContent = text || (loading ? 'Wczytuję dane' : live.length ? '' : Object.values(on).some(Boolean) ? 'Wybrane warstwy' : 'Włącz jakąś warstwę');
  const dead = Object.keys(POINTS).filter(L => on[L] && !extra[L].ok).map(L => NAMES[L].toLowerCase());
  const bad = [on.air && error, on.sea && seaError, on.city && cityError, on.rail && railError, dead.length && 'Brak danych: ' + dead.join(', ')].filter(Boolean);
  const age = Math.round(t - Math.max(on.air ? lastOk : 0, on.city ? cityAt : 0, on.sea ? seaAt : 0, on.rail ? railAt : 0)), far = [on.city && cityFar && 'tramwaje i autobusy', ...Object.keys(POINTS).filter(L => on[L] && extra[L].far).map(L => L === 'wiki' ? NAMES[L] : NAMES[L].toLowerCase())].filter(Boolean);
  $('src').textContent = bad.join('. ') || (demo ? 'Symulacja, to nie są prawdziwe loty' : far.length ? 'Przybliż mapę, żeby zobaczyć: ' + far.join(', ') : text ? `w widoku, ${age < 2 ? 'teraz' : age + ' s temu'}` : '');
  $('state').className = bad.length ? 'bad' : '';
  const sky = [...(on.orbit && WPK.space?.status() || []), on.stars && glow()].filter(Boolean).join('. '); if ($('legend').textContent !== sky) $('legend').textContent = sky;
  $('wet').hidden = !(on.rain && view === 'map' && wet);
}
function signOf(p) {          // ikona i kolor obiektu, takie same jak na mapie
  if (p.L === 'spot') return [p.mark, '#ff8a5c'];
  const id = p.L === 'city' ? p.type + 'F' : WPKI.of(p), own = POINTS[p.L]?.[3]?.color; if (own) return [id, own(p)];
  return [id, p.L === 'air' ? tint(p.alt) : p.L === 'sea' ? kindOf(p)[1] : p.L === 'city' ? RIDE[p.type][0] : p.L === 'rail' ? TRAIN[p.kind][0] : p.L === 'temp' ? heat(p.val) : p.L === 'nature' ? WILD[p.kind] || '#e6d28f' : LVL[p.lvl] || '#f3efe6'];
}
const badge = (id, color) => { const key = id + color; if ($('cicon').dataset.key !== key) { $('cicon').dataset.key = key; $('cicon').innerHTML = WPKI.svg(id, color); } };
function mapsAt(at) {         // Google Maps z pinezką dokładnie tam, gdzie obiekt jest teraz
  $('a-map').hidden = !at; if (at) $('a-map').href = `https://www.google.com/maps/search/?api=1&query=${at.lat.toFixed(5)},${(((at.lon + 540) % 360) - 180).toFixed(5)}`;
}
function card() {
  $('facts').hidden = false; $('acts').hidden = false; $('a-map').hidden = $('a-info').hidden = $('a-ear').hidden = $('a-cam').hidden = $('photo').hidden = true; $('route').classList.remove('sea');
  status();
  if (WPK.space?.picked()) { screen(null); $('acts').hidden = true; $('card').hidden = false; WPK.town?.(null); WPK.space.card(); return; }
  const p = find(picked); $('card').hidden = !p; screen(p); WPK.town?.(p?.L === 'spot' ? p : null); if (!p) { follow = false; return; }
  badge(...signOf(p)); mapsAt(where(p));
  $('route').hidden = $('fly').hidden = $('plan').hidden = $('links').hidden = $('a-play').hidden = true;
  $('a-follow').hidden = view !== 'map' || p.L === 'spot' || !!POINTS[p.L]; $('a-follow').setAttribute('aria-pressed', follow); if (p.L === 'spot') { $('info').hidden = true; return; }
  if (p.L === 'sea') { ear(where(p), 'sea', 80); return seaCard(p); } if (p.L === 'city') return cityCard(p); if (p.L === 'rail') return railCard(p); if (p.L !== 'air') return pointCard(p);
  ear(where(p), 'air', airReach(p));
  $('l1').textContent = 'Wysokość'; $('l2').textContent = 'Prędkość'; $('l3').textContent = 'Od Ciebie';
  $('cname').textContent = p.call || p.reg || 'Bez znaku';
  $('ctype').textContent = [lineOf(p)?.name || flights.get(p.id + p.call)?.route?.airline, p.desc || p.type, p.reg].filter(Boolean).join(', ') || 'Typ nieznany';
  $('calt').textContent = p.alt == null ? '–' : num(p.alt) + ' m' + (p.vs > 1.500 ? ' ↑' : p.vs < -1.500 ? ' ↓' : '');
  $('cspd').textContent = p.kmh == null ? '–' : num(p.kmh) + ' km/h';
  $('cdist').textContent = num(polar(home, where(p)).km) + ' km';
  $('near').textContent = nearest(p); if (!flights.has(p.id + p.call)) details(p); trip(p);
}
function fit(smooth = true) { // zasięg tak, by objąć kilka najbliższych
  follow = false; const c = hub(), d = [...fleets.air.values()].filter(visible).map(p => polar(home, where(p)).km).sort((a, b) => a - b);
  range = spot ? spot.km : Math.min(300, Math.max(30, (d[Math.min(6, d.length - 1)] || 130) * 1.150));
  if (!map) return;
  const a = range / KM, o = a / Math.cos(c.lat * rad), wide = W > H * 1.1;
  map.fitBounds([[c.lon - o, c.lat - a], [c.lon + o, c.lat + a]],
    { padding: wide ? { top: 64, bottom: 34, left: 20, right: 70 } : { top: 110, bottom: 190, left: 0, right: 0 }, bearing: 0, duration: smooth && !calm ? 900 : 0 });
}
function show(v) {
  if (v === 'map' && !map) return;
  view = v; store.set('view', v); document.body.classList.toggle('radar', v === 'radar');
  $('vmap').setAttribute('aria-pressed', v === 'map'); $('vradar').setAttribute('aria-pressed', v === 'radar');
  $('credit').style.visibility = ''; draw(); if (started) poll();
}
const setRange = r => { range = Math.min(460, Math.max(1.5, r)); draw(); clearTimeout(setRange.t); setRange.t = setTimeout(poll, 400); };
let auto = store.get('auto', false), touched = -1e9, turned = now();
const showAuto = () => $('auto').setAttribute('aria-pressed', auto);
$('auto').onclick = () => { auto = !auto; store.set('auto', auto); turned = now(); touched = -1e9; showAuto(); };
addEventListener('pointerdown', e => { if (!e.target.closest?.('#auto')) touched = now(); }, true);
setInterval(() => {           // co 30 s zmiana mapy i radaru, a po dotknięciu minuta spokoju
  if (!auto || document.hidden || now() - touched < 60 || now() - turned < 30) return;
  turned = now(); show(view === 'map' ? 'radar' : 'map');
}, 1000);
let spaceLoading = null, started = false;
function loadSpace() {         // rachunki nieba są duże, więc dopiero gdy ktoś włączy taką warstwę
  if (!on.orbit && !on.stars) return;
  const add = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src + VER; s.onload = ok; s.onerror = no; document.head.append(s); });
  spaceLoading ??= Promise.all([add('vendor/astronomy.js'), add('vendor/satellite.js')]).then(() => add('space.js')).then(() => WPK.space.start())
    .then(() => { card(); draw(); }).catch(e => { console.error(e); spaceLoading = null; });
}
window.WPK = { ver: VER, badge, mapsAt, more, ear, reveal, $, g, rad, polar, text, free, num, clock, plural, calm, plane: () => map, size: () => [W, H], home: () => home, view: () => view, radar, redraw: () => { card(); draw(); } };

/* ---------- dla panelu: warstwy, filtry, ukrywanie, szukanie ---------- */
const labelOf = p => p.L === 'rail' ? p.line : p.L === 'city' ? `${RIDE[p.type][1]} ${p.line}` : p.L === 'air' || p.L === 'sea' ? p.call || p.reg || p.type || 'Bez nazwy' : p.name;
function groupName(p) {
  if (p.L === 'rail') return p.kind === 'coach' ? 'Autokary' : 'Pociągi ' + WPKF.brandOf(p);
  if (p.L === 'air') return /^[A-Z]{3}\d/.test(p.call) ? 'Linia ' + (p.airline || p.call.slice(0, 3)) : 'Typ ' + p.type;
  if (p.L === 'sea') return kindOf(p)[0][0].toUpperCase() + kindOf(p)[0].slice(1) + ' statki';
  return `Linia ${p.line}, ${TOWNS.find(t => t.id === p.city)?.name}`;
}
const saveRules = () => { store.set('filters', rules); draw(); card(); };
WPK.app = {
  groups: (window.WPKL || []).map(x => [x.group || 'Inne', x.id]), layers: () => on, filters: () => rules, nameOf: L => NAMES[L], towns: TOWNS,
  shipKinds: [...KINDS.map((k, i) => [KIND_IDS[i], k[0], k[1], KIND_ICONS[i]]), ['rest', 'inne', '#c3cfca', 'ship']], rides: Object.entries(RIDE).map(([k, x]) => [k, x[2], x[0], k + 'F']), trains: Object.entries(TRAIN).map(([k, x]) => [k, x[2], x[0], k]),
  shipColor: kind => kindOf({ kind })[1],
  setLayer(L, yes) {
    on[L] = yes; store.set('warstwy', on); loadSpace(); if (!yes && (L === 'orbit' || L === 'stars')) WPK.space?.select(null);
    if (!yes && find(picked)?.L === L) picked = null; if (L === 'rain') { $('wet').textContent = 'Deszcz'; } credit(); rain(); draw(); card(); poll();
  },
  selected() {                // do panelu: wybrany obiekt i co można z nim zrobić
    const p = find(picked); if (!p || p.L === 'spot') return null; const group = WPKF.groupOf(p);
    const hide = rule => { rules.hidden = [...rules.hidden.filter(h => h.id !== rule.id || h.group !== rule.group), rule]; choose(null); saveRules(); };
    return { name: labelOf(p), sign: signOf(p), hide: () => hide({ L: p.L, id: p.id, label: labelOf(p) }), group: group && groupName(p),
      hideGroup: () => hide({ L: p.L, group, label: groupName(p) }), onlyGroup: () => { rules.only[p.L] = { group, label: groupName(p) }; saveRules(); } };
  },
  keysChanged: () => { WPK.townKeys?.(); flights.clear(); extra.cam.key = ''; card(); },
  changed: saveRules, reset() { rules = WPKF.fresh(); saveRules(); },
  search(words) {
    const w = words.trim().toLowerCase(); if (!w) return [];
    const out = [], add = p => {
      const name = labelOf(p), note = [NAMES[p.L], p.L === 'city' ? [TOWNS.find(t => t.id === p.city)?.name, p.head].filter(Boolean).join(', ') : p.L === 'rail' ? p.from.name + ' – ' + p.to.name : p.airline || p.desc || (p.L === 'sea' ? kindOf(p)[3] : POINTS[p.L] ? p.tag : '')].filter(Boolean).join(' · ');
      const hay = [name, note, p.reg, p.type, p.nr, p.line, p.id].filter(Boolean).join(' ').toLowerCase(); if (hay.includes(w)) out.push({ id: p.id, name, note, sign: signOf(p), rank: (p.line || '').toLowerCase() === w ? 0 : name.toLowerCase().startsWith(w) ? 1 : 2 });
    };
    for (const L in fleets) if (on[L]) fleets[L].forEach(add); for (const L in extra) if (on[L]) extra[L].items.forEach(add);
    if (on.orbit) out.push(...WPK.space?.search(w) || []);
    return out.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'pl', { numeric: true })).slice(0, 12);
  },
  center: () => area(),
  goPlace(p, port) {          // miejscowość albo lotnisko z wyszukiwarki
    choose(null); WPK.space?.select(null);
    const km = port ? p.pop > 5e5 ? 10 : p.pop > 5000 ? 6 : 3 : p.pop > 4e5 ? 14 : p.pop > 1e5 ? 9 : p.pop > 2e4 ? 6 : p.pop > 3000 ? 4 : 2.5;
    goSpot({ name: p.name, lat: p.lat, lon: p.lon, km, mark: port ? 'port' : 'town', note: p.note, cc: p.cc, pop: p.pop, geo: p.geo, iata: p.iata, code: p.code });
    choose('spot'); if (view === 'map') map.once('moveend', () => { if (picked === 'spot') reveal(); });
  },
  goTo(id) {
    if (String(id).startsWith('orb:')) { const at = WPK.space.goTo(+id.slice(4)); if (at) { choose(null); WPK.space.goTo(+id.slice(4)); if (view === 'map') map.easeTo({ center: [at.lon, at.lat], zoom: Math.min(map.getZoom(), 2.5), duration: calm ? 0 : 700 }); card(); draw(); } return; }
    const p = find(id); if (!p) return; const at = where(p); choose(id);
    if (view === 'map') map.easeTo({ center: [at.lon, at.lat], zoom: Math.max(map.getZoom(), p.L === 'city' || p.L === 'bike' ? 14 : p.L === 'sea' || p.L === 'rail' ? 10 : POINTS[p.L]?.[3]?.close || ['ev', 'fuel', 'sensor'].includes(p.L) ? 13 : 7), duration: calm ? 0 : 700 });
    else setRange(Math.max(range, polar(hub(), at).km * 1.1));
  },
};
$('a-play').onclick = () => { const p = find(picked); if (p?.audio) play(p); };
$('hush').onclick = () => { if (playing) play({ id: playing }); };
$('a-map').onclick = () => { const p = find(picked); if (p) mapsAt(where(p)); };   // pozycja z chwili kliknięcia
$('a-follow').onclick = () => { follow = !follow; card(); };

const zoom = k => view === 'map' ? map.easeTo({ zoom: map.getZoom() + k, duration: calm ? 0 : 250 }) : setRange(range / 1.500 ** k);
$('vmap').onclick = () => show('map'); $('vradar').onclick = () => show('radar');
$('plus').onclick = () => zoom(1); $('minus').onclick = () => zoom(-1);
$('fit').onclick = () => fit(); $('shut').onclick = () => { picked = null; follow = false; WPK.space?.select(null); card(); draw(); WPK.panel?.build(); };

/* ---------- miejsce ---------- */
function goSpot(s) { spot = s; store.set('spot', s); $('place').hidden = true; fit(); card(); poll(); }
function move(h) { home = h; store.set('home', h); WPK.space?.moved(); goSpot(null); }
$('pin').onclick = () => {
  const box = $('place'); if (box.hidden && !$('panel').hidden) $('pshut').click(); box.hidden = !box.hidden; $('pin').setAttribute('aria-expanded', !box.hidden); if (box.hidden) return;
  picked = null; WPK.space?.select(null); card();
  const items = [['Moje miejsce'], [START.name, () => move(START)]];
  if (view === 'map') items.push(['Środek mapy', () => { const c = map.getCenter(); move({ name: 'Moje miejsce', lat: c.lat, lon: c.lng }); }]);
  if (!demo && isSecureContext && navigator.geolocation) items.push(['Moja lokalizacja', () => navigator.geolocation.getCurrentPosition(
    p => move({ name: 'Tu jesteś', lat: p.coords.latitude, lon: p.coords.longitude }), () => { error = 'Nie udało się odczytać lokalizacji'; card(); })]);
  items.push(['Skocz do'], ...TOWNS.map(t => [t.name, () => goSpot({ ...t, km: 3.5 })]), ...BASINS.map(b => [b.name, () => goSpot({ ...b, km: 45 })]));
  box.replaceChildren(...items.map(([t, f]) => { const b = document.createElement(f ? 'button' : 'h2'); b.textContent = t; if (f) b.onclick = f; return b; }));
};

/* ---------- radar: szczypanie, kółko, stuknięcie ---------- */
const fingers = new Map(); let gap = 0, moved = false;
const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
cv.onpointerdown = e => { if (!fingers.size) moved = false; fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); cv.setPointerCapture(e.pointerId); if (fingers.size === 2) { gap = spread(); moved = true; } };
cv.onpointermove = e => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 2) { const s = spread(); setRange(range * gap / s); gap = s; }
};
cv.onpointerup = cv.onpointercancel = e => { fingers.delete(e.pointerId); if (!moved && e.type === 'pointerup') pick(e.clientX, e.clientY); };
cv.addEventListener('wheel', e => { e.preventDefault(); setRange(range * 1.0015 ** e.deltaY); }, { passive: false });
addEventListener('keydown', e => { if (e.key === 'Escape') { picked = null; WPK.space?.select(null); $('place').hidden = true; card(); draw(); } });
addEventListener('resize', size);
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

(async () => {
  await startMap().catch(() => { view = 'radar'; error = 'Nie wczytano pliku mapy'; });
  size(); showAuto(); if (!map) view = 'radar'; credit(); loadSpace(); show(view); fit(false); card(); rain();
  document.fonts.load('600 14px Barlow', 'Łó').catch(() => {});
  if (on.air) await poll();
  else {                      // bez samolotów: sprawdź tylko, czy jest serwer
    const r = await fetch('api/ship?id=0').catch(() => null); demo = !r || !(r.headers.get('content-type') || '').includes('json');
    if (demo) { credit(); card(); }
  }
  started = true; if (!on.air) poll();
  if (map && !demo) betterMap();
  setInterval(poll, POLL); setInterval(card, 1000); requestAnimationFrame(tick);
})();
}
