'use strict';
/* Karta miasta i lotniska: ludność oraz przyjazdy, odjazdy, przyloty i odloty na najbliższą dobę. */
(() => {
const { $, num, polar } = WPK, box = $('town'), TABS = [['dep', 'Odjazdy'], ['arr', 'Przyjazdy'], ['out', 'Odloty'], ['in', 'Przyloty']], STEP = 12;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null && k !== '')); return e; };
const lands = new Intl.DisplayNames(['pl'], { type: 'region' });
let now = null;               // otwarta karta: {key, place, data, tab, stop, port, more, lists}
const sky = tab => tab === 'out' || tab === 'in';
const ask = async url => { const r = await fetch(url); if (!r.ok) throw Error(r.status); return r.json(); };

async function open(p) {
  const c = now = { key: [p.mark, p.lat, p.lon].join(), place: p, data: null, tab: p.mark === 'port' ? 'out' : 'dep', stop: '', port: p.iata || '', more: STEP, lists: {} };
  if (p.mark === 'port') { c.data = { people: null, stations: [], airports: p.iata ? [{ iata: p.iata, name: p.name, km: 0 }] : [], bad: [] }; load(); return; }
  draw();
  try { c.data = await ask(`api/town?lat=${p.lat}&lon=${p.lon}&pop=${p.pop || 0}&geo=${p.geo || 0}&name=${encodeURIComponent(p.name)}`); }
  catch { c.data = { people: null, stations: [], airports: [], bad: ['people', 'stations', 'airports'] }; }
  c.stop = c.data.stations[0]?.id || ''; c.port = c.data.airports[0]?.iata || '';
  if (!c.stop && c.port && !c.data.bad.includes('stations')) c.tab = 'out';
  if (now === c) { WPK.redraw(); load(); }
}
const keyOf = c => sky(c.tab) ? 'f' + c.port : c.tab + c.stop;
async function load(again) {  // listę wczytujemy dopiero, gdy ktoś ją otworzy
  const c = now, k = keyOf(c), id = sky(c.tab) ? c.port : c.stop, hit = c.lists[k]; draw();
  if (!id || hit?.wait || hit && !again && !hit.error && Date.now() - hit.got < 120e3) return;
  if (!hit?.rows && !hit?.departures) { c.lists[k] = { wait: true }; draw(); } else hit.wait = true;
  try { c.lists[k] = { ...await ask(sky(c.tab) ? 'api/flights?port=' + id : `api/board?stop=${encodeURIComponent(id)}&arrive=${c.tab === 'arr' ? 1 : 0}`), got: Date.now() }; }
  catch { c.lists[k] = hit?.rows || hit?.departures ? { ...hit, wait: false, got: Date.now() } : { error: 'Nie udało się wczytać rozkładu', got: Date.now() }; }
  if (now === c) draw();
}

function rowsOf(c) {
  const d = c.lists[keyOf(c)] || {}, all = sky(c.tab) ? c.tab === 'out' ? d.departures : d.arrivals : d.rows, t = Date.now() / 1000;
  return (all || []).filter(r => r.at + Math.max(0, r.late || 0) * 60 > t - 60 && r.at < t + 86400);
}
function row(r, tz, c) {
  const time = new Date(r.at * 1000).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', timeZone: tz }), air = sky(c.tab), bus = r.kind === 'coach';
  const where = air ? [r.terminal && 'terminal ' + r.terminal, r.gate && 'bramka ' + r.gate] : [r.track && (bus ? 'stanowisko ' : 'peron ') + String(r.track).replace(/ t\. /, ', tor ')];
  const late = r.off ? ['odwołany', 'bad'] : r.late > 0 ? [`+${r.late} min`, 'bad'] : r.late < 0 && air ? [`−${-r.late} min`, ''] : r.late != null ? ['o czasie', ''] : null;
  return el('li', { className: r.off ? 'off' : '' }, el('time', {}, time), el('div', {}, el('b', {}, r.name || 'Brak nazwy'), el('small', {}, [r.line, air && r.agency, ...where].filter(Boolean).join(', '))), late && el('span', { className: late[1] }, late[0]));
}
function pick(label, list, value, set) {
  if (list.length < 2) return list[0] ? el('p', { className: 'from' }, list[0].name + (list[0].km >= 3 ? `, ${num(list[0].km)} km stąd` : '')) : null;
  const s = el('select', { ariaLabel: label, onchange: () => { set(s.value); now.more = STEP; load(); } }, ...list.map(x => el('option', { value: x.id || x.iata }, x.name + (x.km >= 3 ? `, ${num(x.km)} km` : '')))); s.value = value; return s;
}
function draw() {
  const c = now; if (!c) return; const d = c.data, air = sky(c.tab), list = c.lists[keyOf(c)] || {}, hint = t => el('p', { className: 'hint' }, t);
  const tabs = el('div', { className: 'tabs' }, ...TABS.filter(([t]) => c.place.mark !== 'port' || sky(t)).map(([t, name]) => { const b = el('button', { type: 'button', onclick: () => { c.tab = t; c.more = STEP; load(); } }, name); b.setAttribute('aria-pressed', t === c.tab); return b; }));
  if (!d) return box.replaceChildren(hint('Wczytuję dane miejscowości'));
  const out = [tabs], rows = rowsOf(c);
  if (air ? !c.port : !c.stop) out.push(hint(d.bad.includes(air ? 'airports' : 'stations') ? 'Nie udało się wczytać listy, spróbuj za chwilę' : air ? c.place.mark === 'port' ? 'To lotnisko nie ma lotów rozkładowych' : 'W pobliżu nie ma lotniska z lotami rozkładowymi' : 'W pobliżu nie ma dworca ani przystanku autokarów'));
  else {
    if (c.place.mark !== 'port') out.push(air ? pick('Lotnisko', d.airports, c.port, v => c.port = v) : pick('Dworzec', d.stations, c.stop, v => c.stop = v));
    if (list.error === 'key') out.push(hint('Loty wymagają darmowego klucza AeroDataBox. Dodasz go w ustawieniach.'), el('button', { type: 'button', className: 'wide', onclick: () => $('gear').click() }, 'Otwórz ustawienia'));
    else if (list.error) out.push(hint(list.error));
    else if (list.wait && !rows.length) out.push(hint('Wczytuję rozkład'));
    else if (!rows.length) out.push(hint({ dep: 'Brak odjazdów', arr: 'Brak przyjazdów', out: 'Brak odlotów', in: 'Brak przylotów' }[c.tab] + ' w ciągu najbliższych 24 godzin'));
    else {
      const day = t => new Date(t).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: list.tz }), ul = el('ol'); let last = day(Date.now());
      for (const r of rows.slice(0, c.more)) { const x = day(r.at * 1000); if (x !== last) ul.append(el('li', { className: 'day' }, x)); last = x; ul.append(row(r, list.tz, c)); }
      out.push(ul);
      if (rows.length > c.more) out.push(el('button', { type: 'button', className: 'wide', onclick: () => { c.more += 40; draw(); } }, `Pokaż więcej, zostało ${rows.length - c.more}`));
      if (air && list.time) out.push(hint(`Loty: AeroDataBox, stan z ${WPK.clock(list.time * 1000)}`));
    }
  }
  box.replaceChildren(...out.filter(Boolean));
}

WPK.town = p => {             // woła karta przy każdym odświeżeniu
  box.hidden = !p; if (!p) { now = null; box.replaceChildren(); return; }
  if (now?.key !== [p.mark, p.lat, p.lon].join()) open(p);
  const port = p.mark === 'port', d = now.data, people = d?.people, land = p.cc && p.cc !== 'PL' ? lands.of(p.cc) : '';
  $('cname').textContent = p.name; $('ctype').textContent = [p.note, land].filter(Boolean).join(', ') || (port ? 'Lotnisko' : 'Miejscowość');
  $('l1').textContent = port ? 'Kod' : 'Ludność'; $('l2').textContent = port ? '' : 'Dane z roku'; $('l3').textContent = 'Od Ciebie';
  $('calt').textContent = port ? p.code || '–' : people ? people.n.toLocaleString('pl-PL') : d ? 'brak danych' : '…'; $('cspd').textContent = port ? '' : people?.year || '–';
  $('cdist').textContent = num(polar(WPK.home(), p).km) + ' km'; $('near').textContent = '';
};
WPK.townKeys = () => { if (now) { for (const k in now.lists) if (k[0] === 'f') delete now.lists[k]; load(); } };
setInterval(() => { if (!now?.data || document.hidden) return; if (sky(now.tab)) draw(); else load(); }, 60e3);
})();
