// Discogs <-> CRATE field mapping. Pure functions, unit tested.

export const CONDITION_FROM_DISCOGS = {
  'Mint (M)': 'M',
  'Near Mint (NM or M-)': 'NM',
  'Very Good Plus (VG+)': 'VG+',
  'Very Good (VG)': 'VG',
  'Good Plus (G+)': 'G+',
  'Good (G)': 'G',
  'Fair (F)': 'F',
  'Poor (P)': 'P',
};
export const CONDITION_TO_DISCOGS = Object.fromEntries(
  Object.entries(CONDITION_FROM_DISCOGS).map(([k, v]) => [v, k])
);

// "Prince (2)" -> "Prince"; join multiple artists with their Discogs join word.
export function artistName(artists = []) {
  if (!artists.length) return 'Unknown Artist';
  let out = '';
  artists.forEach((a, i) => {
    const name = (a.anv || a.name || '').replace(/\s\(\d+\)$/, '').trim();
    out += name;
    if (i < artists.length - 1) {
      const join = (a.join || ',').trim();
      out += join === ',' ? ', ' : ` ${join} `;
    }
  });
  return out.trim();
}

export function formatString(formats = []) {
  const f = formats[0];
  if (!f) return null;
  const parts = [f.name, ...(f.descriptions || [])].filter(Boolean);
  const qty = Number(f.qty);
  return (qty > 1 ? `${qty}x` : '') + parts.join(', ');
}

const cleanLabel = (s) => (s ? s.replace(/\s\(\d+\)$/, '').trim() : null);
const yearOrNull = (y) => (Number(y) >= 1890 && Number(y) <= 2100 ? Number(y) : null);

// Collection / wantlist item basic_information -> records row fields.
export function fromBasicInfo(b) {
  const label = b.labels?.[0];
  return {
    artist: artistName(b.artists),
    title: b.title,
    year: yearOrNull(b.year),
    label: cleanLabel(label?.name),
    catalog_no: label?.catno && label.catno !== 'none' ? label.catno : null,
    format: formatString(b.formats),
    genres: b.genres || [],
    styles: b.styles || [],
    discogs_release_id: b.id,
  };
}

// Discogs instance "notes" array -> condition, sleeve_condition, notes.
// fieldNames maps field_id -> field name (from /collection/fields).
export function fromInstanceNotes(notes = [], fieldNames = DEFAULT_FIELDS) {
  const out = {};
  for (const n of notes) {
    const name = fieldNames[n.field_id];
    if (name === 'Media Condition') out.condition = CONDITION_FROM_DISCOGS[n.value] ?? null;
    else if (name === 'Sleeve Condition') out.sleeve_condition = n.value || null;
    else if (name === 'Notes') out.notes = n.value || null;
  }
  return out;
}

// Discogs default custom fields. Overridden at runtime by /collection/fields.
export const DEFAULT_FIELDS = { 1: 'Media Condition', 2: 'Sleeve Condition', 3: 'Notes' };

// Full /releases/:id -> record fields + tracks + cover url.
export function fromRelease(r) {
  const label = r.labels?.[0];
  const barcode = (r.identifiers || []).find((i) => i.type === 'Barcode')?.value || null;
  const primary = (r.images || []).find((i) => i.type === 'primary') || r.images?.[0];
  let sort = 0;
  const tracks = (r.tracklist || [])
    .filter((t) => (t.type_ || 'track') === 'track' && t.title)
    .map((t) => ({ sort: sort++, position: t.position || null, title: t.title, duration: t.duration || null }));
  return {
    record: {
      artist: artistName(r.artists),
      title: r.title,
      year: yearOrNull(r.year),
      label: cleanLabel(label?.name),
      catalog_no: label?.catno && label.catno !== 'none' ? label.catno : null,
      country: r.country || null,
      format: formatString(r.formats),
      barcode: barcode ? barcode.replace(/\s+/g, '') : null,
      genres: r.genres || [],
      styles: r.styles || [],
      discogs_release_id: r.id,
    },
    tracks,
    coverUrl: primary?.uri || null,
  };
}

// /database/search result -> pick-list item.
export function fromSearchResult(s) {
  const [artist, ...rest] = (s.title || '').split(' - ');
  return {
    id: s.id,
    artist: rest.length ? artist : null,
    title: rest.length ? rest.join(' - ') : s.title,
    year: yearOrNull(s.year),
    country: s.country || null,
    label: s.label?.[0] || null,
    catno: s.catno || null,
    format: (s.format || []).join(', ') || null,
    thumb: s.thumb || s.cover_image || null,
  };
}
