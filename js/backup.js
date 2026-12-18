// Copia di sicurezza completa di tutti i dati dell'app, che si può anche ripristinare.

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
