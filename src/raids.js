'use strict';
// Raid geçmişi: application log olaylarından (raid-map, raid-transit, raid-start, raid-end) raid kayıtları çıkarır.
// Saf mantık; dosya okumaz. Bir oyun oturumu (log klasörü) için bir izleyici kullanılır.
//
// Raid kaydı: { key, map (tarkov.dev normalizedName tahmini), nameId, mode, queued, start, end, raidId, transits, endReason }
//   queued = harita yüklenmeye başladı, start = GameStarted, end = menüye dönüş (yoksa null)
//   endReason: 'menu' (normal), 'next-raid' (bitiş görülmeden yeni raid başladı, ör. geçiş), 'closed' (oyun kapandı / log bitti)
// Loglarda raid sonucu, kill ve XP yok; bu yüzden kayıtta da yok.

function raidKey(r) {
  return `${r.start}|${r.nameId}`;
}

function createRaidTracker({ modeAt } = {}) {
  let pending = null; // harita yükleniyor, henüz başlamadı
  let current = null; // raid sürüyor
  const finish = (end, endReason) => {
    if (!current) return null;
    const r = { ...current, end, endReason };
    current = null;
    return r;
  };
  return {
    // Bir olayı işler; biten raid varsa onu döndürür
    feed(ev) {
      if (ev.kind === 'raid-map') {
        pending = { nameId: ev.nameId, map: ev.guess, scene: ev.scene, queued: ev.time, raidId: null, transits: 0 };
        return null;
      }
      if (ev.kind === 'raid-transit') {
        const t = current || pending;
        if (t) {
          t.raidId ||= ev.raidId;
          t.transits = Math.max(t.transits || 0, ev.count);
        }
        return null;
      }
      if (ev.kind === 'raid-start') {
        if (!pending) return null; // haritası bilinmeyen başlangıç (ör. hideout): yok say
        const done = finish(pending.queued, 'next-raid');
        current = { ...pending, start: ev.time, mode: (modeAt && modeAt(ev.time)) || null };
        current.key = raidKey(current);
        pending = null;
        return done;
      }
      if (ev.kind === 'raid-end') {
        pending = null;
        return finish(ev.time, 'menu');
      }
      return null;
    },
    // Oturum bitti (oyun kapandı): süren raid bitişi bilinmeden kaydedilir
    close() {
      pending = null;
      return finish(null, 'closed');
    },
    // Şu an süren raid (canlı oturumda gösterilir)
    get current() {
      return current ? { ...current } : null;
    },
  };
}

function parseTime(s) {
  return s ? new Date(s.replace(' ', 'T')).getTime() : NaN;
}

// Süre (ms) veya null
function raidDuration(r) {
  const a = parseTime(r.start);
  const b = parseTime(r.end);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? b - a : null;
}

// Kayıtları anahtara göre birleştirir (yenisi kazanır), başlangıca göre yeniden eskiye sıralar
function mergeRaids(existing, fresh, max = 3000) {
  const map = new Map();
  for (const r of existing || []) if (r && r.key) map.set(r.key, r);
  for (const r of fresh || []) if (r && r.key) map.set(r.key, { ...map.get(r.key), ...r });
  return [...map.values()].sort((a, b) => (a.start < b.start ? 1 : -1)).slice(0, max);
}

module.exports = { createRaidTracker, raidDuration, mergeRaids, raidKey };
