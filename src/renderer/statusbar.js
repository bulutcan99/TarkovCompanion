'use strict';
// Bottom status bar (game/raid, logs, screenshots, data) + keyboard shortcut help.
// Main window only. Information is read from the main process; the game's files are only looked at, never modified.

const sbState = { last: null, raidSince: null };
// Empty pages say first what is missing (null until the first status arrives)
function setupWarnHtml(kind) {
  const s = sbState.last;
  if (!s) return '';
  if (kind === 'logs' && !s.logsOk)
    return `<div class="setup-warn">⚠ <span>${T("Oyunun log klasörü bulunamadı; raid'ler, görev ilerlemesi ve oturum bilgisi loglardan okunur.")}</span><button data-opensettings="1">${T('Ayarları aç')}</button></div>`;
  if (kind === 'shots' && !s.shotsOk)
    return `<div class="setup-warn">⚠ <span>${T('Ekran görüntüsü klasörü bulunamadı; konum ekran görüntülerinden okunur.')}</span><button data-opensettings="1">${T('Ayarları aç')}</button></div>`;
  return '';
}
document.addEventListener('click', (e) => e.target.closest('[data-opensettings]') && openSettings());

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
  if (!sbState.ocr && tq.ocrInfo) tq.ocrInfo().then((o) => (sbState.ocr = o)).catch(() => (sbState.ocr = { english: true }));
  if (!sbState.keys) tq.getOverlayState().then((o) => (sbState.keys = o.keys)).catch(() => {});
  let s;
  try {
    s = await tq.getStatus();
  } catch {
    return;
  }
  const prev = sbState.last;
  sbState.last = s;
  if (IS_MAIN && (prev?.logsOk !== s.logsOk || prev?.shotsOk !== s.shotsOk)) {
    // the empty pages' "folder not found" notice follows the status
    const cur = typeof page !== 'undefined' ? page.current : '';
    if (cur === 'raids' && typeof renderRaids === 'function') renderRaids();
    if (cur === 'intel' && typeof renderIntel === 'function') renderIntel();
    const pi = $('posInfo');
    if (pi && !state.lastPos) {
      if (!s.shotsOk) (pi.textContent = T('Ekran görüntüsü klasörü bulunamadı · Ayarlar'), pi.classList.add('bad'), (pi.dataset.nofolder = '1'));
      else if (pi.dataset.nofolder) (pi.textContent = T('Konum bekleniyor: oyunda ekran görüntüsü tuşuna bas.'), pi.classList.remove('bad'), delete pi.dataset.nofolder);
    }
  }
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
    else if (ix.size && sbState.ocr && !sbState.ocr.english)
      // without an English recognizer the names are read worse: say how to add it
      sbSet('sbScan', 'warn', T('Tanıma: İngilizce OCR yok'), T('Windows İngilizce metin tanıma paketi kurulu değil ({lang} kullanılıyor); eşya, görev ve kit okuması daha zayıf olur. Ekle: Windows Ayarlar → Saat ve dil → Dil ve bölge → Dil ekle → English (United States).', { lang: sbState.ocr.lang || '?' }));
    else if (ix.size) sbSet('sbScan', 'ok', T('Tanıma hazır · {key}', { key: showAccel((sbState.keys || {}).scanItem) || 'F3' }), T('Oyunda imleci bir eşyanın üstüne getir ve tuşa bas'));
    else if (el) el.hidden = false;
  }
  sbSet(
    'sbData',
    tasksOk && itemsOk ? 'ok' : tasksOk ? 'warn' : 'bad',
    tasksOk ? T('Veri') + ': ' + T('{n} görev', { n: state.tasks.length }) + (itemsOk ? ' · ' + T('{n} eşya', { n: Object.keys(idb.data.items).length }) : ' · ' + T('eşyalar yükleniyor')) : T('Görevler yükleniyor'),
    $('questStatus')?.textContent || T("tarkov.dev'den yüklenen oyun verisi: oyundaki tüm görevler ve eşyalar. Kalan sayın değil; ilerlemen Genel bakış sayfasında.")
  );
}

function initStatusBar() {
  if (!IS_MAIN) return;
  sbTick();
  setInterval(sbTick, 5000);
  initScavAndServer();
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
    } else if (e.ctrlKey && !e.shiftKey && !e.altKey && /^[0-9]$/.test(e.key) && typeof showPage === 'function') {
      const p = navPages()[+e.key];
      if (p) (e.preventDefault(), showPage(p));
    } else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'g' && typeof showPage === 'function') {
      e.preventDefault();
      showPage('guns');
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
      ...[...document.querySelectorAll('#pageNav button[data-page]')].filter((b) => navKey(b.dataset.page)).map((b) => [kbd(navKey(b.dataset.page)), esc(b.textContent)]),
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

// ---------- Scav cooldown (a timer you start when you go into a Scav raid; the game doesn't log the side) ----------
const scavMin = () => +localStorage.getItem('scavMin') || 20;
const scavTimer = () => (state.progress?.timers || []).find((t) => t.craftId === 'scav');
function sbScavTick() {
  const b = $('sbScav');
  if (!b) return;
  const t = scavTimer();
  const left = t ? t.endsAt - Date.now() : null;
  b.classList.toggle('live', left != null && left > 0);
  b.classList.toggle('ok', left != null && left <= 0);
  b.textContent = left == null ? 'Scav' : left > 0 ? `Scav ${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}` : T('Scav hazır');
  // ran out while the app was open: toast, chime and voice (the Windows notification comes from the backend)
  if (sbState.scavLeft > 0 && left != null && left <= 0) {
    if (typeof toast === 'function') toast(T('Scav hazır: Scav raidine girebilirsin.'), { type: 'ok', ms: 15000 });
    chime();
    if (typeof say === 'function') say(T('Scav hazır'));
  }
  sbState.scavLeft = left;
}
// Short two-note chime made in the page (no sound files)
function chime() {
  try {
    const ac = new AudioContext();
    [880, 1320].forEach((f, i) => {
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.frequency.value = f;
      o.connect(g).connect(ac.destination);
      const t0 = ac.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
      o.start(t0);
      o.stop(t0 + 0.4);
    });
    setTimeout(() => ac.close(), 1200);
  } catch {}
}
async function sbScavClick() {
  const t = scavTimer();
  const choice = await modal(
    T('Scav bekleme süresi'),
    `<p>${T('Oyun, raidin PMC mi Scav mı olduğunu loglara yazmıyor. Scav raidine girince bu sayacı başlat; süre dolunca Windows bildirimi gelir.')}</p>
     <div class="field"><label>${T('Bekleme süresi (dakika, oyunda gördüğün)')}</label><input type="number" id="scavMinInput" data-enter min="1" max="60" value="${scavMin()}"/></div>`,
    [...(t ? [{ id: 'stop', label: T('Durdur') }] : []), { id: 'cancel', label: T('Vazgeç') }, { id: 'start', label: t ? T('Yeniden başlat') : T('Başlat'), primary: true }]
  );
  const m = Math.max(1, Math.min(60, +$('scavMinInput')?.value || scavMin()));
  localStorage.setItem('scavMin', String(m));
  if (choice === 'stop' || choice === 'start') if (t) state.progress = await tq.removeTimer(t.id);
  if (choice === 'start') {
    state.progress = await tq.addTimer({ craftId: 'scav', name: T('Scav hazır'), seconds: m * 60 });
    toast(T('Scav sayacı başladı: {n} dk. Süre dolunca bildirim ve ses gelir.', { n: m }), { type: 'ok' });
  } else if (choice === 'stop') toast(T('Scav sayacı durduruldu.'));
  sbState.scavLeft = null;
  sbScavTick();
}

// ---------- EFT server status (tarkov.dev, every 5 minutes) ----------
const SERVER_ST = { 0: 'ok', 1: 'warn', 2: 'warn', 3: 'bad' };
async function sbServerTick() {
  let s;
  try {
    s = await tq.getServerStatus({});
  } catch {
    return sbSet('sbServer', 'off', T('Sunucular ?'), T('Sunucu durumu alınamadı'));
  }
  const bad = (s.services || []).filter((x) => x.status);
  const worst = Math.max(s.general?.status || 0, ...bad.map((x) => x.status));
  const names = bad.map((x) => x.name).join(', ');
  sbSet('sbServer', SERVER_ST[worst] || 'warn', worst ? T('Sunucu sorunu: {list}', { list: names || T('genel') }) : T('Sunucular OK'), (s.general?.message || '') + (s.messages?.length ? ' · ' + s.messages.join(' · ') : '') || T('EFT sunucu durumu (tarkov.dev)'));
  if (worst && !sbState.serverWarned) {
    sbState.serverWarned = true;
    if (typeof toast === 'function') toast(T('EFT sunucularında sorun var: {list}', { list: names || T('genel') }), { type: 'err', ms: 8000 });
  }
  if (!worst) sbState.serverWarned = false;
}
function initScavAndServer() {
  if (!IS_MAIN || !$('sbScav')) return;
  $('sbScav').onclick = sbScavClick;
  sbScavTick();
  setInterval(sbScavTick, 1000);
  sbServerTick();
  setInterval(sbServerTick, 5 * 60e3);
}
