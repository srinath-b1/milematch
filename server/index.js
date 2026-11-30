/*
 * MileMatch Node server (local / VPS / Render): static files + API + instant live updates (SSE).
 * On Netlify the same API runs as a function instead — see netlify/functions/api.mjs.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const app = require('./app');

const PUBLIC = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
};

function serveStatic(req, res, url) {
  let file = path.normalize(path.join(PUBLIC, decodeURIComponent(url.pathname)));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  if (url.pathname === '/') file = path.join(PUBLIC, 'index.html');
  fs.readFile(file, (err, buf) => {
    if (err) { file = path.join(PUBLIC, 'index.html'); buf = fs.readFileSync(file); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 1e6) { req.destroy(); reject(new Error('too large')); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const isHttps = req => req.socket.encrypted || (req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https';
const reqLike = (req, url, body) => ({
  method: req.method, url, headers: req.headers, body,
  ip: (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress,
  secure: isHttps(req),
});

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  if (config.isProd && req.headers['x-forwarded-proto'] === 'http') {
    res.writeHead(301, { Location: 'https://' + req.headers.host + req.url }); return res.end();
  }
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}'); }
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);

  if (url.pathname === '/api/events' && req.method === 'GET') {
    let user = null;
    try { user = await app.userFor(reqLike(req, url, '')); } catch (_) {}
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const client = { res, userId: user && user.id };
    app.clients.add(client);
    req.on('close', () => app.clients.delete(client));
    return;
  }

  let body = '';
  if (['POST', 'PATCH', 'PUT'].includes(req.method)) {
    try { body = await readBody(req); } catch (_) { res.writeHead(413); return res.end(); }
  }
  const out = await app.handleApi(reqLike(req, url, body));
  res.writeHead(out.status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, out.headers));
  res.end(JSON.stringify(out.body));
});

async function start() {
  app.setRealtime('sse');
  await app.ready();
  server.on('error', err => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n✖ Port ${config.port} is already in use (an old server may still be running).\n` +
        `  Stop it:   kill -9 $(lsof -ti :${config.port})\n  Or use another port:   PORT=5050 node server.js\n`);
      process.exit(1);
    }
    throw err;
  });
  server.listen(config.port, () => {
    console.log(`\n  🚚  MileMatch → http://localhost:${config.port}`);
    console.log(`      ${app.describe()}\n`);
  });
}
function shutdown() {
  console.log('Shutting down…');
  for (const c of app.clients) c.res.end();
  server.close(() => Promise.resolve(app.close()).finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

module.exports = { start, server };
