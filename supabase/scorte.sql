-- Scorte di casa (medicine, igiene, creme…) per "Insieme".
-- Da eseguire una volta, dopo schema.sql. Si può rieseguire senza problemi.

create table if not exists public.supplies (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  name         text not null,
  category     text,
  for_whom     text,
  status       text not null default 'ok' check (status in ('ok', 'low', 'out')),
  expires      date,
  last_checked date,
  check_days   integer not null default 30,
  note         text,
  photos       jsonb not null default '[]'::jsonb,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists supplies_household_idx on public.supplies(household_id);

alter table public.supplies enable row level security;

drop policy if exists "scorte della propria casa" on public.supplies;
create policy "scorte della propria casa" on public.supplies
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

grant select, insert, update, delete on public.supplies to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'supplies') then
    alter publication supabase_realtime add table public.supplies;
  end if;
end $$;

notify pgrst, 'reload schema';

-- Confezioni di scorta (chiuse) e quante tenerne sempre.
alter table public.supplies add column if not exists spare integer check (spare is null or spare >= 0);
alter table public.supplies add column if not exists min_spare integer not null default 1 check (min_spare >= 0);
notify pgrst, 'reload schema';
