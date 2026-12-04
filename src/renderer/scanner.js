'use strict';
/* global tq, idb, loadItemDb, IS_MAIN, itemOf, T */
// Eşya tanıma (arayüz tarafı, sadece ana pencerede çalışır).
// 1) İmlecin altındaki eşyanın sınırını bul: Tarkov'da eşyaların arasında 1 px'lik gri-mavi çizgi var,
//    çok hücreli bir eşyanın içinde çizgi yok. 2) Boyuta (w×h hücre, döndürülmüş olabilir) göre adayları süz.
// 3) tarkov.dev ızgara resimleriyle normalleştirilmiş benzerlik (NCC) karşılaştır.
// Görüntü sadece bellekte işlenir; diske yazılmaz, gönderilmez.

const SC_CELL = 16; // özellik çözünürlüğü: hücre başına 16×16 gri
const SC_CCELL = 4; // renk: hücre başına 4×4 RGB
const scIdx = { items: new Map(), building: null, done: 0, total: 0, loaded: false, error: null };

// ---------- özellik çıkarma ----------
function scFeatures(source, sx, sy, sw, sh, w, h) {
  const gw = w * SC_CELL;
  const gh = h * SC_CELL;
  const cv = new OffscreenCanvas(gw, gh);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(source, sx, sy, sw, sh, 0, 0, gw, gh);
  const d = cx.getImageData(0, 0, gw, gh).data;
  const g = new Uint8Array(gw * gh);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  const cw = w * SC_CCELL;
  const ch = h * SC_CCELL;
  const cv2 = new OffscreenCanvas(cw, ch);
  const c2 = cv2.getContext('2d', { willReadFrequently: true });
  c2.imageSmoothingQuality = 'high';
  c2.drawImage(source, sx, sy, sw, sh, 0, 0, cw, ch);
  const d2 = c2.getImageData(0, 0, cw, ch).data;
  const c = new Uint8Array(cw * ch * 3);
  for (let i = 0, j = 0; j < c.length; i += 4, j += 3) {
    c[j] = d2[i];
    c[j + 1] = d2[i + 1];
    c[j + 2] = d2[i + 2];
  }
  return { w, h, g, c };
}

// Ağırlık maskesi: sağ alt (yığın sayısı, FiR işareti) ve sol alt (kilit/işaret) değişken → az ağırlık
function scWeights(w, h, cell) {
  const W = w * cell;
  const H = h * cell;
  const m = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const bottom = y >= H - cell * 0.32;
      m[y * W + x] = bottom ? 0.25 : 1;
    }
  return m;
}
const scWCache = new Map();
const scW = (w, h, cell, ch = 1) => {
  const k = `${w}x${h}x${cell}x${ch}`;
  if (!scWCache.has(k)) {
    const base = scWeights(w, h, cell);
    if (ch === 1) scWCache.set(k, base);
    else {
      const m = new Float32Array(base.length * ch);
      for (let i = 0; i < base.length; i++) for (let c = 0; c < ch; c++) m[i * ch + c] = base[i];
      scWCache.set(k, m);
    }
  }
  return scWCache.get(k);
};

// Ağırlıklı normalleştirilmiş çapraz korelasyon (−1…1); parlaklık/kontrast farkına dayanıklı
function scNcc(a, b, wt) {
  let sw = 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < a.length; i++) {
    sw += wt[i];
    ma += wt[i] * a[i];
    mb += wt[i] * b[i];
  }
  ma /= sw;
  mb /= sw;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += wt[i] * x * y;
    da += wt[i] * x * x;
    db += wt[i] * y * y;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

// Saat yönünde 90° döndür (w×h → h×w)
function scRotate(f, ch, cell) {
  const W = f.w * cell;
  const H = f.h * cell;
  const src = ch === 1 ? f.g : f.c;
  const out = new Uint8Array(src.length);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const nx = H - 1 - y;
      const ny = x;
      for (let k = 0; k < ch; k++) out[(ny * H + nx) * ch + k] = src[(y * W + x) * ch + k];
    }
  return out;
}

// ---------- index (tarkov.dev ızgara resimleri → özellik) ----------
const scB64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const scUnB64 = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

async function scLoadIndex() {
  if (scIdx.loaded) return;
  scIdx.loaded = true;
  const d = await tq.scanIndexLoad().catch(() => null);
  if (d?.v === 1 && d.cell === SC_CELL && d.items)
    for (const [id, x] of Object.entries(d.items)) scIdx.items.set(id, { w: x.w, h: x.h, g: scUnB64(x.g), c: scUnB64(x.c) });
}
async function scSaveIndex() {
  const items = {};
  for (const [id, f] of scIdx.items) items[id] = { w: f.w, h: f.h, g: scB64(f.g), c: scB64(f.c) };
  await tq.scanIndexSave({ v: 1, cell: SC_CELL, at: Date.now(), items });
}

function scEnsureIndex() {
  if (scIdx.building) return scIdx.building;
  scIdx.building = (async () => {
    await scLoadIndex();
    if (!idb.data) await loadItemDb(false);
    const todo = Object.entries(idb.data.items)
      .filter(([id, it]) => it.grid && !scIdx.items.has(id))
      .map(([id]) => id);
    scIdx.total = todo.length;
    scIdx.done = 0;
    let sinceSave = 0;
    for (let i = 0; i < todo.length; i += 64) {
      const batch = await tq.scanIcons(todo.slice(i, i + 64));
      for (const { id, buf } of batch) {
        scIdx.done++;
        if (!buf) continue;
        try {
          const bmp = await createImageBitmap(new Blob([buf], { type: 'image/webp' }));
          const it = idb.data.items[id];
          // ızgara resminin 1 px'lik çerçevesini at
          scIdx.items.set(id, scFeatures(bmp, 1, 1, bmp.width - 2, bmp.height - 2, it.w, it.h));
          bmp.close();
        } catch {}
      }
      if ((sinceSave += batch.length) >= 640) {
        sinceSave = 0;
        await scSaveIndex();
      }
    }
    if (todo.length) await scSaveIndex();
    scIdx.total = 0;
  })().catch((e) => {
    scIdx.error = e.message;
  });
  return scIdx.building;
}
const scIndexStatus = () => ({ ready: scIdx.items.size > 0 && !scIdx.total, size: scIdx.items.size, done: scIdx.done, total: scIdx.total, error: scIdx.error });

// ---------- eşya sınırı bulma ----------
function scLum(d, i) {
  return (d[i + 2] * 77 + d[i + 1] * 150 + d[i] * 29) >> 8; // BGRA
}
// (x,y) ince açık gri çizgi pikseli mi? axis 'v' = dikey çizgi (yanları x±2), 'h' = yatay (y±2)
function scIsLine(img, x, y, axis) {
  const { w, h, data: d } = img;
  if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) return false;
  const i = (y * w + x) * 4;
  const r = d[i + 2];
  const g = d[i + 1];
  const b = d[i];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  if (mx - mn > 26) return false;
  const l = scLum(d, i);
  if (l < 50 || l > 170) return false;
  const o = axis === 'v' ? 2 * 4 : 2 * w * 4;
  return l - Math.max(scLum(d, i - o), scLum(d, i + o)) >= 12;
}
function scLineFrac(img, fixed, from, to, axis) {
  let n = 0;
  let k = 0;
  for (let t = Math.round(from); t <= Math.round(to); t++) {
    n++;
    if (axis === 'v' ? scIsLine(img, fixed, t, 'v') : scIsLine(img, t, fixed, 'h')) k++;
  }
  return n ? k / n : 0;
}
// İmleçten bir yöne doğru "çizgi" adaylarını topla (eşya resminin içindeki çizgiler de çıkabilir)
function scEdges(img, px, py, S, dir) {
  const span = S * 0.22;
  const max = S * 6.2;
  const out = [];
  for (let t = 0; t < max && out.length < 6; t++) {
    let pos;
    let f;
    if (dir === 'L' || dir === 'R') {
      pos = dir === 'L' ? px - t : px + t;
      if (pos < 2 || pos >= img.w - 2) break;
      f = scLineFrac(img, pos, py - span, py + span, 'v');
    } else {
      pos = dir === 'U' ? py - t : py + t;
      if (pos < 2 || pos >= img.h - 2) break;
      f = scLineFrac(img, pos, px - span, px + span, 'h');
    }
    if (f >= 0.7 && !out.some((o) => Math.abs(o - pos) <= 2)) out.push(pos);
  }
  return out;
}
// Aday çiftten hücre sayısı: ızgaraya ±3 px içinde oturmalı
function scCells(a, b, S) {
  const n = Math.round((b - a) / S);
  return n >= 1 && n <= 6 && Math.abs(b - a - n * S) <= 3 + n * 0.6 ? n : 0;
}
// Kutunun dört kenarı da baştan sona çizgi mi? (eşya resmindeki kısa çizgileri eler)
function scVerify(img, L, R, U, D) {
  const m = 4;
  return (
    scLineFrac(img, L, U + m, D - m, 'v') >= 0.72 &&
    scLineFrac(img, R, U + m, D - m, 'v') >= 0.72 &&
    scLineFrac(img, U, L + m, R - m, 'h') >= 0.72 &&
    scLineFrac(img, D, L + m, R - m, 'h') >= 0.72
  );
}
function scBounds(img, px, py, S) {
  const Ls = scEdges(img, px, py, S, 'L');
  const Rs = scEdges(img, px, py, S, 'R');
  const Us = scEdges(img, px, py, S, 'U');
  const Ds = scEdges(img, px, py, S, 'D');
  const boxes = [];
  for (const L of Ls)
    for (const R of Rs) {
      const w = scCells(L, R, S);
      if (!w) continue;
      for (const U of Us)
        for (const D of Ds) {
          const h = scCells(U, D, S);
          if (h) boxes.push({ L, R, U, D, w, h });
        }
    }
  boxes.sort((a, b) => a.w * a.h - b.w * b.h); // en küçük geçerli kutu
  for (const b of boxes) if (scVerify(img, b.L, b.R, b.U, b.D)) return b;
  return boxes.length ? { ...boxes[0], bad: true } : null;
}

// ---------- tanıma ----------
async function scRecognize(p) {
  await scEnsureIndex();
  const img = { w: p.w, h: p.h, data: p.data };
  const b = scBounds(img, p.px, p.py, p.S);
  if (!b || b.bad) return { ok: false, error: T('İmlecin altında eşya kenarı bulunamadı (envanter / depo ızgarasında bir eşyanın üstünde olmalı)'), bounds: b };
  // BGRA → RGBA canvas
  const rgba = new Uint8ClampedArray(p.w * p.h * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = p.data[i + 2];
    rgba[i + 1] = p.data[i + 1];
    rgba[i + 2] = p.data[i];
    rgba[i + 3] = 255;
  }
  const cv = new OffscreenCanvas(p.w, p.h);
  cv.getContext('2d').putImageData(new ImageData(rgba, p.w, p.h), 0, 0);
  return scClassify(cv, b, p.S, p.debug);
}

// Kutusu bilinen bir eşyayı (b: L,R,U,D, w×h hücre) index'le karşılaştır. Kit kontrolü de kullanır.
const scStripCache = new Map(); // `${id}|${n}` → tarkov.dev resminin kısa ad şeridi
async function scClassify(cv, b, S, debug) {
  const f = scFeatures(cv, b.L + 1, b.U + 1, b.R - b.L - 1, b.D - b.U - 1, b.w, b.h);
  const rot = b.w !== b.h ? { w: b.h, h: b.w, g: null, c: null } : null;
  const scores = [];
  const wg = scW(b.w, b.h, SC_CELL);
  const wc = scW(b.w, b.h, SC_CCELL, 3);
  for (const [id, it] of scIdx.items) {
    let s = -2;
    if (it.w === b.w && it.h === b.h) s = 0.72 * scNcc(f.g, it.g, wg) + 0.28 * scNcc(f.c, it.c, wc);
    else if (rot && it.w === b.h && it.h === b.w) {
      // döndürülmüş eşya: index'teki resmi saat yönünde çevir, yakalananla karşılaştır
      const g = scRotate(it, 1, SC_CELL);
      const c = scRotate(it, 3, SC_CCELL);
      s = 0.72 * scNcc(f.g, g, wg) + 0.28 * scNcc(f.c, c, wc) - 0.02;
    }
    if (s > -2) scores.push([id, s]);
  }
  scores.sort((a, z) => z[1] - a[1]);
  // 2. aşama: en iyi 10 adayı sağ üstteki kısa ad yazısıyla yeniden sırala (aynı görünen kutular, anahtarlar…)
  const pre = scores.slice(0, 10);
  // Sağ üst kısa ad şeridi → beyaz yazı pikselleri (ikili). Arka plan ve simge parçaları elenir.
  const SW = 64;
  const SH = 16;
  const strip = (src, x0, y0, cellPx, n, itemW) => {
    const sw = cellPx * n;
    const sh = cellPx * 0.25;
    const sx = x0 + itemW - sw;
    const out = new OffscreenCanvas(n * SW, SH);
    const cx = out.getContext('2d', { willReadFrequently: true });
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(src, sx, y0, sw, sh, 0, 0, n * SW, SH);
    const d = cx.getImageData(0, 0, n * SW, SH).data;
    const g = new Uint8Array(n * SW * SH);
    // Uyarlanır eşik: kilitli/kullanımdaki eşyaların yazısı soluk gri olur
    let top = 0;
    for (let i = 0; i < d.length; i += 4) {
      const mx = Math.max(d[i], d[i + 1], d[i + 2]);
      if (mx - Math.min(d[i], d[i + 1], d[i + 2]) < 45 && mx > top) top = mx;
    }
    const th = Math.max(95, top * 0.78);
    for (let i = 0, j = 0; j < g.length; i += 4, j++) {
      const mx = Math.max(d[i], d[i + 1], d[i + 2]);
      const mn = Math.min(d[i], d[i + 1], d[i + 2]);
      g[j] = mx >= th && mx - mn < 45 ? 1 : 0;
    }
    return { n, w: n * SW, g };
  };
  // İki ikili şeridin en iyi örtüşmesi (±3 px yatay, ±2 px dikey kayma): Dice katsayısı 0…1
  const dice = (a, r) => {
    let best = 0;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        let inter = 0;
        let sa = 0;
        let sr = 0;
        for (let y = 0; y < SH; y++)
          for (let x = 0; x < a.w; x++) {
            const va = a.g[y * a.w + x];
            const yy = y + dy;
            const xx = x + dx;
            const vr = yy >= 0 && yy < SH && xx >= 0 && xx < a.w ? r.g[yy * a.w + xx] : 0;
            sa += va;
            sr += vr;
            if (va && vr) inter++;
          }
        if (sa + sr) best = Math.max(best, (2 * inter) / (sa + sr));
      }
    return best;
  };
  try {
    const need = pre.filter(([id]) => !scStripCache.has(`${id}|${Math.min(2, b.w, scIdx.items.get(id).w)}`)).map(([id]) => id);
    const bytes = need.length ? await tq.scanIcons(need) : [];
    const cell = S;
    for (const row of pre) {
      const it = scIdx.items.get(row[0]);
      const n = Math.min(2, b.w, it.w);
      const ck = `${row[0]}|${n}`;
      let r = scStripCache.get(ck);
      if (!r) {
        const by = bytes.find((x) => x.id === row[0])?.buf;
        if (!by) continue;
        const bmp = await createImageBitmap(new Blob([by], { type: 'image/webp' }));
        r = strip(bmp, 1, 1, 64, n, bmp.width - 2);
        bmp.close();
        if (scStripCache.size > 3000) scStripCache.clear();
        scStripCache.set(ck, r);
      }
      const a = strip(cv, b.L + 1, b.U + 1, cell, n, b.R - b.L - 1);
      const s2 = dice(a, r);
      row.push(s2);
      row[1] = 0.5 * row[1] + 0.5 * s2;
    }
    pre.sort((a, z) => z[1] - a[1]);
  } catch {}
  const top = pre.slice(0, 6);
  if (!top.length) return { ok: false, error: T('{w}×{h} boyutunda eşya yok', { w: b.w, h: b.h }), bounds: b };
  const [best, sc] = top[0];
  const margin = top[1] ? sc - top[1][1] : 1;
  let dbg = null;
  if (debug) {
    const o = new OffscreenCanvas(b.R - b.L + 1, b.D - b.U + 1);
    o.getContext('2d').drawImage(cv, b.L, b.U, o.width, o.height, 0, 0, o.width, o.height);
    const bl = await o.convertToBlob({ type: 'image/png' });
    dbg = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(bl); });
  }
  return {
    dbg,
    top: top.map(([id, s, s2]) => ({ id, name: itemOf(id)?.name, short: itemOf(id)?.short, s: +s.toFixed(3), strip: s2 == null ? null : +s2.toFixed(3) })),
    ok: sc >= 0.5 || (sc >= 0.4 && margin >= 0.03),
    id: best,
    score: +sc.toFixed(3),
    margin: +margin.toFixed(3),
    alts: top.slice(1).map(([id, s]) => ({ id, score: +s.toFixed(3) })),
    bounds: b,
    error: sc >= 0.5 || (sc >= 0.4 && margin >= 0.03) ? null : T('Emin değilim; en yakın tahminler listede'),
  };
}

function initScanner() {
  if (!IS_MAIN) return;
  tq.onScanImage(async (p) => {
    let r;
    try {
      r = await scRecognize(p);
    } catch (e) {
      r = { ok: false, error: e.message };
    }
    if (r.ok && r.id) r.name = itemOf(r.id)?.name;
    tq.scanResult({ reqId: p.reqId, ...r });
  });
  // Index'i arka planda hazırla (ilk seferde ~5000 küçük resim iner; sonra diskten)
  setTimeout(() => scEnsureIndex(), 15000);
}
initScanner();
