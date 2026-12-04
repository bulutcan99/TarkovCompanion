'use strict';
// Otomatik güncelleme: kurulu sürümde GitHub Releases'tan yeni sürümü denetler, arka planda indirir,
// kullanıcı onaylayınca (ya da uygulama kapanınca) kurar. Oyunla ilgisi yoktur; sadece GitHub'a
// "en son sürüm ne?" diye sorar. Hesap, ilerleme ya da kişisel veri gönderilmez.
const fs = require('fs');
const path = require('path');

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

function createUpdater({ app, send, getSettings }) {
  let au = null;
  let state = { state: 'idle', version: null, percent: 0, error: null, checkedAt: null };
  let timer = null;

  const set = (patch) => {
    state = { ...state, ...patch };
    send('update-status', state);
    if (process.env.TQ_UPDATE_LOG) fs.appendFileSync(process.env.TQ_UPDATE_LOG, JSON.stringify(state) + '\n'); // test
  };

  // Geliştirme modunda ya da yayın adresi ayarlanmamışsa güncelleme kapalıdır
  function reason() {
    if (!app.isPackaged) return 'dev';
    if (process.env.TQ_SELFTEST) return 'test';
    const yml = path.join(process.resourcesPath, 'app-update.yml');
    if (!fs.existsSync(yml)) return 'unconfigured';
    if (/owner:\s*CHANGE_ME/.test(fs.readFileSync(yml, 'utf8'))) return 'unconfigured';
    return null;
  }

  function init() {
    if (reason()) return set({ state: 'disabled', error: reason() });
    ({ autoUpdater: au } = require('electron-updater'));
    au.autoDownload = getSettings().autoUpdate !== false;
    au.autoInstallOnAppQuit = true;
    au.allowPrerelease = false;
    au.logger = null;
    au.on('checking-for-update', () => set({ state: 'checking', error: null }));
    au.on('update-not-available', () => set({ state: 'latest', checkedAt: Date.now() }));
    au.on('update-available', (i) => set({ state: au.autoDownload ? 'downloading' : 'available', version: i.version, percent: 0, checkedAt: Date.now() }));
    au.on('download-progress', (p) => set({ state: 'downloading', percent: Math.round(p.percent || 0) }));
    au.on('update-downloaded', (i) => set({ state: 'ready', version: i.version, percent: 100 }));
    au.on('error', (e) => set({ state: 'error', error: String(e?.message || e).split('\n')[0].slice(0, 200) }));
    setTimeout(check, 15000); // açılışı yavaşlatmasın
    timer = setInterval(check, CHECK_EVERY_MS);
  }

  function check() {
    if (!au || ['checking', 'downloading'].includes(state.state)) return state;
    au.checkForUpdates().catch(() => {}); // hata 'error' olayıyla gelir
    return state;
  }

  function download() {
    if (au && state.state === 'available') au.downloadUpdate().catch(() => {});
  }

  function install() {
    if (au && state.state === 'ready') setImmediate(() => au.quitAndInstall(true, true));
  }

  function setAuto(on) {
    if (au) au.autoDownload = on;
  }

  return { init, check, download, install, setAuto, status: () => state, stop: () => clearInterval(timer) };
}

module.exports = { createUpdater };
