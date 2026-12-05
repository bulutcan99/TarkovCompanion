'use strict';
/* global tq, state, $, esc, toast, page, IS_MAIN, showPage, rub, fmtNum, idb, itemOf, itemImg, fleaOpen, priceAlerts, askItemAlert, setItemAlert, loadItemDb, checkPriceAlerts, renderTraders, renderItemDetail, markSelected, MODE_TR, T */
// Flea market page: price alerts (add, change, remove) and how they work.
// Prices are tarkov.dev's flea data; nothing here talks to the game or the flea market itself.

const flea = { q: '' };

function fleaAgo(ms) {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  return m < 60 ? T('{n} dk önce', { n: m }) : T('{n} sa önce', { n: Math.round(m / 60) });
}

// Items you can put an alert on that match the search (sellable on the flea market)
function fleaMatches(q) {
  if (!q || !idb.data) return [];
  const out = [];
  for (const [id, it] of Object.entries(idb.data.items)) {
    if (!it.flea) continue;
    const name = `${it.name} ${it.short}`.toLocaleLowerCase();
    if (!name.includes(q)) continue;
    out.push(id);
    if (out.length >= 8) break;
  }
  return out;
}

// Search suggestions under the search box; redrawn on their own so typing isn't interrupted
function fleaSugHtml() {
  const matches = fleaMatches(flea.q.trim().toLocaleLowerCase());
  if (matches.length)
    return `<div class="flea-sug">${matches
      .map((id) => {
        const it = itemOf(id);
        return `<button data-fleaadd="${id}">${itemImg(id, 'ic')}<span class="nm">${esc(it.name)}</span><span class="muted">${rub(it.flea)}</span>${priceAlerts[id] ? `<span class="pill info">≤ ${rub(priceAlerts[id])}</span>` : ''}</button>`;
      })
      .join('')}</div>`;
  return flea.q.trim() ? `<p class="muted small">${T('Bit pazarında satılan bir eşya bulunamadı.')}</p>` : '';
}

function fleaAlertRows() {
  const fired = JSON.parse(localStorage.getItem('priceAlertsFired') || '{}');
  return Object.entries(priceAlerts)
    .map(([id, max]) => ({ id, max, it: itemOf(id), fired: !!fired[id] }))
    .filter((r) => r.it)
    .sort((a, b) => (a.it.flea && a.it.flea <= a.max ? 0 : 1) - (b.it.flea && b.it.flea <= b.max ? 0 : 1) || a.it.name.localeCompare(b.it.name));
}

function renderFlea() {
  const root = $('page-flea');
  if (!root) return;
  if (!idb.data) {
    root.innerHTML = idb.error
      ? `<div class="flea-wrap"><p class="bad">${T('Eşya verisi alınamadı: {err}', { err: esc(idb.error) })} <button data-retry="items">${T('Tekrar dene')}</button></p></div>`
      : `<div class="flea-wrap"><div class="skeleton-list">${'<div class="sk"></div>'.repeat(6)}</div></div>`;
    if (!idb.error && !idb.loading) loadItemDb(false).then(() => page.current === 'flea' && renderFlea());
    return;
  }
  const d = idb.data;
  // A full redraw (e.g. prices refreshed) while typing keeps the cursor in the search box
  const typing = document.activeElement?.id === 'fleaSearch' ? document.activeElement.selectionStart : null;
  const open = fleaOpen();
  const rows = fleaAlertRows();
  const below = rows.filter((r) => r.it.flea && r.it.flea <= r.max).length;
  const head = `<div class="flea-head">
      <div>
        <h2>${T('Bit pazarı')}</h2>
        <p class="muted">${T('Fiyatlar: tarkov.dev ({mode}) · son yenileme {ago}', { mode: MODE_TR[d.mode] || d.mode || '', ago: fleaAgo(d.fetchedAt) })}${open ? '' : ` · <span class="bad">${T('Bit pazarı {n}. seviyede açılır; alarmlar o zamana kadar kontrol edilmez.', { n: d.flea.minPlayerLevel })}</span>`}</p>
      </div>
      <button data-fleareload="1">${T('Fiyatları yenile')}</button>
    </div>`;
  const add = `<div class="flea-add">
      <input id="fleaSearch" type="search" placeholder="${esc(T('Alarm kurmak için eşya ara…'))}" value="${esc(flea.q)}" autocomplete="off"/>
      <div id="fleaSugBox">${fleaSugHtml()}</div>
    </div>`;
  const table = rows.length
    ? `<table class="crafts flea-table"><thead><tr><th>${T('Eşya')}</th><th class="num">${T('Bit pazarında')}</th><th class="num">${T('Sınırın')}</th><th class="num">${T('Sınıra göre')}</th><th>${T('Durum')}</th><th></th></tr></thead><tbody>${rows
        .map((r) => {
          const p = r.it.flea;
          const hit = p && p <= r.max;
          const diff = p ? Math.round(((p - r.max) / r.max) * 100) : null;
          return `<tr data-fleaitem="${r.id}" class="${hit ? 'hit' : ''}">
            <td><span class="flip-item">${itemImg(r.id)}<span>${esc(r.it.name)}</span></span></td>
            <td class="num">${p ? rub(p) : '—'}</td>
            <td class="num"><b>${rub(r.max)}</b></td>
            <td class="num ${hit ? 'ok' : 'muted'}">${diff == null ? '—' : diff <= 0 ? `${diff}%` : `+${diff}%`}</td>
            <td>${!p ? `<span class="pill">${T('fiyat yok')}</span>` : hit ? `<span class="pill ok">${T('Sınırın altında')}</span>` : `<span class="pill">${T('Bekliyor')}</span>`}</td>
            <td class="acts"><button data-fleaedit="${r.id}">${T('Değiştir')}</button><button data-fleadel="${r.id}" class="danger">${T('Kaldır')}</button></td>
          </tr>`;
        })
        .join('')}</tbody></table>`
    : `<div class="flea-empty"><b>${T('Henüz fiyat alarmın yok')}</b><span class="muted">${T('Yukarıdan bir eşya ara ya da Eşyalar sayfasında bir eşyaya sağ tıkla.')}</span></div>`;
  const how = `<details class="ov-box flea-how" ${localStorage.getItem('fleaHowOpen') === '1' ? 'open' : ''}>
      <summary class="label">${T('Fiyat alarmı nasıl çalışır')}</summary>
      <ul>
        <li>${T('Uygulamanın içinde, bu bilgisayarda çalışır. Oyuna ya da bit pazarına bağlanmaz; tarkov.dev’in ücretsiz fiyat verisini okur.')}</li>
        <li>${T('Fiyat: tarkov.dev’in 24 saatlik bit pazarı ortalaması (yoksa son en düşük fiyat), seçili oyun modu için.')}</li>
        <li>${T('Kontrol: uygulama açılınca, fiyatlar her 30 dakikada yenilenince ve bir alarmı kurduğunda. tarkov.dev verisi en geç 3 saatte bir yenilenir.')}</li>
        <li>${T('Fiyat sınırına eşit ya da altındaysa bir kez bildirim gelir; fiyat sınırın üstüne çıkıp yeniden inerse tekrar gelir.')}</li>
        <li>${T('Uygulama kapalıyken çalışmaz (tepside açık kalması yeterli).')}</li>
        <li>${T('Canlı ilan takibi değildir: tek bir ucuz ilanı değil, genel fiyatın düşmesini yakalar.')}</li>
        <li>${T('Bit pazarı açılmadıysa (seviyen {n} altındaysa) alarmlar kontrol edilmez.', { n: d.flea.minPlayerLevel })}</li>
      </ul>
    </details>`;
  const side = `<div class="ov-box flea-side">
      <div class="label">${T('Bit pazarı bilgileri')}</div>
      <div class="ov-facts">
        <div><span class="label">${T('Açılış seviyesi')}</span><b>${T('Sv {n}', { n: d.flea.minPlayerLevel })}</b></div>
        <div><span class="label">${T('Alarm')}</span><b>${rows.length}</b></div>
        <div><span class="label">${T('Sınırın altında')}</span><b class="${below ? 'ok' : ''}">${below}</b></div>
      </div>
      <button class="ov-link" data-fleacheap="1">${T('Tüccarda bit pazarından ucuz olanlar →')}</button>
    </div>`;
  root.innerHTML = `<div class="flea-wrap">${head}
    <div class="flea-grid">
      <div class="ov-box flea-main"><div class="label">${T('Fiyat alarmları')}</div>${add}${table}</div>
      <div class="flea-col">${side}${how}</div>
    </div></div>`;
  if (typing != null) {
    const s = $('fleaSearch');
    s.focus();
    s.setSelectionRange(typing, typing);
  }
}

function wireFlea() {
  if (!IS_MAIN || !$('page-flea')) return;
  const root = $('page-flea');
  // Remember whether the help box is open (toggle doesn't bubble, so listen in the capture phase)
  root.addEventListener('toggle', (e) => e.target.classList?.contains('flea-how') && localStorage.setItem('fleaHowOpen', e.target.open ? '1' : '0'), true);
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'fleaSearch') return;
    flea.q = e.target.value;
    $('fleaSugBox').innerHTML = fleaSugHtml();
  });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.fleaadd || b.dataset.fleaedit) {
      await askItemAlert(b.dataset.fleaadd || b.dataset.fleaedit);
      if (b.dataset.fleaadd) flea.q = '';
      renderFlea();
    } else if (b.dataset.fleadel) {
      setItemAlert(b.dataset.fleadel, 0);
      toast(T('Fiyat alarmı kaldırıldı'), { type: 'ok' });
      renderFlea();
    } else if (b.dataset.fleareload) {
      b.disabled = true;
      b.textContent = T('Yükleniyor…');
      await loadItemDb(true);
      idb.barterById = null;
      renderFlea();
    } else if (b.dataset.fleacheap) {
      localStorage.setItem('flipKind', 'cheap');
      page.trTab = 'flips';
      if ($('flipKind')) $('flipKind').value = 'cheap';
      showPage('traders');
    }
  });
}
wireFlea();
