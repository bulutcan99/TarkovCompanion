'use strict';
// Eşya veritabanı: tüm eşyaların adı/simgesi/fiyatı + nerede kullanıldığı (görev, hideout, takas, üretim) ve görev anahtarları.
// Kaynak: json.tarkov.dev/<mod>/ items, items_<dil>, tasks, hideout, crafts, barters, traders (hepsi ücretsiz, açık).

function buildItemDb({ items, itemsL, traders, tradersL, tasks, tasksL, hideout, hideoutL, crafts, barters, maps, mapsL }) {
  const il = itemsL.data || {};
  const tl = tasksL?.data || {};
  const hl = hideoutL?.data || {};
  const trl = tradersL.data || {};
  const ml = mapsL?.data || {};
  const traderInfo = {};
  for (const [id, t] of Object.entries(traders.data || {})) traderInfo[id] = { name: trl[t.name] ?? t.normalizedName, normalizedName: t.normalizedName };
  const mapInfo = {};
  for (const m of Object.values(maps?.data?.maps || {})) mapInfo[m.id] = { name: ml[m.name] ?? m.name, normalizedName: m.normalizedName };

  const uses = {}; // itemId -> { quests: [], hideout: [], barterIn: [], craftIn: [], barterOut: [], craftOut: [], keyFor: [] }
  const use = (id) => (uses[id] ||= { quests: [], hideout: [], barterIn: [], craftIn: [], barterOut: [], craftOut: [], keyFor: [] });

  // Görevler: teslim (giveItem), yerleştirme (plantItem), bul (findItem, aynı görevde teslimi yoksa), anahtarlar (neededKeys)
  for (const t of Object.values(tasks.data?.tasks || tasks.data || {})) {
    const give = new Set();
    for (const o of t.objectives || []) if (o.type === 'giveItem') for (const i of o.items || []) give.add(i);
    for (const o of t.objectives || []) {
      if (!['giveItem', 'plantItem', 'findItem', 'mark'].includes(o.type)) continue;
      if (o.type === 'findItem' && (o.items || []).some((i) => give.has(i))) continue;
      const list = o.type === 'mark' ? [o.markerItem || (o.items || [])[0]].filter(Boolean) : o.items || [];
      if (!list.length || list.length > 12) continue; // "herhangi bir silah" gibi geniş gruplar: eşya listesine katma
      for (const i of list) {
        use(i).quests.push({
          task: t.id,
          obj: o.id,
          kind: o.type === 'giveItem' ? 'give' : o.type === 'plantItem' ? 'plant' : o.type === 'mark' ? 'mark' : 'find',
          count: o.count || 1,
          fir: !!o.foundInRaid,
          alt: list.length > 1, // birkaç eşyadan biri yeterli
          text: tl[o.description] ?? '',
        });
      }
    }
    for (const nk of t.neededKeys || []) {
      for (const k of nk.keys || []) use(k).keyFor.push({ task: t.id, map: mapInfo[nk.map]?.normalizedName || null, alt: (nk.keys || []).length > 1 });
    }
  }

  // Hideout seviyeleri
  for (const s of Object.values(hideout.data || {})) {
    for (const l of s.levels || []) {
      for (const r of l.itemRequirements || []) {
        use(r.item).hideout.push({ station: s.id, name: hl[s.name] ?? s.normalizedName, level: l.level, count: r.count, fir: !!r.attributes?.foundInRaid });
      }
    }
  }

  // Takaslar ve üretimler
  const outBarters = Object.values(barters.data || {}).map((b) => {
    for (const r of b.requiredItems || []) use(r.item).barterIn.push(b.id);
    use(b.offeredItem.item).barterOut.push(b.id);
    return {
      id: b.id,
      trader: traderInfo[b.trader]?.name || b.trader,
      traderKey: traderInfo[b.trader]?.normalizedName || null,
      level: b.minTraderLevel,
      task: b.taskUnlock || null,
      inputs: (b.requiredItems || []).map((r) => ({ item: r.item, count: r.count })),
      output: { item: b.offeredItem.item, count: b.offeredItem.count },
    };
  });
  const stationName = {};
  for (const s of Object.values(hideout.data || {})) stationName[s.id] = hl[s.name] ?? s.normalizedName;
  const outCrafts = Object.values(crafts.data || {}).map((c) => {
    for (const r of c.requiredItems || []) use(r.item).craftIn.push(c.id);
    use(c.productItem.item).craftOut.push(c.id);
    return {
      id: c.id,
      station: stationName[c.station] || c.station,
      level: c.level,
      duration: c.duration,
      inputs: (c.requiredItems || []).map((r) => ({ item: r.item, count: r.count, tool: !!r.attributes?.tool })),
      output: { item: c.productItem.item, count: c.productItem.count },
    };
  });

  // Eşyalar (hazır silah setleri hariç)
  const outItems = {};
  const outOffers = []; // tüccar envanteri (nakit satışlar)
  for (const [id, it] of Object.entries(items.data.items || {})) {
    const types = it.types || [];
    if (types.includes('preset')) continue;
    const noFlea = types.includes('noFlea');
    let buy = null;
    for (const b of it.buyFromTrader || []) {
      if (b.priceRUB && (!buy || b.priceRUB < buy.price)) buy = { price: b.priceRUB, trader: traderInfo[b.trader]?.name || b.trader, level: b.minTraderLevel };
      if (traderInfo[b.trader])
        outOffers.push({ item: id, traderKey: traderInfo[b.trader].normalizedName, price: b.price, currency: b.currency, priceRUB: b.priceRUB, level: b.minTraderLevel || 1, task: b.taskUnlock || null, limit: b.buyLimit || null });
    }
    let sell = null;
    for (const s of it.sellToTrader || []) if (s.priceRUB && (!sell || s.priceRUB > sell.price)) sell = { price: s.priceRUB, trader: traderInfo[s.trader]?.name || s.trader };
    const slots = (it.width || 1) * (it.height || 1);
    outItems[id] = {
      name: il[it.name] ?? it.normalizedName,
      short: il[it.shortName] ?? '',
      icon: it.iconLink,
      wiki: it.wikiLink || null,
      link: it.link || (it.normalizedName ? `https://tarkov.dev/item/${it.normalizedName}` : null),
      flea: noFlea ? null : it.avg24hPrice || it.lastLowPrice || null,
      fleaMinLevel: it.minLevelForFlea ?? null,
      basePrice: it.basePrice,
      buy,
      sell,
      slots,
      w: it.width || 1,
      h: it.height || 1,
      grid: it.gridImageLink || null, // oyundaki ızgara görünümü: eşya tanıma (tarama) için
      types: types.filter((x) => ['keys', 'barter', 'meds', 'provisions', 'ammo', 'gun', 'mods', 'wearable', 'container', 'noFlea'].includes(x)),
    };
  }
  for (const id of Object.keys(uses)) if (!outItems[id]) delete uses[id];
  const flea = items.data.fleaMarket || {};
  return {
    items: outItems,
    uses,
    barters: outBarters,
    offers: outOffers,
    crafts: outCrafts,
    flea: { minPlayerLevel: flea.minPlayerLevel ?? 15, offerRate: flea.sellOfferFeeRate ?? 0.05, reqRate: flea.sellRequirementFeeRate ?? 0.05 },
  };
}

module.exports = { buildItemDb };
