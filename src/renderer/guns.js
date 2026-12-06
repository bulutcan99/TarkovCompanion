'use strict';
/* global tq, state, $, esc, toast, page, idb, itemOf, loadItemDb, kitBuy, rub, fold, T, LOCALE, fmtNum, fleaOpen */
// Guns page: every weapon with its stats, and a builder that puts mods in the gun's slots and shows what the build
// does to ergonomics, recoil, weight and price. Data: tarkov.dev's item list (data:guns), prices from the item database.
// Buying is always done by the player in the game: the app only says where a part is cheapest.

const gs = {
  data: null,
  loading: null,
  error: null,
  q: '',
  cls: localStorage.getItem('gunCls') || '',
  sort: localStorage.getItem('gunSort') || 'name',
  gun: null, // the gun being built
  open: null, // the slot path whose part list is open ("slotId/slotId")
  pq: '', // search in the part list
  psort: localStorage.getItem('gunPartSort') || 'ergo',
  builds: JSON.parse(localStorage.getItem('gunBuilds') || '{}'), // gun id -> { slot id: { id, k: {...} } }
  locks: JSON.parse(localStorage.getItem('gunLocks') || '{}'), // gun id -> [slot paths the meta search keeps]
  blocked: JSON.parse(localStorage.getItem('gunBlocked') || '[]'), // parts the meta search never uses
  meta: { open: false, busy: false, gun: null, picks: null, budget: +localStorage.getItem('gunBudget') || 0, flea: localStorage.getItem('gunFlea') !== '0' },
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

// Slot names from the game's ids ("mod_pistol_grip_akms" -> "Pistol grip")
const SLOT_NAMES = {
  muzzle: 'Namlu ağzı',
  barrel: 'Namlu',
  handguard: 'El kundağı',
  stock: 'Dipçik',
  pistol_grip: 'Kabza',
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

const gunMod = (id) => gs.data?.mods[id];
const partName = (id) => itemOf(id)?.name || gunMod(id)?.name || gs.byId?.get(id)?.name || id;
const partImg = (id, cls) => {
  const icon = itemOf(id)?.icon || gunMod(id)?.icon || gs.byId?.get(id)?.icon;
  return icon ? `<img class="${cls}" src="${esc(icon)}" alt="" loading="lazy"/>` : `<span class="noimg ${cls}"></span>`;
};
const priceOf = (id) => (idb.data ? kitBuy(id) : null);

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
function buildStats(gun, tree) {
  let ergo = gun.ergo || 0;
  let rm = 0;
  let weight = gun.weight || 0;
  for (const id of buildParts(tree)) {
    const m = gunMod(id);
    if (!m) continue;
    ergo += m.ergo || 0;
    rm += m.rm || 0;
    weight += m.weight || 0;
  }
  const k = 1 + rm / 100;
  return { ergo: Math.max(0, Math.min(100, Math.round(ergo))), rv: Math.round((gun.rv || 0) * k), rh: Math.round((gun.rh || 0) * k), weight, rm };
}
// The gun as it's sold: the default preset's parts put into the first slot each fits
function presetBuild(gun) {
  const left = [...(gun.preset || [])];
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
function getBuild(gun) {
  if (!gs.builds[gun.id]) gs.builds[gun.id] = presetBuild(gun);
  return gs.builds[gun.id];
}
function saveBuilds() {
  localStorage.setItem('gunBuilds', JSON.stringify(gs.builds));
  localStorage.setItem('gunLocks', JSON.stringify(gs.locks));
  localStorage.setItem('gunBlocked', JSON.stringify(gs.blocked));
}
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

// ---------- meta builds ----------
// Bottom up over the slot tree: every slot keeps a short list of the best ways to fill it (ergonomics up, recoil
// down, price down; a way worse on all three than another is dropped), and a gun or part combines its slots' lists.
// Parts that conflict are never combined. Locked slots keep their part, the magazine stays as it is, blocked parts
// and parts that can't be bought are left out, and nothing over the budget is kept.
const META_K = 10; // ways kept per measure (recoil, ergonomics, price, balance) at each step
const EMPTY = { e: 0, r: 0, c: 0, ids: [], has: [], bad: [], t: {} };

function gunLocks(gun) {
  return gs.locks[gun.id] || [];
}
function metaPrice(id, flea) {
  const it = itemOf(id);
  if (!it) return null;
  let p = it.buy?.price ?? null;
  const lvl = state.progress.level;
  if (flea && fleaOpen() && it.flea && !(lvl && it.fleaMinLevel && lvl < it.fleaMinLevel)) p = p == null ? it.flea : Math.min(p, it.flea);
  return p;
}
function metaPrune(list, budget) {
  const ok = list.filter((o) => o.c <= budget);
  ok.sort((a, b) => a.c - b.c || b.e - a.e || a.r - b.r);
  // drop a way that another, no dearer one beats or equals on ergonomics and recoil
  const front = [];
  for (const o of ok) if (!front.some((f) => f.e >= o.e && f.r <= o.r)) front.push(o);
  if (front.length <= META_K * 3) return front;
  const pick = new Set();
  const top = (cmp) => [...front].sort(cmp).slice(0, META_K).forEach((o) => pick.add(o));
  top((a, b) => a.r - b.r || b.e - a.e);
  top((a, b) => b.e - a.e || a.r - b.r);
  top((a, b) => b.e - b.r - (a.e - a.r));
  // and a spread over price, so cheaper builds survive too
  const step = front.length / META_K;
  for (let i = 0; i < META_K; i++) pick.add(front[Math.floor(i * step)]);
  return [...pick];
}
const clash = (a, b) => a.bad.some((x) => b.has.includes(x)) || b.bad.some((x) => a.has.includes(x));
function metaJoin(a, b, sid) {
  return { e: a.e + b.e, r: a.r + b.r, c: a.c + b.c, ids: a.ids.concat(b.ids), has: a.has.concat(b.has), bad: a.bad.concat(b.bad), t: sid ? { ...a.t, [sid]: b.node } : a.t };
}
function metaSearch(gun, tree, opt) {
  const budget = opt.budget > 0 ? opt.budget : Infinity;
  const locks = new Set(gunLocks(gun));
  const blocked = new Set(gs.blocked);
  const memo = new Map();
  const lockedUnder = (path) => [...locks].some((l) => !path || l.startsWith(path + '/'));
  const currentAt = (path) => {
    let t = tree;
    let n = null;
    for (const s of path.split('/')) {
      n = t?.[s];
      t = n?.k;
    }
    return n?.id || null;
  };
  let steps = 0;
  // the ways to fill a list of slots (of the gun or of a part at `path`)
  const fillSlots = (slots, path) => {
    let acc = [EMPTY];
    for (const s of slots || []) {
      const p = path ? `${path}/${s.id}` : s.id;
      const opts = slotWays(s, p);
      const next = [];
      for (const a of acc)
        for (const b of opts) {
          steps++;
          if (b.node && clash(a, b)) continue;
          next.push(b.node ? metaJoin(a, b, s.id) : a);
        }
      acc = metaPrune(next, budget);
      if (!acc.length) return [];
    }
    return acc;
  };
  const partWays = (id, path) => {
    const key = lockedUnder(path) ? null : id;
    if (key && memo.has(key)) return memo.get(key);
    const m = gunMod(id);
    const kids = fillSlots(m.slots, path);
    const own = { has: [id], bad: [...(m.conf || []), ...(m.cslots || [])] };
    const out = kids
      .filter((k) => !clash(own, k))
      .map((k) => ({ e: k.e + (m.ergo || 0), r: k.r + (m.rm || 0), c: k.c, ids: [id, ...k.ids], has: [id, ...k.has], bad: own.bad.concat(k.bad), t: k.t }));
    if (key) memo.set(key, out);
    return out;
  };
  const slotWays = (s, path) => {
    const cur = currentAt(path);
    // a locked slot keeps its part, and so does every slot on the way down to one (or the lock would lose its place)
    const fixed = (locks.has(path) || lockedUnder(path) || /^mod_magazine/.test(s.n || '')) && !!cur;
    const ids = fixed ? (cur ? [cur] : []) : s.ok.filter((id) => gunMod(id) && !blocked.has(id));
    const out = !fixed && !s.req ? [{ ...EMPTY }] : [];
    for (const id of ids) {
      const price = metaPrice(id, opt.flea);
      if (price == null && !fixed) continue; // can't be bought
      for (const w of partWays(id, path)) {
        const c = w.c + (price || 0);
        if (c > budget) continue;
        out.push({ e: w.e, r: w.r, c, ids: w.ids, has: [...w.has, s.id], bad: w.bad, node: { id, k: w.t } });
      }
    }
    return metaPrune(out, budget);
  };
  const t0 = performance.now();
  const ways = fillSlots(gun.slots, '');
  return { ways, ms: Math.round(performance.now() - t0), steps };
}
// A few named picks from the search: the best balance, the least recoil, the most ergonomics, and the cheapest build
// that beats the gun's default build on both. Ergonomics stops at 100 in the game, so more than that counts for nothing.
function metaPicks(gun, ways) {
  if (!ways.length) return [];
  const erg = (o) => Math.min(100, (gun.ergo || 0) + o.e);
  const bal = (o) => erg(o) - o.r; // 1 ergonomics point is worth 1 % less recoil
  const best = (cmp, list = ways) => [...list].sort(cmp)[0];
  const picks = [
    [T('Dengeli'), best((a, b) => bal(b) - bal(a) || a.c - b.c)],
    [T('En az tepme'), best((a, b) => a.r - b.r || erg(b) - erg(a) || a.c - b.c)],
    [T('En yüksek ergonomi'), best((a, b) => erg(b) - erg(a) || a.r - b.r || a.c - b.c)],
  ];
  const base = buildStats(gun, presetBuild(gun));
  const better = ways.filter((o) => {
    const st = buildStats(gun, o.t);
    return st.ergo >= base.ergo && st.rv <= base.rv && (st.ergo > base.ergo || st.rv < base.rv);
  });
  if (better.length) picks.push([T('Varsayılandan iyi, en ucuz'), best((a, b) => a.c - b.c || bal(b) - bal(a), better)]);
  const seen = new Set();
  return picks
    .filter(([, o]) => {
      const k = [...o.ids].sort().join();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map(([label, o]) => ({ label, way: o, st: buildStats(gun, o.t) }));
}
function gunMetaHtml(gun) {
  const m = gs.meta;
  const blocked = gs.blocked.filter((id) => gunMod(id));
  const locks = gunLocks(gun).length;
  let res = '';
  if (m.busy) res = `<p class="muted small" role="status">${esc(T('Hesaplanıyor…'))}</p>`;
  else if (m.gun === gun.id && m.picks) {
    res = m.picks.length
      ? `<table class="gn-table gb-meta-res"><thead><tr><th></th><th class="num">${esc(T('Ergo'))}</th><th class="num">${esc(T('Tepme D / Y'))}</th><th class="num">${esc(T('Parçalar'))}</th><th class="num">${esc(T('Parça fiyatı'))}</th><th></th></tr></thead><tbody>${m.picks
          .map(
            (p, i) => `<tr><td><b>${esc(p.label)}</b></td><td class="num">${p.st.ergo}</td><td class="num">${p.st.rv} <span class="muted">/ ${p.st.rh}</span></td><td class="num">${p.way.ids.length}</td><td class="num">${rub(p.way.c)}</td><td class="num"><button data-gmapply="${i}">${esc(T('Uygula'))}</button></td></tr>`
          )
          .join('')}</tbody></table><p class="muted small">${esc(T('{n} parça birleşimi denendi, {ms} ms.', { n: fmtNum(m.steps), ms: m.ms }))}</p>`
      : `<p class="bad small">${esc(T('Bu bütçeyle ve bu kısıtlarla ateş eden bir dizilim bulunamadı.'))}</p>`;
  }
  return `<div class="gb-meta">
    <div class="gb-meta-bar">
      <b>${esc(T('Meta dizilim'))}</b>
      <label class="small">${esc(T('Bütçe (parçalar, ₽)'))} <input id="gunBudget" type="number" min="0" step="10000" placeholder="${esc(T('sınırsız'))}" value="${m.budget || ''}" /></label>
      <label class="check small"><input type="checkbox" id="gunFlea" ${m.flea ? 'checked' : ''} /> ${esc(T('Bit pazarını kullan'))}</label>
      <span class="gb-sp"></span>
      <button class="primary" data-gmrun="1" ${m.busy ? 'disabled' : ''}>${esc(T('Dizilim üret'))}</button>
    </div>
    <p class="muted small">${esc(
      T('Ergonomi, tepme ve fiyat arasında en iyi dengeyi arar. 🔒 ile kilitlediğin slotlar ({n}) ve şarjör olduğu gibi kalır, ⛔ ile yasakladığın parçalar kullanılmaz, sadece satın alınabilen parçalar seçilir. Silahın kendi fiyatı bütçeye dahil değil.', { n: locks })
    )}</p>
    ${blocked.length ? `<div class="gb-blocked"><span class="muted small">${esc(T('Yasaklı:'))}</span>${blocked.map((id) => `<button class="chip" data-gunblock="${id}" title="${esc(T('Yasağı kaldır'))}">${esc(partName(id))} ✕</button>`).join('')}</div>` : ''}
    ${res}
  </div>`;
}
function runMeta(gun) {
  const m = gs.meta;
  m.busy = true;
  m.gun = gun.id;
  renderGuns();
  // let the "working" line show before the search holds the page
  setTimeout(() => {
    try {
      const r = metaSearch(gun, getBuild(gun), { budget: m.budget, flea: m.flea });
      Object.assign(m, { picks: metaPicks(gun, r.ways), ms: r.ms, steps: r.steps });
    } catch (err) {
      m.picks = [];
      toast(T('Dizilim üretilemedi: {err}', { err: err.message }), { type: 'bad' });
    }
    m.busy = false;
    if (page.current === 'guns') renderGuns();
  }, 30);
}

// ---------- list ----------
function gunListHtml() {
  const q = fold(gs.q.trim());
  const classes = [...new Set(gs.data.guns.map((g) => g.cls))].sort((a, b) => String(a).localeCompare(String(b), LOCALE));
  let rows = gs.data.guns.filter((g) => (!gs.cls || g.cls === gs.cls) && (!q || fold(`${g.name} ${g.short} ${g.caliber || ''}`).includes(q)));
  const by = {
    name: (a, b) => a.name.localeCompare(b.name, LOCALE),
    ergo: (a, b) => (b.ergo || 0) - (a.ergo || 0),
    recoil: (a, b) => (a.rv || 0) - (b.rv || 0),
    price: (a, b) => (priceOf(a.id)?.price ?? 1e12) - (priceOf(b.id)?.price ?? 1e12),
  };
  rows = rows.sort(by[gs.sort] || by.name);
  const seg = (k, label) => `<button data-gsort="${k}" class="${gs.sort === k ? 'active' : ''}">${esc(label)}</button>`;
  const body = rows
    .map((g) => {
      const pr = priceOf(g.id);
      const saved = gs.builds[g.id] ? `<span class="tag a" title="${esc(T('Kaydedilmiş dizilim var'))}">${esc(T('dizilim'))}</span>` : '';
      return `<tr data-gun="${g.id}" tabindex="0">
        <td class="gn-ic">${partImg(g.id, 'gn-img')}</td>
        <td><b>${esc(g.name)}</b> ${saved}<div class="muted small">${esc(g.cls || '')}</div></td>
        <td class="muted">${esc(String(g.caliber || '').replace(/^Caliber/, ''))}</td>
        <td class="num">${g.ergo ?? '—'}</td>
        <td class="num">${g.rv ?? '—'} <span class="muted">/ ${g.rh ?? '—'}</span></td>
        <td class="num">${g.rate || '—'}</td>
        <td class="num">${pr ? `${rub(pr.price)}<div class="muted small">${esc(pr.flea ? T('Bit pazarı') : `${pr.trader} LL${pr.level}`)}</div>` : '<span class="muted">—</span>'}</td>
      </tr>`;
    })
    .join('');
  return `<div class="gn-wrap">
    <div class="gn-bar">
      <input id="gunSearch" type="search" placeholder="${esc(T('Silah ya da kalibre ara…'))}" value="${esc(gs.q)}" />
      <select id="gunCls" aria-label="${esc(T('Sınıf'))}"><option value="">${esc(T('Tüm sınıflar'))}</option>${classes
        .map((c) => `<option ${c === gs.cls ? 'selected' : ''}>${esc(c)}</option>`)
        .join('')}</select>
      <div class="tabs seg">${seg('name', T('Ad'))}${seg('ergo', T('Ergonomi'))}${seg('recoil', T('Tepme'))}${seg('price', T('Fiyat'))}</div>
      <span class="muted small">${esc(T('{n} silah', { n: rows.length }))}</span>
    </div>
    <p class="muted small">${esc(T('Değerler silahın çıplak hâli içindir. Bir silaha tıkla: parçaları tak, ergonomi ve tepmenin nasıl değiştiğini gör.'))}</p>
    <table class="gn-table">
      <thead><tr><th></th><th>${esc(T('Silah'))}</th><th>${esc(T('Kalibre'))}</th><th class="num">${esc(T('Ergo'))}</th><th class="num">${esc(T('Tepme D / Y'))}</th><th class="num">${esc(T('Atış/dk'))}</th><th class="num">${esc(T('En ucuz'))}</th></tr></thead>
      <tbody>${body || `<tr><td colspan="7" class="muted">${esc(T('Eşleşen silah yok.'))}</td></tr>`}</tbody>
    </table>
  </div>`;
}

// ---------- builder ----------
function partLine(id) {
  const m = gunMod(id);
  if (!m) return '';
  const e = m.ergo ? `<span class="${m.ergo > 0 ? 'up' : 'down'}">${m.ergo > 0 ? '+' : ''}${m.ergo} ${esc(T('ergo'))}</span>` : '';
  const r = m.rm ? `<span class="${m.rm < 0 ? 'up' : 'down'}">${m.rm > 0 ? '+' : ''}${m.rm}% ${esc(T('tepme'))}</span>` : '';
  return `${e}${r}`;
}
function slotsHtml(gun, tree, slots, path, depth) {
  return (slots || [])
    .map((s) => {
      const p = path ? `${path}/${s.id}` : s.id;
      const n = tree?.[s.id];
      const open = gs.open === p;
      const pr = n ? priceOf(n.id) : null;
      const cur = n
        ? `${partImg(n.id, 'gb-ico')}<span class="gb-name"><b>${esc(partName(n.id))}</b><span class="gb-eff">${partLine(n.id)}</span></span>${pr ? `<span class="muted small">${rub(pr.price)}</span>` : ''}`
        : `<span class="muted gb-name">${s.req ? `<span class="bad">${esc(T('zorunlu, boş'))}</span>` : esc(T('boş'))}</span>`;
      return `<li class="gb-slot ${open ? 'open' : ''}" style="--d:${depth}">
        <button class="gb-row" data-gslot="${p}" aria-expanded="${open}"><span class="gb-sn">${esc(slotName(s.n))}</span>${cur}<span class="gb-chev" aria-hidden="true">${open ? '▴' : '▾'}</span></button>
        ${n ? `<button class="gb-lock ${gunLocks(gun).includes(p) ? 'on' : ''}" data-glock="${p}" aria-pressed="${gunLocks(gun).includes(p)}" title="${esc(T('Meta dizilimde bu parçayı koru'))}">${gunLocks(gun).includes(p) ? '🔒' : '🔓'}</button>` : ''}
        ${n ? `<button class="gb-del" data-gdel="${p}" title="${esc(T('Parçayı çıkar'))}" aria-label="${esc(T('Parçayı çıkar'))}">✕</button>` : ''}
        ${open ? pickerHtml(gun, tree, s, p) : ''}
      </li>${n ? slotsHtml(gun, n.k, gunMod(n.id)?.slots, p, depth + 1) : ''}`;
    })
    .join('');
}
function pickerHtml(gun, tree, slot, path) {
  const q = fold(gs.pq.trim());
  const cur = nodeAt(tree, path).parent?.[slot.id]?.id;
  const opts = slot.ok
    .filter((id) => gunMod(id) && (!q || fold(partName(id)).includes(q)))
    .map((id) => ({ id, m: gunMod(id), pr: priceOf(id), conf: conflictOf(tree, path, id) }));
  const by = {
    ergo: (a, b) => (b.m.ergo || 0) - (a.m.ergo || 0) || (a.m.rm || 0) - (b.m.rm || 0),
    recoil: (a, b) => (a.m.rm || 0) - (b.m.rm || 0) || (b.m.ergo || 0) - (a.m.ergo || 0),
    price: (a, b) => (a.pr?.price ?? 1e12) - (b.pr?.price ?? 1e12),
  };
  opts.sort((a, b) => (a.conf ? 1 : 0) - (b.conf ? 1 : 0) || (by[gs.psort] || by.ergo)(a, b));
  const seg = (k, label) => `<button data-gpsort="${k}" class="${gs.psort === k ? 'active' : ''}">${esc(label)}</button>`;
  const list = opts
    .slice(0, 80)
    .map(
      (o) => `<li><button data-gput="${o.id}" data-gpath="${path}" ${o.conf ? `disabled title="${esc(T('Şununla çakışıyor: {name}', { name: partName(o.conf) }))}"` : ''} class="${o.id === cur ? 'on' : ''}">
        ${partImg(o.id, 'gb-ico')}<span class="gb-name"><b>${esc(partName(o.id))}</b><span class="gb-eff">${partLine(o.id)}${o.m.slots?.length ? `<span class="muted">${esc(T('{n} slot', { n: o.m.slots.length }))}</span>` : ''}${o.conf ? `<span class="bad">${esc(T('çakışıyor'))}</span>` : ''}</span></span>
        <span class="small">${o.pr ? `${rub(o.pr.price)}<span class="muted"> · ${esc(o.pr.flea ? T('bit pazarı') : `${o.pr.trader} LL${o.pr.level}`)}</span>` : `<span class="muted">${esc(T('satılmıyor'))}</span>`}</span>
      </button><button class="gb-ban ${gs.blocked.includes(o.id) ? 'on' : ''}" data-gban="${o.id}" aria-pressed="${gs.blocked.includes(o.id)}" title="${esc(T('Meta dizilimde bu parçayı kullanma'))}">⛔</button></li>`
    )
    .join('');
  return `<div class="gb-pick">
    <div class="gb-pick-bar"><input id="gunPartSearch" type="search" placeholder="${esc(T('Parça ara…'))}" value="${esc(gs.pq)}" /><div class="tabs seg">${seg('ergo', T('Ergonomi'))}${seg('recoil', T('Tepme'))}${seg('price', T('Fiyat'))}</div></div>
    <ul class="gb-opts">${list || `<li class="muted small">${esc(T('Bu slota uyan parça yok.'))}</li>`}</ul>
  </div>`;
}
function shopHtml(gun, tree) {
  const ids = [gun.id, ...buildParts(tree)];
  const groups = new Map();
  let sum = 0;
  for (const id of ids) {
    const src = priceOf(id);
    const key = !src ? '~none' : src.flea ? '~flea' : src.trader;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ id, src });
    if (src) sum += src.price;
  }
  const rank = (k) => (k === '~flea' ? 1 : k === '~none' ? 2 : 0);
  const order = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || groups.get(b).length - groups.get(a).length || a.localeCompare(b));
  const title = (k) => (k === '~flea' ? T('Bit pazarı') : k === '~none' ? T('Tüccarda ve bit pazarında yok') : k);
  return `<div class="kt-shop">
    <div class="kt-shop-head"><b>${esc(T('Alışveriş listesi'))}</b><span class="muted small">${esc(T('{n} eşya · toplam {sum}', { n: ids.length, sum: rub(sum) }))}</span></div>
    ${order
      .map(
        (k) => `<div class="label">${esc(title(k))}</div><ul class="kt-shop-list">${groups
          .get(k)
          .map(
            (r) => `<li>${partImg(r.id, 'kt-ico')}<button class="kt-copy" data-gcopy="${esc(partName(r.id))}" title="${esc(T('Adı kopyala (bit pazarı aramasına Ctrl+V)'))}"><b>${esc(partName(r.id))}</b></button>${
              r.src?.trader ? `<span class="tag">LL${r.src.level}</span>` : ''
            }${r.src ? `<span class="kt-price">${rub(r.src.price)}</span>` : ''}</li>`
          )
          .join('')}</ul>`
      )
      .join('')}
    <p class="muted small">${esc(T('Satın almayı oyunda sen yaparsın. Fiyatlar tarkov.dev ortalamaları; en ucuz tüccar seçilir, sadakat seviyesi (LL) yanında yazar.'))}</p>
  </div>`;
}
function builderHtml(gun) {
  const tree = getBuild(gun);
  const st = buildStats(gun, tree);
  const base = buildStats(gun, presetBuild(gun));
  const delta = (v, b, goodUp) => {
    const d = Math.round((v - b) * 10) / 10;
    if (!d) return '';
    const good = goodUp ? d > 0 : d < 0;
    return `<small class="${good ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d}</small>`;
  };
  const missing = [];
  const req = (slots, t) => {
    for (const s of slots || []) {
      const n = t?.[s.id];
      if (!n && s.req) missing.push(slotName(s.n));
      if (n) req(gunMod(n.id)?.slots, n.k);
    }
  };
  req(gun.slots, tree);
  const cost = [gun.id, ...buildParts(tree)].reduce((s, id) => s + (priceOf(id)?.price || 0), 0);
  return `<div class="gb-wrap">
    <div class="gb-head">
      <button data-gback="1">← ${esc(T('Silahlar'))}</button>
      ${partImg(gun.id, 'gb-gunimg')}
      <div><h2>${esc(gun.name)}</h2><div class="muted small">${esc(gun.cls || '')} · ${esc(String(gun.caliber || '').replace(/^Caliber/, ''))}${gun.rate ? ` · ${esc(T('{n} atış/dk', { n: gun.rate }))}` : ''}</div></div>
      <span class="gb-sp"></span>
      <button data-gmeta="1" aria-expanded="${gs.meta.open}" class="${gs.meta.open ? 'primary' : ''}">${esc(T('Meta dizilim'))}</button>
      <button data-gpreset="1" title="${esc(T('Silahın satıldığı hâldeki parçalar'))}">${esc(T('Varsayılan dizilim'))}</button>
      <button data-gclear="1" class="danger">${esc(T('Hepsini çıkar'))}</button>
    </div>
    <div class="gb-stats" role="status">
      <div><span class="muted small">${esc(T('Ergonomi'))}</span><b>${st.ergo}</b>${delta(st.ergo, base.ergo, true)}</div>
      <div><span class="muted small">${esc(T('Dikey tepme'))}</span><b>${st.rv}</b>${delta(st.rv, base.rv, false)}</div>
      <div><span class="muted small">${esc(T('Yatay tepme'))}</span><b>${st.rh}</b>${delta(st.rh, base.rh, false)}</div>
      <div><span class="muted small">${esc(T('Ağırlık'))}</span><b>${st.weight.toFixed(2)} kg</b></div>
      <div><span class="muted small">${esc(T('Toplam fiyat'))}</span><b>${idb.data ? rub(cost) : '…'}</b></div>
    </div>
    <p class="muted small">${esc(T('Küçük farklar: yanındaki sayı silahın varsayılan dizilimine göre değişim. Tepme, parçaların yüzdelerinin toplamıyla hesaplanır.'))}</p>
    ${gs.meta.open ? gunMetaHtml(gun) : ''}
    ${missing.length ? `<div class="wz-verdict warn">${esc(T('Silah bu hâliyle ateş etmez, zorunlu parça eksik: {list}', { list: missing.join(', ') }))}</div>` : ''}
    <div class="gb-cols">
      <ul class="gb-tree">${slotsHtml(gun, tree, gun.slots, '', 0)}</ul>
      ${shopHtml(gun, tree)}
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
  const typing = act && (act.id === 'gunSearch' || act.id === 'gunPartSearch') ? [act.id, act.selectionStart] : null;
  root.innerHTML = gun ? builderHtml(gun) : gunListHtml();
  if (typing && $(typing[0])) {
    $(typing[0]).focus();
    $(typing[0]).setSelectionRange(typing[1], typing[1]);
  }
}

function initGunsPage() {
  const root = $('page-guns');
  if (!root) return;
  root.addEventListener('input', (e) => {
    if (e.target.id === 'gunSearch') {
      gs.q = e.target.value;
      renderGuns();
    } else if (e.target.id === 'gunPartSearch') {
      gs.pq = e.target.value;
      renderGuns();
    }
  });
  root.addEventListener('change', (e) => {
    if (e.target.id === 'gunBudget') {
      gs.meta.budget = Math.max(0, +e.target.value || 0);
      localStorage.setItem('gunBudget', gs.meta.budget);
      return;
    }
    if (e.target.id === 'gunFlea') {
      gs.meta.flea = e.target.checked;
      localStorage.setItem('gunFlea', gs.meta.flea ? '1' : '0');
      return;
    }
    if (e.target.id === 'gunCls') {
      gs.cls = e.target.value;
      localStorage.setItem('gunCls', gs.cls);
      renderGuns();
    }
  });
  root.addEventListener('keydown', (e) => {
    const tr = e.target.closest?.('tr[data-gun]');
    if (tr && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      tr.click();
    }
  });
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-gun],[data-gsort],[data-gback],[data-gslot],[data-gdel],[data-gput],[data-gpsort],[data-gpreset],[data-gclear],[data-gcopy],[data-gretry],[data-glock],[data-gban],[data-gunblock],[data-gmeta],[data-gmrun],[data-gmapply]');
    if (!t) return;
    const ds = t.dataset;
    const gun = gs.gun && gs.byId.get(gs.gun);
    if (gun && ds.gmrun) return runMeta(gun);
    if (ds.gretry) {
      gs.error = null;
      return renderGuns();
    }
    if (ds.gun) {
      gs.gun = ds.gun;
      gs.open = null;
      gs.pq = '';
      root.scrollTop = 0;
    } else if (ds.gsort) {
      gs.sort = ds.gsort;
      localStorage.setItem('gunSort', gs.sort);
    } else if (ds.gback) {
      gs.gun = null;
    } else if (ds.gpsort) {
      gs.psort = ds.gpsort;
      localStorage.setItem('gunPartSort', gs.psort);
    } else if (ds.gcopy) {
      return navigator.clipboard.writeText(ds.gcopy).then(() => toast(T('Kopyalandı: {name}', { name: ds.gcopy }), { type: 'ok', ms: 1800 }));
    } else if (gun && ds.gslot) {
      gs.open = gs.open === ds.gslot ? null : ds.gslot;
      gs.pq = '';
    } else if (gun && ds.gdel) {
      const { parent, sid } = nodeAt(getBuild(gun), ds.gdel);
      if (parent) delete parent[sid];
      gs.locks[gun.id] = gunLocks(gun).filter((l) => l !== ds.gdel && !l.startsWith(ds.gdel + '/'));
      if (gs.open && (gs.open === ds.gdel || gs.open.startsWith(ds.gdel + '/'))) gs.open = null;
      saveBuilds();
    } else if (gun && ds.gput) {
      const tree = getBuild(gun);
      const { parent, sid } = nodeAt(tree, ds.gpath);
      if (!parent || !slotAt(gun, tree, ds.gpath)) return;
      // a new part keeps whatever of the old part's parts still fits on it
      const old = parent[sid];
      const keep = {};
      for (const s of gunMod(ds.gput)?.slots || []) if (old?.k?.[s.id] && s.ok.includes(old.k[s.id].id)) keep[s.id] = old.k[s.id];
      parent[sid] = { id: ds.gput, k: keep };
      gs.open = null;
      saveBuilds();
    } else if (gun && ds.glock) {
      const l = gunLocks(gun);
      gs.locks[gun.id] = l.includes(ds.glock) ? l.filter((x) => x !== ds.glock) : [...l, ds.glock];
      saveBuilds();
    } else if (ds.gban || ds.gunblock) {
      const id = ds.gban || ds.gunblock;
      gs.blocked = gs.blocked.includes(id) ? gs.blocked.filter((x) => x !== id) : [...gs.blocked, id];
      saveBuilds();
    } else if (ds.gmeta) {
      gs.meta.open = !gs.meta.open;
    } else if (gun && ds.gmapply) {
      const p = gs.meta.picks?.[+ds.gmapply];
      if (!p) return;
      gs.builds[gun.id] = JSON.parse(JSON.stringify(p.way.t));
      gs.locks[gun.id] = gunLocks(gun).filter((l) => nodeAt(gs.builds[gun.id], l).parent?.[l.split('/').pop()]);
      gs.open = null;
      saveBuilds();
      toast(T('Uygulandı: {name}', { name: p.label }), { type: 'ok', ms: 1800 });
    } else if (gun && ds.gpreset) {
      gs.builds[gun.id] = presetBuild(gun);
      gs.open = null;
      saveBuilds();
    } else if (gun && ds.gclear) {
      gs.builds[gun.id] = {};
      gs.open = null;
      saveBuilds();
    }
    renderGuns();
  });
}
initGunsPage();
