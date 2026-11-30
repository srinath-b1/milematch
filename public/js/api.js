/*
 * API client: REST calls, state snapshot, live updates.
 *  - realtime "sse":  instant updates pushed by the Node server.
 *  - realtime "poll": quick automatic refreshes (Netlify / serverless hosting).
 */
(function () {
  const listeners = new Set();
  let state = { me: null, trips: [], bookings: [], locations: {} };
  let config = null, es = null, refetchTimer = null, pollTimer = null, refreshing = null;
  let pollHint = () => false; // app tells us when something is moving (faster refresh)

  async function req(method, path, body) {
    let r;
    try {
      r = await fetch(path, {
        method, credentials: 'same-origin',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (_) { const e = new Error('You appear to be offline'); e.offline = true; throw e; }
    let j = {};
    try { j = await r.json(); } catch (_) {}
    if (!r.ok) { const e = new Error(j.error || `Request failed (${r.status})`); e.status = r.status; throw e; }
    if (method !== 'GET' && polling() && path !== '/api/location') scheduleRefresh(150);
    return j;
  }

  const polling = () => config && config.realtime === 'poll';
  const emit = a => listeners.forEach(fn => { try { fn(state, a); } catch (e) { console.error(e); } });

  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const next = await req('GET', '/api/state');
      const prev = state;
      // keep a newer position we already have (e.g. the driver's own phone) over an older server copy
      for (const [id, l] of Object.entries(prev.locations || {})) {
        const n = next.locations[id];
        if (n && l && l.ts > n.ts && !l.approx) next.locations[id] = l;
      }
      state = next;
      if (polling()) diffNotify(prev, next);
      emit({ type: 'SYNC' });
    })().finally(() => { refreshing = null; });
    return refreshing;
  }
  function scheduleRefresh(ms = 250) { clearTimeout(refetchTimer); refetchTimer = setTimeout(() => refresh().catch(() => {}), ms); }

  /* ---- instant updates (Node server) ---- */
  function connect() {
    if (polling()) return startPolling();
    if (es) es.close();
    es = new EventSource('/api/events');
    let opened = false;
    es.onopen = () => { if (opened) scheduleRefresh(); opened = true; };
    es.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m.t === 'state') scheduleRefresh();
      else if (m.t === 'loc') setLocation(m.tripId, m.loc);
      else if (m.t === 'notify') emit({ type: 'NOTIFY', msg: m.msg, kind: m.kind });
    };
  }

  /* ---- refresh-based updates (Netlify) ---- */
  function startPolling() {
    clearTimeout(pollTimer);
    const tick = async () => {
      if (!document.hidden) { try { await refresh(); } catch (_) {} }
      pollTimer = setTimeout(tick, document.hidden ? 30000 : pollHint() ? 4000 : 12000);
    };
    pollTimer = setTimeout(tick, 4000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && polling()) scheduleRefresh(50); });

  // Without push events, work out the notifications by comparing snapshots.
  function diffNotify(prev, next) {
    const me = next.me;
    if (!me || !prev || !prev.me || prev.me.id !== me.id) return;
    const before = new Map(prev.bookings.map(b => [b.id, b]));
    const tripOf = id => next.trips.find(t => t.id === id) || {};
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    next.bookings.forEach(b => {
      const old = before.get(b.id), t = tripOf(b.tripId);
      if (!old) {
        if (t.driverId === me.id && b.customerId !== me.id) emit({ type: 'NOTIFY', msg: `📦 New booking request from <b>${esc(b.customerName)}</b> · ${b.weightT} T`, kind: 'ok' });
        return;
      }
      if (old.status === b.status) return;
      if (b.customerId === me.id) {
        const msg = {
          accepted: [`✅ <b>${esc(t.driverName)}</b> accepted your booking`, 'ok'],
          declined: [`${esc(t.driverName)} declined your booking`, 'err'],
          picked: ['🚚 Your goods were picked up', 'ok'],
          delivered: ['🎉 Your goods were delivered', 'ok'],
        }[b.status];
        if (msg) emit({ type: 'NOTIFY', msg: msg[0], kind: msg[1] });
      } else if (t.driverId === me.id && b.status === 'cancelled') emit({ type: 'NOTIFY', msg: 'A shipper cancelled their booking', kind: 'err' });
    });
    const tripBefore = new Map(prev.trips.map(t => [t.id, t]));
    next.trips.forEach(t => {
      const old = tripBefore.get(t.id);
      if (old && old.status !== 'live' && t.status === 'live' && next.bookings.some(b => b.tripId === t.id && b.customerId === me.id && b.status === 'accepted')) {
        emit({ type: 'NOTIFY', msg: `🚚 ${esc(t.driverName)} has started the trip — track it live`, kind: 'ok' });
      }
    });
  }

  function setLocation(tripId, loc) {
    state.locations = Object.assign({}, state.locations, { [tripId]: loc });
    emit({ type: 'LOCATION', tripId });
  }

  async function init() {
    config = await req('GET', '/api/config');
    await refresh();
    connect();
  }

  window.MMApi = {
    init, refresh, connect, req, setLocation,
    get: () => state, me: () => state.me, config: () => config,
    setPollHint: fn => { pollHint = fn; },
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
  };
})();
