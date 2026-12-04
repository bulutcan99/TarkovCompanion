'use strict';
// tarkov.dev verisi. Birincil: GraphQL API (api.tarkov.dev). Yedek: tarkov.dev sitesinin kendi kullandığı
// json.tarkov.dev dosyaları (aynı kaynak, ücretsiz). İkisi de aynı biçime çevrilir.
const { T } = require('./i18n');

const API_URL ='https://api.tarkov.dev/graphql';
const JSON_BASE = 'https://json.tarkov.dev';

function tasksQuery(gameMode, lang) {
  return `{
    maps(lang: ${lang}, gameMode: ${gameMode}) { id name normalizedName nameId }
    tasks(lang: ${lang}, gameMode: ${gameMode}) {
      id name normalizedName wikiLink minPlayerLevel kappaRequired lightkeeperRequired
      trader { name normalizedName }
      map { normalizedName name }
      taskRequirements { task { id } status }
      objectives { id type description optional maps { normalizedName } }
      experience
      finishRewards { items { item { id } count } traderStanding { trader { name } standing } }
    }
  }`;
}

async function fromGraphql(gameMode, lang) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: tasksQuery(gameMode, lang) }),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(T('GraphQL yanıtı okunamadı (HTTP {status})', { status: res.status }));
  }
  if (!res.ok || !json.data?.tasks) throw new Error(`GraphQL: ${JSON.stringify(json.errors || res.status)}`);
  for (const t of json.data.tasks) {
    const fr = t.finishRewards || {};
    t.rewards = { items: (fr.items || []).map((r) => ({ id: r.item?.id, count: r.count })).filter((r) => r.id), standing: (fr.traderStanding || []).map((r) => ({ trader: r.trader?.name, value: r.standing })) };
    delete t.finishRewards;
  }
  return { ...json.data, source: 'api.tarkov.dev (GraphQL)' };
}

async function getJson(path) {
  const res = await fetch(`${JSON_BASE}/${path}`);
  if (!res.ok) throw new Error(`json.tarkov.dev/${path} HTTP ${res.status}`);
  return res.json();
}

const values = (o) => (Array.isArray(o) ? o : Object.values(o || {}));

// Görev hedefinin haritadaki yerleri (json.tarkov.dev: zones[{map,position,outline}], possibleLocations[{map,positions[]}])
function objectivePlaces(o, mapById) {
  const nn = (id) => mapById.get(id)?.normalizedName;
  const places = [];
  for (const z of o.zones || []) {
    if (z.position && nn(z.map)) places.push({ map: nn(z.map), position: z.position, outline: z.outline || null });
  }
  for (const pl of o.possibleLocations || []) {
    for (const p of pl.positions || []) if (nn(pl.map)) places.push({ map: nn(pl.map), position: p, outline: null, possible: true });
  }
  return places.length ? { places } : {};
}

// json.tarkov.dev modları (2026-12-03 doğrulandı): regular, pve, pvp-season
const JSON_MODES = ['regular', 'pve', 'pvp-season'];

async function fromJson(gameMode, lang) {
  const mode = JSON_MODES.includes(gameMode) ? gameMode : 'regular';
  const [tasks, tasksL, maps, mapsL, traders, tradersL] = await Promise.all([
    getJson(`${mode}/tasks`),
    getJson(`${mode}/tasks_${lang}`),
    getJson(`${mode}/maps`),
    getJson(`${mode}/maps_${lang}`),
    getJson(`${mode}/traders`),
    getJson(`${mode}/traders_${lang}`),
  ]);
  const tl = tasksL.data || {};
  const ml = mapsL.data || {};
  const trl = tradersL.data || {};
  const tr = (k) => (k == null ? k : tl[k] ?? k);

  const mapById = new Map();
  const outMaps = values(maps.data.maps).map((m) => {
    const o = { id: m.id, name: ml[m.name] ?? m.name, normalizedName: m.normalizedName, nameId: m.nameId, scenePath: m.scenePath };
    mapById.set(m.id, o);
    return o;
  });
  const traderById = new Map();
  for (const [id, t] of Object.entries(traders.data || {})) {
    const name = trl[t.name] ?? t.name ?? id;
    traderById.set(id, { name, normalizedName: t.normalizedName || String(name).toLowerCase() });
  }
  const mapRef = (id) => {
    const m = mapById.get(id);
    return m ? { normalizedName: m.normalizedName, name: m.name } : null;
  };
  const outTasks = values(tasks.data.tasks).map((t) => ({
    id: t.id,
    name: tr(t.name),
    normalizedName: t.normalizedName,
    wikiLink: t.wikiLink,
    minPlayerLevel: t.minPlayerLevel,
    kappaRequired: !!t.kappaRequired,
    lightkeeperRequired: !!t.lightkeeperRequired,
    trader: traderById.get(t.trader) || { name: t.trader },
    experience: t.experience || 0,
    rewards: {
      items: (t.finishRewards?.items || []).map((r) => ({ id: r.item, count: r.count })),
      standing: (t.finishRewards?.traderStanding || []).map((r) => ({ trader: traderById.get(r.trader)?.name || r.trader, value: r.standing })),
    },
    map: t.map ? mapRef(t.map) : null,
    taskRequirements: (t.taskRequirements || []).map((r) => ({ task: { id: r.task }, status: r.status })),
    // önceki görev bitince hemen değil, bir süre sonra açılan görevler (saniye)
    ...(t.availableDelaySecondsMin ? { delayMin: t.availableDelaySecondsMin, delayMax: t.availableDelaySecondsMax || t.availableDelaySecondsMin } : {}),
    // tarkov.dev verisinde öncül görevi olmayan ama sunucu değişkenine / diyaloğa bağlı açılan görevler (tahmin edilemez)
    ...((t.otherRequirements || []).length ? { otherReq: true } : {}),
    objectives: (t.objectives || []).map((o) => ({
      id: o.id,
      type: o.type,
      description: tr(o.description),
      optional: !!o.optional,
      count: o.count,
      maps: (o.maps || []).map(mapRef).filter(Boolean),
      ...objectivePlaces(o, mapById),
    })),
  }));
  return { maps: outMaps, tasks: outTasks, source: `json.tarkov.dev (${mode})` };
}

async function loadTasks(gameMode, lang) {
  // GraphQL'de sadece regular/pve modunu biliyoruz; Season verisi json.tarkov.dev'de.
  if (!['regular', 'pve'].includes(gameMode)) return fromJson(gameMode, lang);
  try {
    const g = await fromGraphql(gameMode, lang);
    // Hedef konumları (harita işaretleri için) json.tarkov.dev'den eklenir; olmazsa işaretsiz devam
    try {
      const j = await fromJson(gameMode, lang);
      const places = new Map();
      const counts = new Map();
      for (const t of j.tasks) for (const o of t.objectives) {
        if (o.places) places.set(o.id, o.places);
        if (o.count) counts.set(o.id, o.count);
      }
      for (const t of g.tasks) for (const o of t.objectives || []) {
        if (places.has(o.id)) o.places = places.get(o.id);
        if (counts.has(o.id)) o.count = counts.get(o.id);
      }
      const extra = new Map(j.tasks.map((t) => [t.id, t]));
      for (const t of g.tasks) {
        const x = extra.get(t.id);
        if (x?.delayMin) Object.assign(t, { delayMin: x.delayMin, delayMax: x.delayMax });
        if (x?.otherReq) t.otherReq = true;
      }
    } catch {}
    return g;
  } catch (e1) {
    try {
      const d = await fromJson(gameMode, lang);
      d.note = T('GraphQL API erişilemedi ({err}); json.tarkov.dev kullanıldı.', { err: e1.message });
      return d;
    } catch (e2) {
      throw new Error(`${e1.message} / ${e2.message}`);
    }
  }
}

module.exports = { loadTasks, fromGraphql, fromJson };
