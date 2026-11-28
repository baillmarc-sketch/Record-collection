import { route, requireOwner, discogsFromEnv, body, HttpError } from '../../lib/http.js';
import { createRepo } from '../../lib/repo.js';
import { pullCollectionPage, pullWantsPage } from '../../lib/sync.js';

// POST { source: "collection" | "wants", page }. One Discogs page (100 items) per call.
export default route(['POST'], async (req) => {
  const { db } = await requireOwner(req);
  const { source = 'collection', page = 1 } = body(req);
  const args = { repo: createRepo(db), discogs: discogsFromEnv(), page: Number(page) || 1 };
  if (source === 'collection') return pullCollectionPage(args);
  if (source === 'wants') return pullWantsPage(args);
  throw new HttpError(400, 'source must be collection or wants');
});
