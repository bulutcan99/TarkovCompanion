'use strict';
// Eşya tanıma (ana süreç tarafı): kısayola basınca imlecin çevresinden küçük bir ekran görüntüsü alır,
// tanımayı ana pencerenin arayüzüne (canvas) yaptırır, sonucu "Eşya bul" penceresinde gösterir.
// Oyuna dokunmaz: oyun işlemine, belleğine, ağına erişmez, oyuna tuş/fare göndermez.
// Görüntü diske yazılmaz, hiçbir yere gönderilmez; sadece bellekte işlenir.
// Karşılaştırma resimleri: tarkov.dev'in herkese açık eşya ızgara resimleri (assets.tarkov.dev), diskte önbellek.
const { desktopCapturer, screen, ipcMain, nativeImage } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const ocr = require('./ocr');
const { T } = require('./i18n');

const ID_RE = /^[0-9a-f]{24}$/i;

function createScanner({ getWin, cacheDir, onResult, getNameCandidates }) {
  const iconDir = () => path.join(cacheDir(), 'icons');
  const indexFile = () => path.join(cacheDir(), 'scan-index-v1.json');
  const pending = new Map();
  let seq = 0;
  let busy = false;

  async function iconBytes(id) {
    const file = path.join(iconDir(), `${id}.webp`);
    try {
      return await fsp.readFile(file);
    } catch {}
    const res = await fetch(`https://assets.tarkov.dev/${id}-grid-image.webp`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    await fsp.mkdir(iconDir(), { recursive: true });
    await fsp.writeFile(file, buf);
    return buf;
  }

  // Arayüz index kurarken parça parça ister (en fazla 64 resim, 8'i aynı anda)
  ipcMain.handle('scan:icons', async (_e, ids) => {
    const list = (Array.isArray(ids) ? ids : []).filter((x) => ID_RE.test(x)).slice(0, 64);
    const out = [];
    let i = 0;
    const worker = async () => {
      while (i < list.length) {
        const id = list[i++];
        try {
          out.push({ id, buf: await iconBytes(id) });
        } catch {
          out.push({ id, buf: null });
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    return out;
  });
  ipcMain.handle('scan:indexLoad', async () => {
    try {
      return JSON.parse(await fsp.readFile(indexFile(), 'utf8'));
    } catch {
      return null;
    }
  });
  ipcMain.handle('scan:indexSave', async (_e, data) => {
    if (!data || typeof data !== 'object') return false;
    await fsp.mkdir(cacheDir(), { recursive: true });
    await fsp.writeFile(indexFile(), JSON.stringify(data));
    return true;
  });
  ipcMain.handle('scan:result', (_e, r) => {
    const p = pending.get(r?.reqId);
    if (!p) return;
    pending.delete(r.reqId);
    p(r);
  });

  // Görüntüden imlecin çevresini kes (hücre ≈ 63 px @1080p; ölçek ekran yüksekliğiyle)
  function cropAround(img, cx, cy) {
    const { width: W, height: H } = img.getSize();
    const S = (63 * H) / 1080;
    const R = Math.round(S * 6.5);
    const x = Math.max(0, Math.min(W - 1, Math.round(cx - R)));
    const y = Math.max(0, Math.min(H - 1, Math.round(cy - R)));
    const w = Math.min(W - x, 2 * R);
    const h = Math.min(H - y, 2 * R);
    const c = img.crop({ x, y, width: w, height: h });
    const sz = c.getSize();
    return { w: sz.width, h: sz.height, data: c.toBitmap(), px: Math.round(cx - x), py: Math.round(cy - y), S, screenH: H };
  }

  function recognize(payload, timeoutMs = 15000) {
    const w = getWin();
    if (!w || w.isDestroyed()) return Promise.resolve({ ok: false, error: T('Ana pencere kapalı') });
    const reqId = ++seq;
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        pending.delete(reqId);
        resolve({ ok: false, error: T('Tanıma zaman aşımına uğradı') });
      }, timeoutMs);
      pending.set(reqId, (r) => {
        clearTimeout(t);
        resolve(r);
      });
      w.webContents.send('scan-image', { reqId, ...payload });
    });
  }

  async function captureScreenAt(pt) {
    const d = screen.getDisplayNearestPoint(pt);
    const sf = d.scaleFactor || 1;
    const size = { width: Math.round(d.size.width * sf), height: Math.round(d.size.height * sf) };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
    if (!src) throw new Error(T('Ekran yakalanamadı'));
    const img = src.thumbnail;
    const got = img.getSize();
    // İstenen boyut gelmeyebilir: imleç koordinatını gelen görüntüye ölçekle
    const kx = got.width / d.bounds.width;
    const ky = got.height / d.bounds.height;
    return { img, cx: (pt.x - d.bounds.x) * kx, cy: (pt.y - d.bounds.y) * ky };
  }

  // Ad tarayarak tanıma: imlecin çevresindeki yazı satırını OCR ile oku, eşya adlarıyla eşleştir.
  // İnceleme (inspect) penceresinin başlığına tıklayınca ya da simgeden emin olunamayınca kullanılır.
  async function nameScan(img, cx, cy) {
    if (!getNameCandidates) return null;
    const { width: W, height: H } = img.getSize();
    const k = H / 1080;
    const x = Math.max(0, Math.round(cx - 260 * k));
    const y = Math.max(0, Math.round(cy - 16 * k));
    const w = Math.min(W - x, Math.round(800 * k));
    const h = Math.min(H - y, Math.round(32 * k));
    if (w < 20 || h < 8) return null;
    const png = ocr.prepare(img.crop({ x, y, width: w, height: h }), { scale: Math.max(1, 2 / k) });
    const res = await ocr.recognize(png, { psm: '7' });
    const cands = await getNameCandidates();
    const texts = new Set();
    for (const l of res.lines) {
      texts.add(l.text);
      for (const part of l.text.split(/\s{2,}|[|]/)) if (part.trim().length > 3) texts.add(part.trim());
    }
    let best = null;
    for (const t of texts) {
      const m = ocr.bestMatch(t, cands);
      if (m && (!best || m.score > best.score)) best = { ...m, text: t };
    }
    return best;
  }

  async function scanNow() {
    if (busy) return;
    busy = true;
    const t0 = Date.now();
    try {
      const pt = screen.getCursorScreenPoint();
      const { img, cx, cy } = await captureScreenAt(pt);
      if (img.isEmpty()) throw new Error(T('Ekran görüntüsü boş (oyun tam ekran "Fullscreen" modundaysa "Borderless" seç)'));
      let r = await recognize(cropAround(img, cx, cy));
      if (!r.ok) {
        // simgeden emin değil: yazıdan dene
        const n = await nameScan(img, cx, cy).catch(() => null);
        if (n && n.score >= 0.8 && n.score - n.second >= 0.04) r = { ok: true, id: n.key, score: n.score, alts: r.id && r.id !== n.key ? [{ id: r.id }, ...(r.alts || [])] : r.alts || [], via: 'name' };
      }
      onResult?.({ ...r, ms: Date.now() - t0 });
    } catch (e) {
      onResult?.({ ok: false, error: e.message, ms: Date.now() - t0 });
    } finally {
      busy = false;
    }
  }

  // Test modu: diskteki bir ekran görüntüsünde verilen noktaları tanı
  async function scanFile(file, points) {
    const img = nativeImage.createFromPath(file);
    const out = [];
    for (const [x, y] of points) out.push({ x, y, ...(await recognize({ ...cropAround(img, x, y), debug: true }, 120000)) });
    return out;
  }
  // Test modu: ad tarama
  async function nameScanFile(file, points) {
    const img = nativeImage.createFromPath(file);
    const out = [];
    for (const [x, y] of points) out.push({ x, y, ...(await nameScan(img, x, y)) });
    return out;
  }

  return { scanNow, scanFile, nameScanFile };
}

module.exports = { createScanner };
