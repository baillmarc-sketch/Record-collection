import { test } from 'node:test';
import assert from 'node:assert/strict';
import { artistName, formatString, fromBasicInfo, fromInstanceNotes, fromRelease, fromSearchResult, CONDITION_TO_DISCOGS } from '../lib/normalize.js';

test('artistName strips Discogs disambiguation and joins', () => {
  assert.equal(artistName([{ name: 'Prince (2)' }]), 'Prince');
  assert.equal(
    artistName([{ name: 'Art Blakey', join: '&' }, { name: 'The Jazz Messengers' }]),
    'Art Blakey & The Jazz Messengers'
  );
  assert.equal(artistName([{ name: 'A', join: ',' }, { name: 'B' }]), 'A, B');
  assert.equal(artistName([{ name: 'Real Name', anv: 'Alias' }]), 'Alias');
  assert.equal(artistName([]), 'Unknown Artist');
});

test('formatString', () => {
  assert.equal(formatString([{ name: 'Vinyl', qty: '2', descriptions: ['LP', 'Album'] }]), '2xVinyl, LP, Album');
  assert.equal(formatString([{ name: 'Vinyl', qty: '1', descriptions: ['LP'] }]), 'Vinyl, LP');
  assert.equal(formatString([]), null);
});

test('fromBasicInfo', () => {
  const r = fromBasicInfo({
    id: 42,
    title: 'Pink Flag',
    year: 0,
    artists: [{ name: 'Wire (3)' }],
    labels: [{ name: 'Harvest (2)', catno: 'none' }],
    formats: [{ name: 'Vinyl', qty: '1', descriptions: ['LP'] }],
    genres: ['Rock'],
    styles: ['Punk'],
  });
  assert.deepEqual(r, {
    artist: 'Wire',
    title: 'Pink Flag',
    year: null,
    label: 'Harvest',
    catalog_no: null,
    format: 'Vinyl, LP',
    genres: ['Rock'],
    styles: ['Punk'],
    discogs_release_id: 42,
  });
});

test('instance notes map to condition fields, round trip', () => {
  const out = fromInstanceNotes([
    { field_id: 1, value: 'Very Good Plus (VG+)' },
    { field_id: 2, value: 'Generic' },
    { field_id: 3, value: 'Ring wear on back' },
  ]);
  assert.deepEqual(out, { condition: 'VG+', sleeve_condition: 'Generic', notes: 'Ring wear on back' });
  assert.equal(CONDITION_TO_DISCOGS['VG+'], 'Very Good Plus (VG+)');
  assert.equal(CONDITION_TO_DISCOGS.NM, 'Near Mint (NM or M-)');
  // custom field ids from /collection/fields
  assert.deepEqual(fromInstanceNotes([{ field_id: 7, value: 'Mint (M)' }], { 7: 'Media Condition' }), { condition: 'M' });
});

test('fromRelease: tracks only, barcode, primary image', () => {
  const { record, tracks, coverUrl } = fromRelease({
    id: 1,
    title: 'Remain In Light',
    year: 1980,
    country: 'US',
    artists: [{ name: 'Talking Heads' }],
    labels: [{ name: 'Sire', catno: 'SRK 6095' }],
    formats: [{ name: 'Vinyl', qty: '1', descriptions: ['LP'] }],
    identifiers: [{ type: 'Matrix', value: 'x' }, { type: 'Barcode', value: '0 7599-26105-1 4' }],
    images: [{ type: 'secondary', uri: 's' }, { type: 'primary', uri: 'p' }],
    tracklist: [
      { type_: 'heading', title: 'Side A' },
      { type_: 'track', position: 'A1', title: 'Born Under Punches', duration: '5:46' },
      { type_: 'track', position: 'B1', title: 'Once In A Lifetime', duration: '' },
    ],
  });
  assert.equal(record.barcode, '07599-26105-14');
  assert.equal(coverUrl, 'p');
  assert.deepEqual(tracks, [
    { sort: 0, position: 'A1', title: 'Born Under Punches', duration: '5:46' },
    { sort: 1, position: 'B1', title: 'Once In A Lifetime', duration: null },
  ]);
});

test('fromSearchResult splits "Artist - Title"', () => {
  const m = fromSearchResult({ id: 5, title: 'Can - Tago Mago', year: '1971', label: ['United Artists'], format: ['Vinyl', 'LP'] });
  assert.equal(m.artist, 'Can');
  assert.equal(m.title, 'Tago Mago');
  assert.equal(m.year, 1971);
  assert.equal(m.format, 'Vinyl, LP');
});
