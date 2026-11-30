/*
 * Netlify Function: runs the whole MileMatch API.  /api/*  →  this function (see netlify.toml).
 * Live updates use short polling here (functions can't hold connections open).
 */
const app = require('../../server/app.js');
const settings = require('../../server/config.js');

app.setRealtime('poll');

const json = (statusCode, body, headers = {}) => ({
  statusCode,
  headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers),
  body: JSON.stringify(body),
});

exports.handler = async event => {
  const headers = {};
  for (const [k, v] of Object.entries(event.headers || {})) headers[k.toLowerCase()] = v;
  const host = headers['x-forwarded-host'] || headers.host || 'localhost';
  const proto = (headers['x-forwarded-proto'] || 'https').split(',')[0];
  const raw = event.rawUrl ? new URL(event.rawUrl) : null;
  // the path may arrive as /api/... or /.netlify/functions/api/...
  let pathname = (raw ? raw.pathname : event.path) || '/';
  pathname = pathname.replace(/^\/\.netlify\/functions\/api/, '/api');
  if (!pathname.startsWith('/api')) pathname = '/api' + pathname;
  const url = new URL(pathname + (raw ? raw.search : event.rawQuery ? '?' + event.rawQuery : ''), `${proto}://${host}`);
  headers.host = host;

  if (url.pathname === '/api/health') return json(200, { ok: true, missing: settings.missing });
  if (settings.missing.length) return json(500, { error: 'Server setup incomplete. In Netlify ▸ Project configuration ▸ Environment variables, add: ' + settings.missing.join(', ') });
  if (url.pathname === '/api/events') return json(404, { error: 'Live updates use polling on this host' });

  const body = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) : '';
  const out = await app.handleApi({
    method: event.httpMethod, url, headers, body,
    ip: headers['x-nf-client-connection-ip'] || (headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown',
    secure: url.protocol === 'https:',
  });
  return json(out.status, out.body, out.headers);
};
