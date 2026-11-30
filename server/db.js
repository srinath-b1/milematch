/*
 * Storage. PostgreSQL in production (DATABASE_URL), a JSON file for local development.
 * Both implement the same async interface.
 */
const fs = require('fs');
const config = require('./config');

const ACTIVE = ['accepted', 'picked'];
const OPEN_TRIP_WINDOW_MS = 2 * 24 * 3600e3; // scheduled trips stay listed until 2 days after departure

/* ------------------------------------------------------------------ JSON (dev) */
function jsonStore(file) {
  let d = { users: [], trips: [], bookings: [], locations: {} };
  try { d = Object.assign(d, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (_) {}
  let t = null;
  const save = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const tmp = file + '.tmp';
      fs.writeFile(tmp, JSON.stringify(d), err => { if (!err) fs.rename(tmp, file, () => {}); });
    }, 300);
  };
  const clone = x => (x ? JSON.parse(JSON.stringify(x)) : null);
  const patchIn = (arr, id, patch) => { const o = arr.find(x => x.id === id); if (o) { Object.assign(o, patch); save(); } return clone(o); };

  return {
    kind: 'json file',
    async init() {},
    users: {
      byPhone: async phone => clone(d.users.find(u => u.phone === phone)),
      byId: async id => clone(d.users.find(u => u.id === id)),
      byIds: async ids => clone(d.users.filter(u => ids.includes(u.id))),
      create: async u => { d.users.push(u); save(); return clone(u); },
      update: async (id, patch) => patchIn(d.users, id, patch),
    },
    trips: {
      visible: async userId => {
        const mineB = new Set(d.bookings.filter(b => b.customerId === userId).map(b => b.tripId));
        const now = Date.now();
        return clone(d.trips.filter(t =>
          (['scheduled', 'live'].includes(t.status) && new Date(t.departAt) > now - OPEN_TRIP_WINDOW_MS) ||
          (userId && t.driverId === userId) || mineB.has(t.id)
        ).sort((a, b) => new Date(a.departAt) - new Date(b.departAt)).slice(0, 500));
      },
      byId: async id => clone(d.trips.find(t => t.id === id)),
      create: async t => { d.trips.push(t); save(); return clone(t); },
      update: async (id, patch) => patchIn(d.trips, id, patch),
    },
    bookings: {
      forUser: async userId => {
        const myTrips = new Set(d.trips.filter(t => t.driverId === userId).map(t => t.id));
        return clone(d.bookings.filter(b => b.customerId === userId || myTrips.has(b.tripId)));
      },
      byTrip: async tripId => clone(d.bookings.filter(b => b.tripId === tripId)),
      bookedTons: async tripIds => {
        const out = {};
        d.bookings.forEach(b => { if (tripIds.includes(b.tripId) && ACTIVE.includes(b.status)) out[b.tripId] = (out[b.tripId] || 0) + b.weightT; });
        return out;
      },
      byId: async id => clone(d.bookings.find(b => b.id === id)),
      create: async b => { d.bookings.push(b); save(); return clone(b); },
      update: async (id, patch) => patchIn(d.bookings, id, patch),
      updateWhere: async (tripId, fromStatuses, patch) => {
        d.bookings.forEach(b => { if (b.tripId === tripId && fromStatuses.includes(b.status)) Object.assign(b, patch); }); save();
      },
    },
    locations: {
      upsert: async (tripId, loc) => { d.locations[tripId] = loc; save(); },
      get: async tripIds => { const o = {}; tripIds.forEach(id => { if (d.locations[id]) o[id] = d.locations[id]; }); return o; },
      addHistory: async () => {},
    },
  };
}

/* ------------------------------------------------------------------ PostgreSQL */
function pgStore(url) {
  let Pool;
  try { ({ Pool } = require('pg')); } catch (_) {
    console.error('✖ DATABASE_URL is set but the "pg" package is missing. Run: npm install');
    process.exit(1);
  }
  const pool = new Pool({ connectionString: url, max: +process.env.PG_POOL_SIZE || (config.serverless ? 3 : 10), idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000 });
  const q = (sql, params) => pool.query(sql, params);

  const toTrip = r => r && Object.assign({}, r.data, { id: r.id, driverId: r.driver_id, status: r.status, departAt: r.depart_at.toISOString(), createdAt: +r.created_at });
  const toBooking = r => r && Object.assign({}, r.data, { id: r.id, tripId: r.trip_id, customerId: r.customer_id, status: r.status, createdAt: +r.created_at });
  const toUser = r => r && { id: r.id, phone: r.phone, name: r.name, passwordHash: r.password_hash || undefined, createdAt: +r.created_at };
  const split = (obj, cols) => { const data = Object.assign({}, obj); cols.forEach(c => delete data[c]); return data; };
  const TRIP_COLS = ['id', 'driverId', 'status', 'departAt', 'createdAt'];
  const BOOK_COLS = ['id', 'tripId', 'customerId', 'status', 'createdAt'];

  async function patchRow(table, mapper, cols, colMap, id, patch) {
    const sets = [], vals = [id];
    const data = {};
    for (const [k, v] of Object.entries(patch)) {
      if (colMap[k]) { vals.push(k === 'departAt' ? new Date(v) : v); sets.push(`${colMap[k]} = $${vals.length}`); }
      else if (!cols.includes(k)) data[k] = v;
    }
    if (Object.keys(data).length) { vals.push(JSON.stringify(data)); sets.push(`data = data || $${vals.length}::jsonb`); }
    if (!sets.length) return null;
    const { rows } = await q(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, vals);
    return mapper(rows[0]);
  }

  return {
    kind: 'postgres',
    async init() {
      await q(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY, phone TEXT UNIQUE NOT NULL, name TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now());
        ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
        CREATE TABLE IF NOT EXISTS trips (
          id TEXT PRIMARY KEY, driver_id TEXT NOT NULL REFERENCES users(id),
          status TEXT NOT NULL, depart_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(), data JSONB NOT NULL);
        CREATE INDEX IF NOT EXISTS trips_open_idx ON trips (status, depart_at);
        CREATE INDEX IF NOT EXISTS trips_driver_idx ON trips (driver_id);
        CREATE TABLE IF NOT EXISTS bookings (
          id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id),
          customer_id TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(), data JSONB NOT NULL);
        CREATE INDEX IF NOT EXISTS bookings_trip_idx ON bookings (trip_id);
        CREATE INDEX IF NOT EXISTS bookings_customer_idx ON bookings (customer_id);
        CREATE TABLE IF NOT EXISTS locations (
          trip_id TEXT PRIMARY KEY REFERENCES trips(id), data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
        CREATE TABLE IF NOT EXISTS location_history (
          id BIGSERIAL PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id),
          lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL,
          speed REAL, heading REAL, accuracy REAL, recorded_at TIMESTAMPTZ NOT NULL);
        CREATE INDEX IF NOT EXISTS location_history_trip_idx ON location_history (trip_id, recorded_at);
      `);
    },
    users: {
      byPhone: async phone => toUser((await q('SELECT * FROM users WHERE phone = $1', [phone])).rows[0]),
      byId: async id => toUser((await q('SELECT * FROM users WHERE id = $1', [id])).rows[0]),
      byIds: async ids => (await q('SELECT * FROM users WHERE id = ANY($1)', [ids])).rows.map(toUser),
      create: async u => toUser((await q('INSERT INTO users (id, phone, name, password_hash) VALUES ($1, $2, $3, $4) RETURNING *', [u.id, u.phone, u.name || '', u.passwordHash || null])).rows[0]),
      update: async (id, patch) => toUser((await q(`UPDATE users SET name = COALESCE(NULLIF($2, ''), name), password_hash = COALESCE(NULLIF($3, ''), password_hash) WHERE id = $1 RETURNING *`, [id, patch.name || null, patch.passwordHash || null])).rows[0]),
    },
    trips: {
      visible: async userId => (await q(`
        SELECT * FROM trips
        WHERE (status IN ('scheduled','live') AND depart_at > now() - interval '2 days')
           OR driver_id = $1
           OR id IN (SELECT trip_id FROM bookings WHERE customer_id = $1)
        ORDER BY depart_at LIMIT 500`, [userId || ''])).rows.map(toTrip),
      byId: async id => toTrip((await q('SELECT * FROM trips WHERE id = $1', [id])).rows[0]),
      create: async t => toTrip((await q(
        'INSERT INTO trips (id, driver_id, status, depart_at, data) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [t.id, t.driverId, t.status, new Date(t.departAt), JSON.stringify(split(t, TRIP_COLS))])).rows[0]),
      update: (id, patch) => patchRow('trips', toTrip, TRIP_COLS, { status: 'status', departAt: 'depart_at' }, id, patch),
    },
    bookings: {
      forUser: async userId => (await q(`
        SELECT b.* FROM bookings b JOIN trips t ON t.id = b.trip_id
        WHERE b.customer_id = $1 OR t.driver_id = $1
        ORDER BY b.created_at DESC LIMIT 500`, [userId])).rows.map(toBooking),
      byTrip: async tripId => (await q('SELECT * FROM bookings WHERE trip_id = $1', [tripId])).rows.map(toBooking),
      bookedTons: async tripIds => {
        const { rows } = await q(`SELECT trip_id, SUM((data->>'weightT')::numeric) AS tons FROM bookings
          WHERE trip_id = ANY($1) AND status = ANY($2) GROUP BY trip_id`, [tripIds, ACTIVE]);
        const o = {}; rows.forEach(r => (o[r.trip_id] = +r.tons)); return o;
      },
      byId: async id => toBooking((await q('SELECT * FROM bookings WHERE id = $1', [id])).rows[0]),
      create: async b => toBooking((await q(
        'INSERT INTO bookings (id, trip_id, customer_id, status, data) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [b.id, b.tripId, b.customerId, b.status, JSON.stringify(split(b, BOOK_COLS))])).rows[0]),
      update: (id, patch) => patchRow('bookings', toBooking, BOOK_COLS, { status: 'status' }, id, patch),
      updateWhere: async (tripId, fromStatuses, patch) => {
        await q(`UPDATE bookings SET status = $3, data = data || $4::jsonb WHERE trip_id = $1 AND status = ANY($2)`,
          [tripId, fromStatuses, patch.status, JSON.stringify(split(patch, ['status']))]);
      },
    },
    locations: {
      upsert: async (tripId, loc) => {
        await q(`INSERT INTO locations (trip_id, data, updated_at) VALUES ($1, $2, now())
          ON CONFLICT (trip_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [tripId, JSON.stringify(loc)]);
      },
      get: async tripIds => {
        const { rows } = await q('SELECT trip_id, data FROM locations WHERE trip_id = ANY($1)', [tripIds]);
        const o = {}; rows.forEach(r => (o[r.trip_id] = r.data)); return o;
      },
      addHistory: async (tripId, pts) => {
        if (!pts.length) return;
        const vals = [], rows = [];
        pts.forEach(p => {
          vals.push(tripId, p.lat, p.lng, p.speed, p.heading, p.accuracy, new Date(p.ts));
          const n = vals.length;
          rows.push(`($${n - 6},$${n - 5},$${n - 4},$${n - 3},$${n - 2},$${n - 1},$${n})`);
        });
        await q(`INSERT INTO location_history (trip_id, lat, lng, speed, heading, accuracy, recorded_at) VALUES ${rows.join(',')}`, vals);
      },
    },
    close: () => pool.end(),
  };
}

const db = config.databaseUrl ? pgStore(config.databaseUrl) : jsonStore(config.serverless ? '/tmp/milematch-data.json' : config.dataFile);
db.ACTIVE = ACTIVE;
module.exports = db;
