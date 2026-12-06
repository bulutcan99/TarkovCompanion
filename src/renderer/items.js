'use strict';
/* global buildStationTo, renderAll, tq, state, $, esc, toast, page, IS_MAIN, map, pos, questStatus, STATUS_TR, revealQuest, showPage, fleaFeeUnit, rub, dur, setQuestWithChain */
// Items page (what you need for quests + hideout, how many you've collected, prices, barters)
// and the "Raid plan" panel on the map (active quest objectives on this map, required keys, items you need to bring).

const idb = {
  data: null,
  loading: null,
  error: null,
  tab: localStorage.getItem('itemTab') || 'need',
  filter: localStorage.getItem('itemFilter') || 'all',
  keyFilter: localStorage.getItem('keyFilter') || 'needed',
  selected: null,
};

function loadItemDb(force) {
  if (idb.loading) return idb.loading;
  const gen = modeGen;
  const p = tq
    .getItems({ force })
    .then((d) => {
      if (gen !== modeGen) return; // started for the previous game mode
      idb.data = d;
      idb.error = null;
      idb.stationLevels = new Map();
      setTimeout(checkPriceAlerts, 0);
      if (typeof renderFlea === 'function' && page.current === 'flea') setTimeout(renderFlea, 0);
    })
    .catch((e) => {
      if (gen === modeGen) idb.error = e.message;
    })
    .finally(() => {
      if (idb.loading === p) idb.loading = null;
      if (gen === modeGen && typeof sqPushNeeds === 'function') sqPushNeeds(); // squad mates see this mode's needs
      if (page.current === 'items') renderItems();
      renderPlanner();
      if (state.expanded.size) renderQuests(); // item names in the rewards
    });
  idb.loading = p;
  return p;
}

const itemOf = (id) => idb.data?.items[id];
// Items you chose to follow (stars), with an optional target count: { id: target }
const itemFav = JSON.parse(localStorage.getItem('itemFav') || '{}');
const saveItemFav = () => localStorage.setItem('itemFav', JSON.stringify(itemFav));
// 🔔 on a list row: price alert in one click (only for items the flea market sells)
const bellBtn = (id) => (itemOf(id)?.flea ? `<button class="ibell${priceAlerts[id] ? ' on' : ''}" data-ialert="${id}" title="${esc(priceAlerts[id] ? T('Alarm: ≤ {price}', { price: rub(priceAlerts[id]) }) : T('Fiyat alarmı kur'))}" aria-label="${esc(T('Fiyat alarmı'))}">🔔</button>` : '');
const starBtn = (id) => `<button class="istar${id in itemFav ? ' on' : ''}" data-istar="${id}" title="${esc(id in itemFav ? T('Takipten çıkar') : T('Takip et'))}">${id in itemFav ? '★' : '☆'}</button>`;
const haveOf = (id) => state.progress.items?.[id] || 0;
// How many of the collected ones are found in raid (part of haveOf, never more)
const firOf = (id) => Math.min(state.progress.itemsFir?.[id] || 0, haveOf(id));
// How much of a need your items cover. FiR needs take FiR items only; the other needs use non-FiR items first,
// then any FiR items left over. n: needsOf(id) (or a needScope of it).
function coverage(id, n) {
  let fir = firOf(id);
  let any = haveOf(id) - fir;
  const take = (need, firNeed) => {
    const a = Math.min(fir, firNeed);
    fir -= a;
    const b = Math.min(any, need - firNeed);
    any -= b;
    const c = Math.min(fir, need - firNeed - b);
    fir -= c;
    return a + b + c;
  };
  const quest = take(n.quest || 0, n.questFir || 0);
  const hideout = take(n.hideout || 0, n.hideoutFir || 0);
  return { quest, hideout, total: quest + hideout };
}
// One need of `need` items, `firNeed` of them FiR: how many your items cover
const coverNeed = (id, need, firNeed) => coverage(id, { quest: need, questFir: firNeed }).total;
const gotOf = (id, n) => coverage(id, n).total;
// Items each quest objective asks for (hand over, plant, mark, find): objective id → [{ id, count, fir, alt }]
let objItemsCache = null;
function objItemsOf(objId) {
  if (!idb.data) return [];
  if (objItemsCache?.data !== idb.data) {
    const m = new Map();
    for (const [id, u] of Object.entries(idb.data.uses))
      for (const q of u.quests || []) {
        if (!m.has(q.obj)) m.set(q.obj, []);
        m.get(q.obj).push({ id, count: q.count, fir: q.fir, alt: q.alt });
      }
    objItemsCache = { data: idb.data, m };
  }
  return objItemsCache.m.get(objId) || [];
}
// Small item pictures under a quest objective; ✓ when your count covers it. A click opens the item.
function objItemsHtml(objId) {
  const list = objItemsOf(objId);
  if (!list.length) return '';
  return `<div class="obj-items">${list
    .map((x) => {
      const it = itemOf(x.id);
      const have = x.fir ? firOf(x.id) : haveOf(x.id);
      const ok = have >= x.count;
      const tip = `${it?.name || ''}${x.fir ? ' · FiR' : ''} · ${T('topladığın: {n}', { n: have })}`;
      return `<button class="obj-it${ok ? ' ok' : ''}" data-qitem="${x.id}" title="${esc(tip)}">${itemImg(x.id)}<span>${ok ? '✓' : x.count > 1 ? `×${x.count}` : ''}${x.fir ? '<i class="fir">FiR</i>' : ''}</span></button>`;
    })
    .join('')}${list[0].alt ? `<span class="muted small">${T('(biri yeter)')}</span>` : ''}</div>`;
}
// Every item a quest's unfinished objectives ask for, except `skip` (the item already being shown)
function questItemsHtml(t, skip) {
  const seen = new Set([skip]);
  const chips = [];
  for (const o of t.objectives || []) {
    if (state.progress.objectives[o.id]) continue;
    for (const x of objItemsOf(o.id)) {
      if (seen.has(x.id)) continue;
      seen.add(x.id);
      chips.push(`<span class="ichip" title="${esc(itemOf(x.id)?.name || '')}${x.fir ? ' · FiR' : ''}">${itemImg(x.id)}<b>${x.count}</b></span>`);
    }
  }
  return chips.length ? `<div class="rc q-also"><span class="muted small">${T('Bu görev ayrıca:')}</span>${chips.join('')}</div>` : '';
}
// The FiR counter under the collected one: shown when some of the need has to be found in raid
const firStepper = (id, firNeed) =>
  firNeed
    ? `<div class="have-fir" title="${esc(T('Raid’de bulunmuş (FiR) olanlar. Görev teslimleri çoğunlukla FiR ister.'))}"><button data-firdec="${id}" aria-label="${esc(T('FiR bir azalt'))}">−</button><span><i class="fir">FiR</i> <b>${firOf(id)}</b>/${firNeed}</span><button data-firinc="${id}" aria-label="${esc(T('FiR bir artır'))}">+</button></div>`
    : '';
const fleaOpen = () => !(state.progress.level && idb.data && state.progress.level < idb.data.flea.minPlayerLevel);
function bestBuy(id) {
  const it = itemOf(id);
  if (!it) return null;
  const opts = [];
  if (fleaOpen() && it.flea) opts.push({ price: it.flea, how: T('bit pazarı') });
  if (it.buy) opts.push({ price: it.buy.price, how: `${it.buy.trader} LL${it.buy.level}` });
  return opts.sort((a, b) => a.price - b.price)[0] || null;
}
function bestSell(id) {
  const it = itemOf(id);
  if (!it) return null;
  let best = null;
  if (fleaOpen() && it.flea) best = { price: it.flea - fleaFeeUnit(it.basePrice, it.flea, idb.data.flea), how: T('bit pazarı (ücret düşülmüş)') };
  if (it.sell && (!best || it.sell.price > best.price)) best = { price: it.sell.price, how: it.sell.trader };
  return best;
}
const itemImg = (id, cls = '') => {
  const it = itemOf(id);
  return it?.icon ? `<img class="${cls}" src="${esc(it.icon)}" alt="" loading="lazy"/>` : `<span class="noimg ${cls}"></span>`;
};

// ---------- needs calculation ----------
// Quest: unchecked objectives in unfinished quests. Hideout: all levels after your current one.
function questNeedOpen(u) {
  const st = state.progress.quests[u.task]?.status;
  if (st === 'completed' || st === 'failed') return false;
  if (state.progress.objectives[u.obj]) return false;
  return state.taskById.has(u.task);
}
function needsOf(id) {
  const u = idb.data?.uses[id];
  const out = { quest: 0, questFir: 0, kappa: 0, kappaFir: 0, kappaAlt: false, otherAlt: false, hideout: 0, hideoutFir: 0, nextHideout: 0, questRefs: [], hideoutRefs: [], alt: false };
  if (!u) return out;
  const hl = state.progress.hideout || {};
  for (const q of u.quests) {
    if (!questNeedOpen(q)) continue;
    out.questRefs.push(q);
    const kappa = !!state.taskById.get(q.task)?.kappaRequired;
    if (q.alt) {
      out.alt = true;
      out[kappa ? 'kappaAlt' : 'otherAlt'] = true;
      continue; // "one of several items" — don't inflate the total
    }
    out.quest += q.count;
    if (q.fir) out.questFir += q.count;
    if (kappa) {
      out.kappa += q.count;
      if (q.fir) out.kappaFir += q.count;
    }
  }
  for (const h of u.hideout) {
    const cur = hl[h.station] ?? 0;
    if (h.level <= cur) continue;
    out.hideoutRefs.push(h);
    out.hideout += h.count;
    if (h.fir) out.hideoutFir += h.count;
    if (h.level === cur + 1) out.nextHideout += h.count;
  }
  out.total = out.quest + out.hideout;
  out.fir = out.questFir + out.hideoutFir;
  return out;
}

// The need counted for one category of the "Items I need" filter: Kappa quests, other quests or hideout
function needScope(n, f) {
  if (f === 'kappa') return { ...n, quest: n.kappa, questFir: n.kappaFir, alt: n.kappaAlt, hideout: 0, hideoutFir: 0, total: n.kappa, fir: n.kappaFir };
  if (f === 'quest') return { ...n, quest: n.quest - n.kappa, questFir: n.questFir - n.kappaFir, alt: n.otherAlt, hideout: 0, hideoutFir: 0, total: n.quest - n.kappa, fir: n.questFir - n.kappaFir };
  if (f === 'hideout') return { ...n, quest: 0, questFir: 0, alt: false, total: n.hideout, fir: n.hideoutFir };
  return n;
}
const needView = (id) => needScope(needsOf(id), idb.filter);
function needList(filter = idb.filter) {
  const rows = [];
  for (const id of Object.keys(idb.data.uses)) {
    if (CURRENCY.has(id)) continue; // money isn't an item to collect (overview.js)
    const n = needScope(needsOf(id), filter);
    if (!n.total && !(n.alt && n.questRefs.length)) continue;
    if (filter === 'fir' && !n.fir) continue;
    rows.push({ id, n });
  }
  return rows;
}

// ---------- list ----------
function matches(id, q) {
  if (!q) return true;
  const it = itemOf(id);
  return lc(`${it.name} ${it.short}`).includes(q);
}

function renderItems() {
  for (const b of document.querySelectorAll('#itemTabs button')) b.classList.toggle('active', b.dataset.itab === idb.tab);
  $('itemNeedFilter').hidden = idb.tab !== 'need';
  for (const b of document.querySelectorAll('#itemNeedFilter [data-nf]')) {
    b.classList.toggle('active', b.dataset.nf === idb.filter);
    if (idb.data && idb.tab === 'need') b.innerHTML = `${esc(b.dataset.label || (b.dataset.label = b.textContent))}<span class="n">${needList(b.dataset.nf).filter((r) => gotOf(r.id, r.n) < r.n.total).length}</span>`;
  }
  if (!idb.data) {
    $('itemsList').innerHTML = idb.error
      ? `<p class="bad pad">${T('Eşya verisi alınamadı: {err}', { err: esc(idb.error) })} <button data-retry="items">${T('Tekrar dene')}</button></p>`
      : '<div class="skeleton-list">' + '<div class="sk"></div>'.repeat(10) + '</div>';
    $('itemsStatus').textContent = idb.error ? '' : T('Eşyalar ve fiyatlar yükleniyor… (ilk seferde biraz sürebilir)');
    $('itemDetail').innerHTML = '';
    if (!idb.error) loadItemDb(false);
    return;
  }
  const q = lc($('itemSearch').value.trim());
  let html = '';
  if (idb.tab === 'need') {
    const rows = needList().filter((r) => matches(r.id, q));
    rows.sort((a, b) => {
      const ra = gotOf(a.id, a.n) < a.n.total ? 0 : 1;
      const rb = gotOf(b.id, b.n) < b.n.total ? 0 : 1;
      return ra - rb || b.n.fir - a.n.fir || b.n.total - a.n.total;
    });
    const missing = rows.filter((r) => gotOf(r.id, r.n) < r.n.total);
    const cost = missing.reduce((s, r) => s + (bestBuy(r.id)?.price || 0) * (r.n.total - gotOf(r.id, r.n)), 0);
    $('itemsStatus').textContent = T('{n} eşya türü gerekiyor · {m} türde eksik var · eksik adetleri almak ~{cost}', { n: rows.length, m: missing.length, cost: rub(cost) });
    html = rows.map((r) => needRow(r.id, r.n)).join('') || `<p class="muted pad">${T('Bu süzgeçte gereken eşya yok. Görev ve hideout seviyelerini girdiysen tebrikler!')}</p>`;
  } else if (idb.tab === 'keys') {
    const all = keyRows();
    const needed = all.filter((r) => r.open.length);
    const missing = needed.filter((r) => !r.owned);
    const spare = all.filter((r) => !r.open.length && r.owned);
    const missingCost = missing.reduce((sum, r) => sum + (bestBuy(r.id)?.price || 0), 0);
    const f = idb.keyFilter;
    const rows = all
      .filter((r) => (f === 'missing' ? r.open.length && !r.owned : f === 'owned' ? r.owned && r.open.length : f === 'active' ? r.active : f === 'spare' ? !r.open.length && r.owned : r.open.length))
      .filter((r) => matches(r.id, q));
    rows.sort((a, b) => b.active - a.active || a.owned - b.owned || itemOf(a.id).name.localeCompare(itemOf(b.id).name, LOCALE));
    $('itemsStatus').textContent = T('{n} anahtar bitmemiş görevlerinde gerekiyor · {a} tanesi aktif görevlerde', { n: needed.length, a: needed.filter((r) => r.active).length });
    const chip = (k, label, n) => `<button data-kf="${k}" class="${f === k ? 'active' : ''}">${label} <span class="n">${n}</span></button>`;
    html = `<div class="key-sum">
        <div><span class="label">${T('Gereken')}</span><b>${needed.length}</b></div>
        <div><span class="label">${T('Elimde')}</span><b class="ok">${needed.length - missing.length}</b></div>
        <div><span class="label">${T('Eksik')}</span><b class="${missing.length ? 'bad' : ''}">${missing.length}</b></div>
        <div><span class="label">${T('Eksiklerin fiyatı')}</span><b>${rub(missingCost)}</b></div>
        <div><span class="label">${T('Artık gerekmeyen')}</span><b>${spare.length}</b></div>
      </div>
      <div class="chips key-chips">${chip('needed', T('Gereken'), needed.length)}${chip('missing', T('Eksik'), missing.length)}${chip('owned', T('Elimde'), needed.length - missing.length)}${chip('active', T('Aktif görevde'), all.filter((r) => r.active).length)}${chip('spare', T('Artık gerekmeyen'), spare.length)}</div>` +
      (keyGroupsHtml(rows) ||
        `<p class="muted pad">${f === 'spare' ? T('Elinde artık gerekmeyen anahtar yok.') : f === 'missing' ? T('Eksik anahtarın yok.') : T('Bitmemiş görevlerin için anahtar gerekmiyor.')}</p>`);
  } else if (idb.tab === 'have') {
    // Everything you marked as collected; what's beyond your remaining needs is spare and can be sold
    const rows = Object.keys(state.progress.items || {})
      .filter((id) => haveOf(id) > 0 && itemOf(id) && matches(id, q))
      .map((id) => ({ id, spare: spareOf(id) }));
    const value = (r) => (bestSell(r.id)?.price || 0) * r.spare;
    rows.sort((a, b) => value(b) - value(a) || itemOf(a.id).name.localeCompare(itemOf(b.id).name, LOCALE));
    const spareRows = rows.filter((r) => r.spare > 0);
    $('itemsStatus').textContent = T('{n} eşya elinde · {m} tanesinin fazlası var · fazlaların satış değeri ~{v}', { n: rows.length, m: spareRows.length, v: rub(spareRows.reduce((sum, r) => sum + value(r), 0)) });
    html = rows.map((r) => haveRow(r.id)).join('') || `<p class="muted pad">${T('Henüz topladığın eşya yok. Bana gerekenler sekmesindeki + ile say.')}</p>`;
  } else if (idb.tab === 'fav') {
    const ids = Object.keys(itemFav).filter((id) => itemOf(id) && matches(id, q));
    $('itemsStatus').textContent = T('{n} eşya takipte', { n: ids.length });
    html = ids.map((id) => favRow(id)).join('') || `<p class="muted pad">${T('Takip ettiğin eşya yok. Bir eşyanın ayrıntısındaki ☆ ile ekle: takas, üretim ya da sadece toplamak istediğin şeyler için.')}</p>`;
  } else {
    const ids = Object.keys(idb.data.items).filter((id) => matches(id, q));
    ids.sort((a, b) => itemOf(a).name.localeCompare(itemOf(b).name, LOCALE));
    $('itemsStatus').textContent = q ? T('{n} sonuç', { n: ids.length }) : T('{n} eşya · aramak için yaz', { n: ids.length });
    html = ids.slice(0, 300).map((id) => plainRow(id)).join('') + (ids.length > 300 ? `<p class="muted pad">${T('İlk 300 sonuç gösteriliyor; aramayı daralt.')}</p>` : '');
  }
  $('itemsList').innerHTML = html;
  if (!idb.selected || !itemOf(idb.selected)) idb.selected = $('itemsList').querySelector('[data-item]')?.dataset.item || null;
  markSelected();
  renderItemDetail();
}

function priceTag(id) {
  const b = bestBuy(id);
  return b ? `<span class="price" title="${T('En ucuz: {how}', { how: esc(b.how) })}">${rub(b.price)}</span>` : `<span class="price muted">${T('fiyat yok')}</span>`;
}

// Collected beyond what unfinished quests and hideout levels still need
function spareOf(id) {
  return Math.max(0, haveOf(id) - gotOf(id, needsOf(id)));
}
function haveRow(id) {
  const it = itemOf(id);
  const n = needsOf(id);
  const spare = spareOf(id);
  const s = bestSell(id);
  const tags = [];
  if (n.total) tags.push(`<span class="tag q">${T('{got}/{n} gerekene sayılıyor', { got: gotOf(id, n), n: n.total })}</span>`);
  else tags.push(`<span class="tag">${T('Artık gerekmiyor')}</span>`);
  if (firOf(id)) tags.push(`<span class="tag"><i class="fir">FiR</i> ${firOf(id)}</span>`);
  if (spare) tags.push(`<span class="tag h">${T('{n} fazla', { n: spare })}</span>`);
  return `<div class="irow" data-item="${id}">
    ${itemImg(id, 'ic')}
    <div class="nm"><b>${starBtn(id)}${esc(it.name)}${bellBtn(id)}</b><div class="tags">${tags.join('')}</div></div>
    <div class="have" title="${T('Topladığın')}">
      <button data-dec="${id}" title="${T('Bir azalt')}">−</button>
      <span><i class="hv-l">${T('Elde')}</i> <b>${haveOf(id)}</b></span>
      <button data-inc="${id}" title="${T('Bir artır')}">+</button>
      ${firStepper(id, n.fir)}
    </div>
    ${spare && s ? `<span class="price" title="${esc(T('Fazlaların satışı: {how}', { how: s.how }))}">${rub(s.price * spare)}</span>` : '<span class="price muted">—</span>'}
  </div>`;
}

function needRow(id, n) {
  const it = itemOf(id);
  const have = haveOf(id);
  const got = coverage(id, n).total;
  const done = got >= n.total && n.total > 0;
  const pct = n.total ? Math.min(100, Math.round((got / n.total) * 100)) : 0;
  const tags = [];
  if (n.quest) tags.push(`<span class="tag q">${T('Görev')} ${n.quest}${n.questFir ? ` <i class="fir">FiR ${n.questFir}</i>` : ''}</span>`);
  else if (n.alt && n.questRefs.length) tags.push(`<span class="tag q" title="${T('Birkaç eşyadan biri yeterli')}">${T('Görev (seçenekli)')}</span>`);
  if (n.hideout) tags.push(`<span class="tag h">Hideout ${n.hideout}${n.hideoutFir ? ` <i class="fir">FiR ${n.hideoutFir}</i>` : ''}</span>`);
  return `<div class="irow ${done ? 'done' : ''}" data-item="${id}">
    ${itemImg(id, 'ic')}
    <div class="nm"><b>${starBtn(id)}${esc(it.name)}${bellBtn(id)}</b><div class="tags">${tags.join('')}</div></div>
    <div class="have" title="${T('Elde: bulduğun her kopya (FiR olsun olmasın) / gereken. FiR: raid’de bulunmuş olanlar.')}">
      ${n.fir && n.fir >= n.total ? '' : `<button data-dec="${id}" title="${T('Bir azalt')}">−</button>
      <span><i class="hv-l">${T('Elde')}</i> <b>${have}</b>/${n.total || '?'}</span>
      <button data-inc="${id}" title="${T('Bir artır')}">+</button>`}
      ${firStepper(id, n.fir)}
      <div class="bar"><i style="width:${pct}%"></i></div>
    </div>
    ${priceTag(id)}
  </div>`;
}

// Every key a quest asks for: still needed (unfinished quests), whether you have it, and which quests are done
function keyRows() {
  const rows = [];
  for (const [id, u] of Object.entries(idb.data.uses)) {
    const uses = (u.keyFor || []).filter((k) => state.taskById.has(k.task));
    if (!uses.length || !itemOf(id)) continue;
    const open = uses.filter((k) => {
      const st = state.progress.quests[k.task]?.status;
      return st !== 'completed' && st !== 'failed';
    });
    const active = open.some((k) => state.progress.quests[k.task]?.status === 'started');
    rows.push({ id, open, active, owned: haveOf(id) > 0, done: uses.length - open.length });
  }
  return rows;
}

// Keys grouped by the map they open a door on (a key for several maps shows under each)
function keyGroupsHtml(rows) {
  if (!rows.length) return '';
  const groups = new Map();
  for (const r of rows) {
    const maps = [...new Set((r.open.length ? r.open : []).map((k) => k.map).filter(Boolean))];
    for (const m of maps.length ? maps : ['']) {
      if (!groups.has(m)) groups.set(m, []);
      groups.get(m).push(r);
    }
  }
  const name = (m) => (m ? state.apiMaps.find((x) => x.normalizedName === m)?.name || m : T('Haritasız'));
  return [...groups]
    .sort((a, b) => (!a[0]) - (!b[0]) || b[1].length - a[1].length)
    .map(([m, list]) => {
      const owned = list.filter((r) => r.owned).length;
      return `<div class="key-group"><b>${esc(name(m))}</b><span class="muted small">${T('{n} anahtar', { n: list.length })} · ${T('{n} tanesi elinde', { n: owned })}</span></div>` + list.map((r) => keyRow(r.id, r.open, r.active, r.owned, r.done)).join('');
    })
    .join('');
}

function keyRow(id, open, active, owned, done) {
  const it = itemOf(id);
  const names = [...new Set(open.map((k) => state.taskById.get(k.task)?.name).filter(Boolean))];
  const maps = [...new Set(open.map((k) => state.apiMaps.find((m) => m.normalizedName === k.map)?.name).filter(Boolean))];
  const uses = new Set(open.map((k) => k.task)).size;
  return `<div class="irow" data-item="${id}">
    ${itemImg(id, 'ic')}
    <div class="nm"><b>${esc(it.name)}</b><div class="tags">${active ? `<span class="tag a">${T('aktif görevde')}</span>` : ''}${maps.map((m) => `<span class="tag">${esc(m)}</span>`).join('')}
      <span class="muted small">${uses ? (uses === 1 ? T('1 görev') : T('{n} görev', { n: uses })) + ' · ' : done ? T('görevleri bitti') : ''}${esc(names.slice(0, 2).join(', '))}${names.length > 2 ? ` +${names.length - 2}` : ''}</span></div></div>
    <button class="own${owned ? ' on' : ''}" data-own="${id}" title="${esc(T('Bu anahtar elimde mi?'))}">${owned ? '✓ ' + T('Elimde') : T('Elimde değil')}</button>
    ${priceTag(id)}
  </div>`;
}

// Price alerts for watched items: flea price (tarkov.dev average) at or below your number → notification once per price drop
const priceAlerts = JSON.parse(localStorage.getItem('priceAlerts') || '{}');
function setItemAlert(id, v) {
  if (v > 0) {
    priceAlerts[id] = v;
    if (!(id in itemFav)) (itemFav[id] = 0), saveItemFav(); // alerts live in the Watch tab
  } else delete priceAlerts[id];
  localStorage.setItem('priceAlerts', JSON.stringify(priceAlerts));
  const fired = JSON.parse(localStorage.getItem('priceAlertsFired') || '{}');
  delete fired[id]; // a new limit may fire again
  localStorage.setItem('priceAlertsFired', JSON.stringify(fired));
  checkPriceAlerts();
}
async function askItemAlert(id) {
  const it = itemOf(id);
  const cur = priceAlerts[id] || Math.round((it.flea * 0.9) / 1000) * 1000 || '';
  const choice = await modal(
    T('Fiyat alarmı'),
    `<p>${T('{name} bit pazarında şu an ~{price}. Fiyat yazdığın değere ya da altına inince bir kez bildirim gelir.', { name: esc(it.name), price: rub(it.flea) })}</p>
     <div class="field"><label>${T('Fiyat sınırı (₽)')}</label><input type="number" id="alertInput" data-enter min="1" step="1000" value="${cur}"/></div>`,
    [...(priceAlerts[id] ? [{ id: 'off', label: T('Alarmı kaldır'), danger: true }] : []), { id: 'cancel', label: T('Vazgeç') }, { id: 'ok', label: T('Kaydet'), primary: true }]
  );
  if (choice === 'off') setItemAlert(id, 0);
  else if (choice === 'ok') setItemAlert(id, parseInt(document.getElementById('alertInput')?.value, 10) || 0);
  else return;
  toast(priceAlerts[id] ? T('Fiyat alarmı: {name} ≤ {price}', { name: it.name, price: rub(priceAlerts[id]) }) : T('Fiyat alarmı kaldırıldı'), { type: 'ok' });
  renderItems();
}
// "Price alert" button in the item details: sets, changes or shows the alert in one click
function alertBtn(id) {
  const it = itemOf(id);
  if (!it?.flea) return `<div class="id-acts"><button data-iinfo="${id}">ℹ ${T('Eşya bilgisi')}</button><span class="muted small">${T('Bit pazarında satılmıyor; fiyat alarmı kurulamaz.')}</span></div>`;
  const cur = priceAlerts[id];
  return `<div class="id-acts"><button data-iinfo="${id}">ℹ ${T('Eşya bilgisi')}</button><button class="${cur ? 'on' : ''}" data-ialert="${id}" title="${esc(T('Bit pazarı fiyatı bu değere ya da altına inince bir kez bildirim gelir'))}">🔔 ${cur ? T('Alarm: ≤ {price}', { price: rub(cur) }) : T('Fiyat alarmı kur')}</button></div>`;
}
// ---------- item info: the in-game description, weight, size and stats (ammo, armor, meds…) ----------
// [label, format]; shown in this order, zero modifiers are skipped
const INFO_PROPS = {
  damage: ['Hasar'], penetrationPower: ['Delme gücü'], armorDamage: ['Zırh hasarı', 'pct100'], fragmentationChance: ['Parçalanma şansı', 'pct'],
  initialSpeed: ['Mermi hızı', 'ms'], projectileCount: ['Saçma sayısı', 'gt1'], caliber: ['Kalibre', 'cal'], tracer: ['İz bırakan', 'bool'],
  lightBleedModifier: ['Hafif kanama', 'mod'], heavyBleedModifier: ['Ağır kanama', 'mod'], accuracyModifier: ['İsabet', 'mod'], recoilModifier: ['Geri tepme', 'mod'],
  class: ['Zırh sınıfı'], durability: ['Dayanıklılık'], armorType: ['Zırh türü'], bluntThroughput: ['Künt hasar geçişi', 'pct'],
  capacity: ['Kapasite'], speedPenalty: ['Hareket hızı', 'mod'], turnPenalty: ['Dönüş hızı', 'mod'], ergoPenalty: ['Ergonomi', 'mod'],
  hitpoints: ['Toplam can'], maxHealPerUse: ['Bir kullanımda en çok'], uses: ['Kullanım sayısı'], useTime: ['Kullanma süresi', 's'], cures: ['İyileştirir', 'cures'],
  painkillerDuration: ['Ağrı kesici', 's'], energy: ['Enerji', 'signed'], hydration: ['Su', 'signed'], energyImpact: ['Enerji', 'signed'], hydrationImpact: ['Su', 'signed'], units: ['Birim'],
  fireRate: ['Atış hızı', 'rpm'], fireModes: ['Atış modları', 'list'], ergonomics: ['Ergonomi'], recoilVertical: ['Dikey geri tepme'], recoilHorizontal: ['Yatay geri tepme'], effectiveDistance: ['Etkili menzil', 'm'],
  loadModifier: ['Doldurma hızı', 'mod'], ammoCheckModifier: ['Mermi kontrolü', 'mod'], malfunctionChance: ['Tutukluk şansı', 'pct'],
  fuse: ['Fitil', 's'], minExplosionDistance: ['Patlama alanı (en az)', 'm'], maxExplosionDistance: ['Patlama alanı (en çok)', 'm'], fragments: ['Parça sayısı'],
};
const CURES = { LightBleeding: 'Hafif kanama', HeavyBleeding: 'Ağır kanama', Fracture: 'Kırık', Pain: 'Ağrı', Contusion: 'Sarsıntı', Tremor: 'Titreme', TunnelVision: 'Tünel görüş', Intoxication: 'Zehirlenme', RadExposure: 'Radyasyon', DestroyedPart: 'Yok olmuş uzuv' };
function infoValue(v, f) {
  const n = typeof v === 'number' ? v : NaN;
  const pct = (x) => fmtNum(Math.round(x * 1000) / 10) + '%';
  switch (f) {
    case 'pct': return n ? pct(n) : null;
    case 'pct100': return n ? fmtNum(n) + '%' : null;
    case 'mod': return n ? (n > 0 ? '+' : '') + pct(n) : null;
    case 'signed': return n ? (n > 0 ? '+' : '') + fmtNum(n) : null;
    case 'ms': return n ? fmtNum(n) + ' m/s' : null;
    case 'm': return n ? fmtNum(n) + ' m' : null;
    case 's': return n ? fmtNum(n) + ' ' + T('sn') : null;
    case 'rpm': return n ? fmtNum(n) + ' ' + T('/dk') : null;
    case 'gt1': return n > 1 ? fmtNum(n) : null;
    case 'bool': return v ? T('evet') : null;
    case 'cal': return String(v).replace(/^Caliber/, '');
    case 'cures': return Array.isArray(v) ? v.map((c) => T(CURES[c] || c.replace(/([a-z])([A-Z])/g, '$1 $2'))).join(', ') : null;
    case 'list': return Array.isArray(v) ? v.join(', ') : null;
    default: return v === '' || v == null ? null : typeof v === 'number' ? fmtNum(v) : String(v);
  }
}
async function showItemInfo(id) {
  const it = itemOf(id);
  if (!it) return;
  let info;
  try {
    info = await tq.itemInfo(id);
  } catch (e) {
    return toast(T('Eşya bilgisi alınamadı: {err}', { err: e.message || e }), { type: 'err' });
  }
  const p = info.props || {};
  const facts = [
    info.weight != null ? [T('Ağırlık'), fmtNum(info.weight, { maximumFractionDigits: 3 }) + ' kg'] : null,
    info.w ? [T('Boyut'), `${info.w}×${info.h}`] : null,
    ...Object.entries(INFO_PROPS).map(([k, [label, f]]) => (k in p ? [T(label), infoValue(p[k], f)] : null)),
  ].filter((x) => x && x[1] != null);
  await modal(
    it.name,
    `<div class="iinfo"><div class="iinfo-img">${info.image ? `<img src="${esc(info.image)}" alt=""/>` : itemImg(id)}</div><div>
      ${info.desc ? `<p class="iinfo-desc">${esc(info.desc)}</p>` : ''}
      <div class="iinfo-facts">${facts.map(([l, v]) => `<div><span class="muted">${esc(l)}</span><b>${esc(v)}</b></div>`).join('')}</div>
    </div></div>`,
    [{ id: 'ok', label: T('Kapat'), primary: true }]
  );
}
function itemMenu(id, x, y) {
  document.getElementById('itemMenu')?.remove();
  const it = itemOf(id);
  if (!it) return;
  const m = document.createElement('div');
  m.id = 'itemMenu';
  m.className = 'mode-menu';
  const fav = id in itemFav;
  m.innerHTML = `<div class="label">${esc(it.short || it.name)}</div>
    <button data-m="fav">${fav ? '★ ' + T('Takipten çıkar') : '☆ ' + T('Takip et')}</button>
    ${it.flea ? `<button data-m="alert">🔔 ${priceAlerts[id] ? T('Fiyat alarmını değiştir ({price})', { price: rub(priceAlerts[id]) }) : T('Fiyat alarmı kur…')}</button>` : `<p class="muted small">${T('Bit pazarında satılmıyor; fiyat alarmı kurulamaz.')}</p>`}
    <button data-m="info">ℹ ${T('Eşya bilgisi')}</button>`;
  document.body.append(m);
  m.style.left = Math.min(x, innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - m.offsetHeight - 8) + 'px';
  const close = () => (m.remove(), document.removeEventListener('click', close), document.removeEventListener('contextmenu', close));
  setTimeout(() => (document.addEventListener('click', close), document.addEventListener('contextmenu', close)));
  m.onclick = (ev) => {
    const b = ev.target.closest('[data-m]');
    if (!b) return ev.stopPropagation();
    close();
    if (b.dataset.m === 'fav') {
      if (fav) delete itemFav[id];
      else itemFav[id] = 0;
      saveItemFav();
      renderItems();
    } else if (b.dataset.m === 'alert') askItemAlert(id);
    else showItemInfo(id);
  };
}
function checkPriceAlerts() {
  if (!IS_MAIN || !idb.data || !fleaOpen()) return;
  const fired = JSON.parse(localStorage.getItem('priceAlertsFired') || '{}');
  for (const [id, max] of Object.entries(priceAlerts)) {
    const it = itemOf(id);
    if (!it?.flea) continue;
    if (it.flea > max) {
      delete fired[id]; // back above: can fire again next time
      continue;
    }
    if (fired[id]) continue;
    fired[id] = it.flea;
    const msg = T('{name}: bit pazarında {price} (hedefin {max})', { name: it.name, price: rub(it.flea), max: rub(max) });
    toast(msg, 8000);
    tq.notify(T('Fiyat alarmı'), msg).catch(() => {});
  }
  localStorage.setItem('priceAlertsFired', JSON.stringify(fired));
}

function favRow(id) {
  const it = itemOf(id);
  const n = needsOf(id);
  const target = itemFav[id] || n.total || 1;
  const have = haveOf(id);
  const pct = Math.min(100, Math.round((have / target) * 100));
  return `<div class="irow ${have >= target ? 'done' : ''}" data-item="${id}">${itemImg(id, 'ic')}
    <div class="nm"><b>${esc(it.name)}</b><div class="tags">${n.total ? `<span class="tag q">${T('gerekli {n}', { n: n.total })}</span>` : ''}<span class="muted small">${T('hedef')} <input class="fav-target" type="number" min="1" max="9999" value="${target}" data-ftarget="${id}"/></span><span class="muted small" title="${T('Bit pazarı fiyatı bunun altına inince bildirim (tarkov.dev ortalaması, fiyatlar yenilenince kontrol edilir)')}">${T('fiyat ≤')} <input class="fav-target price" type="number" min="0" step="1000" value="${priceAlerts[id] || ''}" placeholder="₽" data-falert="${id}"/></span></div></div>
    <div class="have"><button data-dec="${id}">−</button><span><b>${have}</b>/${target}</span><button data-inc="${id}">+</button><div class="bar"><i style="width:${pct}%"></i></div></div>
    ${priceTag(id)}</div>`;
}

function plainRow(id) {
  const it = itemOf(id);
  const n = needsOf(id);
  return `<div class="irow" data-item="${id}">${itemImg(id, 'ic')}
    <div class="nm"><b>${starBtn(id)}${esc(it.name)}${bellBtn(id)}</b><div class="tags">${n.total ? `<span class="tag q">${T('gerekli {n}', { n: n.total })}</span>` : ''}<span class="muted small">${esc(it.short)}</span>${priceAlerts[id] ? `<span class="tag a" title="${esc(T('Fiyat alarmı'))}">≤ ${rub(priceAlerts[id])}</span>` : ''}</div></div>
    ${priceTag(id)}</div>`;
}

function markSelected() {
  for (const el of document.querySelectorAll('#itemsList .irow')) el.classList.toggle('sel', el.dataset.item === idb.selected);
}

// ---------- details ----------
function itemDetailHtml(id, { compact = false } = {}) {
  const it = itemOf(id);
  if (!it) return `<p class="muted">${T('Eşya bulunamadı.')}</p>`;
  const n = needsOf(id);
  const u = idb.data.uses[id] || {};
  const b = bestBuy(id);
  const s = bestSell(id);
  const fee = fleaOpen() && it.flea ? fleaFeeUnit(it.basePrice, it.flea, idb.data.flea) : null;
  const perSlot = s && it.slots ? Math.round(s.price / it.slots) : null;

  const actFor = new Set(); // one Complete button (and one item strip) per quest, on its first row
  const quests = (u.quests || []).map((q) => {
    const t = state.taskById.get(q.task);
    if (!t) return '';
    const first = !actFor.has(t.id);
    actFor.add(t.id);
    const st = questStatus(t);
    const doneObj = !!state.progress.objectives[q.obj];
    return `<li class="s-${st}" data-quest="${q.task}"><b>${esc(t.name)}</b> <span class="muted">${esc(t.trader?.name || '')}</span>
      <div class="sub">${q.kind === 'give' ? T('Teslim') : q.kind === 'plant' ? T('Yerleştir') : q.kind === 'mark' ? T('İşaretle') : T('Bul')} ${q.alt ? T('(seçeneklerden biri)') + ' ' : ''}× ${q.count}${q.fir ? ' <i class="fir">FiR</i>' : ''} · <span class="st">${STATUS_TR[st]}${doneObj ? ' · ' + T('hedef işaretli') : ''}</span></div>
      ${compact || !first ? '' : questItemsHtml(t, id)}${compact || !first || st === 'completed' ? '' : `<button class="dl-act" data-qdone="${q.task}">${T('Görevi tamamla')}</button>`}</li>`;
  }).join('');
  const hl = state.progress.hideout || {};
  const hideout = (u.hideout || [])
    .slice()
    .sort((a, b2) => a.name.localeCompare(b2.name, LOCALE) || a.level - b2.level)
    .map((h) => {
      const built = (hl[h.station] ?? 0) >= h.level;
      return `<li class="${built ? 's-completed' : 's-available'}"><b>${esc(h.name)}</b> ${T('seviye {n}', { n: h.level })} <span class="muted">× ${h.count}</span>${h.fir ? ' <i class="fir">FiR</i>' : ''}${built ? ` <span class="ok">✓ ${T('yapıldı')}</span>` : compact ? '' : `<button class="dl-act" data-hbuilt="${h.station}" data-level="${h.level}">${T('Yapıldı olarak işaretle')}</button>`}</li>`;
    })
    .join('');
  const barterById = idb.barterById || (idb.barterById = new Map(idb.data.barters.map((x) => [x.id, x])));
  const craftById = idb.craftById || (idb.craftById = new Map(idb.data.crafts.map((x) => [x.id, x])));
  const recipe = (inputs, output, label) =>
    `<li><span class="rc">${inputs.map((r) => `<span class="ichip" title="${esc(itemOf(r.item)?.name || '')}">${itemImg(r.item)}<b>${r.count}</b></span>`).join('')} → <span class="ichip">${itemImg(output.item)}<b>${output.count}</b> ${esc(itemOf(output.item)?.short || '')}</span></span> <span class="muted">${esc(label)}</span></li>`;
  const bIn = (u.barterIn || []).map((x) => barterById.get(x)).filter(Boolean);
  const bOut = (u.barterOut || []).map((x) => barterById.get(x)).filter(Boolean);
  const cIn = (u.craftIn || []).map((x) => craftById.get(x)).filter(Boolean);
  const cOut = (u.craftOut || []).map((x) => craftById.get(x)).filter(Boolean);
  const section = (title, body, count) => (body ? `<h4>${title}${count ? ` <span class="muted">${count}</span>` : ''}</h4><ul class="dl">${body}</ul>` : '');

  return `<div class="id-head">
      ${itemImg(id, 'big')}
      <div><h3>${esc(it.name)} ${compact ? '' : starBtn(id)}</h3><div class="muted">${esc(it.short)}${it.slots ? ` · ${it.slots === 1 ? T('1 hücre') : T('{n} hücre', { n: it.slots })}` : ''}</div>
      <div class="id-links">${it.wiki ? `<button class="link" data-wiki="${esc(it.wiki)}" title="${T('Wiki sayfasını tarayıcıda aç')}">Wiki ↗</button>` : ''}${it.link ? `<button class="link" data-wiki="${esc(it.link)}" title="${T('tarkov.dev sayfasını tarayıcıda aç')}">tarkov.dev ↗</button>` : ''}</div>
      ${compact ? '' : alertBtn(id)}</div>
    </div>
    ${typeof sqNeedLine === 'function' ? sqNeedLine(id) : ''}
    ${n.total || n.questRefs.length ? `<div class="need-box"><div>${T('<b>{n}</b> gerekli', { n: n.total })}${n.fir ? ` · <i class="fir">FiR ${n.fir}</i>` : ''}${n.nextHideout ? ` · ${T('sonraki hideout seviyelerinde {n}', { n: n.nextHideout })}` : ''}</div>
      <div class="have big"><button data-dec="${id}">−</button><span>${T('<b>{n}</b> topladım', { n: haveOf(id) })}</span><button data-inc="${id}">+</button>${firStepper(id, n.fir)}</div></div>` : `<div class="need-box muted">${T('Bitmemiş görevlerin ve hideout için gerekmiyor.')}</div>`}
    <div class="prices">
      <div><span class="muted">${T('Bit pazarı')}</span><b>${it.flea ? rub(it.flea) : it.types.includes('noFlea') ? T('satılamaz') : '—'}</b>${fee ? `<small>${T('ücret ~{fee}', { fee: rub(fee) })}</small>` : ''}</div>
      <div><span class="muted">${T('Tüccardan al')}</span><b>${it.buy ? rub(it.buy.price) : '—'}</b>${it.buy ? `<small>${esc(it.buy.trader)} LL${it.buy.level}</small>` : ''}</div>
      <div><span class="muted">${T('En iyi satış')}</span><b>${s ? rub(s.price) : '—'}</b>${s ? `<small>${esc(s.how)}</small>` : ''}</div>
      <div><span class="muted">${T('Hücre başı')}</span><b>${perSlot ? rub(perSlot) : '—'}</b><small>${T('satış / hücre')}</small></div>
    </div>
    ${!fleaOpen() ? `<p class="muted small">${T('Seviyen bit pazarı seviyesinin ({n}) altında: alış ve satışta sadece tüccarlar sayılıyor.', { n: idb.data.flea.minPlayerLevel })}</p>` : ''}
    ${unlockHtml(id)}
    ${section(T('Görevler'), quests, (u.quests || []).length)}
    ${section('Hideout', hideout, (u.hideout || []).length)}
    ${compact ? '' : section(T('Takasla al'), bOut.slice(0, 8).map((x) => recipe(x.inputs, x.output, `${x.trader} LL${x.level}`)).join(''), bOut.length)}
    ${compact ? '' : section(T('Takasta kullanılır'), bIn.slice(0, 8).map((x) => recipe(x.inputs, x.output, `${x.trader} LL${x.level}`)).join(''), bIn.length)}
    ${compact ? '' : section(T('Üretilir'), cOut.slice(0, 6).map((x) => recipe(x.inputs.filter((r) => !r.tool), x.output, `${x.station} ${x.level} · ${dur(x.duration)}`)).join(''), cOut.length)}
    ${compact ? '' : section(T('Üretimde kullanılır'), cIn.slice(0, 6).map((x) => recipe(x.inputs.filter((r) => !r.tool), x.output, `${x.station} ${x.level}`)).join(''), cIn.length)}`;
}

// Trader offers and barters for this item that a quest unlocks
function unlockHtml(id) {
  const rows = [
    ...(idb.data.offers || []).filter((o) => o.item === id && o.task).map((o) => ({ task: o.task, trader: o.traderKey, level: o.level, kind: T('Satın alma') })),
    ...(idb.data.barters || []).filter((b) => b.output.item === id && b.task).map((b) => ({ task: b.task, trader: b.trader, level: b.level, kind: T('Takas') })),
  ];
  if (!rows.length) return '';
  const trName = (k) => (typeof page !== 'undefined' && page.traders?.list.find((t) => t.normalizedName === k)?.name) || k;
  return `<h4>${T('Görevle açılır')}</h4><ul class="dl">${rows
    .map((r) => {
      const t = state.taskById.get(r.task);
      const st = t ? questStatus(t) : 'locked';
      return `<li class="s-${st}" ${t ? `data-quest="${r.task}"` : ''}><b>${esc(t?.name || r.task)}</b> <span class="muted">${esc(t?.trader?.name || '')}</span><div class="sub">${r.kind} · ${esc(trName(r.trader))} LL${r.level} · <span class="st">${STATUS_TR[st]}</span></div></li>`;
    })
    .join('')}</ul>`;
}

function renderItemDetail() {
  $('itemDetail').innerHTML = idb.selected ? itemDetailHtml(idb.selected) : `<p class="muted pad">${T('Soldan bir eşya seç.')}</p>`;
}

// fir: change the found-in-raid count by the same amount (a FiR item is also a collected one)
async function changeHave(id, delta, fir = false) {
  if (fir) delta = Math.max(0, Math.min(9999, firOf(id) + delta)) - firOf(id); // FiR stays within 0-9999
  const next = Math.max(0, Math.min(9999, haveOf(id) + delta));
  const stored = state.progress.itemsFir?.[id] || 0;
  // FiR never above the total: lowering the total lowers it too
  const nextFir = fir ? Math.min(next, firOf(id) + delta) : Math.min(stored, next);
  // update locally first: a second click before the save returns builds on this value
  state.progress.items = { ...(state.progress.items || {}), [id]: next };
  state.progress.itemsFir = { ...(state.progress.itemsFir || {}), [id]: nextFir };
  const p = await tq.setMeta({ itemHave: { item: id, count: next }, ...(nextFir !== stored ? { itemFir: { item: id, count: nextFir } } : {}) });
  if (haveOf(id) === next && (state.progress.itemsFir?.[id] || 0) === nextFir) state.progress = p; // a newer click already moved on: keep its value
  if (page.current === 'items') {
    // refresh only the row and details without re-sorting the list (so the row doesn't jump away while clicking)
    const row = $('itemsList').querySelector(`.irow[data-item="${id}"]`);
    if (row && idb.tab === 'need') row.outerHTML = needRow(id, needView(id));
    if (row && idb.tab === 'fav') row.outerHTML = favRow(id);
    if (row && idb.tab === 'have') row.outerHTML = haveRow(id);
    if (idb.tab === 'keys') return renderItems();
    markSelected();
    renderItemDetail();
  }
}

function openItem(id) {
  idb.selected = id;
  if (idb.tab === 'need' && !needsOf(id).total) idb.tab = 'all';
  if (idb.tab === 'all') $('itemSearch').value = itemOf(id)?.name || '';
  showPage('items');
}

// ---------- per-quest index: items and keys it needs, trader offers it unlocks ----------
function questIndex() {
  if (idb.qIndex?.data === idb.data) return idb.qIndex.map;
  const map = new Map();
  const get = (id) => map.get(id) || (map.set(id, { items: [], keys: new Set(), offers: [], barters: [] }), map.get(id));
  for (const [item, u] of Object.entries(idb.data.uses)) {
    for (const q of u.quests || []) get(q.task).items.push({ item, ...q });
    for (const k of u.keyFor || []) get(k.task).keys.add(item);
  }
  for (const o of idb.data.offers || []) if (o.task) get(o.task).offers.push(o);
  for (const b of idb.data.barters || []) if (b.task) get(b.task).barters.push(b);
  idb.qIndex = { data: idb.data, map };
  return map;
}

// Shown inside an opened quest: what to bring (items with your counts, keys) and what finishing it unlocks at traders
function questExtrasHtml(t) {
  if (!idb.data) return '';
  const x = questIndex().get(t.id);
  if (!x) return '';
  const chip = (id, extra) => `<span class="ichip qx" data-qitem="${id}" title="${esc(itemOf(id)?.name || '')}">${itemImg(id)}${extra}</span>`;
  const items = x.items.filter((q) => q.kind !== 'mark' || q.count);
  const gear = [
    ...items.map((q) => {
      const have = haveOf(q.item);
      const ok = state.progress.objectives[q.obj] || have >= q.count;
      return chip(q.item, `<b class="${ok ? 'ok' : ''}">${Math.min(have, q.count)}/${q.count}</b>${q.fir ? ' <i class="fir">FiR</i>' : ''}${q.alt ? ` <span class="muted">${T('veya')}</span>` : ''}`);
    }),
    ...[...x.keys].map((id) => chip(id, `<b class="${haveOf(id) > 0 ? 'ok' : ''}">${haveOf(id) > 0 ? '✓' : T('anahtar')}</b>`)),
  ];
  const unlocks = [
    ...x.offers.map((o) => chip(o.item, `<span class="muted">${esc(itemOf(o.item)?.short || '')} · LL${o.level}</span>`)),
    ...x.barters.map((b) => chip(b.output.item, `<span class="muted">${esc(itemOf(b.output.item)?.short || '')} · ${T('takas')} LL${b.level}</span>`)),
  ];
  return (
    (gear.length ? `<div class="qx-sec"><div class="label">${T('Gerekli eşyalar')}</div><div class="qx-row">${gear.join('')}</div></div>` : '') +
    (unlocks.length ? `<div class="qx-sec"><div class="label">${T('Açtığı tüccar teklifleri')}</div><div class="qx-row">${unlocks.join('')}</div></div>` : '')
  );
}

// ---------- raid plan (map page) ----------
// Quest kit: what your active quests on this map need you to bring (keys, items to plant or mark).
// "One of several keys" objectives are left out: any of them works, so none is "missing".
function questKitFor(m) {
  const out = new Map();
  if (!idb.data || !m) return [];
  const started = (task) => state.progress.quests[task]?.status === 'started';
  for (const [id, u] of Object.entries(idb.data.uses)) {
    const k = (u.keyFor || []).find((x) => x.map === m && started(x.task) && !x.alt);
    if (k) out.set(id, { id, need: 1, kind: 'key', task: k.task });
    for (const q of u.quests || []) {
      if ((q.kind !== 'plant' && q.kind !== 'mark') || !started(q.task) || state.progress.objectives[q.obj] || q.alt) continue;
      const o = state.taskById.get(q.task)?.objectives?.find((x) => x.id === q.obj);
      if (!o || !((o.maps || []).some((x) => x.normalizedName === m) || (o.places || []).some((p) => p.map === m))) continue;
      const prev = out.get(id);
      out.set(id, { id, need: (prev?.kind === 'item' ? prev.need : 0) + (q.count || 1), kind: 'item', task: q.task });
    }
  }
  return [...out.values()];
}

function renderPlanner() {
  if (!IS_MAIN || !$('planner')) return;
  const m = state.currentMap;
  if (!m || !state.tasks.length) {
    $('planner').hidden = true;
    return;
  }
  const active = state.tasks.filter((t) => state.progress.quests[t.id]?.status === 'started');
  const objs = [];
  for (const t of active) {
    for (const o of t.objectives || []) {
      if (state.progress.objectives[o.id]) continue;
      const here = (o.maps || []).some((x) => x.normalizedName === m) || (o.places || []).some((p) => p.map === m) || (!o.maps?.length && t.map?.normalizedName === m);
      if (here) objs.push({ t, o });
    }
  }
  const keys = [];
  const bring = [];
  if (idb.data) {
    for (const [id, u] of Object.entries(idb.data.uses)) {
      const k = (u.keyFor || []).find((x) => x.map === m && state.progress.quests[x.task]?.status === 'started');
      if (k) keys.push({ id, task: k.task, alt: k.alt });
      for (const q of u.quests || []) {
        if ((q.kind !== 'plant' && q.kind !== 'mark') || state.progress.quests[q.task]?.status !== 'started' || state.progress.objectives[q.obj]) continue;
        const t = state.taskById.get(q.task);
        const o = t?.objectives?.find((x) => x.id === q.obj);
        if (o && ((o.maps || []).some((x) => x.normalizedName === m) || (o.places || []).some((p) => p.map === m))) bring.push({ id, q, t });
      }
    }
  }
  $('planner').hidden = false;
  $('plannerCount').textContent = `· ${T('{n} hedef', { n: objs.length })}${keys.length ? ` · ${T('{n} anahtar', { n: keys.length })}` : ''}${bring.length ? ` · ${T('{n} eşya', { n: bring.length })}` : ''}${typeof sqOthers === 'function' && sqOthers().length ? ' · ' + T('ekip') : ''}`;
  const mapName = state.apiMaps.find((x) => x.normalizedName === m)?.name || m;
  let html = '';
  if (!active.length) html = `<p class="muted small">${T('Aktif görevin yok. Sol panelde <b>Alınabilir</b> sekmesinden görev seç ya da kurulumu tamamla.')}</p>`;
  else if (!objs.length) html = `<p class="muted small">${T('{map} haritasında aktif görev hedefin yok.', { map: esc(mapName) })}</p>`;
  else
    html =
      `<h4>${T('Bu haritadaki hedefler')}</h4>` +
      objs
        .slice(0, 14)
        .map(({ t, o }) => `<div class="pl-obj" data-goto="${o.id}" data-quest="${t.id}">${esc(o.description)}<small>${esc(t.name)}${o.places?.some((p) => p.map === m) ? ' · ' + T('haritada göster') : ''}</small></div>`)
        .join('') +
      (objs.length > 14 ? `<p class="muted small">${T('+{n} hedef daha', { n: objs.length - 14 })}</p>` : '');
  const team = typeof sqTeamPlanHtml === 'function' ? sqTeamPlanHtml(m) : '';
  html += team;
  if (keys.length)
    html +=
      `<h4>${T('Yanına al: anahtarlar')}</h4>` +
      keys.map((k) => `<div class="pl-item" data-item="${k.id}">${itemImg(k.id)}<div class="t">${esc(itemOf(k.id).name)}${k.alt ? ` <span class="muted">${T('(biri yeter)')}</span>` : ''}<small>${esc(state.taskById.get(k.task)?.name || '')}</small></div>${haveOf(k.id) ? `<span class="ok" title="${T('Topladım olarak işaretli')}">✓</span>` : ''}</div>`).join('');
  if (bring.length)
    html +=
      `<h4>${T('Yanına al: yerleştirilecek / işaretleyici')}</h4>` +
      bring.map((b) => `<div class="pl-item" data-item="${b.id}">${itemImg(b.id)}<div class="t">${esc(itemOf(b.id).name)} × ${b.q.count}<small>${esc(b.t.name)}</small></div></div>`).join('');
  if (!idb.data && !idb.error) {
    html += `<p class="muted small">${T('Anahtar ve eşya listesi yükleniyor…')}</p>`;
    loadItemDb(false);
  }
  $('plannerBody').innerHTML = html;
}

function gotoObjective(objId, reveal = true) {
  for (const t of state.tasks) {
    const o = (t.objectives || []).find((x) => x.id === objId);
    if (!o) continue;
    const pl = (o.places || []).filter((p) => p.map === state.currentMap);
    if (pl.length && map) {
      const pts = pl.map((p) => pos(p.position));
      if (pts.length === 1) map.setView(pts[0], Math.max(map.getZoom(), 3.5));
      else map.fitBounds(L.latLngBounds(pts).pad(0.4), { maxZoom: 4 });
    }
    if (reveal) revealQuest(t.id);
    return;
  }
}

function wireItems() {
  if (!IS_MAIN) return;
  if (!['all', 'kappa', 'quest', 'hideout', 'fir'].includes(idb.filter)) idb.filter = 'all';
  $('itemTabs').onclick = (e) => {
    const b = e.target.closest('button[data-itab]');
    if (!b) return;
    idb.tab = b.dataset.itab;
    idb.selected = null; // the detail follows the new list
    localStorage.setItem('itemTab', idb.tab);
    renderItems();
  };
  $('itemNeedFilter').onclick = (e) => {
    const b = e.target.closest('[data-nf]');
    if (!b) return;
    idb.filter = b.dataset.nf;
    idb.selected = null; // the detail follows the new list
    localStorage.setItem('itemFilter', idb.filter);
    renderItems();
  };
  let t = null;
  $('itemSearch').oninput = () => {
    clearTimeout(t);
    t = setTimeout(renderItems, 120);
  };
  const onClick = async (e) => {
    const kf = e.target.closest('[data-kf]');
    if (kf) {
      idb.keyFilter = kf.dataset.kf;
      idb.selected = null; // the detail follows the new list
      localStorage.setItem('keyFilter', idb.keyFilter);
      return renderItems();
    }
    const inf = e.target.closest('[data-iinfo]');
    if (inf) return showItemInfo(inf.dataset.iinfo);
    const al = e.target.closest('[data-ialert]');
    if (al) return askItemAlert(al.dataset.ialert);
    const star = e.target.closest('[data-istar]');
    if (star) {
      const id = star.dataset.istar;
      if (id in itemFav) delete itemFav[id];
      else itemFav[id] = 0;
      saveItemFav();
      return renderItems();
    }
    if (e.target.dataset.ftarget || e.target.dataset.falert) return;
    const own = e.target.closest('[data-own]');
    if (own) return changeHave(own.dataset.own, haveOf(own.dataset.own) > 0 ? -haveOf(own.dataset.own) : 1);
    const inc = e.target.closest('[data-inc]');
    const dec = e.target.closest('[data-dec]');
    if (inc) return changeHave(inc.dataset.inc, e.shiftKey ? 10 : 1);
    if (dec) return changeHave(dec.dataset.dec, e.shiftKey ? -10 : -1);
    const finc = e.target.closest('[data-firinc]');
    const fdec = e.target.closest('[data-firdec]');
    if (finc) return changeHave(finc.dataset.firinc, e.shiftKey ? 10 : 1, true);
    if (fdec) return changeHave(fdec.dataset.firdec, e.shiftKey ? -10 : -1, true);
    const w = e.target.closest('[data-wiki]');
    if (w) return tq.openExternal(w.dataset.wiki);
    // Complete a quest (with the quests before it, after asking) or mark a hideout level built, right from the item
    const qd = e.target.closest('[data-qdone]');
    if (qd) {
      await setQuestWithChain(qd.dataset.qdone, 'completed');
      return renderItemDetail();
    }
    const hb = e.target.closest('[data-hbuilt]');
    if (hb) {
      const n = await buildStationTo(hb.dataset.hbuilt, +hb.dataset.level);
      if (n) toast(n > 1 ? T('{n} istasyon seviyesi yapıldı olarak işaretlendi (gerekenlerle birlikte)', { n }) : T('Yapıldı olarak işaretlendi'), { type: 'ok' });
      renderAll();
      return renderItemDetail();
    }
    const q = e.target.closest('[data-quest]');
    if (q && e.currentTarget.id === 'itemDetail') return revealQuest(q.dataset.quest);
    const row = e.target.closest('[data-item]');
    if (row && e.currentTarget.id === 'itemsList') {
      idb.selected = row.dataset.item;
      markSelected();
      renderItemDetail();
    }
  };
  $('itemsList').onclick = onClick;
  $('itemsList').onchange = (e) => {
    const aid = e.target.dataset.falert;
    if (aid) {
      return setItemAlert(aid, parseInt(e.target.value, 10) || 0);
    }
    const id = e.target.dataset.ftarget;
    if (!id) return;
    itemFav[id] = Math.max(1, Math.min(9999, parseInt(e.target.value, 10) || 1));
    saveItemFav();
    renderItems();
  };
  $('itemDetail').onclick = onClick;
  // Right-click an item: watch it, or get a notification when its flea price drops
  $('itemsList').oncontextmenu = (e) => {
    const row = e.target.closest('[data-item]');
    if (!row) return;
    e.preventDefault();
    itemMenu(row.dataset.item, e.clientX, e.clientY);
  };
  $('plannerBody').onclick = (e) => {
    const g = e.target.closest('[data-goto]');
    if (g) return gotoObjective(g.dataset.goto, !g.dataset.sq);
    const it = e.target.closest('[data-item]');
    if (it) openItem(it.dataset.item);
  };
  // prepare prices in the background (also needed for the planner's keys)
  setTimeout(() => loadItemDb(false), 1500);
}
wireItems();

// The raid plan on the map remembers whether you folded it
if (IS_MAIN && $('planner')) {
  $('planner').open = localStorage.getItem('plannerOpen') !== '0';
  $('planner').addEventListener('toggle', () => localStorage.setItem('plannerOpen', $('planner').open ? '1' : '0'));
}
