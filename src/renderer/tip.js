'use strict';
/* global MODE_TR, tq, state, $, esc, idb, loadItemDb, itemOf, needsOf, haveOf, bestSell, rub, sqNeedLine, questStatus, showAccel */
// Small info box next to the cursor (view=tip). Clicks pass through it; it disappears after a few seconds.
// Shows: name, best sell price and per-cell price, needed count (quest/hideout, FiR), what the squad needs, candidates if unsure.

const tipSt = { keys: {} };

function tipHtml(r) {
  if (!r.id) {
    const alts = (r.alts || []).map((a) => itemOf(a.id)).filter(Boolean).slice(0, 3);
    return `<div class="tp bad"><b>${T('Tanınamadı')}</b><div class="tp-sub">${esc(r.error || '')}</div>${alts.length ? `<div class="tp-sub">${T('Belki: {list}', { list: alts.map((a) => esc(a.short || a.name)).join(' · ') })}</div>` : ''}</div>`;
  }
  const it = itemOf(r.id);
  if (!it) return `<div class="tp bad"><b>${T('Eşya verisi yok')}</b></div>`;
  const n = needsOf(r.id);
  const have = haveOf(r.id);
  const left = Math.max(0, n.total - have);
  const s = bestSell(r.id);
  const per = s && it.slots ? Math.round(s.price / it.slots) : null;
  // quest / hideout split
  const u = idb.data.uses[r.id] || {};
  const qOpen = (u.quests || []).filter((q) => {
    const t = state.taskById.get(q.task);
    return t && questStatus(t) !== 'completed' && !state.progress.objectives[q.obj] && (q.kind === 'give' || q.kind === 'find' || q.kind === 'plant' || q.kind === 'mark');
  });
  const qNames = [...new Set(qOpen.map((q) => state.taskById.get(q.task)?.name).filter(Boolean))];
  const hl = state.progress.hideout || {};
  const hOpen = (u.hideout || []).filter((h) => (hl[h.station] ?? 0) < h.level);
  // keys: stored under keyFor (quest + map), not as an item to hand in
  const kOpen = (u.keyFor || []).filter((k) => { const t = state.taskById.get(k.task); return t && !['completed', 'failed'].includes(questStatus(t)); });
  const kNames = [...new Set(kOpen.map((k) => state.taskById.get(k.task)?.name).filter(Boolean))];
  let verdict;
  if (left > 0) verdict = `<div class="tp-need">${T('Gerekli:')} <b>${left}</b>${n.fir ? ' <i class="fir">FiR</i>' : ''}${have ? ` <span class="muted">${T('({n} topladın)', { n: have })}</span>` : ''}</div>`;
  else if (n.total) verdict = `<div class="tp-ok">✓ ${T('Gerekenleri topladın ({have}/{total})', { have, total: n.total })}</div>`;
  else if (kOpen.length && have) verdict = `<div class="tp-ok">✓ ${T('Görev anahtarı · elinde var')}</div>`;
  else if (qOpen.length || hOpen.length || kOpen.length) verdict = `<div class="tp-need">${kOpen.length && !qOpen.length && !hOpen.length ? T('Görev anahtarı · gerekli') : T('Gerekli')}</div>`;
  else verdict = `<div class="tp-sub">${T('Görev / hideout için gerekmiyor')}</div>`;
  const why = [];
  if (qNames.length) why.push(T('Görev: {list}', { list: qNames.slice(0, 2).map(esc).join(', ') + (qNames.length > 2 ? ` +${qNames.length - 2}` : '') }));
  if (kNames.length) why.push(T('Anahtar: {list}', { list: kNames.slice(0, 2).map(esc).join(', ') + (kNames.length > 2 ? ` +${kNames.length - 2}` : '') }));
  if (hOpen.length) why.push(`Hideout: ${[...new Set(hOpen.map((h) => `${h.name} ${h.level}`))].slice(0, 2).map(esc).join(', ')}${hOpen.length > 2 ? '…' : ''}`);
  const fav = JSON.parse(localStorage.getItem('itemFav') || '{}'); // watch list (Items → Watch); read fresh, it's set in the main window
  if (r.id in fav) why.push(`★ ${T('Takip listende: {have}/{target}', { have, target: fav[r.id] || n.total || 1 })}`);
  const team = typeof sqNeedLine === 'function' ? sqNeedLine(r.id) : '';
  const unsure = !r.sure
    ? `<div class="tp-warn">${T('Emin değilim')}${(r.alts || []).length ? ' · ' + T('belki: {list}', { list: (r.alts || []).slice(0, 2).map((a) => esc(itemOf(a.id)?.short || itemOf(a.id)?.name || '')).join(', ') }) : ''}</div>`
    : '';
  const keys = [tipSt.keys.toggleFinder && T('ayrıntı {key}', { key: showAccel(tipSt.keys.toggleFinder) }), tipSt.keys.openLastWiki && `wiki ${showAccel(tipSt.keys.openLastWiki)}`].filter(Boolean).join(' · ');
  return `<div class="tp${left > 0 || qOpen.length || hOpen.length || (kOpen.length && !have) ? ' need' : ''}">
    <div class="tp-head">${it.icon ? `<img src="${esc(it.icon)}" alt=""/>` : ''}<div><b>${esc(it.name)}</b><div class="tp-sub">${esc(it.short)}${it.slots ? ' · ' + T('{n} hücre', { n: it.slots }) : ''}${r.via === 'name' ? ' · ' + T('addan okundu') : ''}</div></div></div>
    <div class="tp-price">${s ? `<b>${rub(s.price)}</b> <span class="muted">${esc(s.how || '')}${idb.data.mode && typeof MODE_TR !== 'undefined' ? ' · ' + esc(MODE_TR[idb.data.mode] || '') : ''}</span>` : `<span class="muted">${T('Fiyat yok')}</span>`}${per && it.slots > 1 ? ` · <span title="${esc(T('hücre başı'))}">${rub(per)}${T('/hücre')}</span>` : ''}</div>
    ${verdict}${why.length ? `<div class="tp-sub">${why.join(' · ')}</div>` : ''}${team}${unsure}
    ${keys ? `<div class="tp-keys">${keys}</div>` : ''}
    ${r.hideMs ? `<i class="tp-timer" style="animation-duration:${+r.hideMs}ms"></i>` : ''}
  </div>`;
}

let tipHideTimer = 0;
async function showTipCmd(r) {
  // an error needs no item data: show it at once (waiting for the item list could outlast the box's time)
  if (!idb.data && r.id) await loadItemDb(false);
  $('tip').innerHTML = tipHtml(r);
  // the app hides the window when the time is up; empty it here too, so it can never stay on screen
  clearTimeout(tipHideTimer);
  if (r.hideMs) tipHideTimer = setTimeout(() => ($('tip').innerHTML = ''), +r.hideMs + 150);
  requestAnimationFrame(() => tq.tipSize(Math.ceil($('tip').getBoundingClientRect().height) + 2));
}

function initTip() {
  tq.getOverlayState().then((s) => (tipSt.keys = s.keys || {}));
  tq.onOverlayCmd((cmd) => {
    if (cmd && cmd.cmd === 'showTip') showTipCmd(cmd);
  });
  tq.onProgress((p) => (state.progress = p));
  loadItemDb(false);
}
