'use strict';
// Oyunun üstünde duran pencereler: minimap ve GPS. Sadece Windows penceresi; oyuna hiçbir şekilde dokunmaz.
// Kısayollar Windows'a kaydedilir (globalShortcut): oyuna tuş GÖNDERMEZ, sadece basıldığını dinler.
// Not: Tarkov "Fullscreen" (exclusive) modundayken hiçbir pencere üstte görünemez; "Borderless" gerekir.
const { BrowserWindow, globalShortcut, screen, ipcMain } = require('electron');
const path = require('path');
const { T } = require('./i18n');

const KINDS = {
  minimap: { width: 420, height: 420, transparent: false, title: 'Minimap' },
  gps: { width: 260, height: 370, transparent: true, title: 'GPS' },
  // Eşya bul: yazı yazılan pencere, kilitten etkilenmez; açılınca odak alır, Esc ile kapanır
  finder: { width: 420, height: 600, transparent: false, title: 'Eşya bul', interactive: true },
  // Tanıma sonucu imlecin yanında: tıklamalar içinden geçer, odak almaz, kendiliğinden kaybolur
  tip: { width: 320, height: 150, transparent: true, title: 'Eşya bilgisi', tip: true },
};

const DEFAULT_KEYS = {
  toggleMinimap: 'F10',
  toggleGps: 'F9',
  seeThrough: 'F6',
  zoomPlayer: 'F7',
  overview: 'F8',
  lock: 'CommandOrControl+Shift+L',
  toggleFinder: 'CommandOrControl+Shift+F',
  scanItem: 'F3',
  openLastWiki: '',
  openLastDev: '',
};
const KEY_LABELS = {
  toggleMinimap: 'Minimap aç/kapa',
  toggleGps: 'GPS aç/kapa',
  seeThrough: 'Minimap yarı saydam',
  zoomPlayer: 'Oyuncuya yakınlaş',
  overview: 'Tüm harita',
  lock: 'Kilitle / taşı',
  toggleFinder: 'Eşya bul penceresi',
  scanItem: 'İmlecin altındaki eşyayı tanı',
  openLastWiki: 'Son tanınan eşyanın wiki sayfası',
  openLastDev: 'Son tanınan eşyanın tarkov.dev sayfası',
};

function createOverlays({ getSettings, saveSettings, send, onScan, onOpenLast }) {
  const wins = { minimap: null, gps: null, finder: null, tip: null };
  let locked = true;

  const cfg = () => {
    const s = getSettings();
    s.overlays ||= {};
    for (const k of Object.keys(KINDS)) s.overlays[k] ||= { visible: false, bounds: null, seeThrough: false, opacity: 0.55 };
    return s.overlays;
  };
  let saveTimer = null;
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveSettings(), 400);
  };

  function applyLock(w) {
    if (!w || w.isDestroyed()) return;
    if (w === wins.finder) return w.webContents.send('overlay-lock', false);
    if (w === wins.tip) return w.setIgnoreMouseEvents(true); // bilgi kutusu her zaman tıklanamaz
    w.setIgnoreMouseEvents(locked, { forward: true });
    w.setResizable(!locked);
    w.setFocusable(!locked);
    w.webContents.send('overlay-lock', locked);
  }
  function applySeeThrough(kind) {
    const w = wins[kind];
    if (!w || w.isDestroyed()) return;
    const c = cfg()[kind];
    w.setOpacity(c.seeThrough ? c.opacity : 1);
  }

  function defaultBounds(kind) {
    const wa = screen.getPrimaryDisplay().workArea;
    const k = KINDS[kind];
    if (kind === 'finder') return { x: wa.x + Math.round((wa.width - k.width) / 2), y: wa.y + 80, width: k.width, height: k.height };
    return kind === 'gps'
      ? { x: wa.x + wa.width - k.width - 40, y: wa.y + wa.height - k.height - 60, width: k.width, height: k.height }
      : { x: wa.x + wa.width - k.width - 40, y: wa.y + 60, width: k.width, height: k.height };
  }
  function visibleOnSomeScreen(b) {
    return screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return b.x < a.x + a.width - 40 && b.x + b.width > a.x + 40 && b.y < a.y + a.height - 40 && b.y + b.height > a.y;
    });
  }

  function open(kind, opts = {}) {
    if (wins[kind] && !wins[kind].isDestroyed()) return wins[kind];
    const c = cfg()[kind];
    const b = c.bounds && visibleOnSomeScreen(c.bounds) ? c.bounds : defaultBounds(kind);
    const w = new BrowserWindow({
    icon: path.join(__dirname, 'assets', 'icon.png'),
      ...b,
      frame: false,
      transparent: KINDS[kind].transparent,
      backgroundColor: KINDS[kind].transparent ? '#00000000' : '#0e1013',
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: !KINDS[kind].tip && (KINDS[kind].interactive || !locked),
      focusable: !KINDS[kind].tip,
      hasShadow: !KINDS[kind].tip,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      title: T(KINDS[kind].title),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setMenuBarVisibility(false);
    w.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { view: kind } });
    w.once('ready-to-show', () => {
      if (KINDS[kind].tip) {
        applyLock(w); // görünürlüğü showTip yönetir
        return;
      }
      if (KINDS[kind].interactive && !opts.inactive) {
        w.show(); // yazmak için odak gerekli
        w.focus();
      } else w.showInactive(); // oyundan odağı çalma
      applyLock(w);
      applySeeThrough(kind);
    });
    const remember = () => {
      if (!w.isDestroyed()) {
        cfg()[kind].bounds = w.getBounds();
        persist();
      }
    };
    if (!KINDS[kind].tip) {
      w.on('moved', remember);
      w.on('resized', remember);
    }
    w.on('closed', () => {
      wins[kind] = null;
      send('overlay-state', state());
    });
    wins[kind] = w;
    if (!KINDS[kind].tip) {
      c.visible = true;
      persist();
    }
    send('overlay-state', state());
    return w;
  }
  function close(kind) {
    const w = wins[kind];
    cfg()[kind].visible = false;
    persist();
    if (w && !w.isDestroyed()) w.close();
    send('overlay-state', state());
  }
  function toggle(kind) {
    const w = wins[kind];
    if (!w || w.isDestroyed()) return open(kind);
    // Eşya bul: açık ama arkadaysa (ya da kendiliğinden gizlendiyse) öne getir, öndeyse kapat
    if (KINDS[kind].interactive && (!w.isFocused() || !w.isVisible())) {
      if (kind === 'finder') clearTimeout(autoHideTimer);
      w.show();
      w.focus();
      w.webContents.send('overlay-cmd', 'focusSearch');
      return w;
    }
    return close(kind);
  }
  function setLocked(v) {
    locked = !!v;
    for (const w of Object.values(wins)) applyLock(w);
    send('overlay-state', state());
  }
  function toggleSeeThrough(kind = 'minimap') {
    const c = cfg()[kind];
    c.seeThrough = !c.seeThrough;
    persist();
    applySeeThrough(kind);
    send('overlay-state', state());
  }
  function state() {
    const c = cfg();
    return {
      locked,
      minimap: { open: !!(wins.minimap && !wins.minimap.isDestroyed()), seeThrough: c.minimap.seeThrough },
      gps: { open: !!(wins.gps && !wins.gps.isDestroyed()), seeThrough: c.gps.seeThrough },
      finder: { open: !!(wins.finder && !wins.finder.isDestroyed() && wins.finder.isVisible()) },
      keys: keys(),
      defaults: DEFAULT_KEYS,
      labels: Object.fromEntries(Object.entries(KEY_LABELS).map(([k, v]) => [k, T(v)])),
      keyErrors,
    };
  }

  // ---------- kısayollar ----------
  let keyErrors = [];
  const keys = () => ({ ...DEFAULT_KEYS, ...(getSettings().hotkeys || {}) });
  const actions = {
    toggleMinimap: () => toggle('minimap'),
    toggleGps: () => toggle('gps'),
    seeThrough: () => toggleSeeThrough('minimap'),
    zoomPlayer: () => send('overlay-cmd', 'zoomPlayer'),
    overview: () => send('overlay-cmd', 'overview'),
    lock: () => setLocked(!locked),
    toggleFinder: () => toggle('finder'),
    scanItem: () => onScan?.(),
    openLastWiki: () => onOpenLast?.('wiki'),
    openLastDev: () => onOpenLast?.('dev'),
  };
  // ---------- imlecin yanındaki bilgi kutusu ----------
  let tipTimer = null;
  let tipAnchor = null;
  const TIP_MS = 7000;
  function placeTip(w, h) {
    if (!tipAnchor || w.isDestroyed()) return;
    const wa = screen.getDisplayNearestPoint(tipAnchor).workArea;
    const width = KINDS.tip.width;
    const height = Math.max(60, Math.min(Math.round(h || KINDS.tip.height), 480));
    // imlecin sağ altı; sığmazsa sola / yukarı
    let x = tipAnchor.x + 28;
    let y = tipAnchor.y + 18;
    if (x + width > wa.x + wa.width) x = tipAnchor.x - width - 16;
    if (y + height > wa.y + wa.height) y = wa.y + wa.height - height - 4;
    x = Math.max(wa.x, x);
    y = Math.max(wa.y, y);
    w.setBounds({ x, y, width, height });
  }
  function showTip(payload) {
    tipAnchor = screen.getCursorScreenPoint();
    const w = wins.tip && !wins.tip.isDestroyed() ? wins.tip : open('tip', { inactive: true });
    const go = () => {
      w.webContents.send('overlay-cmd', { cmd: 'showTip', ...payload, hideMs: TIP_MS });
      placeTip(w, w.getBounds().height);
      w.showInactive();
      w.setAlwaysOnTop(true, 'screen-saver');
      w.setIgnoreMouseEvents(true);
    };
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => setTimeout(go, 200));
    else go();
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => !w.isDestroyed() && w.hide(), TIP_MS);
    return w;
  }
  ipcMain.handle('tip:size', (e, h) => {
    const w = wins.tip;
    if (w && !w.isDestroyed() && e.sender === w.webContents) placeTip(w, +h);
    return true;
  });
  // Tanınan eşyayı Eşya bul penceresinde göster; oyundan odağı çalmadan (showInactive)
  // Akıllı gizlenme: tarama sonucu birkaç saniye sonra kendiliğinden kaybolur.
  // Fare pencerenin üstündeyse ya da pencereye tıklandıysa (odak) beklenir.
  let autoHideTimer = null;
  const AUTO_HIDE_MS = 9000;
  function cursorOver(w) {
    const p = screen.getCursorScreenPoint();
    const b = w.getBounds();
    return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
  }
  function scheduleAutoHide(w, ms) {
    clearTimeout(autoHideTimer);
    autoHideTimer = setTimeout(() => {
      if (process.env.TQ_DEBUG) console.log('[autoHide]', { visible: !w.isDestroyed() && w.isVisible(), focused: !w.isDestroyed() && w.isFocused(), over: !w.isDestroyed() && cursorOver(w) });
      if (w.isDestroyed() || !w.isVisible()) return;
      if (w.isFocused()) return; // kullanıcı pencereyle uğraşıyor: kendisi kapatır
      if (cursorOver(w)) return scheduleAutoHide(w, 2500);
      w.hide();
      send('overlay-state', state());
    }, ms);
  }
  function showItem(payload) {
    const w = wins.finder && !wins.finder.isDestroyed() ? wins.finder : open('finder', { inactive: true });
    const autoHide = getSettings().finderAutoHide !== false && !w.isFocused();
    const go = () => w.webContents.send('overlay-cmd', { cmd: 'showItem', ...payload, hideMs: autoHide ? AUTO_HIDE_MS : 0 });
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => setTimeout(go, 300));
    else go();
    if (!w.isVisible()) w.showInactive();
    if (autoHide) {
      scheduleAutoHide(w, AUTO_HIDE_MS);
      if (!w._tqFocusHook) {
        w._tqFocusHook = true;
        w.on('focus', () => {
          clearTimeout(autoHideTimer);
          w.webContents.send('overlay-cmd', { cmd: 'stopAutoHide' });
        });
      }
    } else clearTimeout(autoHideTimer);
    return w;
  }
  function registerKeys() {
    globalShortcut.unregisterAll();
    keyErrors = [];
    for (const [action, accel] of Object.entries(keys())) {
      if (!accel) continue;
      let ok = false;
      try {
        ok = globalShortcut.register(accel, actions[action]);
      } catch {}
      if (!ok) keyErrors.push(T('{key} ({label}) kaydedilemedi: başka bir program kullanıyor olabilir', { key: accel, label: KEY_LABELS[action] ? T(KEY_LABELS[action]) : action }));
    }
    send('overlay-state', state());
  }
  // Ayarlarda yeni tuş yakalanırken kısayollar geçici olarak bırakılır (yoksa Windows tuşu yutar)
  ipcMain.handle('hotkeys:pause', (_e, v) => {
    if (v) globalShortcut.unregisterAll();
    else registerKeys();
    return state();
  });

  ipcMain.handle('overlay:toggle', (_e, kind) => (KINDS[kind] ? (toggle(kind), state()) : state()));
  ipcMain.handle('overlay:lock', (_e, v) => (setLocked(v), state()));
  ipcMain.handle('overlay:seeThrough', (_e, kind) => (KINDS[kind] ? (toggleSeeThrough(kind), state()) : state()));
  ipcMain.handle('overlay:state', () => state());

  function restore() {
    for (const k of Object.keys(KINDS)) if (cfg()[k].visible && !KINDS[k].interactive) open(k);
  }
  function dispose() {
    globalShortcut.unregisterAll();
  }
  return { open, close, toggle, setLocked, registerKeys, restore, dispose, state, wins, showItem, showTip };
}

module.exports = { createOverlays, DEFAULT_KEYS };
