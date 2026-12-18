-- Promemoria che si ripetono per "Insieme".
-- Da eseguire una volta, dopo schema.sql. Si può rieseguire senza problemi.

create table if not exists public.routines (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  text         text not null,
  emoji        text,
  freq         text not null default 'weekly' check (freq in ('daily', 'weekly', 'monthly', 'yearly')),
  days         jsonb not null default '[]'::jsonb, -- giorni della settimana 1 (lun) … 7 (dom)
  monthday     integer check (monthday between 1 and 31),
  yearday      text check (yearday ~ '^\d{2}-\d{2}$'), -- "MM-GG"
  who          text, -- vuoto = tutte e due
  done_on      date,
  done_by      text,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists routines_household_idx on public.routines(household_id);

alter table public.routines enable row level security;

drop policy if exists "promemoria della propria casa" on public.routines;
create policy "promemoria della propria casa" on public.routines
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

grant select, insert, update, delete on public.routines to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'routines') then
    alter publication supabase_realtime add table public.routines;
  end if;
end $$;

notify pgrst, 'reload schema';

-- Promemoria di una volta e con orario.
alter table public.routines add column if not exists date date;
alter table public.routines add column if not exists time text check (time is null or time ~ '^\d{2}:\d{2}$');
alter table public.routines add column if not exists before integer not null default 0 check (before between 0 and 240);
alter table public.routines drop constraint if exists routines_freq_check;
alter table public.routines add constraint routines_freq_check check (freq in ('once', 'daily', 'weekly', 'monthly', 'yearly'));

-- Ogni minuto: avvisi all'ora giusta e, alle 21 italiane, il riassunto di domani.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
select cron.unschedule(jobname) from cron.job where jobname = 'insieme-minuto';
select cron.schedule('insieme-minuto', '* * * * *', $$
  select net.http_post(
    url := 'https://lrnuphvyoqfyeloyftpw.supabase.co/functions/v1/notify',
    body := '{"type": "tick"}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
$$);

-- Il registro di net delle chiamate non serve: si svuota ogni notte.
select cron.unschedule(jobname) from cron.job where jobname = 'insieme-pulizia-net';
select cron.schedule('insieme-pulizia-net', '15 3 * * *', $$ delete from net._http_response where created < now() - interval '1 day'; $$);

notify pgrst, 'reload schema';
