import http from 'node:http';
import { stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT =
  process.env.PORT !== undefined &&
  process.env.PORT !== '' &&
  Number.isFinite(Number(process.env.PORT)) &&
  Number(process.env.PORT) >= 0
    ? Number(process.env.PORT)
    : 4173;
const HOST = process.env.HOST || '127.0.0.1';
const MOUNT_BASE = '/WeatherAppTest-';
const MOUNT_PREFIX = `${MOUNT_BASE}/`;
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

const BLOCKED_SEGMENTS_RE = /(^|\/)(\.git|\.agents|node_modules)(\/|$)/i;

function sendPlain(res, statusCode, body, extraHeaders = {}) {
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  return buf;
}

const server = http.createServer(async (req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    const buf = sendPlain(res, 405, '405 Method Not Allowed', { Allow: 'GET, HEAD' });
    res.end(buf);
    return;
  }

  const rawUrl = req.url || '/';
  if (!rawUrl.startsWith('/') || rawUrl.startsWith('//')) {
    const buf = sendPlain(res, 400, '400 Bad Request');
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  const rawPathOnly = rawUrl.split('?')[0].split('#')[0];

  // Block raw traversal sequences before URL normalization collapses them
  if (/(^|\/)\.\.(\/|$)|%2e%2e/i.test(rawPathOnly)) {
    const buf = sendPlain(res, 403, '403 Forbidden: path traversal rejected');
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  const addr = server.address();
  const activePort = addr && typeof addr === 'object' ? addr.port : PORT;
  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl, `http://${HOST}:${activePort}`);
  } catch {
    const buf = sendPlain(res, 400, '400 Bad Request');
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  const pathname = parsedUrl.pathname;

  // Healthcheck endpoint for Playwright webServer
  if (pathname === '/healthz') {
    const buf = sendPlain(res, 200, 'ok');
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  // Canonical GitHub Pages trailing-slash redirect
  if (pathname === MOUNT_BASE) {
    const search = parsedUrl.search || '';
    res.writeHead(301, {
      Location: `${MOUNT_PREFIX}${search}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end();
    return;
  }

  // Strictly enforce subpath mounting: anything outside /WeatherAppTest-/ is 404
  if (!pathname.startsWith(MOUNT_PREFIX)) {
    const buf = sendPlain(res, 404, '404 Not Found: outside /WeatherAppTest-/ subpath');
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  let relEncoded = pathname.slice(MOUNT_PREFIX.length);
  let rel;
  try {
    rel = decodeURIComponent(relEncoded);
  } catch {
    const buf = sendPlain(res, 400, '400 Bad Request: malformed URI');
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  if (rel.includes('\0') || /(^|\/)\.\.(\/|$)/.test(rel)) {
    const buf = sendPlain(res, 403, '403 Forbidden');
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  if (rel === '' || rel.endsWith('/')) {
    rel += 'index.html';
  }

  // Normalize forward slashes for segment checking
  const normalizedRel = rel.replace(/\\/g, '/');
  if (BLOCKED_SEGMENTS_RE.test(normalizedRel)) {
    const buf = sendPlain(res, 404, '404 Not Found');
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  const filePath = path.resolve(ROOT_DIR, rel);
  if (filePath !== ROOT_DIR && !filePath.startsWith(ROOT_DIR + path.sep)) {
    const buf = sendPlain(res, 403, '403 Forbidden');
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  let targetPath = filePath;
  let info;
  try {
    info = await stat(targetPath);
    if (info.isDirectory()) {
      targetPath = path.join(targetPath, 'index.html');
      info = await stat(targetPath);
    }
    if (!info.isFile()) {
      const buf = sendPlain(res, 404, '404 Not Found');
      res.end(method === 'HEAD' ? undefined : buf);
      return;
    }
  } catch {
    const buf = sendPlain(res, 404, '404 Not Found');
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  const ext = path.extname(targetPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  if (method === 'HEAD') {
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end();
    return;
  }

  try {
    const data = await readFile(targetPath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  } catch {
    const buf = sendPlain(res, 500, '500 Internal Server Error');
    res.end(buf);
  }
});

server.listen(PORT, HOST, () => {
  const addr = server.address();
  const listeningPort = addr && typeof addr === 'object' ? addr.port : PORT;
  console.log(`Subpath server listening at http://${HOST}:${listeningPort}${MOUNT_PREFIX}`);
});

function shutdown() {
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
