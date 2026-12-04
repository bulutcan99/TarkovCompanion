'use strict';
// Telefon haritası: sadece yerel ağda, gizli anahtarla açılan, SALT OKUNUR küçük bir web sunucusu.
// Varsayılan kapalı. Telefon hiçbir şeyi değiştiremez; sadece harita, konum ve görev hedeflerini görür.
// Oyunla ilgisi yoktur: oyunun ağ trafiğine dokunmaz, sadece bu uygulamanın kendi verisini sunar.
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const i18n = require('./i18n');
const { T } = i18n;

const ROOT = path.join(__dirname, '..');
// Sunulan dosyalar açıkça listelenir (klasör gezme yok)
const STATIC = {
  '/phone.js': ['src/phone/phone.js', 'text/javascript'],
  '/phone.css': ['src/phone/phone.css', 'text/css'],
  '/mapcore.js': ['src/renderer/mapcore.js', 'text/javascript'],
  '/leaflet.js': ['node_modules/leaflet/dist/leaflet.js', 'text/javascript'],
  '/leaflet.css': ['node_modules/leaflet/dist/leaflet.css', 'text/css'],
};
const PAGE = 'src/phone/index.html';
const CSP = "default-src 'self'; img-src 'self' data: https://assets.tarkov.dev; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'";

// Ev ağı adresleri (192.168.x, 10.x, 172.16-31.x önce)
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const priv = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      const virtual = /vethernet|virtualbox|vmware|hyper-v|wsl|loopback|tailscale|zerotier/i.test(name);
      out.push({ address: a.address, name, score: (priv ? 2 : 0) + (virtual ? -3 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

const sameKey = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function createPhoneServer({ getToken, buildState, getSvg, basePort = 8765 }) {
  let server = null;
  let port = null;
  let error = null;
  const clients = new Set();
  let notifyTimer = null;
  let heartbeat = null;

  function reply(res, code, type, body, extra = {}) {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra });
    res.end(body);
  }

  // Sayfa + arayüz dili: sözlük sayfaya JSON veri bloğu olarak gömülür (çalıştırılmaz; CSP script-src 'self' kalır).
  // Sadece telefon sayfasında geçen metinler gönderilir.
  let pageCache = null;
  function page() {
    const lang = i18n.getLang();
    if (pageCache?.lang === lang) return pageCache.html;
    const html = fs.readFileSync(path.join(ROOT, PAGE), 'utf8');
    const used = html + fs.readFileSync(path.join(ROOT, STATIC['/phone.js'][0]), 'utf8');
    const { dict } = i18n.bundle();
    const sub = {};
    for (const [k, v] of Object.entries(dict)) if (used.includes(k)) sub[k] = v;
    const data = JSON.stringify({ lang, dict: sub }).replace(/</g, '\\u003c');
    const out = html.replace('<html lang="tr">', `<html lang="${lang}">`).replace('<script type="application/json" id="i18n">{}</script>', `<script type="application/json" id="i18n">${data}</script>`);
    pageCache = { lang, html: out };
    return out;
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    if (req.method !== 'GET') return reply(res, 405, 'text/plain; charset=utf-8', T('Sadece okuma'));
    const st = STATIC[url.pathname];
    if (st) return reply(res, 200, `${st[1]}; charset=utf-8`, fs.readFileSync(path.join(ROOT, st[0])));
    if (url.pathname === '/favicon.ico') return reply(res, 204, 'text/plain', '');
    if (!sameKey(url.searchParams.get('k'), getToken())) return reply(res, 403, 'text/plain; charset=utf-8', T('Anahtar yanlış. QR kodu bilgisayardaki uygulamadan yeniden okut.'));

    if (url.pathname === '/') return reply(res, 200, 'text/html; charset=utf-8', page(), { 'Content-Security-Policy': CSP });
    if (url.pathname === '/api/state') return reply(res, 200, 'application/json', JSON.stringify(await buildState()));
    if (url.pathname === '/api/svg') return reply(res, 200, 'image/svg+xml', await getSvg(url.searchParams.get('map')));
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 3000\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    reply(res, 404, 'text/plain; charset=utf-8', T('Bulunamadı'));
  }

  function listen(p) {
    return new Promise((resolve, reject) => {
      const s = http.createServer((req, res) =>
        handle(req, res).catch((e) => {
          if (!res.headersSent) reply(res, 500, 'text/plain; charset=utf-8', String(e.message || e));
        })
      );
      s.once('error', reject);
      s.listen(p, '0.0.0.0', () => resolve(s));
    });
  }

  async function start() {
    if (server) return status();
    error = null;
    for (let p = basePort; p < basePort + 10; p++) {
      try {
        server = await listen(p);
        port = p;
        break;
      } catch (e) {
        error = e.code === 'EADDRINUSE' ? T('{port} portu dolu', { port: p }) : String(e.message || e);
      }
    }
    if (server) {
      error = null;
      heartbeat = setInterval(() => {
        for (const c of clients) c.write(': canlı\n\n');
      }, 25000);
    }
    return status();
  }

  function stop() {
    clearInterval(heartbeat);
    for (const c of clients) c.end();
    clients.clear();
    server?.close();
    server = null;
    port = null;
    return status();
  }

  // Konum/harita/ilerleme değişince bağlı telefonlara "yenile" de
  function notify() {
    if (!clients.size) return;
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
      for (const c of clients) c.write(`event: update\ndata: ${Date.now()}\n\n`);
    }, 300);
  }

  function status() {
    const urls = port ? lanAddresses().map((a) => ({ url: `http://${a.address}:${port}/?k=${getToken()}`, name: a.name })) : [];
    return { running: !!server, port, urls, clients: clients.size, error };
  }

  return { start, stop, notify, status };
}

module.exports = { createPhoneServer, lanAddresses };
