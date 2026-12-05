'use strict';
/* global tq, state, $, esc, IS_MAIN, showPage, setMap, revealQuest, openItem, idb, hs, page, questStatus, STATUS_TR, openSettings, openPhone, renderOverlayState, interactiveMapData */
// Search from anywhere (Ctrl+K): pages, commands, maps, quests, items, traders, hideout stations.

const pal = { items: [], sel: 0 };
// Normalise Turkish letters: typing "gorev" also finds "Görev"
const fold = (s) =>
  String(s || '')
    .toLocaleLowerCase('tr')
    .replace(/[ıİ]/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .normalize('NFD').replace(/[̀-ͯ]/g, '');

function palScore(text, q) {
  const t = fold(text);
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  if (t.includes(' ' + q) || t.includes('-' + q) || t.includes('(' + q)) return 60;
  if (t.includes(q)) return 40;
  // letters matching in order (e.g. "sl kit" → "Salewa first aid kit")
  const parts = q.split(/\s+/).filter(Boolean);
  if (parts.length > 1 && parts.every((p) => t.includes(p))) return 30;
  return 0;
}

function palSources() {
  const out = [];
  const pages = [['overview', T('Genel bakış')], ['map', T('Harita')], ['tree', T('Görev ağacı')], ['items', T('Eşyalar')], ['hideout', 'Hideout'], ['traders', T('Tüccarlar')], ['raids', T("Raid'ler")]];
  for (const [k, n] of pages) out.push({ kind: 'Sayfa', text: n, run: () => showPage(k) });
  out.push({ kind: 'Komut', text: T('Minimap aç / kapat'), run: async () => renderOverlayState(await tq.toggleOverlay('minimap')) });
  out.push({ kind: 'Komut', text: T('GPS aç / kapat'), run: async () => renderOverlayState(await tq.toggleOverlay('gps')) });
  out.push({ kind: 'Komut', text: T('Ayarlar'), run: () => openSettings() });
  out.push({ kind: 'Komut', text: T('Telefon haritası'), run: () => openPhone() });
  for (const m of state.apiMaps) {
    if (!interactiveMapData(m.normalizedName)) continue;
    out.push({ kind: 'Harita', text: m.name, run: () => { showPage('map'); setMap(m.normalizedName, T('Aramadan seçildi')); } });
  }
  for (const t of state.tasks) {
    const st = questStatus(t);
    out.push({ kind: 'Görev', text: t.name, sub: `${t.trader?.name || ''} · ${STATUS_TR[st]}`, cls: `s-${st}`, run: () => {
      document.body.classList.remove('side-collapsed');
      showPage('map');
      revealQuest(t.id);
    } });
  }
  const seenTr = new Set();
  for (const t of state.tasks) {
    const n = t.trader?.name;
    if (!n || seenTr.has(n)) continue;
    seenTr.add(n);
    out.push({ kind: 'Tüccar', text: n, run: () => showPage('traders') });
  }
  if (hs.data) for (const s of hs.data.stations) out.push({ kind: 'Hideout', text: s.name, run: () => showPage('hideout') });
  if (idb.data) {
    for (const [id, it] of Object.entries(idb.data.items)) {
      out.push({ kind: 'Eşya', text: it.name, alias: it.short, icon: it.icon, run: () => openItem(id) });
    }
  }
  return out;
}

const KIND_ORDER = { Sayfa: 0, Komut: 1, Harita: 2, Görev: 3, Tüccar: 4, Hideout: 5, Eşya: 6 };
function palSearch() {
  const q = fold($('palInput').value.trim());
  const src = pal.src || (pal.src = palSources());
  let list;
  if (!q) list = src.filter((x) => x.kind === 'Sayfa' || x.kind === 'Komut').map((x) => ({ x, s: 1 }));
  else
    list = src
      .map((x) => ({ x, s: Math.max(palScore(x.text, q), x.alias ? palScore(x.alias, q) - 5 : 0) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s || KIND_ORDER[a.x.kind] - KIND_ORDER[b.x.kind] || a.x.text.length - b.x.text.length);
  pal.items = list.slice(0, 40).map((r) => r.x);
  pal.sel = 0;
  palRender();
}

function palRender() {
  $('palList').innerHTML =
    pal.items
      .map(
        (x, i) => `<li class="${i === pal.sel ? 'sel' : ''} ${x.cls || ''}" data-i="${i}">
          ${x.icon ? `<img src="${esc(x.icon)}" alt="" loading="lazy"/>` : `<span class="kico">${esc(T(x.kind)[0])}</span>`}
          <span class="tx">${esc(x.text)}${x.sub ? `<small>${esc(x.sub)}</small>` : x.alias ? `<small>${esc(x.alias)}</small>` : ''}</span>
          <span class="kind">${esc(T(x.kind))}</span></li>`
      )
      .join('') || `<li class="empty muted">${T('Sonuç yok')}${idb.data ? '' : ' ' + T('(eşyalar hâlâ yükleniyor)')}</li>`;
  $('palList').querySelector('li.sel')?.scrollIntoView({ block: 'nearest' });
}

function palOpen() {
  pal.src = null; // so statuses (quest active/done) are up to date
  $('palette').hidden = false;
  $('palInput').value = '';
  $('palInput').focus();
  palSearch();
}
function palClose() {
  $('palette').hidden = true;
}
function palRun(i) {
  const x = pal.items[i];
  if (!x) return;
  palClose();
  x.run();
}

function wirePalette() {
  if (!IS_MAIN) return;
  $('searchBtn').onclick = palOpen;
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && (e.key === 'k' || e.key === 'K' || e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      palOpen();
    } else if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') && $('modal').hidden) {
      e.preventDefault();
      palOpen();
    }
  });
  $('palInput').oninput = palSearch;
  $('palInput').onkeydown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      pal.sel = Math.min(pal.items.length - 1, pal.sel + 1);
      palRender();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      pal.sel = Math.max(0, pal.sel - 1);
      palRender();
    } else if (e.key === 'Enter') palRun(pal.sel);
    else if (e.key === 'Escape') palClose();
  };
  $('palList').onclick = (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) palRun(+li.dataset.i);
  };
  $('palette').onmousedown = (e) => {
    if (e.target.id === 'palette') palClose();
  };
}
wirePalette();
