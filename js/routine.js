// Promemoria che si ripetono (buttare la plastica, cambiare le lenzuola,
// bollette, compleanni…). Compaiono da soli in Oggi il giorno giusto e si
// spuntano quando sono fatti. Al mattino arriva un avviso (funzione notify).

import { addDays, capitalize, fromISO, todayISO } from './dates.js';
import { prefs } from './store.js';
import { esc, openSheet, toast } from './ui.js';

const PEOPLE = ['Ana', 'Yaney'];
const DOW = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom']; // giorni ISO 1..7
const DOW_LONG = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

// Idee pronte: si tocca, si sistema il giorno e si salva.
const STARTERS = [
  { text: 'Buttare la plastica', emoji: '♻️', freq: 'weekly', days: [1] },
  { text: "Buttare l'umido", emoji: '🗑️', freq: 'weekly', days: [2, 5] },
  { text: 'Cambiare le lenzuola', emoji: '🛏️', freq: 'weekly', days: [7] },
  { text: 'Pulire il bagno', emoji: '🧽', freq: 'weekly', days: [6] },
  { text: 'Annaffiare le piante', emoji: '🪴', freq: 'weekly', days: [3, 7] },
  { text: 'Controllare le medicine di Alis', emoji: '💊', freq: 'monthly', monthday: 1 },
  { text: 'Pagare il mutuo', emoji: '🏠', freq: 'monthly', monthday: 1 },
  { text: 'Pulire il frigo', emoji: '🧊', freq: 'monthly', monthday: 15 },
];

export const isoWeekday = (iso) => ((fromISO(iso).getDay() + 6) % 7) + 1;

/** Il promemoria cade in questa data? */
export function isDue(r, iso) {
  const d = fromISO(iso);
  if (r.freq === 'once') return r.date === iso;
  if (r.freq === 'daily') return true;
  if (r.freq === 'weekly') return (r.days || []).includes(isoWeekday(iso));
  if (r.freq === 'monthly') {
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const want = Math.min(Number(r.monthday) || 1, last); // il 31 nei mesi corti diventa l'ultimo giorno
    return d.getDate() === want;
  }
  if (r.freq === 'yearly' && r.yearday) {
    let [m, dd] = r.yearday.split('-').map(Number);
    if (m === 2 && dd === 29 && new Date(d.getFullYear(), 2, 0).getDate() === 28) dd = 28;
    return d.getMonth() + 1 === m && d.getDate() === dd;
  }
  return false;
}

/** Prossima data in cui cade (da oggi; se oggi è già fatto, da domani). */
export function nextDate(r, today = todayISO()) {
  if (r.freq === 'once') return r.date && r.date >= today && !(r.date === today && r.done_on === today) ? r.date : null;
  let d = r.done_on === today ? addDays(today, 1) : today;
  for (let i = 0; i < 400; i++, d = addDays(d, 1)) if (isDue(r, d)) return d;
  return null;
}

const atTime = (r) => (r.time ? ` alle ${r.time}` : '');

export function describe(r) {
  return describeDay(r) + atTime(r);
}

function describeDay(r) {
  if (r.freq === 'once') {
    if (!r.date) return 'Una volta';
    const t = todayISO();
    if (r.date === t) return 'Oggi';
    if (r.date === addDays(t, 1)) return 'Domani';
    return capitalize(fromISO(r.date).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }));
  }
  if (r.freq === 'daily') return 'Ogni giorno';
  if (r.freq === 'weekly') {
    const days = [...(r.days || [])].sort();
    if (days.length === 7) return 'Ogni giorno';
    return days.length ? `Ogni ${days.map((x) => DOW_LONG[x - 1]).join(', ').replace(/, ([^,]*)$/, ' e $1')}` : 'Mai (scegli i giorni)';
  }
  if (r.freq === 'monthly') return `Ogni mese, il ${r.monthday || 1}`;
  if (r.freq === 'yearly' && r.yearday) {
    const [m, dd] = r.yearday.split('-').map(Number);
    return `Ogni anno, il ${dd} ${MONTHS[m - 1]}`;
  }
  return '';
}

/** Promemoria di oggi per chi usa questo telefono (quelli di "tutte" e i propri). */
export function dueToday(routines, today = todayISO()) {
  return routines
    .all()
    .filter((r) => isDue(r, today) && (!r.who || !PEOPLE.includes(prefs.displayName) || r.who === prefs.displayName))
    .sort((a, b) => (a.done_on === today) - (b.done_on === today) || (a.time || '99').localeCompare(b.time || '99') || a.text.localeCompare(b.text));
}

export function routineRowHTML(r, today = todayISO()) {
  const done = r.done_on === today;
  return `
    <li class="item routine${done ? ' done' : ''}" data-id="${esc(r.id)}">
      <button type="button" class="check" data-rt="toggle" aria-pressed="${done}" aria-label="${done ? 'Non ancora fatto' : 'Fatto'}: ${esc(r.text)}">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <button type="button" class="item-body" data-rt="edit">
        <span class="item-line">${r.time ? `<span class="rt-time">${esc(r.time)}</span>` : ''}<span class="item-name">${r.emoji ? `${esc(r.emoji)} ` : ''}${esc(r.text)}</span></span>
        <span class="item-meta">${esc([r.freq === 'once' ? '' : describeDay(r), r.who ? `per ${r.who}` : ''].filter(Boolean).join(' · ') || 'Una volta')}</span>
      </button>
    </li>`;
}

export function toggleDone(routines, id) {
  const r = routines.get(id);
  if (!r) return;
  const t = todayISO();
  routines.upsert({ id, done_on: r.done_on === t ? null : t, done_by: r.done_on === t ? null : prefs.displayName || null });
}

// ---------------------------------------------------------------- schede

function seg(name, options, value) {
  return `<div class="seg small" role="radiogroup">${options
    .map(([v, l]) => `<label><input type="radio" name="${name}" value="${esc(v)}" ${v === value ? 'checked' : ''} /><span>${esc(l)}</span></label>`)
    .join('')}</div>`;
}

export function editRoutine(routines, id, preset = null) {
  const existing = id ? routines.get(id) : null;
  const s = existing
    ? { ...existing, days: [...(existing.days || [])] }
    : { text: '', emoji: '', freq: 'weekly', days: [isoWeekday(todayISO())], monthday: fromISO(todayISO()).getDate(), yearday: todayISO().slice(5), date: todayISO(), time: '', before: 0, who: '', ...(preset || {}) };
  if (!s.date) s.date = todayISO();
  if (!s.days) s.days = [isoWeekday(todayISO())];

  openSheet({
    title: existing ? 'Promemoria' : 'Nuovo promemoria',
    render(body, close) {
      function draw() {
        const next = nextDate(s);
        body.innerHTML = `
          <form class="form" id="rt-form">
            <label class="field"><span>Cosa</span><input name="text" value="${esc(s.text)}" placeholder="es. Buttare la plastica" autocapitalize="sentences" required /></label>
            <div class="field"><span>Quando</span>${seg('freq', [['once', 'Una volta'], ['daily', 'Ogni giorno'], ['weekly', 'Settim.'], ['monthly', 'Mese'], ['yearly', 'Anno']], s.freq)}</div>
            ${s.freq === 'once' ? `<label class="field"><span>Che giorno</span><input type="date" name="date" value="${esc(s.date)}" min="${todayISO()}" /></label>` : ''}
            ${s.freq === 'weekly' ? `<div class="field"><span>Quali giorni</span><div class="day-picks">${DOW.map((d, i) => `<button type="button" class="day-pick${s.days.includes(i + 1) ? ' on' : ''}" data-day="${i + 1}" aria-pressed="${s.days.includes(i + 1)}">${d}</button>`).join('')}</div></div>` : ''}
            ${s.freq === 'monthly' ? `<label class="field"><span>Che giorno del mese</span><select name="monthday" class="select">${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${Number(s.monthday) === i + 1 ? 'selected' : ''}>il ${i + 1}</option>`).join('')}</select><small>Nei mesi più corti diventa l'ultimo giorno del mese.</small></label>` : ''}
            ${s.freq === 'yearly' ? `<label class="field"><span>Che giorno dell'anno</span><input type="date" name="yearday" value="${esc(`${new Date().getFullYear()}-${s.yearday || todayISO().slice(5)}`)}" /><small>Per compleanni, anniversari, assicurazioni, revisione dell'auto…</small></label>` : ''}
            <div class="two-cols">
              <label class="field"><span>Ora (facoltativa)</span><input type="time" name="time" value="${esc(s.time || '')}" /></label>
              <label class="field"><span>Avviso</span><select name="before" class="select" ${s.time ? '' : 'disabled'}>${[[0, "All'ora"], [15, '15 min prima'], [30, '30 min prima'], [60, '1 ora prima']].map(([v, l]) => `<option value="${v}" ${Number(s.before || 0) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            </div>
            <div class="field"><span>Per chi</span>${seg('who', [['', 'Tutte e due'], ...PEOPLE.map((p) => [p, p])], s.who || '')}</div>
            <p class="hint">${next ? `Prossima volta: <b>${esc(next === todayISO() ? 'oggi' : next === addDays(todayISO(), 1) ? 'domani' : fromISO(next).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }))}${s.time ? ` alle ${esc(s.time)}` : ''}</b>. ${s.time ? `Ti arriva un avviso ${Number(s.before) ? `${s.before === 60 || Number(s.before) === 60 ? "un'ora" : `${s.before} minuti`} prima` : "all'ora giusta"}.` : 'Arriva anche un avviso al mattino.'}` : ''}</p>
            <p class="form-error" id="rt-error" hidden></p>
            <div class="form-actions">
              ${existing ? '<button type="button" class="btn danger" id="rt-delete">Elimina</button>' : ''}
              <button type="submit" class="btn primary">${existing ? 'Salva' : 'Aggiungi'}</button>
            </div>
          </form>`;
        const f = body.querySelector('#rt-form');
        f.elements.text.addEventListener('input', (e) => (s.text = e.target.value));
        f.addEventListener('change', (e) => {
          const { name, value } = e.target;
          if (name === 'freq' || name === 'who') s[name] = value;
          else if (name === 'monthday') s.monthday = Number(value);
          else if (name === 'yearday' && value) s.yearday = value.slice(5);
          else if (name === 'date' && value) s.date = value;
          else if (name === 'time') s.time = value;
          else if (name === 'before') s.before = Number(value);
          else return;
          draw(); // aggiorna "prossima volta" e i campi
        });
        f.addEventListener('click', (e) => {
          const b = e.target.closest('[data-day]');
          if (!b) return;
          const d = Number(b.dataset.day);
          s.days = s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d].sort();
          draw();
        });
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          const text = capitalize(String(f.elements.text.value).trim());
          const err = body.querySelector('#rt-error');
          const problem = !text ? 'Scrivi cosa ricordare.' : s.freq === 'weekly' && !s.days.length ? 'Scegli almeno un giorno.' : '';
          if (problem) {
            err.textContent = problem;
            err.hidden = false;
            return;
          }
          routines.upsert({
            ...(existing ? { id: existing.id } : {}),
            text,
            emoji: s.emoji || null,
            freq: s.freq,
            days: s.freq === 'weekly' ? s.days : [],
            monthday: s.freq === 'monthly' ? Number(s.monthday) || 1 : null,
            yearday: s.freq === 'yearly' ? s.yearday : null,
            date: s.freq === 'once' ? s.date : null,
            time: s.time || null,
            before: s.time ? Number(s.before) || 0 : 0,
            who: s.who || null,
            done_on: existing?.done_on || null,
          });
          close();
          if (!existing) toast('Promemoria aggiunto 🔁');
        });
        body.querySelector('#rt-delete')?.addEventListener('click', () => {
          routines.remove(existing.id);
          close();
          toast('Promemoria eliminato', { action: 'Annulla', onAction: () => routines.upsert({ id: existing.id, deleted: false }) });
        });
      }
      draw();
    },
  });
}

/** Elenco di tutti i promemoria, con le idee pronte. */
export function manageRoutines(routines) {
  openSheet({
    title: '🔁 Promemoria',
    render(body, close) {
      function draw() {
        const t = todayISO();
        const list = routines
          .all()
          .map((r) => ({ r, next: nextDate(r, t) }))
          .filter(({ r, next }) => r.freq !== 'once' || next) // quelli di una volta già passati spariscono
          .sort((a, b) => (a.next || '9').localeCompare(b.next || '9') || (a.r.time || '99').localeCompare(b.r.time || '99'));
        const have = new Set(routines.all().map((r) => r.text.toLowerCase()));
        const ideas = STARTERS.filter((x) => !have.has(x.text.toLowerCase()));
        body.innerHTML = `
          <div class="form">
            <button type="button" class="btn primary wide" data-new>+ Nuovo promemoria</button>
            ${list.length ? `<ul class="items routines-all">${list
              .map(
                ({ r, next }) => `<li class="mov" data-id="${esc(r.id)}"><button type="button" class="mov-body" data-open>
                  <span class="mov-emoji" aria-hidden="true">${esc(r.emoji || '🔁')}</span>
                  <span class="mov-main"><span class="item-name">${esc(r.text)}</span><span class="item-meta">${esc([describe(r), r.who ? `per ${r.who}` : ''].filter(Boolean).join(' · '))}</span></span>
                  <span class="pill ${next === t ? 'orange' : ''}">${esc(next === t ? 'oggi' : next === addDays(t, 1) ? 'domani' : next ? fromISO(next).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) : '—')}</span>
                </button></li>`,
              )
              .join('')}</ul>` : '<p class="hint">Ancora nessun promemoria. Parti da un\'idea qui sotto: poi scegli il giorno giusto.</p>'}
            ${ideas.length ? `<div><h3 class="section-label">Idee</h3><div class="chips wrap">${ideas.map((x, i) => `<button type="button" class="chip" data-idea="${i}">${x.emoji} ${esc(x.text)}</button>`).join('')}</div></div>` : ''}
          </div>`;
        body.querySelector('[data-new]').addEventListener('click', () => {
          close();
          setTimeout(() => editRoutine(routines, null), 280);
        });
        body.querySelectorAll('[data-open]').forEach((b) =>
          b.addEventListener('click', () => {
            close();
            setTimeout(() => editRoutine(routines, b.closest('[data-id]').dataset.id), 280);
          }),
        );
        body.querySelectorAll('[data-idea]').forEach((b) =>
          b.addEventListener('click', () => {
            close();
            setTimeout(() => editRoutine(routines, null, ideas[Number(b.dataset.idea)]), 280);
          }),
        );
      }
      draw();
    },
  });
}
