'use strict';
// Rust eşdeğerlik testi için: ORİJİNAL JS işlevlerini aynı önbellek dosyalarında çalıştırıp JSON döker.
// node js_dump.js <cacheDir> <outDir> [builders|tasks]
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', '..', '..', 'src');
const [cache, out, what = 'builders'] = process.argv.slice(2);
const J = (f) => JSON.parse(fs.readFileSync(path.join(cache, f), 'utf8'));
const W = (n, v) => fs.writeFileSync(path.join(out, n), JSON.stringify(v));

async function main() {
  fs.mkdirSync(out, { recursive: true });
  if (what === 'tasks-mock') {
    // Ağsız: fetch taklit edilir. json.tarkov.dev istekleri önbellek dosyalarından, GraphQL yanıtı bu dosyalardan üretilir.
    const H = (n) => J(`hideout-pve-${n}.json`);
    const tasks = H('tasks'), tl = H('tasks_en').data, maps = H('maps'), ml = H('maps_en').data, traders = H('traders'), trl = H('traders_en').data;
    const mapsArr = Object.values(maps.data.maps);
    const nn = (id) => mapsArr.find((m) => m.id === id)?.normalizedName;
    const trader = (id) => traders.data[id] || {};
    const gql = {
      data: {
        maps: mapsArr.map((m) => ({ id: m.id, name: ml[m.name] ?? m.name, normalizedName: m.normalizedName, nameId: m.nameId })),
        tasks: Object.values(tasks.data.tasks).map((t, i) => ({
          id: t.id,
          name: tl[t.name] ?? t.name,
          normalizedName: t.normalizedName,
          wikiLink: t.wikiLink,
          minPlayerLevel: t.minPlayerLevel,
          kappaRequired: !!t.kappaRequired,
          lightkeeperRequired: !!t.lightkeeperRequired,
          trader: { name: trl[trader(t.trader).name] ?? null, normalizedName: trader(t.trader).normalizedName },
          map: t.map ? { normalizedName: nn(t.map), name: 'x' } : null,
          taskRequirements: (t.taskRequirements || []).map((r) => ({ task: { id: r.task }, status: r.status })),
          objectives: (t.objectives || []).map((o) => ({ id: o.id, type: o.type, description: tl[o.description] ?? o.description, optional: !!o.optional, maps: (o.maps || []).map((id) => ({ normalizedName: nn(id) })) })),
          experience: t.experience,
          ...(i % 7 === 3
            ? {}
            : {
                finishRewards: {
                  items: [...(t.finishRewards?.items || []).map((r) => ({ item: { id: r.item }, count: r.count })), ...(i % 5 === 0 ? [{ item: null, count: 1 }] : [])],
                  traderStanding: (t.finishRewards?.traderStanding || []).map((r) => ({ trader: i % 11 === 0 ? null : { name: trl[trader(r.trader).name] }, standing: r.standing })),
                },
              }),
        })),
      },
    };
    const files = { tasks: 'tasks', tasks_en: 'tasks_en', maps: 'maps', maps_en: 'maps_en', traders: 'traders', traders_en: 'traders_en' };
    let gqlRes = { status: 200, text: JSON.stringify(gql) };
    globalThis.fetch = async (url) => {
      if (url === 'https://api.tarkov.dev/graphql') return { ok: gqlRes.status < 300, status: gqlRes.status, text: async () => gqlRes.text };
      const name = files[url.replace('https://json.tarkov.dev/pve/', '')];
      if (!name) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
      return { ok: true, status: 200, json: async () => H(name), text: async () => JSON.stringify(H(name)) };
    };
    const { loadTasks } = require(path.join(src, 'tarkovdata.js'));
    fs.writeFileSync(path.join(out, 'graphql.json'), gqlRes.text);
    W('tasks-mock.json', await loadTasks('pve', 'en'));
    gqlRes = { status: 200, text: JSON.stringify({ errors: [{ message: 'GraphQL server unavailable. Try again later.' }] }) };
    W('tasks-mock-err.json', await loadTasks('pve', 'en'));
    gqlRes = { status: 503, text: '<html>oops</html>' };
    W('tasks-mock-bad.json', await loadTasks('pve', 'en'));
    return;
  }
  if (what === 'tasks') {
    const { loadTasks } = require(path.join(src, 'tarkovdata.js'));
    for (const mode of ['pve', 'pvp-season']) {
      try {
        W(`tasks-${mode}.json`, await loadTasks(mode, 'en'));
      } catch (e) {
        console.error(`tasks ${mode}: ${e.message}`);
      }
    }
    return;
  }
  const { buildItemDb } = require(path.join(src, 'itemdb.js'));
  const { buildHideout } = require(path.join(src, 'hideout.js'));
  const { buildLayers } = require(path.join(src, 'maplayers.js'));
  const { bossesFromRaw, ammoFromRaw } = require(path.join(src, 'extradata.js'));
  const { findInteractiveMap } = require(path.join(src, 'renderer', 'mapcore.js'));
  const H = (n) => J(`hideout-pve-${n}.json`);
  const items = H('items');
  const itemsL = H('items_en');
  const traders = H('traders');
  const tradersL = H('traders_en');
  const hideout = H('hideout');
  const hideoutL = H('hideout_en');
  const crafts = H('crafts');
  W('itemdb.json', buildItemDb({ items, itemsL, traders, tradersL, tasks: H('tasks'), tasksL: H('tasks_en'), hideout, hideoutL, crafts, barters: H('barters'), maps: H('maps'), mapsL: H('maps_en') }));
  W('hideout.json', buildHideout({ hideout, hideoutL, crafts, items, itemsL, traders, tradersL }));
  W('bosses.json', bossesFromRaw(J('intel-pve-maps.json'), J('raw-pve-maps_en.json')));
  W('ammo.json', ammoFromRaw(items, itemsL));
  const raw = { maps: J('raw-pve-maps.json'), mapsL: J('raw-pve-maps_en.json'), itemsL: J('raw-pve-items_en.json') };
  const layers = {};
  for (const m of Object.values(raw.maps.data.maps)) layers[m.normalizedName] = buildLayers(raw, m.normalizedName);
  layers['__missing__'] = buildLayers(raw, 'no-such-map');
  W('layers.json', layers);
  if (fs.existsSync(path.join(cache, 'maps.json'))) {
    const mj = J('maps.json');
    const names = ['customs', 'factory', 'ground-zero', 'ground-zero-21', 'streets-of-tarkov', 'the-lab', 'interchange', 'lighthouse', 'reserve', 'shoreline', 'woods', 'the-labyrinth', 'terminal', 'nope'];
    const r = {};
    for (const n of names) r[n] = findInteractiveMap(mj, n);
    W('interactive.json', r);
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
