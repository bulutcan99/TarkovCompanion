'use strict';
/* global tq, $, esc, IS_MAIN, toast, T, LANG, LOCALE, fmtNum */
// Wipe istatistikleri (İSTEĞE BAĞLI): tarkov.dev'in herkese açık oyuncu profili.
// Hesap kimliği sadece kullanıcı izin kutusunu işaretleyip "Getir" derse gönderilir.

const pst = { cfg: null, data: null, busy: false };

// BSG sayaçları: [{Key:[...], Value}] — anahtar dizisine göre bul
function pstCounter(items, ...key) {
  const k = key.join('|').toLowerCase();
  const it = (items || []).find((x) => (x.Key || x.key || []).join('|').toLowerCase() === k);
  return it ? +(it.Value ?? it.value ?? 0) : null;
}
function pstSummary(p) {
  const eft = p?.pmcStats?.eft || p?.pmcStats || {};
  const items = eft.overAllCounters?.Items || eft.overAllCounters?.items || [];
  const raids = pstCounter(items, 'Sessions', 'Pmc');
  const survived = pstCounter(items, 'ExitStatus', 'Survived', 'Pmc');
  const kills = pstCounter(items, 'Kills');
  const deaths = pstCounter(items, 'Deaths');
  const streak = pstCounter(items, 'LongestWinStreak', 'Pmc');
  const info = p?.info || {};
  return {
    name: info.nickname || null,
    side: info.side || null,
    xp: info.experience ?? null,
    prestige: info.prestigeLevel ?? null,
    raids,
    survived,
    kills,
    deaths,
    streak,
    time: eft.totalInGameTime ?? null,
    updated: p?.updated || null,
  };
}
const pstN = (v) => (v == null ? '—' : fmtNum(v));

function renderStatsBox() {
  const box = $('statsBox');
  if (!box || !pst.cfg) return;
  const c = pst.cfg;
  if (!c.consent || !c.aid) {
    box.innerHTML = `<details class="stats-opt"><summary>${T('Wipe istatistikleri (isteğe bağlı)')}</summary>
      <p class="muted">${T("Raid sayın, hayatta kalma oranın, K/D gibi bilgiler loglarda yok; tarkov.dev'in herkese açık oyuncu profilinden alınabilir.")}
      ${T("Bunun için <b>hesap kimliğin</b> tarkov.dev'e gönderilir. İzin vermezsen hiçbir şey gönderilmez.")}</p>
      <div class="line"><input type="text" id="pstAid" placeholder="${esc(T('Hesap kimliği (sayı)'))}" value="${esc(c.aid || '')}" style="width:170px"/>
        <button id="pstFind">${T('Loglardan bul')}</button></div>
      <label class="check"><input type="checkbox" id="pstConsent"/> ${T("Hesap kimliğimin tarkov.dev'e gönderilmesine izin veriyorum")}</label>
      <div class="line"><button id="pstSave" class="primary">${T('Kaydet ve getir')}</button></div></details>`;
    return;
  }
  if (!pst.data) {
    box.innerHTML = `<div class="stats-row muted">${T('Wipe istatistikleri yükleniyor…')}</div>`;
    return;
  }
  if (pst.data.error) {
    box.innerHTML = `<div class="stats-row"><span class="bad">${T('İstatistik alınamadı: {err}', { err: esc(pst.data.error) })}</span> <button id="pstRetry">${T('Tekrar dene')}</button> <button id="pstOff">${T('İzni kaldır')}</button></div>`;
    return;
  }
  const s = pstSummary(pst.data.profile);
  const sr = s.raids ? Math.round(((s.survived || 0) / s.raids) * 100) : null;
  const kd = s.deaths ? (s.kills / s.deaths).toFixed(2) : s.kills != null ? String(s.kills) : null;
  const hrs = s.time != null ? Math.round(s.time / 3600) : null;
  const tile = (v, l) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;
  box.innerHTML = `<div class="stats-row"><b>${esc(s.name || T('Profil'))}</b> <span class="muted">${esc(pst.data.mode === 'pve' ? 'PvE' : 'PvP')}${s.updated ? ' · ' + esc(T('tarkov.dev güncelleme: {date}', { date: new Date(s.updated).toLocaleDateString(LOCALE) })) : ''}</span>
      <span class="sb-gap"></span><button id="pstRetry" title="${esc(T('Yenile'))}">↻</button> <button id="pstOff" title="${esc(T('Bundan sonra gönderme'))}">${T('İzni kaldır')}</button></div>
    <div class="raid-stats">${tile(pstN(s.raids), T('raid (PMC)'))}${tile(sr != null ? (LANG === 'tr' ? '%' + sr : sr + '%') : '—', T('hayatta kalma'))}${tile(kd ?? '—', 'K/D')}${tile(pstN(s.kills), T('kill'))}${tile(pstN(s.streak), T('en uzun seri'))}${tile(hrs != null ? T('{n} sa', { n: fmtNum(hrs) }) : '—', T('oyun süresi'))}</div>`;
}

async function loadStats(force) {
  if (pst.busy) return;
  pst.busy = true;
  pst.data = null;
  renderStatsBox();
  pst.data = await tq.statsGet({ force }).catch((e) => ({ error: e.message }));
  pst.busy = false;
  renderStatsBox();
}

async function initStats() {
  if (!IS_MAIN || !$('statsBox')) return;
  pst.cfg = await tq.statsSettings();
  renderStatsBox();
  if (pst.cfg.consent && pst.cfg.aid) loadStats(false);
  $('statsBox').onclick = async (e) => {
    const id = e.target.id;
    if (id === 'pstFind') {
      const r = await tq.statsFindAid();
      if (r.aid) {
        $('pstAid').value = r.aid;
        toast(T('Hesap kimliği loglarda bulundu (henüz hiçbir yere gönderilmedi)'), { type: 'ok' });
      } else toast(T('Loglarda hesap kimliği bulunamadı'), { type: 'err' });
    } else if (id === 'pstSave') {
      if (!$('pstConsent').checked) return toast(T('Göndermek için izin kutusunu işaretle'), { type: 'err' });
      pst.cfg = await tq.statsSettings({ aid: $('pstAid').value, consent: true });
      if (!pst.cfg.aid) return toast(T('Hesap kimliği geçersiz'), { type: 'err' });
      loadStats(true);
    } else if (id === 'pstRetry') loadStats(true);
    else if (id === 'pstOff') {
      pst.cfg = await tq.statsSettings({ aid: pst.cfg.aid, consent: false });
      pst.data = null;
      renderStatsBox();
      toast(T('İzin kaldırıldı: hesap kimliği artık gönderilmeyecek'), { type: 'ok' });
    }
  };
}
initStats();
