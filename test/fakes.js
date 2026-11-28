// In-memory repo that mirrors the SQL trigger + queue views, and a fake Discogs.
import { DiscogsError } from '../lib/discogs.js';

// Monotonic clock that never lags the real clock the sync engine uses.
let clock = 0;
export const tick = () => new Date((clock = Math.max(Date.now() + 1, clock + 1))).toISOString();

export function memoryRepo() {
  const rows = new Map();
  const tracks = new Map();
  const covers = new Map();
  let n = 0;
  const stamp = (prev, next) => {
    const syncedChanged = next.discogs_synced_at && next.discogs_synced_at !== prev?.discogs_synced_at;
    if (syncedChanged) next.updated_at = next.discogs_synced_at;
    else if (prev) {
      // A local edit always happens after the last sync (seconds later in real life).
      const after = prev.discogs_synced_at ? Date.parse(prev.discogs_synced_at) + 1 : 0;
      clock = Math.max(clock, after);
      next.updated_at = tick();
    } else next.updated_at = next.updated_at || tick();
    return next;
  };
  const dirty = (r) => r.discogs_synced_at && r.updated_at > r.discogs_synced_at;
  const pushable = (r) =>
    r.discogs_release_id != null &&
    r.status !== 'sold' &&
    ((r.status === 'owned' && !r.discogs_instance_id) ||
      (r.status === 'owned' && r.discogs_want) ||
      (r.status === 'wishlist' && !r.discogs_want) ||
      (r.discogs_instance_id && (!r.discogs_synced_at || dirty(r))));
  const all = () => [...rows.values()];
  return {
    rows,
    tracks,
    covers,
    async findByInstanceId(id) {
      return all().find((r) => r.discogs_instance_id === id) || null;
    },
    async findUnlinkedOwnedByRelease(id) {
      return all().find((r) => r.discogs_release_id === id && r.status === 'owned' && !r.discogs_instance_id) || null;
    },
    async findWishByRelease(id) {
      return all().find((r) => r.discogs_release_id === id && r.status === 'wishlist') || null;
    },
    async insertRecord(f) {
      const r = stamp(null, {
        id: `r${++n}`,
        genres: [],
        styles: [],
        tags: [],
        discogs_want: false,
        discogs_synced_at: null,
        hydrated_at: null,
        cover_path: null,
        ...f,
      });
      rows.set(r.id, r);
      return { ...r };
    },
    async updateRecord(id, patch) {
      const prev = rows.get(id);
      const next = stamp(prev, { ...prev, ...patch });
      rows.set(id, next);
      return { ...next };
    },
    // local edit, as the UI would do
    edit(id, patch) {
      return this.updateRecord(id, patch);
    },
    async replaceTracks(id, ts) {
      tracks.set(id, ts);
    },
    async uploadCover(id, bytes, type) {
      covers.set(id, { bytes, type });
      return `${id}.jpg`;
    },
    async hydrateQueue(limit) {
      return all().filter((r) => r.discogs_release_id != null && !r.hydrated_at).slice(0, limit);
    },
    async hydrateQueueCount() {
      return all().filter((r) => r.discogs_release_id != null && !r.hydrated_at).length;
    },
    async pushQueue(limit) {
      return all().filter(pushable).slice(0, limit);
    },
    async pushQueueCount() {
      return all().filter(pushable).length;
    },
  };
}

export const basic = (id, title, artist = 'Wire', extra = {}) => ({
  id,
  title,
  year: 1977,
  artists: [{ name: artist, join: ',' }],
  labels: [{ name: 'Harvest', catno: 'SHSP 4076' }],
  formats: [{ name: 'Vinyl', qty: '1', descriptions: ['LP', 'Album'] }],
  genres: ['Rock'],
  styles: ['Post-Punk'],
  ...extra,
});

export function fakeDiscogs({ collection = [], wants = [], releases = {}, fail = {} } = {}) {
  const calls = [];
  let nextInstance = 9000;
  const page = (items, p, per = 100) => ({
    pagination: { page: p, pages: Math.max(1, Math.ceil(items.length / per)) },
    items: items.slice((p - 1) * per, p * per),
  });
  return {
    calls,
    rate: { remaining: 60 },
    collection,
    wants,
    async collectionPage(p = 1) {
      calls.push(['collectionPage', p]);
      const { pagination, items } = page(collection, p);
      return { pagination, releases: items };
    },
    async wantsPage(p = 1) {
      calls.push(['wantsPage', p]);
      const { pagination, items } = page(wants, p);
      return { pagination, wants: items };
    },
    async collectionFields() {
      return { fields: [{ id: 1, name: 'Media Condition' }, { id: 2, name: 'Sleeve Condition' }, { id: 3, name: 'Notes' }] };
    },
    async addToCollection(releaseId, folder) {
      calls.push(['addToCollection', releaseId, folder]);
      if (fail.add?.includes(releaseId)) throw new DiscogsError(500, 'boom');
      return { instance_id: ++nextInstance };
    },
    async setInstanceField(folder, rel, inst, field, value) {
      calls.push(['setField', rel, inst, field, value]);
      return null;
    },
    async addWant(id) {
      calls.push(['addWant', id]);
      return {};
    },
    async removeWant(id) {
      calls.push(['removeWant', id]);
      if (fail.removeWant404?.includes(id)) throw new DiscogsError(404, 'not found');
      return null;
    },
    async release(id) {
      calls.push(['release', id]);
      if (fail.rate) throw new DiscogsError(429, 'slow down', 60);
      const r = releases[id];
      if (!r) throw new DiscogsError(404, 'Release not found');
      return r;
    },
    async image(url) {
      calls.push(['image', url]);
      return { bytes: new Uint8Array([1, 2, 3]), type: 'image/jpeg' };
    },
  };
}
