// node --test tests/
const test = require('node:test'), assert = require('node:assert/strict');
require('../static/filters.js');
const F = globalThis.WPKF, rules = (change = {}) => { const f = F.fresh(); for (const k in change) Array.isArray(f[k]) ? f[k] = change[k] : Object.assign(f[k], change[k]); return f; };
const lot = { L: 'air', id: 'a', call: 'LOT3AB', airline: 'LOT', cat: 'A3', type: 'B738', alt: 9000, kmh: 800 };
const heli = { L: 'air', id: 'h', call: 'SPXYZ', cat: 'A7', type: 'EC35', alt: 300, kmh: 180 };
const ship = { L: 'sea', id: 's', kind: 70, moving: true }, tram = { L: 'city', id: 't', city: 'poz', type: 'tram', line: '5' };
const train = { L: 'rail', id: 'r', kind: 'fast', line: 'IC 38110/1 Kossak', delay: 360, from: { name: 'Poznań Główny' }, to: { name: 'Oborniki Miasto' } };

test('bez filtrów wszystko widać', () => { for (const p of [lot, heli, ship, tram, train]) assert.ok(F.passes(p, F.fresh())); assert.equal(F.active(F.fresh()), 0); });
test('samoloty: wysokość, prędkość, linia, klasa', () => {
  assert.ok(!F.passes(heli, rules({ air: { lo: 1000 } }))); assert.ok(F.passes(lot, rules({ air: { lo: 1000 } })));
  assert.ok(!F.passes(lot, rules({ air: { hi: 5000 } }))); assert.ok(!F.passes(lot, rules({ air: { fast: 500 } })));
  assert.ok(F.passes(lot, rules({ air: { line: 'lot' } }))); assert.ok(!F.passes(heli, rules({ air: { line: 'lot' } })));
  assert.ok(!F.passes(heli, rules({ air: { off: ['heli'] } })));
  assert.ok(!F.passes({ ...lot, alt: null }, rules({ air: { lo: 1000 } })), 'nieznana wysokość odpada dopiero przy filtrze');
});
test('statki i miasto', () => {
  assert.ok(!F.passes(ship, rules({ sea: { off: ['cargo'] } }))); assert.ok(!F.passes(ship, rules({ sea: { move: 'stop' } })));
  assert.ok(F.passes(tram, rules({ city: { lines: '5, 16' } }))); assert.ok(!F.passes({ ...tram, line: '15' }, rules({ city: { lines: '5, 16' } })));
  assert.ok(!F.passes(tram, rules({ city: { offCity: ['poz'] } })));
});
test('pociągi: spóźnienie, nazwa, stacja, rodzaj', () => {
  assert.ok(F.passes(train, rules({ rail: { late: true } }))); assert.ok(!F.passes({ ...train, delay: null }, rules({ rail: { late: true } })));
  assert.ok(F.passes(train, rules({ rail: { text: 'oborniki' } }))); assert.ok(!F.passes(train, rules({ rail: { text: 'gniezno' } })));
  assert.ok(!F.passes(train, rules({ rail: { off: ['fast'] } }))); assert.equal(F.groupOf(train), 'brand:IC'); assert.equal(F.groupOf({ ...train, kind: 'coach' }), 'coach');
});
test('ukrywanie jednego, grupy i pokazywanie tylko grupy', () => {
  assert.ok(!F.passes(lot, rules({ hidden: [{ L: 'air', id: 'a' }] }))); assert.ok(F.passes(heli, rules({ hidden: [{ L: 'air', id: 'a' }] })));
  assert.ok(!F.passes({ ...lot, id: 'b' }, rules({ hidden: [{ L: 'air', group: 'line:LOT' }] })));
  const only = rules({ only: { air: { group: 'line:LOT' } } }); assert.ok(F.passes(lot, only)); assert.ok(!F.passes(heli, only)); assert.ok(F.passes(ship, only), 'inne warstwy zostają');
  assert.equal(F.active(only), 1);
});
test('zapis ze starszej wersji albo uszkodzony', () => {
  for (const bad of [null, 5, 'x', [], { air: null, hidden: 'x' }]) assert.deepEqual(F.restore(bad), F.fresh());
  assert.equal(F.restore({ air: { lo: 500 } }).air.hi, F.TOP); assert.deepEqual(F.restore({ air: { lo: 500 } }).rail, F.fresh().rail);
});
test('kamery i nasłuch', () => {
  const cam = { L: 'cam', id: 'c', kind: 'road' }, sdr = { L: 'sdr', id: 'x', bands: { air: ['A'], iss: [] } };
  assert.ok(F.passes(cam, F.fresh())); assert.ok(!F.passes(cam, rules({ cam: { off: ['road'] } })));
  assert.ok(F.passes(sdr, rules({ sdr: { off: ['air'] } }))); assert.ok(!F.passes(sdr, rules({ sdr: { off: ['air', 'iss'] } }))); assert.equal(F.active(rules({ cam: { off: ['sea'] } })), 1);
  assert.ok(!F.passes(cam, rules({ cam: { view: true } }))); assert.ok(F.passes({ ...cam, play: 'x' }, rules({ cam: { view: true } })));
});
