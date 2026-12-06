'use strict';
/* global L, tq, map, mapData, state, pos, esc, toast, floorFor, modal, $, IS_MAIN, idb, questIndex, questStatus, setMap, setFloor, interactiveMapData, zoomForMeters, renderQuests */
// Map layers: exits, transits, spawns, locks, hazards, containers, fixed weapons, switches, quest objectives, your own markers.
// The on/off selection is stored per map (localStorage).

const LAYER_DEFS = [
  ['extracts', T('Çıkışlar'), true],
  ['transits', T('Geçişler'), true],
  ['quests', T('Aktif görev hedefleri'), true],
  ['custom', T('Kendi işaretlerim'), true],
  ['hazards', T('Tehlikeli bölgeler'), true],
  ['locks', T('Kilitli kapılar (anahtar)'), false],
  ['spawns', T('Oyuncu spawn noktaları'), false],
  ['containers', T('Konteynerler'), false],
  ['loose', T('Yerdeki eşyalar'), false],
  ['stationary', T('Sabit silahlar'), false],
  ['switches', T('Şalterler'), false],
];
const FACTION_COLOR = { pmc: '#6fbf73', scav: '#6aa7d6', both: '#e4e2dc', shared: '#e6c84a' }; // shared/co-op is yellow (purple = transits)

const layerState = {
  data: null,
  groups: {},
  control: null,
  canvas: null,
  levelItems: [], // { layer, position, kind: 'path'|'icon' }
  markers: [],
};

function layerPrefs() {
  try {
    return JSON.parse(localStorage.getItem(`layers:${state.currentMap}`)) || {};
  } catch {
    return {};
  }
}
function saveLayerPrefs(p) {
  localStorage.setItem(`layers:${state.currentMap}`, JSON.stringify(p));
}
function isOn(key) {
  const p = layerPrefs();
  return key in p ? !!p[key] : LAYER_DEFS.find((d) => d[0] === key)[2];
}

// ---------- marker icons ----------
// Each layer type is drawn with its own shape + colour + glyph (all hand-drawn SVG paths, 24×24 box;
// no external files/fonts). A small number of markers use the DOM (divIcon + inline SVG); those that can number in the thousands
// (spawns, containers, items on the ground) are drawn onto a single canvas using the same paths.
const MI_OUT = '#0b0d10'; // dark outline: so every colour stands out on a dark map too
function miStar(cx, cy, R, r) {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const k = i % 2 ? r : R;
    d += `${i ? 'L' : 'M'}${(cx + k * Math.cos(a)).toFixed(2)} ${(cy + k * Math.sin(a)).toFixed(2)}`;
  }
  return d + 'Z';
}
const MI_SHAPE = {
  circle: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0Z',
  rsquare: 'M6.5 2h11A4.5 4.5 0 0 1 22 6.5v11a4.5 4.5 0 0 1-4.5 4.5h-11A4.5 4.5 0 0 1 2 17.5v-11A4.5 4.5 0 0 1 6.5 2Z',
  tile: 'M4.5 2.5h15a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2Z',
  diamond: 'M12 1.5 22.5 12 12 22.5 1.5 12Z',
  triangle: 'M12 1.6c.6 0 1.1.3 1.4.8l9.4 16.7c.6 1.1-.2 2.5-1.4 2.5H2.6c-1.2 0-2-1.4-1.4-2.5L10.6 2.4c.3-.5.8-.8 1.4-.8Z',
  hexagon: 'M12 1.5 21.1 6.75v10.5L12 22.5 2.9 17.25V6.75Z',
  shield: 'M12 1.6 20.6 4.8v6.6c0 5.3-3.7 9.4-8.6 11-4.9-1.6-8.6-5.7-8.6-11V4.8Z',
  pin: 'M12 1.2a8.2 8.2 0 0 1 8.2 8.2c0 5.8-8.2 13.4-8.2 13.4S3.8 15.2 3.8 9.4A8.2 8.2 0 0 1 12 1.2Z',
  star: miStar(12, 12.9, 11.6, 5),
};
// Glyphs: { d, rule?, stroke? (line width), color? }
const MI_GLYPH = {
  // exit: door + outward arrow
  exit: [{ d: 'M5.5 4.5h8v15h-8Z M10.6 11.2h1.6v1.6h-1.6Z', rule: 'evenodd' }, { d: 'M14.2 10.3h2.6V7.6l3.9 4.4-3.9 4.4v-2.7h-2.6Z' }],
  // transit: two-way arrow
  swap: [{ d: 'M4.8 6.6h9.4V3.9l5 4.3-5 4.3V9.8H4.8Z' }, { d: 'M19.2 14.2H9.8v-2.7l-5 4.3 5 4.3v-2.7h9.4Z' }],
  bang: [{ d: 'M10.5 7.6h3l-.55 7.4h-1.9Z M10.6 16.6h2.8v2.7h-2.8Z' }],
  padlock: [{ d: 'M8.2 11.2V8.6a3.8 3.8 0 0 1 7.6 0v2.6h-2.2V8.6a1.6 1.6 0 0 0-3.2 0v2.6Z' }, { d: 'M6.6 11h10.8v8.6H6.6Z M11.2 13.4h1.6v3.8h-1.6Z', rule: 'evenodd' }],
  bolt: [{ d: 'M13.4 2.6 5.8 13.6h5.1l-1.4 7.8 8.7-11.6h-5.3Z' }],
  crosshair: [{ d: 'M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0 M12 3.6v4 M12 16.4v4 M3.6 12h4 M16.4 12h4', stroke: 2.1 }, { d: 'M10.7 12a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0Z' }],
  person: [{ d: 'M12 4.2a3.4 3.4 0 1 1 0 6.8a3.4 3.4 0 1 1 0-6.8Z M5.3 19.8c0-4.3 3-7 6.7-7s6.7 2.7 6.7 7Z' }],
  pinhole: [{ d: 'M9 9.4a3 3 0 1 0 6 0a3 3 0 1 0-6 0Z' }],
  // container types
  // chest: box with lid + lock motif
  crate: [{ d: 'M4 9.6h16v10H4Z M6.1 11.7v5.8h11.8v-5.8Z', rule: 'evenodd' }, { d: 'M4 4.6h16v4H4Z M10.4 8.6h3.2v4.4h-3.2Z' }],
  bullet: [{ d: 'M8.2 9.5c0-3 1.2-5.4 2.3-6.3 1.1.9 2.3 3.3 2.3 6.3Z M8.2 10.5h4.6v8.2H8.2Z M7.6 19.4h5.8v1.8H7.6Z M13.6 11.2c0-2.4.9-4.4 1.8-5.1.9.7 1.8 2.7 1.8 5.1Z M13.6 12h3.6v6.7h-3.6Z M13.9 19.4h3v1.8h-3Z' }],
  medcross: [{ d: 'M9.6 4.4h4.8v5.2h5.2v4.8h-5.2v5.2H9.6v-5.2H4.4V9.6h5.2Z' }],
  dial: [{ d: 'M12 4.4a7.6 7.6 0 1 1 0 15.2a7.6 7.6 0 1 1 0-15.2Z M12 8.6a3.4 3.4 0 1 0 0 6.8a3.4 3.4 0 1 0 0-6.8Z', rule: 'evenodd' }, { d: 'M10.4 10.4h3.2v3.2h-3.2Z' }],
  shirt: [{ d: 'M8.6 4.2 3.8 7.4l2.1 3.7 2.1-1.2v9.9h8V9.9l2.1 1.2 2.1-3.7-4.8-3.2c-.6 1.5-2 2.3-3.4 2.3s-2.8-.8-3.4-2.3Z' }],
  wrench: [{ d: 'M15 3.2a5.2 5.2 0 0 0-4.8 7.2l-6.4 6.4a1.9 1.9 0 0 0 2.7 2.7l6.4-6.4a5.2 5.2 0 0 0 7.2-4.8l-3 3-2.7-.7-.7-2.7 3-3a5 5 0 0 0-1.7-.7Z' }],
  // stash: "X" mark (buried/hidden)
  xmark: [{ d: 'M6 5.5 18.5 18 M18 5.5 5.5 18', stroke: 3.4 }],
};

function miGlyphSvg(name, ink) {
  return (MI_GLYPH[name] || [])
    .map((p) =>
      p.stroke
        ? `<path d="${p.d}" fill="none" stroke="${p.color || ink}" stroke-width="${p.stroke}" stroke-linecap="round"/>`
        : `<path d="${p.d}" fill="${p.color || ink}"${p.rule ? ` fill-rule="${p.rule}"` : ''}/>`
    )
    .join('');
}
function miShapeSvg(s) {
  return `<path d="${MI_SHAPE[s.shape]}" fill="${s.fill}" fill-opacity="${s.fillOpacity ?? 1}" stroke="${s.stroke || MI_OUT}" stroke-width="${s.sw || 1.6}" stroke-linejoin="round"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`;
}
// spec: { shape, fill, ink, glyph, stroke?, sw?, dash?, fillOpacity?, corner?: { fill, ink, glyph } }
function miSvg(spec, size) {
  let body = miShapeSvg(spec) + miGlyphSvg(spec.glyph, spec.ink);
  if (spec.corner) {
    const c = spec.corner;
    body += `<g transform="translate(13.2 -2.2) scale(.5)">${miShapeSvg({ shape: 'circle', fill: c.fill, sw: 3 })}${miGlyphSvg(c.glyph, c.ink || MI_OUT)}</g>`;
  }
  return `<svg class="mi" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${body}</svg>`;
}
// DOM marker (for the small-count ones)
function miIcon(spec, size, cls = '') {
  const pin = spec.shape === 'pin';
  return L.divIcon({ className: `lm lmi ${cls}`, html: miSvg(spec, size), iconSize: [size, size], iconAnchor: [size / 2, pin ? size * 0.95 : size / 2] });
}

// Canvas drawing (dense layers): the same paths via Path2D
const miPathCache = new Map();
function miPath(d) {
  let p = miPathCache.get(d);
  if (!p) miPathCache.set(d, (p = new Path2D(d)));
  return p;
}
function miDrawShape(ctx, s, alpha) {
  const p = miPath(MI_SHAPE[s.shape]);
  ctx.globalAlpha = alpha * (s.fillOpacity ?? 1);
  ctx.fillStyle = s.fill;
  ctx.fill(p);
  ctx.globalAlpha = alpha;
  ctx.lineWidth = s.sw || 1.6;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = s.stroke || MI_OUT;
  ctx.setLineDash(s.dash ? s.dash.split(/[ ,]+/).map(Number) : []);
  ctx.stroke(p);
  ctx.setLineDash([]);
}
function miDrawGlyph(ctx, name, ink) {
  for (const g of MI_GLYPH[name] || []) {
    const p = miPath(g.d);
    if (g.stroke) {
      ctx.lineWidth = g.stroke;
      ctx.lineCap = 'round';
      ctx.strokeStyle = g.color || ink;
      ctx.stroke(p);
    } else {
      ctx.fillStyle = g.color || ink;
      ctx.fill(p, g.rule || 'nonzero');
    }
  }
}
function miDraw(ctx, spec, x, y, size, alpha) {
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  miDrawShape(ctx, spec, alpha);
  miDrawGlyph(ctx, spec.glyph, spec.ink);
  ctx.restore();
}
// CircleMarker's click/tooltip/setStyle behaviour stays as is; only the drawing is replaced with the icon
const MiCanvasMarker = L.CircleMarker.extend({
  _updatePath() {
    const r = this._renderer;
    if (!r._ctx) return L.CircleMarker.prototype._updatePath.call(this); // SVG fallback: plain circle
    if (!r._drawing || this._empty()) return;
    miDraw(r._ctx, this.options.mi, this._point.x, this._point.y, this.options.miSize, this.options.opacity ?? 1);
  },
});
function miPoint(latlng, spec, size) {
  return new MiCanvasMarker(latlng, {
    renderer: layerState.canvas || undefined,
    radius: size / 2,
    weight: 1,
    opacity: 1,
    fillOpacity: 1,
    color: spec.fill,
    fillColor: spec.fill,
    mi: spec,
    miSize: size,
  });
}

// Type → appearance
const INK = '#14171b';
const MI = {
  extract: (color, cond) => ({ shape: 'rsquare', fill: color, ink: INK, glyph: 'exit', corner: cond ? { fill: '#f0913a', glyph: 'bang' } : null }),
  transit: { shape: 'circle', fill: '#a97ee6', ink: INK, glyph: 'swap' },
  hazard: { shape: 'triangle', fill: '#e8503a', ink: '#fff', glyph: 'bang' },
  lock: (power) => ({ shape: 'shield', fill: '#e2a93b', ink: INK, glyph: 'padlock', corner: power ? { fill: '#3fd0e0', glyph: 'bolt' } : null }),
  spawn: (color) => ({ shape: 'circle', fill: '#15181c', stroke: color, sw: 2.4, ink: color, glyph: 'person' }),
  stationary: { shape: 'hexagon', fill: '#1a1c20', stroke: '#ff5a4a', sw: 2.2, ink: '#ff5a4a', glyph: 'crosshair' },
  switch: { shape: 'circle', fill: '#3fd0e0', ink: INK, glyph: 'bolt' },
  quest: { shape: 'star', fill: '#f5cf4a', ink: INK, glyph: null, sw: 1.5 },
  questPossible: { shape: 'star', fill: '#f5cf4a', fillOpacity: 0.3, stroke: '#f5cf4a', sw: 1.8, dash: '2.6 1.8', ink: INK, glyph: null },
  custom: { shape: 'pin', fill: '#f0609e', ink: INK, glyph: 'pinhole' },
  loose: (color) => ({ shape: 'diamond', fill: color, ink: INK, glyph: null, sw: 2.2 }),
};
// Container: dark square + coloured glyph by type (by name/normalizedName keywords)
const CONTAINER_KINDS = [
  ['weapon', /weapon|ammo|grenade/, 'bullet', '#cfd86a', T('Silah / mühimmat')],
  ['medical', /med/, 'medcross', '#ff5c5c', T('Tıbbi')],
  ['money', /safe|cash|register/, 'dial', '#f5cf4a', T('Kasa / yazar kasa')],
  ['body', /body|jacket|dead-scav/, 'shirt', '#b8c4cc', T('Ceset / ceket')],
  ['tech', /tool|technical|pc-block/, 'wrench', '#6fb6ff', T('Alet / teknik')],
  ['cache', /cache|stash|barrel/, 'xmark', '#d79a5e', T('Zula')],
  ['crate', /.*/, 'crate', '#d9b45a', T('Diğer (sandık, çanta, çekmece…)')],
];
const containerKindCache = new Map();
function containerKind(type) {
  let k = containerKindCache.get(type);
  if (!k) containerKindCache.set(type, (k = CONTAINER_KINDS.find((c) => c[1].test(String(type || '').toLowerCase()))));
  return k;
}
function containerSpec(kind) {
  return { shape: 'tile', fill: '#1b1e23', stroke: kind[3], sw: 1.8, ink: kind[3], glyph: kind[2] };
}
const HAZARD_LABEL = { minefield: T('Mayın tarlası'), sniper: T('Keskin nişancı bölgesi'), hazard: T('Tehlike') };
// Sample icons in the layer panel
const LAYER_LEGEND = {
  extracts: () => MI.extract(FACTION_COLOR.pmc),
  transits: () => MI.transit,
  quests: () => MI.quest,
  custom: () => MI.custom,
  hazards: () => MI.hazard,
  locks: () => MI.lock(false),
  spawns: () => MI.spawn(FACTION_COLOR.pmc),
  containers: () => containerSpec(CONTAINER_KINDS[CONTAINER_KINDS.length - 1]),
  loose: () => MI.loose('#7fd67f'),
  stationary: () => MI.stationary,
  switches: () => MI.switch,
};
function track(layer, position, kind) {
  if (position) layerState.levelItems.push({ layer, position, kind });
  return layer;
}
function polygon(outline, style) {
  return L.polygon(outline.map(pos), { ...style, interactive: false });
}

// Called every time the map changes (after setMap)
async function loadLayers() {
  const mapAtStart = state.currentMap;
  layerState.control?.remove();
  layerState.groups = {};
  layerState.levelItems = [];
  // dense icon layers (new per map). In their own pane: leaflet.css puts the canvas below the SVG map drawing
  if (!map.getPane('miPane')) map.createPane('miPane').style.zIndex = 450; // above the drawings, below the DOM icons (600)
  layerState.canvas = L.canvas({ padding: 0.3, tolerance: 2, pane: 'miPane' });
  for (const [key] of LAYER_DEFS) layerState.groups[key] = L.layerGroup();
  buildLayerControl();
  if (IS_MAIN) map.on('contextmenu', onMapRightClick);

  let data = null;
  try {
    data = await tq.getMapLayers(mapAtStart);
  } catch (e) {
    toast(T('Harita katmanları yüklenemedi: {err}', { err: e.message }), 6000);
  }
  if (state.currentMap !== mapAtStart) return; // the map changed in the meantime
  layerState.data = data;
  if (data) drawStaticLayers(data);
  await loadCustomMarkers();
  renderQuestMarkers();
  for (const [key] of LAYER_DEFS) if (isOn(key)) layerState.groups[key].addTo(map);
  refreshLevels();
  buildLayerControl(); // again, with the counts
  if (IS_MAIN && state.lastPos) renderPlayer(); // nearest exits can now be computed
}

// Exit requirement badges (payment, item, co-op, special); details in the title
const REQ_ICON = { pay: '₽', item: '🔑', coop: '🤝', known: '⚠' };
function extractReqBadges(e) {
  return (e.req || []).map((r) => `<span class="xreq" title="${esc(r.text)}">${REQ_ICON[r.kind] || '!'} ${esc(r.kind === 'pay' || r.kind === 'item' ? r.text.replace(/^[^:]+:\s*/, '') : '')}</span>`).join('');
}

function hazardTip(h) {
  const kind = HAZARD_LABEL[h.type] || h.type || '';
  return h.name && h.name !== kind ? `${esc(h.name)} <span class="tt-muted">(${esc(kind)})</span>` : esc(h.name || kind);
}

// Exits and player spawns can be narrowed to one side: PMC, Scav and (exits) shared / co-op.
// Each side is its own group inside the layer; an exit or spawn for both sides shows while either side is on.
const SIDE_DEFS = {
  extracts: [['pmc', 'PMC'], ['scav', 'Scav'], ['shared', T('Ortak (co-op)')]],
  spawns: [['pmc', 'PMC'], ['scav', 'Scav']],
};
function sideGroup(layer, side) {
  layerState.sideCount[layer][side] = (layerState.sideCount[layer][side] || 0) + 1;
  return layerState.sides[layer][side] || (layerState.sides[layer][side] = L.layerGroup());
}
function sideOn(layer, side) {
  return (layerPrefs()[`${layer}Sides`] || {})[side] !== false;
}
function applySides(layer) {
  const parent = layerState.groups[layer];
  for (const [side, grp] of Object.entries(layerState.sides?.[layer] || {})) {
    const on = side === 'both' || side === 'all' ? sideOn(layer, 'pmc') || sideOn(layer, 'scav') : sideOn(layer, side);
    if (on) parent.addLayer(grp);
    else parent.removeLayer(grp);
  }
}
// how many a side shows (the both-sides ones count for PMC and for Scav)
function sideCount(layer, side) {
  const c = layerState.sideCount?.[layer] || {};
  return (c[side] || 0) + (side === 'pmc' || side === 'scav' ? (c.both || 0) + (c.all || 0) : 0);
}

// Spawn points of the same side that sit together (within SPAWN_MERGE_M, same floor) are drawn as one icon
const SPAWN_MERGE_M = 20;
function spawnSpots(spawns) {
  const spots = [];
  for (const s of spawns) {
    const side = s.sides.includes('all') || (s.sides.includes('pmc') && s.sides.includes('scav')) ? 'all' : s.sides.includes('pmc') ? 'pmc' : 'scav';
    const p = s.position;
    const near = spots.find((o) => o.side === side && Math.hypot(o.sx / o.n - p.x, o.sz / o.n - p.z) < SPAWN_MERGE_M && Math.abs(o.y - (p.y ?? 0)) < 3);
    if (near) {
      near.n++;
      near.sx += p.x;
      near.sz += p.z;
    } else spots.push({ side, n: 1, sx: p.x, sz: p.z, y: p.y ?? 0, first: p });
  }
  // the icon sits at the middle of its points (height of the first, so the floor stays right)
  return spots.map((o) => ({ side: o.side, n: o.n, position: { ...o.first, x: o.sx / o.n, z: o.sz / o.n } }));
}

// PMC and Scav records closer than this are the same exit (real neighbours are 14 m+ apart)
const EXTRACT_SAME_M = 6;

function drawStaticLayers(d) {
  const g = layerState.groups;
  // One marker per exit: the PMC and Scav records of an exit sit on the same spot but may carry different names
  // (the translations differ), so they are matched by place. Shared / co-op exits stay apart.
  const merged = [];
  const ps = (f) => f === 'pmc' || f === 'scav' || f === 'both';
  for (const e of d.extracts) {
    const dist = (m) => Math.hypot(m.position.x - e.position.x, m.position.z - e.position.z);
    const same = merged.find((m) => (m.name === e.name && dist(m) < 25) || (dist(m) < EXTRACT_SAME_M && (m.faction === e.faction || (ps(m.faction) && ps(e.faction)))));
    if (!same) merged.push({ ...e, parts: [e] });
    else {
      if (same.faction !== e.faction) same.faction = 'both';
      // keep the PMC name first; the Scav one comes along when it reads differently
      if (e.name !== same.name && !(same.names || []).includes(e.name)) {
        if (e.faction === 'pmc') {
          same.names = [same.name, ...(same.names || [])];
          same.name = e.name;
        } else same.names = [...(same.names || []), e.name];
      }
      same.parts.push(e);
    }
  }
  // requirements of every record; when PMC and Scav differ, each says whose it is
  for (const m of merged) {
    if (m.parts.length < 2) continue;
    const key = (p) => (p.req || []).map((q) => q.text).sort().join('|');
    if (m.parts.every((p) => key(p) === key(m.parts[0]))) continue;
    const seen = new Set();
    m.req = m.parts.flatMap((p) => (p.req || []).map((q) => ({ ...q, text: `${q.text} (${p.faction === 'scav' ? 'Scav' : p.faction === 'pmc' ? 'PMC' : T('Ortak')})` }))).filter((q) => !seen.has(q.text) && seen.add(q.text));
  }
  layerState.sides = { extracts: {}, spawns: {} };
  layerState.sideCount = { extracts: {}, spawns: {} };
  for (const e of merged) {
    const c = FACTION_COLOR[e.faction] || FACTION_COLOR.shared;
    const sg = sideGroup('extracts', FACTION_COLOR[e.faction] ? e.faction : 'shared');
    if (e.outline) sg.addLayer(track(polygon(e.outline, { color: c, weight: 1, fillOpacity: 0.15 }), e.position, 'path'));
    sg.addLayer(
      track(
        L.marker(pos(e.position), { icon: miIcon(MI.extract(c, (e.req || []).length > 0), 22, 'extract') }).bindTooltip(
          `${esc(e.name)}${e.names ? ` <span class="tt-muted">/ ${e.names.map(esc).join(' / ')}</span>` : ''} <span class="tt-muted">(${e.faction === 'pmc' ? 'PMC' : e.faction === 'scav' ? 'Scav' : e.faction === 'both' ? 'PMC + Scav' : T('Ortak (co-op)')})</span>${extractReqBadges(e)}`,
          { permanent: true, direction: 'right', className: 'tt-extract', offset: [12, 0] }
        ),
        e.position,
        'icon'
      )
    );
  }
  for (const t of d.transits) {
    if (t.outline) g.transits.addLayer(track(polygon(t.outline, { color: MI.transit.fill, weight: 1, fillOpacity: 0.15 }), t.position, 'path'));
    g.transits.addLayer(
      track(
        L.marker(pos(t.position), { icon: miIcon(MI.transit, 22, 'transit') }).bindTooltip(esc(t.name), { permanent: true, direction: 'right', className: 'tt-transit', offset: [12, 0] }),
        t.position,
        'icon'
      )
    );
  }
  for (const h of d.hazards) {
    if (h.outline) g.hazards.addLayer(track(polygon(h.outline, { color: MI.hazard.fill, weight: 1, dashArray: '4 3', fillOpacity: 0.12 }), h.position, 'path'));
    g.hazards.addLayer(track(L.marker(pos(h.position), { icon: miIcon(MI.hazard, 20, 'hazard') }).bindTooltip(hazardTip(h)), h.position, 'icon'));
  }
  for (const l of d.locks) {
    g.locks.addLayer(
      track(
        L.marker(pos(l.position), { icon: miIcon(MI.lock(l.needsPower), 19, 'lock') }).bindTooltip(`${esc(l.name)}${l.needsPower ? ' · ' + T('elektrik gerekli') : ''}`),
        l.position,
        'icon'
      )
    );
  }
  for (const s of spawnSpots(d.spawns)) {
    const c = s.side === 'all' ? FACTION_COLOR.both : FACTION_COLOR[s.side];
    const who = s.side === 'all' ? 'PMC + Scav' : s.side === 'pmc' ? 'PMC' : 'Scav';
    sideGroup('spawns', s.side).addLayer(
      track(
        miPoint(pos(s.position), MI.spawn(c), 14).bindTooltip(`${esc(T('Spawn: {sides}', { sides: who }))}${s.n > 1 ? ` <span class="tt-muted">· ${esc(T('{n} nokta', { n: s.n }))}</span>` : ''}`),
        s.position,
        'path'
      )
    );
  }
  applySides('extracts');
  applySides('spawns');
  drawContainersOnly();
  drawLooseOnly();
  for (const s of d.stationary) {
    g.stationary.addLayer(track(L.marker(pos(s.position), { icon: miIcon(MI.stationary, 20, 'stationary') }).bindTooltip(esc(s.name)), s.position, 'icon'));
  }
  for (const s of d.switches) {
    g.switches.addLayer(track(L.marker(pos(s.position), { icon: miIcon(MI.switch, 19, 'switch') }).bindTooltip(esc(s.name)), s.position, 'icon'));
  }
}

// ---------- items on the ground (filtered; all of them can be thousands of points) ----------
const LOOSE_FILTERS = [
  ['needed', T('Bana gerekenler')],
  ['keys', T('Anahtarlar')],
  ['valuable', T('Değerli (≥ {n} ₽)', { n: fmtNum(50000) })],
  ['all', T('Tümü (ilk {n})', { n: 1500 })],
];
function looseMatch(id, f) {
  const it = typeof itemOf === 'function' ? itemOf(id) : null;
  if (!it) return false;
  if (f === 'all') return true;
  if (f === 'keys') return (it.types || []).includes('keys');
  if (f === 'valuable') return (it.flea || it.sell?.price || 0) >= 50000;
  const n = typeof needsOf === 'function' ? needsOf(id) : null;
  return !!n && n.total > (typeof gotOf === 'function' ? gotOf(id, n) : 0);
}
function drawLooseOnly() {
  const g = layerState.groups.loose;
  const d = layerState.data;
  if (!g || !d?.loose) return;
  layerState.levelItems = layerState.levelItems.filter((i) => !g.hasLayer(i.layer));
  g.clearLayers();
  if (typeof idb === 'undefined' || !idb.data) {
    // redraw once item data arrives
    if (typeof loadItemDb === 'function') loadItemDb(false).then(() => {
        if (layerState.data !== d || !idb.data) return;
        drawLooseOnly();
        buildLayerControl();
        refreshLevels();
      });
    return;
  }
  const f = layerPrefs().looseFilter || 'needed';
  let n = 0;
  const looseSpecs = {};
  for (const l of d.loose) {
    if (n >= 1500) break;
    const hit = l.items.filter((id) => looseMatch(id, f));
    if (!hit.length) continue;
    n++;
    const names = hit.slice(0, 8).map((id) => esc(itemOf(id).name)).join('<br>') + (hit.length > 8 ? `<br>${T('+{n} daha', { n: hit.length - 8 })}` : '');
    const col = f === 'keys' ? '#e8be5a' : f === 'needed' ? '#7fd67f' : '#d9a0ff';
    const spec = looseSpecs[col] || (looseSpecs[col] = MI.loose(col));
    g.addLayer(track(miPoint(pos(l.position), spec, 11).bindTooltip(names), l.position, 'path'));
  }
  layerState.looseCount = n;
}

// ---------- active quest objectives ----------
function renderQuestMarkers() {
  const g = layerState.groups.quests;
  if (!g || !map) return;
  g.clearLayers();
  layerState.levelItems = layerState.levelItems.filter((i) => !i.quest);
  let n = 0;
  for (const t of state.tasks) {
    if (state.progress.quests[t.id]?.status !== 'started') continue;
    if (t.id === questFocus.quest) {
      n += (t.objectives || []).filter((o) => !state.progress.objectives[o.id] && (o.places || []).some((p) => p.map === state.currentMap)).length;
      continue;
    }
    for (const o of t.objectives || []) {
      if (state.progress.objectives[o.id]) continue;
      for (const pl of o.places || []) {
        if (pl.map !== state.currentMap) continue;
        n++;
        const tip = `<b>${esc(t.name)}</b><br>${esc(o.description)}${pl.possible ? `<br><i>${T('olası yer')}</i>` : ''}`;
        if (pl.outline && pl.outline.length > 2) {
          const poly = polygon(pl.outline, { color: '#f2d06b', weight: 2, fillOpacity: 0.18 });
          g.addLayer(poly);
          layerState.levelItems.push({ layer: poly, position: pl.position, kind: 'path', quest: true });
        }
        const mk = L.marker(pos(pl.position), { icon: miIcon(pl.possible ? MI.questPossible : MI.quest, pl.possible ? 20 : 24, pl.possible ? 'quest possible' : 'quest') }).bindTooltip(tip);
        g.addLayer(mk);
        layerState.levelItems.push({ layer: mk, position: pl.position, kind: 'icon', quest: true });
      }
    }
  }
  layerState.questCount = n;
  const cnt = layerState.control?.getContainer().querySelector('input[data-layer="quests"]')?.parentElement.querySelector('.n');
  if (cnt) cnt.textContent = n;
  drawQuestFocus();
  refreshLevels();
}

// ---------- one quest in focus ----------
// Clicking a quest (or one of its objectives) in the list draws that quest on top: every objective on this map with its
// number, the chosen one outlined, pulsing and labelled, and the locked doors whose keys the quest needs.
const questFocus = { quest: null, obj: null, fly: false, other: null };

// What to show: the objective asked for, else the first unfinished one that has a place (else the first with a place)
function questFocusTarget(t, objId) {
  const objs = (t.objectives || []).filter((o) => o.places?.length);
  if (!objs.length) return null;
  let o = objId && objs.find((x) => x.id === objId);
  if (!o) o = objs.find((x) => !state.progress.objectives[x.id]) || objs[0];
  const m = o.places.some((p) => p.map === state.currentMap) ? state.currentMap : o.places[0].map;
  return { o, map: m };
}

// switchMap false: stay on this map (a raid is on here) and offer the other map in the focus bar
function focusQuest(tid, objId, switchMap = true) {
  const t = state.taskById.get(tid);
  if (!t) return;
  const tg = questFocusTarget(t, objId);
  if (!tg) {
    if (objId) toast(T('Bu hedefin haritada yeri yok.'));
    return clearQuestFocus();
  }
  Object.assign(questFocus, { quest: tid, obj: tg.o.id, fly: true, other: null });
  if (tg.map !== state.currentMap) {
    if (switchMap && interactiveMapData(tg.map)) {
      setMap(tg.map, T('Görevden: {name}', { name: t.name })); // the layers load after this; drawQuestFocus flies there
      return;
    }
    questFocus.other = tg.map;
  }
  if (typeof renderQuests === 'function') renderQuests();
  else renderQuestMarkers();
}
function clearQuestFocus() {
  if (!questFocus.quest) return;
  Object.assign(questFocus, { quest: null, obj: null, fly: false, other: null });
  if (typeof renderQuests === 'function') renderQuests();
  else renderQuestMarkers();
}

function drawQuestFocus() {
  if (!map) return;
  if (!layerState.focus) layerState.focus = L.layerGroup();
  const g = layerState.focus;
  if (!map.hasLayer(g)) g.addTo(map);
  g.clearLayers();
  layerState.levelItems = layerState.levelItems.filter((i) => !i.focus);
  const t = questFocus.quest && state.taskById.get(questFocus.quest);
  if (t && questStatus(t) === 'completed') questFocus.quest = null;
  renderFocusBar(questFocus.quest ? t : null);
  if (!questFocus.quest) return;
  const add = (layer, position, kind) => {
    g.addLayer(layer);
    layerState.levelItems.push({ layer, position, kind, focus: true });
  };
  const sel = [];
  (t.objectives || []).forEach((o, i) => {
    const here = (o.places || []).filter((p) => p.map === state.currentMap);
    if (!here.length) return;
    const on = o.id === questFocus.obj;
    const done = !!state.progress.objectives[o.id];
    const possible = here.every((p) => p.possible);
    here.forEach((pl, k) => {
      if (on) sel.push(pl);
      if (pl.outline && pl.outline.length > 2)
        add(polygon(pl.outline, on ? { color: '#ffd84a', weight: 3, fillOpacity: 0.26, className: 'qf-zone' } : { color: '#f2d06b', weight: 1.5, dashArray: '5 4', fillOpacity: 0.08 }), pl.position, 'path');
      const cls = `qf-pin${on ? ' on' : ''}${done ? ' done' : ''}${pl.possible ? ' maybe' : ''}`;
      const size = on ? 30 : 22;
      const mk = L.marker(pos(pl.position), {
        icon: L.divIcon({ className: 'lm qf', html: `<span class="${cls}"><i>${pl.possible ? '?' : i + 1}</i></span>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }),
        zIndexOffset: on ? 900 : 400,
      });
      const label = `<b>${i + 1}.</b> ${esc(o.description)}${possible ? ` <span class="tt-muted">· ${T('olası yer')}</span>` : ''}${done ? ' ✓' : ''}`;
      // the chosen objective keeps its label on screen (once, even when it has several possible spots)
      if (on && k === 0) mk.bindTooltip(label, { permanent: true, direction: 'right', className: 'tt-qfocus', offset: [16, 0] });
      else mk.bindTooltip(label);
      if (!on) mk.on('click', () => focusQuest(t.id, o.id));
      add(mk, pl.position, 'icon');
    });
  });
  // doors this quest needs a key for (keys come from the item list; it may still be loading)
  const keys = typeof questIndex === 'function' && idb.data ? questIndex().get(t.id)?.keys : null;
  for (const l of layerState.data?.locks || []) {
    if (!keys?.has(l.keyId)) continue;
    const mk = L.marker(pos(l.position), { icon: miIcon(MI.lock(l.needsPower), 26, 'lock qf-door'), zIndexOffset: 800 }).bindTooltip(
      `🔑 ${esc(l.name)}${l.needsPower ? ' · ' + T('elektrik gerekli') : ''}`,
      { permanent: true, direction: 'left', className: 'tt-qdoor', offset: [-14, 0] }
    );
    add(mk, l.position, 'icon');
  }
  if (questFocus.fly && sel.length) {
    questFocus.fly = false;
    const pts = sel.flatMap((p) => (p.outline && p.outline.length > 2 ? p.outline : [p.position]).map(pos));
    const half = Math.min(map.getSize().x, map.getSize().y) / 2;
    if (pts.length === 1) map.setView(pts[0], zoomForMeters(90, half), { animate: false });
    else map.fitBounds(L.latLngBounds(pts).pad(0.5), { maxZoom: zoomForMeters(90, half), animate: false });
    map.panBy([Math.min(150, map.getSize().x * 0.12), 0], { animate: false }); // the label goes right of the pin: leave it room
    // a map with floors: show the floor the objective is on
    if ((mapData.layers || []).length && typeof setFloor === 'function') {
      $('autoFloor').checked = false;
      setFloor(floorFor(sel[0].position));
    }
  }
}

// The bar above the map: which quest is in focus, the chosen objective, and a way out
function renderFocusBar(t) {
  const bar = $('questFocusBar');
  if (!bar) return;
  bar.hidden = !t;
  if (!t) return (bar.innerHTML = '');
  const o = (t.objectives || []).find((x) => x.id === questFocus.obj);
  const other = questFocus.other && state.apiMaps.find((m) => m.normalizedName === questFocus.other);
  bar.innerHTML = `<span class="qf-t"><b>${esc(t.name)}</b>${o ? `<small>${esc(o.description)}</small>` : ''}</span>${
    other ? `<button data-qfmap="${esc(other.normalizedName)}">${esc(T('{map} haritasında · aç', { map: other.name }))}</button>` : ''
  }<button class="qf-x" data-qfclose title="${esc(T('Odağı kapat'))}" aria-label="${esc(T('Odağı kapat'))}">✕</button>`;
}

// ---------- your own markers ----------
async function loadCustomMarkers() {
  layerState.markers = await tq.getMarkers(state.currentMap);
  drawCustomMarkers();
}
function drawCustomMarkers() {
  const g = layerState.groups.custom;
  g.clearLayers();
  for (const m of layerState.markers) {
    const mk = L.marker(pos(m.position), { icon: miIcon(MI.custom, 24, 'custom') })
      .bindTooltip(esc(m.name || T('İşaret')), { permanent: true, direction: 'top', className: 'tt-custom', offset: [0, -22] })
      .on('click', () => editCustomMarker(m));
    g.addLayer(mk);
  }
}
async function onMapRightClick(e) {
  // pos() = [z, x], so latlng is directly the game coordinate (the CRS does the rotation)
  const position = { x: e.latlng.lng, y: state.lastPos?.position.y ?? 0, z: e.latlng.lat };
  const name = await askName(T('Yeni işaret'), '');
  if (name === null) return;
  layerState.markers.push({ id: Date.now().toString(36), name, position });
  layerState.markers = await tq.setMarkers(state.currentMap, layerState.markers).catch((e) => (toast(T('İşaret kaydedilemedi: {err}', { err: e?.message || String(e) }), { type: 'err' }), layerState.markers));
  drawCustomMarkers();
}
async function editCustomMarker(m) {
  const choice = await modal(T('İşaret: {name}', { name: esc(m.name || '') }), `<div class="field"><label>${T('Ad')}</label><input type="text" id="mkName" value="${esc(m.name)}"/></div>`, [
    { id: 'delete', label: T('Sil') },
    { id: 'cancel', label: T('Vazgeç') },
    { id: 'save', label: T('Kaydet'), primary: true },
  ]);
  if (choice === 'delete') layerState.markers = layerState.markers.filter((x) => x.id !== m.id);
  else if (choice === 'save') m.name = $('mkName').value.trim();
  else return;
  layerState.markers = await tq.setMarkers(state.currentMap, layerState.markers).catch((e) => (toast(T('İşaret kaydedilemedi: {err}', { err: e?.message || String(e) }), { type: 'err' }), layerState.markers));
  drawCustomMarkers();
}
async function askName(title, value) {
  const p = modal(title, `<div class="field"><label>${T('Ad (boş bırakabilirsin)')}</label><input type="text" id="mkName" value="${esc(value)}"/></div>`, [
    { id: 'cancel', label: T('Vazgeç') },
    { id: 'save', label: T('Ekle'), primary: true },
  ]);
  setTimeout(() => $('mkName')?.focus(), 30);
  $('mkName').onkeydown = (e) => {
    if (e.key === 'Enter') document.querySelector('#modalButtons .primary').click();
  };
  const c = await p;
  return c === 'save' ? $('mkName').value.trim().slice(0, 80) : null;
}

// ---------- floor match: fade markers that aren't on the selected floor ----------
function refreshLevels() {
  if (!mapData || !map) return;
  const hasFloors = (mapData.layers || []).length > 0;
  const sel = $('floorSelect').value || '';
  for (const it of layerState.levelItems) {
    const on = !hasFloors || floorFor(it.position) === sel;
    if (it.kind === 'path') {
      if (it.fill === undefined) it.fill = it.layer.options.fillOpacity ?? 0.2;
      it.layer.setStyle({ opacity: on ? 1 : 0.25, fillOpacity: on ? it.fill : 0.04 });
    } else {
      it.layer.setOpacity(on ? 1 : 0.3);
    }
  }
}

// ---------- on/off panel ----------
function buildLayerControl() {
  layerState.control?.remove();
  if (!IS_MAIN) return; // no panel in the overlays; selections are the same as the main window (localStorage is shared)
  const d = layerState.data;
  const count = (key) => {
    if (key === 'quests') return layerState.questCount ?? 0;
    if (key === 'custom') return layerState.markers.length;
    if (key === 'loose') return layerState.looseCount ?? 0;
    if ((key === 'spawns' || key === 'extracts') && layerState.sideCount) return Object.values(layerState.sideCount[key]).reduce((a, b) => a + b, 0); // icons, after merging
    return d?.[key]?.length ?? 0;
  };
  const Ctl = L.Control.extend({
    options: { position: 'topright' },
    onAdd() {
      const div = L.DomUtil.create('div', 'layer-panel');
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      const types = d ? [...new Map(d.containers.map((c) => [c.type, c.name])).entries()].sort((a, b) => a[1].localeCompare(b[1], LOCALE)) : [];
      const curType = layerPrefs().containerType || '';
      div.innerHTML =
        `<details ${localStorage.getItem('layerPanelOpen') === '0' ? '' : 'open'}><summary>${T('Katmanlar')}</summary>` +
        LAYER_DEFS.map(
          ([k, label]) =>
            `<label><input type="checkbox" data-layer="${k}" ${isOn(k) ? 'checked' : ''}/> ${miSvg(LAYER_LEGEND[k](), 16)} ${label} <span class="n">${count(k)}</span></label>` +
            (SIDE_DEFS[k] && d
              ? `<div class="mi-sides">${SIDE_DEFS[k]
                  .map(([s, n]) => `<label title="${esc(n)}"><input type="checkbox" data-sidelayer="${k}" data-side="${s}" ${sideOn(k, s) ? 'checked' : ''}/><i style="background:${s === 'shared' ? FACTION_COLOR.shared : FACTION_COLOR[s]}"></i>${esc(n)} <span class="n">${sideCount(k, s)}</span></label>`)
                  .join('')}</div>`
              : '') +
            (k === 'containers' && d?.containers?.length
              ? `<div class="mi-kinds">${CONTAINER_KINDS.map((c) => `<span title="${esc(c[4])}">${miSvg(containerSpec(c), 15)}</span>`).join('')}</div>`
              : '')
        ).join('') +
        (types.length
          ? `<select id="containerType"><option value="">${T('Tüm konteynerler')}</option>${types.map(([t, n]) => `<option value="${esc(t)}" ${t === curType ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`
          : '') +
        (d?.loose?.length
          ? `<select id="looseFilter">${LOOSE_FILTERS.map(([k, n]) => `<option value="${k}" ${(layerPrefs().looseFilter || 'needed') === k ? 'selected' : ''}>${T('Yerdeki: {f}', { f: n })}</option>`).join('')}</select>`
          : '') +
        `<div class="hint">${T('Sağ tık: kendi işaretini ekle')}</div></details>`;
      div.querySelector('details').ontoggle = (e) => localStorage.setItem('layerPanelOpen', e.target.open ? '1' : '0');
      div.onchange = (e) => {
        const k = e.target.dataset.layer;
        const prefs = layerPrefs();
        if (e.target.dataset.sidelayer) {
          const lk = e.target.dataset.sidelayer;
          prefs[`${lk}Sides`] = { ...(prefs[`${lk}Sides`] || {}), [e.target.dataset.side]: e.target.checked };
          if (e.target.checked) prefs[lk] = true; // picking a side turns the layer on
          saveLayerPrefs(prefs);
          applySides(lk);
          if (prefs[lk] !== false && isOn(lk)) {
            layerState.groups[lk].addTo(map);
            const box = e.currentTarget.querySelector(`input[data-layer="${lk}"]`);
            if (box) box.checked = true;
          }
          refreshLevels();
        } else if (k) {
          prefs[k] = e.target.checked;
          saveLayerPrefs(prefs);
          e.target.checked ? layerState.groups[k].addTo(map) : layerState.groups[k].remove();
          refreshLevels();
        } else if (e.target.id === 'looseFilter') {
          prefs.looseFilter = e.target.value;
          prefs.loose = true;
          saveLayerPrefs(prefs);
          drawLooseOnly();
          layerState.groups.loose.addTo(map);
          buildLayerControl();
          refreshLevels();
        } else if (e.target.id === 'containerType') {
          prefs.containerType = e.target.value;
          if (e.target.value) prefs.containers = true;
          saveLayerPrefs(prefs);
          layerState.levelItems = layerState.levelItems.filter((i) => !layerState.groups.containers.hasLayer(i.layer));
          layerState.groups.containers.clearLayers();
          drawContainersOnly();
          if (prefs.containers) layerState.groups.containers.addTo(map);
          buildLayerControl();
          refreshLevels();
        }
      };
      return div;
    },
  });
  layerState.control = new Ctl().addTo(map);
}
function drawContainersOnly() {
  const d = layerState.data;
  if (!d) return;
  const typeFilter = layerPrefs().containerType || '';
  for (const c of d.containers) {
    if (typeFilter && c.type !== typeFilter) continue;
    layerState.groups.containers.addLayer(
      track(miPoint(pos(c.position), containerSpec(containerKind(c.type)), 15).bindTooltip(esc(c.name)), c.position, 'path')
    );
  }
}
