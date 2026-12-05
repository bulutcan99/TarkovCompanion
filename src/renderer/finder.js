'use strict';
/* global tq, state, $, esc, VIEW, idb, loadItemDb, itemOf, itemDetailHtml, clickLabel, needsOf, haveOf, bestSell, rub, fold, palScore, changeHave, showAccel, T */
// "Find item" window (on top of the game): type an item name to see its quest/hideout needs and price.
// Scan hotkey (default F3): the item under the cursor is recognised and the result opens here (the window doesn't steal focus).

const fd = { list: [], sel: 0, open: null };

function fdSearch() {
  const q = fold($('fdInput').value.trim());
  if (!idb.data) {
    $('fdList').innerHTML = `<li class="muted">${T('Eşyalar ve fiyatlar yükleniyor…')}</li>`;
    return;
  }
  if (!q) {
    // empty search: scan history
    const hist = (fd.history || []).filter((h) => itemOf(h.id));
    const seen = new Set();
    fd.list = hist.map((h) => h.id).filter((id) => !seen.has(id) && seen.add(id)).slice(0, 15);
    fd.sel = 0;
    if (!fd.list.length) {
      $('fdList').innerHTML = `<li class="muted hint">${T('Ad veya kısa ad yaz. Gereken eşyalar önce gelir.')}<br>${T('Oyunda eşyaya <b>{click}</b> ya da imleç üstündeyken <b>F3</b>: tanınan eşyalar burada listelenir.', { click: clickLabel() })}</li>`;
      fdShow(null);
      return;
    }
    fdRender();
    $('fdList').insertAdjacentHTML('afterbegin', `<li class="fd-hist"><h4>${T('Son taramalar')} <button data-clearhist="1" title="${esc(T('Geçmişi temizle'))}">${T('temizle')}</button></h4></li>`);
    return;
  }
  const rows = [];
  for (const [id, it] of Object.entries(idb.data.items)) {
    const s = Math.max(palScore(it.name, q), palScore(it.short, q) - 5);
    if (s > 0) rows.push({ id, s: s + (needsOf(id).total ? 15 : 0) });
  }
  rows.sort((a, b) => b.s - a.s || itemOf(a.id).name.length - itemOf(b.id).name.length);
  fd.list = rows.slice(0, 30).map((r) => r.id);
  fd.sel = 0;
  fdRender();
  fdShow(fd.list[0] || null);
}

function fdRender() {
  $('fdList').innerHTML =
    fd.list
      .map((id, i) => {
        const it = itemOf(id);
        const n = needsOf(id);
        const need = n.total ? `<span class="tag ${haveOf(id) >= n.total ? '' : 'a'}">${T('gerekli {n}', { n: Math.max(0, n.total - haveOf(id)) })}${n.fir ? ' · FiR' : ''}</span>` : n.questRefs.length ? `<span class="tag a">${T('görevde')}</span>` : '';
        const s = bestSell(id);
        return `<li class="${i === fd.sel ? 'sel' : ''}" data-i="${i}">${it.icon ? `<img src="${esc(it.icon)}" alt=""/>` : ''}
          <span class="tx">${esc(it.name)}</span>${need}<span class="pr">${s ? rub(s.price) : ''}</span></li>`;
      })
      .join('') || `<li class="muted">${T('Sonuç yok')}</li>`;
  $('fdList').querySelector('li.sel')?.scrollIntoView({ block: 'nearest' });
}

function fdShow(id) {
  fd.open = id;
  $('fdDetail').innerHTML = id ? itemDetailHtml(id, { compact: true }) : '';
}

function initFinder() {
  document.body.classList.add('locked');
  tq.getOverlayState().then((s) => ($('fdKey').textContent = showAccel(s.keys.toggleFinder) || T('yok')));
  const close = () => tq.toggleOverlay('finder');
  $('fdClose').onclick = close;
  $('fdInput').oninput = () => {
    $('fdScan').hidden = true;
    fdSearch();
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return close();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      fd.sel = Math.max(0, Math.min(fd.list.length - 1, fd.sel + (e.key === 'ArrowDown' ? 1 : -1)));
      fdRender();
      fdShow(fd.list[fd.sel]);
    }
  });
  $('fdList').onclick = async (e) => {
    if (e.target.dataset.clearhist) {
      fd.history = await tq.scanHistoryClear();
      return fdSearch();
    }
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    fd.sel = +li.dataset.i;
    fdRender();
    fdShow(fd.list[fd.sel]);
  };
  $('fdDetail').onclick = async (e) => {
    const w = e.target.closest('[data-wiki]');
    if (w) return tq.openExternal(w.dataset.wiki);
    const inc = e.target.closest('[data-inc]');
    const dec = e.target.closest('[data-dec]');
    if (!inc && !dec) return;
    const id = (inc || dec).dataset.inc || (inc || dec).dataset.dec;
    const next = Math.max(0, haveOf(id) + (inc ? 1 : -1) * (e.shiftKey ? 10 : 1));
    state.progress = await tq.setMeta({ itemHave: { item: id, count: next } });
    fdRender();
    fdShow(id);
  };
  tq.onOverlayCmd(async (cmd) => {
    if (cmd && cmd.cmd === 'showItem') return fdShowScan(cmd);
    if (cmd && cmd.cmd === 'stopAutoHide') return document.querySelector('.fd-timer')?.remove();
    if (cmd !== 'focusSearch') return;
    $('fdInput').focus();
    $('fdInput').select();
  });
  tq.onProgress((p) => {
    state.progress = p;
    if (fd.open) fdShow(fd.open);
  });
  window.addEventListener('focus', () => {
    $('fdInput').focus();
    $('fdInput').select();
  });
  tq.onScanHistory((h) => {
    fd.history = h;
    if (!$('fdInput').value.trim() && $('fdScan').hidden) fdSearch();
  });
  $('fdInput').focus();
  fdSearch();
  Promise.all([loadItemDb(false), tq.scanHistory().then((h) => (fd.history = h))]).then(() => {
    fdSearch();
    // on open, show the last scanned item
    if (!$('fdInput').value.trim() && fd.list[0]) fdShow(fd.list[0]);
  });
}

// Scan result: the best guess opens, other guesses are listed (click to correct it if it's wrong)
async function fdShowScan(r) {
  if (!idb.data) await loadItemDb(false);
  const banner = $('fdScan');
  if (!r.id) {
    fd.list = (r.alts || []).map((a) => a.id).filter((id) => itemOf(id));
    banner.className = 'fd-scan bad';
    banner.textContent = T('Tanınamadı: {err}', { err: r.error || '' });
    banner.hidden = false;
    fd.sel = 0;
    fdRender();
    fdShow(null);
    return;
  }
  fd.list = [r.id, ...(r.alts || []).map((a) => a.id)].filter((id) => itemOf(id));
  fd.sel = 0;
  banner.className = 'fd-scan ' + (r.sure ? 'ok' : 'warn');
  banner.innerHTML = r.sure
    ? `<b>${T('Tanındı')}</b>${r.ms ? ` · ${r.ms} ms` : ''}<span class="muted"> · ${T('yanlışsa listeden doğrusunu seç')}</span>`
    : `<b>${T('Emin değilim')}</b> · ${T('en yakın tahmin açık')}<span class="muted"> · ${T('doğrusu listede olabilir')}</span>`;
  if (r.hideMs) banner.insertAdjacentHTML('beforeend', `<i class="fd-timer" style="animation-duration:${+r.hideMs}ms" title="${esc(T('Kendiliğinden gizlenecek; üstüne gel ya da tıkla, açık kalsın'))}"></i>`);
  banner.hidden = false;
  $('fdInput').value = '';
  fdRender();
  fdShow(r.id);
}