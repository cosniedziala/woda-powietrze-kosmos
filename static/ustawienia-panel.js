/* Ustawienia: lista źródeł danych i klucze do nich. Pełny klucz nigdy nie wraca z serwera. */
{
const { $, app } = WPK, box = $('settings'), body = $('sbody');
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e; };
const link = s => s.url ? el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.name) : el('b', {}, s.name);
let data = null, editing = null, notice = null;

async function send(d) {
  const r = await fetch('api/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d), signal: AbortSignal.timeout(30000) });
  const a = await r.json().catch(() => ({})); if (!r.ok) throw Error(a.error || (r.status === 401 ? 'Zaloguj się ponownie' : 'Nie udało się zapisać'));
  data = a; app.keysChanged();
}
function form(s) {            // s: źródło z listy albo nic, gdy to klucz do nowego źródła
  const name = !s && el('input', { className: 'full', placeholder: 'np. nazwa strony z danymi', maxLength: 60, autocomplete: 'off' });
  const key = el('input', { type: 'password', autocomplete: 'new-password', spellcheck: false, maxLength: 500, placeholder: 'Wklej klucz' });
  const go = el('button', { type: 'submit' }, 'Zapisz'), out = el('p', { className: 'bad full' }); out.setAttribute('role', 'alert');
  key.setAttribute('aria-label', 'Klucz' + (s ? ' do ' + s.name : ''));
  const f = el('form', {}, name && el('label', {}, 'Nazwa źródła', name), key, go, out);
  f.onsubmit = async e => {
    e.preventDefault(); if (!key.value.trim() || name && !name.value.trim()) { out.textContent = name ? 'Podaj nazwę źródła i klucz' : 'Wklej klucz'; return; }
    go.disabled = true; go.textContent = 'Zapisuję'; out.textContent = '';
    try { await send(s ? { id: s.id, key: key.value } : { name: name.value, key: key.value }); editing = null; notice = { id: s ? s.id : data.keys.at(-1).id, text: 'Klucz zapisany' }; build(); }
    catch (x) { go.disabled = false; go.textContent = 'Zapisz'; out.textContent = x.name === 'TimeoutError' ? 'Serwer nie odpowiada, spróbuj ponownie' : x.message; }
  };
  return f;
}
function drop(s) {            // usuwa dopiero drugie dotknięcie
  const b = el('button', { type: 'button' }, 'Usuń'); let sure = false;
  b.onclick = async () => { if (!sure) { sure = true; b.textContent = 'Na pewno usunąć?'; return; } b.disabled = true; try { await send({ id: s.id, key: '' }); notice = null; build(); } catch (x) { b.disabled = false; b.textContent = x.message; } };
  return b;
}
function keyed(s) {
  const when = s.saved && new Date(s.saved * 1000).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' });
  const state = s.set ? ['Klucz zapisany', when && 'dnia ' + when, s.tail && 'kończy się na ' + s.tail].filter(Boolean).join(', ') : 'Brak klucza';
  const row = el('div', { className: 'src' }, link(s), el('p', {}, s.what), el('p', { className: s.set ? 'good' : 'bad' }, notice?.id === s.id ? notice.text + (s.tail ? ', kończy się na ' + s.tail : '') : state), s.set && s.note && el('p', {}, s.note));
  if (data.can) {
    if (!s.set || editing === s.id) row.append(form(s));
    else row.append(el('div', { className: 'two' }, el('button', { type: 'button', onclick: () => { editing = s.id; notice = null; build(); body.querySelector('form input')?.focus(); } }, 'Zmień klucz'), s.stored && drop(s)));
  }
  return row;
}
function build() {
  const top = body.scrollTop, open = new Set([...body.querySelectorAll('details[open]')].map(d => d.dataset.id));
  const count = data.free.reduce((n, g) => n + g.list.length, 0);
  body.replaceChildren(el('h3', {}, 'Źródła z kluczem'), !data.can ? el('p', { className: 'hint' }, 'Klucze może zmieniać tylko właściciel strony.') : '',
    ...data.keys.map(keyed),
    ...data.can ? [el('h3', {}, 'Klucz do nowego źródła'), el('div', { className: 'src' }, el('p', {}, 'Zapisze się na serwerze. Na mapie pojawi się dopiero, gdy źródło zostanie do niej podłączone.'), form())] : [],
    el('h3', {}, `Źródła bez klucza (${count})`),
    ...data.free.map(g => { const d = el('details', { open: open.has(g.group) }, el('summary', {}, `${g.group} (${g.list.length})`), ...g.list.map(s => el('div', { className: 'src' }, link(s), el('p', {}, s.what)))); d.dataset.id = g.group; return d; }));
  body.scrollTop = top;
}
async function open(yes) {
  if (box.hidden === !yes) return;
  if (yes) { if (!$('panel').hidden) $('pshut').click(); $('place').hidden = true; }
  box.hidden = !yes; $('gear').setAttribute('aria-expanded', yes); document.body.classList.toggle('paneled', yes || !$('panel').hidden); if (!yes) { body.replaceChildren(); return; }
  WPK.reveal(); editing = notice = null; body.replaceChildren(el('p', { className: 'hint' }, 'Wczytuję'));
  try { const r = await fetch('api/sources', { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw 0; data = await r.json(); if (!box.hidden) build(); }
  catch { body.replaceChildren(el('p', { className: 'hint' }, 'Nie udało się wczytać ustawień. Zamknij je i otwórz ponownie.')); }
}
$('gear').onclick = () => open(box.hidden);
$('sshut').onclick = () => { open(false); $('gear').focus(); };
addEventListener('keydown', e => { if (e.key === 'Escape') open(false); });
WPK.settings = { close: () => open(false) };
}
