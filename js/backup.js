// Esportazioni: movimenti in formato Excel (CSV) e copia di sicurezza completa
// di tutti i dati dell'app, che si può anche ripristinare.

import { catOf, PEOPLE } from './money.js';
import { todayISO } from './dates.js';
import { prefs, savePrefs } from './store.js';
import { toast } from './ui.js';

/** Salva o condivide un file: su iPhone apre il foglio "Condividi" (File, iCloud Drive, Mail…). */
async function deliver(filename, text, type) {
  const file = new File([text], filename, { type });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return true;
    }
  } catch (e) {
    if (e?.name === 'AbortError') return false;
  }
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const KIND = { expense: 'Uscita', income: 'Entrata', transfer: 'Rimborso' };

/** CSV con ";" e virgola decimale: Excel e Numbers in italiano lo aprono direttamente. */
export async function exportMovementsCSV(movements, label) {
  const rows = [['Data', 'Tipo', 'Categoria', 'Descrizione', 'Importo (€)', 'Pagato da', 'Di chi è / a chi', 'Registrato da']];
  const sorted = [...movements].sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));
  for (const m of sorted) {
    const sign = m.kind === 'expense' ? -1 : 1;
    const whose = m.kind === 'transfer' ? m.to_person : m.kind === 'expense' ? (m.split === 'half' ? `A metà (${PEOPLE.join(' e ')})` : m.split) : '';
    rows.push([
      m.date.split('-').reverse().join('/'),
      KIND[m.kind] || m.kind,
      catOf(m.category).label,
      m.description || '',
      ((sign * m.amount_cents) / 100).toFixed(2).replace('.', ','),
      m.paid_by || '',
      whose || '',
      m.created_by || '',
    ]);
  }
  const text = '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
  const ok = await deliver(`Insieme - movimenti ${label}.csv`, text, 'text/csv');
  if (ok) toast('File Excel pronto');
}

/** Copia completa di tutte le sezioni in un unico file. */
export async function exportBackup(collections) {
  const data = { app: 'insieme', version: 1, exported_at: new Date().toISOString(), collections: {} };
  for (const [name, c] of Object.entries(collections)) data.collections[name] = c.everything();
  const ok = await deliver(`Insieme - copia di sicurezza ${todayISO()}.json`, JSON.stringify(data), 'application/json');
  if (ok) {
    savePrefs({ lastBackup: todayISO() });
    toast('Copia di sicurezza creata');
  }
  return ok;
}

/** Ripristina una copia: aggiunge ciò che manca e aggiorna ciò che nella copia è più recente. */
export async function importBackup(file, collections) {
  const data = JSON.parse(await file.text());
  if (data?.app !== 'insieme' || !data.collections) throw new Error('Questo file non è una copia di sicurezza di Insieme.');
  let total = 0;
  for (const [name, rows] of Object.entries(data.collections)) {
    if (collections[name] && Array.isArray(rows)) total += collections[name].importRows(rows);
  }
  return total;
}

export const backupIsOld = () => !prefs.lastBackup || Date.now() - Date.parse(prefs.lastBackup) > 30 * 864e5;
