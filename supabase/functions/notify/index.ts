// Funzione "notify" di Insieme (Supabase Edge Function).
//
// Manda gli avvisi sui telefoni (Web Push):
//   - type "message"  → nuovo messaggio in bacheca (all'altra persona)
//   - type "shopping" → cose nuove nella lista della spesa (all'altra persona)
//   - type "daily"    → chiamata ogni giorno dal database: "morning" per i
//                       promemoria di oggi, "evening" per la cena di stasera
//   - type "tick"     → ogni minuto dal database: promemoria con orario e,
//                       alle 21 (ora italiana), il riassunto di domani
//   - type "shop_start" / "shop_end" → "sono al supermercato" / "ho finito"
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

/** Data di oggi (o tra n giorni) in Italia, come YYYY-MM-DD. */
function day(n = 0) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(Date.now() + n * 864e5),
  );
}

/** Minuti passati dalla mezzanotte, ora italiana. */
function nowMinutes() {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const get = (t: string) => Number(p.find((x) => x.type === t)?.value || 0);
  return get("hour") * 60 + get("minute");
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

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

type Sub = { endpoint: string; p256dh: string; auth: string; user_id: string; person?: string | null; prefs: Record<string, boolean> | null };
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

type Routine = {
  id?: string; household_id: string; text: string; emoji: string | null; freq: string; days: number[] | null; monthday: number | null;
  yearday: string | null; date?: string | null; time?: string | null; before?: number | null; who: string | null; done_on: string | null;
};
const ROUTINE_COLS = "id, household_id, text, emoji, freq, days, monthday, yearday, date, time, before, who, done_on";
const forPerson = (r: Routine, sub: Sub) => !r.who || !sub.person || r.who === sub.person;
const routineLine = (r: Routine) => `${r.time ? `${r.time} · ` : ""}${r.emoji ? `${r.emoji} ` : ""}${r.text}`;
const byTime = (a: Routine, b: Routine) => (a.time || "99").localeCompare(b.time || "99");

/** Il promemoria cade in questa data (YYYY-MM-DD)? Stesse regole dell'app. */
function isDue(r: Routine, iso: string) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
  if (r.freq === "once") return r.date === iso;
  if (r.freq === "daily") return true;
  if (r.freq === "weekly") {
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return (r.days || []).includes(wd === 0 ? 7 : wd);
  }
  if (r.freq === "monthly") {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return d === Math.min(r.monthday || 1, last);
  }
  if (r.freq === "yearly" && r.yearday) {
    let [mm, dd] = r.yearday.split("-").map(Number);
    if (mm === 2 && dd === 29 && new Date(Date.UTC(y, 2, 0)).getUTCDate() === 28) dd = 28;
    return m === mm && d === dd;
  }
  return false;
}

/** Al mattino: a ognuna i promemoria di oggi (quelli di tutte e due e i propri). */
async function morning() {
  const today = day(0);
  const { data } = await db
    .from("routines")
    .select(ROUTINE_COLS)
    .eq("deleted", false);
  const byHouse = new Map<string, Routine[]>();
  for (const r of (data || []) as Routine[]) {
    if (isDue(r, today) && r.done_on !== today) byHouse.set(r.household_id, [...(byHouse.get(r.household_id) || []), r]);
  }
  let sent = 0;
  for (const [hh, list] of byHouse) {
    if (!(await once(`routines:${hh}:${today}`))) continue;
    for (const sub of await subscriptions(hh, "routines")) {
      const mine = list.filter((r) => forPerson(r, sub)).sort(byTime);
      if (!mine.length) continue;
      sent += await send([sub], {
        title: mine.length === 1 ? "🔁 Oggi" : `🔁 Oggi: ${mine.length} cose da fare`,
        body: clip(mine.map(routineLine).join("\n"), 300),
        url: "./#oggi",
        tag: "routines",
      });
    }
  }
  return sent;
}

/** Ogni minuto: promemoria con orario (all'ora o qualche minuto prima). */
async function timed(today: string, now: number) {
  const { data } = await db.from("routines").select(ROUTINE_COLS).eq("deleted", false).not("time", "is", null);
  let sent = 0;
  for (const r of (data || []) as Routine[]) {
    if (!r.time || !isDue(r, today) || r.done_on === today) continue;
    const at = toMin(r.time) - (r.before || 0);
    // nella finestra di 30 minuti (se il server è rimasto fermo non manda avvisi vecchi)
    if (now < at || now > at + 30) continue;
    if (!(await once(`at:${r.id}:${today}`))) continue;
    const subs = (await subscriptions(r.household_id, "timed")).filter((sub) => forPerson(r, sub));
    const soon = r.before ? (r.before >= 60 ? "Tra un'ora" : `Tra ${r.before} minuti`) : "Adesso";
    sent += await send(subs, {
      title: `⏰ ${r.time} · ${r.emoji ? `${r.emoji} ` : ""}${r.text}`,
      body: soon + (r.who ? ` · per ${r.who}` : ""),
      url: "./#oggi",
      tag: `at-${r.id}`,
    });
  }
  return sent;
}

/** Alle 21: a ognuna il riassunto di domani (promemoria, messaggi, cena, spesa). */
async function summary(today: string) {
  const tomorrow = day(1);
  const { data: subsAll } = await db.from("push_subscriptions").select("household_id");
  const houses = [...new Set((subsAll || []).map((x) => x.household_id as string))];
  let sent = 0;
  for (const hh of houses) {
    if (!(await once(`summary:${hh}:${today}`))) continue;
    const [{ data: rs }, { data: notes }, { data: dinner }, { count: toBuy }] = await Promise.all([
      db.from("routines").select(ROUTINE_COLS).eq("household_id", hh).eq("deleted", false),
      db.from("board_notes").select("text, author").eq("household_id", hh).eq("deleted", false).eq("done", false).eq("for_date", tomorrow),
      db.from("dinner_menu").select("title").eq("household_id", hh).eq("deleted", false).eq("date", tomorrow).not("title", "is", null),
      db.from("shopping_items").select("id", { count: "exact", head: true }).eq("household_id", hh).eq("deleted", false).eq("done", false),
    ]);
    const due = ((rs || []) as Routine[]).filter((r) => isDue(r, tomorrow)).sort(byTime);
    for (const sub of await subscriptions(hh, "summary")) {
      const lines: string[] = [];
      for (const r of due.filter((r) => forPerson(r, sub))) lines.push(`🔁 ${routineLine(r)}`);
      for (const n of notes || []) lines.push(`💬 ${n.author ? `${n.author}: ` : ""}${n.text}`);
      if (dinner?.length) lines.push(`🍽️ Cena: ${dinner.map((d) => d.title).join(" + ")}`);
      if (toBuy) lines.push(`🛒 ${toBuy} ${toBuy === 1 ? "cosa" : "cose"} in lista della spesa`);
      if (!lines.length) continue;
      sent += await send([sub], { title: "🌙 Domani", body: clip(lines.join("\n"), 300), url: "./#oggi", tag: "summary" });
    }
  }
  return sent;
}

async function tick() {
  const today = day(0);
  const now = nowMinutes();
  let sent = await timed(today, now);
  if (now >= 21 * 60 && now < 21 * 60 + 30) sent += await summary(today);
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

      case "tick":
        return json({ sent: await tick() });

      case "test":
      case "message":
      case "shop_start":
      case "shop_end":
      case "shopping": {
        const me = await caller(req);
        if (!me) return json({ error: "Accesso richiesto" }, 401);
        if (body.type === "test") {
          const { data } = await db.from("push_subscriptions").select("*").eq("user_id", me.id);
          const sent = await send((data || []) as Sub[], { title: "🔔 Insieme", body: "Gli avvisi funzionano! 🎉", url: "./#oggi", tag: "test" });
          return json({ sent });
        }
        if (body.type === "shop_start" || body.type === "shop_end") {
          const who = me.name || "L'altra";
          const n = Number((body as { count?: number }).count) || 0;
          const sent = await send(await subscriptions(me.household, "shopping", me.id), body.type === "shop_start"
            ? { title: `🛒 ${who} è al supermercato`, body: "Ti serve qualcosa? Aggiungilo alla lista: lo vede subito.", url: "./#spesa", tag: "store" }
            : { title: `✅ ${who} ha finito la spesa`, body: n ? `${n} ${n === 1 ? "prodotto preso" : "prodotti presi"}.` : "Spesa finita.", url: "./#spesa", tag: "store" });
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
