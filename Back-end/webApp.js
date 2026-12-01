import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fail } from './http.js';
import { guardTraffic } from './traffic.js';

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
const compressible = new Set(['.html', '.js', '.css', '.svg', '.json']);
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

// Serves the built frontend from this process when there is no Nginx in front
// (Render demo). Only files listed at startup can be requested.
export function createWebApp(directory) {
  const root = resolve(directory);
  const files = new Map();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(`/${relative(root, path).split(sep).join('/')}`, { path });
  }
  if (!files.has('/index.html')) throw new Error('WEB_DIR must contain index.html.');

  /** Returns false for API requests, which the route handler must answer. */
  return (req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/api' || path.startsWith('/api/')) return false;
    guardTraffic(req, res);
    if (!['GET', 'HEAD'].includes(req.method)) throw fail(405, 'method_not_allowed', 'Bu usul qo‘llanmaydi.');
    const known = files.get(path);
    if (!known && path.startsWith('/assets/')) throw fail(404, 'not_found', 'Fayl topilmadi.');
    const file = known ?? files.get('/index.html');
    file.body ??= readFileSync(file.path);
    const extension = extname(file.path);
    const canCompress = compressible.has(extension);
    const gzip = canCompress && (req.headers['accept-encoding'] ?? '').includes('gzip');
    if (gzip) file.gzip ??= gzipSync(file.body);
    const body = gzip ? file.gzip : file.body;
    res.writeHead(200, {
      'Content-Type': types[extension] ?? 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()',
      ...(canCompress ? { Vary: 'Accept-Encoding' } : {}),
      ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
      ...(process.env.NODE_ENV === 'production' ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
}
