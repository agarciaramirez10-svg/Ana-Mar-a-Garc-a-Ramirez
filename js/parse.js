// "Scrivi come parli": capisce una frase in italiano e decide se è spesa,
// un promemoria (che si ripete o di una volta, con o senza orario) o un
// messaggio in bacheca. Tutto sul telefono, senza mandare il testo a nessuno.
//
// Esempi:
//   "latte, pane e 2 yogurt"            → spesa: Latte, Pane, 2 Yogurt
//   "domani alle 10 pediatra Alis"      → promemoria domani alle 10:00
//   "ogni lunedì e giovedì plastica"    → promemoria che si ripete
//   "il 15 di ogni mese bolletta luce"  → promemoria mensile
//   "ti ho lasciato il pranzo in frigo" → messaggio per oggi

import { guessCategory, normalize } from './categories.js';
import { addDays, capitalize, fromISO, toISO, todayISO } from './dates.js';

const DAYS = [
  ['lunedi', 'lun'],
  ['martedi', 'mar'],
  ['mercoledi', 'mer'],
  ['giovedi', 'gio'],
  ['venerdi', 'ven'],
  ['sabato', 'sab'],
  ['domenica', 'dom'],
];
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const DAY_RE = DAYS.map(([l, s]) => `${l}|${s}`).join('|');
const MONTH_RE = MONTHS.join('|');

/** minuscolo, senza accenti, mantiene : . / per orari e date */
// stessa lunghezza del testo originale, carattere per carattere: così le
// posizioni trovate qui valgono anche sul testo originale
const plain = (s) => [...s].map((c) => c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')[0] ?? c).join('');

const dayIndex = (w) => DAYS.findIndex(([l, s]) => w === l || w === s || w.startsWith(s)) + 1; // 1..7

/** Prossima data (dopo oggi) che cade nel giorno della settimana indicato. */
function nextWeekday(today, iso) {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(today, i);
    if (((fromISO(d).getDay() + 6) % 7) + 1 === iso) return d;
  }
  return null;
}

/** "23 dicembre" / "23/12" / "il 23" → la prossima data con quel giorno (oggi compreso). */
function upcoming(today, day, month = null) {
  const t = fromISO(today);
  for (let add = 0; add < 24; add++) {
    const y = t.getFullYear() + Math.floor((t.getMonth() + (month ? 0 : add)) / 12);
    if (month) {
      const d = new Date(t.getFullYear() + add, month - 1, day);
      if (d.getDate() === day && toISO(d) >= today) return toISO(d);
    } else {
      const m = (t.getMonth() + add) % 12;
      const d = new Date(y, m, day);
      if (d.getDate() === day && toISO(d) >= today) return toISO(d);
    }
  }
  return null;
}

/** Toglie dal testo originale il pezzo trovato su quello normalizzato (stessa lunghezza). */
function cut(orig, low, m) {
  if (!m) return [orig, low];
  const a = m.index;
  const b = a + m[0].length;
  return [`${orig.slice(0, a)} ${orig.slice(b)}`, `${low.slice(0, a)} ${low.slice(b)}`];
}

const clean = (s) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.:;\-–]+|[\s,.:;\-–]+$/g, '')
    .replace(/^(?:di|a|per|che|e)\s+/i, '')
    .trim();

/** Divide un elenco della spesa: "latte, pane e 2 yogurt" → ["latte", "pane", "2 yogurt"] */
export function splitItems(text) {
  return text
    .split(/,|;|\n|\s+e\s+|\s+ed\s+|\s+\+\s+/i)
    .map((x) => clean(x).replace(/^(?:(?:il|lo|la|i|gli|le|un|uno|una|del|dello|della|dei|degli|delle)\s+|(?:l|dell|un|all)['’]\s*)/i, ''))
    .map((x) => x.trim())
    .filter(Boolean);
}

const SHOP_VERB = /^(?:compra(?:re)?|prendi|prendere|serve|servono|manca|mancano|finit[oaie]|e finit[oaie]|da comprare|spesa)\b[:\s]*/;
const REMIND_VERB = /^(?:ricordami|ricorda(?:mi|ti|rsi)?|ricordarsi|promemoria|non dimenticare|non dimenticarti)(?:\s+(?:di|che))?\b[:\s]*/;

/**
 * @param {string} text
 * @param {{ today?: string, known?: Set<string> }} opts known = prodotti già usati in spesa (normalizzati)
 * @returns {{ kind: 'shopping'|'routine'|'reminder'|'message', text: string, items?: string[], routine?: object, date?: string, time?: string }}
 */
export function parseInput(text, { today = todayISO(), known = new Set() } = {}) {
  let orig = String(text || '').trim();
  orig = [...orig].map((c) => (c.length > 1 ? c : c)).join('');
  let low = plain(orig);
  if (low.length !== orig.length) low = orig.toLowerCase(); // caso raro: si rinuncia agli accenti
  const out = { kind: 'message', text: orig };
  if (!orig) return out;

  // ---- si ripete? ----
  let routine = null;
  let m;
  if ((m = low.match(/\b(?:ogni giorno|tutti i giorni|ogni sera|ogni mattina)\b/))) {
    routine = { freq: 'daily' };
    [orig, low] = cut(orig, low, m);
  } else if ((m = low.match(new RegExp(`\\b(?:ogni|tutti i|tutte le|il|la)\\s+((?:${DAY_RE})\\b(?:\\s*(?:,|e)\\s*(?:${DAY_RE})\\b)*)`)))) {
    const days = [...new Set(m[1].split(/\s*(?:,|\be\b)\s*/).map((w) => dayIndex(w.trim())).filter((x) => x > 0))].sort();
    // "il lunedì" da solo vale come ripetizione solo se c'è "ogni"/"tutti i"
    if (/^(?:ogni|tutti|tutte)/.test(m[0]) || /\bogni settimana\b/.test(low)) {
      routine = { freq: 'weekly', days };
      [orig, low] = cut(orig, low, m);
      [orig, low] = cut(orig, low, low.match(/\bogni settimana\b/));
    }
  }
  if (!routine && (m = low.match(/\b(?:il\s+)?(\d{1,2})\s+(?:di\s+)?ogni\s+mese\b|\bogni\s+mese(?:\s+il\s+(\d{1,2}))?\b|\bogni\s+(\d{1,2})\s+del\s+mese\b/))) {
    routine = { freq: 'monthly', monthday: Math.min(31, Math.max(1, Number(m[1] || m[2] || m[3] || fromISO(today).getDate()))) };
    [orig, low] = cut(orig, low, m);
  }
  if (!routine && (m = low.match(new RegExp(`\\bogni\\s+anno\\b(?:\\s+il)?(?:\\s+(\\d{1,2})\\s+(${MONTH_RE}))?|\\b(?:il\\s+)?(\\d{1,2})\\s+(${MONTH_RE})\\s+(?:di\\s+)?ogni\\s+anno\\b`)))) {
    const dd = Number(m[1] || m[3]);
    const mm = MONTHS.indexOf(m[2] || m[4]) + 1;
    routine = { freq: 'yearly', yearday: dd && mm ? `${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}` : today.slice(5) };
    [orig, low] = cut(orig, low, m);
  }

  // ---- orario ----
  let time = null;
  if ((m = low.match(/\b(?:alle|all'|ore|h|per le)\s*(\d{1,2})(?:[:.](\d{2}))?(?:\s*(e mezza|e un quarto))?\b/))) {
    let h = Number(m[1]);
    let min = Number(m[2] || 0);
    if (m[3] === 'e mezza') min = 30;
    if (m[3] === 'e un quarto') min = 15;
    if (h <= 23 && min <= 59) {
      // "alle 5 del pomeriggio/sera"
      if (h < 12 && /\b(?:del pomeriggio|di sera|stasera)\b/.test(low)) h += 12;
      time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
      [orig, low] = cut(orig, low, m);
      [orig, low] = cut(orig, low, low.match(/\b(?:del pomeriggio|di sera|del mattino|di mattina)\b/));
    }
  }

  // ---- data di una volta ----
  let date = null;
  if (!routine) {
    if ((m = low.match(/\bdopodomani\b/))) date = addDays(today, 2);
    else if ((m = low.match(/\bdomani\b/))) date = addDays(today, 1);
    else if ((m = low.match(/\b(?:oggi|stasera|stamattina|stanotte)\b/))) {
      date = today;
      if (/stasera/.test(m[0]) && !time) time = null;
    } else if ((m = low.match(new RegExp(`\\b(?:il\\s+)?(\\d{1,2})\\s+(${MONTH_RE})\\b`)))) date = upcoming(today, Number(m[1]), MONTHS.indexOf(m[2]) + 1);
    else if ((m = low.match(/\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/))) date = upcoming(today, Number(m[1]), Number(m[2]));
    else if ((m = low.match(new RegExp(`\\b(?:(?:il|la|questo|questa|prossimo|prossima)\\s+)?(${DAY_RE})\\b(?:\\s+prossim[oa])?`)))) date = nextWeekday(today, dayIndex(m[1]));
    else if ((m = low.match(/\bil\s+(\d{1,2})\b/))) date = upcoming(today, Number(m[1]));
    if (date) [orig, low] = cut(orig, low, m);
  }

  // ---- verbi iniziali ----
  const reminderAsked = REMIND_VERB.test(low.trim());
  if (reminderAsked) {
    const lt = low.trimStart();
    const skip = low.length - lt.length + lt.match(REMIND_VERB)[0].length;
    orig = orig.slice(skip);
    low = low.slice(skip);
  }
  const shopAsked = !routine && !time && SHOP_VERB.test(low.trim());
  if (shopAsked) {
    const lt = low.trimStart();
    const skip = low.length - lt.length + lt.match(SHOP_VERB)[0].length;
    orig = orig.slice(skip);
    low = low.slice(skip);
  }

  const rest = capitalize(clean(orig));

  // ---- che cos'è ----
  if (routine) return { kind: 'routine', text: rest, routine: { ...routine, time } };
  if (time) {
    // senza giorno: oggi, oppure domani se l'ora è già passata
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const d = date || (today === todayISO() && time <= hhmm ? addDays(today, 1) : today);
    return { kind: 'reminder', text: rest, date: d, time };
  }
  if (shopAsked) return { kind: 'shopping', text: rest, items: splitItems(rest).map(capitalize) };
  // "stasera torno tardi": per oggi e senza orario è un messaggio per l'altra
  if (date === today && !reminderAsked) return { kind: 'message', text: capitalize(String(text).trim()) };
  if (date || reminderAsked) return { kind: 'reminder', text: rest, date: date || today, time: null };

  // sembra un elenco della spesa? (pezzi corti di prodotti noti o riconosciuti)
  const parts = splitItems(rest);
  const looksLikeItems =
    parts.length > 0 &&
    parts.every((p) => {
      const words = p.split(' ').filter(Boolean);
      const name = normalize(p.replace(/^\d+\s*\w{0,3}\s+/, ''));
      return words.length <= 4 && (known.has(name) || known.has(normalize(p)) || guessCategory(p) !== 'altro');
    });
  if (looksLikeItems) return { kind: 'shopping', text: rest, items: parts.map(capitalize) };

  return { kind: 'message', text: capitalize(String(text).trim()) };
}
