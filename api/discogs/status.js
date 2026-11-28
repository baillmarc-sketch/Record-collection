import { route, requireOwner, discogsFromEnv } from '../../lib/http.js';
import { createRepo } from '../../lib/repo.js';

// GET: is Discogs connected, and how much is waiting to sync.
export default route(['GET'], async (req) => {
  const { db } = await requireOwner(req);
  const repo = createRepo(db);
  const out = {
    tokenSet: !!process.env.DISCOGS_TOKEN,
    username: process.env.DISCOGS_USERNAME || null,
    hydrateQueue: await repo.hydrateQueueCount(),
    pushQueue: await repo.pushQueueCount(),
  };
  if (out.tokenSet) {
    try {
      const me = await discogsFromEnv().identity();
      out.connectedAs = me.username;
      out.usernameMatches = !out.username || me.username.toLowerCase() === out.username.toLowerCase();
    } catch (e) {
      out.connectError = e.message;
    }
  }
  return out;
});
