'use strict';
// Kitler: kullanÄ±cÄ±nÄ±n her raid'e girmek istediÄŸi eÅŸya listeleri ve envanter ekran gÃ¶rÃ¼ntÃ¼sÃ¼nden kontrol.
// Oyuna dokunmaz: sadece oyunun Screenshots klasÃ¶rÃ¼ne yazdÄ±ÄŸÄ± menÃ¼ ekran gÃ¶rÃ¼ntÃ¼lerini (salt okunur) okur.
// GÃ¶rÃ¼ntÃ¼ler bu bilgisayarda iÅŸlenir, hiÃ§bir yere gÃ¶nderilmez. Kitler: userData/kits.json.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { ipcMain, dialog, nativeImage } = require('electron');
const ocr = require('./ocr');
const { parseScreenshotName } = require('./parsers');
const { T } = require('./i18n');

const IMG_RE = /\.(png|jpe?g|bmp)$/i;
const ID_RE = /^[0-9a-f]{24}$/i;
// Ekipman yuvasÄ± baÅŸlÄ±klarÄ±: bunlarÄ±n hemen altÄ±ndaki Ã§erÃ§eve eÅŸya Ä±zgarasÄ± deÄŸil, yuva
const SLOT_HEADERS = ['earpiece', 'headwear', 'face cover', 'armband', 'body armor', 'eyewear', 'dogtag', 'on sling', 'on back', 'holster', 'sheath', 'tactical rig', 'backpack', 'pouch', 'scabbard'];

// OCR yazÄ±sÄ±nÄ± kÄ±sa adlarla eÅŸleÅŸtir. KÄ±sa (â‰¤7 harf) yazÄ±larda tam eÅŸleÅŸme ÅŸart; uzunlarda â‰¥0.86 benzerlik.
// EÅŸit puanlÄ± tÃ¼m eÅŸyalar dÃ¶ner (aynÄ± kÄ±sa adÄ± taÅŸÄ±yan varyantlar).
function matchShort(text, list) {
  const t = ocr.norm(text);
  if (t.length < 2) return null;
  const exactOnly = t.replace(/ /g, '').length <= 7;
  let best = 0;
  let ids = [];
  for (const c of list) {
    let s = 0;
    for (const n of c.names) {
      const nn = ocr.norm(n);
      if (!nn) continue;
      if (nn === t) s = 1;
      else if (!exactOnly && Math.abs(nn.length - t.length) <= Math.max(2, t.length * 0.2)) s = Math.max(s, ocr.sim(t, nn));
    }
    if (s < (exactOnly ? 1 : 0.86)) continue;
    if (s > best + 1e-9) {
      best = s;
      ids = [c.key];
    } else if (Math.abs(s - best) < 1e-9) ids.push(c.key);
  }
  return ids.length ? { ids: ids.slice(0, 12), score: best } : null;
}

function cleanKits(d) {
  const kits = (Array.isArray(d?.kits) ? d.kits : []).slice(0, 30).map((k, i) => ({
    id: String(k.id || `k${Date.now()}${i}`).slice(0, 40),
    name: String(k.name || '').slice(0, 60) || `Kit ${i + 1}`,
    items: (Array.isArray(k.items) ? k.items : [])
      .filter((x) => ID_RE.test(x?.id))
      .slice(0, 80)
      .map((x) => ({ id: x.id, count: Math.max(1, Math.min(99, Math.round(Number(x.count) || 1))) })),
  }));
  const active = kits.some((k) => k.id === d?.active) ? d.active : kits[0]?.id || null;
  const lc = d?.lastCheck;
  const lastCheck =
    lc && typeof lc === 'object'
      ? {
          at: Number(lc.at) || 0,
          kitId: String(lc.kitId || ''),
          files: (lc.files || []).slice(0, 12).map(String),
          found: Object.fromEntries(Object.entries(lc.found || {}).filter(([k]) => ID_RE.test(k)).map(([k, v]) => [k, Math.max(0, Math.round(Number(v) || 0))])),
          missing: (lc.missing || []).filter((m) => ID_RE.test(m?.id)).map((m) => ({ id: m.id, need: +m.need || 1, have: +m.have || 0 })),
        }
      : null;
  return { version: 1, active, kits, lastCheck, remind: d?.remind !== false };
}

function createKits({ file, getShotsDir, getWin, getSlotCandidates }) {
  let data = cleanKits(readJson());
  const allowed = new Set(); // "Dosya seÃ§â€¦" ile seÃ§ilen dosyalar (klasÃ¶r dÄ±ÅŸÄ±nda olabilir)

  function readJson() {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return {};
    }
  }
  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data, null, 1));
    } catch {}
  }

  // MenÃ¼de alÄ±nan ekran gÃ¶rÃ¼ntÃ¼sÃ¼: adÄ±nda konum yok (raid iÃ§indekilerde x, y, z ve yÃ¶n var)
  const isMenuShot = (name) => IMG_RE.test(name) && !parseScreenshotName(name);

  async function shots({ since = 0, pick = false } = {}) {
    if (pick) {
      const r = await dialog.showOpenDialog(getWin(), {
        title: T('Envanter ekran gÃ¶rÃ¼ntÃ¼lerini seÃ§'),
        defaultPath: getShotsDir(),
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: T('Resim'), extensions: ['png', 'jpg', 'jpeg', 'bmp'] }],
      });
      if (r.canceled) return [];
      const out = [];
      for (const f of r.filePaths.slice(0, 6)) {
        allowed.add(path.resolve(f));
        let at = 0;
        try {
          at = (await fsp.stat(f)).mtimeMs;
        } catch {}
        out.push({ file: f, name: path.basename(f), at });
      }
      return out;
    }
    const dir = getShotsDir();
    let names = [];
    try {
      names = await fsp.readdir(dir);
    } catch {
      return [];
    }
    const out = [];
    for (const n of names) {
      if (!isMenuShot(n)) continue;
      const f = path.join(dir, n);
      try {
        const st = await fsp.stat(f);
        if (st.mtimeMs >= since) out.push({ file: f, name: n, at: st.mtimeMs });
      } catch {}
    }
    return out.sort((a, b) => b.at - a.at).slice(0, 6);
  }

  function okPath(f) {
    const p = path.resolve(String(f || ''));
    if (allowed.has(p)) return p;
    const dir = path.resolve(getShotsDir() || '');
    return dir && path.dirname(p) === dir && IMG_RE.test(p) ? p : null;
  }

  // YazÄ±lar: dÃ¼zen iÅŸaretleri (depo, hÄ±zlÄ± kullanÄ±m), yuva baÅŸlÄ±klarÄ± ve yuvalardaki eÅŸyalarÄ±n kÄ±sa adlarÄ±
  async function layout(f) {
    const p = okPath(f);
    if (!p) throw new Error(T('Bu dosya okunamaz'));
    const img = nativeImage.createFromPath(p);
    if (img.isEmpty()) throw new Error(T('Resim aÃ§Ä±lamadÄ±'));
    const { width: W, height: H } = img.getSize();
    const S = (63 * H) / 1080;
    // SaÄŸdaki depo Ä±zgarasÄ± kitin parÃ§asÄ± deÄŸil: Ã¶nce Ã¼st ÅŸeritte "SEARCH / SORT TABLE" yazÄ±sÄ±nÄ± ara
    const scale = Math.min(2.5, Math.max(1.5, 2160 / H));
    const png = ocr.prepare(img, { scale });
    const res = await ocr.recognize(png, { psm: '11', words: true, timeoutMs: 120000 });
    const k = 1 / scale;
    const box = (b) => ({ x0: b.x0 * k, y0: b.y0 * k, x1: b.x1 * k, y1: b.y1 * k });
    const words = res.words.map((w) => ({ text: w.text, conf: w.conf, ...box(w.bbox) }));
    const lines = res.lines.map((l) => ({ text: l.text, conf: l.conf, ...box(l.bbox) }));
    let stashX = null;
    for (const w of words) if (w.y1 < H * 0.12 && w.x0 > W * 0.45 && /^(search|sort|sorting)$/i.test(w.text)) stashX = Math.min(stashX ?? 1e9, w.x0);
    if (stashX != null) stashX -= 1.2 * S;
    let quickY = null;
    for (const w of words) if (w.y0 > H * 0.7 && /^quick$/i.test(w.text)) quickY = Math.min(quickY ?? 1e9, w.y0);
    if (quickY != null) quickY -= 0.15 * S;
    const inGear = (b) => (stashX == null || b.x1 < stashX) && (quickY == null || b.y0 < quickY);
    // Yuva baÅŸlÄ±klarÄ± (bÃ¼yÃ¼k harf satÄ±rlar)
    const headers = [];
    for (const l of lines) {
      const t = ocr.norm(l.text).replace(/\s+\d+$/, '');
      if (SLOT_HEADERS.some((h) => t === h || t.startsWith(h + ' '))) headers.push({ text: t, ...l });
    }
    // Yuvadaki eÅŸyalar: kÄ±sa ad satÄ±rlarÄ± (silah, zÄ±rh, kask, yelek, sÄ±rt Ã§antasÄ±, kulaklÄ±k, gÃ¼venli kapâ€¦)
    const cands = await getSlotCandidates(); // silah, giyilebilir, kap ve tÃ¼rsÃ¼z (gÃ¼venli kaplar) eÅŸyalar
    const all = await getSlotCandidates(true);
    const slotHits = [];
    const slotTexts = [];
    // AynÄ± kÄ±sa adÄ± taÅŸÄ±yan tÃ¼m eÅŸyalar (Ã¶r. 5 farklÄ± "Gamma") ids'e girer; kit hangisini isterse o sayÄ±lÄ±r
    const addHit = (text, b, how, list = cands) => {
      // 2 harfli yazÄ±lar boÅŸ yuvadaki gÃ¼rÃ¼ltÃ¼den de Ã§Ä±kar: sadece Ã¶zel yuvalarda kabul
      if (how !== 'special' && ocr.norm(text).replace(/ /g, '').length < 3) return;
      const m = matchShort(text, list);
      if (!m) return;
      if (slotHits.some((s) => s.ids.some((id) => m.ids.includes(id)) && Math.abs(s.y0 - b.y0) < S * 0.5 && Math.abs(s.x0 - b.x0) < S * 3)) return;
      slotHits.push({ id: m.ids[0], ids: m.ids, score: +m.score.toFixed(3), text, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, how });
    };
    // a) her yuva baÅŸlÄ±ÄŸÄ±nÄ±n altÄ±ndaki ince ÅŸeridi ayrÄ±ca oku (kÄ±sa ad yuvanÄ±n saÄŸ Ã¼stÃ¼nde yazar)
    for (const h of headers) {
      const right = headers.filter((o) => o !== h && Math.abs(o.y0 - h.y0) < S * 0.3 && o.x0 > h.x0).sort((a, b) => a.x0 - b.x0)[0];
      const x = Math.max(0, Math.round(h.x0 - S * 0.1));
      const w = Math.min(W - x, Math.round(right ? right.x0 - x - S * 0.15 : S * 2.15));
      const y = Math.round(h.y1 + S * 0.02);
      const hh = Math.min(H - y, Math.round(S * 0.36));
      if (w < 20 || hh < 8) continue;
      const bb = { x0: x, y0: y, x1: x + w, y1: y + hh };
      const texts = [];
      try {
        const crop = img.crop({ x, y, width: w, height: hh });
        // yazÄ± beyaz; arka planda eÅŸya resmi olabilir: hem dÃ¼z hem eÅŸikli dene
        for (const threshold of [null, 110]) {
          const r = await ocr.recognize(ocr.prepare(crop, { scale: Math.max(2, 3 * (1080 / H)), threshold }), { psm: '7' });
          for (const l of r.lines) {
            texts.push(l.text);
            // yuva ÅŸeridi dar ve kesin: tÃ¼m eÅŸyalarla karÅŸÄ±laÅŸtÄ±r; Ã¶nce iki kelimelik, sonra tek kelimelik parÃ§alar
            const parts = l.text.split(/\s+/).filter((x) => x.trim().length >= 2);
            addHit(l.text, bb, 'slot', all);
            for (let i = 0; i + 1 < parts.length; i++) addHit(`${parts[i]} ${parts[i + 1]}`, bb, 'slot', all);
            for (const part of parts) if (part.length >= 3) addHit(part, bb, 'slot', all);
          }
        }
      } catch {}
      slotTexts.push({ header: h.text, texts });
    }
    // c) Ã¶zel yuvalar (CMS, pusula, iÅŸaretÃ§iâ€¦): simge kÃ¼Ã§Ã¼ltÃ¼lmÃ¼ÅŸ gÃ¶sterilir, sadece yazÄ±dan tanÄ±nÄ±r
    const special = lines.find((l) => /^special slots?/.test(ocr.norm(l.text)));
    let specialRect = null;
    if (special) {
      specialRect = { x0: special.x0 - S * 0.1, y0: special.y1, x1: special.x0 + S * 3.6, y1: special.y1 + S * 2.7 };
      for (const l of lines) {
        if (l.x0 < specialRect.x0 || l.x1 > specialRect.x1 || l.y0 < specialRect.y0 || l.y1 > specialRect.y1) continue;
        for (const part of l.text.split(/\s+/)) if (ocr.norm(part).length >= 2) addHit(part, l, 'special', all);
      }
    }
    // b) tÃ¼m ekrandaki diÄŸer kÄ±sa adlar (Ã¶zel yuvalar vb.)
    for (const l of lines) {
      if (!inGear(l) || headers.some((h) => h.y0 === l.y0 && h.x0 === l.x0)) continue;
      addHit(l.text, l, 'page');
    }
    return { file: path.basename(p), W, H, S, stashX, quickY, headers, slotHits, specialRect, slotTexts, lines: lines.length };
  }

  ipcMain.handle('kits:get', () => data);
  ipcMain.handle('kits:save', (_e, d) => {
    data = cleanKits({ ...data, ...d });
    save();
    return data;
  });
  ipcMain.handle('kits:shots', (_e, o = {}) => shots({ since: Number(o.since) || 0, pick: !!o.pick }));
  ipcMain.handle('kits:shotBytes', async (_e, f) => {
    const p = okPath(f);
    if (!p) throw new Error(T('Bu dosya okunamaz'));
    return fsp.readFile(p);
  });
  ipcMain.handle('kits:layout', (_e, f) => layout(f));

  return { isMenuShot, get: () => data, layout };
}

module.exports = { createKits, cleanKits, matchShort };
