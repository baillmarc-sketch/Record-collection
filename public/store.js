// Data layer. Supabase when configured, read-only demo data otherwise.
import { DEMO_RECORDS, DEMO_TRACKS } from './demo-data.js';

const PUBLIC_COLS =
  'id,status,artist,title,year,label,catalog_no,country,format,barcode,genres,styles,tags,cover_path,condition,sleeve_condition,notes,wish_priority,discogs_release_id,discogs_instance_id,discogs_want,discogs_synced_at,updated_at,created_at';

export async function createStore() {
  let cfg = { demo: true };
  try {
    const res = await fetch('/api/config');
    if (res.ok && (res.headers.get('content-type') || '').includes('json')) cfg = await res.json();
  } catch {
    /* static preview: demo mode */
  }
  return cfg.demo ? demoStore() : supabaseStore(cfg);
}

async function supabaseStore(cfg) {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
  const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  let session = (await sb.auth.getSession()).data.session;
  const listeners = new Set();
  sb.auth.onAuthStateChange((_e, s) => {
    session = s;
    listeners.forEach((fn) => fn());
  });
  const must = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data;
  };

  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(path, {
      method,
      headers: {
        Authorization: `Bearer ${session?.access_token || ''}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.retryAfter = data.retryAfter;
      throw err;
    }
    return data;
  }

  return {
    demo: false,
    discogsUser: cfg.discogsUser,
    isOwner: () => !!session,
    onAuth: (fn) => listeners.add(fn),
    signIn: async (email, password) => must(await sb.auth.signInWithPassword({ email, password })),
    signOut: () => sb.auth.signOut(),
    coverUrl: (r) =>
      r.cover_path
        ? `${cfg.supabaseUrl}/storage/v1/object/public/covers/${r.cover_path}?v=${encodeURIComponent(r.updated_at || '')}`
        : null,

    async listRecords() {
      const rows = [];
      for (let from = 0; ; from += 1000) {
        const page = must(await sb.from('records').select(PUBLIC_COLS).order('artist').range(from, from + 999));
        rows.push(...page);
        if (page.length < 1000) break;
      }
      return rows;
    },
    async getRecord(id) {
      const record = must(await sb.from('records').select(PUBLIC_COLS).eq('id', id).maybeSingle());
      if (!record) return null;
      const tracks = must(await sb.from('tracks').select('position,title,duration').eq('record_id', id).order('sort'));
      let priv = null;
      if (session) priv = must(await sb.from('records_private').select('*').eq('record_id', id).maybeSingle());
      return { record, tracks, priv };
    },
    async searchTracks(q) {
      const rows = must(await sb.from('tracks').select('record_id,title').ilike('title', `%${q}%`).limit(200));
      return rows;
    },
    async saveRecord(id, fields, priv) {
      const record = id
        ? must(await sb.from('records').update(fields).eq('id', id).select(PUBLIC_COLS).single())
        : must(await sb.from('records').insert(fields).select(PUBLIC_COLS).single());
      if (priv) must(await sb.from('records_private').upsert({ record_id: record.id, ...priv }));
      return record;
    },
    async deleteRecord(id) {
      must(await sb.from('records').delete().eq('id', id));
    },
    async uploadCover(id, file) {
      const ext = (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      const path = `${id}.${ext}`;
      must(await sb.storage.from('covers').upload(path, file, { upsert: true, contentType: file.type }));
      return path;
    },
    async exportRows() {
      const records = await this.listRecords();
      const priv = must(await sb.from('records_private').select('*'));
      const byId = Object.fromEntries(priv.map((p) => [p.record_id, p]));
      return records.map((r) => ({ ...r, ...(byId[r.id] || {}) }));
    },
    api,
  };
}

function demoStore() {
  const readOnly = async () => {
    throw new Error('Demo mode: connect Supabase to edit (see README)');
  };
  return {
    demo: true,
    discogsUser: null,
    isOwner: () => false,
    onAuth: () => {},
    signIn: readOnly,
    signOut: async () => {},
    coverUrl: () => null,
    listRecords: async () => DEMO_RECORDS,
    getRecord: async (id) => {
      const record = DEMO_RECORDS.find((r) => r.id === id);
      return record ? { record, tracks: DEMO_TRACKS[id] || [], priv: null } : null;
    },
    searchTracks: async (q) =>
      Object.entries(DEMO_TRACKS).flatMap(([record_id, ts]) =>
        ts.filter((t) => t.title.toLowerCase().includes(q.toLowerCase())).map((t) => ({ record_id, title: t.title }))
      ),
    saveRecord: readOnly,
    deleteRecord: readOnly,
    uploadCover: readOnly,
    exportRows: async () => DEMO_RECORDS,
    api: readOnly,
  };
}
