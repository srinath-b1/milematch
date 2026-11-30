/* Phone-number login with one-time codes, and signed session cookies. */
const crypto = require('crypto');
const config = require('./config');

const COOKIE = 'mm_session';

/* ---------- sessions (HMAC-signed, stateless) ---------- */
const b64 = s => Buffer.from(s).toString('base64url');
const sign = s => crypto.createHmac('sha256', config.sessionSecret).update(s).digest('base64url');

function createToken(userId) {
  const body = b64(JSON.stringify({ uid: userId, exp: Date.now() + config.sessionDays * 864e5 }));
  return `${body}.${sign(body)}`;
}
function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = sign(body);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p.uid : null;
  } catch (_) { return null; }
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(c => { const i = c.indexOf('='); if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); });
  return out;
}
function userIdFrom(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return verifyToken(h.slice(7));
  return verifyToken(parseCookies(req)[COOKIE]);
}
function isHttps(req) { return !!req.secure; }
function sessionCookie(req, token) {
  const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${token ? config.sessionDays * 86400 : 0}`];
  if (isHttps(req)) parts.push('Secure');
  return parts.join('; ');
}

/* ---------- phone numbers ---------- */
function normalizePhone(input) {
  let s = String(input || '').replace(/[^\d+]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (!s.startsWith('+')) {
    s = s.replace(/^0+/, '');
    if (s.length === 10) s = '+' + config.defaultCountryCode + s;
    else s = '+' + s;
  }
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}

/* ---------- OTP providers ---------- */
const devCodes = new Map(); // phone -> { hash, exp, tries }
const hashCode = (phone, code) => crypto.createHmac('sha256', config.sessionSecret).update(phone + ':' + code).digest('hex');

const providers = {
  console: {
    async send(phone) {
      const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
      devCodes.set(phone, { hash: hashCode(phone, code), exp: Date.now() + 10 * 60e3, tries: 0 });
      console.log(`📱 OTP for ${phone}: ${code}`);
      return { devCode: config.isProd ? undefined : code };
    },
    async check(phone, code) {
      const e = devCodes.get(phone);
      if (!e || e.exp < Date.now()) return false;
      if (++e.tries > 5) { devCodes.delete(phone); return false; }
      const ok = crypto.timingSafeEqual(Buffer.from(e.hash), Buffer.from(hashCode(phone, String(code))));
      if (ok) devCodes.delete(phone);
      return ok;
    },
  },
  twilio: {
    async call(path, form) {
      const { sid, token, verifySid } = config.twilio;
      const res = await fetch(`https://verify.twilio.com/v2/Services/${verifySid}/${path}`, {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form),
        signal: AbortSignal.timeout(10000),
      });
      const j = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, j };
    },
    async send(phone) {
      const r = await this.call('Verifications', { To: phone, Channel: 'sms' });
      if (!r.ok) throw Object.assign(new Error('Could not send the SMS code. ' + (r.j.message || '')), { status: 502 });
      return {};
    },
    async check(phone, code) {
      const r = await this.call('VerificationCheck', { To: phone, Code: String(code) });
      return r.ok && r.j.status === 'approved';
    },
  },
};

function otp() {
  const p = providers[config.otpProvider];
  if (!p) throw new Error('Unknown OTP_PROVIDER ' + config.otpProvider);
  return p;
}

/* ---------- passwords (scrypt) ---------- */
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function checkPassword(pw, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, salt, hash] = stored.split('$');
  const expected = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), expected.length);
  return crypto.timingSafeEqual(got, expected);
}

module.exports = { hashPassword, checkPassword, createToken, userIdFrom, sessionCookie, normalizePhone, sendCode: ph => otp().send(ph), checkCode: (ph, c) => otp().check(ph, c) };
