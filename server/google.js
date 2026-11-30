/*
 * Server-side maps calls.
 *  - With GOOGLE_MAPS_SERVER_KEY: Google Routes API (road route + live-traffic ETA) and Geocoding API.
 *  - Without it (free): OSRM (two servers) and Valhalla truck routing, OpenStreetMap Nominatim reverse geocoding.
 *  Route shapes are simplified with Douglas–Peucker so they stay within ~10 m of the real road.
 */
const config = require('./config');
const geo = require('../public/js/geo.js');

const cache = new Map(); // tiny TTL cache
function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.promise;
  const promise = fn().catch(e => { cache.delete(key); throw e; });
  cache.set(key, { exp: Date.now() + ttlMs, promise });
  if (cache.size > 5000) for (const [k, v] of cache) if (v.exp < Date.now()) cache.delete(k);
  return promise;
}
const k5 = p => `${(+p.lat).toFixed(5)},${(+p.lng).toFixed(5)}`;

function straightLine(from, to) {
  const d = geo.haversine([from.lat, from.lng], [to.lat, to.lng]) * 1.25;
  return { distanceKm: d, durationMin: (d / 45) * 60, provider: 'estimate' };
}
const USER_AGENT = 'MileMatch/2.0 (logistics return-load app)';
const noRoute = () => Object.assign(new Error('No drivable road route found between these points'), { status: 422 });
const shape = pts => geo.simplify(pts, 10); // Douglas–Peucker, ≤10 m from the real road

/* ---- Google Routes API (needs a key) ---- */
async function computeRoutes(from, to, { traffic = false, polyline = true, alternatives = false } = {}) {
  const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': config.googleServerKey,
      'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters' + (polyline ? ',routes.polyline.encodedPolyline' : ''),
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: +from.lat, longitude: +from.lng } } },
      destination: { location: { latLng: { latitude: +to.lat, longitude: +to.lng } } },
      travelMode: 'DRIVE',
      routingPreference: traffic ? 'TRAFFIC_AWARE' : 'TRAFFIC_UNAWARE',
      computeAlternativeRoutes: !!alternatives,
      languageCode: 'en',
      units: 'METRIC',
    }),
    signal: AbortSignal.timeout(7000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error('Google Routes API: ' + ((body.error && body.error.message) || `HTTP ${res.status}`)), { status: 502 });
  if (!body.routes || !body.routes.length) throw noRoute();
  const routes = body.routes.map(r => ({
    distanceKm: (r.distanceMeters || 0) / 1000,
    durationMin: parseFloat(r.duration || '0') / 60,
    route: polyline && r.polyline ? shape(geo.decodePolyline(r.polyline.encodedPolyline)) : null,
  }));
  return Object.assign({ routes, provider: 'google' }, routes[0]);
}

/* ---- Free road routing services (tried in order; the next one starts if one is slow or down) ---- */
async function osrmAt(base, provider, from, to, { polyline = true, alternatives = false } = {}) {
  const url = `${base}/route/v1/driving/${+from.lng},${+from.lat};${+to.lng},${+to.lat}` +
    `?overview=${polyline ? 'full' : 'false'}&geometries=geojson&alternatives=${alternatives ? 'true' : 'false'}`;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6500) });
  const j = await res.json().catch(() => ({}));
  if (j.code === 'NoRoute' || j.code === 'NoSegment') throw noRoute();
  if (j.code !== 'Ok' || !j.routes || !j.routes.length) throw new Error(provider + ' unavailable');
  const routes = j.routes.map(r => ({
    distanceKm: r.distance / 1000, durationMin: r.duration / 60,
    route: polyline ? shape(r.geometry.coordinates.map(c => [c[1], c[0]])) : null,
  }));
  return Object.assign({ routes, provider }, routes[0]);
}

/* Valhalla with the TRUCK profile (avoids roads trucks can't use). */
async function valhalla(from, to, { polyline = true, alternatives = false } = {}) {
  const q = { locations: [{ lat: +from.lat, lon: +from.lng }, { lat: +to.lat, lon: +to.lng }], costing: 'truck', units: 'kilometers', directions_type: 'none' };
  if (alternatives) q.alternates = 2;
  const res = await fetch('https://valhalla1.openstreetmap.de/route?json=' + encodeURIComponent(JSON.stringify(q)), {
    headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(7000),
  });
  const j = await res.json().catch(() => ({}));
  if (j.error_code === 442 || j.error_code === 171) throw noRoute();
  if (!j.trip) throw new Error('valhalla unavailable');
  const one = t => ({
    distanceKm: t.summary.length, durationMin: t.summary.time / 60,
    route: polyline ? shape(t.legs.flatMap(l => geo.decodePolyline(l.shape, 6))) : null,
  });
  const routes = [one(j.trip)].concat((j.alternates || []).map(a => one(a.trip)));
  return Object.assign({ routes, provider: 'valhalla-truck' }, routes[0]);
}

const FREE_ROUTERS = [
  (f, t, o) => osrmAt('https://router.project-osrm.org', 'osrm', f, t, o),
  (f, t, o) => osrmAt('https://routing.openstreetmap.de/routed-car', 'osrm-fossgis', f, t, o),
  (f, t, o) => valhalla(f, t, o),
];

/* Start the first service; if it hasn't answered in `hedgeMs`, also start the next. First valid answer wins. */
function firstRoute(from, to, opts, hedgeMs = 2500) {
  return new Promise((resolve, reject) => {
    let failed = 0, done = false, next = 0, notRoutable = 0;
    const launch = () => {
      if (done || next >= FREE_ROUTERS.length) return;
      const fn = FREE_ROUTERS[next++];
      const timer = setTimeout(launch, hedgeMs);
      fn(from, to, opts).then(r => { if (!done) { done = true; resolve(r); } }, e => {
        clearTimeout(timer);
        failed++; if (e.status === 422) notRoutable++;
        if (failed === FREE_ROUTERS.length) reject(notRoutable ? noRoute() : Object.assign(new Error('Road routing is busy right now — please try again in a minute'), { status: 503 }));
        else launch();
      });
    };
    launch();
  });
}

/*
 * Road route(s) for a trip — never a straight line. Cached 30 min so preview + publish cost one lookup.
 * Returns { routes: [{route, distanceKm, durationMin}, …alternatives], provider, ...routes[0] }
 */
function route(from, to) {
  return cached(`route:${k5(from)}:${k5(to)}`, 30 * 60e3, async () => {
    if (config.googleServerKey) return computeRoutes(from, to, { alternatives: true });
    return firstRoute(from, to, { alternatives: true });
  });
}

/* ETA from the truck to a point (cached 60 s). Google = live traffic, OSRM = typical road speeds. */
function eta(fromLoc, to, cacheKey) {
  const from = { lat: +fromLoc.lat, lng: +fromLoc.lng };
  return cached(`eta:${cacheKey}`, 60e3, async () => {
    let r;
    try {
      r = config.googleServerKey
        ? await computeRoutes(fromLoc, to, { traffic: true, polyline: false })
        : await firstRoute(fromLoc, to, { polyline: false });
    } catch (_) { r = straightLine(fromLoc, to); }
    return Object.assign(r, { from }); // the truck position this ETA was calculated from
  });
}

function shortName(s) { return String(s).split(',').slice(0, 3).map(x => x.trim()).join(', '); }

let lastNominatim = 0;
async function nominatimReverse(lat, lng, fallback) {
  const wait = Math.max(0, 1100 - (Date.now() - lastNominatim)); // usage policy: max 1 request / second
  lastNominatim = Date.now() + wait;
  if (wait) await new Promise(r => setTimeout(r, wait));
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&lat=${lat}&lon=${lng}`, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(5000),
    });
    const j = await res.json();
    return j.display_name ? shortName(j.display_name) : fallback;
  } catch (_) { return fallback; }
}

function reverseGeocode(lat, lng) {
  const fallback = `${(+lat).toFixed(4)}, ${(+lng).toFixed(4)}`;
  if (!config.googleServerKey) return cached(`rev:${(+lat).toFixed(4)},${(+lng).toFixed(4)}`, 24 * 3600e3, () => nominatimReverse(lat, lng, fallback));
  return cached(`rev:${(+lat).toFixed(4)},${(+lng).toFixed(4)}`, 24 * 3600e3, async () => {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&language=en&key=${encodeURIComponent(config.googleServerKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const j = await res.json();
    if (j.status === 'OK' && j.results.length) return shortName(j.results[0].formatted_address);
    if (j.status === 'ZERO_RESULTS') return fallback;
    throw Object.assign(new Error('Google Geocoding API: ' + (j.error_message || j.status)), { status: 502 });
  });
}

module.exports = { route, eta, reverseGeocode };
