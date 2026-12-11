// Scorte di casa: medicine, igiene, creme… con scadenza, stato e controlli
// periodici. Pensata soprattutto per non restare senza le cose di Alis.

import { normalize } from './categories.js';
import { addDays, capitalize, fromISO, todayISO } from './dates.js';
import { PEOPLE } from './money.js';
import { hydrate, stripHTML, wireStrip } from './photos.js';
import { addToShopping } from './spesa.js';
import { esc, openSheet, toast } from './ui.js';
import { prefs, savePrefs } from './store.js';

export const SUPPLY_CATEGORIES = [
  { id: 'medicine', label: 'Medicine', emoji: '💊', shop: 'farmacia' },
  { id: 'primosoccorso', label: 'Pronto soccorso', emoji: '🩹', shop: 'farmacia' },
  { id: 'igiene', label: 'Igiene', emoji: '🪥', shop: 'igiene' },
  { id: 'creme', label: 'Creme e pelle', emoji: '🧴', shop: 'igiene' },
  { id: 'altro', label: 'Altro', emoji: '📦', shop: 'altro' },
];
const CAT = Object.fromEntries(SUPPLY_CATEGORIES.map((c) => [c.id, c]));

const FOR_WHOM = ['Alis', 'Casa', ...PEOPLE];
const CHECK_OPTIONS = [
  [15, 'Ogni 2 settimane'],
  [30, 'Ogni mese'],
  [45, 'Ogni mese e mezzo'],
  [60, 'Ogni 2 mesi'],
  [90, 'Ogni 3 mesi'],
  [180, 'Ogni 6 mesi'],
];

// Ogni quanti giorni controllare, in base a quanto si usa il prodotto.
const CHECK_BY_NAME = [
  [/dentifricio/, 45],
  [/spazzolino/, 90],
  [/fisiologica|aerosol/, 60],
  [/solare/, 90],
  [/shampoo|bagnoschiuma|detergente|sapone/, 60],
  [/crema|pomata|pasta/, 60],
  [/pannolin|salviett/, 30],
  [/termometro|cerott|disinfett|garz/, 90],
];
const CHECK_BY_CATEGORY = { medicine: 90, primosoccorso: 90, igiene: 60, creme: 60, altro: 60 };

export function suggestCheckDays(name, category) {
  const n = normalize(name);
  for (const [re, days] of CHECK_BY_NAME) if (re.test(n)) return days;
  return CHECK_BY_CATEGORY[category] || 60;
}

// Elenco di partenza per Alis (si aggiunge con un tocco, poi si sistemano le scadenze).
const STARTER = [
  ['Tachipirina', 'medicine'],
  ['Nurofen', 'medicine'],
  ['Brufen', 'medicine'],
  ['Soluzione fisiologica', 'medicine'],
  ['Termometro', 'primosoccorso'],
  ['Cerotti', 'primosoccorso'],
  ['Disinfettante', 'primosoccorso'],
  ['Dentifricio', 'igiene'],
  ['Spazzolino', 'igiene'],
  ['Shampoo', 'igiene'],
  ['Crema detergente', 'creme'],
  ['Crema per la pelle', 'creme'],
  ['Crema solare', 'creme'],
];

const MONTHS = new Intl.DateTimeFormat('it-IT', { month: 'short', year: 'numeric' });
const DAY_MONTH = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const monthYear = (iso) => MONTHS.format(fromISO(iso)).replace('.', '');

/** "2027-03" (campo mese) → ultimo giorno del mese "2027-03-31". */
function endOfMonth(ym) {
  if (!/^\d{4}-\d{2}$/.test(ym || '')) return null;
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}

const daysBetween = (a, b) => Math.round((fromISO(b) - fromISO(a)) / 864e5);

// Confezioni di scorta (chiuse): null = non le contiamo.
const tracked = (s) => s.spare !== null && s.spare !== undefined;
const minOf = (s) => (s.min_spare === null || s.min_spare === undefined ? 1 : s.min_spare);
const shopCategory = (s) => CAT[s.category]?.shop || 'altro';
const shopNote = (s) => (s.for_whom && s.for_whom !== 'Casa' ? `per ${s.for_whom}` : null);

/**
 * "Ho aperto una confezione": una scorta in meno. Se si scende sotto il
 * minimo (di solito: era l'ultima), va da sola nella lista della spesa.
 */
export function openOne(supplies, shopping, id) {
  const s = supplies.get(id);
  if (!s) return;
  const spare = Math.max(0, (s.spare ?? 0) - 1);
  const low = spare < minOf(s);
  supplies.upsert({ id, spare, status: 'ok', last_checked: todayISO() });
  if (low) {
    addToShopping(shopping, s.name, shopCategory(s), { note: shopNote(s) });
    toast(spare === 0 ? `Era l'ultima di scorta: ${s.name} aggiunto alla spesa 🛒` : `Ne resta solo ${spare}: ${s.name} aggiunto alla spesa 🛒`, { duration: 5000 });
  } else {
    toast(`${s.name}: ne ${spare === 1 ? 'resta 1' : `restano ${spare}`} di scorta`);
  }
}

/**
 * Dalla lista della spesa: quando un prodotto viene preso (+) o rimesso in
 * lista (−), aggiorna le confezioni di scorta della cosa con lo stesso nome.
 */
export function restockFromShopping(supplies, name, delta) {
  const key = normalize(name);
  const s = supplies.all().find((x) => normalize(x.name) === key);
  if (!s) return null;
  const spare = Math.max(0, (s.spare ?? 0) + delta);
  const patch = { id: s.id, spare };
  if (delta > 0) {
    patch.status = 'ok';
    patch.last_checked = todayISO();
    if (s.expires && s.expires < todayISO()) patch.expires = null; // la confezione nuova non è scaduta
  }
  supplies.upsert(patch);
  return { s, spare };
}

/** Quanto è urgente: 0 = scaduto/finito, 1 = in scadenza/sta finendo, 2 = da controllare, 3 = tutto ok. */
export function urgency(s, today = todayISO()) {
  if (s.expires && s.expires < today) return { level: 0, text: 'Scaduto', tone: 'red' };
  if (s.status === 'out') return { level: 0, text: 'Finito', tone: 'red' };
  if (s.expires && s.expires <= addDays(today, 30)) {
    const d = daysBetween(today, s.expires);
    return { level: 1, text: d === 0 ? 'Scade oggi' : `Scade tra ${d} ${d === 1 ? 'giorno' : 'giorni'}`, tone: 'orange' };
  }
  if (tracked(s) && s.spare < minOf(s)) return { level: 1, text: s.spare === 0 ? 'Nessuna di scorta' : `Solo ${s.spare} di scorta`, tone: 'orange' };
  if (s.status === 'low') return { level: 1, text: 'Sta finendo', tone: 'orange' };
  if (!s.last_checked || addDays(s.last_checked, s.check_days || 30) <= today) return { level: 2, text: 'Da controllare', tone: 'yellow' };
  return { level: 3, text: s.expires ? `Scade ${monthYear(s.expires)}` : 'Ok', tone: 'ok' };
}

/** Per la scheda Oggi: scadute, finite o in scadenza entro 7 giorni. */
export function suppliesAlert(supplies) {
  const t = todayISO();
  return supplies
    .all()
    .filter((s) => (s.expires && s.expires <= addDays(t, 7)) || s.status === 'out')
    .sort((a, b) => (a.expires || '9999').localeCompare(b.expires || '9999'));
}

let filter = 'all';

export function mountScorte(root, { supplies, shopping }, { setSubtitle }) {
  // Una volta sola: prima tutte le scorte avevano "ogni mese"; ora ognuna ha il suo ritmo.
  // (si segna come fatto solo quando ci sono scorte, così vale anche per quelle arrivate dal cloud)
  if (!prefs.scorteRitmi && supplies.all().length) {
    const old = supplies.all().filter((x) => (x.check_days || 30) === 30 && suggestCheckDays(x.name, x.category) !== 30);
    if (old.length) supplies.upsertMany(old.map((x) => ({ id: x.id, check_days: suggestCheckDays(x.name, x.category) })));
    savePrefs({ scorteRitmi: true });
  }
  if (filter !== 'all' && !FOR_WHOM.includes(filter)) filter = 'all';

  function shop(s) {
    const r = addToShopping(shopping, s.name, shopCategory(s), { note: shopNote(s) });
    if (s.status === 'ok') supplies.upsert({ id: s.id, status: 'low' });
    toast(r?.status === 'exists' ? `${s.name} è già nella spesa` : `${s.name} aggiunto alla spesa 🛒`);
  }

  function rowHTML(s) {
    const u = urgency(s);
    const c = CAT[s.category] || CAT.altro;
    const meta = [
      s.for_whom,
      tracked(s) ? `${s.spare} di scorta` : '',
      s.expires && u.text !== `Scade ${monthYear(s.expires)}` ? `scad. ${monthYear(s.expires)}` : '',
    ].filter(Boolean).join(' · ');
    return `
      <li class="supply" data-id="${esc(s.id)}">
        <button type="button" class="supply-body" data-act="edit">
          <span class="mov-emoji" aria-hidden="true">${c.emoji}</span>
          <span class="mov-main">
            <span class="item-name">${esc(s.name)}</span>
            <span class="item-meta">${esc(meta)}</span>
          </span>
          <span class="pill ${u.tone}">${esc(u.text)}</span>
        </button>
        ${tracked(s) && s.spare > 0 ? `<button type="button" class="supply-shop" data-act="open" aria-label="Ho aperto una confezione di ${esc(s.name)}" title="Ho aperto una confezione">📦</button>` : ''}
        ${u.level <= 1 ? `<button type="button" class="supply-shop" data-act="shop" aria-label="Metti ${esc(s.name)} nella spesa">🛒</button>` : ''}
      </li>`;
  }

  function render() {
    const all = supplies.all().filter((s) => filter === 'all' || s.for_whom === filter);
    const sorted = [...all].sort((a, b) => urgency(a).level - urgency(b).level || a.name.localeCompare(b.name));
    const urgent = sorted.filter((s) => urgency(s).level <= 1);
    const toCheck = sorted.filter((s) => urgency(s).level === 2);
    const rest = sorted.filter((s) => urgency(s).level === 3);
    setSubtitle(urgent.length ? `${urgent.length} da sistemare${toCheck.length ? ` · ${toCheck.length} da controllare` : ''}` : toCheck.length ? `${toCheck.length} da controllare` : all.length ? 'Tutto a posto ✨' : 'Medicine, igiene, creme…');

    let html = `
      <div class="who-bar chips wrap filter-chips">${['all', ...FOR_WHOM]
        .map((w) => `<button type="button" class="chip${filter === w ? ' on' : ''}" data-filter="${esc(w)}">${w === 'all' ? 'Tutti' : esc(w)}</button>`)
        .join('')}</div>`;

    if (!supplies.all().length) {
      html += `
        <div class="empty small">
          <div class="empty-icon" aria-hidden="true">🧴</div>
          <p><b>Nessuna scorta ancora.</b></p>
          <p>Aggiungi le medicine e le cose che non devono mai mancare: l'app ti avvisa quando scadono o quando è ora di controllarle.</p>
          <button type="button" class="btn primary wide" data-act="starter">✨ Inizia con l'elenco base per Alis</button>
        </div>`;
    }
    if (urgent.length) html += `<section class="group"><h3 class="section-label">⚠️ Da sistemare</h3><ul class="items supplies">${urgent.map(rowHTML).join('')}</ul></section>`;
    if (toCheck.length) {
      html += `<section class="group"><div class="cart-head"><h3 class="section-label">🔍 Da controllare</h3><button type="button" class="link-btn" data-act="check-all">Tutto controllato</button></div>
        <p class="hint">Guarda se ci sono ancora e la data sulla scatola, poi tocca la cosa per aggiornarla.</p>
        <ul class="items supplies">${toCheck.map(rowHTML).join('')}</ul></section>`;
    }
    for (const c of SUPPLY_CATEGORIES) {
      const list = rest.filter((s) => (CAT[s.category] ? s.category : 'altro') === c.id);
      if (list.length) html += `<section class="group"><h3 class="group-title"><span aria-hidden="true">${c.emoji}</span> ${esc(c.label)} <span class="count">${list.length}</span></h3><ul class="items supplies">${list.map(rowHTML).join('')}</ul></section>`;
    }
    html += `<button type="button" class="share-btn" data-act="add">+ Aggiungi una scorta</button>`;
    if (supplies.all().length) html += `<button type="button" class="link-btn past-toggle" data-act="starter">Aggiungi dall'elenco base per Alis</button>`;
    root.innerHTML = html;
  }

  function addStarter() {
    const have = new Set(supplies.all().map((s) => normalize(s.name)));
    const missing = STARTER.filter(([n]) => !have.has(normalize(n)));
    if (!missing.length) return toast("L'elenco base c'è già tutto");
    supplies.upsertMany(
      missing.map(([name, category]) => ({ name, category, for_whom: 'Alis', status: 'ok', expires: null, last_checked: null, check_days: suggestCheckDays(name, category), note: null, photos: [] })),
    );
    toast(`${missing.length} cose aggiunte: ora controllale e scrivi le scadenze`);
  }

  function edit(id) {
    const existing = id ? supplies.get(id) : null;
    const s = existing
      ? { ...existing, photos: [...(existing.photos || [])] }
      : { name: '', category: 'medicine', for_whom: filter !== 'all' ? filter : 'Alis', status: 'ok', expires: null, last_checked: todayISO(), check_days: suggestCheckDays('', 'medicine'), note: '', photos: [] };
    // per una cosa nuova il ritmo dei controlli segue nome e tipo, finché non lo si sceglie a mano
    let daysTouched = Boolean(existing);
    let current = existing;
    const persist = (patch = {}) => {
      Object.assign(s, patch);
      if (!s.name.trim()) return;
      current = supplies.upsert({
        ...(current ? { id: current.id } : {}),
        name: capitalize(s.name.trim()),
        category: s.category,
        for_whom: s.for_whom,
        status: s.status,
        expires: s.expires || null,
        last_checked: s.last_checked || null,
        check_days: Number(s.check_days) || 30,
        note: (s.note || '').trim() || null,
        photos: s.photos,
        spare: tracked(s) ? Number(s.spare) : null,
        min_spare: minOf(s),
      });
    };

    openSheet({
      title: existing ? existing.name : 'Nuova scorta',
      render(body, close) {
        function draw() {
          const u = current ? urgency(current) : null;
          body.innerHTML = `
            <form class="form" id="supply-form">
              ${u && u.level <= 2 ? `<p class="pill-line"><span class="pill ${u.tone}">${esc(u.text)}</span></p>` : ''}
              <label class="field"><span>Cosa</span><input name="name" value="${esc(s.name)}" placeholder="es. Tachipirina sciroppo" autocapitalize="sentences" required /></label>
              <div class="field"><span>Per chi</span>${seg('for_whom', FOR_WHOM.map((p) => [p, p]), s.for_whom)}</div>
              <fieldset class="field"><legend>Tipo</legend><div class="cat-grid compact">${SUPPLY_CATEGORIES.map(
                (c) => `<label class="cat-opt"><input type="radio" name="category" value="${c.id}" ${c.id === s.category ? 'checked' : ''} /><span><span class="cat-emoji" aria-hidden="true">${c.emoji}</span>${esc(c.label)}</span></label>`,
              ).join('')}</div></fieldset>
              <label class="field"><span>Scadenza (mese e anno scritti sulla scatola)</span>
                <input type="month" name="expires" value="${esc(s.expires ? s.expires.slice(0, 7) : '')}" />
                <small>Vuoto se non scade. Ti avviso 30 giorni prima, 7 giorni prima e quando è scaduta.</small></label>
              <div class="field"><span>Quella in uso</span>${seg('status', [['ok', '✅ C’è'], ['low', '🟠 Sta finendo'], ['out', '🔴 Finita']], s.status)}</div>
              <div class="field"><span>Confezioni di scorta (ancora chiuse)</span>
                <div class="stepper">
                  <button type="button" class="icon-btn" data-do="spare-" aria-label="Una in meno">−</button>
                  <output id="spare-out">${tracked(s) ? s.spare : '—'}</output>
                  <button type="button" class="icon-btn" data-do="spare+" aria-label="Una in più">+</button>
                </div>
                <small>${tracked(s) ? `Quando aprite l'ultima, va da sola nella spesa.` : 'Tocca + per contarle: quando aprite l’ultima, va da sola nella spesa.'}</small></div>
              <div class="field"><span>Tenerne sempre di scorta almeno</span>${seg('min_spare', [['1', '1'], ['2', '2'], ['3', '3']], String(minOf(s)))}</div>
              <label class="field"><span>Controllare</span>
                <select name="check_days" class="select">${CHECK_OPTIONS.map(([d, l]) => `<option value="${d}" ${Number(s.check_days) === d ? 'selected' : ''}>${l}</option>`).join('')}</select>
                <small>${s.last_checked ? `Ultimo controllo: ${esc(DAY_MONTH.format(fromISO(s.last_checked)))}` : 'Mai controllato'}</small></label>
              <div class="field"><span>📷 Foto della confezione</span><div id="supply-photos"></div></div>
              <label class="field"><span>Nota</span><input name="note" value="${esc(s.note || '')}" placeholder="es. dosaggio per 15 kg, sta nell'armadietto del bagno" /></label>
              <p class="form-error" id="supply-error" hidden></p>
              <div class="stack">
                ${tracked(s) && s.spare > 0 ? '<button type="button" class="btn" data-do="open">📦 Ho aperto una confezione nuova</button>' : ''}
                <button type="button" class="btn" data-do="checked">✓ Controllato oggi: è tutto a posto</button>
                <button type="button" class="btn" data-do="rebought">🔄 Ricomprato: una confezione in più</button>
                <button type="button" class="btn" data-do="shop">🛒 Metti nella spesa</button>
              </div>
              <div class="form-actions">
                ${existing ? '<button type="button" class="btn danger" data-do="delete">Elimina</button>' : ''}
                <button type="submit" class="btn primary">${existing ? 'Salva' : 'Aggiungi'}</button>
              </div>
            </form>`;
          const f = body.querySelector('#supply-form');
          const photosBox = body.querySelector('#supply-photos');
          photosBox.innerHTML = stripHTML(s.photos, { editable: true, label: 'Aggiungi' });
          hydrate(photosBox);
          wireStrip(photosBox, {
            get: () => s.photos,
            set: (names) => {
              persist({ photos: names });
              photosBox.innerHTML = stripHTML(s.photos, { editable: true, label: 'Aggiungi' });
              hydrate(photosBox);
            },
          });
          const read = () => {
            const d = new FormData(f);
            s.name = String(d.get('name') || '');
            s.note = String(d.get('note') || '');
            s.check_days = Number(d.get('check_days')) || 30;
            s.expires = endOfMonth(String(d.get('expires') || '')) || null;
          };
          const suggest = () => {
            if (daysTouched) return;
            s.check_days = suggestCheckDays(f.elements.name.value, s.category);
            f.elements.check_days.value = String(s.check_days);
          };
          f.addEventListener('change', (e) => {
            if (e.target.type === 'radio') s[e.target.name] = e.target.name === 'min_spare' ? Number(e.target.value) : e.target.value;
            if (e.target.name === 'check_days') daysTouched = true;
            if (e.target.name === 'category') suggest();
          });
          f.elements.name.addEventListener('input', suggest);
          const need = () => {
            read();
            if (s.name.trim()) return true;
            const err = body.querySelector('#supply-error');
            err.textContent = 'Scrivi cosa è (es. Tachipirina).';
            err.hidden = false;
            f.elements.name.focus();
            return false;
          };
          f.addEventListener('submit', (e) => {
            e.preventDefault();
            if (!need()) return;
            persist();
            close();
          });
          f.addEventListener('click', (e) => {
            const act = e.target.closest('[data-do]')?.dataset.do;
            if (!act) return;
            if (act === 'spare+' || act === 'spare-') {
              s.spare = Math.max(0, (tracked(s) ? s.spare : 0) + (act === 'spare+' ? 1 : -1));
              body.querySelector('#spare-out').textContent = String(s.spare);
              return;
            }
            if (act === 'delete') {
              supplies.remove(existing.id);
              close();
              toast(`${existing.name} eliminato`, { action: 'Annulla', onAction: () => supplies.upsert({ id: existing.id, deleted: false }) });
              return;
            }
            if (!need()) return;
            if (act === 'checked') {
              persist({ last_checked: todayISO(), status: s.status === 'out' ? 'out' : s.status });
              toast('Segnato come controllato ✓');
              close();
            } else if (act === 'open') {
              persist();
              openOne(supplies, shopping, current.id);
              close();
            } else if (act === 'rebought') {
              const spare = (tracked(s) ? s.spare : 0) + 1;
              persist({ status: 'ok', last_checked: todayISO(), spare, expires: s.expires && s.expires < todayISO() ? null : s.expires });
              toast(`Ora ${spare} di scorta. Se è cambiata, scrivi la scadenza`);
              draw();
            } else if (act === 'shop') {
              persist();
              shop(current);
              close();
            }
          });
        }
        draw();
      },
    });
  }

  function seg(name, options, value) {
    return `<div class="seg small" role="radiogroup">${options
      .map(([v, l]) => `<label><input type="radio" name="${name}" value="${esc(v)}" ${v === value ? 'checked' : ''} /><span>${esc(l)}</span></label>`)
      .join('')}</div>`;
  }

  function onClick(e) {
    const chip = e.target.closest('[data-filter]');
    if (chip) {
      filter = chip.dataset.filter;
      return render();
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.closest('[data-id]')?.dataset.id;
    const act = b.dataset.act;
    if (act === 'edit') edit(id);
    else if (act === 'add') edit(null);
    else if (act === 'starter') addStarter();
    else if (act === 'open') openOne(supplies, shopping, id);
    else if (act === 'shop') {
      const s = supplies.get(id);
      if (s) shop(s);
    } else if (act === 'check-all') {
      const list = supplies.all().filter((s) => (filter === 'all' || s.for_whom === filter) && urgency(s).level === 2);
      supplies.upsertMany(list.map((s) => ({ id: s.id, last_checked: todayISO() })));
      toast(`${list.length} ${list.length === 1 ? 'cosa controllata' : 'cose controllate'} ✓`);
    }
  }

  root.addEventListener('click', onClick);
  supplies.addEventListener('change', render);
  render();
  return () => {
    root.removeEventListener('click', onClick);
    supplies.removeEventListener('change', render);
  };
}

