// Tauri bridge: connects the window.tq API used by the UI to the Rust backend.
// In Electron, preload.js already defines window.tq; in that case this file does nothing.
(() => {
  if (window.tq || !window.__TAURI__) return;
  // UI errors are collected for the self-test (in Electron, console messages were written to the terminal)
  window.__tqErrors = [];
  const note = (m) => window.__tqErrors.length < 50 && window.__tqErrors.push(String(m).slice(0, 400));
  window.addEventListener('error', (e) => note(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
  document.addEventListener('securitypolicyviolation', (e) => note(`csp blocked ${e.violatedDirective}: ${e.blockedURI}`));
  window.addEventListener('unhandledrejection', (e) => note('promise: ' + (e.reason?.message || e.reason)));
  const ce = console.error.bind(console);
  console.error = (...a) => (note(a.map(String).join(' ')), ce(...a));
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  // The single command on the Rust side: ipc(channel, arg). Channel names are the same as in Electron.
  const call = (channel, arg) =>
    invoke('ipc', { channel, arg: arg === undefined ? null : arg }).catch((e) => {
      throw new Error(typeof e === 'string' ? e : e?.message || String(e));
    });
  const on = (channel) => (cb) => {
    let off = null;
    let dead = false;
    listen(channel, (ev) => cb(ev.payload)).then((u) => (dead ? u() : (off = u)));
    return () => (dead = true) && off && off();
  };
  // Rust sends binary data as base64 text (or a number array); the UI expects a Uint8Array
  const bytes = (b) => {
    if (b == null) return b;
    if (typeof b === 'string') {
      const s = atob(b);
      const out = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
      return out;
    }
    return Array.isArray(b) ? Uint8Array.from(b) : b;
  };
  window.tq = {
    // Rust sets window.__TQ_I18N__ before the page loads
    i18n: window.__TQ_I18N__ || { lang: 'en', dict: {} },
    getTasks: (o) => call('data:tasks', o),
    getStatus: () => call('status:get'),
    setZoom: (z) => call('ui:zoom', z),
    scanIcons: (ids) => call('scan:icons', ids).then((list) => (list || []).map((x) => ({ ...x, buf: bytes(x.buf) }))),
    scanIndexLoad: () => call('scan:indexLoad'),
    scanIndexSave: (d) => call('scan:indexSave', d),
    scanResult: (r) => call('scan:result', r),
    onScanImage: (cb) => on('scan-image')((p) => cb({ ...p, data: bytes(p.data) })),
    squadState: () => call('squad:state'),
    squadHost: () => call('squad:host'),
    squadJoin: (code) => call('squad:join', code),
    squadLeave: () => call('squad:leave'),
    squadProfile: (p) => call('squad:profile', p),
    squadProfileGet: () => call('squad:profileGet'),
    squadNeeds: (l) => call('squad:needs', l),
    squadQuests: (l) => call('squad:quests', l),
    scanHistory: () => call('scan:history'),
    scanHistoryClear: () => call('scan:historyClear'),
    onScanHistory: on('scan-history'),
    questShots: (o) => call('ocr:questShots', o),
    getSession: () => call('session:get'),
    getIntel: (o) => call('data:intel', o),
    getSeason: (o) => call('data:season', o),
    getSeasonPerks: (o) => call('data:seasonPerks', o),
    getServerStatus: (o) => call('data:serverStatus', o),
    onSession: on('session'),
    onGameEvent: on('game-event'),
    onOcrProgress: on('ocr-progress'),
    kitsGet: () => call('kits:get'),
    kitsSave: (d) => call('kits:save', d),
    kitShots: (o) => call('kits:shots', o),
    // Rust returns bytes as base64; the UI expects a Uint8Array
    kitShotBytes: (f) => call('kits:shotBytes', f).then(bytes),
    kitLayout: (f) => call('kits:layout', f),
    onKitShot: on('kit-shot'),
    onShotsCleaned: on('shots-cleaned'),
    onUpdateStatus: on('update-status'),
    updateCheck: () => call('update:check'),
    updateDownload: () => call('update:download'),
    updateInstall: () => call('update:install'),
    tipSize: (h) => call('tip:size', h),
    progressExport: (ui) => call('progress:export', { ui }),
    progressImport: () => call('progress:import'),
    progressReset: (o) => call('progress:reset', o),
    progressBackups: () => call('progress:backups'),
    progressBackup: () => call('progress:backup'),
    openBackups: () => call('progress:openBackups'),
    onSquad: on('squad'),
    statsFindAid: () => call('stats:findAid'),
    statsSettings: (p) => call('stats:settings', p),
    statsGet: (o) => call('stats:get', o),
    getMapsJson: () => call('data:mapsJson'),
    getAsset: (url) => call('data:asset', url),
    getWikiGuide: (link) => call('data:wikiGuide', link),
    getWikiImage: (url) => call('data:wikiImage', url),
    getMapLayers: (map) => call('data:mapLayers', map),
    getTraders: (o) => call('data:traders', o),
    getHideout: (o) => call('data:hideout', o),
    getRaids: () => call('raids:get'),
    getItems: (o) => call('data:items', o),
    itemInfo: (id) => call('data:itemInfo', id),
    guns: () => call('data:guns'),
    addTimer: (t) => call('timers:add', t),
    removeTimer: (id) => call('timers:remove', id),
    getMarkers: (map) => call('markers:get', map),
    setMarkers: (map, list) => call('markers:set', { map, list }),
    notify: (title, body) => call('app:notify', { title, body }),
    getSettings: () => call('settings:get'),
    setSettings: (p) => call('settings:set', p),
    browseFolder: (cur) => call('settings:browse', cur),
    detectFolders: () => call('settings:detect'),
    logsInfo: () => call('logs:info'),
    getProgress: () => call('progress:get'),
    setQuests: (l) => call('progress:setQuests', l),
    setObjective: (id, done, count) => call('progress:setObjective', { id, done, count }),
    setMeta: (m) => call('progress:setMeta', m),
    getState: () => call('state:get'),
    openExternal: (url) => call('app:openExternal', url),
    openLogs: () => call('app:openLogs'),
    diagnostics: () => call('app:diagnostics'),
    ocrInfo: () => call('app:ocrInfo'),
    changelog: () => call('app:changelog'),
    onPosition: on('position'),
    onScreens: on('screens'),
    onRaidMap: on('raid-map'),
    onProgress: on('progress'),
    onQuestEvent: on('quest-event'),
    onMode: on('mode'),
    refreshItems: () => call('data:refreshItems'),
    onItemsRefreshed: on('items-refreshed'),
    selectMap: (name) => call('map:select', name),
    onMapSelect: on('map-select'),
    toggleOverlay: (k) => call('overlay:toggle', k),
    lockOverlays: (v) => call('overlay:lock', v),
    seeThroughOverlay: (k) => call('overlay:seeThrough', k),
    getOverlayState: () => call('overlay:state'),
    onOverlayState: on('overlay-state'),
    onOverlayLock: on('overlay-lock'),
    onMarkers: on('markers'),
    onRaids: on('raids'),
    onOverlayCmd: on('overlay-cmd'),
    pauseHotkeys: (v) => call('hotkeys:pause', v),
    phoneStatus: () => call('phone:status'),
    phoneToggle: (v) => call('phone:toggle', v),
    phoneNewKey: () => call('phone:newKey'),
  };
  // page errors go to the app's log file (Settings → About → Open log folder); a few per minute at most
  let logged = 0;
  setInterval(() => (logged = 0), 60000);
  const logErr = (m) => logged++ < 5 && call('app:log', String(m).slice(0, 600)).catch(() => {});
  window.addEventListener('error', (e) => logErr(`${e.message} @ ${(e.filename || '').split('/').pop()}:${e.lineno}`));
  document.addEventListener('securitypolicyviolation', (e) => logErr(`csp blocked ${e.violatedDirective}: ${e.blockedURI}`));
  window.addEventListener('unhandledrejection', (e) => logErr(`unhandled: ${e.reason?.stack || e.reason}`));
  // open https links in the default browser (Electron's setWindowOpenHandler)
  const origOpen = window.open;
  window.open = (url, ...rest) => (typeof url === 'string' && url.startsWith('https://') ? (call('app:openExternal', url), null) : origOpen.call(window, url, ...rest));
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="https://"]');
    if (a && (a.target === '_blank' || !a.closest('.leaflet-container'))) {
      e.preventDefault();
      call('app:openExternal', a.href);
    }
  });
})();
