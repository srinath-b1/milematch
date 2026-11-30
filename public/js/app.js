/* MileMatch — front-end app (vanilla JS + Google Maps). */
(function () {
  'use strict';

  /* ---------- utils ---------- */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');
  const fkm = n => (n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString('en-IN')) + ' km';
  const dur = min => { const h = Math.floor(min / 60), m = Math.round(min % 60); return h ? `${h}h ${m}m` : `${Math.max(1, m)} min`; };
  const city = s => esc(String(s || '').split(',')[0]);
  const rest = s => esc(String(s || '').split(',').slice(1).join(',').trim());
  const initials = n => (n || '?').split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
  function when(iso) {
    const d = new Date(iso), today = new Date(), tm = new Date(); tm.setDate(today.getDate() + 1);
    const t = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    if (d.toDateString() === today.toDateString()) return 'Today, ' + t;
    if (d.toDateString() === tm.toDateString()) return 'Tomorrow, ' + t;
    return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + t;
  }
  function ago(ts) {
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 5) return 'just now'; if (s < 60) return s + 's ago'; if (s < 3600) return Math.round(s / 60) + 'm ago';
    return Math.round(s / 3600) + 'h ago';
  }
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
  };

  const ICON = {
    target: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" class="f"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/></svg>',
    gps: '<svg viewBox="0 0 24 24"><path d="M3 11l18-8-8 18-2-8z"/></svg>',
    truck: '<svg viewBox="0 0 24 24"><path d="M2 6h12v10H2zM14 10h4l4 4v2h-8z"/><circle cx="6" cy="18" r="2" class="f"/><circle cx="18" cy="18" r="2" class="f"/></svg>',
    phone: '<svg viewBox="0 0 24 24"><path d="M5 3h4l2 5-3 2a12 12 0 006 6l2-3 5 2v4a2 2 0 01-2 2A18 18 0 013 5a2 2 0 012-2z"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    box: '<svg viewBox="0 0 24 24"><path d="M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10"/></svg>',
    route: '<svg viewBox="0 0 24 24"><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H16a3.5 3.5 0 000-7H8a3.5 3.5 0 010-7h7.5"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" class="f"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" class="f"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M4 12l5 5L20 6"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    follow: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" class="f"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/></svg>',
    lock: '<svg viewBox="0 0 24 24"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/></svg>',
  };

  const TRUCKS = [
    { name: 'Tata Ace · 7ft', cap: 1 }, { name: 'Bolero Pickup · 8ft', cap: 1.5 }, { name: 'LCV · 14ft', cap: 4 },
    { name: 'Eicher · 17ft', cap: 7 }, { name: 'Eicher · 19ft', cap: 9 }, { name: 'Taurus · 22ft', cap: 12 },
    { name: 'Container · 32ft MXL', cap: 16 }, { name: 'Trailer · 40ft', cap: 25 },
  ];
  const GOODS = ['General goods', 'Furniture & household', 'Electronics', 'FMCG / packaged food', 'Agricultural produce', 'Construction material', 'Textiles & garments', 'Machinery & parts', 'Other'];

  const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  let role = store.get('mm.role', 'shipper');

  /* ---------- state helpers ---------- */
  const S = () => MMApi.get();
  const me = () => S().me;
  const CFG = () => MMApi.config() || {};
  const tripById = id => S().trips.find(t => t.id === id);
  const bookingsFor = id => S().bookings.filter(b => b.tripId === id);
  const availT = t => Math.max(0, +(t.capacityT - (t.bookedT || 0)).toFixed(2));
  const cumCache = new Map();
  const cumOf = t => { const k = t.id + ':' + t.route.length; if (!cumCache.has(k)) cumCache.set(k, MMGeo.cumulative(t.route)); return cumCache.get(k); };
  const totalKm = t => { const c = cumOf(t); return c[c.length - 1]; };
  const locOf = t => (t && t.status === 'live' ? S().locations[t.id] || null : null);
  function progressOf(t, loc) {
    if (!loc) return null;
    const cum = cumOf(t), total = cum[cum.length - 1];
    const n = MMGeo.nearestOnRoute(t.route, [loc.lat, loc.lng], cum);
    return { doneKm: n.alongKm, leftKm: Math.max(0, total - n.alongKm), totalKm: total, pct: Math.min(100, (n.alongKm / total) * 100), offKm: n.distKm };
  }
  const avgSpeed = t => (t.durationMin ? Math.max(20, t.distanceKm / (t.durationMin / 60)) : 45);
  const priceFor = (t, w, seg) => Math.round(Math.max(CFG().minFare || 500, t.rate * w * seg));

  async function call(method, path, body, okMsg) {
    try {
      const r = await MMApi.req(method, path, body);
      if (okMsg) toast(okMsg, 'ok');
      return r;
    } catch (e) {
      if (e.status === 401) loginModal('Please sign in to continue.');
      else toast(esc(e.message), 'err');
      throw e;
    }
  }

  /* ---------- toasts & modal ---------- */
  function toast(msg, type = 'info') {
    const el = document.createElement('div');
    el.className = 'toast toast-' + type; el.innerHTML = msg;
    $('#toasts').append(el);
    requestAnimationFrame(() => el.classList.add('in'));
    setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); }, 4500);
  }
  function openModal(html, mount) {
    const m = $('#modal'); $('#modalBody').innerHTML = html; m.hidden = false;
    requestAnimationFrame(() => m.classList.add('open'));
    $$('[data-close]', m).forEach(b => (b.onclick = closeModal));
    if (mount) mount($('#modalBody'));
  }
  function closeModal() { const m = $('#modal'); m.classList.remove('open'); setTimeout(() => { m.hidden = true; $('#modalBody').innerHTML = ''; $('#modalBody').className = 'modal'; }, 200); }
  $('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });

  /* ---------- sign in with phone + OTP ---------- */
  function loginModal(reason, then) {
    if ((CFG().authMode || 'password') === 'password') return passwordLogin(reason, then);
    let phone = '';
    const stepPhone = () => openModal(`
      <button class="modal-x" data-close aria-label="Close">×</button>
      <span class="kicker">${ICON.lock} Secure sign in</span>
      <h3>Sign in with your mobile</h3>
      <p class="muted">${esc(reason || 'We’ll text you a 6-digit code. No password needed.')}</p>
      <form id="lf" class="form">
        <label class="lbl">Mobile number<input name="phone" type="tel" inputmode="tel" required placeholder="98xxx xxx10" autocomplete="tel" value="${esc(phone)}"></label>
        <div class="modal-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" id="go">Send code</button></div>
      </form>`, el => {
      $('input', el).focus();
      $('#lf', el).onsubmit = async e => {
        e.preventDefault();
        const btn = $('#go', el); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Sending…';
        try {
          const r = await MMApi.req('POST', '/api/auth/otp', { phone: e.target.phone.value });
          phone = r.phone; stepCode(r.devCode);
        } catch (err) { toast(esc(err.message), 'err'); btn.disabled = false; btn.textContent = 'Send code'; }
      };
    });
    const stepCode = devCode => openModal(`
      <button class="modal-x" data-close aria-label="Close">×</button>
      <h3>Enter the code</h3>
      <p class="muted">Sent by SMS to <b>${esc(phone)}</b>. <button class="link" id="chg">Change</button></p>
      ${devCode ? `<p class="devnote">Development mode: no SMS is sent. Your code is <b>${esc(devCode)}</b></p>` : ''}
      <form id="cf" class="form">
        <input name="code" class="otp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{4,8}" maxlength="8" required placeholder="••••••" value="${esc(devCode || '')}">
        <div class="modal-actions"><button type="button" class="btn ghost" id="resend">Resend</button><button class="btn primary" id="go">Verify</button></div>
      </form>`, el => {
      $('input', el).focus();
      $('#chg', el).onclick = stepPhone;
      $('#resend', el).onclick = async () => { try { const r = await MMApi.req('POST', '/api/auth/otp', { phone }); toast('New code sent', 'ok'); if (r.devCode) $('input', el).value = r.devCode; } catch (err) { toast(esc(err.message), 'err'); } };
      $('#cf', el).onsubmit = async e => {
        e.preventDefault();
        const btn = $('#go', el); btn.disabled = true;
        try {
          const r = await MMApi.req('POST', '/api/auth/verify', { phone, code: e.target.code.value.trim() });
          await MMApi.refresh(); MMApi.connect();
          if (!r.user.name) stepName(); else done();
        } catch (err) { toast(esc(err.message), 'err'); btn.disabled = false; }
      };
    });
    const stepName = () => openModal(`
      <h3>Welcome to MileMatch</h3>
      <p class="muted">What should drivers and shippers call you?</p>
      <form id="nf" class="form">
        <label class="lbl">Full name<input name="name" required maxlength="80" placeholder="e.g. Priya Sharma" autocomplete="name"></label>
        <div class="modal-actions"><button class="btn primary">Continue</button></div>
      </form>`, el => {
      $('input', el).focus();
      $('#nf', el).onsubmit = async e => {
        e.preventDefault();
        try { await MMApi.req('PATCH', '/api/me', { name: e.target.name.value }); await MMApi.refresh(); done(); }
        catch (err) { toast(esc(err.message), 'err'); }
      };
    });
    const done = () => { closeModal(); renderNav(); toast(`Signed in as <b>${esc(me().name)}</b>`, 'ok'); if (view && view.update) view.update({ type: 'SYNC' }); if (then) setTimeout(then, 230); };
    stepPhone();
  }
  function passwordLogin(reason, then, mode = 'login', phone = '') {
    const isNew = mode === 'register';
    openModal(`
      <button class="modal-x" data-close aria-label="Close">×</button>
      <span class="kicker">${ICON.lock} ${isNew ? 'Create account' : 'Sign in'}</span>
      <h3>${isNew ? 'Join MileMatch' : 'Welcome back'}</h3>
      <p class="muted">${esc(reason || (isNew ? 'One account works for both driving and shipping.' : 'Sign in with your mobile number and password.'))}</p>
      <div class="tabs"><button type="button" class="${isNew ? '' : 'on'}" data-mode="login">Sign in</button><button type="button" class="${isNew ? 'on' : ''}" data-mode="register">Create account</button></div>
      <form id="pwf" class="form">
        ${isNew ? '<label class="lbl">Full name<input name="name" required maxlength="80" placeholder="e.g. Priya Sharma" autocomplete="name"></label>' : ''}
        <label class="lbl">Mobile number<input name="phone" type="tel" inputmode="tel" required placeholder="98xxx xxx10" autocomplete="tel" value="${esc(phone)}"></label>
        <label class="lbl">Password<input name="password" type="password" required minlength="${isNew ? 6 : 1}" autocomplete="${isNew ? 'new-password' : 'current-password'}" placeholder="${isNew ? 'At least 6 characters' : ''}"></label>
        <div class="modal-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" id="go">${isNew ? 'Create account' : 'Sign in'}</button></div>
      </form>`, el => {
      $$('[data-mode]', el).forEach(b => (b.onclick = () => passwordLogin(reason, then, b.dataset.mode, $('input[name=phone]', el).value)));
      $(isNew ? 'input[name=name]' : (phone ? 'input[name=password]' : 'input[name=phone]'), el).focus();
      $('#pwf', el).onsubmit = async e => {
        e.preventDefault();
        const f = e.target, btn = $('#go', el); btn.disabled = true;
        try {
          await MMApi.req('POST', isNew ? '/api/auth/register' : '/api/auth/login', { phone: f.phone.value, password: f.password.value, name: isNew ? f.name.value : undefined });
          await MMApi.refresh(); MMApi.connect();
          closeModal(); renderNav();
          toast(isNew ? `Welcome, <b>${esc(me().name)}</b>! Your account is ready.` : `Signed in as <b>${esc(me().name)}</b>`, 'ok');
          if (view && view.update) view.update({ type: 'SYNC' });
          if (then) setTimeout(then, 230);
        } catch (err) {
          btn.disabled = false;
          toast(esc(err.message), 'err');
          if (err.status === 409) passwordLogin(reason, then, 'login', f.phone.value);
        }
      };
    });
  }
  const requireLogin = (reason, then) => (me() && me().name ? then() : loginModal(reason, then));

  function accountModal() {
    const u = me();
    if (!u) return loginModal();
    openModal(`
      <button class="modal-x" data-close aria-label="Close">×</button>
      <h3>Your account</h3>
      <p class="muted">Signed in as <b>${esc(u.phone)}</b></p>
      <form id="af" class="form">
        <label class="lbl">Full name<input name="name" required maxlength="80" value="${esc(u.name)}"></label>
        ${(CFG().authMode || 'password') === 'password' ? `<details class="pwchange"><summary>Change password</summary>
          <label class="lbl">Current password<input name="password" type="password" autocomplete="current-password"></label>
          <label class="lbl">New password<input name="newPassword" type="password" minlength="6" autocomplete="new-password"></label></details>` : ''}
        <div class="modal-actions"><button type="button" class="btn ghost" id="out">Log out</button><button class="btn primary">Save</button></div>
      </form>`, el => {
      $('#af', el).onsubmit = async e => {
        e.preventDefault();
        const f = e.target;
        const body = { name: f.name.value };
        if (f.newPassword && f.newPassword.value) { body.password = f.password.value; body.newPassword = f.newPassword.value; }
        try { await call('PATCH', '/api/me', body, 'Profile saved'); await MMApi.refresh(); closeModal(); renderNav(); } catch (_) {}
      };
      $('#out', el).onclick = async () => { stopTracking(true); await MMApi.req('POST', '/api/auth/logout'); await MMApi.refresh(); MMApi.connect(); closeModal(); renderNav(); router(); toast('Logged out'); };
    });
  }

  /* ---------- map helpers ---------- */
  function makeMap(el, o = {}) { return MMMaps.createMap(el, o); }
  const truckIcon = kind => L.divIcon({
    className: 'truck-icon',
    html: `<div class="tm tm-${kind}"><span class="tm-pulse"></span><span class="tm-dot"><svg viewBox="0 0 24 24"><path d="M12 3l7 17-7-4-7 4z"/></svg></span></div>`,
    iconSize: [44, 44], iconAnchor: [22, 22],
  });
  const pinIcon = (kind, text) => L.divIcon({ className: 'pin-icon', html: `<div class="pin pin-${kind}"><span>${text}</span></div>`, iconSize: [30, 40], iconAnchor: [15, 38] });
  const endDot = (latlng, color) => L.circleMarker(latlng, { radius: 5, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 });

  /*
   * Highlighted truck route, navigation-app style: soft shadow + white border + bold colour,
   * with white dots flowing in the driving direction.
   */
  function routeLine(target, pts, color, o = {}) {
    const w = o.weight || 6;
    L.polyline(pts, { color: '#0f1a2a', weight: w + 9, opacity: 0.16, interactive: false, lineJoin: 'round' }).addTo(target);
    L.polyline(pts, { color: '#ffffff', weight: w + 4, opacity: 1, interactive: false, lineJoin: 'round' }).addTo(target);
    const main = L.polyline(pts, { color, weight: w, opacity: 1, lineJoin: 'round', lineCap: 'round' });
    if (o.onClick) main.on('click', o.onClick);
    if (o.tip) main.bindTooltip(o.tip);
    main.addTo(target);
    if (o.flow !== false) L.polyline(pts, { color: '#ffffff', weight: Math.max(2.5, w - 3), opacity: 0.95, dashArray: '1 14', lineCap: 'round', className: 'route-flow', interactive: false }).addTo(target);
    return main;
  }

  function truckLayer(map, onClick) {
    const markers = new Map();
    return {
      sync(entries) {
        const seen = new Set();
        entries.forEach(e => {
          seen.add(e.id);
          let m = markers.get(e.id);
          if (!m) {
            m = L.marker([e.loc.lat, e.loc.lng], { icon: truckIcon(e.loc.approx ? 'approx' : 'live'), zIndexOffset: 1000 });
            if (e.label) m.bindTooltip(e.label);
            if (onClick) m.on('click', () => onClick(e.id));
            m.addTo(map);
            markers.set(e.id, m);
          } else m.setLatLng([e.loc.lat, e.loc.lng]);
          const el = m.getElement(), svg = el && el.querySelector('svg');
          if (svg) svg.style.transform = `rotate(${e.loc.heading || 0}deg)`;
        });
        for (const [id, m] of markers) if (!seen.has(id)) { m.remove(); markers.delete(id); }
      },
    };
  }
  const liveEntries = filter => S().trips
    .filter(t => t.status === 'live' && (!filter || filter(t)))
    .map(t => ({ id: t.id, loc: locOf(t), label: `<b>${esc(t.driverName)}</b> · ${city(t.from.name)} → ${city(t.to.name)}` }))
    .filter(e => e.loc);

  /* ---------- location field: Google Places search + pick on map + GPS ---------- */
  function locField(o) {
    const wrap = document.createElement('div');
    wrap.className = 'loc-field';
    wrap.innerHTML = `
      <label class="lbl">${o.label}</label>
      <div class="loc-input">
        <span class="ldot ldot-${o.kind}"></span>
        <input type="text" autocomplete="off" spellcheck="false" placeholder="${o.placeholder || 'Search city, area or address'}">
        <button type="button" class="ibtn" data-act="pick" title="Pick on map">${ICON.target}</button>
        ${o.gps ? `<button type="button" class="ibtn" data-act="gps" title="Use my current location">${ICON.gps}</button>` : ''}
      </div>
      <ul class="suggest" hidden></ul>`;
    const input = $('input', wrap), list = $('.suggest', wrap);
    let value = o.value || null, timer = null, req = 0, items = [];
    if (value) input.value = value.name;
    function set(v, silent) { value = v; input.value = v ? v.name : ''; list.hidden = true; if (!silent) o.onChange(v); }
    async function choose(i) {
      input.value = 'Loading…'; list.hidden = true;
      try { set(await MMMaps.resolve(items[i])); }
      catch (e) { input.value = value ? value.name : ''; toast('Could not load that place: ' + esc(e.message), 'err'); }
    }
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) { if (value) set(null); list.hidden = true; return; }
      if (q.length < 2) { list.hidden = true; return; }
      timer = setTimeout(async () => {
        const my = ++req;
        list.hidden = false; list.innerHTML = '<li class="muted">Searching…</li>';
        try {
          const near = o.near && o.near();
          items = await MMMaps.suggest(q, near);
          if (my !== req) return;
          list.innerHTML = items.length
            ? items.map((r, i) => `<li data-i="${i}"><b>${esc(r.name)}</b><small>${esc(r.full)}</small></li>`).join('') + `<li class="powered">${MMMaps.provider() === 'google' ? 'Powered by Google' : 'Search © OpenStreetMap'}</li>`
            : '<li class="muted">No places found — try “Pick on map”</li>';
          $$('li[data-i]', list).forEach(li => (li.onmousedown = e => { e.preventDefault(); choose(+li.dataset.i); }));
        } catch (e) { list.innerHTML = `<li class="muted">${esc(MMMaps.error() || 'Search unavailable')} — use “Pick on map”</li>`; }
      }, 300);
    });
    input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 150));
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (items.length && !list.hidden) choose(0); } });
    $('[data-act=pick]', wrap).onclick = () => {
      const map = o.map(); if (!map || !MMMaps.ready()) return toast('The map isn’t available', 'err');
      $$('.loc-field.picking').forEach(x => x.classList.remove('picking'));
      wrap.classList.add('picking'); map.getContainer().classList.add('picking');
      toast(`Tap the map to set <b>${o.label.toLowerCase()}</b>`);
      if (window.innerWidth < 900) map.getContainer().scrollIntoView({ behavior: 'smooth', block: 'center' });
      map.once('click', async e => {
        map.getContainer().classList.remove('picking'); wrap.classList.remove('picking');
        input.value = 'Finding address…';
        let name = `${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)}`;
        try { name = (await MMApi.req('GET', `/api/geocode/reverse?lat=${e.latlng.lat}&lng=${e.latlng.lng}`)).name; } catch (_) {}
        set({ name, lat: e.latlng.lat, lng: e.latlng.lng });
      });
    };
    const g = $('[data-act=gps]', wrap);
    if (g) g.onclick = () => {
      if (!navigator.geolocation) return toast('Location is not available on this device', 'err');
      input.value = 'Getting your location…'; g.disabled = true;
      getLocation().then(async p => {
        set({ name: 'My location', lat: p.coords.latitude, lng: p.coords.longitude }, true);
        input.value = 'My location (finding address…)';
        let name = `My location`;
        try { name = (await MMApi.req('GET', `/api/geocode/reverse?lat=${p.coords.latitude}&lng=${p.coords.longitude}`)).name; } catch (_) {}
        set({ name, lat: p.coords.latitude, lng: p.coords.longitude });
        const map = o.map(); if (map) map.setView([p.coords.latitude, p.coords.longitude], 12);
        if (p.coords.accuracy > 3000) toast(`Location is approximate (±${Math.round(p.coords.accuracy / 1000)} km). Adjust it with ⌖ if needed.`);
      }).catch(err => { input.value = value ? value.name : ''; locationHelp(err); })
        .finally(() => { g.disabled = false; });
    };
    return { el: wrap, get: () => value, set, focus: () => input.focus() };
  }

  /* ---------- device location: GPS first, then Wi-Fi/network fallback ---------- */
  const IS_MAC = /Mac/.test(navigator.platform || navigator.userAgent);
  function getLocation() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject({ code: 0, message: 'Location is not supported in this browser' });
      if (!window.isSecureContext) return reject({ code: 0, message: 'Location only works on https:// or http://localhost addresses' });
      navigator.geolocation.getCurrentPosition(resolve, e1 => {
        if (e1.code === 1) return reject(e1);
        // laptops have no GPS chip: retry with Wi-Fi / network location
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 20000, maximumAge: 10 * 60e3 });
      }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 30e3 });
    });
  }
  function locationHelp(err) {
    const code = err && err.code;
    const steps = code === 1 ? `
        <li>Click the <b>ⓘ / slider icon</b> at the left of the address bar.</li>
        <li>Set <b>Location</b> to <b>Allow</b>, then reload the page (⌘ + R).</li>
        ${IS_MAC ? '<li>Also open <b>System Settings ▸ Privacy &amp; Security ▸ Location Services</b>: turn it on, and switch on <b>Google Chrome</b>. Restart Chrome after changing it.</li>' : '<li>On a phone: Settings ▸ Apps ▸ Chrome ▸ Permissions ▸ Location ▸ Allow.</li>'}`
      : code === 2 ? `
        ${IS_MAC ? '<li>Open <b>System Settings ▸ Privacy &amp; Security ▸ Location Services</b>.</li><li>Turn <b>Location Services</b> on and switch on <b>Google Chrome</b>. Then quit and reopen Chrome.</li><li>Keep <b>Wi-Fi turned on</b> — Macs find their location using nearby Wi-Fi networks.</li>' : '<li>Turn on Location / GPS on your phone and try again outdoors.</li>'}`
      : code === 3 ? '<li>Finding your location took too long. Make sure Wi-Fi is on and try again.</li>'
      : `<li>${esc(err && err.message || 'Location is unavailable')}</li>`;
    openModal(`
      <button class="modal-x" data-close aria-label="Close">×</button>
      <span class="kicker">${ICON.gps} Location</span>
      <h3>${code === 1 ? 'Location access is blocked' : 'Couldn’t find your location'}</h3>
      <p class="muted">Fix it with these steps, or tap <b>⌖</b> to pick the place on the map instead.</p>
      <ol class="help-steps">${steps}</ol>
      <div class="modal-actions"><button class="btn primary" data-close>OK</button></div>`);
  }

  /* ======================================================================
     GPS TRACKER — native background GPS (Android app) or browser GPS,
     with an offline queue so no positions are lost in poor network areas.
     ====================================================================== */
  const tracker = Object.assign({ tripId: null, mode: null, watchId: null, timer: null, simKm: 0, acc: null, error: null, lock: null, last: null }, store.get('mm.tracking', {}));
  let gpsQueue = store.get('mm.gpsq', []);
  let flushing = false, lastFlush = 0;
  const persistTracker = () => store.set('mm.tracking', tracker.tripId ? { tripId: tracker.tripId, mode: tracker.mode } : {});

  function enqueue(p) {
    tracker.last = p; tracker.acc = p.accuracy; tracker.error = null;
    gpsQueue.push(p);
    if (gpsQueue.length > 3000) gpsQueue = gpsQueue.slice(-3000);
    store.set('mm.gpsq', gpsQueue);
    MMApi.setLocation(p.tripId, p); // instant on the driver's own map, even offline
    if (Date.now() - lastFlush > (CFG().realtime === 'poll' ? 5000 : 3000)) flush();
  }
  async function flush() {
    if (flushing || !gpsQueue.length) return;
    flushing = true; lastFlush = Date.now();
    try {
      while (gpsQueue.length) {
        const tripId = gpsQueue[0].tripId;
        const batch = gpsQueue.filter(p => p.tripId === tripId).slice(0, 100);
        try {
          await MMApi.req('POST', '/api/location', { tripId, points: batch.map(({ tripId: _t, ...p }) => p) });
        } catch (e) {
          if (e.status === 409 || e.status === 404) { /* trip ended or not live: drop its points */ }
          else break; // offline / server down: keep for later
        }
        const sent = new Set(batch);
        gpsQueue = gpsQueue.filter(p => !sent.has(p));
        store.set('mm.gpsq', gpsQueue);
      }
    } finally { flushing = false; }
  }
  setInterval(flush, 5000);
  window.addEventListener('online', flush);

  async function wake() { try { tracker.lock = await navigator.wakeLock.request('screen'); } catch (_) {} }

  async function startTracking(tripId, mode) {
    const t = tripById(tripId); if (!t) return;
    stopTracking(true);
    if (t.status === 'scheduled') { try { await call('PATCH', `/api/trips/${tripId}`, { status: 'live' }); } catch (_) { return; } }
    tracker.tripId = tripId; tracker.mode = mode; tracker.error = null;
    persistTracker();
    if (mode === 'sim') startSim(t);
    else if (NATIVE) await startNative(tripId);
    else startWeb(tripId);
    refresh();
  }

  async function startNative(tripId) {
    const BG = window.Capacitor.registerPlugin('BackgroundGeolocation');
    try { await window.Capacitor.registerPlugin('LocalNotifications').requestPermissions(); } catch (_) {}
    try {
      tracker.watchId = await BG.addWatcher({
        backgroundTitle: 'MileMatch · trip in progress',
        backgroundMessage: 'Sharing your live location with shippers on this trip',
        requestPermissions: true, stale: false, distanceFilter: 20,
      }, (loc, err) => {
        if (err) {
          tracker.error = err.message;
          if (err.code === 'NOT_AUTHORIZED') openModal(`
            <h3>Allow location access</h3>
            <p class="muted">MileMatch needs <b>location</b> and <b>notification</b> access to share your position during a trip, including while the phone is locked.</p>
            <div class="modal-actions"><button class="btn ghost" data-close>Not now</button><button class="btn primary" id="set">Open settings</button></div>`,
            el => { $('#set', el).onclick = () => { BG.openSettings(); closeModal(); }; });
          refresh(); return;
        }
        enqueue({ tripId, lat: loc.latitude, lng: loc.longitude, speed: loc.speed != null ? loc.speed * 3.6 : 0, heading: loc.bearing || 0, accuracy: loc.accuracy, ts: loc.time || Date.now(), source: 'native' });
      });
      toast('📡 Background GPS on — tracking continues with the screen locked', 'ok');
    } catch (e) { tracker.error = e.message; toast('GPS: ' + esc(e.message), 'err'); }
  }

  function startWeb(tripId) {
    if (!navigator.geolocation || !window.isSecureContext) { tracker.error = 'GPS not available'; return locationHelp({ code: 0, message: !navigator.geolocation ? 'GPS is not available in this browser' : 'GPS only works on https:// or http://localhost addresses' }); }
    let prev = null, highAccuracy = true;
    const onPos = p => {
      const c = p.coords, here = [c.latitude, c.longitude];
      if (prev && Date.now() - prev.ts < 2000) return;
      let heading = c.heading;
      if ((heading == null || isNaN(heading)) && prev && MMGeo.haversine([prev.lat, prev.lng], here) > 0.01) heading = MMGeo.bearing([prev.lat, prev.lng], here);
      prev = { tripId, lat: c.latitude, lng: c.longitude, speed: c.speed != null && !isNaN(c.speed) ? c.speed * 3.6 : 0, heading: heading == null || isNaN(heading) ? (prev ? prev.heading : 0) : heading, accuracy: c.accuracy, ts: Date.now(), source: 'gps' };
      enqueue(prev);
      refreshSoon();
    };
    let warned = false;
    const onErr = err => {
      if (err.code === 1) { tracker.error = 'Location permission blocked'; locationHelp(err); refresh(); return; }
      if (err.code === 2 && highAccuracy) { highAccuracy = false; watch(); } // no GPS chip: use Wi-Fi location
      // weak signal / no network for a moment: keep tracking quietly, never interrupt the driver
      if (!prev) tracker.error = 'Searching for location signal…';
      if (!prev && !warned && err.code === 2) { warned = true; toast('Still looking for your location — check that Location is on for this browser.', 'err'); }
      refreshSoon();
    };
    const watch = () => {
      if (tracker.watchId != null) navigator.geolocation.clearWatch(tracker.watchId);
      tracker.watchId = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: highAccuracy, maximumAge: 5000 });
    };
    // quick first fix (falls back to Wi-Fi location), then continuous updates
    getLocation().then(onPos).catch(e => { if (e.code === 1 || e.code === 0) locationHelp(e); });
    watch();
    // keep shippers' "last updated" fresh while parked (desktops/phones don't report when not moving)
    clearInterval(tracker.timer);
    tracker.timer = setInterval(() => {
      if (prev && Date.now() - prev.ts > 25e3) { prev = Object.assign({}, prev, { ts: Date.now(), speed: 0 }); enqueue(prev); }
    }, 10e3);
    wake();
    toast(NATIVE ? 'GPS on' : '📡 Live location on — keep this page open while driving (the Android app tracks with the screen locked)', 'ok');
  }
  let refreshTimer = null;
  function refreshSoon() { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 300); }

  function startSim(t) {
    const cum = cumOf(t), total = cum[cum.length - 1];
    const prev = S().locations[t.id];
    tracker.simKm = prev ? MMGeo.nearestOnRoute(t.route, [prev.lat, prev.lng], cum).alongKm : 0;
    if (tracker.simKm >= total - 0.5) tracker.simKm = 0;
    const step = Math.max(0.15, total / 160);
    const tick = () => {
      tracker.simKm = Math.min(total, tracker.simKm + step);
      const r = MMGeo.pointAt(t.route, tracker.simKm, cum);
      enqueue({ tripId: t.id, lat: r.p[0], lng: r.p[1], heading: r.heading, speed: 52 + Math.round(Math.random() * 16), accuracy: 5, ts: Date.now(), source: 'sim' });
      if (tracker.simKm >= total) { stopTracking(); toast('🏁 Simulation reached ' + city(t.to.name), 'ok'); }
    };
    tick(); tracker.timer = setInterval(tick, 1000);
    toast('Simulating the drive along your route (testing mode)', 'ok');
  }

  function stopTracking(silent) {
    if (tracker.watchId != null) {
      if (NATIVE && tracker.mode !== 'sim') { try { window.Capacitor.registerPlugin('BackgroundGeolocation').removeWatcher({ id: tracker.watchId }); } catch (_) {} }
      else if (navigator.geolocation) navigator.geolocation.clearWatch(tracker.watchId);
    }
    clearInterval(tracker.timer);
    if (tracker.lock) { try { tracker.lock.release(); } catch (_) {} }
    Object.assign(tracker, { tripId: null, mode: null, watchId: null, timer: null, error: null, lock: null });
    persistTracker(); flush();
    if (!silent) refresh();
  }
  function refresh() { renderNav(); if (view && view.update) view.update({ type: 'LOCAL' }); }

  /* ---------- navigation ---------- */
  function renderNav() {
    const cur = location.hash || '#/';
    const s = S(), u = me();
    const pend = u ? s.bookings.filter(b => b.status === 'pending' && s.trips.some(t => t.id === b.tripId && t.driverId === u.id)).length : 0;
    const mine = u ? s.bookings.filter(b => b.customerId === u.id && ['pending', 'accepted', 'picked'].includes(b.status)).length : 0;
    const links = role === 'driver'
      ? [['#/post', 'Post return trip'], ['#/driver', 'My trips', pend]]
      : [['#/find', 'Find trucks'], ['#/bookings', 'My bookings', mine]];
    $('#navLinks').innerHTML = links.map(([h, t, n]) => `<a href="${h}" class="${cur.startsWith(h) ? 'active' : ''}">${t}${n ? `<span class="count">${n}</span>` : ''}</a>`).join('')
      + (tracker.tripId ? `<a href="#/driver" class="live-pill"><span class="live-dot"></span>${tracker.mode === 'sim' ? 'Simulating' : 'GPS live'}${gpsQueue.length > 3 ? ` · ${gpsQueue.length} queued` : ''}</a>` : '');
    $$('#roleSwitch button').forEach(b => b.classList.toggle('on', b.dataset.role === role));
    $('#roleSwitch').dataset.role = role;
    $('#userChip').innerHTML = u && u.name ? `<span class="avatar sm">${esc(initials(u.name))}</span><span class="uname">${esc(u.name.split(' ')[0])}</span>` : '<span class="uname">Sign in</span>';
  }
  $$('#roleSwitch button').forEach(b => (b.onclick = () => {
    role = b.dataset.role; store.set('mm.role', role);
    const h = location.hash;
    if (role === 'driver' && /find|bookings|track/.test(h)) location.hash = '#/driver';
    else if (role === 'shipper' && /post|driver/.test(h)) location.hash = '#/find';
    else renderNav();
  }));
  $('#userChip').onclick = () => (me() ? accountModal() : loginModal());
  $('#burger').onclick = () => document.body.classList.toggle('nav-open');

  const signInPrompt = (title, text) => `
    <div class="empty big"><div class="empty-ico">${ICON.lock}</div><b>${title}</b><p>${text}</p><button class="btn primary" data-login>Sign in with mobile</button></div>`;
  const wireSignIn = app => $$('[data-login]', app).forEach(b => (b.onclick = () => loginModal(null, () => router())));

  /* ======================================================================
     VIEWS
     ====================================================================== */

  /* ---------- HOME ---------- */
  function viewHome(app) {
    app.innerHTML = `
    <section class="hero">
      <div class="hero-copy">
        <span class="eyebrow"><span class="live-dot"></span>Live return-load marketplace</span>
        <h1>The ride home <em>shouldn't</em> be empty.</h1>
        <p class="lead">Truckers post the road they're taking back after a delivery. Shippers anywhere along that road book the space, set pickup and drop, and follow the truck on a live GPS map.</p>
        <div class="cta-row">
          <a class="btn primary lg" href="#/find">${ICON.box} Ship along a route</a>
          <a class="btn dark lg" href="#/post">${ICON.truck} Post my return trip</a>
        </div>
        <div class="stats" id="stats"></div>
      </div>
      <div class="hero-map">
        <div id="heroMap" class="map"></div>
        <div class="feed" id="feed"></div>
        <div class="map-tag"><span class="sw sw-live"></span>Moving now <span class="sw sw-open"></span>Open return route</div>
      </div>
    </section>

    <section class="band">
      <div class="band-head"><span class="kicker">How it works</span><h2>One road. Two jobs done.</h2></div>
      <div class="steps">
        <div class="step"><span class="num">01</span><h3>Driver posts the way back</h3><p>After dropping a load, the driver marks the start and end of the return trip, departure time, truck and spare capacity. the road route is drawn automatically.</p></div>
        <div class="step"><span class="num">02</span><h3>Shippers match by route</h3><p>A shipper enters pickup and drop. MileMatch shows only trucks whose road passes near both points, in the right order, with a fare for just that stretch.</p></div>
        <div class="step"><span class="num">03</span><h3>Track it door to door</h3><p>Once the driver accepts, the truck's live GPS position and a live-traffic ETA to your pickup and drop show on your map until delivery.</p></div>
      </div>
    </section>

    <section class="sides">
      <div class="side side-driver">
        <span class="kicker">For drivers & fleet owners</span>
        <h3>Get paid for kilometres you were driving anyway.</h3>
        <ul><li>Post a return route in under a minute</li><li>Accept only the loads that fit your truck</li><li>Background GPS in the Android app — works with the screen locked</li></ul>
        <a class="btn primary" href="#/post">Post a return trip →</a>
      </div>
      <div class="side side-shipper">
        <span class="kicker">For shippers & businesses</span>
        <h3>Part-load rates on trucks already heading your way.</h3>
        <ul><li>Search by pickup and drop, not by city pairs</li><li>Pay for your stretch of the road and your weight only</li><li>Watch the truck arrive with a live-traffic ETA</li></ul>
        <a class="btn dark" href="#/find">Find a truck →</a>
      </div>
    </section>

    <footer class="site-foot">
      <div class="brand small"><span class="brand-mark">${ICON.truck}</span><span>Mile<b>Match</b></span></div>
      <p class="muted">Maps ${MMMaps.provider() === 'google' ? '&amp; routing by Google' : '© OpenStreetMap contributors · routing by OSRM'} · Live truck positions are shown approximately to the public and exactly only to their shippers.</p>
    </footer>`;

    const map = makeMap($('#heroMap', app), { zoom: 5, center: [20.5, 78.9], scrollWheelZoom: false });
    const routes = L.layerGroup().addTo(map);
    const trucks = truckLayer(map, () => (location.hash = '#/find'));
    let fitted = false;
    function draw() {
      routes.clearLayers();
      const open = S().trips.filter(t => ['scheduled', 'live'].includes(t.status));
      open.forEach(t => {
        const live = t.status === 'live';
        L.polyline(t.route, { color: '#0f1a2a', weight: 8, opacity: 0.08 }).addTo(routes);
        L.polyline(t.route, { color: live ? '#0e9f8e' : '#ff5a1f', weight: 3.5, opacity: 0.9, dashArray: live ? null : '1 7' })
          .bindTooltip(`<b>${city(t.from.name)} → ${city(t.to.name)}</b><br>${esc(t.truck)} · ${availT(t)} T free · ${when(t.departAt)}`)
          .addTo(routes);
        endDot(t.route[0], live ? '#0e9f8e' : '#ff5a1f').addTo(routes);
        endDot(t.route[t.route.length - 1], '#0f1a2a').addTo(routes);
      });
      if (open.length && !fitted) { map.fitBounds(L.latLngBounds(open.flatMap(t => t.route)).pad(0.12)); fitted = true; }
      const emptyKm = open.reduce((a, t) => a + t.distanceKm, 0);
      $('#stats', app).innerHTML = `
        <div><b>${open.length}</b><span>open return trips</span></div>
        <div><b>${Math.round(emptyKm).toLocaleString('en-IN')}</b><span>km of free capacity</span></div>
        <div><b>${open.filter(t => t.status === 'live').length}</b><span>trucks moving now</span></div>`;
    }
    function feed() {
      const live = S().trips.filter(t => t.status === 'live').slice(0, 4);
      $('#feed', app).innerHTML = live.length ? `<h4><span class="live-dot"></span>Live now</h4>` + live.map(t => {
        const l = locOf(t), p = progressOf(t, l);
        return `<div class="feed-row"><div><b>${city(t.from.name)} → ${city(t.to.name)}</b><small>${esc(t.driverName)}${l ? ` · ${Math.round(l.speed || 0)} km/h` : ''}</small></div><div class="mini-bar"><i style="width:${p ? p.pct.toFixed(1) : 0}%"></i></div></div>`;
      }).join('') : '';
    }
    draw();
    return { update: draw, tick() { trucks.sync(liveEntries()); feed(); }, destroy() { map.remove(); } };
  }

  /* ---------- FIND (shipper search) ---------- */
  const findState = { pickup: null, drop: null, weight: 1, radius: 25, date: '', selected: null };

  function viewFind(app) {
    app.className = 'app-split';
    app.innerHTML = `
    <aside class="panel">
      <div class="panel-head">
        <h2>Find trucks</h2>
        <p class="muted">Return trips posted by drivers. Click a trip to see its route and book space on it — your pickup and drop must lie along that truck’s road.</p>
      </div>
      <div class="results-head"><h3 id="resTitle"></h3></div>
      <div id="results" class="results"></div>
    </aside>
    <div class="map-wrap">
      <div id="map" class="map"></div>
      <div class="map-tag"><span class="sw sw-live"></span>Moving now <span class="sw sw-sched"></span>Scheduled</div>
    </div>`;

    const map = makeMap($('#map', app));
    const lay = L.layerGroup().addTo(map);
    const pins = L.layerGroup().addTo(map);
    const trucks = truckLayer(map, id => book(id));
    let results = [], fitDone = false;
    function compute() {
      const { pickup, drop, weight, radius, date } = findState;
      let trips = S().trips.filter(t => ['scheduled', 'live'].includes(t.status));
      if (date) trips = trips.filter(t => t.status === 'live' || new Date(t.departAt).toDateString() === new Date(date + 'T00:00').toDateString());
      const searching = pickup && drop;
      const out = [];
      trips.forEach(t => {
        const free = availT(t);
        if (!searching) { if (free > 0) out.push({ t, free }); return; }
        const m = MMGeo.matchRoute(t.route, [pickup.lat, pickup.lng], [drop.lat, drop.lng], radius);
        if (!m.ok) return;
        if (t.status === 'live') { const p = progressOf(t, locOf(t)); if (p && p.doneKm > m.pickup.alongKm - 1) return; }
        if (free < weight) return;
        out.push({ t, free, m, price: priceFor(t, weight, m.segmentKm) });
      });
      out.sort((a, b) => (searching ? a.m.detourKm - b.m.detourKm : 0) || (b.t.status === 'live') - (a.t.status === 'live') || new Date(a.t.departAt) - new Date(b.t.departAt));
      return out;
    }

    function run(refit) {
      results = compute();
      if (!fitDone && results.length) refit = true;
      if (refit && results.length) fitDone = true;
      $('#resTitle', app).innerHTML = `Open return trips <span class="muted">${results.length}</span>`;
      if (findState.selected && !results.some(r => r.t.id === findState.selected)) findState.selected = null;
      const html = results.length ? results.map(cardHTML).join('') : `
        <div class="empty">
          <div class="empty-ico">${ICON.route}</div>
          <b>No return trips posted yet</b>
          <p>When drivers post their return routes, they’ll appear here. Check back soon.</p>
        </div>`;
      if (html !== lastHtml) {
        lastHtml = html;
        $('#results', app).innerHTML = html;
        $$('.trip-card', app).forEach(c => {
          c.onclick = () => book(c.dataset.id);
        });
      }
      const sig = JSON.stringify([results.map(r => r.t.id + r.t.status + (r.m ? r.m.segmentKm.toFixed(1) : '')), findState.selected, findState.pickup, findState.drop, findState.radius]);
      if (refit || sig !== mapSig) { mapSig = sig; drawMap(refit); }
    }
    let lastHtml = '', mapSig = null;

    function cardHTML(r) {
      const { t, free, m, price } = r, live = t.status === 'live', own = me() && t.driverId === me().id;
      return `
      <article class="trip-card ${findState.selected === t.id ? 'sel' : ''}" data-id="${t.id}">
        <div class="tc-top"><span class="badge ${live ? 'b-live' : 'b-sched'}">${live ? '<span class="live-dot"></span>On the road' : 'Departs'}</span><span class="tc-time">${live ? 'Started ' + when(t.departAt).replace('Today, ', '') : when(t.departAt)}</span></div>
        <div class="tc-route">
          <div><b title="${esc(t.from.name)}">${city(t.from.name)}</b><small>${rest(t.from.name)}</small></div>
          <span class="tc-arrow"><i></i></span>
          <div class="r"><b title="${esc(t.to.name)}">${city(t.to.name)}</b><small>${rest(t.to.name)}</small></div>
        </div>
        <div class="tc-meta"><span>${ICON.truck}${esc(t.truck)}</span><span>${ICON.box}${free} of ${t.capacityT} T free</span><span>${ICON.route}${fkm(t.distanceKm)}</span></div>
        ${t.notes ? `<p class="tc-note">“${esc(t.notes)}”</p>` : ''}
        ${m ? `<div class="tc-match"><div><small>Your stretch</small><b>${fkm(m.segmentKm)}</b></div><div><small>Detour</small><b>${fkm(m.detourKm)}</b></div><div class="price"><small>Est. fare</small><b>${inr(price)}</b></div></div>` : ''}
        <div class="tc-foot">
          <div class="driver"><span class="avatar">${esc(initials(t.driverName))}</span><div><b>${esc(t.driverName)}</b><small>${inr(t.rate)}/T·km</small></div></div>
          ${own ? '<span class="badge b-done">Your trip</span>' : '<span class="btn primary sm" data-book>Book</span>'}
        </div>
      </article>`;
    }

    function drawMap(refit) {
      lay.clearLayers(); pins.clearLayers();
      const sel = findState.selected;
      const ids = new Set(results.map(r => r.t.id));
      S().trips.filter(t => ['scheduled', 'live'].includes(t.status)).forEach(t => {
        const inRes = ids.has(t.id), isSel = sel === t.id, live = t.status === 'live';
        const color = live ? '#0e9f8e' : '#ff5a1f';
        if (sel && !isSel) return; // a trip is selected: show only its route
        if (!inRes) { L.polyline(t.route, { color: '#7b8798', weight: 2.5, opacity: 0.35 }).addTo(lay); return; }
        if (isSel) {
          L.marker(t.route[0], { icon: pinIcon('pickup', 'A') }).bindTooltip('Start: ' + esc(t.from.name)).addTo(lay);
          L.marker(t.route[t.route.length - 1], { icon: pinIcon('drop', 'B') }).bindTooltip('End: ' + esc(t.to.name)).addTo(lay);
        }
        if (isSel) routeLine(lay, t.route, color, { weight: 6, onClick: () => book(t.id) });
        else {
          L.polyline(t.route, { color: '#ffffff', weight: 6.5, opacity: 0.9, interactive: false }).addTo(lay);
          L.polyline(t.route, { color, weight: 3.5, opacity: 0.95 }).bindTooltip(`<b>${city(t.from.name)} → ${city(t.to.name)}</b> · click to book`).on('click', () => book(t.id)).addTo(lay);
          endDot(t.route[0], color).addTo(lay); endDot(t.route[t.route.length - 1], '#0f1a2a').addTo(lay);
        }
        const r = results.find(x => x.t.id === t.id);
        if (r && r.m && (isSel || !sel)) {
          const cum = cumOf(t); const seg = t.route.filter((_, i) => cum[i] >= r.m.pickup.alongKm && cum[i] <= r.m.drop.alongKm);
          if (seg.length > 1) L.polyline(seg, { color: '#5b3df5', weight: isSel ? 6 : 4, opacity: 0.9 }).addTo(lay);
        }
      });
      if (findState.pickup) L.marker([findState.pickup.lat, findState.pickup.lng], { icon: pinIcon('pickup', 'P') }).addTo(pins);
      if (findState.drop) L.marker([findState.drop.lat, findState.drop.lng], { icon: pinIcon('drop', 'D') }).addTo(pins);
      [findState.pickup, findState.drop].filter(Boolean).forEach(p => L.circle([p.lat, p.lng], { radius: findState.radius * 1000, color: '#5b3df5', weight: 1, fillOpacity: 0.04 }).addTo(pins));
      if (refit) {
        const pts = [];
        if (findState.pickup) pts.push([findState.pickup.lat, findState.pickup.lng]);
        if (findState.drop) pts.push([findState.drop.lat, findState.drop.lng]);
        if (pts.length === 2 || !pts.length) results.forEach(r => pts.push(...r.t.route));
        if (pts.length === 1) map.setView(pts[0], 9);
        else if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.1));
      }
    }

    function select(id, scroll) {
      findState.selected = id;
      $$('.trip-card', app).forEach(c => {
        c.classList.toggle('sel', c.dataset.id === findState.selected);
      });
      drawMap(false);
      const t = tripById(id);
      if (findState.selected && t) {
        map.fitBounds(L.latLngBounds(t.route).pad(0.15));
        if (scroll) { const c = $(`.trip-card[data-id="${id}"]`, app); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
      }
    }

    function book(id) {
      const t = tripById(id); if (!t) return;
      if (findState.selected !== id) select(id, true);
      if (me() && t.driverId === me().id) return toast('This is your own trip — shippers will book it from here.');
      requireLogin('Sign in so the driver can confirm your booking.', () => bookingModal(t));
    }

    function bookingModal(t) {
      const free = availT(t), live = t.status === 'live', radius = findState.radius;
      let pickup = findState.pickup, drop = findState.drop, m = null;
      openModal(`
        <button class="modal-x" data-close aria-label="Close">×</button>
        <span class="kicker">Book space on this truck</span>
        <h3>${city(t.from.name)} → ${city(t.to.name)}</h3>
        <p class="muted">${esc(t.driverName)} · ${esc(t.truck)} · ${free} T free · ${live ? 'on the road now' : 'departs ' + when(t.departAt)}</p>
        <div class="bk-map" id="bkMap"></div>
        <p class="fine">Choose a pickup and drop <b>along this route</b> (within ${radius} km of the road). Search, use ⌖ to tap the map, or use your location.</p>
        <div class="fields" id="bkFields"><div class="swap-line"></div></div>
        <div id="legStatus" class="leg-status"></div>
        <form id="bf" class="form">
          <div class="row2">
            <label class="lbl">Goods type<select name="goods">${GOODS.map(g => `<option>${g}</option>`).join('')}</select></label>
            <label class="lbl">Weight<span class="suffix"><input type="number" name="weight" min="0.1" max="${free}" step="0.1" value="${Math.min(findState.weight, free)}" required><em>of ${free} T</em></span></label>
          </div>
          <label class="lbl">What are you sending? <input name="desc" placeholder="e.g. 40 cartons of packaged snacks" maxlength="140"></label>
          <div class="fare"><div><small>Your stretch</small><b id="seg">–</b></div><div><small>Rate</small><b>${inr(t.rate)}/T·km</b></div><div class="price"><small>Estimated fare</small><b id="fare">–</b></div></div>
          <p class="fine">You pay the driver directly on delivery. Fare = stretch × weight × rate (minimum ${inr(CFG().minFare || 500)}).</p>
          <div class="modal-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" id="send" disabled>Send booking request</button></div>
        </form>`, el => {
        $('#modalBody').classList.add('wide');
        const mm = makeMap($('#bkMap', el), { scrollWheelZoom: false });
        const color = live ? '#0e9f8e' : '#ff5a1f';
        routeLine(mm, t.route, color, { weight: 5 });
        L.marker(t.route[0], { icon: pinIcon('pickup', 'A') }).bindTooltip('Start: ' + esc(t.from.name)).addTo(mm);
        L.marker(t.route[t.route.length - 1], { icon: pinIcon('drop', 'B') }).bindTooltip('End: ' + esc(t.to.name)).addTo(mm);
        const marks = L.layerGroup().addTo(mm);
        const fit = () => { if (mm.invalidateSize) mm.invalidateSize(); mm.fitBounds(L.latLngBounds(t.route).pad(0.08)); };
        fit(); setTimeout(fit, 280);

        const startPt = { lat: t.route[0][0], lng: t.route[0][1] };
        const pfm = locField({ label: 'Pickup', kind: 'pickup', gps: true, value: pickup, map: () => mm, near: () => startPt, onChange: v => { pickup = v; check(); } });
        const dfm = locField({ label: 'Drop', kind: 'drop', value: drop, map: () => mm, near: () => pickup || startPt, onChange: v => { drop = v; check(); } });
        $('#bkFields', el).prepend(pfm.el); $('#bkFields', el).append(dfm.el);
        const f = $('#bf', el), w = f.weight, status = $('#legStatus', el);

        function check() {
          marks.clearLayers(); m = null;
          if (pickup) L.marker([pickup.lat, pickup.lng], { icon: pinIcon('pickup', 'P') }).addTo(marks);
          if (drop) L.marker([drop.lat, drop.lng], { icon: pinIcon('drop', 'D') }).addTo(marks);
          let msg = '', ok = false;
          if (!pickup || !drop) msg = `<span class="muted">Set ${!pickup ? 'a pickup' : 'a drop'} point to check it’s on this route.</span>`;
          else {
            m = MMGeo.matchRoute(t.route, [pickup.lat, pickup.lng], [drop.lat, drop.lng], radius);
            const p = live ? progressOf(t, locOf(t)) : null;
            if (m.pickup.distKm > radius) msg = `✗ Pickup is ${fkm(m.pickup.distKm)} from this truck’s road (max ${radius} km).`;
            else if (m.drop.distKm > radius) msg = `✗ Drop is ${fkm(m.drop.distKm)} from this truck’s road (max ${radius} km).`;
            else if (!m.ok) msg = '✗ This truck drives the other way — your drop comes before your pickup on its route.';
            else if (p && p.doneKm > m.pickup.alongKm - 1) msg = '✗ This truck has already passed your pickup point.';
            else {
              ok = true;
              msg = `✓ Both points are on this truck’s road · detour ${fkm(m.detourKm)}`;
              const cum = cumOf(t);
              const seg = t.route.filter((_, i) => cum[i] >= m.pickup.alongKm && cum[i] <= m.drop.alongKm);
              if (seg.length > 1) routeLine(marks, seg, '#5b3df5', { weight: 6, flow: false });
            }
          }
          status.className = 'leg-status ' + (ok ? 'ok' : pickup && drop ? 'bad' : '');
          status.innerHTML = msg;
          if (!ok) m = null;
          upd();
        }
        function upd() {
          $('#seg', el).textContent = m ? fkm(m.segmentKm) : '–';
          $('#fare', el).textContent = m ? inr(priceFor(t, Math.max(0.1, +w.value || 0.1), m.segmentKm)) : '–';
          $('#send', el).disabled = !m;
        }
        w.oninput = upd;
        check();

        f.onsubmit = async e => {
          e.preventDefault();
          if (!m) return;
          $('#send', el).disabled = true;
          try {
            await call('POST', '/api/bookings', {
              tripId: t.id, pickup, drop, goods: f.goods.value,
              description: f.desc.value.trim(), weightT: +w.value, radiusKm: radius,
            });
            closeModal();
            toast(`Request sent to <b>${esc(t.driverName)}</b> — you’ll be notified when they accept`, 'ok');
            await MMApi.refresh();
            location.hash = '#/bookings';
          } catch (_) { $('#send', el).disabled = false; }
        };
      });
    }

    run(true);
    return {
      update(a) { if (a && a.type === 'LOCAL') return; run(false); },
      tick() { trucks.sync(liveEntries(t => results.some(r => r.t.id === t.id))); },
      destroy() { map.remove(); },
    };
  }

  /* ---------- POST (driver posts a return trip) ---------- */
  function viewPost(app) {
    app.className = 'app-split';
    const d = new Date(Date.now() + 2 * 3600e3); d.setMinutes(0, 0, 0);
    const local = new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
    app.innerHTML = `
    <aside class="panel">
      <div class="panel-head">
        <h2>Post your return trip</h2>
        <p class="muted">Delivered a load? Tell shippers where you're heading back to — they'll book the space along your road.</p>
      </div>
      <div class="fields" id="fields"><div class="swap-line"></div></div>
      <form id="tf" class="form">
        <label class="lbl">Departure<input type="datetime-local" name="depart" value="${local}" required></label>
        <div class="row2">
          <label class="lbl">Truck<select name="truck">${TRUCKS.map((t, i) => `<option value="${i}" ${i === 4 ? 'selected' : ''}>${t.name}</option>`).join('')}</select></label>
          <label class="lbl">Free capacity<span class="suffix"><input type="number" name="cap" min="0.5" step="0.5" value="9" required><em>tons</em></span></label>
        </div>
        <label class="lbl">Rate<span class="suffix"><input type="number" name="rate" min="0.5" step="0.1" value="3" required><em>₹ per ton·km</em></span></label>
        <label class="lbl">Note for shippers <input name="notes" maxlength="160" placeholder="e.g. Closed body, can stop on NH44 only"></label>
        <div class="route-summary" id="sum"><span class="muted">Set where the return trip starts and ends to see the road route.</span></div>
        <button class="btn primary block lg" id="pub" disabled>Publish return trip</button>
      </form>
    </aside>
    <div class="map-wrap"><div id="map" class="map"></div></div>`;

    const map = makeMap($('#map', app));
    const lay = L.layerGroup().addTo(map);
    let from = null, to = null, rt = null, seq = 0;
    const ff = locField({ label: 'Starting from (where you delivered)', kind: 'pickup', gps: true, map: () => map, onChange: v => { from = v; calc(); } });
    const tf = locField({ label: 'Heading back to', kind: 'drop', map: () => map, near: () => from, onChange: v => { to = v; calc(); } });
    $('#fields', app).prepend(ff.el); $('#fields', app).append(tf.el);
    const form = $('#tf', app);
    form.truck.onchange = () => { form.cap.value = TRUCKS[form.truck.value].cap; summary(); };
    form.cap.oninput = form.rate.oninput = summary;

    const routeLay = L.layerGroup().addTo(map);
    async function calc() {
      lay.clearLayers(); routeLay.clearLayers(); rt = null; alts = [];
      if (from) L.marker([from.lat, from.lng], { icon: pinIcon('pickup', 'A') }).addTo(lay);
      if (to) L.marker([to.lat, to.lng], { icon: pinIcon('drop', 'B') }).addTo(lay);
      if (!from || !to) { if (from || to) map.setView([(from || to).lat, (from || to).lng], 10); summary(); return; }
      if (!me()) { $('#sum', app).innerHTML = '<span class="muted">Sign in to calculate the road route.</span> <button class="link" type="button" id="si">Sign in</button>'; $('#si', app).onclick = () => loginModal(null, calc); return; }
      const my = ++seq;
      $('#sum', app).innerHTML = '<span class="muted"><span class="spinner"></span> Calculating road route…</span>';
      $('#pub', app).disabled = true;
      let r;
      try { r = await MMApi.req('POST', '/api/route', { from, to }); }
      catch (e) { if (my === seq) $('#sum', app).innerHTML = `<span class="muted">${esc(e.message)}</span>`; return; }
      if (my !== seq) return;
      alts = (r.routes && r.routes.length ? r.routes : [r]).filter(x => x.route && x.route.length > 1);
      // default to the SHORTEST road (least distance); the driver can switch to another one
      choice = alts.reduce((best, a, i) => (a.distanceKm < alts[best].distanceKm ? i : best), 0);
      if (!alts.length) { $('#sum', app).innerHTML = '<span class="muted">Couldn’t find a road route — try again in a minute.</span>'; return; }
      drawRoutes(true);
    }
    let alts = [], choice = 0;
    function drawRoutes(fit) {
      rt = alts[choice];
      routeLay.clearLayers();
      alts.forEach((a, i) => {
        if (i === choice) return;
        L.polyline(a.route, { color: '#7b8798', weight: 5, opacity: 0.55 }).bindTooltip(`Route ${i + 1}: ${fkm(a.distanceKm)} · ${dur(a.durationMin)} — click to use`).on('click', () => { choice = i; drawRoutes(false); }).addTo(routeLay);
      });
      routeLine(routeLay, rt.route, '#ff5a1f', { weight: 6 });
      if (fit) map.fitBounds(L.latLngBounds(alts.flatMap(a => [a.route[0], a.route[a.route.length - 1]]).concat(rt.route)).pad(0.12));
      summary();
    }
    function summary() {
      if (!rt) { if (!(from && to)) $('#sum', app).innerHTML = '<span class="muted">Set where the return trip starts and ends to see the road route.</span>'; $('#pub', app).disabled = true; return; }
      const earn = +form.rate.value * +form.cap.value * rt.distanceKm;
      const fastest = Math.min(...alts.map(a => a.durationMin)), shortest = Math.min(...alts.map(a => a.distanceKm));
      $('#sum', app).innerHTML = `
        ${alts.length > 1 ? `<div class="route-choice"><small>Choose the road you’ll drive</small>${alts.map((a, i) => `
          <label class="${i === choice ? 'on' : ''}"><input type="radio" name="rc" value="${i}" ${i === choice ? 'checked' : ''}>
            <span><b>Route ${i + 1}</b> · ${fkm(a.distanceKm)} · ${dur(a.durationMin)}${a.distanceKm === shortest ? ' <em>shortest</em>' : ''}${a.durationMin === fastest ? ' <em class="fast">fastest</em>' : ''}</span></label>`).join('')}</div>` : ''}
        <div><small>Distance</small><b>${fkm(rt.distanceKm)}</b></div>
        <div><small>Drive time</small><b>${dur(rt.durationMin)}</b></div>
        <div class="price"><small>If fully booked</small><b>≈ ${inr(earn)}</b></div>`;
      $$('input[name=rc]', app).forEach(x => (x.onchange = () => { choice = +x.value; drawRoutes(false); }));
      $('#pub', app).disabled = false;
    }
    form.onsubmit = e => {
      e.preventDefault();
      if (!rt) return;
      requireLogin('Sign in so shippers can see who is driving.', async () => {
        $('#pub', app).disabled = true;
        try {
          const { trip } = await call('POST', '/api/trips', {
            from, to, departAt: new Date(form.depart.value).toISOString(), truck: TRUCKS[form.truck.value].name,
            capacityT: +form.cap.value, rate: +form.rate.value, notes: form.notes.value.trim(), routeIndex: choice,
          });
          sessionStorage.setItem('mm.selTrip', trip.id);
          await MMApi.refresh();
          toast('🎉 Return trip published — shippers on your route can now book it', 'ok');
          location.hash = '#/driver';
        } catch (_) { $('#pub', app).disabled = false; }
      });
    };
    return { destroy() { map.remove(); } };
  }

  /* ---------- DRIVER DASHBOARD ---------- */
  function viewDriver(app) {
    if (!me()) { app.className = 'app-page'; app.innerHTML = signInPrompt('Sign in to manage your trips', 'Post return trips, accept loads and share live GPS with your shippers.'); wireSignIn(app); return {}; }
    app.className = 'app-split';
    app.innerHTML = `
    <aside class="panel">
      <div class="panel-head row-between">
        <div><h2>My return trips</h2><p class="muted">Accept loads, start GPS, and update shippers.</p></div>
        <a class="btn primary sm" href="#/post">${ICON.plus} New</a>
      </div>
      ${NATIVE ? '' : `<div class="hint">${ICON.gps}<span>For tracking with the phone locked, drivers should use the <b>MileMatch Android app</b>. In a browser, keep this page open while driving.</span></div>`}
      <div id="list"></div>
    </aside>
    <div class="map-wrap">
      <div id="map" class="map"></div>
      <div class="map-hud" id="hud"></div>
    </div>`;
    const map = makeMap($('#map', app));
    const lay = L.layerGroup().addTo(map);
    const trucks = truckLayer(map);
    let sel = sessionStorage.getItem('mm.selTrip');
    let lastDrawn = null;

    const mine = () => S().trips.filter(t => t.driverId === me().id).sort((a, b) => (['completed', 'cancelled'].includes(a.status)) - (['completed', 'cancelled'].includes(b.status)) || new Date(a.departAt) - new Date(b.departAt));

    function render() {
      if (!me()) return router();
      const trips = mine();
      if (!trips.some(t => t.id === sel)) sel = trips[0] ? trips[0].id : null;
      if (!trips.length) {
        $('#list', app).innerHTML = `<div class="empty"><div class="empty-ico">${ICON.truck}</div><b>No return trips yet</b><p>Post the route you're driving back on, and shippers along the way can book your empty space.</p><a class="btn primary" href="#/post">Post a return trip</a></div>`;
        drawMap(); return;
      }
      const html = trips.map(t => driverCard(t, t.id === sel)).join('');
      if (html !== lastHtml) {
        lastHtml = html;
        $('#list', app).innerHTML = html;
        wire();
      }
      gpsInfo();
      drawMap();
    }
    let lastHtml = '';
    function wire() {
      $$('.dtrip', app).forEach(c => {
        c.querySelector('.dtrip-head').onclick = () => { sel = c.dataset.id; sessionStorage.setItem('mm.selTrip', sel); render(); };
      });
      $$('[data-a]', app).forEach(b => (b.onclick = e => { e.stopPropagation(); action(b.dataset.a, b.dataset.id, b); }));
    }
    function gpsInfo() {
      const el = $('[data-gpsinfo]', app); if (!el) return;
      el.textContent = tracker.error ? tracker.error : tracker.mode === 'sim' ? 'Testing mode — moving along your route'
        : tracker.last ? `Last fix ${ago(tracker.last.ts)} · ±${Math.round(tracker.acc || 0)} m${gpsQueue.length > 3 ? ` · ${gpsQueue.length} points waiting for network` : ''}` : 'Waiting for GPS fix…';
    }

    function driverCard(t, open) {
      const bs = bookingsFor(t.id).sort((a, b) => b.createdAt - a.createdAt);
      const booked = t.bookedT || 0, pend = bs.filter(b => b.status === 'pending').length;
      const tracking = tracker.tripId === t.id;
      const statusBadge = t.status === 'live' ? '<span class="badge b-live"><span class="live-dot"></span>Live</span>'
        : t.status === 'completed' ? '<span class="badge b-done">Completed</span>'
        : t.status === 'cancelled' ? '<span class="badge b-done">Cancelled</span>' : '<span class="badge b-sched">Scheduled</span>';
      let controls = '';
      if (['scheduled', 'live'].includes(t.status)) {
        const status = tracking
          ? `<span class="live-dot"></span><div><b>${tracker.mode === 'sim' ? 'Simulated drive running' : NATIVE ? 'Background GPS on' : 'Sharing live GPS'}</b><small data-gpsinfo></small></div>`
          : `<span class="dot-off"></span><div><b>Location not shared</b><small>Start when you set off so shippers can track you</small></div>`;
        controls = `<div class="track-box ${tracking ? 'on' : ''}">
          <div class="tb-status">${status}</div>
          <div class="btn-row">
            ${tracking ? `<button class="btn dark sm" data-a="stop" data-id="${t.id}">${ICON.stop} Stop sharing</button>`
              : `<button class="btn primary sm" data-a="gps" data-id="${t.id}">${ICON.gps} ${t.status === 'live' ? 'Resume GPS' : 'Start trip · GPS'}</button>${CFG().allowSimulation ? `<button class="btn ghost sm" data-a="sim" data-id="${t.id}">${ICON.play} Simulate</button>` : ''}`}
            ${t.status === 'live' ? `<button class="btn ghost sm" data-a="complete" data-id="${t.id}">${ICON.check} Complete trip</button>` : `<button class="btn ghost sm" data-a="cancel" data-id="${t.id}">Cancel trip</button>`}
          </div></div>`;
      }
      return `
      <article class="dtrip ${open ? 'open' : ''}" data-id="${t.id}">
        <div class="dtrip-head">
          <div class="row-between">${statusBadge}<span class="tc-time">${when(t.departAt)}</span></div>
          <div class="tc-route"><div><b title="${esc(t.from.name)}">${city(t.from.name)}</b><small>${rest(t.from.name)}</small></div><span class="tc-arrow"><i></i></span><div class="r"><b title="${esc(t.to.name)}">${city(t.to.name)}</b><small>${rest(t.to.name)}</small></div></div>
          <div class="cap"><div class="cap-bar"><i style="width:${Math.min(100, (booked / t.capacityT) * 100)}%"></i></div><span>${booked} / ${t.capacityT} T booked</span>${pend ? `<span class="count">${pend} new</span>` : ''}</div>
        </div>
        ${open ? `<div class="dtrip-body">
          ${controls}
          <h4>Booking requests <span class="muted">${bs.length}</span></h4>
          ${bs.length ? bs.map((b, i) => reqHTML(t, b, i)).join('') : '<p class="muted small">No requests yet. Shippers whose pickup and drop lie on your road will appear here.</p>'}
        </div>` : ''}
      </article>`;
    }

    function reqHTML(t, b, i) {
      const free = availT(t);
      const btns = {
        pending: `<button class="btn primary sm" data-a="accepted" data-id="${b.id}" ${b.weightT > free ? 'disabled title="Not enough free capacity"' : ''}>Accept</button><button class="btn ghost sm" data-a="declined" data-id="${b.id}">Decline</button>`,
        accepted: `<button class="btn primary sm" data-a="picked" data-id="${b.id}">${ICON.box} Mark picked up</button>`,
        picked: `<button class="btn primary sm" data-a="delivered" data-id="${b.id}">${ICON.check} Mark delivered</button>`,
      }[b.status] || '';
      return `<div class="req req-${b.status}">
        <div class="row-between"><div class="driver"><span class="avatar sm">${i + 1}</span><div><b>${esc(b.customerName)}</b><small>${esc(b.goods)} · ${b.weightT} T${b.description ? ' · ' + esc(b.description) : ''}</small></div></div><b class="price-tag">${inr(b.price)}</b></div>
        <div class="req-leg"><span><i class="ldot ldot-pickup"></i>${esc(b.pickup.name)}</span><span><i class="ldot ldot-drop"></i>${esc(b.drop.name)}</span></div>
        <div class="row-between"><span class="st st-${b.status}">${statusLabel(b.status)}</span><div class="btn-row">${b.phone && b.customerId !== me().id ? `<a class="btn ghost sm" href="tel:${esc(b.phone)}" title="${esc(b.phone)}">${ICON.phone} Call</a>` : ''}${btns}</div></div>
      </div>`;
    }

    async function action(a, id, btn) {
      if (btn) btn.disabled = true;
      try {
        if (a === 'gps') return await startTracking(id, 'gps');
        if (a === 'sim') return await startTracking(id, 'sim');
        if (a === 'stop') return stopTracking();
        if (a === 'complete') {
          if (tracker.tripId === id) stopTracking(true);
          await call('PATCH', `/api/trips/${id}`, { status: 'completed' }, 'Trip completed. Nice work!');
          return;
        }
        if (a === 'cancel') {
          return openModal(`<h3>Cancel this trip?</h3><p class="muted">Shippers with pending or accepted bookings will be notified.</p>
            <div class="modal-actions"><button class="btn ghost" data-close>Keep trip</button><button class="btn danger" id="yes">Cancel trip</button></div>`,
            el => { $('#yes', el).onclick = async () => { closeModal(); await call('PATCH', `/api/trips/${id}`, { status: 'cancelled' }, 'Trip cancelled'); }; });
        }
        const msgs = { accepted: 'Booking accepted — the shipper has been notified', picked: 'Marked as picked up', delivered: 'Delivery confirmed ✓', declined: 'Booking declined' };
        await call('PATCH', `/api/bookings/${id}`, { status: a }, msgs[a]);
      } catch (_) { /* toast shown */ } finally { if (btn) btn.disabled = false; }
    }

    let mapSig = null;
    function drawMap() {
      const t = tripById(sel);
      const sig = t ? [t.id, t.status, bookingsFor(t.id).map(b => b.id + b.status).join()].join('|') : '';
      if (sig === mapSig) { hud(); return; }
      mapSig = sig;
      lay.clearLayers();
      if (!t) { $('#hud', app).innerHTML = ''; return; }
      routeLine(lay, t.route, t.status === 'live' ? '#0e9f8e' : '#ff5a1f', { weight: 6 });
      L.marker(t.route[0], { icon: pinIcon('pickup', 'A') }).bindTooltip(esc(t.from.name)).addTo(lay);
      L.marker(t.route[t.route.length - 1], { icon: pinIcon('drop', 'B') }).bindTooltip(esc(t.to.name)).addTo(lay);
      bookingsFor(t.id).filter(b => !['declined', 'cancelled'].includes(b.status)).forEach((b, i) => {
        L.marker([b.pickup.lat, b.pickup.lng], { icon: pinIcon('stop', 'P' + (i + 1)) }).bindTooltip(`Pickup · ${esc(b.customerName)}`).addTo(lay);
        L.marker([b.drop.lat, b.drop.lng], { icon: pinIcon('stopd', 'D' + (i + 1)) }).bindTooltip(`Drop · ${esc(b.customerName)}`).addTo(lay);
      });
      if (lastDrawn !== t.id) { map.fitBounds(L.latLngBounds(t.route).pad(0.12)); lastDrawn = t.id; }
      hud();
    }
    function hud() {
      const t = tripById(sel); if (!t) return;
      const l = locOf(t), p = progressOf(t, l);
      trucks.sync(l ? [{ id: t.id, loc: l, label: 'You' }] : []);
      $('#hud', app).innerHTML = l ? `
        <div><small>Speed</small><b>${Math.round(l.speed || 0)} <i>km/h</i></b></div>
        <div><small>Covered</small><b>${fkm(p.doneKm)}</b></div>
        <div><small>Remaining</small><b>${fkm(p.leftKm)}</b></div>
        <div><small>Updated</small><b>${ago(l.ts)}</b></div>` : '';
      if (tracker.tripId === t.id && l && !map.getBounds().pad(-0.15).contains([l.lat, l.lng])) map.panTo([l.lat, l.lng]);
    }
    render();
    return { update: render, tick() { hud(); gpsInfo(); }, destroy() { map.remove(); } };
  }

  /* ---------- SHIPPER BOOKINGS ---------- */
  const statusLabel = s => ({ pending: 'Waiting for driver', accepted: 'Accepted', picked: 'In transit', delivered: 'Delivered', declined: 'Declined', cancelled: 'Cancelled' }[s] || s);

  function viewBookings(app) {
    app.className = 'app-page';
    function render() {
      if (!me()) { app.innerHTML = signInPrompt('Sign in to see your shipments', 'Book space on trucks already heading your way and track them live.'); wireSignIn(app); return; }
      const list = S().bookings.filter(b => b.customerId === me().id).sort((a, b) => b.createdAt - a.createdAt);
      const html = `
      <div class="page-head"><div><span class="kicker">Shipper</span><h2>My bookings</h2></div><a class="btn primary" href="#/find">${ICON.plus} New shipment</a></div>
      ${list.length ? `<div class="bk-grid">${list.map(bookingCard).join('')}</div>` : `
        <div class="empty big"><div class="empty-ico">${ICON.box}</div><b>No shipments yet</b><p>Search for a truck that's already heading your way and book space on it.</p><a class="btn primary" href="#/find">Find a truck</a></div>`}`;
      if (html === lastHtml) return;
      lastHtml = html; app.innerHTML = html;
      $$('[data-cancel]', app).forEach(b => (b.onclick = () => call('PATCH', `/api/bookings/${b.dataset.cancel}`, { status: 'cancelled' }, 'Booking cancelled').catch(() => {})));
    }
    function bookingCard(b) {
      const t = tripById(b.tripId); if (!t) return '';
      const steps = ['pending', 'accepted', 'picked', 'delivered'];
      const idx = steps.indexOf(b.status);
      const dead = ['declined', 'cancelled'].includes(b.status);
      const l = locOf(t), p = progressOf(t, l);
      let eta = '';
      if (!dead && b.status !== 'delivered') {
        if (t.status !== 'live') eta = t.status === 'cancelled' ? 'Trip was cancelled by the driver' : `Truck departs ${when(t.departAt)}`;
        else if (p) {
          const target = b.status === 'picked' ? b.dropAlongKm : b.pickupAlongKm;
          const left = target - p.doneKm;
          eta = left > 0 ? `${b.status === 'picked' ? 'Drop' : 'Pickup'} in ~${fkm(left)} · about ${dur((left / avgSpeed(t)) * 60)}` : (b.status === 'picked' ? 'Arriving at drop' : 'Truck at your pickup');
        }
      }
      return `
      <article class="bk ${dead ? 'dead' : ''}">
        <div class="row-between"><span class="st st-${b.status}">${statusLabel(b.status)}</span><b class="price-tag">${inr(b.price)}</b></div>
        <div class="req-leg big"><span><i class="ldot ldot-pickup"></i>${esc(b.pickup.name)}</span><span><i class="ldot ldot-drop"></i>${esc(b.drop.name)}</span></div>
        <div class="tc-meta"><span>${ICON.box}${esc(b.goods)} · ${b.weightT} T</span><span>${ICON.route}${fkm(b.segmentKm)}</span><span>${ICON.truck}${esc(t.truck)}</span></div>
        ${dead ? '' : `<ol class="stepper">${steps.map((s, i) => `<li class="${i < idx ? 'done' : i === idx ? 'cur' : ''}"><span></span>${['Requested', 'Accepted', 'Picked up', 'Delivered'][i]}</li>`).join('')}</ol>`}
        ${eta ? `<p class="eta">${ICON.clock}${eta}</p>` : ''}
        <div class="row-between foot">
          <div class="driver"><span class="avatar sm">${esc(initials(t.driverName))}</span><div><b>${esc(t.driverName)}</b><small>${t.phone ? esc(t.phone) : `${city(t.from.name)} → ${city(t.to.name)}`}</small></div></div>
          <div class="btn-row">
            ${b.status === 'pending' || (b.status === 'accepted' && t.status !== 'live') ? `<button class="btn ghost sm" data-cancel="${b.id}">Cancel</button>` : ''}
            ${t.phone && ['accepted', 'picked'].includes(b.status) ? `<a class="btn ghost sm" href="tel:${esc(t.phone)}" title="Call ${esc(t.phone)}">${ICON.phone}</a>` : ''}
            ${['accepted', 'picked'].includes(b.status) ? `<a class="btn primary sm" href="#/track/${b.id}">${ICON.gps} Track live</a>` : ''}
          </div>
        </div>
      </article>`;
    }
    let lastHtml = '';
    render();
    let n = 0;
    return { update: render, tick() { if (++n % 10 === 0) render(); } };
  }

  /* ---------- LIVE TRACK (shipper) ---------- */
  function viewTrack(app, [bid]) {
    app.className = 'app-full';
    const b0 = S().bookings.find(b => b.id === bid);
    if (!me() || !b0) { app.className = 'app-page'; app.innerHTML = me() ? `<div class="empty big"><b>Booking not found</b><a class="btn primary" href="#/bookings">Back to my bookings</a></div>` : signInPrompt('Sign in to track your shipment', 'Live tracking is only visible to the shipper and the driver.'); wireSignIn(app); return {}; }
    app.innerHTML = `<div id="map" class="map"></div>
      <div class="track-card" id="card"></div>
      <button class="follow on" id="follow" title="Follow truck">${ICON.follow}<span>Following</span></button>`;
    const t = tripById(b0.tripId);
    const map = makeMap($('#map', app));
    const cum = cumOf(t);
    routeLine(map, t.route, '#ff5a1f', { weight: 6 });
    const seg = t.route.filter((_, i) => cum[i] >= b0.pickupAlongKm && cum[i] <= b0.dropAlongKm);
    if (seg.length > 1) routeLine(map, seg, '#5b3df5', { weight: 6, flow: false });
    const doneLine = L.polyline([], { color: '#8a94a3', weight: 6, opacity: 0.95, lineCap: 'round' }).addTo(map);
    L.marker(t.route[0], { icon: pinIcon('stopd', 'A') }).bindTooltip('Start: ' + esc(t.from.name)).addTo(map);
    L.marker(t.route[t.route.length - 1], { icon: pinIcon('stopd', 'B') }).bindTooltip('End: ' + esc(t.to.name)).addTo(map);
    L.marker([b0.pickup.lat, b0.pickup.lng], { icon: pinIcon('pickup', 'P') }).bindTooltip('Your pickup').addTo(map);
    L.marker([b0.drop.lat, b0.drop.lng], { icon: pinIcon('drop', 'D') }).bindTooltip('Your drop').addTo(map);
    map.fitBounds(L.latLngBounds(t.route).pad(0.1));
    const trucks = truckLayer(map);
    let follow = true, firstFix = true, eta = null, etaTimer = null;
    $('#follow', app).onclick = e => { follow = !follow; e.currentTarget.classList.toggle('on', follow); $('span', e.currentTarget).textContent = follow ? 'Following' : 'Follow truck'; tick(); };
    map.on('dragstart', () => { follow = false; $('#follow', app).classList.remove('on'); $('#follow span', app).textContent = 'Follow truck'; });

    let etaLoading = false;
    const leftTo = (b, tr, target) => { const p = progressOf(tr, locOf(tr)); return p ? (target === 'drop' ? b.dropAlongKm : b.pickupAlongKm) - p.doneKm : null; };
    async function loadEta() {
      if (etaLoading) return; etaLoading = true;
      try {
        eta = (await MMApi.req('GET', `/api/eta/${bid}`)).eta;
        if (eta) {
          const b = S().bookings.find(x => x.id === bid), tr = tripById(b.tripId);
          const along = eta.from ? MMGeo.nearestOnRoute(tr.route, [eta.from.lat, eta.from.lng], cumOf(tr)).alongKm : null;
          eta.leftAtFetch = along == null ? leftTo(b, tr, eta.target) : (eta.target === 'drop' ? b.dropAlongKm : b.pickupAlongKm) - along;
        }
      } catch (_) {} finally { etaLoading = false; }
      tick();
    }
    loadEta(); etaTimer = setInterval(loadEta, 60e3);

    function tick() {
      const b = S().bookings.find(x => x.id === bid); if (!b) return;
      const tr = tripById(b.tripId); if (!tr) return;
      const l = locOf(tr), p = progressOf(tr, l);
      trucks.sync(l ? [{ id: tr.id, loc: l, label: esc(tr.driverName) }] : []);
      if (p) doneLine.setLatLngs(tr.route.filter((_, i) => cum[i] <= p.doneKm).concat([[l.lat, l.lng]]));
      if (l && follow) { if (firstFix) { map.setView([l.lat, l.lng], 11); firstFix = false; } else map.panTo([l.lat, l.lng]); }

      const total = totalKm(tr);
      const wantTarget = b.status === 'picked' ? 'drop' : 'pickup';
      if (tr.status === 'live' && l && (!eta || eta.target !== wantTarget || eta.leftAtFetch == null) && !etaLoading && (!eta || Date.now() - eta.at > 5000)) loadEta();
      const etaFor = target => {
        if (!eta || eta.target !== target) return '';
        const now = leftTo(b, tr, target);
        const min = eta.leftAtFetch > 0.5 && now != null ? eta.durationMin * Math.max(0, now) / eta.leftAtFetch : eta.durationMin;
        return ` · ETA <b>${dur(min)}</b>${eta.provider === 'google' ? ' <span class="traffic">live traffic</span>' : ''}`;
      };
      let title, sub = '';
      if (b.status === 'delivered') { title = 'Delivered'; sub = 'Your goods reached the drop point.'; }
      else if (['declined', 'cancelled'].includes(b.status)) { title = statusLabel(b.status); }
      else if (tr.status === 'cancelled') { title = 'Trip cancelled'; sub = 'The driver cancelled this trip.'; }
      else if (tr.status !== 'live') { title = 'Waiting for departure'; sub = `${esc(tr.driverName)} plans to leave ${when(tr.departAt)}. Tracking appears here when they start.`; }
      else if (!l) { title = 'Waiting for GPS'; sub = 'The driver has started; the first location fix is on its way.'; }
      else if (b.status === 'picked') {
        const left = b.dropAlongKm - p.doneKm;
        title = left > 0.3 ? 'Your goods are on the way' : 'Arriving at your drop';
        sub = left > 0.3 ? `<b>${fkm(left)}</b> to drop${etaFor('drop')}` : 'The truck is at or near your drop point.';
      } else {
        const left = b.pickupAlongKm - p.doneKm;
        title = left > 0.3 ? 'Truck is heading to your pickup' : 'Truck has reached your pickup';
        sub = left > 0.3 ? `<b>${fkm(left)}</b> away${etaFor('pickup')}` : 'Get your goods ready for loading.';
      }
      const stale = l && Date.now() - l.ts > 3 * 60e3;
      const src = l ? { gps: 'Phone GPS', native: 'Driver app GPS', sim: 'Simulated' }[l.source] || 'GPS' : '';
      $('#card', app).innerHTML = `
        <a class="back" href="#/bookings">← My bookings</a>
        <div class="row-between"><span class="st st-${b.status}">${statusLabel(b.status)}</span>${l ? `<span class="src ${stale ? 'stale' : ''}"><span class="live-dot"></span>${src} · ${ago(l.ts)}</span>` : ''}</div>
        <h2>${title}</h2>
        ${sub ? `<p class="sub">${sub}</p>` : ''}
        ${stale ? '<p class="fine">No update for a few minutes — the driver may be in an area with poor network. Positions will catch up automatically.</p>' : ''}
        <div class="trackbar">
          <div class="tb-line"><i style="width:${p ? p.pct : 0}%"></i></div>
          <span class="tb-pin p" style="left:${(b.pickupAlongKm / total) * 100}%">P</span>
          <span class="tb-pin d" style="left:${(b.dropAlongKm / total) * 100}%">D</span>
          ${p ? `<span class="tb-truck" style="left:${p.pct}%"></span>` : ''}
        </div>
        <div class="row-between tiny muted"><span>${city(tr.from.name)}</span><span>${city(tr.to.name)}</span></div>
        <div class="stat-row">
          <div><small>Speed</small><b>${l ? Math.round(l.speed || 0) : '–'} <i>km/h</i></b></div>
          <div><small>Your stretch</small><b>${fkm(b.segmentKm)}</b></div>
          <div><small>Fare</small><b>${inr(b.price)}</b></div>
        </div>
        <div class="row-between foot">
          <div class="driver"><span class="avatar">${esc(initials(tr.driverName))}</span><div><b>${esc(tr.driverName)}</b><small>${esc(tr.truck)}${tr.phone ? ' · ' + esc(tr.phone) : ''}</small></div></div>
          ${tr.phone ? `<a class="btn primary sm" href="tel:${esc(tr.phone)}">${ICON.phone} Call</a>` : ''}
        </div>`;
    }
    tick();
    return { update: tick, tick, destroy() { clearInterval(etaTimer); map.remove(); } };
  }

  /* ---------- router ---------- */
  let view = null;
  function router() {
    const parts = (location.hash.slice(1) || '/').split('/').filter(Boolean);
    const name = parts[0] || 'home';
    if (view && view.destroy) view.destroy();
    view = null;
    const app = $('#app'); app.className = ''; window.scrollTo(0, 0);
    if ((name === 'post' || name === 'driver') && role !== 'driver') { role = 'driver'; store.set('mm.role', role); }
    if ((name === 'find' || name === 'bookings' || name === 'track') && role !== 'shipper') { role = 'shipper'; store.set('mm.role', role); }
    const V = { home: viewHome, find: viewFind, post: viewPost, driver: viewDriver, bookings: viewBookings, track: viewTrack }[name] || viewHome;
    document.body.dataset.view = name;
    document.body.classList.remove('nav-open');
    view = V(app, parts.slice(1)) || {};
    renderNav();
    if (view.tick) view.tick();
  }

  /* ---------- boot ---------- */
  async function boot() {
    $('#app').innerHTML = '<div class="boot"><span class="spinner"></span> Loading…</div>';
    try { await MMApi.init(); }
    catch (e) { $('#app').innerHTML = `<div class="empty big"><b>Can’t reach MileMatch</b><p>${esc(e.message)}. Check your connection and try again.</p><button class="btn primary" onclick="location.reload()">Retry</button></div>`; return; }
    const ok = await MMMaps.load(MMApi.config());
    if (!ok) toast(esc(MMMaps.error()), 'err');
    document.addEventListener('mm:maps-failed', e => toast(esc(e.detail), 'err'));
    MMApi.subscribe((s, a) => {
      if (a.type === 'LOCATION') { if (view && view.tick) view.tick(); return; }
      if (a.type === 'NOTIFY') { toast(a.msg, a.kind); return; }
      renderNav();
      if (view && view.update) view.update(a);
    });
    // refresh faster while a truck is moving on screen (Netlify / polling mode)
    MMApi.setPollHint(() => !!tracker.tripId || (['track', 'driver', 'find', 'home', 'bookings'].includes(document.body.dataset.view) && S().trips.some(t => t.status === 'live')) || (document.body.dataset.view === 'driver' && S().trips.some(t => me() && t.driverId === me().id && t.status === 'scheduled')));
    window.addEventListener('hashchange', router);
    router();
    // resume GPS sharing after a reload / app restart
    if (tracker.tripId) {
      const t = tripById(tracker.tripId), mode = tracker.mode;
      if (t && t.status === 'live' && me() && t.driverId === me().id) { tracker.tripId = null; startTracking(t.id, mode); }
      else { tracker.tripId = null; persistTracker(); }
    }
    flush();
    setInterval(() => { if (view && view.tick) view.tick(); }, 1000);
  }
  boot();
})();
