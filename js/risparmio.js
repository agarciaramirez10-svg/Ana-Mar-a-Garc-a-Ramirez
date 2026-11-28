// Risparmio: salvadanai (vacanza, per Alis…) e progetti/corsi con i loro costi
// (patente, corsi nostri, danza, nuoto, musica di Alis…).

import { addDays, capitalize, fromISO, todayISO } from './dates.js';
import { amountInput, money, monthKey, parseAmount, PEOPLE } from './money.js';
import { prefs, stableId, uuid } from './store.js';
import { esc, openSheet, toast } from './ui.js';

const DEFAULT_GOALS = [
  { name: 'Vacanza', emoji: '🏖️' },
  { name: 'Per Alis', emoji: '🧸' },
];

const GOAL_EMOJIS = ['🏖️', '🧸', '✈️', '🏠', '🚗', '🎁', '🎓', '💍', '🛋️', '🩺', '🎄', '🐷'];
const PROJECT_EMOJIS = ['🚗', '🎓', '🩰', '🏊', '🎵', '⚽', '🎨', '💻', '🗣️', '🏋️', '📚', '✨'];
const FOR_WHOM = [...PEOPLE, 'Alis', 'Tutti'];

// Modelli per creare un progetto in un tocco: poi si mettono gli importi.
const TEMPLATES = [
  { name: 'Patente', emoji: '🚗', for_whom: PEOPLE[0], costs: ['Iscrizione autoscuola', 'Esame di teoria', 'Lezioni di guida', 'Esame pratico'] },
  { name: 'Danza Alis', emoji: '🩰', for_whom: 'Alis', costs: ['Iscrizione', 'Retta', 'Body e scarpette', 'Saggio'] },
  { name: 'Nuoto Alis', emoji: '🏊', for_whom: 'Alis', costs: ['Iscrizione', 'Certificato medico', 'Retta', 'Costume, cuffia e occhialini'] },
  { name: 'Musica Alis', emoji: '🎵', for_whom: 'Alis', costs: ['Iscrizione', 'Retta', 'Strumento', 'Libri'] },
  { name: 'Corso', emoji: '🎓', for_whom: PEOPLE[0], costs: ['Iscrizione', 'Materiale', 'Esame'] },
];

const SHORT = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const shortDate = (iso) => SHORT.format(fromISO(iso));
const me = () => (PEOPLE.includes(prefs.displayName) ? prefs.displayName : PEOPLE[0]);

function seg(name, options, value) {
  return `<div class="seg small" role="radiogroup">${options
    .map(([v, l]) => `<label><input type="radio" name="${name}" value="${esc(v)}" ${v === value ? 'checked' : ''} /><span>${esc(l)}</span></label>`)
    .join('')}</div>`;
}

function emojiPicker(list, value) {
  return `<div class="emoji-grid">${list.map((e) => `<button type="button" class="emoji-opt" data-emoji="${e}" aria-pressed="${e === value}">${e}</button>`).join('')}</div>`;
}

function monthsUntil(iso) {
  const a = fromISO(todayISO());
  const b = fromISO(iso);
  return Math.max(1, (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth());
}

export function mountRisparmio(root, { goals, savings, projects, movements }, { setSubtitle, newBill }) {
  if (!goals.everything().length) {
    goals.seed(DEFAULT_GOALS.map((g, i) => ({ id: stableId(`goal:${g.name.toLowerCase()}`), ...g, target_cents: null, deadline: null, sort: i })));
  }

  const savedIn = (goalId) => savings.all().filter((e) => e.goal_id === goalId).reduce((s, e) => s + e.amount_cents, 0);
  const costsOf = (p) => p.costs || [];
  const projectTotals = (p) => {
    const c = costsOf(p);
    const total = c.reduce((s, x) => s + (x.amount_cents || 0), 0);
    const paid = c.filter((x) => x.paid).reduce((s, x) => s + (x.amount_cents || 0), 0);
    return { total, paid, left: total - paid };
  };

  // ---------------------------------------------------------------- vista

  function render() {
    const gs = goals.all().sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.created_at.localeCompare(b.created_at));
    const totalSaved = gs.reduce((s, g) => s + savedIn(g.id), 0);
    const thisMonth = savings.all().filter((e) => e.date.startsWith(monthKey(todayISO()))).reduce((s, e) => s + e.amount_cents, 0);
    const ps = projects.all().sort((a, b) => a.done - b.done || a.created_at.localeCompare(b.created_at));
    const open = ps.filter((p) => !p.done);
    const toPay = open.reduce((s, p) => s + projectTotals(p).left, 0);
    setSubtitle(`Messi da parte: ${money(totalSaved)}`);

    root.innerHTML = `
      <div class="cart-head section-head">
        <h3 class="section-label">🐷 Salvadanai</h3>
        <button type="button" class="link-btn" data-act="new-goal">+ Nuovo</button>
      </div>
      <p class="paid-by">Totale ${money(totalSaved)}${thisMonth ? ` · questo mese ${thisMonth > 0 ? '+' : ''}${money(thisMonth)}` : ''}</p>
      <ul class="goals">${gs.map(goalCard).join('')}</ul>

      <div class="cart-head section-head">
        <h3 class="section-label">🎓 Progetti e corsi</h3>
        <button type="button" class="link-btn" data-act="new-project">+ Nuovo</button>
      </div>
      ${open.length ? `<p class="paid-by">Ancora da pagare: <b>${money(toPay)}</b></p>` : ''}
      ${ps.length ? `<ul class="items projects">${ps.map(projectRow).join('')}</ul>` : `
        <div class="empty small"><p><b>Nessun progetto.</b></p><p>Patente, corsi vostri, danza, nuoto, musica di Alis: per ognuno segnate i costi e vedete quanto manca.</p>
        <button type="button" class="btn" data-act="new-project">+ Crea il primo</button></div>`}`;
  }

  function goalCard(g) {
    const saved = savedIn(g.id);
    const pct = g.target_cents ? Math.min(100, Math.round((saved / g.target_cents) * 100)) : 0;
    let hint = '';
    if (g.target_cents && saved >= g.target_cents) hint = 'Obiettivo raggiunto 🎉';
    else if (g.target_cents && g.deadline) {
      const perMonth = Math.ceil((g.target_cents - saved) / monthsUntil(g.deadline));
      hint = `Per arrivarci entro ${shortDate(g.deadline)}: ${money(perMonth)} al mese`;
    } else if (g.target_cents) hint = `Mancano ${money(g.target_cents - saved)}`;
    else hint = 'Tocca per impostare un obiettivo';
    return `
      <li class="goal card" data-id="${esc(g.id)}">
        <button type="button" class="goal-body" data-act="goal">
          <span class="goal-emoji" aria-hidden="true">${esc(g.emoji || '🐷')}</span>
          <span class="mov-main">
            <span class="item-name">${esc(g.name)}</span>
            <span class="goal-amount"><b>${money(saved)}</b>${g.target_cents ? ` <span class="item-meta">di ${money(g.target_cents)}</span>` : ''}</span>
          </span>
        </button>
        ${g.target_cents ? `<span class="progress"><span style="width:${pct}%"></span></span>` : ''}
        <span class="item-meta goal-hint">${esc(hint)}</span>
        <button type="button" class="pay-btn" data-act="deposit">+ Metti da parte</button>
      </li>`;
  }

  function projectRow(p) {
    const t = projectTotals(p);
    const next = costsOf(p).filter((c) => !c.paid && c.due).sort((a, b) => a.due.localeCompare(b.due))[0];
    const meta = [
      p.for_whom ? `per ${p.for_whom}` : '',
      t.total ? `pagati ${money(t.paid)} di ${money(t.total)}` : `${costsOf(p).length} costi`,
      next ? `prossimo: ${next.text} ${shortDate(next.due)}` : '',
    ].filter(Boolean).join(' · ');
    const pct = t.total ? Math.round((t.paid / t.total) * 100) : 0;
    return `
      <li class="mov${p.done ? ' done-project' : ''}" data-id="${esc(p.id)}">
        <button type="button" class="mov-body" data-act="project">
          <span class="mov-emoji" aria-hidden="true">${esc(p.emoji || '🎓')}</span>
          <span class="mov-main"><span class="item-name">${esc(p.name)}${p.done ? ' ✓' : ''}</span><span class="item-meta">${esc(meta)}</span>
            ${t.total ? `<span class="progress"><span style="width:${pct}%"></span></span>` : ''}</span>
          ${t.left > 0 ? `<span class="mov-amount">${money(t.left)}</span>` : ''}
        </button>
      </li>`;
  }

  // ---------------------------------------------------------------- salvadanai

  function deposit(goalId, mode = 'in') {
    const g = goals.get(goalId);
    if (!g) return;
    const s = { mode, amount: '', person: me(), date: todayISO(), note: '' };
    openSheet({
      title: `${g.emoji || '🐷'} ${g.name}`,
      render(body, close) {
        function draw() {
          body.innerHTML = `
            <form class="form" id="dep-form">
              ${seg('mode', [['in', 'Metti da parte'], ['out', 'Preleva']], s.mode)}
              <label class="field"><span>Importo</span><input name="amount" class="amount-input" inputmode="decimal" placeholder="0,00 €" value="${esc(s.amount)}" required /></label>
              <div class="field"><span>${s.mode === 'in' ? 'Chi lo mette' : 'Chi lo prende'}</span>${seg('person', PEOPLE.map((p) => [p, p]), s.person)}</div>
              <label class="field"><span>Data</span><input type="date" name="date" value="${esc(s.date)}" /></label>
              <label class="field"><span>Nota</span><input name="note" value="${esc(s.note)}" placeholder="${s.mode === 'in' ? 'es. tredicesima' : 'es. caparra albergo'}" /></label>
              <p class="form-error" id="dep-error" hidden></p>
              <button type="submit" class="btn primary">${s.mode === 'in' ? 'Metti da parte' : 'Preleva'}</button>
            </form>`;
          const f = body.querySelector('#dep-form');
          f.addEventListener('input', (e) => {
            if (e.target.type !== 'radio') s[e.target.name] = e.target.value;
          });
          f.addEventListener('change', (e) => {
            if (e.target.type === 'radio') {
              s[e.target.name] = e.target.value;
              draw();
            }
          });
          f.addEventListener('submit', (e) => {
            e.preventDefault();
            const cents = parseAmount(s.amount);
            if (!cents) {
              const err = body.querySelector('#dep-error');
              err.textContent = 'Scrivi un importo valido, per esempio 50.';
              err.hidden = false;
              return;
            }
            const row = savings.upsert({
              goal_id: goalId,
              amount_cents: s.mode === 'in' ? cents : -cents,
              person: s.person,
              date: s.date || todayISO(),
              note: s.note.trim() || null,
            });
            close();
            toast(`${s.mode === 'in' ? 'Messi da parte' : 'Prelevati'} ${money(cents)} · ${g.name}: ${money(savedIn(goalId))}`, {
              action: 'Annulla',
              onAction: () => savings.remove(row.id),
            });
          });
          f.elements.amount.focus();
        }
        draw();
      },
    });
  }

  function editGoal(id) {
    const g = id ? goals.get(id) : null;
    const s = { name: g?.name || '', emoji: g?.emoji || '🐷', target: amountInput(g?.target_cents), deadline: g?.deadline || '' };
    openSheet({
      title: g ? `${g.emoji || '🐷'} ${g.name}` : 'Nuovo salvadanaio',
      render(body, close) {
        const history = g
          ? savings.all().filter((e) => e.goal_id === g.id).sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
          : [];
        const per = PEOPLE.map((p) => [p, history.filter((e) => e.person === p).reduce((s, e) => s + e.amount_cents, 0)]);
        body.innerHTML = `
          <form class="form" id="goal-form">
            ${g ? `<div class="form-actions"><button type="button" class="btn primary" data-act="dep-in">+ Metti da parte</button><button type="button" class="btn" data-act="dep-out">− Preleva</button></div>` : ''}
            <label class="field"><span>Nome</span><input name="name" value="${esc(s.name)}" placeholder="es. Vacanza in Spagna" autocapitalize="sentences" required /></label>
            <fieldset class="field"><legend>Icona</legend>${emojiPicker(GOAL_EMOJIS, s.emoji)}</fieldset>
            <div class="two-cols">
              <label class="field"><span>Obiettivo</span><input name="target" inputmode="decimal" value="${esc(s.target)}" placeholder="es. 1.500" /></label>
              <label class="field"><span>Entro il</span><input type="date" name="deadline" value="${esc(s.deadline)}" /></label>
            </div>
            <small class="hint">Con obiettivo e data l'app calcola quanto mettere da parte ogni mese.</small>
            ${g ? `
              <div class="field"><span>Chi ha messo da parte</span>
                <p class="paid-by" style="margin:0">${per.map(([p, c]) => `${esc(p)} <b>${money(c)}</b>`).join(' · ')}</p></div>
              ${history.length ? `<ul class="items history">${history
                .map((e) => `<li class="hist" data-entry="${esc(e.id)}"><span><b class="${e.amount_cents < 0 ? 'expense' : 'income'}">${e.amount_cents < 0 ? '−' : '+'}${money(Math.abs(e.amount_cents))}</b> <span class="item-meta">${esc(e.person || '')} · ${esc(shortDate(e.date))}${e.note ? ` · ${esc(e.note)}` : ''}</span></span><button type="button" class="x-btn" data-del-entry="${esc(e.id)}" aria-label="Elimina">×</button></li>`)
                .join('')}</ul>` : '<p class="hint">Ancora niente messo da parte.</p>'}` : ''}
            <div class="form-actions">
              ${g ? '<button type="button" class="btn danger" id="goal-delete">Elimina</button>' : ''}
              <button type="submit" class="btn primary">${g ? 'Salva' : 'Crea'}</button>
            </div>
          </form>`;
        const f = body.querySelector('#goal-form');
        body.querySelector('.emoji-grid').addEventListener('click', (e) => {
          const b = e.target.closest('[data-emoji]');
          if (!b) return;
          s.emoji = b.dataset.emoji;
          for (const x of body.querySelectorAll('.emoji-opt')) x.setAttribute('aria-pressed', String(x === b));
        });
        f.addEventListener('click', (e) => {
          const act = e.target.closest('[data-act]')?.dataset.act;
          if (act === 'dep-in' || act === 'dep-out') {
            close();
            setTimeout(() => deposit(g.id, act === 'dep-in' ? 'in' : 'out'), 280);
          }
          const del = e.target.closest('[data-del-entry]');
          if (del) {
            const id2 = del.dataset.delEntry;
            savings.remove(id2);
            del.closest('li').remove();
            toast('Movimento eliminato', { action: 'Annulla', onAction: () => savings.upsert({ id: id2, deleted: false }) });
          }
        });
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          const d = new FormData(f);
          const name = capitalize(String(d.get('name')).trim());
          if (!name) return;
          goals.upsert({
            ...(g ? { id: g.id } : { sort: goals.all().length }),
            name,
            emoji: s.emoji,
            target_cents: parseAmount(d.get('target')) || null,
            deadline: String(d.get('deadline') || '') || null,
          });
          close();
        });
        body.querySelector('#goal-delete')?.addEventListener('click', () => {
          const saved = savedIn(g.id);
          if (saved > 0 && !confirm(`In "${g.name}" ci sono ${money(saved)}. Eliminare il salvadanaio?`)) return;
          goals.remove(g.id);
          close();
          toast(`${g.name} eliminato`, { action: 'Annulla', onAction: () => goals.upsert({ id: g.id, deleted: false }) });
        });
      },
    });
  }

  // ---------------------------------------------------------------- progetti

  const categoryFor = (p) => (p.for_whom === 'Alis' ? (/music/i.test(p.name) ? 'musica_alis' : 'corsi_alis') : 'corsi');

  function editProject(id, template = null) {
    const existing = id ? projects.get(id) : null;
    const draft = existing
      ? { ...existing, costs: costsOf(existing).map((c) => ({ ...c })) }
      : {
          name: template?.name || '',
          emoji: template?.emoji || '🎓',
          for_whom: template?.for_whom || 'Alis',
          paid_by: me(),
          costs: (template?.costs || []).map((text) => ({ id: uuid(), text, amount_cents: null, due: null, paid: false })),
          done: false,
        };
    let saved = existing; // si salva a ogni modifica, come le riparazioni

    function persist() {
      if (!draft.name.trim()) return;
      saved = projects.upsert({
        ...(saved ? { id: saved.id } : {}),
        name: capitalize(draft.name.trim()),
        emoji: draft.emoji,
        for_whom: draft.for_whom,
        paid_by: draft.paid_by,
        costs: draft.costs,
        done: draft.done,
      });
    }

    openSheet({
      title: existing ? `${existing.emoji || '🎓'} ${existing.name}` : 'Nuovo progetto',
      render(body, close) {
        function draw() {
          const t = projectTotals(draft);
          body.innerHTML = `
            <div class="form">
              ${!existing && !template ? `<div><h3 class="section-label">Parti da un modello</h3><div class="chips wrap">${TEMPLATES.map((tp, i) => `<button type="button" class="chip" data-template="${i}">${tp.emoji} ${esc(tp.name)}</button>`).join('')}</div></div>` : ''}
              <label class="field"><span>Nome</span><input id="p-name" value="${esc(draft.name)}" placeholder="es. Patente Yaney, Danza Alis" autocapitalize="sentences" /></label>
              <div class="field"><span>Per chi</span>${seg('for_whom', FOR_WHOM.map((p) => [p, p]), draft.for_whom)}</div>
              <div class="field"><span>Chi paga</span>${seg('paid_by', PEOPLE.map((p) => [p, p]), draft.paid_by)}</div>
              <fieldset class="field"><legend>Icona</legend>${emojiPicker(PROJECT_EMOJIS, draft.emoji)}</fieldset>
              <section class="field">
                <span>Costi ${t.total ? `· pagati ${money(t.paid)} di ${money(t.total)}` : ''}</span>
                <ul class="checklist costs">${draft.costs
                  .map(
                    (c, i) => `
                  <li class="${c.paid ? 'done' : ''}">
                    <button type="button" class="check small" data-pay="${i}" aria-pressed="${Boolean(c.paid)}" aria-label="${c.paid ? 'Non pagato' : 'Pagato'}: ${esc(c.text)}">
                      <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                    <div class="cost-main">
                      <span class="check-text">${esc(c.text)}${c.paid ? `<small class="item-meta paid-note"> · ${money(c.amount_cents)}${c.paid_on ? ` pagato il ${esc(shortDate(c.paid_on))}` : ''}</small>` : ''}</span>
                      ${c.paid ? '' : `<div class="cost-fields">
                        <input class="cost-amount" data-amount="${i}" inputmode="decimal" placeholder="Importo €" value="${esc(amountInput(c.amount_cents))}" aria-label="Importo ${esc(c.text)}" />
                        <input class="cost-date" type="date" data-due="${i}" value="${esc(c.due || '')}" aria-label="Da pagare entro" title="Da pagare entro" />
                      </div>`}
                    </div>
                    <button type="button" class="x-btn" data-del="${i}" aria-label="Togli ${esc(c.text)}">×</button>
                  </li>`,
                  )
                  .join('')}</ul>
                <div class="inline-add">
                  <input id="cost-input" placeholder="es. Iscrizione, Esame…" enterkeyhint="done" autocapitalize="sentences" aria-label="Nuovo costo" />
                  <button type="button" class="btn" id="cost-add">Aggiungi</button>
                </div>
                <small class="hint">Tocca il cerchio quando un costo è pagato: viene registrato anche nei Movimenti. Per una retta che si ripete ogni mese usa “Retta mensile” qui sotto.</small>
              </section>
              <button type="button" class="btn" id="p-monthly">🗓️ Retta mensile in “Da pagare”</button>
              <div class="form-actions">
                ${existing ? '<button type="button" class="btn danger" id="p-delete">Elimina</button>' : ''}
                <button type="button" class="btn primary" id="p-done">${draft.done ? 'Riapri' : existing ? '✓ Concluso' : 'Crea'}</button>
              </div>
            </div>`;
          wire();
        }

        function addCost() {
          const input = body.querySelector('#cost-input');
          const parts = input.value.split(',').map((x) => x.trim()).filter(Boolean);
          if (!parts.length) return;
          for (const text of parts) draft.costs.push({ id: uuid(), text: capitalize(text), amount_cents: null, due: null, paid: false });
          persist();
          draw();
          body.querySelector('#cost-input').focus();
        }

        function togglePaid(i) {
          const c = draft.costs[i];
          if (!c.paid) {
            if (!c.amount_cents) {
              toast('Scrivi prima quanto costa');
              body.querySelector(`[data-amount="${i}"]`)?.focus();
              return;
            }
            if (!draft.name.trim()) {
              toast('Scrivi prima il nome del progetto');
              return;
            }
            const mov = movements.upsert({
              kind: 'expense',
              amount_cents: c.amount_cents,
              category: categoryFor(draft),
              description: `${capitalize(draft.name.trim())} – ${c.text}`,
              date: todayISO(),
              paid_by: draft.paid_by,
              split: null,
              to_person: null,
              bill_id: null,
              created_by: prefs.displayName || null,
            });
            draft.costs[i] = { ...c, paid: true, movement_id: mov.id, paid_on: todayISO() };
            toast(`${c.text}: ${money(c.amount_cents)} registrato nei movimenti`);
          } else {
            if (c.movement_id) movements.remove(c.movement_id);
            draft.costs[i] = { ...c, paid: false, movement_id: null, paid_on: null };
          }
          persist();
          draw();
        }

        function wire() {
          body.querySelector('#p-name').addEventListener('change', (e) => {
            draft.name = e.target.value;
            persist();
          });
          body.querySelectorAll('[data-template]').forEach((b) =>
            b.addEventListener('click', () => {
              const tp = TEMPLATES[Number(b.dataset.template)];
              Object.assign(draft, {
                name: tp.name,
                emoji: tp.emoji,
                for_whom: tp.for_whom,
                costs: tp.costs.map((text) => ({ id: uuid(), text, amount_cents: null, due: null, paid: false })),
              });
              persist();
              draw();
            }),
          );
          body.querySelectorAll('input[type=radio]').forEach((r) =>
            r.addEventListener('change', () => {
              draft[r.name] = r.value;
              persist();
            }),
          );
          body.querySelector('.emoji-grid').addEventListener('click', (e) => {
            const b = e.target.closest('[data-emoji]');
            if (!b) return;
            draft.emoji = b.dataset.emoji;
            for (const x of body.querySelectorAll('.emoji-opt')) x.setAttribute('aria-pressed', String(x === b));
            persist();
          });
          const list = body.querySelector('.costs');
          list.addEventListener('click', (e) => {
            const pay = e.target.closest('[data-pay]');
            const del = e.target.closest('[data-del]');
            if (pay) togglePaid(Number(pay.dataset.pay));
            else if (del) {
              const c = draft.costs[Number(del.dataset.del)];
              if (c.paid && c.movement_id) movements.remove(c.movement_id);
              draft.costs.splice(Number(del.dataset.del), 1);
              persist();
              draw();
            }
          });
          list.addEventListener('change', (e) => {
            const a = e.target.dataset.amount;
            const d = e.target.dataset.due;
            if (a !== undefined) draft.costs[Number(a)].amount_cents = parseAmount(e.target.value);
            else if (d !== undefined) draft.costs[Number(d)].due = e.target.value || null;
            else return;
            persist();
            draw();
          });
          body.querySelector('#cost-add').addEventListener('click', addCost);
          body.querySelector('#cost-input').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addCost();
            }
          });
          body.querySelector('#p-monthly').addEventListener('click', () => {
            const name = capitalize(draft.name.trim() || 'Retta');
            close();
            setTimeout(() => newBill({ title: `${name} – retta`, category: categoryFor(draft), paid_by: draft.paid_by, frequency: 'monthly', total: '', paid: '0' }), 280);
          });
          body.querySelector('#p-done').addEventListener('click', () => {
            if (!draft.name.trim()) {
              toast('Scrivi il nome del progetto');
              body.querySelector('#p-name').focus();
              return;
            }
            if (existing) draft.done = !draft.done;
            persist();
            close();
            if (draft.done) toast(`${draft.name} concluso 🎉`);
          });
          body.querySelector('#p-delete')?.addEventListener('click', () => {
            const paidMovs = draft.costs.filter((c) => c.paid && c.movement_id);
            if (!confirm(`Eliminare "${existing.name}"?${paidMovs.length ? ' I pagamenti già registrati restano nei Movimenti.' : ''}`)) return;
            projects.remove(existing.id);
            close();
            toast(`${existing.name} eliminato`, { action: 'Annulla', onAction: () => projects.upsert({ id: existing.id, deleted: false }) });
          });
        }

        draw();
      },
    });
  }

  // ---------------------------------------------------------------- eventi

  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.closest('[data-id]')?.dataset.id;
    switch (b.dataset.act) {
      case 'new-goal': editGoal(null); break;
      case 'goal': editGoal(id); break;
      case 'deposit': deposit(id); break;
      case 'new-project': editProject(null); break;
      case 'project': editProject(id); break;
    }
  }

  root.addEventListener('click', onClick);
  for (const c of [goals, savings, projects]) c.addEventListener('change', render);
  render();
  return () => {
    root.removeEventListener('click', onClick);
    for (const c of [goals, savings, projects]) c.removeEventListener('change', render);
  };
}

/** Per la scheda Oggi: costi dei progetti non pagati che scadono entro 3 giorni. */
export function projectCostsDue(projects) {
  const limit = addDays(todayISO(), 3);
  const out = [];
  for (const p of projects.all()) {
    if (p.done) continue;
    for (const c of p.costs || []) if (!c.paid && c.due && c.due <= limit) out.push({ project: p, cost: c });
  }
  return out.sort((a, b) => a.cost.due.localeCompare(b.cost.due));
}

