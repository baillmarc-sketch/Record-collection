// Shared helpers for Vercel functions: owner auth, JSON responses, error mapping.
import { adminClient } from './repo.js';
import { createDiscogs, DiscogsError } from './discogs.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Every API route that touches Discogs or writes data requires the owner's session.
export async function requireOwner(req, db) {
  const header = req.headers?.authorization || '';
  const jwt = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!jwt) throw new HttpError(401, 'Sign in first');
  db = db || adminClient();
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data?.user) throw new HttpError(401, 'Session expired, sign in again');
  const { data: owner, error: oerr } = await db
    .from('app_owner')
    .select('user_id')
    .eq('user_id', data.user.id)
    .maybeSingle();
  if (oerr) throw new HttpError(500, oerr.message);
  if (!owner) throw new HttpError(403, 'Not the owner');
  return { user: data.user, db };
}

export function discogsFromEnv() {
  return createDiscogs({ token: process.env.DISCOGS_TOKEN, username: process.env.DISCOGS_USERNAME });
}

export function route(methods, fn) {
  return async (req, res) => {
    try {
      if (!methods.includes(req.method)) throw new HttpError(405, 'Method not allowed');
      const out = await fn(req, res);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(out ?? { ok: true });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : e instanceof DiscogsError ? (e.status === 401 ? 502 : e.status) : 500;
      const body = { error: e.message };
      if (e instanceof DiscogsError && e.status === 401) body.error = 'Discogs rejected the token. Check DISCOGS_TOKEN.';
      if (e.retryAfter) body.retryAfter = e.retryAfter;
      res.status(status >= 400 && status < 600 ? status : 500).json(body);
    }
  };
}

export const body = (req) => (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {});
