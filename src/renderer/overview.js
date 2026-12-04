'use strict';
/* global tq, state, $, esc, page, IS_MAIN, questStatus, suggestions, questMaps, revealQuest, showPage, setMap, setQuestWithChain, buildGraph, graph,
   idb, needsOf, haveOf, loadItemDb, hs, loadHideout, loadTraders, runWizard */
// Overview page (home): what to do next, how far you are (quests, Kappa, Lightkeeper, items, hideout),
// trader loyalty and how many quests you finished each week. Everything comes from your own progress file.

const ov = { loadingItems: false, loadingHideout: false };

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
      for (const m of new Set(maps)) {
        const e = byMap.get(m) || { map: m, objectives: 0, quests: new Set() };
        e.objectives++;
        e.quests.add(t.id);
        byMap.set(m, e);
      }
    }
  }
  return [...byMap.values()].sort((a, b) => b.quests.size - a.quests.size || b.objectives - a.objectives);
}
const ovMapName = (n) => state.apiMaps?.find((m) => m.normalizedName === n)?.name || n;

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
  const q = { need: 0, have: 0 }, h = { need: 0, have: 0 };
  for (const id of Object.keys(idb.data.uses)) {
    if (CURRENCY.has(id)) continue;
    const n = needsOf(id);
    if (!n.total) continue;
    const have = haveOf(id);
    q.need += n.quest;
    q.have += Math.min(have, n.quest);
    h.need += n.hideout;
    h.have += Math.min(Math.max(0, have - n.quest), n.hideout);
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
    if (rec?.status !== 'completed' || !rec.time) continue;
    const at = Date.parse(rec.time);
    if (!at) continue;
    const ago = Math.floor((now - at) / WEEK);
    if (ago >= 0 && ago < weeks) buckets[weeks - 1 - ago]++;
  }
  return buckets;
}

function progressCard(label, a, b, cls, sub) {
  const p = pctOf(a, b);
  return `<div class="ov-stat">
    <div class="label">${label}</div>
    <div class="ov-num"><b>${pctStr(p)}</b><span>${fmtNum(a)} / ${fmtNum(b)}</span></div>
    <div class="pbar ${cls}"><i style="width:${p}%"></i></div>
    ${sub ? `<div class="ov-sub muted">${sub}</div>` : ''}
  </div>`;
}
const loadingCard = (label) => `<div class="ov-stat"><div class="label">${label}</div><div class="ov-num"><span class="muted">${T('Yükleniyor…')}</span></div><div class="pbar"><i style="width:0"></i></div></div>`;

function renderOverview() {
  const el = $('page-overview');
  if (!el) return;
  if (!state.tasks.length) {
    el.innerHTML = `<div class="ov-wrap"><p class="muted">${T('Görevler yükleniyor…')}</p></div>`;
    return;
  }
  buildGraph();
  // kick off the data the progress cards need (cached on disk after the first time)
  if (!idb.data && !idb.loading && !ov.loadingItems) {
    ov.loadingItems = true;
    loadItemDb(false).then(() => page.current === 'overview' && renderOverview());
  }
  if (!hs.data && !hs.loading && !ov.loadingHideout) {
    ov.loadingHideout = true;
    loadHideout(false).then(() => page.current === 'overview' && renderOverview());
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
      <h2>${esc(ovMapName(w.map))}</h2>
      <p class="muted">${T('{q} aktif görevinin {o} hedefi bu haritada.', { q: w.quests.size, o: w.objectives })}</p>
      <div class="ov-chips">${names.slice(0, 4).map((n) => `<span class="pill">${esc(n)}</span>`).join('')}${names.length > 4 ? `<span class="pill">+${names.length - 4}</span>` : ''}</div>
      <div class="ov-actions"><button class="primary" data-ovmap="${esc(w.map)}">${T('Haritayı aç')}</button></div>
      ${work.length > 1 ? `<div class="ov-also"><span class="label">${T('Sonra')}</span>${work.slice(1, 4).map((x) => `<button class="ov-link" data-ovmap="${esc(x.map)}">${esc(ovMapName(x.map))} <span class="muted">${T('{n} görev', { n: x.quests.size })}</span></button>`).join('')}</div>` : ''}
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
        <div><span class="label">${T('Neden')}</span><b>${esc(s.reasons.join(' · ') || T('yan görev'))}</b></div>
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
  const all = questCounts();
  const kappa = questCounts((t) => t.kappaRequired);
  const lk = questCounts((t) => t.lightkeeperRequired);
  const ic = itemCounts();
  const hc = hideoutCounts();
  const cards = [
    progressCard(T('Görevler'), all.done, all.total, 'ok', T('{n} aktif', { n: all.active })),
    progressCard(T('Kappa görevleri'), kappa.done, kappa.total, 'kappa', T('{n} kaldı', { n: kappa.total - kappa.done })),
    lk.total ? progressCard(T('Lightkeeper görevleri'), lk.done, lk.total, 'info', T('{n} kaldı', { n: lk.total - lk.done })) : '',
    ic ? progressCard(T('Görev eşyaları'), ic.q.have, ic.q.need, '', T('bitmemiş görevler için toplanan')) : loadingCard(T('Görev eşyaları')),
    ic ? progressCard(T('Hideout eşyaları'), ic.h.have, ic.h.need, '', T('sonraki seviyeler için toplanan')) : loadingCard(T('Hideout eşyaları')),
    hc ? progressCard(T('Hideout seviyeleri'), hc.cur, hc.max, 'ok', T('tüm istasyonlar')) : loadingCard(T('Hideout seviyeleri')),
  ].join('');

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
    <div class="ov-sec"><div class="label">${T('İlerleme')}</div><div class="ov-grid">${cards}</div></div>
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
        <p class="muted small">${T('Son 4 haftada bitirdiğin görevlerden hesaplanır.')}</p></div>
    </div>
  </div>`;
}

function wireOverview() {
  if (!IS_MAIN) return;
  $('page-overview').onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.ovmap) {
      showPage('map');
      setMap(b.dataset.ovmap, T('Genel bakıştan'));
    } else if (b.dataset.ovreveal) revealQuest(b.dataset.ovreveal);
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
