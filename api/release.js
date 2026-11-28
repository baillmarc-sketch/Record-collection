import { route, requireOwner, discogsFromEnv, body, HttpError } from '../lib/http.js';
import { createRepo } from '../lib/repo.js';
import { hydrateRecord } from '../lib/sync.js';
import { fromRelease } from '../lib/normalize.js';

// POST { id, status } -> create a record from a Discogs release (tracks + cover copied).
// It lands in the push queue, so the next Push adds it to your Discogs collection/wantlist.
export default route(['POST'], async (req) => {
  const { db } = await requireOwner(req);
  const { id, status = 'owned' } = body(req);
  if (!Number(id)) throw new HttpError(400, 'Pass a Discogs release id');
  if (!['owned', 'wishlist'].includes(status)) throw new HttpError(400, 'status must be owned or wishlist');
  const discogs = discogsFromEnv();
  const repo = createRepo(db);
  const release = await discogs.release(Number(id));
  const { record } = fromRelease(release);
  const row = await repo.insertRecord({ ...record, status });
  const full = await hydrateRecord({ repo, discogs, row: { ...row, discogs_synced_at: null }, release });
  return { record: full };
});
