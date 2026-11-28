-- Schema del database di "Insieme" per Supabase.
-- Da incollare in Supabase → SQL Editor → New query → Run (una sola volta).
--
-- Idea: ogni persona ha un account; gli account appartengono a una "casa"
-- (household). Ognuno vede e modifica solo i dati della propria casa.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- case

create table if not exists public.households (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default 'Casa',
  invite_code text not null unique default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 6)),
  created_at  timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  display_name text,
  created_at   timestamptz not null default now(),
  primary key (household_id, user_id)
);

create index if not exists household_members_user_idx on public.household_members(user_id);

-- Vero se l'utente collegato fa parte della casa indicata.
-- "security definer" evita che le regole si richiamino a vicenda all'infinito.
create or replace function public.is_member(hh uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.household_members
    where household_id = hh and user_id = auth.uid()
  );
$$;

-- Crea una casa e ci aggiunge chi la crea.
create or replace function public.create_household(p_name text, p_display_name text default null)
returns public.households
language plpgsql
security definer
set search_path = public
as $$
declare
  h public.households;
begin
  if auth.uid() is null then
    raise exception 'Accesso richiesto';
  end if;
  insert into public.households (name) values (coalesce(nullif(trim(p_name), ''), 'Casa')) returning * into h;
  insert into public.household_members (household_id, user_id, display_name)
    values (h.id, auth.uid(), p_display_name);
  return h;
end;
$$;

-- Entra in una casa esistente con il codice invito.
create or replace function public.join_household(p_code text, p_display_name text default null)
returns public.households
language plpgsql
security definer
set search_path = public
as $$
declare
  h public.households;
begin
  if auth.uid() is null then
    raise exception 'Accesso richiesto';
  end if;
  select * into h from public.households where invite_code = upper(trim(p_code));
  if h.id is null then
    raise exception 'Codice non valido';
  end if;
  if (select count(*) from public.household_members where household_id = h.id) >= 8 then
    raise exception 'Questa casa ha già il numero massimo di persone';
  end if;
  insert into public.household_members (household_id, user_id, display_name)
    values (h.id, auth.uid(), p_display_name)
    on conflict (household_id, user_id) do update set display_name = excluded.display_name;
  return h;
end;
$$;

revoke all on function public.create_household(text, text) from public, anon;
revoke all on function public.join_household(text, text) from public, anon;
grant execute on function public.create_household(text, text) to authenticated;
grant execute on function public.join_household(text, text) to authenticated;

alter table public.households enable row level security;
alter table public.household_members enable row level security;

drop policy if exists "membri vedono la casa" on public.households;
create policy "membri vedono la casa" on public.households
  for select to authenticated using (public.is_member(id));

drop policy if exists "membri si vedono tra loro" on public.household_members;
create policy "membri si vedono tra loro" on public.household_members
  for select to authenticated using (public.is_member(household_id));

drop policy if exists "ognuno cambia il proprio nome" on public.household_members;
create policy "ognuno cambia il proprio nome" on public.household_members
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------- spesa

create table if not exists public.shopping_items (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  name         text not null,
  quantity     text,
  category     text,
  note         text,
  done         boolean not null default false,
  deleted      boolean not null default false,
  added_by     text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists shopping_items_household_idx on public.shopping_items(household_id);

alter table public.shopping_items enable row level security;

drop policy if exists "spesa della propria casa" on public.shopping_items;
create policy "spesa della propria casa" on public.shopping_items
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

-- ---------------------------------------------------------------- bacheca

create table if not exists public.board_notes (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  text         text not null,
  for_date     date not null,
  pinned       boolean not null default false,
  done         boolean not null default false,
  seen_by      text,
  author       text,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists board_notes_household_idx on public.board_notes(household_id);

alter table public.board_notes enable row level security;

drop policy if exists "bacheca della propria casa" on public.board_notes;
create policy "bacheca della propria casa" on public.board_notes
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

-- ---------------------------------------------------------------- cene

create table if not exists public.dinner_menu (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  date         date not null,
  title        text,
  ingredients  jsonb not null default '[]'::jsonb,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists dinner_menu_household_idx on public.dinner_menu(household_id);

alter table public.dinner_menu enable row level security;

drop policy if exists "cene della propria casa" on public.dinner_menu;
create policy "cene della propria casa" on public.dinner_menu
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

-- ---------------------------------------------------------------- casa: stanze e riparazioni

create table if not exists public.rooms (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  name         text not null,
  emoji        text,
  sort         integer not null default 0,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists rooms_household_idx on public.rooms(household_id);

create table if not exists public.repairs (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  room_id      uuid,
  title        text not null,
  note         text,
  todos        jsonb not null default '[]'::jsonb,
  to_buy       jsonb not null default '[]'::jsonb,
  done         boolean not null default false,
  created_by   text,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists repairs_household_idx on public.repairs(household_id);

alter table public.rooms enable row level security;
alter table public.repairs enable row level security;

drop policy if exists "stanze della propria casa" on public.rooms;
create policy "stanze della propria casa" on public.rooms
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

drop policy if exists "riparazioni della propria casa" on public.repairs;
create policy "riparazioni della propria casa" on public.repairs
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

-- ---------------------------------------------------------------- soldi

create table if not exists public.money_movements (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  kind         text not null check (kind in ('expense', 'income', 'transfer')),
  amount_cents bigint not null check (amount_cents >= 0),
  category     text,
  description  text,
  date         date not null,
  paid_by      text,
  split        text,
  to_person    text,
  bill_id      uuid,
  created_by   text,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists money_movements_household_idx on public.money_movements(household_id, date);

create table if not exists public.bills (
  id                 uuid primary key,
  household_id       uuid not null references public.households(id) on delete cascade,
  title              text not null,
  category           text,
  amount_cents       bigint not null default 0,
  paid_by            text,
  split              text,
  frequency          text not null default 'monthly',
  next_due           date not null,
  installments_total integer,
  installments_paid  integer not null default 0,
  active             boolean not null default true,
  note               text,
  deleted            boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists bills_household_idx on public.bills(household_id);

create table if not exists public.budgets (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  category     text not null,
  amount_cents bigint not null default 0,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists budgets_household_idx on public.budgets(household_id);

alter table public.money_movements enable row level security;
alter table public.bills enable row level security;
alter table public.budgets enable row level security;

drop policy if exists "movimenti della propria casa" on public.money_movements;
create policy "movimenti della propria casa" on public.money_movements
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

drop policy if exists "scadenze della propria casa" on public.bills;
create policy "scadenze della propria casa" on public.bills
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

drop policy if exists "budget della propria casa" on public.budgets;
create policy "budget della propria casa" on public.budgets
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

-- ---------------------------------------------------------------- risparmio e progetti

create table if not exists public.savings_goals (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  name         text not null,
  emoji        text,
  target_cents bigint,
  deadline     date,
  sort         integer not null default 0,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.savings_entries (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  goal_id      uuid not null,
  amount_cents bigint not null, -- positivo = messo da parte, negativo = prelevato
  person       text,
  date         date not null,
  note         text,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.projects (
  id           uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  name         text not null,
  emoji        text,
  for_whom     text,
  paid_by      text,
  costs        jsonb not null default '[]'::jsonb,
  done         boolean not null default false,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists savings_goals_household_idx on public.savings_goals(household_id);
create index if not exists savings_entries_household_idx on public.savings_entries(household_id);
create index if not exists projects_household_idx on public.projects(household_id);

alter table public.savings_goals enable row level security;
alter table public.savings_entries enable row level security;
alter table public.projects enable row level security;

drop policy if exists "salvadanai della propria casa" on public.savings_goals;
create policy "salvadanai della propria casa" on public.savings_goals
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

drop policy if exists "risparmi della propria casa" on public.savings_entries;
create policy "risparmi della propria casa" on public.savings_entries
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

drop policy if exists "progetti della propria casa" on public.projects;
create policy "progetti della propria casa" on public.projects
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

-- ---------------------------------------------------------------- tempo reale

-- Aggiornamenti in tempo reale tra i telefoni.
do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    return;
  end if;
  foreach t in array array['shopping_items', 'board_notes', 'dinner_menu', 'rooms', 'repairs', 'money_movements', 'bills', 'budgets', 'savings_goals', 'savings_entries', 'projects'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- permessi

-- Accesso alle tabelle per chi ha fatto l'accesso (le regole RLS sopra
-- decidono poi quali righe può vedere). Serve anche se nel creare il progetto
-- non è stata spuntata "Grant API access to new tables automatically".
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.create_household(text, text) to authenticated;
grant execute on function public.join_household(text, text) to authenticated;
