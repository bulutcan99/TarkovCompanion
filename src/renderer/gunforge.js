'use strict';
/* global gs, esc, toast, page, T, fmtNum, rub, fold, gunMod, partName, partImg, gunPrice, getBuild, setBuild, buildStats, presetBuild, gunLocks, gunSave, renderGuns, cloneTree, nodeAt, gunAmmo, calName */
// Build generator for the Guns page (guns.js): finds the best builds for a gun on ergonomics, recoil and price.
// Bottom up over the slot tree: every slot keeps a short list of the best ways to fill it (a way that another, no
// dearer one beats on ergonomics and recoil is dropped), and a gun or part combines its slots' lists. Parts that
// conflict are never put together. Conditions (a suppressor, a kind of sight, a tactical device, forced parts) are
// tracked as flags, so a way that meets a condition is never dropped for one that doesn't.
// Runs on this computer only, from the same data as the builder.

const FG_K = 10; // ways kept per measure at each step, for each set of conditions met
const SIGHT_CATS = { collimators: 'close', 'compact-collimators': 'close', 'assault-scopes': 'mid', 'special-purpose-sights': 'long' };
const TAC_CATS = new Set(['tactical-combo-devices', 'flashlights', 'laser-aiming-modules']);
const sightClass = (m) => (m?.cat === 'optics' ? ((m.zoom || 0) > 4 ? 'long' : 'mid') : SIGHT_CATS[m?.cat] || null);

const fopt = Object.assign(
  { sup: 'any', sight: 'any', tac: false, buyable: true, weight: false, barrel: '', mag: '', forced: [] },
  JSON.parse(localStorage.getItem('gunForge') || '{}')
);
const fst = { busy: false, res: null, cap: 0, q: '', qmode: 'block' };
const forgeSaveOpts = () => localStorage.setItem('gunForge', JSON.stringify(fopt));

// every part that can go on this gun somewhere (for the barrel and magazine lists and the search)
function gunReach(gun) {
  if (gun._reach) return gun._reach;
  const seen = new Set();
  const go = (slots) => {
    for (const s of slots || [])
      for (const id of s.ok) {
        if (seen.has(id) || !gunMod(id)) continue;
        seen.add(id);
        go(gunMod(id).slots);
      }
  };
  go(gun.slots);
  gun._reach = [...seen];
  return gun._reach;
}

function forgeSearch(gun, tree) {
  const forced = fopt.forced.filter((id) => gunMod(id));
  const need = (fopt.sup === 'yes' ? 1 : 0) | (['close', 'mid', 'long'].includes(fopt.sight) ? 2 : 0) | (fopt.tac ? 4 : 0) | forced.reduce((m, _, i) => m | (8 << i), 0) | (fopt.barrel ? 8 << forced.length : 0);
  const forcedIdx = new Map(forced.map((id, i) => [id, i]));
  if (fopt.barrel) forcedIdx.set(fopt.barrel, forced.length);
  const locks = new Set(gunLocks(gun));
  const blocked = new Set(gs.blocked);
  const def = new Set(gun.preset || []);
  const memo = new Map();
  const priceMemo = new Map();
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
  const bitsOf = (id) => {
    const m = gunMod(id);
    let b = 0;
    if (m.sup) b |= 1;
    if (sightClass(m) && sightClass(m) === fopt.sight) b |= 2;
    if (TAC_CATS.has(m.cat)) b |= 4;
    if (forcedIdx.has(id)) b |= 8 << forcedIdx.get(id);
    return b;
  };
  const excluded = (id) => {
    const m = gunMod(id);
    if (blocked.has(id)) return true;
    if (fopt.sup === 'no' && m.sup) return true;
    if (fopt.sight === 'none' && sightClass(m)) return true;
    return false;
  };
  // price of a part in a build: parts the gun is sold with are free when the gun is bought with them
  const priceOf = (id) => {
    if (gs.buyGun && def.has(id)) return 0;
    if (!priceMemo.has(id)) priceMemo.set(id, gunPrice(id)?.price ?? null);
    return priceMemo.get(id);
  };
  let steps = 0;
  const prune = (list) => {
    const groups = new Map();
    for (const o of list) {
      if (!groups.has(o.f)) groups.set(o.f, []);
      groups.get(o.f).push(o);
    }
    const out = [];
    for (const g of groups.values()) {
      g.sort((a, b) => a.c - b.c || b.e - a.e || a.r - b.r || a.w - b.w);
      const front = [];
      for (const o of g) if (!front.some((f) => f.e >= o.e && f.r <= o.r && (!fopt.weight || f.w <= o.w))) front.push(o);
      if (front.length <= FG_K * 3) {
        out.push(...front);
        continue;
      }
      const pick = new Set();
      const top = (cmp) => [...front].sort(cmp).slice(0, FG_K).forEach((o) => pick.add(o));
      top((a, b) => a.r - b.r || b.e - a.e);
      top((a, b) => b.e - a.e || a.r - b.r);
      top((a, b) => b.e - b.r - (a.e - a.r));
      if (fopt.weight) top((a, b) => a.w - b.w);
      const step = front.length / FG_K;
      for (let i = 0; i < FG_K; i++) pick.add(front[Math.floor(i * step)]);
      out.push(...pick);
    }
    return out;
  };
  const clash = (a, b) => a.bad.some((x) => b.has.includes(x)) || b.bad.some((x) => a.has.includes(x));
  const EMPTY = { e: 0, r: 0, c: 0, w: 0, f: 0, n: 0, ids: [], has: [], bad: [], t: {} };
  const fillSlots = (slots, path) => {
    let acc = [EMPTY];
    for (const s of slots || []) {
      const p = path ? `${path}/${s.id}` : s.id;
      const opts = slotWays(s, p);
      const next = [];
      for (const a of acc)
        for (const b of opts) {
          steps++;
          if (!b.node) {
            next.push(a);
            continue;
          }
          if (clash(a, b)) continue;
          next.push({ e: a.e + b.e, r: a.r + b.r, c: a.c + b.c, w: a.w + b.w, f: a.f | b.f, n: a.n + b.n, ids: a.ids.concat(b.ids), has: a.has.concat(b.has), bad: a.bad.concat(b.bad), t: { ...a.t, [s.id]: b.node } });
        }
      acc = prune(next);
      if (!acc.length) return [];
    }
    return acc;
  };
  const partWays = (id, path) => {
    const key = lockedUnder(path) ? null : id;
    if (key && memo.has(key)) return memo.get(key);
    const m = gunMod(id);
    const own = { has: [id], bad: [...(m.conf || []), ...(m.cslots || [])] };
    const bits = bitsOf(id);
    const out = fillSlots(m.slots, path)
      .filter((k) => !clash(own, k))
      .map((k) => ({ e: k.e + (m.ergo || 0), r: k.r + (m.rm || 0), c: k.c, w: k.w + (m.weight || 0), f: k.f | bits, n: k.n, ids: [id, ...k.ids], has: [id, ...k.has], bad: own.bad.concat(k.bad), t: k.t }));
    if (key) memo.set(key, out);
    return out;
  };
  const slotWays = (s, path) => {
    const cur = currentAt(path);
    const isMag = /^mod_magazine/.test(s.n || '');
    const fixed = (locks.has(path) || lockedUnder(path) || (isMag && !fopt.mag)) && !!cur;
    let ids;
    if (fixed) ids = [cur];
    else {
      ids = s.ok.filter((id) => gunMod(id) && !excluded(id));
      if (isMag && fopt.mag) ids = ids.filter((id) => String(gunMod(id).cap) === String(fopt.mag));
      // the chosen barrel is the only one for a barrel slot it fits
      if (fopt.barrel && s.ok.includes(fopt.barrel)) ids = ids.filter((id) => id === fopt.barrel || gunMod(id).cat !== 'barrels');
    }
    const out = !fixed && !s.req ? [{ ...EMPTY }] : [];
    for (const id of ids) {
      let price = priceOf(id);
      let nb = 0;
      if (price == null) {
        if (fopt.buyable && !fixed) continue; // can't be bought
        price = 0;
        nb = 1;
      }
      for (const w of partWays(id, path)) out.push({ ...w, c: w.c + price, n: w.n + nb, has: [...w.has, s.id], node: { id, k: w.t } });
    }
    return prune(out);
  };
  const t0 = performance.now();
  const ways = fillSlots(gun.slots, '').filter((o) => (o.f & need) === need);
  // the final front: no other build at least as good on capped ergonomics, recoil and price
  const erg = (o) => Math.min(100, (gun.ergo || 0) + o.e);
  ways.sort((a, b) => a.c - b.c || erg(b) - erg(a) || a.r - b.r);
  const front = [];
  for (const o of ways) if (!front.some((f) => erg(f) >= erg(o) && f.r <= o.r && (!fopt.weight || f.w <= o.w))) front.push(o);
  return { front, ms: Math.round(performance.now() - t0), steps };
}

// Named picks from the builds shown: the best balance, the least recoil, the most ergonomics, the cheapest one that
// beats the default build on both. Ergonomics stops at 100 in the game, so more than that counts for nothing.
function forgePicks(gun, ways) {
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
  return picks.filter(([, o]) => !seen.has(o) && seen.add(o)).map(([label, o]) => ({ label, way: o }));
}

const costColor = (t) => `hsl(${Math.round(210 - 210 * Math.max(0, Math.min(1, t)))} 75% 55%)`;
// Ergonomics across, vertical recoil up, price as colour; the picks are numbered and labelled with their numbers
function forgeChart(gun, shown, lo, hi, picks) {
  const st = shown.map((o) => buildStats(gun, o.t));
  const rs = st.map((x) => x.rv);
  const step = [1, 2, 5, 10, 20, 25, 50].find((n) => (Math.max(...rs) - Math.min(...rs)) / n <= 5) || 100;
  const rmin = Math.floor(Math.min(...rs) / step) * step;
  const rmax = Math.max(rmin + step, Math.ceil(Math.max(...rs) / step) * step);
  const yOf = (r) => ((r - rmin) / (rmax - rmin)) * 88 + 6; // low recoil at the bottom
  const ticks = [];
  for (let r = rmin; r <= rmax; r += step) ticks.push(r);
  const pickNo = new Map(picks.map((p, i) => [p.way, i + 1]));
  // a pick's label goes above its dot, or below when another label is already close by
  const placed = [];
  const tagSide = (x, y) => {
    const near = (p, dy) => Math.abs(p.x - x) < 22 && Math.abs(p.y - (y + dy)) < 9;
    const side = placed.some((p) => near(p, 7)) ? 'b' : 't';
    placed.push({ x, y: y + (side === 't' ? 7 : -7) });
    return side;
  };
  const pts = shown
    .map((o, i) => {
      const s = st[i];
      const t = (o.c - lo) / Math.max(1, hi - lo);
      const n = pickNo.get(o);
      const pos = `left:${s.ergo}%;bottom:${yOf(s.rv)}%`;
      return `<button class="fg-pt ${n ? 'pick' : ''}" style="${pos};--c:${costColor(t)}" data-fapply="${i}" title="${esc(T('Ergo {e} · tepme {r}/{h} · {price} · {n} parça — tıkla, uygula', { e: s.ergo, r: s.rv, h: s.rh, price: rub(o.c), n: o.ids.length }))}" aria-label="${esc(T('Ergo {e}, tepme {r}, {price}', { e: s.ergo, r: s.rv, price: rub(o.c) }))}">${n || ''}</button>${
        n ? `<span class="fg-tag ${tagSide(s.ergo, yOf(s.rv))}" style="${pos}" aria-hidden="true">${n}: ${s.ergo} / ${s.rv}</span>` : ''
      }`;
    })
    .join('');
  return `<div class="fg-chart">
    <span class="fg-ylab">${esc(T('Dikey tepme'))} ↑</span>
    <div class="fg-area">
      <div class="fg-yax" aria-hidden="true">${ticks.map((r) => `<span style="bottom:${yOf(r)}%">${r}</span>`).join('')}</div>
      <div class="fg-plot">${ticks.map((r) => `<i class="fg-hgrid" style="bottom:${yOf(r)}%"></i>`).join('')}${[25, 50, 75].map((g) => `<i class="fg-grid" style="left:${g}%"></i>`).join('')}${pts}</div>
    </div>
    <div class="fg-xax" aria-hidden="true">${[0, 25, 50, 75, 100].map((g) => `<span style="left:${g}%">${g}</span>`).join('')}</div>
    <span class="fg-xtitle">${esc(T('Ergonomi'))} →</span>
    <div class="fg-legend"><span>${rub(lo)}</span><i style="background:linear-gradient(90deg,${costColor(0)},${costColor(0.5)},${costColor(1)})"></i><span>${rub(hi)}</span></div>
  </div>`;
}
// Every build on the chart as a table, cheapest first
function forgeAllHtml(gun, shown, picks) {
  const pickNo = new Map(picks.map((p, i) => [p.way, i + 1]));
  const rows = shown
    .map((o, i) => ({ o, i, s: buildStats(gun, o.t) }))
    .sort((a, b) => a.o.c - b.o.c)
    .map(({ o, i, s }) => `<tr><td>${pickNo.get(o) ? `<span class="fg-no">${pickNo.get(o)}</span>` : ''}</td><td class="num">${s.ergo}</td><td class="num">${s.rv} <span class="muted">/ ${s.rh}</span></td><td class="num">${o.ids.length}${o.n ? ` <span class="bad small" title="${esc(T('{n} parça satılmıyor', { n: o.n }))}">(${o.n})</span>` : ''}</td><td class="num">${rub(o.c)}</td><td class="num"><button data-fapply="${i}">${esc(T('Uygula'))}</button></td></tr>`)
    .join('');
  return `<details class="fg-all" ${fst.allOpen ? 'open' : ''}><summary>${esc(T('Tüm dizilimler ({n})', { n: shown.length }))}</summary>
    <div class="gb-opts"><table class="gn-table"><thead><tr><th></th><th class="num">${esc(T('Ergo'))}</th><th class="num">${esc(T('Tepme D / Y'))}</th><th class="num">${esc(T('Parçalar'))}</th><th class="num">${esc(T('Parça fiyatı'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
  </details>`;
}

function forgeHtml(gun) {
  const reach = gunReach(gun);
  const barrels = reach.filter((id) => gunMod(id).cat === 'barrels');
  const caps = [...new Set(reach.filter((id) => gunMod(id).cap && /magazine/i.test(gunMod(id).cat || '')).map((id) => gunMod(id).cap))].sort((a, b) => a - b);
  const seg = (k, v, label) => `<button data-fopt="${k}" data-fval="${v}" class="${String(fopt[k]) === String(v) ? 'active' : ''}">${esc(label)}</button>`;
  const chip = (id, kind) => `<button class="chip" data-f${kind}rm="${id}" title="${esc(T('Kaldır'))}">${esc(partName(id))} ✕</button>`;
  const q = fold(fst.q.trim());
  const sug = q
    ? reach
        .filter((id) => fold(partName(id)).includes(q))
        .slice(0, 8)
        .map((id) => `<li>${partImg(id, 'gb-ico')}<span>${esc(partName(id))}</span><button data-fblock="${id}">⛔ ${esc(T('Yasakla'))}</button><button data-fforce="${id}">✓ ${esc(T('Zorunlu'))}</button></li>`)
        .join('')
    : '';
  let res = '';
  if (fst.busy) res = `<p class="muted small" role="status">${esc(T('Hesaplanıyor…'))}</p>`;
  else if (fst.res && fst.res.gun === gun.id) {
    const all = fst.res.front;
    if (!all.length) res = `<p class="bad small">${esc(T('Bu ayarlarla ateş eden bir dizilim bulunamadı. Bir koşulu gevşet ya da bir yasağı kaldır.'))}</p>`;
    else {
      const lo = all[0].c;
      const hi = all[all.length - 1].c;
      const cap = fst.cap && fst.cap >= lo ? Math.min(fst.cap, hi) : hi;
      const shown = all.filter((o) => o.c <= cap);
      const picks = forgePicks(gun, shown);
      fst.shown = shown;
      fst.picks = picks;
      res = `<div class="fg-res">
        <div class="fg-budget"><label class="small" for="forgeCap">${esc(T('En fazla'))} <b>${rub(cap)}</b></label>
          <input id="forgeCap" type="range" min="${lo}" max="${hi}" step="${Math.max(1, Math.round((hi - lo) / 200))}" value="${cap}" aria-label="${esc(T('Bütçe'))}"/>
          <span class="muted small">${rub(lo)} – ${rub(hi)}</span></div>
        <div class="fg-cols">
          ${forgeChart(gun, shown, lo, hi, picks)}
          <table class="gn-table fg-picks"><thead><tr><th></th><th class="num">${esc(T('Ergo'))}</th><th class="num">${esc(T('Tepme D / Y'))}</th><th class="num">${esc(T('Parçalar'))}</th><th class="num">${esc(T('Parça fiyatı'))}</th><th></th></tr></thead><tbody>${picks
            .map((p, i) => {
              const st = buildStats(gun, p.way.t);
              return `<tr><td><span class="fg-no">${i + 1}</span> <b>${esc(p.label)}</b>${p.way.n ? `<div class="small bad">${esc(T('{n} parça satılmıyor', { n: p.way.n }))}</div>` : ''}</td><td class="num">${st.ergo}</td><td class="num">${st.rv} <span class="muted">/ ${st.rh}</span></td><td class="num">${p.way.ids.length}</td><td class="num">${rub(p.way.c)}</td><td class="num"><button data-fpick="${i}">${esc(T('Uygula'))}</button></td></tr>`;
            })
            .join('')}</tbody></table>
        </div>
        ${forgeAllHtml(gun, shown, picks)}
        <p class="muted small">${esc(T('{n} dizilim gösteriliyor ({all} en iyi dizilimden). Noktaya tıkla, silaha takılır. {steps} parça birleşimi denendi, {ms} ms.', { n: shown.length, all: all.length, steps: fmtNum(fst.res.steps), ms: fst.res.ms }))}</p>
      </div>`;
    }
  }
  const forced = fopt.forced.filter((id) => gunMod(id));
  const blocked = gs.blocked.filter((id) => gunMod(id));
  return `<div class="gb-meta fg">
    <div class="fg-head"><b>${esc(T('Dizilim üretici'))}</b><span class="muted small">${esc(T('Ergonomi, tepme ve fiyat arasındaki en iyi dizilimleri bulur.'))}</span></div>
    <div class="fg-grid2">
      <span class="fg-l">${esc(T('Susturucu'))}</span><div class="tabs seg">${seg('sup', 'any', T('Fark etmez'))}${seg('sup', 'yes', T('Olsun'))}${seg('sup', 'no', T('Olmasın'))}</div>
      <span class="fg-l">${esc(T('Nişangâh'))}</span><div class="tabs seg">${seg('sight', 'any', T('Fark etmez'))}${seg('sight', 'none', T('Yok'))}${seg('sight', 'close', T('Yakın (kolimatör)'))}${seg('sight', 'mid', T('Orta (≤4×)'))}${seg('sight', 'long', T('Uzak'))}</div>
      <span class="fg-l">${esc(T('Taktik cihaz'))}</span><div class="tabs seg">${seg('tac', 'false', T('Fark etmez'))}${seg('tac', 'true', T('En az bir tane'))}</div>
      <span class="fg-l">${esc(T('Namlu'))}</span><select id="forgeBarrel"><option value="">${esc(T('Tüm namlular'))}</option>${barrels.map((id) => `<option value="${id}" ${id === fopt.barrel ? 'selected' : ''}>${esc(partName(id))}</option>`).join('')}</select>
      <span class="fg-l">${esc(T('Şarjör'))}</span><div class="tabs seg">${seg('mag', '', T('Şimdiki'))}${caps.map((c) => seg('mag', c, String(c))).join('')}</div>
      <span class="fg-l">${esc(T('Satın alma'))}</span><div class="fg-checks">
        <label class="check small"><input type="checkbox" id="forgeBuyable" ${fopt.buyable ? 'checked' : ''}/> ${esc(T('Sadece satın alınabilen parçalar'))}</label>
        <label class="check small"><input type="checkbox" id="forgeWeight" ${fopt.weight ? 'checked' : ''}/> ${esc(T('Ağırlığı da hesaba kat'))}</label>
      </div>
      <span class="fg-l">${esc(T('Yasaklı / zorunlu'))}</span><div>
        <input id="forgeSearch" type="search" placeholder="${esc(T('Bu silaha takılabilen bir parça ara…'))}" value="${esc(fst.q)}"/>
        ${sug ? `<ul class="fg-sug">${sug}</ul>` : ''}
        <div class="gb-blocked">${blocked.length ? `<span class="muted small">${esc(T('Yasaklı:'))}</span>${blocked.map((id) => chip(id, 'b')).join('')}` : ''}${forced.length ? `<span class="muted small">${esc(T('Zorunlu:'))}</span>${forced.map((id) => chip(id, 'f')).join('')}` : ''}</div>
      </div>
    </div>
    <p class="muted small">${esc(
      T('🔒 ile kilitlediğin slotlar olduğu gibi kalır ({n}). Fiyatlar sayfadaki ayarlara göre (tüccar seviyelerin, bit pazarı); silahı varsayılan parçalarıyla alıyorsan o parçalar bedava sayılır.', { n: gunLocks(gun).length })
    )}</p>
    <div class="row"><button class="primary" data-frun="1" ${fst.busy ? 'disabled' : ''}>${esc(T('Dizilimleri üret'))}</button></div>
    ${res}
  </div>`;
}

function forgeRun(gun) {
  fst.busy = true;
  renderGuns();
  // let the "working" line show before the search holds the page
  setTimeout(() => {
    try {
      const r = forgeSearch(gun, getBuild(gun));
      fst.res = { ...r, gun: gun.id };
      fst.cap = 0;
    } catch (err) {
      fst.res = null;
      toast(T('Dizilim üretilemedi: {err}', { err: err.message }), { type: 'bad' });
    }
    fst.busy = false;
    if (page.current === 'guns') renderGuns();
  }, 30);
}
function forgeApply(gun, way, label) {
  setBuild(gun, cloneTree(way.t));
  gs.locks[gun.id] = gunLocks(gun).filter((l) => nodeAt(gs.builds[gun.id], l).parent?.[l.split('/').pop()]);
  gunSave();
  toast(T('Uygulandı: {name}', { name: label }), { type: 'ok', ms: 1800 });
}

// Event hooks called from guns.js; each returns true when it handled the event
function forgeClick(ds, gun) {
  if (ds.frun) {
    forgeRun(gun);
    return true;
  }
  if (ds.fopt) {
    fopt[ds.fopt] = ds.fval === 'true' ? true : ds.fval === 'false' ? false : ds.fval;
    forgeSaveOpts();
  } else if (ds.fpick != null && fst.picks?.[+ds.fpick]) forgeApply(gun, fst.picks[+ds.fpick].way, fst.picks[+ds.fpick].label);
  else if (ds.fapply != null && fst.shown?.[+ds.fapply]) forgeApply(gun, fst.shown[+ds.fapply], T('seçilen nokta'));
  else if (ds.fblock) {
    if (!gs.blocked.includes(ds.fblock)) gs.blocked.push(ds.fblock);
    fopt.forced = fopt.forced.filter((x) => x !== ds.fblock);
    fst.q = '';
    gunSave();
    forgeSaveOpts();
  } else if (ds.fforce) {
    if (!fopt.forced.includes(ds.fforce)) fopt.forced.push(ds.fforce);
    gs.blocked = gs.blocked.filter((x) => x !== ds.fforce);
    fst.q = '';
    gunSave();
    forgeSaveOpts();
  } else if (ds.fbrm) {
    gs.blocked = gs.blocked.filter((x) => x !== ds.fbrm);
    gunSave();
  } else if (ds.ffrm) {
    fopt.forced = fopt.forced.filter((x) => x !== ds.ffrm);
    forgeSaveOpts();
  } else return false;
  renderGuns();
  return true;
}
function forgeChange(e) {
  const id = e.target.id;
  if (id === 'forgeBarrel') fopt.barrel = e.target.value;
  else if (id === 'forgeBuyable') fopt.buyable = e.target.checked;
  else if (id === 'forgeWeight') fopt.weight = e.target.checked;
  else if (id === 'forgeCap') {
    fst.cap = +e.target.value;
    setTimeout(() => document.getElementById('forgeCap')?.focus(), 0);
  }
  else return false;
  if (id !== 'forgeCap') forgeSaveOpts();
  return true;
}
function forgeInput(e) {
  if (e.target.id === 'forgeSearch') {
    fst.q = e.target.value;
    renderGuns();
    return true;
  }
  if (e.target.id === 'forgeCap') {
    // while dragging only the label follows; the chart is redrawn when the slider is let go ('change')
    const b = document.querySelector('label[for="forgeCap"] b');
    if (b) b.textContent = rub(+e.target.value);
    return true;
  }
  return false;
}
