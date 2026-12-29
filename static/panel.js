/* Panel „Warstwy i filtry”: przełączniki, suwaki, wyszukiwarka i lista ukrytych. */
{
const { $, app } = WPK, F = WPKF, box = $('panel'), body = $('pbody');
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
const toggle = (list, x) => { const i = list.indexOf(x); i < 0 ? list.push(x) : list.splice(i, 1); };
function chip(text, isOn, tap, color, icon) {
  const b = el('button', { className: 'chip', type: 'button', onclick: tap }, text); b.setAttribute('aria-pressed', isOn);
  if (icon) b.insertAdjacentHTML('afterbegin', WPKI.svg(icon, color)); else if (color) { const i = el('i'); i.style.background = color; b.prepend(i); } return b;
}
const chips = (...x) => el('div', { className: 'chips' }, ...x);
const redo = () => { app.changed(); build(); };
function slider(name, value, min, max, step, show, set) {
  const out = el('output', {}, show(value));
  const i = el('input', { type: 'range', min, max, step, value, oninput: () => { out.textContent = show(+i.value); set(+i.value); app.changed(); mark(); } });
  return el('label', { className: 'slide' }, el('span', {}, name, out), i);
}
function entry(name, value, hint, set) {
  const i = el('input', { type: 'text', value, placeholder: hint, autocomplete: 'off', spellcheck: false, oninput: () => { set(i.value); app.changed(); mark(); } });
  return el('label', { className: 'entry' }, el('span', {}, name), i);
}
const shut = new Set(), wide = () => innerWidth > 700;
function part(id, title, ...kids) {    // na małym ekranie filtry są zwinięte, zostają duże przyciski
  const d = el('details', { open: shut.has('+' + id) || wide() && !shut.has('-' + id) }, el('summary', {}, title), ...kids);
  d.ontoggle = () => { shut.delete('-' + id); shut.delete('+' + id); shut.add((d.open ? '+' : '-') + id); };
  return d;
}
const GROUPS = [['Na żywo', ['air', 'sea', 'city', 'rail']], ['Kamery na żywo', []], ['Radio i nasłuch', []], ['Pogoda', ['rain', 'temp', 'warn']], ['Okolica', ['bike', 'river', 'smog']], ['Ciekawostki', ['sonde', 'quake', 'nature']], ['Kosmos', ['orbit', 'stars']]];
for (const [title, id] of app.groups) { const g = GROUPS.find(x => x[0] === title); g ? g[1].push(id) : GROUPS.push([title, [id]]); }
const m = n => WPK.num(n) + ' m', v = n => WPK.num(n) + ' km/h';

function build() {
  const f = app.filters(), on = app.layers(), top = body.scrollTop, out = [];
  const pick = app.selected();
  if (pick) {
    const h = el('h2', { className: 'sel' }, 'Wybrany: ' + pick.name); h.insertAdjacentHTML('afterbegin', WPKI.svg(...pick.sign));
    out.push(h, chips(chip('Ukryj ten', false, pick.hide), ...pick.group ? [chip('Ukryj: ' + pick.group, false, pick.hideGroup), chip('Pokaż tylko: ' + pick.group, false, () => { pick.onlyGroup(); build(); })] : []));
  }
  for (const [title, list] of GROUPS) {
    const n = list.filter(L => on[L]).length, live = title === GROUPS[0][0];
    out.push(part('g:' + title, title + (n && !live ? `, włączone: ${n}` : ''), chips(...list.map(L => chip(app.nameOf(L), !!on[L], () => { app.setLayer(L, !on[L]); build(); }, undefined, WPKI.LAYER[L])))));
    if (live || n) if (!shut.has('-g:' + title)) out.at(-1).open = true;
  }
  if (on.rain) out.push(el('p', { className: 'hint' }, 'Deszcz widać na mapie, nie na radarze. Obraz z ostatniej godziny.'));
  if (on.air) out.push(part('air', 'Filtry samolotów',
    chips(...F.CLASSES.map(([k, name]) => chip(name, !f.air.off.includes(k), () => { toggle(f.air.off, k); redo(); }, undefined, { big: 'jet', small: 'light', heli: 'heli', mil: 'fighter', other: 'balloon' }[k]))),
    slider('Wysokość od', f.air.lo, 0, F.TOP, 250, m, x => f.air.lo = x), slider('Wysokość do', f.air.hi, 0, F.TOP, 250, x => x >= F.TOP ? 'bez limitu' : m(x), x => f.air.hi = x),
    slider('Prędkość od', f.air.slow, 0, F.FAST, 25, v, x => f.air.slow = x), slider('Prędkość do', f.air.fast, 0, F.FAST, 25, x => x >= F.FAST ? 'bez limitu' : v(x), x => f.air.fast = x),
    entry('Linia lotnicza', f.air.line, 'np. LOT, Ryanair', x => f.air.line = x)));
  if (on.sea) out.push(part('sea', 'Filtry statków',
    chips(...app.shipKinds.map(([k, name, color, icon]) => chip(name, !f.sea.off.includes(k), () => { toggle(f.sea.off, k); redo(); }, color, icon))),
    chips(...[['all', 'Wszystkie'], ['go', 'Tylko płynące'], ['stop', 'Tylko stojące']].map(([k, name]) => chip(name, f.sea.move === k, () => { f.sea.move = k; redo(); })))));
  if (on.city) out.push(part('city', 'Filtry komunikacji',
    chips(...app.rides.map(([k, name, color, icon]) => chip(name, !f.city.offType.includes(k), () => { toggle(f.city.offType, k); redo(); }, color, icon))),
    entry('Numery linii', f.city.lines, 'np. 5, 16, 190', x => f.city.lines = x),
    chips(...app.towns.map(t => chip(t.name, !f.city.offCity.includes(t.id), () => { toggle(f.city.offCity, t.id); redo(); })))));
  if (on.rail) out.push(part('rail', 'Filtry pociągów i autokarów',
    chips(...app.trains.map(([k, name, color, icon]) => chip(name, !f.rail.off.includes(k), () => { toggle(f.rail.off, k); redo(); }, color, icon))),
    chips(chip('Tylko spóźnione o 5 minut i więcej', f.rail.late, () => { f.rail.late = !f.rail.late; redo(); })),
    entry('Nazwa lub najbliższa stacja', f.rail.text, 'np. IC, Gniezno', x => f.rail.text = x)));
  if (on.orbit) out.push(part('orbit', 'Filtry satelitów', chips(...[['station', 'Stacje i teleskop', 'station'], ['sat', 'Satelity', 'sat'], ['stage', 'Człony rakiet', 'stage']].map(([k, name, icon]) => chip(name, !f.orbit.off.includes(k), () => { toggle(f.orbit.off, k); redo(); }, undefined, icon)))));
  const kinds = (L, title, list, ...more) => on[L] && out.push(part(L, title, chips(...list.map(([k, name, color]) => chip(name, !f[L].off.includes(k), () => { toggle(f[L].off, k); redo(); }, color))), ...more));
  kinds('cam', 'Filtry kamer', [['road', 'Drogi', '#ffcf5c'], ['sea', 'Woda i porty', '#7fd3e6'], ['hill', 'Góry', '#c9e2a0'], ['town', 'Miasta i inne', '#f3efe6']],
    chips(chip('Tylko z obrazem na karcie', f.cam.view, () => { f.cam.view = !f.cam.view; redo(); })));
  kinds('sdr', 'Filtry nasłuchu', [['air', 'Samoloty', '#9fe3ff'], ['sea', 'Statki', '#7fe0c3'], ['iss', 'ISS i radioamatorzy', '#ffe9a8']]);
  if (on.stars) out.push(el('p', { className: 'hint' }, 'Gwiazdy i planety widać na radarze: środek to niebo nad głową, brzeg to horyzont. Na mapie ta warstwa pokazuje, gdzie jest noc.'));
  const rest = [on.ski && chip('Tylko czynne stoki', f.ski.open, () => { f.ski.open = !f.ski.open; redo(); }),
    on.river && chip('Tylko rzeki powyżej stanu ostrzegawczego', f.river.hot, () => { f.river.hot = !f.river.hot; redo(); }),
    on.bike && chip('Tylko stacje z rowerami', f.bike.full, () => { f.bike.full = !f.bike.full; redo(); })].filter(Boolean);
  if (rest.length || on.quake || on.ev) out.push(part('rest', 'Filtry okolicy i zjawisk', chips(...rest),
    on.ev ? slider('Ładowarki o mocy od', f.ev.min, 0, 350, 10, x => x ? x + ' kW' : 'każdej', x => f.ev.min = x) : null,
    on.quake ? slider('Trzęsienia od magnitudy', f.quake.min, 2.5, 7, .5, x => x.toLocaleString('pl-PL', { minimumFractionDigits: 1 }), x => f.quake.min = x) : null));
  const keys = [...on.air ? 'jet wide quad biz prop freight light glider heli fighter balloon drone chute'.split(' ').map(k => [k]) : [],
    ...on.sea ? [[70], [80], [60], [40], [30], [36], [37], [31], [50], [51], [58], [35], [55], [33], [34], [53], [0]].map(([kind]) => [WPKI.ship({ kind }), app.shipColor(kind)]) : [],
    ...on.nature ? ['flame', 'storm', 'volcano', 'ice'].map(k => [k]) : [], ...on.wild ? ['leaf', 'shroom', 'bird', 'paw', 'bug', 'beast'].map(k => [k]) : []];
  if (keys.length) { const box = el('div', { className: 'keys' }); box.innerHTML = keys.map(([id, color]) => `<span>${WPKI.svg(id, color || '#f3efe6')}${WPKI.nameOf(id)}</span>`).join(''); out.push(part('keys', 'Co znaczą ikony', box)); }
  const only = Object.entries(f.only).filter(x => x[1]);
  if (only.length || f.hidden.length) out.push(el('h2', {}, 'Ukryte i wybrane'),
    ...only.map(([L, r]) => row('Tylko: ' + r.label, () => { delete f.only[L]; redo(); })),
    ...f.hidden.map(h => row(h.label, () => { f.hidden = f.hidden.filter(x => x !== h); redo(); })));
  out.push(el('button', { className: 'wide', id: 'wipe', type: 'button', onclick: () => { app.reset(); build(); } }, 'Wyczyść filtry i pokaż wszystko'));
  body.replaceChildren(...out); body.scrollTop = top; mark();
}
const row = (label, back) => el('div', { className: 'row' }, el('span', {}, label), el('button', { type: 'button', onclick: back }, 'Przywróć'));
function mark() { const n = F.active(app.filters()); $('fcount').textContent = n || ''; $('fcount').hidden = !n; if ($('wipe')) $('wipe').hidden = !n; }

function open(yes) {
  if (yes) WPK.settings?.close();
  box.hidden = !yes; $('layers').setAttribute('aria-expanded', yes); document.body.classList.toggle('paneled', yes);
  if (yes) { $('place').hidden = true; build(); WPK.reveal(); }
}
$('layers').onclick = () => open(box.hidden);
$('pshut').onclick = () => { open(false); $('layers').focus(); };
addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden) open(false); });

const input = $('find'), found = $('found');
let spots = { q: '', places: [], airports: [] }, soon = 0, asked = null;
const lands = new Intl.DisplayNames(['pl'], { type: 'region' }), landOf = cc => { try { return cc && cc !== 'PL' ? lands.of(cc) : ''; } catch { return ''; } };
function ask() {              // miejscowości i lotniska zna serwer, pytamy po chwili przerwy w pisaniu
  clearTimeout(soon); asked?.abort(); const q = input.value.trim(); if (q === spots.q) return; if (q.length < 2) { spots = { q, places: [], airports: [] }; return; }
  soon = setTimeout(async () => {
    const mine = asked = new AbortController(), a = app.center();
    try { const r = await fetch(`api/find?q=${encodeURIComponent(q)}&lat=${a.lat.toFixed(1)}&lon=${a.lon.toFixed(1)}`, { signal: mine.signal }); if (!r.ok) throw 0; spots = { ...await r.json(), q }; }
    catch { if (mine.signal.aborted) return; spots = { q, places: [], airports: [], failed: true }; }
    if (input.value.trim() === q) search();
  }, 180);
}
function hit(name, note, sign, go) {
  const b = el('button', { type: 'button', onclick: () => { input.value = ''; search(); if (!wide()) open(false); go(); } }, el('b', {}, name), el('small', {}, note)); b.insertAdjacentHTML('afterbegin', WPKI.svg(...sign)); return b;
}
function search() {
  ask();
  const q = input.value.trim(), list = (title, items) => items.length ? [el('h3', {}, title), ...items] : [], busy = q.length > 1 && spots.q !== q;
  const towns = list('Miejscowości', spots.places.map(p => hit(p.name, [p.real, p.note || landOf(p.cc)].filter(Boolean).join(', ') || 'Polska', ['town', '#f3efe6'], () => app.goPlace(p))));
  const ports = list('Lotniska', spots.airports.map(p => hit(p.name, [p.code, p.note, landOf(p.cc)].filter(Boolean).join(', '), ['port', '#9fe3ff'], () => app.goPlace(p, true))));
  const seen = list('Na mapie', app.search(q).map(h => hit(h.name, h.note, h.sign, () => app.goTo(h.id)))), all = /\d/.test(q) ? [...seen, ...ports, ...towns] : [...towns, ...ports, ...seen];
  found.hidden = !q; const top = found.scrollTop; found.replaceChildren(...(all.length ? all : [el('p', { className: 'hint' }, busy ? 'Szukam' : spots.failed ? 'Nie udało się wyszukać, spróbuj ponownie' : spots.wait ? 'Lista miejscowości jeszcze się wczytuje, spróbuj za minutę' : q.length < 2 ? 'Wpisz co najmniej dwie litery' : 'Nic takiego nie ma. Pojazdów szukam tylko we włączonych warstwach i wczytanym obszarze.')])); found.scrollTop = top;
}
input.onkeydown = e => { if (e.key === 'Enter' && spots.q === input.value.trim()) found.querySelector('button')?.click(); };
input.oninput = search;
WPK.panel = { build: () => { if (!box.hidden) build(); mark(); } };
mark();
}
