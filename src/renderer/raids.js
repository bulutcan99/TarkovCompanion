'use strict';
/* global tq, state, $, esc, page, IS_MAIN, MODE_TR, T, LOCALE */
// Raid history page: raids extracted from the logs (map, mode, start, duration) and simple statistics.
// Outcome (survived/died), kills and XP aren't in the game's logs; they aren't shown.

const rs = {
  data: null, // { raids, current, mode }
  loading: null,
  scope: localStorage.getItem('raidScope') || 'mode', // mode | all
  period: localStorage.getItem('raidPeriod') || '30', // 7 | 30 | all
};

const toMs = (s) => (s ? new Date(s.replace(' ', 'T')).getTime() : NaN);
const durMs = (r) => {
  const a = toMs(r.start);
  const b = toMs(r.end);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? b - a : null;
};
function fmtDur(ms) {
  if (ms == null) return '?';
  const m = Math.round(ms / 60000);
  if (m < 60) return T('{n} dk', { n: m });
  return T('{h} sa {m} dk', { h: Math.floor(m / 60), m: m % 60 });
}
function mapName(r) {
  const m = state.apiMaps.find((x) => x.normalizedName === r.map) || state.apiMaps.find((x) => (x.nameId || '').toLowerCase() === (r.nameId || '').toLowerCase());
  return m?.name || r.map || r.nameId || '?';
}
const rCount = (n) => (n === 1 ? T('1 raid') : T('{n} raid', { n }));
const DAY_FMT = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });

async function loadRaids() {
  rs.loading ||= tq
    .getRaids()
    .then((d) => {
      rs.data = d;
      rs.error = null;
    })
    .catch((e) => (rs.error = e.message || String(e)))
    .finally(() => (rs.loading = null));
  return rs.loading;
}

function filteredRaids() {
  const mode = state.progress?.mode;
  const since = rs.period === 'all' ? 0 : Date.now() - Number(rs.period) * 86400000;
  return (rs.data?.raids || []).filter((r) => (rs.scope === 'all' || r.mode === mode) && toMs(r.start) >= since);
}

async function renderRaids() {
  if (!rs.data) {
    $('raidsBody').innerHTML = `<p class="muted">${T('Loglar okunuyor…')}</p>`;
    await loadRaids();
  }
  if (page.current !== 'raids') return;
  if (!rs.data) {
    $('raidsBody').innerHTML = `<p class="bad">${T('Raid geçmişi okunamadı: {err}', { err: esc(rs.error || '?') })} <button data-retry="raids">${T('Tekrar dene')}</button></p>`;
    return;
  }
  const list = filteredRaids();
  const modeTxt = rs.scope === 'all' ? T('tüm modlar') : MODE_TR[state.progress?.mode] || '';
  $('raidsStatus').textContent = `${rCount(list.length)} · ${modeTxt}`;

  const cur = rs.data.current;
  const curHtml = cur
    ? `<div class="card raid-now">${T("Şu an raid'de:")} <b>${esc(mapName(cur))}</b> · ${esc(MODE_TR[cur.mode] || '')} · <span data-since="${toMs(cur.start)}">${fmtDur(Date.now() - toMs(cur.start))}</span></div>`
    : '';

  if (!list.length) {
    $('raidsBody').innerHTML = `${curHtml}${setupWarnHtml('logs')}<div class="empty-card"><b>${T('Bu süzgeçte raid yok')}</b><span class="muted">${T("Bir raid'e girip çıktığında burada görünür. Raid'ler oyunun loglarından okunur; oyunun sildiği eski loglar geri gelmez, ama bu uygulama gördüğü raid'leri saklar.")}</span></div>`;
    return;
  }

  const timed = list.filter((r) => durMs(r) != null);
  const total = timed.reduce((s, r) => s + durMs(r), 0);
  const waits = list.map((r) => toMs(r.start) - toMs(r.queued)).filter((x) => Number.isFinite(x) && x >= 0 && x < 3600000);
  const byMap = new Map();
  for (const r of list) {
    const k = mapName(r);
    const e = byMap.get(k) || { name: k, n: 0, time: 0, timed: 0 };
    e.n++;
    const d = durMs(r);
    if (d != null) {
      e.time += d;
      e.timed++;
    }
    byMap.set(k, e);
  }
  const maps = [...byMap.values()].sort((a, b) => b.n - a.n || b.time - a.time);
  const maxN = maps[0].n;
  const days = new Set(list.map((r) => r.start.slice(0, 10))).size;

  const stats = `<div class="raid-stats">
    <div class="stat"><b>${list.length}</b><span>${T('raid')}</span></div>
    <div class="stat"><b>${timed.length ? fmtDur(total) : '?'}</b><span>${T("raid'de geçen süre")}</span></div>
    <div class="stat"><b>${timed.length ? fmtDur(total / timed.length) : '?'}</b><span>${T('ortalama raid')}</span></div>
    <div class="stat"><b>${waits.length ? fmtDur(waits.reduce((s, x) => s + x, 0) / waits.length) : '?'}</b><span>${T('ortalama bekleme + yükleme')}</span></div>
    <div class="stat"><b>${esc(maps[0].name)}</b><span>${T('en çok oynanan')}</span></div>
    <div class="stat"><b>${days}</b><span>${T('oynanan gün')}</span></div>
  </div>`;

  const mapTable = `<table class="raid-maps"><thead><tr><th>${T('Harita')}</th><th>${T('Raid')}</th><th></th><th>${T('Toplam süre')}</th><th>${T('Ortalama')}</th></tr></thead><tbody>
    ${maps
      .map(
        (m) => `<tr><td>${esc(m.name)}</td><td class="num">${m.n}</td><td class="bar"><i style="width:${Math.round((m.n / maxN) * 100)}%"></i></td>
        <td class="num">${m.timed ? fmtDur(m.time) : '?'}</td><td class="num">${m.timed ? fmtDur(m.time / m.timed) : '?'}</td></tr>`
      )
      .join('')}</tbody></table>`;

  // list by day
  const groups = new Map();
  for (const r of list) {
    const d = r.start.slice(0, 10);
    if (!groups.has(d)) groups.set(d, []);
    groups.get(d).push(r);
  }
  const rows = [...groups.entries()]
    .map(([d, rr]) => {
      const dayTotal = rr.reduce((s, r) => s + (durMs(r) || 0), 0);
      return `<h3 class="raid-day">${esc(DAY_FMT.format(new Date(d + 'T12:00:00')))} <span class="muted">· ${rCount(rr.length)} · ${fmtDur(dayTotal)}</span></h3>
      <table class="raid-list"><tbody>${rr
        .map((r) => {
          const note = [];
          if (r.transits > 0) note.push(T('geçiş {n}', { n: r.transits }));
          if (r.endReason === 'closed') note.push(T('bitişi bilinmiyor (oyun kapandı)'));
          if (r.endReason === 'next-raid') note.push(T('bitişi: sonraki harita yüklenmeye başladı'));
          return `<tr><td class="num">${esc(r.start.slice(11, 16))}${r.end ? '–' + esc(r.end.slice(11, 16)) : ''}</td>
            <td>${esc(mapName(r))}</td>
            ${rs.scope === 'all' ? `<td class="muted">${esc(MODE_TR[r.mode] || '?')}</td>` : ''}
            <td class="num">${fmtDur(durMs(r))}</td>
            <td class="muted">${esc(note.join(' · '))}</td></tr>`;
        })
        .join('')}</tbody></table>`;
    })
    .join('');

  $('raidsBody').innerHTML = `${curHtml}${stats}
    <h3>${T('Haritalar')}</h3>${mapTable}
    ${rows}
    <p class="muted raid-note">${T('Raid süresi: oyuncunun haritada belirdiği andan menüye dönüşe kadar. Sonuç (hayatta kaldın / öldün), kill ve XP oyunun loglarında yazmadığı için gösterilmiyor.')}</p>`;
}

setInterval(() => {
  if (page.current !== 'raids') return;
  for (const el of document.querySelectorAll('[data-since]')) el.textContent = fmtDur(Date.now() - +el.dataset.since);
}, 30000);

function wireRaids() {
  if (!IS_MAIN) return;
  $('raidScope').value = rs.scope;
  $('raidPeriod').value = rs.period;
  $('raidScope').onchange = (e) => {
    rs.scope = e.target.value;
    localStorage.setItem('raidScope', rs.scope);
    renderRaids();
  };
  $('raidPeriod').onchange = (e) => {
    rs.period = e.target.value;
    localStorage.setItem('raidPeriod', rs.period);
    renderRaids();
  };
  tq.onRaids((d) => {
    rs.data = d;
    if (page.current === 'raids') renderRaids();
  });
}
wireRaids();
