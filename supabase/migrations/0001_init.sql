-- CRATE schema: records (public), records_private (owner only), tracks (public).
-- Public read, owner-only write. Prices + sources never reach anon.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Owner: one row, your Supabase Auth user id. Insert it after you sign up:
--   insert into app_owner (user_id) values ('<your auth user uuid>');
-- ---------------------------------------------------------------------------
create table app_owner (
  user_id uuid primary key,
  singleton boolean not null default true unique check (singleton)
);
alter table app_owner enable row level security; -- no policies: invisible to clients

create or replace function is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_owner where user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type record_status as enum ('owned', 'wishlist', 'sold');
-- Full Discogs media grading scale, so sync is lossless.
create type media_condition as enum ('M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P');

-- ---------------------------------------------------------------------------
-- records: public catalogue data
-- ---------------------------------------------------------------------------
create table records (
  id uuid primary key default gen_random_uuid(),
  status record_status not null default 'owned',
  artist text not null,
  title text not null,
  year int check (year is null or year between 1890 and 2100),
  label text,
  catalog_no text,
  country text,
  format text,
  barcode text,
  genres text[] not null default '{}',
  styles text[] not null default '{}',
  tags text[] not null default '{}',
  cover_path text,               -- path in the "covers" storage bucket
  condition media_condition,      -- media
  sleeve_condition text,          -- Discogs sleeve grade, free text (Generic, No Cover...)
  notes text,
  wish_priority int check (wish_priority is null or wish_priority between 1 and 3),

  -- Discogs link + sync bookkeeping
  discogs_release_id bigint,
  discogs_instance_id bigint unique, -- one row per copy in your Discogs collection
  discogs_folder_id int,
  discogs_want boolean not null default false, -- currently on your Discogs wantlist
  discogs_synced_at timestamptz,  -- last time this row matched Discogs
  hydrated_at timestamptz,        -- tracklist + cover fetched

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  search tsvector generated always as (
    to_tsvector('simple', coalesce(artist, '') || ' ' || coalesce(title, '') || ' ' || coalesce(label, ''))
  ) stored
);
create index records_status_idx on records (status);
create index records_release_idx on records (discogs_release_id);
create index records_styles_idx on records using gin (styles);
create index records_genres_idx on records using gin (genres);
create index records_search_idx on records using gin (search);

-- ---------------------------------------------------------------------------
-- records_private: owner only. Money in integer cents.
-- ---------------------------------------------------------------------------
create table records_private (
  record_id uuid primary key references records (id) on delete cascade,
  acquired_from text,
  acquired_on date,
  cost_cents int check (cost_cents is null or cost_cents >= 0),
  wish_target_cents int check (wish_target_cents is null or wish_target_cents >= 0),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- tracks
-- ---------------------------------------------------------------------------
create table tracks (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references records (id) on delete cascade,
  sort int not null default 0,
  position text,
  title text not null,
  duration text,
  search tsvector generated always as (to_tsvector('simple', coalesce(title, ''))) stored
);
create index tracks_record_idx on tracks (record_id, sort);
create index tracks_search_idx on tracks using gin (search);

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
-- records: a sync write (discogs_synced_at changed) stamps updated_at = discogs_synced_at,
-- so "updated_at > discogs_synced_at" means exactly "edited here since last sync".
create or replace function records_touch() returns trigger language plpgsql as $$
begin
  if new.discogs_synced_at is not null and
     (tg_op = 'INSERT' or new.discogs_synced_at is distinct from old.discogs_synced_at) then
    new.updated_at := new.discogs_synced_at;
  elsif tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end $$;
create trigger records_touch before insert or update on records for each row execute function records_touch();
create trigger records_private_touch before update on records_private for each row execute function touch_updated_at();

-- ---------------------------------------------------------------------------
-- Sync queues (read by server functions)
-- ---------------------------------------------------------------------------
create view records_hydrate_queue with (security_invoker = true) as
  select * from records
  where discogs_release_id is not null and hydrated_at is null;

create view records_push_queue with (security_invoker = true) as
  select * from records
  where discogs_release_id is not null
    and status <> 'sold'
    and (
      (status = 'owned' and discogs_instance_id is null)            -- new here, add to Discogs collection
      or (status = 'owned' and discogs_want)                        -- bought: drop from Discogs wantlist
      or (status = 'wishlist' and not discogs_want)                 -- new want: add to Discogs wantlist
      or (discogs_instance_id is not null
          and (discogs_synced_at is null or updated_at > discogs_synced_at)) -- edited here
    );

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table records enable row level security;
alter table records_private enable row level security;
alter table tracks enable row level security;

create policy records_read on records for select using (true);
create policy records_write on records for all using (is_owner()) with check (is_owner());

create policy tracks_read on tracks for select using (true);
create policy tracks_write on tracks for all using (is_owner()) with check (is_owner());

-- No anon policy at all on records_private.
create policy records_private_owner on records_private for all using (is_owner()) with check (is_owner());

-- ---------------------------------------------------------------------------
-- Storage: public "covers" bucket, owner-only writes.
-- (Guarded so this file also runs on plain Postgres for tests.)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public) values ('covers', 'covers', true)
      on conflict (id) do nothing;
    execute $p$create policy covers_owner_write on storage.objects for insert
      with check (bucket_id = 'covers' and public.is_owner())$p$;
    execute $p$create policy covers_owner_update on storage.objects for update
      using (bucket_id = 'covers' and public.is_owner())$p$;
    execute $p$create policy covers_owner_delete on storage.objects for delete
      using (bucket_id = 'covers' and public.is_owner())$p$;
  end if;
end $$;
