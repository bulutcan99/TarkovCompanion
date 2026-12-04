'use strict';
/* global scEnsureIndex, scClassify, scIdx */
// Find and recognise all items in an inventory screenshot (for the kit check).
// 1) Mark the thin grey-blue grid lines once over the whole image (vertical/horizontal) and count quickly with prefix sums.
// 2) Find item boxes from seed points spread at the cell spacing (S) (same logic as scanner.js's single-point method).
// 3) Discard empty cells and equipment slot frames, then compare each remaining box with the tarkov.dev images (scClassify).
// The image is only processed in memory.

function ksLineMaps(rgba, w, h) {
  const L = new Uint8Array(w * h);
  const G = new Uint8Array(w * h); // is it grey (small colour difference)
  for (let i = 0, j = 0; j < L.length; i += 4, j++) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    L[j] = (r * 77 + g * 150 + b * 29) >> 8;
    G[j] = Math.max(r, g, b) - Math.min(r, g, b) <= 26 ? 1 : 0;
  }
  // vp: prefix along the column (x, y) → number of vertical line pixels; hp: along the row
  const vp = new Uint32Array(w * (h + 1));
  const hp = new Uint32Array(h * (w + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const j = y * w + x;
      const l = L[j];
      let v = 0;
      let hz = 0;
      if (G[j] && l >= 50 && l <= 170 && x >= 2 && y >= 2 && x < w - 2 && y < h - 2) {
        if (l - Math.max(L[j - 2], L[j + 2]) >= 12) v = 1;
        if (l - Math.max(L[j - 2 * w], L[j + 2 * w]) >= 12) hz = 1;
      }
      vp[x * (h + 1) + y + 1] = vp[x * (h + 1) + y] + v;
      hp[y * (w + 1) + x + 1] = hp[y * (w + 1) + x] + hz;
    }
  return { w, h, L, vp, hp };
}
// line ratio of the [y0,y1] range in column x
function ksV(m, x, y0, y1) {
  y0 = Math.max(0, Math.round(y0));
  y1 = Math.min(m.h - 1, Math.round(y1));
  if (x < 0 || x >= m.w || y1 < y0) return 0;
  const b = x * (m.h + 1);
  return (m.vp[b + y1 + 1] - m.vp[b + y0]) / (y1 - y0 + 1);
}
function ksH(m, y, x0, x1) {
  x0 = Math.max(0, Math.round(x0));
  x1 = Math.min(m.w - 1, Math.round(x1));
  if (y < 0 || y >= m.h || x1 < x0) return 0;
  const b = y * (m.w + 1);
  return (m.hp[b + x1 + 1] - m.hp[b + x0]) / (x1 - x0 + 1);
}
function ksEdges(m, px, py, S, dir) {
  const span = S * 0.22;
  const max = S * 6.2;
  const out = [];
  for (let t = 0; t < max && out.length < 6; t++) {
    let pos;
    let f;
    if (dir === 'L' || dir === 'R') {
      pos = dir === 'L' ? px - t : px + t;
      if (pos < 2 || pos >= m.w - 2) break;
      f = ksV(m, pos, py - span, py + span);
    } else {
      pos = dir === 'U' ? py - t : py + t;
      if (pos < 2 || pos >= m.h - 2) break;
      f = ksH(m, pos, px - span, px + span);
    }
    if (f >= 0.7 && !out.some((o) => Math.abs(o - pos) <= 2)) out.push(pos);
  }
  return out;
}
function ksCells(a, b, S) {
  const n = Math.round((b - a) / S);
  return n >= 1 && n <= 6 && Math.abs(b - a - n * S) <= 3 + n * 0.6 ? n : 0;
}
function ksVerify(m, L, R, U, D) {
  const k = 4;
  return ksV(m, L, U + k, D - k) >= 0.72 && ksV(m, R, U + k, D - k) >= 0.72 && ksH(m, U, L + k, R - k) >= 0.72 && ksH(m, D, L + k, R - k) >= 0.72;
}
function ksBounds(m, px, py, S) {
  const Ls = ksEdges(m, px, py, S, 'L');
  const Rs = ksEdges(m, px, py, S, 'R');
  const Us = ksEdges(m, px, py, S, 'U');
  const Ds = ksEdges(m, px, py, S, 'D');
  const boxes = [];
  for (const L of Ls)
    for (const R of Rs) {
      const w = ksCells(L, R, S);
      if (!w) continue;
      for (const U of Us)
        for (const D of Ds) {
          const h = ksCells(U, D, S);
          if (h) boxes.push({ L, R, U, D, w, h });
        }
    }
  boxes.sort((a, b) => a.w * a.h - b.w * b.h);
  for (const b of boxes) if (ksVerify(m, b.L, b.R, b.U, b.D)) return b;
  return null;
}
// Is the inside of the box an empty cell? (plain dark background, no icon)
function ksEmpty(m, b) {
  const k = Math.max(4, Math.round((b.R - b.L) * 0.12));
  let n = 0;
  let s = 0;
  let s2 = 0;
  for (let y = b.U + k; y < b.D - k; y += 2)
    for (let x = b.L + k; x < b.R - k; x += 2) {
      const l = m.L[y * m.w + x];
      n++;
      s += l;
      s2 += l * l;
    }
  if (!n) return { empty: true };
  const mean = s / n;
  const sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
  return { empty: sd < 11 && mean < 70, mean, sd };
}
const ksOverlap = (a, b) => {
  const x = Math.max(0, Math.min(a.R, b.R) - Math.max(a.L, b.L));
  const y = Math.max(0, Math.min(a.D, b.D) - Math.max(a.U, b.U));
  return (x * y) / Math.min((a.R - a.L) * (a.D - a.U), (b.R - b.L) * (b.D - b.U));
};

// png: Uint8Array/ArrayBuffer. lay: result of kits:layout (S, stashX, quickY, headers, slotHits).
// → { items: [{id, score, L,U,R,D,w,h}], slots: [{id,...}], counts: {id: n}, ms }
async function kitAnalyzeImage(png, lay, onProgress) {
  const t0 = performance.now();
  await scEnsureIndex();
  const bmp = await createImageBitmap(new Blob([png], { type: 'image/png' }));
  const W = bmp.width;
  const H = bmp.height;
  const cv = new OffscreenCanvas(W, H);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0);
  bmp.close();
  const S = lay?.S || (63 * H) / 1080;
  const m = ksLineMaps(cx.getImageData(0, 0, W, H).data, W, H);
  const xMax = lay?.stashX ?? W;
  const yMax = lay?.quickY ?? H;
  const headers = (lay?.headers || []).filter((h) => h.text !== 'pockets' && !h.text.startsWith('special'));
  // 1) boxes
  const found = new Map();
  const step = Math.max(8, Math.round(S / 2));
  for (let y = Math.round(S * 0.5); y < yMax; y += step)
    for (let x = Math.round(S * 0.3); x < xMax; x += step) {
      const b = ksBounds(m, x, y, S);
      if (!b || b.R > xMax || b.D > yMax) continue;
      const key = `${Math.round(b.L / 3)}|${Math.round(b.U / 3)}|${Math.round(b.R / 3)}|${Math.round(b.D / 3)}`;
      if (!found.has(key)) found.set(key, b);
    }
  // 2) exclude empty cells and slot frames (just below the header)
  const boxes = [];
  for (const b of found.values()) {
    const e = ksEmpty(m, b);
    if (e.empty) continue;
    const slot = headers.some((h) => h.y1 <= b.U + 4 && b.U - h.y1 < S * 0.6 && h.x0 < b.R && h.x1 > b.L);
    if (slot) continue;
    const sp = lay?.specialRect; // special slots: icon is shrunk, read from the text
    if (sp && b.L >= sp.x0 && b.R <= sp.x1 && b.U >= sp.y0 && b.D <= sp.y1) continue;
    boxes.push(b);
  }
  // 3) recognise
  const items = [];
  let i = 0;
  for (const b of boxes) {
    onProgress?.(++i, boxes.length);
    const r = await scClassify(cv, b, S, false);
    // even when not sure, the best guess and alternatives are kept: the kit comparison may prefer the item in the kit
    if (r.id) items.push({ id: r.id, ok: !!r.ok, score: r.score, margin: r.margin, alts: (r.alts || []).slice(0, 4), L: b.L, U: b.U, R: b.R, D: b.D, w: b.w, h: b.h });
  }
  // Overlapping boxes: the higher-scoring one stays (lines in an item image can create fake boxes)
  items.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const it of items) if (!kept.some((k) => ksOverlap(k, it) > 0.3)) kept.push(it);
  // Items in slots (with short-name text): text lying inside a grid box is not counted
  const slots = (lay?.slotHits || []).filter((s) => !kept.some((k) => s.x0 >= k.L - 2 && s.x1 <= k.R + 2 && s.y0 >= k.U - 2 && s.y1 <= k.D + 2));
  // If the same short name was read twice (line splitting), merge the nearby ones
  const slotsU = [];
  const same = (a, b) => (a.ids || [a.id]).some((x) => (b.ids || [b.id]).includes(x));
  for (const s of slots) if (!slotsU.some((u) => same(u, s) && Math.abs(u.y0 - s.y0) < S * 0.6 && Math.abs(u.x0 - s.x0) < S * 3)) slotsU.push(s);
  return { W, H, S, boxes: boxes.length, items: kept, slots: slotsU, ms: Math.round(performance.now() - t0) };
}

// Item counts of one image. want: item ids in the kit (Set). If a box's best guess is not in the kit
// but an item in the kit is very close in score (≤0.06), the box counts as that item; uncertain guesses not in the kit are not counted.
function kitCounts(res, want) {
  const counts = {};
  for (const it of res.items) {
    let id = it.ok ? it.id : null;
    if (want && !want.has(it.id)) {
      const alt = (it.alts || []).find((a) => want.has(a.id) && a.score >= it.score - 0.06 && a.score >= 0.42);
      if (alt) id = alt.id;
    } else if (want && want.has(it.id) && it.score >= 0.42) id = it.id;
    if (id) counts[id] = (counts[id] || 0) + 1;
  }
  for (const s of res.slots) {
    const id = (want && (s.ids || []).find((x) => want.has(x))) || s.id;
    counts[id] = (counts[id] || 0) + 1;
  }
  return counts;
}

// Compare with the kit. found: {id: n} (multiple images: highest count per item)
function kitCompare(kit, found) {
  const missing = [];
  const ok = [];
  for (const x of kit?.items || []) {
    const have = found[x.id] || 0;
    (have >= x.count ? ok : missing).push({ id: x.id, need: x.count, have });
  }
  return { ok, missing };
}
