/* Geo math shared by the browser and the server: distances, route matching, polyline decoding. */
(function (root) {
  const R = 6371;
  const rad = d => (d * Math.PI) / 180;

  function haversine(a, b) {
    const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  function bearing(a, b) {
    const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
    const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  function cumulative(route) {
    const out = [0];
    for (let i = 1; i < route.length; i++) out.push(out[i - 1] + haversine(route[i - 1], route[i]));
    return out;
  }

  /* nearest point on the route to p: { index, distKm, alongKm } */
  function nearestOnRoute(route, p, cum) {
    cum = cum || cumulative(route);
    if (route.length === 1) return { index: 0, distKm: haversine(route[0], p), alongKm: 0 };
    let best = { index: 0, distKm: Infinity, alongKm: 0 };
    const kx = Math.cos(rad(p[0])) * 111.32, ky = 110.57;
    for (let i = 0; i < route.length - 1; i++) {
      const a = route[i], b = route[i + 1];
      const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky;
      const bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const cx = ax + t * dx, cy = ay + t * dy, d = Math.sqrt(cx * cx + cy * cy);
      if (d < best.distKm) best = { index: i, distKm: d, alongKm: cum[i] + t * (cum[i + 1] - cum[i]) };
    }
    return best;
  }

  function pointAt(route, km, cum) {
    cum = cum || cumulative(route);
    if (km <= 0) return { p: route[0], heading: bearing(route[0], route[1] || route[0]) };
    for (let i = 1; i < route.length; i++) {
      if (cum[i] >= km) {
        const t = (km - cum[i - 1]) / (cum[i] - cum[i - 1] || 1e-9);
        const a = route[i - 1], b = route[i];
        return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], heading: bearing(a, b) };
      }
    }
    const n = route.length;
    return { p: route[n - 1], heading: bearing(route[Math.max(0, n - 2)], route[n - 1]) };
  }

  /* Does this route serve pickup → drop (both within radiusKm, pickup before drop)? */
  function matchRoute(route, pickup, drop, radiusKm) {
    const cum = cumulative(route);
    const a = nearestOnRoute(route, pickup, cum);
    const b = nearestOnRoute(route, drop, cum);
    const ok = a.distKm <= radiusKm && b.distKm <= radiusKm && b.alongKm > a.alongKm;
    return { ok, pickup: a, drop: b, segmentKm: Math.max(0, b.alongKm - a.alongKm), detourKm: a.distKm + b.distKm };
  }

  function thin(route, minKm) {
    if (route.length < 3) return route.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]);
    const out = [route[0]];
    let last = route[0];
    for (let i = 1; i < route.length - 1; i++) if (haversine(last, route[i]) >= minKm) { out.push(route[i]); last = route[i]; }
    out.push(route[route.length - 1]);
    return out.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]);
  }

  /*
   * Ramer–Douglas–Peucker simplification: removes only points that lie within `tolM` metres
   * of the line between their neighbours, so every real bend in the road is kept.
   */
  function simplify(route, tolM = 10, maxPoints = 4000) {
    if (route.length < 3) return route.map(p => [+(+p[0]).toFixed(5), +(+p[1]).toFixed(5)]);
    const lat0 = rad(route[0][0]), kx = Math.cos(lat0) * 111320, ky = 110540;
    const xy = route.map(p => [p[1] * kx, p[0] * ky]);
    const run = tol => {
      const keep = new Uint8Array(route.length); keep[0] = keep[route.length - 1] = 1;
      const stack = [[0, route.length - 1]];
      while (stack.length) {
        const [a, b] = stack.pop();
        const [ax, ay] = xy[a], [bx, by] = xy[b];
        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
        let maxD = -1, idx = -1;
        for (let i = a + 1; i < b; i++) {
          const [px, py] = xy[i];
          let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
          t = Math.max(0, Math.min(1, t));
          const ex = ax + t * dx - px, ey = ay + t * dy - py, d = ex * ex + ey * ey;
          if (d > maxD) { maxD = d; idx = i; }
        }
        if (idx > 0 && maxD > tol * tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
      }
      const out = [];
      for (let i = 0; i < route.length; i++) if (keep[i]) out.push([+route[i][0].toFixed(5), +route[i][1].toFixed(5)]);
      return out;
    };
    let tol = tolM, out = run(tol);
    while (out.length > maxPoints) { tol *= 1.6; out = run(tol); } // very long routes: stay light for phones
    return out;
  }

  /* Encoded polyline (Google precision 5, Valhalla precision 6) → [[lat,lng],…] */
  function decodePolyline(str, precision = 5) {
    const f = Math.pow(10, precision);
    const pts = [];
    let i = 0, lat = 0, lng = 0;
    while (i < str.length) {
      for (const k of [0, 1]) {
        let shift = 0, result = 0, b;
        do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
        const d = result & 1 ? ~(result >> 1) : result >> 1;
        if (k === 0) lat += d; else lng += d;
      }
      pts.push([lat / f, lng / f]);
    }
    return pts;
  }

  const api = { haversine, bearing, cumulative, nearestOnRoute, pointAt, matchRoute, thin, simplify, decodePolyline };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MMGeo = api;
})(this);
