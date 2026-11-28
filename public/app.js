import { createStore } from './store.js';
import { placeholderCover } from './covers.js';

const $root = document.getElementById('app');
let $app = $root; // current render target (a pane in split view)
// iPad landscape (and desktop): crates left, record right.
const splitMQ = matchMedia('(min-width: 1000px) and (orientation: landscape)');
const CONDITIONS = ['M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P'];
const SLEEVE = ['Mint (M)', 'Near Mint (NM or M-)', 'Very Good Plus (VG+)', 'Very Good (VG)', 'Good Plus (G+)', 'Good (G)', 'Fair (F)', 'Poor (P)', 'Generic', 'Not Graded', 'No Cover'];
const GROUPS = [
  ['style', 'Style'],
  ['genre', 'Genre'],
  ['tag', 'Tag'],
  ['az', 'A–Z'],
];

let store;
let records = null;
const ui = load('crate.ui', { group: 'style', q: '', autoPush: true, awake: false });

// ---------------------------------------------------------------- utils
function load(key, fallback) {
  try {
    return { ...fallback, ...JSON.parse(localStorage.getItem(key) || '{}') };
  } catch {
    return { ...fallback };
  }
}
function save(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    /* private mode */
  }
}
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (c) => (c == null ? '' : `$${(c / 100).toFixed(2).replace(/\.00$/, '')}`);
const toCents = (v) => {
  const n = parseFloat(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};
const list = (v) =>
  String(v || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const sortKey = (a) => a.replace(/^the\s+/i, '').toLowerCase();

function toast(msg, err = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = err ? 'err' : '';
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), err ? 5000 : 2600);
}

function cover(r) {
  const url = store.coverUrl(r);
  const alt = esc(`${r.artist} – ${r.title}`);
  return url
    ? `<img src="${esc(url)}" alt="${alt}" loading="lazy">`
    : `<img src="${placeholderCover(r)}" alt="${alt}">`;
}
function sticker(r) {
  if (!r.condition) return '';
  const lo = ['G', 'F', 'P'].includes(r.condition) ? ' lo' : '';
  return `<span class="sticker${lo}" title="Media condition">${esc(r.condition)}</span>`;
}

async function getRecords(force = false) {
  if (!records || force) records = await store.listRecords();
  return records;
}

// ---------------------------------------------------------------- router
const routes = [
  [/^#?\/?$/, viewCrates],
  [/^#\/wish$/, viewWish],
  [/^#\/r\/([^/?]+)(?:\?t=(.*))?$/, viewRecord],
  [/^#\/add$/, viewAdd, true],
  [/^#\/new(?:\?status=(\w+))?$/, (s) => viewEdit(null, s), true],
  [/^#\/edit\/([^/]+)$/, viewEdit, true],
  [/^#\/sync$/, viewSync, true],
  [/^#\/login$/, viewLogin],
];

async function render() {
  const hash = location.hash || '#/';
  document.body.classList.toggle('owner', store.isOwner());
  for (const a of document.querySelectorAll('[data-nav]')) {
    const n = a.dataset.nav;
    const active =
      (n === 'crates' && (hash === '#/' || hash === '')) ||
      (n !== 'crates' && hash.startsWith(`#/${n}`));
    a.classList.toggle('active', active);
  }
  const lock = document.querySelector('.lock');
  lock.title = lock.ariaLabel = store.isOwner() ? 'Signed in – tap to sign out' : 'Owner sign in';

  for (const [re, fn, ownerOnly] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    if (ownerOnly && !store.isOwner()) {
      location.hash = '#/login';
      return;
    }
    const args = m.slice(1).map((x) => (x ? decodeURIComponent(x) : x));
    try {
      if (splitMQ.matches && [viewCrates, viewWish, viewRecord].includes(fn)) await renderSplit(fn, args);
      else {
        document.body.classList.remove('splitmode');
        $root.className = '';
        $root.dataset.list = '';
        $app = $root;
        await fn(...args);
        window.scrollTo(0, 0);
      }
    } catch (e) {
      console.error(e);
      $app.innerHTML = `<div class="empty"><h2>Skipped a groove.</h2><p>${esc(e.message)}</p></div>`;
    }
    return;
  }
  document.body.classList.remove('splitmode');
  $root.className = '';
  $root.dataset.list = '';
  $app = $root;
  $app.innerHTML = `<div class="empty"><h2>Not in the bins.</h2><p><a href="#/">Back to the crates</a></p></div>`;
}

// Split view: list pane keeps its scroll + search while the detail pane changes.
async function renderSplit(fn, args) {
  document.body.classList.add('splitmode');
  if (!$root.classList.contains('split')) {
    $root.className = 'split';
    $root.dataset.list = '';
    $root.innerHTML = `<div id="pane-list"></div><aside id="pane-detail" aria-label="Record"></aside>`;
  }
  const $list = $root.querySelector('#pane-list');
  const $detail = $root.querySelector('#pane-detail');
  let listKind = fn === viewWish ? 'wish' : 'crates';
  let selected = null;

  if (fn === viewRecord) {
    $app = $detail;
    const r = await viewRecord(...args);
    $detail.scrollTop = 0;
    selected = args[0];
    listKind = r?.status === 'wishlist' ? 'wish' : $root.dataset.list || 'crates';
  } else {
    $detail.innerHTML = `<div class="pane-empty">
      <div class="disc" aria-hidden="true"></div>
      <h2>Tap a sleeve.</h2>
      <p>The record opens here, the crates stay put.</p>
    </div>`;
  }
  if ($root.dataset.list !== listKind) {
    $app = $list;
    await (listKind === 'wish' ? viewWish() : viewCrates());
    $root.dataset.list = listKind;
  }
  for (const a of $list.querySelectorAll('.rec')) {
    a.classList.toggle('sel', !!selected && a.getAttribute('href').startsWith(`#/r/${selected}`));
  }
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === 'crates') a.classList.toggle('active', listKind === 'crates');
    if (a.dataset.nav === 'wish') a.classList.toggle('active', listKind === 'wish');
  }
}

// ---------------------------------------------------------------- crates
function groupRecords(rows, mode) {
  const groups = new Map();
  const add = (k, r) => {
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  };
  for (const r of rows) {
    if (mode === 'az') {
      const c = sortKey(r.artist)[0]?.toUpperCase() || '#';
      add(/[A-Z]/.test(c) ? c : '#', r);
    } else {
      const keys = mode === 'style' ? r.styles : mode === 'genre' ? r.genres : r.tags;
      // Style mode: file each record under its first style only, like a real bin.
      const ks = mode === 'tag' ? keys : keys?.slice(0, 1);
      if (!ks?.length) add(mode === 'tag' ? 'Untagged' : 'Misc', r);
      else ks.forEach((k) => add(k, r));
    }
  }
  for (const g of groups.values()) g.sort((a, b) => sortKey(a.artist).localeCompare(sortKey(b.artist)) || (a.year || 0) - (b.year || 0));
  return [...groups.entries()].sort(([a], [b]) =>
    ['Misc', 'Untagged', '#'].includes(a) ? 1 : ['Misc', 'Untagged', '#'].includes(b) ? -1 : a.localeCompare(b)
  );
}

function recCard(r, extra = '', href = `#/r/${r.id}`) {
  return `<a class="rec" href="${href}">
    <div class="sleeve">${sticker(r)}${extra}${cover(r)}</div>
    <div class="t">${esc(r.title)}</div>
    <div class="a">${esc(r.artist)}${r.year ? ` · ${r.year}` : ''}</div>
  </a>`;
}

async function viewCrates() {
  const $v = $app;
  $v.innerHTML = `<p class="count">Opening the crates…</p>`;
  const all = (await getRecords()).filter((r) => r.status === 'owned');

  $v.innerHTML = `
    <div class="toolbar">
      <input class="search" type="search" placeholder="Search artist, album, label, track" value="${esc(ui.q)}" aria-label="Search">
      <div class="seg" role="group" aria-label="Group crates by">
        ${GROUPS.map(([k, l]) => `<button type="button" data-g="${k}" aria-pressed="${ui.group === k}">${l}</button>`).join('')}
      </div>
      <button class="btn primary" id="pick" type="button">Pick one</button>
    </div>
    <p class="count" id="count"></p>
    <div id="crates"></div>`;

  const $crates = $v.querySelector('#crates');
  const $count = $v.querySelector('#count');
  const $q = $v.querySelector('.search');
  let trackHits = new Map();

  const paint = () => {
    const q = ui.q.trim().toLowerCase();
    const rows = q
      ? all.filter(
          (r) =>
            `${r.artist} ${r.title} ${r.label || ''} ${r.catalog_no || ''}`.toLowerCase().includes(q) || trackHits.has(r.id)
        )
      : all;
    $count.textContent = q
      ? `${rows.length} of ${all.length} records`
      : `${all.length} record${all.length === 1 ? '' : 's'}`;
    if (!all.length) {
      $crates.innerHTML = `<div class="empty"><h2>Empty crates.</h2><p>${
        store.isOwner()
          ? 'Pull your Discogs collection or add a record.</p><p><a class="btn primary" href="#/sync">Import from Discogs</a> <a class="btn" href="#/add">Add a record</a>'
          : 'Nothing filed yet.'
      }</p></div>`;
      return;
    }
    if (!rows.length) {
      $crates.innerHTML = `<div class="empty"><h2>No dice.</h2><p>Nothing matches “${esc(ui.q)}”.</p></div>`;
      return;
    }
    $crates.innerHTML = groupRecords(rows, ui.group)
      .map(
        ([name, rs]) => `
        <section class="crate">
          <div class="crate-row">
            <div class="divider" style="--l:${Math.max(6, ...String(name).split(/\s+/).map((w) => w.length))}"><em>${rs.length}</em><span>${esc(name)}</span></div>
            ${rs
              .map((r) => {
                const hit = trackHits.get(r.id);
                return recCard(r, '', hit ? `#/r/${r.id}?t=${encodeURIComponent(hit)}` : `#/r/${r.id}`);
              })
              .join('')}
          </div>
        </section>`
      )
      .join('');
  };

  let searchTimer;
  $q.addEventListener('input', () => {
    ui.q = $q.value;
    save('crate.ui', ui);
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      trackHits = new Map();
      const q = ui.q.trim();
      if (q.length >= 3) {
        try {
          for (const t of await store.searchTracks(q)) if (!trackHits.has(t.record_id)) trackHits.set(t.record_id, t.title);
        } catch {
          /* track search is a bonus */
        }
      }
      paint();
    }, 220);
  });
  $v.querySelectorAll('[data-g]').forEach((b) =>
    b.addEventListener('click', () => {
      ui.group = b.dataset.g;
      save('crate.ui', ui);
      $v.querySelectorAll('[data-g]').forEach((x) => x.setAttribute('aria-pressed', x === b));
      paint();
    })
  );
  $v.querySelector('#pick').addEventListener('click', () => pickOne(all));
  if (ui.q.trim()) $q.dispatchEvent(new Event('input'));
  else paint();
}

function pickOne(all) {
  if (!all.length) return toast('Nothing to pick from yet');
  const recent = load('crate.recent', { ids: [] }).ids;
  const pool = all.filter((r) => !recent.includes(r.id));
  const r = (pool.length ? pool : all)[Math.floor(Math.random() * (pool.length || all.length))];
  save('crate.recent', { ids: [r.id, ...recent].slice(0, 5) });
  const el = document.createElement('div');
  el.className = 'pick';
  el.innerHTML = `<div class="inner">
    <div class="sleeve">${cover(r)}</div>
    <h2>${esc(r.title)}</h2><p>${esc(r.artist)}${r.year ? ` · ${r.year}` : ''}</p>
    <div class="row"><a class="btn primary" href="#/r/${r.id}">Spin it</a><button class="btn" type="button" data-again>Again</button><button class="btn" type="button" data-close>Close</button></div>
  </div>`;
  const close = () => el.remove();
  el.addEventListener('click', (e) => {
    if (e.target === el || e.target.closest('[data-close]') || e.target.closest('a')) close();
    if (e.target.closest('[data-again]')) {
      close();
      pickOne(all);
    }
  });
  document.body.append(el);
}

// ---------------------------------------------------------------- wish list
async function viewWish() {
  const $v = $app;
  const rows = (await getRecords())
    .filter((r) => r.status === 'wishlist')
    .sort((a, b) => (a.wish_priority || 9) - (b.wish_priority || 9) || sortKey(a.artist).localeCompare(sortKey(b.artist)));
  const label = { 1: 'MUST', 2: 'WANT', 3: 'MAYBE' };
  $v.innerHTML = `
    <div class="panel" style="max-width:none">
      <h1>Wish list</h1>
      <p class="lede">What's next for the crates. ${rows.length} record${rows.length === 1 ? '' : 's'}.</p>
      ${store.isOwner() ? `<p class="actions"><a class="btn" href="#/add">+ Add to wish list</a></p>` : ''}
    </div>
    ${
      rows.length
        ? `<section class="crate"><div class="crate-row" style="flex-wrap:wrap;overflow:visible">
            ${rows.map((r) => recCard(r, r.wish_priority ? `<span class="pri">${label[r.wish_priority]}</span>` : '')).join('')}
          </div></section>`
        : `<div class="empty"><h2>Wanting nothing.</h2><p>Rare, but respect.</p></div>`
    }`;
}

// ---------------------------------------------------------------- record
async function viewRecord(id, hitTrack) {
  const $v = $app;
  const data = await store.getRecord(id);
  if (!data) {
    $v.innerHTML = `<div class="empty"><h2>Not in the bins.</h2><p><a href="#/">Back to the crates</a></p></div>`;
    return null;
  }
  const { record: r, tracks, priv } = data;
  const owner = store.isOwner();
  const metaRow = (k, v) => (v ? `${k} <b>${esc(v)}</b><br>` : '');
  const discogsState = !r.discogs_release_id
    ? 'Not linked to Discogs'
    : r.status === 'owned' && !r.discogs_instance_id
      ? 'Waiting to be added to your Discogs collection'
      : r.status === 'wishlist' && !r.discogs_want
        ? 'Waiting to be added to your Discogs wantlist'
        : r.discogs_synced_at && new Date(r.updated_at) > new Date(r.discogs_synced_at)
          ? 'Edited here, not yet sent to Discogs'
          : 'In sync with Discogs';

  $v.innerHTML = `
    <a class="back" href="${r.status === 'wishlist' ? '#/wish' : '#/'}">← back to the ${r.status === 'wishlist' ? 'wish list' : 'crates'}</a>
    <article class="detail">
      <div class="sleeve">${sticker(r)}${cover(r)}</div>
      <div>
        <h1>${esc(r.title)}</h1>
        <p class="artist">${esc(r.artist)}</p>
        <p class="meta">
          ${metaRow('Year', r.year)}${metaRow('Label', [r.label, r.catalog_no].filter(Boolean).join(' · '))}
          ${metaRow('Country', r.country)}${metaRow('Format', r.format)}
          ${metaRow('Sleeve', r.sleeve_condition)}${r.status === 'sold' ? 'Status <b>Sold</b><br>' : ''}
          ${r.discogs_release_id ? `Discogs <b><a href="https://www.discogs.com/release/${r.discogs_release_id}" target="_blank" rel="noopener">release ${r.discogs_release_id} ↗</a></b><br>` : ''}
          ${owner ? `<span>${esc(discogsState)}</span>` : ''}
        </p>
        <div class="chips">
          ${(r.styles || []).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}
          ${(r.genres || []).filter((g) => !(r.styles || []).includes(g)).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}
          ${(r.tags || []).map((s) => `<span class="chip tag">#${esc(s)}</span>`).join('')}
        </div>
        ${
          owner
            ? `<div class="actions">
                <a class="btn" href="#/edit/${r.id}">Edit</a>
                ${r.status === 'wishlist' ? `<button class="btn primary" type="button" id="bought">Bought it</button>` : ''}
              </div>`
            : ''
        }
        ${
          owner && priv && (priv.acquired_from || priv.acquired_on || priv.cost_cents != null || priv.wish_target_cents != null)
            ? `<div class="index-card"><h3>Private · only you see this</h3><p>
                ${priv.acquired_from ? `From ${esc(priv.acquired_from)}<br>` : ''}
                ${priv.acquired_on ? `On ${esc(priv.acquired_on)}<br>` : ''}
                ${priv.cost_cents != null ? `Paid ${money(priv.cost_cents)}<br>` : ''}
                ${priv.wish_target_cents != null ? `Pay up to ${money(priv.wish_target_cents)}` : ''}
              </p></div>`
            : ''
        }
        ${
          tracks.length
            ? `<ol class="tracklist">${tracklistHtml(tracks, hitTrack)}</ol>`
            : `<p class="meta">${r.discogs_release_id ? 'Tracklist not fetched yet. Run “Fetch tracklists” on the Discogs page.' : 'No tracklist.'}</p>`
        }
        ${r.notes ? `<p class="notes">${esc(r.notes)}</p>` : ''}
      </div>
    </article>`;

  $v.querySelector('#bought')?.addEventListener('click', () => boughtIt(r));
  return r;
}

// Side headings (Side A, Side B…) when positions are vinyl-style: A1, B2…
function tracklistHtml(tracks, hitTrack) {
  const side = (p) => (/^([A-Z])\d*/i.exec(p || '') || [])[1]?.toUpperCase();
  const sides = new Set(tracks.map((t) => side(t.position)).filter(Boolean));
  let last;
  return tracks
    .map((t) => {
      const sd = side(t.position);
      const head = sides.size > 1 && sd && sd !== last ? `<li class="side">Side ${sd}</li>` : '';
      last = sd || last;
      return `${head}<li class="${hitTrack && t.title === hitTrack ? 'hit' : ''}"><span class="p">${esc(t.position || '')}</span><span>${esc(t.title)}</span><span class="d">${esc(t.duration || '')}</span></li>`;
    })
    .join('');
}

function boughtIt(r) {
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<form method="dialog">
    <h2>Bought it.</h2>
    <div class="grid" style="grid-template-columns:1fr">
      <label>Paid <input name="cost" inputmode="decimal" placeholder="$25"></label>
      <label>Where <input name="from" placeholder="Shop, person, online"></label>
      <label>When <input name="on" type="date" value="${new Date().toISOString().slice(0, 10)}"></label>
      <label>Condition <select name="condition"><option value="">—</option>${CONDITIONS.map((c) => `<option>${c}</option>`).join('')}</select></label>
    </div>
    <div class="form-actions"><button class="btn primary" value="ok">File it in the crates</button><button class="btn ghost" value="cancel" formnovalidate>Cancel</button></div>
  </form>`;
  document.body.append(dlg);
  dlg.showModal();
  dlg.addEventListener('close', async () => {
    const f = new FormData(dlg.querySelector('form'));
    dlg.remove();
    if (dlg.returnValue !== 'ok') return;
    try {
      await store.saveRecord(
        r.id,
        { status: 'owned', wish_priority: null, condition: f.get('condition') || null },
        { cost_cents: toCents(f.get('cost')), acquired_from: f.get('from') || null, acquired_on: f.get('on') || null }
      );
      await getRecords(true);
      toast('Filed. Moving it on Discogs too.');
      autoPush();
      location.hash = `#/r/${r.id}`;
      render();
    } catch (e) {
      toast(e.message, true);
    }
  });
}

// ---------------------------------------------------------------- add (Discogs search)
async function viewAdd() {
  const $v = $app;
  $v.innerHTML = `
    <div class="panel">
      <h1>Add a record</h1>
      <p class="lede">Search Discogs, pick the right pressing. Covers and tracklists come with it. Barcode scanning lands in Phase 2.</p>
      <form id="search" class="toolbar">
        <input class="search" name="q" placeholder="Artist + title, catalog no, or barcode" autocomplete="off" required>
        <button class="btn primary">Search</button>
      </form>
      <p><a href="#/new">Or add by hand →</a> · <a href="#/new?status=wishlist">wish list by hand →</a></p>
      <div class="results" id="results"></div>
    </div>`;
  const $res = $v.querySelector('#results');
  $v.querySelector('#search').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = new FormData(e.target).get('q').trim();
    const isBarcode = /^[\d\s-]{8,14}$/.test(q);
    $res.innerHTML = `<p class="count">Digging…</p>`;
    try {
      const { matches } = await store.api(`/api/lookup?${isBarcode ? 'barcode' : 'q'}=${encodeURIComponent(q)}`);
      if (!matches.length) {
        $res.innerHTML = `<div class="empty"><h2>No matches.</h2><p>Try fewer words, or <a href="#/new">add it by hand</a>.</p></div>`;
        return;
      }
      $res.innerHTML = matches
        .map(
          (m) => `<div class="result">
            ${m.thumb ? `<img src="${esc(m.thumb)}" alt="" loading="lazy">` : `<div class="ph"></div>`}
            <div>
              <div class="t">${esc(m.artist ? `${m.artist} – ${m.title}` : m.title)}</div>
              <div class="m">${esc([m.year, m.country, m.label, m.catno, m.format].filter(Boolean).join(' · '))}</div>
              ${m.have.length ? `<div class="have">Already have: ${m.have.map((h) => `<a href="#/r/${h.id}">${esc(h.status)}</a>`).join(', ')}</div>` : ''}
              <div class="row">
                <button class="btn primary" type="button" data-add="${m.id}" data-status="owned">Add to crates</button>
                <button class="btn ghost" type="button" data-add="${m.id}" data-status="wishlist">Wish list</button>
              </div>
            </div>
          </div>`
        )
        .join('');
    } catch (err) {
      $res.innerHTML = `<div class="empty"><h2>Lookup failed.</h2><p>${esc(err.message)}</p></div>`;
    }
  });
  $res.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-add]');
    if (!b) return;
    b.disabled = true;
    b.textContent = 'Pulling…';
    try {
      const { record } = await store.api('/api/release', { method: 'POST', body: { id: Number(b.dataset.add), status: b.dataset.status } });
      await getRecords(true);
      toast(b.dataset.status === 'owned' ? 'In the crates.' : 'On the wish list.');
      autoPush();
      location.hash = `#/edit/${record.id}`;
    } catch (err) {
      b.disabled = false;
      b.textContent = 'Retry';
      toast(err.message, true);
    }
  });
}

// ---------------------------------------------------------------- edit
async function viewEdit(id, statusParam) {
  const $v = $app;
  const data = id ? await store.getRecord(id) : null;
  if (id && !data) throw new Error('Record not found');
  const r = data?.record || { status: statusParam === 'wishlist' ? 'wishlist' : 'owned', genres: [], styles: [], tags: [] };
  const p = data?.priv || {};
  const opt = (vals, cur) => `<option value="">—</option>${vals.map((v) => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('')}`;
  const inp = (name, labelText, val, attrs = '') =>
    `<label>${labelText}<input name="${name}" value="${esc(val ?? '')}" ${attrs}></label>`;

  $v.innerHTML = `
    <div class="panel">
      ${id ? `<a class="back" href="#/r/${id}">← back to the record</a>` : ''}
      <h1>${id ? 'Edit record' : 'Add by hand'}</h1>
      <form id="edit">
        <div class="grid">
          <label>Status<select name="status">${['owned', 'wishlist', 'sold'].map((s) => `<option value="${s}" ${s === r.status ? 'selected' : ''}>${s === 'owned' ? 'In the crates' : s === 'wishlist' ? 'Wish list' : 'Sold'}</option>`).join('')}</select></label>
          ${inp('discogs_release_id', 'Discogs release id', r.discogs_release_id, 'inputmode="numeric" placeholder="optional, enables sync"')}
          ${inp('artist', 'Artist', r.artist, 'required')}
          ${inp('title', 'Title', r.title, 'required')}
          ${inp('year', 'Year', r.year, 'inputmode="numeric"')}
          ${inp('label', 'Label', r.label)}
          ${inp('catalog_no', 'Catalog no', r.catalog_no)}
          ${inp('country', 'Country', r.country)}
          ${inp('format', 'Format', r.format, 'placeholder="Vinyl, LP, Album"')}
          ${inp('barcode', 'Barcode', r.barcode, 'inputmode="numeric"')}
          ${inp('styles', 'Styles (comma separated)', (r.styles || []).join(', '))}
          ${inp('genres', 'Genres', (r.genres || []).join(', '))}
          ${inp('tags', 'Your tags', (r.tags || []).join(', '), 'placeholder="Sunday morning, party"')}
          <label>Media condition<select name="condition">${opt(CONDITIONS, r.condition)}</select></label>
          <label>Sleeve condition<select name="sleeve_condition">${opt(SLEEVE, r.sleeve_condition)}</select></label>
          <label>Wish priority<select name="wish_priority"><option value="">—</option>${[1, 2, 3].map((n) => `<option value="${n}" ${r.wish_priority === n ? 'selected' : ''}>${['', '1 · Must', '2 · Want', '3 · Maybe'][n]}</option>`).join('')}</select></label>
          <label>Cover photo<input name="cover" type="file" accept="image/*"></label>
          <label class="full">Notes (public, synced to Discogs)<textarea name="notes">${esc(r.notes || '')}</textarea></label>
        </div>
        <fieldset>
          <legend>Private · only you see this</legend>
          <div class="grid">
            ${inp('acquired_from', 'Where from', p.acquired_from, 'placeholder="Shop, person, online"')}
            ${inp('acquired_on', 'When', p.acquired_on, 'type="date"')}
            ${inp('cost', 'Paid', p.cost_cents != null ? (p.cost_cents / 100).toFixed(2) : '', 'inputmode="decimal" placeholder="$"')}
            ${inp('target', 'Wish list: pay up to', p.wish_target_cents != null ? (p.wish_target_cents / 100).toFixed(2) : '', 'inputmode="decimal" placeholder="$"')}
          </div>
        </fieldset>
        <div class="form-actions">
          <button class="btn primary">${id ? 'Save' : 'Add it'}</button>
          <a class="btn ghost" href="${id ? `#/r/${id}` : '#/add'}">Cancel</a>
          ${id ? `<button class="btn danger" type="button" id="del" style="margin-left:auto">Delete here</button>` : ''}
        </div>
      </form>
    </div>`;

  const form = $v.querySelector('#edit');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const num = (k) => (f.get(k) ? Number(String(f.get(k)).replace(/\D/g, '')) || null : null);
    const fields = {
      status: f.get('status'),
      artist: f.get('artist').trim(),
      title: f.get('title').trim(),
      year: num('year'),
      label: f.get('label').trim() || null,
      catalog_no: f.get('catalog_no').trim() || null,
      country: f.get('country').trim() || null,
      format: f.get('format').trim() || null,
      barcode: f.get('barcode').replace(/\D/g, '') || null,
      styles: list(f.get('styles')),
      genres: list(f.get('genres')),
      tags: list(f.get('tags')),
      condition: f.get('condition') || null,
      sleeve_condition: f.get('sleeve_condition') || null,
      wish_priority: num('wish_priority'),
      notes: f.get('notes').trim() || null,
      discogs_release_id: num('discogs_release_id'),
    };
    if (fields.discogs_release_id !== (r.discogs_release_id ?? null)) {
      // Re-linked: refetch tracklist + cover, and treat as new on Discogs.
      Object.assign(fields, { hydrated_at: null, discogs_instance_id: null, discogs_folder_id: null, discogs_want: false });
    }
    const priv = {
      acquired_from: f.get('acquired_from').trim() || null,
      acquired_on: f.get('acquired_on') || null,
      cost_cents: toCents(f.get('cost')),
      wish_target_cents: toCents(f.get('target')),
    };
    const btn = form.querySelector('.btn.primary');
    btn.disabled = true;
    try {
      let saved = await store.saveRecord(id, fields, priv);
      const file = f.get('cover');
      if (file && file.size) {
        const path = await store.uploadCover(saved.id, file);
        saved = await store.saveRecord(saved.id, { cover_path: path });
      }
      await getRecords(true);
      toast('Saved.');
      if (saved.discogs_release_id) autoPush();
      location.hash = `#/r/${saved.id}`;
    } catch (err) {
      btn.disabled = false;
      toast(err.message, true);
    }
  });
  $v.querySelector('#del')?.addEventListener('click', async () => {
    if (!confirm('Delete this record from CRATE? Discogs is not touched.')) return;
    try {
      await store.deleteRecord(id);
      await getRecords(true);
      toast('Deleted.');
      location.hash = '#/';
    } catch (err) {
      toast(err.message, true);
    }
  });
}

// ---------------------------------------------------------------- Discogs sync
let syncing = false;

async function autoPush() {
  if (!ui.autoPush || syncing || store.demo) return;
  try {
    await store.api('/api/discogs/push', { method: 'POST' });
  } catch {
    /* Sync page shows what's pending */
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withRetry(fn, log) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (e.retryAfter && i < 5) {
        log(`Discogs rate limit hit. Waiting ${e.retryAfter}s…`);
        await sleep(e.retryAfter * 1000);
        continue;
      }
      throw e;
    }
  }
}

async function viewSync() {
  const $v = $app;
  $v.innerHTML = `
    <div class="panel">
      <h1>Discogs</h1>
      <p class="lede">Two-way sync with your Discogs account. Nothing is ever deleted on either side.</p>
      <div class="stats" id="stats"><p class="count">Checking connection…</p></div>
      <div class="actions">
        <button class="btn primary" data-run="all">Sync everything</button>
        <button class="btn" data-run="pull">Pull from Discogs</button>
        <button class="btn" data-run="hydrate">Fetch tracklists + covers</button>
        <button class="btn" data-run="push">Push to Discogs</button>
      </div>
      <label style="display:flex;gap:8px;align-items:center;text-transform:none;letter-spacing:0;font-weight:600;font-size:14px">
        <input type="checkbox" id="auto" ${ui.autoPush ? 'checked' : ''} style="width:auto;margin:0"> Send my edits to Discogs automatically
      </label>
      <div class="log" id="log"></div>
      <fieldset>
        <legend>How it works</legend>
        <ul class="steps">
          <li><b>Pull</b> brings in every copy in your Discogs collection and everything on your wantlist. Records you edited here keep your edits.</li>
          <li><b>Fetch</b> grabs tracklists and copies covers into your own storage. Big collections take a while (Discogs allows 60 calls a minute). Safe to stop and resume.</li>
          <li><b>Push</b> adds new records to your Discogs collection, wish list items to your wantlist, moves bought items off the wantlist, and sends condition + notes edits.</li>
          <li>Prices and where you bought things stay here. Discogs never sees them.</li>
        </ul>
      </fieldset>
      <fieldset>
        <legend>Export</legend>
        <p class="lede" style="margin:0 0 12px">Full backup of everything, private fields included.</p>
        <button class="btn" id="csv" type="button">Download CSV</button>
      </fieldset>
    </div>`;

  const $log = $v.querySelector('#log');
  const log = (m) => {
    $log.textContent += `${m}\n`;
    $log.scrollTop = $log.scrollHeight;
  };
  const $stats = $v.querySelector('#stats');

  const refresh = async () => {
    try {
      const s = await store.api('/api/discogs/status');
      const conn = !s.tokenSet
        ? 'No token'
        : s.connectError
          ? 'Error'
          : s.connectedAs
            ? s.connectedAs
            : '—';
      $stats.innerHTML = `
        <div class="stat"><div class="v">${esc(conn)}</div><div class="k">${s.connectError ? esc(s.connectError) : 'Discogs account'}</div></div>
        <div class="stat"><div class="v">${s.hydrateQueue}</div><div class="k">need tracklist / cover</div></div>
        <div class="stat"><div class="v">${s.pushQueue}</div><div class="k">waiting to push</div></div>`;
      if (!s.tokenSet) log('Set DISCOGS_TOKEN and DISCOGS_USERNAME in Vercel (see README), then redeploy.');
      if (s.usernameMatches === false) log(`Heads up: token belongs to ${s.connectedAs}, but DISCOGS_USERNAME is ${s.username}.`);
      return s;
    } catch (e) {
      $stats.innerHTML = `<div class="stat"><div class="v">Offline</div><div class="k">${esc(e.message)}</div></div>`;
      return null;
    }
  };

  async function pull() {
    for (const source of ['collection', 'wants']) {
      let page = 1;
      let pages = 1;
      const tot = { added: 0, updated: 0, kept: 0 };
      do {
        const r = await withRetry(() => store.api('/api/discogs/pull', { method: 'POST', body: { source, page } }), log);
        pages = r.pages;
        for (const k in tot) tot[k] += r[k];
        log(`${source === 'collection' ? 'Collection' : 'Wantlist'} page ${page}/${pages}: +${r.added} new, ${r.updated} updated${r.kept ? `, ${r.kept} kept local edits` : ''}`);
        page++;
      } while (page <= pages);
      log(`${source === 'collection' ? 'Collection' : 'Wantlist'} done: ${tot.added} new, ${tot.updated} updated.`);
    }
  }
  async function hydrate() {
    for (;;) {
      const r = await withRetry(() => store.api('/api/discogs/hydrate', { method: 'POST' }), log);
      r.errors.forEach((e) => log(`  skipped ${e.title}: ${e.error}`));
      log(`Tracklists + covers: ${r.done} done, ${r.remaining} to go`);
      if (r.retryAfter) {
        log(`Rate limit. Waiting ${r.retryAfter}s…`);
        await sleep(r.retryAfter * 1000);
      } else if (!r.remaining || (!r.done && !r.errors.length)) break;
      else if (r.rateRemaining != null && r.rateRemaining < 10) await sleep(15000);
    }
  }
  async function push() {
    for (;;) {
      const r = await withRetry(() => store.api('/api/discogs/push', { method: 'POST' }), log);
      r.errors.forEach((e) => log(`  failed ${e.title}: ${e.error}`));
      log(`Push: ${r.added} added to collection, ${r.wanted} to wantlist, ${r.unwanted} off wantlist, ${r.fields} field updates. ${r.remaining} left.`);
      if (r.retryAfter) {
        await sleep(r.retryAfter * 1000);
        continue;
      }
      if (!r.remaining || r.stalled) break;
      if (r.rateRemaining != null && r.rateRemaining < 10) await sleep(15000);
    }
  }

  $v.querySelectorAll('[data-run]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (syncing) return;
      syncing = true;
      $v.querySelectorAll('[data-run]').forEach((x) => (x.disabled = true));
      const run = b.dataset.run;
      log(`— ${b.textContent} · ${new Date().toLocaleTimeString()}`);
      try {
        if (run === 'pull' || run === 'all') await pull();
        if (run === 'hydrate' || run === 'all') await hydrate();
        if (run === 'push' || run === 'all') await push();
        log('Done.');
        await getRecords(true);
      } catch (e) {
        log(`Stopped: ${e.message}`);
        toast(e.message, true);
      } finally {
        syncing = false;
        $v.querySelectorAll('[data-run]').forEach((x) => (x.disabled = false));
        refresh();
      }
    })
  );
  $v.querySelector('#auto').addEventListener('change', (e) => {
    ui.autoPush = e.target.checked;
    save('crate.ui', ui);
  });
  $v.querySelector('#csv').addEventListener('click', async () => {
    try {
      downloadCsv(await store.exportRows());
    } catch (e) {
      toast(e.message, true);
    }
  });
  refresh();
}

function downloadCsv(rows) {
  const cols = [
    'status', 'artist', 'title', 'year', 'label', 'catalog_no', 'country', 'format', 'barcode', 'genres', 'styles', 'tags',
    'condition', 'sleeve_condition', 'notes', 'wish_priority', 'acquired_from', 'acquired_on', 'cost_cents', 'wish_target_cents',
    'discogs_release_id', 'discogs_instance_id', 'created_at',
  ];
  const cell = (v) => {
    const s = Array.isArray(v) ? v.join('; ') : v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `crate-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------------------------------------------------------- login
async function viewLogin() {
  const $v = $app;
  if (store.isOwner()) {
    $v.innerHTML = `<div class="panel"><h1>Signed in.</h1><p class="lede">Edit controls are on.</p>
      <div class="actions"><a class="btn primary" href="#/">To the crates</a><button class="btn" id="out" type="button">Sign out</button></div></div>`;
    $v.querySelector('#out').addEventListener('click', async () => {
      await store.signOut();
      location.hash = '#/';
    });
    return;
  }
  $v.innerHTML = `
    <div class="panel" style="max-width:420px">
      <h1>Owner only.</h1>
      <p class="lede">Visitors can browse everything. Signing in turns on editing.</p>
      ${store.demo ? `<p class="lede">Demo mode: no Supabase connected yet, so sign-in is off.</p>` : ''}
      <form id="login" class="grid" style="display:grid;gap:12px">
        <label>Email<input name="email" type="email" autocomplete="username" required></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
        <div class="form-actions"><button class="btn primary" ${store.demo ? 'disabled' : ''}>Sign in</button></div>
      </form>
    </div>`;
  $v.querySelector('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await store.signIn(f.get('email'), f.get('password'));
      toast('Welcome back.');
      location.hash = '#/';
    } catch (err) {
      toast(err.message, true);
    }
  });
}

// ---------------------------------------------------------------- keep screen awake (iPad by the turntable)
function setupWake() {
  const btn = document.getElementById('wake');
  if (!('wakeLock' in navigator)) return; // button stays hidden
  btn.hidden = false;
  let lock = null;
  const paint = () => {
    btn.setAttribute('aria-pressed', ui.awake);
    btn.title = ui.awake ? 'Screen stays on. Tap to allow sleep.' : 'Keep the screen on';
  };
  const acquire = async () => {
    if (!ui.awake || document.visibilityState !== 'visible' || lock) return;
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => (lock = null));
    } catch {
      /* low battery mode or not allowed: fail quietly */
    }
  };
  btn.addEventListener('click', async () => {
    ui.awake = !ui.awake;
    save('crate.ui', ui);
    paint();
    if (ui.awake) {
      await acquire();
      toast(lock ? 'Screen stays on.' : 'Screen lock not available here.', !lock);
    } else {
      await lock?.release();
      lock = null;
      toast('Screen can sleep.');
    }
  });
  document.addEventListener('visibilitychange', acquire);
  paint();
  acquire();
}

// ---------------------------------------------------------------- boot
(async function boot() {
  store = await createStore();
  if (store.demo) {
    const b = document.getElementById('banner');
    b.hidden = false;
    b.innerHTML = '<b>Demo mode.</b> Sample records, read-only. Connect Supabase + Discogs to load your collection (see README).';
  }
  store.onAuth(() => {
    records = null;
    render();
  });
  window.addEventListener('hashchange', render);
  splitMQ.addEventListener('change', () => {
    $root.className = '';
    render();
  });
  setupWake();
  render();
  if ('serviceWorker' in navigator && !store.demo) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
