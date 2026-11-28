// Placeholder sleeves for records without a cover: deterministic, typographic, a bit gritty.
const PALETTES = [
  ['#d94f2b', '#f2e6cf', '#1b1712'],
  ['#1f4e79', '#f2c230', '#f3ead8'],
  ['#2f5d50', '#e8d8b0', '#111'],
  ['#f2c230', '#1b1712', '#d94f2b'],
  ['#efe6d6', '#1b1712', '#c0392b'],
  ['#5b2a86', '#f5b7b1', '#f3ead8'],
  ['#111111', '#e2552d', '#efe6d6'],
  ['#b48a58', '#2a1d0e', '#f3ead8'],
];

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
const x = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function wrap(text, max) {
  const words = String(text).toUpperCase().split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > max && line) {
      lines.push(line);
      line = w;
    } else line = (line + ' ' + w).trim();
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

export function placeholderCover(r) {
  const h = hash(`${r.artist}|${r.title}`);
  const [bg, fg, ink] = PALETTES[h % PALETTES.length];
  const kind = (h >> 4) % 4;
  let art = '';
  if (kind === 0) art = `<circle cx="${200 + ((h >> 8) % 80)}" cy="${150 + ((h >> 12) % 60)}" r="${90 + ((h >> 16) % 60)}" fill="${fg}"/>`;
  else if (kind === 1) art = Array.from({ length: 7 }, (_, i) => `<rect x="0" y="${40 + i * 34}" width="400" height="${8 + ((h >> i) % 12)}" fill="${fg}"/>`).join('');
  else if (kind === 2) art = `<rect x="${30 + ((h >> 8) % 60)}" y="40" width="${160 + ((h >> 12) % 120)}" height="${160 + ((h >> 16) % 80)}" fill="${fg}" transform="rotate(${((h >> 20) % 16) - 8} 200 200)"/>`;
  else art = Array.from({ length: 5 }, (_, i) => `<circle cx="200" cy="170" r="${150 - i * 28}" fill="none" stroke="${fg}" stroke-width="${6 + (i % 2) * 8}"/>`).join('');

  const title = wrap(r.title, 14);
  const artist = wrap(r.artist, 22).slice(0, 2);
  const size = title.length > 2 ? 30 : 38;
  const tY = 400 - 28 - (title.length - 1) * (size + 2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">
  <filter id="g"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .35 0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
  <rect width="400" height="400" fill="${bg}"/>${art}
  <text x="24" y="44" font-family="Arial, Helvetica, sans-serif" font-size="17" font-weight="700" fill="${ink}" letter-spacing="1">${artist.map((l, i) => `<tspan x="24" dy="${i ? 20 : 0}">${x(l)}</tspan>`).join('')}</text>
  <text x="24" y="${tY}" font-family="'Arial Black', Arial, sans-serif" font-size="${size}" font-weight="900" fill="${ink}">${title.map((l, i) => `<tspan x="24" dy="${i ? size + 2 : 0}">${x(l)}</tspan>`).join('')}</text>
  <rect width="400" height="400" filter="url(#g)" opacity=".9"/>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
