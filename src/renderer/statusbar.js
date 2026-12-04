'use strict';
// Bottom status bar (game/raid, logs, screenshots, data) + keyboard shortcut help.
// Main window only. Information is read from the main process; the game's files are only looked at, never modified.

const sbState = { last: null, raidSince: null };

function sbSet(id, cls, text, title) {
  const el = $(id);
  if (!el) return;
  el.className = `sb ${cls}`;
  el.querySelector('span').textContent = text;
  if (title) el.title = title;
}

function sbAgo(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return T('az önce');
  if (s < 3600) return T('{n} dk önce', { n: Math.round(s / 60) });
  if (s < 86400) return T('{n} sa önce', { n: Math.round(s / 3600) });
  return T('{n} gün önce', { n: Math.round(s / 86400) });
}

async function sbTick() {
  if (!sbState.keys) tq.getOverlayState().then((o) => (sbState.keys = o.keys)).catch(() => {});
  let s;
  try {
    s = await tq.getStatus();
  } catch {
    return;
  }
  const prev = sbState.last;
  sbState.last = s;
  // Game / raid
  if (s.raid) {
    const start = typeof toMs === 'function' ? toMs(s.raid.start || s.raid.queued) : NaN;
    const mins = Number.isFinite(start) ? Math.max(0, Math.round((Date.now() - start) / 60000)) : null;
    const name = typeof mapName === 'function' ? mapName(s.raid) : s.raid.map;
    sbSet('sbGame', 'live', T("Raid'de: {map}", { map: name }) + (mins != null && s.raid.start ? ' · ' + T('{n} dk', { n: mins }) : s.raid.start ? '' : ' · ' + T('yükleniyor')), T('Loglardan: raid sürüyor'));
  } else if (s.gameRunning) sbSet('sbGame', 'ok', T('Oyun açık · menüde'), T('Oyun logları son 5 dakikada yazıldı'));
  else sbSet('sbGame', 'off', T('Oyun kapalı'), T('Son 5 dakikada oyun logu yazılmadı'));
  // Raid-ended notification (live)
  if (prev?.raid && !s.raid && typeof showPage === 'function')
    toast(T('Raid bitti, raid geçmişine eklendi'), { type: 'ok', action: { label: T('Gör'), fn: () => showPage('raids') } });
  sbSet('sbLogs', s.logsOk ? 'ok' : 'bad', s.logsOk ? T('Loglar okunuyor') : T('Log klasörü yok'), s.logsOk ? T('Son klasör: {dir}', { dir: s.logsFolder }) : T('Ayarlar → Log klasörü'));
  sbSet(
    'sbShots',
    s.shotsOk ? 'ok' : 'bad',
    s.shotsOk ? (s.lastShot ? T('Son görüntü {ago}', { ago: sbAgo(s.lastShot) }) : T('Ekran görüntüsü bekleniyor')) : T('Görüntü klasörü yok'),
    s.shotsOk ? T('Oyunda ekran görüntüsü tuşuna bastığında konumun güncellenir') : T('Ayarlar → Ekran görüntüsü klasörü')
  );
  const tasksOk = state.tasks.length > 0;
  const itemsOk = typeof idb !== 'undefined' && !!idb.data;
  if (typeof scIndexStatus === 'function') {
    const ix = scIndexStatus();
    const el = sbScan;
    if (ix.total) sbSet('sbScan', 'warn', T('Eşya tanıma hazırlanıyor %{p}', { p: Math.round((ix.done / ix.total) * 100) }), T('tarkov.dev ızgara resimleri bir kereliğine indiriliyor'));
    else if (ix.size) sbSet('sbScan', 'ok', T('Tanıma hazır · {key} / Shift+Tık', { key: showAccel((sbState.keys || {}).scanItem) || 'F3' }), T('Oyunda imleci bir eşyanın üstüne getir ve tuşa bas, ya da eşyaya Shift + sol tık yap'));
    else if (el) el.hidden = false;
  }
  sbSet(
    'sbData',
    tasksOk && itemsOk ? 'ok' : tasksOk ? 'warn' : 'bad',
    tasksOk ? T('{n} görev', { n: state.tasks.length }) + (itemsOk ? ' · ' + T('{n} eşya', { n: Object.keys(idb.data.items).length }) : ' · ' + T('eşyalar yükleniyor')) : T('Görevler yükleniyor'),
    $('questStatus')?.textContent || ''
  );
}

function initStatusBar() {
  if (!IS_MAIN) return;
  sbTick();
  setInterval(sbTick, 5000);
  $('sbVer').textContent = '🔒 ' + T('salt okunur · oyuna dokunmaz');
  $('sbVer').title = T('Sadece oyunun diske yazdığı log ve ekran görüntüsü dosyalarını okur. Oyun işlemine, belleğe, ağ trafiğine dokunmaz.');
  $('sbLogs').onclick = $('sbShots').onclick = () => openSettings();
  $('sbGame').onclick = () => typeof showPage === 'function' && showPage('raids');
  $('sbHelp').onclick = showShortcutHelp;
  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
    if (!$('modal').hidden || typing) return;
    if (e.key === '?' || (e.key === 'F1' && !e.ctrlKey)) {
      e.preventDefault();
      showShortcutHelp();
    } else if (e.ctrlKey && !e.shiftKey && /^[0-8]$/.test(e.key) && typeof showPage === 'function') {
      e.preventDefault();
      showPage(['overview', 'map', 'tree', 'items', 'hideout', 'traders', 'raids', 'intel', 'kits'][+e.key]);
    }
  });
}

async function showShortcutHelp() {
  const ov = await tq.getOverlayState();
  const kbd = (s) => s.split('+').map((k) => `<kbd>${esc(k)}</kbd>`).join('<i>+</i>');
  const rows = (list) => list.map(([k, t]) => `<div class="kr"><span>${t}</span><span class="keys">${k}</span></div>`).join('');
  const global = Object.keys(ov.defaults)
    .filter((k) => ov.keys[k])
    .map((k) => [kbd(showAccel(ov.keys[k])), esc(ov.labels[k])]);
  const body = `<div class="kgrid">
    <div><h3>${T('Bu pencerede')}</h3>${rows([
      [kbd('Ctrl+K'), T('Her şeyi ara (görev, eşya, harita, tüccar)')],
      [kbd('/'), T('Hızlı arama')],
      [kbd('Ctrl+B'), T('Görev panelini gizle / göster')],
      [kbd('Ctrl+0'), T('Genel bakış')],
      [`${kbd('Ctrl+1')} … ${kbd('8')}`, T('Sayfalar: Harita, Ağaç, Eşyalar, Hideout, Tüccarlar, Raid, Intel, Kitler')],
      [kbd('?'), T('Bu yardım')],
      [kbd('Esc'), T('Pencereyi / aramayı kapat')],
    ])}</div>
    <div><h3>${T('Oyun içindeyken (her yerde çalışır)')}</h3>${rows(global) || `<p class="muted">${T('Atanmış kısayol yok.')}</p>`}
    <p class="muted small">${T('Değiştirmek için: Ayarlar → Kısayollar.')}</p></div>
  </div>
  <p class="muted small">${T("İpucu: Oyunda ekran görüntüsü tuşuna her bastığında konumun haritada güncellenir. Tuşu Tarkov ayarlarından bağla (Steam'in F12'siyle çakışmasın).")}</p>`;
  const c = await modal(T('Klavye kısayolları'), body, [
    { id: 'settings', label: T('Kısayolları değiştir') },
    { id: 'ok', label: T('Tamam'), primary: true },
  ]);
  if (c === 'settings') {
    openSettings.tab = 'keys';
    openSettings();
  }
}

// i18n.js translates static HTML on DOMContentLoaded; the (already translated) text here should be written after that
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initStatusBar, { once: true });
else initStatusBar();
