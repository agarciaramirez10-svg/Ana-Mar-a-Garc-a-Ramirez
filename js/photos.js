// Foto per prodotti della spesa, riparazioni e messaggi.
//
// - La foto viene rimpicciolita sul telefono (max 1600 px, JPEG): pesa poco e
//   perde i dati nascosti (per esempio la posizione GPS).
// - Si salva subito sul telefono (IndexedDB), così si vede anche senza rete,
//   e poi si carica nello spazio privato "foto" di Supabase, nella cartella
//   della propria casa: solo i membri della casa possono vederla.
// - Nelle righe (prodotto, riparazione, messaggio) si salva solo il nome del
//   file, nel campo "photos".

import { prefs, uuid } from './store.js';
import { sync } from './sync.js';
import { esc, toast } from './ui.js';

const BUCKET = 'foto';
const MAX_SIDE = 1600;
const MAX_PHOTOS = 6;
const urls = new Map(); // nome file → URL da mostrare

// ---------------------------------------------------------------- archivio sul telefono

let dbPromise = null;
function idb() {
  dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('insieme-foto', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('foto');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idbDo(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('foto', mode);
    const req = fn(tx.objectStore('foto'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}

const idbGet = (k) => idbDo('readonly', (s) => s.get(k)).catch(() => undefined);
const idbPut = (k, v) => idbDo('readwrite', (s) => s.put(v, k)).catch(() => undefined);
const idbDel = (k) => idbDo('readwrite', (s) => s.delete(k)).catch(() => undefined);

async function idbPending() {
  const db = await idb();
  return new Promise((resolve) => {
    const out = [];
    const req = db.transaction('foto').objectStore('foto').openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return resolve(out);
      if (c.value?.pending) out.push([c.key, c.value.blob]);
      c.continue();
    };
    req.onerror = () => resolve(out);
  });
}

// ---------------------------------------------------------------- foto

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Foto non leggibile'));
    };
    img.src = url;
  });
}

/** Rimpicciolisce e converte in JPEG (l'immagine disegnata è già girata nel verso giusto). */
async function shrink(file) {
  const { img, url } = await loadImage(file);
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!blob) throw new Error('Foto non leggibile');
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const remoteKey = (name) => `${prefs.householdId}/${name}`;

/** Salva una foto scelta dall'utente e ritorna il nome del file. */
export async function addPhoto(file) {
  const blob = await shrink(file);
  const name = `${uuid()}.jpg`;
  await idbPut(name, { blob, pending: true });
  urls.set(name, URL.createObjectURL(blob));
  uploadPending();
  return name;
}

let uploading = false;

/** Carica le foto rimaste solo sul telefono (es. fatte senza rete). */
export async function uploadPending() {
  if (uploading || !sync.started || !sync.client || !prefs.householdId) return;
  uploading = true;
  try {
    for (const [name, blob] of await idbPending()) {
      const { error } = await sync.client.storage
        .from(BUCKET)
        .upload(remoteKey(name), blob, { contentType: 'image/jpeg', upsert: true });
      if (error) break; // riproviamo al prossimo collegamento
      await idbPut(name, { blob, pending: false });
    }
  } catch {
    /* riproviamo più tardi */
  } finally {
    uploading = false;
  }
}

/** URL da mostrare per una foto (dal telefono, o scaricata dal cloud). */
export async function photoURL(name) {
  if (urls.has(name)) return urls.get(name);
  const local = await idbGet(name);
  if (local?.blob) {
    const u = URL.createObjectURL(local.blob);
    urls.set(name, u);
    return u;
  }
  if (!sync.started || !sync.client || !prefs.householdId) return null;
  const { data, error } = await sync.client.storage.from(BUCKET).download(remoteKey(name));
  if (error || !data) return null;
  await idbPut(name, { blob: data, pending: false });
  const u = URL.createObjectURL(data);
  urls.set(name, u);
  return u;
}

/** Toglie una foto dal telefono e dal cloud. */
export async function removePhoto(name) {
  const u = urls.get(name);
  if (u) URL.revokeObjectURL(u);
  urls.delete(name);
  await idbDel(name);
  if (sync.started && sync.client && prefs.householdId) {
    sync.client.storage.from(BUCKET).remove([remoteKey(name)]).catch(() => {});
  }
}

// ---------------------------------------------------------------- interfaccia

/** Fila di miniature; con editable anche "×" per togliere e il pulsante 📷. */
export function stripHTML(names = [], { editable = false, label = 'Foto' } = {}) {
  if (!editable && !names.length) return '';
  return `<div class="photo-strip">${names
    .map(
      (n) => `<span class="ph"><button type="button" class="ph-open" data-photo="${esc(n)}" aria-label="Apri la foto"><img alt="" data-name="${esc(n)}" /></button>${
        editable ? `<button type="button" class="ph-del" data-del-photo="${esc(n)}" aria-label="Togli la foto">×</button>` : ''
      }</span>`,
    )
    .join('')}${
    editable && names.length < MAX_PHOTOS
      ? `<button type="button" class="ph ph-add" data-add-photo><span aria-hidden="true">📷</span><span>${esc(label)}</span></button>`
      : ''
  }</div>`;
}

/** Carica le immagini delle miniature presenti nel contenitore. */
export function hydrate(root) {
  root.querySelectorAll('img[data-name]').forEach(async (img) => {
    if (img.getAttribute('src')) return;
    const u = await photoURL(img.dataset.name);
    if (u) img.src = u;
    else img.closest('.ph, .row-ph')?.classList.add('missing');
  });
}

/** Apre il selettore del telefono (fotocamera o libreria). */
export function pickPhoto() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    input.addEventListener('change', () => {
      resolve(input.files?.[0] || null);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}

/** Foto a tutto schermo; si chiude toccando. */
export async function openViewer(name) {
  const el = document.createElement('div');
  el.className = 'viewer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Foto');
  el.innerHTML = '<button type="button" class="viewer-close" aria-label="Chiudi">✕</button><img alt="Foto" />';
  document.body.append(el);
  const close = () => {
    el.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => e.key === 'Escape' && close();
  el.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  const u = await photoURL(name);
  if (u) el.querySelector('img').src = u;
  else {
    close();
    toast('Foto non disponibile senza connessione');
  }
}

/**
 * Collega una fila di miniature modificabile.
 * get() ritorna i nomi attuali; set(nomi) li salva e ridisegna.
 */
export function wireStrip(container, { get, set }) {
  container.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-photo]');
    if (del) {
      const n = del.dataset.delPhoto;
      set(get().filter((x) => x !== n));
      removePhoto(n);
      return;
    }
    if (e.target.closest('[data-add-photo]')) {
      const file = await pickPhoto();
      if (!file) return;
      try {
        const name = await addPhoto(file);
        set([...get(), name]);
      } catch {
        toast('Non riesco a leggere questa foto');
      }
      return;
    }
    const open = e.target.closest('[data-photo]');
    if (open) openViewer(open.dataset.photo);
  });
}
