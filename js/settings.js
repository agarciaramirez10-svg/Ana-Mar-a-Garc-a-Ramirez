// Pannello "Account e condivisione": nome, accesso, casa condivisa.

import { prefs, savePrefs } from './store.js';
import { sync } from './sync.js';
import { esc, openSheet, toast } from './ui.js';
import { exportBackup, importBackup } from './backup.js';
import { enablePush, disablePush, PUSH_KINDS, pushPrefs, pushState, setPushPref, testPush } from './push.js';

export const STATUS_LABEL = {
  local: 'Solo su questo telefono',
  starting: 'Avvio…',
  'signed-out': 'Non hai effettuato l’accesso',
  'no-household': 'Collega la vostra casa',
  syncing: 'Sincronizzazione…',
  online: 'Sincronizzato',
  offline: 'Offline: le modifiche partiranno appena torna la rete',
  error: 'Errore di sincronizzazione',
};

export function openSettings(collections = null) {
  let body;
  const onStatus = () => body && draw();
  sync.addEventListener('status', onStatus);

  openSheet({
    title: 'Account e condivisione',
    render(b) {
      body = b;
      draw();
    },
    onClose: () => sync.removeEventListener('status', onStatus),
  });

  function nameField() {
    return `
      <label class="field"><span>Il tuo nome</span>
        <input id="display-name" value="${esc(prefs.displayName)}" placeholder="es. Ana" autocapitalize="words" />
        <small>Si vede accanto alle cose che aggiungi.</small></label>`;
  }

  function draw() {
    const s = sync.status;
    let html = `<div class="status-line status-${s}"><span class="sync-dot"></span> ${esc(STATUS_LABEL[s] || s)}</div>`;
    if (sync.detail && (s === 'error' || s === 'offline')) html += `<p class="hint">${esc(sync.detail)}</p>`;

    if (s === 'local') {
      html += nameField();
      html += `
        <div class="card info">
          <p><b>La condivisione non è ancora attiva.</b> Per ora tutto è salvato su questo iPhone.</p>
          <p>Per vedere la stessa lista sui vostri due telefoni bisogna collegare un database gratuito (Supabase): ci vogliono circa 10 minuti, la guida è nel file <code>README.md</code>.</p>
        </div>`;
    } else if (s === 'signed-out' || s === 'starting') {
      html += nameField();
      html += `
        <form class="form" id="auth-form">
          <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required /></label>
          <label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" minlength="6" required /></label>
          <p class="form-error" id="auth-error" hidden></p>
          <div class="form-actions">
            <button type="submit" class="btn" name="mode" value="signup">Crea account</button>
            <button type="submit" class="btn primary" name="mode" value="signin">Accedi</button>
          </div>
        </form>`;
    } else if (s === 'no-household') {
      html += nameField();
      html += `
        <div class="card">
          <h3>Create la vostra casa</h3>
          <p class="hint">Lo fa uno dei due. Poi l’altra persona entra con il codice.</p>
          <form class="form" id="create-form">
            <label class="field"><span>Nome della casa</span><input name="name" placeholder="es. Casa nostra" value="Casa" /></label>
            <button type="submit" class="btn primary">Crea</button>
          </form>
        </div>
        <div class="card">
          <h3>Hai un codice?</h3>
          <form class="form" id="join-form">
            <label class="field"><span>Codice invito</span><input name="code" placeholder="es. 7K2QXM" autocapitalize="characters" required /></label>
            <button type="submit" class="btn">Entra</button>
          </form>
        </div>
        <p class="form-error" id="hh-error" hidden></p>
        <button type="button" class="link-btn" id="logout">Esci (${esc(sync.user?.email || '')})</button>`;
    } else if (!prefs.householdId) {
      html += nameField();
    } else {
      html += nameField();
      html += `<div class="card" id="push-card"><h3>🔔 Avvisi</h3><p class="hint">Controllo…</p></div>`;
      html += `
        <div class="card">
          <h3>${esc(prefs.householdName || 'Casa')}</h3>
          <p>Codice per invitare l’altra persona:</p>
          <div class="invite"><code>${esc(prefs.inviteCode)}</code></div>
          <button type="button" class="btn primary wide" id="copy-code">📲 Invia link e codice</button>
          <p class="hint">Si apre WhatsApp, Messaggi o Mail: l’altra persona riceve il link dell’app e il codice. Deve aprire il link in Safari, aggiungere l’app alla schermata Home, creare un account e scegliere “Hai un codice?”.</p>
        </div>
        <button type="button" class="link-btn" id="logout">Esci (${esc(sync.user?.email || '')})</button>`;
    }
    if (collections) {
      html += `
        <div class="card">
          <h3>💾 Copia di sicurezza</h3>
          <p class="hint">Un file con tutta l'app (messaggi, spesa, cene, casa, promemoria) da salvare su iCloud Drive. ${prefs.lastBackup ? `Ultima copia: ${esc(prefs.lastBackup.split('-').reverse().join('/'))}.` : 'Non hai ancora fatto nessuna copia.'}</p>
          <div class="stack">
            <button type="button" class="btn" id="backup-now">💾 Fai la copia</button>
            <label class="btn file-btn">↩︎ Ripristina da una copia<input type="file" accept=".json,application/json" id="backup-restore" hidden /></label>
          </div>
        </div>`;
    }
    body.innerHTML = html;
    wire();
    if (body.querySelector('#push-card')) drawPush();
  }

  async function drawPush() {
    const card = body.querySelector('#push-card');
    if (!card) return;
    const state = await pushState();
    let html = '<h3>🔔 Avvisi</h3>';
    if (state === 'install') {
      html += '<p>Per ricevere gli avvisi apri l’app dall’icona <b>Insieme</b> sulla schermata Home (non da Safari).</p>';
    } else if (state === 'unsupported') {
      html += '<p>Questo telefono non può ricevere avvisi dalle app web. Su iPhone serve iOS 16.4 o successivo: Impostazioni → Generali → Aggiornamento software.</p>';
    } else if (state === 'denied') {
      html += '<p>Gli avvisi sono bloccati. Per attivarli: <b>Impostazioni</b> dell’iPhone → <b>Notifiche</b> → <b>Insieme</b> → <b>Consenti notifiche</b>.</p>';
    } else if (state === 'off') {
      html += `<p class="hint">Ricevi un avviso quando l’altra persona ti lascia un messaggio, aggiunge cose alla spesa, quando c’è da pagare qualcosa e per la cena di stasera.</p>
        <button type="button" class="btn primary wide" id="push-on">🔔 Attiva gli avvisi</button>
        <p class="form-error" id="push-error" hidden></p>`;
    } else {
      const p = pushPrefs();
      html += `<p class="hint">Avvisi attivi su questo telefono. Scegli quali ricevere:</p>
        <div class="toggles">${PUSH_KINDS.map(
          ([k, label]) => `<label class="toggle"><span>${label}</span><input type="checkbox" data-kind="${k}" ${p[k] ? 'checked' : ''} /><i aria-hidden="true"></i></label>`,
        ).join('')}</div>
        <div class="form-actions">
          <button type="button" class="btn" id="push-test">Prova</button>
          <button type="button" class="btn" id="push-off">Disattiva</button>
        </div>
        <p class="form-error" id="push-error" hidden></p>`;
    }
    card.innerHTML = html;
    const showErr = (m) => {
      const e = card.querySelector('#push-error');
      if (e) {
        e.textContent = m;
        e.hidden = false;
      }
    };
    card.querySelector('#push-on')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Attivazione…';
      try {
        await enablePush();
        toast('Avvisi attivati 🔔');
        drawPush();
      } catch (err) {
        e.target.disabled = false;
        e.target.textContent = '🔔 Attiva gli avvisi';
        showErr(err.message);
      }
    });
    card.querySelector('#push-off')?.addEventListener('click', async () => {
      try {
        await disablePush();
        toast('Avvisi disattivati su questo telefono');
      } catch (err) {
        showErr(err.message);
      }
      drawPush();
    });
    card.querySelector('#push-test')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const n = await testPush();
        toast(n ? 'Avviso di prova inviato: arriva tra qualche secondo' : 'Nessun telefono iscritto: prova a disattivare e riattivare');
      } catch (err) {
        showErr(err.message);
      }
      e.target.disabled = false;
    });
    card.querySelectorAll('[data-kind]').forEach((cb) =>
      cb.addEventListener('change', async () => {
        try {
          await setPushPref(cb.dataset.kind, cb.checked);
        } catch (err) {
          showErr(err.message);
        }
      }),
    );
  }

  function wire() {
    body.querySelector('#display-name')?.addEventListener('change', (e) => {
      savePrefs({ displayName: e.target.value.trim() });
      toast('Nome salvato');
    });

    const authForm = body.querySelector('#auth-form');
    authForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const mode = e.submitter?.value || 'signin';
      const d = new FormData(authForm);
      const err = body.querySelector('#auth-error');
      err.hidden = true;
      busy(authForm, true);
      try {
        if (mode === 'signup') {
          const r = await sync.signUp(String(d.get('email')), String(d.get('password')));
          if (r === 'confirm') toast('Ti ho mandato un’email: conferma e poi accedi', { duration: 6000 });
        } else {
          await sync.signIn(String(d.get('email')), String(d.get('password')));
        }
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
      } finally {
        busy(authForm, false);
      }
    });

    for (const [id, fn] of [
      ['#create-form', (d) => sync.createHousehold(String(d.get('name')).trim())],
      ['#join-form', (d) => sync.joinHousehold(String(d.get('code')))],
    ]) {
      const f = body.querySelector(id);
      f?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = body.querySelector('#hh-error');
        err.hidden = true;
        busy(f, true);
        try {
          await fn(new FormData(f));
          toast('Fatto! Ora la lista è condivisa');
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
          busy(f, false);
        }
      });
    }

    body.querySelector('#copy-code')?.addEventListener('click', async () => {
      const link = location.origin + location.pathname;
      const text = `🏠 Ti invito su Insieme, la nostra app di casa.\n\n1. Apri questo link in Safari: ${link}\n2. Tocca Condividi → "Aggiungi alla schermata Home"\n3. Apri l'app, crea il tuo account e in "Hai un codice?" scrivi: ${prefs.inviteCode}`;
      try {
        if (navigator.share) await navigator.share({ text });
        else {
          await navigator.clipboard.writeText(text);
          toast('Messaggio copiato: incollalo dove vuoi');
        }
      } catch {
        /* condivisione annullata */
      }
    });

    body.querySelector('#logout')?.addEventListener('click', () => sync.signOut());
    body.querySelector('#backup-now')?.addEventListener('click', async () => {
      await exportBackup(collections);
      draw();
    });
    body.querySelector('#backup-restore')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const n = await importBackup(file, collections);
        toast(n ? `Ripristino completato: ${n} elementi recuperati` : 'Era già tutto aggiornato');
      } catch (err) {
        toast(err.message || 'File non valido', { duration: 6000 });
      }
      e.target.value = '';
    });
  }
}

function busy(form, on) {
  for (const b of form.querySelectorAll('button')) b.disabled = on;
}
