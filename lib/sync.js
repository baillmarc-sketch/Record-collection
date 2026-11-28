// Two-way Discogs sync. Pure logic over an injected repo + discogs client.
//
// Rules:
// - Pull (Discogs -> CRATE): adds new copies + wants, refreshes metadata.
//   A record you edited here since the last sync keeps your edits; Push sends them.
// - Push (CRATE -> Discogs): adds new owned records to your collection, new wants to
//   your wantlist, removes bought items from the wantlist, sends condition/notes edits.
// - Nothing is ever deleted on either side.

import { fromBasicInfo, fromInstanceNotes, fromRelease, DEFAULT_FIELDS, CONDITION_TO_DISCOGS } from './normalize.js';
import { DiscogsError } from './discogs.js';

// Sync stamp: strictly after this row's previous stamp, so the DB trigger always
// sees it as a new sync write (never mistaken for a local edit).
let lastStamp = 0;
const nowIso = (row) => {
  const prev = row?.discogs_synced_at ? Date.parse(row.discogs_synced_at) : 0;
  lastStamp = Math.max(Date.now(), lastStamp + 1, prev + 1);
  return new Date(lastStamp).toISOString();
};

export const isDirty = (r) =>
  !!r.discogs_synced_at && new Date(r.updated_at).getTime() > new Date(r.discogs_synced_at).getTime();

async function fieldMaps(discogs) {
  try {
    const { fields } = await discogs.collectionFields();
    const byId = {};
    const byName = {};
    for (const f of fields || []) {
      byId[f.id] = f.name;
      byName[f.name] = f.id;
    }
    return { byId, byName };
  } catch {
    return {
      byId: DEFAULT_FIELDS,
      byName: Object.fromEntries(Object.entries(DEFAULT_FIELDS).map(([k, v]) => [v, Number(k)])),
    };
  }
}

// --------------------------------------------------------------------------
// Pull: one page per call. Client loops page = 1..pages.
// --------------------------------------------------------------------------
export async function pullCollectionPage({ repo, discogs, page = 1, fields }) {
  const data = await discogs.collectionPage(page);
  const names = fields || (await fieldMaps(discogs)).byId;
  const stats = { added: 0, updated: 0, kept: 0 };

  for (const item of data.releases || []) {
    const base = fromBasicInfo(item.basic_information);
    const inst = fromInstanceNotes(item.notes, names);
    const link = {
      discogs_instance_id: item.instance_id,
      discogs_folder_id: item.folder_id,
      discogs_release_id: item.id,
    };
    const existing =
      (await repo.findByInstanceId(item.instance_id)) ||
      (await repo.findUnlinkedOwnedByRelease(item.id)) ||
      (await repo.findWishByRelease(item.id));

    if (!existing) {
      await repo.insertRecord({ ...base, ...inst, ...link, status: 'owned', discogs_synced_at: nowIso() });
      stats.added++;
    } else if (isDirty(existing)) {
      // Edited here since last sync: link ids only, keep local edits for Push.
      const status = existing.status === 'wishlist' ? { status: 'owned' } : {};
      await repo.updateRecord(existing.id, { ...link, ...status });
      stats.kept++;
    } else {
      const status = existing.status === 'wishlist' ? 'owned' : existing.status;
      await repo.updateRecord(existing.id, { ...base, ...inst, ...link, status, discogs_synced_at: nowIso(existing) });
      stats.updated++;
    }
  }
  return { ...stats, page: data.pagination?.page ?? page, pages: data.pagination?.pages ?? 1 };
}

export async function pullWantsPage({ repo, discogs, page = 1 }) {
  const data = await discogs.wantsPage(page);
  const stats = { added: 0, updated: 0, kept: 0 };

  for (const w of data.wants || []) {
    const base = fromBasicInfo(w.basic_information);
    const existing = await repo.findWishByRelease(w.id);
    if (!existing) {
      await repo.insertRecord({
        ...base,
        status: 'wishlist',
        discogs_want: true,
        notes: w.notes || null,
        discogs_synced_at: nowIso(),
      });
      stats.added++;
    } else if (isDirty(existing)) {
      await repo.updateRecord(existing.id, { discogs_want: true });
      stats.kept++;
    } else {
      await repo.updateRecord(existing.id, { ...base, discogs_want: true, discogs_synced_at: nowIso(existing) });
      stats.updated++;
    }
  }
  return { ...stats, page: data.pagination?.page ?? page, pages: data.pagination?.pages ?? 1 };
}

// --------------------------------------------------------------------------
// Hydrate: full release (tracklist, country, barcode) + cover copy. Batched.
// --------------------------------------------------------------------------
export async function hydrateBatch({ repo, discogs, limit = 8 }) {
  const rows = await repo.hydrateQueue(limit);
  const errors = [];
  let done = 0;
  for (const row of rows) {
    try {
      await hydrateRecord({ repo, discogs, row });
      done++;
    } catch (e) {
      if (e instanceof DiscogsError && e.status === 429) {
        return { done, remaining: await repo.hydrateQueueCount(), errors, retryAfter: e.retryAfter };
      }
      errors.push({ id: row.id, title: row.title, error: e.message });
      // Mark as hydrated so one bad release can't block the queue forever.
      await repo.updateRecord(row.id, { hydrated_at: nowIso(), ...(isDirty(row) ? {} : { discogs_synced_at: nowIso(row) }) });
    }
  }
  return { done, remaining: await repo.hydrateQueueCount(), errors };
}

export async function hydrateRecord({ repo, discogs, row, release }) {
  const r = release || (await discogs.release(row.discogs_release_id));
  const { record, tracks, coverUrl } = fromRelease(r);
  const patch = { hydrated_at: nowIso() };
  // Fill gaps only; never overwrite what's already here.
  for (const k of ['country', 'barcode', 'label', 'catalog_no', 'format', 'year']) {
    if (row[k] == null && record[k] != null) patch[k] = record[k];
  }
  if (!row.genres?.length && record.genres.length) patch.genres = record.genres;
  if (!row.styles?.length && record.styles.length) patch.styles = record.styles;

  if (tracks.length) await repo.replaceTracks(row.id, tracks);
  if (coverUrl && !row.cover_path) {
    const img = await discogs.image(coverUrl);
    patch.cover_path = await repo.uploadCover(row.id, img.bytes, img.type);
  }
  // Bookkeeping only: don't make a clean record look locally edited.
  if (!isDirty(row)) patch.discogs_synced_at = nowIso(row);
  return repo.updateRecord(row.id, patch);
}

// --------------------------------------------------------------------------
// Push: batched.
// --------------------------------------------------------------------------
export async function pushBatch({ repo, discogs, limit = 10 }) {
  const rows = await repo.pushQueue(limit);
  const { byName } = rows.length ? await fieldMaps(discogs) : { byName: {} };
  const errors = [];
  const actions = { added: 0, wanted: 0, unwanted: 0, fields: 0 };
  for (const row of rows) {
    try {
      const did = await pushRecord({ repo, discogs, row, fieldIds: byName });
      for (const k of Object.keys(actions)) actions[k] += did[k] || 0;
    } catch (e) {
      if (e instanceof DiscogsError && e.status === 429) {
        return { ...actions, remaining: await repo.pushQueueCount(), errors, retryAfter: e.retryAfter };
      }
      errors.push({ id: row.id, title: row.title, error: e.message });
    }
  }
  const remaining = await repo.pushQueueCount();
  // If every row in the batch failed, stop the client loop instead of spinning.
  return { ...actions, remaining, errors, stalled: rows.length > 0 && errors.length === rows.length };
}

export async function pushRecord({ repo, discogs, row, fieldIds }) {
  const did = {};
  const patch = {};
  let instanceId = row.discogs_instance_id;
  let folderId = row.discogs_folder_id || 1;
  let sendFields = isDirty(row) || row.discogs_synced_at == null;

  if (row.status === 'owned' && !instanceId) {
    const res = await discogs.addToCollection(row.discogs_release_id, 1);
    instanceId = res.instance_id;
    folderId = 1;
    Object.assign(patch, { discogs_instance_id: instanceId, discogs_folder_id: 1 });
    did.added = 1;
    sendFields = true;
  }
  if (row.status === 'owned' && row.discogs_want) {
    try {
      await discogs.removeWant(row.discogs_release_id);
    } catch (e) {
      if (!(e instanceof DiscogsError && e.status === 404)) throw e;
    }
    patch.discogs_want = false;
    did.unwanted = 1;
  }
  if (row.status === 'wishlist' && !row.discogs_want) {
    await discogs.addWant(row.discogs_release_id, row.notes || undefined);
    patch.discogs_want = true;
    did.wanted = 1;
  }
  if (row.status === 'owned' && instanceId && sendFields) {
    const sets = [
      ['Media Condition', row.condition ? CONDITION_TO_DISCOGS[row.condition] : null],
      ['Sleeve Condition', row.sleeve_condition],
      ['Notes', row.notes],
    ];
    for (const [name, value] of sets) {
      const fid = fieldIds[name];
      if (!fid || value == null || value === '') continue;
      await discogs.setInstanceField(folderId, row.discogs_release_id, instanceId, fid, value);
      did.fields = (did.fields || 0) + 1;
    }
  }
  patch.discogs_synced_at = nowIso(row);
  await repo.updateRecord(row.id, patch);
  return did;
}
