// Local preview: runs worker.js on Node with a SQLite-backed D1 shim.
// Usage: node dev/server.mjs [port]   (set DEV_ADMIN_USER / DEV_ADMIN_PASS for local admin login)
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../worker.js';
import { createD1 } from './d1-shim.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const publicDir = join(root, 'public');
await mkdir(join(root, 'dev', '.data'), { recursive: true });
const port = Number(process.argv[2] || 8787);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const env = {
  DB: createD1(process.env.DEV_DB || join(root, 'dev', '.data', 'local.sqlite')),
  ADMIN_USERNAME: process.env.DEV_ADMIN_USER || '',
  ADMIN_PASSWORD: process.env.DEV_ADMIN_PASS || '',
  SESSION_SECRET: process.env.DEV_ADMIN_PASS ? 'local-dev-session-secret-0123456789abcdef' : '',
  EPOD_URL: process.env.DEV_EPOD_URL || '',
  ASSETS: {
    async fetch(req) {
      let p = decodeURIComponent(new URL(req.url).pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = normalize(join(publicDir, p));
      if (!file.startsWith(publicDir)) return new Response('Forbidden', { status: 403 });
      try { return new Response(await readFile(file), { headers: { 'Content-Type': types[extname(file)] || 'application/octet-stream' } }); }
      catch { return new Response('Not found', { status: 404 }); }
    }
  }
};

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
  const r = await worker.fetch(request, env);
  const headers = {};
  r.headers.forEach((v, k) => { headers[k] = v; });
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, () => console.log(`Parcel Insight local preview on http://localhost:${port}`));
