// Minimal Discogs API client. Personal access token auth, server-side only.
// Docs: https://www.discogs.com/developers

const BASE = 'https://api.discogs.com';
export const USER_AGENT = 'CRATE/1.0 +https://github.com/baillmarc-sketch/Record-collection';

export class DiscogsError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export function createDiscogs({ token, username, fetchImpl = fetch }) {
  if (!token) throw new Error('DISCOGS_TOKEN is not set');
  const rate = { limit: 60, remaining: 60 };

  async function call(method, path, { query, body } = {}) {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(query || {})) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    const res = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Discogs token=${token}`,
        'User-Agent': USER_AGENT,
        Accept: 'application/vnd.discogs.v2.discogs+json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const lim = res.headers.get('x-discogs-ratelimit');
    const rem = res.headers.get('x-discogs-ratelimit-remaining');
    if (lim) rate.limit = Number(lim);
    if (rem) rate.remaining = Number(rem);

    if (res.status === 204) return null;
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const retry = res.status === 429 ? 60 : undefined;
      throw new DiscogsError(res.status, data?.message || `Discogs ${res.status}`, retry);
    }
    return data;
  }

  const needUser = () => {
    if (!username) throw new Error('DISCOGS_USERNAME is not set');
    return encodeURIComponent(username);
  };

  return {
    rate,
    username,
    identity: () => call('GET', '/oauth/identity'),

    // Collection (folder 0 = All)
    collectionPage: (page = 1, perPage = 100) =>
      call('GET', `/users/${needUser()}/collection/folders/0/releases`, {
        query: { page, per_page: perPage, sort: 'added', sort_order: 'asc' },
      }),
    collectionFields: () => call('GET', `/users/${needUser()}/collection/fields`),
    addToCollection: (releaseId, folderId = 1) =>
      call('POST', `/users/${needUser()}/collection/folders/${folderId}/releases/${releaseId}`),
    setInstanceField: (folderId, releaseId, instanceId, fieldId, value) =>
      call(
        'POST',
        `/users/${needUser()}/collection/folders/${folderId}/releases/${releaseId}/instances/${instanceId}/fields/${fieldId}`,
        { body: { value } }
      ),

    // Wantlist
    wantsPage: (page = 1, perPage = 100) =>
      call('GET', `/users/${needUser()}/wants`, { query: { page, per_page: perPage } }),
    addWant: (releaseId, notes) =>
      call('PUT', `/users/${needUser()}/wants/${releaseId}`, { body: notes ? { notes } : undefined }),
    removeWant: (releaseId) => call('DELETE', `/users/${needUser()}/wants/${releaseId}`),

    // Database
    release: (id) => call('GET', `/releases/${id}`),
    search: ({ barcode, q }) =>
      call('GET', '/database/search', { query: { type: 'release', barcode, q, per_page: 8 } }),

    // Image download (i.discogs.com), returned as bytes + content type.
    async image(url) {
      const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) throw new DiscogsError(res.status, `Image ${res.status}`);
      const type = res.headers.get('content-type') || 'image/jpeg';
      return { bytes: new Uint8Array(await res.arrayBuffer()), type };
    },
  };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 200) };
  }
}
