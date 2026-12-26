/* Dodatkowe warstwy punktowe. Każda: id, group (część panelu), name, every (co ile sekund odświeżać), credit (źródło).
   whole = pobierz całość naraz, close = pytaj dopiero, gdy widać mniej niż tyle km od środka, home = licz dla miejsca domowego,
   area = znak większy niż punkt, stamp = słowo przed czasem na karcie.
   draw(g, p, x, y, z, picked, project) rysuje znak i zwraca { r, label, show }; bez draw jest kółko w kolorze oceny. */
window.WPKL ??= [];
{
const EDGE = '#111a18', INK = '#16201d', link = (url, name) => `<a href="${url}">${name}</a>`;
const LEVEL = ['#8fd694', '#c9dd7a', '#ffcf5c', '#ff9a4d', '#ff6b5e', '#e07be0'];
function disc(g, x, y, r, color) { g.fillStyle = color; g.strokeStyle = EDGE; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); g.fill(); }
function plate(g, x, y, r, color, letter) {     // kwadrat z literą, jak znak informacyjny
  g.fillStyle = color; g.strokeStyle = EDGE; g.lineWidth = 1.5; g.beginPath(); g.roundRect(x - r, y - r, 2 * r, 2 * r, 3); g.stroke(); g.fill();
  if (letter && r > 5) { g.fillStyle = INK; g.font = `600 ${Math.round(r * 1.7)}px Barlow,sans-serif`; g.textAlign = 'center'; g.fillText(letter, x, y + r * .6); }
}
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
    draw(g, p, x, y, z) { plate(g, x, y, z > 5 ? 7 : 4, LEVEL[p.lvl]); return { r: 8, show: z > 5.5 }; } },
  { id: 'wave', group: 'Pogoda', name: 'Fale na Bałtyku', every: 1800, whole: true, stamp: 'Stan ', credit: OPEN,
    draw(g, p, x, y) { g.lineCap = 'round'; for (const [w, c] of [[5, EDGE], [2.4, p.lvl ? LEVEL[p.lvl] : '#7fd3e6']]) { g.lineWidth = w; g.strokeStyle = c; g.beginPath(); for (const d of [-4, 4]) { g.moveTo(x - 11, y + d); g.quadraticCurveTo(x - 5.5, y + d - 6, x, y + d); g.quadraticCurveTo(x + 5.5, y + d + 6, x + 11, y + d); } g.stroke(); } return { r: 12, show: true }; } },
  { id: 'pollen', group: 'Pogoda', name: 'Pyłki', every: 3600, whole: true, stamp: 'Stan ', credit: OPEN,
    draw(g, p, x, y) { for (let i = 0; i < 5; i++) disc(g, x + 5 * Math.cos(i * 1.257), y + 5 * Math.sin(i * 1.257), 3.6, LEVEL[p.lvl]); disc(g, x, y, 3, '#fff3c4'); return { r: 9, show: true }; } },
  { id: 'sensor', group: 'Okolica', name: 'Czujniki mieszkańców', every: 300, credit: `Czujniki: ${link('https://sensor.community', 'Sensor.Community')} (DbCL)`,
    draw(g, p, x, y, z) { disc(g, x, y, z > 9 ? 6 : 3.5, p.dust ? LEVEL[p.lvl] : '#a9b8b2'); return { r: 6, show: z > 10 || p.lvl > 2 }; } },
  { id: 'wiki', group: 'Okolica', name: 'Wikipedia', every: 3600, close: 45, stamp: '', credit: `Miejsca: ${link('https://pl.wikipedia.org', 'Wikipedia')} (CC BY-SA)`,
    draw(g, p, x, y, z) { plate(g, x, y, z > 12 ? 8 : 4, '#f3efe6', 'W'); return { r: 9, show: z > 12.5 }; } },
  { id: 'ev', group: 'Okolica', name: 'Ładowarki', every: 3600, credit: `Ładowarki: ${link('https://openchargemap.org', 'Open Charge Map')} (CC BY 4.0) przez ${link('https://pumperly.com', 'Pumperly')}`,
    draw(g, p, x, y, z) { const r = z > 10 ? 9 : 4; disc(g, x, y, r, p.val >= 100 ? '#c08bff' : p.val >= 40 ? '#7fc0ff' : '#8fd694'); if (r > 5) { g.fillStyle = INK; g.beginPath(); g.moveTo(x + 2, y - 6); g.lineTo(x - 4, y + 1); g.lineTo(x - .5, y + 1); g.lineTo(x - 2, y + 6); g.lineTo(x + 4, y - 1); g.lineTo(x + .5, y - 1); g.closePath(); g.fill(); } return { r, show: z > 11 }; } },
  { id: 'fuel', group: 'Okolica', name: 'Stacje paliw', every: 3600, credit: `Stacje paliw: © ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}`,
    draw(g, p, x, y, z) { plate(g, x, y, z > 10 ? 8 : 3.5, '#ffb14d', 'P'); return { r: 8, show: z > 11 }; } },
  { id: 'ski', group: 'Okolica', name: 'Narty', every: 1800, stamp: 'Raport ', credit: `Narty: ${link('https://liftradar.eu', 'LiftRadar (liftradar.eu)')}, CC BY 4.0`,
    draw(g, p, x, y, z) { const r = z > 7 ? 9 : 5; g.fillStyle = p.go ? '#9fe3ff' : '#7d8a85'; g.strokeStyle = EDGE; g.lineWidth = 1.5; g.lineJoin = 'round'; g.beginPath(); g.moveTo(x - r, y + r * .7); g.lineTo(x - r * .2, y - r); g.lineTo(x + r * .3, y - r * .1); g.lineTo(x + r * .6, y - r * .5); g.lineTo(x + r * 1.2, y + r * .7); g.closePath(); g.stroke(); g.fill(); return { r, show: z > 7.5 }; } },
  { id: 'wild', group: 'Okolica', name: 'Zwierzęta i rośliny', every: 1800, close: 90, stamp: 'Zauważono ', credit: `Przyroda: ${link('https://www.inaturalist.org', 'iNaturalist')}`,
    draw(g, p, x, y, z) { disc(g, x, y, z > 10 ? 6 : 4, { Plantae: '#7ccf6a', Fungi: '#d9a27a', Protozoa: '#d9a27a', Aves: '#7fc0ff', Mammalia: '#ffb14d', Insecta: '#ffe06b', Arachnida: '#ffe06b' }[p.kind] || '#d5c6ff'); return { r: 6, show: z > 10.5 }; } },
  { id: 'radio', group: 'Okolica', name: 'Radio', every: 7200, credit: `Radio: ${link('https://www.radio-browser.info', 'Radio Browser')}`,
    draw(g, p, x, y, z) { disc(g, x, y, 3, '#ff9fc2'); g.strokeStyle = '#ff9fc2'; g.lineWidth = 2; for (const r of [7, 11]) for (const a of [-.7, 2.44]) { g.beginPath(); g.arc(x, y, r, a, a + 1.4); g.stroke(); } return { r: 11, show: z > 7 }; } },
  { id: 'iss', group: 'Ciekawostki', name: 'Stacja kosmiczna', every: 1800, home: true, stamp: '', credit: `Przeloty ISS: ${link('https://starport.im', 'Starport')}`,
    draw(g, p, x, y) { g.fillStyle = '#ffe9a8'; g.strokeStyle = EDGE; g.lineWidth = 1.5; y -= 22; for (const [a, b, w, h] of [[-13, -5, 8, 10], [5, -5, 8, 10], [-3.5, -3.5, 7, 7]]) { g.strokeRect(x + a, y + b, w, h); g.fillRect(x + a, y + b, w, h); } g.fillRect(x - 6, y - 1, 12, 2); return { r: 16, show: true }; } },
  { id: 'gps', group: 'Ciekawostki', name: 'Zakłócenia GPS', every: 600, whole: true, area: true, credit: `GPS: ${link('https://starport.im', 'Starport')}, contains information from ${link('https://adsb.lol', 'adsb.lol')} (${link('https://opendatacommons.org/licenses/odbl/1-0/', 'ODbL')})`,
    draw(g, p, x, y, z, yes, project) { const s = p.size / 2, c = LEVEL[p.lvl]; g.beginPath(); for (const [a, b] of [[-s, -s], [s, -s], [s, s], [-s, s]]) { const q = project({ lat: p.lat + a, lon: p.lon + b }); g.lineTo(q.x, q.y); } g.closePath(); g.fillStyle = c; g.globalAlpha = p.lvl ? .22 : .07; g.fill(); g.globalAlpha = .7; g.strokeStyle = c; g.lineWidth = 1; g.stroke(); return { r: 4, show: z > 3 }; } },
  { id: 'fire', group: 'Ciekawostki', name: 'Pożary z satelity', every: 600, stamp: 'Widziane ', credit: `Pożary: Source: ${link('https://kanari.io', 'kanari.io')} (CC BY 4.0)`,
    draw(g, p, x, y, z) { const r = Math.min(10, 4 + Math.sqrt(p.val) / 3); g.fillStyle = '#ff7a4d'; g.strokeStyle = EDGE; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y - r * 1.4); g.quadraticCurveTo(x + r * 1.3, y, x, y + r); g.quadraticCurveTo(x - r * 1.3, y, x, y - r * 1.4); g.stroke(); g.fill(); return { r, show: z > 7 }; } },
  { id: 'rocket', group: 'Ciekawostki', name: 'Starty rakiet', every: 900, whole: true, stamp: '', credit: `Rakiety: ${link('https://thespacedevs.com', 'The Space Devs')}`,
    draw(g, p, x, y, z) { g.fillStyle = '#f3efe6'; g.strokeStyle = EDGE; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y - 12); g.quadraticCurveTo(x + 6, y - 5, x + 4, y + 6); g.lineTo(x - 4, y + 6); g.quadraticCurveTo(x - 6, y - 5, x, y - 12); g.stroke(); g.fill(); g.fillStyle = '#ff8a5c'; g.beginPath(); g.moveTo(x - 3, y + 7); g.lineTo(x + 3, y + 7); g.lineTo(x, y + 13); g.fill(); return { r: 11, show: z > 3 }; } },
);
}
