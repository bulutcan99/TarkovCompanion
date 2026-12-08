'use strict';
/* global L, tq */
// UI. The map projection is identical to getCRS/applyRotation/pos in tarkov.dev's open-source code
// (github.com/the-hideout/tarkov-dev src/pages/map/index.jsx).

const $ = (id) => document.getElementById(id);
// The same page opens in three windows: main window, minimap and GPS (the windows that sit on top of the game)
const VIEW = window.__TQ_VIEW__ || new URLSearchParams(location.search).get('view') || 'main';
const IS_MAIN = VIEW === 'main';
document.body.classList.add('view-' + VIEW);
const state = {
  mapsJson: [], // tarkov.dev maps.json groups
  apiMaps: [], // API: { id name normalizedName nameId }
  tasks: [],
  taskById: new Map(),
  progress: { quests: {}, objectives: {} },
  currentMap: null, // normalizedName
  mapSource: '',
  lastPos: null,
  screens: [],
  tab: 'started',
  expanded: new Set(),
};

// Projeksiyon (getCRS, pos, getBounds, floorAt, screenHeading, findInteractiveMap): mapcore.js

// ---------- helpers ----------
// toast(message, ms) or toast(message, { ms, type: 'ok'|'err'|'info'|'quest'|'pos', action: { label, fn } })
// At most 4 cards stacked; hovering pauses the timer; a repeated identical message does not open a new card.
const TOAST_ICON = { ok: '✓', err: '!', info: 'i', quest: '★', pos: '⌖' };
function toast(msg, opts = {}) {
  if (typeof opts === 'number') opts = { ms: opts };
  const box = $('toast');
  if (!box) return;
  box.hidden = false;
  const type = opts.type || (/indirilemedi|kaydedilemedi|yüklenemedi|hata|yok\b|olmadı|could not|couldn't|failed|error|\bnot (found|saved)\b|\bno \w+ (data|folder)\b/i.test(msg) ? 'err' : /✓|kaydedildi|tamamlandı|\bsaved\b|completed/i.test(msg) ? 'ok' : 'info');
  const ms = opts.ms || (type === 'err' ? 7000 : 3800);
  for (const old of box.children) if (old.dataset.msg === msg) old.remove();
  const el = document.createElement('div');
  el.className = `tst t-${type}`;
  el.dataset.msg = msg;
  el.innerHTML = `<span class="ti">${TOAST_ICON[type] || 'i'}</span><span class="tm"></span>${opts.action ? '<button class="ta"></button>' : ''}<button class="tx" title="${esc(T('Kapat'))}">×</button><i class="tbar" style="animation-duration:${ms}ms"></i>`;
  el.querySelector('.tm').textContent = msg;
  if (opts.action) {
    const b = el.querySelector('.ta');
    b.textContent = opts.action.label;
    b.onclick = () => (opts.action.fn(), close());
  }
  let timer;
  const close = () => {
    clearTimeout(timer);
    el.classList.add('out');
    setTimeout(() => el.remove(), 180);
  };
  const arm = () => (timer = setTimeout(close, ms));
  el.querySelector('.tx').onclick = close;
  el.onmouseenter = () => (clearTimeout(timer), el.classList.add('hold'));
  el.onmouseleave = () => (el.classList.remove('hold'), arm());
  box.prepend(el);
  while (box.children.length > 4) box.lastElementChild.remove();
  arm();
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const interactiveMapData = (normalizedName) => findInteractiveMap(state.mapsJson, normalizedName);

// ---------- map ----------
let map = null;
let mapData = null;
let svgRoot = null;
let playerLayer = null;
let floorTileLayer = null;

function buildMapSelect() {
  const sel = $('mapSelect');
  const names = new Map();
  for (const m of state.apiMaps) if (interactiveMapData(m.normalizedName)) names.set(m.normalizedName, m.name);
  if (!names.size) for (const g of state.mapsJson) if (interactiveMapData(g.normalizedName)) names.set(g.normalizedName, g.normalizedName);
  const sorted = [...names].sort((a, b) => a[1].localeCompare(b[1], LOCALE));
  sel.innerHTML = sorted.map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('');
  if (state.currentMap) sel.value = state.currentMap;
}

async function setMap(normalizedName, source) {
  const md = interactiveMapData(normalizedName);
  if (!md) {
    toast(T('"{name}" için etkileşimli harita verisi yok.', { name: normalizedName }));
    return;
  }
  state.currentMap = normalizedName;
  state.mapSource = source;
  if (notes.tab === 'map') renderNotes();
  $('mapSelect').value = normalizedName;
  $('mapSource').textContent = source;
  mapData = md;
  if (IS_MAIN) tq.selectMap(normalizedName); // so the overlay windows switch to this map too

  if (map) map.remove();
  svgRoot = null;
  floorTileLayer = null;
  gpsLine = null;
  overlayZoomed = false;
  map = L.map('map', {
    crs: getCRS(md),
    zoomSnap: 0.25,
    minZoom: md.minZoom ?? 1,
    maxZoom: Math.max(7, md.maxZoom ?? 6),
    attributionControl: VIEW !== 'gps',
    zoomControl: false,
    dragging: VIEW !== 'gps', // dragging is disabled because the GPS map rotates
    scrollWheelZoom: VIEW !== 'gps',
    doubleClickZoom: VIEW !== 'gps',
  });
  if (IS_MAIN) L.control.zoom({ position: 'bottomright', zoomInTitle: T('Yakınlaş'), zoomOutTitle: T('Uzaklaş') }).addTo(map);
  map.createPane('player').style.zIndex = 700; // keep the arrow above the labels (tooltip is 650)
  if (map.attributionControl) {
    map.attributionControl.setPrefix(false);
    map.attributionControl.addAttribution(IS_MAIN ? T('Harita: {author} · veri: tarkov.dev', { author: esc(md.author || 'tarkov.dev') }) : 'tarkov.dev');
  }
  const bounds = getBounds(md.bounds);
  map.fitBounds(bounds);
  // Per-map: the main window remembers the last viewed spot and zoom
  if (IS_MAIN) {
    try {
      const v = JSON.parse(localStorage.getItem(`view:${normalizedName}`) || 'null');
      if (v && bounds.contains(v.c)) map.setView(v.c, v.z, { animate: false });
    } catch {}
    map.on('moveend', () => localStorage.setItem(`view:${normalizedName}`, JSON.stringify({ c: map.getCenter(), z: map.getZoom() })));
  }

  if (md.svgPath) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const overlay = L.svgOverlay(svg, md.svgBounds ? getBounds(md.svgBounds) : bounds, { className: 'svg-map' });
    overlay.addTo(map);
    try {
      const text = await tq.getAsset(md.svgPath);
      if (mapData !== md) return; // the map changed in the meantime
      svg.innerHTML = text;
      const inner = svg.children[0];
      svg.setAttribute('viewBox', inner.getAttribute('viewBox'));
      for (const g of [...inner.children].filter((c) => c.nodeName === 'g' && c.id)) {
        if (g.id === md.svgLayer || g.dataset.keepWithGroup === md.svgLayer) g.classList.add('base-layer');
        else g.classList.add('hidden-layer', 'overlay-layer');
      }
      svgRoot = svg;
    } catch (e) {
      toast(T('Harita çizimi indirilemedi: {err}', { err: e.message }), 6000);
    }
  } else if (md.tilePath) {
    L.tileLayer(md.tilePath, { tileSize: md.tileSize || 256, bounds, maxNativeZoom: md.maxZoom, maxZoom: 8 }).addTo(map);
  }

  buildFloorSelect();
  renderPlayer();
  renderQuests();
  loadLayers();
}

function buildFloorSelect() {
  const layers = (mapData.layers || []).filter((l) => l.svgLayer || typeof l.tilePath === 'string');
  $('floorRow').hidden = layers.length === 0;
  $('floorSelect').hidden = layers.length === 0;
  $('floorSelect').innerHTML =
    `<option value="">${esc(T('Zemin'))}</option>` + layers.map((l) => `<option value="${esc(l.name)}">${esc(l.name)}</option>`).join('');
}

function setFloor(name) {
  $('floorSelect').value = name || '';
  const layer = (mapData.layers || []).find((l) => l.name === name);
  if (floorTileLayer) {
    floorTileLayer.remove();
    floorTileLayer = null;
  }
  if (svgRoot) {
    const groups = [...svgRoot.children[0].children].filter((c) => c.nodeName === 'g' && c.id);
    for (const g of groups) if (g.classList.contains('overlay-layer')) g.classList.toggle('hidden-layer', !layer || g.id !== layer.svgLayer);
    svgRoot.closest('.svg-map')?.classList.toggle('off-level', !!layer);
  }
  if (layer && !layer.svgLayer && typeof layer.tilePath === 'string') {
    floorTileLayer = L.tileLayer(layer.tilePath, { tileSize: mapData.tileSize || 256, bounds: getBounds(mapData.bounds), maxNativeZoom: mapData.maxZoom, maxZoom: 8 }).addTo(map);
  }
  refreshLevels();
}

// Pick the floor based on the player's height and position
const floorFor = (p) => floorAt(mapData, p);

function arrowIcon(deg) {
  return L.divIcon({
    className: 'player-marker',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    html: `<svg width="34" height="34" viewBox="-17 -17 34 34" style="transform: rotate(${deg}deg)">
      <circle r="7" fill="#d9b45a" stroke="#111" stroke-width="2"/>
      <path d="M 16 0 L 4 -7 L 7 0 L 4 7 Z" fill="#d9b45a" stroke="#111" stroke-width="1.5"/>
    </svg>`,
  });
}

function renderPlayer() {
  if (!map || !mapData) return;
  if (typeof sqDraw === 'function') sqDraw();
  playerLayer?.remove();
  playerLayer = null;
  const s = state.lastPos;
  const info = $('posInfo');
  if (!s) return renderGpsTarget();
  const p = s.position;
  const deg = screenHeading(map, s);
  playerLayer = L.marker(pos(p), { icon: arrowIcon(deg), pane: 'player', interactive: false }).addTo(map);
  const inside = getBounds(mapData.bounds).contains(pos(p));
  if (IS_MAIN) !overviewMode && map.panTo(pos(p));
  else if (inside) followPlayer(p, deg);
  if ($('autoFloor').checked && !$('floorRow').hidden) setFloor(floorFor(p));
  drawTrail(s, inside);
  info.className = 'pos' + (inside ? '' : ' warn');
  info.innerHTML =
    `<div class="pos-head"><span class="dot"></span><b>${T('Konum')}</b> ${esc(s.takenAt.slice(11))} <span class="muted">· ${T('yön {deg}°', { deg: Math.round(s.yaw) })}</span>` +
    `<button class="pos-go" data-posgo="1" title="${esc(T('Konumuma git'))}">⌖</button></div>` +
    (inside ? nearestExtractsHtml(p) : `<div>⚠ ${T('Bu konum seçili haritanın dışında; doğru haritayı seç.')}</div>`);
  if (typeof renderPlanner === 'function') renderPlanner();
  renderGpsTarget();
}

// ---------- player trail: screenshots from the same raid (last 60 min, within this map) ----------
let trailLayer = null;
function drawTrail(s, inside) {
  trailLayer?.remove();
  trailLayer = null;
  if (!inside || VIEW === 'gps') return;
  const b = getBounds(mapData.bounds);
  const t0 = s.mtime || Date.now();
  const pts = state.screens
    .filter((x) => x.position && Math.abs(t0 - (x.mtime || t0)) < 60 * 60 * 1000 && b.contains(pos(x.position)))
    .sort((a, b2) => (a.mtime || 0) - (b2.mtime || 0));
  if (pts.length < 2) return;
  const ll = pts.map((x) => pos(x.position));
  trailLayer = L.layerGroup([
    L.polyline(ll, { color: '#d9b45a', weight: 2, opacity: 0.7, dashArray: '4 6', interactive: false }),
    ...ll.slice(0, -1).map((p, i) =>
      L.circleMarker(p, { radius: 3, color: '#111', weight: 1, fillColor: '#d9b45a', fillOpacity: 0.85 }).bindTooltip(esc(pts[i].takenAt.slice(11)), { direction: 'top' })
    ),
  ]).addTo(map);
}

// ---------- nearest exits (by position, straight-line distance) ----------
function nearestExtracts(p, n = 3) {
  const ex = (typeof layerState !== 'undefined' && layerState.data?.extracts) || [];
  const fac = localStorage.getItem('extractFaction') || 'pmc';
  const seen = new Map();
  for (const e of ex) {
    if (!e.position) continue;
    if (fac === 'pmc' && e.faction === 'scav') continue;
    if (fac === 'scav' && e.faction === 'pmc') continue;
    const d = Math.hypot(e.position.x - p.x, e.position.z - p.z);
    const prev = seen.get(e.name);
    if (!prev || d < prev.d) seen.set(e.name, { e, d });
  }
  return [...seen.values()].sort((a, b) => a.d - b.d).slice(0, n);
}
function nearestExtractsHtml(p) {
  if (!IS_MAIN) return '';
  const list = nearestExtracts(p);
  const fac = localStorage.getItem('extractFaction') || 'pmc';
  if (!list.length) return '';
  const me = map.latLngToContainerPoint(pos(p));
  return `<div class="nx-head"><span class="muted">${T('En yakın çıkış')}</span>
      <span class="seg mini"><button data-xfac="pmc" class="${fac === 'pmc' ? 'active' : ''}">PMC</button><button data-xfac="scav" class="${fac === 'scav' ? 'active' : ''}">Scav</button></span></div>
    <ul class="nx">${list
      .map(({ e, d }) => {
        const q = map.latLngToContainerPoint(pos(e.position));
        const a = (Math.atan2(q.y - me.y, q.x - me.x) * 180) / Math.PI;
        return `<li data-nx="${esc(e.position.x)},${esc(e.position.z)},${esc(e.position.y ?? 0)}" title="${esc(T('Haritada göster'))}"><i class="nx-arrow" style="transform:rotate(${a.toFixed(0)}deg)">➤</i><span class="nx-name">${esc(e.name)}${(e.req || []).length ? `<small class="nx-req">${esc(e.req.map((r) => r.text).join(' · '))}</small>` : ''}</span><b>${Math.round(d)} m</b></li>`;
      })
      .join('')}</ul>`;
}

// ---------- overlay views (minimap / GPS) ----------
let overlayZoomed = false;
let gpsLine = null;
const OVERLAY_RANGE = { minimap: [150, 200], gps: [75, 120] }; // [how many metres, how many pixels of radius they should fit in]

// CRS scale: 1 game metre = |transform[0]| · 2^zoom pixels
function zoomForMeters(meters, pxRadius) {
  const sx = Math.abs(mapData.transform?.[0] || 1);
  const z = Math.log2(pxRadius / (meters * sx));
  return Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), Math.round(z * 4) / 4));
}

function followPlayer(p, deg) {
  const [m, px] = OVERLAY_RANGE[VIEW];
  if (VIEW === 'gps') {
    map.setView(pos(p), zoomForMeters(m, px), { animate: false });
    // The facing direction always points up: the map rotates so the arrow ends up at -90°
    $('map').style.transform = `rotate(${-(deg + 90)}deg)`;
  } else if (overviewMode) {
    // don't follow while F8 full-map view is open
  } else if (!overlayZoomed) {
    map.setView(pos(p), zoomForMeters(m, px), { animate: false });
    overlayZoomed = true;
  } else {
    map.panTo(pos(p));
  }
}

// F7: zoom in on the player (each press toggles between close/medium), F8: full map (press again to go back)
let overviewMode = false;
let closeZoom = false;
function overlayCommand(cmd) {
  if (!map || !mapData || VIEW === 'gps') return;
  const s = state.lastPos;
  const half = Math.min(map.getSize().x, map.getSize().y) / 2;
  map.invalidateSize({ animate: false }); // F8 may have just resized the window
  if (cmd === 'overview' && !overviewMode) {
    overviewMode = true;
    // animate:false — when the window is behind the game, Windows pauses the animation and the zoom is left half-done
    map.fitBounds(getBounds(mapData.bounds), { animate: false });
    return;
  }
  const wasOverview = overviewMode;
  overviewMode = false;
  if (!s) return;
  if (cmd === 'zoomPlayer' && !wasOverview) closeZoom = !closeZoom;
  map.setView(pos(s.position), zoomForMeters(closeZoom ? 50 : 150, half), { animate: false });
  overlayZoomed = true;
}

// Nearest unfinished active quest objective; if none, the nearest of your own markers
function gpsTarget(p) {
  let best = null;
  const consider = (position, name, detail) => {
    const d = Math.hypot(position.x - p.x, position.z - p.z);
    if (!best || d < best.d) best = { position, name, detail, d };
  };
  for (const t of state.tasks) {
    if (state.progress.quests[t.id]?.status !== 'started') continue;
    for (const o of t.objectives || []) {
      if (state.progress.objectives[o.id]) continue;
      for (const pl of o.places || []) if (pl.map === state.currentMap) consider(pl.position, t.name, o.description);
    }
  }
  if (!best) for (const mk of layerState.markers || []) consider(mk.position, mk.name || T('İşaret'), T('Kendi işaretin'));
  return best;
}

function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return T('{n} sn önce', { n: s });
  if (s < 3600) return T('{n} dk önce', { n: Math.round(s / 60) });
  return T('{n} sa önce', { n: Math.round(s / 3600) });
}

let gpsExLayer = null;
function gpsExtractMark(position) {
  gpsExLayer?.remove();
  gpsExLayer = L.polyline([pos(state.lastPos.position), pos(position)], { color: '#7fd67f', weight: 2, opacity: 0.6, dashArray: '2 6', interactive: false }).addTo(map);
}
function renderGpsTarget() {
  if (VIEW !== 'gps' || !map || !mapData) return;
  gpsLine?.remove();
  gpsLine = null;
  gpsExLayer?.remove();
  gpsExLayer = null;
  const r = $('gpsReadout');
  const s = state.lastPos;
  if (!s) {
    r.innerHTML = `<div class="muted">${T('Ekran görüntüsü bekleniyor…')}<br><span class="small">${T('Oyunda ekran görüntüsü tuşuna bas.')}</span></div>`;
    return;
  }
  const p = s.position;
  const age = s.mtime ? `<div class="age">${T('Konum: {ago}', { ago: ago(s.mtime) })}</div>` : '';
  if (!getBounds(mapData.bounds).contains(pos(p))) {
    r.innerHTML = `<div class="warn">${T('Son konum bu haritada değil')}</div>${age}`;
    return;
  }
  const t = gpsTarget(p);
  // Nearest exit (PMC/Scav choice is the same as in the main window)
  const ex = nearestExtracts(p, 1)[0];
  const exLine = ex ? `<div class="gx">⇱ ${esc(ex.e.name)} <b>${Math.round(ex.d)} m</b></div>` : '';
  if (ex) gpsExtractMark(ex.e.position);
  if (!t) {
    r.innerHTML = `<div class="muted">${T('Bu haritada aktif görev hedefi yok')}</div>${exLine}${age}`;
    return;
  }
  gpsLine = L.polyline([pos(p), pos(t.position)], { color: '#f2d06b', weight: 3, dashArray: '6 6', interactive: false }).addTo(map);
  const dy = (t.position.y ?? p.y) - p.y;
  const h = Math.abs(dy) > 3 ? ` <span class="h">${dy > 0 ? '▲' : '▼'} ${Math.round(Math.abs(dy))} m</span>` : '';
  r.innerHTML = `<div class="dist">${Math.round(t.d)} m${h}</div><div class="name">${esc(t.name)}</div><div class="detail">${esc(t.detail)}</div>${exLine}${age}`;
}

window.__overlayInfo = () => ({
  view: VIEW,
  map: state.currentMap,
  zoom: map?.getZoom(),
  rotation: $('map').style.transform,
  lastPos: state.lastPos?.fileName,
  readout: $('gpsReadout')?.innerText,
  hasLine: !!gpsLine,
  locked: document.body.classList.contains('locked'),
  questMarkers: layerState.questCount,
});

// "Windows" menu in the top bar: the in-game overlays, the phone map and the squad, in one place.
// The badge counts what is open right now.
function wireOverlayMenu() {
  const btn = $('ovMenuBtn');
  const menu = $('ovMenu');
  const close = () => {
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  };
  btn.onclick = (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    btn.setAttribute('aria-expanded', String(!menu.hidden));
  };
  document.addEventListener('click', (e) => !menu.hidden && !menu.contains(e.target) && e.target !== btn && close());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !menu.hidden && close());
  // the phone map and the squad open their own window or dialog: get out of the way (the menu sits above dialogs)
  menu.addEventListener('click', (e) => e.target.closest('#ovPhone, #ovSquad') && close());
  const count = () => {
    const n = ['ovMinimap', 'ovGps', 'ovFinder', 'ovPhone', 'ovSquad'].filter((id) => $(id)?.classList.contains('on')).length;
    $('ovOpenN').hidden = !n;
    $('ovOpenN').textContent = n;
    btn.classList.toggle('on', !!n);
  };
  new MutationObserver(count).observe(menu, { subtree: true, attributes: true, attributeFilter: ['class'] });
  count();
}

// The quest panel is remembered per page: open on the Map and the Quest tree, closed on the other pages
// until you open it there (☰ or Ctrl+B). Earlier versions kept one setting for all pages; "closed" is still honoured.
const SIDE_OPEN_ON = new Set(['map', 'tree']);
function sideCollapsedFor(p) {
  const m = JSON.parse(localStorage.getItem('sideByPage') || '{}');
  if (p in m) return m[p];
  if (localStorage.getItem('sideCollapsed') === '1') return true;
  return !SIDE_OPEN_ON.has(p);
}
// remember = false: open it for now (e.g. to show a quest) without changing what this page remembers
function setSide(collapsed, remember = true) {
  document.body.classList.toggle('side-collapsed', collapsed);
  if (remember) {
    const m = JSON.parse(localStorage.getItem('sideByPage') || '{}');
    m[page.current] = collapsed;
    localStorage.setItem('sideByPage', JSON.stringify(m));
  }
  setTimeout(() => map?.invalidateSize(), 50);
}

function renderOverlayState(s) {
  if (!IS_MAIN || !s) return;
  const k = s.keys || {};
  $('ovMinimap').classList.toggle('on', s.minimap.open);
  $('ovMinimap').textContent = `Minimap · ${k.toggleMinimap || '-'}`;
  $('ovGps').classList.toggle('on', s.gps.open);
  $('ovGps').textContent = `GPS · ${k.toggleGps || '-'}`;
  $('ovFinder').classList.toggle('on', !!s.finder?.open);
  $('ovFinder').title = T('Oyunun üstünde eşya bul penceresi. Kısayol: {key}', { key: showAccel(k.toggleFinder) || '-' });
  $('ovLock').textContent = s.locked ? T('🔒 Kilitli') : T('🔓 Taşınabilir');
  $('ovLock').classList.toggle('on', !s.locked);
  $('ovLock').title = T('Kilitliyken tıklamalar oyuna geçer. Taşımak/boyutlandırmak için aç. Kısayol: {key}', { key: k.lock || '-' });
  $('ovSee').classList.toggle('on', !!s.minimap.seeThrough);
  $('ovSee').title = T("Minimap'i yarı saydam yap. Kısayol: {key}", { key: k.seeThrough || '-' });
  // One short line when hotkeys are taken by another program; the app keeps trying and says when they work again
  const busy = s.keyErrors || [];
  if (busy.length && !renderOverlayState.warned) {
    renderOverlayState.warned = true;
    const keys = busy.slice(0, 4).map(showAccel).join(', ') + (busy.length > 4 ? ` +${busy.length - 4}` : '');
    const msg = busy.length === 1 ? T('Bir kısayol başka bir programda: {keys} · Ayarlar → Kısayollar', { keys }) : T('{n} kısayol başka bir programda: {keys} · Ayarlar → Kısayollar', { n: busy.length, keys });
    toast(msg, { type: 'err', ms: 7000 });
  } else if (!busy.length && renderOverlayState.warned) {
    renderOverlayState.warned = false;
    toast(T('Kısayollar artık çalışıyor'), 3000);
  }
}

// ---------- quests ----------
const MODE_TR = { regular: 'PvP', pve: 'PvE', 'pvp-season': 'PvP Season' };
const isManualOnlyTrader = (t) => /lightkeeper|btr/i.test(`${t.trader?.normalizedName || ''} ${t.trader?.name || ''}`);

function questStatus(t) {
  const st = state.progress.quests[t.id]?.status;
  if (st) return st; // started | completed | failed
  const lvl = state.progress.level;
  if (lvl && (t.minPlayerLevel || 0) > lvl) return 'locked';
  const ok = (t.taskRequirements || []).every((r) => {
    const s = state.progress.quests[r.task?.id]?.status;
    const need = r.status || ['complete'];
    if (need.includes('complete') && s === 'completed') return true;
    if (need.includes('active') && (s === 'started' || s === 'completed')) return true;
    if (need.includes('failed') && s === 'failed') return true;
    return false;
  });
  return ok ? 'available' : 'locked';
}
const STATUS_TR = { started: T('Aktif'), completed: T('Tamamlandı'), failed: T('Başarısız'), available: T('Alınabilir'), locked: T('Kilitli') };

function onCurrentMap(t) {
  const m = state.currentMap;
  if (!m) return true;
  return t.map?.normalizedName === m || (t.objectives || []).some((o) => (o.maps || []).some((x) => x.normalizedName === m));
}

// Weighted progress 0-100: optional objectives don't count, counted objectives (2/5 kills) count partially
function questPct(t) {
  const req = (t.objectives || []).filter((o) => !o.optional);
  if (!req.length) return 0;
  const got = req.reduce((s, o) => {
    if (state.progress.objectives[o.id]) return s + 1;
    const n = state.progress.objCounts?.[o.id] || 0;
    return s + (o.count > 1 ? Math.min(1, n / o.count) : 0);
  }, 0);
  return Math.round((got / req.length) * 100);
}

// Extra quest filter (Kappa, Lightkeeper, quests that need items / FiR items / keys) and the sort inside each group
state.questOnly = localStorage.getItem('questOnly') || '';
state.questSort = localStorage.getItem('questSort') || 'level';
function questOnlyOk(t) {
  const f = state.questOnly;
  if (!f) return true;
  if (f === 'kappa') return !!t.kappaRequired;
  if (f === 'lightkeeper') return !!t.lightkeeperRequired;
  if (typeof objItemsOf !== 'function') return true;
  if (!idb.data) {
    // these filters need the item data: show everything until it has loaded
    if (!idb.loading && !idb.error) loadItemDb(false).then(() => idb.data && renderQuests());
    return true;
  }
  const open = (t.objectives || []).filter((o) => !state.progress.objectives[o.id]);
  if (f === 'items') return open.some((o) => objItemsOf(o.id).length);
  if (f === 'fir') return open.some((o) => objItemsOf(o.id).some((x) => x.fir));
  if (f === 'keys') return !!idb.data && (questIndex().get(t.id)?.keys.size || 0) > 0;
  return true;
}
const QUEST_SORT = {
  level: (a, b) => (a.minPlayerLevel || 0) - (b.minPlayerLevel || 0),
  xp: (a, b) => (b.experience || 0) - (a.experience || 0),
  progress: (a, b) => questPct(b) - questPct(a),
  unlocks: (a, b) => (typeof graph !== 'undefined' ? (graph.unlocks.get(b.id) || 0) - (graph.unlocks.get(a.id) || 0) : 0),
  name: (a, b) => a.name.localeCompare(b.name, LOCALE),
};

function renderQuests() {
  const list = $('questList');
  if (!state.tasks.length) {
    list.innerHTML = '';
    return;
  }
  const q = lc($('questSearch').value.trim());
  const thisMap = $('thisMapOnly').checked;
  const counts = { started: 0, available: 0, completed: 0, all: state.tasks.length };
  const rows = [];
  let hiddenN = 0;
  for (const t of state.tasks) {
    const st = questStatus(t);
    if (st in counts) counts[st]++;
    if (state.tab !== 'all' && st !== state.tab) continue;
    if (thisMap && !onCurrentMap(t)) continue;
    if (q && !lc(`${t.name} ${t.trader?.name}`).includes(q)) continue;
    if (!questOnlyOk(t)) continue;
    if (questHidden.has(t.id) && !state.showHidden && !q) {
      hiddenN++;
      continue;
    }
    rows.push([t, st]);
  }
  for (const b of document.querySelectorAll('#questTabs button')) {
    const n = counts[b.dataset.tab];
    b.innerHTML = `${b.textContent.replace(/\s*\d+$/, '')}<span class="n">${n}</span>`;
  }
  if (state.questSort === 'unlocks' && typeof buildGraph === 'function') buildGraph();
  const by = QUEST_SORT[state.questSort] || QUEST_SORT.level;
  rows.sort((a, b) => (a[0].trader?.name || '').localeCompare(b[0].trader?.name || '', LOCALE) * (state.groupBy === 'trader' ? 1 : 0) || by(a[0], b[0]) || QUEST_SORT.level(a[0], b[0]));
  const hiddenLine = hiddenN || state.showHidden ? `<li class="qhidden"><button data-showhidden="1">${state.showHidden ? T('Gizli görevleri sakla') : T('{n} gizli görev · göster', { n: hiddenN })}</button></li>` : '';
  list.innerHTML = (questListHtml(rows, q || thisMap) || emptyQuestHtml(q, thisMap)) + hiddenLine;
  renderQuestMarkers();
  renderGpsTarget();
  if (typeof renderPlanner === 'function') renderPlanner();
  if (typeof onQuestsChanged === 'function') onQuestsChanged(); // pages.js: quest tree / traders
}

// Favourite and hidden quests (this computer only), and how the list is grouped
const questFav = new Set(JSON.parse(localStorage.getItem('questFav') || '[]'));
const questHidden = new Set(JSON.parse(localStorage.getItem('questHidden') || '[]'));
const saveQuestMarks = () => {
  localStorage.setItem('questFav', JSON.stringify([...questFav]));
  localStorage.setItem('questHidden', JSON.stringify([...questHidden]));
};
state.groupBy = localStorage.getItem('questGroup') || 'trader';
state.showHidden = false;
// Maps where a quest still has work to do (unfinished objectives), else all its maps
function questWorkMaps(t) {
  const s = new Set();
  for (const o of t.objectives || []) if (!o.optional && !state.progress.objectives[o.id]) for (const m of o.maps || []) s.add(m.name);
  if (!s.size && t.map?.name) s.add(t.map.name);
  return [...s];
}

// Group quests by trader (or map); recommended ones go on top in the "Available" tab
const collapsedTraders = new Set(JSON.parse(localStorage.getItem('collapsedTraders') || '[]'));
function traderImg(name) {
  const tr = typeof page !== 'undefined' && page.traders?.list?.find((x) => x.name === name || x.normalizedName === String(name || '').toLowerCase());
  return tr?.imageLink ? `<img class="tav" src="${esc(tr.imageLink)}" alt="" loading="lazy"/>` : `<span class="tav ph">${esc(String(name || '?').slice(0, 1))}</span>`;
}
function questListHtml(rows, filtered) {
  if (!rows.length) return '';
  let html = '';
  if (state.tab === 'available' && !filtered && typeof suggestions === 'function') {
    const sug = suggestions(4);
    if (sug.length)
      html += `<li class="qgroup sug-head"><span class="star">★</span><b>${T('Önerilen')}</b><span class="muted small">${T('çok görev açan, Kappa, aynı harita')}</span></li>` +
        sug.map((s) => questHtml(s.t, 'available', s.reasons.join(' · '))).join('');
  }
  const favs = rows.filter(([t]) => questFav.has(t.id));
  if (favs.length) html += `<li class="qgroup fav-head"><span class="star">★</span><b>${T('Favoriler')}</b><span class="n">${favs.length}</span></li>` + favs.map(([t, st]) => questHtml(t, st)).join('');
  if (state.groupBy === 'none') return html + rows.filter(([t]) => !questFav.has(t.id)).map(([t, st]) => questHtml(t, st)).join('');
  const groups = new Map();
  const byMap = state.groupBy === 'map';
  for (const [t, st] of rows) {
    const keys = byMap ? (questWorkMaps(t).length ? questWorkMaps(t) : [T('Haritasız')]) : [t.trader?.name || '?'];
    for (const k of keys) {
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push([t, st]);
    }
  }
  const ordered = byMap ? [...groups].sort((x, y) => y[1].length - x[1].length) : [...groups];
  for (const [name, list] of ordered) {
    const closed = collapsedTraders.has(name) && !filtered;
    const icon = byMap ? `<span class="tav ph">◎</span>` : traderImg(name);
    html += `<li class="qgroup ${closed ? 'closed' : ''}" data-tgroup="${esc(name)}">${icon}<b>${esc(name)}</b><span class="n">${list.length}</span><span class="chev">▾</span></li>`;
    if (closed) continue;
    for (const [t, st] of list) {
      html += questHtml(t, st);
    }
  }
  return html;
}
function emptyQuestHtml(q, thisMap) {
  if (q) return `<li class="empty"><b>${T('“{q}” için görev yok', { q: esc(q) })}</b><span>${T('Aramayı değiştir ya da <b>Tümü</b> sekmesine bak.')}</span></li>`;
  if (thisMap) return `<li class="empty"><b>${T('Bu haritada görev yok')}</b><span>${T('“bu harita” kutusunu kaldırınca tüm haritalar görünür.')}</span></li>`;
  if (state.tab === 'started')
    return `<li class="empty"><b>${T('Aktif görevin yok')}</b><span>${T('Oyunda aldığın görevler loglardan kendiliğinden buraya düşer. Daha önce aldıklarını bir kere seçmen gerekiyor.')}</span><button data-wizard="1" class="primary">${T('Devam eden görevlerimi seç')}</button></li>`;
  if (state.tab === 'completed') return `<li class="empty"><b>${T('Henüz tamamlanan görev yok')}</b><span>${T('Bitirdiğin görevler burada toplanır.')}</span></li>`;
  return `<li class="empty"><b>${T('Bu sekmede görev yok')}</b></li>`;
}

function questHtml(t, st, why) {
  const rec = state.progress.quests[t.id];
  const open = state.expanded.has(t.id);
  const objList = t.objectives || [];
  const doneN = objList.filter((o) => state.progress.objectives[o.id]).length;
  const pct = questPct(t);
  const pctTxt = LANG === 'tr' ? `%${pct}` : `${pct}%`;
  const rw = t.rewards || {};
  const rwItems = (rw.items || []).map((r) => {
    const it = typeof itemOf === 'function' ? itemOf(r.id) : null;
    if (r.id === '5449016a4bdc2d6f028b456f') return `${fmtNum(r.count)} ₽`;
    if (r.id === '5696686a4bdc2da3298b456a') return `${fmtNum(r.count)} $`;
    if (r.id === '569668774bdc2da2298b4568') return `${fmtNum(r.count)} €`;
    return it ? `${r.count > 1 ? r.count + '× ' : ''}${it.short || it.name}` : null;
  }).filter(Boolean);
  const rewards = [t.experience ? `${fmtNum(t.experience)} XP` : null, ...(rw.standing || []).filter((s) => s.value).map((s) => `${s.trader} ${s.value > 0 ? '+' : ''}${s.value}`), ...rwItems].filter(Boolean);
  const objs = open
    ? `<ul class="obj">${objList
        .map((o) => {
          const done = !!state.progress.objectives[o.id];
          const n = state.progress.objCounts?.[o.id] || 0;
          const counter = o.count > 1 && !['traderLevel', 'skill', 'experience', 'traderStanding'].includes(o.type)
            ? `<span class="ctr"><button data-cdec="${esc(o.id)}" data-max="${o.count}">−</button><b>${done ? o.count : n}/${o.count}</b><button data-cinc="${esc(o.id)}" data-max="${o.count}">+</button></span>`
            : '';
          const here = (o.places || []).some((p) => p.map === state.currentMap);
          const placed = !!o.places?.length;
          const fo = questFocus.quest === t.id && questFocus.obj === o.id;
          const goTitle = here ? T('Haritada göster') : T('Haritada göster: {map}', { map: state.apiMaps.find((m) => m.normalizedName === o.places?.[0]?.map)?.name || '' });
          return `<li class="${done ? 'done' : ''}${placed ? ' placed' : ''}${fo ? ' focus' : ''}"${placed ? ` data-fobj="${esc(o.id)}" data-fq="${t.id}"` : ''}><input type="checkbox" data-obj="${esc(o.id)}" ${done ? 'checked' : ''}/><span>${esc(o.description)}${o.optional ? ` <i class="opt">${T('(isteğe bağlı)')}</i>` : ''}${placed ? ` <button class="goto${here ? '' : ' away'}" data-goto="${esc(o.id)}" data-fq="${t.id}" title="${esc(goTitle)}">◎</button>` : ''}${typeof objItemsHtml === 'function' ? objItemsHtml(o.id) : ''}</span>${counter}</li>`;
        })
        .join('')}</ul>
      ${rewards.length ? `<div class="rewards"><span class="muted">${T('Ödül:')}</span> ${rewards.map((r) => `<span>${esc(r)}</span>`).join('')}</div>` : ''}
      <div class="actions">
        ${st !== 'started' ? `<button data-set="started" data-id="${t.id}">${T('Aktif yap')}</button>` : ''}
        ${st !== 'completed' ? `<button data-set="completed" data-id="${t.id}">${T('Tamamlandı')}</button>` : ''}
        ${rec ? `<button data-set="" data-id="${t.id}">${T('Sıfırla')}</button>` : ''}
        ${t.wikiLink ? `<button data-wiki="${esc(t.wikiLink)}">Wiki</button>` : ''}
        <button data-hide="${t.id}">${questHidden.has(t.id) ? T('Göster') : T('Gizle')}</button>
      </div>`
    : '';
  const note = isManualOnlyTrader(t)
    ? `<div class="warnnote">${T('Bu tüccarın görevleri raid içinde loglara her zaman yazılmıyor; gerekirse elle işaretle.')}</div>`
    : '';
  const opens = typeof graph !== 'undefined' && typeof buildGraph === 'function' ? (buildGraph(), graph.unlocks.get(t.id) || 0) : 0;
  const fav = questFav.has(t.id);
  const helps = open ? (typeof questExtrasHtml === 'function' ? questExtrasHtml(t) : '') + helpsUnlockHtml(t) : '';
  const badge = rec?.source === 'log' ? `<span class="badge log" title="${esc(T('Loglardan otomatik'))}">${STATUS_TR[st]} · log</span>` : `<span class="badge">${STATUS_TR[st]}</span>`;
  return `<li class="quest s-${st}${questFocus.quest === t.id ? ' qfocus' : ''}" data-id="${t.id}">
    <div class="top" data-toggle="${t.id}">
      <div><div class="name"><button class="qstar${fav ? ' on' : ''}" data-fav="${t.id}" title="${esc(fav ? T('Favorilerden çıkar') : T('Favorilere ekle'))}">${fav ? '★' : '☆'}</button>${esc(t.name)}${newTag(t)}</div>
      <div class="meta">${metaHtml(t, st, why, objList, doneN, pctTxt, opens)}</div>${why ? `<div class="why">★ ${esc(why)}</div>` : ''}</div>
      ${badge}
    </div>${st === 'started' && objList.some((o) => !o.optional) ? `<div class="qbar" title="${esc(T('{done}/{total} hedef', { done: doneN, total: objList.length }))} · ${pctTxt}"><i style="width:${pct}%"></i></div>` : ''}${open ? note : ''}${objs}${helps}</li>`;
}

// The small grey line under a quest's name: trader (in mixed lists), level, map, Kappa, how many quests it opens, progress
// Level a quest needs; starter quests (level 0/1) say "any level"
const lvTxt = (t) => (t.minPlayerLevel > 1 ? T('Sv {n}', { n: t.minPlayerLevel }) : T('her seviye'));
function metaHtml(t, st, why, objList, doneN, pctTxt, opens) {
  const parts = [];
  if (why || state.groupBy === 'map') parts.push(esc(t.trader?.name || ''));
  if (t.minPlayerLevel > 1) parts.push(T('Sv {n}', { n: t.minPlayerLevel }));
  if (t.map) parts.push(`<span class="mapchip${t.map.normalizedName === state.currentMap ? ' here' : ''}">${esc(t.map.name)}</span>`);
  if (t.kappaRequired) parts.push('<span class="kappa">Kappa</span>');
  if (opens && st !== 'completed') parts.push(`<span class="opens" title="${esc(T('Bitince açılan görevler (dolaylı dahil)'))}">${T('{n} görev açar', { n: opens })}</span>`);
  // "1/3 objectives" reads better than a bare percentage; the weighted % is in the tooltip
  if (st === 'started' && objList.length) parts.push(`<span class="ocount" title="${esc(pctTxt)}">${esc(T('{done}/{total} hedef', { done: doneN, total: objList.length }))}</span>`);
  return parts.filter(Boolean).join(' · ');
}

// "Helps unlock": quests that need this one, and whether anything else still blocks them
function helpsUnlockHtml(t) {
  if (typeof graph === 'undefined') return '';
  const kids = (graph.children.get(t.id) || []).map((id) => state.taskById.get(id)).filter(Boolean);
  if (!kids.length) return '';
  const lvl = state.progress.level;
  const rows = kids.map((k) => {
    const st = questStatus(k);
    const others = (k.taskRequirements || []).filter((r) => r.task?.id !== t.id && state.taskById.has(r.task?.id) && !reqMet(r));
    const lvlBlock = lvl && (k.minPlayerLevel || 0) > lvl;
    const state_ = st === 'completed' || st === 'started' ? st : others.length || lvlBlock ? 'blocked' : 'ready';
    const why = state_ === 'blocked'
      ? [...others.slice(0, 2).map((r) => state.taskById.get(r.task.id)?.name), lvlBlock ? T('Sv {n}', { n: k.minPlayerLevel }) : null, others.length > 2 ? `+${others.length - 2}` : null].filter(Boolean).join(', ')
      : '';
    const pill = state_ === 'ready' ? `<span class="pill ok">${T('hazır')}</span>` : state_ === 'blocked' ? `<span class="pill bad">${T('bekliyor')}</span>` : `<span class="pill">${STATUS_TR[st]}</span>`;
    return `<li data-reveal-q="${k.id}">${pill}<span class="nm">${esc(k.name)}</span>${why ? `<span class="muted small">${esc(why)}</span>` : ''}</li>`;
  });
  return `<div class="helps"><div class="label">${T('Açtığı görevler')}</div><ul>${rows.join('')}</ul></div>`;
}

// ---------- newly unlocked quests ----------
// When a quest is finished (or taken), finds which dependent quests have been unlocked.
// Only looks at quest prerequisites in tarkov.dev; unlocks tied to server variables can't be predicted.
const NEW_TTL = 24 * 3600e3;
const newTasks = new Map(Object.entries(JSON.parse(localStorage.getItem('newTasks') || '{}')).filter(([, v]) => Date.now() - v.at < NEW_TTL));
function saveNewTasks() {
  localStorage.setItem('newTasks', JSON.stringify(Object.fromEntries(newTasks)));
}
function reqMet(r) {
  const s = state.progress.quests[r.task?.id]?.status;
  const need = r.status || ['complete'];
  return (need.includes('complete') && s === 'completed') || (need.includes('active') && (s === 'started' || s === 'completed')) || (need.includes('failed') && s === 'failed');
}
const hoursTr = (sec) => (sec >= 3600 ? T('{n} saat', { n: Math.round(sec / 3600) }) : T('{n} dk', { n: Math.max(1, Math.round(sec / 60)) }));
function unlockedBy(questId) {
  const out = [];
  for (const t of state.tasks) {
    if (state.progress.quests[t.id]?.status) continue;
    const reqs = t.taskRequirements || [];
    if (!reqs.some((r) => r.task?.id === questId) || !reqs.every(reqMet)) continue;
    const lvl = state.progress.level;
    const levelLock = lvl && (t.minPlayerLevel || 0) > lvl ? t.minPlayerLevel : null;
    out.push({ t, levelLock, delay: t.delayMin ? (t.delayMin === t.delayMax ? hoursTr(t.delayMin) : `${hoursTr(t.delayMin)}–${hoursTr(t.delayMax)}`) : null });
  }
  return out;
}
function announceUnlocks(questId) {
  const list = unlockedBy(questId);
  if (!list.length) return;
  for (const u of list) newTasks.set(u.t.id, { at: Date.now(), from: questId });
  saveNewTasks();
  const label = (u) => `${u.t.name}${u.levelLock ? ' ' + T("(Sv {n}'de)", { n: u.levelLock }) : u.delay ? ' ' + T('(~{time} sonra)', { time: u.delay }) : ''}`;
  const names = list.slice(0, 3).map(label).join(', ') + (list.length > 3 ? ` +${list.length - 3}` : '');
  toast(list.length > 1 ? T('Yeni açılan görevler: {names}', { names }) : T('Yeni açılan görev: {names}', { names }), {
    ms: 10000,
    type: 'quest',
    action: typeof revealQuest === 'function' ? { label: T('Göster'), fn: () => revealQuest(list[0].t.id) } : null,
  });
}
function newTag(t) {
  const n = newTasks.get(t.id);
  if (!n) return '';
  if (state.progress.quests[t.id]?.status) {
    newTasks.delete(t.id);
    saveNewTasks();
    return '';
  }
  const from = state.taskById.get(n.from)?.name;
  const d = t.delayMin ? ' · ' + T('tüccarda ~{time} sonra görünür', { time: hoursTr(t.delayMin) }) : '';
  return `<span class="newtag" title="${esc(from ? T('“{name}” bitince açıldı', { name: from }) + d : T('Yeni açıldı'))}">${T('yeni')}</span>`;
}

// ---------- chain: when marking a quest active/completed, find its predecessors ----------
// Prerequisites requested as "complete" are marked completed; those requested only as "active" must be at least active.
function prerequisiteChanges(taskId) {
  const want = new Map(); // id -> 'completed' | 'started'
  const visit = (id) => {
    const t = state.taskById.get(id);
    if (!t) return;
    for (const r of t.taskRequirements || []) {
      const rid = r.task?.id;
      if (!rid || !state.taskById.has(rid)) continue;
      const need = r.status || ['complete'];
      if (need.includes('failed') && !need.includes('complete')) continue; // failure branch: leave it alone
      const target = need.includes('complete') ? 'completed' : 'started';
      if (want.get(rid) === 'completed') continue;
      want.set(rid, target);
      visit(rid);
    }
  };
  visit(taskId);
  const changes = [];
  for (const [id, target] of want) {
    const cur = state.progress.quests[id]?.status;
    if (cur === 'completed' || cur === 'failed') continue;
    if (target === 'started' && cur === 'started') continue;
    changes.push({ id, status: target });
  }
  return changes;
}

async function setQuestWithChain(id, status) {
  const t = state.taskById.get(id);
  const chain = prerequisiteChanges(id);
  if (!chain.length) {
    state.progress = await tq.setQuests([{ id, status }]);
    if (status === 'completed') announceUnlocks(id);
    return renderAll();
  }
  const names = chain
    .map((c) => ({ ...c, t: state.taskById.get(c.id) }))
    .sort((a, b) => (a.t.trader?.name || '').localeCompare(b.t.trader?.name || '', LOCALE) || (a.t.minPlayerLevel || 0) - (b.t.minPlayerLevel || 0))
    .map((c) => `<li>${esc(c.t.name)} <span class="muted">(${esc(c.t.trader?.name)}) → ${STATUS_TR[c.status]}</span></li>`)
    .join('');
  const choice = await modal(
    T('“{name}” {status} olarak işaretlensin', { name: esc(t?.name), status: lc(STATUS_TR[status]) }),
    `<p>${T('Bu görevi alabilmek için önceki <b>{n}</b> görevin bitmiş olması gerekiyor. Bunları da işaretleyeyim mi?', { n: chain.length })}</p><ul class="chain">${names}</ul>
     <p class="muted">${T('Yanlış olursa her görevi sonradan tek tek “Sıfırla” ile geri alabilirsin.')}</p>`,
    [
      { id: 'cancel', label: T('Vazgeç') },
      { id: 'only', label: T('Sadece bu görev') },
      { id: 'all', label: T('Evet, {n} görevi işaretle', { n: chain.length + 1 }), primary: true },
    ]
  );
  if (choice === 'cancel' || !choice) return;
  const list = choice === 'all' ? [...chain.map((c) => ({ ...c, bulk: true })), { id, status }] : [{ id, status }];
  state.progress = await tq.setQuests(list);
  toast(T('{n} görev güncellendi', { n: list.length }));
  if (status === 'completed') announceUnlocks(id);
  renderAll();
}

// ---------- interface size (main window only, applied right away) ----------
const uiZoom = () => +localStorage.getItem('uiZoom') || 1;
if (IS_MAIN) {
  if (uiZoom() !== 1) tq.setZoom?.(uiZoom()).catch(() => {});
  document.addEventListener('change', (e) => {
    if (e.target.id !== 'setZoom') return;
    localStorage.setItem('uiZoom', e.target.value);
    tq.setZoom?.(+e.target.value).catch(() => {});
  });
}

// ---------- window (modal) ----------
function modal(title, bodyHtml, buttons) {
  return new Promise((resolve) => {
    $('modalTitle').innerHTML = title;
    $('modalBody').innerHTML = bodyHtml;
    $('modalButtons').innerHTML = buttons
      .map((b) => `<button data-choice="${b.id}" class="${b.primary ? 'primary' : b.danger ? 'danger' : ''}">${esc(b.label)}</button>`)
      .join('');
    $('modal').hidden = false;
    const back = document.activeElement;
    const done = (v) => {
      $('modal').hidden = true;
      $('modalButtons').onclick = null;
      $('modalClose').onclick = null;
      document.onkeydown = null;
      back?.focus?.();
      resolve(v);
    };
    $('modalClose').onclick = () => done(null);
    // focus the first field, else the main button
    const focusable = () => [...document.querySelectorAll('#modal .dialog :is(button, input, select, textarea, [tabindex]):not([disabled]):not([hidden])')].filter((el) => el.offsetParent);
    setTimeout(() => ($('modalBody').querySelector('input:not([type=checkbox]):not([readonly]), select, textarea') || $('modalButtons').querySelector('.primary') || $('modalButtons').querySelector('button'))?.focus(), 0);
    $('modalButtons').onclick = (e) => {
      const c = e.target.closest('[data-choice]')?.dataset.choice;
      if (c) done(c);
    };
    document.onkeydown = (e) => {
      if (e.key === 'Tab') {
        // keep Tab inside the dialog
        const f = focusable();
        if (!f.length) return;
        const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) (e.preventDefault(), f[f.length - 1].focus());
        else if (!e.shiftKey && (i === -1 || i === f.length - 1)) (e.preventDefault(), f[0].focus());
      } else if (e.key === 'Escape') done(null);
      else if (e.key === 'Enter' && e.target.matches?.('#modalBody input[data-enter]')) $('modalButtons').querySelector('.primary')?.click();
    };
  });
}

// ---------- hotkey capture ----------
const showAccel = (a) => String(a || '').replace('CommandOrControl', 'Ctrl');
const FREE_KEYS = ['Insert', 'Home', 'End', 'PageUp', 'PageDown', 'Pause', 'Scrolllock'];
function accelFromEvent(e) {
  const mods = [];
  if (e.ctrlKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  const c = e.code;
  let k = null;
  if (/^F([1-9]|1\d|2[0-4])$/.test(e.key)) k = e.key;
  else if (/^Key[A-Z]$/.test(c)) k = c.slice(3);
  else if (/^Digit\d$/.test(c)) k = c.slice(5);
  else if (/^Numpad\d$/.test(c)) k = 'num' + c.slice(6);
  else k = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Pause: 'Pause', ScrollLock: 'Scrolllock' }[c] || null;
  if (!k) return null; // only Ctrl/Alt/Shift pressed, wait for the rest
  if (!mods.length && !/^F\d+$|^num\d$/.test(k) && !FREE_KEYS.includes(k)) return { error: T('Harf, rakam ve ok tuşlarını oyun kullanıyor: Ctrl, Alt veya Shift ile birlikte bas.') };
  return { accel: [...mods, k].join('+') };
}
function wireHotkeyInputs() {
  for (const el of document.querySelectorAll('.hk')) {
    el.onfocus = () => {
      tq.pauseHotkeys(true); // while capturing, keep Windows from swallowing keys like F10
      el.dataset.prev = el.value;
      el.value = '';
      el.placeholder = T('Tuşa bas…');
    };
    el.onblur = () => {
      if (!el.value) el.value = showAccel(el.dataset.accel);
      el.placeholder = T('kapalı');
    };
    el.onkeydown = (e) => {
      e.preventDefault();
      e.stopPropagation(); // Escape must not close the window
      if (e.key === 'Escape') return el.blur();
      if (e.key === 'Backspace' || e.key === 'Delete') {
        el.dataset.accel = '';
        el.value = '';
        return el.blur();
      }
      const r = accelFromEvent(e);
      if (!r) return;
      if (r.error) return toast(r.error, 5000);
      el.dataset.accel = r.accel;
      el.value = showAccel(r.accel);
      el.blur();
    };
  }
}

// ---------- phone ----------
function renderPhoneBtn(s) {
  $('ovPhone').classList.toggle('on', !!s?.running);
  $('ovPhone').title = s?.running ? T('Telefon haritası açık (port {port}, bağlı: {n})', { port: s.port, n: s.clients }) : T('Telefon haritası kapalı');
}
async function openPhone() {
  let s = await tq.phoneStatus();
  for (;;) {
    renderPhoneBtn(s);
    const body = s.running
      ? s.urls.length
        ? `<p>${T('Telefonun bu bilgisayarla <b>aynı ağda</b> (aynı modem/Wi-Fi) olmalı. Telefon kamerasıyla okut:')}</p>
           <img class="qr" src="${s.qr}" alt="QR"/>
           <div class="urls">${s.urls.map((u) => `<div><code>${esc(u.url)}</code> <span class="muted">${esc(u.name)}</span></div>`).join('')}</div>
           <p class="muted">${T('Bağlı telefon: {n}. Adresteki anahtarı bilmeyen açamaz; telefon sadece görür, hiçbir şeyi değiştiremez.', { n: s.clients })}
           ${T("Windows Güvenlik Duvarı izin sorarsa <b>Özel ağlar</b>'a izin ver. Açılmazsa listedeki diğer adresi dene.")}</p>`
        : `<p>${T('Sunucu açık ama bu bilgisayarın ağ adresi bulunamadı. Wi-Fi/kablo bağlı mı?')}</p>`
      : `<p>${T('Kapalı. Açınca bu bilgisayar <b>sadece ev ağında</b>, gizli anahtarlı küçük bir sayfa sunar: haritan, konumun, yönün, çıkışlar ve aktif görev hedeflerin telefonda görünür, her ekran görüntüsünde güncellenir.')}</p>
         ${s.error ? `<p class="bad">${T('Açılamadı: {err}', { err: esc(s.error) })}</p>` : ''}`;
    const choice = await modal(
      T('Telefon haritası'),
      body,
      s.running
        ? [
            { id: 'newkey', label: T('Yeni anahtar') },
            { id: 'off', label: T('Kapat') },
            { id: 'close', label: T('Tamam'), primary: true },
          ]
        : [
            { id: 'close', label: T('Vazgeç') },
            { id: 'on', label: T('Aç'), primary: true },
          ]
    );
    if (choice === 'on') s = await tq.phoneToggle(true);
    else if (choice === 'off') s = await tq.phoneToggle(false);
    else if (choice === 'newkey') {
      s = await tq.phoneNewKey();
      toast(T('Yeni anahtar: eski QR kodları artık çalışmaz.'));
    } else return renderPhoneBtn(await tq.phoneStatus());
  }
}

// New wipe / prestige: back up first, then only the active mode's progress is reset
async function confirmProgressReset() {
  const mode = MODE_TR[state.progress.mode] || state.progress.mode;
  const nQ = Object.values(state.progress.quests || {}).filter((q) => q.status === 'completed').length;
  const choice = await modal(
    T('İlerlemeyi sıfırla'),
    `<p>${T('<b>{mode}</b> modundaki görev durumları, hedef işaretleri, hideout seviyeleri ve topladığın eşya sayıları silinir ({n} tamamlanmış görev).', { mode: esc(mode), n: nQ })}</p>
     <p class="muted">${T('Diğer modlar, raid geçmişi, işaretlerin ve ayarlar değişmez. Önce otomatik yedek alınır; yanlışlıkla yaptıysan <b>Ayarlar → İçe aktar</b> ile yedek klasöründen geri yükleyebilirsin.')}</p>
     <p class="muted">${T('Bu andan önceki log olayları (görev başladı/bitti) artık bu moda işlenmez.')}</p>
     <label class="check"><input type="checkbox" id="rsKeepLevel"/> ${T('Oyuncu seviyemi koru')}</label>`,
    [
      { id: 'cancel', label: T('Vazgeç') },
      { id: 'reset', label: T('Yedekle ve sıfırla'), danger: true },
    ]
  );
  if (choice !== 'reset') return;
  const r = await tq.progressReset({ keepLevel: !!$('rsKeepLevel')?.checked });
  if (r.ok) toast(T('{mode} ilerlemesi sıfırlandı. Yedek alındı.', { mode }), { type: 'ok', ms: 6000 });
}

// Settings → About: what the app needs, each with ✓ or what to do
function setupHealthHtml() {
  const st = typeof sbState !== 'undefined' ? sbState.last : null;
  const ocr = typeof sbState !== 'undefined' ? sbState.ocr : null;
  const rows = [
    [st?.logsOk, T('Oyunun log klasörü'), st?.logsOk ? T('okunuyor') : T('bulunamadı: Genel ayarlarda seç')],
    [st?.shotsOk, T('Ekran görüntüsü klasörü'), st?.shotsOk ? (st.lastShot ? T('son görüntü {ago}', { ago: sbAgo(st.lastShot) }) : T('bulundu, henüz görüntü yok')) : T('bulunamadı: Genel ayarlarda seç')],
    [state.tasks.length > 0, T('Görev verisi (tarkov.dev)'), state.tasks.length ? T('{n} görev', { n: state.tasks.length }) : T('yüklenmedi: internet bağlantısını kontrol et')],
    [typeof idb !== 'undefined' && !!idb.data, T('Eşya ve fiyat verisi'), typeof idb !== 'undefined' && idb.data ? T('yüklendi') : idb?.error ? T('alınamadı') : T('yükleniyor')],
    [ocr ? ocr.english : null, T('İngilizce metin tanıma (OCR)'), ocr ? (ocr.english ? ocr.lang : T('yok: Windows Ayarlar → Dil ekle → English (United States)')) : '…'],
  ];
  return `<div class="field"><label>${T('Kurulum durumu')}</label><ul class="health">${rows
    .map(([ok, name, note]) => `<li class="${ok === true ? 'ok' : ok === false ? 'bad' : 'muted'}"><span aria-hidden="true">${ok === true ? '✓' : ok === false ? '✗' : '…'}</span><b>${esc(name)}</b><span class="muted">${esc(note)}</span></li>`)
    .join('')}</ul></div>`;
}

// Not part of an exported profile: this window's own state
const PROFILE_SKIP = new Set(['page', 'lastVersion', 'wizardShown', 'uiZoom']);
async function openSettings() {
  const s = await tq.getSettings();
  const ov = await tq.getOverlayState();
  const info = (i) => `<span class="${i.ok ? 'ok' : 'bad'}">${i.ok ? '✓' : '✗'} ${esc(i.text)}</span>`;
  const modeOpts = [['auto', s.logMode ? T('Otomatik (loglardan: {mode})', { mode: MODE_TR[s.logMode] }) : T('Otomatik (loglardan)')], ['regular', 'PvP'], ['pvp-season', 'PvP Season'], ['pve', 'PvE']]
    .map(([v, l]) => `<option value="${v}" ${s.gameMode === v ? 'selected' : ''}>${esc(l)}</option>`)
    .join('');
  const tab = openSettings.tab || 'general';
  const body = `
    <div class="tabs seg set-tabs">
      <button data-settab="general" class="${tab === 'general' ? 'active' : ''}">${T('Genel')}</button>
      <button data-settab="keys" class="${tab === 'keys' ? 'active' : ''}">${T('Kısayollar')}</button>
      <button data-settab="about" class="${tab === 'about' ? 'active' : ''}">${T('Gizlilik ve hakkında')}</button>
    </div>
    <div class="set-pane" data-pane="general" ${tab === 'general' ? '' : 'hidden'}>
    <div class="field"><label>Language / Dil</label><select id="setUiLang"><option value="en" ${LANG === 'en' ? 'selected' : ''}>English</option><option value="tr" ${LANG === 'tr' ? 'selected' : ''}>Türkçe</option></select></div>
    <div class="field"><label>${T('Oyun modu (görev listesi ve ilerleme her mod için ayrı)')}</label><select id="setMode">${modeOpts}</select></div>
    <div class="field"><label>${T('Arayüz boyutu')}</label><select id="setZoom">${[0.9, 1, 1.15, 1.3]
      .map((z) => `<option value="${z}" ${uiZoom() === z ? 'selected' : ''}>${Math.round(z * 100)} %${z === 1 ? ' · ' + T('varsayılan') : ''}</option>`)
      .join('')}</select><p class="muted">${T('Ana penceredeki her şeyi büyütür; hemen uygulanır.')}</p></div>
    ${typeof alertOptionsHtml === 'function' ? alertOptionsHtml() : ''}
    <div class="field"><label>${T('Log klasörü (salt okunur)')}</label>
      <div class="line"><input type="text" id="setLogs" value="${esc(s.logsDir)}"/><button data-browse="setLogs">${T('Seç…')}</button></div>${info(s.info.logs)}</div>
    <div class="field"><label>${T('Ekran görüntüsü klasörü (salt okunur)')}</label>
      <div class="line"><input type="text" id="setShots" value="${esc(s.screenshotsDir)}"/><button data-browse="setShots">${T('Seç…')}</button></div>${info(s.info.shots)}
      <label class="check"><input type="checkbox" id="setCleanShots" ${s.cleanPositionShots === true ? 'checked' : ''}/> ${T("Raid bitip menüye dönünce o raid'de konum için alınan ekran görüntülerini Geri Dönüşüm Kutusu'na taşı")}</label>
      <p class="muted">${T('Sadece adında konum olan ve o raid sırasında alınan dosyalar taşınır; diğer ekran görüntülerine dokunulmaz, hiçbir şey kalıcı silinmez. Bu, uygulamanın oyunun yazdığı dosyalara dokunduğu tek yerdir; kapalıyken (varsayılan) klasör salt okunurdur.')}</p></div>
    <p class="muted">BSG Launcher: …\\Battlestate Games\\Escape from Tarkov\\Logs · Steam: …\\steamapps\\common\\Escape from Tarkov\\build\\logs<br>
    ${T('OneDrive "Belgeler" yedeği açıksa ekran görüntüleri buluta taşınıp okunamayabilir.')}</p>
    <div class="field"><label>${T('Kurulum')}</label><div class="line"><button data-rewizard="1">${T('Kurulum sihirbazını yeniden aç')}</button></div></div>
    <div class="field"><label>${T('İlerleme ve yedekler')}</label>
      <div class="line"><button data-prog="export">${T('Profili dışa aktar…')}</button><button data-prog="import">${T('Profili içe aktar…')}</button><button data-prog="folder">${T('Yedek klasörü')}</button></div>
      <p class="muted">${T('Her gün ilk açılışta otomatik yedek alınır (son 10 gün). İçe aktarmadan ve sıfırlamadan önce de yedek alınır.')}</p>
      <div class="line"><button data-prog="reset" class="danger">${T('Yeni wipe / prestige: {mode} ilerlemesini sıfırla…', { mode: esc(MODE_TR[s.activeMode] || s.activeMode) })}</button></div></div>
    </div>
    <div class="set-pane" data-pane="keys" ${tab === 'keys' ? '' : 'hidden'}>
    <div class="field"><label>${T('Kısayollar (kutuya tıkla, yeni tuşa bas · Sil/Backspace = kapalı)')}</label>
      <div class="hotkeys">${Object.keys(ov.defaults)
        .map((k) => `<span>${esc(ov.labels[k])}</span><input type="text" class="hk" readonly data-hk="${k}" data-accel="${esc(ov.keys[k] || '')}" value="${esc(showAccel(ov.keys[k]))}" placeholder="${esc(T('kapalı'))}"/>`)
        .join('')}</div>
      <button data-hkreset="1">${T('Varsayılan tuşlar')}</button>
      <p class="muted">${T('Not: Buraya atadığın tuş oyuna gitmez, Windows onu bu uygulamaya verir. Oyunda kullandığın bir tuşu seçme.')}</p></div>
    <div class="field"><label>${T('Tanıma sonucu nerede görünsün?')}</label>
      <select id="setScanDisplay"><option value="tip" ${s.scanDisplay !== 'window' ? 'selected' : ''}>${T('İmlecin yanında küçük kutu (birkaç saniyede kaybolur)')}</option><option value="window" ${s.scanDisplay === 'window' ? 'selected' : ''}>${T('Eşya bul penceresinde (ayrıntılı)')}</option></select></div>
    </div>
    <div class="set-pane about" data-pane="about" ${tab === 'about' ? '' : 'hidden'}>
      <div class="about-head"><img src="../assets/icon-64.png" alt="" width="40" height="40" /><div><b>Tarkov Companion</b> <span class="muted">v${esc(s.appVersion || '')}</span>
        <div class="muted small">${T('Ücretsiz, açık kaynak (MIT). Battlestate Games ile bağlantılı değildir.')}</div></div></div>
      ${typeof updateSectionHtml === 'function' ? updateSectionHtml(s) : ''}
      ${setupHealthHtml()}
      <div class="field"><label>${T('Sorun mu var?')}</label>
        <div class="line"><button data-about="report">${T('Hata bildir')}</button><button data-about="diag">${T('Tanılama bilgisini kopyala')}</button><button data-about="logs">${T('Log klasörünü aç')}</button><button data-about="news">${T('Bu sürümde neler var')}</button></div>
        <p class="muted">${T("Hata bildir, GitHub'da yeni bir hata kaydı açar. Tanılama bilgisi (sürüm, Windows, bulunan klasörler, OCR dili, son log satırları) panoya kopyalanır; istersen kayda yapıştırırsın. Hiçbir şey kendiliğinden gönderilmez.")}</p></div>
      <ul class="trust">
        <li>${T("<b>Oyuna dokunmaz.</b> Oyun işlemine, belleğe, ağ trafiğine ya da BattlEye'a erişmez; enjeksiyon ve girdi otomasyonu yoktur. Eşya tanıma tuş durumuna sadece bakar, oyuna hiçbir girdi göndermez.")}</li>
        <li>${T("<b>Sadece okur.</b> Oyunun diske yazdığı log ve ekran görüntüsü dosyalarını okur, onlara hiçbir şey yazmaz. Tek istisna, kendin açarsan: raid bitince o raid'in konum ekran görüntülerini Geri Dönüşüm Kutusu'na taşımak (Genel ayarlar, varsayılan kapalı).")}</li>
        <li>${T("<b>Hesap bilgisi göndermez.</b> İnternete yalnızca şunlar için çıkar: görev, harita ve eşya verisi (tarkov.dev ve onun GitHub'daki harita ayarları), yeni sürüm denetimi (GitHub), görev fotoğrafları (Escape from Tarkov wiki) ve yalnızca izin verirsen wipe istatistikleri (players.tarkov.dev, hesap numaranla). Adın ya da ilerlemen gönderilmez.")}</li>
        <li>${T('<b>İlerlemen bu bilgisayarda kalır.</b> Görevler, sayaçlar ve hideout bilgisi uygulama klasöründe JSON olarak tutulur.')}</li>
        <li>${T('<b>Telefon haritası sadece ev ağında.</b> Açarsan gizli anahtarlı, salt görüntüleme bir sayfa sunar; kapalıyken hiçbir bağlantı kabul etmez.')}</li>
        <li>${T('<b>Ücretsiz ve açık kaynak.</b> Veri: tarkov.dev (açık, ücretsiz) · harita çizimleri: topluluk haritaları (yazarı haritanın sağ alt köşesinde).')}</li>
      </ul>
    </div>`;
  const p = modal(T('Ayarlar'), body, [
    { id: 'detect', label: T('Klasörleri otomatik bul') },
    { id: 'cancel', label: T('Vazgeç') },
    { id: 'save', label: T('Kaydet'), primary: true },
  ]);
  if (typeof renderUpdateBox === 'function') renderUpdateBox();
  if (typeof wireAlertOptions === 'function') wireAlertOptions($('modalBody'));
  $('modalBody').onclick = async (e) => {
    if (typeof updateClick === 'function' && updateClick(e)) return;
    if (e.target.dataset.settab) {
      openSettings.tab = e.target.dataset.settab;
      for (const b of document.querySelectorAll('[data-settab]')) b.classList.toggle('active', b === e.target);
      for (const p of document.querySelectorAll('.set-pane')) p.hidden = p.dataset.pane !== openSettings.tab;
      return;
    }
    const ab = e.target.dataset.about;
    if (ab === 'logs') return tq.openLogs();
    if (ab === 'news') return document.querySelector('#modalButtons [data-choice="cancel"]')?.click(), setTimeout(() => showWhatsNew(true), 50);
    if (ab === 'diag')
      return tq
        .diagnostics()
        .then((t) => navigator.clipboard.writeText(t))
        .then(() => toast(T('Tanılama bilgisi panoya kopyalandı'), { type: 'ok', ms: 2500 }))
        .catch((er) => toast(T('Kopyalanamadı: {err}', { err: er.message || er }), { type: 'err' }));
    if (ab === 'report') {
      // only the version and the game mode go in the address; the rest the user writes or pastes
      const mode = { regular: 'PvP', pve: 'PvE', 'pvp-season': 'PvP Season' }[s.activeMode] || '';
      const q = new URLSearchParams({ template: 'bug_report.yml', version: s.appVersion || '', mode });
      return tq.openExternal('https://github.com/bulutcan99/TarkovCompanion/issues/new?' + q);
    }
    if (e.target.dataset.rewizard) {
      document.querySelector('#modalButtons [data-choice="cancel"]')?.click();
      sessionStorage.removeItem('wizardShown');
      return setTimeout(() => runWizard(), 50);
    }
    const prog = e.target.dataset.prog;
    if (prog === 'export') {
      // page settings kept in this window (saved builds, favourites, alerts, filters) go along
      const ui = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!PROFILE_SKIP.has(k)) ui[k] = localStorage.getItem(k);
      }
      const r = await tq.progressExport(ui);
      if (r.ok) toast(T('Profil kaydedildi: {file}', { file: r.file }), { type: 'ok', ms: 6000 });
      return;
    }
    if (prog === 'import') {
      const r = await tq.progressImport();
      if (!r.ok) return r.error && toast(r.error, { type: 'err' });
      if (r.kits && typeof r.kits === 'object') await tq.kitsSave(r.kits).catch(() => {});
      if (r.ui && typeof r.ui === 'object') {
        for (const [k, v] of Object.entries(r.ui)) if (!PROFILE_SKIP.has(k) && typeof v === 'string') localStorage.setItem(k, v);
        // the pages read these at start: open the window again with them
        toast(T('Profil içe aktarıldı (önceki ilerleme yedeklendi). Pencere yeniden yükleniyor…'), { type: 'ok', ms: 2500 });
        return setTimeout(() => location.reload(), 1200);
      }
      toast(T('İlerleme içe aktarıldı (önceki hâli yedeklendi)'), { type: 'ok', ms: 6000 });
      return;
    }
    if (prog === 'folder') return tq.openBackups();
    if (prog === 'reset') {
      document.querySelector('#modalButtons [data-choice="cancel"]')?.click();
      return setTimeout(confirmProgressReset, 50);
    }
    if (e.target.dataset.hkreset) {
      for (const el of document.querySelectorAll('.hk')) {
        el.dataset.accel = ov.defaults[el.dataset.hk];
        el.value = showAccel(el.dataset.accel);
      }
      return;
    }
    const target = e.target.dataset.browse;
    if (!target) return;
    const picked = await tq.browseFolder($(target).value);
    if (picked) $(target).value = picked;
  };
  wireHotkeyInputs();
  const choice = await p;
  tq.pauseHotkeys(false);
  const patch = { gameMode: $('setMode')?.value, logsDir: $('setLogs')?.value, screenshotsDir: $('setShots')?.value, scanDisplay: $('setScanDisplay')?.value, uiLang: $('setUiLang')?.value };
  if ($('setCleanShots')) patch.cleanPositionShots = $('setCleanShots').checked;
  const hk = {};
  for (const el of document.querySelectorAll('.hk')) hk[el.dataset.hk] = el.dataset.accel;
  const used = Object.values(hk).filter(Boolean);
  if (new Set(used).size !== used.length) toast(T('Aynı tuş iki işe atanmış; kısayollar kaydedilmedi.'), { type: 'err', ms: 6000 });
  else patch.hotkeys = hk;
  $('modalBody').onclick = null;
  if (choice === 'detect') {
    const d = await tq.detectFolders();
    await tq.setSettings({ ...patch, ...(d.logsDir ? { logsDir: d.logsDir } : {}), ...(d.screenshotsDir ? { screenshotsDir: d.screenshotsDir } : {}) });
    toast(T('Bulunan: {logs} · {shots}', { logs: d.logsDir || T('log klasörü yok'), shots: d.screenshotsDir || T('ekran görüntüsü klasörü yok') }), 6000);
    return openSettings();
  }
  if (choice === 'save') {
    await tq.setSettings(patch);
    toast(T('Ayarlar kaydedildi'), { type: 'ok' });
  }
}

// ---------- mode and setup ----------
function renderModeAndSetup() {
  const p = state.progress;
  $('modeBadge').textContent = MODE_TR[p.mode] || p.mode || '';
  $('modeBadge').title = T('Etkin mod: {mode}', { mode: MODE_TR[p.mode] || p.mode }) + (p.logMode ? ' · ' + T('Loglarda son mod: {mode}', { mode: MODE_TR[p.logMode] }) : '');
  if (document.activeElement !== $('levelInput')) $('levelInput').value = p.level || '';
  $('factionSel').value = localStorage.getItem(factionKey()) || '';
  $('setupCard').hidden = !!p.setupDone;
}

function renderAll() {
  renderModeAndSetup();
  renderQuests();
}

async function applyProgress(p) {
  const modeChanged = state.mode && p.mode !== state.mode;
  state.progress = p;
  state.mode = p.mode;
  state.logMode = p.logMode;
  if (modeChanged) {
    toast(T('Oyun modu: {mode} — görevler yükleniyor', { mode: MODE_TR[p.mode] }));
    resetModeData();
    if (typeof pst !== 'undefined' && pst.cfg?.consent && pst.cfg.aid) loadStats(false); // stats are per mode
    await loadTasks(false);
  }
  renderAll();
}

// Prices, hideout, traders and Raid Intel differ per game mode: drop them so each page loads the new mode's data
let modeGen = 0; // bumped on every mode switch; a load started before it is ignored when it finishes
function resetModeData() {
  modeGen++;
  Object.assign(idb, { data: null, error: null, barterById: null, qIndex: null, loading: null });
  Object.assign(hs, { data: null, stationById: null, error: null, loading: null });
  page.traders = null;
  intel.data = null;
  intel.error = null;
  ov.loadingItems = ov.loadingHideout = false;
  // the build generator's results were priced in the old mode
  if (typeof forgeStop === 'function') {
    forgeStop();
    fst.res = null;
  }
}

// Retry after a load error, and keep prices fresh: the backend cache decides when to refetch
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-retry]');
  if (!b) return;
  const what = b.dataset.retry;
  if (what === 'items') (idb.error = null), renderItems();
  else if (what === 'hideout') (hs.error = null), renderHideout();
  else if (what === 'traders') renderTraders();
  else if (what === 'intel') (intel.error = null), renderIntel();
  else if (what === 'raids') renderRaids();
  else if (what === 'kits') (kitst.error = null), initKitsData();
});
// new prices (built outside a raid, see refreshItems): take them over
tq.onItemsRefreshed(() => {
  if (idb.data && !idb.loading) tq.getItems({ force: false }).then((d) => { if (d) Object.assign(idb, { data: d, barterById: null, qIndex: null }); if (IS_MAIN) checkPriceAlerts(); }).catch(() => {});
});
setInterval(() => {
  if (IS_MAIN) tq.refreshItems().catch(() => {}); // only outside a raid; 'items-refreshed' follows when there's new data
  if (hs.data && !hs.loading) tq.getHideout({ force: false }).then((d) => d && Object.assign(hs, { data: d, stationById: new Map(d.stations.map((s) => [s.id, s])) })).catch(() => {});
}, 30 * 60e3);

// Your faction per game mode (PvP and PvE are separate characters); unset = count both sides' quests
const factionKey = (mode = state.mode) => `faction:${mode}`;
const taskFaction = (t) => t.faction || (t.factionName === 'BEAR' || t.factionName === 'USEC' ? t.factionName : null);

async function loadTasks(force) {
  $('questStatus').textContent = T("Görevler tarkov.dev'den yükleniyor…");
  try {
    const r = await tq.getTasks({ force });
    state.apiMaps = r.data.maps || [];
    // With a faction chosen, the other side's BEAR/USEC-only quests (and the items they need) are left out
    const fac = localStorage.getItem(factionKey(r.mode));
    state.tasks = (r.data.tasks || []).filter((t) => !fac || !taskFaction(t) || taskFaction(t) === fac);
    state.taskById = new Map(state.tasks.map((t) => [t.id, t]));
    state.prestige = r.data.prestige || [];
    // The source line only shows when something is off (old data); otherwise it's a tooltip on the quest tabs
    const info = T('{mode}: {n} görev — kaynak: {src}', { mode: MODE_TR[r.mode] || r.mode, n: state.tasks.length, src: r.data.source || 'tarkov.dev' }) + (r.fromCache ? ' ' + T('(önbellekten)') : '');
    $('questStatus').textContent = r.stale ? T('tarkov.dev şu an erişilemiyor, eski veri gösteriliyor.') : '';
    $('questStatus').title = [info, r.data.note].filter(Boolean).join(' · ');
    $('questTabs').title = info;
  } catch (e) {
    $('questStatus').innerHTML = `${T('Görevler yüklenemedi: {err}', { err: esc(e.message) })} <button id="retryTasks">${T('Tekrar dene')}</button>`;
    $('retryTasks').onclick = () => loadTasks(true);
    setTimeout(() => !state.tasks.length && loadTasks(true), 60000);
  }
  buildMapSelect();
  renderQuests();
}

// ---------- events ----------
function mapFromRaid(ev) {
  const api =
    state.apiMaps.find((m) => m.scenePath && m.scenePath === ev.scene) ||
    state.apiMaps.find((m) => (m.nameId || '').toLowerCase() === ev.nameId.toLowerCase());
  return api?.normalizedName || ev.guess;
}

function handleRaidMap(ev) {
  state.lastRaid = ev;
  if (!state.ready) return; // init() applies the last raid itself when it finishes
  if (!IS_MAIN) return; // overlays take the map from the main window (map-select)
  applyRaidMap(ev);
  if (typeof showPage === 'function' && page.current !== 'map') showPage('map'); // a new raid: bring the map forward
}
function raidHere() {
  const r = state.lastRaid;
  if (!r?.time) return false;
  const at = new Date(String(r.time).replace(' ', 'T')).getTime();
  return Date.now() - at < 50 * 60e3 && mapFromRaid(r) === state.currentMap;
}
function applyRaidMap(ev) {
  const name = mapFromRaid(ev);
  if (name) setMap(name, T('Loglardan algılandı: {id} ({time})', { id: ev.nameId, time: ev.time }));
  else $('mapSource').textContent = T('Loglarda bilinmeyen harita: {id} — elle seç.', { id: ev.nameId });
}

// ---------- notes: one per map plus general notes (this computer only) ----------
const notes = { tab: 'map' };
const notesKey = () => (notes.tab === 'general' ? 'notes:general' : `notes:${state.currentMap || 'none'}`);
function renderNotes() {
  if (!IS_MAIN || !$('mapNotes')) return;
  for (const b of document.querySelectorAll('#mapNotesBox [data-notes]')) b.classList.toggle('active', b.dataset.notes === notes.tab);
  $('mapNotes').value = localStorage.getItem(notesKey()) || '';
  $('mapNotes').placeholder = notes.tab === 'general' ? T('Genel notların: görev ipuçları, alışveriş, hatırlatmalar…') : T('Bu harita için notların: kod, saklanma yeri, rota…');
  const n = (localStorage.getItem(`notes:${state.currentMap}`) || '').trim() ? '•' : '';
  $('mapNotesN').textContent = n;
}
function wireNotes() {
  if (!IS_MAIN || !$('mapNotes')) return;
  $('mapNotesBox').onclick = (e) => {
    const b = e.target.closest('[data-notes]');
    if (!b) return;
    notes.tab = b.dataset.notes;
    renderNotes();
  };
  let t = null;
  $('mapNotes').oninput = () => {
    clearTimeout(t);
    const key = notesKey();
    const val = $('mapNotes').value;
    t = setTimeout(() => {
      if (val.trim()) localStorage.setItem(key, val);
      else localStorage.removeItem(key);
      renderNotes();
    }, 300);
  };
  // keys typed here must not trigger page shortcuts
  $('mapNotes').onkeydown = (e) => e.stopPropagation();
  renderNotes();
}

function renderShots() {
  $('shotList').innerHTML = state.screens
    .slice(0, 30)
    .map((s, i) => `<li data-shot="${i}">${esc(s.takenAt)} — x ${s.position.x.toFixed(0)}, z ${s.position.z.toFixed(0)}</li>`)
    .join('');
}

function wire() {
  $('mapSelect').onchange = (e) => setMap(e.target.value, T('Elle seçildi'));
  const mpMin = (on) => {
    $('mapPanel').classList.toggle('min', on);
    $('mapPanelMin').textContent = on ? '▾' : '▴';
    $('mapPanelMin').setAttribute('aria-expanded', String(!on));
  };
  if ($('mapPanelMin')) {
    mpMin(localStorage.getItem('mapPanelMin') === '1');
    $('mapPanelMin').onclick = () => {
      const on = !$('mapPanel').classList.contains('min');
      localStorage.setItem('mapPanelMin', on ? '1' : '0');
      mpMin(on);
    };
  }
  $('floorSelect').onchange = (e) => {
    $('autoFloor').checked = false;
    setFloor(e.target.value);
  };
  $('questSearch').oninput = renderQuests;
  $('thisMapOnly').onchange = renderQuests;
  $('questTabs').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.tab = b.dataset.tab;
    for (const x of document.querySelectorAll('#questTabs button')) x.classList.toggle('active', x === b);
    renderQuests();
  };
  $('questOnly').value = state.questOnly;
  $('questSort').value = state.questSort;
  $('questOnly').onchange = (e) => {
    state.questOnly = e.target.value;
    localStorage.setItem('questOnly', state.questOnly);
    renderQuests();
  };
  $('questSort').onchange = (e) => {
    state.questSort = e.target.value;
    localStorage.setItem('questSort', state.questSort);
    renderQuests();
  };
  $('questGroup').value = state.groupBy;
  $('questGroup').onchange = (e) => {
    state.groupBy = e.target.value;
    localStorage.setItem('questGroup', state.groupBy);
    renderQuests();
  };
  $('questList').onclick = async (e) => {
    const el = e.target;
    const grp = el.closest('[data-tgroup]');
    if (grp) {
      const k = grp.dataset.tgroup;
      collapsedTraders.has(k) ? collapsedTraders.delete(k) : collapsedTraders.add(k);
      localStorage.setItem('collapsedTraders', JSON.stringify([...collapsedTraders]));
      return renderQuests();
    }
    if (el.dataset.wizard && typeof runWizard === 'function') return runWizard();
    if (el.dataset.fav) {
      questFav.has(el.dataset.fav) ? questFav.delete(el.dataset.fav) : questFav.add(el.dataset.fav);
      saveQuestMarks();
      return renderQuests();
    }
    if (el.dataset.hide) {
      questHidden.has(el.dataset.hide) ? questHidden.delete(el.dataset.hide) : questHidden.add(el.dataset.hide);
      saveQuestMarks();
      toast(questHidden.has(el.dataset.hide) ? T('Görev gizlendi. Listenin sonundan geri getirebilirsin.') : T('Görev tekrar görünüyor'));
      return renderQuests();
    }
    if (el.dataset.showhidden) {
      state.showHidden = !state.showHidden;
      return renderQuests();
    }
    const qi = el.closest('[data-qitem]');
    if (qi && typeof openItem === 'function') return openItem(qi.dataset.qitem);
    const rq = el.closest('[data-reveal-q]');
    if (rq && typeof revealQuest === 'function') return revealQuest(rq.dataset.revealQ);
    if (el.dataset.cinc || el.dataset.cdec) {
      const id = el.dataset.cinc || el.dataset.cdec;
      const max = +el.dataset.max;
      const cur = state.progress.objectives[id] ? max : state.progress.objCounts?.[id] || 0;
      const n = Math.max(0, Math.min(max, cur + (el.dataset.cinc ? 1 : -1)));
      state.progress = await tq.setObjective(id, n >= max, n);
      if (n >= max) toast(T('Hedef tamamlandı ✓'));
      return renderQuests();
    }
    if (el.dataset.goto) return focusQuest(el.dataset.fq, el.dataset.goto);
    if (el.dataset.toggle || el.closest('[data-toggle]')) {
      const id = (el.dataset.toggle ? el : el.closest('[data-toggle]')).dataset.toggle;
      // opening a quest shows it on the map; closing the one in focus lets it go
      if (state.expanded.has(id)) {
        state.expanded.delete(id);
        if (questFocus.quest === id) return clearQuestFocus();
        renderQuests();
      } else {
        state.expanded.add(id);
        focusQuest(id, null, !raidHere());
        if (questFocus.quest !== id) renderQuests(); // no place on any map: just open it
      }
    } else if (el.dataset.set !== undefined && el.dataset.id) {
      if (el.dataset.set) await setQuestWithChain(el.dataset.id, el.dataset.set);
      else {
        state.progress = await tq.setQuests([{ id: el.dataset.id, status: null }]);
        renderQuests();
      }
    } else if (el.dataset.obj) {
      state.progress = await tq.setObjective(el.dataset.obj, el.checked);
      renderQuests();
    } else if (el.dataset.wiki) {
      tq.openExternal(el.dataset.wiki);
    } else if (el.closest('[data-fobj]') && !el.closest('input,button,a,[data-qitem],.ctr')) {
      const r = el.closest('[data-fobj]');
      focusQuest(r.dataset.fq, r.dataset.fobj);
    }
  };
  $('questFocusBar').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.qfclose !== undefined) return clearQuestFocus();
    if (b.dataset.qfmap) {
      questFocus.fly = true;
      questFocus.other = null;
      setMap(b.dataset.qfmap, T('Görevden: {name}', { name: state.taskById.get(questFocus.quest)?.name || '' }));
    }
  };
  $('posInfo').onclick = (e) => {
    if ($('posInfo').dataset.nofolder) return openSettings();
    const el = e.target.closest('[data-posgo],[data-xfac],[data-nx]');
    if (!el || !map) return;
    if (el.dataset.posgo && state.lastPos) {
      overviewMode = false;
      map.setView(pos(state.lastPos.position), Math.max(map.getZoom(), zoomForMeters(120, Math.min(map.getSize().x, map.getSize().y) / 2)), { animate: true });
    } else if (el.dataset.xfac) {
      localStorage.setItem('extractFaction', el.dataset.xfac);
      renderPlayer();
    } else if (el.dataset.nx) {
      const [x, z, y] = el.dataset.nx.split(',').map(Number);
      map.panTo(pos({ x, y, z }));
    }
  };
  $('shotList').onclick = (e) => {
    const i = e.target.dataset.shot;
    if (i === undefined) return;
    state.lastPos = state.screens[+i];
    renderPlayer();
  };

  tq.onPosition((s) => {
    state.screens = [s, ...state.screens].slice(0, 50);
    state.lastPos = s;
    renderShots();
    renderPlayer();
    if (IS_MAIN) toast(T('Konum güncellendi') + (s.mapName ? ' · ' + s.mapName : ''), { type: 'pos', ms: 2500 });
  });
  tq.onMapSelect((name) => {
    if (IS_MAIN) return;
    state.pendingMap = name;
    if (state.ready && VIEW !== 'finder' && name !== state.currentMap) setMap(name, T('Ana pencereden'));
  });
  tq.onMarkers(({ map: m, list }) => {
    if (m !== state.currentMap || !layerState.groups.custom) return;
    layerState.markers = list;
    drawCustomMarkers();
    renderGpsTarget();
  });
  tq.onOverlayLock((v) => document.body.classList.toggle('locked', !!v));
  tq.onOverlayState(renderOverlayState);
  tq.onOverlayCmd(overlayCommand);
  if (IS_MAIN) {
    wireOverlayMenu();
    $('ovPhone').onclick = () => openPhone().catch((e) => toast(T('Pencere açılamadı: {err}', { err: e?.message || String(e) }), { type: 'err' }));
    tq.phoneStatus().then(renderPhoneBtn);
    $('ovMinimap').onclick = async () => renderOverlayState(await tq.toggleOverlay('minimap'));
    $('ovGps').onclick = async () => renderOverlayState(await tq.toggleOverlay('gps'));
    $('ovFinder').onclick = async () => renderOverlayState(await tq.toggleOverlay('finder'));
    $('ovLock').onclick = async () => renderOverlayState(await tq.lockOverlays(!(await tq.getOverlayState()).locked));
    $('ovSee').onclick = async () => renderOverlayState(await tq.seeThroughOverlay('minimap'));
    tq.getOverlayState().then(renderOverlayState);
  } else {
    tq.getOverlayState().then((s) => document.body.classList.toggle('locked', !!s.locked));
    if (VIEW === 'gps') setInterval(renderGpsTarget, 30000); // keep the "x min ago" text up to date
  }
  tq.onScreens((list) => {
    state.screens = list;
    renderShots();
  });
  tq.onRaidMap(handleRaidMap);
  tq.onProgress(applyProgress);
  tq.onMode(applyProgress);
  $('settingsBtn').onclick = openSettings;
  setSide(sideCollapsedFor(page.current), false);
  $('sideToggle').onclick = () => setSide(!document.body.classList.contains('side-collapsed'));
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'b') setSide(!document.body.classList.contains('side-collapsed'));
  });
  // Mode badge: pick PvP / PvP Season / PvE (or automatic from the logs) without opening Settings
  $('modeBadge').onclick = async (e) => {
    e.stopPropagation();
    const old = document.getElementById('modeMenu');
    if (old) return old.remove();
    const s = await tq.getSettings();
    const opts = [['auto', s.logMode ? T('Otomatik (loglardan: {mode})', { mode: MODE_TR[s.logMode] }) : T('Otomatik (loglardan)')], ['regular', 'PvP'], ['pvp-season', 'PvP Season'], ['pve', 'PvE']];
    const m = document.createElement('div');
    m.id = 'modeMenu';
    m.className = 'mode-menu';
    m.innerHTML = `<div class="label">${T('Oyun modu')}</div>` + opts.map(([v, l]) => `<button data-mode="${v}" class="${s.gameMode === v ? 'on' : ''}">${esc(l)}</button>`).join('') + `<p class="muted small">${T('Görevler ve ilerleme her mod için ayrı tutulur.')}</p>`;
    const r = $('modeBadge').getBoundingClientRect();
    m.style.top = r.bottom + 6 + 'px';
    m.style.right = Math.max(8, innerWidth - r.right) + 'px';
    document.body.append(m);
    const close = () => (m.remove(), document.removeEventListener('click', close));
    setTimeout(() => document.addEventListener('click', close));
    m.onclick = async (ev) => {
      const b = ev.target.closest('[data-mode]');
      if (!b) return ev.stopPropagation();
      close();
      if (b.dataset.mode === s.gameMode) return;
      await tq.setSettings({ gameMode: b.dataset.mode });
      toast(T('Mod değişti: {mode}', { mode: b.textContent }), { type: 'ok' });
    };
  };
  $('setupWizardBtn').onclick = () => runWizard();
  $('setupDoneBtn').onclick = async () => {
    state.progress = await tq.setMeta({ setupDone: true });
    renderAll();
  };
  $('factionSel').title = T('Fraksiyonun: diğer tarafa özel görevler ve istedikleri eşyalar sayılmaz');
  $('factionSel').onchange = async (e) => {
    if (e.target.value) localStorage.setItem(factionKey(), e.target.value);
    else localStorage.removeItem(factionKey());
    await loadTasks(false);
    renderAll();
  };
  $('levelInput').onchange = async (e) => {
    const v = parseInt(e.target.value, 10);
    state.progress = await tq.setMeta({ level: Number.isInteger(v) && v >= 1 && v <= 100 ? v : null });
    renderAll();
  };
  tq.onQuestEvent(async (ev) => {
    if (!IS_MAIN) return;
    const t = state.taskById.get(ev.questId);
    toast(T('Görev {status}: {name}', { status: STATUS_TR[ev.status] ? lc(STATUS_TR[ev.status]) : ev.status, name: t ? t.name : ev.questId }), {
      ms: 6000,
      type: ev.status === 'failed' ? 'err' : 'quest',
      action: t && typeof revealQuest === 'function' ? { label: T('Göster'), fn: () => revealQuest(t.id) } : null,
    });
    // Which quests did this quest unlock? (computed with the current progress)
    state.progress = await tq.getProgress();
    announceUnlocks(ev.questId);
    renderQuests();
  });
}

async function init() {
  // i18n.js translates static HTML on DOMContentLoaded; text written by JS (already translated) should come after that
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  wire();
  wireNotes();
  tq.onShotsCleaned((d) => toast(d.ok ? T("Raid bitti: {n} konum ekran görüntüsü Geri Dönüşüm Kutusu'na taşındı", { n: d.count }) : T("Konum ekran görüntüleri Geri Dönüşüm Kutusu'na taşınamadı"), d.ok ? 5000 : { type: "err", ms: 6000 }));
  const p = await tq.getProgress();
  state.progress = p;
  state.mode = p.mode;
  state.logMode = p.logMode;
  renderModeAndSetup();
  if (VIEW !== 'finder' && VIEW !== 'tip') try {
    state.mapsJson = (await tq.getMapsJson()).data;
  } catch (e) {
    toast(T('Harita verisi (maps.json) indirilemedi: {err}', { err: e.message }), 8000);
  }
  await loadTasks(false);
  // Later scripts (items, finder, squadui…) might not be loaded yet: if the cache is fast, a race occurs
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  if (VIEW === 'finder') {
    state.ready = true;
    return initFinder(); // finder.js: no map, item search only
  }
  if (VIEW === 'tip') {
    state.ready = true;
    return initTip(); // tip.js: the tooltip next to the cursor
  }
  const st = await tq.getState();
  if (st.lastScreens?.length) {
    state.screens = st.lastScreens;
    renderShots();
  }
  state.ready = true;
  const raid = state.lastRaid || st.lastRaid;
  // If the last screenshot was taken after the last raid (i.e. it belongs to this raid), show it right away
  const latest = state.screens[0];
  if (latest && !state.lastPos && raid && latest.mtime >= Date.parse(raid.time.replace(' ', 'T'))) state.lastPos = latest;
  if (!IS_MAIN && !state.lastPos && latest) state.lastPos = latest; // overlay: show the latest position (GPS writes "x min ago")
  const fromMain = !IS_MAIN && (state.pendingMap || st.selectedMap);
  if (fromMain) setMap(fromMain, T('Ana pencereden'));
  else if (raid) applyRaidMap(raid);
  else if (!state.currentMap) setMap('customs', T('Varsayılan — loglarda raid bulunamadı, elle seçebilirsin.'));
  if (typeof initSession === 'function') initSession(); // session.js: raid timer, audio alerts
  if (IS_MAIN && typeof initIntel === 'function') initIntel(); // intel.js
  if (IS_MAIN && typeof initKitsUi === 'function') initKitsUi(); // kitsui.js: kit check
  if (IS_MAIN && typeof initUpdateUi === 'function') tq.getSettings().then(initUpdateUi); // updateui.js
  if (IS_MAIN && !st.selftest) maybeRunWizard(); // wizard.js
}

init();
