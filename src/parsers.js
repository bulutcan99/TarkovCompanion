'use strict';
// Saf ayrıştırıcılar: dosya sistemine dokunmaz, sadece metin alır.
// Formatlar 2026-12-03 tarihinde kullanıcının gerçek dosyalarından doğrulandı (Tarkov 1.3.5.1).

// Örnek: "2026-09-17[23-24]_209.82, 4.66, 309.25_-0.00047, -0.99960, 0.02335, -0.01596_13.81 (0).png"
//         tarih[SS-DD]_x, y, z_qx, qy, qz, qw_<bilinmeyen> (n).png
const NUM = '(-?\\d+(?:\\.\\d+)?)';
const SCREENSHOT_RE = new RegExp(
  `^(\\d{4})-(\\d{2})-(\\d{2})\\[(\\d{2})-(\\d{2})\\]_${NUM}, ${NUM}, ${NUM}_${NUM}, ${NUM}, ${NUM}, ${NUM}_`
);

function parseScreenshotName(fileName) {
  const m = SCREENSHOT_RE.exec(fileName);
  if (!m) return null;
  const n = m.slice(6).map(Number);
  const [x, y, z, qx, qy, qz, qw] = n;
  if (n.some((v) => !Number.isFinite(v))) return null;
  // Unity: Y yukarı. İleri vektör = q * (0,0,1)
  const fx = 2 * (qx * qz + qw * qy);
  const fz = 1 - 2 * (qx * qx + qy * qy);
  const len = Math.hypot(fx, fz) || 1;
  return {
    fileName,
    takenAt: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`,
    position: { x, y, z },
    quaternion: { x: qx, y: qy, z: qz, w: qw },
    forward: { x: fx / len, z: fz / len },
    // Oyun dünyasında +Z'den +X'e doğru derece (0..360)
    yaw: ((Math.atan2(fx, fz) * 180) / Math.PI + 360) % 360,
  };
}

// Log satırı: "2026-12-03 18:35:52.140|1.3.5.1.48982|Info|application|mesaj"
const LINE_RE = /^﻿?(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\|[^|]*\|[^|]*\|[^|]*\|(.*)$/;

// application log: "scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset"
// (Interchange'in sahnesi "maps/shopping_mall.bundle", _preset eki yok; json.tarkov.dev scenePath alanıyla eşleşir)
const SCENE_RE = /scene preset path:(maps\/([^\s]+?)\.bundle) rcid:([^\s.]+)/;

// Raid başı/sonu (gerçek loglarda görüldü, 2026-12-03):
//   "GameStarted:41.43(0) real:51.14(0) diff:9.7"          -> raid başladı (oyuncu haritada)
//   "[Transit] Flag:None, RaidId:6b11…, Count:0, Locations:bigmap -> "   (PvE yerel raid)
//   "[Transit] `68d68d07bb46b78afc11ff75` Count:0, EventPlayer:False"     (sunuculu raid)
//   "GC mode switched to Enabled"                           -> raid sahnesi kapandı (menüye dönüş)
// Raid sonucu (hayatta kaldı/öldü), kill ve XP loglarda YOK.
const GAME_STARTED_RE = /^GameStarted:/;
const TRANSIT_RE = /^\[Transit\] (?:.*RaidId:([0-9a-f]{24})|`([0-9a-f]{24})`).*?Count:(\d+)/i;
const RAID_END_RE = /^GC mode switched to Enabled/;
// Eşleşme (kuyruk) süresi: "MatchingCompleted:7.26 real:10.33 diff:3.06" (PvE yerel raid: "MatchingCompleted:0 real:0")
const MATCHING_RE = /^MatchingCompleted:([\d.]+) real:([\d.]+)/;
// Harita yükleme: "LocationLoaded:10.48 real:16.31 diff:5.83"
const LOADED_RE = /^LocationLoaded:([\d.]+) real:([\d.]+)/;
// Sunucu: "TRACE-NetworkGameCreate profileStatus: 'Profileid: …, Status: Busy, RaidMode: Online, Ip: 212.102.48.246, Port: 17006,
//          Location: bigmap, Sid: es-mdr02lgs021_6b11…, GameMode: deathmatch, shortId: MLYWS7'"
const NETGAME_RE = /^TRACE-NetworkGameCreate profileStatus: '(.*)'/;
function kv(s) {
  const o = {};
  for (const part of s.split(/,\s*/)) {
    const i = part.indexOf(':');
    if (i > 0) o[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return o;
}

function parseApplicationLog(text) {
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    const lm = LINE_RE.exec(line);
    if (!lm) continue;
    const msg = lm[2];
    const sm = SCENE_RE.exec(msg);
    if (sm) {
      events.push({
        kind: 'raid-map',
        time: lm[1],
        scene: sm[1],
        nameId: sm[3],
        guess: NAMEID_FALLBACK[sm[3].toLowerCase()] || null,
      });
      continue;
    }
    if (GAME_STARTED_RE.test(msg)) events.push({ kind: 'raid-start', time: lm[1] });
    else if (RAID_END_RE.test(msg)) events.push({ kind: 'raid-end', time: lm[1] });
    else if (MATCHING_RE.test(msg)) {
      const m = MATCHING_RE.exec(msg);
      events.push({ kind: 'matched', time: lm[1], queueSec: Number(m[2]) || 0 });
    } else if (LOADED_RE.test(msg)) {
      events.push({ kind: 'loaded', time: lm[1], loadSec: Number(LOADED_RE.exec(msg)[2]) || 0 });
    } else if (NETGAME_RE.test(msg)) {
      const o = kv(NETGAME_RE.exec(msg)[1]);
      const sid = o.Sid || '';
      const dc = /^([a-z]{2})-([a-z]{3})/i.exec(sid);
      events.push({
        kind: 'server',
        time: lm[1],
        ip: /^\d{1,3}(\.\d{1,3}){3}$/.test(o.Ip || '') ? o.Ip : null,
        port: Number(o.Port) || null,
        location: o.Location || null,
        raidMode: o.RaidMode || null,
        country: dc ? dc[1].toUpperCase() : null,
        city: dc ? dc[2].toLowerCase() : null,
        dc: sid.split('_')[0] || null,
        shortId: o.shortId || null,
      });
    } else {
      const tm = TRANSIT_RE.exec(msg);
      if (tm) events.push({ kind: 'raid-transit', time: lm[1], raidId: (tm[1] || tm[2]).toLowerCase(), count: Number(tm[3]) });
    }
  }
  return events;
}

// push-notifications log: bir başlık satırı + çok satırlı JSON gövdesi.
// "…|push-notifications|Got notification | ChatMessageReceived" ardından { ... "message": { "type": 10, "templateId": "<questId> description" } }
// type 10 = görev başladı (gerçek dosyada görüldü). 11 = başarısız, 12 = tamamlandı (açık kaynak TarkovMonitor'dan; henüz gerçek dosyada görülmedi).
const QUEST_TYPES = { 10: 'started', 11: 'failed', 12: 'completed' };
const FLEA_SOLD = '5bdabfb886f7743e152e867e';
const FLEA_EXPIRED = '5bdabfe486f7743e1665df6e';
const CURRENCY = { '5449016a4bdc2d6f028b456f': 'RUB', '5696686a4bdc2da3298b456a': 'USD', '569668774bdc2da2298b4568': 'EUR' };

// network-connection log: "Connect (address: 212.102.48.246:17006)" ve raid sonunda
// "Statistics (address: 212.102.48.246:17006, rtt: 81.125, lose: 0, sent: 257347, received: 130887)" (gerçek logda görüldü)
const NET_CONNECT_RE = /^Connect \(address: ([\d.]+):(\d+)\)/;
const NET_STATS_RE = /^Statistics \(address: ([\d.]+):(\d+), rtt: ([\d.]+), lose: (\d+), sent: (\d+), received: (\d+)\)/;
function parseNetworkLog(text) {
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    const lm = LINE_RE.exec(line);
    if (!lm) continue;
    const c = NET_CONNECT_RE.exec(lm[2]);
    if (c) {
      events.push({ kind: 'net-connect', time: lm[1], ip: c[1], port: Number(c[2]) });
      continue;
    }
    const s = NET_STATS_RE.exec(lm[2]);
    if (s) events.push({ kind: 'net-stats', time: lm[1], ip: s[1], rtt: Number(s[3]), lost: Number(s[4]), sent: Number(s[5]), received: Number(s[6]) });
  }
  return events;
}

function parsePushLog(text) {
  const events = [];
  const lines = text.split(/\r?\n/);
  let current = null;
  const flush = () => {
    if (!current) return;
    const body = current.body.join('\n').trim();
    current.body = null;
    if (current.type === 'ChatMessageReceived' && body.startsWith('{')) {
      try {
        const json = JSON.parse(body);
        const msg = json.message || {};
        const tpl = typeof msg.templateId === 'string' ? msg.templateId.split(' ')[0] : '';
        // Flea: type 4 (ragfair) + satış şablonu. systemData: buyerNickname, soldItem (eşya şablon id), itemCount;
        // ödeme items.data içinde (ruble/dolar/euro yığını). Bkz. docs/arastirma-yol-haritasi.md.
        if (msg.type === 4 && (tpl === FLEA_SOLD || tpl === FLEA_EXPIRED)) {
          const sd = msg.systemData || {};
          const pay = {};
          for (const it of msg.items?.data || []) {
            const cur = CURRENCY[it?._tpl];
            if (cur) pay[cur] = (pay[cur] || 0) + (Number(it.upd?.StackObjectsCount) || 0);
          }
          events.push({
            kind: tpl === FLEA_SOLD ? 'flea-sold' : 'flea-expired',
            time: current.time,
            itemId: /^[0-9a-f]{24}$/i.test(sd.soldItem || '') ? sd.soldItem : null,
            count: Number(sd.itemCount) || null,
            buyer: typeof sd.buyerNickname === 'string' ? sd.buyerNickname.slice(0, 40) : null,
            pay,
          });
        } else if (msg.type === 8) {
          // Sigorta dönüşü (Prapor/Therapist mesajı, eşyalar ekli)
          events.push({ kind: 'insurance', time: current.time, items: (msg.items?.data || []).length, expires: msg.maxStorageTime || null });
        }
        const status = QUEST_TYPES[msg.type];
        if (status && typeof msg.templateId === 'string') {
          const questId = msg.templateId.split(' ')[0];
          if (/^[0-9a-f]{24}$/i.test(questId)) {
            events.push({ kind: 'quest', time: current.time, questId, status, msgType: msg.type, text: msg.text });
          }
        }
      } catch {
        /* yarım kalmış blok: atla */
      }
    }
    current = null;
  };
  for (const line of lines) {
    const lm = LINE_RE.exec(line);
    if (lm) {
      flush();
      const gm = /Got notification \| (\w+)/.exec(lm[2]);
      if (gm) current = { time: lm[1], type: gm[1], body: [] };
    } else if (current) {
      current.body.push(line);
    }
  }
  flush();
  return events;
}

// backend log: "…|backend|---> Request HTTPS, id [2]: URL: https://gw-pvp-season.escapefromtarkov.com/client/game/start."
// game/start isteğinin sunucusu oyun modunu verir (gerçek logda görüldü: gw-pvp-season, gw-pve; oturum içinde mod değişebiliyor).
// Not: kendi ağ trafiğine bakmıyoruz; oyunun diske yazdığı log satırını okuyoruz.
const GAME_START_RE = /Request HTTPS.*URL: https:\/\/(gw-[a-z0-9-]+)\.escapefromtarkov\.com\/client\/game\/start/;
const HOST_MODE = { 'gw-pvp-season': 'pvp-season', 'gw-pve': 'pve', 'gw-pvp': 'regular' };

function parseBackendLog(text) {
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    const lm = LINE_RE.exec(line);
    if (!lm) continue;
    const gm = GAME_START_RE.exec(lm[2]);
    if (!gm) continue;
    const host = gm[1];
    const mode = HOST_MODE[host] || (host.includes('pve') ? 'pve' : host.includes('season') ? 'pvp-season' : 'regular');
    events.push({ kind: 'mode', time: lm[1], mode, host });
  }
  return events;
}

// Log nameId -> tarkov.dev normalizedName (API'den nameId gelmezse yedek tablo)
const NAMEID_FALLBACK = {
  bigmap: 'customs',
  factory4_day: 'factory',
  factory4_night: 'night-factory',
  woods: 'woods',
  shoreline: 'shoreline',
  interchange: 'interchange',
  rezervbase: 'reserve',
  laboratory: 'the-lab',
  lighthouse: 'lighthouse',
  tarkovstreets: 'streets-of-tarkov',
  sandbox: 'ground-zero',
  sandbox_high: 'ground-zero-21',
  sandbox_start: 'ground-zero-tutorial',
  labyrinth: 'the-labyrinth',
  terminal: 'terminal',
  icebreaker: 'icebreaker',
  laboratory_dark: 'the-lab-dark',
  laboratory_event: 'infected-lab',
  factory_event: 'infected-factory',
};

module.exports = { parseScreenshotName, parseApplicationLog, parsePushLog, parseBackendLog, parseNetworkLog, NAMEID_FALLBACK };
