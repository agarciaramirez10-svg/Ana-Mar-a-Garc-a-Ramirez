// Dati e calcoli della sezione Soldi: categorie, importi, saldo tra le due
// persone, scadenze ricorrenti. Gli importi sono sempre in centesimi (interi).

import { addDays, fromISO, toISO, todayISO } from './dates.js';

/** Le persone che pagano. Il nome deve coincidere con "Il tuo nome" nell'app. */
export const PEOPLE = ['Ana', 'Yaney'];

export const EXPENSE_CATEGORIES = [
  { id: 'mutuo', label: 'Mutuo', emoji: '🏠' },
  { id: 'bollette', label: 'Bollette', emoji: '💡' },
  { id: 'spesa', label: 'Spesa alimentare', emoji: '🛒' },
  { id: 'finestre', label: 'Rate finestre', emoji: '🪟' },
  { id: 'assicurazione', label: 'Rate assicurazione', emoji: '🛡️' },
  { id: 'trasporti', label: 'Trasporti', emoji: '🚗' },
  { id: 'salute', label: 'Salute', emoji: '💊' },
  { id: 'scuola_alis', label: 'Scuola e nido Alis', emoji: '🎒' },
  { id: 'musica_alis', label: 'Musica Alis', emoji: '🎵' },
  { id: 'alis', label: 'Altro per Alis', emoji: '🧸' },
  { id: 'svago', label: 'Svago e uscite', emoji: '🎉' },
  { id: 'abbigliamento', label: 'Abbigliamento', emoji: '👕' },
  { id: 'casa', label: 'Casa e riparazioni', emoji: '🔧' },
  { id: 'regali', label: 'Regali', emoji: '🎁' },
  { id: 'altro', label: 'Altro', emoji: '📦' },
];

export const INCOME_CATEGORIES = [
  { id: 'stipendio', label: 'Stipendio', emoji: '💼' },
  { id: 'entrate_altro', label: 'Altre entrate', emoji: '💰' },
];

export const CATEGORY = Object.fromEntries(
  [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES, { id: 'rimborso', label: 'Rimborso', emoji: '🔁' }].map((c) => [c.id, c]),
);

export const catOf = (id) => CATEGORY[id] || CATEGORY.altro;

export const FREQUENCIES = [
  { id: 'once', label: 'Una volta', months: 0 },
  { id: 'monthly', label: 'Ogni mese', months: 1 },
  { id: 'bimonthly', label: 'Ogni 2 mesi', months: 2 },
  { id: 'quarterly', label: 'Ogni 3 mesi', months: 3 },
  { id: 'semiannual', label: 'Ogni 6 mesi', months: 6 },
  { id: 'yearly', label: 'Ogni anno', months: 12 },
];

// ---------------------------------------------------------------- importi

const EUR = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });

/** 123456 -> "1.234,56 €" */
export const money = (cents) => EUR.format((cents || 0) / 100);

/** "12,50" / "12.50" / "1.234,5" / "€ 40" -> centesimi, oppure null se non valido */
export function parseAmount(text) {
  let t = String(text || '').replace(/[€\s]/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100);
}

/** centesimi -> "12,50" per i campi di testo */
export const amountInput = (cents) => (cents ? (cents / 100).toFixed(2).replace('.', ',') : '');

// ---------------------------------------------------------------- date

const MONTH = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' });
const MONTH_SHORT = new Intl.DateTimeFormat('it-IT', { month: 'short' });

export const monthKey = (iso) => iso.slice(0, 7); // "2026-11"
export const monthLabel = (key) => {
  const s = MONTH.format(fromISO(`${key}-01`));
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const monthShort = (key) => MONTH_SHORT.format(fromISO(`${key}-01`)).replace('.', '');

export function addMonths(iso, n) {
  const d = fromISO(iso);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last)); // 31 gennaio + 1 mese = 28/29 febbraio
  return toISO(d);
}

export const shiftMonth = (key, n) => monthKey(addMonths(`${key}-01`, n));

// ---------------------------------------------------------------- saldo tra le persone

/**
 * Per ogni persona: quanto ha pagato per la casa meno quanto le spettava.
 * Positivo = deve ricevere, negativo = deve dare.
 * - uscita "a metà": chi paga anticipa anche la parte dell'altra
 * - uscita "solo di X": è tutta a carico di X
 * - rimborso da X a Y: X restituisce soldi a Y
 */
export function balances(movements) {
  const net = Object.fromEntries(PEOPLE.map((p) => [p, 0]));
  for (const m of movements) {
    const amt = m.amount_cents || 0;
    if (m.kind === 'expense') {
      if (!(m.paid_by in net)) continue;
      net[m.paid_by] += amt;
      if (m.split === 'half') for (const p of PEOPLE) net[p] -= amt / PEOPLE.length;
      else if (m.split in net) net[m.split] -= amt;
      else net[m.paid_by] -= amt; // persona sconosciuta: nessun debito
    } else if (m.kind === 'transfer') {
      if (m.paid_by in net) net[m.paid_by] += amt;
      if (m.to_person in net) net[m.to_person] -= amt;
    }
  }
  return net;
}

/** { from, to, amount } oppure null se siete pari (meno di 1 centesimo). */
export function whoOwes(movements) {
  const net = balances(movements);
  const [a, b] = PEOPLE;
  const n = Math.round(net[a]);
  if (Math.abs(n) < 1) return null;
  return n > 0 ? { from: b, to: a, amount: n } : { from: a, to: b, amount: -n };
}

// ---------------------------------------------------------------- scadenze

export function nextDue(bill) {
  const f = FREQUENCIES.find((x) => x.id === bill.frequency);
  if (!f || !f.months) return null;
  return addMonths(bill.next_due, f.months);
}

export function billStatus(bill) {
  const t = todayISO();
  if (!bill.active) return 'finished';
  if (bill.next_due < t) return 'overdue';
  if (bill.next_due <= addDays(t, 7)) return 'soon';
  return 'later';
}

/** Quanto resta da pagare di una rateizzazione (null se non ha un numero di rate). */
export function remaining(bill) {
  if (!bill.installments_total) return null;
  const left = Math.max(0, bill.installments_total - (bill.installments_paid || 0));
  return { left, cents: left * (bill.amount_cents || 0) };
}
