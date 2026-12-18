// Sincronizzazione con Supabase: account, "casa" condivisa e aggiornamenti in
// tempo reale. Se js/config.js è vuoto, questo modulo resta spento e l'app
// lavora solo sul telefono.

import { CONFIG } from './config.js';
import { prefs, savePrefs } from './store.js';

const SUPABASE_ESM = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/+esm';

const ERRORS = [
  [/invalid login credentials/i, 'Email o password non corretti.'],
  [/already registered|already exists/i, 'Esiste già un account con questa email: usa "Accedi".'],
  [/password should be at least/i, 'La password deve avere almeno 6 caratteri.'],
  [/email not confirmed/i, "Devi prima confermare l'email: controlla la posta."],
  [/unable to validate email|invalid email/i, 'Indirizzo email non valido.'],
  [/codice non valido/i, 'Codice non valido: controlla di averlo scritto bene.'],
  [/failed to fetch|network/i, 'Nessuna connessione. Riprova quando sei online.'],
  [/rate limit/i, 'Troppi tentativi, riprova tra qualche minuto.'],
];

export function friendlyError(err) {
  const msg = err?.message || String(err);
  for (const [re, it] of ERRORS) if (re.test(msg)) return it;
  return msg;
}

class Sync extends EventTarget {
  constructor() {
    super();
    this.enabled = Boolean(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);
    this.status = this.enabled ? 'starting' : 'local';
    this.detail = '';
    this.client = null;
    this.user = null;
    this.collections = [];
    this.channel = null;
    this.started = false;
    this.timers = new Map();
    this.resyncing = null;
    this.notifyTimers = {};
    this.notifying = false;
  }

  setStatus(status, detail = '') {
    this.status = status;
    this.detail = detail;
    this.dispatchEvent(new Event('status'));
  }

  async init(collections) {
    this.collections = collections;
    for (const c of collections) c.syncer = this;
    if (!this.enabled) return;

    try {
      const { createClient } = await import(SUPABASE_ESM);
      this.client = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true },
      });
    } catch {
      this.setStatus('offline', 'Sincronizzazione non disponibile senza connessione.');
      window.addEventListener('online', () => this.init(collections), { once: true });
      return;
    }

    const { data } = await this.client.auth.getSession();
    this.user = data.session?.user || null;

    this.client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        this.user = null;
        this.stop();
        this.setStatus('signed-out');
      } else if (session?.user && session.user.id !== this.user?.id) {
        this.user = session.user;
        this.afterLogin();
      }
    });

    window.addEventListener('online', () => this.resync());
    // iOS sospende le app in background: al ritorno riallineiamo tutto.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.resync();
    });

    if (this.user) await this.afterLogin();
    else this.setStatus('signed-out');
  }

  async afterLogin() {
    this.setStatus('syncing');
    const { data, error } = await this.client
      .from('household_members')
      .select('household_id, display_name, households(name, invite_code)')
      .eq('user_id', this.user.id)
      .limit(1);

    if (error) {
      // Offline all'avvio: usiamo la casa già nota e riproviamo più tardi.
      if (prefs.householdId) return this.start();
      return this.setStatus('offline', friendlyError(error));
    }
    if (!data.length) {
      savePrefs({ householdId: null, householdName: '', inviteCode: '' });
      return this.setStatus('no-household');
    }
    const m = data[0];
    savePrefs({
      householdId: m.household_id,
      householdName: m.households?.name || '',
      inviteCode: m.households?.invite_code || '',
      displayName: prefs.displayName || m.display_name || '',
    });
    return this.start();
  }

  // ---- account ----

  async signIn(email, password) {
    const { error } = await this.client.auth.signInWithPassword({ email, password });
    if (error) throw new Error(friendlyError(error));
  }

  /** Ritorna 'confirm' se Supabase richiede la conferma via email. */
  async signUp(email, password) {
    const { data, error } = await this.client.auth.signUp({ email, password });
    if (error) throw new Error(friendlyError(error));
    return data.session ? 'ok' : 'confirm';
  }

  async signOut() {
    await this.client.auth.signOut();
    savePrefs({ householdId: null, householdName: '', inviteCode: '' });
  }

  // ---- casa condivisa ----

  async createHousehold(name) {
    const { data, error } = await this.client.rpc('create_household', {
      p_name: name || 'Casa',
      p_display_name: prefs.displayName || null,
    });
    if (error) throw new Error(friendlyError(error));
    await this.useHousehold(Array.isArray(data) ? data[0] : data);
  }

  async joinHousehold(code) {
    const { data, error } = await this.client.rpc('join_household', {
      p_code: code.trim().toUpperCase(),
      p_display_name: prefs.displayName || null,
    });
    if (error) throw new Error(friendlyError(error));
    await this.useHousehold(Array.isArray(data) ? data[0] : data);
  }

  async useHousehold(h) {
    savePrefs({ householdId: h.id, householdName: h.name, inviteCode: h.invite_code });
    await this.start();
  }

  // ---- sincronizzazione ----

  async start() {
    this.stop();
    const hh = prefs.householdId;
    for (const c of this.collections) c.adoptHousehold(hh);

    this.channel = this.client.channel(`casa-${hh}`);
    for (const c of this.collections) {
      this.channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: c.table, filter: `household_id=eq.${hh}` },
        (payload) => {
          if (payload.new?.id) c.applyRemote(payload.new);
        },
      );
    }
    this.channel.subscribe();
    this.started = true;
    await this.resync();
  }

  stop() {
    if (this.channel) this.client.removeChannel(this.channel);
    this.channel = null;
    this.started = false;
  }

  resync() {
    if (!this.started) return Promise.resolve();
    // evita due riallineamenti sovrapposti (es. "online" e "visibile" insieme)
    this.resyncing ||= (async () => {
      this.setStatus('syncing');
      try {
        for (const c of this.collections) {
          await this.pull(c);
          await this.flush(c);
        }
        this.setStatus('online');
        this.flushNotify();
      } catch (e) {
        this.setStatus(navigator.onLine ? 'error' : 'offline', friendlyError(e));
      } finally {
        this.resyncing = null;
      }
    })();
    return this.resyncing;
  }

  /** Avviso subito all'altra persona (es. "sono al supermercato"); senza rete non parte. */
  ping(type, extra = {}) {
    if (!this.started) return;
    this.client.functions.invoke('notify', { body: { type, ...extra } }).catch(() => {});
  }

  // ---- avvisi all'altra persona ----

  /**
   * Segnala una novità da avvisare (messaggio in bacheca, cosa nella spesa).
   * Gli avvisi della spesa aspettano un po', così più prodotti aggiunti di
   * seguito arrivano in un solo avviso. Senza rete restano in coda.
   */
  notify(type, id) {
    if (!this.enabled) return;
    const q = this.loadNotify();
    q.push({ type, id, at: Date.now() });
    this.saveNotify(q);
    clearTimeout(this.notifyTimers[type]);
    this.notifyTimers[type] = setTimeout(() => this.flushNotify(), type === 'shopping' ? 20000 : 1500);
  }

  loadNotify() {
    try {
      return JSON.parse(localStorage.getItem('insieme:notify') || '[]');
    } catch {
      return [];
    }
  }

  saveNotify(q) {
    try {
      localStorage.setItem('insieme:notify', JSON.stringify(q));
    } catch {
      /* pazienza: l'avviso non partirà */
    }
  }

  async flushNotify() {
    if (!this.started || this.notifying) return;
    // le novità vecchie di ore non vale più la pena avvisarle
    const q = this.loadNotify().filter((e) => Date.now() - e.at < 6 * 3600e3);
    if (!q.length) return this.saveNotify([]);
    this.notifying = true;
    try {
      // prima mettiamo nel cloud le righe, così il server le trova
      for (const c of this.collections) await this.flush(c);
      for (const type of ['message', 'shopping']) {
        const ids = [...new Set(q.filter((e) => e.type === type).map((e) => e.id))];
        if (!ids.length) continue;
        const { error } = await this.client.functions.invoke('notify', { body: { type, ids } });
        if (error) throw error;
      }
      // tolgo solo quelle mandate: nel frattempo potrebbero esserne arrivate altre
      const sent = new Set(q.map((e) => `${e.type}:${e.id}`));
      this.saveNotify(this.loadNotify().filter((e) => !sent.has(`${e.type}:${e.id}`)));
    } catch {
      /* si riprova al prossimo riallineamento */
    } finally {
      this.notifying = false;
    }
  }

  async pull(c) {
    const { data, error } = await this.client.from(c.table).select('*').eq('household_id', prefs.householdId);
    if (error) throw error;
    c.applyRemoteBatch(data);
  }

  async flush(c) {
    const rows = c.pendingFor(prefs.householdId);
    if (!rows.length) return;
    let { error } = await this.client.from(c.table).upsert(rows.map((r) => c.toRemote(r)));
    // se il database non ha ancora la colonna "photos", mandiamo il resto
    if (error && /photos/.test(error.message || '')) {
      ({ error } = await this.client.from(c.table).upsert(rows.map((r) => {
        const { photos, ...rest } = c.toRemote(r);
        return rest;
      })));
    }
    if (error) throw error;
    c.markSynced(rows);
  }

  /** Chiamato dopo ogni modifica locale: invia al cloud dopo un attimo. */
  schedule(c) {
    if (!this.started) return;
    clearTimeout(this.timers.get(c));
    this.timers.set(
      c,
      setTimeout(async () => {
        try {
          await this.flush(c);
          if (this.status !== 'online') this.setStatus('online');
        } catch (e) {
          this.setStatus(navigator.onLine ? 'error' : 'offline', friendlyError(e));
        }
      }, 400),
    );
  }
}

export const sync = new Sync();
