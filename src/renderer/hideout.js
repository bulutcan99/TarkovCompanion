'use strict';
/* global tq, state, $, esc, toast, page, IS_MAIN */
// Hideout page: Build (your station levels, next-level requirements, shopping list) and Production (profit, hourly profit, timers).

const hs = {
  data: null,
  loading: null,
  tab: localStorage.getItem('hideoutTab') || 'build',
  mine: localStorage.getItem('craftMine') !== '0',
  flea: localStorage.getItem('craftFlea') !== '0',
  sort: localStorage.getItem('craftSort') || 'hour',
  deduct: localStorage.getItem('hideoutDeduct') !== '0',
  free: localStorage.getItem('craftFree') === '1',
};

// tarkov.dev flea market fee formula (approximate; excludes Intelligence Center / Hideout Management discounts)
function fleaFeeUnit(basePrice, price, f) {
  if (!basePrice || !price) return 0;
  let p0 = Math.log10(basePrice / price);
  let pr = Math.log10(price / basePrice);
  if (price < basePrice) p0 = Math.pow(p0, 1.08);
  else pr = Math.pow(pr, 1.08);
  return Math.round(basePrice * (f?.offerRate ?? 0.05) * Math.pow(4, p0) + price * (f?.reqRate ?? 0.05) * Math.pow(4, pr));
}
const rub = (v) => (v == null ? '—' : `${fmtNum(Math.round(v))} ₽`);
function dur(sec) {
  sec = Math.max(0, Math.round(sec));
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return T('{d} g {h} sa', { d, h });
  if (h) return T('{h} sa {m} dk', { h, m });
  if (m) return T('{m} dk', { m });
  return T('{s} sn', { s: sec });
}

// The backend ignores a timer past 30 timers or 30 days; tell the user instead of claiming success
async function addTimerChecked(t) {
  const before = (state.progress.timers || []).length;
  state.progress = await tq.addTimer(t);
  if ((state.progress.timers || []).length > before) return true;
  toast(T('Zamanlayıcı kurulamadı: en fazla 30 zamanlayıcı olabilir ve süre 30 günden kısa olmalı.'), { type: 'err' });
  return false;
}

async function loadHideout(force) {
  if (hs.loading) return hs.loading;
  $('hideoutStatus').textContent = T('Hideout verisi ve fiyatlar yükleniyor… (ilk seferde ~20 MB)');
  const gen = modeGen;
  const p = tq
    .getHideout({ force })
    .then((d) => {
      if (gen !== modeGen) return; // started for the previous game mode
      hs.data = d;
      hs.error = null;
      hs.stationById = new Map(d.stations.map((s) => [s.id, s]));
    })
    .catch((e) => {
      if (gen !== modeGen) return;
      hs.error = e.message;
      $('hideoutStatus').textContent = T('Hideout verisi alınamadı: {err}', { err: e.message });
    })
    .finally(() => {
      if (hs.loading === p) hs.loading = null;
    });
  hs.loading = p;
  return p;
}

const myLevels = () => state.progress.hideout || {};
const lvlOf = (id) => myLevels()[id] ?? 0;
const fleaUsable = () => hs.flea && !(state.progress.level && hs.data && state.progress.level < hs.data.flea.minPlayerLevel);

// Purchase cost (cheapest: flea market or trader)
function itemCost(id) {
  const it = hs.data.items[id];
  if (!it) return null;
  if (it.unit) return it.unit;
  const opts = [];
  if (fleaUsable() && it.flea) opts.push(it.flea);
  if (it.buy) opts.push(it.buy.price);
  return opts.length ? Math.min(...opts) : null;
}
// Sell value (best: flea market with fees deducted, or trader)
function itemValue(id) {
  const it = hs.data.items[id];
  if (!it) return { value: null, how: '' };
  let value = null, how = '';
  if (fleaUsable() && it.flea) {
    value = it.flea - fleaFeeUnit(it.basePrice, it.flea, hs.data.flea);
    how = T('bit pazarı (ücret düşüldü)');
  }
  if (it.sell && (value == null || it.sell.price > value)) {
    value = it.sell.price;
    how = it.sell.trader;
  }
  return { value, how };
}
const CASH = { '5449016a4bdc2d6f028b456f': '₽', '5696686a4bdc2da3298b456a': '$', '569668774bdc2da2298b4568': '€' };
function itemChip(id, count, extra = '') {
  const it = hs.data.items[id] || { name: id };
  if (CASH[id]) return `<span class="ichip cash"><b>${fmtNum(count)} ${CASH[id]}</b></span>`;
  return `<span class="ichip" title="${esc(it.name)}">${it.icon ? `<img src="${esc(it.icon)}" alt="" loading="lazy"/>` : ''}<b>${count}×</b> ${esc(it.short || it.name)}${extra}</span>`;
}

function renderHideout() {
  if (!IS_MAIN) return;
  for (const b of document.querySelectorAll('#hideoutTabs button')) b.classList.toggle('active', b.dataset.htab === hs.tab);
  $('craftFilters').hidden = hs.tab !== 'craft';
  $('craftMine').checked = hs.mine;
  $('craftFlea').checked = hs.flea;
  $('craftFree').checked = hs.free;
  $('craftSort').value = hs.sort;
  renderTimers();
  if (!hs.data) {
    if (hs.error) {
      $('hideoutBody').innerHTML = `<p class="bad pad">${T('Hideout verisi alınamadı: {err}', { err: esc(hs.error) })} <button data-retry="hideout">${T('Tekrar dene')}</button></p>`;
      return;
    }
    $('hideoutBody').innerHTML = `<p class="muted pad">${T('Yükleniyor…')}</p>`;
    loadHideout(false).then(() => page.current === 'hideout' && renderHideout());
    return;
  }
  const lowLvl = state.progress.level && state.progress.level < hs.data.flea.minPlayerLevel;
  $('hideoutStatus').textContent =
    T('Veri: json.tarkov.dev ({mode}) · fiyatlar {time} itibarıyla', { mode: MODE_TR[hs.data.mode] || hs.data.mode, time: new Date(hs.data.fetchedAt).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) }) +
    (lowLvl && hs.flea ? ' · ' + T("Seviyen {n}'ten düşük: bit pazarı kapalı, sadece tüccar fiyatları", { n: hs.data.flea.minPlayerLevel }) : '');
  if (hs.tab === 'build') renderBuild();
  else renderCrafts();
}

// ---------- Build ----------
function renderBuild() {
  const d = hs.data;
  const tl = state.progress.traderLevels || {};
  const shopping = new Map(); // item -> { count, fir }
  const strip = [];
  const cards = [...d.stations]
    .sort((a, b) => a.name.localeCompare(b.name, LOCALE))
    .map((s) => {
      const cur = lvlOf(s.id);
      const max = s.levels.length ? Math.max(...s.levels.map((l) => l.level)) : 0;
      const next = s.levels.find((l) => l.level === cur + 1);
      let body = `<div class="ok">${T('En yüksek seviyede')} ✓</div>`;
      let ready = false;
      let upgrade = '';
      if (!next) strip.push({ s, cur, max, state: 'max' });
      if (next) {
        for (const r of next.items) {
          const e = shopping.get(r.item) || { count: 0, fir: 0 };
          e.count += r.count;
          if (r.fir) e.fir += r.count;
          shopping.set(r.item, e);
        }
        const st = next.stations.map((r) => {
          const ok = lvlOf(r.station) >= r.level;
          return `<span class="${ok ? 'ok' : 'bad'}">${esc(hs.stationById.get(r.station)?.name || r.station)} ${r.level} ${ok ? '✓' : '✗'}</span>`;
        });
        const tr = next.traders.map((r) => {
          const mine = tl[r.trader];
          const cls = mine == null ? 'muted' : mine >= r.level ? 'ok' : 'bad';
          return `<span class="${cls}" title="${mine == null ? T('Tüccarlar sayfasında LL seçilmemiş') : ''}">${esc(r.name)} LL${r.level} ${mine == null ? '?' : mine >= r.level ? '✓' : '✗'}</span>`;
        });
        const sk = next.skills.map((r) => `<span class="muted">${esc(r.name)} ${r.level}</span>`);
        ready = next.stations.every((r) => lvlOf(r.station) >= r.level) && next.traders.every((r) => tl[r.trader] == null || tl[r.trader] >= r.level); // LL not entered: shown as "?", not a lock
        const missingItems = next.items.filter((r) => !CASH[r.item] && haveOf(r.item) < r.count).length;
        strip.push({ s, cur, max, state: ready && !missingItems ? 'go' : ready ? 'items' : 'locked', missing: missingItems });
        upgrade = ready ? `<div class="st-up"><button class="primary" data-upgrade="${s.id}">${T('Yükselt → Sv {n}', { n: next.level })}</button>${missingItems ? `<span class="muted small">${T('{n} eşya eksik', { n: missingItems })}</span>` : `<span class="ok small">${T('Her şey elinde')}</span>`}</div>` : '';
        const cost = next.items.reduce((sum, r) => (sum == null ? null : itemCost(r.item) == null ? null : sum + itemCost(r.item) * r.count), 0);
        body = `<div class="lbl">${T('Seviye {n} için', { n: next.level })}${next.constructionTime ? ` · ${T('inşa {t}', { t: dur(next.constructionTime) })}` : ''}${cost ? ` · ${T('yaklaşık {cost}', { cost: rub(cost) })}` : ''}</div>
          <div class="items">${next.items.map((r) => itemChip(r.item, r.count, r.fir ? ` <i class="fir" title="${T("Raid'de bulunmuş olmalı")}">FiR</i>` : '')).join('') || `<span class="muted">${T('eşya gerekmiyor')}</span>`}</div>
          ${st.length || tr.length || sk.length ? `<div class="reqs">${[...st, ...tr, ...sk].join(' · ')}</div>` : ''}
          ${next.bonuses?.length ? `<div class="bonus">${T('Kazanırsın:')} ${next.bonuses.map((b) => esc(b.text)).join(' · ')}</div>` : ''}`;
      }
      const curBonus = s.levels.find((l) => l.level === cur)?.bonuses || [];
      return `<div class="station ${ready ? 'ready' : ''}" id="st-${s.id}">
        <div class="top"><b>${esc(s.name)}</b>
          <span class="pips" title="${cur}/${max}">${Array.from({ length: max }, (_, i) => `<i class="${i < cur ? 'on' : ''}"></i>`).join('')}</span>
          <select data-station="${s.id}">${Array.from({ length: max + 1 }, (_, i) => `<option value="${i}" ${i === cur ? 'selected' : ''}>${i === 0 ? T('Kurulmadı') : T('Sv {n}', { n: i })}</option>`).join('')}</select></div>
        ${curBonus.length ? `<div class="bonus now muted">${T('Şu an:')} ${curBonus.map((b) => esc(b.text)).join(' · ')}</div>` : ''}
        ${ready && next ? `<div class="readytag">${T('Koşullar tamam — sadece eşyalar')}</div>` : ''}
        ${body}${upgrade}</div>`;
    });
  const stripHtml = strip
    .sort((a, b) => ({ go: 0, items: 1, locked: 2, max: 3 })[a.state] - ({ go: 0, items: 1, locked: 2, max: 3 })[b.state])
    .map((x) => {
      const tag = x.state === 'go' ? `<span class="pill ok">${T('Yükselt')}</span>` : x.state === 'items' ? `<span class="pill acc">${T('{n} eksik', { n: x.missing })}</span>` : x.state === 'max' ? `<span class="pill">${T('Maks')}</span>` : `<span class="pill">${x.cur ? T('Sv {n} kilitli', { n: x.cur + 1 }) : T('Kilitli')}</span>`;
      return `<button class="st-tile st-${x.state}" data-jump="${x.s.id}"><b>${esc(x.s.name)}</b><span class="muted small">${T('Sv {n}', { n: x.cur })} / ${x.max}</span>${tag}</button>`;
    })
    .join('');
  // every bonus your built levels give, per station
  const bonuses = d.stations
    .map((s) => ({ s, b: s.levels.filter((l) => l.level <= lvlOf(s.id)).flatMap((l) => l.bonuses || []) }))
    .filter((x) => x.b.length);
  const bonusHtml = bonuses.length
    ? `<details class="shopping"><summary><b>${T('Aktif bonuslar')}</b> <span class="muted">— ${T('yaptığın seviyelerden')}</span></summary><ul class="bonus-list">${bonuses
        .sort((a, b) => a.s.name.localeCompare(b.s.name, LOCALE))
        .map((x) => `<li><b>${esc(x.s.name)}</b> <span>${x.b.map((b) => esc(b.text)).join(' · ')}</span></li>`)
        .join('')}</ul></details>`
    : '';
  const shop = [...shopping].sort((a, b) => !!CASH[b[0]] - !!CASH[a[0]] || b[1].fir - a[1].fir || b[1].count - a[1].count);
  const roubles = 0; // cash is now at the top of the list
  const noLevels = !Object.keys(myLevels()).length;
  $('hideoutBody').innerHTML =
    (noLevels ? `<div class="card setup">${T('Önce her istasyonun yanındaki listeden <b>şu anki seviyeni</b> seç (bir kerelik). Sonra sadece bir sonraki seviyenin gereksinimleri görünür.')}</div>` : '') +
    `<div class="st-strip">${stripHtml}</div>
    <label class="check st-deduct"><input type="checkbox" id="hoDeduct" ${hs.deduct ? 'checked' : ''}/> ${T('Yükseltince gereken eşyaları topladıklarımdan düş')}</label>` +
    bonusHtml +
    btcCard() +
    `<details class="shopping" id="hShopping" ${localStorage.getItem('hShopOpen') === '1' ? 'open' : ''}><summary><b>${T('Alışveriş listesi')}</b> <span class="muted">— ${T('tüm istasyonların bir sonraki seviyesi için')}${roubles ? ` · ${T('ayrıca {cost} nakit', { cost: rub(roubles) })}` : ''}</span></summary>
      <div class="items">${shop.map(([id, e]) => itemChip(id, e.count, e.fir ? ` <i class="fir">${e.fir === e.count ? 'FiR' : e.fir + ' FiR'}</i>` : '')).join('') || `<span class="muted">${T('Her şey en yüksek seviyede.')}</span>`}</div></details>
    <div class="station-grid">${cards.join('')}</div>`;
}

// ---------- Bitcoin farm calculator ----------
// Approach used by tarkov.dev: time = base time / (1 + (GPU - 1) × 0.041225). Excludes Hideout Management and power outages.
const BTC = '59faff1d86f7746c51718c9c';
const GPU = '57347ca924597744596b4e71';
const GPU_BOOST = 0.041225;
function btcCard() {
  const d = hs.data;
  const farm = d.stations.find((s) => s.normalizedName === 'bitcoin-farm');
  const craft = d.crafts.find((c) => c.product.item === BTC);
  if (!farm || !craft) return '';
  const cur = lvlOf(farm.id);
  // GPU slots: sum of the "extra slot" bonuses across levels (Lv1 10, Lv2 25, Lv3 50)
  const slotsAt = (lv) => farm.levels.filter((l) => l.level <= lv).reduce((s, l) => s + (l.bonuses || []).filter((b) => b.type === 'AdditionalSlots').reduce((a, b) => a + (parseInt(b.text.split('+').pop(), 10) || 0), 0), 0);
  const maxSlots = slotsAt(cur || 3) || 50;
  const n = Math.max(1, Math.min(maxSlots, parseInt(localStorage.getItem('btcGpus') || '1', 10) || 1));
  const btcVal = itemValue(BTC).value;
  const gpuCost = itemCost(GPU);
  const row = (g) => {
    const t = craft.duration / (1 + (g - 1) * GPU_BOOST);
    const perDay = 86400 / t;
    const income = btcVal ? perDay * btcVal : null;
    const payback = income && gpuCost ? (g * gpuCost) / income : null;
    return { g, t, perDay, income, payback };
  };
  const rows = [...new Set([1, 10, 25, 50, n])].filter((g) => g <= Math.max(50, n)).sort((a, b) => a - b).map(row);
  return `<details class="shopping btc" ${cur ? 'open' : ''}><summary><b>${T('Bitcoin farm hesaplayıcı')}</b> <span class="muted">— ${cur ? T('seviye {n}, {slots} GPU yuvası', { n: cur, slots: maxSlots }) : T('henüz yapılmadı')} · 1 BTC ≈ ${rub(btcVal)}</span></summary>
    <div class="btc-row"><label>${T('GPU sayın')} <input type="number" id="btcGpus" min="1" max="${maxSlots}" value="${n}"/></label>
      ${(() => { const r = row(n); return `<span>1 BTC: <b>${dur(r.t)}</b></span><span>${T('Günde <b>{n}</b> BTC', { n: r.perDay.toFixed(2) })}</span><span>${T('Günlük <b>{v}</b>', { v: rub(r.income) })}</span>${r.payback ? `<span>${T("GPU'lar kendini <b>{n} günde</b> öder", { n: r.payback.toFixed(0) })}</span>` : ''}`; })()}</div>
    <table class="crafts"><thead><tr><th>GPU</th><th>${T('1 BTC süresi')}</th><th>${T('BTC / gün')}</th><th>${T('Gelir / gün')}</th><th>${T('GPU maliyeti')}</th><th>${T('Geri ödeme')}</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="${r.g === n ? 'hit' : ''}"><td class="num">${r.g}</td><td class="num">${dur(r.t)}</td><td class="num">${r.perDay.toFixed(2)}</td><td class="num">${rub(r.income)}</td><td class="num">${gpuCost ? rub(r.g * gpuCost) : '—'}</td><td class="num">${r.payback ? T('{n} gün', { n: r.payback.toFixed(0) }) : '—'}</td></tr>`).join('')}
    </tbody></table>
    <p class="muted small">${T('Yaklaşık: Hideout Management becerisi ve elektrik (jeneratör yakıtı) süreyi değiştirir. Bitcoin farm en fazla 3 BTC biriktirir; dolunca toplamazsan üretim durur.')}</p></details>`;
}

// ---------- Production ----------
function craftCalc(c) {
  let cost = 0;
  let missing = false;
  for (const r of c.inputs) {
    if (r.tool) continue; // tool: it comes back
    const p = itemCost(r.item);
    if (p == null) missing = true;
    else cost += p * r.count;
  }
  const v = itemValue(c.product.item);
  if (v.value == null) missing = true;
  const value = (v.value || 0) * c.product.count;
  const profit = value - cost;
  return { cost, value, how: v.how, profit, perHour: c.duration ? profit / (c.duration / 3600) : profit, missing };
}

function renderCrafts() {
  const d = hs.data;
  const q = lc($('craftSearch').value.trim());
  const noLevels = !Object.keys(myLevels()).length;
  // stations with a running craft timer (started with "I started it")
  const craftById = new Map(d.crafts.map((c) => [c.id, c]));
  const busy = new Set((state.progress.timers || []).filter((t) => t.endsAt > Date.now()).map((t) => craftById.get(t.craftId)?.station).filter(Boolean));
  const rows = d.crafts
    .filter((c) => !hs.mine || noLevels || lvlOf(c.station) >= c.level)
    .filter((c) => !hs.free || !busy.has(c.station))
    .filter((c) => !q || [c.product.item, ...c.inputs.map((i) => i.item)].some((id) => lc(d.items[id]?.name).includes(q)))
    .map((c) => ({ c, k: craftCalc(c) }));
  const key = { hour: (r) => -r.k.perHour, profit: (r) => -r.k.profit, time: (r) => r.c.duration }[hs.sort];
  rows.sort((a, b) => (a.k.missing - b.k.missing) || key(a) - key(b));
  $('hideoutBody').innerHTML =
    (hs.mine && noLevels ? `<div class="card setup">${T('İstasyon seviyelerini <b>İnşa</b> sekmesinde girersen sadece yapabildiğin üretimler listelenir. Şimdilik hepsi gösteriliyor.')}</div>` : '') +
    `<p class="muted pad">${T("Süreler temel süredir (Hideout Management, yakıt ve Bitcoin farm'daki ekran kartı sayısı süreyi değiştirir). Bit pazarı ücreti yaklaşık hesaplanır. Aletler (alet) geri geldiği için maliyete katılmaz.")}</p>
    <table class="crafts"><thead><tr><th>${T('Ürün')}</th><th>${T('İstasyon')}</th><th>${T('Süre')}</th><th>${T('Malzemeler')}</th><th>${T('Maliyet')}</th><th>${T('Değer')}</th><th>${T('Kâr')}</th><th>${T('Saatlik')}</th><th></th></tr></thead><tbody>
    ${rows
      .slice(0, 250)
      .map(({ c, k }) => {
        const st = hs.stationById.get(c.station);
        const can = noLevels || lvlOf(c.station) >= c.level;
        return `<tr class="${k.missing ? 'missing' : ''} ${can ? '' : 'cant'}">
          <td>${itemChip(c.product.item, c.product.count)}</td>
          <td>${esc(st?.name || '?')} ${c.level}</td>
          <td class="num">${dur(c.duration)}</td>
          <td class="inputs">${c.inputs.map((r) => itemChip(r.item, r.count, r.tool ? ` <i class="tool">${T('alet')}</i>` : '')).join('')}</td>
          <td class="num">${rub(k.cost)}</td>
          <td class="num" title="${esc(k.how)}">${k.missing && !k.value ? '—' : rub(k.value)}</td>
          <td class="num ${k.profit >= 0 ? 'ok' : 'bad'}">${k.missing ? T('fiyat eksik') : rub(k.profit)}</td>
          <td class="num ${k.perHour >= 0 ? 'ok' : 'bad'}">${k.missing ? '' : rub(k.perHour)}</td>
          <td><button data-start="${c.id}" title="${T('Oyunda başlattıysan zamanlayıcıyı kur')}">${T('Başlattım')}</button></td></tr>`;
      })
      .join('')}</tbody></table>`;
}

// ---------- timers ----------
function renderTimers() {
  const list = (state.progress.timers || []).slice().sort((a, b) => a.endsAt - b.endsAt);
  $('timerBar').innerHTML =
    (list.length
      ? `<b>${T('Aktif üretimler')}</b> ${list
          .map((t) => `<span class="timer ${t.endsAt <= Date.now() ? 'done' : ''}">${esc(t.name)} · <span data-ends="${t.endsAt}">${t.endsAt <= Date.now() ? T('bitti ✓') : dur((t.endsAt - Date.now()) / 1000)}</span><button data-rmtimer="${t.id}" title="${T('Kaldır')}">✕</button></span>`)
          .join('')}`
      : '') + ` <button data-customtimer="1" class="ov">${T('+ Zamanlayıcı (Scav Case, su, diğer)')}</button>`;
}
setInterval(() => {
  if (!IS_MAIN || page.current !== 'hideout') return;
  for (const el of document.querySelectorAll('[data-ends]')) {
    const left = +el.dataset.ends - Date.now();
    el.textContent = left <= 0 ? T('bitti ✓') : dur(left / 1000);
    el.closest('.timer')?.classList.toggle('done', left <= 0);
  }
}, 1000);

function wireHideout() {
  if (!IS_MAIN) return;
  // Remember whether the shopping list is open (toggle does not bubble: listen in the capture phase)
  $('page-hideout').addEventListener('toggle', (e) => e.target.id === 'hShopping' && localStorage.setItem('hShopOpen', e.target.open ? '1' : '0'), true);
  $('hideoutTabs').onclick = (e) => {
    const b = e.target.closest('button[data-htab]');
    if (!b) return;
    hs.tab = b.dataset.htab;
    localStorage.setItem('hideoutTab', hs.tab);
    renderHideout();
  };
  $('craftSearch').oninput = () => {
    if (hs.data) renderCrafts();
  };
  $('craftMine').onchange = (e) => {
    hs.mine = e.target.checked;
    localStorage.setItem('craftMine', hs.mine ? '1' : '0');
    renderHideout();
  };
  $('craftFree').onchange = (e) => {
    hs.free = e.target.checked;
    localStorage.setItem('craftFree', hs.free ? '1' : '0');
    renderHideout();
  };
  $('craftFlea').onchange = (e) => {
    hs.flea = e.target.checked;
    localStorage.setItem('craftFlea', hs.flea ? '1' : '0');
    renderHideout();
  };
  $('craftSort').onchange = (e) => {
    hs.sort = e.target.value;
    localStorage.setItem('craftSort', hs.sort);
    renderHideout();
  };
  $('page-hideout').onchange = async (e) => {
    if (e.target.id === 'hoDeduct') {
      hs.deduct = e.target.checked;
      localStorage.setItem('hideoutDeduct', hs.deduct ? '1' : '0');
      return;
    }
    if (e.target.id === 'btcGpus') {
      localStorage.setItem('btcGpus', String(parseInt(e.target.value, 10) || 1));
      return renderHideout();
    }
    const id = e.target.dataset.station;
    if (!id) return;
    const lvl = parseInt(e.target.value, 10);
    if (lvl > lvlOf(id)) {
      // raising a level also marks the levels it requires (this station's and other stations')
      const n = await buildStationTo(id, lvl);
      if (n > 1) toast(T('{n} istasyon seviyesi yapıldı olarak işaretlendi (gerekenlerle birlikte)', { n }), { type: 'ok' });
    } else state.progress = await tq.setMeta({ stationLevel: { station: id, level: lvl } });
    renderHideout();
  };
  $('page-hideout').onclick = async (e) => {
    const jump = e.target.closest('[data-jump]');
    if (jump) return document.getElementById(`st-${jump.dataset.jump}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const up = e.target.closest('[data-upgrade]');
    if (up) return upgradeStation(up.dataset.upgrade);
    const start = e.target.dataset.start;
    if (start) {
      const c = hs.data.crafts.find((x) => x.id === start);
      const st = hs.stationById.get(c.station);
      if (!(await addTimerChecked({ craftId: c.id, name: `${hs.data.items[c.product.item]?.name || T('Üretim')} (${st?.name || ''})`, seconds: c.duration }))) return renderHideout();
      toast(T('Zamanlayıcı kuruldu: {t} sonra bildirim gelecek', { t: dur(c.duration) }));
      return renderHideout();
    }
    if (e.target.dataset.customtimer) return addCustomTimer();
    const rm = e.target.dataset.rmtimer;
    if (rm) {
      state.progress = await tq.removeTimer(rm);
      renderHideout();
    }
  };
}
wireHideout();

// Mark a station level as built, together with everything it needs: the station's earlier levels and,
// level by level, the other stations those require. Returns how many station levels were raised.
async function buildStationTo(id, level) {
  if (!hs.data) await loadHideout(false);
  if (!hs.stationById) return 0;
  const want = new Map(); // station → level it must reach
  const need = (sid, lvl) => {
    if ((want.get(sid) ?? lvlOf(sid)) >= lvl) return;
    want.set(sid, lvl);
    for (const l of hs.stationById.get(sid)?.levels || []) if (l.level <= lvl) for (const r of l.stations || []) need(r.station, r.level);
  };
  need(id, level);
  for (const [sid, lvl] of want) state.progress = await tq.setMeta({ stationLevel: { station: sid, level: lvl } });
  return want.size;
}

// Manual timer: for jobs like Scav Case whose duration is visible in-game but which have no data
// Raise a station one level; optionally take the items it used out of your collected counts
async function upgradeStation(id) {
  const s = hs.stationById.get(id);
  const next = s?.levels.find((l) => l.level === lvlOf(id) + 1);
  if (!next) return;
  // take the items first: once the level is raised they no longer count as needed
  if (hs.deduct) for (const r of next.items) if (!CASH[r.item] && haveOf(r.item) > 0) state.progress = await tq.setMeta({ itemHave: { item: r.item, count: Math.max(0, haveOf(r.item) - r.count) } });
  state.progress = await tq.setMeta({ stationLevel: { station: id, level: next.level } });
  toast(T('{name} seviye {n} oldu', { name: s.name, n: next.level }), { type: 'ok' });
  renderHideout();
}

async function addCustomTimer() {
  const body = `<div class="field"><label>${T('Ne için?')}</label>
      <select id="ctName"><option>Scav Case</option><option>${T('Su toplayıcı')}</option><option>Bitcoin farm</option><option>${T('Kültür / diğer')}</option></select></div>
    <div class="field"><label>${T('Süre (oyunda kalan süreyi yaz)')}</label>
      <div class="line"><input id="ctH" type="number" min="0" max="200" value="0" style="width:70px"/> ${T('sa')} <input id="ctM" type="number" min="0" max="59" value="40" style="width:70px"/> ${T('dk')}</div></div>
    <p class="muted small">${T('Süre bitince Windows bildirimi gelir. Oyun bunu loglara yazmadığı için elle kuruluyor.')}</p>`;
  const c = await modal(T('Zamanlayıcı kur'), body, [{ id: 'cancel', label: T('Vazgeç') }, { id: 'ok', label: T('Kur'), primary: true }]);
  if (c !== 'ok') return;
  const secs = (parseInt($('ctH')?.value, 10) || 0) * 3600 + (parseInt($('ctM')?.value, 10) || 0) * 60;
  if (!secs) return toast(T('Süre girilmedi'), { type: 'err' });
  if (!(await addTimerChecked({ craftId: 'custom', name: $('ctName')?.value || T('Zamanlayıcı'), seconds: secs }))) return;
  toast(T('Zamanlayıcı kuruldu: {t} sonra bildirim gelecek', { t: dur(secs) }), { type: 'ok' });
  renderHideout();
}