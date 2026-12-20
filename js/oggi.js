// Sezione Oggi: per primi i messaggi (fissati e di oggi), poi riepilogo,
// promemoria di oggi e cena di stasera.

import { addDays, longDate, relDay, todayISO, when } from './dates.js';
import { prefs } from './store.js';
import { sync } from './sync.js';
import { esc, openSheet, toast } from './ui.js';
import { hydrate, openViewer, stripHTML, wireStrip } from './photos.js';
import { addToShopping } from './spesa.js';
import { describe, dueToday, editRoutine, manageRoutines, routineRowHTML, toggleDone } from './routine.js';
import { parseInput, splitItems } from './parse.js';
import { normalize } from './categories.js';

const GOOGLE_CALENDAR = 'https://calendar.google.com/calendar/r/day';

let showPast = false;
let showNext = false;

function whenFields(selected, date) {
  const opts = [
    ['today', 'Oggi'],
    ['tomorrow', 'Domani'],
    ['date', 'Altro giorno'],
    ['pinned', 'Fisso'],
  ];
  return `
    <div class="seg small" role="radiogroup" aria-label="Per quando">
      ${opts.map(([v, l]) => `<label><input type="radio" name="when" value="${v}" ${v === selected ? 'checked' : ''} /><span>${l}</span></label>`).join('')}
    </div>
    <input type="date" name="date" class="date-input" value="${esc(date || addDays(todayISO(), 2))}" ${selected === 'date' ? '' : 'hidden'} aria-label="Giorno" />`;
}

function readWhen(form) {
  const d = new FormData(form);
  const w = d.get('when');
  if (w === 'pinned') return { pinned: true, for_date: todayISO() };
  if (w === 'tomorrow') return { pinned: false, for_date: addDays(todayISO(), 1) };
  if (w === 'date') return { pinned: false, for_date: String(d.get('date') || todayISO()) };
  return { pinned: false, for_date: todayISO() };
}

function wireWhen(form) {
  const date = form.querySelector('[name=date]');
  form.addEventListener('change', (e) => {
    if (e.target.name === 'when') date.hidden = e.target.value !== 'date';
  });
}

function greeting() {
  const h = new Date().getHours();
  const [hello, icon] = h < 5 ? ['Buonanotte', '🌙'] : h < 13 ? ['Buongiorno', '☀️'] : h < 18 ? ['Buon pomeriggio', '🌤️'] : h < 23 ? ['Buonasera', '🌙'] : ['Buonanotte', '🌙'];
  return `${prefs.displayName ? `${hello}, ${prefs.displayName}` : hello} ${icon}`;
}

export function mountOggi(root, { notes, meals, shopping, repairs, routines }, { setSubtitle, setTitle }) {
  root.innerHTML = `
    <section class="msg-panel" id="messaggi" aria-label="Messaggi">
      <div class="msg-head"><h2>💬 Messaggi</h2><span class="msg-count" id="msg-count"></span></div>
      <div id="board"></div>
      <form class="composer" id="composer">
        <div class="composer-line">
          <textarea name="text" rows="1" enterkeyhint="send" autocapitalize="sentences" placeholder="Scrivi un messaggio…" aria-label="Messaggio"></textarea>
          <button type="button" class="composer-cam" data-cam aria-label="Aggiungi una foto">📷</button>
          <button type="submit" class="composer-send" aria-label="Invia il messaggio">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
        <div class="composer-more">
          <div id="composer-photos"></div>
          <div class="composer-row">${whenFields('today')}</div>
        </div>
      </form>
    </section>
    <section class="tiles" id="tiles" aria-label="Riepilogo"></section>
    <form class="smart-box" id="smart-box" autocomplete="off">
      <span class="smart-ico" aria-hidden="true">✨</span>
      <textarea name="q" rows="1" enterkeyhint="send" autocapitalize="sentences" aria-label="Scrivi come parli"
        placeholder="Scrivi o detta… «latte e pane», «domani alle 10 pediatra», «ogni lunedì plastica»"></textarea>
      <button type="submit" class="smart-send" aria-label="Aggiungi" hidden>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
    </form>
    <div id="smart-preview" class="smart-preview" hidden></div>
    <div class="quick">
      <button type="button" class="q-spesa" data-quick="spesa">＋ Spesa</button>
      <button type="button" class="q-euro" data-quick="routine">＋ Promemoria</button>
    </div>
    <section id="routines"></section>
    <section id="dinner"></section>
    <a class="gcal" href="${GOOGLE_CALENDAR}" target="_blank" rel="noopener">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>
      Apri Google Calendar
    </a>`;

  const composer = root.querySelector('#composer');
  const textarea = composer.querySelector('textarea');
  const board = root.querySelector('#board');
  const dinner = root.querySelector('#dinner');
  const routinesBox = root.querySelector('#routines');
  const tiles = root.querySelector('#tiles');
  const msgCount = root.querySelector('#msg-count');

  function renderRoutines() {
    const list = dueToday(routines);
    const left = list.filter((r) => r.done_on !== todayISO()).length;
    routinesBox.innerHTML = list.length
      ? `<section class="group">
          <div class="cart-head"><h3 class="section-label">🔁 Da fare oggi${left ? ` · ${left}` : ' · tutto fatto 🎉'}</h3><button type="button" class="link-btn" data-rt="manage">Tutti</button></div>
          <ul class="items">${list.map((r) => routineRowHTML(r)).join('')}</ul>
        </section>`
      : `<button type="button" class="routine-empty" data-rt="manage"><span aria-hidden="true">🔁</span><span><b>Nessun promemoria per oggi</b><br />Aggiungi le cose che si ripetono: spazzatura, lenzuola, bollette, compleanni…</span></button>`;
  }

  routinesBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rt]');
    if (!b) return;
    const id = b.closest('[data-id]')?.dataset.id;
    if (b.dataset.rt === 'manage') manageRoutines(routines);
    else if (b.dataset.rt === 'toggle') toggleDone(routines, id);
    else if (b.dataset.rt === 'edit') editRoutine(routines, id);
  });

  function renderTiles() {
    const t = todayISO();
    const toBuy = shopping.all().filter((i) => !i.done).length;
    const todo = dueToday(routines).filter((r) => r.done_on !== t).length;
    const unread = notes
      .all()
      .filter((n) => !n.done && (n.pinned || n.for_date === t) && n.author && n.author !== prefs.displayName).length;
    const fix = repairs.all().filter((r) => !r.done).length;
    const tile = (cls, href, ico, value, label, { zero = false, alert = false } = {}) =>
      `<a class="tile ${cls}${zero ? ' zero' : ''}${alert ? ' alert' : ''}" href="${href}"><span class="tile-ico" aria-hidden="true">${ico}</span><b>${value}</b><span>${label}</span></a>`;
    tiles.innerHTML = [
      tile('t-oggi', '#oggi/promemoria', '🔁', todo || '✓', todo === 1 ? 'da fare oggi' : todo ? 'da fare oggi' : 'tutto fatto', { zero: !todo }),
      tile('t-spesa', '#spesa', '🛒', toBuy || '✓', toBuy === 1 ? 'da comprare' : toBuy ? 'da comprare' : 'spesa vuota', { zero: !toBuy }),
      tile('t-casa', '#casa', '🔧', fix || '✓', fix === 1 ? 'riparazione' : fix ? 'riparazioni' : 'casa a posto', { zero: !fix }),
    ].join('');
    msgCount.textContent = unread ? (unread === 1 ? '1 nuovo' : `${unread} nuovi`) : '';
  }

  // il riquadro "da fare" scorre alla parte giusta della pagina
  tiles.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#oggi/"]');
    if (!a) return;
    e.preventDefault();
    routinesBox.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  // ---- ✨ Scrivi come parli ----

  const smartBox = root.querySelector('#smart-box');
  const smartInput = smartBox.elements.q;
  const smartSend = smartBox.querySelector('.smart-send');
  const preview = root.querySelector('#smart-preview');
  let forced = null; // tipo scelto a mano dall'anteprima

  const KIND_LABEL = { shopping: '🛒 Spesa', reminder: '⏰ Promemoria', routine: '🔁 Si ripete', message: '💬 Messaggio' };

  function understand() {
    const raw = smartInput.value.trim();
    if (!raw) return null;
    const known = new Set(shopping.everything().map((i) => normalize(i.name)));
    const r = parseInput(raw, { known });
    if (!forced || forced === r.kind || (forced === 'reminder' && r.kind === 'routine')) return r;
    if (forced === 'shopping') return { kind: 'shopping', text: raw, items: splitItems(raw).map((x) => x.charAt(0).toUpperCase() + x.slice(1)) };
    if (forced === 'message') return { kind: 'message', text: raw.charAt(0).toUpperCase() + raw.slice(1) };
    return { kind: 'reminder', text: r.text || raw, date: r.date || todayISO(), time: r.time || r.routine?.time || null };
  }

  function describeResult(r) {
    if (r.kind === 'shopping') return `Nella spesa: <b>${esc(r.items.join(', '))}</b>`;
    if (r.kind === 'routine') return `Promemoria <b>${esc(describe({ ...r.routine, days: r.routine.days || [] }).toLowerCase())}</b>: ${esc(r.text)}`;
    if (r.kind === 'reminder') return `Promemoria <b>${esc(describe({ freq: 'once', date: r.date, time: r.time }).toLowerCase())}</b>: ${esc(r.text)}`;
    return 'Messaggio in bacheca per oggi';
  }

  function renderPreview() {
    const r = understand();
    const show = Boolean(r && r.text);
    preview.hidden = !show;
    smartSend.hidden = !show;
    if (!show) return;
    const kind = r.kind === 'routine' ? 'reminder' : r.kind;
    preview.innerHTML = `
      <p class="smart-what">${describeResult(r)}</p>
      <div class="smart-kinds" role="group" aria-label="Che cos'è">
        ${['shopping', 'reminder', 'message']
          .map((k) => `<button type="button" class="chip${k === kind ? ' on' : ''}" data-kind="${k}">${k === 'reminder' && r.kind === 'routine' ? KIND_LABEL.routine : KIND_LABEL[k]}</button>`)
          .join('')}
      </div>`;
  }

  smartInput.addEventListener('input', () => {
    if (!smartInput.value.trim()) forced = null;
    smartInput.style.height = 'auto';
    smartInput.style.height = `${Math.min(smartInput.scrollHeight, 140)}px`;
    renderPreview();
  });
  smartInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      smartBox.requestSubmit();
    }
  });
  preview.addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    forced = b.dataset.kind;
    renderPreview();
  });

  smartBox.addEventListener('submit', (e) => {
    e.preventDefault();
    const r = understand();
    if (!r || !r.text) return;
    if (r.kind === 'shopping') {
      const names = [];
      for (const it of r.items) {
        const res = addToShopping(shopping, it);
        if (res) names.push(res.row.name);
      }
      toast(`🛒 In spesa: ${names.join(', ')}`);
    } else if (r.kind === 'routine' || r.kind === 'reminder') {
      const row = routines.upsert({
        text: r.text,
        emoji: null,
        freq: r.kind === 'routine' ? r.routine.freq : 'once',
        days: r.routine?.days || [],
        monthday: r.routine?.monthday || null,
        yearday: r.routine?.yearday || null,
        date: r.kind === 'reminder' ? r.date : null,
        time: (r.kind === 'routine' ? r.routine.time : r.time) || null,
        before: 0,
        who: null,
        done_on: null,
      });
      toast(`${r.kind === 'routine' ? '🔁' : '⏰'} ${describe(row)}: ${row.text}`, { action: 'Modifica', onAction: () => editRoutine(routines, row.id), duration: 5000 });
    } else {
      const note = notes.upsert({ text: r.text, photos: [], pinned: false, for_date: todayISO(), author: prefs.displayName || null, done: false, seen_by: null });
      sync.notify('message', note.id);
      toast('💬 Messaggio lasciato');
    }
    smartInput.value = '';
    smartInput.style.height = '';
    forced = null;
    renderPreview();
  });

  root.querySelector('.quick').addEventListener('click', (e) => {
    const q = e.target.closest('[data-quick]')?.dataset.quick;
    if (q === 'spesa') quickShopping();
    else if (q === 'routine') editRoutine(routines, null);
  });

  function quickShopping() {
    openSheet({
      title: '🛒 Aggiungi alla spesa',
      render(body) {
        body.innerHTML = `
          <form class="form" id="quick-shop">
            <div class="inline-add">
              <input name="what" placeholder="es. 2 latte, pane" enterkeyhint="done" autocapitalize="sentences" aria-label="Cosa comprare" />
              <button type="submit" class="btn primary">Aggiungi</button>
            </div>
            <p class="hint" id="quick-added">Puoi scriverne più di una separandole con la virgola.</p>
          </form>`;
        const f = body.querySelector('#quick-shop');
        const added = [];
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          const input = f.elements.what;
          for (const part of input.value.split(',').map((x) => x.trim()).filter(Boolean)) {
            const r = addToShopping(shopping, part);
            if (r) added.push(r.row.name);
          }
          input.value = '';
          input.focus();
          if (added.length) body.querySelector('#quick-added').textContent = `Aggiunti: ${added.join(', ')}`;
        });
        setTimeout(() => f.elements.what.focus(), 300);
      },
    });
  }

  wireWhen(composer);

  // foto da allegare al prossimo messaggio
  const composerPhotosBox = composer.querySelector('#composer-photos');
  let composerPhotos = [];
  const drawComposerPhotos = () => {
    composerPhotosBox.innerHTML = stripHTML(composerPhotos, { editable: true, label: 'Foto' });
    hydrate(composerPhotosBox);
  };
  wireStrip(composerPhotosBox, {
    get: () => composerPhotos,
    set: (names) => {
      composerPhotos = names;
      drawComposerPhotos();
    },
  });
  drawComposerPhotos();

  // il campo è una riga sola; "per quando" e foto compaiono quando si scrive
  const openComposer = () => composer.classList.add('open');
  const maybeClose = () => {
    if (!textarea.value.trim() && !composerPhotos.length) composer.classList.remove('open');
  };
  textarea.addEventListener('focus', openComposer);
  composer.querySelector('[data-cam]').addEventListener('click', () => {
    openComposer();
    composerPhotosBox.querySelector('[data-add-photo]')?.click();
  });
  document.addEventListener('click', (e) => {
    if (!composer.contains(e.target) && !e.target.closest('.sheet, .sheet-backdrop, .viewer')) maybeClose();
  });
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      composer.requestSubmit();
    }
  });

  // il campo cresce mentre si scrive
  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 220)}px`;
  });

  composer.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = textarea.value.trim() || (composerPhotos.length ? '📷 Foto' : '');
    if (!text) {
      textarea.focus();
      return;
    }
    const w = readWhen(composer);
    const note = notes.upsert({ text, photos: composerPhotos, ...w, author: prefs.displayName || null, done: false, seen_by: null });
    composerPhotos = [];
    drawComposerPhotos();
    sync.notify('message', note.id);
    textarea.value = '';
    textarea.style.height = '';
    composer.querySelector('[value=today]').checked = true;
    composer.querySelector('[name=date]').hidden = true;
    composer.classList.remove('open');
    textarea.blur();
    if (!w.pinned && w.for_date !== todayISO()) toast(`Messaggio lasciato per ${relDay(w.for_date).toLowerCase()}`);
  });

  function noteHTML(n) {
    const mine = n.author && n.author === prefs.displayName;
    const unread = !n.done && !mine && Boolean(n.author);
    const seen = n.done
      ? `✓ Visto${n.seen_by && n.seen_by !== prefs.displayName ? ` da ${esc(n.seen_by)}` : ''}`
      : mine ? 'Segna come fatto' : 'Segna come visto';
    return `
      <article class="note${n.done ? ' seen' : ''}${unread ? ' unread' : ''}${n.pinned ? ' pinned' : ''}" data-id="${esc(n.id)}">
        <button type="button" class="note-text" data-action="edit">${esc(n.text)}</button>
        ${n.photos?.length ? `<div class="note-photos">${stripHTML(n.photos)}</div>` : ''}
        <footer>
          <span class="note-meta">${unread ? '<i class="new-dot">Nuovo</i> ' : ''}${n.pinned ? '📌 ' : ''}${n.author ? `${esc(n.author)} · ` : ''}${esc(when(n.created_at))}</span>
          <button type="button" class="seen-btn" data-action="seen" aria-pressed="${Boolean(n.done)}">${seen}</button>
        </footer>
      </article>`;
  }

  function section(title, list, extra = '') {
    if (!list.length) return '';
    return `<section class="board-group"><h3 class="section-label">${title}${extra}</h3>${list.map(noteHTML).join('')}</section>`;
  }

  function renderDinner() {
    const t = todayISO();
    const tonight = meals.all().filter((m) => m.date === t && m.title);
    if (tonight.length) {
      const ingr = tonight.flatMap((m) => m.ingredients || []);
      dinner.innerHTML = `
        <a class="dinner-card card" href="#spesa/cene">
          <span class="dinner-icon" aria-hidden="true">🍽️</span>
          <span><span class="dinner-label">Stasera a cena</span>
          <b>${esc(tonight.map((m) => m.title).join(' + '))}</b>
          ${ingr.length ? `<span class="item-meta">${esc(ingr.join(', '))}</span>` : ''}</span>
        </a>`;
    } else {
      dinner.innerHTML = `
        <a class="dinner-card card empty-dinner" href="#spesa/cene">
          <span class="dinner-icon" aria-hidden="true">🍽️</span>
          <span><span class="dinner-label">Stasera a cena</span>Niente in programma · <u>Pianifica le cene</u></span>
        </a>`;
    }
  }

  function render() {
    const t = todayISO();
    setTitle(greeting());
    setSubtitle(longDate(t));
    const all = notes.all();
    const byNewest = (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at);
    const pinned = all.filter((n) => n.pinned).sort(byNewest);
    const today = all.filter((n) => !n.pinned && n.for_date === t).sort((a, b) => a.done - b.done || byNewest(a, b));
    const upcoming = all.filter((n) => !n.pinned && n.for_date > t).sort((a, b) => a.for_date.localeCompare(b.for_date) || byNewest(a, b));
    const past = all.filter((n) => !n.pinned && n.for_date < t && n.for_date >= addDays(t, -14)).sort((a, b) => b.for_date.localeCompare(a.for_date) || byNewest(a, b));

    // i messaggi nuovi dell'altra persona vanno sempre in cima
    const isNew = (n) => !n.done && Boolean(n.author) && n.author !== prefs.displayName;
    const now = [...pinned, ...today].sort((a, b) => isNew(b) - isNew(a));
    let html = now.length
      ? now.map(noteHTML).join('')
      : `<p class="msg-empty">Nessun messaggio per oggi. Scrivine uno qui sotto 👇</p>`;

    if (upcoming.length) {
      html += `<button type="button" class="link-btn past-toggle" data-action="next">${showNext ? 'Nascondi' : '📅 Mostra'} i messaggi per i prossimi giorni (${upcoming.length})</button>`;
      if (showNext) for (const d of [...new Set(upcoming.map((n) => n.for_date))]) html += section(relDay(d), upcoming.filter((n) => n.for_date === d));
    }
    if (past.length) {
      html += `<button type="button" class="link-btn past-toggle" data-action="past">${showPast ? 'Nascondi' : 'Mostra'} i messaggi dei giorni passati (${past.length})</button>`;
      if (showPast) for (const d of [...new Set(past.map((n) => n.for_date))]) html += section(relDay(d), past.filter((n) => n.for_date === d));
    }
    board.innerHTML = html;
    hydrate(board);
  }

  board.addEventListener('click', (e) => {
    const photo = e.target.closest('[data-photo]');
    if (photo) return openViewer(photo.dataset.photo);
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.closest('[data-id]')?.dataset.id;
    if (btn.dataset.action === 'past' || btn.dataset.action === 'next') {
      if (btn.dataset.action === 'past') showPast = !showPast;
      else showNext = !showNext;
      render();
    } else if (btn.dataset.action === 'seen') {
      const n = notes.get(id);
      if (n) notes.upsert({ id, done: !n.done, seen_by: n.done ? null : prefs.displayName || null });
    } else if (btn.dataset.action === 'edit') {
      editNote(id);
    }
  });

  function editNote(id) {
    const n = notes.get(id);
    if (!n) return;
    const t = todayISO();
    const sel = n.pinned ? 'pinned' : n.for_date === t ? 'today' : n.for_date === addDays(t, 1) ? 'tomorrow' : 'date';
    openSheet({
      title: 'Messaggio',
      render(body, close) {
        body.innerHTML = `
          <form class="form" id="note-form">
            <textarea name="text" rows="4" class="textarea" required aria-label="Messaggio">${esc(n.text)}</textarea>
            <div id="note-photos"></div>
            <div>${whenFields(sel, n.for_date)}</div>
            <p class="hint">${n.author ? `Scritto da ${esc(n.author)} ` : 'Scritto '}${esc(when(n.created_at))}</p>
            <div class="form-actions">
              <button type="button" class="btn danger" id="delete-btn">Elimina</button>
              <button type="submit" class="btn primary">Salva</button>
            </div>
          </form>`;
        const f = body.querySelector('#note-form');
        wireWhen(f);
        const photosBox = body.querySelector('#note-photos');
        let photos = [...(n.photos || [])];
        const drawPhotos = () => {
          photosBox.innerHTML = stripHTML(photos, { editable: true, label: 'Foto' });
          hydrate(photosBox);
        };
        wireStrip(photosBox, {
          get: () => photos,
          set: (names) => {
            photos = names;
            notes.upsert({ id, photos }); // le foto si salvano subito
            drawPhotos();
          },
        });
        drawPhotos();
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          const text = String(new FormData(f).get('text')).trim();
          if (!text) return;
          notes.upsert({ id, text, ...readWhen(f) });
          close();
        });
        body.querySelector('#delete-btn').addEventListener('click', () => {
          notes.remove(id);
          close();
          toast('Messaggio eliminato', { action: 'Annulla', onAction: () => notes.upsert({ id, deleted: false }) });
        });
      },
    });
  }

  // a mezzanotte "oggi" cambia: aggiorniamo quando l'app torna in primo piano
  const onVisible = () => document.visibilityState === 'visible' && (render(), renderDinner(), renderRoutines(), renderTiles());
  document.addEventListener('visibilitychange', onVisible);
  notes.addEventListener('change', render);
  meals.addEventListener('change', renderDinner);
  routines.addEventListener('change', renderRoutines);
  for (const c of [shopping, notes, routines, repairs]) c.addEventListener('change', renderTiles);
  render();
  renderDinner();
  renderRoutines();
  renderTiles();
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    notes.removeEventListener('change', render);
    meals.removeEventListener('change', renderDinner);
    routines.removeEventListener('change', renderRoutines);
    for (const c of [shopping, notes, routines, repairs]) c.removeEventListener('change', renderTiles);
  };
}
