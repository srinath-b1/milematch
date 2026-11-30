/*
 * Maps. Uses Google Maps when GOOGLE_MAPS_BROWSER_KEY is set, otherwise free OpenStreetMap (no key, no card).
 * Google Maps integration:
 *  - MMMaps.load(config)         loads the Maps JavaScript API (maps, marker, places)
 *  - MMMaps.suggest / resolve    Places API (New) autocomplete → {name, lat, lng}
 *  - window.L                    a small Leaflet-style facade (map, polyline, marker, circle,
 *                                layerGroup, bounds) implemented on Google Maps, used by app.js
 */
(function () {
  let G = null, cfg = null, failed = null;

  let provider = null; // 'google' | 'osm'

  function loadLeaflet() {
    return new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.append(css);
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      s.onload = resolve;
      s.onerror = () => reject(new Error('Could not load the map (check your internet connection).'));
      document.head.append(s);
    });
  }

  async function load(config) {
    cfg = config;
    if (!config.mapsKey) {
      try { await loadLeaflet(); provider = 'osm'; return true; }
      catch (e) { failed = e.message; return false; }
    }
    provider = 'google';
    window.gm_authFailure = () => {
      failed = 'Google Maps rejected the API key. Check that the key allows this website and that Maps JavaScript API + Places API (New) are enabled.';
      document.dispatchEvent(new CustomEvent('mm:maps-failed', { detail: failed }));
    };
    try {
      await new Promise((resolve, reject) => {
        window.__mmMapsReady = resolve;
        const s = document.createElement('script');
        const region = (config.regionCodes && config.regionCodes[0]) || '';
        s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(config.mapsKey)}&v=weekly&loading=async&callback=__mmMapsReady&language=en${region ? '&region=' + region.toUpperCase() : ''}`;
        s.async = true;
        s.onerror = () => reject(new Error('Could not load Google Maps (check your internet connection).'));
        document.head.append(s);
      });
      const [maps, marker, places] = await Promise.all(['maps', 'marker', 'places'].map(l => google.maps.importLibrary(l)));
      G = { maps, marker, places, core: google.maps };
      return true;
    } catch (e) { failed = e.message; return false; }
  }

  /* ---------------- geometry helpers ---------------- */
  const ll = p => (Array.isArray(p) ? { lat: +p[0], lng: +p[1] } : { lat: +p.lat, lng: +p.lng });

  class Bounds {
    constructor(pts) { this.s = 90; this.n = -90; this.w = 180; this.e = -180; (pts || []).forEach(p => this.extend(p)); }
    extend(p) { const q = ll(p); this.s = Math.min(this.s, q.lat); this.n = Math.max(this.n, q.lat); this.w = Math.min(this.w, q.lng); this.e = Math.max(this.e, q.lng); return this; }
    isValid() { return this.n >= this.s; }
    pad(r) {
      const b = new Bounds(); const dl = (this.n - this.s) * r, dg = (this.e - this.w) * r;
      Object.assign(b, { s: this.s - dl, n: this.n + dl, w: this.w - dg, e: this.e + dg }); return b;
    }
    contains(p) { const q = ll(p); return this.isValid() && q.lat >= this.s && q.lat <= this.n && q.lng >= this.w && q.lng <= this.e; }
    toGoogle() { return { south: this.s, west: this.w, north: this.n, east: this.e }; }
  }

  /* ---------------- map ---------------- */
  class MapW {
    constructor(el, o = {}) {
      this.el = el;
      if (!G) {
        this.map = null;
        el.innerHTML = `<div class="map-off"><b>Map unavailable</b><span>${failed || 'Google Maps is loading…'}</span></div>`;
        return;
      }
      this.map = new G.maps.Map(el, {
        center: ll(o.center || [21.5, 79]), zoom: o.zoom || 5, mapId: cfg.mapId,
        disableDefaultUI: true, zoomControl: true, fullscreenControl: false, clickableIcons: false,
        zoomControlOptions: { position: G.core.ControlPosition.RIGHT_BOTTOM },
        gestureHandling: o.scrollWheelZoom === false ? 'cooperative' : 'greedy',
      });
      this.info = new G.maps.InfoWindow({ disableAutoPan: true, headerDisabled: true });
      this._once = null;
    }
    fitBounds(b) {
      if (!this.map || !b.isValid()) return this;
      if (b.n - b.s < 1e-4 && b.e - b.w < 1e-4) return this.setView([b.n, b.e], 13);
      this.map.fitBounds(b.toGoogle(), 24); return this;
    }
    setView(p, z) { if (this.map) { this.map.setCenter(ll(p)); if (z) this.map.setZoom(z); } return this; }
    panTo(p) { if (this.map) this.map.panTo(ll(p)); return this; }
    getBounds() {
      const g = this.map && this.map.getBounds();
      if (!g) return new Bounds();
      const sw = g.getSouthWest(), ne = g.getNorthEast();
      return new Bounds([[sw.lat(), sw.lng()], [ne.lat(), ne.lng()]]);
    }
    on(ev, fn) { if (this.map) this.map.addListener(ev, fn); return this; }
    once(ev, fn) {
      if (!this.map) return this;
      this.off();
      this._once = G.core.event.addListenerOnce(this.map, ev, e => { this._once = null; fn({ latlng: { lat: e.latLng.lat(), lng: e.latLng.lng() } }); });
      return this;
    }
    off() { if (this._once) { this._once.remove(); this._once = null; } return this; }
    getContainer() { return this.el; }
    remove() { if (this.map) G.core.event.clearInstanceListeners(this.map); this.el.innerHTML = ''; }
    tip(html, opts) { if (!this.info) return; this.info.setContent(`<div class="gtip">${html}</div>`); this.info.open(Object.assign({ map: this.map }, opts)); }
    untip() { if (this.info) this.info.close(); }
  }

  /* ---------------- layers ---------------- */
  class Layer {
    constructor() { this._h = []; this._tip = null; this._map = null; }
    addTo(t) {
      if (t instanceof Group) { t._layers.push(this); t = t._map; }
      this._map = t;
      if (t && t.map && G) { this._create(t); this._wire(); }
      return this;
    }
    bindTooltip(html) { this._tip = html; if (this.g) this._wireTip(); return this; }
    on(ev, fn) { this._h.push([ev, fn]); if (this.g) this._wireEvent(ev, fn); return this; }
    _wire() { this._h.forEach(([e, f]) => this._wireEvent(e, f)); if (this._tip) this._wireTip(); }
    remove() { if (this.g) { this._destroy(); this.g = null; } }
  }

  class Group {
    constructor() { this._layers = []; this._map = null; }
    addTo(m) { this._map = m; return this; }
    clearLayers() { this._layers.forEach(l => l.remove()); this._layers = []; return this; }
  }

  class Poly extends Layer {
    constructor(pts, o) { super(); this.pts = pts; this.o = o || {}; }
    _create(mw) {
      const o = this.o, op = o.opacity == null ? 1 : o.opacity;
      const opt = { path: this.pts.map(ll), strokeColor: o.color, strokeWeight: o.weight || 3, strokeOpacity: op, zIndex: (o.weight || 3) > 7 ? 1 : 3, map: mw.map };
      if (o.dashArray) {
        opt.strokeOpacity = 0;
        opt.icons = [{ icon: { path: G.core.SymbolPath.CIRCLE, scale: Math.max(1.6, (o.weight || 3) / 2), fillColor: o.color, fillOpacity: op, strokeOpacity: 0 }, offset: '0', repeat: '10px' }];
      }
      this.g = new G.maps.Polyline(opt);
    }
    _wireEvent(ev, fn) { this.g.addListener(ev, fn); }
    _wireTip() {
      const mw = this._map;
      this.g.addListener('mouseover', e => mw.tip(this._tip, { position: e.latLng }));
      this.g.addListener('mousemove', e => mw.info.setPosition(e.latLng));
      this.g.addListener('mouseout', () => mw.untip());
    }
    setLatLngs(pts) { this.pts = pts; if (this.g) this.g.setPath(pts.map(ll)); return this; }
    _destroy() { this.g.setMap(null); }
  }

  class Mark extends Layer {
    constructor(p, o) { super(); this.p = ll(p); this.o = o || {}; }
    _icon() { return this.o.icon; }
    _create(mw) {
      const ic = this._icon();
      const el = document.createElement('div');
      el.className = ic.className || '';
      el.innerHTML = ic.html || '';
      const [w, h] = ic.iconSize, [ax, ay] = ic.iconAnchor;
      el.style.cssText = `width:${w}px;height:${h}px;transform:translate(${w / 2 - ax}px,${h - ay}px)`;
      this.el = el;
      this.g = new G.marker.AdvancedMarkerElement({ map: mw.map, position: this.p, content: el, zIndex: this.o.zIndexOffset || null });
    }
    _wireEvent(ev, fn) { if (ev === 'click') this.el.addEventListener('click', e => { e.stopPropagation(); fn(e); }); }
    _wireTip() {
      const mw = this._map;
      this.el.addEventListener('mouseenter', () => mw.tip(this._tip, { anchor: this.g }));
      this.el.addEventListener('mouseleave', () => mw.untip());
    }
    getElement() { return this.el || null; }
    setLatLng(p) {
      const to = ll(p), from = this.p;
      this.p = to;
      if (!this.g) return this;
      cancelAnimationFrame(this._raf);
      const t0 = performance.now(), dur = 900;
      const step = now => {
        const k = Math.min(1, (now - t0) / dur);
        this.g.position = { lat: from.lat + (to.lat - from.lat) * k, lng: from.lng + (to.lng - from.lng) * k };
        if (k < 1) this._raf = requestAnimationFrame(step);
      };
      this._raf = requestAnimationFrame(step);
      return this;
    }
    _destroy() { cancelAnimationFrame(this._raf); this.g.map = null; }
  }

  class Dot extends Mark {
    _icon() {
      const r = this.o.radius || 5, s = r * 2 + (this.o.weight || 2) * 2;
      return { className: 'dot-icon', html: `<span style="width:${s}px;height:${s}px;background:${this.o.fillColor};border:${this.o.weight || 2}px solid ${this.o.color || '#fff'}"></span>`, iconSize: [s, s], iconAnchor: [s / 2, s / 2] };
    }
  }

  class Circ extends Layer {
    constructor(p, o) { super(); this.p = ll(p); this.o = o || {}; }
    _create(mw) {
      const o = this.o;
      this.g = new G.maps.Circle({ map: mw.map, center: this.p, radius: o.radius, strokeColor: o.color, strokeWeight: o.weight || 1, strokeOpacity: 0.7, fillColor: o.color, fillOpacity: o.fillOpacity == null ? 0.1 : o.fillOpacity, clickable: false });
    }
    _wireEvent() {} _wireTip() {}
    _destroy() { this.g.setMap(null); }
  }

  window.L = {
    polyline: (p, o) => new Poly(p, o), marker: (p, o) => new Mark(p, o), circleMarker: (p, o) => new Dot(p, o),
    circle: (p, o) => new Circ(p, o), layerGroup: () => new Group(), divIcon: o => o, latLngBounds: pts => new Bounds(pts),
  };

  /* ---------------- Places autocomplete (Places API New) ---------------- */
  let token = null;
  const shortName = s => String(s || '').split(',').slice(0, 3).map(x => x.trim()).filter(Boolean).join(', ');

  async function suggest(input, near) {
    if (!G) throw new Error(failed || 'Maps not loaded');
    if (!token) token = new G.places.AutocompleteSessionToken();
    const req = { input, sessionToken: token, language: 'en' };
    if (cfg.regionCodes && cfg.regionCodes.length) req.includedRegionCodes = cfg.regionCodes.slice(0, 15);
    if (near) req.origin = ll(near);
    const { suggestions } = await G.places.AutocompleteSuggestion.fetchAutocompleteSuggestions(req);
    return suggestions.filter(s => s.placePrediction).map(s => {
      const p = s.placePrediction, full = p.text.toString();
      return { name: p.mainText ? p.mainText.toString() : shortName(full), full, _p: p };
    });
  }

  async function resolve(item) {
    const place = item._p.toPlace();
    await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location'] });
    token = null; // fetchFields ends the autocomplete session
    return { name: shortName(item.full || place.formattedAddress || place.displayName), lat: place.location.lat(), lng: place.location.lng() };
  }

  /* ---------------- Free provider: OpenStreetMap tiles + Photon search ---------------- */
  function osmMap(el, o = {}) {
    const map = window.L.map(el, { zoomControl: false, worldCopyJump: true, scrollWheelZoom: o.scrollWheelZoom !== false })
      .setView(o.center || [21.5, 79], o.zoom || 5);
    window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    window.L.control.zoom({ position: 'bottomright' }).addTo(map);
    setTimeout(() => map.invalidateSize(), 60);
    return map;
  }

  const INDIA_BBOX = '68.1,6.5,97.5,35.7';
  async function osmSuggest(input, near) {
    let url = `https://photon.komoot.io/api/?q=${encodeURIComponent(input)}&limit=7&lang=en`;
    if (near) url += `&lat=${near.lat}&lon=${near.lng}`;
    if ((cfg.regionCodes || []).length === 1 && cfg.regionCodes[0] === 'in') url += `&bbox=${INDIA_BBOX}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Address search is busy — try again');
    const j = await r.json();
    const seen = new Set();
    return (j.features || []).map(f => {
      const p = f.properties || {};
      const parts = [p.name, p.street && p.housenumber ? p.street + ' ' + p.housenumber : p.street, p.district, p.city !== p.name ? p.city : null, p.state, p.country]
        .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
      const full = parts.join(', ');
      return { name: p.name || parts[0] || 'Place', full, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] };
    }).filter(x => { if (seen.has(x.full)) return false; seen.add(x.full); return true; });
  }

  window.MMMaps = {
    load,
    suggest: (q, near) => (provider === 'osm' ? osmSuggest(q, near) : suggest(q, near)),
    resolve: item => (provider === 'osm' ? Promise.resolve({ name: shortName(item.full), lat: item.lat, lng: item.lng }) : resolve(item)),
    createMap: (el, o) => (provider === 'osm' ? osmMap(el, o) : new MapW(el, o)),
    ready: () => provider === 'osm' || !!G,
    provider: () => provider,
    error: () => failed,
  };
})();
