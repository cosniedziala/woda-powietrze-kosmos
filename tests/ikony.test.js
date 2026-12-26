const test = require('node:test'), eq = require('node:assert').strictEqual;
require('../static/ikony.js');
const { of, ICONS, LAYER, svg } = WPKI;
const all = (L, field, pairs) => { for (const [k, want] of Object.entries(pairs)) eq(of({ L, ...(typeof field === 'function' ? field(k) : { [field]: k }) }), want, k); };

test('samoloty według typu', () => all('air', 'type', { B738: 'jet', A20N: 'jet', B38M: 'jet', E190: 'jet', BCS3: 'jet', B789: 'wide', A333: 'wide', A388: 'quad', B744: 'quad', C17: 'quad', CRJ9: 'biz', E145: 'biz', E35L: 'biz', C152: 'light', C68A: 'biz', GLF6: 'biz',
  AT76: 'prop', DH8D: 'prop', BE20: 'prop', C130: 'freight', A400: 'freight', C172: 'light', P28A: 'light', PC12: 'light', AN2: 'light', EC35: 'heli', EC45: 'heli', A139: 'heli', R44: 'heli', H145: 'heli', F16: 'fighter', EUFI: 'fighter', GLID: 'glider', BALL: 'balloon' }));
test('samoloty bez typu według kategorii', () => all('air', 'cat', { A7: 'heli', B1: 'glider', B2: 'balloon', A1: 'light', A5: 'wide', A3: 'jet', B6: 'drone', B3: 'chute' }));
test('statki według rodzaju AIS', () => all('sea', k => ({ kind: +k }), { 30: 'fish', 31: 'tug', 33: 'dredger', 34: 'diver', 35: 'navy', 36: 'sail', 37: 'yacht', 40: 'fastcat', 50: 'pilot', 51: 'rescue', 52: 'tug', 55: 'patrol', 58: 'medic', 60: 'cruise', 70: 'cargo', 89: 'tanker', 90: 'ship', 0: 'ship' }));
test('statek bez rodzaju', () => eq(of({ L: 'sea', kind: null }), 'ship'));
test('pojazdy i pociągi', () => { all('city', 'type', { tram: 'tram', bus: 'bus' }); all('rail', 'kind', { fast: 'fast', local: 'local', coach: 'coach' }); });
test('każda warstwa ma istniejącą ikonę, a rysunki nie mają błędnych liczb', () => {
  for (const L in LAYER) eq(!!ICONS[LAYER[L]] && !!ICONS[of({ L })], true, L);
  for (const id in ICONS) eq(/NaN|undefined/.test(svg(id, '#fff')), false, id);
});
