'use strict';
/* global tq, state, $, esc, toast, page, T, LOCALE, modal, showPage */
// Season page: the current PvP season's rules and its personal modifiers, with a point planner.
// Data: tarkov.dev (json.tarkov.dev/pvp-season/season + its translation file). The point rule: you start at 0,
// negative modifiers give points, positive ones cost points, and the total can't go below 0.

const sea = {
  data: null,
  loading: null,
  error: null,
  filter: localStorage.getItem('seaFilter') || 'all', // all | pos | neg | picked
};
// Saved builds per season: { [seasonId]: { current: [perk ids], saved: [{ name, ids }] } }
const seaStore = JSON.parse(localStorage.getItem('seasonBuilds') || '{}');
const seaSave = () => localStorage.setItem('seasonBuilds', JSON.stringify(seaStore));
function seaBuild() {
  const id = sea.data?.id || '?';
  return (seaStore[id] ||= { current: [], saved: [] });
}

function loadSeason(force) {
  if (sea.loading) return sea.loading;
  sea.loading = tq
    .getSeasonPerks({ force })
    .then((d) => ((sea.data = d), (sea.error = null)))
    .catch((e) => (sea.error = e.message))
    .finally(() => {
      sea.loading = null;
      if (page.current === 'season') renderSeason();
    });
  return sea.loading;
}

const seaById = () => new Map((sea.data?.personal || []).map((p) => [p.id, p]));
// Points of a set of perk ids: gained (negative modifiers), spent (positive modifiers), balance
function seaPoints(ids) {
  const by = seaById();
  let gain = 0, spend = 0;
  for (const id of ids) {
    const p = by.get(id)?.points || 0;
    if (p > 0) gain += p;
    else spend -= p;
  }
  return { gain, spend, balance: gain - spend };
}
// A perk that can't be added: it excludes, or is excluded by, one already picked
function seaBlockedBy(p, ids) {
  const by = seaById();
  for (const id of ids) {
    if (id === p.id) continue;
    if (p.exclusive.includes(id) || by.get(id)?.exclusive.includes(p.id)) return by.get(id);
  }
  return null;
}

// Description lines from the data (it uses line breaks for separate effects)
const seaDesc = (d) => esc(d || '').replace(/\n/g, '<br>');
function seaPerkHtml(p, ids) {
  const on = ids.includes(p.id);
  const block = on ? null : seaBlockedBy(p, ids);
  const pts = p.points || 0;
  const kind = pts < 0 ? 'pos' : 'neg';
  return `<button class="sea-perk ${kind}${on ? ' on' : ''}${block ? ' blocked' : ''}" data-seaperk="${esc(p.id)}" aria-pressed="${on}"
      title="${block ? esc(T('{name} ile birlikte seçilemez', { name: block.name })) : ''}">
    ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy" width="40" height="40">` : '<span class="sea-noimg"></span>'}
    <span class="sea-txt"><b>${esc(p.name)}</b><span class="muted small">${seaDesc(p.description)}</span>
      ${p.exclusive.length ? `<span class="sea-ex small">${T('Birlikte seçilemez: {list}', { list: esc(p.exclusive.map((id) => seaById().get(id)?.name || '?').join(', ')) })}</span>` : ''}</span>
    <span class="sea-pts" aria-label="${esc(pts < 0 ? T('{n} puan harcar', { n: -pts }) : T('{n} puan kazandırır', { n: pts }))}">${pts < 0 ? '−' + -pts : '+' + pts}</span>
  </button>`;
}

function renderSeason() {
  const el = $('page-season');
  if (!el) return;
  if (!sea.data) {
    if (!sea.loading && !sea.error) loadSeason(false);
    el.innerHTML = `<div class="sea-wrap"><h2>${T('Sezon')}</h2>${
      sea.error
        ? `<p class="bad">${T('Sezon verisi alınamadı: {err}', { err: esc(sea.error) })}</p><button data-searetry="1">${T('Tekrar dene')}</button>`
        : `<p class="muted">${T('Yükleniyor…')}</p>`
    }</div>`;
    return;
  }
  const d = sea.data;
  const b = seaBuild();
  const ids = b.current.filter((id) => seaById().has(id));
  const pt = seaPoints(ids);
  const now = Date.now();
  const left = d.end ? d.end - now : 0;
  const fmt = (ms) => new Date(ms).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
  const personal = [...d.personal].sort((x, y) => (x.points || 0) - (y.points || 0));
  const shown = personal.filter((p) =>
    sea.filter === 'pos' ? (p.points || 0) < 0 : sea.filter === 'neg' ? (p.points || 0) > 0 : sea.filter === 'picked' ? ids.includes(p.id) : true
  );
  const F = [['all', T('Hepsi')], ['pos', T('Olumlu')], ['neg', T('Olumsuz')], ['picked', T('Seçtiklerim')]];
  el.innerHTML = `<div class="sea-wrap">
    <div class="sea-head">
      <div><h2>${esc(d.name)}</h2>
        <div class="muted small">${d.start ? fmt(d.start) : ''}${d.end ? ' – ' + fmt(d.end) : ''}${left > 0 ? ' · ' + T('{d} gün kaldı', { d: Math.floor(left / 864e5) }) : ''}</div></div>
      ${state.mode !== 'pvp-season' ? `<p class="muted small sea-mode">${T('Modifier\'lar yalnızca PvP Season modunda geçerli. Şu anki mod: {mode}.', { mode: esc(typeof MODE_TR !== 'undefined' ? MODE_TR[state.mode] || state.mode : state.mode) })}</p>` : ''}
    </div>
    <section class="ov-box">
      <div class="label">${T('Sezonun kuralları (herkes için)')}</div>
      <div class="sea-rules">${d.common
        .map((p) => `<div class="sea-rule">${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy" width="32" height="32">` : ''}<div><b>${esc(p.name)}</b><div class="muted small">${seaDesc(p.description)}</div></div></div>`)
        .join('')}</div>
    </section>
    <section class="ov-box">
      <div class="sea-planbar">
        <div class="label">${T('Kişisel modifier\'lar')}</div>
        <div class="sea-sum ${pt.balance < 0 ? 'bad' : ''}" aria-live="polite">
          <span>${T('Kazanılan')} <b>+${pt.gain}</b></span><span>${T('Harcanan')} <b>−${pt.spend}</b></span>
          <span>${T('Kalan')} <b>${pt.balance}</b></span></div>
        <div class="tabs seg">${F.map(([k, l]) => `<button data-seaf="${k}" class="${sea.filter === k ? 'active' : ''}">${l}</button>`).join('')}</div>
      </div>
      <p class="muted small">${T('Puan sıfırdan başlar. Olumsuz modifier\'lar puan kazandırır, olumlu olanlar harcar; kalan puan sıfırın altına inemez. Tıkla: seç ya da bırak.')}${
        pt.balance < 0 ? ` <b class="bad">${T('Bu yapı {n} puan eksik: bir olumlu modifier\'ı bırak ya da bir olumsuz ekle.', { n: -pt.balance })}</b>` : ''
      }</p>
      <div class="sea-perks">${shown.map((p) => seaPerkHtml(p, ids)).join('') || `<p class="muted">${T('Seçili modifier yok.')}</p>`}</div>
      <div class="sea-builds">
        <button data-seab="clear" ${ids.length ? '' : 'disabled'}>${T('Temizle')}</button>
        <button data-seab="save" ${ids.length ? '' : 'disabled'}>${T('Yapıyı kaydet…')}</button>
        <button data-seab="copy" ${ids.length ? '' : 'disabled'}>${T('Kodu kopyala')}</button>
        <button data-seab="paste">${T('Koddan yükle…')}</button>
        ${b.saved.map((s, i) => `<span class="sea-saved"><button data-seaload="${i}" title="${esc(T('Yükle'))}">${esc(s.name)} · ${seaPoints(s.ids).balance}</button><button data-seadel="${i}" class="sea-x" aria-label="${esc(T('Sil: {name}', { name: s.name }))}">✕</button></span>`).join('')}
      </div>
    </section>
    <p class="muted small">${T('Veri: tarkov.dev. Sezon başlamadan önce puanlar ve etkiler değişebilir; yeni sezon tarkov.dev\'e gelince bu sayfa kendiliğinden güncellenir.')}</p>
  </div>`;
}

// Share code: the picked perks' ids, short (last 8 hex characters each), with the season's
const seaCode = (ids) => `TC-S:${(sea.data.id || '').slice(-8)}:${ids.map((id) => id.slice(-8)).join('.')}`;
function seaFromCode(code) {
  const m = /^TC-S:([0-9a-f]*):([0-9a-f.]*)$/i.exec(code.trim());
  if (!m) return null;
  const all = sea.data.personal;
  return m[2]
    .split('.')
    .filter(Boolean)
    .map((s) => all.find((p) => p.id.endsWith(s.toLowerCase()))?.id)
    .filter(Boolean);
}

async function askText(title, label, value = '') {
  const c = await modal(title, `<div class="field"><label for="seaAsk">${esc(label)}</label><input type="text" id="seaAsk" value="${esc(value)}" autocomplete="off" data-enter="1"></div>`, [
    { id: 'cancel', label: T('Vazgeç') },
    { id: 'ok', label: T('Tamam'), primary: true },
  ]);
  return c === 'ok' ? ($('seaAsk')?.value || '').trim() : null;
}

function wireSeason() {
  const el = $('page-season');
  if (!el) return;
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.searetry) return (sea.error = null), renderSeason();
    if (t.dataset.seaf) return (sea.filter = t.dataset.seaf), localStorage.setItem('seaFilter', sea.filter), renderSeason();
    const b = seaBuild();
    if (t.dataset.seaperk) {
      const id = t.dataset.seaperk;
      const p = seaById().get(id);
      if (b.current.includes(id)) b.current = b.current.filter((x) => x !== id);
      else {
        const block = seaBlockedBy(p, b.current);
        if (block) return toast(T('{a} ile {b} birlikte seçilemez', { a: p.name, b: block.name }), { type: 'err', ms: 3000 });
        b.current.push(id);
      }
      seaSave();
      return renderSeason();
    }
    const act = t.dataset.seab;
    if (act === 'clear') (b.current = []), seaSave(), renderSeason();
    else if (act === 'copy')
      navigator.clipboard.writeText(seaCode(b.current)).then(() => toast(T('Yapı kodu kopyalandı'), { type: 'ok', ms: 2000 }));
    else if (act === 'save') {
      const name = await askText(T('Yapıyı kaydet'), T('Ad'), T('Yapı {n}', { n: b.saved.length + 1 }));
      if (name) b.saved.push({ name: name.slice(0, 40), ids: [...b.current] }), seaSave(), renderSeason();
    } else if (act === 'paste') {
      const code = await askText(T('Koddan yükle'), T('Yapı kodu (TC-S:…)'));
      if (code == null) return;
      const ids = seaFromCode(code);
      if (!ids) return toast(T('Bu bir yapı kodu değil'), { type: 'err' });
      b.current = ids;
      seaSave();
      renderSeason();
    }
    if (t.dataset.seaload) (b.current = [...b.saved[+t.dataset.seaload].ids]), seaSave(), renderSeason();
    if (t.dataset.seadel) b.saved.splice(+t.dataset.seadel, 1), seaSave(), renderSeason();
  });
}
wireSeason();

// Overview: the picked build in one line (Season mode)
function seasonBuildLine() {
  if (!sea.data) {
    if (!sea.loading && !sea.error) loadSeason(false).then(() => page.current === 'overview' && typeof renderOverview === 'function' && renderOverview());
    return '';
  }
  const ids = seaBuild().current.filter((id) => seaById().has(id));
  if (!ids.length) return `<p class="muted small"><a href="#" data-seago="1">${T('Modifier planla')}</a></p>`;
  const pt = seaPoints(ids);
  return `<p class="small">${T('Yapın: {n} modifier · kalan puan {b}', { n: ids.length, b: pt.balance })} · <a href="#" data-seago="1">${T('Düzenle')}</a></p>`;
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-seago]')) return;
  e.preventDefault();
  showPage('season');
});
