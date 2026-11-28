-- Supabase-style grants (RLS does the real gating)
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;

\set owner '''11111111-1111-1111-1111-111111111111'''
\set stranger '''22222222-2222-2222-2222-222222222222'''
insert into app_owner (user_id) values (:owner);

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not ok then raise exception 'FAIL: %', what; end if;
  raise notice 'ok: %', what;
end $$;

-- ---- owner writes
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
insert into records (id, artist, title, status, discogs_release_id) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Wire', 'Pink Flag', 'owned', 100);
insert into records_private (record_id, cost_cents, acquired_from) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 2500, 'Academy Records');
insert into tracks (record_id, position, title) values ('aaaaaaaa-0000-0000-0000-000000000001', 'A1', 'Reuters');
select pg_temp.check((select count(*) from records_private) = 1, 'owner reads private');
select pg_temp.check(is_owner(), 'is_owner true for owner');
select pg_temp.check((select count(*) from app_owner) = 0, 'app_owner invisible even to owner client');

-- ---- anon reads public, nothing private, no writes
reset role; set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select count(*) from records) = 1, 'anon reads records');
select pg_temp.check((select count(*) from tracks) = 1, 'anon reads tracks');
select pg_temp.check((select count(*) from records_private) = 0, 'anon sees no private rows');
do $$ begin
  insert into records (artist, title) values ('x', 'y');
  raise exception 'FAIL: anon insert allowed';
exception when insufficient_privilege then raise notice 'ok: anon insert blocked';
end $$;
update records set title = 'hacked';
select pg_temp.check((select title from records) = 'Pink Flag', 'anon update is a no-op');
delete from records;
select pg_temp.check((select count(*) from records) = 1, 'anon delete is a no-op');

-- ---- signed-in stranger: same as anon
reset role; set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
select pg_temp.check((select count(*) from records_private) = 0, 'stranger sees no private rows');
do $$ begin
  insert into records (artist, title) values ('x', 'y');
  raise exception 'FAIL: stranger insert allowed';
exception when insufficient_privilege then raise notice 'ok: stranger insert blocked';
end $$;

-- ---- service role: sync trigger + queues
reset role; set role service_role;
select pg_temp.check((select count(*) from records_push_queue) = 1, 'new owned record with release id is queued for push');
select pg_temp.check((select count(*) from records_hydrate_queue) = 1, 'and queued for hydrate');

update records set discogs_instance_id = 9001, discogs_synced_at = '2026-01-01T00:00:00Z', hydrated_at = now()
  where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select updated_at = discogs_synced_at from records), 'sync write stamps updated_at = synced_at');
select pg_temp.check((select count(*) from records_push_queue) = 0, 'clean after sync');
select pg_temp.check((select count(*) from records_hydrate_queue) = 0, 'hydrated');

update records set condition = 'VG+';
select pg_temp.check((select updated_at > discogs_synced_at from records), 'local edit marks dirty');
select pg_temp.check((select count(*) from records_push_queue) = 1, 'dirty record queued');

update records set status = 'sold';
select pg_temp.check((select count(*) from records_push_queue) = 0, 'sold never pushed');

insert into records (artist, title, status, discogs_release_id) values ('Can', 'Tago Mago', 'wishlist', 200);
select pg_temp.check((select count(*) from records_push_queue where status = 'wishlist') = 1, 'new want queued');

-- constraints
do $$ begin
  insert into records_private (record_id, cost_cents) values ('aaaaaaaa-0000-0000-0000-000000000001', -1)
    on conflict (record_id) do update set cost_cents = -1;
  raise exception 'FAIL: negative cost allowed';
exception when check_violation then raise notice 'ok: negative cost rejected';
end $$;
delete from records where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select count(*) from records_private) = 0 and (select count(*) from tracks) = 0, 'delete cascades');
