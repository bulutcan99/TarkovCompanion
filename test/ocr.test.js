'use strict';
// OCR metnini ad listesiyle eşleştirme (tesseract çalıştırmaz, sadece eşleştirme mantığı)
const assert = require('assert');
const { findNames, bestMatch } = require('../src/ocr');

const tasks = [
  { key: 'gs1', names: ['Gunsmith - Part 1'] },
  { key: 'gs10', names: ['Gunsmith - Part 10'] },
  { key: 'debut', names: ['Debut'] },
  { key: 'shortage', names: ['Shortage'] },
  { key: 'fishy', names: ['Nothing Fishy About This'] },
  { key: 'key', names: ['The Key to Success'] },
];
const keys = (r) => r.map((x) => x.key).sort();

// tablo satırı: ad + tüccar + konum + durum
let r = findNames(['Gunsmith - Part 10      Mechanic     Any location     Active'], tasks);
assert.deepStrictEqual(keys(r), ['gs10'], 'Part 10 satırı Part 1 ile karışmamalı');
r = findNames(['Gunsmith - Part 1   Mechanic   Active'], tasks);
assert.deepStrictEqual(keys(r), ['gs1']);

// OCR hatası (l yerine 1, eksik harf) tolere edilir
r = findNames(['Nothing Fishy Ab0ut This  Ragman  Shoreline'], tasks);
assert.deepStrictEqual(keys(r), ['fishy']);
r = findNames(['‘The Key to Succes'], tasks);
assert.deepStrictEqual(keys(r), ['key']);

// kısa tek kelimelik adlar sadece tam eşleşmede
assert.deepStrictEqual(keys(findNames(['Debit card'], tasks)), []);
assert.deepStrictEqual(keys(findNames(['Debut  Prapor  Customs'], tasks)), ['debut']);

// alakasız yazı eşleşmez
assert.deepStrictEqual(keys(findNames(['TASKS', 'NAME TRADER LOCATION STATUS', 'Any location'], tasks)), []);

// tek satır eşleştirme
const m = bestMatch('Dorm room 314 marked key', [
  { key: 'a', names: ['Dorm room 114 key'] },
  { key: 'b', names: ['Dorm room 314 marked key'] },
]);
assert.strictEqual(m.key, 'b');
assert.ok(m.score === 1 && m.second < 0.9);

console.log('OCR eşleştirme testleri geçti.');
