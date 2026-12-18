// Menu delle cene della settimana, collegato alla lista della spesa.

import { normalize } from './categories.js';
import { addDays, capitalize, longDate, shortDow, startOfWeek, todayISO, weekLabel, fromISO } from './dates.js';
import { addToShopping } from './spesa.js';
import { esc, openSheet, toast } from './ui.js';

let weekStart = null; // ricorda la settimana guardata finché l'app resta aperta

function sendToShopping(items, ingredients) {
  let added = 0;
  for (const ing of ingredients) {
    const r = addToShopping(items, ing);
    if (r && r.status !== 'exists') added += 1;
  }
  if (!ingredients.length) toast('Nessun ingrediente da aggiungere');
  else if (!added) toast('Gli ingredienti sono già tutti nella lista');
  else toast(`${added} ${added === 1 ? 'ingrediente aggiunto' : 'ingredienti aggiunti'} alla spesa`);
}

/** Cene già fatte in passato, le più frequenti prima: per riproporle in un tocco. */
function pastDinners(meals) {
  const map = new Map();
  for (const m of meals.everything()) {
    if (!m.title) continue;
    const key = normalize(m.title);
    const h = map.get(key) || { title: m.title, ingredients: [], count: 0, last: '' };
    h.count += 1;
    if (m.date >= h.last) Object.assign(h, { last: m.date, title: m.title, ingredients: m.ingredients || [] });
    map.set(key, h);
  }
  return [...map.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
}

export function mountMenu(root, { meals, items }, { setSubtitle }) {
  weekStart ||= startOfWeek(todayISO());

  root.innerHTML = `
    <div class="week-nav">
      <button type="button" class="icon-btn" data-nav="-7" aria-label="Settimana precedente">‹</button>
      <button type="button" class="week-label" data-nav="0" id="week-label"></button>
      <button type="button" class="icon-btn" data-nav="7" aria-label="Settimana successiva">›</button>
    </div>
    <button type="button" class="btn primary wide" id="week-auto">✨ Proponi le cene della settimana</button>
    <ul class="days" id="days"></ul>
    <button type="button" class="share-btn" id="week-shop">🛒 Tutti gli ingredienti nella spesa</button>`;

  const days = root.querySelector('#days');

  root.querySelector('.week-nav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-nav]');
    if (!b) return;
    const n = Number(b.dataset.nav);
    weekStart = n ? addDays(weekStart, n) : startOfWeek(todayISO());
    render();
  });

  const mealsOn = (date) => meals.all().filter((m) => m.date === date);

  function render() {
    const t = todayISO();
    const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    const planned = dates.filter((d) => mealsOn(d).some((m) => m.title)).length;
    setSubtitle(`Cene: ${planned} su 7 pianificate`);
    root.querySelector('#week-label').textContent = weekLabel(weekStart);

    days.innerHTML = dates
      .map((d) => {
        const ms = mealsOn(d).filter((m) => m.title || (m.ingredients || []).length);
        const title = ms.map((m) => m.title).filter(Boolean).join(' + ');
        const ingr = ms.flatMap((m) => m.ingredients || []);
        return `
          <li class="day${d === t ? ' today' : ''}${d < t ? ' past' : ''}" data-date="${d}">
            <div class="day-label"><span class="dow">${shortDow(d)}</span><span class="dnum">${fromISO(d).getDate()}</span></div>
            <button type="button" class="day-body" data-action="edit" aria-label="${esc(longDate(d))}: ${esc(title || 'nessuna cena')}">
              ${title ? `<span class="item-name">${esc(title)}</span>` : `<span class="placeholder">+ Aggiungi cena</span>`}
              ${ingr.length ? `<span class="item-meta">${esc(ingr.join(', '))}</span>` : ''}
            </button>
          </li>`;
      })
      .join('');
  }

  days.addEventListener('click', (e) => {
    const b = e.target.closest('[data-action=edit]');
    if (b) editDay(b.closest('[data-date]').dataset.date);
  });

  // Riempie le sere vuote (da oggi in poi) con le vostre cene: le preferite
  // più spesso, senza ripetere quelle dei 7 giorni prima o già in settimana.
  root.querySelector('#week-auto').addEventListener('click', () => {
    const t = todayISO();
    const favs = pastDinners(meals);
    if (!favs.length) return toast('Prima segnate qualche cena: poi le propongo io, imparando dai vostri piatti');
    const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).filter((d) => d >= t);
    const empty = dates.filter((d) => !mealsOn(d).some((m) => m.title));
    if (!empty.length) return toast('Le cene di questa settimana sono già tutte pianificate');
    const recent = new Set(
      meals.all().filter((m) => m.title && m.date >= addDays(weekStart, -7) && m.date < addDays(weekStart, 7)).map((m) => normalize(m.title)),
    );
    const added = [];
    for (const d of empty) {
      let pool = favs.filter((f) => !recent.has(normalize(f.title)));
      if (!pool.length) pool = favs.filter((f) => !added.some((a) => normalize(a.title) === normalize(f.title)));
      if (!pool.length) break;
      // sorteggio pesato: le cene fatte più spesso escono più spesso
      const weights = pool.map((f) => f.count + 1);
      let r = Math.random() * weights.reduce((a, b) => a + b, 0);
      const pick = pool[weights.findIndex((w) => (r -= w) < 0)] || pool[0];
      meals.upsert({ date: d, title: pick.title, ingredients: [...(pick.ingredients || [])] });
      recent.add(normalize(pick.title));
      added.push(pick);
    }
    if (!added.length) return toast('Servono più cene diverse per proporre la settimana');
    const ingr = [...new Map(added.flatMap((a) => a.ingredients || []).map((x) => [normalize(x), x])).values()];
    toast(`✨ ${added.length} ${added.length === 1 ? 'cena proposta' : 'cene proposte'}: toccale per cambiarle`, {
      duration: 7000,
      ...(ingr.length ? { action: 'Ingredienti in spesa', onAction: () => sendToShopping(items, ingr) } : {}),
    });
  });

  root.querySelector('#week-shop').addEventListener('click', () => {
    const t = todayISO();
    const ingr = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(weekStart, i);
      if (d < t) continue; // le cene passate non servono più
      for (const m of mealsOn(d)) ingr.push(...(m.ingredients || []));
    }
    sendToShopping(items, [...new Map(ingr.map((x) => [normalize(x), x])).values()]);
  });

  function editDay(date) {
    const existing = mealsOn(date)[0] || null;
    let current = existing;
    let ingredients = [...(existing?.ingredients || [])];

    openSheet({
      title: `Cena di ${longDate(date).toLowerCase()}`,
      render(body, close) {
        body.innerHTML = `
          <form class="form" id="meal-form">
            <label class="field"><span>Cosa si mangia</span>
              <input name="title" value="${esc(existing?.title || '')}" placeholder="es. Pasta al pesto" autocapitalize="sentences" /></label>
            <div id="ideas"></div>
            <div class="field">
              <span>Ingredienti da comprare</span>
              <div class="chips wrap" id="ingr"></div>
              <div class="inline-add">
                <input id="ingr-input" placeholder="Aggiungi ingrediente" enterkeyhint="done" autocapitalize="sentences" aria-label="Ingrediente" />
                <button type="button" class="btn" id="ingr-add">Aggiungi</button>
              </div>
            </div>
            <button type="button" class="btn" id="to-shop">🛒 Metti gli ingredienti nella spesa</button>
            <div class="form-actions">
              ${existing ? '<button type="button" class="btn danger" id="delete-btn">Elimina</button>' : ''}
              <button type="submit" class="btn primary">Salva</button>
            </div>
          </form>`;

        const f = body.querySelector('#meal-form');
        const titleInput = f.querySelector('[name=title]');
        const ingrBox = body.querySelector('#ingr');
        const ingrInput = body.querySelector('#ingr-input');
        const ideas = body.querySelector('#ideas');

        function drawIngredients() {
          ingrBox.innerHTML = ingredients.length
            ? ingredients.map((x, i) => `<span class="chip tag">${esc(x)}<button type="button" data-i="${i}" aria-label="Togli ${esc(x)}">×</button></span>`).join('')
            : '<span class="hint">Nessun ingrediente</span>';
        }

        function drawIdeas() {
          const q = normalize(titleInput.value);
          const list = pastDinners(meals)
            .filter((h) => normalize(h.title) !== q && (!q || normalize(h.title).includes(q)))
            .slice(0, 6);
          ideas.innerHTML = list.length
            ? `<h3 class="section-label">${q ? 'Già fatte' : 'Cene già fatte'}</h3><div class="chips wrap">${list
                .map((h, i) => `<button type="button" class="chip" data-idea="${i}">${esc(h.title)}</button>`)
                .join('')}</div>`
            : '';
          ideas._list = list;
        }

        function addIngredient() {
          const v = ingrInput.value.trim();
          if (!v) return;
          for (const part of v.split(',').map((x) => x.trim()).filter(Boolean)) {
            if (!ingredients.some((x) => normalize(x) === normalize(part))) ingredients.push(capitalize(part));
          }
          ingrInput.value = '';
          drawIngredients();
          ingrInput.focus();
        }

        ingrBox.addEventListener('click', (e) => {
          const b = e.target.closest('[data-i]');
          if (!b) return;
          ingredients.splice(Number(b.dataset.i), 1);
          drawIngredients();
        });
        body.querySelector('#ingr-add').addEventListener('click', addIngredient);
        ingrInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            addIngredient();
          }
        });
        titleInput.addEventListener('input', drawIdeas);
        ideas.addEventListener('click', (e) => {
          const b = e.target.closest('[data-idea]');
          if (!b) return;
          const h = ideas._list[Number(b.dataset.idea)];
          titleInput.value = h.title;
          ingredients = [...h.ingredients];
          drawIngredients();
          drawIdeas();
        });

        function save() {
          addIngredient();
          const title = capitalize(titleInput.value.trim());
          if (!title && !ingredients.length) {
            if (current) meals.remove(current.id);
            current = null;
            return null;
          }
          current = meals.upsert({ ...(current ? { id: current.id } : {}), date, title, ingredients, deleted: false });
          return current;
        }

        body.querySelector('#to-shop').addEventListener('click', () => {
          save();
          sendToShopping(items, ingredients);
        });
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          save();
          close();
        });
        body.querySelector('#delete-btn')?.addEventListener('click', () => {
          meals.remove(existing.id);
          close();
          toast('Cena eliminata', { action: 'Annulla', onAction: () => meals.upsert({ id: existing.id, deleted: false }) });
        });

        drawIngredients();
        drawIdeas();
      },
    });
  }

  meals.addEventListener('change', render);
  render();
  return () => meals.removeEventListener('change', render);
}
