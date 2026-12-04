'use strict';
/* global L, getCRS, pos, getBounds, floorAt, screenHeading */
// Phone page: gets READ-ONLY data from the desktop app and changes nothing.
const $ = (id) => document.getElementById(id);
// UI language: the server embeds the dictionary in the page as JSON ({ lang, dict }); source strings are Turkish keys.
const I18N = (() => {
  try {
    return JSON.parse(document.getElementById('i18n')?.textContent || '{}');
  } catch {
    return {};
  }
})();
const LANG = I18N.lang === 'tr' ? 'tr' : 'en';
const LOCALE = LANG === 'tr' ? 'tr-TR' : 'en-US';
function T(s, vars) {
  const src = String(s);
  const out = LANG === 'tr' ? src : (I18N.dict || {})[src] ?? src;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m)) : out;
}
const fmtNum = (n) => Number(n).toLocaleString(LOCALE);
// static text and title attributes in index.html (exact match)
function translateStatic(root = document.body) {
  if (LANG === 'tr') return;
  document.title = T(document.title);
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const s = n.nodeValue.trim();
    if (s && T(s) !== s) n.nodeValue = n.nodeValue.replace(s, T(s));
  }
  for (const el of root.querySelectorAll('[title]')) el.title = T(el.title);
}
translateStatic();
const KEY = new URLSearchParams(location.search).get('k') || '';
const api = (p) => fetch(`${p}${p.includes('?') ? '&' : '?'}k=${encodeURIComponent(KEY)}`, { cache: 'no-store' }).then((r) => {
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
});
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MODE_TR = { regular: 'PvP', pve: 'PvE', 'pvp-season': 'PvP Season' };
const FACTION_COLOR = { pmc: '#6fbf73', scav: '#6aa7d6', both: '#e4e2dc', shared: '#c08ae0' };

let st = null; // state coming from the server
let map = null;
let md = null;
let curMap = null;
let svgRoot = null;
let group = null;
let follow = true;
let overview = false;
let zoomedOnce = false;
let lastShot = null;

const icon = (html, cls, size = 16) => L.divIcon({ className: `lm ${cls}`, html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
function arrowIcon(deg) {
  return L.divIcon({
    className: 'player-marker',
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    html: `<svg width="40" height="40" viewBox="-17 -17 34 34" style="transform: rotate(${deg}deg)">
      <circle r="7" fill="#d9b45a" stroke="#111" stroke-width="2"/>
      <path d="M 16 0 L 4 -7 L 7 0 L 4 7 Z" fill="#d9b45a" stroke="#111" stroke-width="1.5"/></svg>`,
  });
}
function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return T('{n} sn önce', { n: s });
  if (s < 3600) return T('{n} dk önce', { n: Math.round(s / 60) });
  return T('{n} sa önce', { n: Math.round(s / 3600) });
}

async function buildMap() {
  md = st.mapData;
  curMap = st.map;
  map?.remove();
  map = null;
  svgRoot = null;
  zoomedOnce = false;
  if (!md) return;
  map = L.map('map', { crs: getCRS(md), zoomSnap: 0.25, minZoom: md.minZoom ?? 1, maxZoom: Math.max(7, md.maxZoom ?? 6), zoomControl: false, attributionControl: true });
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution('tarkov.dev');
  map.createPane('player').style.zIndex = 700;
  const bounds = getBounds(md.bounds);
  map.fitBounds(bounds);
  map.on('dragstart', () => setFollow(false));
  group = L.layerGroup().addTo(map);
  if (md.svgPath) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    L.svgOverlay(svg, md.svgBounds ? getBounds(md.svgBounds) : bounds, { className: 'svg-map' }).addTo(map);
    try {
      const text = await (await api(`/api/svg?map=${encodeURIComponent(curMap)}`)).text();
      svg.innerHTML = text;
      const inner = svg.children[0];
      svg.setAttribute('viewBox', inner.getAttribute('viewBox'));
      for (const g of [...inner.children].filter((c) => c.nodeName === 'g' && c.id)) {
        if (g.id === md.svgLayer || g.dataset.keepWithGroup === md.svgLayer) g.classList.add('base-layer');
        else g.classList.add('hidden-layer', 'overlay-layer');
      }
      svgRoot = svg;
    } catch (e) {
      $('age').textContent = T('Harita çizimi alınamadı: {err}', { err: e.message });
    }
  } else if (md.tilePath) {
    L.tileLayer(md.tilePath, { tileSize: md.tileSize || 256, bounds, maxNativeZoom: md.maxZoom, maxZoom: 8 }).addTo(map);
  }
}

function setFloor(name) {
  if (!svgRoot) return;
  const layer = (md.layers || []).find((l) => l.name === name);
  for (const g of svgRoot.querySelectorAll('.overlay-layer')) g.classList.toggle('hidden-layer', !layer || g.id !== layer.svgLayer);
  svgRoot.closest('.svg-map')?.classList.toggle('off-level', !!layer);
}

function zoomForMeters(meters) {
  const px = Math.min(innerWidth, innerHeight) / 2;
  const z = Math.log2(px / (meters * Math.abs(md.transform?.[0] || 1)));
  return Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), Math.round(z * 4) / 4));
}

function draw() {
  $('mapName').textContent = st.mapName || st.map;
  $('mode').textContent = MODE_TR[st.mode] || st.mode;
  if (!map) {
    $('age').textContent = T('Bu harita için etkileşimli çizim yok.');
    return;
  }
  group.clearLayers();
    // exits (merge those with the same name + nearby) and transits
  const merged = [];
  for (const e of st.extracts) {
    const same = merged.find((m) => m.name === e.name && Math.hypot(m.position.x - e.position.x, m.position.z - e.position.z) < 25);
    if (same) {
      if (same.faction !== e.faction) same.faction = 'both';
    } else merged.push({ ...e });
  }
  for (const e of merged) {
    const c = FACTION_COLOR[e.faction] || FACTION_COLOR.shared;
    L.marker(pos(e.position), { icon: icon(`<span style="background:${c}"></span>`, 'extract', 14), interactive: false })
      .bindTooltip(esc(e.name), { permanent: true, direction: 'right', className: 'tt', offset: [6, 0] })
      .addTo(group);
  }
  for (const t of st.transits) {
    L.marker(pos(t.position), { icon: icon('<span></span>', 'transit', 14), interactive: false })
      .bindTooltip(esc(t.name), { permanent: true, direction: 'right', className: 'tt', offset: [6, 0] })
      .addTo(group);
  }
  for (const t of st.targets) {
    if (t.outline && t.outline.length > 2) L.polygon(t.outline.map(pos), { color: '#f2d06b', weight: 2, fillOpacity: 0.18, interactive: false }).addTo(group);
    L.marker(pos(t.position), { icon: icon(t.possible ? '•' : '★', t.possible ? 'quest possible' : 'quest', 20) })
      .bindPopup(`<b>${esc(t.quest)}</b><br>${esc(t.text)}${t.possible ? `<br><i>${esc(T('olası yer'))}</i>` : ''}`)
      .addTo(group);
  }
  for (const m of st.markers) {
    L.marker(pos(m.position), { icon: icon('📍', 'custom', 20), interactive: false })
      .bindTooltip(esc(m.name || T('İşaret')), { permanent: true, direction: 'top', className: 'tt', offset: [0, -8] })
      .addTo(group);
  }

  const s = st.lastPos;
  const inside = s && getBounds(md.bounds).contains(pos(s.position));
  if (s && inside) {
    L.marker(pos(s.position), { icon: arrowIcon(screenHeading(map, s)), pane: 'player', interactive: false }).addTo(group);
    setFloor(floorAt(md, s.position));
    const isNew = lastShot !== s.fileName;
    lastShot = s.fileName;
    if (follow && !overview) {
      if (!zoomedOnce) {
        map.setView(pos(s.position), zoomForMeters(120), { animate: false });
        zoomedOnce = true;
      } else if (isNew) map.panTo(pos(s.position));
    }
  }
  $('age').textContent = !s ? T('Ekran görüntüsü bekleniyor — oyunda ekran görüntüsü tuşuna bas.') : inside ? T('Konum: {ago}', { ago: ago(s.mtime) }) : T('Son konum bu haritada değil.');

    // target list (nearest to farthest)
  const list = st.targets
    .map((t) => ({ ...t, d: s && inside ? Math.hypot(t.position.x - s.position.x, t.position.z - s.position.z) : null }))
    .sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
  $('tcount').textContent = list.length;
  $('tlist').innerHTML =
    list.map((t, i) => `<li data-i="${i}">${t.d != null ? `<span class="d">${Math.round(t.d)} m</span>` : ''}<div class="q">${esc(t.quest)}</div><div class="t">${esc(t.text)}</div></li>`).join('') ||
    `<li class="t">${esc(T('Bu haritada aktif görev hedefi yok. Görevleri bilgisayardaki uygulamada işaretle.'))}</li>`;
  $('tlist').onclick = (e) => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    setFollow(false);
    map.setView(pos(list[+li.dataset.i].position), zoomForMeters(80));
    $('targets').open = false;
  };
}

function setFollow(v) {
  follow = v;
  if (v) overview = false;
  $('followBtn').classList.toggle('on', follow);
  $('overviewBtn').classList.toggle('on', overview);
}

let refreshing = null;
async function refresh() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      st = await (await api('/api/state')).json();
      if (st.map !== curMap || !map) await buildMap();
      draw();
    } catch (e) {
      $('age').textContent = e.message === 'HTTP 403' ? T('Anahtar geçersiz: QR kodu bilgisayardan yeniden okut.') : T('Bilgisayara ulaşılamadı: {err}', { err: e.message });
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

$('followBtn').onclick = () => {
  setFollow(true);
  const s = st?.lastPos;
  if (map && s) map.setView(pos(s.position), zoomForMeters(120));
};
$('overviewBtn').onclick = () => {
  setFollow(false);
  overview = true;
  $('overviewBtn').classList.add('on');
  if (map) map.fitBounds(getBounds(md.bounds));
};

const es = new EventSource(`/api/events?k=${encodeURIComponent(KEY)}`);
es.addEventListener('update', refresh);
es.onopen = () => {
  $('conn').hidden = true;
  refresh();
};
es.onerror = () => ($('conn').hidden = false);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refresh());
setInterval(() => st && map && draw(), 30000); // keep the "x min ago" text up to date
refresh();
