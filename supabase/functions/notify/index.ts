// Funzione "notify" di Insieme (Supabase Edge Function).
//
// Manda gli avvisi sui telefoni (Web Push):
//   - type "message"  → nuovo messaggio in bacheca (all'altra persona)
//   - type "shopping" → cose nuove nella lista della spesa (all'altra persona)
//   - type "daily"    → chiamata ogni giorno dal database: "morning" per le
//                       scadenze, "evening" per la cena di stasera
//   - type "test"     → avviso di prova sul proprio telefono
//   - type "vapid"    → chiave pubblica per iscrivere un telefono
//
// Le chiavi VAPID vengono create la prima volta e salvate nella tabella
// privata push_config: non serve configurare nessun segreto a mano.
// "message", "shopping" e "test" richiedono l'accesso (token dell'utente);
// "daily" non lo richiede, ma ogni avviso giornaliero parte al massimo una
// volta al giorno (tabella push_log), quindi chiamarla più volte non fa nulla.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import webpush from "npm:web-push@3.6.7";

const APP_URL = "https://agarciaramirez10-svg.github.io/Ana-Mar-a-Garc-a-Ramirez/";
const TZ = "Europe/Rome";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const EUR = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", useGrouping: "always" } as Intl.NumberFormatOptions);
const money = (cents: number) => EUR.format((cents || 0) / 100);

/** Data di oggi (o tra n giorni) in Italia, come YYYY-MM-DD. */
function day(n = 0) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(Date.now() + n * 864e5),
  );
}

/** Giorni da a a b (date YYYY-MM-DD). */
function daysBetween(a: string, b: string) {
  const t = (x: string) => Date.UTC(+x.slice(0, 4), +x.slice(5, 7) - 1, +x.slice(8, 10));
  return Math.round((t(b) - t(a)) / 864e5);
}

function addDaysISO(iso: string, n: number) {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n));
  return d.toISOString().slice(0, 10);
}

/** Lunedì della settimana di oggi: serve per avvisare dei controlli una volta a settimana. */
function weekKey(today: string) {
  const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10)));
  return addDaysISO(today, -((d.getUTCDay() + 6) % 7));
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// ---------------------------------------------------------------- chiavi

let vapidReady: Promise<{ public_key: string; private_key: string }> | null = null;

function vapid() {
  vapidReady ||= (async () => {
    let { data } = await db.from("push_config").select("public_key, private_key").eq("id", 1).maybeSingle();
    if (!data) {
      const k = webpush.generateVAPIDKeys();
      await db.from("push_config").upsert(
        { id: 1, public_key: k.publicKey, private_key: k.privateKey },
        { onConflict: "id", ignoreDuplicates: true },
      );
      ({ data } = await db.from("push_config").select("public_key, private_key").eq("id", 1).single());
    }
    webpush.setVapidDetails(APP_URL, data!.public_key, data!.private_key);
    return data!;
  })();
  return vapidReady;
}

// ---------------------------------------------------------------- invio

type Sub = { endpoint: string; p256dh: string; auth: string; user_id: string; prefs: Record<string, boolean> | null };
type Payload = { title: string; body: string; url: string; tag?: string };

async function subscriptions(householdId: string, pref: string, exceptUser?: string) {
  const { data } = await db.from("push_subscriptions").select("*").eq("household_id", householdId);
  return ((data || []) as Sub[]).filter((s) => s.prefs?.[pref] !== false && s.user_id !== exceptUser);
}

async function send(subs: Sub[], payload: Payload) {
  await vapid();
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 12 * 3600, urgency: "normal" },
        );
        sent += 1;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        // iscrizione scaduta o revocata: la togliamo
        if (code === 404 || code === 410) await db.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
        else console.error("push error", code, (e as Error).message);
      }
    }),
  );
  return sent;
}

/** true la prima volta che si vede questa chiave, false se l'avviso è già partito. */
async function once(key: string) {
  const { error } = await db.from("push_log").insert({ key });
  return !error;
}

// ---------------------------------------------------------------- utente

async function caller(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data } = await db.auth.getUser(token);
  if (!data.user) return null;
  const { data: m } = await db
    .from("household_members")
    .select("household_id, display_name")
    .eq("user_id", data.user.id)
    .limit(1)
    .maybeSingle();
  return m ? { id: data.user.id, household: m.household_id as string, name: (m.display_name as string) || "" } : null;
}

// ---------------------------------------------------------------- avvisi

async function onMessages(me: { id: string; household: string; name: string }, ids: string[]) {
  const { data } = await db
    .from("board_notes")
    .select("id, text, author, for_date, pinned, deleted")
    .in("id", ids.slice(0, 20))
    .eq("household_id", me.household);
  const subs = await subscriptions(me.household, "messages", me.id);
  let sent = 0;
  for (const n of (data || []).filter((x) => !x.deleted)) {
    const who = n.author || me.name || "Casa";
    const when = n.pinned ? "📌 " : n.for_date > day(0) ? (n.for_date === day(1) ? "Per domani: " : `Per il ${n.for_date.split("-").reverse().slice(0, 2).join("/")}: `) : "";
    sent += await send(subs, { title: `💬 ${who}`, body: clip(when + n.text, 180), url: "./#oggi", tag: `note-${n.id}` });
  }
  return sent;
}

async function onShopping(me: { id: string; household: string; name: string }, ids: string[]) {
  const { data } = await db
    .from("shopping_items")
    .select("id, name, quantity, added_by, deleted, done")
    .in("id", ids.slice(0, 50))
    .eq("household_id", me.household);
  const items = (data || []).filter((x) => !x.deleted && !x.done);
  if (!items.length) return 0;
  const who = items[0].added_by || me.name || "Qualcuno";
  const names = items.map((i) => (i.quantity ? `${i.name} (${i.quantity})` : i.name)).join(", ");
  const n = items.length;
  return send(await subscriptions(me.household, "shopping", me.id), {
    title: `🛒 ${who} ha aggiunto ${n === 1 ? "una cosa" : `${n} cose`} alla spesa`,
    body: clip(names, 180),
    url: "./#spesa",
    tag: "shopping",
  });
}

async function morning() {
  const today = day(0);
  const tomorrow = day(1);
  const lines = new Map<string, string[]>();
  const add = (hh: string, line: string) => lines.set(hh, [...(lines.get(hh) || []), line]);
  const label = (d: string) => (d < today ? "⚠️ scaduta" : d === today ? "oggi" : "domani");

  const { data: bills } = await db
    .from("bills")
    .select("household_id, title, amount_cents, paid_by, next_due")
    .eq("active", true)
    .eq("deleted", false)
    .lte("next_due", tomorrow)
    .order("next_due");
  for (const b of bills || []) add(b.household_id, `${b.title} · ${money(b.amount_cents)} · ${label(b.next_due)}${b.paid_by ? ` (${b.paid_by})` : ""}`);

  const { data: projects } = await db.from("projects").select("household_id, name, costs").eq("done", false).eq("deleted", false);
  for (const p of projects || []) {
    for (const c of (p.costs || []) as { text: string; amount_cents?: number; due?: string; paid?: boolean }[]) {
      if (!c.paid && c.due && c.due <= tomorrow) add(p.household_id, `${p.name}: ${c.text}${c.amount_cents ? ` · ${money(c.amount_cents)}` : ""} · ${label(c.due)}`);
    }
  }

  let sent = await supplies(today);
  for (const [hh, ls] of lines) {
    if (!(await once(`bills:${hh}:${today}`))) continue;
    sent += await send(await subscriptions(hh, "bills"), {
      title: ls.length === 1 ? "💶 Da pagare" : `💶 Da pagare: ${ls.length} cose`,
      body: clip(ls.join("\n"), 300),
      url: "./#soldi/scadenze",
      tag: "bills",
    });
  }
  return sent;
}

/** Scorte: scadenze (30 giorni prima, 7 giorni prima, scaduta) e controlli una volta a settimana. */
async function supplies(today: string) {
  const { data } = await db
    .from("supplies")
    .select("id, household_id, name, for_whom, expires, status, last_checked, check_days")
    .eq("deleted", false);
  const expiring = new Map<string, string[]>();
  const toCheck = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, hh: string, line: string) => m.set(hh, [...(m.get(hh) || []), line]);
  for (const s of data || []) {
    const who = s.for_whom && s.for_whom !== "Casa" ? ` (${s.for_whom})` : "";
    if (s.expires) {
      const left = daysBetween(today, s.expires);
      const stage = left < 0 ? "scaduta" : left <= 7 ? "7" : left <= 30 ? "30" : null;
      if (stage && (await once(`exp:${s.id}:${s.expires}:${stage}`))) {
        const when = stage === "scaduta" ? "⚠️ scaduta, da ricomprare" : left === 0 ? "scade oggi" : `scade tra ${left} giorni`;
        push(expiring, s.household_id, `${s.name}${who}: ${when}`);
      }
    }
    if (!s.last_checked || addDaysISO(s.last_checked, s.check_days || 30) <= today) push(toCheck, s.household_id, `${s.name}${who}`);
  }
  let sent = 0;
  for (const hh of new Set([...expiring.keys(), ...toCheck.keys()])) {
    const lines = [...(expiring.get(hh) || [])];
    const checks = toCheck.get(hh) || [];
    if (checks.length && (await once(`checks:${hh}:${weekKey(today)}`))) lines.push(`🔍 Da controllare: ${checks.join(", ")}`);
    if (!lines.length) continue;
    sent += await send(await subscriptions(hh, "supplies"), {
      title: "🧴 Scorte di casa",
      body: clip(lines.join("\n"), 300),
      url: "./#casa/scorte",
      tag: "supplies",
    });
  }
  return sent;
}

async function evening() {
  const today = day(0);
  const { data } = await db
    .from("dinner_menu")
    .select("household_id, title, ingredients")
    .eq("date", today)
    .eq("deleted", false)
    .not("title", "is", null);
  const byHouse = new Map<string, string[]>();
  for (const m of data || []) if (m.title) byHouse.set(m.household_id, [...(byHouse.get(m.household_id) || []), m.title]);
  let sent = 0;
  for (const [hh, titles] of byHouse) {
    if (!(await once(`dinner:${hh}:${today}`))) continue;
    sent += await send(await subscriptions(hh, "dinner"), {
      title: "🍽️ Stasera a cena",
      body: titles.join(" + "),
      url: "./#spesa/cene",
      tag: "dinner",
    });
  }
  return sent;
}

// ---------------------------------------------------------------- ingresso

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Usa POST" }, 405);

  let body: { type?: string; slot?: string; ids?: string[] } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Corpo non valido" }, 400);
  }

  try {
    switch (body.type) {
      case "vapid":
        return json({ publicKey: (await vapid()).public_key });

      case "daily":
        return json({ sent: body.slot === "evening" ? await evening() : await morning() });

      case "test":
      case "message":
      case "shopping": {
        const me = await caller(req);
        if (!me) return json({ error: "Accesso richiesto" }, 401);
        if (body.type === "test") {
          const { data } = await db.from("push_subscriptions").select("*").eq("user_id", me.id);
          const sent = await send((data || []) as Sub[], { title: "🔔 Insieme", body: "Gli avvisi funzionano! 🎉", url: "./#oggi", tag: "test" });
          return json({ sent });
        }
        const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === "string") : [];
        if (!ids.length) return json({ sent: 0 });
        return json({ sent: body.type === "message" ? await onMessages(me, ids) : await onShopping(me, ids) });
      }

      default:
        return json({ error: "Tipo sconosciuto" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
