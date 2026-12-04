'use strict';
// Shift+Click dinleyicisi bu bilgisayarda çalışıyor mu? Derler, açar, 10 sn bekler, kapatır.
// Bu denemede oyun önde olmasa da her Shift+Click sayılır (--any). Tuş/tıklama kaydetmez.
const os = require('os');
const path = require('path');
const { createClickHook } = require('../src/clickhook');
let n = 0;
const binDir = path.join(os.tmpdir(), 'tarkov-yardimci-hook-check');
const h = createClickHook({ binDir, anyWindow: true, isEnabled: () => true, onShiftClick: () => console.log(`Shift+Click görüldü (${++n})`) });
h.start();
h.ready().then((s) => {
  if (!s.running) {
    console.log('SONUÇ: HATA ' + s.error);
    process.exit(1);
  }
  console.log(`Dinleyici açık (${s.method === 'exe' ? 'TarkovYardimciFare.exe' : 'PowerShell'}). 10 saniye içinde bir yere Shift + sol tık yap.`);
  setTimeout(() => {
    h.stop();
    console.log(`Kapandı. Görülen Shift+Click: ${n}. SONUÇ: OK`);
    process.exit(0);
  }, 10000);
});
