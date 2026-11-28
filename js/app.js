import { Collection, prefs, savePrefs } from './store.js';
import { sync } from './sync.js';
import { mountSpesa } from './spesa.js';
import { openSettings, STATUS_LABEL } from './settings.js';

const collections = {
  shopping: new Collection('shopping', 'shopping_items', [
    'id', 'household_id', 'name', 'quantity', 'category', 'note', 'done', 'deleted', 'added_by', 'created_at', 'updated_at',
  ]),
};

const ICONS = {
  spesa: '<path d="M3 4h2l2.2 10.2a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.5L20.5 8H6.2"/><circle cx="10" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/>',
  promemoria: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15Z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  casa: '<path d="M4 11 12 4l8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
  soldi: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18"/><path d="M16 15h2"/>',
};

const TABS = [
  { id: 'spesa', label: 'Spesa', mount: (el) => mountSpesa(el, collections.shopping, { setSubtitle }) },
  { id: 'promemoria', label: 'Promemoria', soon: 'Promemoria con data e ora, a chi tocca (tu, lei o entrambi), ripetizioni come “bolletta ogni mese” e notifiche sul telefono.' },
  { id: 'casa', label: 'Casa', soon: 'Le info della casa sempre a portata di mano: password del Wi-Fi, numeri utili, scadenze di assicurazioni e revisioni, codici e documenti.' },
  { id: 'soldi', label: 'Soldi', soon: 'Entrate e uscite per categoria, chi ha pagato, il totale del mese, un budget per categoria e i grafici per capire dove vanno i soldi.' },
];

const view = document.getElementById('view');
const title = document.getElementById('page-title');
const subtitle = document.getElementById('page-subtitle');
let unmount = null;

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
  const id = location.hash.slice(1);
  const tab = TABS.find((t) => t.id === id) || TABS[0];
  unmount?.();
  unmount = null;
  title.textContent = tab.label;
  setSubtitle('');
  renderTabbar(tab.id);
  view.dataset.tab = tab.id;
  if (tab.mount) {
    unmount = tab.mount(view);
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
window.addEventListener('hashchange', route);
sync.addEventListener('status', renderSyncStatus);

route();
renderSyncStatus();
setupInstallHint();
sync.init(Object.values(collections));

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Primo avvio: chiediamo il nome, così si vede chi ha aggiunto cosa.
if (!prefs.displayName && !sessionStorage.getItem('insieme:askedName')) {
  sessionStorage.setItem('insieme:askedName', '1');
  setTimeout(openSettings, 600);
}
