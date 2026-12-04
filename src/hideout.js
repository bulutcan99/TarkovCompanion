'use strict';
// Hideout verisi (json.tarkov.dev/<mod>/hideout, crafts, items) -> sade biçim + fiyatlar.
// Fiyatlar: bit pazarı 24 saat ortalaması (yoksa son en düşük), tüccar alış/satış. Bit pazarı ücreti tarkov.dev formülüyle yaklaşık.

const RUB = '5449016a4bdc2d6f028b456f';

// tarkov.dev'in kullandığı bit pazarı ücreti formülü (Intelligence Center / Hideout Management indirimleri hariç)
function fleaFee(basePrice, price, count = 1, offerRate = 0.05, reqRate = 0.05) {
  if (!basePrice || !price) return 0;
  let p0 = Math.log10(basePrice / price);
  let pr = Math.log10(price / basePrice);
  if (price < basePrice) p0 = Math.pow(p0, 1.08);
  else pr = Math.pow(pr, 1.08);
  return Math.round(basePrice * offerRate * Math.pow(4, p0) * count + price * reqRate * Math.pow(4, pr) * count);
}

function buildHideout({ hideout, hideoutL, crafts, items, itemsL, traders, tradersL }) {
  const hl = hideoutL.data || {};
  const il = itemsL.data || {};
  const trl = tradersL.data || {};
  const flea = items.data.fleaMarket || {};
  const traderInfo = {};
  for (const [id, t] of Object.entries(traders.data || {})) traderInfo[id] = { name: trl[t.name] ?? t.normalizedName, normalizedName: t.normalizedName };

  const used = new Set();
  const stations = Object.values(hideout.data || {}).map((s) => ({
    id: s.id,
    name: hl[s.name] ?? s.normalizedName,
    normalizedName: s.normalizedName,
    levels: (s.levels || []).map((l) => {
      for (const r of l.itemRequirements || []) used.add(r.item);
      return {
        level: l.level,
        constructionTime: l.constructionTime,
        items: (l.itemRequirements || []).map((r) => ({ item: r.item, count: r.count, fir: !!r.attributes?.foundInRaid })),
        stations: (l.stationLevelRequirements || []).map((r) => ({ station: r.station, level: r.level })),
        traders: (l.traderRequirements || [])
          .filter((r) => r.requirementType === 'level')
          .map((r) => ({ trader: traderInfo[r.trader]?.normalizedName || r.trader, name: traderInfo[r.trader]?.name || r.trader, level: r.value })),
        skills: (l.skillRequirements || []).map((r) => ({ name: hl[r.skill] ?? r.skill, level: r.level })),
        // Bonuslar: kesirli değerler yüzde (0.15 = %15), bazıları adet (ek yuva, depo), "Unlock…" türleri değersiz
        bonuses: (l.bonuses || []).map((b) => {
          const label = hl[b.name] ?? b.type;
          let val = '';
          if (!/^Unlock/.test(b.type)) {
            if (['AdditionalSlots', 'StashSize', 'MaximumEnergyReserve'].includes(b.type)) val = `+${b.value}`;
            else if (typeof b.value === 'number') val = `${b.value > 0 ? '+' : ''}${Math.round(b.value * 1000) / 10}%`;
          }
          return { type: b.type, text: val ? `${label} ${val}` : label };
        }),
      };
    }),
  }));

  const outCrafts = Object.values(crafts.data || {}).map((c) => {
    for (const r of c.requiredItems || []) used.add(r.item);
    used.add(c.productItem.item);
    return {
      id: c.id,
      station: c.station,
      level: c.level,
      duration: c.duration,
      inputs: (c.requiredItems || []).map((r) => ({ item: r.item, count: r.count, tool: !!r.attributes?.tool })),
      product: { item: c.productItem.item, count: c.productItem.count },
    };
  });

  // sadece kullanılan eşyaların adı, simgesi ve fiyatı (+ Bitcoin farm hesabı için ekran kartı)
  used.add('57347ca924597744596b4e71');
  const all = items.data.items || {};
  const outItems = {};
  for (const id of used) {
    const it = all[id];
    if (!it) continue;
    const noFlea = (it.types || []).includes('noFlea');
    const fleaPrice = noFlea ? null : it.avg24hPrice || it.lastLowPrice || null;
    let buy = null; // en ucuz tüccar alışı
    for (const b of it.buyFromTrader || []) if (b.priceRUB && (!buy || b.priceRUB < buy.price)) buy = { price: b.priceRUB, trader: traderInfo[b.trader]?.name || b.trader, level: b.minTraderLevel };
    let sell = null; // en iyi tüccar satışı
    for (const s of it.sellToTrader || []) if (s.priceRUB && (!sell || s.priceRUB > sell.price)) sell = { price: s.priceRUB, trader: traderInfo[s.trader]?.name || s.trader };
    outItems[id] = {
      name: il[it.name] ?? it.normalizedName,
      short: il[it.shortName] ?? '',
      icon: it.iconLink,
      basePrice: it.basePrice,
      flea: fleaPrice,
      fleaMinLevel: it.minLevelForFlea ?? null,
      buy,
      sell,
    };
  }
  if (outItems[RUB]) outItems[RUB].unit = 1; // rublenin bir rublesi 1 ruble

  return {
    stations,
    crafts: outCrafts,
    items: outItems,
    flea: { minPlayerLevel: flea.minPlayerLevel ?? 15, offerRate: flea.sellOfferFeeRate ?? 0.05, reqRate: flea.sellRequirementFeeRate ?? 0.05 },
  };
}

module.exports = { buildHideout, fleaFee, RUB };
