import { route, requireOwner, discogsFromEnv } from '../../lib/http.js';
import { createRepo } from '../../lib/repo.js';
import { pushBatch } from '../../lib/sync.js';

// POST: send up to 10 pending changes to Discogs.
export default route(['POST'], async (req) => {
  const { db } = await requireOwner(req);
  const discogs = discogsFromEnv();
  const out = await pushBatch({ repo: createRepo(db), discogs, limit: 10 });
  return { ...out, rateRemaining: discogs.rate.remaining };
});
