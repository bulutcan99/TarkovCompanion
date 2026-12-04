'use strict';
// Ana süreç. KURAL: oyun işlemine, belleğe, ağ trafiğine, BattlEye'a dokunmaz.
// Sadece oyunun diske yazdığı ekran görüntüsü ADLARINI ve log dosyalarını salt okunur ('r') okur.
const { app, BrowserWindow, ipcMain, shell, dialog, Notification } = require('electron');
const { createScanner } = require('./scan');
const { createClickHook } = require('./clickhook');
const { createSquad } = require('./squad');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { parseScreenshotName, parseApplicationLog, parsePushLog, parseBackendLog, parseNetworkLog } = require('./parsers');
const { createSession } = require('./gamesession');
const { bossesFromRaw, ammoFromRaw } = require('./extradata');
const { createKits } = require('./kits');
const { createUpdater } = require('./updater');
const { loadTasks } = require('./tarkovdata');
const i18n = require('./i18n');
const { T } = i18n;
const { getText, buildLayers } = require('./maplayers');
const { createOverlays, DEFAULT_KEYS } = require('./overlays');
const { createPhoneServer } = require('./phone');
const { findInteractiveMap } = require('./renderer/mapcore');
const { buildHideout } = require('./hideout');
const { createRaidTracker, mergeRaids } = require('./raids');
const { buildItemDb } = require('./itemdb');
const crypto = require('crypto');

const MAPS_JSON_URL = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json';
const ALLOWED_ASSET_HOSTS = ['assets.tarkov.dev', 'raw.githubusercontent.com'];
const MODES = ['regular', 'pve', 'pvp-season'];

// Veri klasörü ürün adından bağımsız kalsın (%APPDATA%\tarkov-yardimci): ad değişse de ilerleme kaybolmaz
app.setPath('userData', process.env.TQ_USERDATA || path.join(app.getPath('appData'), 'tarkov-yardimci'));
const APP_NAME = 'Tarkov Companion';

// Tek kopya: ikinci kez açılırsa var olan pencere öne gelir
if (!process.env.TQ_SELFTEST && !app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

let win = null;
const userDir = () => app.getPath('userData');
const cacheDir = () => path.join(userDir(), 'cache');
const settingsFile = () => path.join(userDir(), 'settings.json');
const progressFile = () => path.join(userDir(), 'progress.json');
const raidsFile = () => path.join(userDir(), 'raids.json');

// ---------- yardımcılar ----------
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}
const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
// Tüm pencerelere (ana pencere + minimap + GPS) gönder; telefonu da haberdar et
const PHONE_CHANNELS = new Set(['position', 'map-select', 'progress', 'mode', 'markers']);
let phone = null;
function send(channel, payload, except) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed() && w.webContents !== except) w.webContents.send(channel, payload);
  }
  if (PHONE_CHANNELS.has(channel)) phone?.notify();
}

// ---------- klasörleri otomatik bul ----------
function logCandidates() {
  const out = [];
  for (const d of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const r = `${d}:\\`;
    out.push(
      path.join(r, 'Battlestate Games', 'Escape from Tarkov', 'Logs'),
      path.join(r, 'Battlestate Games', 'EFT', 'Logs'),
      path.join(r, 'SteamLibrary', 'steamapps', 'common', 'Escape from Tarkov', 'build', 'logs'),
      path.join(r, 'Steam', 'steamapps', 'common', 'Escape from Tarkov', 'build', 'logs'),
      path.join(r, 'Program Files (x86)', 'Steam', 'steamapps', 'common', 'Escape from Tarkov', 'build', 'logs')
    );
  }
  return out;
}
function screenshotCandidates() {
  const home = app.getPath('home');
  return [
    path.join(app.getPath('documents'), 'Escape from Tarkov', 'Screenshots'),
    path.join(home, 'Documents', 'Escape from Tarkov', 'Screenshots'),
    path.join(home, 'OneDrive', 'Documents', 'Escape from Tarkov', 'Screenshots'),
    path.join(home, 'OneDrive', 'Belgeler', 'Escape from Tarkov', 'Screenshots'),
  ];
}
const detectLogsDir = () => logCandidates().find(isDir) || null;
const detectShotsDir = () => screenshotCandidates().find(isDir) || null;

// ---------- ayarlar ----------
function defaultSettings() {
  return {
    screenshotsDir: detectShotsDir() || screenshotCandidates()[0],
    logsDir: detectLogsDir() || 'E:\\Battlestate Games\\Escape from Tarkov\\Logs',
    gameMode: 'auto', // auto | regular | pve | pvp-season
    lang: 'en',
  };
}
let settings = null;

// ---------- ilerleme (moda göre ayrı) ----------
// { version: 2, modes: { [mode]: { quests: {id:{status,source,time}}, objectives: {id:true}, level, setupDone } } }
let progress = null;
function emptyMode() {
  return { quests: {}, objectives: {}, level: null, setupDone: false };
}
function loadProgress() {
  const p = readJson(progressFile(), null) || {};
  if (p.version !== 2) {
    const old = p;
    const out = { version: 2, modes: {} };
    if (old.quests) out.modes.regular = { ...emptyMode(), quests: old.quests, objectives: old.objectives || {} };
    return out;
  }
  p.modes ||= {};
  return p;
}
function modeData(mode) {
  progress.modes[mode] ||= emptyMode();
  const m = progress.modes[mode];
  m.quests ||= {};
  m.objectives ||= {};
  return m;
}
const saveProgress = () => writeJson(progressFile(), progress);

// ---------- yedekler ----------
// Her gün ilk açılışta otomatik yedek (son 10 gün tutulur); içe aktarma ve sıfırlamadan önce de yedek alınır.
const backupDir = () => path.join(userDir(), 'backups');
// yerel saatle: 2026-12-04_01-36-38
function localStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}
function backupProgress(tag) {
  if (!fs.existsSync(progressFile())) return null;
  const file = path.join(backupDir(), `progress-${tag ? tag + '-' : ''}${localStamp()}.json`);
  fs.mkdirSync(backupDir(), { recursive: true });
  fs.copyFileSync(progressFile(), file);
  return file;
}
function dailyBackup() {
  try {
    const today = localStamp().slice(0, 10);
    fs.mkdirSync(backupDir(), { recursive: true });
    const daily = fs.readdirSync(backupDir()).filter((f) => /^progress-auto-/.test(f)).sort();
    if (!daily.some((f) => f.startsWith(`progress-auto-${today}`))) backupProgress('auto');
    const all = fs.readdirSync(backupDir()).filter((f) => /^progress-auto-/.test(f)).sort();
    for (const f of all.slice(0, Math.max(0, all.length - 10))) fs.unlinkSync(path.join(backupDir(), f));
  } catch {}
}
function validProgress(p) {
  return p && typeof p === 'object' && p.version === 2 && p.modes && typeof p.modes === 'object' && Object.keys(p.modes).every((k) => MODES.includes(k) && p.modes[k] && typeof p.modes[k] === 'object');
}
ipcMain.handle('progress:export', async () => {
  const stamp = new Date().toISOString().slice(0, 10);
  const r = await dialog.showSaveDialog(win, { title: T('İlerlemeyi dışa aktar'), defaultPath: path.join(app.getPath('documents'), `tarkov-yardimci-ilerleme-${stamp}.json`), filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  writeJson(r.filePath, { app: 'tarkov-yardimci', exportedAt: new Date().toISOString(), progress });
  return { ok: true, file: r.filePath };
});
ipcMain.handle('progress:import', async () => {
  const r = await dialog.showOpenDialog(win, { title: T('İlerlemeyi içe aktar'), properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return { ok: false };
  const d = readJson(r.filePaths[0], null);
  const p = d?.progress || d;
  if (!validProgress(p)) return { ok: false, error: T('Bu dosya Tarkov Companion ilerleme dosyası değil.') };
  const backup = backupProgress('ice-aktarma-oncesi');
  progress = p;
  saveProgress();
  send('progress', progressPayload());
  return { ok: true, backup };
});
// Yeni wipe ya da prestige: sadece seçili modun görev/hedef/hideout/eşya ilerlemesi sıfırlanır
ipcMain.handle('progress:reset', (_e, { keepLevel } = {}) => {
  const mode = activeMode();
  const backup = backupProgress('sifirlama-oncesi');
  const old = modeData(mode);
  progress.modes[mode] = { ...emptyMode(), level: keepLevel ? old.level : null, resetAt: new Date().toISOString() };
  saveProgress();
  send('progress', progressPayload());
  return { ok: true, backup, mode };
});
ipcMain.handle('progress:backups', () => {
  try {
    return { dir: backupDir(), list: fs.readdirSync(backupDir()).filter((f) => f.endsWith('.json')).sort().reverse().slice(0, 30) };
  } catch {
    return { dir: backupDir(), list: [] };
  }
});
ipcMain.handle('progress:openBackups', () => {
  fs.mkdirSync(backupDir(), { recursive: true });
  return shell.openPath(backupDir());
});

// Oyunun en son kullandığı mod (loglardan) ve uygulamada etkin mod
let modeTimeline = []; // [{time, mode}] zamana göre
let logMode = null;
const activeMode = () => (MODES.includes(settings.gameMode) ? settings.gameMode : logMode || 'regular');
function modeAt(time) {
  let m = null;
  for (const e of modeTimeline) if (e.time <= time) m = e.mode;
  return m;
}
function progressPayload() {
  const mode = activeMode();
  return { mode, logMode, ...modeData(mode) };
}

// ---------- tarkov.dev verisi (önbellekli) ----------
async function cachedFetch(key, fetcher, maxAgeMs) {
  const file = path.join(cacheDir(), key);
  let stat = null;
  try {
    stat = await fsp.stat(file);
  } catch {}
  if (stat && Date.now() - stat.mtimeMs < maxAgeMs) {
    return { data: await fsp.readFile(file, 'utf8'), fromCache: true };
  }
  try {
    const data = await fetcher();
    await fsp.mkdir(cacheDir(), { recursive: true });
    await fsp.writeFile(file, data, 'utf8');
    return { data, fromCache: false };
  } catch (err) {
    if (stat) return { data: await fsp.readFile(file, 'utf8'), fromCache: true, stale: true, error: String(err.message || err) };
    throw err;
  }
}

async function getTasks(force) {
  await initialScanDone;
  const mode = activeMode();
  const key = `tasks-v5-${mode}-${settings.lang}.json`;
  const r = await cachedFetch(key, async () => JSON.stringify(await loadTasks(mode, settings.lang)), force ? 0 : 6 * 3600e3);
  return { ...r, mode, data: JSON.parse(r.data) };
}
ipcMain.handle('data:tasks', (_e, { force } = {}) => getTasks(force));

async function getMapsJson() {
  const r = await cachedFetch('maps.json', async () => {
    const res = await fetch(MAPS_JSON_URL);
    if (!res.ok) throw new Error(`maps.json HTTP ${res.status}`);
    return await res.text();
  }, 24 * 3600e3);
  return { ...r, data: JSON.parse(r.data) };
}
ipcMain.handle('data:mapsJson', () => getMapsJson());

// Harita katmanları (çıkış, spawn, kilit, konteyner…) — moda göre ham veri bellekte tutulur
const layerRaw = new Map(); // mode -> Promise<raw>
function loadLayerRaw(mode) {
  if (!layerRaw.has(mode)) {
    const day = 24 * 3600e3;
    const get = (name) => cachedFetch(`raw-${mode}-${name}.json`, () => getText(`${mode}/${name}`), day).then((r) => JSON.parse(r.data));
    const p = Promise.all([get('maps'), get(`maps_${settings.lang}`), get(`items_${settings.lang}`)]).then(([maps, mapsL, itemsL]) => ({ maps, mapsL, itemsL }));
    p.catch(() => layerRaw.delete(mode));
    layerRaw.set(mode, p);
  }
  return layerRaw.get(mode);
}
// Tüccarlar: seviye gereksinimleri ve stok yenileme zamanı (resetTime sık değiştiği için kısa önbellek)
ipcMain.handle('data:traders', async (_e, { force } = {}) => {
  await initialScanDone;
  const mode = activeMode();
  const raw = await cachedFetch(`traders-${mode}.json`, () => getText(`${mode}/traders`), force ? 0 : 10 * 60e3);
  const tl = await cachedFetch(`traders-${mode}-${settings.lang}.json`, () => getText(`${mode}/traders_${settings.lang}`), 24 * 3600e3);
  const names = JSON.parse(tl.data).data || {};
  const list = Object.values(JSON.parse(raw.data).data || {}).map((t) => ({
    id: t.id,
    name: names[t.name] ?? t.normalizedName,
    normalizedName: t.normalizedName,
    imageLink: t.imageLink,
    currency: t.currency,
    resetTime: t.resetTime,
    levels: (t.levels || []).map((l) => ({ level: l.level, requiredPlayerLevel: l.requiredPlayerLevel, requiredReputation: l.requiredReputation, requiredCommerce: l.requiredCommerce })),
  }));
  return { mode, list, fromCache: raw.fromCache, stale: !!raw.stale, fetchedAt: Date.now() };
});

// Hideout: istasyonlar, üretimler ve kullanılan eşyaların fiyatı (items dosyası ~17 MB; 3 saat önbellek, sonuç bellekte)
const hideoutMem = new Map(); // mode -> { at, data }
ipcMain.handle('data:hideout', async (_e, { force } = {}) => {
  await initialScanDone;
  const mode = activeMode();
  const mem = hideoutMem.get(mode);
  if (!force && mem && Date.now() - mem.at < 30 * 60e3) return mem.data;
  const get = async (name, maxAge) => JSON.parse((await cachedFetch(`hideout-${mode}-${name}.json`, () => getText(`${mode}/${name}`), force ? 0 : maxAge)).data);
  const day = 24 * 3600e3;
  const [hideout, hideoutL, crafts, items, itemsL, traders, tradersL] = await Promise.all([
    get('hideout', day),
    get(`hideout_${settings.lang}`, day),
    get('crafts', day),
    get('items', 3 * 3600e3),
    get(`items_${settings.lang}`, day),
    get('traders', day),
    get(`traders_${settings.lang}`, day),
  ]);
  const data = { mode, ...buildHideout({ hideout, hideoutL, crafts, items, itemsL, traders, tradersL }), fetchedAt: Date.now() };
  hideoutMem.set(mode, { at: Date.now(), data });
  return data;
});

// Eşya veritabanı: tüm eşyalar + nerede kullanıldıkları (görev, hideout, takas, üretim, anahtar). Hideout ile aynı önbellek dosyaları.
const itemsMem = new Map(); // mode -> { at, promise }
async function getItemDb(force) {
  await initialScanDone;
  const mode = activeMode();
  const mem = itemsMem.get(mode);
  if (!force && mem && Date.now() - mem.at < 30 * 60e3) return mem.promise;
  const get = async (name, maxAge) => JSON.parse((await cachedFetch(`hideout-${mode}-${name}.json`, () => getText(`${mode}/${name}`), force ? 0 : maxAge)).data);
  const day = 24 * 3600e3;
  const lang = settings.lang;
  const promise = Promise.all([
    get('items', 3 * 3600e3), get(`items_${lang}`, day), get('traders', day), get(`traders_${lang}`, day),
    get('tasks', 6 * 3600e3), get(`tasks_${lang}`, day), get('hideout', day), get(`hideout_${lang}`, day),
    get('crafts', day), get('barters', day), get('maps', day), get(`maps_${lang}`, day),
  ]).then(([items, itemsL, traders, tradersL, tasks, tasksL, hideout, hideoutL, crafts, barters, maps, mapsL]) => ({
    mode,
    ...buildItemDb({ items, itemsL, traders, tradersL, tasks, tasksL, hideout, hideoutL, crafts, barters, maps, mapsL }),
    fetchedAt: Date.now(),
  }));
  promise.catch(() => itemsMem.delete(mode));
  itemsMem.set(mode, { at: Date.now(), promise });
  return promise;
}
ipcMain.handle('data:items', (_e, { force } = {}) => getItemDb(force));

// Raid Intel: boss şansları, Goons ihbarları, mermi tablosu (tarkov.dev, herkese açık oyun verisi)
const intelMem = new Map(); // `${mode}|${lang}` -> { at, promise }
const raidMinByMap = new Map(); // normalizedName -> dakika (raid zamanlayıcısı için)
function noteRaidMinutes(mapsRaw) {
  const d = mapsRaw?.data && typeof mapsRaw.data === 'object' ? mapsRaw.data : mapsRaw || {};
  for (const m of Object.values(d.maps || {})) if (m?.normalizedName && m.raidDuration) raidMinByMap.set(m.normalizedName, m.raidDuration);
}
function getIntel(force) {
  const mode = activeMode();
  const k = `${mode}|${settings.lang}`;
  const mem = intelMem.get(k);
  if (!force && mem && Date.now() - mem.at < 30 * 60e3) return mem.promise;
  const get = async (name, file, maxAge) => JSON.parse((await cachedFetch(file, () => getText(`${mode}/${name}`), force ? 0 : maxAge)).data);
  const day = 24 * 3600e3;
  const lang = settings.lang;
  const promise = Promise.all([
    get('maps', `intel-${mode}-maps.json`, 3 * 3600e3), // goonReports sık güncellenir
    get(`maps_${lang}`, `raw-${mode}-maps_${lang}.json`, day),
    get('items', `hideout-${mode}-items.json`, 3 * 3600e3),
    get(`items_${lang}`, `hideout-${mode}-items_${lang}.json`, day),
  ]).then(([maps, mapsL, items, itemsL]) => {
    noteRaidMinutes(maps);
    return { mode, bosses: bossesFromRaw(maps, mapsL), ammo: ammoFromRaw(items, itemsL), fetchedAt: Date.now() };
  });
  promise.catch(() => intelMem.delete(k));
  intelMem.set(k, { at: Date.now(), promise });
  return promise;
}
ipcMain.handle('data:intel', async (_e, { force } = {}) => {
  await initialScanDone;
  return getIntel(force);
});

// Oyun oturumu (kuyruk, sunucu, ping, flea satışları, sigorta, raid süresi) — sadece loglardan
let gameSession = null;
const sessionOf = () =>
  (gameSession ||= createSession({
    file: path.join(userDir(), 'session.json'),
    send: (ch, p) => send(ch, p),
    raidMinutes: (map) => raidMinByMap.get(map) || null,
  }));
ipcMain.handle('session:get', async () => {
  await initialScanDone;
  return sessionOf().summary();
});

// Üretim zamanlayıcıları (oyun bunu loglara yazmıyor; kullanıcı "başlattım" der). Bitince Windows bildirimi.
ipcMain.handle('timers:add', (_e, { craftId, name, seconds }) => {
  const m = modeData(activeMode());
  m.timers ||= [];
  if (m.timers.length >= 30 || !(seconds > 0 && seconds < 30 * 24 * 3600)) return progressPayload();
  m.timers.push({ id: crypto.randomBytes(6).toString('hex'), craftId: String(craftId).slice(0, 40), name: String(name).slice(0, 120), endsAt: Date.now() + seconds * 1000, notified: false });
  saveProgress();
  send('progress', progressPayload(), _e.sender);
  return progressPayload();
});
ipcMain.handle('timers:remove', (_e, id) => {
  const m = modeData(activeMode());
  m.timers = (m.timers || []).filter((t) => t.id !== id);
  saveProgress();
  send('progress', progressPayload(), _e.sender);
  return progressPayload();
});
function checkTimers() {
  let changed = false;
  for (const [mode, m] of Object.entries(progress?.modes || {})) {
    for (const t of m.timers || []) {
      if (t.notified || t.endsAt > Date.now()) continue;
      t.notified = true;
      changed = true;
      if (Notification.isSupported()) new Notification({ title: T('Üretim bitti'), body: `${t.name} (${({ regular: 'PvP', pve: 'PvE', 'pvp-season': 'Season' })[mode] || mode})` }).show();
    }
  }
  if (changed) {
    saveProgress();
    send('progress', progressPayload());
  }
}

ipcMain.handle('data:mapLayers', async (_e, normalizedName) => {
  await initialScanDone;
  const mode = activeMode();
  const raw = await loadLayerRaw(mode);
  return buildLayers(raw, normalizedName);
});

// Kendi işaretlerin (harita başına, modlardan bağımsız)
const markersFile = () => path.join(userDir(), 'markers.json');
ipcMain.handle('markers:get', (_e, map) => readJson(markersFile(), {})[map] || []);
ipcMain.handle('markers:set', (_e, { map, list }) => {
  const all = readJson(markersFile(), {});
  all[map] = (Array.isArray(list) ? list : [])
    .slice(0, 500)
    .map((m) => ({ id: String(m.id).slice(0, 40), name: String(m.name || '').slice(0, 80), position: { x: +m.position.x, y: +m.position.y || 0, z: +m.position.z } }));
  writeJson(markersFile(), all);
  send('markers', { map, list: all[map] }, _e.sender);
  return all[map];
});

ipcMain.handle('data:asset', (_e, url) => getAsset(url));
async function getAsset(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !ALLOWED_ASSET_HOSTS.includes(u.hostname)) throw new Error(T('İzin verilmeyen adres'));
  const key = 'asset-' + u.pathname.replace(/[^a-z0-9._-]/gi, '_');
  const r = await cachedFetch(key, async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} HTTP ${res.status}`);
    return await res.text();
  }, 7 * 24 * 3600e3);
  return r.data;
}

// ---------- telefon haritası (yerel ağ, salt okunur) ----------
const phoneToken = () => {
  settings.phone ||= {};
  if (!/^[0-9a-f]{32}$/.test(settings.phone.token || '')) {
    settings.phone.token = crypto.randomBytes(16).toString('hex');
    writeJson(settingsFile(), settings);
  }
  return settings.phone.token;
};
const currentMapName = () => selectedMap || (lastRaid && lastRaid.guess) || 'customs';

async function phoneState() {
  await initialScanDone;
  const name = currentMapName();
  const mapsJson = (await getMapsJson()).data;
  const md = findInteractiveMap(mapsJson, name);
  const mode = activeMode();
  const prog = modeData(mode);
  let tasks = [];
  let mapName = name;
  try {
    const t = (await getTasks(false)).data;
    tasks = t.tasks || [];
    mapName = (t.maps || []).find((m) => m.normalizedName === name)?.name || name;
  } catch {}
  const targets = [];
  for (const t of tasks) {
    if (prog.quests[t.id]?.status !== 'started') continue;
    for (const o of t.objectives || []) {
      if (prog.objectives[o.id]) continue;
      for (const pl of o.places || []) {
        if (pl.map === name) targets.push({ quest: t.name, text: o.description, position: pl.position, outline: pl.outline, possible: !!pl.possible });
      }
    }
  }
  let extracts = [];
  let transits = [];
  try {
    const l = buildLayers(await loadLayerRaw(mode), name);
    extracts = l.extracts;
    transits = l.transits;
  } catch {}
  return {
    map: name,
    mapName,
    mode,
    mapData: md,
    lastPos: lastScreens[0] || null,
    targets,
    extracts,
    transits,
    markers: readJson(markersFile(), {})[name] || [],
    now: Date.now(),
  };
}
async function phoneSvg(name) {
  const md = findInteractiveMap((await getMapsJson()).data, name);
  if (!md?.svgPath) throw new Error(T('Bu haritanın çizimi yok'));
  return getAsset(md.svgPath);
}
async function phoneStatus() {
  const s = phone.status();
  if (s.urls[0]) s.qr = await require('qrcode').toDataURL(s.urls[0].url, { margin: 1, width: 240 });
  return s;
}
ipcMain.handle('phone:status', () => phoneStatus());
ipcMain.handle('phone:toggle', async (_e, on) => {
  settings.phone ||= {};
  settings.phone.enabled = !!on;
  writeJson(settingsFile(), settings);
  if (on) await phone.start();
  else phone.stop();
  return phoneStatus();
});
ipcMain.handle('phone:newKey', async () => {
  settings.phone.token = crypto.randomBytes(16).toString('hex');
  writeJson(settingsFile(), settings);
  if (phone.status().running) {
    phone.stop(); // eski bağlantılar kopsun
    await phone.start();
  }
  return phoneStatus();
});

// ---------- ayarlar IPC ----------
function folderInfo(dir, kind) {
  if (!isDir(dir)) return { ok: false, text: T('Klasör bulunamadı') };
  try {
    const names = fs.readdirSync(dir);
    if (kind === 'logs') {
      const n = names.filter((x) => x.startsWith('log_')).length;
      return { ok: n > 0, text: T('{n} log oturumu bulundu', { n }) };
    }
    const n = names.filter((x) => parseScreenshotName(x)).length;
    return { ok: true, text: T('{n} konumlu ekran görüntüsü (toplam {total} dosya)', { n, total: names.length }) };
  } catch (e) {
    return { ok: false, text: String(e.message) };
  }
}
ipcMain.handle('settings:get', () => ({
  ...settings,
  appVersion: app.getVersion(),
  update: updater?.status() || null,
  activeMode: activeMode(),
  logMode,
  clickHook: clickHook?.state() || { running: false, error: null },
  info: { logs: folderInfo(settings.logsDir, 'logs'), shots: folderInfo(settings.screenshotsDir, 'shots') },
}));
ipcMain.handle('settings:set', (_e, patch) => {
  const before = activeMode();
  const clean = {};
  if (typeof patch.screenshotsDir === 'string') clean.screenshotsDir = patch.screenshotsDir;
  if (typeof patch.logsDir === 'string') clean.logsDir = patch.logsDir;
  if (['auto', ...MODES].includes(patch.gameMode)) clean.gameMode = patch.gameMode;
  if (typeof patch.shiftClick === 'boolean') clean.shiftClick = patch.shiftClick;
  if (['tip', 'window'].includes(patch.scanDisplay)) clean.scanDisplay = patch.scanDisplay;
  if (typeof patch.autoUpdate === 'boolean') {
    clean.autoUpdate = patch.autoUpdate;
    updater?.setAuto(patch.autoUpdate);
  }
  // Arayüz dili; tarkov.dev verisinin dili de (görev/eşya adları) onu izler
  const langChanged = i18n.LANGS.includes(patch.uiLang) && patch.uiLang !== (settings.uiLang || 'en');
  if (langChanged) {
    clean.uiLang = patch.uiLang;
    clean.lang = patch.uiLang;
  }
  if (patch.hotkeys && typeof patch.hotkeys === 'object') {
    clean.hotkeys = {};
    for (const k of Object.keys(DEFAULT_KEYS)) {
      const v = patch.hotkeys[k];
      if (typeof v === 'string' && /^([A-Za-z0-9]+\+)*[A-Za-z0-9]+$|^$/.test(v) && v.length <= 40) clean.hotkeys[k] = v;
    }
  }
  settings = { ...settings, ...clean };
  writeJson(settingsFile(), settings);
  if (clean.hotkeys) overlays.registerKeys();
  if (clean.shiftClick === true) clickHook?.start(); // başlamadıysa her kayıtta yeniden dener
  else if (clean.shiftClick === false) clickHook?.stop();
  if (clean.screenshotsDir || clean.logsDir) restartWatchers();
  if (activeMode() !== before) send('mode', progressPayload());
  if (langChanged) {
    i18n.setLang(clean.uiLang);
    layerRaw.clear();
    nameCands = null;
    // tüm pencereleri yeni dille yeniden yükle
    setTimeout(() => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.reload();
    }, 50);
  }
  return true;
});
// ---------- otomatik güncelleme ----------
let updater = null;
ipcMain.handle('update:check', () => updater?.check() || null);
ipcMain.handle('update:download', () => updater?.download());
ipcMain.handle('update:install', () => updater?.install());
ipcMain.on('i18n:get', (e) => {
  e.returnValue = i18n.bundle();
});
ipcMain.handle('settings:browse', async (_e, current) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: isDir(current) ? current : undefined });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('settings:detect', () => ({ logsDir: detectLogsDir(), screenshotsDir: detectShotsDir() }));

// ---------- ilerleme IPC (etkin moda yazar) ----------
ipcMain.handle('progress:get', async () => {
  await initialScanDone;
  return progressPayload();
});
ipcMain.handle('progress:setQuests', (_e, list) => {
  const m = modeData(activeMode());
  const now = new Date().toISOString();
  for (const { id, status } of list || []) {
    if (!/^[0-9a-f]{24}$/i.test(id)) continue;
    if (status) m.quests[id] = { status, source: 'manual', time: now };
    else delete m.quests[id];
  }
  saveProgress();
  send('progress', progressPayload(), _e.sender);
  return progressPayload();
});
ipcMain.handle('progress:setObjective', (_e, { id, done, count }) => {
  const m = modeData(activeMode());
  // count: çok adımlı hedefte (ör. 5 kill) kaçıncı adımda olduğun; elle tutulur (oyun bunu loglara yazmaz)
  if (Number.isInteger(count) && count >= 0 && count <= 10000 && typeof id === 'string') {
    m.objCounts ||= {};
    if (count) m.objCounts[id] = count;
    else delete m.objCounts[id];
  }
  if (done) m.objectives[id] = true;
  else delete m.objectives[id];
  saveProgress();
  send('progress', progressPayload(), _e.sender);
  return progressPayload();
});
ipcMain.handle('progress:setMeta', (_e, { level, setupDone, traderLevel, stationLevel, itemHave }) => {
  // itemHave: { item: <id>, count: 0-9999 } — kullanıcının topladığı (elinde olan) eşya sayısı
  if (itemHave && /^[0-9a-f]{24}$/i.test(itemHave.item || '') && Number.isInteger(itemHave.count) && itemHave.count >= 0 && itemHave.count <= 9999) {
    const mi = modeData(activeMode());
    mi.items ||= {};
    if (itemHave.count) mi.items[itemHave.item] = itemHave.count;
    else delete mi.items[itemHave.item];
  }
  // stationLevel: { station: <id>, level: 0-6 } — kullanıcının hideout istasyon seviyesi
  if (stationLevel && /^[0-9a-f]{24}$/i.test(stationLevel.station || '') && Number.isInteger(stationLevel.level) && stationLevel.level >= 0 && stationLevel.level <= 6) {
    const mh = modeData(activeMode());
    mh.hideout ||= {};
    mh.hideout[stationLevel.station] = stationLevel.level;
  }
  const m = modeData(activeMode());
  if (level === null || (Number.isInteger(level) && level >= 1 && level <= 100)) m.level = level;
  if (typeof setupDone === 'boolean') m.setupDone = setupDone;
  // traderLevel: { trader: 'prapor', level: 1-4 | null } — kullanıcının girdiği sadakat seviyesi
  if (traderLevel && /^[a-z0-9-]{2,40}$/.test(traderLevel.trader || '')) {
    m.traderLevels ||= {};
    const v = traderLevel.level;
    if (Number.isInteger(v) && v >= 1 && v <= 6) m.traderLevels[traderLevel.trader] = v;
    else delete m.traderLevels[traderLevel.trader];
  }
  saveProgress();
  send('progress', progressPayload(), _e.sender);
  return progressPayload();
});
ipcMain.handle('app:openExternal', (_e, url) => {
  const u = new URL(url);
  if (u.protocol === 'https:') shell.openExternal(url);
});
ipcMain.handle('state:get', () => ({ lastScreens, lastRaid, logStatus, selectedMap, selftest: !!process.env.TQ_SELFTEST && !process.env.TQ_SELFTEST_WIZARD }));
// Alt durum çubuğu: kaynaklar çalışıyor mu (sadece okunan dosyalara bakar)
ipcMain.handle('status:get', () => ({
  logsOk: logStatus.ok && !!logStatus.folder,
  logsFolder: logStatus.folder,
  shotsOk,
  shots: lastScreens.length,
  lastShot: lastScreens[0]?.mtime || null,
  gameRunning,
  raid: currentRaid(),
  mode: activeMode(),
  logMode,
}));
// Ana pencerede elle seçilen harita overlay'lere de geçsin
let selectedMap = null;
ipcMain.handle('map:select', (e, name) => {
  selectedMap = name;
  send('map-select', name, e.sender);
});

// ---------- ekran görüntüsü izleyici ----------
let lastScreens = []; // en yeni başta
let shotsOk = false;
let shotWatcher = null;
let shotPoll = null;
const seenShots = new Set();

async function scanScreenshots(initial) {
  let names;
  try {
    names = await fsp.readdir(settings.screenshotsDir);
    shotsOk = true;
  } catch {
    shotsOk = false;
    return;
  }
  const fresh = [];
  const menuShots = [];
  for (const name of names) {
    if (seenShots.has(name)) continue;
    seenShots.add(name);
    const p = parseScreenshotName(name);
    if (!p) {
      if (!initial && kits?.isMenuShot(name)) menuShots.push(name); // menüde alındı: kit kontrolü
      continue;
    }
    let mtime = 0;
    try {
      mtime = (await fsp.stat(path.join(settings.screenshotsDir, name))).mtimeMs;
    } catch {}
    fresh.push({ ...p, mtime });
  }
  if (menuShots.length && !currentRaid()) send('kit-shot', { names: menuShots, at: Date.now() });
  if (!fresh.length) return;
  lastScreens = [...fresh, ...lastScreens].sort((a, b) => b.mtime - a.mtime).slice(0, 50);
  if (!initial) {
    for (const f of fresh.sort((a, b) => a.mtime - b.mtime)) send('position', f);
    squad.update(); // ekip açıksa yeni konumu paylaş
  }
  else send('screens', lastScreens);
}

function startShotWatcher() {
  seenShots.clear();
  lastScreens = [];
  scanScreenshots(true);
  try {
    shotWatcher = fs.watch(settings.screenshotsDir, () => scanScreenshots(false));
  } catch {}
  shotPoll = setInterval(() => scanScreenshots(false), 3000); // fs.watch kaçırırsa yedek
}

// ---------- log izleyici (salt okunur, kaldığı yerden) ----------
const offsets = new Map(); // dosya -> okunan bayt
let logPoll = null;
let lastRaid = null;
let logStatus = { folder: null, ok: false };
let gameRunning = false;

async function readNew(file) {
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    const { size } = await fh.stat();
    let start = offsets.get(file) || 0;
    if (size < start) start = 0;
    if (size === start) return '';
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    const lastNl = buf.lastIndexOf(0x0a); // son satır yarım olabilir
    if (lastNl < 0) return '';
    offsets.set(file, start + lastNl + 1);
    return buf.subarray(0, lastNl + 1).toString('utf8');
  } catch {
    return '';
  } finally {
    await fh?.close();
  }
}

// ---------- raid geçmişi (loglardan; raids.json'da saklanır, loglar silinse de kalır) ----------
let raidStore = null; // [{key, map, nameId, mode, queued, start, end, raidId, transits, endReason}]
const raidTrackers = new Map(); // log klasörü -> izleyici
let raidSaveTimer = null;
function loadRaids() {
  const d = readJson(raidsFile(), null);
  raidStore = Array.isArray(d?.raids) ? d.raids : [];
}
function addRaids(list) {
  if (!list.length) return;
  raidStore = mergeRaids(raidStore, list);
  clearTimeout(raidSaveTimer);
  raidSaveTimer = setTimeout(() => writeJson(raidsFile(), { version: 1, raids: raidStore }), 500);
}
function currentRaid() {
  for (const t of raidTrackers.values()) if (t.current) return t.current;
  return null;
}
const raidsPayload = () => ({ raids: raidStore || [], current: currentRaid(), mode: activeMode() });
ipcMain.handle('raids:get', async () => {
  await initialScanDone;
  return raidsPayload();
});
// Oyun hâlâ açık mı? Backend logu raid'de bile ~2,5 dakikada bir keepalive yazar.
async function gameRunningIn(dir, files) {
  const b = files.find((f) => / backend_\d+\.log$/.test(f));
  if (!b) return false;
  try {
    return Date.now() - (await fsp.stat(path.join(dir, b))).mtimeMs < 5 * 60 * 1000;
  } catch {
    return false;
  }
}

function applyQuestEvent(ev, live) {
  const mode = modeAt(ev.time) || activeMode();
  const m = modeData(mode);
  const cur = m.quests[ev.questId];
  const evTime = new Date(ev.time.replace(' ', 'T')).toISOString();
  if (m.resetAt && evTime < m.resetAt) return false; // yeni wipe / prestige: eski log olayları sayılmaz
  if (cur && cur.time && cur.time >= evTime && (cur.source === 'manual' || cur.time > evTime)) return false;
  m.quests[ev.questId] = { status: ev.status, source: 'log', time: evTime };
  if (live && mode === activeMode()) send('quest-event', ev);
  return true;
}

async function scanLogs(initial) {
  let folders;
  try {
    folders = (await fsp.readdir(settings.logsDir, { withFileTypes: true }))
      .filter((d) => d.isDirectory() && d.name.startsWith('log_'))
      .map((d) => d.name)
      .sort();
  } catch {
    logStatus = { folder: null, ok: false };
    return;
  }
  logStatus = { folder: folders[folders.length - 1] || null, ok: true };
  // ilk tarama: tüm geçmiş ("loglardan içe aktar"). Canlıda son iki klasör: oyun yeniden açılınca eskisinin sonu da okunsun
  const targets = initial ? folders : folders.slice(-2);
  let changed = false;
  const prevActive = activeMode();
  const finishedRaids = [];
  const raidsBefore = JSON.stringify(currentRaid());
  for (const folder of targets) {
    const dir = path.join(settings.logsDir, folder);
    let files;
    try {
      files = await fsp.readdir(dir);
    } catch {
      continue;
    }
    // Sıra önemli: önce mod (backend), sonra harita (application), sonra görev olayları (push)
    const pick = (re) => files.filter((f) => re.test(f)).sort().map((f) => path.join(dir, f));
    for (const full of pick(/ backend_\d+\.log$/)) {
      for (const ev of parseBackendLog(await readNew(full))) {
        modeTimeline.push({ time: ev.time, mode: ev.mode });
        modeTimeline.sort((a, b) => (a.time < b.time ? -1 : 1));
        logMode = modeTimeline[modeTimeline.length - 1].mode;
      }
    }
    if (!raidTrackers.has(folder)) raidTrackers.set(folder, createRaidTracker({ modeAt }));
    const tracker = raidTrackers.get(folder);
    for (const full of pick(/ application_\d+\.log$/)) {
      for (const ev of parseApplicationLog(await readNew(full))) {
        sessionOf().ingest(ev, !initial, modeAt(ev.time));
        const done = tracker.feed(ev);
        if (done) finishedRaids.push(done);
        if (ev.kind !== 'raid-map') continue;
        lastRaid = { ...ev, mode: modeAt(ev.time) };
        if (!initial) send('raid-map', lastRaid);
      }
    }
    // Eski oturum ya da kapanmış oyun: süren raid bitişi bilinmeden kaydedilir
    const isLast = folder === folders[folders.length - 1];
    const running = isLast && (await gameRunningIn(dir, files));
    if (isLast) gameRunning = running;
    if (!isLast || !running) {
      const done = tracker.close();
      if (done) finishedRaids.push(done);
    }
    // bazı sürümler dosyayı "notifications_" diye adlandırıyor
    for (const full of pick(/ (push-)?notifications_\d+\.log$/)) {
      for (const ev of parsePushLog(await readNew(full))) {
        if (ev.kind === 'quest') changed = applyQuestEvent(ev, !initial) || changed;
        else sessionOf().ingest(ev, !initial, modeAt(ev.time));
      }
    }
    // ping / paket kaybı: sadece son klasör (eski oturumlar önemsiz)
    if (folder === folders[folders.length - 1]) {
      for (const full of pick(/ network-connection_\d+\.log$/)) {
        for (const ev of parseNetworkLog(await readNew(full))) sessionOf().ingest(ev, !initial, null);
      }
    }
  }
  if (changed) {
    saveProgress();
    send('progress', progressPayload());
  }
  addRaids(finishedRaids);
  if (!initial && (finishedRaids.length || JSON.stringify(currentRaid()) !== raidsBefore)) send('raids', raidsPayload());
  if (!initial && activeMode() !== prevActive) send('mode', progressPayload());
  if (initial) {
    send('mode', progressPayload());
    if (lastRaid) send('raid-map', lastRaid);
  }
}

// İlk log taraması bitmeden mod bilinmez: moda bağlı istekler bunu bekler
let initialScanDone = Promise.resolve();
function startLogWatcher() {
  offsets.clear();
  raidTrackers.clear();
  if (!raidStore) loadRaids();
  modeTimeline = [];
  logMode = null;
  initialScanDone = scanLogs(true).catch(() => {});
  // raid zamanlayıcısı harita sürelerini bilsin (arka planda, önbellekten)
  initialScanDone.then(() => setTimeout(() => getIntel(false).catch(() => {}), 3000));
  logPoll = setInterval(() => scanLogs(false), 2000);
}

function stopWatchers() {
  shotWatcher?.close();
  shotWatcher = null;
  clearInterval(shotPoll);
  clearInterval(logPoll);
}
function restartWatchers() {
  stopWatchers();
  startShotWatcher();
  startLogWatcher();
}

// ---------- pencere ----------
function createWindow() {
  win = new BrowserWindow({
    icon: path.join(__dirname, 'assets', 'icon.png'),
    width: 1500,
    height: 900,
    backgroundColor: '#14161a',
    title: APP_NAME,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { view: 'main' } });
  win.on('closed', () => app.quit()); // ana pencere kapanınca overlay'ler de kapansın
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// ---------- test modu (geliştirici) ----------
// TQ_USERDATA ayrı veri klasörü, TQ_SHOTS_DIR ekran görüntüsü klasörü yerine,
// TQ_SELFTEST=<klasör>: açılır, summary.json ve screen.png kaydedip kapanır.
async function runSelfTest(outDir) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  for (const kind of (process.env.TQ_SELFTEST_OVERLAYS || '').split(',').filter(Boolean)) overlays.open(kind);
  for (let i = 0; i < 120; i++) {
    if (await js('state.ready === true && !!map')) break;
    await wait(500);
  }
  await wait(4000);
  if (process.env.TQ_SELFTEST_DROP && process.env.TQ_SHOTS_DIR) {
    // sadece test klasörüne yazar, asla gerçek Tarkov klasörüne değil
    fs.writeFileSync(path.join(settings.screenshotsDir, process.env.TQ_SELFTEST_DROP), '');
    await wait(4500);
  }
  if (process.env.TQ_SELFTEST_SCAN) {
    // TQ_SELFTEST_SCAN=<png>|x,y;x,y… — sadece okunur
    const [file, pts] = process.env.TQ_SELFTEST_SCAN.split('|');
    const points = pts.split(';').map((s) => s.split(',').map(Number));
    const res = await scanner.scanFile(file, points);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'scan.json'), JSON.stringify(res, null, 2));
    if (res[0]) onScanResult({ ...res[0], ms: 0 }); // Eşya bul penceresinde göster (ekran görüntüsü için)
  }
  if (process.env.TQ_SELFTEST_NAMESCAN) {
    // TQ_SELFTEST_NAMESCAN=<png>|x,y;… — eşya adını yazıdan okuma (sadece okunur)
    const [file, pts] = process.env.TQ_SELFTEST_NAMESCAN.split('|');
    const res = await scanner.nameScanFile(file, pts.split(';').map((s) => s.split(',').map(Number)));
    const db = await getItemDb(false);
    for (const r of res) r.name = db.items[r.key]?.name;
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'namescan.json'), JSON.stringify(res, null, 2));
  }
  if (process.env.TQ_SELFTEST_EVAL) {
    await js(fs.readFileSync(process.env.TQ_SELFTEST_EVAL, 'utf8'));
    await wait(3000);
  }
  const summary = await js(`({
    ready: state.ready, mode: state.mode, logMode: state.logMode, currentMap: state.currentMap, mapSource: state.mapSource,
    tasks: state.tasks.length, questStatus: document.getElementById('questStatus').textContent,
    tabs: [...document.querySelectorAll('#questTabs button')].map(b=>b.textContent),
    firstQuests: [...document.querySelectorAll('#questList .quest .name')].slice(0,8).map(e=>e.textContent),
    lastPos: state.lastPos && { file: state.lastPos.fileName, pos: state.lastPos.position, yaw: state.lastPos.yaw },
    posInfo: document.getElementById('posInfo').innerText,
    playerMarker: !!document.querySelector('.player-marker'),
    svgLoaded: !!document.querySelector('.svg-map .base-layer'),
    progressQuests: Object.keys(state.progress.quests).length,
    level: state.progress.level,
    extra: window.__selftest || null,
    lang: typeof LANG !== 'undefined' ? LANG : null,
    i18nMissing: window.__i18nMissing ? window.__i18nMissing().slice(0, 400) : null,
  })`);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(outDir, 'progress.json'), JSON.stringify(progress, null, 2));
  // Arka planda kalan pencereyi Windows yeniden çizmiyor: öne getir, yeniden çizdir
  win.show();
  win.focus();
  win.webContents.invalidate();
  await wait(1000);
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, 'screen.png'), img.toPNG());
  for (const kind of (process.env.TQ_SELFTEST_OVERLAYS || '').split(',').filter(Boolean)) {
    const w = overlays.wins[kind];
    if (!w) continue;
    for (let i = 0; i < 60; i++) {
      if (await w.webContents.executeJavaScript('state.ready === true', true).catch(() => false)) break;
      await wait(500);
    }
    await wait(2500);
    if (kind === 'finder' && process.env.TQ_SELFTEST_FINDER_Q) {
      for (let i = 0; i < 60; i++) {
        if (await w.webContents.executeJavaScript('!!idb.data', true).catch(() => false)) break;
        await wait(500);
      }
      await w.webContents.executeJavaScript(`document.getElementById('fdInput').value = ${JSON.stringify(process.env.TQ_SELFTEST_FINDER_Q)}; fdSearch();`, true);
      await wait(1500);
      const dbg = await w.webContents.executeJavaScript(`JSON.stringify({ key: document.getElementById('fdKey').textContent, err: idb.error, loading: !!idb.loading, data: !!idb.data, list: fd.list.length })`, true);
      fs.writeFileSync(path.join(outDir, 'finder-debug.json'), dbg);
    }
    const info = await w.webContents.executeJavaScript('JSON.stringify(window.__overlayInfo ? window.__overlayInfo() : null)', true);
    fs.writeFileSync(path.join(outDir, `${kind}.json`), info || 'null');
    fs.writeFileSync(path.join(outDir, `${kind}.png`), (await w.webContents.capturePage()).toPNG());
  }
  app.quit();
}

if (process.env.TQ_SELFTEST) {
  // test modunda arayüz hatalarını terminale yaz
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (ev) => {
      if (ev.level === 'error' || ev.level === 'warning') console.log(`[arayüz ${wc.getURL().split('?')[1] || ''}] ${ev.message}`);
    });
  });
}
// Windows bildirimleri için gerekli; kurulu sürümde kısayolun kimliğiyle (appId) aynı olmalı
app.setAppUserModelId(app.isPackaged ? 'dev.tarkovcompanion.app' : 'tarkov-yardimci');
app.whenReady().then(() => {
  settings = { ...defaultSettings(), ...readJson(settingsFile(), {}) };
  if (process.env.TQ_SHOTS_DIR) settings.screenshotsDir = process.env.TQ_SHOTS_DIR;
  if (process.env.TQ_LANG) settings.uiLang = settings.lang = process.env.TQ_LANG; // test: dil zorla
  i18n.setLang(settings.uiLang || 'en');
  progress = loadProgress();
  dailyBackup();
  process.env.TQ_OCR_CACHE = path.join(cacheDir(), 'ocr'); // OCR dil verisinin kopyası (alt süreç okur)
  setInterval(checkTimers, 5000);
  kits = createKits({ file: path.join(userDir(), 'kits.json'), getShotsDir: () => settings.screenshotsDir, getWin: () => win, getSlotCandidates: slotCandidates });
  restartWatchers(); // pencereden önce: arayüzün ilk istekleri ilk log taramasını bekler
  scanner = createScanner({ getWin: () => win, cacheDir, onResult: onScanResult, getNameCandidates: itemNameCandidates });
  overlays = createOverlays({ getSettings: () => settings, saveSettings: () => writeJson(settingsFile(), settings), send, onScan: () => scanner.scanNow(), onOpenLast: openLastScanned });
  overlays.registerKeys();
  clickHook = createClickHook({
    binDir: path.join(userDir(), 'bin'),
    isEnabled: () => settings.shiftClick !== false,
    onShiftClick: () => scanner.scanNow(),
  });
  if (settings.shiftClick !== false && (!process.env.TQ_SELFTEST || process.env.TQ_SELFTEST_CLICK)) clickHook.start();
  phone = createPhoneServer({
    getToken: phoneToken,
    buildState: phoneState,
    getSvg: phoneSvg,
    basePort: +process.env.TQ_PHONE_PORT || 8765,
  });
  if (process.env.TQ_SELFTEST ? process.env.TQ_PHONE_PORT : settings.phone?.enabled) phone.start();
  createWindow();
  updater = createUpdater({ app, send, getSettings: () => settings });
  updater.init();
  if (!process.env.TQ_SELFTEST) overlays.restore();
  win.webContents.once('did-finish-load', () => {
    if (process.env.TQ_SELFTEST)
      runSelfTest(process.env.TQ_SELFTEST).catch((e) => {
        console.error(e);
        app.exit(1);
      });
  });
});
let overlays = null;
let scanner = null;
let clickHook = null;
// ---------- ekip (sunucusuz; biri kurar, diğerleri kodla katılır) ----------
let squadNeeds = null;
let squadTimer = null;
// Ekip raid planı için: aktif görevlerim ve kalan hedefleri (sadece kimlikler; arayüz hesaplar)
let squadQuestList = null;
const squadQuests = () => squadQuestList;
const squad = createSquad({
  getSelf: () => {
    const s = settings.squad || {};
    const last = lastScreens[0];
    return {
      name: s.name || T('Oyuncu'),
      map: currentMapName(),
      pos: last?.position || null,
      yaw: last?.yaw ?? null,
      posAt: last?.mtime || null,
      needs: s.shareNeeds ? squadNeeds : null,
      quests: s.shareQuests !== false ? squadQuests() : null,
    };
  },
  onChange: (st) => {
    clearTimeout(squadTimer);
    squadTimer = setTimeout(() => send('squad', st), 250);
  },
});
ipcMain.handle('squad:state', () => squad.state());
ipcMain.handle('squad:host', () => squad.host(+process.env.TQ_SQUAD_PORT || 8766));
ipcMain.handle('squad:join', (_e, code) => squad.join(code));
ipcMain.handle('squad:leave', () => (squad.leave(), squad.state()));
ipcMain.handle('squad:profile', (_e, { name, shareNeeds, shareQuests } = {}) => {
  settings.squad = { ...(settings.squad || {}), name: String(name || T('Oyuncu')).replace(/[<>]/g, '').slice(0, 24), shareNeeds: !!shareNeeds, shareQuests: shareQuests !== false };
  writeJson(settingsFile(), settings);
  squad.update();
  return squad.state();
});
ipcMain.handle('squad:quests', (_e, list) => {
  const next = Array.isArray(list) ? list.slice(0, 80) : null;
  if (JSON.stringify(next) === JSON.stringify(squadQuestList)) return true;
  squadQuestList = next;
  if (settings.squad?.shareQuests !== false) squad.update();
  return true;
});
ipcMain.handle('squad:needs', (_e, list) => {
  squadNeeds = Array.isArray(list) ? list.slice(0, 400) : null;
  if (settings.squad?.shareNeeds) squad.update();
  return true;
});
// ---------- oyuncu istatistiği (İSTEĞE BAĞLI) ----------
// Hesap kimliği loglardan yerelde okunur; sadece kullanıcı açıkça izin verip "getir" derse tarkov.dev'e gönderilir.
ipcMain.handle('stats:findAid', async () => {
  try {
    const folders = (await fsp.readdir(settings.logsDir, { withFileTypes: true })).filter((d) => d.isDirectory() && d.name.startsWith('log_')).map((d) => d.name).sort().reverse();
    for (const f of folders.slice(0, 15)) {
      const dir = path.join(settings.logsDir, f);
      for (const file of (await fsp.readdir(dir)).filter((x) => / application_\d+\.log$/.test(x))) {
        const m = (await fsp.readFile(path.join(dir, file), 'utf8')).match(/AccountId[:=]\s*(\d{4,12})/);
        if (m) return { aid: m[1] };
      }
    }
  } catch {}
  return { aid: null };
});
ipcMain.handle('stats:settings', (_e, patch) => {
  if (patch && typeof patch === 'object') {
    const aid = String(patch.aid ?? settings.stats?.aid ?? '').trim();
    settings.stats = { aid: /^\d{4,12}$/.test(aid) ? aid : '', consent: !!patch.consent };
    writeJson(settingsFile(), settings);
  }
  return settings.stats || { aid: '', consent: false };
});
const statsMem = new Map();
ipcMain.handle('stats:get', async (_e, { force } = {}) => {
  const s = settings.stats || {};
  if (!s.consent || !/^\d{4,12}$/.test(s.aid || '')) return { error: T('İzin verilmedi ya da hesap kimliği yok') };
  const mode = activeMode() === 'pve' ? 'pve' : 'profile';
  const key = `/${s.aid}`;
  const mem = statsMem.get(key);
  if (!force && mem && Date.now() - mem.at < 60 * 60e3) return mem.data;
  try {
    const res = await fetch(`https://players.tarkov.dev/${mode}/${s.aid}.json`);
    if (res.status === 404) return { error: T('tarkov.dev bu hesabı henüz tanımıyor (profilin tarkov.dev/players sayfasında bir kez aranmış olmalı)') };
    if (!res.ok) return { error: `tarkov.dev HTTP ${res.status}` };
    const data = { profile: await res.json(), mode, at: Date.now() };
    statsMem.set(key, { at: Date.now(), data });
    return data;
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle('squad:profileGet', () => ({ name: '', shareNeeds: false, ...(settings.squad || {}), shareQuests: settings.squad?.shareQuests !== false }));
// Tanıma sonucu: bulunduysa Eşya bul penceresinde (odak çalmadan) göster
// Ad tarayarak tanıma için eşya adları (OCR sonucu bunlarla eşleştirilir)
let nameCands = null;
async function itemNameCandidates() {
  const mode = activeMode();
  if (nameCands?.mode === mode) return nameCands.list;
  const db = await getItemDb(false);
  const list = Object.entries(db.items).map(([key, it]) => ({ key, names: [it.name, it.short].filter(Boolean) }));
  nameCands = { mode, list };
  return list;
}
// Kit kontrolü: ekipman yuvalarındaki eşyaların kısa adları (oyun İngilizce olabilir: İngilizce kısa adlar da)
let slotCands = null;
async function slotCandidates(all) {
  const mode = activeMode();
  if (slotCands?.mode === mode && slotCands.lang === settings.lang) return all ? slotCands.all : slotCands.list;
  const db = await getItemDb(false);
  const en = new Map();
  if (settings.lang !== 'en') {
    try {
      const get = async (name) => JSON.parse((await cachedFetch(`hideout-${mode}-${name}.json`, () => getText(`${mode}/${name}`), 24 * 3600e3)).data);
      const [raw, loc] = await Promise.all([get('items'), get('items_en')]);
      const L = loc.data || {};
      for (const [id, it] of Object.entries(raw.data?.items || {})) if (L[it.shortName]) en.set(id, L[it.shortName]);
    } catch {}
  }
  const list = [];
  const everything = [];
  for (const [key, it] of Object.entries(db.items)) {
    const names = [...new Set([it.short, en.get(key)].filter(Boolean))];
    if (!names.length) continue;
    everything.push({ key, names });
    // yuvaya takılabilenler: silah, giyilebilir, kap; türsüz eşyalar (güvenli kaplar verisinde tür yok)
    const ty = (it.types || []).filter((t) => t !== 'noFlea');
    if (!ty.length || ty.some((t) => t === 'gun' || t === 'wearable' || t === 'container')) list.push({ key, names });
  }
  slotCands = { mode, lang: settings.lang, list, all: everything };
  return all ? everything : list;
}
let kits = null;

// Tarama geçmişi (son 40; bu bilgisayarda, scans.json)
const scansFile = () => path.join(userDir(), 'scans.json');
let scanHistory = null;
function scanHist() {
  if (!scanHistory) scanHistory = (readJson(scansFile(), {}).list || []).slice(0, 40);
  return scanHistory;
}
function addScan(r) {
  const list = scanHist();
  list.unshift({ id: r.id, at: Date.now(), sure: !!r.ok, via: r.via || 'icon', alts: (r.alts || []).slice(0, 3).map((a) => a.id) });
  scanHistory = list.slice(0, 40);
  writeJson(scansFile(), { list: scanHistory });
  send('scan-history', scanHistory);
}
ipcMain.handle('scan:history', () => scanHist());
// ---------- ekran görüntüsünden görev listesi okuma (kurulum) ----------
// Oyunun Görevler ekranında alınan ekran görüntülerini (salt okunur) OCR ile okur, görev adlarıyla eşleştirir.
// Görüntüler bu bilgisayarda işlenir, hiçbir yere gönderilmez.
const IMG_RE = /\.(png|jpe?g|bmp)$/i;
async function taskNameCandidates() {
  const { data, mode } = await getTasks(false);
  const byId = new Map(data.tasks.map((t) => [t.id, new Set([t.name])]));
  if (settings.lang !== 'en') {
    // oyun İngilizce olabilir: İngilizce adları da ekle
    try {
      const r = await cachedFetch(`tasks-v5-${mode}-en.json`, async () => JSON.stringify(await loadTasks(mode, 'en')), 6 * 3600e3);
      for (const t of JSON.parse(r.data).tasks || []) byId.get(t.id)?.add(t.name);
    } catch {}
  }
  return [...byId].map(([key, names]) => ({ key, names: [...names].filter(Boolean) }));
}
async function questShotFiles({ since = 0, pick = false } = {}) {
  if (pick) {
    const r = await dialog.showOpenDialog(win, {
      title: T('Görevler ekranının ekran görüntülerini seç'),
      defaultPath: settings.screenshotsDir,
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: T('Resim'), extensions: ['png', 'jpg', 'jpeg', 'bmp'] }],
    });
    return r.canceled ? [] : r.filePaths.slice(0, 12);
  }
  let names = [];
  try {
    names = await fsp.readdir(settings.screenshotsDir);
  } catch {
    return [];
  }
  const out = [];
  for (const n of names) {
    if (!IMG_RE.test(n)) continue;
    const f = path.join(settings.screenshotsDir, n);
    try {
      const st = await fsp.stat(f);
      if (st.mtimeMs >= since) out.push({ f, t: st.mtimeMs });
    } catch {}
  }
  return out.sort((a, b) => b.t - a.t).slice(0, 8).map((x) => x.f);
}
ipcMain.handle('ocr:questShots', async (e, opts = {}) => {
  const { nativeImage } = require('electron');
  const ocr = require('./ocr');
  const files = await questShotFiles({ since: Number(opts.since) || 0, pick: !!opts.pick });
  if (!files.length) return { files: 0, found: [] };
  const cands = await taskNameCandidates();
  const found = new Map();
  let i = 0;
  for (const f of files) {
    e.sender.send('ocr-progress', { done: i++, total: files.length });
    const img = nativeImage.createFromPath(f);
    if (img.isEmpty()) continue;
    const H = img.getSize().height;
    const png = ocr.prepare(img, { scale: Math.min(2.5, Math.max(1, 2160 / H)) });
    const res = await ocr.recognize(png, { psm: '11' });
    const res2 = await ocr.recognize(png, { psm: '6' });
    const lines = [...res.lines, ...res2.lines].map((l) => l.text);
    for (const m of ocr.findNames(lines, cands)) if (m.score > (found.get(m.key)?.score || 0)) found.set(m.key, { ...m, file: path.basename(f) });
  }
  e.sender.send('ocr-progress', { done: files.length, total: files.length });
  return { files: files.length, found: [...found.values()] };
});

ipcMain.handle('scan:historyClear', () => {
  scanHistory = [];
  writeJson(scansFile(), { list: [] });
  send('scan-history', []);
  return [];
});
// Son tanınan eşyanın wiki / tarkov.dev sayfası (kısayol)
async function openLastScanned(kind) {
  const last = scanHist()[0];
  if (!last) return;
  try {
    const it = (await getItemDb(false)).items[last.id];
    const url = kind === 'wiki' ? it?.wiki : it?.link;
    if (url && url.startsWith('https://')) shell.openExternal(url);
  } catch {}
}
function onScanResult(r) {
  if (r.id) addScan(r);
  const payload = r.id
    ? { id: r.id, alts: r.alts || [], score: r.score, ms: r.ms, sure: !!r.ok, note: r.ok ? null : r.error, via: r.via || 'icon' }
    : { id: null, alts: r.alts || [], error: r.error || T('Eşya tanınamadı'), ms: r.ms };
  // Varsayılan: imlecin yanında küçük kutu. Ayarlardan "pencere" seçilirse Eşya bul penceresi.
  if (settings.scanDisplay === 'window') overlays.showItem(payload);
  else {
    overlays.showTip(payload);
    // Eşya bul penceresi zaten açıksa onu da güncelle
    const f = overlays.wins.finder;
    if (f && !f.isDestroyed() && f.isVisible()) f.webContents.send('overlay-cmd', { cmd: 'showItem', ...payload, hideMs: 0 });
  }
}
app.on('will-quit', () => {
  overlays?.dispose();
  clickHook?.stop();
  require('./ocr').dispose();
  squad.leave();
  phone?.stop();
});
app.on('window-all-closed', () => {
  stopWatchers();
  app.quit();
});
