// Date "di calendario" come stringhe YYYY-MM-DD nel fuso orario del telefono.

export function toISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const todayISO = () => toISO(new Date());

export function fromISO(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s, n) {
  const d = fromISO(s);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

/** Lunedì della settimana che contiene la data. */
export function startOfWeek(s) {
  const d = fromISO(s);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return toISO(d);
}

const LONG = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const SHORT_DOW = new Intl.DateTimeFormat('it-IT', { weekday: 'short' });
const DAY_MONTH = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long' });
const TIME = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });

export const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Sabato 28 novembre" */
export const longDate = (s) => capitalize(LONG.format(fromISO(s)));

/** "Lun" */
export const shortDow = (s) => capitalize(SHORT_DOW.format(fromISO(s)).replace('.', ''));

/** "Oggi", "Domani", "Ieri" oppure "Martedì 2 dicembre" */
export function relDay(s) {
  const t = todayISO();
  if (s === t) return 'Oggi';
  if (s === addDays(t, 1)) return 'Domani';
  if (s === addDays(t, -1)) return 'Ieri';
  return longDate(s);
}

/** "24 – 30 novembre" oppure "29 dicembre – 4 gennaio" */
export function weekLabel(start) {
  const a = fromISO(start);
  const b = fromISO(addDays(start, 6));
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} – ${DAY_MONTH.format(b)}`;
  return `${DAY_MONTH.format(a)} – ${DAY_MONTH.format(b)}`;
}

/** "alle 14:05", "ieri alle 9:30", "3 dic alle 18:00" */
export function when(iso) {
  const d = new Date(iso);
  const day = toISO(d);
  const t = todayISO();
  const time = TIME.format(d);
  if (day === t) return `alle ${time}`;
  if (day === addDays(t, -1)) return `ieri alle ${time}`;
  return `${d.getDate()} ${DAY_MONTH.format(d).split(' ')[1].slice(0, 3)} alle ${time}`;
}
