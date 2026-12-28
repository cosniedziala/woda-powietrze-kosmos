/* Dodatkowe warstwy punktowe. Każda: id, group (część panelu), name, every (co ile sekund odświeżać), credit (źródło).
   whole = pobierz całość naraz, close = pytaj dopiero, gdy widać mniej niż tyle km od środka,
   area = znak większy niż punkt, stamp = słowo przed czasem na karcie.
   color(p) = kolor znaku i ikony na karcie, kształty są w ikony.js.
   draw(g, p, x, y, z, picked, project) rysuje znak i zwraca { r, label, show }; bez draw jest kółko w kolorze oceny. */
window.WPKL ??= [];
{
const EDGE = '#111a18', link = (url, name) => `<a href="${url}">${name}</a>`;
const LEVEL = ['#8fd694', '#c9dd7a', '#ffcf5c', '#ff9a4d', '#ff6b5e', '#e07be0'];
function disc(g, x, y, r, color) { g.fillStyle = color; g.strokeStyle = EDGE; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); g.fill(); }
function arrow(g, x, y, deg, n, color) {
  g.save(); g.translate(x, y); g.rotate(deg * Math.PI / 180); g.strokeStyle = EDGE; g.lineCap = g.lineJoin = 'round';
  for (const [w, c] of [[5, EDGE], [2.4, color]]) { g.lineWidth = w; g.strokeStyle = c; g.beginPath(); g.moveTo(0, n); g.lineTo(0, -n); g.moveTo(-5, -n + 6); g.lineTo(0, -n); g.lineTo(5, -n + 6); g.stroke(); }
  g.restore();
}
const OPEN = `Pogoda: ${link('https://open-meteo.com/', 'Open-Meteo')} (CC BY 4.0), dane przetworzone`;

WPKL.push(
  { id: 'wind', group: 'Pogoda', name: 'Wiatr i chmury', every: 1800, whole: true, stamp: 'Stan ', credit: OPEN,
    draw(g, p, x, y, z) { arrow(g, x, y, p.deg + 180, Math.min(17, 8 + p.val / 6), LEVEL[p.lvl]); return { r: 14, label: p.tag + ' km/h', show: z > 5.5 }; } },
  { id: 'metar', group: 'Pogoda', name: 'Pogoda na lotniskach', every: 600, whole: true, credit: `Lotniska: ${link('https://aviationweather.gov', 'NOAA AWC')}`,
    color: p => LEVEL[p.lvl],
    draw(g, p, x, y, z) { const r = z > 5 ? 9 : 4; WPKI.sign(g, 'sock', x, y, r, this.color(p)); return { r, show: z > 5.5 }; } },
  { id: 'wave', group: 'Pogoda', name: 'Fale na Bałtyku', every: 1800, whole: true, stamp: 'Stan ', credit: OPEN,
    color: p => p.lvl ? LEVEL[p.lvl] : '#7fd3e6',
    draw(g, p, x, y) { g.lineCap = 'round'; for (const [w, c] of [[5, EDGE], [2.4, p.lvl ? LEVEL[p.lvl] : '#7fd3e6']]) { g.lineWidth = w; g.strokeStyle = c; g.beginPath(); for (const d of [-4, 4]) { g.moveTo(x - 11, y + d); g.quadraticCurveTo(x - 5.5, y + d - 6, x, y + d); g.quadraticCurveTo(x + 5.5, y + d + 6, x + 11, y + d); } g.stroke(); } return { r: 12, show: true }; } },
  { id: 'pollen', group: 'Pogoda', name: 'Pyłki', every: 3600, whole: true, stamp: 'Stan ', credit: OPEN,
    draw(g, p, x, y) { for (let i = 0; i < 5; i++) disc(g, x + 5 * Math.cos(i * 1.257), y + 5 * Math.sin(i * 1.257), 3.6, LEVEL[p.lvl]); disc(g, x, y, 3, '#fff3c4'); return { r: 9, show: true }; } },
  { id: 'sensor', group: 'Okolica', name: 'Czujniki mieszkańców', every: 300, credit: `Czujniki: ${link('https://sensor.community', 'Sensor.Community')} (DbCL)`,
    color: p => p.dust ? LEVEL[p.lvl] : '#a9b8b2',
    draw(g, p, x, y, z) { const r = z > 10 ? 9 : 3.5; WPKI.sign(g, 'house', x, y, r, this.color(p)); return { r, show: z > 10 || p.lvl > 2 }; } },
  { id: 'wiki', group: 'Okolica', name: 'Wikipedia', every: 3600, close: 45, stamp: '', credit: `Miejsca: ${link('https://pl.wikipedia.org', 'Wikipedia')} (CC BY-SA)`,
    color: p => '#f3efe6',
    draw(g, p, x, y, z) { const r = z > 12 ? 9 : 4; WPKI.sign(g, 'book', x, y, r, this.color(p)); return { r, show: z > 12.5 }; } },
  { id: 'ev', group: 'Okolica', name: 'Ładowarki', every: 3600, credit: `Ładowarki: ${link('https://openchargemap.org', 'Open Charge Map')} (CC BY 4.0) przez ${link('https://pumperly.com', 'Pumperly')}`,
    color: p => p.val >= 100 ? '#c08bff' : p.val >= 40 ? '#7fc0ff' : '#8fd694',
    draw(g, p, x, y, z) { const r = z > 10 ? 10 : 4; WPKI.sign(g, 'bolt', x, y, r, this.color(p)); return { r, show: z > 11 }; } },
  { id: 'fuel', group: 'Okolica', name: 'Stacje paliw', every: 3600, credit: `Stacje paliw: © ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}`,
    color: p => '#ffb14d',
    draw(g, p, x, y, z) { const r = z > 10 ? 10 : 3.5; WPKI.sign(g, 'pump', x, y, r, this.color(p)); return { r, show: z > 11 }; } },
  { id: 'ski', group: 'Okolica', name: 'Narty', every: 1800, stamp: 'Raport ', credit: `Narty: ${link('https://liftradar.eu', 'LiftRadar (liftradar.eu)')}, CC BY 4.0`,
    color: p => p.go ? '#9fe3ff' : '#7d8a85',
    draw(g, p, x, y, z) { const r = z > 7 ? 10 : 5; WPKI.sign(g, 'ski', x, y, r, this.color(p)); return { r, show: z > 7.5 }; } },
  { id: 'wild', group: 'Okolica', name: 'Zwierzęta i rośliny', every: 1800, close: 90, stamp: 'Zauważono ', credit: `Przyroda: ${link('https://www.inaturalist.org', 'iNaturalist')}`,
    color: p => ({ Plantae: '#7ccf6a', Fungi: '#d9a27a', Protozoa: '#d9a27a', Aves: '#7fc0ff', Mammalia: '#ffb14d', Insecta: '#ffe06b', Arachnida: '#ffe06b' })[p.kind] || '#d5c6ff',
    draw(g, p, x, y, z) { const r = z > 10 ? 10 : 4; WPKI.sign(g, WPKI.of(p), x, y, r, this.color(p)); return { r, show: z > 10.5 }; } },
  { id: 'radio', group: 'Radio i nasłuch', name: 'Stacje radiowe', every: 7200, credit: `Radio: ${link('https://www.radio-browser.info', 'Radio Browser')}`,
    color: p => '#ff9fc2',
    draw(g, p, x, y, z) { g.translate(x, y); const k = z > 8 ? 1 : .6; g.scale(k, k); WPKI.draw(g, 'tower', this.color(p)); return { r: 11, show: z > 7 }; } },
  { id: 'cam', group: 'Kamery na żywo', name: 'Kamery na żywo', every: 3600, stamp: '', credit: `Kamery: © ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')} · Webcams provided by ${link('https://www.windy.com/', 'windy.com')} - ${link('https://www.windy.com/webcams/add', 'add new webcam')}`,
    color: p => ({ road: '#ffcf5c', sea: '#7fd3e6', hill: '#c9e2a0' })[p.kind] || '#f3efe6',
    draw(g, p, x, y, z) { const r = z > 9 ? 10 : 4; WPKI.sign(g, 'cam', x, y, r, this.color(p)); return { r, show: z > 11 }; } },
  { id: 'sdr', group: 'Radio i nasłuch', name: 'Nasłuch', every: 3600, stamp: '', credit: `Nasłuch: ${link('https://www.receiverbook.de', 'Receiverbook')} i właściciele odbiorników`,
    color: p => p.bands.air ? '#9fe3ff' : p.bands.sea ? '#7fe0c3' : '#ffe9a8',
    draw(g, p, x, y, z) { const r = z > 5 ? 10 : 4; WPKI.sign(g, 'ear', x, y, r, this.color(p)); return { r, show: z > 7 }; } },
  { id: 'gps', group: 'Ciekawostki', name: 'Zakłócenia GPS', every: 600, whole: true, area: true, credit: `GPS: ${link('https://starport.im', 'Starport')}, contains information from ${link('https://adsb.lol', 'adsb.lol')} (${link('https://opendatacommons.org/licenses/odbl/1-0/', 'ODbL')})`,
    draw(g, p, x, y, z, yes, project) { const s = p.size / 2, c = LEVEL[p.lvl]; g.beginPath(); for (const [a, b] of [[-s, -s], [s, -s], [s, s], [-s, s]]) { const q = project({ lat: p.lat + a, lon: p.lon + b }); g.lineTo(q.x, q.y); } g.closePath(); g.fillStyle = c; g.globalAlpha = p.lvl ? .22 : .07; g.fill(); g.globalAlpha = .7; g.strokeStyle = c; g.lineWidth = 1; g.stroke(); return { r: 4, show: z > 3 }; } },
  { id: 'fire', group: 'Ciekawostki', name: 'Pożary z satelity', every: 600, stamp: 'Widziane ', credit: `Pożary: Source: ${link('https://kanari.io', 'kanari.io')} (CC BY 4.0)`,
    color: p => '#ff7a4d',
    draw(g, p, x, y, z) { const r = Math.min(12, 5 + Math.sqrt(p.val) / 3); g.translate(x, y); g.scale(r / 11, r / 11); WPKI.draw(g, 'flame', this.color(p)); return { r, show: z > 7 }; } },
  { id: 'rocket', group: 'Kosmos', name: 'Starty rakiet', every: 900, whole: true, stamp: '', credit: `Rakiety: ${link('https://thespacedevs.com', 'The Space Devs')}`,
    color: p => '#ff8a5c',
    draw(g, p, x, y, z) { g.translate(x, y); g.scale(1.1, 1.1); WPKI.draw(g, 'rocket', this.color(p)); return { r: 12, show: z > 3 }; } },
);
}
