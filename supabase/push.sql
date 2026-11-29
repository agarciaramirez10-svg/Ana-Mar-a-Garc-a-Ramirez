-- Avvisi sui telefoni (Web Push) per "Insieme".
-- Da eseguire una volta, dopo schema.sql. Si può rieseguire senza problemi.

-- ---------------------------------------------------------------- iscrizioni

-- Un telefono iscritto agli avvisi. Ognuno vede e modifica solo i propri.
create table if not exists public.push_subscriptions (
  endpoint     text primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  person       text,
  p256dh       text not null,
  auth         text not null,
  prefs        jsonb not null default '{"messages": true, "bills": true, "shopping": true, "dinner": true}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists push_subscriptions_household_idx on public.push_subscriptions(household_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists "ognuno i propri telefoni" on public.push_subscriptions;
create policy "ognuno i propri telefoni" on public.push_subscriptions
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and public.is_member(household_id));

grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- ---------------------------------------------------------------- tabelle private del server

-- Chiavi per firmare gli avvisi: le crea la funzione "notify" la prima volta.
create table if not exists public.push_config (
  id          integer primary key default 1 check (id = 1),
  public_key  text not null,
  private_key text not null
);

-- Avvisi giornalieri già mandati (per non mandarli due volte).
create table if not exists public.push_log (
  key     text primary key,
  sent_at timestamptz not null default now()
);

-- Nessuna regola = nessun accesso dalle app: solo il server le usa.
alter table public.push_config enable row level security;
alter table public.push_log enable row level security;
revoke all on public.push_config from anon, authenticated;
revoke all on public.push_log from anon, authenticated;

-- ---------------------------------------------------------------- orari

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- Gli orari di pg_cron sono in UTC: 6:30 UTC = 7:30 in inverno e 8:30 in
-- estate in Italia; 15:30 UTC = 16:30 in inverno e 17:30 in estate.
select cron.unschedule(jobname) from cron.job where jobname in ('insieme-mattina', 'insieme-sera');

select cron.schedule('insieme-mattina', '30 6 * * *', $$
  select net.http_post(
    url := 'https://lrnuphvyoqfyeloyftpw.supabase.co/functions/v1/notify',
    body := '{"type": "daily", "slot": "morning"}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
$$);

select cron.schedule('insieme-sera', '30 15 * * *', $$
  select net.http_post(
    url := 'https://lrnuphvyoqfyeloyftpw.supabase.co/functions/v1/notify',
    body := '{"type": "daily", "slot": "evening"}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
$$);

-- Pulizia: il registro degli avvisi giornalieri non serve oltre 60 giorni.
select cron.unschedule(jobname) from cron.job where jobname = 'insieme-pulizia';
select cron.schedule('insieme-pulizia', '0 3 * * 0', $$
  delete from public.push_log where sent_at < now() - interval '60 days';
$$);
