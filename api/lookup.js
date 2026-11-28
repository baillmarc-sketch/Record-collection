import { route, requireOwner, discogsFromEnv, HttpError } from '../lib/http.js';
import { fromSearchResult } from '../lib/normalize.js';

// GET ?barcode= or ?q= -> top 8 Discogs matches, plus which ones you already have.
export default route(['GET'], async (req) => {
  const { db } = await requireOwner(req);
  const { barcode, q } = req.query || {};
  if (!barcode && !q) throw new HttpError(400, 'Pass barcode or q');
  const data = await discogsFromEnv().search({ barcode: barcode?.replace(/\D/g, ''), q });
  const matches = (data.results || []).slice(0, 8).map(fromSearchResult);
  const ids = matches.map((m) => m.id);
  const { data: have } = ids.length
    ? await db.from('records').select('id, status, discogs_release_id').in('discogs_release_id', ids)
    : { data: [] };
  return { matches: matches.map((m) => ({ ...m, have: (have || []).filter((h) => h.discogs_release_id === m.id) })) };
});
