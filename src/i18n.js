'use strict';
// Arayüz dili. Kaynak metinler Türkçe yazılır ve anahtar olarak kullanılır; İngilizce karşılıkları
// src/locales/en/*.json dosyalarındadır. Varsayılan dil İngilizce, Türkçe ayarlardan seçilebilir.
//   T('Görev tamamlandı')                    → "Quest completed" (en) / "Görev tamamlandı" (tr)
//   T('{n} görev bulundu', { n: 3 })          → "3 quests found"
// Çevirisi olmayan metin olduğu gibi (Türkçe) gösterilir.
const fs = require('fs');
const path = require('path');

const LANGS = ['en', 'tr'];
let lang = 'en';
let dict = null;

function loadDict() {
  if (dict) return dict;
  dict = {};
  const dir = path.join(__dirname, 'locales', 'en');
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  } catch {}
  for (const f of files) {
    try {
      Object.assign(dict, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
    } catch (e) {
      console.error(`[i18n] ${f} okunamadı: ${e.message}`);
    }
  }
  return dict;
}

function fill(s, vars) {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));
}

function T(s, vars) {
  const src = String(s);
  return fill(lang === 'tr' ? src : loadDict()[src] ?? src, vars);
}

function setLang(l) {
  lang = LANGS.includes(l) ? l : 'en';
}
const getLang = () => lang;
const locale = () => (lang === 'tr' ? 'tr-TR' : 'en-US');

// Arayüze gönderilecek paket (preload eşzamanlı alır)
function bundle() {
  return { lang, dict: lang === 'tr' ? {} : loadDict() };
}

module.exports = { T, t: T, setLang, getLang, locale, bundle, LANGS };
