import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDiscogs, DiscogsError } from '../lib/discogs.js';

function mockFetch(responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init });
    const r = responses.shift();
    return new Response(r.body == null ? null : JSON.stringify(r.body), {
      status: r.status || 200,
      headers: { 'x-discogs-ratelimit': '60', 'x-discogs-ratelimit-remaining': String(r.remaining ?? 59) },
    });
  };
  fn.calls = calls;
  return fn;
}

test('sends token + user agent, tracks rate limit', async () => {
  const f = mockFetch([{ body: { pagination: { page: 1, pages: 1 }, releases: [] }, remaining: 42 }]);
  const d = createDiscogs({ token: 'T', username: 'marc b', fetchImpl: f });
  await d.collectionPage(1);
  const { url, init } = f.calls[0];
  assert.match(url, /\/users\/marc%20b\/collection\/folders\/0\/releases\?page=1&per_page=100/);
  assert.equal(init.headers.Authorization, 'Discogs token=T');
  assert.match(init.headers['User-Agent'], /^CRATE\//);
  assert.equal(d.rate.remaining, 42);
});

test('429 -> DiscogsError with retryAfter; 204 -> null', async () => {
  const f = mockFetch([{ status: 429, body: { message: 'slow' } }, { status: 204 }]);
  const d = createDiscogs({ token: 'T', username: 'u', fetchImpl: f });
  await assert.rejects(d.release(1), (e) => e instanceof DiscogsError && e.status === 429 && e.retryAfter === 60);
  assert.equal(await d.removeWant(1), null);
});

test('field update posts JSON value', async () => {
  const f = mockFetch([{ status: 204 }]);
  const d = createDiscogs({ token: 'T', username: 'u', fetchImpl: f });
  await d.setInstanceField(1, 2, 3, 4, 'Mint (M)');
  assert.match(f.calls[0].url, /folders\/1\/releases\/2\/instances\/3\/fields\/4$/);
  assert.equal(f.calls[0].init.method, 'POST');
  assert.equal(f.calls[0].init.body, JSON.stringify({ value: 'Mint (M)' }));
});

test('requires token and username', () => {
  assert.throws(() => createDiscogs({}), /DISCOGS_TOKEN/);
  const d = createDiscogs({ token: 'T' });
  assert.throws(() => d.wantsPage(), /DISCOGS_USERNAME/);
});
