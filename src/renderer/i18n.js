'use strict';
/* global tq */
// Arayüz dili (ilk yüklenen betik). Kaynak metinler Türkçe ve anahtardır; İngilizce sözlük ana süreçten gelir
// (src/locales/en/*.json). Kullanım:
//   T('Görev tamamlandı')                → İngilizce modda "Quest completed"
//   T('{n} görev bulundu', { n: 3 })      → "3 quests found"
//   fmtNum(12345)                        → dile göre binlik ayraç
// index.html'deki sabit metinler ve placeholder/title öznitelikleri açılışta otomatik çevrilir.
const I18N = (typeof tq !== 'undefined' && tq.i18n) || { lang: 'en', dict: {} };
const LANG = I18N.lang === 'tr' ? 'tr' : 'en';
const LOCALE = LANG === 'tr' ? 'tr-TR' : 'en-US';
const I18N_MISSING = new Set();

function T(s, vars) {
  const src = String(s);
  let out = src;
  if (LANG !== 'tr') {
    const tr = I18N.dict[src];
    if (tr != null) out = tr;
    else if (/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(src)) I18N_MISSING.add(src);
  }
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));
  return out;
}
const fmtNum = (n, opts) => Number(n).toLocaleString(LOCALE, opts);
// Dile göre sıralama / küçük harf
const lc = (s) => String(s || '').toLocaleLowerCase(LOCALE);

// Sabit HTML'i çevir: metin düğümleri (boşluklar korunur) ve bazı öznitelikler
function translateStatic(root) {
  if (LANG === 'tr' || !root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement && /^(SCRIPT|STYLE)$/.test(n.parentElement.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const raw = n.nodeValue;
    const key = raw.trim();
    if (!key) continue;
    const tr = I18N.dict[key];
    if (tr != null) n.nodeValue = raw.replace(key, tr);
    else if (/[a-zA-ZçğıöşüÇĞİÖŞÜ]{2,}/.test(key)) I18N_MISSING.add(key);
  }
  for (const el of root.querySelectorAll('[placeholder],[title],[aria-label],[data-tip]')) {
    for (const a of ['placeholder', 'title', 'aria-label', 'data-tip']) {
      const v = el.getAttribute(a);
      if (!v) continue;
      const tr = I18N.dict[v.trim()];
      if (tr != null) el.setAttribute(a, tr);
      else if (/[a-zA-ZçğıöşüÇĞİÖŞÜ]{2,}/.test(v)) I18N_MISSING.add(v.trim());
    }
  }
}
document.documentElement.lang = LANG;
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => translateStatic(document.body));
else translateStatic(document.body);
// Test modu için: çevirisi eksik metinler
window.__i18nMissing = () => [...I18N_MISSING];
