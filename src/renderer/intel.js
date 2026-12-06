'use strict';
/* global tq, T, LOCALE, fmtNum, esc, state, $, itemOf, idb, loadItemDb, sessionHtml, alertOptionsHtml, wireAlertOptions, renderSessionPanels, toast */
// "Raid Intel" page: session (queue, server, ping, flea), bosses and Goons, ammo–armor table.
// Data: logs (session) and tarkov.dev (boss spawn chances, ammo properties). Doesn't touch the game.

const intel = {
  tab: localStorage.getItem('intelTab') || 'session',
  data: null, // { bosses: {maps, goons}, ammo: {ammo, calibers} }
  loading: null,
  caliber: localStorage.getItem('intelCaliber') || 'Caliber556x45NATO',
  sort: localStorage.getItem('intelSort') || 'pen',
  bossMap: null,
};

async function loadIntel(force) {
  if (intel.loading) return intel.loading;
  intel.loading = tq
    .getIntel({ force })
    .then((d) => {
      intel.data = d;
      intel.error = null;
    })
    .catch((e) => {
      intel.error = e.message;
    })
    .finally(() => {
      intel.loading = null;
    });
  return intel.loading;
}

const agoText = (ms) => {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 60) return T('{n} dk önce', { n: Math.max(1, m) });
  const h = Math.round(m / 60);
  if (h < 48) return T('{n} saat önce', { n: h });
  return T('{n} gün önce', { n: Math.round(h / 24) });
};

function bossesHtml() {
  const b = intel.data?.bosses;
  if (!b) return '';
  const cur = intel.bossMap || state.currentMap || b.maps[0]?.map;
  const mapName = (nn) => b.maps.find((m) => m.map === nn)?.name || nn;
  const goon = b.goons[0];
  const goonLine = goon
    ? `<div class="in-goons">${esc(T('Goons son görülme: {map}, {ago}', { map: mapName(goon.map), ago: agoText(goon.at) }))}
       <span class="muted small">${esc(T('(oyuncu ihbarı, tarkov.dev)'))}</span></div>`
    : '';
  const tabs = b.maps.map((m) => `<button data-bmap="${esc(m.map)}" class="${m.map === cur ? 'on' : ''}">${esc(m.name)}${m.map === state.currentMap ? ' ●' : ''}</button>`).join('');
  const m = b.maps.find((x) => x.map === cur);
  const rows = (m?.bosses || [])
    .map((x) => {
      const pct = x.chance != null ? Math.round(x.chance * 100) : null;
      const zones = x.zones.map((z) => `${esc(z.name)}${z.chance && z.chance < 1 ? ` <span class="muted">${Math.round(z.chance * 100)}%</span>` : ''}`).join(', ');
      const esc2 = x.escorts.filter((e) => e.max).map((e) => `${esc(e.name)} ×${e.max}`).join(', ');
      return `<tr><td><b>${esc(x.name)}</b>${esc2 ? `<div class="muted small">+ ${esc2}</div>` : ''}</td>
        <td class="num"><div class="in-bar"><i style="width:${pct ?? 0}%"></i><span>${pct != null ? pct + '%' : '?'}</span></div></td>
        <td class="small">${zones || '<span class="muted">—</span>'}${x.trigger ? `<div class="muted">${esc(T('Tetikleyici'))}: ${esc(x.trigger)}</div>` : ''}${x.time ? `<div class="muted">${esc(T('{n} sn sonra', { n: x.time }))}</div>` : ''}</td></tr>`;
    })
    .join('');
  return `${goonLine}<div class="in-maptabs">${tabs}</div>
    ${m?.raidMinutes ? `<div class="muted small">${esc(T('Raid süresi: {n} dk', { n: m.raidMinutes }))}</div>` : ''}
    <table class="in-table bosses"><colgroup><col class="c-boss"/><col class="c-chance"/><col/></colgroup><thead><tr><th>${esc(T('Boss'))}</th><th>${esc(T('Şans'))}</th><th>${esc(T('Bölgeler'))}</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="muted small">${esc(T('Şanslar tarkov.dev verisidir; etkinlikler sırasında değişebilir.'))}</div>`;
}

const TIER_CLS = ['t0', 't1', 't2', 't3'];
function penTierR(pen, cls) {
  const d = pen - cls * 10;
  return d >= 10 ? 3 : d >= 0 ? 2 : d >= -10 ? 1 : 0;
}
function ammoHtml() {
  const a = intel.data?.ammo;
  if (!a) return '';
  const opts = a.calibers.map((c) => `<option value="${esc(c.id)}" ${c.id === intel.caliber ? 'selected' : ''}>${esc(c.label)} (${c.count})</option>`).join('');
  const key = intel.sort;
  const list = a.ammo.filter((x) => x.caliber === intel.caliber).sort((x, y) => (y[key] ?? 0) - (x[key] ?? 0));
  const price = (id) => {
    const it = typeof itemOf === 'function' ? itemOf(id) : null;
    const p = it?.flea || it?.buy?.price;
    return p ? `${fmtNum(p)} ₽` : '—';
  };
  const th = (k, label, title) => `<th data-asort="${k}" class="sortable ${key === k ? 'on' : ''}" title="${esc(title || '')}">${esc(label)}</th>`;
  const rows = list
    .map(
      (x) => `<tr><td><b>${esc(x.short)}</b><div class="muted small">${esc(x.name)}${x.tracer ? ` · ${esc(T('iz mermisi'))}` : ''}${x.projectiles > 1 ? ` · ${x.projectiles}× ${esc(T('saçma'))}` : ''}</div></td>
      <td class="num">${x.pen}</td><td class="num">${x.dmg}</td><td class="num">${x.armorDmg}</td><td class="num">${x.frag}%</td><td class="num">${x.speed ?? '—'}</td>
      ${[1, 2, 3, 4, 5, 6].map((c) => `<td class="tier ${TIER_CLS[penTierR(x.pen, c)]}"></td>`).join('')}
      <td class="num">${price(x.id)}</td></tr>`
    )
    .join('');
  return `<div class="row"><label>${esc(T('Kalibre'))}</label><select id="inCaliber">${opts}</select></div>
    <table class="in-table ammo"><thead><tr><th>${esc(T('Mermi'))}</th>${th('pen', T('Pen.'), T('Penetrasyon gücü'))}${th('dmg', T('Hasar'))}${th('armorDmg', T('Zırh hasarı'), T('Zırh hasarı (%)'))}${th('frag', T('Parça.'), T('Parçalanma şansı'))}${th('speed', T('Hız'), T('Namlu çıkış hızı (m/s)'))}
      ${[1, 2, 3, 4, 5, 6].map((c) => `<th class="tier-h" title="${esc(T('Zırh sınıfı {n}', { n: c }))}">${c}</th>`).join('')}<th>${esc(T('Fiyat'))}</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="in-legend small"><span class="tier t3"></span>${esc(T('rahat deler'))} <span class="tier t2"></span>${esc(T('deler'))} <span class="tier t1"></span>${esc(T('zor'))} <span class="tier t0"></span>${esc(T('neredeyse hiç'))}
      <span class="muted">— ${esc(T('kaba tahmin: penetrasyon − sınıf×10; zırhın dayanıklılığı ve şans da etkiler.'))}</span></div>`;
}

function sessionTabHtml() {
  return `<div class="in-session" data-session-panel>${typeof sessionHtml === 'function' ? sessionHtml() : ''}</div>
    <div class="in-alerts muted small">${esc(T('Sesli uyarılar (maç bulundu, raid başladı, süre, flea satışı, sigorta) Ayarlar → Genel’de.'))} <button data-opensettings="1">${esc(T('Ayarları aç'))}</button></div>
    <div class="muted small">${esc(T('Kuyruk süresi, sunucu, ping ve flea satışları oyunun log dosyalarından okunur. Raid sonucu (hayatta kaldın/öldün) ve çıkış adı loglara yazılmadığı için gösterilemez.'))}</div>`;
}

async function renderIntel() {
  const root = $('page-intel');
  if (!root) return;
  const tabs = [
    ['session', T('Oturum')],
    ['bosses', T('Bosslar')],
    ['ammo', T('Mermi tablosu')],
  ];
  const head = `<div class="in-tabs">${tabs.map(([k, l]) => `<button data-intab="${k}" class="${intel.tab === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
  let body = '';
  if (intel.tab === 'session') body = setupWarnHtml('logs') + sessionTabHtml();
  else if (!intel.data) {
    body = intel.error ? `<div class="err">${esc(T('Veri yüklenemedi: {e}', { e: intel.error }))} <button data-retry="intel">${esc(T('Tekrar dene'))}</button></div>` : `<div class="muted">${esc(T('Yükleniyor…'))}</div>`;
    if (!intel.error) loadIntel(false).then(() => intel.tab !== 'session' && renderIntel());
  } else {
    body = intel.tab === 'bosses' ? bossesHtml() : ammoHtml();
    // item database for the price column (in the background on first open)
    if (intel.tab === 'ammo' && typeof idb !== 'undefined' && !idb.data && !idb.error && typeof loadItemDb === 'function') loadItemDb(false).then(() => intel.tab === 'ammo' && renderIntel());
  }
  root.innerHTML = `<div class="in-wrap">${head}<div class="in-body">${body}</div></div>`;
  if (intel.tab === 'session' && typeof wireAlertOptions === 'function') wireAlertOptions(root);
}

function initIntel() {
  const root = $('page-intel');
  if (!root) return;
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-intab],[data-bmap],[data-asort]');
    if (!t) return;
    if (t.dataset.intab) {
      intel.tab = t.dataset.intab;
      localStorage.setItem('intelTab', intel.tab);
    } else if (t.dataset.bmap) intel.bossMap = t.dataset.bmap;
    else if (t.dataset.asort) {
      intel.sort = t.dataset.asort;
      localStorage.setItem('intelSort', intel.sort);
    }
    renderIntel();
  });
  root.addEventListener('change', (e) => {
    if (e.target.id === 'inCaliber') {
      intel.caliber = e.target.value;
      localStorage.setItem('intelCaliber', intel.caliber);
      renderIntel();
    }
  });
}
