'use strict';
/* global forgeCore, forgeFront, FORGE_TAC_CATS, forgeSightClass, gs, esc, toast, page, T, fmtNum, rub, fold, gunMod, partName, partImg, gunPrice, getBuild, setBuild, buildStats, presetBuild, gunLocks, gunSave, renderGuns, cloneTree, nodeAt, gunAmmo, calName */
// Build generator for the Guns page (guns.js): finds the best builds for a gun on ergonomics, recoil and price.
// The search itself is in forgecore.js. It runs in a Web Worker, wider and wider, and every pass's builds are merged
// into one list of the best, so the chart fills in while the page stays usable. Runs on this computer only, from the
// same data as the builder.

const FG = { k: 10 }; // width of the quick search on the page (forgeSearch)
// The worker's passes, quick ones first: strict passes find builds of picky parts, loose ones get wide fast
const FORGE_PLAN = [
  { k: 10, strict: true },
  { k: 10, strict: false },
  { k: 25, strict: false },
  { k: 60, strict: false },
  { k: 25, strict: true },
  { k: 150, strict: false },
  { k: 400, strict: false },
  { k: 1000, strict: false },
  { k: 2500, strict: false },
];
const FORGE_MAX_MS = 120000; // the worker starts no new pass after this long
const FORGE_SLOW_MS = 8000; // nor a wider pass of a kind after one that took this long (the next is a few times slower)

const FOPT_DEF = { sup: 'any', sight: 'any', tac: false, buyable: true, weight: false, barrel: '', mag: '', forced: [] };
const fopt = Object.assign({ ...FOPT_DEF, forced: [] }, JSON.parse(localStorage.getItem('gunForge') || '{}'));
// conditions left from an earlier search (shown with a Reset button)
const forgeCustom = () => Object.keys(FOPT_DEF).some((k) => (k === 'forced' ? fopt.forced.length : String(fopt[k]) !== String(FOPT_DEF[k])));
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

// Everything the search needs, as one plain object (it also goes to the worker): the parts that fit the gun with what
// they do, and their prices by the page's settings (parts the gun is sold with are free when it's bought with them)
function forgeData(gun, tree) {
  const def = new Set(gun.preset || []);
  const mods = {};
  const price = {};
  const base = {}; // the handbook price, for parts nobody sells (counted when "only parts you can buy" is off)
  for (const id of gunReach(gun)) {
    const m = gunMod(id);
    mods[id] = { ergo: m.ergo, rm: m.rm, weight: m.weight, slots: m.slots, conf: m.conf, cslots: m.cslots, sup: m.sup, zoom: m.zoom, cat: m.cat, cap: m.cap };
    price[id] = gs.buyGun && def.has(id) ? 0 : (gunPrice(id)?.price ?? null);
    if (price[id] == null) base[id] = itemOf(id)?.basePrice || 0;
  }
  return { gun: { ergo: gun.ergo, slots: gun.slots }, tree, locks: gunLocks(gun), blocked: [...gs.blocked], mods, price, base, opt: { ...fopt, forced: [...fopt.forced] } };
}
// One quick pass on the page
function forgeSearch(gun, tree) {
  const t0 = performance.now();
  const r = forgeCore({ ...forgeData(gun, tree), loose: true }, FG.k);
  return { ...r, ms: Math.round(performance.now() - t0), rounds: 1 };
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
// Ergonomics across, vertical recoil up, price as colour. Both axes fit the builds shown, so they spread over the
// whole chart. The line is the best recoil there is for each ergonomics within the budget; the picks are numbered.
function forgeChart(gun, shown, lo, hi, picks) {
  const st = shown.map((o) => buildStats(gun, o.t));
  const nice = (span) => [1, 2, 5, 10, 20, 25, 50, 100].find((n) => span / n <= 6) || 200;
  const rs = st.map((x) => x.rv);
  const es = st.map((x) => x.ergo);
  const ys = nice(Math.max(...rs) - Math.min(...rs));
  const rmin = Math.floor(Math.min(...rs) / ys) * ys;
  const rmax = Math.max(rmin + ys, Math.ceil(Math.max(...rs) / ys) * ys);
  const xs = nice(Math.max(...es) - Math.min(...es));
  const emin = Math.max(0, Math.floor(Math.min(...es) / xs) * xs);
  const emax = Math.min(100, Math.max(emin + xs, Math.ceil(Math.max(...es) / xs) * xs));
  const xOf = (e) => ((e - emin) / (emax - emin)) * 94 + 3;
  const yOf = (r) => ((r - rmin) / (rmax - rmin)) * 90 + 5; // low recoil at the bottom
  const ticks = (from, to, step) => {
    const out = [];
    for (let v = from; v <= to + 1e-9; v += step) out.push(v);
    return out;
  };
  const pickNo = new Map(picks.map((p, i) => [p.way, i + 1]));
  // the frontier: going right (more ergonomics), keep a build only if it has less recoil than every build with more ergonomics
  const byE = st.map((x, i) => ({ e: x.ergo, r: x.rv, i })).sort((p, q) => q.e - p.e || p.r - q.r);
  const line = [];
  let best = Infinity;
  for (const p of byE) if (p.r < best) (best = p.r), line.push(p);
  line.reverse();
  const path = line.map((p, i) => `${i ? 'L' : 'M'}${xOf(p.e).toFixed(2)},${(100 - yOf(p.r)).toFixed(2)}`).join('');
  // dear builds drawn first, so the cheap ones on top stay visible; picks and the selected one last
  const order = shown.map((o, i) => i).sort((i, j) => (pickNo.has(shown[i]) || shown[i] === fst.sel) - (pickNo.has(shown[j]) || shown[j] === fst.sel) || shown[j].c - shown[i].c);
  const pts = order
    .map((i) => {
      const o = shown[i];
      const s = st[i];
      const t = (o.c - lo) / Math.max(1, hi - lo);
      const n = pickNo.get(o);
      const tip = T('Ergo {e} · tepme {r}/{h} · {price} · {n} parça', { e: s.ergo, r: s.rv, h: s.rh, price: rub(o.c), n: o.ids.length });
      return `<button class="fg-pt ${n ? 'pick' : ''} ${o === fst.sel ? 'sel' : ''}" style="left:${xOf(s.ergo)}%;bottom:${yOf(s.rv)}%;--c:${costColor(t)}" data-fsel="${i}" data-tip="${esc(tip)}" aria-pressed="${o === fst.sel}" aria-label="${esc(tip)}">${n || ''}</button>`;
    })
    .join('');
  return `<div class="fg-chart">
    <div class="fg-area">
      <span class="fg-ytitle" aria-hidden="true">${esc(T('Dikey tepme'))}</span>
      <div class="fg-yax" aria-hidden="true">${ticks(rmin, rmax, ys).map((r) => `<span style="bottom:${yOf(r)}%">${r}</span>`).join('')}</div>
      <div class="fg-plot">
        ${ticks(rmin, rmax, ys).map((r) => `<i class="fg-hgrid" style="bottom:${yOf(r)}%"></i>`).join('')}${ticks(emin, emax, xs).map((e) => `<i class="fg-grid" style="left:${xOf(e)}%"></i>`).join('')}
        <svg class="fg-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${path}"/></svg>
        ${pts}
      </div>
      <span></span>
      <div class="fg-xax" aria-hidden="true">${ticks(emin, emax, xs).map((e) => `<span style="left:${xOf(e)}%">${e}</span>`).join('')}</div>
    </div>
    <div class="fg-under">
      <span class="fg-xtitle">${esc(T('Ergonomi'))} →</span>
      <span class="fg-hover muted small" aria-live="off">${esc(T('Bir noktanın üstüne gel: değerleri burada; tıkla: aşağıda silahın üstünde.'))}</span>
      <div class="fg-legend"><span>${rub(lo)}</span><i style="background:linear-gradient(90deg,${costColor(0)},${costColor(0.5)},${costColor(1)})"></i><span>${rub(hi)}</span></div>
    </div>
  </div>`;
}
// Every build on the chart as a table, cheapest first
function forgeAllHtml(gun, shown, picks) {
  const pickNo = new Map(picks.map((p, i) => [p.way, i + 1]));
  const rows = shown
    .map((o, i) => ({ o, i, s: buildStats(gun, o.t) }))
    .sort((a, b) => a.o.c - b.o.c)
    .map(({ o, i, s }) => `<tr class="${o === fst.sel ? 'on' : ''}"><td>${pickNo.get(o) ? `<span class="fg-no">${pickNo.get(o)}</span>` : ''}</td><td class="num">${s.ergo}</td><td class="num">${s.rv} <span class="muted">/ ${s.rh}</span></td><td class="num">${o.ids.length}${o.n ? ` <span class="bad small" title="${esc(T('{n} parça satılmıyor', { n: o.n }))}">(${o.n})</span>` : ''}</td><td class="num">${rub(o.c)}</td><td class="num"><button data-fsel="${i}">${esc(T('Göster'))}</button> <button data-fapply="${i}">${esc(T('Uygula'))}</button></td></tr>`)
    .join('');
  return `<details class="fg-all" ${fst.allOpen ? 'open' : ''}><summary>${esc(T('Tüm dizilimler ({n})', { n: shown.length }))}</summary>
    <div class="gb-opts"><table class="gn-table"><thead><tr><th></th><th class="num">${esc(T('Ergo'))}</th><th class="num">${esc(T('Tepme D / Y'))}</th><th class="num">${esc(T('Parçalar'))}</th><th class="num">${esc(T('Parça fiyatı'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
  </details>`;
}

// The selected build laid out on the gun, with how it compares with the build on the gun now
function forgeSelHtml(gun, picks) {
  const w = fst.sel;
  if (!w) return '';
  const ammo = gunAmmo(gun);
  const st = buildStats(gun, w.t, ammo);
  const cur = buildStats(gun, getBuild(gun), ammo);
  const bare = buildStats(gun, {}, ammo);
  const pi = picks.findIndex((p) => p.way === w);
  const name = pi >= 0 ? `${pi + 1}. ${picks[pi].label}` : T('Seçilen dizilim');
  const i = fst.shown.indexOf(w);
  return `<div class="fg-sel" aria-live="polite">
    <div class="fg-selhead"><b>${esc(name)}</b><span class="muted small">${esc(T('{n} parça · {price}', { n: w.ids.length, price: rub(w.c) }))}${w.n ? ` · <span class="bad">${esc(T('{n} parça satılmıyor', { n: w.n }))}</span>` : ''}</span>
      <span class="gb-sp"></span><button class="primary" data-fapply="${i}">${esc(T('Silaha uygula'))}</button></div>
    <div class="fg-selstats">
      ${statBar(T('Ergonomi'), st.ergo, cur.ergo, 100, true)}
      ${statBar(T('Dikey tepme'), st.rv, cur.rv, bare.rv || 1, false)}
      ${statBar(T('Yatay tepme'), st.rh, cur.rh, bare.rh || 1, false)}
      ${statBar(T('Ağırlık'), Math.round(st.weight * 100) / 100, Math.round(cur.weight * 100) / 100, Math.max(st.weight, cur.weight) * 1.2, false, ' kg')}
      <p class="muted small">${esc(T('Çizgi ve fark: silahtaki şimdiki dizilim.'))}</p>
    </div>
    ${gunLayoutHtml(gun, w.t, ammo)}
  </div>`;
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
  const live = fst.busy && fst.res?.gun === gun.id;
  if (live) {
    const r = fst.res;
    const pct = Math.round((r.rounds / FORGE_PLAN.length) * 100);
    res = `<div class="fg-loading" role="status" aria-live="polite">
      <div class="fg-lhead"><span class="fg-spin" aria-hidden="true"></span><b>${esc(T('Dizilimler hesaplanıyor…'))}</b></div>
      <div class="fg-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
      <p class="small">${esc(T('{cur}/{all}. tur çalışıyor (genişlik {k}, {kind})', { cur: r.cur + 1, all: FORGE_PLAN.length, k: FORGE_PLAN[r.cur]?.k || '—', kind: T(FORGE_PLAN[r.cur]?.strict ? 'kesin' : 'hızlı') }))} · <span class="fg-clock">${esc(T('{s} sn', { s: Math.round((performance.now() - r.t0) / 1000) }))}</span></p>
      <p class="small muted">${esc(T('{rounds} tur bitti · {steps} parça birleşimi denendi · şu ana kadar {n} en iyi dizilim', { rounds: r.rounds, steps: fmtNum(r.steps), n: r.front.length }))}</p>
      <p class="small muted">${esc(T('Arama her turda genişler; en fazla iki dakika sürer. İstersen durdur, o ana kadar bulunanlar gösterilir.'))}</p>
      <div class="row"><button data-fstop="1">${esc(T('Durdur ve sonuçları göster'))}</button></div>
    </div>`;
  }
  else if (fst.res && fst.res.gun === gun.id) {
    const all = fst.res.front;
    if (!all.length) {
      // the usual cause: no magazine of the chosen size can be bought (a gun without one doesn't fire)
      const noMag = fopt.mag && fopt.buyable && !reach.some((id) => String(gunMod(id).cap) === String(fopt.mag) && /magazine/i.test(gunMod(id).cat || '') && gunPrice(id));
      res = `<p class="bad small">${esc(noMag ? T('{n} mermilik şarjörlerden hiçbiri şu ayarlarla satın alınamıyor (seviyen ya da tüccar seviyelerin yetmiyor). Başka bir kapasite seç ya da "Sadece satın alınabilen parçalar"ı kapat.', { n: fopt.mag }) : T('Bu ayarlarla ateş eden bir dizilim bulunamadı. Bir koşulu gevşet ya da bir yasağı kaldır.'))}</p>`;
    }
    else {
      const lo = all[0].c;
      const hi = all[all.length - 1].c;
      const cap = fst.cap && fst.cap >= lo ? Math.min(fst.cap, hi) : hi;
      const shown = all.filter((o) => o.c <= cap);
      const picks = forgePicks(gun, shown);
      fst.shown = shown;
      fst.picks = picks;
      // the build shown below the chart: the one picked last, while it is still on the chart, else the first pick
      if (!shown.includes(fst.sel)) fst.sel = picks[0]?.way || null;
      res = `<div class="fg-res">
        <div class="fg-budget"><label class="small" for="forgeCap">${esc(T('En fazla'))} <b>${rub(cap)}</b></label>
          <input id="forgeCap" type="range" min="${lo}" max="${hi}" step="${Math.max(1, Math.round((hi - lo) / 200))}" value="${cap}" aria-label="${esc(T('Bütçe'))}"/>
          <span class="muted small">${rub(lo)} – ${rub(hi)}</span></div>
        <div class="fg-cols">
          ${forgeChart(gun, shown, lo, hi, picks)}
          <div class="fg-picks">${picks
            .map((p, i) => {
              const st = buildStats(gun, p.way.t);
              const on = p.way === fst.sel;
              return `<div class="fg-card ${on ? 'on' : ''}">
                <button class="fg-plabel" data-fselp="${i}" aria-pressed="${on}"><span class="fg-no">${i + 1}</span><b>${esc(p.label)}</b></button>
                <div class="fg-cnums"><span><small>${esc(T('Ergo'))}</small><b>${st.ergo}</b></span><span><small>${esc(T('Tepme'))}</small><b>${st.rv}<span class="muted"> / ${st.rh}</span></b></span><span><small>${esc(T('Fiyat'))}</small><b>${rub(p.way.c)}</b></span></div>
                ${p.way.n ? `<div class="small bad">${esc(T('{n} parça satılmıyor', { n: p.way.n }))}</div>` : ''}
                <button data-fpick="${i}">${esc(T('Uygula'))}</button>
              </div>`;
            })
            .join('')}</div>
        </div>
        ${forgeSelHtml(gun, picks)}
        ${forgeAllHtml(gun, shown, picks)}
        <p class="muted small">${esc(T('{n} dizilim gösteriliyor ({all} en iyi dizilimden). Bir noktaya tıkla, o dizilim aşağıda silahın üstünde gösterilir. {rounds} turda {steps} parça birleşimi denendi, {s} sn.', { n: shown.length, all: all.length, rounds: fst.res.rounds, steps: fmtNum(fst.res.steps), s: Math.round(fst.res.ms / 100) / 10 }))}${fst.res.late ? ` ${esc(T('Son tur iki dakika sınırına takıldı; ondan önceki turların sonuçları gösteriliyor.'))}` : ''}</p>
      </div>`;
    }
  }
  const forced = fopt.forced.filter((id) => gunMod(id));
  const blocked = gs.blocked.filter((id) => gunMod(id));
  return `<div class="gb-meta fg">
    <div class="fg-head"><b>${esc(T('Dizilim üretici'))}</b><span class="muted small">${esc(T('Ergonomi, tepme ve fiyat arasındaki en iyi dizilimleri bulur.'))}</span>${
      forgeCustom() ? `<span class="fg-reset small">${esc(T('Koşullar son aramandan kaldı'))} <button data-freset="1">${esc(T('Sıfırla'))}</button></span>` : ''
    }</div>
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
    <div class="row"><button class="primary" data-frun="1">${esc(T(fst.busy ? 'Baştan başlat' : 'Dizilimleri üret'))}</button></div>
    ${res}
  </div>`;
}

let forgeWorker = null;
let forgeTick = 0;
function forgeStop() {
  forgeWorker?.terminate();
  forgeWorker = null;
  clearInterval(forgeTick);
  fst.busy = false;
}
function forgeRun(gun) {
  forgeStop();
  const inp = forgeData(gun, getBuild(gun));
  const weight = !!fopt.weight;
  const t0 = performance.now();
  fst.res = { gun: gun.id, front: [], steps: 0, ms: 0, k: 0, rounds: 0, cur: 0, t0 };
  fst.cap = 0;
  fst.busy = true;
  const w = new Worker('forgecore.js');
  forgeWorker = w;
  const fail = (msg) => {
    forgeStop();
    toast(T('Dizilim üretilemedi: {err}', { err: msg }), { type: 'bad' });
  };
  w.onmessage = (ev) => {
    if (w !== forgeWorker) return;
    const d = ev.data;
    if (d.error) fail(d.error);
    else if (d.start != null) {
      fst.res.cur = d.start;
      fst.res.ms = Math.round(performance.now() - t0);
      if (page.current === 'guns' && document.activeElement?.id !== 'forgeCap') renderGuns();
      return;
    } else if (d.done) {
      forgeStop();
      fst.res.late = !!d.late;
    }
    else fst.res = { ...fst.res, front: forgeFront(gun.ergo, fst.res.front.concat(d.front), weight), steps: fst.res.steps + d.steps, k: d.k, rounds: fst.res.rounds + 1 };
    fst.res.ms = Math.round(performance.now() - t0);
    // don't redraw under a dragged budget slider; letting go of it redraws
    if (page.current === 'guns' && document.activeElement?.id !== 'forgeCap') renderGuns();
  };
  w.onerror = (e) => {
    fail(e.message || 'worker');
    if (page.current === 'guns') renderGuns();
  };
  // the clock on the loading panel moves every second, between passes too
  forgeTick = setInterval(() => {
    const el = document.querySelector('#page-guns .fg-clock');
    if (el) el.textContent = T('{s} sn', { s: Math.round((performance.now() - t0) / 1000) });
  }, 1000);
  w.postMessage({ inp, plan: FORGE_PLAN, until: Date.now() + FORGE_MAX_MS, slowMs: FORGE_SLOW_MS });
  renderGuns();
}
function forgeApply(gun, way, label) {
  setBuild(gun, cloneTree(way.t));
  gs.locks[gun.id] = gunLocks(gun).filter((l) => nodeAt(gs.builds[gun.id], l).parent?.[l.split('/').pop()]);
  gunSave();
  gs.btab = 'build';
  localStorage.setItem('gunBTab', 'build');
  toast(T('Uygulandı: {name}', { name: label }), { type: 'ok', ms: 1800 });
}

// Event hooks called from guns.js; each returns true when it handled the event
function forgeClick(ds, gun) {
  if (ds.frun) {
    forgeRun(gun);
    return true;
  }
  if (ds.fstop) {
    forgeStop();
    renderGuns();
    return true;
  }
  if (ds.freset) {
    Object.assign(fopt, FOPT_DEF, { forced: [] });
    forgeSaveOpts();
  } else if (ds.fopt) {
    fopt[ds.fopt] = ds.fval === 'true' ? true : ds.fval === 'false' ? false : ds.fval;
    forgeSaveOpts();
  } else if (ds.fsel != null && fst.shown?.[+ds.fsel]) {
    fst.sel = fst.shown[+ds.fsel];
    renderGuns();
    document.querySelector('#page-guns .fg-sel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return true;
  } else if (ds.fselp != null && fst.picks?.[+ds.fselp]) fst.sel = fst.picks[+ds.fselp].way;
  else if ((ds.fpick != null && fst.picks?.[+ds.fpick]) || (ds.fapply != null && fst.shown?.[+ds.fapply])) {
    const way = ds.fpick != null ? fst.picks[+ds.fpick].way : fst.shown[+ds.fapply];
    const p = fst.picks.find((x) => x.way === way);
    forgeApply(gun, way, p ? p.label : T('seçilen dizilim'));
    renderGuns();
    $('page-guns').scrollTop = 0; // the build tab, from the top
    return true;
  } else if (ds.fblock) {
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
