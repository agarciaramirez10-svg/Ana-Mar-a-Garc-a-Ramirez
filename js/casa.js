// Sezione Casa: riparazioni divise per stanza. Ogni riparazione ha le cose da
// fare e le cose da comprare (che si possono mandare nella lista della spesa).

import { guessCategory, normalize } from './categories.js';
import { capitalize, when } from './dates.js';
import { addToShopping } from './spesa.js';
import { prefs, stableId, uuid } from './store.js';
import { esc, openSheet, toast } from './ui.js';
import { hydrate, openViewer, stripHTML, wireStrip } from './photos.js';

const DEFAULT_ROOMS = [
  ['Cucina', '🍳'],
  ['Soggiorno', '🛋️'],
  ['Bagno', '🛁'],
  ['Camera Ana e Alis', '🛏️'],
  ['Camera Yaney', '🛏️'],
  ['Balcone', '🪴'],
  ['Tutta la casa', '🏠'],
];

// Elenco standard proposto quando si aggiunge una stanza.
const STANDARD_ROOMS = [
  'Ingresso', 'Corridoio', 'Ripostiglio', 'Studio', 'Secondo bagno', 'Lavanderia',
  'Cameretta', 'Sala da pranzo', 'Terrazzo', 'Giardino', 'Garage', 'Cantina', 'Soffitta',
];

const EMOJIS = ['🍳', '🛋️', '🛁', '🚿', '🛏️', '🧸', '🪴', '☀️', '🚪', '🧹', '💻', '🧺', '🚗', '📦', '🌳', '🍽️', '🏠', '🔧'];

const EMOJI_RULES = [
  [/cucina/, '🍳'], [/pranzo/, '🍽️'], [/soggiorno|salotto|sala/, '🛋️'], [/bagno/, '🛁'], [/camera|letto/, '🛏️'],
  [/cameretta|bimb/, '🧸'], [/balcon|veranda/, '🪴'], [/terrazz/, '☀️'], [/ingresso|corridoio/, '🚪'],
  [/ripostiglio|sgabuzzino/, '🧹'], [/studio|ufficio/, '💻'], [/lavanderia/, '🧺'], [/garage|box/, '🚗'],
  [/cantina|soffitta/, '📦'], [/giardino|cortile/, '🌳'], [/casa/, '🏠'],
];

const roomEmoji = (name) => EMOJI_RULES.find(([re]) => re.test(normalize(name)))?.[1] || '🔧';

export function seedRooms(rooms) {
  if (rooms.everything().length) return;
  rooms.seed(DEFAULT_ROOMS.map(([name, emoji], i) => ({ id: stableId(`room:${normalize(name)}`), name, emoji, sort: i })));
}

const sortRooms = (list) => list.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));
const openTodos = (r) => (r.todos || []).filter((t) => !t.done).length;
const openBuys = (r) => (r.to_buy || []).filter((t) => !t.done).length;

function progressText(r) {
  const parts = [];
  const todos = r.todos || [];
  const buys = r.to_buy || [];
  if (todos.length) parts.push(`${todos.filter((t) => t.done).length}/${todos.length} fatte`);
  if (openBuys(r)) parts.push(`${openBuys(r)} da comprare`);
  return parts.join(' · ');
}

export function mountCasa(root, { rooms, repairs, shopping }, { setSubtitle, setTitle }, roomId) {
  seedRooms(rooms);
  let showDone = false;

  function render() {
    const room = roomId ? rooms.get(roomId) : null;
    if (roomId && !room) {
      location.hash = '#casa';
      return;
    }
    if (room) renderRoom(room);
    else renderHome();
  }

  // ---------------------------------------------------------------- elenco stanze

  function renderHome() {
    setTitle('Casa');
    const open = repairs.all().filter((r) => !r.done);
    const buys = open.reduce((n, r) => n + openBuys(r), 0);
    setSubtitle(open.length ? `${open.length} ${open.length === 1 ? 'riparazione' : 'riparazioni'} da fare${buys ? ` · ${buys} cose da comprare` : ''}` : 'Nessuna riparazione in sospeso');

    const list = sortRooms(rooms.all());
    root.innerHTML = `
      <ul class="rooms">
        ${list
          .map((room) => {
            const rs = open.filter((r) => r.room_id === room.id);
            return `
              <li><a class="room-card" href="#casa/${esc(room.id)}">
                <span class="room-emoji" aria-hidden="true">${esc(room.emoji || '🔧')}</span>
                <span class="room-main">
                  <span class="item-name">${esc(room.name)}</span>
                  <span class="item-meta">${rs.length ? esc(rs.slice(0, 2).map((r) => r.title).join(', ') + (rs.length > 2 ? '…' : '')) : 'Tutto a posto'}</span>
                </span>
                ${rs.length ? `<span class="badge">${rs.length}</span>` : ''}
                <span class="chev" aria-hidden="true">›</span>
              </a></li>`;
          })
          .join('')}
      </ul>
      ${buys ? `<button type="button" class="btn wide" id="all-buys">🛒 Tutte le cose da comprare nella spesa (${buys})</button>` : ''}
      <button type="button" class="share-btn" id="add-room">+ Aggiungi una stanza</button>`;

    root.querySelector('#add-room').addEventListener('click', () => editRoom(null));
    root.querySelector('#all-buys')?.addEventListener('click', () => sendBuys(open));
  }

  // ---------------------------------------------------------------- una stanza

  function renderRoom(room) {
    setTitle(room.name);
    const rs = repairs.all().filter((r) => r.room_id === room.id);
    const open = rs.filter((r) => !r.done).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    const done = rs.filter((r) => r.done).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    setSubtitle(open.length ? `${open.length} da fare` : 'Tutto a posto ✨');

    const card = (r) => {
      const p = progressText(r);
      return `
        <li class="repair${r.done ? ' done' : ''}" data-id="${esc(r.id)}">
          <button type="button" class="repair-body" data-action="open">
            <span class="item-name">${esc(r.title)}</span>
            ${p || r.note ? `<span class="item-meta">${esc([p, r.note].filter(Boolean).join(' · '))}</span>` : ''}
          </button>
          ${r.photos?.length ? `<button type="button" class="row-ph" data-photo="${esc(r.photos[0])}" aria-label="Foto di ${esc(r.title)}"><img alt="" data-name="${esc(r.photos[0])}" />${r.photos.length > 1 ? `<span>${r.photos.length}</span>` : ''}</button>` : ''}
          <span class="chev" aria-hidden="true">›</span>
        </li>`;
    };

    root.innerHTML = `
      <div class="room-head">
        <a href="#casa" class="back-link">‹ Tutte le stanze</a>
        <button type="button" class="link-btn" id="edit-room">Modifica stanza</button>
      </div>
      <form class="addbar" id="add-repair" autocomplete="off">
        <input name="title" placeholder="Nuova riparazione… (es. rubinetto che perde)" enterkeyhint="done" autocapitalize="sentences" aria-label="Nuova riparazione" />
        <button class="add-btn" type="submit" aria-label="Aggiungi">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>
        </button>
      </form>
      ${open.length ? `<ul class="items repairs">${open.map(card).join('')}</ul>` : `
        <div class="empty small"><div class="empty-icon" aria-hidden="true">${esc(room.emoji || '🔧')}</div>
        <p><b>Nessuna riparazione qui.</b></p><p>Scrivi qui sopra cosa c'è da sistemare: poi potrai aggiungere le cose da fare e quelle da comprare.</p></div>`}
      ${done.length ? `
        <button type="button" class="link-btn past-toggle" id="toggle-done">${showDone ? 'Nascondi' : 'Mostra'} le riparazioni completate (${done.length})</button>
        ${showDone ? `<ul class="items repairs">${done.map(card).join('')}</ul>` : ''}` : ''}`;

    root.querySelector('#edit-room').addEventListener('click', () => editRoom(room));
    root.querySelector('#toggle-done')?.addEventListener('click', () => {
      showDone = !showDone;
      render();
    });
    root.querySelector('#add-repair').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = e.target.elements.title;
      const title = capitalize(input.value.trim());
      if (!title) return;
      const r = repairs.upsert({ room_id: room.id, title, note: null, todos: [], to_buy: [], done: false, created_by: prefs.displayName || null });
      input.value = '';
      editRepair(r.id);
    });
    root.querySelectorAll('[data-action=open]').forEach((b) =>
      b.addEventListener('click', () => editRepair(b.closest('[data-id]').dataset.id)),
    );
    root.querySelectorAll('.row-ph').forEach((b) => b.addEventListener('click', () => openViewer(b.dataset.photo)));
    hydrate(root);
  }

  // ---------------------------------------------------------------- spesa

  function sendBuys(list) {
    let added = 0;
    let total = 0;
    for (const r of list) {
      for (const t of r.to_buy || []) {
        if (t.done) continue;
        total += 1;
        const cat = guessCategory(t.text);
        const res = addToShopping(shopping, t.text, cat === 'altro' ? 'casa' : cat, { note: `per: ${r.title}` });
        if (res && res.status !== 'exists') added += 1;
      }
    }
    if (!total) toast('Niente da comprare');
    else if (!added) toast('È già tutto nella lista della spesa');
    else toast(`${added} ${added === 1 ? 'cosa aggiunta' : 'cose aggiunte'} alla spesa`);
  }

  // ---------------------------------------------------------------- scheda riparazione

  function editRepair(id) {
    const start = repairs.get(id);
    if (!start) return;
    // copia di lavoro: ogni modifica viene salvata subito
    const draft = { ...start, todos: [...(start.todos || [])], to_buy: [...(start.to_buy || [])], photos: [...(start.photos || [])] };
    const save = (patch = {}) => {
      Object.assign(draft, patch);
      repairs.upsert({ id, title: draft.title, note: draft.note, todos: draft.todos, to_buy: draft.to_buy, photos: draft.photos, done: draft.done, room_id: draft.room_id });
    };

    openSheet({
      title: 'Riparazione',
      render(body, close) {
        const listHTML = (key, items, placeholder) => `
          <ul class="checklist" data-list="${key}">
            ${items
              .map(
                (t, i) => `
              <li class="${t.done ? 'done' : ''}">
                <button type="button" class="check small" data-toggle="${i}" aria-pressed="${t.done}" aria-label="${t.done ? 'Da rifare' : 'Fatto'}: ${esc(t.text)}">
                  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
                <span class="check-text">${esc(t.text)}</span>
                <button type="button" class="x-btn" data-del="${i}" aria-label="Togli ${esc(t.text)}">×</button>
              </li>`,
              )
              .join('')}
          </ul>
          <div class="inline-add">
            <input data-add="${key}" placeholder="${esc(placeholder)}" enterkeyhint="done" autocapitalize="sentences" aria-label="${esc(placeholder)}" />
            <button type="button" class="btn" data-add-btn="${key}">Aggiungi</button>
          </div>`;

        function draw() {
          const roomOptions = sortRooms(rooms.all())
            .map((r) => `<option value="${esc(r.id)}" ${r.id === draft.room_id ? 'selected' : ''}>${esc(r.emoji || '')} ${esc(r.name)}</option>`)
            .join('');
          body.innerHTML = `
            <div class="form">
              <label class="field"><span>Cosa c'è da sistemare</span>
                <input id="r-title" value="${esc(draft.title)}" autocapitalize="sentences" /></label>
              <label class="field"><span>Stanza</span>
                <select id="r-room" class="select">${roomOptions}</select></label>
              <section class="field">
                <span>🔧 Cose da fare</span>
                ${listHTML('todos', draft.todos, 'es. smontare il rubinetto')}
              </section>
              <section class="field">
                <span>🛒 Cose da comprare</span>
                ${listHTML('to_buy', draft.to_buy, 'es. guarnizione 1/2"')}
                ${draft.to_buy.some((t) => !t.done) ? '<button type="button" class="btn" id="r-shop">🛒 Manda nella lista della spesa</button>' : ''}
              </section>
              <div class="field"><span>📷 Foto</span><div id="r-photos"></div><small>Il guasto, il pezzo da ricomprare, un'etichetta…</small></div>
              <label class="field"><span>Note</span>
                <textarea id="r-note" class="textarea" rows="2" placeholder="es. chiamare l'idraulico se non basta">${esc(draft.note || '')}</textarea></label>
              <p class="hint">${draft.created_by ? `Aggiunta da ${esc(draft.created_by)} ` : 'Aggiunta '}${esc(when(draft.created_at))}</p>
              <div class="form-actions">
                <button type="button" class="btn danger" id="r-delete">Elimina</button>
                <button type="button" class="btn primary" id="r-done">${draft.done ? 'Riapri' : '✓ Riparazione fatta'}</button>
              </div>
            </div>`;
          wire();
        }

        function addTo(key) {
          const input = body.querySelector(`[data-add="${key}"]`);
          const parts = input.value.split(',').map((x) => x.trim()).filter(Boolean);
          if (!parts.length) return;
          for (const text of parts) draft[key].push({ id: uuid(), text: capitalize(text), done: false });
          save();
          draw();
          body.querySelector(`[data-add="${key}"]`).focus();
        }

        function wire() {
          const photosBox = body.querySelector('#r-photos');
          photosBox.innerHTML = stripHTML(draft.photos, { editable: true, label: 'Aggiungi' });
          hydrate(photosBox);
          wireStrip(photosBox, {
            get: () => draft.photos,
            set: (names) => {
              save({ photos: names });
              photosBox.innerHTML = stripHTML(draft.photos, { editable: true, label: 'Aggiungi' });
              hydrate(photosBox);
            },
          });
          body.querySelector('#r-title').addEventListener('change', (e) => {
            const v = capitalize(e.target.value.trim());
            if (v) save({ title: v });
          });
          body.querySelector('#r-note').addEventListener('change', (e) => save({ note: e.target.value.trim() || null }));
          body.querySelector('#r-room').addEventListener('change', (e) => {
            save({ room_id: e.target.value });
            toast('Spostata in un\'altra stanza');
          });
          for (const ul of body.querySelectorAll('.checklist')) {
            const key = ul.dataset.list;
            ul.addEventListener('click', (e) => {
              const tog = e.target.closest('[data-toggle]');
              const del = e.target.closest('[data-del]');
              if (tog) {
                const i = Number(tog.dataset.toggle);
                draft[key] = draft[key].map((t, j) => (j === i ? { ...t, done: !t.done } : t));
              } else if (del) {
                draft[key] = draft[key].filter((_, j) => j !== Number(del.dataset.del));
              } else return;
              save();
              draw();
            });
          }
          for (const input of body.querySelectorAll('[data-add]')) {
            input.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addTo(input.dataset.add);
              }
            });
          }
          for (const b of body.querySelectorAll('[data-add-btn]')) b.addEventListener('click', () => addTo(b.dataset.addBtn));
          body.querySelector('#r-shop')?.addEventListener('click', () => sendBuys([draft]));
          body.querySelector('#r-done').addEventListener('click', () => {
            save({ done: !draft.done });
            if (draft.done) {
              close();
              toast('Riparazione completata 🎉', { action: 'Annulla', onAction: () => repairs.upsert({ id, done: false }) });
            } else draw();
          });
          body.querySelector('#r-delete').addEventListener('click', () => {
            repairs.remove(id);
            close();
            toast('Riparazione eliminata', { action: 'Annulla', onAction: () => repairs.upsert({ id, deleted: false }) });
          });
        }

        draw();
      },
    });
  }

  // ---------------------------------------------------------------- stanze

  function editRoom(room) {
    let emoji = room?.emoji || null;
    openSheet({
      title: room ? 'Modifica stanza' : 'Nuova stanza',
      render(body, close) {
        const existing = new Set(rooms.all().map((r) => normalize(r.name)));
        const suggestions = room ? [] : STANDARD_ROOMS.filter((n) => !existing.has(normalize(n)));
        body.innerHTML = `
          <form class="form" id="room-form">
            ${suggestions.length ? `<div><h3 class="section-label">Scegli dall'elenco</h3><div class="chips wrap">${suggestions
              .map((n) => `<button type="button" class="chip" data-suggest="${esc(n)}">${roomEmoji(n)} ${esc(n)}</button>`)
              .join('')}</div></div>` : ''}
            <label class="field"><span>${room ? 'Nome' : 'Oppure scrivi il nome'}</span>
              <input name="name" value="${esc(room?.name || '')}" placeholder="es. Cameretta" autocapitalize="sentences" required /></label>
            <fieldset class="field"><legend>Icona</legend>
              <div class="emoji-grid">${EMOJIS.map((e) => `<button type="button" class="emoji-opt" data-emoji="${e}" aria-pressed="false">${e}</button>`).join('')}</div>
            </fieldset>
            <div class="form-actions">
              ${room ? '<button type="button" class="btn danger" id="room-delete">Elimina stanza</button>' : ''}
              <button type="submit" class="btn primary">${room ? 'Salva' : 'Aggiungi'}</button>
            </div>
          </form>`;
        const f = body.querySelector('#room-form');
        const nameInput = f.elements.name;
        const paint = () => {
          const current = emoji || roomEmoji(nameInput.value);
          for (const b of body.querySelectorAll('.emoji-opt')) b.setAttribute('aria-pressed', String(b.dataset.emoji === current));
        };
        nameInput.addEventListener('input', paint);
        body.querySelector('.emoji-grid').addEventListener('click', (e) => {
          const b = e.target.closest('[data-emoji]');
          if (!b) return;
          emoji = b.dataset.emoji;
          paint();
        });

        const create = (name) => {
          const sort = Math.max(-1, ...rooms.all().map((r) => r.sort ?? 0)) + 1;
          rooms.upsert({ name, emoji: emoji || roomEmoji(name), sort });
          close();
          toast(`${name} aggiunta`);
        };

        body.querySelectorAll('[data-suggest]').forEach((b) => b.addEventListener('click', () => create(b.dataset.suggest)));
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          const name = capitalize(nameInput.value.trim());
          if (!name) return;
          if (room) {
            rooms.upsert({ id: room.id, name, emoji: emoji || roomEmoji(name) });
            close();
          } else create(name);
        });
        body.querySelector('#room-delete')?.addEventListener('click', () => {
          const inside = repairs.all().filter((r) => r.room_id === room.id);
          if (inside.length && !confirm(`In "${room.name}" ci sono ${inside.length} riparazioni: verranno eliminate anche quelle. Continuare?`)) return;
          rooms.remove(room.id);
          repairs.upsertMany(inside.map((r) => ({ id: r.id, deleted: true })));
          close();
          location.hash = '#casa';
          toast(`${room.name} eliminata`, {
            action: 'Annulla',
            onAction: () => {
              rooms.upsert({ id: room.id, deleted: false });
              repairs.upsertMany(inside.map((r) => ({ id: r.id, deleted: false })));
            },
          });
        });
        paint();
      },
    });
  }

  rooms.addEventListener('change', render);
  repairs.addEventListener('change', render);
  render();
  return () => {
    rooms.removeEventListener('change', render);
    repairs.removeEventListener('change', render);
  };
}
