'use strict';
// OCR alt süreci (düz Node, ELECTRON_RUN_AS_NODE): tesseract.js Electron'un ana sürecinde çalışınca
// uygulamayı donduruyor, bu yüzden ayrı süreçte çalışır. Sadece ana süreçten gelen resimleri okur.
const path = require('path');

let workerP = null;
function langDir() {
  return path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
}
function getWorker() {
  if (!workerP) {
    const { createWorker } = require('tesseract.js');
    // tesseract.js Electron'u görünce langPath'i URL sanıp indirmeye çalışıyor. Bu yüzden paketteki dil dosyasını
    // uygulamanın kendi önbellek klasörüne "eng.traineddata" adıyla koyup önbellekten okutuyoruz (gzip'i kendisi açar).
    const fs = require('fs');
    const cachePath = process.env.TQ_OCR_CACHE || path.join(require('os').tmpdir(), 'tarkov-yardimci-ocr');
    const dst = path.join(cachePath, 'eng.traineddata');
    const src = path.join(langDir(), 'eng.traineddata.gz');
    fs.mkdirSync(cachePath, { recursive: true });
    if (!fs.existsSync(dst) || fs.statSync(dst).size !== fs.statSync(src).size) fs.copyFileSync(src, dst);
    workerP = createWorker('eng', 1, { cachePath, cacheMethod: 'readOnly', gzip: true, langPath: 'https://invalid.localhost/yok', logger: () => {} }).catch((e) => {
      workerP = null;
      throw e;
    });
  }
  return workerP;
}

let queue = Promise.resolve();
process.on('message', (m) => {
  if (!m || typeof m !== 'object') return;
  if (m.type === 'exit') return process.exit(0);
  queue = queue.then(async () => {
    try {
      const w = await getWorker();
      await w.setParameters({ tessedit_pageseg_mode: String(m.psm || '6'), preserve_interword_spaces: '1' });
      const { data } = await w.recognize(Buffer.from(String(m.png || ''), 'base64'));
      process.send({
        id: m.id,
        ok: true,
        text: data.text || '',
        lines: (data.lines || []).map((l) => ({ text: l.text.trim(), conf: l.confidence, bbox: l.bbox })).filter((l) => l.text),
        words: m.words ? (data.words || []).map((w) => ({ text: w.text.trim(), conf: w.confidence, bbox: w.bbox })).filter((w) => w.text) : undefined,
      });
    } catch (e) {
      process.send({ id: m.id, ok: false, error: String(e && e.message ? e.message : e) });
    }
  });
});
// ana süreç kapanırsa bu da kapansın
process.on('disconnect', () => process.exit(0));
