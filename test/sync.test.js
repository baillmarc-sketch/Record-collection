import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryRepo, fakeDiscogs, basic } from './fakes.js';
import { pullCollectionPage, pullWantsPage, hydrateBatch, pushBatch, isDirty } from '../lib/sync.js';

const item = (instance, rel, title, notes = []) => ({
  id: rel,
  instance_id: instance,
  folder_id: 1,
  basic_information: basic(rel, title),
  notes,
});

test('pull collection: inserts, then updates idempotently', async () => {
  const repo = memoryRepo();
  const discogs = fakeDiscogs({ collection: [item(1, 100, 'Pink Flag', [{ field_id: 1, value: 'Near Mint (NM or M-)' }])] });
  let r = await pullCollectionPage({ repo, discogs });
  assert.deepEqual([r.added, r.updated, r.pages], [1, 0, 1]);
  const row = [...repo.rows.values()][0];
  assert.equal(row.status, 'owned');
  assert.equal(row.condition, 'NM');
  assert.equal(row.discogs_instance_id, 1);
  assert.equal(isDirty(row), false, 'fresh pull is clean');

  r = await pullCollectionPage({ repo, discogs });
  assert.deepEqual([r.added, r.updated], [0, 1]);
  assert.equal(repo.rows.size, 1);
  assert.equal(await repo.pushQueueCount(), 0, 'nothing to push after pull');
});

test('pull keeps local edits and they get pushed', async () => {
  const repo = memoryRepo();
  const discogs = fakeDiscogs({ collection: [item(1, 100, 'Pink Flag', [{ field_id: 1, value: 'Good (G)' }])] });
  await pullCollectionPage({ repo, discogs });
  const id = [...repo.rows.keys()][0];
  await repo.edit(id, { condition: 'VG+', notes: 'Cleaned it' });

  const r = await pullCollectionPage({ repo, discogs });
  assert.equal(r.kept, 1);
  assert.equal(repo.rows.get(id).condition, 'VG+', 'local edit survives pull');

  const p = await pushBatch({ repo, discogs });
  assert.equal(p.fields, 2);
  assert.deepEqual(
    discogs.calls.filter((c) => c[0] === 'setField'),
    [
      ['setField', 100, 1, 1, 'Very Good Plus (VG+)'],
      ['setField', 100, 1, 3, 'Cleaned it'],
    ]
  );
  assert.equal(p.remaining, 0);
  assert.equal(isDirty(repo.rows.get(id)), false);
});

test('pull links a manually added record instead of duplicating', async () => {
  const repo = memoryRepo();
  const manual = await repo.insertRecord({ artist: 'Wire', title: 'Pink Flag', status: 'owned', discogs_release_id: 100 });
  const discogs = fakeDiscogs({ collection: [item(77, 100, 'Pink Flag')] });
  const r = await pullCollectionPage({ repo, discogs });
  assert.equal(r.added, 0);
  assert.equal(repo.rows.size, 1);
  assert.equal(repo.rows.get(manual.id).discogs_instance_id, 77);
});

test('two copies of the same release stay two records', async () => {
  const repo = memoryRepo();
  const discogs = fakeDiscogs({ collection: [item(1, 100, 'Pink Flag'), item(2, 100, 'Pink Flag')] });
  await pullCollectionPage({ repo, discogs });
  assert.equal(repo.rows.size, 2);
});

test('paging reports pages and fetches requested page', async () => {
  const repo = memoryRepo();
  const collection = Array.from({ length: 150 }, (_, i) => item(i + 1, 1000 + i, `R${i}`));
  const discogs = fakeDiscogs({ collection });
  const a = await pullCollectionPage({ repo, discogs, page: 1 });
  const b = await pullCollectionPage({ repo, discogs, page: 2 });
  assert.deepEqual([a.pages, a.added, b.added], [2, 100, 50]);
  assert.equal(repo.rows.size, 150);
});

test('wantlist pull, then bought on Discogs converts wish -> owned', async () => {
  const repo = memoryRepo();
  const discogs = fakeDiscogs({ wants: [{ id: 200, notes: 'any pressing', basic_information: basic(200, 'Tago Mago', 'Can') }] });
  await pullWantsPage({ repo, discogs });
  const wish = [...repo.rows.values()][0];
  assert.equal(wish.status, 'wishlist');
  assert.equal(wish.discogs_want, true);
  assert.equal(wish.notes, 'any pressing');

  discogs.collection.push(item(5, 200, 'Tago Mago'));
  await pullCollectionPage({ repo, discogs });
  assert.equal(repo.rows.size, 1);
  const owned = repo.rows.get(wish.id);
  assert.equal(owned.status, 'owned');
  assert.equal(owned.discogs_instance_id, 5);
});

test('push: new owned -> collection, new wish -> wantlist, bought -> off wantlist', async () => {
  const repo = memoryRepo();
  const discogs = fakeDiscogs();
  const a = await repo.insertRecord({ artist: 'X', title: 'Owned', status: 'owned', discogs_release_id: 1, condition: 'NM' });
  const b = await repo.insertRecord({ artist: 'Y', title: 'Wanted', status: 'wishlist', discogs_release_id: 2 });
  const c = await repo.insertRecord({ artist: 'Z', title: 'Bought', status: 'wishlist', discogs_release_id: 3, discogs_want: true, discogs_synced_at: '2025-01-01T00:00:00Z' });
  const d = await repo.insertRecord({ artist: 'Q', title: 'Unlinked', status: 'owned' });
  await repo.edit(c.id, { status: 'owned' }); // "Bought it"

  const r = await pushBatch({ repo, discogs });
  assert.deepEqual([r.added, r.wanted, r.unwanted], [2, 1, 1]);
  assert.equal(r.remaining, 0);
  assert.ok(repo.rows.get(a.id).discogs_instance_id);
  assert.equal(repo.rows.get(b.id).discogs_want, true);
  assert.equal(repo.rows.get(c.id).discogs_want, false);
  assert.ok(repo.rows.get(c.id).discogs_instance_id);
  assert.equal(repo.rows.get(d.id).discogs_instance_id, undefined, 'unlinked records are left alone');
  assert.ok(discogs.calls.some((c) => c[0] === 'setField' && c[4] === 'Near Mint (NM or M-)'));

  const again = await pushBatch({ repo, discogs });
  assert.deepEqual([again.added, again.wanted, again.unwanted, again.fields], [0, 0, 0, 0], 'push is idempotent');
});

test('push tolerates want already gone (404) and reports other errors', async () => {
  const repo = memoryRepo();
  const discogs = fakeDiscogs({ fail: { removeWant404: [3], add: [9] } });
  await repo.insertRecord({ artist: 'Z', title: 'Bought', status: 'owned', discogs_release_id: 3, discogs_want: true });
  await repo.insertRecord({ artist: 'E', title: 'Broken', status: 'owned', discogs_release_id: 9 });
  const r = await pushBatch({ repo, discogs });
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].title, 'Broken');
  assert.equal(r.remaining, 1);
  const r2 = await pushBatch({ repo, discogs });
  assert.equal(r2.stalled, true, 'client stops when only failures remain');
});

test('sold records are never pushed', async () => {
  const repo = memoryRepo();
  await repo.insertRecord({ artist: 'S', title: 'Sold', status: 'sold', discogs_release_id: 4, discogs_instance_id: 4, discogs_synced_at: null });
  assert.equal(await repo.pushQueueCount(), 0);
});

test('hydrate: tracks, cover copied, fills gaps only, stays clean', async () => {
  const repo = memoryRepo();
  const discogs = fakeDiscogs({
    collection: [item(1, 100, 'Pink Flag')],
    releases: {
      100: {
        id: 100,
        title: 'Pink Flag (remaster title)',
        country: 'UK',
        artists: [{ name: 'Wire' }],
        identifiers: [{ type: 'Barcode', value: '5099' }],
        images: [{ type: 'primary', uri: 'https://i.discogs.com/x.jpg' }],
        tracklist: [{ position: 'A1', title: 'Reuters', duration: '3:03', type_: 'track' }],
      },
    },
  });
  await pullCollectionPage({ repo, discogs });
  const r = await hydrateBatch({ repo, discogs });
  assert.deepEqual([r.done, r.remaining], [1, 0]);
  const row = [...repo.rows.values()][0];
  assert.equal(row.title, 'Pink Flag', 'existing title not overwritten');
  assert.equal(row.country, 'UK');
  assert.equal(row.barcode, '5099');
  assert.equal(row.cover_path, `${row.id}.jpg`);
  assert.equal(repo.tracks.get(row.id).length, 1);
  assert.equal(isDirty(row), false);
  assert.equal(await repo.pushQueueCount(), 0);
});

test('hydrate: bad release does not block queue; rate limit returns retryAfter', async () => {
  const repo = memoryRepo();
  await repo.insertRecord({ artist: 'A', title: 'Missing', status: 'owned', discogs_release_id: 555 });
  const r = await hydrateBatch({ repo, discogs: fakeDiscogs() });
  assert.equal(r.errors.length, 1);
  assert.equal(r.remaining, 0);

  await repo.insertRecord({ artist: 'B', title: 'Later', status: 'owned', discogs_release_id: 556 });
  const r2 = await hydrateBatch({ repo, discogs: fakeDiscogs({ fail: { rate: true } }) });
  assert.equal(r2.retryAfter, 60);
  assert.equal(r2.remaining, 1);
});
