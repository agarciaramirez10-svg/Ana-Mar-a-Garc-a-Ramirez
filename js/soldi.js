// Sezione Soldi: movimenti (chi ha pagato cosa), scadenze e rate da pagare,
// riepilogo con budget, esportazione Excel e copia di sicurezza.

import { backupIsOld, exportBackup, exportMovementsCSV, importBackup } from './backup.js';
import { addDays, capitalize, fromISO, longDate, relDay, todayISO } from './dates.js';
import {
  amountInput, billStatus, catOf, EXPENSE_CATEGORIES, FREQUENCIES, INCOME_CATEGORIES, money, monthKey, monthLabel,
  monthShort, nextDue, parseAmount, PEOPLE, remaining, shiftMonth,
} from './money.js';
import { prefs, stableId } from './store.js';
import { mountRisparmio } from './risparmio.js';
import { esc, openSheet, toast } from './ui.js';

let month = null; // mese guardato (YYYY-MM)
let summaryMode = 'month';
let who = 'all'; // 'all' = tutte e due insieme, oppure il nome di una persona
let showFinished = false;

// Scorciatoie per creare in fretta le rate più comuni.
const QUICK_BILLS = [
  { label: 'PayPal in 3 rate', set: { title: 'PayPal ', category: 'rate_acquisti', frequency: 'monthly', total: '3', paid: '1' } },
  { label: 'Klarna', set: { title: 'Klarna ', category: 'rate_acquisti', frequency: 'monthly', total: '3', paid: '1' } },
  { label: 'Scalapay', set: { title: 'Scalapay ', category: 'rate_acquisti', frequency: 'monthly', total: '3', paid: '1' } },
  { label: 'Shein', set: { title: 'Shein ', category: 'rate_acquisti', frequency: 'monthly', total: '4', paid: '1' } },
  { label: 'Mutuo', set: { title: 'Mutuo', category: 'mutuo', frequency: 'monthly', total: '', paid: '0' } },
  { label: 'Rata finestre', set: { title: 'Rata finestre', category: 'finestre', frequency: 'monthly' } },
  { label: 'Assicurazione', set: { title: 'Assicurazione', category: 'assicurazione', frequency: 'yearly', total: '', paid: '0' } },
];

const me = () => (PEOPLE.includes(prefs.displayName) ? prefs.displayName : PEOPLE[0]);
const SHORT_DATE = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
const shortDate = (iso) => SHORT_DATE.format(fromISO(iso));

function segButtons(name, options, value) {
  return `<div class="seg small" role="radiogroup">${options
    .map(([v, l]) => `<label><input type="radio" name="${name}" value="${esc(v)}" ${v === value ? 'checked' : ''} /><span>${esc(l)}</span></label>`)
    .join('')}</div>`;
}

function catChips(name, cats, value) {
  return `<div class="cat-grid compact">${cats
    .map((c) => `<label class="cat-opt"><input type="radio" name="${name}" value="${c.id}" ${c.id === value ? 'checked' : ''} /><span><span class="cat-emoji" aria-hidden="true">${c.emoji}</span>${esc(c.label)}</span></label>`)
    .join('')}</div>`;
}

export function mountSoldi(root, all, { setSubtitle }, sub) {
  const { movements, bills, budgets } = all;
  month ||= monthKey(todayISO());
  const view = sub === 'scadenze' ? 'bills' : sub === 'riepilogo' ? 'summary' : sub === 'risparmio' ? 'savings' : 'movements';
  let savingsUnmount = null;

  // ---------------------------------------------------------------- utilità

  if (who !== 'all' && !PEOPLE.includes(who)) who = 'all';
  const isMine = (personName) => who === 'all' || personName === who;
  const everyMov = () => movements.all(); // sempre tutte e due (budget, suggerimenti)
  const allMov = () => everyMov().filter((m) => isMine(m.paid_by)); // secondo il filtro scelto
  const monthMov = (key) => allMov().filter((m) => m.date.startsWith(key));
  const whoLabel = () => (who === 'all' ? '' : ` · ${who}`);
  const whoBar = () => `
    <div class="who-bar" role="group" aria-label="Di chi">${segButtons('who', [['all', '👥 Insieme'], ...PEOPLE.map((p) => [p, p])], who)}</div>`;
  const spentIn = (key, cat) => everyMov().filter((m) => m.date.startsWith(key)).filter((m) => m.kind === 'expense' && m.category === cat).reduce((s, m) => s + m.amount_cents, 0);
  const budgetOf = (cat) => budgets.all().find((b) => b.category === cat)?.amount_cents || 0;

  function budgetWarning(m) {
    if (m.kind !== 'expense') return;
    const b = budgetOf(m.category);
    if (!b) return;
    const key = monthKey(m.date);
    const spent = spentIn(key, m.category);
    const pct = Math.round((spent / b) * 100);
    if (pct >= 100) toast(`⚠️ ${catOf(m.category).label}: budget superato (${money(spent)} su ${money(b)})`, { duration: 6000 });
    else if (pct >= 80) toast(`${catOf(m.category).label}: hai usato il ${pct}% del budget di ${monthLabel(key).toLowerCase()}`, { duration: 5000 });
  }

  function lastFor(cat) {
    return everyMov()
      .filter((m) => m.kind === 'expense' && m.category === cat)
      .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))[0];
  }

  const header = () => `
    <nav class="seg tabs-seg four" aria-label="Soldi">
      <a href="#soldi" class="${view === 'movements' ? 'on' : ''}">Movimenti</a>
      <a href="#soldi/scadenze" class="${view === 'bills' ? 'on' : ''}">Da pagare</a>
      <a href="#soldi/risparmio" class="${view === 'savings' ? 'on' : ''}">Risparmio</a>
      <a href="#soldi/riepilogo" class="${view === 'summary' ? 'on' : ''}">Riepilogo</a>
    </nav>`;

  const monthNav = (label) => `
    <div class="week-nav">
      <button type="button" class="icon-btn" data-action="month" data-n="-1" aria-label="Precedente">‹</button>
      <button type="button" class="week-label" data-action="month" data-n="0">${esc(label)}</button>
      <button type="button" class="icon-btn" data-action="month" data-n="1" aria-label="Successivo">›</button>
    </div>`;

  // ---------------------------------------------------------------- movimenti

  /** Acquisti a rate ancora da finire (PayPal, Shein, Klarna…), per persona. */
  function debtsCard() {
    const plans = bills.all().filter((b) => b.active && b.installments_total && isMine(b.paid_by));
    if (!plans.length) {
      return `
        <section class="card debts">
          <h3 class="section-label">Rate in corso</h3>
          <p class="hint">Nessun acquisto a rate da finire. Aggiungi le rate di PayPal, Shein, Klarna… in <a href="#soldi/scadenze">Da pagare</a>.</p>
        </section>`;
    }
    const total = plans.reduce((s, b) => s + remaining(b).cents, 0);
    return `
      <a class="card debts" href="#soldi/scadenze">
        <h3 class="section-label">Rate in corso · restano ${money(total)}</h3>
        ${PEOPLE.map((p) => {
          const mine = plans.filter((b) => b.paid_by === p);
          if (!mine.length) return '';
          const tot = mine.reduce((s, b) => s + remaining(b).cents, 0);
          return `<div class="debt-person"><b>${esc(p)} · ${money(tot)}</b>${mine
            .map((b) => {
              const r = remaining(b);
              return `<span class="due-line"><span>${catOf(b.category).emoji} ${esc(b.title)}</span><span>${r.left} ${r.left === 1 ? 'rata' : 'rate'} · ${money(r.cents)}</span></span>`;
            })
            .join('')}</div>`;
        }).join('')}
      </a>`;
  }

  function movementRow(m) {
    const c = catOf(m.category);
    const title = m.description || c.label;
    const meta =
      m.kind === 'income'
        ? [m.description ? c.label : '', m.paid_by].filter(Boolean).join(' · ')
        : [m.description ? c.label : '', `pagato da ${m.paid_by}`].filter(Boolean).join(' · ');
    const sign = m.kind === 'expense' ? '−' : '+';
    return `
      <li class="mov" data-id="${esc(m.id)}">
        <button type="button" class="mov-body" data-action="edit-mov">
          <span class="mov-emoji" aria-hidden="true">${c.emoji}</span>
          <span class="mov-main"><span class="item-name">${esc(title)}</span><span class="item-meta">${esc(meta)}</span></span>
          <span class="mov-amount ${m.kind}">${sign}${money(m.amount_cents)}</span>
        </button>
      </li>`;
  }

  function renderMovements() {
    const list = monthMov(month).sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
    const inc = list.filter((m) => m.kind === 'income').reduce((s, m) => s + m.amount_cents, 0);
    const out = list.filter((m) => m.kind === 'expense').reduce((s, m) => s + m.amount_cents, 0);
    setSubtitle(`${monthLabel(month)}${whoLabel()}: uscite ${money(out)}`);
    const paidBy = PEOPLE.filter(isMine).map((p) => [p, list.filter((m) => m.kind === 'expense' && m.paid_by === p).reduce((s, m) => s + m.amount_cents, 0)]);

    let html = header() + whoBar() + monthNav(monthLabel(month));
    if (backupIsOld() && allMov().length >= 5) {
      html += `<div class="install-hint"><span>💾 È passato più di un mese dall'ultima copia di sicurezza.</span><button type="button" data-action="backup" class="link-btn">Fai la copia</button></div>`;
    }
    html += `
      <section class="stats">
        <div class="stat"><span>Entrate</span><b class="income">${money(inc)}</b></div>
        <div class="stat"><span>Uscite</span><b class="expense">${money(out)}</b></div>
        <div class="stat"><span>Differenza</span><b>${money(inc - out)}</b></div>
      </section>
      ${who === 'all'
        ? `<p class="paid-by">${paidBy.map(([p, c]) => `${esc(p)} ha pagato <b>${money(c)}</b>`).join(' · ')}</p>`
        : `<p class="paid-by">Entrate ricevute e spese pagate da <b>${esc(who)}</b>.</p>`}
      ${debtsCard()}
      <button type="button" class="btn primary wide" data-action="add-mov">+ Aggiungi spesa o entrata</button>`;

    if (!list.length) {
      html += `<div class="empty small"><p><b>Nessun movimento in ${esc(monthLabel(month).toLowerCase())}.</b></p><p>Aggiungi le spese man mano, o segna come pagate le rate in "Da pagare".</p></div>`;
    } else {
      for (const d of [...new Set(list.map((m) => m.date))]) {
        html += `<section class="group"><h3 class="group-title">${esc(relDay(d))}</h3><ul class="items">${list.filter((m) => m.date === d).map(movementRow).join('')}</ul></section>`;
      }
    }
    root.innerHTML = html;
  }

  function editMovement(id, preset = {}) {
    const existing = id ? movements.get(id) : null;
    const s = existing
      ? { ...existing, amount: amountInput(existing.amount_cents) }
      : { kind: 'expense', category: 'spesa', description: '', date: todayISO(), paid_by: me(), amount: '', ...preset };
    let payerTouched = Boolean(existing || preset.paid_by);

    openSheet({
      title: existing ? 'Modifica movimento' : 'Nuovo movimento',
      render(body, close) {
        function draw() {
          const cats = s.kind === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
          if (!cats.some((c) => c.id === s.category)) s.category = cats[0].id;
          const payerLabel = s.kind === 'income' ? 'Chi ha ricevuto' : 'Chi ha pagato';
          body.innerHTML = `
            <form class="form" id="mov-form">
              ${segButtons('kind', [['expense', 'Uscita'], ['income', 'Entrata']], s.kind)}
              <label class="field"><span>Importo</span>
                <input name="amount" class="amount-input" inputmode="decimal" placeholder="0,00 €" value="${esc(s.amount)}" required /></label>
              <fieldset class="field"><legend>Categoria</legend>${catChips('category', cats, s.category)}</fieldset>
              <label class="field"><span>Descrizione</span>
                <input name="description" value="${esc(s.description || '')}" placeholder="${s.kind === 'income' ? 'es. stipendio novembre' : 'es. Esselunga, bolletta luce…'}" autocapitalize="sentences" /></label>
              <div class="field"><span>${payerLabel}</span>${segButtons('paid_by', PEOPLE.map((p) => [p, p]), s.paid_by)}</div>
              <label class="field"><span>Data</span><input type="date" name="date" value="${esc(s.date)}" required /></label>
              <p class="form-error" id="mov-error" hidden></p>
              <div class="form-actions">
                ${existing ? '<button type="button" class="btn danger" id="mov-delete">Elimina</button>' : ''}
                <button type="submit" class="btn primary">${existing ? 'Salva' : 'Aggiungi'}</button>
              </div>
            </form>`;
          const f = body.querySelector('#mov-form');
          f.addEventListener('input', (e) => {
            const { name, value } = e.target;
            if (name === 'amount' || name === 'description' || name === 'date') s[name] = value;
          });
          f.addEventListener('change', (e) => {
            const { name, value } = e.target;
            if (name === 'kind') s.kind = value;
            else if (name === 'category') {
              s.category = value;
              const last = !existing && s.kind === 'expense' ? lastFor(value) : null;
              if (last && !payerTouched) s.paid_by = last.paid_by;
            } else if (name === 'paid_by') {
              s.paid_by = value;
              payerTouched = true;
            } else return;
            draw();
          });
          f.addEventListener('submit', (e) => {
            e.preventDefault();
            const cents = parseAmount(s.amount);
            const err = body.querySelector('#mov-error');
            if (!cents) {
              err.textContent = 'Scrivi un importo valido, per esempio 12,50.';
              err.hidden = false;
              return;
            }
            const row = movements.upsert({
              ...(existing ? { id: existing.id } : {}),
              kind: s.kind,
              amount_cents: cents,
              category: s.category,
              description: (s.description || '').trim() || null,
              date: s.date || todayISO(),
              paid_by: s.paid_by,
              split: null,
              to_person: null,
              bill_id: existing?.bill_id || null,
              created_by: existing?.created_by || prefs.displayName || null,
            });
            close();
            if (!existing) {
              month = monthKey(row.date);
              toast(`${s.kind === 'income' ? 'Entrata' : 'Spesa'} di ${money(cents)} registrata`);
            }
            budgetWarning(row);
            render();
          });
          body.querySelector('#mov-delete')?.addEventListener('click', () => {
            movements.remove(existing.id);
            close();
            toast('Movimento eliminato', { action: 'Annulla', onAction: () => movements.upsert({ id: existing.id, deleted: false }) });
          });
        }
        draw();
      },
    });
  }

  // ---------------------------------------------------------------- da pagare

  function billCard(b) {
    const c = catOf(b.category);
    const st = billStatus(b);
    const r = remaining(b);
    const freq = FREQUENCIES.find((f) => f.id === b.frequency)?.label || '';
    const due = st === 'finished' ? 'Conclusa' : `${st === 'overdue' ? 'Scaduta' : 'Scade'} ${relDay(b.next_due) === longDate(b.next_due) ? shortDate(b.next_due) : relDay(b.next_due).toLowerCase()}`;
    const pct = b.installments_total ? Math.min(100, Math.round(((b.installments_paid || 0) / b.installments_total) * 100)) : 0;
    return `
      <li class="bill ${st}" data-id="${esc(b.id)}">
        <button type="button" class="bill-body" data-action="edit-bill">
          <span class="mov-emoji" aria-hidden="true">${c.emoji}</span>
          <span class="mov-main">
            <span class="item-name">${esc(b.title)}</span>
            <span class="item-meta"><span class="due">${esc(due)}</span> · ${esc(b.paid_by)} · ${esc(freq.toLowerCase())}</span>
            ${b.installments_total ? `<span class="item-meta">Rate pagate ${b.installments_paid || 0} di ${b.installments_total}${r.left ? ` · restano ${money(r.cents)}` : ''}</span>
              <span class="progress"><span style="width:${pct}%"></span></span>` : ''}
          </span>
          <span class="mov-amount">${money(b.amount_cents)}</span>
        </button>
        ${st !== 'finished' ? `<button type="button" class="pay-btn" data-action="pay">✓ Pagata</button>` : ''}
      </li>`;
  }

  function renderBills() {
    const list = bills.all().filter((b) => isMine(b.paid_by)).sort((a, b) => a.next_due.localeCompare(b.next_due));
    const active = list.filter((b) => b.active);
    const endOfMonth = monthKey(todayISO());
    const thisMonth = active.filter((b) => monthKey(b.next_due) <= endOfMonth).reduce((s, b) => s + b.amount_cents, 0);
    setSubtitle(active.length ? `Da pagare entro fine mese${whoLabel()}: ${money(thisMonth)}` : 'Nessuna scadenza');

    const groups = [
      ['In ritardo', active.filter((b) => billStatus(b) === 'overdue')],
      ['Entro 7 giorni', active.filter((b) => billStatus(b) === 'soon')],
      ['Più avanti', active.filter((b) => billStatus(b) === 'later')],
    ];
    const finished = list.filter((b) => !b.active);
    const perPerson = PEOPLE.filter(isMine).map((p) => [p, active.filter((b) => b.paid_by === p && monthKey(b.next_due) <= endOfMonth).reduce((s, b) => s + b.amount_cents, 0)]);

    let html = header() + whoBar();
    html += `<button type="button" class="btn primary wide" data-action="add-bill" style="margin-top:14px">+ Aggiungi rata o scadenza</button>`;
    if (active.length) html += `<p class="paid-by">Entro fine mese: ${perPerson.map(([p, c]) => `${esc(p)} <b>${money(c)}</b>`).join(' · ')}</p>`;
    if (!list.length) {
      html += `<div class="empty small"><div class="empty-icon" aria-hidden="true">🗓️</div><p><b>Nessuna scadenza.</b></p>
        <p>Aggiungi le rate e i pagamenti fissi (mutuo, finestre, assicurazione, nido, bollette…). Quando paghi tocca "✓ Pagata": la spesa viene registrata da sola e la rata passa al mese dopo.</p></div>`;
    }
    for (const [title, items] of groups) {
      if (items.length) html += `<section class="group"><h3 class="section-label">${title}</h3><ul class="items bills">${items.map(billCard).join('')}</ul></section>`;
    }
    if (finished.length) {
      html += `<button type="button" class="link-btn past-toggle" data-action="toggle-finished">${showFinished ? 'Nascondi' : 'Mostra'} le rate concluse (${finished.length})</button>`;
      if (showFinished) html += `<ul class="items bills">${finished.map(billCard).join('')}</ul>`;
    }
    root.innerHTML = html;
  }

  function payBill(id) {
    const b = bills.get(id);
    if (!b) return;
    const n = (b.installments_paid || 0) + 1;
    const before = { next_due: b.next_due, installments_paid: b.installments_paid || 0, active: b.active };
    const mov = movements.upsert({
      kind: 'expense',
      amount_cents: b.amount_cents,
      category: b.category,
      description: b.installments_total ? `${b.title} (rata ${n} di ${b.installments_total})` : b.title,
      date: todayISO(),
      paid_by: b.paid_by,
      split: null,
      to_person: null,
      bill_id: b.id,
      created_by: prefs.displayName || null,
    });
    const next = nextDue(b);
    const finished = !next || (b.installments_total && n >= b.installments_total);
    bills.upsert({ id, installments_paid: n, next_due: next || b.next_due, active: !finished });
    toast(finished ? `${b.title}: ultima rata pagata 🎉` : `${b.title} pagata · prossima ${shortDate(next)}`, {
      action: 'Annulla',
      onAction: () => {
        movements.remove(mov.id);
        bills.upsert({ id, ...before });
      },
    });
    budgetWarning(mov);
  }

  function editBill(id, preset = {}) {
    const existing = id ? bills.get(id) : null;
    const s = existing
      ? { ...existing, amount: amountInput(existing.amount_cents), total: existing.installments_total || '', paid: existing.installments_paid || 0 }
      : { title: '', category: 'rate_acquisti', amount: '', paid_by: me(), frequency: 'monthly', next_due: todayISO(), total: '', paid: 0, note: '', ...preset };

    openSheet({
      title: existing ? 'Modifica scadenza' : 'Nuova rata o scadenza',
      render(body, close) {
        function draw() {
          body.innerHTML = `
            <form class="form" id="bill-form">
              ${existing ? '' : `<div><h3 class="section-label">Scorciatoie</h3><div class="chips wrap">${QUICK_BILLS.map((q, i) => `<button type="button" class="chip" data-quick="${i}">${esc(q.label)}</button>`).join('')}</div></div>`}
              <label class="field"><span>Nome</span>
                <input name="title" value="${esc(s.title)}" placeholder="es. PayPal giacca, Shein, Rata finestre" autocapitalize="sentences" required /></label>
              <label class="field"><span>Importo di ogni pagamento</span>
                <input name="amount" class="amount-input" inputmode="decimal" placeholder="0,00 €" value="${esc(s.amount)}" required /></label>
              <fieldset class="field"><legend>Categoria</legend>${catChips('category', EXPENSE_CATEGORIES, s.category)}</fieldset>
              <div class="field"><span>Chi la paga</span>${segButtons('paid_by', PEOPLE.map((p) => [p, p]), s.paid_by)}</div>
              <label class="field"><span>Ogni quanto</span>
                <select name="frequency" class="select">${FREQUENCIES.map((f) => `<option value="${f.id}" ${f.id === s.frequency ? 'selected' : ''}>${f.label}</option>`).join('')}</select></label>
              <label class="field"><span>Prossima scadenza</span><input type="date" name="next_due" value="${esc(s.next_due)}" required /></label>
              <div class="two-cols">
                <label class="field"><span>Rate totali</span><input name="total" inputmode="numeric" value="${esc(s.total)}" placeholder="es. 24" /><small>Vuoto se non finisce mai</small></label>
                <label class="field"><span>Già pagate</span><input name="paid" inputmode="numeric" value="${esc(s.paid)}" /></label>
              </div>
              <label class="field"><span>Note</span><input name="note" value="${esc(s.note || '')}" placeholder="es. addebito automatico sul conto di Ana" /></label>
              <p class="form-error" id="bill-error" hidden></p>
              <div class="form-actions">
                ${existing ? '<button type="button" class="btn danger" id="bill-delete">Elimina</button>' : ''}
                <button type="submit" class="btn primary">${existing ? 'Salva' : 'Aggiungi'}</button>
              </div>
            </form>`;
          const f = body.querySelector('#bill-form');
          f.addEventListener('click', (e) => {
            const q = e.target.closest('[data-quick]');
            if (!q) return;
            Object.assign(s, QUICK_BILLS[Number(q.dataset.quick)].set);
            draw();
            f.querySelector(s.amount ? '[name=next_due]' : '[name=amount]').focus();
          });
          f.addEventListener('input', (e) => {
            if (e.target.name && e.target.type !== 'radio') s[e.target.name] = e.target.value;
          });
          f.addEventListener('change', (e) => {
            if (e.target.type === 'radio') s[e.target.name] = e.target.value;
          });
          f.addEventListener('submit', (e) => {
            e.preventDefault();
            const err = body.querySelector('#bill-error');
            const cents = parseAmount(s.amount);
            const total = parseInt(s.total, 10) || null;
            const paid = Math.max(0, parseInt(s.paid, 10) || 0);
            const title = capitalize(String(s.title).trim());
            const problem = !title ? 'Scrivi un nome.' : !cents ? 'Scrivi un importo valido, per esempio 150,00.' : total && paid > total ? 'Le rate pagate non possono essere più delle rate totali.' : '';
            if (problem) {
              err.textContent = problem;
              err.hidden = false;
              return;
            }
            bills.upsert({
              ...(existing ? { id: existing.id } : {}),
              title,
              category: s.category,
              amount_cents: cents,
              paid_by: s.paid_by,
              split: null,
              frequency: s.frequency,
              next_due: s.next_due || todayISO(),
              installments_total: total,
              installments_paid: paid,
              active: !(total && paid >= total),
              note: String(s.note || '').trim() || null,
            });
            close();
          });
          body.querySelector('#bill-delete')?.addEventListener('click', () => {
            bills.remove(existing.id);
            close();
            toast('Scadenza eliminata', { action: 'Annulla', onAction: () => bills.upsert({ id: existing.id, deleted: false }) });
          });
        }
        draw();
      },
    });
  }

  // ---------------------------------------------------------------- riepilogo

  function renderSummary() {
    const year = month.slice(0, 4);
    const isMonth = summaryMode === 'month';
    const list = isMonth ? monthMov(month) : allMov().filter((m) => m.date.startsWith(year));
    const exp = list.filter((m) => m.kind === 'expense');
    const inc = list.filter((m) => m.kind === 'income').reduce((s, m) => s + m.amount_cents, 0);
    const out = exp.reduce((s, m) => s + m.amount_cents, 0);
    setSubtitle((isMonth ? monthLabel(month) : `Anno ${year}`) + whoLabel());

    const byCat = EXPENSE_CATEGORIES.map((c) => {
      const spent = exp.filter((m) => m.category === c.id).reduce((s, m) => s + m.amount_cents, 0);
      // i budget sono della casa: si vedono solo nella vista "Insieme"
      const budget = who !== 'all' ? 0 : isMonth ? budgetOf(c.id) : budgetOf(c.id) * 12;
      return { ...c, spent, budget };
    })
      .filter((c) => c.spent || c.budget)
      .sort((a, b) => b.spent - a.spent);
    const max = Math.max(1, ...byCat.map((c) => Math.max(c.spent, c.budget)));

    let html = header() + whoBar();
    html += `<div style="margin-top:14px">${segButtons('mode', [['month', 'Mese'], ['year', 'Anno']], summaryMode)}</div>`;
    html += monthNav(isMonth ? monthLabel(month) : year);
    html += `
      <section class="stats">
        <div class="stat"><span>Entrate</span><b class="income">${money(inc)}</b></div>
        <div class="stat"><span>Uscite</span><b class="expense">${money(out)}</b></div>
        <div class="stat"><span>Differenza</span><b>${money(inc - out)}</b></div>
      </section>`;

    // chi ha pagato cosa
    html += `<section class="card"><h3 class="section-label">${who === 'all' ? 'Chi ha pagato cosa' : `Le spese di ${esc(who)}`}</h3>${PEOPLE.filter(isMine).map((p) => {
      const mine = exp.filter((m) => m.paid_by === p);
      const tot = mine.reduce((s, m) => s + m.amount_cents, 0);
      const got = list.filter((m) => m.kind === 'income' && m.paid_by === p).reduce((s, m) => s + m.amount_cents, 0);
      const top = EXPENSE_CATEGORIES.map((c) => [c, mine.filter((m) => m.category === c.id).reduce((s, m) => s + m.amount_cents, 0)])
        .filter(([, v]) => v)
        .sort((a, b) => b[1] - a[1])
        .slice(0, who === 'all' ? 4 : 8)
        .map(([c, v]) => `${c.emoji} ${esc(c.label)} ${money(v)}`)
        .join(' · ');
      return `<p class="person-line"><b>${esc(p)}: spese ${money(tot)}</b>${got ? ` · <span class="income">entrate ${money(got)}</span>` : ''}<br /><span class="item-meta">${top || 'nessuna spesa'}</span></p>`;
    }).join('')}</section>`;

    // per categoria, con budget
    html += `<section class="card"><div class="cart-head"><h3 class="section-label">Spese per categoria</h3><button type="button" class="link-btn" data-action="budgets">Budget</button></div>`;
    html += byCat.length
      ? `${who !== 'all' ? '<p class="hint">I budget sono della casa: si vedono nella vista "Insieme".</p>' : ''}<ul class="bars">${byCat
          .map((c) => {
            const pct = c.budget ? Math.round((c.spent / c.budget) * 100) : 0;
            const level = !c.budget ? '' : pct >= 100 ? 'over' : pct >= 80 ? 'near' : 'ok';
            return `<li>
              <div class="bar-head"><span>${c.emoji} ${esc(c.label)}</span><span><b>${money(c.spent)}</b>${c.budget ? ` <span class="item-meta">/ ${money(c.budget)}</span>` : ''}</span></div>
              <div class="bar ${level}"><span style="width:${(c.spent / max) * 100}%"></span>${c.budget ? `<i style="left:${(c.budget / max) * 100}%"></i>` : ''}</div>
            </li>`;
          })
          .join('')}</ul>`
      : '<p class="hint">Nessuna spesa in questo periodo.</p>';
    html += `</section>`;

    // andamento dell'anno
    if (!isMonth) {
      const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
      const rows = months.map((k) => {
        const ms = allMov().filter((m) => m.date.startsWith(k)); // già filtrati per persona
        return { k, inc: ms.filter((m) => m.kind === 'income').reduce((s, m) => s + m.amount_cents, 0), out: ms.filter((m) => m.kind === 'expense').reduce((s, m) => s + m.amount_cents, 0) };
      });
      const top = Math.max(1, ...rows.map((r) => Math.max(r.inc, r.out)));
      html += `<section class="card"><h3 class="section-label">Mese per mese</h3>
        <p class="legend"><span class="dot income"></span> Entrate <span class="dot expense"></span> Uscite</p>
        <ul class="year-bars">${rows
          .map((r) => `<li><span class="ym">${esc(monthShort(r.k))}</span><span class="yb"><span class="inc" style="width:${(r.inc / top) * 100}%"></span><span class="out" style="width:${(r.out / top) * 100}%"></span></span><span class="yv">${r.inc || r.out ? money(r.inc - r.out) : ''}</span></li>`)
          .join('')}</ul></section>`;
    }

    // esportazioni e copie
    html += `
      <section class="card">
        <h3 class="section-label">Esporta e proteggi i dati</h3>
        <div class="stack">
          <button type="button" class="btn" data-action="csv">📊 Excel ${isMonth ? 'di questo mese' : `del ${year}`}</button>
          <button type="button" class="btn" data-action="csv-all">📊 Excel con tutti i movimenti</button>
          <button type="button" class="btn" data-action="backup">💾 Copia di sicurezza completa</button>
          <label class="btn file-btn">↩︎ Ripristina da una copia<input type="file" accept=".json,application/json" data-action="restore" hidden /></label>
        </div>
        <p class="hint">${prefs.lastBackup ? `Ultima copia: ${esc(longDate(prefs.lastBackup).toLowerCase())}.` : 'Non hai ancora fatto nessuna copia.'} Salvala su iCloud Drive o mandala per email: contiene tutta l'app (soldi, spesa, bacheca, cene e casa).</p>
      </section>`;
    root.innerHTML = html;
  }

  function editBudgets() {
    openSheet({
      title: 'Budget mensili',
      render(body, close) {
        const avg = (cat) => {
          // media degli ultimi 3 mesi chiusi, come suggerimento
          const keys = [1, 2, 3].map((n) => shiftMonth(monthKey(todayISO()), -n));
          const tot = keys.reduce((s, k) => s + spentIn(k, cat), 0);
          return Math.round(tot / 3);
        };
        body.innerHTML = `
          <form class="form" id="budget-form">
            <p class="hint">Metti un tetto alle spese che variano di mese in mese. Quando arrivate all'80% l'app vi avvisa. Lasciate vuoto dove non serve.</p>
            ${EXPENSE_CATEGORIES.map((c) => {
              const a = avg(c.id);
              return `<label class="budget-row"><span>${c.emoji} ${esc(c.label)}${a ? `<small>media ultimi 3 mesi: ${money(a)}</small>` : ''}</span>
                <input name="${c.id}" inputmode="decimal" placeholder="—" value="${esc(amountInput(budgetOf(c.id)))}" aria-label="Budget ${esc(c.label)}" /></label>`;
            }).join('')}
            <button type="submit" class="btn primary">Salva</button>
          </form>`;
        body.querySelector('#budget-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const d = new FormData(e.target);
          for (const c of EXPENSE_CATEGORIES) {
            const cents = parseAmount(d.get(c.id)) || 0;
            if (cents !== budgetOf(c.id)) budgets.upsert({ id: stableId(`budget:${c.id}`), category: c.id, amount_cents: cents, deleted: false });
          }
          close();
          toast('Budget salvati');
          render();
        });
      },
    });
  }

  // ---------------------------------------------------------------- eventi

  async function onClick(e) {
    const b = e.target.closest('[data-action]');
    if (!b || b.tagName === 'INPUT') return;
    const id = b.closest('[data-id]')?.dataset.id;
    switch (b.dataset.action) {
      case 'month': {
        const n = Number(b.dataset.n);
        const step = summaryMode === 'year' && view === 'summary' ? 12 : 1;
        month = n ? shiftMonth(month, n * step) : monthKey(todayISO());
        render();
        break;
      }
      case 'add-mov': editMovement(null); break;
      case 'edit-mov': editMovement(id); break;
      case 'add-bill': editBill(null); break;
      case 'edit-bill': editBill(id); break;
      case 'pay': payBill(id); break;
      case 'toggle-finished': showFinished = !showFinished; render(); break;
      case 'budgets': editBudgets(); break;
      case 'csv': {
        const year = month.slice(0, 4);
        const list = summaryMode === 'month' ? monthMov(month) : allMov().filter((m) => m.date.startsWith(year));
        if (!list.length) toast('Nessun movimento da esportare');
        else await exportMovementsCSV(list, (summaryMode === 'month' ? month : year) + whoLabel().replace(' · ', ' '));
        break;
      }
      case 'csv-all':
        if (!allMov().length) toast('Nessun movimento da esportare');
        else await exportMovementsCSV(allMov(), `fino al ${todayISO()}${whoLabel().replace(' · ', ' ')}`);
        break;
      case 'backup': await exportBackup(all.everything); render(); break;
    }
  }

  async function onChange(e) {
    if (e.target.name === 'mode') {
      summaryMode = e.target.value;
      render();
    } else if (e.target.name === 'who') {
      who = e.target.value;
      render();
    } else if (e.target.dataset.action === 'restore' && e.target.files[0]) {
      try {
        const n = await importBackup(e.target.files[0], all.everything);
        toast(n ? `Ripristino completato: ${n} elementi recuperati` : 'Era già tutto aggiornato');
      } catch (err) {
        toast(err.message || 'File non valido', { duration: 6000 });
      }
      e.target.value = '';
    }
  }

  function render() {
    if (view === 'savings') {
      if (savingsUnmount) return; // il Risparmio si aggiorna da solo
      root.innerHTML = `${header()}<div id="savings"></div>`;
      savingsUnmount = mountRisparmio(root.querySelector('#savings'), all, { setSubtitle, newBill: (preset) => editBill(null, preset) });
      return;
    }
    if (view === 'bills') renderBills();
    else if (view === 'summary') renderSummary();
    else renderMovements();
  }

  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  for (const c of [movements, bills, budgets]) c.addEventListener('change', render);
  render();
  // "+ €" da Oggi: apre subito il modulo per una nuova spesa
  try {
    if (view === 'movements' && sessionStorage.getItem('insieme:quick') === 'add-mov') {
      sessionStorage.removeItem('insieme:quick');
      setTimeout(() => editMovement(null), 150);
    }
  } catch {
    /* niente scorciatoia */
  }
  return () => {
    savingsUnmount?.();
    root.removeEventListener('click', onClick);
    root.removeEventListener('change', onChange);
    for (const c of [movements, bills, budgets]) c.removeEventListener('change', render);
  };
}

/** Per la scheda Oggi: rate scadute o in scadenza nei prossimi 3 giorni. */
export function dueSoon(bills) {
  const limit = addDays(todayISO(), 3);
  return bills.all().filter((b) => b.active && b.next_due <= limit).sort((a, b) => a.next_due.localeCompare(b.next_due));
}
