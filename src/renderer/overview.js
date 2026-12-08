'use strict';
/* global tq, state, $, esc, page, IS_MAIN, questStatus, suggestions, questMaps, revealQuest, showPage, setMap, setQuestWithChain, buildGraph, graph,
   idb, needsOf, needList, haveOf, firOf, coverNeed, firStepper, coverage, changeHave, itemOf, itemImg, openItem, loadItemDb, hs, loadHideout, loadTraders, runWizard */
// Overview page (home): what to do next, how far you are (quests, Kappa, Lightkeeper, items, hideout),
// trader loyalty and how many quests you finished each week. Everything comes from your own progress file.

const ov = {
  loadingItems: false,
  loadingHideout: false,
  goal: localStorage.getItem('ovGoal') || 'kappa',
  // "Items to collect": filter (all | kappa | quest | hideout | next | fir), hide finished ones, search text
  items: { f: localStorage.getItem('ovItemF') || 'all', hideDone: localStorage.getItem('ovItemHide') !== '0', q: '', cat: localStorage.getItem('ovItemCat') || '' },
};

const pctOf = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const pctStr = (p) => (LANG === 'tr' ? `%${p}` : `${p}%`);

// Active quests' unfinished objectives per map: "where should my next raid be?"
function mapWork() {
  const byMap = new Map();
  for (const t of state.tasks) {
    if (state.progress.quests[t.id]?.status !== 'started') continue;
    for (const o of t.objectives || []) {
      if (o.optional || state.progress.objectives[o.id]) continue;
      const maps = (o.maps || []).map((m) => m.normalizedName);
      if (!maps.length && t.map?.normalizedName) maps.push(t.map.normalizedName);
      // maps that share a name (Ground Zero and its level 21+ version) count as one
      const seen = new Set();
      for (const m of maps) {
        const key = ovMapKey(m);
        if (seen.has(key)) continue;
        seen.add(key);
        const e = byMap.get(key) || { map: m, objectives: 0, quests: new Set() };
        e.objectives++;
        e.quests.add(t.id);
        byMap.set(key, e);
      }
    }
  }
  return [...byMap.values()].sort((a, b) => b.quests.size - a.quests.size || b.objectives - a.objectives);
}
const ovMapName = (n) => state.apiMaps?.find((m) => m.normalizedName === n)?.name || n;
// Ground Zero and Ground Zero 21+ are one map for planning: same layout, only the level gate differs
const ovMapKey = (n) => ovMapName(n).replace(/\s*21\+$/, '');

function questCounts(filter) {
  let total = 0, done = 0, active = 0;
  for (const t of state.tasks) {
    if (filter && !filter(t)) continue;
    total++;
    const s = state.progress.quests[t.id]?.status;
    if (s === 'completed') done++;
    else if (s === 'started') active++;
  }
  return { total, done, active };
}

const CURRENCY = new Set(['5449016a4bdc2d6f028b456f', '5696686a4bdc2da3298b456a', '569668774bdc2da2298b4568']); // money isn't an item to collect

// Items you still need for unfinished quests / hideout levels, and how many of them you've collected
function itemCounts() {
  if (!idb.data) return null;
  // pieces (need/have) and item types (types/typesDone)
  const q = { need: 0, have: 0, types: 0, typesDone: 0 }, h = { need: 0, have: 0, types: 0, typesDone: 0 };
  for (const id of Object.keys(idb.data.uses)) {
    if (CURRENCY.has(id)) continue;
    const n = needsOf(id);
    if (!n.total) continue;
    const c = coverage(id, n); // FiR needs count only FiR items
    q.need += n.quest;
    q.have += c.quest;
    h.need += n.hideout;
    h.have += c.hideout;
    if (n.quest) (q.types++, c.quest >= n.quest && q.typesDone++);
    if (n.hideout) (h.types++, c.hideout >= n.hideout && h.typesDone++);
  }
  return { q, h };
}

function hideoutCounts() {
  if (!hs.data) return null;
  let cur = 0, max = 0;
  const mine = state.progress.hideout || {};
  for (const s of hs.data.stations) {
    const top = s.levels.length ? Math.max(...s.levels.map((l) => l.level)) : 0;
    max += top;
    cur += Math.min(top, mine[s.id] ?? 0);
  }
  return { cur, max };
}

// Completed quests per week (last 8 weeks), from the time each quest was marked completed
function weeklyDone(weeks = 8) {
  const WEEK = 7 * 864e5;
  const now = Date.now();
  const buckets = new Array(weeks).fill(0);
  for (const rec of Object.values(state.progress.quests || {})) {
    if (rec?.status !== 'completed' || !rec.time || rec.source === 'bulk') continue;
    const at = Date.parse(rec.time);
    if (!at) continue;
    const ago = Math.floor((now - at) / WEEK);
    if (ago >= 0 && ago < weeks) buckets[weeks - 1 - ago]++;
  }
  return buckets;
}

// ---------- goals: Kappa and Lightkeeper ----------
// A goal = its final quest plus every quest that leads to it (and quests tarkov.dev flags for it).
// Kappa ends at Fence's "Collector"; Lightkeeper at "Keeper's Word".
function ancestorsOf(id, out = new Set()) {
  for (const r of state.taskById.get(id)?.taskRequirements || []) {
    const p = r.task?.id;
    if (state.taskById.has(p) && !out.has(p)) {
      out.add(p);
      ancestorsOf(p, out);
    }
  }
  return out;
}
const GOAL_END = { kappa: 'collector', lightkeeper: 'keepers-word' };
function goalQuests(goal) {
  if (ov.goalCache?.tasks === state.tasks && ov.goalCache[goal]) return ov.goalCache[goal];
  if (ov.goalCache?.tasks !== state.tasks) ov.goalCache = { tasks: state.tasks };
  const end = state.tasks.find((t) => t.normalizedName === GOAL_END[goal]);
  const set = new Set();
  if (end) {
    set.add(end.id);
    ancestorsOf(end.id, set);
  }
  for (const t of state.tasks) if (goal === 'kappa' ? t.kappaRequired : t.lightkeeperRequired) set.add(t.id);
  return (ov.goalCache[goal] = { end, ids: set });
}
// Items handed over in Collector: { id, count, fir }
function kappaItems() {
  const end = goalQuests('kappa').end;
  if (!end || !idb.data) return null;
  const out = [];
  for (const [id, u] of Object.entries(idb.data.uses)) for (const q of u.quests) if (q.task === end.id && !q.alt) out.push({ id, count: q.count, fir: q.fir, obj: q.obj });
  return out;
}

// Collector wants found-in-raid items
const kappaOk = (i) => !!state.progress.objectives[i.obj] || (i.fir ? firOf(i.id) : haveOf(i.id)) >= i.count;

// ---------- items to collect, counted right here with −/+ ----------
// One tile per item: icon, name, collected / needed with −/+ (Shift: 10), and a FiR counter when some must be found in raid.
// The icon opens the item on the Items page.
function ovItemTile(id, need, firNeed, o = {}) {
  const it = itemOf(id);
  const have = haveOf(id);
  const got = coverNeed(id, need, firNeed);
  const ok = o.ok ?? (need > 0 && got >= need);
  const p = need ? Math.min(100, Math.round((got / need) * 100)) : 0;
  const name = it?.name || id;
  return `<div class="ov-it${ok ? ' ok' : ''}" data-ovit="${id}" data-need="${need}" data-firneed="${firNeed}"${o.kappa ? ' data-kappa="1"' : ''}>
    <button class="ov-it-img" data-ovitem="${id}" title="${esc(name)}">${itemImg(id)}</button>
    <div class="ov-it-nm" title="${esc(name)}">${esc(it?.short || name)}</div>
    ${firNeed >= need ? '' : `<div class="ov-it-have">
      <button data-ovdec="${id}" title="${esc(T('Bir azalt (Shift: 10)'))}" aria-label="${esc(T('Bir azalt'))}">−</button>
      <span>${ok && got < need ? '✓' : `<b>${have}</b>/${need}`}</span>
      <button data-ovinc="${id}" title="${esc(T('Bir artır (Shift: 10)'))}" aria-label="${esc(T('Bir artır'))}">+</button>
    </div>`}
    ${firStepper(id, firNeed)}
    <div class="pbar ${ok ? 'ok' : ''}"><i style="width:${ok ? 100 : p}%"></i></div>
  </div>`;
}

const OV_ITEM_F = [
  ['all', 'Hepsi'],
  ['kappa', 'Kappa görevleri'],
  ['quest', 'Diğer görevler'],
  ['hideout', 'Hideout'],
  ['next', 'Sıradaki hideout'],
  ['fir', 'Sadece FiR'],
];
// Rows for the current filter: { id, need, firNeed }
function ovItemRows() {
  const f = ov.items.f;
  const out = [];
  for (const { id, n } of needList(f === 'next' ? 'hideout' : f)) {
    const need = f === 'next' ? n.nextHideout : f === 'fir' ? n.fir : n.total;
    if (!need) continue;
    const firNeed = f === 'next' ? Math.min(n.hideoutFir, need) : f === 'fir' ? need : Math.min(n.fir, need);
    out.push({ id, need, firNeed });
  }
  return out;
}
// Item type, from the in-game handbook (Electronics, Valuables, Household materials…).
// Keys and ammo are grouped one level up (Mechanical keys, not one group per map).
const OV_CAT_UP = new Set(['mechanical-keys', 'electronic-keys', 'rounds']);
function ovCatOf(id) {
  const cats = idb.data?.cats || {};
  let c = itemOf(id)?.cat;
  if (c && OV_CAT_UP.has(cats[cats[c]?.parent]?.nn)) c = cats[c].parent;
  return c && cats[c] ? c : '_other';
}
const ovCatName = (c) => (c === '_other' ? T('Diğer') : idb.data?.cats?.[c]?.name || c);
// Rows of the current filter and item type
function ovRowsInCat() {
  const rows = ovItemRows();
  return ov.items.cat ? rows.filter((r) => ovCatOf(r.id) === ov.items.cat) : rows;
}
const ovCountText = (rows) => T('{done} / {total} eşya tamam', { done: rows.filter((r) => coverNeed(r.id, r.need, r.firNeed) >= r.need).length, total: rows.length });
function ovItemsListHtml() {
  const q = ov.items.q.trim().toLocaleLowerCase();
  const all = ovItemRows();
  // types in this filter, the ones with the most items first
  const byCat = new Map();
  for (const r of all) {
    const c = ovCatOf(r.id);
    byCat.set(c, (byCat.get(c) || 0) + 1);
  }
  const catList = [...byCat].sort((a, b) => b[1] - a[1] || ovCatName(a[0]).localeCompare(ovCatName(b[0])));
  if (ov.items.cat && !byCat.has(ov.items.cat)) ov.items.cat = '';
  let rows = ov.items.cat ? all.filter((r) => ovCatOf(r.id) === ov.items.cat) : all;
  const total = rows.length;
  const got = (r) => coverNeed(r.id, r.need, r.firNeed);
  if (q) rows = rows.filter((r) => `${itemOf(r.id)?.name || ''} ${itemOf(r.id)?.short || ''}`.toLocaleLowerCase().includes(q));
  if (ov.items.hideDone) rows = rows.filter((r) => got(r) < r.need);
  // the most still missing first, then by name
  const left = (r) => r.need - got(r);
  rows.sort((a, b) => left(b) - left(a) || (itemOf(a.id)?.name || '').localeCompare(itemOf(b.id)?.name || ''));
  const tiles = (list) => `<div class="ov-items">${list.map((r) => ovItemTile(r.id, r.need, r.firNeed)).join('')}</div>`;
  let body;
  if (!rows.length) body = `<p class="muted">${total && !q ? T('Bu listedeki her şeyi topladın.') : T('Eşleşen eşya yok.')}</p>`;
  else if (ov.items.cat) body = `<div class="ov-items-scroll">${tiles(rows)}</div>`;
  else {
    // all types: one heading per type, in the same order as the type menu
    const groups = new Map(catList.map(([c]) => [c, []]));
    for (const r of rows) groups.get(ovCatOf(r.id))?.push(r);
    body = `<div class="ov-items-scroll">${[...groups]
      .filter(([, list]) => list.length)
      .map(([c, list]) => `<div class="ov-cat"><button class="ov-cat-h" data-ovcat="${esc(c)}" title="${esc(T('Sadece bu türü göster'))}">${esc(ovCatName(c))} <span class="muted">${list.length}</span></button>${tiles(list)}</div>`)
      .join('')}</div>`;
  }
  const sel = `<select id="ovItemCat" aria-label="${esc(T('Eşya türü'))}"><option value="">${T('Bütün türler')} (${all.length})</option>${catList
    .map(([c, n]) => `<option value="${esc(c)}"${c === ov.items.cat ? ' selected' : ''}>${esc(ovCatName(c))} (${n})</option>`)
    .join('')}</select>`;
  return `<div class="ov-items-sub">${sel}<span class="muted small ov-items-count">${ovCountText(ov.items.cat ? all.filter((r) => ovCatOf(r.id) === ov.items.cat) : all)}</span></div>${body}`;
}
function ovItemsHtml() {
  if (!idb.data)
    return `<div class="ov-sec ov-box"><div class="label">${T('Toplanacak eşyalar')}</div>${idb.error ? `<p class="bad">${T('Eşya verisi alınamadı: {err}', { err: esc(idb.error) })}</p>` : `<p class="muted">${T('Yükleniyor…')}</p>`}</div>`;
  const f = ov.items.f;
  return `<div class="ov-sec ov-box" id="ovItems">
    <div class="ov-goal-head"><div class="label">${T('Toplanacak eşyalar')}</div>
      <div class="tabs seg">${OV_ITEM_F.map(([k, l]) => `<button data-ovif="${k}" class="${f === k ? 'active' : ''}">${T(l)}</button>`).join('')}</div></div>
    <div class="ov-items-bar">
      <input id="ovItemSearch" type="search" placeholder="${esc(T('Eşya ara…'))}" value="${esc(ov.items.q)}" autocomplete="off"/>
      <label class="check"><input type="checkbox" id="ovItemHide" ${ov.items.hideDone ? 'checked' : ''}/> ${T('Bitenleri gizle')}</label>
      <span class="muted small">${T('Shift ile tıklayınca 10 artar ya da azalır.')}</span>
    </div>
    <div id="ovItemList">${ovItemsListHtml()}</div>
  </div>`;
}

function goalHtml() {
  const g = ov.goal;
  const { end, ids } = goalQuests(g);
  const quests = [...ids].map((id) => state.taskById.get(id)).filter(Boolean);
  const done = quests.filter((t) => state.progress.quests[t.id]?.status === 'completed').length;
  const left = quests.filter((t) => state.progress.quests[t.id]?.status !== 'completed');
  const maxLvl = Math.max(0, ...left.map((t) => t.minPlayerLevel || 0));
  const items = g === 'kappa' ? kappaItems() : null;
  const itemsDone = items ? items.filter(kappaOk).length : 0;
  // remaining quests by trader
  const byTrader = new Map();
  for (const t of left) {
    const k = t.trader?.name || '?';
    if (!byTrader.has(k)) byTrader.set(k, []);
    byTrader.get(k).push(t);
  }
  const groups = [...byTrader]
    .map(([name, list]) => `<div class="ov-gq"><div class="ov-gq-h">${esc(name)} <span class="muted">${list.length}</span></div>${list
      .sort((a, b) => (a.minPlayerLevel || 0) - (b.minPlayerLevel || 0))
      .map((t) => {
        const st = questStatus(t);
        const pill = st === 'started' ? `<span class="pill acc">${T('Aktif')}</span>` : st === 'available' ? `<span class="pill ok">${T('Alınabilir')}</span>` : `<span class="pill">${T('Kilitli')}</span>`;
        return `<button class="ov-link" data-ovreveal="${t.id}"><span>${esc(t.name)}</span>${pill}</button>`;
      })
      .join('')}</div>`)
    .join('');
  const itemGrid = items
    ? `<div class="ov-kitems"><span class="label">${T('Collector eşyaları')}</span> <b id="ovKDone">${itemsDone}/${items.length}</b>
        <span class="muted small">${T('raidde bulunmuş olmalı')}</span>
        <button data-ovkitems="1">${T('Toplanacak eşyalarda göster')}</button></div>`
    : g === 'kappa'
      ? `<p class="muted small">${T('Yükleniyor…')}</p>`
      : '';
  return `<div class="ov-sec ov-box">
    <div class="ov-goal-head"><div class="label">${T('Hedefler')}</div>
      <div class="tabs seg"><button data-ovgoal="kappa" class="${g === 'kappa' ? 'active' : ''}">Kappa</button><button data-ovgoal="lightkeeper" class="${g === 'lightkeeper' ? 'active' : ''}">Lightkeeper</button></div></div>
    ${!end ? `<p class="muted">${T('Bu hedefin son görevi verilerde bulunamadı.')}</p>` : `
    <div class="ov-facts">
      <div><span class="label">${T('Görevler')}</span><b>${done} / ${quests.length}</b></div>
      <div><span class="label">${T('Son görev')}</span><b>${esc(end.name)}</b></div>
      <div><span class="label">${T('Gereken en yüksek seviye')}</span><b>${maxLvl ? T('Sv {n}', { n: maxLvl }) : '—'}</b></div>
    </div>
    ${left.length ? `<div class="ov-goal-quests">${groups}</div>` : `<p class="ok">${T('Bu hedefin bütün görevleri bitti.')}</p>`}
    ${itemGrid}`}
  </div>`;
}

function progressCard(label, a, b, cls, sub, unit) {
  const p = pctOf(a, b);
  return `<div class="ov-stat">
    <div class="label">${label}</div>
    <div class="ov-num"><b>${pctStr(p)}</b><span>${fmtNum(a)} / ${fmtNum(b)}${unit ? ' ' + esc(unit) : ''}</span></div>
    <div class="pbar ${cls}"><i style="width:${p}%"></i></div>
    ${sub ? `<div class="ov-sub muted">${sub}</div>` : ''}
  </div>`;
}
const loadingCard = (label, err) =>
  `<div class="ov-stat"><div class="label">${label}</div><div class="ov-num">${err ? `<span class="bad small" title="${esc(err)}">${T('Veri alınamadı')}</span>` : `<span class="muted">${T('Yükleniyor…')}</span>`}</div><div class="pbar"><i style="width:0"></i></div></div>`;

// ---------- prestige: the next level's conditions, checked against what the app knows ----------
const prestigeKey = () => `prestige:${state.mode}`;
// What you typed for conditions the game files don't tell (roubles, skill levels, other): { conditionId: value }, per mode
const prestigeInKey = () => `prestigeIn:${state.mode}`;
function prestigeIn() {
  try {
    return JSON.parse(localStorage.getItem(prestigeInKey()) || '{}') || {};
  } catch {
    return {};
  }
}
const OV_RUB = '5449016a4bdc2d6f028b456f';
function prestigeHtml() {
  const list = state.prestige || [];
  if (!list.length) return '';
  const cur = +localStorage.getItem(prestigeKey()) || 0;
  const next = list.find((p) => p.level === cur + 1);
  const pick = `<select id="ovPrestige">${[0, ...list.map((p) => p.level)].map((n) => `<option value="${n}" ${n === cur ? 'selected' : ''}>${n ? T('Prestij {n}', { n }) : T('Prestij yok')}</option>`).join('')}</select>`;
  if (!next) return `<div class="ov-sec ov-box"><div class="label">${T('Prestij')}</div><p class="ok">${T('Son prestij seviyesindesin.')}</p>${pick}</div>`;
  const hl = state.progress.hideout || {};
  const mine = prestigeIn();
  let ok = 0, known = 0;
  const rows = (next.conditions || []).map((c) => {
    let txt, st = null, inp = '';
    const v = mine[c.id];
    const num = (ph, unit) => `<span class="ov-pin">${T(ph)} <input type="text" inputmode="numeric" data-pin="${esc(c.id)}" value="${v != null && v !== '' ? esc(fmtNum(v)) : ''}" placeholder="?" aria-label="${esc(T(ph))}"/>${unit}</span>`;
    if (c.type === 'playerLevel') {
      txt = T('Seviye {n}', { n: c.playerLevel });
      if (state.progress.level) st = state.progress.level >= c.playerLevel;
    } else if (c.type === 'taskStatus') {
      const t = state.taskById.get(c.task);
      txt = T('Görev: {name}', { name: t?.name || c.task });
      st = state.progress.quests[c.task]?.status === 'completed';
    } else if (c.type === 'hideoutStation') {
      const name = (typeof hs !== 'undefined' && hs.stationById?.get(c.station)?.name) || 'Hideout';
      txt = `${name} ${T('Sv {n}', { n: c.stationLevel })}`;
      st = (hl[c.station] ?? 0) >= c.stationLevel;
    } else if (c.type === 'haveItem' && c.items?.[0] === OV_RUB) {
      txt = `${fmtNum(c.count)} ₽`;
      inp = num('sende:', ' ₽');
      if (v != null && v !== '') st = +v >= c.count;
    } else if (c.type === 'haveItem') {
      // items: your own counts from the app
      const id = c.items?.[0];
      txt = `${c.count}× ${esc(itemOf(id)?.name || T('eşya'))}`;
      if (idb.data && id) {
        st = haveOf(id) >= c.count;
        inp = `<span class="muted small">${T('sende {n}', { n: haveOf(id) })}</span>`;
      }
    } else if (c.type === 'skill') {
      txt = T('{skill} becerisi {n}', { skill: esc(c.skill || '?'), n: c.level });
      inp = num('seviyen:', '');
      if (v != null && v !== '') st = +v >= c.level;
    } else {
      txt = esc(c.type);
      inp = `<label class="check ov-pin"><input type="checkbox" data-pin="${esc(c.id)}" ${v ? 'checked' : ''}/> ${T('tamam')}</label>`;
      if (v) st = true;
    }
    if (st != null) known++;
    if (st) ok++;
    return `<li class="${st == null ? 'muted' : st ? 'ok' : 'bad'}"><span class="ov-pc">${st == null ? '?' : st ? '✓' : '✗'} ${txt}</span>${inp}${c.type === 'taskStatus' && !st ? ` <button class="ov-link inline" data-ovreveal="${esc(c.task)}">${T('göster')}</button>` : ''}</li>`;
  });
  return `<div class="ov-sec ov-box"><div class="label">${T('Prestij {n} hazırlığı', { n: next.level })}</div>
    <div class="ov-facts"><div><span class="label">${T('Tamam')}</span><b>${ok}/${known}</b></div><div><span class="label">${T('Şu an')}</span><b>${pick}</b></div></div>
    <ul class="ov-prestige">${rows.join('')}</ul>
    <p class="muted small">${T('Koşullar tarkov.dev verisinden. Ruble ve beceri seviyesini oyun dosyaları söylemez: yanlarına kendin yaz, bu bilgisayarda saklanır.')}</p></div>`;
}

// ---------- PvP Season countdown (only in Season mode) ----------
function seasonHtml() {
  if (state.mode !== 'pvp-season') return '';
  if (!ov.season && !ov.seasonLoading) {
    ov.seasonLoading = tq.getSeason({}).then((s) => (ov.season = s)).catch(() => (ov.season = {})).finally(() => (ov.seasonLoading = null, page.current === 'overview' && renderOverview()));
  }
  const end = ov.season?.end;
  if (!end) return '';
  const left = end - Date.now();
  const days = Math.floor(left / 864e5), hours = Math.floor((left % 864e5) / 36e5);
  return `<div class="ov-sec ov-box"><div class="label">${T('Sezon')}</div>
    <div class="ov-facts"><div><span class="label">${T('Bitişe kalan')}</span><b class="${left < 7 * 864e5 ? 'bad' : ''}">${left > 0 ? T('{d} gün {h} sa', { d: days, h: hours }) : T('Bitti')}</b></div>
    <div><span class="label">${T('Bitiş')}</span><b>${new Date(end).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</b></div></div>
    ${typeof seasonBuildLine === 'function' ? seasonBuildLine() : ''}
    <p class="muted small">${T('Sezon tarihleri tarkov.dev verisinden.')}</p></div>`;
}

function progressCardsHtml() {
  const all = questCounts();
  const kIds = goalQuests('kappa').ids;
  const lIds = goalQuests('lightkeeper').ids;
  const kappa = questCounts((t) => kIds.has(t.id));
  const lk = questCounts((t) => lIds.has(t.id));
  const ki = kappaItems();
  const kiDone = ki ? ki.filter(kappaOk).length : 0;
  const ic = itemCounts();
  const hc = hideoutCounts();
  return [
    progressCard(T('Görevler'), all.done, all.total, 'ok', T('{n} aktif · {m} kaldı', { n: all.active, m: all.total - all.done }), T('bitti')),
    progressCard(T('Kappa görevleri'), kappa.done, kappa.total, 'kappa', T('{n} kaldı', { n: kappa.total - kappa.done }), T('bitti')),
    ki ? progressCard(T('Kappa eşyaları'), kiDone, ki.length, 'kappa', T('Collector için, raid\'de bulunmuş'), T('teslime hazır')) : loadingCard(T('Kappa eşyaları'), idb.error),
    lk.total ? progressCard(T('Lightkeeper görevleri'), lk.done, lk.total, 'info', T('{n} kaldı', { n: lk.total - lk.done }), T('bitti')) : '',
    ic ? progressCard(T('Görev eşyaları'), ic.q.typesDone, ic.q.types, '', T('eşya türü tamam · {a} / {b} adet toplandı', { a: fmtNum(ic.q.have), b: fmtNum(ic.q.need) })) : loadingCard(T('Görev eşyaları'), idb.error),
    ic ? progressCard(T('Hideout eşyaları'), ic.h.typesDone, ic.h.types, '', T('eşya türü tamam · {a} / {b} adet toplandı', { a: fmtNum(ic.h.have), b: fmtNum(ic.h.need) })) : loadingCard(T('Hideout eşyaları'), idb.error),
    hc ? progressCard(T('Hideout seviyeleri'), hc.cur, hc.max, 'ok', T('tüm istasyonların seviyeleri toplamı'), T('kuruldu')) : loadingCard(T('Hideout seviyeleri'), hs.error),
  ].join('');
}

function renderOverview() {
  const el = $('page-overview');
  if (!el) return;
  if (!state.tasks.length) {
    el.innerHTML = `<div class="ov-wrap"><p class="muted">${T('Görevler yükleniyor…')}</p></div>`;
    return;
  }
  // A redraw while typing in the item search keeps the cursor there
  const typing = document.activeElement?.id === 'ovItemSearch' ? document.activeElement.selectionStart : null;
  buildGraph();
  // kick off the data the progress cards need (cached on disk after the first time)
  // also when another page already started the load: wait for it and redraw, or the cards stay on "Loading…"
  if (!idb.data && !idb.error && !ov.loadingItems) {
    ov.loadingItems = true;
    loadItemDb(false).finally(() => {
      ov.loadingItems = false;
      if (page.current === 'overview') renderOverview();
    });
  }
  if (!hs.data && !hs.error && !ov.loadingHideout) {
    ov.loadingHideout = true;
    loadHideout(false).finally(() => {
      ov.loadingHideout = false;
      if (page.current === 'overview') renderOverview();
    });
  }
  if (!page.traders && !page.tradersLoading) loadTraders(false).then(() => page.current === 'overview' && renderOverview());

  // ----- next move -----
  const work = mapWork();
  const sug = suggestions(4);
  let raidCard;
  if (work.length) {
    const w = work[0];
    const names = [...w.quests].map((id) => state.taskById.get(id)?.name).filter(Boolean);
    raidCard = `<div class="ov-hero">
      <div class="label">${T('Sıradaki raid')}</div>
      <h2>${esc(ovMapKey(w.map))}</h2>
      <p class="muted">${T('{q} aktif görevinin {o} hedefi bu haritada.', { q: w.quests.size, o: w.objectives })}</p>
      <div class="ov-chips">${names.slice(0, 4).map((n) => `<span class="pill">${esc(n)}</span>`).join('')}${names.length > 4 ? `<span class="pill">+${names.length - 4}</span>` : ''}</div>
      <div class="ov-actions"><button class="primary" data-ovmap="${esc(w.map)}">${T('Haritayı aç')}</button></div>
      ${work.length > 1 ? `<div class="ov-also"><span class="label">${T('Sonra')}</span>${work.slice(1, 4).map((x) => `<button class="ov-link" data-ovmap="${esc(x.map)}">${esc(ovMapKey(x.map))} <span class="muted">${T('{n} görev', { n: x.quests.size })}</span></button>`).join('')}</div>` : ''}
    </div>`;
  } else {
    raidCard = `<div class="ov-hero">
      <div class="label">${T('Sıradaki raid')}</div>
      <h2>${T('Aktif görevin yok')}</h2>
      <p class="muted">${T('Oyunda aldığın görevler loglardan kendiliğinden gelir. Daha önce aldıklarını bir kere seçmen gerekiyor.')}</p>
      <div class="ov-actions"><button class="primary" data-ovwizard="1">${T('Devam eden görevlerimi seç')}</button></div>
    </div>`;
  }
  let questCard;
  if (sug.length) {
    const s = sug[0];
    const u = graph.unlocks.get(s.t.id) || 0;
    questCard = `<div class="ov-hero">
      <div class="label">${T('Sıradaki görev')}</div>
      <h2>${esc(s.t.name)}</h2>
      <p class="muted">${esc(s.t.trader?.name || '')}${s.t.minPlayerLevel ? ' · ' + T('Sv {n}', { n: s.t.minPlayerLevel }) : ''}${s.t.map ? ' · ' + esc(s.t.map.name) : ''}</p>
      <div class="ov-why">
        <div><span class="label">${T('Neden')}</span><b>${esc(s.reasons.slice(u ? 1 : 0).join(' · ') || (u ? T('en çok görev açan') : T('yan görev')))}</b></div>
        <div><span class="label">${T('Açtığı')}</span><b>${u ? T('{n} görev', { n: u }) : '—'}</b></div>
        <div><span class="label">${T('Durum')}</span><b class="ok">${T('Alınabilir')}</b></div>
      </div>
      <div class="ov-actions"><button class="primary" data-ovstart="${s.t.id}">${T('Aktif yap')}</button><button data-ovreveal="${s.t.id}">${T('Görevi göster')}</button></div>
      ${sug.length > 1 ? `<div class="ov-also"><span class="label">${T('Diğer iyi seçenekler')}</span>${sug.slice(1).map((x) => `<button class="ov-link" data-ovreveal="${x.t.id}">${esc(x.t.name)} <span class="muted">${esc(x.reasons.join(' · ') || x.t.trader?.name || '')}</span></button>`).join('')}</div>` : ''}
    </div>`;
  } else {
    questCard = `<div class="ov-hero">
      <div class="label">${T('Sıradaki görev')}</div>
      <h2>${T('Şu an alınabilir görev yok')}</h2>
      <p class="muted">${state.progress.level ? T('Seviye atladıkça ve görevleri bitirdikçe yenileri açılır.') : T('Seviyeni girersen alınabilir görevleri buna göre süzerim.')}</p>
    </div>`;
  }

  // ----- progress -----
  const cards = progressCardsHtml();
  const kappa = questCounts((t) => goalQuests('kappa').ids.has(t.id));

  // ----- traders -----
  const mine = state.progress.traderLevels || {};
  const traders = (page.traders?.list || [])
    .filter((t) => t.levels.length > 1)
    .map((t) => {
      const qc = questCounts((x) => x.trader?.normalizedName === t.normalizedName);
      const ll = mine[t.normalizedName];
      const p = pctOf(qc.done, qc.total);
      return `<button class="ov-trader" data-ovtrader="${esc(t.normalizedName)}" title="${esc(T('Görevler: {done}/{total} bitti', { done: qc.done, total: qc.total }))}">
        <img src="${esc(t.imageLink)}" alt="" loading="lazy"/>
        <span class="nm">${esc(t.name)}</span>
        <span class="ll ${ll ? '' : 'muted'}">LL${ll ?? '?'}</span>
        <span class="pbar ok"><i style="width:${p}%"></i></span>
        <span class="muted small">${qc.done}/${qc.total}</span>
      </button>`;
    })
    .join('');

  // ----- what finished quests earned, most recent first -----
  const RUB = '5449016a4bdc2d6f028b456f';
  let xp = 0, rubles = 0;
  const recent = [];
  for (const t of state.tasks) {
    const rec = state.progress.quests[t.id];
    if (rec?.status !== 'completed') continue;
    xp += t.experience || 0;
    for (const r of t.rewards?.items || []) if (r.id === RUB) rubles += r.count || 0;
    if (rec.source !== 'bulk') recent.push({ t, at: Date.parse(rec.time) || 0 });
  }
  recent.sort((a, b) => b.at - a.at);
  const recentHtml = recent
    .slice(0, 6)
    .map((r) => `<button class="ov-link" data-ovreveal="${r.t.id}"><span>${esc(r.t.name)}</span><span class="muted">${esc(r.t.trader?.name || '')} · ${r.at ? new Date(r.at).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }) : ''}</span></button>`)
    .join('');

  // ----- weekly momentum -----
  const weeks = weeklyDone(8);
  const peak = Math.max(1, ...weeks);
  const last4 = weeks.slice(-4).reduce((a, b) => a + b, 0) / 4;
  const kLeft = kappa.total - kappa.done;
  const pace = last4 > 0 ? Math.ceil(kLeft / last4) : null;
  const bars = weeks
    .map((n, i) => {
      const lbl = i === weeks.length - 1 ? T('bu hafta') : T('{n} hf önce', { n: weeks.length - 1 - i });
      return `<div class="ov-bar" title="${esc(lbl)}: ${n}"><i style="height:${Math.max(2, (n / peak) * 100)}%"></i><span>${n}</span></div>`;
    })
    .join('');

  el.innerHTML = `<div class="ov-wrap">
    <div class="ov-row2">${raidCard}${questCard}</div>
    <div class="ov-sec"><div class="label">${T('İlerleme')}</div><div class="ov-grid" id="ovCards">${cards}</div></div>
    ${ovItemsHtml()}
    ${goalHtml()}
    ${prestigeHtml() || seasonHtml() ? `<div class="ov-row2">${prestigeHtml()}${seasonHtml()}</div>` : ''}
    <div class="ov-row2">
      <div class="ov-sec ov-box"><div class="label">${T('Tüccar sadakati')}</div>
        <div class="ov-traders">${traders || `<p class="muted">${T('Yükleniyor…')}</p>`}</div>
        <p class="muted small">${T('Sadakat seviyelerini Tüccarlar sayfasından seçebilirsin.')}</p></div>
      <div class="ov-sec ov-box"><div class="label">${T('Haftalık tempo')}</div>
        <div class="ov-bars">${bars}</div>
        <div class="ov-facts">
          <div><span class="label">${T('Bu hafta')}</span><b>${T('{n} görev', { n: weeks[weeks.length - 1] })}</b></div>
          <div><span class="label">${T('Haftalık ortalama')}</span><b>${fmtNum(last4, { maximumFractionDigits: 1 })}</b></div>
          <div><span class="label">${T('Kappa temposu')}</span><b>${kLeft === 0 ? T('Tamamlandı') : pace ? T('~{n} hafta', { n: pace }) : '—'}</b></div>
        </div>
        <p class="muted small">${T('Son 4 haftada bitirdiğin görevlerden hesaplanır.')}</p>
        <div class="ov-facts">
          <div><span class="label">${T('Görevlerden XP')}</span><b>${fmtNum(xp)}</b></div>
          <div><span class="label">${T('Görevlerden ruble')}</span><b>${fmtNum(rubles)} ₽</b></div>
          <div><span class="label">${T('Tamamlanan')}</span><b>${fmtNum(state.tasks.filter((t) => state.progress.quests[t.id]?.status === 'completed').length)}</b></div>
        </div>
        ${recentHtml ? `<div class="ov-also"><span class="label">${T('Son tamamlananlar')}</span>${recentHtml}</div>` : ''}</div>
    </div>
  </div>`;
  if (typing != null) {
    const s = $('ovItemSearch');
    s?.focus();
    s?.setSelectionRange(typing, typing);
  }
}

// After a −/+ click: redraw that item's tiles and the progress numbers in place (no re-sort, so tiles don't jump away)
function ovRefreshItem(id) {
  const root = $('page-overview');
  if (!root) return;
  for (const el of root.querySelectorAll(`.ov-it[data-ovit="${id}"]`)) {
    const need = +el.dataset.need;
    const firNeed = +el.dataset.firneed || 0;
    if (el.dataset.kappa) {
      const i = (kappaItems() || []).find((x) => x.id === id);
      el.outerHTML = ovItemTile(id, need, firNeed, { kappa: true, ok: i ? kappaOk(i) : undefined });
    } else el.outerHTML = ovItemTile(id, need, firNeed);
  }
  if ($('ovCards')) $('ovCards').innerHTML = progressCardsHtml();
  const ki = kappaItems();
  if (ki && $('ovKDone')) $('ovKDone').textContent = `${ki.filter(kappaOk).length}/${ki.length}`;
  const sum = root.querySelector('#ovItemList .ov-items-count');
  if (sum) sum.textContent = ovCountText(ovRowsInCat());
}
function ovRedrawItemList() {
  if ($('ovItemList')) $('ovItemList').innerHTML = ovItemsListHtml();
}

function wireOverview() {
  if (!IS_MAIN) return;
  $('page-overview').onchange = (e) => {
    if (e.target.id === 'ovItemHide') {
      ov.items.hideDone = e.target.checked;
      localStorage.setItem('ovItemHide', e.target.checked ? '1' : '0');
      return ovRedrawItemList();
    }
    if (e.target.id === 'ovItemCat') {
      ov.items.cat = e.target.value;
      localStorage.setItem('ovItemCat', ov.items.cat);
      return ovRedrawItemList();
    }
    if (e.target.dataset?.pin) {
      // a value typed next to a prestige condition ("5.000.000", "5,000,000" and "5000000" all work)
      const all = prestigeIn();
      const t = e.target;
      if (t.type === 'checkbox') all[t.dataset.pin] = t.checked;
      else {
        const digits = t.value.replace(/[^0-9]/g, '');
        if (digits) all[t.dataset.pin] = +digits;
        else delete all[t.dataset.pin];
      }
      localStorage.setItem(prestigeInKey(), JSON.stringify(all));
      return renderOverview();
    }
    if (e.target.id !== 'ovPrestige') return;
    localStorage.setItem(prestigeKey(), e.target.value);
    renderOverview();
  };
  // Typing only redraws the item list, so the search box keeps its focus
  $('page-overview').oninput = (e) => {
    if (e.target.id !== 'ovItemSearch') return;
    ov.items.q = e.target.value;
    ovRedrawItemList();
  };
  $('page-overview').onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.ovinc || d.ovdec || d.firinc || d.firdec) {
      // the FiR −/+ change the found-in-raid count (and the total with it)
      const id = d.ovinc || d.ovdec || d.firinc || d.firdec;
      const step = e.shiftKey ? 10 : 1;
      const saved = changeHave(id, d.ovinc || d.firinc ? step : -step, !!(d.firinc || d.firdec));
      ovRefreshItem(id); // the count is already updated locally
      await saved;
      return ovRefreshItem(id);
    }
    if (d.ovkitems) {
      // the Kappa items are counted in one place: Items to collect, Kappa quests filter
      ov.items.f = 'kappa';
      ov.items.cat = '';
      localStorage.setItem('ovItemF', 'kappa');
      localStorage.setItem('ovItemCat', '');
      for (const t of document.querySelectorAll('[data-ovif]')) t.classList.toggle('active', t.dataset.ovif === 'kappa');
      ovRedrawItemList();
      return $('ovItems')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (d.ovcat != null) {
      ov.items.cat = d.ovcat;
      localStorage.setItem('ovItemCat', ov.items.cat);
      ovRedrawItemList();
      return $('ovItemCat')?.focus();
    }
    if (b.dataset.ovif) {
      ov.items.f = b.dataset.ovif;
      localStorage.setItem('ovItemF', ov.items.f);
      for (const t of b.parentElement.children) t.classList.toggle('active', t === b);
      return ovRedrawItemList();
    }
    if (b.dataset.ovmap) {
      showPage('map');
      setMap(b.dataset.ovmap, T('Genel bakıştan'));
    } else if (b.dataset.ovreveal) revealQuest(b.dataset.ovreveal);
    else if (b.dataset.ovgoal) {
      ov.goal = b.dataset.ovgoal;
      localStorage.setItem('ovGoal', ov.goal);
      renderOverview();
    } else if (b.dataset.ovitem && typeof openItem === 'function') openItem(b.dataset.ovitem);
    else if (b.dataset.ovstart) {
      await setQuestWithChain(b.dataset.ovstart, 'started');
      renderOverview();
    } else if (b.dataset.ovtrader) showPage('traders');
    else if (b.dataset.ovwizard && typeof runWizard === 'function') runWizard();
  };
}
wireOverview();

// Start on the page you used last (Overview the first time). A raid detected in the logs brings the map forward (app.js).
if (IS_MAIN) showPage(localStorage.getItem('page') || 'overview');
