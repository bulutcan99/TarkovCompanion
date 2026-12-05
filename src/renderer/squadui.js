'use strict';
/* global L, tq, $, esc, state, map, pos, screenHeading, modal, toast, IS_MAIN, VIEW, idb, needsOf, haveOf, gotOf, itemOf, itemImg, renderPlanner, loadItemDb, T */
// Squad UI: create / join / leave, show squad mates on the map, merge the squad's item needs.

const sq = { st: null, layer: null, layerMap: null };

function sqOthers() {
  const st = sq.st;
  if (!st || st.role === 'off') return [];
  return st.members.filter((m) => m.id !== st.selfId);
}

// Squad mates on the map: coloured arrow + name + how long ago the position was
function sqDraw() {
  if (typeof map === 'undefined' || !map) return;
  if (sq.layer && sq.layerMap === map) sq.layer.clearLayers();
  else {
    sq.layer = L.layerGroup().addTo(map);
    sq.layerMap = map;
  }
  for (const m of sqOthers()) {
    if (m.map !== state.currentMap || !m.pos) continue;
    const yaw = ((m.yaw ?? 0) * Math.PI) / 180;
    let deg = 0;
    try {
      deg = screenHeading(map, { position: m.pos, forward: { x: Math.sin(yaw), z: Math.cos(yaw) } });
    } catch {}
    const age = m.posAt ? Math.round((Date.now() - m.posAt) / 60000) : null;
    const ic = L.divIcon({
      className: 'sq-mk',
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      html: `<svg width="30" height="30" viewBox="-15 -15 30 30" style="transform:rotate(${deg}deg)"><circle r="6" fill="${m.color}" stroke="#111" stroke-width="2"/><path d="M 14 0 L 4 -6 L 6 0 L 4 6 Z" fill="${m.color}" stroke="#111" stroke-width="1.2"/></svg>`,
    });
    L.marker(pos(m.pos), { icon: ic, pane: 'player', interactive: false })
      .bindTooltip(`${esc(m.name)}${age != null ? ` · ${age < 1 ? T('şimdi') : T('{n} dk', { n: age })}` : ''}`, { permanent: true, direction: 'top', className: 'tt-squad', offset: [0, -10] })
      .addTo(sq.layer);
  }
}

function sqRenderBtn() {
  const b = $('ovSquad');
  if (!b) return;
  const st = sq.st;
  const n = st && st.role !== 'off' ? st.members.length : 0;
  b.classList.toggle('on', !!n);
  b.textContent = n ? T('Ekip · {n}', { n }) : T('Ekip');
  b.title = st?.role === 'host' ? T('Ekibi sen kurdun') : st?.role === 'member' ? (st.connected ? T('Ekibe bağlısın') : T('Ekibe bağlanılıyor…')) : T('Ekip: arkadaşlarınla konum ve eşya ihtiyacı paylaş');
}

// Squad needs (excluding yours): item → [{name, count}]
function sqTeamNeeds() {
  const out = new Map();
  for (const m of sqOthers()) for (const n of m.needs || []) {
    if (!out.has(n.id)) out.set(n.id, []);
    out.get(n.id).push({ name: m.name, n: n.n, fir: n.fir, color: m.color });
  }
  return out;
}
// Row added to the item details (called by items.js itemDetailHtml)
function sqNeedLine(id) {
  const l = sqTeamNeeds().get(id);
  if (!l) return '';
  return `<div class="sq-need"><b>${T('Ekipte gereken:')}</b> ${l.map((x) => `<span style="color:${x.color}">${esc(x.name)} ${x.n}${x.fir ? ' FiR' : ''}</span>`).join(' · ')}</div>`;
}

// Report your own needs to the main process (goes to the squad if sharing is on)
let sqNeedsTimer = null;
function sqPushNeeds() {
  if (!IS_MAIN || typeof idb === 'undefined' || !idb.data) return;
  clearTimeout(sqNeedsTimer);
  sqNeedsTimer = setTimeout(() => {
    const list = [];
    for (const id of Object.keys(idb.data.uses)) {
      const n = needsOf(id);
      const left = n.total - gotOf(id, n);
      if (left > 0) list.push({ id, n: left, fir: n.fir > 0 });
    }
    list.sort((a, b) => b.n - a.n);
    tq.squadNeeds(list.slice(0, 400));
  }, 1500);
}

// Report my active quests and remaining objectives to the main process (for the squad raid plan)
let sqQuestTimer = null;
function sqPushQuests() {
  if (!IS_MAIN || !state.tasks?.length) return;
  clearTimeout(sqQuestTimer);
  sqQuestTimer = setTimeout(() => {
    const list = [];
    for (const t of state.tasks) {
      if (state.progress.quests[t.id]?.status !== 'started') continue;
      list.push({ id: t.id, left: (t.objectives || []).filter((o) => !state.progress.objectives[o.id]).map((o) => o.id) });
    }
    tq.squadQuests(list.slice(0, 80));
  }, 1500);
}

// Section added to the raid plan: squad mates' remaining objectives on this map.
// Shared quests (also active for you) come first, with a "shared" label.
function sqTeamPlanHtml(m) {
  const others = sqOthers().filter((x) => x.quests?.length);
  if (!others.length) return '';
  const rows = [];
  for (const mem of others) {
    for (const q of mem.quests) {
      const t = state.taskById?.get(q.id);
      if (!t) continue;
      const mine = state.progress.quests[q.id]?.status === 'started';
      for (const oid of q.left) {
        const o = (t.objectives || []).find((x) => x.id === oid);
        if (!o) continue;
        const here = (o.maps || []).some((x) => x.normalizedName === m) || (o.places || []).some((p) => p.map === m) || (!o.maps?.length && t.map?.normalizedName === m);
        if (here) rows.push({ mem, t, o, mine, onMap: (o.places || []).some((p) => p.map === m) });
      }
    }
  }
  if (!rows.length) return `<h4>${T('Ekip')}</h4><p class="muted small">${T('Ekip arkadaşlarının bu haritada hedefi yok.')}</p>`;
  rows.sort((a, b) => b.mine - a.mine);
  const n = new Set(rows.map((r) => r.mem.id)).size;
  return (
    `<h4>${T('Ekip · {n} kişinin {k} hedefi', { n, k: rows.length })}</h4>` +
    rows
      .slice(0, 12)
      .map(
        (r) =>
          `<div class="pl-obj sq-obj" ${r.onMap ? `data-goto="${esc(r.o.id)}" data-sq="1"` : ''}><i style="background:${r.mem.color}"></i>${esc(r.o.description)}<small>${esc(r.mem.name)} · ${esc(r.t.name)}${r.mine ? ` · <b class="ok">${T('ortak')}</b>` : ''}${r.onMap ? ' · ' + T('haritada göster') : ''}</small></div>`
      )
      .join('') +
    (rows.length > 12 ? `<p class="muted small">${T('+{n} hedef daha', { n: rows.length - 12 })}</p>` : '')
  );
}

function sqBody(st, prof) {
  const profile = `<div class="field"><label>${T('Takma adın (ekipte görünen)')}</label><input type="text" id="sqName" maxlength="24" value="${esc(prof.name || '')}" placeholder="${esc(T('ör. Kartal'))}"/></div>
    <label class="check"><input type="checkbox" id="sqNeeds" ${prof.shareNeeds ? 'checked' : ''}/> ${T('Gereken eşya listemi ekiple paylaş')}</label>
    <label class="check"><input type="checkbox" id="sqQuests" ${prof.shareQuests !== false ? 'checked' : ''}/> ${T('Aktif görevlerimi ekiple paylaş (ekip raid planı)')}</label>`;
  const members = st.members.length
    ? `<ul class="sq-list">${st.members
        .map((m) => `<li><i style="background:${m.color}"></i><b>${esc(m.name)}</b>${m.id === st.selfId ? ` <span class="muted">${T('(sen)')}</span>` : ''}<span class="muted">${m.map ? ' · ' + esc(m.map) : ''}${m.posAt ? ' · ' + T('konum {n} dk önce', { n: Math.max(0, Math.round((Date.now() - m.posAt) / 60000)) }) : ''}</span></li>`)
        .join('')}</ul>`
    : '';
  const team = sqTeamNeeds();
  const teamHtml = team.size
    ? `<details><summary>${T('Ekibin gereken eşyaları ({n})', { n: team.size })}</summary><ul class="sq-needs">${[...team.entries()]
        .sort((a, b) => b[1].reduce((s, x) => s + x.n, 0) - a[1].reduce((s, x) => s + x.n, 0))
        .slice(0, 150)
        .map(([id, l]) => `<li>${itemOf(id) ? itemImg(id, 'ic') : ''}<span class="nm">${esc(itemOf(id)?.name || id)}</span><span>${l.map((x) => `<span style="color:${x.color}">${esc(x.name)} ${x.n}</span>`).join(' · ')}</span></li>`)
        .join('')}</ul></details>`
    : '';
  if (st.role === 'off')
    return `${profile}
      <div class="sq-choose">
        <div class="sq-card"><h3>${T('Ekip kur')}</h3><p class="muted">${T('Bu bilgisayar ekibin merkezi olur. Sana bir kod verilir, arkadaşların onunla katılır.')}</p></div>
        <div class="sq-card"><h3>${T('Ekibe katıl')}</h3><input type="text" id="sqCode" placeholder="TYS1-…" spellcheck="false"/></div>
      </div>
      <p class="muted small">${T('Dış sunucu yok. Aynı ev ağında doğrudan çalışır. Farklı evlerdeyseniz ücretsiz bir VPN (Radmin VPN, ZeroTier, Tailscale) kurun ya da kuran kişi modeminde {port} portunu yönlendirsin.', { port: 8766 })} ${T('Paylaşılan: takma ad, harita, son konum ve yön')}${prof.shareNeeds ? ', ' + T('gereken eşyalar') : ''}${prof.shareQuests !== false ? ', ' + T('aktif görevler') : ''}.</p>
      ${st.error ? `<p class="bad">${esc(st.error)}</p>` : ''}`;
  const codes =
    st.role === 'host'
      ? `<div class="field"><label>${T('Katılım kodu (arkadaşına gönder)')}</label>${st.codes
          .map((c) => `<div class="line sq-code"><code>${esc(c.code)}</code><button data-copy="${esc(c.code)}">${T('Kopyala')}</button><span class="muted small">${esc(c.name)}${c.vpn ? ' · VPN' : ''}</span></div>`)
          .join('')}<p class="muted small">${T('Windows Güvenlik Duvarı sorarsa izin ver. Birden çok kod varsa arkadaşınla aynı ağdakini (VPN kullanıyorsanız VPN olanı) gönder.')}</p></div>`
      : `<p>${st.connected ? '✓ ' + T('Ekibe bağlısın.') : T('Bağlanılıyor…')} ${st.error ? `<span class="bad">${esc(st.error)}</span>` : ''}</p>`;
  return `${profile}${codes}<div class="field"><label>${T('Ekip ({n}/{max})', { n: st.members.length, max: st.max })}</label>${members || `<p class="muted">${T('Henüz kimse yok.')}</p>`}</div>${teamHtml}`;
}

async function openSquad() {
  for (;;) {
    const st = await tq.squadState();
    const prof = await tq.squadProfileGet();
    sq.st = st;
    const buttons =
      st.role === 'off'
        ? [{ id: 'close', label: T('Kapat') }, { id: 'join', label: T('Katıl') }, { id: 'host', label: T('Ekip kur'), primary: true }]
        : [{ id: 'leave', label: st.role === 'host' ? T('Ekibi kapat') : T('Ekipten ayrıl') }, { id: 'close', label: T('Tamam'), primary: true }];
    const p = modal(T('Ekip'), sqBody(st, prof), buttons);
    $('sqCode')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') document.querySelector('#modalButtons [data-choice="join"]')?.click();
    });
    $('modalBody').onclick = (e) => {
      const c = e.target.dataset.copy;
      if (!c) return;
      navigator.clipboard
        .writeText(c)
        .then(() => toast(T('Kod kopyalandı'), { type: 'ok', ms: 2000 }))
        .catch(() => toast(T('Kopyalanamadı; kodu seçip Ctrl+C ile kopyala.'), { type: 'err' }));
    };
    const choice = await p;
    $('modalBody').onclick = null;
    const name = $('sqName')?.value.trim() || '';
    const shareNeeds = !!$('sqNeeds')?.checked;
    const shareQuests = !!$('sqQuests')?.checked;
    if (choice !== null) await tq.squadProfile({ name, shareNeeds, shareQuests });
    if (shareNeeds) sqPushNeeds();
    if (shareQuests) sqPushQuests();
    if (choice === 'host') {
      const r = await tq.squadHost();
      if (r.error) toast(T('Ekip kurulamadı: {err}', { err: r.error }), { type: 'err' });
      continue;
    }
    if (choice === 'join') {
      const r = await tq.squadJoin($('sqCode')?.value || '');
      if (r.error) toast(r.error, { type: 'err' });
      continue;
    }
    if (choice === 'leave') {
      await tq.squadLeave();
      continue;
    }
    return;
  }
}

function initSquadUi() {
  tq.onSquad((st) => {
    const before = new Set(sqOthers().map((m) => m.id));
    sq.st = st;
    sqDraw();
    sqRenderBtn();
    if (IS_MAIN && typeof renderPlanner === 'function') renderPlanner();
    if (IS_MAIN)
      for (const m of sqOthers()) if (!before.has(m.id) && before.size + 1 > 0 && sq.ready) toast(T('{name} ekibe katıldı', { name: m.name }), { type: 'info' });
    sq.ready = true;
  });
  tq.squadState().then((st) => {
    sq.st = st;
    sqDraw();
    sqRenderBtn();
    sq.ready = true;
  });
  if (IS_MAIN) {
    $('ovSquad')?.addEventListener('click', () => openSquad().catch((e) => toast(T('Pencere açılamadı: {err}', { err: e?.message || String(e) }), { type: 'err' })));
    if (typeof loadItemDb === 'function') loadItemDb(false).then(sqPushNeeds);
    tq.onProgress(() => {
      sqPushNeeds();
      sqPushQuests();
    });
    // once, when quests have loaded
    const waitTasks = setInterval(() => {
      if (!state.tasks?.length) return;
      clearInterval(waitTasks);
      sqPushQuests();
    }, 2000);
  }
  // keep squad mates' "x min ago" text up to date
  setInterval(sqDraw, 30000);
}
initSquadUi();
