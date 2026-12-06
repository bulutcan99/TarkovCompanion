'use strict';
/* global tq, state, $, esc, toast, page, idb, itemOf, loadItemDb, rub, fold, T, LOCALE, fmtNum, fleaOpen, forgeHtml, forgeClick, forgeChange, forgeInput, fst, loadoutHtml, loClick, loChange, loInput */
// Guns page (the loadout tab lives in loadout.js): every weapon with its stats, and a builder that puts parts in the gun's slots and shows what the build
// does to ergonomics, recoil, accuracy, velocity, weight and price. The build generator lives in gunforge.js.
// Data: tarkov.dev's item list (data:guns), prices and trader offers from the item database.
// Buying is always done by the player in the game: the app only says where a part is cheapest.

const ls = (k, d) => {
  try {
    const v = localStorage.getItem(k);
    return v == null ? d : JSON.parse(v);
  } catch {
    return d;
  }
};
const gs = {
  data: null,
  loading: null,
  error: null,
  q: '',
  tab: localStorage.getItem('gunTab') === 'gear' ? 'gear' : 'guns', // guns | gear (the loadout builder)
  view: localStorage.getItem('gunView') || 'caliber', // caliber | class | table
  kind: localStorage.getItem('gunKind') || '', // '' | primary | handgun
  modes: ls('gunModes', []), // fire modes a gun must have
  cls: localStorage.getItem('gunCls') || '',
  sort: localStorage.getItem('gunSort') || 'name',
  gun: null, // the gun being built
  btab: localStorage.getItem('gunBTab') === 'forge' ? 'forge' : 'build', // the builder's tab: build | forge (the generator)
  open: null, // the slot path whose part list is open ("slotId/slotId")
  pq: '', // search in the part list
  ptab: '', // category tab in the part list
  psort: ls('gunPartSort2', { k: 'ergo', dir: -1 }),
  builds: ls('gunBuilds', {}), // gun id -> { slot id: { id, k: {...} } }
  saved: ls('gunSaved', {}), // gun id -> [{ name, tree, at }]
  ammo: ls('gunAmmo', {}), // gun id -> ammo id
  cmp: '', // compare with: '' (default build) or a saved build's index
  locks: ls('gunLocks', {}), // gun id -> [slot paths the generator keeps]
  blocked: ls('gunBlocked', []), // parts the generator never uses
  onlyLL: localStorage.getItem('gunOnlyLL') === '1', // prices only from offers at my trader levels
  flea: localStorage.getItem('gunFlea') !== '0', // prices from the flea market too
  buyGun: localStorage.getItem('gunBuyGun') !== '0', // the gun is bought with its default parts
  undo: {}, // gun id -> { back: [trees], fwd: [trees], hist: [{ e, r }] }
  codeOpen: false,
  saveOpen: false,
};

function loadGuns() {
  if (gs.data || gs.loading) return gs.loading;
  gs.error = null;
  gs.loading = tq
    .guns()
    .then((d) => {
      gs.data = d;
      gs.byId = new Map(d.guns.map((g) => [g.id, g]));
    })
    .catch((err) => (gs.error = err.message || String(err)))
    .finally(() => {
      gs.loading = null;
      if (page.current === 'guns') renderGuns();
    });
  return gs.loading;
}
function gunSave() {
  localStorage.setItem('gunBuilds', JSON.stringify(gs.builds));
  localStorage.setItem('gunSaved', JSON.stringify(gs.saved));
  localStorage.setItem('gunAmmo', JSON.stringify(gs.ammo));
  localStorage.setItem('gunLocks', JSON.stringify(gs.locks));
  localStorage.setItem('gunBlocked', JSON.stringify(gs.blocked));
}

// Slot names from the game's ids ("mod_pistol_grip_akms" -> "Pistol grip")
const SLOT_NAMES = {
  muzzle: 'Namlu ağzı',
  barrel: 'Namlu',
  handguard: 'El kundağı',
  stock: 'Dipçik',
  pistol_grip: 'Kabza',
  pistolgrip: 'Kabza',
  magazine: 'Şarjör',
  scope: 'Nişangâh',
  sight_front: 'Arpacık',
  sight_rear: 'Gez',
  reciever: 'Gövde kapağı',
  receiver: 'Gövde kapağı',
  charge: 'Kurma kolu',
  tactical: 'Taktik cihaz',
  mount: 'Montaj',
  foregrip: 'Ön kabza',
  gas_block: 'Gaz bloğu',
  launcher: 'Bombaatar',
  bipod: 'Bipod',
  equipment: 'Ekipman',
  flashlight: 'Fener',
  catch: 'Mandal',
  hammer: 'Horoz',
  trigger: 'Tetik',
  nvg: 'Gece görüş',
};
function slotName(n) {
  const k = String(n || '')
    .replace(/^mod_/, '')
    .replace(/(_\d+)+$/, '')
    .replace(/_(akms|ak|ar|m4|axis|lower|upper|left|right)$/, '');
  for (const [key, label] of Object.entries(SLOT_NAMES)) if (k === key || k.startsWith(key + '_')) return T(label);
  return k.replace(/_/g, ' ');
}
// "Caliber556x45NATO" -> "5.56x45"
const CALIBERS = { '366TKM': '.366 TKM', '40x46': '40x46', '784x49': '.308 ME', '127x99': '.50 BMG', '1143x23ACP': '.45 ACP', '127x33': '.50 AE', '86x70': '.338 LM', '762x35': '.300 BLK', '9x33R': '.357', '12g': '12ga', '20g': '20ga', '23x75': '23x75', '9x19PARA': '9x19', '9x18PM': '9x18', '762x25TT': '7.62x25' };
function calName(c) {
  const s = String(c || '').replace(/^Caliber/, '');
  if (CALIBERS[s]) return CALIBERS[s];
  const m = /^(\d+)x(\d+)(.*)$/.exec(s);
  if (!m) return s;
  const a = m[1];
  const lead = a.length === 4 ? `${a.slice(0, 2)}.${a.slice(2)}` : a.length === 3 ? (a[0] === '1' ? `${a.slice(0, 2)}.${a.slice(2)}` : `${a[0]}.${a.slice(1)}`) : a.length === 2 && +a > 30 ? `${a[0]}.${a[1]}` : a;
  return `${lead}x${m[2]}${/^R$/.test(m[3]) ? 'R' : ''}`;
}

const gunMod = (id) => gs.data?.mods[id];
const partName = (id) => itemOf(id)?.name || gunMod(id)?.name || gs.byId?.get(id)?.name || gs.data?.ammo?.[id]?.name || id;
const partShort = (id) => itemOf(id)?.short || gunMod(id)?.short || gs.byId?.get(id)?.short || partName(id);
const partImg = (id, cls) => {
  const icon = itemOf(id)?.icon || gunMod(id)?.icon || gs.byId?.get(id)?.icon || gs.data?.ammo?.[id]?.icon;
  return icon ? `<img class="${cls}" src="${esc(icon)}" alt="" loading="lazy"/>` : `<span class="noimg ${cls}"></span>`;
};

// ---------- prices: every trader offer (at my loyalty levels, if asked) and the flea market ----------
let offerIdx = null;
function offersOf(id) {
  if (!idb.data) return [];
  if (!offerIdx || offerIdx.src !== idb.data) {
    offerIdx = { src: idb.data, m: new Map() };
    for (const o of idb.data.offers || []) {
      if (!offerIdx.m.has(o.item)) offerIdx.m.set(o.item, []);
      offerIdx.m.get(o.item).push(o);
    }
  }
  return offerIdx.m.get(id) || [];
}
const traderName = (k) => page.traders?.traders?.find?.((t) => t.normalizedName === k)?.name || (k ? k[0].toUpperCase() + k.slice(1) : '');
// The cheapest way to buy an item: { price, trader, level, flea } or null. opt: { onlyLL, flea }
function gunPrice(id, opt = gs) {
  const it = itemOf(id);
  if (!it) return null;
  const mine = state.progress.traderLevels || {};
  const done = (t) => {
    const tid = typeof t === 'object' ? t?.id : t;
    return !tid || state.progress.quests[tid]?.status === 'completed';
  };
  let best = null;
  for (const o of offersOf(id)) {
    const p = o.priceRUB;
    if (!p) continue;
    if (opt.onlyLL && ((mine[o.traderKey] || 1) < (o.level || 1) || !done(o.task))) continue;
    if (!best || p < best.price) best = { price: p, trader: traderName(o.traderKey), level: o.level || 1 };
  }
  if (!best && it.buy && !opt.onlyLL) best = { price: it.buy.price, trader: it.buy.trader, level: it.buy.level };
  const lvl = state.progress.level;
  if (opt.flea && fleaOpen() && it.flea && !(lvl && it.fleaMinLevel && lvl < it.fleaMinLevel) && (!best || it.flea < best.price)) best = { price: it.flea, flea: true };
  return best;
}
const sellOf = (id) => itemOf(id)?.sell?.price || 0;

// ---------- a build: { slotId: { id, k: { slotId: {...} } } } ----------
function walk(tree, fn, path = '') {
  for (const [sid, n] of Object.entries(tree || {})) {
    const p = path ? `${path}/${sid}` : sid;
    fn(n, sid, p);
    walk(n.k, fn, p);
  }
}
function buildParts(tree) {
  const out = [];
  walk(tree, (n) => out.push(n.id));
  return out;
}
// Ergonomics = the gun's + every part's; recoil = the gun's × (1 + the parts' recoil %); accuracy and velocity
// modifiers add up the same way. Velocity = the ammo's speed × (1 + the gun's and parts' velocity %).
function buildStats(gun, tree, ammoId) {
  let ergo = gun.ergo || 0;
  let rm = 0;
  let acc = 0;
  let vel = gun.vel || 0;
  let weight = gun.weight || 0;
  for (const id of buildParts(tree)) {
    const m = gunMod(id);
    if (!m) continue;
    ergo += m.ergo || 0;
    rm += m.rm || 0;
    acc += m.acc || 0;
    vel += m.vel || 0;
    weight += m.weight || 0;
  }
  const k = 1 + rm / 100;
  const a = gs.data?.ammo?.[ammoId];
  return {
    ergo: Math.max(0, Math.min(100, Math.round(ergo))),
    rawErgo: ergo,
    rv: Math.round((gun.rv || 0) * k),
    rh: Math.round((gun.rh || 0) * k),
    rva: a?.rm ? Math.round((gun.rv || 0) * (k + a.rm / 100)) : null,
    acc: Math.round(acc * 10) / 10,
    speed: a?.speed ? Math.round(a.speed * (1 + vel / 100)) : null,
    weight,
    rm,
  };
}
// A preset's parts put into the first slot each fits
function partsBuild(gun, parts) {
  const left = [...(parts || [])];
  const fill = (slots) => {
    const t = {};
    for (const s of slots || []) {
      const i = left.findIndex((id) => s.ok.includes(id));
      if (i < 0) continue;
      const id = left.splice(i, 1)[0];
      t[s.id] = { id, k: fill(gunMod(id)?.slots) };
    }
    return t;
  };
  return fill(gun.slots);
}
const presetBuild = (gun) => partsBuild(gun, gun.preset);
// the gun as it's sold: its default build's stats (kept on the gun once worked out)
const defStats = (gun) => (gun._def ||= buildStats(gun, presetBuild(gun)));
const gridImg = (id, cls) => {
  const src = itemOf(id)?.grid || itemOf(id)?.icon || gs.byId?.get(id)?.icon;
  return src ? `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy"/>` : `<span class="noimg ${cls}"></span>`;
};
function getBuild(gun) {
  if (!gs.builds[gun.id]) gs.builds[gun.id] = presetBuild(gun);
  return gs.builds[gun.id];
}
const gunAmmo = (gun) => (gs.data.ammo[gs.ammo[gun.id]] ? gs.ammo[gun.id] : gs.data.ammo[gun.defAmmo] ? gun.defAmmo : gun.ammo.find((a) => gs.data.ammo[a]));
const gunLocks = (gun) => gs.locks[gun.id] || [];
// Change the build with undo: the old tree goes on the back stack, the stats on the history line
function setBuild(gun, tree) {
  const u = (gs.undo[gun.id] ||= { back: [], fwd: [], hist: [] });
  const cur = getBuild(gun);
  if (!u.hist.length) u.hist.push(histPoint(gun, cur));
  u.back.push(JSON.parse(JSON.stringify(cur)));
  if (u.back.length > 50) u.back.shift();
  u.fwd = [];
  gs.builds[gun.id] = tree;
  u.hist.push(histPoint(gun, tree));
  if (u.hist.length > 40) u.hist.shift();
  gunSave();
}
function histPoint(gun, tree) {
  const st = buildStats(gun, tree);
  return { e: st.ergo, r: st.rv };
}
function undoBuild(gun, dir) {
  const u = gs.undo[gun.id];
  if (!u) return;
  const from = dir < 0 ? u.back : u.fwd;
  const to = dir < 0 ? u.fwd : u.back;
  if (!from.length) return;
  to.push(JSON.parse(JSON.stringify(getBuild(gun))));
  gs.builds[gun.id] = from.pop();
  u.hist.push(histPoint(gun, gs.builds[gun.id]));
  if (u.hist.length > 40) u.hist.shift();
  gunSave();
}
const cloneTree = (t) => JSON.parse(JSON.stringify(t || {}));
// the node at a slot path and the slot list it belongs to
function nodeAt(tree, path) {
  let t = tree;
  const ids = path.split('/');
  for (let i = 0; i < ids.length - 1; i++) t = t?.[ids[i]]?.k;
  return { parent: t, sid: ids[ids.length - 1] };
}
function slotAt(gun, tree, path) {
  let slots = gun.slots;
  let t = tree;
  const ids = path.split('/');
  for (let i = 0; i < ids.length - 1; i++) {
    slots = gunMod(t?.[ids[i]]?.id)?.slots;
    t = t?.[ids[i]]?.k;
  }
  return (slots || []).find((s) => s.id === ids[ids.length - 1]);
}
// Why a part can't go into this slot: it conflicts with a part already on the gun (outside this slot)
function conflictOf(tree, path, id) {
  const others = [];
  const used = new Set();
  walk(tree, (n, sid, p) => {
    if (p === path || p.startsWith(path + '/')) return;
    others.push(n.id);
    used.add(sid);
  });
  const m = gunMod(id);
  const sid = path.split('/').pop();
  for (const o of others) {
    const om = gunMod(o);
    if (m?.conf?.includes(o) || om?.conf?.includes(id) || om?.cslots?.includes(sid)) return o;
  }
  if (m?.cslots?.some((s) => used.has(s))) return others.find((o) => (gunMod(o)?.slots || []).some((s) => m.cslots.includes(s.id))) || '?';
  return null;
}
function missingReq(gun, tree) {
  const out = [];
  const req = (slots, t) => {
    for (const s of slots || []) {
      const n = t?.[s.id];
      if (!n && s.req) out.push(slotName(s.n));
      if (n) req(gunMod(n.id)?.slots, n.k);
    }
  };
  req(gun.slots, tree);
  return out;
}

// Share code: the gun and its parts by slot, as compact text ("TCG1." + base64 JSON)
function buildCode(gun, tree) {
  const pack = (t) => Object.entries(t || {}).map(([sid, n]) => [sid, n.id, pack(n.k)]);
  const json = JSON.stringify([gun.id, pack(tree)]);
  return 'TCG1.' + btoa(unescape(encodeURIComponent(json)));
}
function readCode(code) {
  const s = String(code || '').trim();
  if (!s.startsWith('TCG1.')) throw new Error(T('Bu bir dizilim kodu değil.'));
  const [gid, packed] = JSON.parse(decodeURIComponent(escape(atob(s.slice(5)))));
  const gun = gs.byId.get(gid);
  if (!gun) throw new Error(T('Bu koddaki silah bu oyun modunda yok.'));
  // only parts that still fit their slot are taken
  const unpack = (list, slots) => {
    const t = {};
    for (const [sid, id, kids] of list || []) {
      const s = (slots || []).find((x) => x.id === sid);
      if (!s || !s.ok.includes(id) || !gunMod(id)) continue;
      t[sid] = { id, k: unpack(kids, gunMod(id).slots) };
    }
    return t;
  };
  return { gun, tree: unpack(packed, gun.slots) };
}

// ---------- list ----------
const isHandgun = (g) => g.clsKey === 'pistols';
const MODE_LABEL = { fullauto: 'Otomatik', single: 'Tek atış', burst: 'Seri' };
function gunRows() {
  const q = fold(gs.q.trim());
  return gs.data.guns.filter(
    (g) =>
      (!gs.cls || g.cls === gs.cls) &&
      (!gs.kind || (gs.kind === 'handgun') === isHandgun(g)) &&
      gs.modes.every((m) => (g.modes || []).includes(m)) &&
      (!q || fold(`${g.name} ${g.short} ${calName(g.caliber)}`).includes(q))
  );
}
function gunTile(g) {
  const saved = (gs.saved[g.id] || []).length;
  const pr = gunPrice(g.id);
  return `<button class="gn-tile" data-gun="${g.id}" title="${esc(g.name)}">
    ${(g.variants || []).length > 1 ? `<span class="gn-badge" title="${esc(T('{n} hazır dizilim', { n: g.variants.length }))}">${g.variants.length}</span>` : ''}
    ${saved ? `<span class="gn-saved" title="${esc(T('{n} kayıtlı dizilim', { n: saved }))}">★${saved}</span>` : ''}
    <span class="gn-timgbox">${g.img ? `<img class="gn-timg" src="${esc(g.img)}" alt="" loading="lazy"/>` : gridImg(g.id, 'gn-timg')}</span>
    <span class="gn-tname">${esc(g.short || g.name)}</span>
    <span class="gn-tmeta"><span title="${esc(T('Atış/dk'))}">${g.rate || '—'}</span><span title="${esc(T('Ergo'))}">E ${defStats(g).ergo}</span><span title="${esc(T('Ağırlık'))}">${defStats(g).weight.toFixed(2)} kg</span></span>
    <span class="gn-tprice">${pr ? rub(pr.price) : '—'}</span>
  </button>`;
}
function hue(s) {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
function gunListHtml() {
  const rows = gunRows();
  const classes = [...new Set(gs.data.guns.map((g) => g.cls))].sort((a, b) => String(a).localeCompare(String(b), LOCALE));
  const seg = (attr, k, cur, label) => `<button data-${attr}="${k}" class="${cur === k ? 'active' : ''}">${esc(label)}</button>`;
  const modeBtn = (m) => `<button data-gmode="${m}" aria-pressed="${gs.modes.includes(m)}" class="${gs.modes.includes(m) ? 'active' : ''}">${esc(T(MODE_LABEL[m]))}</button>`;
  let body;
  if (gs.view === 'table') {
    const by = {
      name: (a, b) => a.name.localeCompare(b.name, LOCALE),
      ergo: (a, b) => defStats(b).ergo - defStats(a).ergo,
      recoil: (a, b) => defStats(a).rv - defStats(b).rv,
      rate: (a, b) => (b.rate || 0) - (a.rate || 0),
      weight: (a, b) => defStats(a).weight - defStats(b).weight,
      price: (a, b) => (gunPrice(a.id)?.price ?? 1e12) - (gunPrice(b.id)?.price ?? 1e12),
    };
    const sorted = [...rows].sort(by[gs.sort] || by.name);
    const th = (k, label, num) => `<th class="${num ? 'num' : ''}"><button class="gn-th ${gs.sort === k ? 'on' : ''}" data-gsort="${k}">${esc(label)}${gs.sort === k ? ' ▾' : ''}</button></th>`;
    body = `<table class="gn-table">
      <thead><tr><th></th>${th('name', T('Silah'))}<th>${esc(T('Kalibre'))}</th>${th('ergo', T('Ergo'), 1)}${th('recoil', T('Tepme D / Y'), 1)}${th('rate', T('Atış/dk'), 1)}${th('weight', T('Ağırlık'), 1)}${th('price', T('En ucuz'), 1)}</tr></thead>
      <tbody>${
        sorted
          .map((g) => {
            const pr = gunPrice(g.id);
            return `<tr data-gun="${g.id}" tabindex="0">
            <td class="gn-ic">${gridImg(g.id, 'gn-img')}</td>
            <td><b>${esc(g.name)}</b><div class="muted small">${esc(g.cls || '')} · ${esc((g.modes || []).map((m) => T(MODE_LABEL[m] || m)).join(', '))}</div></td>
            <td class="muted">${esc(calName(g.caliber))}</td>
            <td class="num">${defStats(g).ergo}</td>
            <td class="num">${defStats(g).rv} <span class="muted">/ ${defStats(g).rh}</span></td>
            <td class="num">${g.rate || '—'}</td>
            <td class="num">${defStats(g).weight.toFixed(2)}</td>
            <td class="num">${pr ? `${rub(pr.price)}<div class="muted small">${esc(pr.flea ? T('Bit pazarı') : `${pr.trader} LL${pr.level}`)}</div>` : '<span class="muted">—</span>'}</td>
          </tr>`;
          })
          .join('') || `<tr><td colspan="8" class="muted">${esc(T('Eşleşen silah yok.'))}</td></tr>`
      }</tbody></table>`;
  } else {
    // tiles grouped by caliber or class, a group per row
    const key = (g) => (gs.view === 'class' ? g.cls || '—' : calName(g.caliber));
    const groups = new Map();
    for (const g of rows) {
      if (!groups.has(key(g))) groups.set(key(g), []);
      groups.get(key(g)).push(g);
    }
    const order = [...groups.keys()].sort((a, b) => String(a).localeCompare(String(b), LOCALE, { numeric: true }));
    body = order.length
      ? `<div class="gn-groups">${order
          .map(
            (k) => `<div class="gn-group"><div class="gn-glabel" style="--h:${hue(k)}"><b>${esc(k)}</b><span>${groups.get(k).length}</span></div>
            <div class="gn-tiles">${groups
              .get(k)
              .sort((a, b) => (a.short || a.name).localeCompare(b.short || b.name, LOCALE))
              .map(gunTile)
              .join('')}</div></div>`
          )
          .join('')}</div>`
      : `<p class="muted">${esc(T('Eşleşen silah yok.'))}</p>`;
  }
  return `<div class="gn-wrap">
    <div class="gn-bar">
      <div class="tabs seg" role="group" aria-label="${esc(T('Görünüm'))}">${seg('gview', 'caliber', gs.view, T('Kalibre'))}${seg('gview', 'class', gs.view, T('Sınıf'))}${seg('gview', 'table', gs.view, T('Tablo'))}</div>
      <div class="tabs seg" role="group">${seg('gkind', '', gs.kind, T('Hepsi'))}${seg('gkind', 'primary', gs.kind, T('Ana silah'))}${seg('gkind', 'handgun', gs.kind, T('Tabanca'))}</div>
      <div class="tabs seg" role="group" aria-label="${esc(T('Atış modu'))}">${modeBtn('fullauto')}${modeBtn('single')}${modeBtn('burst')}</div>
      <select id="gunCls" aria-label="${esc(T('Sınıf'))}"><option value="">${esc(T('Tüm sınıflar'))}</option>${classes.map((c) => `<option ${c === gs.cls ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <input id="gunSearch" type="search" placeholder="${esc(T('Silah ya da kalibre ara…'))}" value="${esc(gs.q)}" />
      <span class="muted small">${esc(T('{n} silah', { n: rows.length }))}</span>
    </div>
    ${priceOptsHtml()}
    <p class="muted small">${esc(T('Değerler silahın satıldığı hâli (varsayılan dizilim) için: atış hızı (atış/dk), ergonomi, ağırlık ve en ucuz fiyat; köşedeki sayı silahın hazır dizilim sayısı, ★ senin kayıtlı dizilimlerin. Bir silaha tıkla: parçaları tak ya da en iyi dizilimi ürettir.'))}</p>
    ${body}
  </div>`;
}
function priceOptsHtml() {
  const tl = state.progress.traderLevels || {};
  return `<div class="gn-popts small">
    <label class="check"><input type="checkbox" id="gunOnlyLL" ${gs.onlyLL ? 'checked' : ''}/> ${esc(T('Sadece tüccar seviyelerimdeki teklifler'))}</label>
    <label class="check"><input type="checkbox" id="gunFleaOpt" ${gs.flea ? 'checked' : ''}/> ${esc(T('Bit pazarı fiyatları'))}</label>
    ${gs.onlyLL && !Object.keys(tl).length ? `<span class="muted">${esc(T('Tüccar seviyelerini Tüccarlar sayfasında seçebilirsin; seçilmeyenler LL1 sayılır.'))}</span>` : ''}
  </div>`;
}

// ---------- builder ----------
function fx(v, unit, goodUp, digits = 1) {
  if (!v) return '';
  const r = Math.round(v * 10 ** digits) / 10 ** digits;
  const good = goodUp ? r > 0 : r < 0;
  return `<span class="${good ? 'up' : 'down'}">${r > 0 ? '+' : ''}${r}${unit}</span>`;
}
function partLine(id) {
  const m = gunMod(id);
  if (!m) return '';
  return `${fx(m.ergo, ' ' + T('ergo'), true)}${fx(m.rm, '% ' + T('tepme'), false)}${fx(m.acc, '% ' + T('isabet'), true)}${fx(m.vel, '% ' + T('hız'), true)}`;
}
function slotsHtml(gun, tree, slots, path, depth, def) {
  return (slots || [])
    .map((s) => {
      const p = path ? `${path}/${s.id}` : s.id;
      const n = tree?.[s.id];
      const open = gs.open === p;
      const pr = n ? gunPrice(n.id) : null;
      const locked = gunLocks(gun).includes(p);
      const cur = n
        ? `${partImg(n.id, 'gb-ico')}<span class="gb-name"><b>${esc(partName(n.id))}</b><span class="gb-eff">${partLine(n.id)}</span></span>${
            def.has(n.id) && gs.buyGun ? `<span class="muted small">${esc(T('silahla gelir'))}</span>` : pr ? `<span class="muted small">${rub(pr.price)}</span>` : ''
          }`
        : `<span class="muted gb-name">${s.req ? `<span class="bad">${esc(T('zorunlu, boş'))}</span>` : esc(T('boş'))}</span>`;
      return `<li class="gb-slot ${open ? 'open' : ''}" style="--d:${depth}">
        <button class="gb-row" data-gslot="${p}" aria-expanded="${open}"><span class="gb-sn">${esc(slotName(s.n))}</span>${cur}<span class="gb-chev" aria-hidden="true">${open ? '▴' : '▾'}</span></button>
        ${n ? `<button class="gb-lock ${locked ? 'on' : ''}" data-glock="${p}" aria-pressed="${locked}" title="${esc(T('Dizilim üretirken bu parçayı koru'))}">${locked ? '🔒' : '🔓'}</button>` : ''}
        ${n ? `<button class="gb-del" data-gdel="${p}" title="${esc(T('Parçayı çıkar'))}" aria-label="${esc(T('Parçayı çıkar'))}">✕</button>` : ''}
        ${open ? pickerHtml(gun, tree, s, p) : ''}
      </li>${n ? slotsHtml(gun, n.k, gunMod(n.id)?.slots, p, depth + 1, def) : ''}`;
    })
    .join('');
}
// The part list of a slot: category tabs, sortable columns, conflicts greyed out with the reason
const PCOLS = [
  ['ergo', 'Ergo', (m) => m.ergo, -1],
  ['rm', 'Tepme', (m) => m.rm, 1],
  ['acc', 'İsabet', (m) => m.acc, -1],
  ['vel', 'Hız %', (m) => m.vel, -1],
  ['weight', 'Kg', (m) => m.weight, 1],
  ['zoom', 'Zoom', (m) => m.zoom, -1],
  ['cap', 'Kapasite', (m) => m.cap, -1],
];
function pickerHtml(gun, tree, slot, path) {
  const q = fold(gs.pq.trim());
  const cur = nodeAt(tree, path).parent?.[slot.id]?.id;
  const all = slot.ok.filter((id) => gunMod(id)).map((id) => ({ id, m: gunMod(id) }));
  const cats = [...new Set(all.map((o) => o.m.catName).filter(Boolean))];
  const tab = cats.includes(gs.ptab) ? gs.ptab : '';
  const opts = all
    .filter((o) => (!tab || o.m.catName === tab) && (!q || fold(partName(o.id)).includes(q)))
    .map((o) => ({ ...o, pr: gunPrice(o.id), conf: conflictOf(tree, path, o.id) }));
  // columns that say something for this slot
  const cols = PCOLS.filter(([k, , get]) => k === 'ergo' || k === 'rm' || opts.some((o) => get(o.m)));
  const sk = gs.psort.k;
  const get = sk === 'price' ? (o) => o.pr?.price ?? 1e12 : (o) => (PCOLS.find((c) => c[0] === sk)?.[2] || ((m) => m.ergo))(o.m) || 0;
  opts.sort((a, b) => (a.conf ? 1 : 0) - (b.conf ? 1 : 0) || (sk === 'price' ? get(a) - get(b) : (get(a) - get(b)) * (gs.psort.dir || 1)) || partName(a.id).localeCompare(partName(b.id)));
  const th = (k, label, dir) => `<th class="num"><button class="gn-th ${sk === k ? 'on' : ''}" data-gpsort="${k}" data-gpdir="${dir}">${esc(T(label))}${sk === k ? (gs.psort.dir > 0 || k === 'price' ? ' ▴' : ' ▾') : ''}</button></th>`;
  const cell = (k, v) => {
    if (!v) return '<td class="num muted">—</td>';
    if (k === 'weight') return `<td class="num">${v.toFixed(2)}</td>`;
    if (k === 'zoom') return `<td class="num">${v}×</td>`;
    if (k === 'cap') return `<td class="num">${v}</td>`;
    if (k === 'ergo') return `<td class="num">${fx(v, '', true)}</td>`;
    if (k === 'rm') return `<td class="num">${fx(v, '%', false)}</td>`;
    return `<td class="num">${fx(v, '%', true)}</td>`;
  };
  const rows = opts
    .slice(0, 120)
    .map(
      (o) => `<tr class="${o.id === cur ? 'on' : ''} ${o.conf ? 'conf' : ''}">
        <td><button class="gb-put" data-gput="${o.id}" data-gpath="${path}" ${o.conf ? `disabled title="${esc(T('Şununla çakışıyor: {name}', { name: partName(o.conf) }))}"` : ''}>${partImg(o.id, 'gb-ico')}<span class="gb-name"><b>${esc(partName(o.id))}</b><span class="muted small">${esc(o.m.catName || '')}${o.m.slots?.length ? ' · ' + esc(T('{n} slot', { n: o.m.slots.length })) : ''}${o.conf ? ` · <span class="bad">${esc(T('çakışıyor'))}</span>` : ''}</span></span></button></td>
        ${cols.map(([k, , g]) => cell(k, g(o.m))).join('')}
        <td class="num small">${o.pr ? `${rub(o.pr.price)}<div class="muted">${esc(o.pr.flea ? T('bit pazarı') : `${o.pr.trader} LL${o.pr.level}`)}</div>` : `<span class="muted">${esc(T('satılmıyor'))}</span>`}</td>
        <td><button class="gb-ban ${gs.blocked.includes(o.id) ? 'on' : ''}" data-gban="${o.id}" aria-pressed="${gs.blocked.includes(o.id)}" title="${esc(T('Dizilim üretirken bu parçayı kullanma'))}">⛔</button></td>
      </tr>`
    )
    .join('');
  return `<div class="gb-pick">
    <div class="gb-pick-bar">
      ${cats.length > 1 ? `<div class="tabs seg">${[['', T('Tümü')], ...cats.map((c) => [c, c])].map(([k, l]) => `<button data-gptab="${esc(k)}" class="${tab === k ? 'active' : ''}">${esc(l)}</button>`).join('')}</div>` : ''}
      <input id="gunPartSearch" type="search" placeholder="${esc(T('Parça ara…'))}" value="${esc(gs.pq)}" />
    </div>
    <div class="gb-opts"><table class="gb-ptable"><thead><tr><th>${esc(T('Parça'))}</th>${cols.map(([k, l, , d]) => th(k, l, d)).join('')}${th('price', 'Fiyat', 1)}<th></th></tr></thead>
    <tbody>${rows || `<tr><td class="muted small">${esc(T('Bu slota uyan parça yok.'))}</td></tr>`}</tbody></table></div>
  </div>`;
}
// Every part of the build with what it does and costs. Parts the gun is sold with come with it when you buy the gun.
function itemsHtml(gun, tree, def) {
  const parts = buildParts(tree);
  const gp = gunPrice(gun.id);
  let buy = gs.buyGun && gp ? gp.price : 0;
  let sell = sellOf(gun.id);
  let none = 0;
  const groups = new Map();
  const rows = parts.map((id) => {
    const m = gunMod(id) || {};
    const incl = gs.buyGun && def.has(id);
    const pr = incl ? null : gunPrice(id);
    if (pr) buy += pr.price;
    else if (!incl) none++;
    sell += sellOf(id);
    const where = incl ? T('silahla gelir') : !pr ? T('satılmıyor') : pr.flea ? T('Bit pazarı') : `${pr.trader} LL${pr.level}`;
    if (!incl && pr) {
      const g = pr.flea ? T('Bit pazarı') : pr.trader;
      groups.set(g, (groups.get(g) || 0) + 1);
    }
    return `<tr><td>${partImg(id, 'kt-ico')}</td><td><button class="kt-copy" data-gcopy="${esc(partName(id))}" title="${esc(T('Adı kopyala (bit pazarı aramasına Ctrl+V)'))}"><b>${esc(partName(id))}</b></button></td>
      <td class="num">${fx(m.ergo, '', true)}</td><td class="num">${fx(m.rm, '%', false)}</td><td class="num small muted">${esc(where)}</td><td class="num">${incl ? '<span class="muted">—</span>' : pr ? rub(pr.price) : '—'}</td></tr>`;
  });
  return `<div class="gb-items">
    <div class="gb-items-head"><b>${esc(T('Parçalar ve fiyat'))}</b>
      <label class="check small"><input type="checkbox" id="gunBuyGun" ${gs.buyGun ? 'checked' : ''}/> ${esc(T('Silahı varsayılan parçalarıyla satın al'))}</label></div>
    <div class="gb-totals">
      <div><span class="muted small">${esc(T('Satın alma'))}</span><b>${idb.data ? rub(buy) : '…'}</b></div>
      <div><span class="muted small">${esc(T('Tüccara satış'))}</span><b>${idb.data ? rub(sell) : '…'}</b></div>
    </div>
    ${none ? `<p class="small bad">${esc(T('{n} parça şu ayarlarla satın alınamıyor; fiyata dahil değil.', { n: none }))}</p>` : ''}
    <p class="muted small">${esc([...groups].map(([g, n]) => `${g}: ${n}`).join(' · '))}</p>
    <table class="gb-itable"><thead><tr><th></th><th>${esc(T('Parça'))}</th><th class="num">${esc(T('Ergo'))}</th><th class="num">${esc(T('Tepme'))}</th><th class="num">${esc(T('Nereden'))}</th><th class="num">${esc(T('Fiyat'))}</th></tr></thead>
      <tbody>${gs.buyGun && gp ? `<tr class="gb-gunrow"><td>${partImg(gun.id, 'kt-ico')}</td><td><b>${esc(gun.name)}</b></td><td></td><td></td><td class="num small muted">${esc(gp.flea ? T('Bit pazarı') : `${gp.trader} LL${gp.level}`)}</td><td class="num">${rub(gp.price)}</td></tr>` : ''}${rows.join('')}</tbody></table>
    <p class="muted small">${esc(T('Satın almayı oyunda sen yaparsın. Fiyatlar tarkov.dev ortalamaları. Bir parçanın adına tıkla, kopyalanır.'))}</p>
  </div>`;
}
// A small line of ergonomics and recoil over the last changes (undo/redo moves along it)
function histHtml(gun) {
  const h = gs.undo[gun.id]?.hist || [];
  if (h.length < 2) return '';
  const W = 220;
  const H = 46;
  const x = (i) => (i / (h.length - 1)) * (W - 8) + 4;
  const rs = h.map((p) => p.r);
  const rmin = Math.min(...rs);
  const rmax = Math.max(...rs);
  const y = (v, lo, hi) => H - 4 - ((v - lo) / Math.max(1, hi - lo)) * (H - 8);
  const line = (get, lo, hi) => h.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(get(p), lo, hi).toFixed(1)}`).join('');
  return `<svg class="gb-hist" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(T('Değişiklik geçmişi: ergonomi ve tepme'))}"><path d="${line((p) => p.e, 0, 100)}" class="he"/><path d="${line((p) => p.r, rmin, rmax)}" class="hr"/></svg>`;
}
function statBar(label, v, ref, max, goodUp, unit = '', hint = '') {
  const pct = Math.max(2, Math.min(100, (Math.abs(v) / (max || 1)) * 100));
  const rpct = ref != null ? Math.max(0, Math.min(100, (Math.abs(ref) / (max || 1)) * 100)) : null;
  const d = ref != null ? Math.round((v - ref) * 10) / 10 : 0;
  return `<div class="gb-bar"><span class="gb-bl">${esc(label)}</span>
    <span class="gb-bt"><span class="gb-bf ${goodUp ? 'g' : 'b'}" style="width:${pct}%"></span>${rpct != null ? `<span class="gb-bref" style="left:${rpct}%"></span>` : ''}</span>
    <b>${v}${unit}</b>${d ? `<small class="${(goodUp ? d > 0 : d < 0) ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d}</small>` : '<small></small>'}${hint ? `<span class="muted small">${hint}</span>` : ''}</div>`;
}
// ---------- the build laid out around the gun: each slot a box with its part, what it does, where it goes ----------
const LAY_REGION = [
  ['top', /^(scope|mount|sight_rear|tactical|charge|flashlight|nvg|equipment)/],
  ['left', /^(muzzle|barrel|gas_block|handguard|foregrip|launcher|bipod|sight_front)/],
  ['right', /^(stock|pistol_grip|pistolgrip|reciever|receiver|catch|hammer|trigger)/],
  ['bot', /^magazine/],
];
// worth a box even when empty: what changes how the gun handles
const LAY_WANT = /^(scope|muzzle|stock|magazine|pistol_grip|pistolgrip|handguard|foregrip|tactical|barrel)/;
const layKey = (n) => String(n || '').replace(/^mod_/, '');
function layRegion(n) {
  const k = layKey(n);
  return LAY_REGION.find(([, re]) => re.test(k))?.[0] || 'right';
}
function layBox(s, path, n, click) {
  const m = n ? gunMod(n.id) : null;
  const badge = (v, unit, goodUp, cls) => (v ? `<span class="gl-b ${cls} ${(goodUp ? v > 0 : v < 0) ? 'g' : 'r'}">${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}${unit}</span>` : '');
  const inner = n
    ? `<span class="gl-sn">${esc(slotName(s.n))}</span>${partImg(n.id, 'gl-ico')}<span class="gl-nm">${esc(partShort(n.id))}</span><span class="gl-bs">${badge(m?.ergo, '', true, 'e')}${badge(m?.rm, '%', false, 'rc')}</span>`
    : `<span class="gl-sn">${esc(slotName(s.n))}</span><span class="gl-empty">${esc(T(s.req ? 'zorunlu, boş' : 'boş'))}</span>`;
  const cls = `gl-box ${n ? '' : 'none'} ${!n && s.req ? 'req' : ''} ${click && gs.open === path ? 'open' : ''}`;
  const title = n ? `${slotName(s.n)}: ${partName(n.id)}` : slotName(s.n);
  return click ? `<button class="${cls}" data-gslot="${path}" title="${esc(title)}">${inner}</button>` : `<div class="${cls}" title="${esc(title)}">${inner}</div>`;
}
// opt: { click } — boxes open the slot's part list in the build tab; in the generator's preview they only show
function gunLayoutHtml(gun, tree, ammoId, opt = {}) {
  const reg = { top: [], left: [], right: [], bot: [] };
  const seen = new Set(); // slot names that already have a box: one empty box per kind, none next to a filled one
  const walk = (slots, t, path, parentKey) => {
    for (const s of slots || []) {
      const p = path ? `${path}/${s.id}` : s.id;
      const n = t?.[s.id];
      const k = layKey(s.n);
      // a part on a mount sits with the slot the mount fills
      const r = /^mount/.test(k) && parentKey ? layRegion(parentKey) : layRegion(s.n);
      if (n) {
        seen.add(slotName(s.n));
        reg[r].push(layBox(s, p, n, opt.click));
        walk(gunMod(n.id)?.slots, n.k, p, /^mount/.test(k) && parentKey ? parentKey : s.n);
      } else if (s.req || (LAY_WANT.test(k) && !seen.has(slotName(s.n)))) {
        seen.add(slotName(s.n));
        reg[r].push(layBox(s, p, null, opt.click));
      }
    }
  };
  walk(gun.slots, tree, '', '');
  const a = gs.data.ammo[ammoId];
  if (a) reg.bot.push(`<div class="gl-box ammo" title="${esc(a.name || '')}"><span class="gl-sn">${esc(T('Mermi'))}</span>${partImg(ammoId, 'gl-ico')}<span class="gl-nm">${esc(a.short || a.name)}</span><span class="gl-bs"><span class="gl-b">${esc(T('hasar {n}', { n: a.dmg }))}</span><span class="gl-b">${esc(T('del. {n}', { n: a.pen }))}</span></span></div>`);
  const st = buildStats(gun, tree, ammoId);
  return `<div class="gl" role="group" aria-label="${esc(T('Dizilimin yerleşimi'))}">
    <div class="gl-r top">${reg.top.join('')}</div>
    <div class="gl-r left">${reg.left.join('')}</div>
    <div class="gl-gun">${gun.img ? `<img src="${esc(gun.img)}" alt="${esc(gun.name)}"/>` : gridImg(gun.id, 'gl-gunimg')}
      <span class="gl-sum"><span class="gl-b">${esc(T('Ergo {n}', { n: st.ergo }))}</span><span class="gl-b">${esc(T('Tepme {r} / {h}', { r: st.rv, h: st.rh }))}</span><span class="gl-b">${Math.round(st.weight * 100) / 100} kg</span></span></div>
    <div class="gl-r right">${reg.right.join('')}</div>
    <div class="gl-r bot">${reg.bot.join('')}</div>
  </div>`;
}
function builderHtml(gun) {
  const tree = getBuild(gun);
  const ammo = gunAmmo(gun);
  const st = buildStats(gun, tree, ammo);
  const saved = gs.saved[gun.id] || [];
  const refTree = gs.cmp !== '' && saved[+gs.cmp] ? saved[+gs.cmp].tree : presetBuild(gun);
  const ref = buildStats(gun, refTree, ammo);
  const bare = buildStats(gun, {}, ammo);
  const def = new Set(gun.preset || []);
  const missing = missingReq(gun, tree);
  const u = gs.undo[gun.id];
  const a = gs.data.ammo[ammo];
  const head = `<div class="gb-head">
      <button data-gback="1">← ${esc(T(gs.tab === 'gear' ? 'Ekipman' : 'Silahlar'))}</button>
      ${gun.img ? `<img class="gb-gunimg" src="${esc(gun.img)}" alt=""/>` : gridImg(gun.id, 'gb-gunimg')}
      <div><h2>${esc(gun.name)}</h2><div class="muted small">${esc(gun.cls || '')} · ${esc(calName(gun.caliber))}${gun.rate ? ` · ${esc(T('{n} atış/dk', { n: gun.rate }))}` : ''} · ${esc((gun.modes || []).map((m) => T(MODE_LABEL[m] || m)).join(', '))}</div></div>
      <span class="gb-sp"></span>
      <button data-gundo="-1" ${u?.back.length ? '' : 'disabled'} title="${esc(T('Geri al'))}" aria-label="${esc(T('Geri al'))}">↶</button>
      <button data-gundo="1" ${u?.fwd.length ? '' : 'disabled'} title="${esc(T('Yinele'))}" aria-label="${esc(T('Yinele'))}">↷</button>
    </div>
    <div class="gn-tabbar"><div class="tabs seg gn-tabs" role="tablist">${[
      ['build', 'Hazır dizilimler'],
      ['forge', 'Dizilim üretici'],
    ]
      .map(([k, l]) => `<button role="tab" aria-selected="${gs.btab === k}" data-gbtab="${k}" class="${gs.btab === k ? 'active' : ''}">${esc(T(l))}</button>`)
      .join('')}</div></div>`;
  if (gs.btab === 'forge') return `<div class="gb-wrap">${head}${forgeHtml(gun)}</div>`;
  return `<div class="gb-wrap">${head}
    <div class="gb-tools">
      <label class="small">${esc(T('Hazır dizilim'))} <select id="gunVariant"><option value="">—</option>${(gun.variants || []).map((v, i) => `<option value="${i}">${esc(v.name || '?')}${v.default ? ' · ' + esc(T('varsayılan')) : ''}</option>`).join('')}</select></label>
      <label class="small">${esc(T('Kayıtlı'))} <select id="gunSavedSel"><option value="">—</option>${saved.map((s, i) => `<option value="${i}">${esc(s.name)}</option>`).join('')}</select></label>
      <button data-gsaveopen="1">${esc(T('Kaydet…'))}</button>
      ${saved.length ? `<button data-gsaveddel="1" title="${esc(T('Seçili kaydı sil'))}">${esc(T('Kaydı sil'))}</button>` : ''}
      <button data-gcode="1">${esc(T('Paylaş / içe aktar'))}</button>
      <label class="small">${esc(T('Karşılaştır'))} <select id="gunCmp"><option value="">${esc(T('Varsayılan dizilim'))}</option>${saved.map((s, i) => `<option value="${i}" ${String(i) === gs.cmp ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <span class="gb-sp"></span>
      <button data-gclear="1" class="danger">${esc(T('Hepsini çıkar'))}</button>
    </div>
    ${gs.saveOpen ? `<div class="gb-inline"><input id="gunSaveName" maxlength="40" placeholder="${esc(T('Dizilim adı'))}" value="${esc(T('Dizilim {n}', { n: saved.length + 1 }))}"/><button class="primary" data-gsave="1">${esc(T('Kaydet'))}</button><button data-gsaveopen="1">${esc(T('Vazgeç'))}</button></div>` : ''}
    ${
      gs.codeOpen
        ? `<div class="gb-inline"><input id="gunCode" value="${esc(buildCode(gun, tree))}" aria-label="${esc(T('Dizilim kodu'))}"/><button data-gcodecopy="1">${esc(T('Kodu kopyala'))}</button><button class="primary" data-gcodeload="1">${esc(T('Koddan yükle'))}</button><span class="muted small">${esc(T('Kodu bir arkadaşına gönder; o da buraya yapıştırıp yükler.'))}</span></div>`
        : ''
    }
    ${missing.length ? `<div class="wz-verdict warn">${esc(T('Silah bu hâliyle ateş etmez, zorunlu parça eksik: {list}', { list: missing.join(', ') }))}</div>` : ''}
    ${gunLayoutHtml(gun, tree, ammo, { click: true })}
    <div class="gb-top">
      <div class="gb-statpanel" role="status">
        ${statBar(T('Ergonomi'), st.ergo, ref.ergo, 100, true)}
        ${statBar(T('Dikey tepme'), st.rv, ref.rv, bare.rv || 1, false, '', st.rva != null ? esc(T('mermiyle {n}', { n: st.rva })) : '')}
        ${statBar(T('Yatay tepme'), st.rh, ref.rh, bare.rh || 1, false)}
        ${statBar(T('İsabet'), st.acc, ref.acc, 30, true, '%')}
        ${st.speed ? statBar(T('Namlu çıkış hızı'), st.speed, ref.speed, (a?.speed || 1) * 1.3, true, ' m/s') : ''}
        ${statBar(T('Ağırlık'), Math.round(st.weight * 100) / 100, Math.round(ref.weight * 100) / 100, Math.max(st.weight, ref.weight) * 1.2, false, ' kg')}
        <div class="gb-ammo small"><label>${esc(T('Mermi'))} <select id="gunAmmoSel">${gun.ammo
          .filter((id) => gs.data.ammo[id])
          .map((id) => {
            const x = gs.data.ammo[id];
            return `<option value="${id}" ${id === ammo ? 'selected' : ''}>${esc(x.short || x.name)} · ${x.dmg}/${x.pen} · ${x.speed} m/s</option>`;
          })
          .join('')}</select></label></div>
        <p class="muted small">${esc(T('Çizgi: karşılaştırılan dizilim. İsabet ve hız parçaların yüzdelerinin toplamı; tepme mermisiz (mermiyle olanı yanında).'))}</p>
      </div>
      <div class="gb-histbox"><span class="muted small">${esc(T('Değişiklikler'))}</span>${histHtml(gun) || `<span class="muted small">${esc(T('Parça değiştirdikçe ergonomi (yeşil) ve tepme (mavi) burada çizilir.'))}</span>`}</div>
    </div>
    <div class="gb-cols">
      <ul class="gb-tree">${slotsHtml(gun, tree, gun.slots, '', 0, def)}</ul>
      ${itemsHtml(gun, tree, def)}
    </div>
  </div>`;
}

function renderGuns() {
  const root = $('page-guns');
  if (!root) return;
  if (!gs.data) {
    root.innerHTML = gs.error
      ? `<p class="bad pad">${esc(T('Silah verisi alınamadı: {err}', { err: gs.error }))} <button data-gretry="1">${esc(T('Tekrar dene'))}</button></p>`
      : `<div class="gn-wrap"><div class="skeleton-list">${'<div class="sk"></div>'.repeat(6)}</div></div>`;
    if (!gs.error) loadGuns();
    return;
  }
  if (!idb.data && !idb.loading && !idb.error) loadItemDb(false).then(() => page.current === 'guns' && renderGuns());
  const gun = gs.gun && gs.byId.get(gs.gun);
  // keep the cursor in a search box over a redraw
  const act = document.activeElement;
  const typing = act && /^(gunSearch|gunPartSearch|forgeSearch|loSearch)$/.test(act.id) ? [act.id, act.selectionStart] : null;
  const scroll = root.scrollTop;
  const tabs = `<div class="gn-tabbar"><div class="tabs seg gn-tabs" role="tablist">${[
    ['guns', 'Silahlar'],
    ['gear', 'Ekipman'],
  ]
    .map(([k, l]) => `<button role="tab" aria-selected="${gs.tab === k}" data-gtab="${k}" class="${gs.tab === k ? 'active' : ''}">${esc(T(l))}</button>`)
    .join('')}</div></div>`;
  root.innerHTML = gun ? builderHtml(gun) : tabs + (gs.tab === 'gear' ? loadoutHtml() : gunListHtml());
  root.scrollTop = scroll;
  if (typing && $(typing[0])) {
    $(typing[0]).focus();
    $(typing[0]).setSelectionRange(typing[1], typing[1]);
  }
}

function initGunsPage() {
  const root = $('page-guns');
  if (!root) return;
  root.addEventListener('input', (e) => {
    const id = e.target.id;
    if (id === 'gunSearch') gs.q = e.target.value;
    else if (id === 'gunPartSearch') gs.pq = e.target.value;
    else if (forgeInput(e)) return;
    else if (loInput(e)) {
      // loadout.js
    }
    else return;
    renderGuns();
  });
  root.addEventListener('change', (e) => {
    const id = e.target.id;
    const gun = gs.gun && gs.byId.get(gs.gun);
    if (id === 'gunCls') {
      gs.cls = e.target.value;
      localStorage.setItem('gunCls', gs.cls);
    } else if (id === 'gunOnlyLL') {
      gs.onlyLL = e.target.checked;
      localStorage.setItem('gunOnlyLL', gs.onlyLL ? '1' : '0');
    } else if (id === 'gunFleaOpt') {
      gs.flea = e.target.checked;
      localStorage.setItem('gunFlea', gs.flea ? '1' : '0');
    } else if (id === 'gunBuyGun') {
      gs.buyGun = e.target.checked;
      localStorage.setItem('gunBuyGun', gs.buyGun ? '1' : '0');
    } else if (gun && id === 'gunAmmoSel') {
      gs.ammo[gun.id] = e.target.value;
      gunSave();
    } else if (gun && id === 'gunVariant' && e.target.value !== '') {
      const v = gun.variants[+e.target.value];
      if (v) setBuild(gun, partsBuild(gun, v.parts));
    } else if (gun && id === 'gunSavedSel' && e.target.value !== '') {
      const s = (gs.saved[gun.id] || [])[+e.target.value];
      if (s) {
        setBuild(gun, cloneTree(s.tree));
        gs.savedSel = +e.target.value;
      }
    } else if (gun && id === 'gunCmp') {
      gs.cmp = e.target.value;
    } else if (!gun && loChange(e)) {
      // loadout.js
    } else if (forgeChange(e, gun)) {
      // gunforge.js
    } else return;
    renderGuns();
  });
  // the generator's "All builds" table stays open over a redraw ('toggle' doesn't bubble, so listen while capturing)
  root.addEventListener(
    'toggle',
    (e) => {
      if (e.target.classList?.contains('fg-all')) fst.allOpen = e.target.open;
    },
    true,
  );
  // the generator's chart: the values of the dot under the mouse, in the line under the chart
  root.addEventListener('mouseover', (e) => {
    const pt = e.target.closest?.('.fg-pt');
    const out = pt && root.querySelector('.fg-hover');
    if (out) out.textContent = pt.dataset.tip;
  });
  root.addEventListener('keydown', (e) => {
    const tr = e.target.closest?.('tr[data-gun]');
    if (tr && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      tr.click();
    }
    if (e.key === 'Enter' && e.target.id === 'gunSaveName') root.querySelector('[data-gsave]')?.click();
  });
  root.addEventListener('click', (e) => {
    const t = e.target.closest('button, tr[data-gun]');
    if (!t || t.disabled) return;
    const ds = t.dataset;
    const gun = gs.gun && gs.byId.get(gs.gun);
    if (gun && forgeClick(ds, gun)) return; // gunforge.js
    if (!gun && loClick(ds)) return; // loadout.js
    if (ds.gretry) gs.error = null;
    else if (ds.gtab) {
      gs.tab = ds.gtab;
      localStorage.setItem('gunTab', gs.tab);
    }
    else if (ds.gun) {
      gs.gun = ds.gun;
      gs.open = null;
      gs.pq = '';
      gs.cmp = '';
      gs.codeOpen = gs.saveOpen = false;
      renderGuns();
      root.scrollTop = 0;
      return;
    } else if (ds.gview) {
      gs.view = ds.gview;
      localStorage.setItem('gunView', gs.view);
    } else if (ds.gkind != null && 'gkind' in ds) {
      gs.kind = ds.gkind;
      localStorage.setItem('gunKind', gs.kind);
    } else if (ds.gmode) {
      gs.modes = gs.modes.includes(ds.gmode) ? gs.modes.filter((m) => m !== ds.gmode) : [...gs.modes, ds.gmode];
      localStorage.setItem('gunModes', JSON.stringify(gs.modes));
    } else if (ds.gsort) {
      gs.sort = ds.gsort;
      localStorage.setItem('gunSort', gs.sort);
    } else if (ds.gback) {
      gs.gun = null;
    } else if (ds.gpsort) {
      gs.psort = gs.psort.k === ds.gpsort && ds.gpsort !== 'price' ? { k: ds.gpsort, dir: -gs.psort.dir } : { k: ds.gpsort, dir: +ds.gpdir || -1 };
      localStorage.setItem('gunPartSort2', JSON.stringify(gs.psort));
    } else if ('gptab' in ds) {
      gs.ptab = ds.gptab;
    } else if (ds.gcopy) {
      return navigator.clipboard.writeText(ds.gcopy).then(() => toast(T('Kopyalandı: {name}', { name: ds.gcopy }), { type: 'ok', ms: 1800 }));
    } else if (gun && ds.gslot) {
      gs.open = gs.open === ds.gslot ? null : ds.gslot;
      gs.pq = '';
      gs.ptab = '';
      // a box on the layout opens the slot's part list down in the slot list: bring it into view
      if (t.classList.contains('gl-box') && gs.open) {
        renderGuns();
        root.querySelector('.gb-slot.open')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        return;
      }
    } else if (gun && ds.gdel) {
      const tree = cloneTree(getBuild(gun));
      const { parent, sid } = nodeAt(tree, ds.gdel);
      if (parent) delete parent[sid];
      gs.locks[gun.id] = gunLocks(gun).filter((l) => l !== ds.gdel && !l.startsWith(ds.gdel + '/'));
      if (gs.open && (gs.open === ds.gdel || gs.open.startsWith(ds.gdel + '/'))) gs.open = null;
      setBuild(gun, tree);
    } else if (gun && ds.gput) {
      const tree = cloneTree(getBuild(gun));
      const { parent, sid } = nodeAt(tree, ds.gpath);
      if (!parent || !slotAt(gun, tree, ds.gpath)) return;
      // a new part keeps whatever of the old part's parts still fits on it
      const old = parent[sid];
      const keep = {};
      for (const s of gunMod(ds.gput)?.slots || []) if (old?.k?.[s.id] && s.ok.includes(old.k[s.id].id)) keep[s.id] = old.k[s.id];
      parent[sid] = { id: ds.gput, k: keep };
      gs.open = null;
      setBuild(gun, tree);
    } else if (gun && ds.glock) {
      const l = gunLocks(gun);
      gs.locks[gun.id] = l.includes(ds.glock) ? l.filter((x) => x !== ds.glock) : [...l, ds.glock];
      gunSave();
    } else if (ds.gban) {
      gs.blocked = gs.blocked.includes(ds.gban) ? gs.blocked.filter((x) => x !== ds.gban) : [...gs.blocked, ds.gban];
      gunSave();
    } else if (gun && ds.gundo) {
      undoBuild(gun, +ds.gundo);
    } else if (gun && ds.gbtab) {
      gs.btab = ds.gbtab;
      localStorage.setItem('gunBTab', gs.btab);
    } else if (gun && ds.gclear) {
      setBuild(gun, {});
      gs.open = null;
    } else if (gun && ds.gsaveopen) {
      gs.saveOpen = !gs.saveOpen;
      gs.codeOpen = false;
    } else if (gun && ds.gsave) {
      const name = ($('gunSaveName')?.value || '').trim() || T('Dizilim {n}', { n: (gs.saved[gun.id] || []).length + 1 });
      (gs.saved[gun.id] ||= []).push({ name, tree: cloneTree(getBuild(gun)), at: Date.now() });
      gs.saveOpen = false;
      gunSave();
      toast(T('Kaydedildi: {name}', { name }), { type: 'ok', ms: 1800 });
    } else if (gun && ds.gsaveddel) {
      const list = gs.saved[gun.id] || [];
      const i = $('gunSavedSel')?.value;
      if (i === '' || i == null) return toast(T('Önce silinecek kaydı seç.'), { ms: 2500 });
      const [gone] = list.splice(+i, 1);
      gs.cmp = '';
      gunSave();
      toast(T('Silindi: {name}', { name: gone?.name || '' }), { ms: 2000 });
    } else if (gun && ds.gcode) {
      gs.codeOpen = !gs.codeOpen;
      gs.saveOpen = false;
    } else if (gun && ds.gcodecopy) {
      return navigator.clipboard.writeText($('gunCode').value).then(() => toast(T('Dizilim kodu kopyalandı'), { type: 'ok', ms: 1800 }));
    } else if (ds.gcodeload) {
      try {
        const r = readCode($('gunCode')?.value);
        gs.gun = r.gun.id;
        setBuild(r.gun, r.tree);
        gs.codeOpen = false;
        toast(T('Dizilim yüklendi'), { type: 'ok', ms: 1800 });
      } catch (err) {
        return toast(err.message, { type: 'bad' });
      }
    } else return;
    renderGuns();
  });
}
initGunsPage();
