// Üretim sunucusu: dist/ klasörünü sunar. Bağımlılık yok (Railway için).
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), 'dist');
const port = Number(process.env.PORT) || 4173;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function resolveFile(urlPath) {
  let p;
  try {
    p = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  const full = normalize(join(root, p));
  if (full !== root && !full.startsWith(root + sep)) return null; // klasör dışına çıkma
  try {
    const st = statSync(full);
    if (st.isFile()) return { full, size: st.size };
    if (st.isDirectory()) {
      const idx = join(full, 'index.html');
      const s2 = statSync(idx);
      if (s2.isFile()) return { full: idx, size: s2.size };
    }
  } catch {
    /* yok */
  }
  return null;
}

createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  // Sayfalar hash ile yönlendirildiği için bilinmeyen yollar ana sayfaya düşer.
  const file = resolveFile(req.url || '/') ?? resolveFile('/index.html');
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Bulunamadı');
    return;
  }
  const ext = extname(file.full).toLowerCase();
  const hashed = file.full.includes(`${sep}assets${sep}`);
  res.writeHead(200, {
    'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    'Content-Length': file.size,
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file.full).pipe(res);
}).listen(port, '0.0.0.0', () => {
  console.log(`BALTools http://0.0.0.0:${port}`);
});
