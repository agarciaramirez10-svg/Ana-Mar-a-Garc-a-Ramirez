// Avvisi sul telefono (Web Push): iscrizione di questo telefono e preferenze.
// Su iPhone funzionano solo con iOS 16.4+ e con l'app aperta dall'icona
// sulla schermata Home.

import { prefs, savePrefs } from './store.js';
import { sync } from './sync.js';

export const PUSH_KINDS = [
  ['timed', '⏰ Promemoria con orario (all’ora giusta)'],
  ['routines', '🔁 Promemoria di oggi (al mattino)'],
  ['summary', '🌙 Riassunto di domani (alle 21)'],
  ['messages', '💬 Messaggi nuovi in bacheca'],
  ['shopping', '🛒 Spesa (cose nuove, supermercato)'],
  ['dinner', '🍽️ Cena di stasera (nel pomeriggio)'],
];

const DEFAULT_PREFS = { timed: true, routines: true, summary: true, messages: true, shopping: true, dinner: true };

export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
export const isStandalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function pushPrefs() {
  return { ...DEFAULT_PREFS, ...(prefs.pushPrefs || {}) };
}

/**
 * Stato degli avvisi su questo telefono:
 * 'unsupported' | 'install' (serve l'app dalla schermata Home) | 'denied' | 'off' | 'on'
 */
export async function pushState() {
  if (!pushSupported()) return isIOS() && !isStandalone() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

async function save(sub) {
  const j = sub.toJSON();
  const { error } = await sync.client.from('push_subscriptions').upsert(
    {
      endpoint: j.endpoint,
      household_id: prefs.householdId,
      user_id: sync.user.id,
      person: prefs.displayName || null,
      p256dh: j.keys.p256dh,
      auth: j.keys.auth,
      prefs: pushPrefs(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'endpoint' },
  );
  if (error) throw new Error(error.message);
}

/** Da chiamare dal tocco su un pulsante: iOS chiede il permesso solo così. */
export async function enablePush() {
  if (!sync.started || !sync.user) throw new Error('Prima accedi e collega la casa.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Permesso non concesso. Puoi attivarlo da Impostazioni → Notifiche → Insieme.');
  const { data, error } = await sync.client.functions.invoke('notify', { body: { type: 'vapid' } });
  if (error || !data?.publicKey) throw new Error('Il servizio avvisi non risponde. Riprova tra poco.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(data.publicKey) });
  await save(sub);
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  if (sync.client) await sync.client.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

export async function setPushPref(kind, on) {
  savePrefs({ pushPrefs: { ...pushPrefs(), [kind]: on } });
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) await save(sub);
}

export async function testPush() {
  const { data, error } = await sync.client.functions.invoke('notify', { body: { type: 'test' } });
  if (error) throw new Error('Il servizio avvisi non risponde. Riprova tra poco.');
  return data?.sent || 0;
}

/** All'avvio: se il telefono è iscritto, rinnova l'iscrizione nel cloud (es. dopo un cambio di casa). */
export async function refreshPush() {
  try {
    if (!pushSupported() || Notification.permission !== 'granted' || !sync.started) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await save(sub);
  } catch {
    /* si riprova al prossimo avvio */
  }
}
