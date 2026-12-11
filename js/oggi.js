// Sezione Oggi: la bacheca di casa (messaggi per oggi, per i prossimi giorni
// o fissati) e la cena di stasera.

import { addDays, longDate, relDay, todayISO, when } from './dates.js';
import { prefs } from './store.js';
import { sync } from './sync.js';
import { esc, openSheet, toast } from './ui.js';
import { dueSoon } from './soldi.js';
import { projectCostsDue } from './risparmio.js';
import { catOf, money } from './money.js';
import { hydrate, openViewer, stripHTML, wireStrip } from './photos.js';
import { suppliesAlert, urgency } from './scorte.js';

const GOOGLE_CALENDAR = 'https://calendar.google.com/calendar/r/day';

let showPast = false;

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

export function mountOggi(root, { notes, meals, bills, projects, supplies }, { setSubtitle }) {
  root.innerHTML = `
    <section id="dinner"></section>
    <section id="due"></section>
    <section id="supplies-alert"></section>
    <form class="composer card" id="composer">
      <textarea name="text" rows="2" placeholder="Lascia un messaggio… (es. ti ho lasciato il pranzo in frigo)" aria-label="Messaggio"></textarea>
      <div id="composer-photos"></div>
      <div class="composer-row">${whenFields('today')}</div>
      <button type="submit" class="btn primary composer-send">Lascia il messaggio</button>
    </form>
    <section id="board"></section>
    <a class="gcal" href="${GOOGLE_CALENDAR}" target="_blank" rel="noopener">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>
      Apri Google Calendar
    </a>`;

  const composer = root.querySelector('#composer');
  const textarea = composer.querySelector('textarea');
  const board = root.querySelector('#board');
  const dinner = root.querySelector('#dinner');
  const due = root.querySelector('#due');
  const suppliesBox = root.querySelector('#supplies-alert');

  function renderSupplies() {
    const list = suppliesAlert(supplies);
    suppliesBox.innerHTML = list.length
      ? `<a class="card due-card" href="#casa/scorte">
          <span class="dinner-label">🧴 Scorte da sistemare</span>
          ${list
            .slice(0, 6)
            .map((s) => {
              const u = urgency(s);
              return `<span class="due-line${u.level === 0 ? ' late' : ''}"><span>${esc(s.name)}${s.for_whom && s.for_whom !== 'Casa' ? ` · ${esc(s.for_whom)}` : ''}</span><span>${esc(u.text.toLowerCase())}</span></span>`;
            })
            .join('')}
        </a>`
      : '';
  }

  function renderDue() {
    const list = dueSoon(bills);
    const extra = projectCostsDue(projects);
    const t = todayISO();
    due.innerHTML = list.length || extra.length
      ? `<a class="card due-card" href="#soldi/scadenze">
          <span class="dinner-label">💶 Da pagare</span>
          ${list
            .map((b) => `<span class="due-line${b.next_due < t ? ' late' : ''}"><span>${catOf(b.category).emoji} ${esc(b.title)} · ${esc(b.paid_by)}</span><span>${money(b.amount_cents)} · ${b.next_due < t ? 'scaduta' : esc(relDay(b.next_due).toLowerCase())}</span></span>`)
            .join('')}
          ${extra
            .map(({ project: p, cost: c }) => `<span class="due-line${c.due < t ? ' late' : ''}"><span>${esc(p.emoji || '🎓')} ${esc(p.name)}: ${esc(c.text)}</span><span>${c.amount_cents ? `${money(c.amount_cents)} · ` : ''}${c.due < t ? 'scaduto' : esc(relDay(c.due).toLowerCase())}</span></span>`)
            .join('')}
        </a>`
      : '';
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
    if (!w.pinned && w.for_date !== todayISO()) toast(`Messaggio lasciato per ${relDay(w.for_date).toLowerCase()}`);
  });

  function noteHTML(n) {
    const mine = n.author && n.author === prefs.displayName;
    const seen = n.done
      ? `✓ Visto${n.seen_by && n.seen_by !== prefs.displayName ? ` da ${esc(n.seen_by)}` : ''}`
      : mine ? 'Segna come fatto' : 'Segna come visto';
    return `
      <article class="note${n.done ? ' seen' : ''}${n.pinned ? ' pinned' : ''}" data-id="${esc(n.id)}">
        <button type="button" class="note-text" data-action="edit">${esc(n.text)}</button>
        ${n.photos?.length ? `<div class="note-photos">${stripHTML(n.photos)}</div>` : ''}
        <footer>
          <span class="note-meta">${n.pinned ? '📌 ' : ''}${n.author ? `${esc(n.author)} · ` : ''}${esc(when(n.created_at))}</span>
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
    setSubtitle(longDate(t));
    const all = notes.all();
    const byNewest = (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at);
    const pinned = all.filter((n) => n.pinned).sort(byNewest);
    const today = all.filter((n) => !n.pinned && n.for_date === t).sort((a, b) => a.done - b.done || byNewest(a, b));
    const upcoming = all.filter((n) => !n.pinned && n.for_date > t).sort((a, b) => a.for_date.localeCompare(b.for_date) || byNewest(a, b));
    const past = all.filter((n) => !n.pinned && n.for_date < t && n.for_date >= addDays(t, -14)).sort((a, b) => b.for_date.localeCompare(a.for_date) || byNewest(a, b));

    let html = section('Fissati', pinned);
    html += today.length
      ? section('Per oggi', today)
      : `<div class="empty small"><p><b>Nessun messaggio per oggi.</b></p><p>Scrivi qui sopra quello che l'altra persona deve sapere oggi.</p></div>`;

    const days = [...new Set(upcoming.map((n) => n.for_date))];
    for (const d of days) html += section(relDay(d), upcoming.filter((n) => n.for_date === d));

    if (past.length) {
      html += `<button type="button" class="link-btn past-toggle" data-action="past">${showPast ? 'Nascondi' : 'Mostra'} i messaggi dei giorni passati (${past.length})</button>`;
      if (showPast) {
        for (const d of [...new Set(past.map((n) => n.for_date))]) html += section(relDay(d), past.filter((n) => n.for_date === d));
      }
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
    if (btn.dataset.action === 'past') {
      showPast = !showPast;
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
  const onVisible = () => document.visibilityState === 'visible' && (render(), renderDinner(), renderDue(), renderSupplies());
  document.addEventListener('visibilitychange', onVisible);
  notes.addEventListener('change', render);
  meals.addEventListener('change', renderDinner);
  bills.addEventListener('change', renderDue);
  projects.addEventListener('change', renderDue);
  supplies.addEventListener('change', renderSupplies);
  render();
  renderDinner();
  renderDue();
  renderSupplies();
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    notes.removeEventListener('change', render);
    meals.removeEventListener('change', renderDinner);
    bills.removeEventListener('change', renderDue);
    projects.removeEventListener('change', renderDue);
    supplies.removeEventListener('change', renderSupplies);
  };
}
