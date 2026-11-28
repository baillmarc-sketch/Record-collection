// Supabase-backed repo used by the sync engine. Server-side, service role.
import { createClient } from '@supabase/supabase-js';

export function adminClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set');
  return createClient(url, key, { auth: { persistSession: false } });
}

const must = ({ data, error }) => {
  if (error) throw new Error(error.message);
  return data;
};

export function createRepo(db = adminClient()) {
  return {
    async findByInstanceId(instanceId) {
      return must(await db.from('records').select('*').eq('discogs_instance_id', instanceId).maybeSingle());
    },
    async findUnlinkedOwnedByRelease(releaseId) {
      const rows = must(
        await db
          .from('records')
          .select('*')
          .eq('discogs_release_id', releaseId)
          .eq('status', 'owned')
          .is('discogs_instance_id', null)
          .order('created_at')
          .limit(1)
      );
      return rows[0] || null;
    },
    async findWishByRelease(releaseId) {
      const rows = must(
        await db
          .from('records')
          .select('*')
          .eq('discogs_release_id', releaseId)
          .eq('status', 'wishlist')
          .order('created_at')
          .limit(1)
      );
      return rows[0] || null;
    },
    async insertRecord(fields) {
      return must(await db.from('records').insert(fields).select().single());
    },
    async updateRecord(id, patch) {
      return must(await db.from('records').update(patch).eq('id', id).select().single());
    },
    async replaceTracks(recordId, tracks) {
      must(await db.from('tracks').delete().eq('record_id', recordId));
      if (tracks.length) must(await db.from('tracks').insert(tracks.map((t) => ({ ...t, record_id: recordId }))));
    },
    async uploadCover(recordId, bytes, type) {
      const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
      const path = `${recordId}.${ext}`;
      must(await db.storage.from('covers').upload(path, bytes, { contentType: type, upsert: true }));
      return path;
    },
    async hydrateQueue(limit) {
      return must(await db.from('records_hydrate_queue').select('*').order('created_at').limit(limit));
    },
    async hydrateQueueCount() {
      const { count, error } = await db.from('records_hydrate_queue').select('id', { count: 'exact', head: true });
      if (error) throw new Error(error.message);
      return count || 0;
    },
    async pushQueue(limit) {
      return must(await db.from('records_push_queue').select('*').order('created_at').limit(limit));
    },
    async pushQueueCount() {
      const { count, error } = await db.from('records_push_queue').select('id', { count: 'exact', head: true });
      if (error) throw new Error(error.message);
      return count || 0;
    },
  };
}
