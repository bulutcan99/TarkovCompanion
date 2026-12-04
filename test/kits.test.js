'use strict';
// Kit kontrolü: kısa ad eşleştirme ve kit verisi temizliği (Electron olmadan çalışır)
const assert = require('assert');
const { matchShort, cleanKits } = require('../src/kits');

const list = [
  { key: 'a'.repeat(24), names: ['Gamma'] },
  { key: 'b'.repeat(24), names: ['Gamma'] }, // aynı kısa adlı varyant
  { key: 'c'.repeat(24), names: ['M48 Kukri'] },
  { key: 'd'.repeat(24), names: ['CMS'] },
  { key: 'e'.repeat(24), names: ['Salewa'] },
  { key: 'f'.repeat(24), names: ['6B13 M assault armor'] },
];

// tam eşleşme, aynı adlı tüm varyantlar döner
assert.deepStrictEqual(matchShort('Gamma', list).ids, ['a'.repeat(24), 'b'.repeat(24)]);
// kısa yazılarda yazım hatası kabul edilmez (yanlış pozitif önlenir)
assert.strictEqual(matchShort('Gama', list), null);
assert.strictEqual(matchShort('Salewe', list), null);
// büyük/küçük harf ve noktalama önemsiz
assert.deepStrictEqual(matchShort('cms', list).ids, ['d'.repeat(24)]);
assert.deepStrictEqual(matchShort('M48 Kukri', list).ids, ['c'.repeat(24)]);
// uzun adlarda küçük OCR hatası kabul
assert.deepStrictEqual(matchShort('6B13 M assau1t armor', list).ids, ['f'.repeat(24)]);
assert.strictEqual(matchShort('x', list), null);

// kit verisi: geçersiz kimlikler atılır, sayılar 1..99, aktif kit geçerli olmalı
const d = cleanKits({
  active: 'nope',
  kits: [{ id: 'k1', name: '', items: [{ id: 'a'.repeat(24), count: 0 }, { id: 'bad', count: 3 }, { id: 'c'.repeat(24), count: 500 }] }],
  lastCheck: { at: 5, kitId: 'k1', files: ['x.png'], found: { ['a'.repeat(24)]: 2, bad: 1 }, missing: [{ id: 'c'.repeat(24), need: 2, have: 0 }] },
});
assert.strictEqual(d.active, 'k1');
assert.strictEqual(d.kits[0].name, 'Kit 1');
assert.deepStrictEqual(d.kits[0].items, [{ id: 'a'.repeat(24), count: 1 }, { id: 'c'.repeat(24), count: 99 }]);
assert.deepStrictEqual(Object.keys(d.lastCheck.found), ['a'.repeat(24)]);
assert.strictEqual(d.remind, true);

console.log('Kit testleri geçti.');
