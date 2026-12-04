'use strict';
// Shift+Click ile eşya tanıma — RatScanner (açık kaynak) ile aynı yöntem.
// Dinleyici küçük bir C# programıdır: src/native/TarkovYardimciFare.cs (tamamı okunabilir).
// İlk kullanımda Windows'un kendi C# derleyicisiyle (csc, .NET Framework 4) TarkovYardimciFare.exe olarak derlenir
// ve Görev Yöneticisi'nde bu adla görünür. csc yoksa aynı kod PowerShell'in Add-Type'ıyla çalıştırılır.
// SADECE DİNLER: tıklamayı engellemez, değiştirmez, oyuna hiçbir girdi göndermez, oyunun belleğine dokunmaz.
// Sadece öndeki pencere Escape from Tarkov'unsa "Shift + sol tık oldu" bilgisini yazar.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { T } = require('./i18n');

const SRC = path.join(__dirname, 'native', 'TarkovYardimciFare.cs');
const CSC = [
  path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
];

// Kaynağı derle (kaynak değişince yeniden). Sonuç: { exe } ya da { cs } (PowerShell yedeği için)
function prepare(binDir) {
  const code = fs.readFileSync(SRC, 'utf8'); // asar içinden de okunur
  const hash = crypto.createHash('sha256').update(code).digest('hex').slice(0, 12);
  const dir = path.join(binDir, hash);
  const cs = path.join(dir, 'TarkovYardimciFare.cs');
  const exe = path.join(dir, 'TarkovYardimciFare.exe');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(exe)) return Promise.resolve({ exe });
  fs.writeFileSync(cs, code, 'utf8');
  const csc = CSC.find((p) => fs.existsSync(p));
  if (!csc) return Promise.resolve({ cs });
  return new Promise((resolve) => {
    execFile(csc, ['/nologo', '/target:exe', '/optimize+', `/out:${exe}`, cs], { windowsHide: true, timeout: 60000 }, (err) => {
      resolve(!err && fs.existsSync(exe) ? { exe } : { cs, compileError: err?.message });
    });
  });
}

function createClickHook({ binDir, isEnabled, onShiftClick, anyWindow = false }) {
  let child = null;
  let running = false;
  let error = null;
  let last = 0;
  let onState = null;
  let method = null;
  let startToken = 0;

  function handle() {
    if (!isEnabled()) return;
    const now = Date.now();
    if (now - last < 700) return;
    last = now;
    onShiftClick();
  }
  function notify() {
    const cb = onState;
    onState = null;
    cb?.(state());
  }

  function launch(p) {
    const args = anyWindow ? ['--any'] : [];
    if (p.exe) {
      method = 'exe';
      return spawn(p.exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    }
    method = 'powershell';
    const ps = `$ErrorActionPreference='Stop'; Add-Type -Path '${p.cs.replace(/'/g, "''")}'; [TarkovYardimciFare]::Run($${anyWindow ? 'true' : 'false'})`;
    return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  }

  function start() {
    if (child || running) return state();
    error = null;
    const token = ++startToken;
    child = { starting: true }; // yer tutucu: derleme sürerken ikinci başlatmayı engelle
    prepare(binDir)
      .then((p) => {
        if (token !== startToken) return; // bu arada durduruldu
        const c = launch(p);
        child = c;
        let buf = '';
        let errBuf = '';
        c.stdout.setEncoding('utf8');
        c.stdout.on('data', (d) => {
          buf += d;
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (line === 'READY') {
              running = true;
              notify();
            } else if (line.startsWith('ERR ')) error = T('Windows fare kancasını açmadı (kod {code}). F3 her durumda çalışır.', { code: line.slice(4) });
            else if (line.startsWith('SC ')) handle();
          }
        });
        c.stderr.on('data', (d) => (errBuf = (errBuf + d).slice(-2000)));
        c.on('error', (e) => (error = e.message));
        c.on('exit', () => {
          if (!error && !running) error = errBuf ? T('Fare dinleyicisi başlatılamadı: {err}. F3 her durumda çalışır.', { err: errBuf.split('\n').find((l) => l.trim()) }) : T('Fare dinleyicisi başlatılamadı. F3 her durumda çalışır.');
          if (child === c) child = null;
          running = false;
          notify();
        });
      })
      .catch((e) => {
        error = T('Fare dinleyicisi hazırlanamadı: {err}. F3 her durumda çalışır.', { err: e.message });
        child = null;
        notify();
      });
    return state();
  }
  function stop() {
    startToken++;
    const c = child;
    child = null;
    running = false;
    if (c && c.stdin) {
      try {
        c.stdin.end();
        c.kill();
      } catch {}
    }
  }
  // test için: başlayınca veya hata olunca sonucu bekle
  function ready(ms = 90000) {
    return new Promise((resolve) => {
      if (running || !child) return resolve(state());
      const t = setTimeout(() => resolve(state()), ms);
      onState = (s) => {
        clearTimeout(t);
        resolve(s);
      };
    });
  }
  const state = () => ({ running, starting: !!child && !running, error, method });
  return { start, stop, state, ready };
}

module.exports = { createClickHook };
