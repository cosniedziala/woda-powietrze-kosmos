/* Ikony: każdy rodzaj samolotu, statku, pojazdu i punktu ma własny kształt.
   Ikona to do czterech warstw: a = kształt w kolorze obiektu, d = ciemne szczegóły, l = jasne szczegóły, s = ciemna kreska.
   Pojazdy są widziane z góry, dziób w górę (0,-12), więc można je obracać zgodnie z kursem. */
(root => {
const EDGE = '#111a18', INK = '#16201d', PALE = '#f7f3ea';
const n = x => Math.round(x * 100) / 100;
const poly = p => 'M' + p.map(([x, y]) => n(x) + ' ' + n(y)).join('L') + 'Z';
const pts = s => s.trim().split(/\s+/).map(q => q.split(',').map(Number));
const flip = p => p.map(([x, y]) => [-x, y]).reverse();
const sym = s => { const p = pts(s); return poly([...p, ...flip(p)]); };             // prawa połowa, lewa przez odbicie
const two = s => { const p = pts(s); return poly(p) + poly(flip(p)); };             // para: prawe i lewe skrzydło
const box = (x, y, w, h) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;
const pair = (x, y, w, h) => box(x, y, w, h) + box(-x - w, y, w, h);
const dot = (x, y, r) => `M${n(x - r)} ${n(y)}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;
const bar = (x1, y1, x2, y2, w) => { const k = w / 2 / Math.hypot(x2 - x1, y2 - y1), a = (y1 - y2) * k, b = (x2 - x1) * k; return poly([[x1 - a, y1 - b], [x2 - a, y2 - b], [x2 + a, y2 + b], [x1 + a, y1 + b]]); };
const round = (x, y, w, h, r) => `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${n(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${n(2 * r - w)}a${r} ${r} 0 0 1 ${-r} ${-r}v${n(2 * r - h)}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
const cross = (x, y, r, w) => box(x - w / 2, y - r, w, 2 * r) + box(x - r, y - w / 2, 2 * r, w);
const FAT = 'M0-11.500C2.200-9.500 4-6.500 4-3L4 10Q4 11 3 11L-3 11Q-4 11-4 10L-4-3C-4-6.500-2.200-9.500 0-11.500Z';
const SMALL = 'M0-9C2.200-7 3.600-4 3.600-1L3.200 8Q3.200 9 2.200 9L-2.200 9Q-3.200 9-3.200 8L-3.600-1C-3.600-4-2.200-7 0-9Z';

const ICONS = {
  /* ---- w powietrzu ---- */
  jet: ['Samolot pasażerski wąskokadłubowy', { a: sym('0,-11.500 1.300,-9.800 1.700,-7 1.700,6 .8,11 0,11.300') + two('1.300,-3.500 11,4 11,5.800 1.300,2.600') + two('.8,7.300 4.300,9.900 4.300,11.300 .6,10.400') + pair(3.900, -2.600, 1.700, 3.500) }],
  wide: ['Samolot szerokokadłubowy', { a: sym('0,-12.500 1.700,-10.600 2.400,-7.500 2.400,5.500 1,12 0,12.300') + two('1.800,-4.500 12.500,4.300 12.500,6 1.800,3') + two('1,7.600 5.200,10.700 5.200,12.200 .8,11.300') + pair(4.500, -3.600, 2.500, 4.500), d: box(-.4, -7, .8, 13) }],
  quad: ['Samolot czterosilnikowy', { a: sym('0,-12.500 1.900,-10.600 2.600,-7.500 2.600,5.500 1.100,12 0,12.300') + two('1.800,-5 12.500,4.300 12.500,6 1.800,3.200') + two('1,7.600 5.200,10.700 5.200,12.200 .8,11.300') + pair(3.900, -4.600, 2, 4) + pair(8, -1.300, 2, 4), d: box(-1.300, -9.500, 2.600, 1.200) }],
  biz: ['Odrzutowiec biznesowy lub regionalny', { a: sym('0,-11.500 1,-9.500 1.400,-6.500 1.400,7 .7,11 0,11.300') + two('1,-.5 8.800,4.500 8.800,6 1,4') + pair(1.900, 4.600, 1.900, 4) + two('0,9.300 4.500,10.700 4.500,12 0,11.600') }],
  prop: ['Samolot turbośmigłowy', { a: sym('0,-10.500 1.400,-8.500 1.700,-6 1.700,5 .8,10.500 0,10.800') + two('1.300,-3.300 11.500,-2.200 11.500,-.3 1.300,.6') + two('.8,7.800 4.600,8.600 4.600,10.200 .6,10.200') + pair(3.700, -5.800, 1.800, 5) + pair(2.200, -7, 4.800, 1.100) }],
  freight: ['Transportowiec turbośmigłowy', { a: sym('0,-11 1.800,-9 2.500,-6 2.500,4 1,11 0,11.300') + two('1.800,-3.600 12.500,-2.400 12.500,-.2 1.800,.8') + two('.9,7.800 5.400,8.800 5.400,10.600 .8,10.600') + pair(3.900, -5.600, 1.500, 4) + pair(8, -5.200, 1.500, 4) + pair(2.900, -6.600, 3.500, 1) + pair(7, -6.200, 3.500, 1), d: box(-1.200, -8.300, 2.400, 1.100) }],
  light: ['Mały samolot', { a: sym('0,-8.500 1.200,-7.500 1.600,-4 1.100,3 .6,8.500 0,8.700') + two('0,-5.200 9.800,-4.800 9.800,-2.300 0,-1.700') + two('.4,6 3.700,6.400 3.700,8.300 .4,8.500') + pair(0, -10, 3.600, 1.100), d: box(-1, -6.700, 2, 1.100) }],
  glider: ['Szybowiec', { a: sym('0,-8 .9,-6.500 1.100,-3.500 .5,2 .4,9.500 0,9.700') + two('0,-3.900 13,-2.700 13,-1.500 0,-1.500') + two('0,7.700 3.400,8 3.400,9.300 0,9.500') }],
  heli: ['Śmigłowiec', { a: 'M0-7C2.700-7 3.400-4.500 3.400-2 3.400 1 2.200 2.600 1 3.300L.7 10-.7 10-1 3.300C-2.200 2.600-3.400 1-3.400-2-3.400-4.500-2.700-7 0-7Z' + bar(-9, -10.500, 9, 7.500, 1.900) + bar(9, -10.500, -9, 7.500, 1.900) + bar(-3, 9.500, 3, 9.500, 1.400), d: 'M-2-4.800Q0-6.600 2-4.800L1.700-3.300-1.700-3.300Z' + dot(0, -1.500, .8) }],
  fighter: ['Samolot bojowy', { a: sym('0,-12.500 .9,-9 1.500,-5 2,-3 9,4.500 9,6.500 2.600,6 2.600,7.500 5.300,10 5.300,11.500 1.300,10.800 0,11.500'), d: 'M0-8.500L.8-6 0-3.800-.8-6Z' }],
  balloon: ['Balon', { a: 'M0-11C5.500-11 8-7.300 8-3.800 8 0 4.500 3 2.300 6L-2.300 6C-4.500 3-8 0-8-3.800-8-7.300-5.500-11 0-11Z' + box(-2, 7.500, 4, 3.500), d: 'M-2.200-10.600Q-4.800-3.500-1.700 6L-.6 6Q-2.200-3.500-.9-10.900ZM2.200-10.600Q4.800-3.500 1.700 6L.6 6Q2.200-3.500.9-10.900Z' }],
  drone: ['Dron', { a: round(-3, -3, 6, 6, 1.500) + bar(-7, -7, 7, 7, 1.700) + bar(7, -7, -7, 7, 1.700) + dot(-7, -7, 3.400) + dot(7, -7, 3.400) + dot(-7, 7, 3.400) + dot(7, 7, 3.400), d: dot(-7, -7, 1.200) + dot(7, -7, 1.200) + dot(-7, 7, 1.200) + dot(7, 7, 1.200) }],
  chute: ['Spadochron', { a: 'M-10-2C-10-8-5-11 0-11S10-8 10-2Q7.500-4 5-2 2.500-4 0-2-2.500-4-5-2-7.500-4-10-2Z' + bar(-9, -2, -.5, 8, .9) + bar(9, -2, .5, 8, .9) + dot(0, 8.500, 2.200) }],

  /* ---- na wodzie ---- */
  cargo: ['Statek towarowy', { a: FAT, d: pair(.3, -6.500, 2.700, 3.300) + pair(.3, -2.600, 2.700, 3.300) + pair(.3, 1.300, 2.700, 3.300), l: box(-3, 6, 6, 2.600) }],
  tanker: ['Tankowiec', { a: FAT, d: dot(0, -5.300, 2.100) + dot(0, -.5, 2.400) + dot(0, 4, 1.700), l: box(-3, 7, 6, 2.600) }],
  cruise: ['Statek pasażerski lub prom', { a: FAT, l: 'M0-7.500C1.600-6.300 2.700-4.500 2.700-2.500L2.700 9-2.700 9-2.700-2.500C-2.700-4.500-1.600-6.300 0-7.500Z', d: box(-1.700, -3, 3.400, 1.200) + box(-1.700, -.6, 3.400, 1.200) + box(-1.700, 1.800, 3.400, 1.200) + dot(0, 6, 1.500) }],
  fastcat: ['Szybki prom lub wodolot', { a: two('3.600,-11 5.200,-7 5.200,9.500 2.300,9.500 2.300,-7') + sym('0,-5.500 3,-5.500 3,8 0,8'), l: sym('0,-3.500 2.200,-3.500 2.600,-1 0,-1'), d: box(-1.800, .8, 3.600, 1.200) + box(-1.800, 3.300, 3.600, 1.200) }],
  fish: ['Kuter rybacki', { a: SMALL, l: box(-2, -4, 4, 3.200), d: bar(0, .5, 0, 7.500, 1) + bar(0, 1.500, -6, 6.500, 1.100) + bar(0, 1.500, 6, 6.500, 1.100) }],
  sail: ['Żaglówka', { a: 'M0-11C2-7.500 2.900-3.500 2.900 0 2.900 4 2.300 7.500 1.500 9.500L-1.500 9.500C-2.300 7.500-2.900 4-2.900 0-2.900-3.500-2-7.500 0-11Z', l: 'M0-3.500C5-1 7 3.500 6.800 8 4.600 5.500 2.200 4.500 0 4.500ZM0-10C3-8.500 4.500-6 5-3.500 3.300-4.300 1.500-4.500 0-4.500Z', d: dot(0, -4, .9) }],
  yacht: ['Jacht motorowy', { a: 'M0-10.500C2.200-7.500 3.200-3.500 3.200 0L2.900 9-2.900 9-3.200 0C-3.200-3.500-2.200-7.500 0-10.500Z', l: 'M0-4C1.300-3.500 2-2 2 0L2 5-2 5-2 0C-2-2-1.300-3.500 0-4Z', d: 'M-1.700-1Q0-3 1.700-1L1.500.8-1.500.8Z' }],
  tug: ['Holownik', { a: 'M0-8.500C3-8 4.700-5.500 4.700-2L4.700 5C4.700 7.500 3 8.700 0 8.700S-4.700 7.500-4.700 5L-4.700-2C-4.700-5.500-3-8 0-8.500Z', l: round(-2.500, -5, 5, 4.600, 1), d: dot(0, 3.400, 1.900) + box(-.5, 4, 1, 4.500) }],
  pilot: ['Pilotówka', { a: SMALL, l: box(-2.300, -3.500, 2.300, 5), d: box(0, -3.500, 2.300, 5) + box(-2, 4.500, 4, 1) }],
  rescue: ['Statek ratowniczy', { a: SMALL, l: cross(0, .8, 3.200, 2) }],
  medic: ['Statek medyczny', { a: FAT, l: round(-3, -3.500, 6, 7.500, 1), d: cross(0, .2, 2.500, 1.500) }],
  navy: ['Okręt wojskowy', { a: 'M0-12.500C1.700-9 2.900-5 2.900-1L2.500 11.500-2.500 11.500-2.900-1C-2.900-5-1.700-9 0-12.500Z', d: dot(0, -4.500, 1.500) + box(-.45, -9, .9, 4.500) + dot(0, 8, 1.800), l: sym('0,-1.500 1.700,-.5 1.700,4.500 0,5') }],
  patrol: ['Łódź patrolowa', { a: SMALL, l: box(-2, -3.500, 4, 3), d: poly(pts('-3.300,3 3.300,.5 3.300,2.700 -3.300,5.200')) + dot(0, -5.500, .8) }],
  dredger: ['Pogłębiarka', { a: 'M-3-10.500L3-10.500 4.300-8.500 4.300 10-4.300 10-4.300-8.500Z', d: round(-2.600, -4, 5.200, 8.500, 1) + bar(0, -4, 0, -12.500, 1.200), l: box(-3, 6.300, 6, 2.300) }],
  diver: ['Statek nurkowy', { a: SMALL, l: box(-2.500, -3.500, 5, 4.600), d: poly(pts('-2.500,-3.500 -1,-3.500 2.500,-.4 2.500,1.100 1,1.100 -2.500,-2')) + dot(0, 5, 1.300) }],
  work: ['Statek roboczy', { a: 'M-2.500-9.500L2.500-9.500 4-7 4 9.500-4 9.500-4-7Z', l: box(-2.600, 4.500, 5.200, 3), d: dot(0, 1, 1.700) + bar(0, 1, 3.500, -7.500, 1.200) }],
  ship: ['Statek, rodzaj nieznany', { a: 'M0-10C2.500-7 3.800-4 3.800 0L3.800 8.500-3.800 8.500-3.800 0C-3.800-4-2.500-7 0-10Z', l: box(-2, 3, 4, 2.500) }],

  /* ---- na ziemi, z góry ---- */
  tram: ['Tramwaj', { a: 'M-1.700-12L1.700-12 2.900-10 2.900-3.700-2.900-3.700-2.900-10Z' + box(-2.900, -3, 5.800, 6) + 'M-2.900 3.700L2.900 3.700 2.900 10 1.700 12-1.700 12-2.900 10Z' + box(-1.300, -4, 2.600, 8), d: 'M-1.500-10.800L1.500-10.800 2-9-2-9Z' + bar(-1.900, -1.300, 1.900, 1.300, .8) + bar(1.900, -1.300, -1.900, 1.300, .8) }],
  bus: ['Autobus', { a: round(-3.500, -9.500, 7, 19, 1.500) + pair(3.500, -8.500, 1.200, 2), d: 'M-2.500-8.300L2.500-8.300 2.700-6-2.700-6Z' + box(-1.500, -2.500, 3, 2.200) + box(-1.500, 3, 3, 2.200) }],
  coach: ['Autokar', { a: round(-3.500, -11, 7, 22, 2) + pair(3.500, -10, 1.400, 2.400), d: 'M-2.500-9.500Q0-10.400 2.500-9.500L2.700-6.800-2.700-6.800Z' + box(-2.500, 7.500, 5, 1.300), l: box(-1.600, -4, 3.200, 9) }],
  fast: ['Pociąg dalekobieżny', { a: 'M0-13C2.200-11 3.200-8 3.200-4.500L3.200 4.300-3.200 4.300-3.200-4.500C-3.200-8-2.200-11 0-13Z' + box(-3.200, 5.200, 6.400, 7) + box(-1.500, 4, 3, 1.500), d: 'M0-10.300C1.200-9.300 1.900-8 2-6.600L-2-6.600C-1.900-8-1.200-9.300 0-10.300Z', l: box(-.6, -4.300, 1.200, 7.300) + box(-.6, 6.500, 1.200, 4.500) }],
  local: ['Pociąg regionalny', { a: round(-3.400, -11.500, 6.800, 11, 1.800) + round(-3.400, .5, 6.800, 11, 1.800) + box(-1.500, -1, 3, 2), d: box(-2.200, -10, 4.400, 1.900) + box(-2.200, 8.100, 4.400, 1.900) + box(-1.700, -5.600, 3.400, 2.200) + box(-1.700, 3.400, 3.400, 2.200) }],
  /* z przodu, obok numeru linii */
  tramF: ['Tramwaj', { a: round(-4.500, -5, 9, 12, 2.500) + bar(-3, -9, 3, -9, 1.500) + bar(0, -9, -2, -5, 1.300) + bar(-4, 9.500, 4, 9.500, 1.500), l: round(-2.900, -3, 5.800, 4.500, 1) + dot(-2.300, 4.400, 1) + dot(2.300, 4.400, 1) }],
  busF: ['Autobus', { a: round(-5.500, -8, 11, 15, 2) + pair(5.900, -4, 1.700, 4) + pair(2.300, 6.500, 2.500, 3), l: box(-3.900, -5.300, 7.800, 6) + dot(-3.200, 4, 1.100) + dot(3.200, 4, 1.100) }],

  /* ---- punkty: znaki do kółka ---- */
  thermo: ['Temperatura', { a: 'M-2.500-8.500A2.500 2.500 0 0 1 2.500-8.500L2.500 1.500A5 5 0 1 1-2.500 1.500Z', d: dot(0, 5.500, 2.500) + box(-.8, -5, 1.600, 9) }],
  alert: ['Ostrzeżenie', { a: 'M0-10.500L11 9-11 9Z', d: 'M-1.300-4.500L1.300-4.500.9 3-.9 3Z' + dot(0, 5.600, 1.400) }],
  rain: ['Deszcz', { a: 'M-6 3A4.500 4.500 0 0 1-6.500-5.500 6 6 0 0 1 4.500-7 5 5 0 0 1 6 3Z' + bar(-4.500, 5, -6, 9, 1.700) + bar(.5, 5, -1, 9, 1.700) + bar(5.500, 5, 4, 9, 1.700) }],
  wind: ['Wiatr', { s: 'M-10-3.500H4A3.200 3.200 0 1 0 1-7.500M-10 1H8A3.200 3.200 0 1 1 5 5M-10 5.500H-1A2.400 2.400 0 1 1-3 8.500' }],
  sock: ['Pogoda na lotnisku', { a: 'M-5-9L9-6 9-1 -5 2Z' + box(-7.500, -10.500, 1.800, 21), l: 'M-1.500-8.200L2-7.500 2 .5-1.500 1.200ZM5.500-6.700L9-6 9-1 5.500-.3Z' }],
  wave: ['Fale', { s: 'M-10-3.500Q-7.500-7.500-5-3.500T0-3.500 5-3.500 10-3.500M-10 3.500Q-7.500-.5-5 3.500T0 3.500 5 3.500 10 3.500' }],
  flower: ['Pyłki', { a: [0, 1, 2, 3, 4].map(i => dot(5.200 * Math.sin(i * 1.257), -5.200 * Math.cos(i * 1.257), 3.700)).join(''), l: dot(0, 0, 3) }],
  bike: ['Rower', { s: 'M-10 3.500A4 4 0 1 0-2 3.500 4 4 0 1 0-10 3.500M2 3.500A4 4 0 1 0 10 3.500 4 4 0 1 0 2 3.500M-6 3.500L-3-3.500H4L6 3.500M4-3.500L-.5 3.500H-6M-3-3.500L-.5 3.500M-4.800-5.500H-1.500M4-3.500L3.300-6.500H6.500' }],
  gauge: ['Rzeka', { s: 'M-10 3Q-7.500 0-5 3T0 3 5 3 10 3M-10 8Q-7.500 5-5 8T0 8 5 8 10 8M0-10V-1M0-9.500H4M0-6H4M0-2.500H4' }],
  smog: ['Powietrze', { a: 'M-6 1.500A4.500 4.500 0 0 1-6.500-7 6 6 0 0 1 4.500-8.500 5 5 0 0 1 6 1.500Z' + bar(-8, 5, 6, 5, 1.900) + bar(-5, 9, 9, 9, 1.900) }],
  house: ['Czujnik mieszkańców', { a: 'M0-9.500L10-.5 7.500-.5 7.500 8.500-7.500 8.500-7.500-.5-10-.5Z', l: dot(0, 2.500, 1.700) + 'M-4.600 2.500A4.600 4.600 0 0 1 4.600 2.500L3.200 2.500A3.200 3.200 0 0 0-3.200 2.500Z' }],
  book: ['Miejsce z Wikipedii', { a: 'M-9.500-7L-7.300-7-4.300 3 -1-7 1-7 4.300 3 7.300-7 9.500-7 5.200 7.500 3.500 7.500 0-2.500-3.500 7.500-5.200 7.500Z' }],
  bolt: ['Ładowarka', { a: 'M2.500-10L-6 1.500-.8 1.500-2.500 10 6-1.500.8-1.500Z' }],
  pump: ['Stacja paliw', { a: round(-8, -9, 10, 18, 1.500) + bar(2, -2, 5.500, -2, 1.700) + bar(5.500, -2.800, 5.500, 5, 1.700) + bar(4.700, 5, 9, 5, 1.700) + bar(8.800, 5.800, 8.800, -4, 1.700) + bar(9.200, -3.500, 5, -8, 1.900), l: box(-6, -7, 6, 5) }],
  ski: ['Narty', { a: dot(3.500, -8, 2.300) + bar(1.500, -5, -2.500, 0, 3.200) + bar(-2.500, 0, 2, 3, 2.400) + bar(2, 2.500, -.5, 6.500, 2.200) + bar(1.500, -4.500, 6.500, -1, 1.700) + bar(-10, 3.500, 8, 10, 1.700) + bar(6.500, -2, 9, 5, 1) }],
  tower: ['Stacja radiowa', { a: 'M-1.200-3L1.200-3 5 10 2.800 10 0 .5-2.800 10-5 10Z' + dot(0, -5, 2.200), s: 'M-4.500-9A6 6 0 0 0-4.500-1M4.500-9A6 6 0 0 1 4.500-1M-8-11.500A10.500 10.500 0 0 0-8 1.500M8-11.500A10.500 10.500 0 0 1 8 1.500' }],
  cam: ['Kamera na żywo', { a: round(-10, -6, 13, 12, 2.500) + 'M4.500-2L10-5.500 10 5.500 4.500 2Z', l: dot(-3.500, 0, 2.600) }],
  ear: ['Nasłuch radiowy', { s: 'M-8.500 3V0A8.500 8.500 0 0 1 8.500 0V3', a: round(-10.500, 1, 5, 8.500, 1.800) + round(5.500, 1, 5, 8.500, 1.800) }],
  town: ['Miejscowość', { a: 'M-10 9L-10-2-5-6.500 0-2 0 9Z' + box(1.500, -10, 8.500, 19), l: box(-6.500, 0, 3, 3) + box(-6.500, 5, 3, 4) + box(3.500, -7.500, 1.800, 2.200) + box(6.500, -7.500, 1.800, 2.200) + box(3.500, -3, 1.800, 2.200) + box(6.500, -3, 1.800, 2.200) + box(3.500, 1.500, 1.800, 2.200) + box(6.500, 1.500, 1.800, 2.200) }],
  port: ['Lotnisko', { a: 'M-6.500-7L6.500-7 4.500-1-4.500-1Z' + box(-5, -9.500, 10, 1.600) + box(-.7, -12, 1.400, 3) + 'M-2.500 0L2.500 0 3.500 10-3.500 10Z', l: 'M-4.300-5.600L-.8-5.600-.8-2.400-3.300-2.400ZM4.300-5.600L.8-5.600.8-2.400 3.300-2.400Z' }],
  leaf: ['Roślina', { a: 'M9-9C-2-9.500-8-5-7.500 4L-9.500 8.500-7.500 9.500-5.500 5.500C4 6.500 9.500 1 9-9Z', l: bar(-6, 5.500, 4.500, -5, 1.200) }],
  shroom: ['Grzyb', { a: 'M-10 1C-10-6-5-9.500 0-9.500S10-6 10 1ZM-3 2L3 2 4 9.500-4 9.500Z', l: dot(-4.500, -3, 1.500) + dot(1, -5.500, 1.500) + dot(5.500, -2.200, 1.300) }],
  bird: ['Ptak', { a: 'M-10 4L-3 1C-3-5 0-8 4-8 6-8 7-7 7.500-5.500L11-4.500 7.500-3C7.500 3 4 6.500-1 6.500-4 6.500-7 5.500-10 4Z' + bar(0, 6, 0, 10, 1.300) + bar(3, 5.500, 3, 10, 1.300), l: dot(4.700, -5.300, 1) }],
  paw: ['Ssak', { a: 'M0-1C3-1 6 3.500 6 6.200 6 9 3 9 0 8-3 9-6 9-6 6.200-6 3.500-3-1 0-1Z' + dot(-7.500, -1.500, 2.200) + dot(7.500, -1.500, 2.200) + dot(-3, -6, 2.400) + dot(3, -6, 2.400) }],
  bug: ['Owad lub pająk', { a: 'M0-5C3.500-5 4.500-2 4.500 1.500 4.500 6 2.500 9 0 9S-4.500 6-4.500 1.500C-4.500-2-3.500-5 0-5Z' + dot(0, -6.500, 2.500), s: 'M-4-2L-9-5M-4.500 2H-10M-4 5.500L-8.500 9M4-2L9-5M4.500 2H10M4 5.500L8.500 9M-1.500-8.500L-4-11M1.500-8.500L4-11', l: box(-.5, -3.500, 1, 11.500) }],
  beast: ['Inne zwierzę', { a: 'M-10-5L-5 0C-2-5 6-6 10 0 6 6-2 5-5 0L-10 5C-9 1.500-9-1.500-10-5Z', l: dot(5.500, -1, 1.100) }],
  sonde: ['Balon meteorologiczny', { a: 'M0-11C4-11 6-8 6-5S3.500 1.500 0 2.500C-3.500 1.500-6-2-6-5S-4-11 0-11Z' + bar(0, 2, 0, 7, .9) + box(-2.200, 6.500, 4.400, 4) }],
  quake: ['Trzęsienie ziemi', { s: 'M-11 0H-6.500L-4-7 0 8 3.500-4.500 5.500 0H11' }],
  storm: ['Burza tropikalna', { a: 'M1-10.500C-5-10-7.500-5.500-6.500-1A6.500 6.500 0 0 0 1 6C-.5 8-2.500 9.500-5 10.500 3 11 7.500 6 6.500 1A6.500 6.500 0 0 0-1-6C.5-8 2.500-9.500 5-10.500Z', l: dot(0, 0, 2.400) }],
  volcano: ['Wulkan', { a: 'M-3.500-2L3.500-2 11 9.500-11 9.500Z' + dot(-2, -5.500, 1.800) + dot(2, -8, 2.200), l: 'M-3.500-2L3.500-2 5 .5 2 3 0 .8-2.300 4-4.900.5Z' }],
  ice: ['Lód lub góra lodowa', { s: 'M0-10V10M-8.700-5L8.700 5M-8.700 5L8.700-5M-2.500-8.500L0-6 2.500-8.500M-2.500 8.500L0 6 2.500 8.500' }],
  flame: ['Pożar', { a: 'M0-11C1-6 7-4 7 2.500 7 7.500 3.500 10 0 10S-7 7.500-7 2.500C-7-.5-5.500-2.500-4-4-3.500-2-2.500-1-1.500-1-2.500-5-1.500-8.500 0-11Z', l: 'M.5 1C2 3 3.500 4 3.500 6 3.500 8 2 9 0 9S-3.500 8-3.500 6C-3.500 3.500-.5 3.500.5 1Z' }],
  spark: ['Zjawisko przyrodnicze', { a: 'M0-10L2.500-2.500 10 0 2.500 2.500 0 10-2.500 2.500-10 0-2.500-2.500Z' }],
  gps: ['Zakłócenia GPS', { s: 'M-6 0A6 6 0 1 0 6 0 6 6 0 1 0-6 0M0-10.500V-6M0 6V10.500M-10.500 0H-6M6 0H10.500M-9-9L9 9' }],
  rocket: ['Start rakiety', { a: 'M0-12C3-9 4-5.500 4-2L4 5-4 5-4-2C-4-5.500-3-9 0-12ZM4 0L7.500 5 7.500 8 4 5.500ZM-4 0L-7.500 5-7.500 8-4 5.500ZM-2.500 6.500L2.500 6.500 0 12Z', d: dot(0, -3.500, 1.700) }],

  /* ---- na orbicie ---- */
  station: ['Stacja kosmiczna', { a: box(-12, -8, 4.500, 7) + box(-12, 1, 4.500, 7) + box(7.500, -8, 4.500, 7) + box(7.500, 1, 4.500, 7) + box(-9, -.9, 18, 1.800) + round(-2.200, -6, 4.400, 12, 1.500), d: box(-12, -4.900, 4.500, .8) + box(-12, 4.100, 4.500, .8) + box(7.500, -4.900, 4.500, .8) + box(7.500, 4.100, 4.500, .8) }],
  sat: ['Satelita', { a: box(-11.500, -3, 7, 6) + box(4.500, -3, 7, 6) + box(-5, -.7, 10, 1.400) + box(-3, -4, 6, 8) + 'M-3 5.500L3 5.500 0 8.500Z', d: box(-8.400, -3, .8, 6) + box(7.600, -3, .8, 6) }],
  scope: ['Teleskop kosmiczny', { a: round(-3, -10, 6, 20, 1) + box(-10.500, -4.500, 6, 9) + box(4.500, -4.500, 6, 9) + box(-5, -.7, 10, 1.400), d: box(-2, -9, 4, 2) + box(-7.900, -4.500, .8, 9) + box(7.100, -4.500, .8, 9) }],
  stage: ['Człon rakiety', { a: round(-3.200, -10, 6.400, 15, 2) + 'M-2 5.500L2 5.500 4 10-4 10Z', d: box(-3.200, -5, 6.400, 1.300) + box(-3.200, 1, 6.400, 1.300) }],
  globe: ['Ciało niebieskie', { a: dot(0, 0, 8) }],
};

/* ---- rodzaj obiektu -> ikona ---- */
const TYPES = [['heli', /^(H\d\d|H1[2-6]\d|EC\d|EH10|NH90|A1[01368]9|AS[356]\d|S6[14]|S76|S92|R22|R44|R66|B06|B0[45]|B105|B212|B222|B4[0-3]\d|B505|BK17|MI\d|MI\d\d|KA\d|KA\d\d|H47|H53|H60|H64|UH1|LYNX|PUMA|GAZL|TIGR|ALO\d|W3$|EXPL|EN\d\d|MD52|MD60|G2CA|CDUS)/],
  ['glider', /^(GLID|AS2[0-9]|DISC|DG\d|VENT|NIMB|JANU|LS\d|ASK\d|SZD)/], ['balloon', /^(BALL|SHIP)/], ['drone', /^(DRON|Q\d|HRON|TB2)/],
  ['fighter', /^(F16|F15|F18|F18[HS]|F22|F35|F4|F5|F14|EUFI|RFAL|TOR|MG\d\d|SU[2-5]\d|SB39|MIR2|A10|A4|AJET|HAWK|L39|L159|T38|TEX2|M346|MB33|B1|B2|T50)$/],
  ['freight', /^(C130|C30J|A400|P3|AN12|AN22|IL18|DHC7|E2|C27J)/], ['quad', /^(A34|A38|B74|BLCF|A124|A225|IL76|IL9|C17$|C5M|B52|B70|K35|R135|E3(CF|TF)?$|E6$|B46|RJ[178]|DC8|CONI)/],
  ['wide', /^(A30|A31|A33|A35|A3ST|B76|B77|B78|MD11|DC10|L101|IL86)/],
  ['prop', /^(AT[47]|DH8|SF34|SB20|JS[34]|F50|F27|D328|D228|B190|B350|BE20|BE30|BE9|BE10|BE18|C295|CN35|C212|AN2[468]|AN3|AN72|L410|SW[234]|P180|SH3|E110|E120|DHC6|C160|C441|C425|PAY)/],
  ['biz', /^(C25|C5\d\d?|C55B|C56X|C6[58]|C7[05]|CL[36]|CRJ|E13|E14|E45X|E50P|E55P|E35L|E54|E545|E550|F2TH|F9\d\d|FA\d|F70|F100|F28|GL[EF5-7]|GA[4-8]C|G1[05]|G2\d\d|GALX|ASTR|H25|LJ|PRM1|HDJT|MD[89]|B71|DC9|SF50|BE40|PC24|EA50|T134|T154|B72|SBR)/],
  ['light', /^(C1\d\d|C2[01]\d|C3\d\d|C4[012]\d|C72R|C82|P28|P32|P46|PA|DA\d|DV20|DR4|SR2|S22|BE[2356]\d|BE76|M20|AA\d|RV|PC\d|PC12|TBM|AN2$|PZ|M18|T6$|ULAC|GYRO|EV97|P208|P2|WT9|C42|G115|Z\d)/]];
const SKY = { A1: 'light', A2: 'biz', A5: 'wide', A6: 'fighter', A7: 'heli', B1: 'glider', B2: 'balloon', B3: 'chute', B4: 'light', B6: 'drone' };
function plane(p) { const t = (p.type || '').toUpperCase(), c = p.cat; if (c === 'A7' || c === 'B2' || c === 'B1') return SKY[c]; return (t && TYPES.find(x => x[1].test(t)) || [])[0] || (t && c !== 'A1' && !/^B/.test(c || '') ? c === 'A5' ? 'wide' : 'jet' : SKY[c]) || 'jet'; }

const BOATS = { 30: 'fish', 31: 'tug', 32: 'tug', 33: 'dredger', 34: 'diver', 35: 'navy', 36: 'sail', 37: 'yacht', 50: 'pilot', 51: 'rescue', 52: 'tug', 53: 'work', 54: 'work', 55: 'patrol', 58: 'medic' };
function ship(p) {
  const k = p.kind; if (BOATS[k]) return BOATS[k]; if (k >= 40 && k < 50) return 'fastcat'; if (k >= 60 && k < 70) return 'cruise'; if (k >= 70 && k < 80) return 'cargo'; if (k >= 80 && k < 90) return 'tanker';
  return k > 50 && k < 60 ? 'work' : 'ship';
}
const LIFE = { Plantae: 'leaf', Fungi: 'shroom', Protozoa: 'shroom', Aves: 'bird', Mammalia: 'paw', Insecta: 'bug', Arachnida: 'bug' };
const EVENT = { wildfires: 'flame', severeStorms: 'storm', volcanoes: 'volcano', seaLakeIce: 'ice', snow: 'ice', floods: 'wave' };
const LAYER = { orbit: 'sat', stars: 'spark', air: 'jet', sea: 'cargo', city: 'tramF', rail: 'fast', rain: 'rain', temp: 'thermo', warn: 'alert', bike: 'bike', river: 'gauge', smog: 'smog', sonde: 'sonde', quake: 'quake', nature: 'storm', wind: 'wind', metar: 'sock', wave: 'wave',
  pollen: 'flower', sensor: 'house', wiki: 'book', ev: 'bolt', fuel: 'pump', ski: 'ski', wild: 'paw', radio: 'tower', cam: 'cam', sdr: 'ear', gps: 'gps', fire: 'flame', rocket: 'rocket' };
function of(p) {              // ikona dowolnego obiektu z mapy
  if (p.L === 'air') return plane(p); if (p.L === 'sea') return ship(p); if (p.L === 'city') return p.type === 'tram' ? 'tram' : 'bus'; if (p.L === 'rail') return p.kind === 'fast' || p.kind === 'coach' ? p.kind : 'local';
  if (p.L === 'wild') return LIFE[p.kind] || 'beast'; if (p.L === 'nature') return EVENT[p.kind] || 'spark'; return LAYER[p.L] || 'spark';
}

/* ---- rysowanie ---- */
const ready = new Map();
function paths(id) {
  let r = ready.get(id); if (!r) { r = {}; for (const [k, d] of Object.entries((ICONS[id] || ICONS.spark)[1])) r[k] = new Path2D(d); ready.set(id, r); } return r;
}
function draw(g, id, color, edge = EDGE, w = 2) {        // w punkcie 0,0; obrót i skalę ustawia ten, kto woła
  const p = paths(id); g.lineJoin = g.lineCap = 'round';
  if (p.a) { g.strokeStyle = edge; g.lineWidth = w; g.stroke(p.a); }
  if (p.s) { g.strokeStyle = edge; g.lineWidth = 2 + w; g.stroke(p.s); g.strokeStyle = color; g.lineWidth = 2; g.stroke(p.s); }
  if (p.a) { g.fillStyle = color; g.fill(p.a); } if (p.l) { g.fillStyle = PALE; g.fill(p.l); } if (p.d) { g.fillStyle = INK; g.fill(p.d); }
}
function sign(g, id, x, y, r, color, back = color) {     // ciemny znak na kolorowym kółku
  g.fillStyle = back; g.strokeStyle = EDGE; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); g.fill(); if (r < 7) return;
  const p = paths(id), k = r * .66 / 11; g.save(); g.translate(x, y); g.scale(k, k); g.lineJoin = g.lineCap = 'round'; g.fillStyle = g.strokeStyle = INK;
  if (p.a) g.fill(p.a); if (p.s) { g.lineWidth = 2.400; g.stroke(p.s); } if (p.d || p.l) { g.fillStyle = back; if (p.d) g.fill(p.d); if (p.l) g.fill(p.l); } g.restore();
}
function glyph(g, id) {                                  // sam ciemny znak, na kolorowe tło narysowane wcześniej
  const p = paths(id); g.lineJoin = g.lineCap = 'round'; g.fillStyle = g.strokeStyle = INK; if (p.a) g.fill(p.a); if (p.s) { g.lineWidth = 1.800; g.stroke(p.s); } if (p.l) { g.fillStyle = PALE; g.fill(p.l); }
}
function svg(id, color = 'currentColor') {               // ta sama ikona na kartę, do filtrów i legendy
  const p = (ICONS[id] || ICONS.spark)[1], one = (d, fill, line, w = 0) => d ? `<path d="${d}" style="fill:${fill};stroke:${line};stroke-width:${w}"/>` : '';
  return `<svg class="ik" viewBox="-14 -14 28 28" aria-hidden="true">${one(p.a, color, 'none')}${one(p.s, 'none', color, 2.200)}${one(p.l, /^c|#f3efe6/.test(color) ? '#8d9994' : PALE, 'none')}${one(p.d, color === 'currentColor' ? '#8d9994' : INK, 'none')}</svg>`;
}
root.WPKI = { ICONS, of, plane, ship, LAYER, draw, sign, glyph, svg, nameOf: id => (ICONS[id] || ICONS.spark)[0] };
})(typeof window === 'undefined' ? globalThis : window);
