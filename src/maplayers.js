'use strict';
// Harita katmanları: json.tarkov.dev/<mod>/maps (+ çeviriler, eşya adları) -> harita başına sade liste.
// Alanlar 2026-12-03'te gerçek veriden doğrulandı: spawns, extracts, transits, locks, hazards, lootContainers, switches, stationaryWeapons.

const i18n = require('./i18n');
const { T } = i18n;

const JSON_BASE = 'https://json.tarkov.dev';

async function getText(path) {
  const res = await fetch(`${JSON_BASE}/${path}`);
  if (!res.ok) throw new Error(`json.tarkov.dev/${path} HTTP ${res.status}`);
  return res.text();
}

const values = (o) => (Array.isArray(o) ? o : Object.values(o || {}));
const P = (p) => (p ? { x: +p.x, y: +p.y, z: +p.z } : null);
const outline = (o) => (Array.isArray(o) && o.length ? o.map(P) : null);

// Çıkış gereksinimleri: veriden (ödeme / gereken eşya, şalter) + adından (co-op) + bilinen birkaç özel çıkış
const MONEY = { '5449016a4bdc2d6f028b456f': '₽', '5696686a4bdc2da3298b456a': '$', '569668774bdc2da2298b4568': '€' };
const KNOWN_REQ = [
  [/cliff descent/i, 'Paracord + Red Rebel buz kazması gerekir; zırhlı yelek giyilemez'],
  [/sewer manhole/i, 'Sırt çantasıyla geçilmez'],
];
function extractReq(e, name, il) {
  const out = [];
  const t = e.transferItem;
  if (t?.item) {
    if (MONEY[t.item]) out.push({ kind: 'pay', text: T('Öde: {amount}', { amount: `${Number(t.count).toLocaleString(i18n.locale())} ${MONEY[t.item]}` }) });
    else out.push({ kind: 'item', item: t.item, text: T('Gerekli: {item}', { item: `${il[`${t.item} Name`] || T('özel eşya')}${t.count > 1 ? ' ×' + t.count : ''}` }) });
  }
  // Not: verideki 'switches' alanı Customs'ta güç gerektirmeyen çıkışlarda da var; yanlış bilgi vermemek için kullanılmıyor
  if (/co-?op/i.test(name)) out.push({ kind: 'coop', text: T('Co-op: PMC ile oyuncu Scav birlikte gelmeli') });
  for (const [re, text] of KNOWN_REQ) if (re.test(name)) out.push({ kind: 'known', text: T(text) });
  // aynı metin iki kez olmasın (birden çok şalter)
  return out.filter((r, i) => out.findIndex((x) => x.text === r.text) === i);
}

// raw: { maps, mapsL, itemsL } çözümlenmiş JSON
function buildLayers(raw, normalizedName) {
  const ml = raw.mapsL.data || {};
  const il = raw.itemsL.data || {};
  const tr = (k) => (k == null ? '' : ml[k] ?? k);
  const containerTypes = raw.maps.data.lootContainers || {};
  const allMaps = values(raw.maps.data.maps);
  const m = allMaps.find((x) => x.normalizedName === normalizedName);
  if (!m) return null;
  const mapName = (id) => {
    const t = allMaps.find((x) => x.id === id);
    return t ? tr(t.name) : '';
  };
  return {
    map: normalizedName,
    extracts: values(m.extracts).map((e) => ({
      name: tr(e.name),
      faction: e.faction || 'shared',
      position: P(e.position),
      outline: outline(e.outline),
      top: e.top,
      bottom: e.bottom,
      req: extractReq(e, tr(e.name), il),
    })),
    transits: values(m.transits).map((t) => ({
      name: T('Geçiş → {map}', { map: mapName(t.map) || tr(t.description) }),
      position: P(t.position),
      outline: outline(t.outline),
      top: t.top,
      bottom: t.bottom,
    })),
    spawns: values(m.spawns)
      .filter((s) => (s.categories || []).includes('player'))
      .map((s) => ({ position: P(s.position), sides: s.sides || [], zone: s.zoneName })),
    locks: values(m.locks).map((l) => ({
      name: il[`${l.key} Name`] || il[`${l.key} ShortName`] || T('Anahtar'),
      lockType: l.lockType,
      needsPower: !!l.needsPower,
      keyId: l.key,
      position: P(l.position),
    })),
    hazards: values(m.hazards).map((h) => ({ name: tr(h.name), type: h.hazardType, position: P(h.position), outline: outline(h.outline) })),
    containers: values(m.lootContainers).map((c) => {
      const t = containerTypes[c.lootContainer] || {};
      return { type: t.normalizedName || c.lootContainer, name: tr(t.name) || t.normalizedName || T('Konteyner'), position: P(c.position) };
    }),
    stationary: values(m.stationaryWeapons).map((s) => ({ name: il[`${s.stationaryWeapon} ShortName`] || il[`${s.stationaryWeapon} Name`] || T('Sabit silah'), position: P(s.position) })),
    switches: values(m.switches).map((s) => ({ name: tr(s.name), position: P(s.position) })),
    // Yerdeki (gevşek) loot spawn noktaları: konum + o noktada çıkabilen eşya kimlikleri
    loose: values(m.lootLoose).filter((l) => l.position && Array.isArray(l.items)).map((l) => ({ position: P(l.position), items: l.items.slice(0, 60) })),
  };
}

module.exports = { getText, buildLayers };
