-- Foto per spesa, riparazioni e messaggi di "Insieme".
-- Da eseguire una volta, dopo schema.sql. Si può rieseguire senza problemi.

-- Colonna con i nomi dei file delle foto.
alter table public.shopping_items add column if not exists photos jsonb not null default '[]'::jsonb;
alter table public.repairs add column if not exists photos jsonb not null default '[]'::jsonb;
alter table public.board_notes add column if not exists photos jsonb not null default '[]'::jsonb;

-- Spazio privato per le foto (massimo 5 MB a foto, solo immagini).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('foto', 'foto', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false;

-- Ogni foto sta nella cartella della sua casa: "<id della casa>/<nome>.jpg".
-- Vero se la cartella è di una casa di cui l'utente fa parte.
create or replace function public.photo_allowed(object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when split_part(object_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.is_member(split_part(object_name, '/', 1)::uuid)
    else false
  end;
$$;

revoke all on function public.photo_allowed(text) from public, anon;
grant execute on function public.photo_allowed(text) to authenticated;

drop policy if exists "foto: vedere quelle di casa" on storage.objects;
create policy "foto: vedere quelle di casa" on storage.objects
  for select to authenticated
  using (bucket_id = 'foto' and public.photo_allowed(name));

drop policy if exists "foto: caricare in casa" on storage.objects;
create policy "foto: caricare in casa" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'foto' and public.photo_allowed(name));

drop policy if exists "foto: sostituire in casa" on storage.objects;
create policy "foto: sostituire in casa" on storage.objects
  for update to authenticated
  using (bucket_id = 'foto' and public.photo_allowed(name))
  with check (bucket_id = 'foto' and public.photo_allowed(name));

drop policy if exists "foto: togliere in casa" on storage.objects;
create policy "foto: togliere in casa" on storage.objects
  for delete to authenticated
  using (bucket_id = 'foto' and public.photo_allowed(name));

-- Aggiorna subito l'elenco delle colonne usato dall'API.
notify pgrst, 'reload schema';
