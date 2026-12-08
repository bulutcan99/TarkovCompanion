'use strict';
/* global tq, state, $, esc, toast, map, questStatus, STATUS_TR, renderQuests, IS_MAIN, renderGuns */
// Pages in the main window: Quest tree (with recommended quests) and Traders.

const page = { trTab: localStorage.getItem('traderTab') || 'list', current: 'map', treeTrader: localStorage.getItem('treeTrader') || 'prapor', traders: null, tradersLoading: null };

function showPage(name) {
  page.current = name;
  if (IS_MAIN) localStorage.setItem('page', name);
  for (const b of document.querySelectorAll('#pageNav button')) b.classList.toggle('active', b.dataset.page === name);
  if (typeof fitNav === 'function') fitNav();
  for (const s of document.querySelectorAll('main > .page')) s.hidden = s.id !== `page-${name}`;
  if (IS_MAIN && typeof setSide === 'function') setSide(sideCollapsedFor(name), false); // app.js: the quest panel per page
  if (name === 'map') map?.invalidateSize();
  if (name === 'overview') renderOverview(); // overview.js
  if (name === 'tree') renderTree();
  if (name === 'traders') renderTraders();
  if (name === 'hideout') renderHideout(); // hideout.js
  if (name === 'raids') renderRaids(); // raids.js
  if (name === 'items') renderItems(); // items.js
  if (name === 'intel') renderIntel(); // intel.js
  if (name === 'kits') renderKits(); // kitsui.js
  if (name === 'flea') renderFlea(); // flea.js
  if (name === 'guns') renderGuns(); // guns.js
  if (name === 'season') renderSeason(); // season.js
}

// Refresh the open page when the quest list/progress changes (app.js renderQuests calls this)
function onQuestsChanged() {
  if (page.current === 'overview') renderOverview();
  else if (page.current === 'tree') renderTree();
  else if (page.current === 'traders') renderTraders();
  else if (page.current === 'hideout') renderHideout();
  else if (page.current === 'raids') renderRaids();
  else if (page.current === 'items') renderItems();
}

// ---------- quest graph ----------
const graph = { tasks: null, depth: new Map(), children: new Map(), unlocks: new Map() };
function buildGraph() {
  if (graph.tasks === state.tasks) return graph;
  graph.tasks = state.tasks;
  graph.depth = new Map();
  graph.children = new Map();
  graph.unlocks = new Map();
  for (const t of state.tasks) {
    for (const r of t.taskRequirements || []) {
      const pid = r.task?.id;
      if (!state.taskById.has(pid)) continue;
      if (!graph.children.has(pid)) graph.children.set(pid, []);
      graph.children.get(pid).push(t.id);
    }
  }
  // depth = longest prerequisite chain (guarded against cycles)
  const visiting = new Set();
  const depth = (id) => {
    if (graph.depth.has(id)) return graph.depth.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let d = 0;
    for (const r of state.taskById.get(id)?.taskRequirements || []) if (state.taskById.has(r.task?.id)) d = Math.max(d, depth(r.task.id) + 1);
    visiting.delete(id);
    graph.depth.set(id, d);
    return d;
  };
  // number of quests indirectly unlocked when this quest is finished
  const unlocks = (id) => {
    if (graph.unlocks.has(id)) return graph.unlocks.get(id);
    const seen = new Set();
    const stack = [...(graph.children.get(id) || [])];
    while (stack.length) {
      const c = stack.pop();
      if (seen.has(c)) continue;
      seen.add(c);
      stack.push(...(graph.children.get(c) || []));
    }
    graph.unlocks.set(id, seen.size);
    return seen.size;
  };
  for (const t of state.tasks) {
    depth(t.id);
    unlocks(t.id);
  }
  return graph;
}

// ---------- recommended quests ----------
// Score: number of quests it unlocks + 5 if needed for Kappa + 3 if on the same map as your active quests
function suggestions(limit = 6) {
  buildGraph();
  const activeMaps = new Set();
  for (const t of state.tasks) if (state.progress.quests[t.id]?.status === 'started') for (const m of questMaps(t)) activeMaps.add(m);
  const out = [];
  for (const t of state.tasks) {
    if (questStatus(t) !== 'available') continue;
    const reasons = [];
    const u = graph.unlocks.get(t.id) || 0;
    let score = u;
    if (u) reasons.push(u === 1 ? T('1 görev açar') : T('{n} görev açar', { n: u }));
    if (t.kappaRequired) {
      score += 5;
      reasons.push('Kappa');
    }
    const shared = questMaps(t).filter((m) => activeMaps.has(m));
    if (shared.length) {
      score += 3;
      reasons.push(T('aktif görevlerinle aynı harita'));
    }
    out.push({ t, score, reasons });
  }
  return out.sort((a, b) => b.score - a.score || (a.t.minPlayerLevel || 0) - (b.t.minPlayerLevel || 0)).slice(0, limit);
}
function questMaps(t) {
  const s = new Set();
  if (t.map?.normalizedName) s.add(t.map.normalizedName);
  for (const o of t.objectives || []) for (const m of o.maps || []) s.add(m.normalizedName);
  return [...s];
}

// Open the quest in the left list (the Active / Completed buttons are there)
function revealQuest(id) {
  const t = state.taskById.get(id);
  if (!t) return;
  state.tab = 'all';
  for (const x of document.querySelectorAll('#questTabs button')) x.classList.toggle('active', x.dataset.tab === 'all');
  $('thisMapOnly').checked = false;
  $('questSearch').value = t.name;
  state.expanded.add(id);
  if (document.body.classList.contains('side-collapsed')) setSide(false, false); // the quest list must be visible
  if (typeof focusQuest === 'function' && questFocusTarget(t)) focusQuest(id, null, !raidHere()); // also show it on the map (renders the list)
  else renderQuests();
  const el = document.querySelector(`#questList .quest[data-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth; // restart the animation
  el.classList.add('flash');
}

// ---------- quest tree ----------
const CARD_W = 210, CARD_H = 52, GAP_X = 56, GAP_Y = 10, PAD = 16;

function renderTree() {
  if (!state.tasks.length) {
    $('treeCanvas').innerHTML = `<p class="muted">${T('Görevler yükleniyor…')}</p>`;
    return;
  }
  buildGraph();
  // trader selection
  const traders = new Map();
  for (const t of state.tasks) {
    const k = t.trader?.normalizedName || '?';
    const c = traders.get(k) || { name: t.trader?.name || k, total: 0, done: 0 };
    c.total++;
    if (state.progress.quests[t.id]?.status === 'completed') c.done++;
    traders.set(k, c);
  }
  if (!traders.has(page.treeTrader)) page.treeTrader = traders.keys().next().value;
  $('treeTraders').innerHTML = [...traders]
    .sort((a, b) => b[1].total - a[1].total)
    .map(([k, c]) => `<button data-trader="${esc(k)}" class="${k === page.treeTrader ? 'active' : ''}">${esc(c.name)} <span class="n">${c.done}/${c.total}</span></button>`)
    .join('');

  // recommended
  const sug = suggestions();
  $('suggest').innerHTML = sug.length
    ? `<b title="${esc(T('(alınabilir olanlar; en çok görev açan, Kappa için gereken, aktif görevlerinle aynı haritada olan önce)'))}">${T('Sıradaki önerilen görevler')}</b>
       <div class="sug-list">${sug
         .map((s) => `<button data-reveal="${s.t.id}" class="sug"><b>${esc(s.t.name)}</b><span class="muted">${esc(s.t.trader?.name)} · ${lvTxt(s.t)}</span><span class="why">${esc(s.reasons.join(' · ') || T('yan görev'))}</span></button>`)
         .join('')}</div>`
    : `<span class="muted">${T('Şu an alınabilir görev yok (veya seviyeni girmedin).')}</span>`;

  // nodes
  const kappa = $('treeKappa').checked;
  const q = lc($('treeSearch').value.trim());
  const nodes = state.tasks.filter((t) => (t.trader?.normalizedName || '?') === page.treeTrader && (!kappa || t.kappaRequired));
  const inSet = new Set(nodes.map((t) => t.id));
  const depths = [...new Set(nodes.map((t) => graph.depth.get(t.id)))].sort((a, b) => a - b);
  const colOf = new Map(depths.map((d, i) => [d, i]));
  const cols = depths.map(() => []);
  for (const t of nodes) cols[colOf.get(graph.depth.get(t.id))].push(t);
  // ordering: first column by level, the rest by the average row of their parents (so lines cross less)
  const row = new Map();
  cols.forEach((col, ci) => {
    const key = (t) => {
      const ps = (t.taskRequirements || []).map((r) => r.task?.id).filter((id) => inSet.has(id) && row.has(id));
      return ci === 0 || !ps.length ? 1e6 + (t.minPlayerLevel || 0) : ps.reduce((s, id) => s + row.get(id), 0) / ps.length;
    };
    col.sort((a, b) => key(a) - key(b) || (a.minPlayerLevel || 0) - (b.minPlayerLevel || 0));
    // assign rows in order but don't go above the parent's row
    let next = 0;
    for (const t of col) {
      const k = key(t);
      const r = Math.max(next, k < 1e6 ? Math.round(k) : next);
      row.set(t.id, r);
      next = r + 1;
    }
  });
  const posOf = (id) => ({ x: PAD + colOf.get(graph.depth.get(id)) * (CARD_W + GAP_X), y: PAD + row.get(id) * (CARD_H + GAP_Y) });
  const width = PAD * 2 + cols.length * (CARD_W + GAP_X);
  const height = PAD * 2 + (Math.max(0, ...row.values()) + 1) * (CARD_H + GAP_Y);

  // lines
  let paths = '';
  for (const t of nodes) {
    const b = posOf(t.id);
    for (const r of t.taskRequirements || []) {
      const pid = r.task?.id;
      if (!inSet.has(pid)) continue;
      const a = posOf(pid);
      const x1 = a.x + CARD_W, y1 = a.y + CARD_H / 2, x2 = b.x, y2 = b.y + CARD_H / 2;
      const activeOnly = !(r.status || ['complete']).includes('complete');
      const done = state.progress.quests[pid]?.status === 'completed';
      paths += `<path d="M${x1},${y1} C${x1 + GAP_X / 2},${y1} ${x2 - GAP_X / 2},${y2} ${x2},${y2}" class="${done ? 'done' : ''} ${activeOnly ? 'active-only' : ''}"/>`;
    }
  }
  const cards = nodes
    .map((t) => {
      const p = posOf(t.id);
      const st = questStatus(t);
      const outside = (t.taskRequirements || []).filter((r) => state.taskById.has(r.task?.id) && !inSet.has(r.task.id));
      const outTip = outside.map((r) => state.taskById.get(r.task.id)).map((x) => `${x.trader?.name}: ${x.name}`).join('\n');
      const hit = q && lc(t.name).includes(q);
      return `<div class="node s-${st}${hit ? ' hit' : ''}" data-reveal="${t.id}" style="left:${p.x}px;top:${p.y}px;width:${CARD_W}px;height:${CARD_H}px" title="${esc(STATUS_TR[st])}${outTip ? '\n' + T('Ayrıca gerekir:') + '\n' + esc(outTip) : ''}">
        <div class="nm">${esc(t.name)}</div>
        <div class="mt">${lvTxt(t)}${t.kappaRequired ? ' · Kappa' : ''}${t.map ? ' · ' + esc(t.map.name) : ''}${outside.length ? ` · <span class="ext">${T('+{n} başka tüccar', { n: outside.length })}</span>` : ''}</div>
      </div>`;
    })
    .join('');
  $('treeCanvas').style.width = width + 'px';
  $('treeCanvas').style.height = height + 'px';
  $('treeCanvas').innerHTML = `<svg width="${width}" height="${height}" class="edges">${paths}</svg>${cards}`;
  if (q) document.querySelector('#treeCanvas .node.hit')?.scrollIntoView({ block: 'center', inline: 'center' });
}

// ---------- traders ----------
async function loadTraders(force) {
  if (page.tradersLoading) return page.tradersLoading;
  page.tradersLoading = tq
    .getTraders({ force })
    .then((r) => {
      page.traders = r;
      page.lastTraderFetch = Date.now();
    })
    .catch((e) => {
      $('tradersStatus').textContent = T('Tüccar verisi alınamadı: {err}', { err: e.message });
    })
    .finally(() => (page.tradersLoading = null));
  return page.tradersLoading;
}

function fmtLeft(ms) {
  if (ms <= 0) return T('yeniledi · yeni süre bekleniyor');
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? T('{h} sa {m} dk', { h, m }) : T('{m} dk {s} sn', { m, s: String(sec).padStart(2, '0') });
}
const notifyOn = (k) => localStorage.getItem(`notify:${k}`) === '1';
const moneyFmt = (v, cur) => `${fmtNum(v || 0)} ${cur === 'USD' ? '$' : cur === 'EUR' ? '€' : '₽'}`;

async function renderTraders() {
  for (const b of document.querySelectorAll('#traderTabs button')) b.classList.toggle('active', b.dataset.trtab === page.trTab);
  $('traderGrid').hidden = page.trTab !== 'list';
  $('flipList').hidden = $('flipFilters').hidden = page.trTab !== 'flips';
  if (page.trTab === 'flips') return renderFlips();
  if (!page.traders) {
    $('traderGrid').innerHTML = `<p class="muted">${T('Yükleniyor…')}</p>`;
    await loadTraders(false);
    if (!page.traders) {
      $('traderGrid').innerHTML = `<p class="bad">${T('Tüccar verisi alınamadı.')} <button data-retry="traders">${T('Tekrar dene')}</button></p>`;
      return;
    }
  }
  const r = page.traders;
  const lvl = state.progress.level;
  const mine = state.progress.traderLevels || {};
  $('tradersStatus').textContent =
    T("Veri: json.tarkov.dev ({mode}). Stok yenileme saatleri tarkov.dev'in tahminidir.", { mode: r.mode }) +
    (r.stale ? ' ' + T('Şu an güncellenemiyor, eski veri.') : '') +
    ' ' + T('Sadakat seviyeni her tüccar için seçebilirsin.');
  const questCount = (k) => {
    let total = 0, done = 0, active = 0;
    for (const t of state.tasks) {
      if (t.trader?.normalizedName !== k) continue;
      total++;
      const s = state.progress.quests[t.id]?.status;
      if (s === 'completed') done++;
      if (s === 'started') active++;
    }
    return { total, done, active };
  };
  $('traderGrid').innerHTML = r.list
    .filter((t) => t.levels.length || questCount(t.normalizedName).total)
    .map((t) => {
      const ll = mine[t.normalizedName] ?? null;
      const base = ll ?? t.levels[0]?.level ?? 1; // Fence starts from 0
      const next = t.levels.find((l) => l.level > base);
      const qc = questCount(t.normalizedName);
      const multi = t.levels.length > 1; // single-level traders like Lightkeeper, BTR
      const req = !multi
        ? ''
        : next
        ? `<div class="req"><b>${T('LL{n} için:', { n: next.level })}</b>
            <span class="${lvl && lvl >= next.requiredPlayerLevel ? 'ok' : lvl ? 'bad' : ''}">${T('seviye {n}', { n: next.requiredPlayerLevel })}${lvl ? (lvl >= next.requiredPlayerLevel ? ' ✓' : ` ${T('(sen {n})', { n: lvl })}`) : ''}</span>
            · ${T('itibar {n}', { n: next.requiredReputation })}${next.requiredCommerce ? ` · ${T('harcama {v}', { v: moneyFmt(next.requiredCommerce, t.currency) })}` : ''}</div>`
        : t.levels.length
          ? `<div class="req ok">${T('En yüksek sadakat seviyesi')}</div>`
          : '';
      const sel = multi
        ? `<select data-ll="${esc(t.normalizedName)}"><option value="">LL ?</option>${t.levels.map((l) => `<option value="${l.level}" ${ll === l.level ? 'selected' : ''}>LL${l.level}</option>`).join('')}</select>`
        : '';
      return `<div class="trader" data-trader="${esc(t.normalizedName)}">
        <img src="${esc(t.imageLink)}" alt="" loading="lazy"/>
        <div class="body">
          <div class="top"><b>${esc(t.name)}</b>${sel}</div>
          <div class="restock">${t.resetTime ? `${T('Stok yenileme:')} <span data-reset="${Date.parse(t.resetTime)}">${fmtLeft(Date.parse(t.resetTime) - Date.now())}</span>
            <label class="check"><input type="checkbox" data-notify="${esc(t.normalizedName)}" ${notifyOn(t.normalizedName) ? 'checked' : ''}/> ${T('haber ver')}</label>` : `<span class="muted">${T('Stok yenileme yok')}</span>`}</div>
          ${req}
          <div class="qc">
            <div class="qc-line"><span>${T('Görevler: {done}/{total} bitti', { done: qc.done, total: qc.total })}</span>${qc.active ? `<span class="pill acc">${T('{n} aktif', { n: qc.active })}</span>` : ''}</div>
            <div class="pbar"><i style="width:${qc.total ? Math.round((qc.done / qc.total) * 100) : 0}%"></i></div>
          </div>
          <div class="tr-actions">
            ${t.levels.length ? `<button data-inv="${esc(t.normalizedName)}">${T('Envanter')}</button>` : ''}
            ${qc.total ? `<button data-treeof="${esc(t.normalizedName)}">${T('Görev ağacı')}</button>` : ''}
          </div>
        </div>
      </div>`;
    })
    .join('');
}

// ---------- profitable flips: buy from a trader, sell on the flea market ----------
// Flea price is tarkov.dev's 24-hour average, so the real profit can differ. The fee uses the same formula as Hideout.
// Trader deals. Items bought from a trader aren't found in raid, so they can't be listed on the flea market:
// - "trader": buy from one trader, sell to the trader that pays the most (profit per item and per restock)
// - "cheap": offers cheaper than the flea market price, for things you need to buy anyway
function flipRows(kind) {
  const d = idb.data;
  const mine = state.progress.traderLevels || {};
  const out = [];
  for (const o of d.offers || []) {
    const it = itemOf(o.item);
    if (!it || !o.priceRUB) continue;
    const sellTo = kind === 'cheap' ? it.flea : it.sell?.price;
    if (!sellTo) continue;
    const unit = sellTo - o.priceRUB;
    if (unit <= 0) continue;
    if (kind === 'cheap' && unit < 500) continue; // rounding noise
    const ll = mine[o.traderKey];
    const taskDone = !o.task || state.progress.quests[o.task]?.status === 'completed';
    const open = (ll == null || o.level <= ll) && taskDone;
    const need = kind === 'cheap' ? Math.max(0, needsOf(o.item).total - haveOf(o.item)) : 0;
    out.push({ o, it, sellTo, sellWho: kind === 'cheap' ? T('bit pazarı') : it.sell.trader, unit, pct: unit / o.priceRUB, restock: o.limit ? unit * o.limit : null, open, known: ll != null, taskDone, need });
  }
  return out;
}

function renderFlips() {
  if (!idb.data) {
    $('flipList').innerHTML = '<div class="skeleton-list">' + '<div class="sk"></div>'.repeat(8) + '</div>';
    $('tradersStatus').textContent = T('Eşyalar ve fiyatlar yükleniyor… (ilk seferde biraz sürebilir)');
    if (!idb.loading) loadItemDb(false).then(() => page.current === 'traders' && renderTraders());
    return;
  }
  const kind = $('flipKind').value;
  if (kind === 'cheap' && !fleaOpen()) {
    $('tradersStatus').textContent = '';
    $('flipList').innerHTML = `<p class="muted pad">${T('Bit pazarı {n}. seviyede açılır; o zamana kadar karşılaştırma yapılmaz.', { n: idb.data.flea.minPlayerLevel })}</p>`;
    return;
  }
  const q = lc($('flipSearch').value.trim());
  const onlyOpen = $('flipOpen').checked;
  const sort = $('flipSort').value;
  const rows = flipRows(kind)
    .filter((r) => (!onlyOpen || r.open) && (!q || lc(`${r.it.name} ${r.it.short}`).includes(q)))
    .sort((a, b) => (kind === 'cheap' && b.need - a.need) || (sort === 'unit' ? b.unit - a.unit : sort === 'pct' ? b.pct - a.pct : (b.restock ?? b.unit) - (a.restock ?? a.unit)));
  const trName = (k) => page.traders?.list.find((t) => t.normalizedName === k)?.name || k;
  $('tradersStatus').textContent = kind === 'cheap'
    ? T('{n} teklif bit pazarından ucuz · ihtiyacın olanlar önce', { n: rows.length })
    : T('{n} kârlı teklif · tüccardan alıp başka tüccara satış', { n: rows.length });
  const restock = (page.traders?.list || [])
    .filter((t) => t.resetTime && rows.some((r) => r.o.traderKey === t.normalizedName))
    .map((t) => `<span class="timer">${esc(t.name)} · <span data-reset="${Date.parse(t.resetTime)}">${fmtLeft(Date.parse(t.resetTime) - Date.now())}</span></span>`)
    .join('');
  const head = kind === 'cheap'
    ? `<th class="num">${T('Tüccarda')}</th><th class="num">${T('Bit pazarında')}</th><th class="num">${T('Fark')}</th><th class="num">${T('Gereken')}</th>`
    : `<th class="num">${T('Alış')}</th><th>${T('Kime sat')}</th><th class="num">${T('Satış')}</th><th class="num">${T('Adet başı kâr')}</th><th class="num">${T('Limit')}</th><th class="num">${T('Stok başı kâr')}</th>`;
  const cells = (r) => kind === 'cheap'
    ? `<td class="num">${rub(r.o.priceRUB)}</td><td class="num">${rub(r.sellTo)}</td><td class="num ok">-${rub(r.unit)} <span class="muted small">${fmtNum(Math.round((r.unit / r.sellTo) * 100))}%</span></td><td class="num">${r.need ? `<b class="need">${r.need}</b>` : '—'}</td>`
    : `<td class="num">${rub(r.o.priceRUB)}</td><td>${esc(r.sellWho)}</td><td class="num">${rub(r.sellTo)}</td><td class="num ok">+${rub(r.unit)} <span class="muted small">${fmtNum(Math.round(r.pct * 100))}%</span></td><td class="num">${r.o.limit ?? '—'}</td><td class="num"><b>${r.restock != null ? '+' + rub(r.restock) : '—'}</b></td>`;
  $('flipList').innerHTML = (restock ? `<div class="timers flip-restock"><b>${T('Stok yenileme:')}</b> ${restock}</div>` : '') + (rows.length
    ? `<table class="crafts flips"><thead><tr><th>${T('Eşya')}</th><th>${T('Tüccar')}</th>${head}</tr></thead><tbody>${rows
        .slice(0, 150)
        .map((r) => `<tr class="${r.open ? '' : 'missing'}" data-item="${r.o.item}">
          <td><span class="flip-item">${itemImg(r.o.item)}<span>${esc(r.it.name)}</span></span></td>
          <td>${esc(trName(r.o.traderKey))} <span class="pill ${r.open ? (r.known ? 'ok' : '') : 'bad'}" title="${esc(!r.taskDone ? T('görev: {name}', { name: state.taskById.get(r.o.task)?.name || '' }) : '')}">LL${r.o.level}${r.taskDone ? '' : ' + ' + T('görev')}</span></td>
          ${cells(r)}
        </tr>`)
        .join('')}</tbody></table>
      <p class="muted small pad">${rows.length > 150 ? T('İlk 150 gösteriliyor.') + ' ' : ''}${T("Tüccardan alınan eşyalar raid'de bulunmuş (FiR) sayılmaz, bu yüzden bit pazarında satılamaz; burada sadece tüccara satış ve ucuz alım var. Sadakat seviyelerini seçersen kilitli teklifler doğru ayrılır.")}</p>`
    : `<p class="muted pad">${kind === 'cheap' ? T('Şu an bit pazarından ucuz bir teklif yok.') : T('Şu an tüccardan alıp başka tüccara kârla satılabilecek bir teklif yok; tüccarlar genelde buna izin vermeyecek fiyat koyar. Ucuz alım görünümüne bak.')}</p>`);
}

// Countdown every second; notification and data refresh when it hits zero
const notified = new Set();
setInterval(() => {
  if (!IS_MAIN || !page.traders) return;
  const now = Date.now();
  let refetch = false;
  for (const t of page.traders.list) {
    const at = Date.parse(t.resetTime);
    if (!at) continue;
    const key = `${t.normalizedName}@${at}`;
    if (at <= now) {
      refetch = true;
      if (notifyOn(t.normalizedName) && !notified.has(key) && now - at < 120000) {
        notified.add(key);
        tq.notify(T('{name} stok yeniledi', { name: t.name }), T('Tarkov Companion')).catch(() => {});
      }
    }
  }
  if (page.current === 'traders') for (const el of document.querySelectorAll('[data-reset]')) el.textContent = fmtLeft(+el.dataset.reset - now);
  // if any has expired, fetch the new time (at most once per 5 minutes; tarkov.dev can also update late)
  if (refetch && now - (page.lastTraderFetch || 0) > 300000) loadTraders(true).then(() => page.current === 'traders' && renderTraders());
}, 1000);

// Ctrl+digit opens the pages in the nav's order (Ctrl+0 = first); Guns is Ctrl+G
const navPages = () => [...document.querySelectorAll('#pageNav button[data-page]')].map((b) => b.dataset.page);
const navKey = (p) => {
  const i = navPages().indexOf(p);
  return i >= 0 && i <= 9 ? 'Ctrl+' + i : p === 'guns' ? 'Ctrl+G' : '';
};
// Tabs that don't fit go into a "More" menu instead of disappearing
function fitNav() {
  const nav = $('pageNav'), more = $('navMore');
  if (!nav || !more) return;
  const items = [...nav.children];
  for (const el of items) el.hidden = false;
  more.hidden = true;
  const hidden = [];
  if (nav.scrollWidth > nav.clientWidth + 1) {
    more.hidden = false;
    for (let i = items.length - 1; i >= 0 && nav.scrollWidth > nav.clientWidth + 1; i--) {
      items[i].hidden = true;
      if (items[i].dataset.page) hidden.unshift(items[i]);
    }
    // no separator right before the menu
    for (let i = items.length - 1; i >= 0 && (items[i].hidden || items[i].classList.contains('nav-sep')); i--) items[i].hidden = true;
  }
  const cur = typeof page !== 'undefined' ? page.current : '';
  $('navMoreBtn').classList.toggle('active', hidden.some((b) => b.dataset.page === cur));
  $('navMoreMenu').innerHTML = hidden
    .map((b) => `<button class="ov${b.dataset.page === cur ? ' on' : ''}" data-page="${b.dataset.page}">${esc(b.textContent)}${navKey(b.dataset.page) ? ` <kbd>${navKey(b.dataset.page)}</kbd>` : ''}</button>`)
    .join('');
}

function wirePages() {
  if (!IS_MAIN) return;
  $('pageNav').onclick = (e) => {
    const b = e.target.closest('button[data-page]');
    if (b) showPage(b.dataset.page);
  };
  for (const b of document.querySelectorAll('#pageNav button[data-page]')) {
    const k = navKey(b.dataset.page);
    if (k) b.title = k;
  }
  const mBtn = $('navMoreBtn'), mMenu = $('navMoreMenu');
  const closeMore = () => ((mMenu.hidden = true), mBtn.setAttribute('aria-expanded', 'false'));
  mBtn.onclick = (e) => {
    e.stopPropagation();
    mMenu.hidden = !mMenu.hidden;
    mBtn.setAttribute('aria-expanded', String(!mMenu.hidden));
  };
  mMenu.onclick = (e) => {
    const b = e.target.closest('button[data-page]');
    if (b) (closeMore(), showPage(b.dataset.page));
  };
  document.addEventListener('click', (e) => !e.target.closest('#navMore') && closeMore());
  new ResizeObserver(() => fitNav()).observe($('topbar'));
  fitNav();
  $('page-tree').onclick = (e) => {
    const tb = e.target.closest('button[data-trader]');
    if (tb) {
      page.treeTrader = tb.dataset.trader;
      localStorage.setItem('treeTrader', page.treeTrader);
      $('treeScroll').scrollTo(0, 0);
      return renderTree();
    }
    const n = e.target.closest('[data-reveal]');
    if (n) revealQuest(n.dataset.reveal);
  };
  $('treeSearch').oninput = () => renderTree();
  $('treeKappa').onchange = () => renderTree();
  $('traderGrid').onchange = async (e) => {
    const ll = e.target.dataset.ll;
    if (ll) {
      const v = parseInt(e.target.value, 10);
      state.progress = await tq.setMeta({ traderLevel: { trader: ll, level: Number.isInteger(v) ? v : null } });
      return renderTraders();
    }
    const n = e.target.dataset.notify;
    if (n) {
      localStorage.setItem(`notify:${n}`, e.target.checked ? '1' : '0');
      if (e.target.checked && Notification.permission === 'default') Notification.requestPermission();
    }
  };
  $('traderTabs').onclick = (e) => {
    const b = e.target.closest('button[data-trtab]');
    if (!b) return;
    page.trTab = b.dataset.trtab;
    localStorage.setItem('traderTab', page.trTab);
    renderTraders();
  };
  let flipT = null;
  $('flipSearch').oninput = () => {
    clearTimeout(flipT);
    flipT = setTimeout(renderFlips, 120);
  };
  $('flipOpen').onchange = () => renderFlips();
  $('flipSort').onchange = () => renderFlips();
  $('flipKind').value = localStorage.getItem('flipKind') || 'cheap';
  $('flipKind').onchange = () => (localStorage.setItem('flipKind', $('flipKind').value), renderFlips());
  $('flipList').onclick = (e) => {
    const r = e.target.closest('[data-item]');
    if (r && typeof openItem === 'function') openItem(r.dataset.item);
  };
  $('traderGrid').onclick = (e) => {
    if (e.target.dataset.inv && typeof openTraderInventory === 'function') return openTraderInventory(e.target.dataset.inv);
    const k = e.target.dataset.treeof;
    if (!k) return;
    page.treeTrader = k;
    localStorage.setItem('treeTrader', k);
    showPage('tree');
  };
  loadTraders(false).then(() => typeof renderQuests === 'function' && state.tasks.length && renderQuests()); // notifications + trader images in the quest list
}
wirePages();
