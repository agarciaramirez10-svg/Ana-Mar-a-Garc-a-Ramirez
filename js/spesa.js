// Sezione Spesa: lista condivisa divisa per reparto, prodotti abituali,
// modifica, "nel carrello" e invio della lista.

import { CATEGORIES, CATEGORY_BY_ID, guessCategory, normalize } from './categories.js';
import { prefs, savePrefs } from './store.js';
import { addDays, fromISO, todayISO } from './dates.js';
import { sync } from './sync.js';
import { esc, openSheet, toast } from './ui.js';
import { hydrate, openViewer, stripHTML, wireStrip } from './photos.js';

const STARTER_IDEAS = ['Latte', 'Pane', 'Uova', 'Acqua', 'Frutta', 'Caffè', 'Pasta', 'Carta igienica'];
const UNIT = '(?:kg|g|gr|hg|l|lt|ml|cl|pz|pezzi|conf|confezioni|bottiglie|vasetti)';

/** "2 latte" -> {quantity:"2", name:"latte"}; "mele 1kg" -> {quantity:"1kg", name:"mele"} */
export function parseEntry(text) {
  const t = text.trim().replace(/\s+/g, ' ');
  let m = t.match(new RegExp(`^(\\d+(?:[.,]\\d+)?\\s*${UNIT}?|x\\s?\\d+)\\s+(.+)$`, 'i'));
  if (m) return { quantity: m[1].replace(/\s+/g, ''), name: m[2] };
  m = t.match(new RegExp(`^(.+?)\\s+(x\\s?\\d+|\\d+(?:[.,]\\d+)?\\s*${UNIT}?)$`, 'i'));
  if (m) return { quantity: m[2].replace(/\s+/g, ''), name: m[1] };
  return { quantity: '', name: t };
}

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Mette un prodotto nella lista evitando i doppioni.
 * Ritorna { row, status } con status 'added' | 'exists' | 'updated' | 'restored'.
 */
export function addToShopping(items, text, category, { note = null } = {}) {
  const { name, quantity } = parseEntry(text);
  if (!name) return null;
  const key = normalize(name);
  const all = items.all();
  const open = all.find((i) => !i.done && normalize(i.name) === key);
  if (open) {
    if (quantity && quantity !== open.quantity) return { row: items.upsert({ id: open.id, quantity }), status: 'updated' };
    return { row: open, status: 'exists' };
  }
  const inCart = all.find((i) => i.done && normalize(i.name) === key);
  if (inCart) {
    const row = items.upsert({ id: inCart.id, done: false, quantity: quantity || inCart.quantity });
    sync.notify('shopping', row.id);
    return { row, status: 'restored' };
  }
  const row = items.upsert({
    name: capitalize(name),
    quantity: quantity || null,
    category: category || guessCategory(name),
    note,
    done: false,
    added_by: prefs.displayName || null,
  });
  sync.notify('shopping', row.id);
  return { row, status: 'added' };
}

/** Storico: quante volte ogni prodotto è stato messo in lista (anche quelli già comprati). */
/**
 * Previsioni: per ogni prodotto messo in lista almeno 3 volte (in giorni
 * diversi) calcola ogni quanti giorni serve di solito. Se è passato quasi
 * quel tempo e non è già in lista, probabilmente sta finendo.
 */
export function predictions(items, today = todayISO()) {
  const byKey = new Map();
  for (const it of items.everything()) {
    const key = normalize(it.name);
    if (!key || !it.created_at) continue;
    const day = it.created_at.slice(0, 10);
    const h = byKey.get(key) || { key, name: it.name, category: it.category, days: new Set() };
    h.days.add(day);
    if (day >= [...h.days].sort().pop()) Object.assign(h, { name: it.name, category: it.category });
    byKey.set(key, h);
  }
  const open = new Set(items.all().filter((i) => !i.done).map((i) => normalize(i.name)));
  const out = [];
  for (const h of byKey.values()) {
    if (open.has(h.key)) continue;
    const days = [...h.days].sort();
    if (days.length < 3) continue;
    const gaps = days.slice(1).map((d, i) => Math.round((fromISO(d) - fromISO(days[i])) / 864e5)).sort((a, b) => a - b);
    const every = gaps[Math.floor(gaps.length / 2)]; // mediana: non si fa ingannare da una settimana strana
    if (every < 2) continue;
    const since = Math.round((fromISO(today) - fromISO(days[days.length - 1])) / 864e5);
    if (since >= Math.round(every * 0.85) && since <= every * 3) out.push({ ...h, every, since, ratio: since / every });
  }
  return out.sort((a, b) => b.ratio - a.ratio).slice(0, 10);
}

function history(items) {
  const map = new Map();
  for (const it of items.everything()) {
    const key = normalize(it.name);
    if (!key) continue;
    const h = map.get(key) || { key, name: it.name, category: it.category, count: 0, last: 0 };
    h.count += 1;
    const t = Date.parse(it.created_at) || 0;
    if (t >= h.last) Object.assign(h, { last: t, name: it.name, category: it.category });
    map.set(key, h);
  }
  return [...map.values()];
}

export function mountSpesa(root, items, { setSubtitle, onTaken }) {
  root.innerHTML = `
    <form class="addbar" id="add-form" autocomplete="off">
      <input id="add-input" type="text" inputmode="text" enterkeyhint="done" autocapitalize="sentences"
        placeholder="Aggiungi… (es. 2 latte)" aria-label="Prodotto da aggiungere" />
      <button class="add-btn" type="submit" aria-label="Aggiungi">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>
      </button>
      <ul class="suggest" id="suggest" hidden></ul>
    </form>
    <section id="shop-mode"></section>
    <section id="smart" class="smart"></section>
    <section id="habits" class="habits"></section>
    <section id="list"></section>`;

  const form = root.querySelector('#add-form');
  const input = root.querySelector('#add-input');
  const suggest = root.querySelector('#suggest');
  const habits = root.querySelector('#habits');
  const smart = root.querySelector('#smart');
  const shopBox = root.querySelector('#shop-mode');

  // ---- 🛒 modalità supermercato ----

  let wakeLock = null;
  const inStore = () => Boolean(prefs.shopMode?.since);

  async function keepAwake(on) {
    try {
      if (on && !wakeLock && navigator.wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener?.('release', () => (wakeLock = null));
      } else if (!on && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch {
      /* lo schermo può spegnersi: non è grave */
    }
  }
  const onVisible = () => document.visibilityState === 'visible' && inStore() && keepAwake(true);
  document.addEventListener('visibilitychange', onVisible);

  function renderShopMode() {
    root.classList.toggle('in-store', inStore());
    if (!inStore()) {
      shopBox.innerHTML = `<button type="button" class="store-start" data-store="start"><span aria-hidden="true">🛒</span> Sono al supermercato</button>`;
      return;
    }
    const mins = Math.max(0, Math.round((Date.now() - Date.parse(prefs.shopMode.since)) / 60000));
    const left = items.all().filter((i) => !i.done).length;
    shopBox.innerHTML = `
      <div class="store-banner">
        <span><b>🛒 Al supermercato</b><br /><small>${left ? `${left} da prendere` : 'Preso tutto 🎉'} · da ${mins < 1 ? 'adesso' : `${mins} min`}. Le cose che aggiunge l'altra compaiono con ✨.</small></span>
        <button type="button" class="btn" data-store="end">Ho finito</button>
      </div>`;
  }

  shopBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-store]');
    if (!b) return;
    if (b.dataset.store === 'start') {
      savePrefs({ shopMode: { since: new Date().toISOString() } });
      keepAwake(true);
      sync.ping('shop_start');
      toast("Buona spesa! Ho avvisato l'altra: se le serve qualcosa lo vedi subito qui");
    } else {
      const done = items.all().filter((i) => i.done);
      savePrefs({ shopMode: null });
      keepAwake(false);
      if (done.length) items.upsertMany(done.map((i) => ({ id: i.id, deleted: true })));
      sync.ping('shop_end', { count: done.length });
      toast(done.length ? `Spesa finita: ${done.length} ${done.length === 1 ? 'prodotto' : 'prodotti'} presi ✓` : 'Modalità supermercato chiusa', {
        ...(done.length ? { action: 'Annulla', onAction: () => items.upsertMany(done.map((i) => ({ id: i.id, deleted: false }))) } : {}),
      });
    }
    render();
  });
  if (inStore()) keepAwake(true);

  // ---- previsioni: "forse sta finendo" (e, se scelto, aggiunta automatica) ----

  let autoBusy = false;

  function renderSmart() {
    const list = predictions(items);
    const auto = Boolean(prefs.autoShopping);
    if (auto && list.length && !autoBusy) {
      // aggiunge da solo, al massimo una volta al giorno per prodotto
      const done = { ...(prefs.autoAdded || {}) };
      const today = todayISO();
      const fresh = list.filter((p) => done[p.key] !== today);
      if (fresh.length) {
        for (const p of fresh) done[p.key] = today;
        savePrefs({ autoAdded: done });
        autoBusy = true; // ogni aggiunta ridisegna la lista: evitiamo di rientrare qui
        try {
          for (const p of fresh) addToShopping(items, p.name, p.category);
        } finally {
          autoBusy = false;
        }
        toast(`✨ Aggiunti da soli: ${fresh.map((p) => p.name).join(', ')}`, { duration: 5000 });
        return; // la lista cambia e si ridisegna da sola
      }
    }
    smart.hidden = !list.length && !auto;
    smart.innerHTML = `
      <div class="smart-head">
        <h3 class="section-label">✨ Forse sta finendo</h3>
        <label class="toggle mini"><span>Aggiungi da solo</span><input type="checkbox" id="auto-shop" ${auto ? 'checked' : ''} /><i aria-hidden="true"></i></label>
      </div>
      ${list.length
        ? `<div class="chips wrap">${list
            .map((p) => `<button type="button" class="chip smart-chip" data-name="${esc(p.name)}" data-cat="${esc(p.category || '')}"><span aria-hidden="true">+</span> ${esc(p.name)} <small>ogni ~${p.every} gg</small></button>`)
            .join('')}</div>
          ${list.length > 1 ? '<button type="button" class="link-btn" data-smart-all>Aggiungi tutti</button>' : ''}`
        : '<p class="hint">Niente per ora: l\'app impara ogni quanto comprate le cose e ve le propone qui.</p>'}`;
  }

  smart.addEventListener('click', (e) => {
    const chip = e.target.closest('.smart-chip');
    if (chip) return add(chip.dataset.name, chip.dataset.cat || undefined);
    if (e.target.closest('[data-smart-all]')) {
      const list = predictions(items);
      for (const p of list) addToShopping(items, p.name, p.category);
      toast(`${list.length} prodotti aggiunti alla lista`);
    }
  });
  smart.addEventListener('change', (e) => {
    if (e.target.id !== 'auto-shop') return;
    savePrefs({ autoShopping: e.target.checked });
    toast(e.target.checked ? 'Da ora aggiungo da solo quello che sta finendo ✨' : 'Ok, li propongo soltanto');
    renderSmart();
  });
  const list = root.querySelector('#list');

  const activeKeys = () => new Set(items.all().filter((i) => !i.done).map((i) => normalize(i.name)));

  function add(text, category) {
    const r = addToShopping(items, text, category);
    if (!r) return;
    if (r.status === 'exists') toast(`${r.row.name} è già in lista`);
    if (r.status === 'updated') toast(`${r.row.name}: quantità aggiornata`);
    flash(r.row.id);
  }

  function flash(id) {
    requestAnimationFrame(() => {
      const el = list.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (!el) return;
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  // ---- inserimento e suggerimenti ----

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    add(input.value);
    input.value = '';
    renderSuggest();
  });

  function renderSuggest() {
    const q = normalize(parseEntry(input.value).name);
    if (!q) {
      suggest.hidden = true;
      return;
    }
    const active = activeKeys();
    const matches = history(items)
      .filter((h) => !active.has(h.key) && h.key !== q && h.key.includes(q))
      .sort((a, b) => (b.key.startsWith(q) - a.key.startsWith(q)) || b.count - a.count)
      .slice(0, 5);
    suggest.innerHTML = matches
      .map((h) => `<li><button type="button" data-name="${esc(h.name)}" data-cat="${esc(h.category)}">${CATEGORY_BY_ID[h.category]?.emoji || '🛒'} ${esc(h.name)}</button></li>`)
      .join('');
    suggest.hidden = !matches.length;
  }

  input.addEventListener('input', renderSuggest);
  input.addEventListener('blur', () => setTimeout(() => (suggest.hidden = true), 150));
  suggest.addEventListener('pointerdown', (e) => e.preventDefault()); // non perdere il focus
  suggest.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const { quantity } = parseEntry(input.value);
    add(quantity ? `${quantity} ${b.dataset.name}` : b.dataset.name, b.dataset.cat);
    input.value = '';
    renderSuggest();
  });

  // ---- prodotti abituali ----

  function renderHabits() {
    const active = activeKeys();
    const hist = history(items);
    const predicted = new Set(predictions(items).map((p) => p.key)); // già proposti sopra
    let chips;
    let title;
    if (hist.length) {
      title = 'Abituali';
      chips = hist
        .filter((h) => !active.has(h.key) && !predicted.has(h.key))
        .sort((a, b) => b.count - a.count || b.last - a.last)
        .slice(0, 12)
        .map((h) => ({ name: h.name, cat: h.category }));
    } else {
      title = 'Idee rapide';
      chips = STARTER_IDEAS.map((name) => ({ name, cat: guessCategory(name) }));
    }
    habits.hidden = !chips.length;
    habits.innerHTML = `
      <h3 class="section-label">${title}</h3>
      <div class="chips">${chips
        .map((c) => `<button type="button" class="chip" data-name="${esc(c.name)}" data-cat="${esc(c.cat)}"><span aria-hidden="true">+</span> ${esc(c.name)}</button>`)
        .join('')}</div>`;
  }

  habits.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (b) add(b.dataset.name, b.dataset.cat);
  });

  // ---- lista ----

  function itemHTML(it) {
    const meta = [it.note, it.added_by && it.added_by !== prefs.displayName ? `da ${it.added_by}` : ''].filter(Boolean).join(' · ');
    // in negozio: le cose aggiunte dall'altra dopo l'inizio della spesa
    const fresh = inStore() && !it.done && it.created_at > prefs.shopMode.since && it.added_by !== prefs.displayName;
    return `
      <li class="item${it.done ? ' done' : ''}${fresh ? ' fresh' : ''}" data-id="${esc(it.id)}">
        <button type="button" class="check" data-action="toggle" aria-label="${it.done ? 'Rimetti in lista' : 'Preso'}: ${esc(it.name)}" aria-pressed="${it.done}">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button type="button" class="item-body" data-action="edit">
          <span class="item-line"><span class="item-name">${esc(it.name)}</span>${it.quantity ? `<span class="qty">${esc(it.quantity)}</span>` : ''}</span>
          ${meta ? `<span class="item-meta">${esc(meta)}</span>` : ''}
        </button>
        ${it.photos?.length ? `<button type="button" class="row-ph" data-action="photo" data-photo="${esc(it.photos[0])}" aria-label="Foto di ${esc(it.name)}"><img alt="" data-name="${esc(it.photos[0])}" />${it.photos.length > 1 ? `<span>${it.photos.length}</span>` : ''}</button>` : ''}
      </li>`;
  }

  function render() {
    const all = items.all();
    const open = all.filter((i) => !i.done);
    const done = all.filter((i) => i.done).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));

    setSubtitle(open.length ? `${open.length} ${open.length === 1 ? 'prodotto' : 'prodotti'} da comprare` : all.length ? 'Tutto preso 🎉' : 'La lista è vuota');

    const groups = CATEGORIES.map((c) => ({
      ...c,
      items: open.filter((i) => (CATEGORY_BY_ID[i.category] ? i.category : 'altro') === c.id).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)),
    })).filter((g) => g.items.length);

    let html = '';
    if (!all.length) {
      html = `
        <div class="empty">
          <div class="empty-icon" aria-hidden="true">🧺</div>
          <p><b>Lista vuota.</b> Scrivi qui sopra cosa manca in casa, oppure tocca un'idea rapida.</p>
          <p class="hint">Puoi scrivere anche la quantità: <i>2 latte</i>, <i>mele 1kg</i>.</p>
        </div>`;
    }
    for (const g of groups) {
      html += `
        <section class="group">
          <h3 class="group-title"><span aria-hidden="true">${g.emoji}</span> ${esc(g.label)} <span class="count">${g.items.length}</span></h3>
          <ul class="items">${g.items.map(itemHTML).join('')}</ul>
        </section>`;
    }
    if (done.length) {
      html += `
        <section class="group cart">
          <div class="cart-head">
            <h3 class="group-title"><span aria-hidden="true">✅</span> Nel carrello <span class="count">${done.length}</span></h3>
            <button type="button" class="link-btn" data-action="clear">Svuota</button>
          </div>
          <ul class="items">${done.map(itemHTML).join('')}</ul>
        </section>`;
    }
    if (open.length) {
      html += `<button type="button" class="share-btn" data-action="share">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>
        Invia la lista</button>`;
    }
    list.innerHTML = html;
    hydrate(list);
    renderHabits();
    renderSmart();
    renderShopMode();
  }

  list.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.closest('[data-id]')?.dataset.id;
    const action = btn.dataset.action;
    if (action === 'toggle') {
      const it = items.get(id);
      if (it) {
        items.upsert({ id, done: !it.done });
        onTaken?.(it, !it.done); // es. aggiorna le scorte di casa
      }
    } else if (action === 'edit') {
      editItem(id);
    } else if (action === 'photo') {
      openViewer(btn.dataset.photo);
    } else if (action === 'clear') {
      clearCart();
    } else if (action === 'share') {
      shareList();
    }
  });

  function clearCart() {
    const done = items.all().filter((i) => i.done);
    items.upsertMany(done.map((i) => ({ id: i.id, deleted: true })));
    toast(`${done.length} ${done.length === 1 ? 'prodotto tolto' : 'prodotti tolti'} dalla lista`, {
      action: 'Annulla',
      onAction: () => items.upsertMany(done.map((i) => ({ id: i.id, deleted: false }))),
    });
  }

  async function shareList() {
    const open = items.all().filter((i) => !i.done);
    const lines = [];
    for (const c of CATEGORIES) {
      const g = open.filter((i) => (CATEGORY_BY_ID[i.category] ? i.category : 'altro') === c.id);
      if (!g.length) continue;
      lines.push(`${c.emoji} ${c.label}`);
      for (const i of g) lines.push(`• ${i.name}${i.quantity ? ` (${i.quantity})` : ''}${i.note ? ` – ${i.note}` : ''}`);
      lines.push('');
    }
    const text = `🛒 Lista della spesa\n\n${lines.join('\n').trim()}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        toast('Lista copiata: incollala dove vuoi');
      }
    } catch (err) {
      if (err?.name !== 'AbortError') toast('Non sono riuscito a condividere la lista');
    }
  }

  function editItem(id) {
    const it = items.get(id);
    if (!it) return;
    openSheet({
      title: 'Modifica prodotto',
      render(body, close) {
        body.innerHTML = `
          <form class="form" id="edit-form">
            <label class="field"><span>Prodotto</span>
              <input name="name" value="${esc(it.name)}" required autocapitalize="sentences" /></label>
            <label class="field"><span>Quantità</span>
              <input name="quantity" value="${esc(it.quantity || '')}" placeholder="es. 2, 500g, 1 conf" /></label>
            <label class="field"><span>Nota</span>
              <input name="note" value="${esc(it.note || '')}" placeholder="es. senza lattosio, marca preferita…" /></label>
            <fieldset class="field"><legend>Reparto</legend>
              <div class="cat-grid">${CATEGORIES.map(
                (c) => `<label class="cat-opt"><input type="radio" name="category" value="${c.id}" ${(CATEGORY_BY_ID[it.category] ? it.category : 'altro') === c.id ? 'checked' : ''} />
                  <span><span aria-hidden="true">${c.emoji}</span> ${esc(c.label)}</span></label>`,
              ).join('')}</div>
            </fieldset>
            <div class="field"><span>Foto</span><div id="item-photos"></div><small>Per esempio la marca giusta o la confezione da comprare.</small></div>
            ${it.added_by ? `<p class="hint">Aggiunto da ${esc(it.added_by)}</p>` : ''}
            <div class="form-actions">
              <button type="button" class="btn danger" id="delete-btn">Elimina</button>
              <button type="submit" class="btn primary">Salva</button>
            </div>
          </form>`;
        const f = body.querySelector('#edit-form');
        const photosBox = body.querySelector('#item-photos');
        let photos = [...(it.photos || [])];
        const drawPhotos = () => {
          photosBox.innerHTML = stripHTML(photos, { editable: true, label: 'Aggiungi' });
          hydrate(photosBox);
        };
        wireStrip(photosBox, {
          get: () => photos,
          set: (names) => {
            photos = names;
            items.upsert({ id, photos }); // le foto si salvano subito
            drawPhotos();
          },
        });
        drawPhotos();
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          const d = new FormData(f);
          const name = String(d.get('name')).trim();
          if (!name) return;
          items.upsert({
            id,
            name: capitalize(name),
            quantity: String(d.get('quantity')).trim() || null,
            note: String(d.get('note')).trim() || null,
            category: d.get('category') || 'altro',
          });
          close();
        });
        body.querySelector('#delete-btn').addEventListener('click', () => {
          items.remove(id);
          close();
          toast(`${it.name} eliminato`, { action: 'Annulla', onAction: () => items.upsert({ id, deleted: false }) });
        });
      },
    });
  }

  items.addEventListener('change', render);
  render();
  return () => {
    items.removeEventListener('change', render);
    document.removeEventListener('visibilitychange', onVisible);
    keepAwake(false);
  };
}
