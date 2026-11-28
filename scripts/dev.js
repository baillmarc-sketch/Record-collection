// Local dev server: serves public/ and runs api/*.js like Vercel does.
// Without Supabase env vars the app runs in demo mode.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const port = Number(process.env.PORT || 3000);

// Minimal .env loader
for (const f of ['.env.local', '.env']) {
  const p = path.join(root, f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png' };

function wrapRes(res) {
  res.status = (c) => ((res.statusCode = c), res);
  res.json = (o) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(o));
  };
  return res;
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    try {
      if (url.pathname.startsWith('/api/')) {
        const file = path.join(root, url.pathname.replace(/\/$/, '') + '.js');
        if (!file.startsWith(path.join(root, 'api')) || !existsSync(file)) return wrapRes(res).status(404).json({ error: 'Not found' });
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const raw = Buffer.concat(chunks).toString();
        req.query = Object.fromEntries(url.searchParams);
        req.body = raw && (req.headers['content-type'] || '').includes('json') ? JSON.parse(raw) : raw;
        const mod = await import(pathToFileURL(file).href);
        return await mod.default(req, wrapRes(res));
      }
      let file = path.join(root, 'public', decodeURIComponent(url.pathname));
      if (!file.startsWith(path.join(root, 'public'))) return res.writeHead(403).end();
      if ((await stat(file).catch(() => null))?.isDirectory()) file = path.join(file, 'index.html');
      const body = await readFile(file).catch(() => null);
      if (!body) return res.writeHead(404).end('Not found');
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) wrapRes(res).status(500).json({ error: e.message });
    }
  })
  .listen(port, () => console.log(`CRATE on http://localhost:${port}`));
