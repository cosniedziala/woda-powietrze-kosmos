/* Filtry i ukrywanie: czysta logika, bez ekranu. Obiekt ma pole L = warstwa (air, sea, city, bike...). */
(root => {
const CLASSES = [['big', 'Liniowe i duże'], ['small', 'Małe'], ['heli', 'Śmigłowce'], ['mil', 'Wojskowe'], ['other', 'Inne']];
function classOf(p) {
  if (p.mil) return 'mil';
  if (p.cat === 'A7') return 'heli';
  if (/^(A1|B[1-7])$/.test(p.cat || '')) return 'small';
  if (/^A[2-6]$/.test(p.cat || '') || /^[A-Z]{3}\d/.test(p.call || '')) return 'big';
  return 'other';
}
const KIND = [['cargo', k => k >= 70 && k < 80], ['tanker', k => k >= 80 && k < 90], ['people', k => k >= 40 && k < 50 || k >= 60 && k < 70],
  ['fish', k => k === 30], ['yacht', k => k === 36 || k === 37], ['work', k => k >= 31 && k < 36 || k >= 50 && k < 60]];
const shipKind = p => (KIND.find(k => k[1](p.kind)) || ['rest'])[0];

const TOP = 13000, FAST = 1100;       // skrajne położenie suwaka znaczy: bez ograniczenia
const fresh = () => ({
  air: { lo: 0, hi: TOP, slow: 0, fast: FAST, off: [], line: '' },
  sea: { off: [], move: 'all' },
  city: { offCity: [], offType: [], lines: '' },
  rail: { off: [], late: false, text: '' },
  ski: { open: false }, ev: { min: 0 }, river: { hot: false }, quake: { min: 2.5 }, bike: { full: false },
  orbit: { off: [] }, cam: { off: [], view: false }, sdr: { off: [] },
  hidden: [], only: {},
});
// zapisane ustawienia mogą pochodzić ze starszej wersji, więc uzupełniamy braki
function restore(old) {
  const f = fresh();
  if (old && typeof old === 'object') for (const k in f) {
    if (Array.isArray(f[k])) { if (Array.isArray(old[k])) f[k] = old[k]; }
    else if (old[k] && typeof old[k] === 'object') Object.assign(f[k], old[k]);
  }
  return f;
}
const words = s => String(s || '').toUpperCase().split(/[\s,;]+/).filter(Boolean);

const brandOf = p => (/^[A-Za-zŁŚ]{1,5}(?=\s|\d|$)/.exec(p.line || '') || ['inne'])[0];   // IC, TLK, KW, R

// „takie same”: linia lotnicza albo typ samolotu, rodzaj statku, linia w mieście
function groupOf(p) {
  if (p.L === 'air') return /^[A-Z]{3}\d/.test(p.call || '') ? 'line:' + p.call.slice(0, 3) : p.type ? 'type:' + p.type : null;
  if (p.L === 'sea') return 'kind:' + shipKind(p);
  if (p.L === 'rail') return p.kind === 'coach' ? 'coach' : 'brand:' + brandOf(p);
  if (p.L === 'city') return 'ride:' + p.city + ':' + p.line;
  return null;
}
function own(p, f) {                  // filtry danej warstwy
  if (p.L === 'air') {
    const a = f.air, name = words(a.line);
    if (a.off.includes(classOf(p))) return false;
    if ((a.lo > 0 || a.hi < TOP) && (p.alt == null || p.alt < a.lo || a.hi < TOP && p.alt > a.hi)) return false;
    if ((a.slow > 0 || a.fast < FAST) && (p.kmh == null || p.kmh < a.slow || a.fast < FAST && p.kmh > a.fast)) return false;
    return !name.length || name.some(w => (p.call || '').startsWith(w) || (p.airline || '').toUpperCase().includes(w));
  }
  if (p.L === 'sea') return !f.sea.off.includes(shipKind(p)) && (f.sea.move === 'all' || (f.sea.move === 'go') === !!p.moving);
  if (p.L === 'city') {
    const c = f.city, lines = words(c.lines);
    return !c.offCity.includes(p.city) && !c.offType.includes(p.type) && (!lines.length || lines.includes(p.line));
  }
  if (p.L === 'rail') {
    const r = f.rail, list = words(r.text), hay = [p.line, p.from?.name, p.to?.name].join(' ').toUpperCase();
    return !r.off.includes(p.kind) && (!r.late || p.delay >= 300) && (!list.length || list.some(w => hay.includes(w)));
  }
  if (p.L === 'ski') return !f.ski.open || !!p.go;
  if (p.L === 'ev') return p.val >= f.ev.min;
  if (p.L === 'river') return !f.river.hot || p.lvl >= 2;
  if (p.L === 'quake') return p.val >= f.quake.min;
  if (p.L === 'cam') return !f.cam.off.includes(p.kind) && (!f.cam.view || !!(p.play || p.photo));
  if (p.L === 'sdr') return Object.keys(p.bands).some(b => !f.sdr.off.includes(b));
  if (p.L === 'bike') return !f.bike.full || p.val > 0;
  return true;
}
function passes(p, f) {
  const g = groupOf(p), only = f.only[p.L];
  if (only && only.group !== g) return false;
  if (f.hidden.some(h => h.L === p.L && (h.id ? h.id === p.id : h.group === g))) return false;
  return own(p, f);
}
function active(f) {                  // ile rzeczy jest teraz ograniczonych
  const d = fresh(); let n = f.hidden.length + Object.values(f.only).filter(Boolean).length;
  for (const L of ['air', 'sea', 'city', 'rail', 'ski', 'ev', 'river', 'quake', 'bike', 'orbit', 'cam', 'sdr']) for (const k in d[L]) if (JSON.stringify(d[L][k]) !== JSON.stringify(f[L][k])) n++;
  return n;
}
root.WPKF = { CLASSES, classOf, shipKind, TOP, FAST, fresh, restore, groupOf, brandOf, passes, active, words };
})(typeof window === 'undefined' ? globalThis : window);
