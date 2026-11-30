/*
 * MileMatch API core — framework-free. Used by the Node server (server/index.js)
 * and by the Netlify Function (netlify/functions/api.mjs).
 */
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');
const auth = require('./auth');
const google = require('./google');
const geo = require('../public/js/geo.js');

const uid = p => p + crypto.randomBytes(9).toString('base64url');

/* ---------------------------------------------------------------- helpers */
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };

const clientIp = req => req.ip || 'unknown';

/* validation */
const str = (v, max, name, required = true) => {
  if (v == null || v === '') { if (required) fail(400, `${name} is required`); return ''; }
  if (typeof v !== 'string') fail(400, `${name} must be text`);
  v = v.trim(); if (v.length > max) fail(400, `${name} is too long`);
  return v;
};
const num = (v, min, max, name) => { v = Number(v); if (!Number.isFinite(v) || v < min || v > max) fail(400, `${name} must be between ${min} and ${max}`); return v; };
const place = (p, name) => {
  if (!p || typeof p !== 'object') fail(400, `${name} is required`);
  return { name: str(p.name, 200, name + ' name'), lat: num(p.lat, -90, 90, name + ' latitude'), lng: num(p.lng, -180, 180, name + ' longitude') };
};

/* rate limiting (in-memory, per instance) */
const buckets = new Map();
function limit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) { b = { n: 0, reset: now + windowMs }; buckets.set(key, b); }
  if (++b.n > max) fail(429, 'Too many requests — please wait a moment and try again');
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 60e3).unref();

/* ---------------------------------------------------------------- live events (SSE) */
const clients = new Set(); // { res, userId }
const involvement = new Map(); // tripId -> Set(userIds allowed to see exact location)

function push(client, obj) { client.res.write(`data: ${JSON.stringify(obj)}\n\n`); }
function broadcastState() { for (const c of clients) push(c, { t: 'state' }); }
function notify(userId, msg, kind = 'ok') { for (const c of clients) if (c.userId === userId) push(c, { t: 'notify', msg, kind }); }
setInterval(() => { for (const c of clients) c.res.write(': ping\n\n'); }, 25e3).unref();

async function refreshInvolvement(tripId) {
  const trip = await db.trips.byId(tripId);
  if (!trip) return involvement.delete(tripId);
  const ids = new Set([trip.driverId]);
  (await db.bookings.byTrip(tripId)).forEach(b => { if (['accepted', 'picked'].includes(b.status)) ids.add(b.customerId); });
  involvement.set(tripId, ids);
}
const roundLoc = l => Object.assign({}, l, { lat: +l.lat.toFixed(2), lng: +l.lng.toFixed(2), accuracy: 1000, approx: true });

/* ---------------------------------------------------------------- views of data per user */
async function stateFor(userId) {
  const [trips, bookings] = await Promise.all([db.trips.visible(userId), userId ? db.bookings.forUser(userId) : []]);
  const ids = trips.map(t => t.id);
  const [booked, locs] = await Promise.all([db.bookings.bookedTons(ids), db.locations.get(trips.filter(t => t.status === 'live').map(t => t.id))]);
  const users = new Map((await db.users.byIds([...new Set(trips.map(t => t.driverId).concat(bookings.map(b => b.customerId)))])).map(u => [u.id, u]));

  const visibleBookingsByTrip = {};
  bookings.forEach(b => (visibleBookingsByTrip[b.tripId] = visibleBookingsByTrip[b.tripId] || []).push(b));

  const outTrips = trips.map(t => {
    const mine = t.driverId === userId;
    const iBooked = (visibleBookingsByTrip[t.id] || []).some(b => b.customerId === userId && ['accepted', 'picked', 'delivered'].includes(b.status));
    const d = users.get(t.driverId) || {};
    return Object.assign({}, t, { driverName: d.name || 'Driver', phone: mine || iBooked ? d.phone : undefined, bookedT: booked[t.id] || 0 });
  });
  const tripById = new Map(trips.map(t => [t.id, t]));
  const outBookings = bookings.map(b => {
    const c = users.get(b.customerId) || {};
    const trip = tripById.get(b.tripId);
    const iAmDriver = trip && trip.driverId === userId;
    const showPhone = b.customerId === userId || (iAmDriver && ['accepted', 'picked'].includes(b.status));
    return Object.assign({}, b, { customerName: c.name || 'Shipper', phone: showPhone ? c.phone : undefined });
  });
  const outLocs = {};
  for (const [tripId, l] of Object.entries(locs)) {
    const t = tripById.get(tripId);
    const exact = !!userId && ((t && t.driverId === userId) ||
      (visibleBookingsByTrip[tripId] || []).some(b => b.customerId === userId && ['accepted', 'picked'].includes(b.status)));
    outLocs[tripId] = exact ? l : roundLoc(l);
  }
  return { trips: outTrips, bookings: outBookings, locations: outLocs };
}

/* ---------------------------------------------------------------- handlers */
const BOOKING_TRANSITIONS = {
  driver: { pending: ['accepted', 'declined'], accepted: ['picked', 'cancelled'], picked: ['delivered'] },
  customer: { pending: ['cancelled'], accepted: ['cancelled'] },
};

const routes = {
  'GET /api/config': async () => ({
    mapsKey: config.googleBrowserKey, mapId: config.googleMapId, regionCodes: config.regionCodes,
    allowSimulation: config.allowSimulation, authMode: config.authMode, minFare: config.minFare, realtime,
  }),

  'POST /api/auth/register': async ({ req, res, body }) => {
    if (config.authMode !== 'password') fail(400, 'Sign in with an SMS code instead');
    const phone = auth.normalizePhone(body.phone);
    if (!phone) fail(400, 'Enter a valid mobile number');
    limit('reg-ip:' + clientIp(req), 20, 3600e3);
    const name = str(body.name, 80, 'Name');
    const password = String(body.password || '');
    if (password.length < 6) fail(400, 'Password must be at least 6 characters');
    if (await db.users.byPhone(phone)) fail(409, 'This mobile number already has an account — sign in instead');
    const user = await db.users.create({ id: uid('u_'), phone, name, passwordHash: auth.hashPassword(password) });
    res.setHeader('Set-Cookie', auth.sessionCookie(req, auth.createToken(user.id)));
    return { user: pub(user) };
  },

  'POST /api/auth/login': async ({ req, res, body }) => {
    if (config.authMode !== 'password') fail(400, 'Sign in with an SMS code instead');
    const phone = auth.normalizePhone(body.phone);
    if (!phone) fail(400, 'Enter a valid mobile number');
    limit('login-ip:' + clientIp(req), 60, 3600e3);
    limit('login-ph:' + phone, 10, 15 * 60e3);
    const user = await db.users.byPhone(phone);
    if (!user || !auth.checkPassword(body.password, user.passwordHash)) fail(401, 'Wrong mobile number or password');
    res.setHeader('Set-Cookie', auth.sessionCookie(req, auth.createToken(user.id)));
    return { user: pub(user) };
  },

  'POST /api/auth/otp': async ({ req, body }) => {
    if (config.authMode !== 'otp') fail(400, 'Sign in with your password');
    const phone = auth.normalizePhone(body.phone);
    if (!phone) fail(400, 'Enter a valid mobile number');
    limit('otp-ip:' + clientIp(req), 20, 3600e3);
    limit('otp-ph:' + phone, 5, 15 * 60e3);
    const r = await auth.sendCode(phone);
    return { ok: true, phone, devCode: r.devCode };
  },

  'POST /api/auth/verify': async ({ req, res, body }) => {
    if (config.authMode !== 'otp') fail(400, 'Sign in with your password');
    const phone = auth.normalizePhone(body.phone);
    if (!phone) fail(400, 'Enter a valid mobile number');
    limit('verify:' + phone, 10, 15 * 60e3);
    if (!/^\d{4,8}$/.test(String(body.code || ''))) fail(400, 'Enter the code from the SMS');
    if (!(await auth.checkCode(phone, body.code))) fail(401, 'That code is wrong or expired');
    let user = await db.users.byPhone(phone);
    const isNew = !user;
    if (!user) user = await db.users.create({ id: uid('u_'), phone, name: '' });
    const token = auth.createToken(user.id);
    res.setHeader('Set-Cookie', auth.sessionCookie(req, token));
    return { user: pub(user), isNew, token };
  },

  'POST /api/auth/logout': async ({ req, res }) => { res.setHeader('Set-Cookie', auth.sessionCookie(req, '')); return { ok: true }; },

  'GET /api/me': async ({ user }) => ({ user: pub(user) }),

  'PATCH /api/me': async ({ user, body }) => {
    if (!user) fail(401, 'Please sign in');
    const patch = { name: str(body.name, 80, 'Name') };
    if (body.newPassword) {
      if (user.passwordHash && !auth.checkPassword(body.password, user.passwordHash)) fail(401, 'Current password is wrong');
      if (String(body.newPassword).length < 6) fail(400, 'New password must be at least 6 characters');
      patch.passwordHash = auth.hashPassword(body.newPassword);
    }
    const u = await db.users.update(user.id, patch);
    broadcastState();
    return { user: pub(u) };
  },

  'GET /api/state': async ({ user }) => Object.assign({ me: pub(user) }, await stateFor(user && user.id)),

  'POST /api/route': async ({ req, user, body }) => {
    if (!user) fail(401, 'Please sign in');
    limit('route:' + user.id, 60, 3600e3);
    return google.route(place(Object.assign({ name: '-' }, body.from), 'Start'), place(Object.assign({ name: '-' }, body.to), 'End'));
  },

  'GET /api/geocode/reverse': async ({ req, url }) => {
    limit('rev:' + clientIp(req), 120, 3600e3);
    const lat = num(url.searchParams.get('lat'), -90, 90, 'lat'), lng = num(url.searchParams.get('lng'), -180, 180, 'lng');
    return { name: await google.reverseGeocode(lat, lng) };
  },

  'POST /api/trips': async ({ user, body }) => {
    if (!user) fail(401, 'Please sign in');
    if (!user.name) fail(400, 'Add your name to your profile first');
    limit('trip:' + user.id, 30, 24 * 3600e3);
    const from = place(body.from, 'Start'), to = place(body.to, 'Destination');
    const departAt = new Date(body.departAt);
    if (isNaN(departAt) || departAt < Date.now() - 12 * 3600e3 || departAt > Date.now() + 60 * 864e5) fail(400, 'Departure time must be within the next 60 days');
    const all = await google.route(from, to);
    const choice = Math.max(0, Math.min((all.routes || []).length - 1, Math.floor(+body.routeIndex || 0)));
    const r = (all.routes && all.routes[choice]) || all;
    if (!r.route || r.route.length < 2) fail(503, 'Road routing is busy right now — please try again in a minute');
    const trip = {
      id: uid('t_'), driverId: user.id, status: 'scheduled', departAt: departAt.toISOString(), createdAt: Date.now(),
      from, to, truck: str(body.truck, 60, 'Truck'), capacityT: num(body.capacityT, 0.1, 60, 'Capacity'),
      rate: num(body.rate, 0.1, 100, 'Rate'), notes: str(body.notes, 200, 'Notes', false),
      route: r.route, distanceKm: r.distanceKm, durationMin: r.durationMin, routeProvider: all.provider,
    };
    const saved = await db.trips.create(trip);
    involvement.set(saved.id, new Set([user.id]));
    broadcastState();
    return { trip: saved };
  },

  'PATCH /api/trips/:id': async ({ user, params, body }) => {
    if (!user) fail(401, 'Please sign in');
    const trip = await db.trips.byId(params.id);
    if (!trip || trip.driverId !== user.id) fail(404, 'Trip not found');
    const allowed = { scheduled: ['live', 'cancelled'], live: ['completed'] }[trip.status] || [];
    if (!allowed.includes(body.status)) fail(409, `Can't change a ${trip.status} trip to ${body.status}`);
    const patch = { status: body.status };
    if (body.status === 'live') patch.startedAt = Date.now();
    if (body.status === 'completed') patch.completedAt = Date.now();
    const updated = await db.trips.update(trip.id, patch);
    if (body.status === 'cancelled') await db.bookings.updateWhere(trip.id, ['pending', 'accepted'], { status: 'cancelled', cancelledAt: Date.now() });
    if (body.status === 'live') {
      (await db.bookings.byTrip(trip.id)).filter(b => b.status === 'accepted').forEach(b => notify(b.customerId, `🚚 ${user.name} has started the trip — track it live`));
    }
    broadcastState();
    return { trip: updated };
  },

  'POST /api/bookings': async ({ user, body }) => {
    if (!user) fail(401, 'Please sign in');
    if (!user.name) fail(400, 'Add your name to your profile first');
    limit('book:' + user.id, 50, 24 * 3600e3);
    const trip = await db.trips.byId(str(body.tripId, 40, 'Trip'));
    if (!trip || !['scheduled', 'live'].includes(trip.status)) fail(404, 'This trip is no longer available');
    if (trip.driverId === user.id) fail(400, "You can't book your own trip");
    const pickup = place(body.pickup, 'Pickup'), drop = place(body.drop, 'Drop');
    const weightT = num(body.weightT, 0.05, 60, 'Weight');
    const radius = num(body.radiusKm || 25, 1, config.maxDetourKm, 'Detour radius');
    const m = geo.matchRoute(trip.route, [pickup.lat, pickup.lng], [drop.lat, drop.lng], radius);
    if (!m.ok) fail(422, 'Your pickup and drop are not along this route (in this direction)');
    if (trip.status === 'live') {
      const loc = (await db.locations.get([trip.id]))[trip.id];
      if (loc && geo.nearestOnRoute(trip.route, [loc.lat, loc.lng]).alongKm > m.pickup.alongKm - 1) fail(422, 'This truck has already passed your pickup point');
    }
    const booked = (await db.bookings.bookedTons([trip.id]))[trip.id] || 0;
    if (weightT > trip.capacityT - booked + 1e-9) fail(409, `Only ${+(trip.capacityT - booked).toFixed(2)} T of space is left on this truck`);
    const booking = {
      id: uid('b_'), tripId: trip.id, customerId: user.id, status: 'pending', createdAt: Date.now(),
      pickup, drop, goods: str(body.goods, 60, 'Goods type'), description: str(body.description, 140, 'Description', false),
      weightT, segmentKm: m.segmentKm, pickupAlongKm: m.pickup.alongKm, dropAlongKm: m.drop.alongKm,
      price: Math.round(Math.max(config.minFare, trip.rate * weightT * m.segmentKm)),
    };
    const saved = await db.bookings.create(booking);
    notify(trip.driverId, `📦 New booking request from <b>${escapeHtml(user.name)}</b> · ${weightT} T`);
    broadcastState();
    return { booking: saved };
  },

  'PATCH /api/bookings/:id': async ({ user, params, body }) => {
    if (!user) fail(401, 'Please sign in');
    const b = await db.bookings.byId(params.id);
    if (!b) fail(404, 'Booking not found');
    const trip = await db.trips.byId(b.tripId);
    const role = trip.driverId === user.id ? 'driver' : b.customerId === user.id ? 'customer' : null;
    if (!role) fail(404, 'Booking not found');
    const next = body.status;
    if (!(BOOKING_TRANSITIONS[role][b.status] || []).includes(next)) fail(409, `Can't change a ${b.status} booking to ${next}`);
    if (next === 'accepted') {
      const booked = (await db.bookings.bookedTons([trip.id]))[trip.id] || 0;
      if (b.weightT > trip.capacityT - booked + 1e-9) fail(409, 'Not enough free capacity left to accept this load');
    }
    const updated = await db.bookings.update(b.id, { status: next, [next + 'At']: Date.now() });
    await refreshInvolvement(trip.id);
    const driver = await db.users.byId(trip.driverId);
    const msgs = {
      accepted: [`✅ <b>${escapeHtml(driver.name)}</b> accepted your booking`, 'ok'],
      declined: [`${escapeHtml(driver.name)} declined your booking`, 'err'],
      picked: ['🚚 Your goods were picked up', 'ok'],
      delivered: ['🎉 Your goods were delivered', 'ok'],
    };
    if (role === 'driver' && msgs[next]) notify(b.customerId, ...msgs[next]);
    if (role === 'customer') notify(trip.driverId, `A shipper cancelled their booking`, 'err');
    broadcastState();
    return { booking: updated };
  },

  'POST /api/location': async ({ user, body }) => {
    if (!user) fail(401, 'Please sign in');
    limit('loc:' + user.id, 240, 60e3);
    const trip = await db.trips.byId(str(body.tripId, 40, 'Trip'));
    if (!trip || trip.driverId !== user.id) fail(404, 'Trip not found');
    if (trip.status !== 'live') fail(409, 'Start the trip before sharing location');
    const raw = Array.isArray(body.points) ? body.points.slice(-200) : [body];
    const pts = raw.map(p => ({
      lat: num(p.lat, -90, 90, 'lat'), lng: num(p.lng, -180, 180, 'lng'),
      speed: Math.max(0, Math.min(200, +p.speed || 0)), heading: ((+p.heading || 0) % 360 + 360) % 360,
      accuracy: Math.max(0, Math.min(1e5, +p.accuracy || 0)), ts: Math.min(Date.now(), +p.ts || Date.now()),
      source: ['gps', 'sim', 'native'].includes(p.source) ? p.source : 'gps',
    })).filter(p => p.accuracy < 2000).sort((a, b) => a.ts - b.ts);
    if (!pts.length) return { ok: true, stored: 0 };
    const last = pts[pts.length - 1];
    await db.locations.upsert(trip.id, last);
    await db.locations.addHistory(trip.id, pts);
    if (!involvement.has(trip.id)) await refreshInvolvement(trip.id);
    const allowed = involvement.get(trip.id);
    const approx = roundLoc(last);
    for (const c of clients) push(c, { t: 'loc', tripId: trip.id, loc: allowed.has(c.userId) ? last : approx });
    return { ok: true, stored: pts.length };
  },

  'GET /api/eta/:bookingId': async ({ user, params }) => {
    if (!user) fail(401, 'Please sign in');
    const b = await db.bookings.byId(params.bookingId);
    if (!b) fail(404, 'Booking not found');
    const trip = await db.trips.byId(b.tripId);
    if (b.customerId !== user.id && trip.driverId !== user.id) fail(404, 'Booking not found');
    if (trip.status !== 'live' || !['accepted', 'picked'].includes(b.status)) return { eta: null };
    const loc = (await db.locations.get([trip.id]))[trip.id];
    if (!loc) return { eta: null };
    const target = b.status === 'picked' ? b.drop : b.pickup;
    const r = await google.eta(loc, target, `${b.id}:${b.status}`);
    return { eta: { target: b.status === 'picked' ? 'drop' : 'pickup', distanceKm: r.distanceKm, durationMin: r.durationMin, provider: r.provider, from: r.from, at: Date.now() } };
  },
};

const pub = u => (u ? { id: u.id, phone: u.phone, name: u.name, createdAt: u.createdAt } : null);
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const compiled = Object.entries(routes).map(([k, fn]) => {
  const [method, pattern] = k.split(' ');
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => { keys.push(n); return '([^/]+)'; }) + '$');
  return { method, re, keys, fn };
});


/* ---------------------------------------------------------------- request entry point */
let realtime = 'sse';            // 'sse' (Node server) or 'poll' (serverless)
let initPromise = null;
const ready = () => (initPromise = initPromise || db.init().catch(e => { initPromise = null; throw e; }));

/*
 * r = { method, url: URL, headers: {lowercase: value}, ip, secure, body: string }
 * → { status, headers, body (object) }
 */
async function handleApi(r) {
  const outHeaders = {};
  const res = { setHeader: (k, v) => { outHeaders[k] = v; } };
  try {
    limit('api:' + clientIp(r), 600, 60e3);
    await ready();
    const userId = auth.userIdFrom(r);
    const user = userId ? await db.users.byId(userId) : null;
    for (const rt of compiled) {
      if (rt.method !== r.method) continue;
      const m = r.url.pathname.match(rt.re);
      if (!m) continue;
      const params = {}; rt.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      let body = {};
      if (['POST', 'PATCH', 'PUT'].includes(r.method) && r.body) {
        if (r.body.length > 1e6) fail(413, 'Request too large');
        try { body = JSON.parse(r.body); } catch (_) { fail(400, 'Invalid JSON'); }
        if (!body || typeof body !== 'object') fail(400, 'Invalid JSON');
      }
      if (r.method !== 'GET' && r.headers.origin) {
        let h = null; try { h = new URL(r.headers.origin).host; } catch (_) {}
        if (h !== r.headers.host) fail(403, 'Cross-site request blocked');
      }
      const out = await rt.fn({ req: r, res, url: r.url, params, body, user });
      return { status: 200, headers: outHeaders, body: out };
    }
    fail(404, 'Not found');
  } catch (e) {
    const known = Number.isInteger(e.status) && e.status >= 400 && e.status < 600;
    const status = known ? e.status : 500;
    if (status >= 500) console.error(e);
    return { status, headers: outHeaders, body: { error: known ? e.message : 'Something went wrong on our side' } };
  }
}

async function userFor(r) {
  await ready();
  const id = auth.userIdFrom(r);
  return id ? db.users.byId(id) : null;
}

module.exports = {
  handleApi, userFor, ready, clients,
  setRealtime: mode => { realtime = mode; },
  close: () => (db.close ? db.close() : null),
  describe: () => `storage: ${db.kind} · maps: ${config.googleBrowserKey ? 'Google' : 'OpenStreetMap (free)'} · login: ${config.authMode === 'otp' ? 'SMS code (' + config.otpProvider + ')' : 'mobile + password'}`,
};
