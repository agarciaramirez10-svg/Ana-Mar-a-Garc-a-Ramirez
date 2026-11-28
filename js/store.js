// Archivio locale: i dati vivono prima di tutto sul telefono (così l'app
// funziona anche senza rete) e il modulo sync.js li allinea con il cloud.

const PREFIX = 'insieme:';

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // spazio pieno o storage bloccato: i dati restano in memoria per questa sessione
  }
}

export const prefs = Object.assign(
  { displayName: '', householdId: null, householdName: '', inviteCode: '', installHintDismissed: false },
  load('prefs', {}),
);

export function savePrefs(patch) {
  Object.assign(prefs, patch);
  save('prefs', prefs);
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const ts = (x) => Date.parse(x) || 0;

/** UUID sempre uguale per lo stesso testo: le righe iniziali hanno lo stesso id su tutti i telefoni. */
export function stableId(text) {
  let hex = '';
  for (const seed of [0x811c9dc5, 0x01000193, 0x2f8f5b11, 0x9e3779b9]) {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    hex += h.toString(16).padStart(8, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const LOCAL_HOUSEHOLD = 'local';

/**
 * Una raccolta di righe (es. i prodotti della spesa) salvata sul telefono.
 * Le righe non vengono mai cancellate davvero: si segnano come `deleted`, così
 * le modifiche fatte offline su due telefoni si uniscono senza perdere nulla
 * (vince la modifica più recente).
 */
export class Collection extends EventTarget {
  constructor(name, table, columns) {
    super();
    this.name = name;
    this.table = table;
    this.columns = columns;
    this.syncer = null;
    this.rows = new Map(load(`col:${name}`, []).map((r) => [r.id, r]));
    this.pending = new Map(load(`pending:${name}`, []).map((r) => [r.id, r]));
  }

  all() {
    return [...this.rows.values()].filter((r) => !r.deleted);
  }

  everything() {
    return [...this.rows.values()];
  }

  get(id) {
    const r = this.rows.get(id);
    return r && !r.deleted ? r : null;
  }

  upsert(data) {
    const now = new Date().toISOString();
    const existing = data.id ? this.rows.get(data.id) : null;
    const row = {
      ...(existing || { id: uuid(), created_at: now, deleted: false }),
      ...data,
      updated_at: now,
    };
    if (!row.household_id) row.household_id = prefs.householdId || LOCAL_HOUSEHOLD;
    this.rows.set(row.id, row);
    this.pending.set(row.id, row);
    this.persist();
    this.emit();
    this.syncer?.schedule(this);
    return row;
  }

  upsertMany(list) {
    const out = [];
    const syncer = this.syncer;
    this.syncer = null; // un solo invio alla fine
    try {
      for (const data of list) out.push(this.upsert(data));
    } finally {
      this.syncer = syncer;
    }
    syncer?.schedule(this);
    return out;
  }

  remove(id) {
    return this.upsert({ id, deleted: true });
  }

  /**
   * Righe iniziali (es. le stanze di default). Hanno una data "antica", così
   * qualsiasi modifica vera fatta su un altro telefono vince sempre su di loro.
   */
  seed(list) {
    const old = '2000-01-01T00:00:00.000Z';
    for (const data of list) {
      if (this.rows.has(data.id)) continue;
      const row = { deleted: false, ...data, created_at: old, updated_at: old, household_id: prefs.householdId || LOCAL_HOUSEHOLD };
      this.rows.set(row.id, row);
      this.pending.set(row.id, row);
    }
    this.persist();
    this.emit();
    this.syncer?.schedule(this);
  }

  // ---- usati da sync.js ----

  /** Applica una riga arrivata dal cloud. Ritorna true se ha cambiato qualcosa. */
  applyRemote(row, { silent = false } = {}) {
    const pending = this.pending.get(row.id);
    if (pending) {
      if (ts(pending.updated_at) >= ts(row.updated_at)) return false;
      this.pending.delete(row.id); // qualcuno l'ha modificata dopo di noi
    }
    const local = this.rows.get(row.id);
    if (local && ts(local.updated_at) >= ts(row.updated_at)) return false;
    this.rows.set(row.id, { ...row });
    if (!silent) {
      this.persist();
      this.emit();
    }
    return true;
  }

  applyRemoteBatch(rows) {
    let changed = false;
    for (const r of rows) changed = this.applyRemote(r, { silent: true }) || changed;
    if (changed) {
      this.persist();
      this.emit();
    }
  }

  /** Ripristino da copia di sicurezza: tiene la versione più recente di ogni riga. */
  importRows(list) {
    const hh = prefs.householdId || LOCAL_HOUSEHOLD;
    let n = 0;
    for (const r of list) {
      if (!r?.id) continue;
      const local = this.rows.get(r.id);
      if (local && ts(local.updated_at) >= ts(r.updated_at)) continue;
      const row = { ...r, household_id: hh };
      this.rows.set(row.id, row);
      this.pending.set(row.id, row);
      n += 1;
    }
    if (n) {
      this.persist();
      this.emit();
      this.syncer?.schedule(this);
    }
    return n;
  }

  /** Le righe create prima di collegarsi al cloud passano alla famiglia. */
  adoptHousehold(householdId) {
    let changed = false;
    for (const r of this.rows.values()) {
      if (r.household_id === LOCAL_HOUSEHOLD) {
        r.household_id = householdId;
        this.pending.set(r.id, r);
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  pendingFor(householdId) {
    return [...this.pending.values()].filter((r) => r.household_id === householdId);
  }

  markSynced(rows) {
    for (const r of rows) {
      const p = this.pending.get(r.id);
      if (p && p.updated_at === r.updated_at) this.pending.delete(r.id);
    }
    save(`pending:${this.name}`, [...this.pending.values()]);
  }

  toRemote(row) {
    const out = {};
    for (const c of this.columns) if (c in row) out[c] = row[c];
    return out;
  }

  persist() {
    save(`col:${this.name}`, [...this.rows.values()]);
    save(`pending:${this.name}`, [...this.pending.values()]);
  }

  emit() {
    this.dispatchEvent(new Event('change'));
  }
}
