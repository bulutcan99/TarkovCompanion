'use strict';
/* global tq */
// UI language (first script loaded). Source strings are Turkish and act as keys; the English dictionary comes from the main process
// (src/locales/en/*.json). Usage:
//   T('Görev tamamlandı')                → "Quest completed" in English mode
//   T('{n} görev bulundu', { n: 3 })      → "3 quests found"
//   fmtNum(12345)                        → thousands separator according to the language
// Static text and placeholder/title attributes in index.html are translated automatically at startup.
const I18N = (typeof tq !== 'undefined' && tq.i18n) || { lang: 'en', dict: {} };
const LANG = I18N.lang === 'tr' ? 'tr' : 'en';
const LOCALE = LANG === 'tr' ? 'tr-TR' : 'en-US';
const I18N_MISSING = new Set();
// English plurals: "{n} quests" with n = 1 reads "1 quest" (only for these nouns)
const EN_ONE = {
  items: 'item', quests: 'quest', parts: 'part', objectives: 'objective', slots: 'slot', screenshots: 'screenshot', days: 'day',
  minutes: 'minute', keys: 'key', weeks: 'week', offers: 'offer', raids: 'raid', results: 'result', rows: 'row', players: 'player',
  builds: 'build', files: 'file', guns: 'gun', levels: 'level', stations: 'station', hours: 'hour', seconds: 'second', kits: 'kit',
  crafts: 'craft', sales: 'sale', pieces: 'piece', types: 'type', sessions: 'session', tasks: 'task', traders: 'trader', maps: 'map',
  barters: 'barter', rounds: 'round', plates: 'plate', bosses: 'boss', passes: 'pass', matches: 'match', times: 'time',
};

function T(s, vars) {
  const src = String(s);
  let out = src;
  if (LANG !== 'tr') {
    const tr = I18N.dict[src];
    if (tr != null) out = tr;
    else if (/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(src)) I18N_MISSING.add(src);
  }
  if (vars && LANG === 'en') out = out.replace(/\{(\w+)\} ([a-z]+)\b/g, (m, k, w) => (String(vars[k]) === '1' && EN_ONE[w] ? `{${k}} ${EN_ONE[w]}` : m));
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));
  return out;
}
const fmtNum = (n, opts) => Number(n).toLocaleString(LOCALE, opts);
// Sorting by language / lowercase conversion
const lc = (s) => String(s || '').toLocaleLowerCase(LOCALE);

// Translate static HTML: text nodes (whitespace is preserved) and some attributes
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
// For test mode: strings with missing translations
window.__i18nMissing = () => [...I18N_MISSING];
