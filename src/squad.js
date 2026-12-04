'use strict';
// Ekip (squad): dış sunucu YOK. Ekipten biri "kurar" (bu uygulama küçük bir HTTP sunucusu açar),
// diğerleri koduyla katılır. Ev ağında, ya da Radmin VPN / ZeroTier / Tailscale gibi ücretsiz VPN'lerle,
// ya da port yönlendirmeyle internetten çalışır. Paylaşılan: seçtiğin takma ad, renk, harita, konum, yön,
// (isteğe bağlı) gereken eşya listesi. Hesap bilgisi, IP dışında hiçbir şey gönderilmez. Oyuna dokunmaz.
const http = require('http');
const crypto = require('crypto');
const os = require('os');
const { T } = require('./i18n');

const MAX_MEMBERS = 10;
const STALE_MS = 3 * 60 * 1000;
const COLORS = ['#4fc3f7', '#f06292', '#aed581', '#ffb74d', '#ba68c8', '#4db6ac', '#e57373', '#fff176', '#90a4ae', '#7986cb'];

function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const vpn = /radmin|zerotier|tailscale|hamachi|wireguard/i.test(name);
      const priv = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      const virtual = /vethernet|virtualbox|vmware|hyper-v|wsl/i.test(name);
      out.push({ address: a.address, name, vpn, score: (vpn ? 3 : 0) + (priv ? 2 : 0) + (virtual ? -4 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

const safeEq = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const ID_RE = /^[0-9a-zA-Z_-]{6,40}$/;
const num = (v) => (Number.isFinite(+v) ? +v : null);

// Gelen üye verisini temizle (sunucu ve istemci ikisi de kullanır)
function cleanMember(m) {
  if (!m || typeof m !== 'object' || !/^[0-9a-f]{16}$/.test(m.id || '')) return null;
  const p = m.pos && num(m.pos.x) != null && num(m.pos.z) != null ? { x: num(m.pos.x), y: num(m.pos.y) ?? 0, z: num(m.pos.z) } : null;
  return {
    id: m.id,
    name: String(m.name || 'Oyuncu').replace(/[<>]/g, '').slice(0, 24),
    color: /^#[0-9a-f]{6}$/i.test(m.color || '') ? m.color : null,
    map: /^[a-z0-9-]{2,40}$/.test(m.map || '') ? m.map : null,
    pos: p,
    yaw: num(m.yaw),
    posAt: num(m.posAt),
    needs: Array.isArray(m.needs)
      ? m.needs
          .filter((n) => /^[0-9a-f]{24}$/.test(n?.id || '') && Number.isInteger(n.n) && n.n > 0 && n.n < 10000)
          .slice(0, 400)
          .map((n) => ({ id: n.id, n: n.n, fir: !!n.fir }))
      : null,
    // aktif görevler ve kalan hedefleri (sadece kimlikler)
    quests: Array.isArray(m.quests)
      ? m.quests
          .filter((q) => ID_RE.test(q?.id || '') && Array.isArray(q.left))
          .slice(0, 80)
          .map((q) => ({ id: q.id, left: q.left.filter((o) => ID_RE.test(o || '')).slice(0, 30) }))
      : null,
  };
}

function createSquad({ getSelf, onChange }) {
  const selfId = crypto.randomBytes(8).toString('hex');
  let role = 'off';
  let server = null;
  let token = null;
  let port = null;
  let error = null;
  let members = new Map(); // id -> {..., seen}
  const sse = new Set();
  // istemci tarafı
  let joinInfo = null; // {host, port, token}
  let stream = null;
  let connected = false;
  let retryTimer = null;
  let beat = null;

  const list = () => [...members.values()].filter((m) => Date.now() - m.seen < STALE_MS);
  const self = () => cleanMember({ id: selfId, ...getSelf() });
  function emit() {
    onChange?.(state());
  }

  // ---------- kurucu (host) ----------
  function broadcast() {
    const payload = `data: ${JSON.stringify({ members: list() })}\n\n`;
    for (const res of sse) res.write(payload);
    emit();
  }
  function upsert(m) {
    if (!m) return false;
    if (!members.has(m.id) && list().length >= MAX_MEMBERS) return false;
    const prev = members.get(m.id);
    const used = new Set(list().map((x) => x.color));
    const color = m.color || prev?.color || COLORS.find((c) => !used.has(c)) || COLORS[0];
    members.set(m.id, { ...prev, ...m, color, needs: m.needs ?? prev?.needs ?? null, quests: m.quests ?? prev?.quests ?? null, seen: Date.now() });
    return true;
  }
  function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const m = url.pathname.match(/^\/squad\/([0-9a-f]{32})\/(update|events)$/);
    const head = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (!m || !safeEq(m[1], token)) {
      res.writeHead(404, head);
      return res.end();
    }
    if (m[2] === 'events' && req.method === 'GET') {
      if (sse.size >= MAX_MEMBERS * 2) {
        res.writeHead(429, head);
        return res.end();
      }
      res.writeHead(200, { ...head, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ members: list() })}\n\n`);
      sse.add(res);
      req.on('close', () => sse.delete(res));
      return;
    }
    if (m[2] === 'update' && req.method === 'POST') {
      let body = '';
      let tooBig = false;
      req.on('data', (c) => {
        body += c;
        if (body.length > 128 * 1024) {
          tooBig = true;
          req.destroy();
        }
      });
      req.on('end', () => {
        if (tooBig) return;
        let ok = false;
        try {
          ok = upsert(cleanMember(JSON.parse(body)));
        } catch {}
        res.writeHead(ok ? 204 : 400, head);
        res.end();
        if (ok) broadcast();
      });
      return;
    }
    res.writeHead(405, head);
    res.end();
  }
  function host(basePort = 8766) {
    leave();
    token = crypto.randomBytes(16).toString('hex');
    members = new Map();
    return new Promise((resolve) => {
      const tryPort = (p, left) => {
        const s = http.createServer(handle);
        s.on('error', (e) => {
          if (e.code === 'EADDRINUSE' && left > 0) return tryPort(p + 1, left - 1);
          error = e.message;
          resolve(state());
        });
        s.listen(p, '0.0.0.0', () => {
          server = s;
          port = p;
          role = 'host';
          error = null;
          upsert(self());
          beat = setInterval(() => {
            upsert(self());
            for (const res of sse) res.write(': ping\n\n');
            broadcast();
          }, 20000);
          emit();
          resolve(state());
        });
      };
      tryPort(basePort, 10);
    });
  }

  // ---------- katılan (member) ----------
  function parseCode(code) {
    const m = String(code || '').trim().match(/^TYS1-([0-9a-z.:-]+?)-(\d{2,5})-([0-9a-f]{32})$/i);
    return m ? { host: m[1], port: +m[2], token: m[3].toLowerCase() } : null;
  }
  function post(m) {
    if (!joinInfo || !m) return;
    const body = JSON.stringify(m);
    const req = http.request({ host: joinInfo.host, port: joinInfo.port, path: `/squad/${joinInfo.token}/update`, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }, timeout: 8000 });
    req.on('error', () => {});
    req.on('timeout', () => req.destroy());
    req.end(body);
  }
  function connect() {
    clearTimeout(retryTimer);
    if (!joinInfo) return;
    const req = http.get({ host: joinInfo.host, port: joinInfo.port, path: `/squad/${joinInfo.token}/events`, timeout: 10000 }, (res) => {
      if (res.statusCode !== 200) {
        error = res.statusCode === 404 ? T('Kod geçersiz (ekip kapanmış ya da yeni kod alınmış)') : T('Bağlanılamadı (HTTP {status})', { status: res.statusCode });
        connected = false;
        emit();
        res.resume();
        return;
      }
      req.setTimeout(0);
      connected = true;
      error = null;
      post(self());
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        buf += c;
        if (buf.length > 2 * 1024 * 1024) buf = '';
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const line = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          try {
            const d = JSON.parse(line.slice(6));
            members = new Map(
              (d.members || [])
                .slice(0, MAX_MEMBERS)
                .map((x, k) => {
                  const m = cleanMember(x);
                  return m && [m.id, { ...m, color: m.color || COLORS[k % COLORS.length], seen: Date.now() }];
                })
                .filter(Boolean)
            );
            emit();
          } catch {}
        }
      });
      res.on('end', () => {
        connected = false;
        emit();
        if (joinInfo) retryTimer = setTimeout(connect, 5000);
      });
    });
    stream = req;
    req.on('timeout', () => req.destroy(new Error(T('zaman aşımı'))));
    req.on('error', (e) => {
      connected = false;
      error = T('Bağlanılamadı: {err}', { err: e.message });
      emit();
      if (joinInfo) retryTimer = setTimeout(connect, 5000);
    });
  }
  function join(code) {
    const info = parseCode(code);
    if (!info) return { ...state(), error: T('Kod biçimi yanlış (TYS1-… ile başlamalı)') };
    leave();
    joinInfo = info;
    role = 'member';
    connect();
    beat = setInterval(() => post(self()), 20000);
    emit();
    return state();
  }

  // ---------- ortak ----------
  function update() {
    if (role === 'host') {
      upsert(self());
      broadcast();
    } else if (role === 'member') post(self());
  }
  function leave() {
    clearInterval(beat);
    clearTimeout(retryTimer);
    beat = null;
    for (const res of sse) res.end();
    sse.clear();
    server?.close();
    server = null;
    stream?.destroy();
    stream = null;
    joinInfo = null;
    connected = false;
    role = 'off';
    members = new Map();
    emit();
  }
  function state() {
    const codes = role === 'host' ? lanAddresses().map((a) => ({ code: `TYS1-${a.address}-${port}-${token}`, name: a.name, vpn: a.vpn })) : [];
    return { role, selfId, port, codes, connected: role === 'host' || connected, error, members: list().map(({ seen, ...m }) => m), max: MAX_MEMBERS };
  }
  return { host, join, leave, update, state };
}

module.exports = { createSquad, cleanMember };
