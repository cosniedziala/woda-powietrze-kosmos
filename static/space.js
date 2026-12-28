/* Warstwy kosmiczne: niebo nad Tobą na radarze, satelity i noc na mapie. Wszystko liczone na urządzeniu. */
{
const { $, g, rad, polar, text, free, num, clock, plural, calm } = WPK, A = Astronomy, S = satellite;
const F = '500 14px Barlow,sans-serif', B = '600 14px Barlow,sans-serif';
let sky = null, sats = [], orbitsAt = 0, trouble = '', picked = null;
const BODIES = [['Sun', 'Słońce', '#ffd66b', 11], ['Moon', 'Księżyc', '#f3efe6', 11], ['Mercury', 'Merkury', '#d9c7b0', 3.500], ['Venus', 'Wenus', '#fff3cf', 6], ['Mars', 'Mars', '#ff9a72', 4.500], ['Jupiter', 'Jowisz', '#ffe0b5', 6], ['Saturn', 'Saturn', '#f0d9a0', 5], ['Uranus', 'Uran', '#a8e3e6', 3], ['Neptune', 'Neptun', '#9ab8ff', 3]];
const SIGNS = Object.fromEntries('And Andromeda|Aql Orzeł|Aqr Wodnik|Ari Baran|Aur Woźnica|Boo Wolarz|CMa Wielki Pies|CMi Mały Pies|Cnc Rak|Cap Koziorożec|Cas Kasjopeja|Cep Cefeusz|Cet Wieloryb|CrB Korona Północna|Cyg Łabędź|Dra Smok|Eri Erydan|Gem Bliźnięta|Her Herkules|Hya Hydra|Leo Lew|Lep Zając|Lib Waga|Lyr Lutnia|Oph Wężownik|Ori Orion|Peg Pegaz|Per Perseusz|Psc Ryby|Sco Skorpion|Sgr Strzelec|Tau Byk|UMa Wielka Niedźwiedzica|UMi Mała Niedźwiedzica|Vir Panna'.split('|').map(s => [s.slice(0, 3), s.slice(4)]));
const NAMES = { 25544: 'ISS', 48274: 'Tiangong', 20580: 'Teleskop Hubble’a' };
const WHAT = { 25544: 'Międzynarodowa Stacja Kosmiczna', 48274: 'Chińska stacja kosmiczna', 20580: 'Teleskop kosmiczny' };
const ICON = { 25544: 'station', 48274: 'station', 20580: 'scope' }, iconOf = s => ICON[s.nr] || (/ R\/B/.test(s.raw) ? 'stage' : 'sat');
function mark(s, q, k, color) { g.save(); g.translate(q.x, q.y); g.scale(k, k); WPKI.draw(g, iconOf(s), color); g.restore(); }
const SIDE = ['północ', 'północny wschód', 'wschód', 'południowy wschód', 'południe', 'południowy zachód', 'zachód', 'północny zachód'];
const FROM = ['z północy', 'z północnego wschodu', 'ze wschodu', 'z południowego wschodu', 'z południa', 'z południowego zachodu', 'z zachodu', 'z północnego zachodu'];
const dir = (az, t = SIDE) => t[Math.round(az / 45) % 8];
const obs = () => new A.Observer(WPK.home().lat, WPK.home().lon, 80);

/* ---------- rachunki ---------- */
let bodies = [], bodiesAt = 0, sunAlt = 0, sunVec = null, sunSub = null;
function refresh() {          // Słońce, Księżyc i planety: co 10 s wystarczy
  const d = new Date(); if (d - bodiesAt < 1e4) return; bodiesAt = +d;
  bodies = BODIES.map(([id, name, color, r]) => {
    const e = A.Equator(id, d, obs(), true, true), h = A.Horizon(d, obs(), e.ra, e.dec, 'normal');
    return { id, name, color, r, alt: h.altitude, az: h.azimuth, ra: e.ra, dec: e.dec, au: e.dist };
  });
  sunAlt = bodies[0].alt; sunVec = sunAt(d);
  sunSub = { lat: bodies[0].dec, lon: ((bodies[0].ra - A.SiderealTime(d)) * 15 + 540) % 360 - 180 };
}
function sunAt(d) { const v = A.GeoVector('Sun', d, true), r = Math.hypot(v.x, v.y, v.z); return [v.x / r, v.y / r, v.z / r]; }
function lit(p, s) {          // czy satelita jest poza cieniem Ziemi
  const k = p.x * s[0] + p.y * s[1] + p.z * s[2]; if (k > 0) return true;
  return Math.hypot(p.x - k * s[0], p.y - k * s[1], p.z - k * s[2]) > 6371;
}
function look(sat, d, deep = false) { // gdzie na niebie jest satelita
  const r = S.propagate(sat.rec, d); if (!r?.position || !isFinite(r.position.x)) return null;
  const t = S.gstime(d), h = WPK.home(), a = S.ecfToLookAngles({ latitude: h.lat * rad, longitude: h.lon * rad, height: .08 }, S.eciToEcf(r.position, t));
  const o = { alt: a.elevation / rad, az: (a.azimuth / rad + 360) % 360, km: a.rangeSat, pos: r.position };
  if (deep) { const e = S.eciToGeodetic(r.position, t); Object.assign(o, { lat: e.latitude / rad, lon: e.longitude / rad, up: e.height, kmh: Math.hypot(r.velocity.x, r.velocity.y, r.velocity.z) * 3600 }); }
  return o;
}
function pass(sat, from, hours, needDark) { // najbliższy przelot; needDark: tylko widoczne gołym okiem
  const good = (o, d) => o && o.alt > 10 && (!needDark || (lit(o.pos, sunAt(d)) && A.Horizon(d, obs(), ...sunRaDec(d), null).altitude < -5));
  for (let t = +from; t < +from + hours * 36e5; t += 6e4) {
    let o = look(sat, new Date(t)); if (!o || o.alt < 8) { if (o && o.alt < -25) t += 24e4; continue; }
    let a = null, z = null, top = -1, azA = 0, azZ = 0;
    for (let u = t - 6e4; u < t + 15 * 6e4; u += 1e4) {
      const d = new Date(u); o = look(sat, d); if (o && u > t && o.alt < 0) break;
      if (!good(o, d)) continue;
      if (a == null) { a = u; azA = o.az; } z = u; azZ = o.az; top = Math.max(top, o.alt);
    }
    if (a != null && z > +from && z - a >= 3e4) return { a, z, top, azA, azZ };
    t += 12 * 6e4;
  }
  return null;
}
const sunRaDec = d => { const e = A.Equator('Sun', d, obs(), true, true); return [e.ra, e.dec]; };
let next = null, nextFor = 0, job = 0;
async function plan() {       // szuka widocznego przelotu ISS dzień po dniu, bez zacinania ekranu
  const me = ++job; next = null; nextFor = 0;
  for (const nr of [25544, 48274]) {
    const sat = sats.find(s => s.nr === nr); if (!sat) continue;
    for (let day = 0; day < 10; day++) {
      await new Promise(r => setTimeout(r, 20)); if (me !== job) return;
      const p = pass(sat, new Date(Date.now() + day * 864e5), 24, true);
      if (p) { next = { ...p, sat }; WPK.redraw(); return; }
    }
  }
  nextFor = Date.now(); WPK.redraw();
}

/* ---------- niebo ---------- */
let stars = [], starsAt = 0, lines = [], names = [];
const dome = () => WPK.radar();       // niebo leży na tarczy radaru: środek to zenit, brzeg to horyzont, kierunki jak na mapie
function onSky(alt, az, c = dome()) { const d = (90 - alt) / 90 * c.r; return { x: c.x + d * Math.sin(az * rad), y: c.y - d * Math.cos(az * rad) }; }
function turnStars() {
  const d = Date.now(); if (d - starsAt < 2e4) return; starsAt = d;
  const h = WPK.home(), lst = A.SiderealTime(new Date()) * 15 + h.lon, sf = Math.sin(h.lat * rad), cf = Math.cos(h.lat * rad);
  const at = (ra, dec) => {
    const H = (lst - ra) * rad, sd = Math.sin(dec * rad), cd = Math.cos(dec * rad), alt = Math.asin(sf * sd + cf * cd * Math.cos(H));
    return [alt / rad, (Math.atan2(-cd * Math.sin(H), sd * cf - cd * Math.cos(H) * sf) / rad + 360) % 360];
  };
  stars = sky.stars.map(([ra, dec, mag]) => [...at(ra, dec), mag]).filter(s => s[0] > 0);
  lines = Object.values(sky.lines).flat().map(l => l.map(p => at(...p)));
  names = Object.entries(SIGNS).map(([k, name]) => {
    let x = 0, y = 0, z = 0; for (const [ra, dec] of (sky.lines[k] || []).flat()) { x += Math.cos(ra * rad) * Math.cos(dec * rad); y += Math.sin(ra * rad) * Math.cos(dec * rad); z += Math.sin(dec * rad); }
    return [name, ...at(Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad)];
  }).filter(n => n[1] > 8);
}
const clear = s => s.o.alt > 10 && sunAlt < -5 && s.lit;
function disc(c) { g.save(); g.beginPath(); g.arc(c.x, c.y, c.r, 0, 7); g.clip(); }
function drawStars(c, boxes) {
  const see = Math.max(.35, Math.min(1, (2 - sunAlt) / 14)); if (!sky) return; disc(c); turnStars();      // w dzień bledsze, ale nadal są na swoim miejscu
  g.strokeStyle = `rgba(150,214,235,${.25 * see})`; g.lineWidth = 1; g.beginPath();
  for (const l of lines) for (let i = 1; i < l.length; i++) { if (l[i][0] < 0 && l[i - 1][0] < 0) continue; const a = onSky(...l[i - 1], c), b = onSky(...l[i], c); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); } g.stroke();
  for (const [alt, az, mag] of stars) { const q = onSky(alt, az, c); g.fillStyle = `rgba(255,252,240,${see * Math.min(1, 1.150 - mag * .16)})`; g.beginPath(); g.arc(q.x, q.y, Math.max(.7, 2.900 - mag * .48), 0, 7); g.fill(); }
  for (const [name, alt, az] of names) label(name, onSky(alt, az, c), 0, `rgba(150,190,205,${.8 * see})`, F, [...boxes], false, true);
  g.restore();
}
function drawPlanets(c, boxes) {
  for (const b of bodies) {
    if (b.alt < 0) continue; const q = onSky(b.alt, b.az, c); shown.push({ it: b, ...q }); boxes.push([q.x - b.r - 2, q.y - b.r - 2, q.x + b.r + 2, q.y + b.r + 2]);
    if (b.id === 'Moon') moon(q.x, q.y, b.r); else { g.fillStyle = b.color; g.beginPath(); g.arc(q.x, q.y, b.r, 0, 7); g.fill(); }
    if (b.id === 'Saturn') { g.strokeStyle = b.color; g.lineWidth = 1.500; g.beginPath(); g.ellipse(q.x, q.y, 10, 3, -.4, 0, 7); g.stroke(); }
    label(b.name, q, b.r + 5, '#f3efe6', B, boxes, b.id !== 'Neptune' && b.id !== 'Uranus');
  }
}
const wanted = s => s === picked || !WPK.app.filters().orbit.off.includes({ stage: 'stage', sat: 'sat' }[iconOf(s)] || 'station');
function drawDots(c, boxes) {
  if (picked?.rec) {          // tor na najbliższe minuty
    disc(c); g.setLineDash([6, 5]); g.strokeStyle = 'rgba(255,138,92,.8)'; g.lineWidth = 2; g.beginPath(); let pen = false;
    for (let m = 0; m <= 14; m += .5) { const o = look(picked, new Date(Date.now() + m * 6e4)); if (!o || o.alt < 0) { pen = false; continue; } const q = onSky(o.alt, o.az, c); pen ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); pen = true; }
    g.stroke(); g.restore();
  }
  const d = new Date(), dots = sats.filter(wanted).map(s => { s.o = look(s, d); s.lit = s.o && lit(s.o.pos, sunVec); return s; }).filter(s => s.o && s.o.alt > 0);
  for (const s of dots.sort((a, b) => (!!NAMES[b.nr] - !!NAMES[a.nr]) || clear(b) - clear(a))) {
    const q = onSky(s.o.alt, s.o.az, c), ok = clear(s), big = NAMES[s.nr]; shown.push({ it: s, ...q });
    mark(s, q, big ? 1 : ok || s === picked ? .75 : .6, big ? '#ff8a5c' : ok || s === picked ? '#ffe9a8' : '#a9b8b2');
    if (big || ok || s === picked) label(s.name, q, 15, big ? '#ffb698' : '#e8dcb4', big ? B : F, boxes, big || s === picked);
  }
}
let shown = [];
function label(s, q, gap, color, font, boxes, must, mid) {
  g.font = font; const w = g.measureText(s).width; if (!mid && q.x + gap + w > WPK.size()[0] - 4) gap = -gap - w;
  const b = mid ? [q.x - w / 2 - 3, q.y - 9, q.x + w / 2 + 3, q.y + 9] : [q.x + gap - 2, q.y - 9, q.x + gap + w + 3, q.y + 9];
  if (!must && !free(boxes, b)) return; boxes.push(b); text(s, mid ? q.x : q.x + gap, q.y + 5, color, font, mid ? 'center' : 'left');
}
function moon(x, y, r) {      // tarcza z właściwą fazą
  const a = A.MoonPhase(new Date()), k = Math.cos(a * rad), s = a < 180 ? 1 : -1;
  g.save(); g.translate(x, y); g.fillStyle = '#46525a'; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.fillStyle = '#f3efe6'; g.beginPath();
  g.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, s < 0); g.ellipse(0, 0, Math.abs(k) * r, r, 0, Math.PI / 2, -Math.PI / 2, (k > 0) === (s > 0)); g.fill(); g.restore();
}
function ring() {
  if (!picked) return; const q = shown.find(s => s.it === picked || s.it.id && s.it.id === picked.id); if (!q) return;
  g.strokeStyle = '#f3efe6'; g.lineWidth = 2; g.beginPath(); g.arc(q.x, q.y, 17, 0, 7); g.stroke();
}

/* ---------- świat ---------- */
const flat = () => { const map = WPK.plane(), mid = map.getCenter().lng, wrap = lon => lon + 360 * Math.round((mid - lon) / 360); return { mid, wrap, at: (lat, lon) => map.project([lon, Math.max(-85, Math.min(85, lat))]) }; };
function drawNight() {
  const { mid, at } = flat();
  if (sunSub) {               // noc
    const pole = sunSub.lat > 0 ? -85 : 85, t = Math.tan((Math.abs(sunSub.lat) < .3 ? .3 : sunSub.lat) * rad); g.fillStyle = 'rgba(5,12,18,.5)'; g.beginPath();
    for (let l = mid - 360; l <= mid + 360; l += 4) { const q = at(Math.atan(-Math.cos((l - sunSub.lon) * rad) / t) / rad, l); l === mid - 360 ? g.moveTo(q.x, q.y) : g.lineTo(q.x, q.y); }
    for (const l of [mid + 360, mid - 360]) { const q = at(pole, l); g.lineTo(q.x, q.y + (pole < 0 ? 2000 : -2000)); } g.fill();
  }
}
function drawSun(boxes) {
  const { wrap, at } = flat();
  if (sunSub) { const q = at(sunSub.lat, wrap(sunSub.lon)); g.fillStyle = '#ffd66b'; g.beginPath(); g.arc(q.x, q.y, 8, 0, 7); g.fill(); label('Słońce w zenicie', q, 13, '#ffe39a', F, boxes); }
}
function drawWorld(boxes) {
  const { wrap, at } = flat(), [W, H] = WPK.size();
  const s = picked?.rec ? picked : WPK.plane().getZoom() < 4 && sats.find(s => s.nr === 25544 && wanted(s));
  if (s) {
    const here = look(s, new Date(), true); let last = here && wrap(here.lon);
    if (here) for (const [from, to, dash, color] of [[0, -46, [], 'rgba(255,138,92,.45)'], [0, 94, [7, 6], 'rgba(255,138,92,.95)']]) {
      g.setLineDash(dash); g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); let l = last;
      for (let m = from; to > 0 ? m <= to : m >= to; m += to > 0 ? 1 : -1) { const o = look(s, new Date(Date.now() + m * 6e4), true); if (!o) break; l = o.lon + 360 * Math.round((l - o.lon) / 360); const q = at(o.lat, l); m === from ? g.moveTo(q.x, q.y) : g.lineTo(q.x, q.y); }
      g.stroke();
    } g.setLineDash([]);
  }
  for (const sat of sats.filter(wanted).sort((a, b) => !!NAMES[b.nr] - !!NAMES[a.nr])) {
    const o = look(sat, new Date(), true); if (!o) continue; const q = at(o.lat, wrap(o.lon)); if (q.x < 0 || q.y < 0 || q.x > W || q.y > H) continue;
    const big = NAMES[sat.nr]; shown.push({ it: sat, x: q.x, y: q.y }); mark(sat, q, big ? 1.1 : sat === picked ? 1 : .75, big ? '#ff8a5c' : '#c3cfca');
    if (big || sat === picked) label(sat.name, q, 17, '#f3efe6', B, boxes, true);
  }
}

/* ---------- karta i podpis ---------- */
const day = t => { const d = new Date(t), n = new Date(), k = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(n).setHours(0, 0, 0, 0)) / 864e5); return k === 0 ? 'dziś' : k === 1 ? 'jutro' : d.toLocaleDateString('pl-PL', { weekday: 'long' }); };
function wait(ms) { const m = Math.max(1, Math.round(ms / 6e4)), h = Math.floor(m / 60); return m < 60 ? `${m} min` : h < 24 ? `${h} godz. ${m % 60} min` : `${Math.floor(h / 24)} ${plural(Math.floor(h / 24), 'dzień', 'dni', 'dni')} ${h % 24} godz.`; }
let own = null, ownFor = '';
function status() {
  if (trouble) return [trouble];
  if (!sats.length) return ['Liczę orbity', ''];
  if (next && Date.now() > next.z + 5e3) plan();
  if (next) {
    const n = next.sat.name, live = Date.now() >= next.a;
    return [live ? `${n} jest teraz na niebie, spójrz w górę` : `${n} widoczna za ${wait(next.a - Date.now())}`,
      `${day(next.a)} ${clock(next.a)}–${clock(next.z)}, ${dir(next.azA, FROM)}, do ${Math.round(next.top)}°`];
  }
  return nextFor ? ['Przez 10 dni brak widocznych przelotów ISS', 'Lata, ale w dzień albo w cieniu Ziemi'] : ['Szukam widocznego przelotu ISS', ''];
}
function card() {
  if (!picked) return;
  $('route').hidden = $('fly').hidden = $('plan').hidden = $('links').hidden = true; $('info').hidden = false;
  if (picked.rec) {
    const s = picked, o = look(s, new Date(), true); if (!o) return;
    WPK.badge(iconOf(s), NAMES[s.nr] ? '#ff8a5c' : '#ffe9a8'); WPK.mapsAt(o); if (s.nr === 25544) { WPK.ear(o, 'iss', 2000); $('a-cam').hidden = false; }
    WPK.more('https://www.n2yo.com/satellite/?s=' + s.nr, iconOf(s) === 'stage' ? 'Więcej o tej rakiecie' : NAMES[s.nr] ? 'Więcej: ' + s.name : 'Więcej o satelicie');
    $('cname').textContent = s.name; $('ctype').textContent = WHAT[s.nr] || (/ R\/B/.test(s.raw) ? 'Człon rakiety na orbicie' : 'Satelita') + ', wystrzelony w ' + s.year;
    $('l1').textContent = 'Wysokość'; $('l2').textContent = 'Prędkość'; $('l3').textContent = 'Od Ciebie';
    $('calt').textContent = num(o.up) + ' km'; $('cspd').textContent = num(o.kmh) + ' km/h'; $('cdist').textContent = num(o.km) + ' km';
    $('near').textContent = o.alt < 0 ? 'Pod horyzontem' : `${Math.round(o.alt)}° nad horyzontem, patrz na ${dir(o.az)}`;
    const key = s.nr + ':' + Math.floor(Date.now() / 6e5); if (ownFor !== key) { ownFor = key; own = pass(s, new Date(), 48, false); }
    const seen = o.alt > 10 ? (sunAlt > -5 ? 'Jest za jasno, żeby go zobaczyć.' : lit(o.pos, sunVec) ? 'Świeci w słońcu, można go dostrzec gołym okiem.' : 'Jest w cieniu Ziemi, więc nie widać.') : '';
    $('info').textContent = seen || (own ? `Nad Tobą ${day(own.a)} o ${clock(own.a)}, do ${Math.round(own.top)}° nad horyzontem.` : 'Przez 2 dni nie przeleci nad Tobą.') + (s.nr === 25544 && !$('a-ear').hidden ? ' W radiu jest zwykle cisza: głos słychać głównie podczas łączności ze szkołami.' : '');
  } else {
    const p = bodies.find(x => x.id === picked.id), t = new Date();
    WPK.badge('globe', p.color); WPK.mapsAt({ lat: p.dec, lon: (p.ra - A.SiderealTime(t)) * 15 }); WPK.more('https://pl.wikipedia.org/wiki/' + encodeURIComponent(p.name), 'Więcej: ' + p.name);
    $('cname').textContent = p.name; const sign = A.Constellation(p.ra, p.dec);
    $('ctype').textContent = p.id === 'Moon' ? `Oświetlone ${Math.round(A.Illumination('Moon', t).phase_fraction * 100)}% tarczy` : 'W gwiazdozbiorze: ' + (SIGNS[sign.symbol] || sign.name);
    $('l1').textContent = 'Nad horyzontem'; $('l2').textContent = 'Kierunek'; $('l3').textContent = 'Odległość';
    $('calt').textContent = Math.round(p.alt) + '°'; $('cspd').textContent = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(p.az / 45) % 8];
    $('cdist').textContent = p.id === 'Moon' ? num(p.au * 149597870.7) + ' km' : num(p.au * 149.597871) + ' mln km';
    const up = A.SearchRiseSet(p.id, obs(), +1, t, 2), down = A.SearchRiseSet(p.id, obs(), -1, t, 2);
    $('near').textContent = [down && `Zachód ${day(down.date)} ${clock(down.date)}`, up && `wschód ${day(up.date)} ${clock(up.date)}`].filter(Boolean).join(', ');
    $('info').textContent = p.id === 'Sun' ? 'Nigdy nie patrz na Słońce bez filtra.' : ['Uranus', 'Neptune'].includes(p.id) ? 'Potrzebna lornetka albo teleskop.' : sunAlt < -5 ? 'Widać gołym okiem, jeśli niebo jest czyste.' : 'Poczekaj, aż się ściemni.';
  }
}

/* ---------- start ---------- */
async function orbits() {
  try {
    const r = await fetch('api/orbits', { signal: AbortSignal.timeout(40000) }); if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) throw 0;
    const d = await r.json(); orbitsAt = d.time * 1000;
    sats = d.sats.map(o => {
      const nr = +o.NORAD_CAT_ID; let rec; try { rec = S.json2satrec(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === 'OBJECT_NAME' || k === 'OBJECT_ID' || k === 'EPOCH' || k === 'CLASSIFICATION_TYPE' ? v : +v]))); } catch { return null; }
      return { nr, rec, raw: o.OBJECT_NAME, name: NAMES[nr] || o.OBJECT_NAME.replace(/ R\/B.*/, ' (rakieta)'), year: o.OBJECT_ID.slice(0, 4) + ' r.' };
    }).filter(s => s && look(s, new Date()));
    if (picked?.rec) picked = sats.find(s => s.nr === picked.nr) || null;
    trouble = ''; plan();
  } catch { trouble = sats.length ? '' : 'Brak danych o satelitach'; }
}
WPK.space = {
  async start() { sky = await fetch('sky.json' + WPK.ver).then(r => r.json()); refresh(); orbits(); setInterval(orbits, 3 * 36e5); setInterval(() => { if (trouble) orbits(); }, 6e4); },
  back(on, boxes) { if (!on) return; refresh(); WPK.view() === 'map' ? drawNight() : drawStars(dome(), boxes); },
  front(planets, orbit, boxes) {
    shown = []; if (!planets && !orbit) return; refresh(); const flatMap = WPK.view() === 'map', c = flatMap ? null : dome();
    if (planets) flatMap ? drawSun(boxes) : drawPlanets(c, boxes); if (orbit) flatMap ? drawWorld(boxes) : drawDots(c, boxes); ring();
  },
  hit(x, y, d) { let best = null; for (const s of shown) { const k = Math.hypot(s.x - x, s.y - y) + 3; if (k < Math.min(d, 26)) { d = k; best = s.it; } } return best; },
  search: w => sats.filter(s => wanted(s) && (s.name + ' ' + s.raw).toLowerCase().includes(w)).map(s => ({ id: 'orb:' + s.nr, name: s.name, note: 'Satelity', sign: [iconOf(s), '#ff8a5c'], rank: s.name.toLowerCase() === w ? 0 : 1 })),
  goTo(nr) { const s = sats.find(s => s.nr === nr); if (!s) return null; picked = s; return look(s, new Date(), true); },
  select(it) { picked = it; }, picked: () => picked, status,
  card, moved() { bodiesAt = starsAt = 0; ownFor = ''; if (sats.length) plan(); },
};
}
