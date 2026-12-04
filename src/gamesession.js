'use strict';
// Oyun oturumu: loglardan gelen olaylardan kuyruk süresi, sunucu/bölge, bağlantı kalitesi, flea satışları,
// sigorta dönüşleri ve raid zamanlayıcısı üretir. Sadece oyunun diske yazdığı loglardan beslenir.
// Kalıcı özet: userData/session.json (bu bilgisayarda).
const fs = require('fs');
const path = require('path');
const { NAMEID_FALLBACK } = require('./parsers');

const toMs = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : NaN);
const MAX_QUEUE = 300;
const MAX_FLEA = 200;

function createSession({ file, send, raidMinutes }) {
  let st = {
    version: 1,
    queue: [], // { at, sec, map, mode, dc }
    server: null, // { at, ip, dc, country, city, map, shortId }
    net: null, // { at, rtt, lost }
    flea: [], // { at, itemId, count, pay, kind }
    insurance: [], // { at, items, expires }
    raid: null, // { map, startAt, endAt, minutes }
  };
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && j.version === 1) st = { ...st, ...j, raid: null };
  } catch {}
  let pendingQueue = null; // map'i henüz belli olmayan son eşleşme
  let saveT = null;
  const save = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ ...st, raid: null }));
      } catch {}
    }, 800);
  };
  const mapOf = (nameId) => (nameId ? NAMEID_FALLBACK[String(nameId).toLowerCase()] || String(nameId).toLowerCase() : null);
  const seen = new Set(); // aynı olayı iki kez sayma (log yeniden okunursa)
  const key = (ev) => `${ev.kind}|${ev.time}|${ev.ip || ''}|${ev.itemId || ''}|${ev.queueSec ?? ''}`;

  // ev: parsers.js olayları. live=true ise arayüze anlık bildirim gider (sesli uyarılar için).
  function ingest(ev, live, mode) {
    if (!ev || !ev.kind) return;
    const k = key(ev);
    if (seen.has(k)) return;
    seen.add(k);
    const at = toMs(ev.time);
    let notify = null;
    switch (ev.kind) {
      case 'matched': {
        if (!(ev.queueSec > 0)) break; // PvE yerel raid: kuyruk yok
        if (st.queue.some((q) => q.at === at)) break;
        pendingQueue = { at, sec: Math.round(ev.queueSec), map: null, mode: mode || null, dc: null };
        st.queue.push(pendingQueue);
        if (st.queue.length > MAX_QUEUE) st.queue.splice(0, st.queue.length - MAX_QUEUE);
        notify = { kind: 'matched', sec: pendingQueue.sec };
        save();
        break;
      }
      case 'server': {
        const map = mapOf(ev.location);
        st.server = { at, ip: ev.ip, dc: ev.dc, country: ev.country, city: ev.city, map, shortId: ev.shortId };
        if (pendingQueue && at - pendingQueue.at < 5 * 60e3) {
          pendingQueue.map = map;
          pendingQueue.dc = ev.dc;
        }
        notify = { kind: 'server', ...st.server };
        save();
        break;
      }
      case 'raid-map': {
        const map = ev.guess || mapOf(ev.nameId);
        if (pendingQueue && !pendingQueue.map && at - pendingQueue.at < 10 * 60e3) pendingQueue.map = map;
        st.raid = { map, startAt: null, endAt: null, minutes: null };
        notify = { kind: 'raid-loading', map }; // harita yükleniyor: kit hatırlatması için
        break;
      }
      case 'raid-start': {
        const map = st.raid?.map || st.server?.map || null;
        const minutes = map ? raidMinutes?.(map) || null : null;
        st.raid = { map, startAt: at, minutes, endAt: minutes ? at + minutes * 60e3 : null };
        pendingQueue = null;
        notify = { kind: 'raid-start', ...st.raid };
        break;
      }
      case 'raid-end':
        if (st.raid) notify = { kind: 'raid-end', map: st.raid.map, startAt: st.raid.startAt };
        st.raid = null;
        break;
      case 'net-stats':
        st.net = { at, rtt: Math.round(ev.rtt), lost: ev.lost, ip: ev.ip };
        notify = { kind: 'net', ...st.net };
        save();
        break;
      case 'flea-sold':
      case 'flea-expired':
        st.flea.push({ at, kind: ev.kind, itemId: ev.itemId, count: ev.count, pay: ev.pay || {} });
        if (st.flea.length > MAX_FLEA) st.flea.splice(0, st.flea.length - MAX_FLEA);
        notify = { kind: ev.kind, itemId: ev.itemId, count: ev.count, pay: ev.pay || {} };
        save();
        break;
      case 'insurance':
        st.insurance.push({ at, items: ev.items, expires: ev.expires });
        if (st.insurance.length > 50) st.insurance.splice(0, st.insurance.length - 50);
        notify = { kind: 'insurance', items: ev.items };
        save();
        break;
      default:
        return;
    }
    // Eski log satırları (açılışta geriye dönük okuma) bildirim üretmez; 2 dk'dan eski olaylar da.
    if (live && notify && Date.now() - at < 2 * 60e3) send?.('game-event', { ...notify, at });
    if (live) send?.('session', summary());
  }

  function summary() {
    const byMap = {};
    for (const q of st.queue) {
      const m = q.map || '?';
      const b = (byMap[m] ||= { n: 0, total: 0, last: null, lastAt: 0 });
      b.n++;
      b.total += q.sec;
      if (q.at > b.lastAt) {
        b.last = q.sec;
        b.lastAt = q.at;
      }
    }
    for (const b of Object.values(byMap)) b.avg = Math.round(b.total / b.n);
    const dayAgo = Date.now() - 24 * 3600e3;
    const fleaDay = st.flea.filter((f) => f.kind === 'flea-sold' && f.at >= dayAgo);
    const rub = fleaDay.reduce((s, f) => s + (f.pay.RUB || 0), 0);
    return {
      lastQueue: st.queue[st.queue.length - 1] || null,
      queueByMap: byMap,
      server: st.server,
      net: st.net,
      raid: st.raid,
      flea: { day: { count: fleaDay.length, rub }, recent: st.flea.slice(-30).reverse() },
      insurance: st.insurance.slice(-10).reverse(),
    };
  }

  return { ingest, summary };
}

module.exports = { createSession };
