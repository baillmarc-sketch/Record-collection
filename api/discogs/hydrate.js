import { route, requireOwner, discogsFromEnv } from '../../lib/http.js';
import { createRepo } from '../../lib/repo.js';
import { hydrateBatch } from '../../lib/sync.js';

// POST: fetch tracklists + copy covers for up to 8 records.
export default route(['POST'], async (req) => {
  const { db } = await requireOwner(req);
  const discogs = discogsFromEnv();
  const out = await hydrateBatch({ repo: createRepo(db), discogs, limit: 8 });
  return { ...out, rateRemaining: discogs.rate.remaining };
});
