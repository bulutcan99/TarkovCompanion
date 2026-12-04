'use strict';
// Yazı tanıma (OCR): tesseract.js (Apache-2.0), tamamen bu bilgisayarda çalışır.
// İngilizce dil verisi pakete dahil (@tesseract.js-data/eng); internetten bir şey indirilmez, hiçbir yere gönderilmez.
// Kullanım: eşya adını okuma (inceleme penceresi başlığı) ve görev listesi ekran görüntülerinden görev adlarını okuma.
// tesseract.js Electron'un ana sürecinde uygulamayı donduruyor: ayrı bir Node sürecinde (ocr-worker.js) çalışır.
const path = require('path');
const { fork } = require('child_process');
const { T } = require('./i18n');

let child = null;
let seq = 0;
const pending = new Map();
let idleTimer = null;
const IDLE_MS = 5 * 60e3; // 5 dk kullanılmazsa kapat (bellek)

function getChild() {
  if (child) return child;
  child = fork(path.join(__dirname, 'ocr-worker.js'), [], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    windowsHide: true,
  });
  let errTail = '';
  child.stderr?.on('data', (d) => (errTail = (errTail + d).slice(-600)));
  child.on('message', (m) => {
    const p = pending.get(m?.id);
    if (!p) return;
    pending.delete(m.id);
    m.ok ? p.resolve({ text: m.text, lines: m.lines, words: m.words || [] }) : p.reject(new Error(m.error));
  });
  const dead = (why) => {
    child = null;
    for (const p of pending.values()) p.reject(new Error(why));
    pending.clear();
  };
  child.on('exit', (code) => dead(T('Yazı tanıma süreci kapandı ({code}) {err}', { code, err: errTail.trim().split('\n').slice(-3).join(' | ') })));
  child.on('error', (e) => dead(e.message));
  return child;
}

// png: Buffer. psm: '7' tek satır, '6' blok, '11' dağınık yazı
function recognize(png, { psm = '6', timeoutMs = 60000, words = false } = {}) {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(dispose, IDLE_MS);
  idleTimer.unref?.();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(T('Yazı tanıma zaman aşımı')));
    }, timeoutMs);
    pending.set(id, {
      resolve: (v) => (clearTimeout(t), resolve(v)),
      reject: (e) => (clearTimeout(t), reject(e)),
    });
    try {
      getChild().send({ id, psm: String(psm), words: !!words, png: Buffer.from(png).toString('base64') });
    } catch (e) {
      pending.delete(id);
      clearTimeout(t);
      reject(e);
    }
  });
}

// nativeImage → OCR'a uygun PNG: gri, ters (koyu yazı açık zemin), büyütülmüş, isteğe bağlı eşik
function prepare(img, { scale = 2, threshold = null } = {}) {
  const { nativeImage } = require('electron');
  const { width: w, height: h } = img.getSize();
  const src = img.toBitmap(); // BGRA
  const out = Buffer.alloc(src.length);
  for (let i = 0; i < src.length; i += 4) {
    let g = 0.114 * src[i] + 0.587 * src[i + 1] + 0.299 * src[i + 2];
    g = 255 - g;
    if (threshold != null) g = g < threshold ? 0 : 255;
    out[i] = out[i + 1] = out[i + 2] = g;
    out[i + 3] = 255;
  }
  let res = nativeImage.createFromBitmap(out, { width: w, height: h });
  if (scale !== 1) res = res.resize({ width: Math.round(w * scale), height: Math.round(h * scale), quality: 'best' });
  return res.toPNG();
}

// ---------- bulanık eşleştirme ----------
const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[“”"'`’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function lev(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
// 0..1 benzerlik
function sim(a, b) {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return 0;
  return 1 - lev(x, y) / Math.max(x.length, y.length);
}

// OCR metnini aday listesinde ara: [{key, names:[...]}] → en iyi {key, score, second}
function bestMatch(text, candidates) {
  const t = norm(text);
  if (t.length < 3) return null;
  let best = null;
  let second = 0;
  for (const c of candidates) {
    let s = 0;
    for (const n of c.names) {
      const nn = norm(n);
      if (!nn) continue;
      // uzunluk çok farklıysa atla (hız)
      if (Math.abs(nn.length - t.length) > Math.max(6, t.length * 0.5)) continue;
      s = Math.max(s, sim(t, nn));
    }
    if (!best || s > best.score) {
      second = best ? best.score : second;
      best = { key: c.key, score: s };
    } else if (s > second) second = s;
  }
  return best ? { ...best, second } : null;
}

// Satırların içinde geçen adları bul (satırda başka sütunlar da olabilir: tüccar, konum, durum…).
// Her aday ad için satırdaki aynı uzunlukta kelime pencerelerini karşılaştırır.
// lines: [string], candidates: [{key, names}] → [{key, score, text}] (aday başına en iyisi)
function findNames(lines, candidates, { min = 0.86 } = {}) {
  const prepared = [];
  for (const c of candidates) {
    for (const n of c.names) {
      const nn = norm(n);
      if (nn.length < 4) continue;
      prepared.push({ key: c.key, nn, words: nn.split(' ').length });
    }
  }
  const best = new Map();
  for (const raw of lines) {
    const words = norm(raw).split(' ').filter(Boolean);
    if (!words.length) continue;
    const hits = [];
    for (const p of prepared) {
      // tek kelimelik kısa adlar (ör. "Debut") yanlış eşleşmeye açık: tam eşleşme iste
      const need = p.words === 1 && p.nn.length < 8 ? 1 : min;
      let h = null;
      for (let k = Math.max(1, p.words - 1); k <= p.words + 1; k++) {
        for (let i = 0; i + k <= words.length; i++) {
          const w = words.slice(i, i + k).join(' ');
          if (Math.abs(w.length - p.nn.length) > Math.max(3, p.nn.length * 0.25)) continue;
          const s = 1 - lev(w, p.nn) / Math.max(w.length, p.nn.length);
          if (s >= need && (!h || s > h.score)) h = { key: p.key, score: s, i, k, len: p.nn.length };
        }
      }
      if (h) hits.push(h);
    }
    // Aynı kelimelere iki ad oturduysa (ör. "Part 1" / "Part 10") en iyi skoru, eşitse uzun adı tut
    hits.sort((a, b) => b.score - a.score || b.len - a.len);
    const used = new Array(words.length).fill(false);
    for (const h of hits) {
      let free = true;
      for (let j = h.i; j < h.i + h.k; j++) if (used[j]) free = false;
      if (!free) continue;
      for (let j = h.i; j < h.i + h.k; j++) used[j] = true;
      if (h.score > (best.get(h.key)?.score || 0)) best.set(h.key, { key: h.key, score: h.score, text: raw });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

function dispose() {
  clearTimeout(idleTimer);
  if (!child) return;
  const c = child;
  child = null;
  try {
    c.send({ type: 'exit' });
  } catch {}
  setTimeout(() => {
    try {
      c.kill();
    } catch {}
  }, 1500).unref?.();
}

module.exports = { recognize, prepare, bestMatch, findNames, sim, norm, dispose };
