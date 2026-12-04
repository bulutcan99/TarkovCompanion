'use strict';
// tarkov.dev (json.tarkov.dev) ham verisinden sade listeler: boss spawn şansları, Goons ihbarları, mermi tablosu.
// Hepsi herkese açık, değişmeyen oyun bilgisi; oyundan hiçbir şey okunmaz.

const vals = (o) => (Array.isArray(o) ? o : Object.values(o || {}));
const unwrap = (j) => (j && j.data && typeof j.data === 'object' ? j.data : j || {});

// raw: maps.json (data.maps, data.goonReports), loc: maps_<lang>.json (data: { "<mob>": "Ad", "<mapId> Name": "Harita" })
function bossesFromRaw(raw, loc) {
  const d = unwrap(raw);
  const L = unwrap(loc);
  const name = (k) => L[k] || k;
  const zone = (z) =>
    String(z || '')
      .replace(/^Zone/, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/_/g, ' ')
      .trim();
  const maps = vals(d.maps).map((m) => {
    const bosses = [];
    for (const b of m.bosses || []) {
      if (!b.mob || !/^boss|^sectant|^arenaFighterEvent|^pmcBot|^exUsec|^gifter/i.test(b.mob)) continue;
      bosses.push({
        id: b.mob,
        name: name(b.mob),
        chance: typeof b.spawnChance === 'number' ? b.spawnChance : null,
        zones: (b.spawnLocations || []).map((s) => ({ name: zone(s.name), chance: s.chance })).filter((z) => z.name),
        escorts: (b.escorts || []).map((e) => ({
          name: name(e.mob),
          max: Math.max(0, ...(e.amount || []).map((a) => a.count || 0)),
        })),
        time: b.spawnTime > 0 ? b.spawnTime : null,
        trigger: b.spawnTrigger || null,
      });
    }
    // aynı boss birden çok kayıtla gelebilir (farklı bölge grupları): en yüksek şansı tut, bölgeleri birleştir
    const byId = new Map();
    for (const b of bosses) {
      const p = byId.get(b.id);
      if (!p) byId.set(b.id, b);
      else {
        p.chance = Math.max(p.chance ?? 0, b.chance ?? 0);
        for (const z of b.zones) if (!p.zones.some((x) => x.name === z.name)) p.zones.push(z);
      }
    }
    return {
      id: m.id,
      map: m.normalizedName,
      name: L[`${m.id} Name`] || m.name || m.normalizedName,
      raidMinutes: m.raidDuration || null,
      bosses: [...byId.values()].sort((a, b) => (b.chance ?? 0) - (a.chance ?? 0)),
    };
  });
  const mapById = new Map(maps.map((m) => [m.id, m.map]));
  const goons = vals(d.goonReports)
    .map((g) => ({ map: mapById.get(g.map) || null, at: Number(g.timestamp) || null }))
    .filter((g) => g.map && g.at)
    .sort((a, b) => b.at - a.at);
  return { maps: maps.filter((m) => m.bosses.length), goons };
}

// items: items.json (data.items), loc: items_<lang>.json
function ammoFromRaw(raw, loc) {
  const d = unwrap(raw);
  const L = unwrap(loc);
  const list = [];
  for (const it of vals(d.items)) {
    const p = it.properties;
    if (!p || p.propertiesType !== 'ItemPropertiesAmmo' || !p.caliber) continue;
    if ((it.types || []).includes('disabled')) continue;
    const name = L[`${it.id} Name`] || it.name;
    if (!name || /^\w{24} /.test(name)) continue;
    list.push({
      id: it.id,
      name,
      short: L[`${it.id} ShortName`] || it.shortName || name,
      caliber: p.caliber,
      pen: p.penetrationPower ?? 0,
      dmg: (p.damage ?? 0) * (p.projectileCount || 1),
      projectiles: p.projectileCount || 1,
      armorDmg: p.armorDamage ?? 0,
      frag: Math.round((p.fragmentationChance ?? 0) * 100),
      speed: p.initialSpeed ?? null,
      tracer: !!p.tracer,
      type: p.ammoType || null,
    });
  }
  // kalibre etiketi: o kalibredeki adların ortak ilk kelimesi ("5.56x45mm M855" → "5.56x45mm")
  const byCal = new Map();
  for (const a of list) {
    if (!byCal.has(a.caliber)) byCal.set(a.caliber, []);
    byCal.get(a.caliber).push(a);
  }
  const calibers = [...byCal].map(([id, arr]) => {
    const firsts = new Map();
    for (const a of arr) {
      const ws = a.name.split(' ');
      // "5.56x45mm", "12/70", "20/70" tek kelime yeter; ".45 ACP", ".50 BMG", ".300 Blackout" iki kelime ister
      const w = /x\d|\d\/\d/.test(ws[0]) || ws.length < 3 ? ws[0] : `${ws[0]} ${ws[1]}`;
      firsts.set(w, (firsts.get(w) || 0) + 1);
    }
    const label = [...firsts].sort((x, y) => y[1] - x[1])[0]?.[0] || id.replace(/^Caliber/, '');
    return { id, label, count: arr.length };
  });
  calibers.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
  return { ammo: list, calibers };
}

// Zırh sınıfına karşı kaba etkinlik (0..3): pen - sınıf×10. Gerçek hesap rastgelelik ve zırh dayanıklılığına bağlıdır.
function penTier(pen, cls) {
  const d = pen - cls * 10;
  if (d >= 10) return 3;
  if (d >= 0) return 2;
  if (d >= -10) return 1;
  return 0;
}

module.exports = { bossesFromRaw, ammoFromRaw, penTier };
