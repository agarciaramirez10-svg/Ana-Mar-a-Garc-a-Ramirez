import { Collection, prefs, savePrefs } from './store.js';
import { sync } from './sync.js';
import { mountSpesa } from './spesa.js';
import { mountMenu } from './menu.js';
import { mountOggi } from './oggi.js';
import { mountCasa } from './casa.js';
import { mountScorte, restockFromShopping } from './scorte.js';
import { toast } from './ui.js';
import { mountSoldi } from './soldi.js';
import { refreshPush } from './push.js';
import { uploadPending } from './photos.js';
import { openSettings, STATUS_LABEL } from './settings.js';

const collections = {
  shopping: new Collection('shopping', 'shopping_items', [
    'id', 'household_id', 'name', 'quantity', 'category', 'note', 'photos', 'done', 'deleted', 'added_by', 'created_at', 'updated_at',
  ]),
  notes: new Collection('notes', 'board_notes', [
    'id', 'household_id', 'text', 'photos', 'for_date', 'pinned', 'done', 'seen_by', 'author', 'deleted', 'created_at', 'updated_at',
  ]),
  meals: new Collection('meals', 'dinner_menu', [
    'id', 'household_id', 'date', 'title', 'ingredients', 'deleted', 'created_at', 'updated_at',
  ]),
  rooms: new Collection('rooms', 'rooms', [
    'id', 'household_id', 'name', 'emoji', 'sort', 'deleted', 'created_at', 'updated_at',
  ]),
  repairs: new Collection('repairs', 'repairs', [
    'id', 'household_id', 'room_id', 'title', 'note', 'todos', 'to_buy', 'photos', 'done', 'created_by', 'deleted', 'created_at', 'updated_at',
  ]),
  movements: new Collection('movements', 'money_movements', [
    'id', 'household_id', 'kind', 'amount_cents', 'category', 'description', 'date', 'paid_by', 'split', 'to_person', 'bill_id', 'created_by', 'deleted', 'created_at', 'updated_at',
  ]),
  bills: new Collection('bills', 'bills', [
    'id', 'household_id', 'title', 'category', 'amount_cents', 'paid_by', 'split', 'frequency', 'next_due', 'installments_total', 'installments_paid', 'active', 'note', 'deleted', 'created_at', 'updated_at',
  ]),
  budgets: new Collection('budgets', 'budgets', [
    'id', 'household_id', 'category', 'amount_cents', 'deleted', 'created_at', 'updated_at',
  ]),
  goals: new Collection('goals', 'savings_goals', [
    'id', 'household_id', 'name', 'emoji', 'target_cents', 'deadline', 'sort', 'deleted', 'created_at', 'updated_at',
  ]),
  savings: new Collection('savings', 'savings_entries', [
    'id', 'household_id', 'goal_id', 'amount_cents', 'person', 'date', 'note', 'deleted', 'created_at', 'updated_at',
  ]),
  supplies: new Collection('supplies', 'supplies', [
    'id', 'household_id', 'name', 'category', 'for_whom', 'status', 'expires', 'last_checked', 'check_days', 'spare', 'min_spare', 'note', 'photos', 'deleted', 'created_at', 'updated_at',
  ]),
  projects: new Collection('projects', 'projects', [
    'id', 'household_id', 'name', 'emoji', 'for_whom', 'paid_by', 'costs', 'done', 'deleted', 'created_at', 'updated_at',
  ]),
};

const ICONS = {
  oggi: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  spesa: '<path d="M3 4h2l2.2 10.2a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.5L20.5 8H6.2"/><circle cx="10" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/>',
  promemoria: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15Z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  casa: '<path d="M4 11 12 4l8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
  soldi: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18"/><path d="M16 15h2"/>',
};

const TABS = [
  { id: 'oggi', label: 'Oggi', mount: (el) => mountOggi(el, collections, { setSubtitle, setTitle }) },
  { id: 'spesa', label: 'Spesa', mount: mountSpesaTab },
  { id: 'casa', label: 'Casa', mount: mountCasaTab },
  { id: 'soldi', label: 'Soldi', mount: (el, sub) => mountSoldi(el, { movements: collections.movements, bills: collections.bills, budgets: collections.budgets, goals: collections.goals, savings: collections.savings, projects: collections.projects, everything: collections }, { setSubtitle }, sub) },
];

const view = document.getElementById('view');
const title = document.getElementById('page-title');
const subtitle = document.getElementById('page-subtitle');
let unmount = null;

/** Prodotto preso al supermercato (o rimesso in lista): aggiorna le scorte di casa con lo stesso nome. */
function onTaken(item, taken) {
  const n = parseInt(item.quantity, 10);
  const packs = Number.isFinite(n) && n > 0 && n < 20 ? n : 1;
  const r = restockFromShopping(collections.supplies, item.name, taken ? packs : -packs);
  if (r && taken) setTimeout(() => toast(`🧴 Scorte: ${r.s.name}, ora ${r.spare} di scorta`), 300);
}

function mountCasaTab(el, sub) {
  const casa = () => mountCasa(el, { rooms: collections.rooms, repairs: collections.repairs, shopping: collections.shopping }, { setSubtitle, setTitle }, sub);
  if (sub && sub !== 'scorte') return casa(); // dentro una stanza
  const scorte = sub === 'scorte';
  el.innerHTML = `
    <nav class="seg tabs-seg" aria-label="Casa">
      <a href="#casa" class="${scorte ? '' : 'on'}" ${scorte ? '' : 'aria-current="page"'}>🔧 Riparazioni</a>
      <a href="#casa/scorte" class="${scorte ? 'on' : ''}" ${scorte ? 'aria-current="page"' : ''}>🧴 Scorte</a>
    </nav>
    <div id="sub"></div>`;
  const box = el.querySelector('#sub');
  return scorte
    ? mountScorte(box, { supplies: collections.supplies, shopping: collections.shopping }, { setSubtitle })
    : mountCasa(box, { rooms: collections.rooms, repairs: collections.repairs, shopping: collections.shopping }, { setSubtitle, setTitle }, null);
}

function mountSpesaTab(el, sub) {
  const cene = sub === 'cene';
  el.innerHTML = `
    <nav class="seg tabs-seg" aria-label="Spesa">
      <a href="#spesa" class="${cene ? '' : 'on'}" ${cene ? '' : 'aria-current="page"'}>Lista</a>
      <a href="#spesa/cene" class="${cene ? 'on' : ''}" ${cene ? 'aria-current="page"' : ''}>Cene della settimana</a>
    </nav>
    <div id="sub"></div>`;
  const box = el.querySelector('#sub');
  return cene
    ? mountMenu(box, { meals: collections.meals, items: collections.shopping }, { setSubtitle })
    : mountSpesa(box, collections.shopping, { setSubtitle, onTaken });
}

function setTitle(text) {
  title.textContent = text;
}

function setSubtitle(text) {
  subtitle.textContent = text;
}

function renderTabbar(active) {
  document.getElementById('tabbar').innerHTML = TABS.map(
    (t) => `<a href="#${t.id}" class="tab${t.id === active ? ' active' : ''}" ${t.id === active ? 'aria-current="page"' : ''}>
      <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[t.id]}</svg>
      <span>${t.label}</span></a>`,
  ).join('');
}

function route() {
  const [id, sub] = location.hash.slice(1).split('/');
  const tab = TABS.find((t) => t.id === id) || TABS[0];
  unmount?.();
  unmount = null;
  title.textContent = tab.label;
  setSubtitle('');
  renderTabbar(tab.id);
  view.dataset.tab = tab.id;
  document.body.dataset.tab = tab.id; // colore della sezione
  if (tab.mount) {
    unmount = tab.mount(view, sub);
  } else {
    setSubtitle('In arrivo');
    view.innerHTML = `
      <div class="empty soon">
        <svg viewBox="0 0 24 24" width="48" height="48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[tab.id]}</svg>
        <p><b>Stiamo preparando questa sezione.</b></p>
        <p>${tab.soon}</p>
      </div>`;
  }
  view.scrollTop = 0;
}

function renderSyncStatus() {
  const btn = document.getElementById('sync-btn');
  btn.dataset.status = sync.status;
  btn.title = STATUS_LABEL[sync.status] || '';
}

function setupInstallHint() {
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const hint = document.getElementById('install-hint');
  if (!isIOS || standalone || prefs.installHintDismissed) return;
  hint.hidden = false;
  document.getElementById('install-hint-close').addEventListener('click', () => {
    hint.hidden = true;
    savePrefs({ installHintDismissed: true });
  });
}

document.getElementById('sync-btn').addEventListener('click', openSettings);
addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 140), { passive: true });
window.addEventListener('hashchange', route);
sync.addEventListener('status', renderSyncStatus);

route();
renderSyncStatus();
setupInstallHint();
sync.init(Object.values(collections));

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // tocco su un avviso con l'app già aperta: vai alla sezione giusta
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'open') location.hash = new URL(e.data.url).hash || '#oggi';
  });
}

// il pallino sull'icona sparisce quando si apre l'app
const clearBadge = () => navigator.clearAppBadge?.().catch(() => {});
clearBadge();
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && clearBadge());

// le foto fatte senza rete partono appena si è di nuovo collegati
sync.addEventListener('status', () => sync.status === 'online' && uploadPending());

// una volta collegati, aggiorna l'iscrizione agli avvisi di questo telefono
sync.addEventListener('status', function once() {
  if (sync.status !== 'online') return;
  sync.removeEventListener('status', once);
  refreshPush();
});

// Primo avvio: chiediamo il nome, così si vede chi ha aggiunto cosa.
if (!prefs.displayName && !sessionStorage.getItem('insieme:askedName')) {
  sessionStorage.setItem('insieme:askedName', '1');
  setTimeout(openSettings, 600);
}
