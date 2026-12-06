'use strict';
// The build generator's search (gunforge.js), with no page state: it gets everything it needs in one plain object, so
// it runs the same on the page and in a Web Worker. As a worker it runs the search wider and wider, sending each
// pass's best builds back, until it has gone through every width, the time is up or the page stops it.
//
// Bottom up over the slot tree: every slot keeps a list of the best ways to fill it (a way that another, no dearer
// one beats on ergonomics and recoil is dropped), and a gun or part combines its slots' lists. A list longer than the
// width keeps the best few on each measure and a spread of the rest, so a wider pass finds builds a narrower one
// missed. Parts that conflict are never put together. Conditions (a suppressor, a kind of sight, a tactical device,
// forced parts) are flags, so a way that meets a condition is never dropped for one that doesn't.

const FORGE_SIGHT_CATS = { collimators: 'close', 'compact-collimators': 'close', 'assault-scopes': 'mid', 'special-purpose-sights': 'long' };
const FORGE_TAC_CATS = new Set(['tactical-combo-devices', 'flashlights', 'laser-aiming-modules']);
const FORGE_LATE = 'forge: past the deadline';
const forgeSightClass = (m) => (m?.cat === 'optics' ? ((m.zoom || 0) > 4 ? 'long' : 'mid') : FORGE_SIGHT_CATS[m?.cat] || null);

// A strict pass lets a way replace another only if it clashes with no more than that one; a loose pass (inp.loose)
// ignores clashes when comparing, so it gets wide much faster but can miss builds whose parts are picky.
// inp: { loose, gun: { ergo, slots }, tree, locks: [slot paths], blocked: [ids], mods: { id: part }, price: { id: number|null },
//   base: { id: handbook price of a part nobody sells },
//   opt: { sup, sight, tac, buyable, weight, barrel, mag, forced } }  ->  { front: [ways], steps }
// A way: { e, r, c, w, f, n (parts that can't be bought), ids, t (the build tree) }
function forgeCore(inp, K) {
  const o = inp.opt;
  const M = inp.mods;
  const mod = (id) => M[id];
  const forced = (o.forced || []).filter((id) => mod(id));
  const need = (o.sup === 'yes' ? 1 : 0) | (['close', 'mid', 'long'].includes(o.sight) ? 2 : 0) | (o.tac ? 4 : 0) | forced.reduce((m, _, i) => m | (8 << i), 0) | (o.barrel ? 8 << forced.length : 0);
  const forcedIdx = new Map(forced.map((id, i) => [id, i]));
  if (o.barrel) forcedIdx.set(o.barrel, forced.length);
  const locks = new Set(inp.locks || []);
  const blocked = new Set(inp.blocked || []);
  const memo = new Map();
  const lockedUnder = (path) => [...locks].some((l) => !path || l.startsWith(path + '/'));
  const currentAt = (path) => {
    let t = inp.tree;
    let n = null;
    for (const s of path.split('/')) {
      n = t?.[s];
      t = n?.k;
    }
    return n?.id || null;
  };
  const bitsOf = (id) => {
    const m = mod(id);
    let b = 0;
    if (m.sup) b |= 1;
    if (forgeSightClass(m) && forgeSightClass(m) === o.sight) b |= 2;
    if (FORGE_TAC_CATS.has(m.cat)) b |= 4;
    if (forcedIdx.has(id)) b |= 8 << forcedIdx.get(id);
    return b;
  };
  const excluded = (id) => {
    const m = mod(id);
    if (blocked.has(id)) return true;
    if (o.sup === 'no' && m.sup) return true;
    if (o.sight === 'none' && forgeSightClass(m)) return true;
    return false;
  };
  const priceOf = (id) => (id in inp.price ? inp.price[id] : null);
  // What a way can still clash with: its parts (and slots) that some other part rules out ('h:' + id), and what it
  // rules out on this gun ('b:' + id). A better way may only replace one whose clashes include all of its own: otherwise
  // the better one could be the one that doesn't fit next to the rest of the build.
  const reach = new Set(Object.keys(M));
  const targets = new Set();
  for (const m of Object.values(M)) {
    for (const sl of m.slots || []) reach.add(sl.id);
    for (const x of m.conf || []) targets.add(x);
    for (const x of m.cslots || []) targets.add(x);
  }
  for (const sl of inp.gun.slots || []) reach.add(sl.id);
  const sigs = new WeakMap();
  const sigOf = (x) => {
    let g = sigs.get(x);
    if (!g) {
      g = new Set();
      for (const h of x.has) if (targets.has(h)) g.add('h:' + h);
      for (const b of x.bad) if (reach.has(b)) g.add('b:' + b);
      sigs.set(x, g);
    }
    return g;
  };
  const within = (a, b) => {
    if (inp.loose) return true; // a loose pass: conflicts ignored, quick and wide
    const sa = sigOf(a);
    if (!sa.size) return true;
    const sb = sigOf(b);
    if (sa.size > sb.size) return false;
    for (const v of sa) if (!sb.has(v)) return false;
    return true;
  };
  let steps = 0;
  const checkLate = () => {
    if (inp.deadline && Date.now() > inp.deadline) throw new Error(FORGE_LATE);
  };
  const prune = (list) => {
    const groups = new Map();
    for (const x of list) {
      if (!groups.has(x.f)) groups.set(x.f, []);
      groups.get(x.f).push(x);
    }
    const out = [];
    for (const g of groups.values()) {
      g.sort((a, b) => a.c - b.c || b.e - a.e || a.r - b.r || a.w - b.w);
      const front = [];
      let seen = 0;
      for (const x of g) {
        if ((++seen & 255) === 0) checkLate();
        if (!front.some((f) => f.e >= x.e && f.r <= x.r && (!o.weight || f.w <= x.w) && within(f, x))) front.push(x);
      }
      if (front.length <= K * 3) {
        out.push(...front);
        continue;
      }
      const pick = new Set();
      const top = (cmp) => [...front].sort(cmp).slice(0, K).forEach((x) => pick.add(x));
      top((a, b) => a.r - b.r || b.e - a.e);
      top((a, b) => b.e - a.e || a.r - b.r);
      top((a, b) => b.e - b.r - (a.e - a.r));
      if (o.weight) top((a, b) => a.w - b.w);
      // and the best ones that can't clash with anything, so a build is still possible whatever goes next to them
      const clean = inp.loose ? [] : front.filter((x) => !sigOf(x).size);
      [...clean].sort((a, b) => b.e - b.r - (a.e - a.r)).slice(0, K).forEach((x) => pick.add(x));
      [...clean].sort((a, b) => a.r - b.r || b.e - a.e).slice(0, K).forEach((x) => pick.add(x));
      const step = front.length / K;
      for (let i = 0; i < K; i++) pick.add(front[Math.floor(i * step)]);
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
          // a pass that runs past the deadline stops here; the worker keeps what earlier passes found
          if ((++steps & 8191) === 0) checkLate();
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
    const m = mod(id);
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
    const fixed = (locks.has(path) || lockedUnder(path) || (isMag && !o.mag)) && !!cur;
    let ids;
    if (fixed) ids = [cur];
    else {
      ids = s.ok.filter((id) => mod(id) && !excluded(id));
      if (isMag && o.mag) ids = ids.filter((id) => String(mod(id).cap) === String(o.mag));
      // the chosen barrel is the only one for a barrel slot it fits
      if (o.barrel && s.ok.includes(o.barrel)) ids = ids.filter((id) => id === o.barrel || mod(id).cat !== 'barrels');
    }
    // a gun without a magazine doesn't fire, so the magazine slot is never left empty (an empty one beats every magazine on ergonomics)
    const out = !fixed && !s.req && !isMag ? [{ ...EMPTY }] : [];
    for (const id of ids) {
      if (!mod(id)) continue;
      let price = priceOf(id);
      let nb = 0;
      if (price == null) {
        if (o.buyable && !fixed) continue; // can't be bought
        price = inp.base?.[id] || 0; // counted at its handbook price, and marked
        nb = 1;
      }
      for (const w of partWays(id, path)) out.push({ ...w, c: w.c + price, n: w.n + nb, has: [...w.has, s.id], node: { id, k: w.t } });
    }
    return prune(out);
  };
  const ways = fillSlots(inp.gun.slots, '').filter((x) => (x.f & need) === need);
  const front = forgeFront(inp.gun.ergo, ways, o.weight).map(({ e, r, c, w, f, n, ids, t }) => ({ e, r, c, w, f, n, ids, t }));
  return { front, steps };
}

// The best builds of a list: none other is at least as good on capped ergonomics, recoil and price (and weight)
function forgeFront(gunErgo, ways, weight) {
  const erg = (x) => Math.min(100, (gunErgo || 0) + x.e);
  const list = [...ways].sort((a, b) => a.c - b.c || erg(b) - erg(a) || a.r - b.r);
  const front = [];
  for (const x of list) if (!front.some((f) => erg(f) >= erg(x) && f.r <= x.r && (!weight || f.w <= x.w))) front.push(x);
  return front;
}

// As a worker: { inp, plan: [{ k (width), strict }], until (ms timestamp), slowMs } -> { start: i } before each pass,
// one { k, strict, front, steps, ms } after it, then { done: true, late }. A pass still running at `until` stops
// there (late). After a pass that took over slowMs, no wider pass of the same kind is started.
if (typeof window === 'undefined' && typeof self !== 'undefined') {
  self.onmessage = (ev) => {
    const { inp, plan, until, slowMs } = ev.data;
    const slow = {};
    let late = false;
    for (let i = 0; i < plan.length && !late; i++) {
      const p = plan[i];
      if (Date.now() > until) break;
      if (slow[p.strict]) continue;
      self.postMessage({ start: i });
      const t0 = Date.now();
      let r;
      try {
        r = forgeCore({ ...inp, loose: !p.strict, deadline: until }, p.k);
      } catch (err) {
        if (err?.message === FORGE_LATE) {
          late = true;
          break;
        }
        self.postMessage({ error: String(err?.message || err) });
        return;
      }
      const ms = Date.now() - t0;
      self.postMessage({ k: p.k, strict: p.strict, front: r.front, steps: r.steps, ms });
      if (ms > slowMs) slow[p.strict] = true;
    }
    self.postMessage({ done: true, late });
  };
}
