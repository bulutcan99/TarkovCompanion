'use strict';
/* global tq, T, LANG, LOCALE, fmtNum, esc, toast, IS_MAIN, VIEW, itemOf, $ */
// Game session (from logs): raid timer, queue time, server region, ping, flea sales, insurance.
// Audio alerts are generated on this computer with Windows' built-in speech engine (speechSynthesis); no internet needed.

const SES_DEFAULTS = { voice: true, matched: true, raidStart: true, timeLeft: true, flea: true, insurance: true, volume: 0.9 };
const ses = {
  data: null,
  opts: { ...SES_DEFAULTS, ...JSON.parse(localStorage.getItem('alerts') || '{}') },
  warned: new Set(), // remaining-time warnings already announced for this raid
  timer: null,
};
function sesSaveOpts() {
  localStorage.setItem('alerts', JSON.stringify(ses.opts));
}

// ---------- audio ----------
function sesVoice() {
  const vs = speechSynthesis.getVoices();
  const want = LANG === 'tr' ? /^tr/i : /^en/i;
  return vs.find((v) => want.test(v.lang) && /natural|online/i.test(v.name)) || vs.find((v) => want.test(v.lang)) || null;
}
function say(text) {
  if (!ses.opts.voice || typeof speechSynthesis === 'undefined') return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    const v = sesVoice();
    if (v) u.voice = v;
    u.lang = v?.lang || (LANG === 'tr' ? 'tr-TR' : 'en-US');
    u.volume = ses.opts.volume;
    u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch {}
}

// ---------- formatting ----------
const CITY = {
  fra: 'Frankfurt', ams: 'Amsterdam', lon: 'London', par: 'Paris', waw: 'Warsaw', hel: 'Helsinki', mdr: 'Madrid', mad: 'Madrid', mil: 'Milan',
  ist: 'Istanbul', sto: 'Stockholm', vie: 'Vienna', prg: 'Prague', buc: 'Bucharest', kie: 'Kyiv', msk: 'Moscow', spb: 'St Petersburg', nyc: 'New York',
  chi: 'Chicago', lax: 'Los Angeles', dal: 'Dallas', mia: 'Miami', sea: 'Seattle', atl: 'Atlanta', sjc: 'San Jose', den: 'Denver', tor: 'Toronto',
  mtl: 'Montreal', sao: 'São Paulo', sgp: 'Singapore', tok: 'Tokyo', tyo: 'Tokyo', hkg: 'Hong Kong', syd: 'Sydney', dxb: 'Dubai', jnb: 'Johannesburg', sel: 'Seoul',
};
function regionName(s) {
  if (!s?.country) return null;
  let country = s.country;
  try {
    country = new Intl.DisplayNames([LOCALE], { type: 'region' }).of(s.country) || s.country;
  } catch {}
  const city = CITY[s.city];
  return city ? `${city}, ${country}` : country;
}
const mmss = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
function payText(pay) {
  const p = pay || {};
  return [p.RUB ? `${fmtNum(p.RUB)} ₽` : '', p.USD ? `${fmtNum(p.USD)} $` : '', p.EUR ? `${fmtNum(p.EUR)} €` : ''].filter(Boolean).join(' + ');
}
const itemName = (id) => (typeof itemOf === 'function' && id ? itemOf(id)?.name : null) || T('bir eşya');

// ---------- raid timer ----------
function raidLeftMs() {
  const r = ses.data?.raid;
  if (!r?.endAt) return null;
  const left = r.endAt - Date.now();
  return left < -15 * 60e3 ? null : left; // too old (game closed, end not written): don't show
}
function sesTick() {
  const left = raidLeftMs();
  for (const el of document.querySelectorAll('[data-raid-timer]')) {
    if (left == null) {
      el.hidden = true;
      continue;
    }
    el.hidden = false;
    el.textContent = left > 0 ? `⏱ ${mmss(left)}` : `⏱ ${T('süre doldu')}`;
    el.classList.toggle('warn', left > 0 && left < 5 * 60e3);
    el.title = T('Raid süresi (PMC). Scav raidinde süre daha kısa olabilir.');
  }
  if (left == null || !IS_MAIN || !ses.opts.timeLeft) return;
  for (const min of [10, 5, 2]) {
    if (left <= min * 60e3 && left > (min - 1) * 60e3 && !ses.warned.has(min)) {
      ses.warned.add(min);
      say(T('{n} dakika kaldı', { n: min }));
    }
  }
}

// ---------- events ----------
function onGameEvent(ev) {
  if (!IS_MAIN || !ev) return;
  switch (ev.kind) {
    case 'matched':
      if (ses.opts.matched) say(T('Maç bulundu'));
      break;
    case 'raid-start':
      ses.warned.clear();
      if (ses.opts.raidStart) say(ev.minutes ? T('Raid başladı. {n} dakika', { n: ev.minutes }) : T('Raid başladı'));
      break;
    case 'flea-sold': {
      const msg = T('Flea satışı: {item} ×{n} — {pay}', { item: itemName(ev.itemId), n: ev.count || 1, pay: payText(ev.pay) || '?' });
      toast(msg, { ms: 8000, type: 'quest' });
      if (ses.opts.flea) say(T('Flea satışı'));
      break;
    }
    case 'flea-expired':
      toast(T('Flea teklifinin süresi doldu: {item}', { item: itemName(ev.itemId) }), 6000);
      break;
    case 'insurance':
      toast(T('Sigorta geri döndü: {n} eşya. Süresi dolmadan al.', { n: ev.items || '?' }), { ms: 9000, type: 'quest' });
      if (ses.opts.insurance) say(T('Sigorta geri döndü'));
      break;
    default:
  }
}

// ---------- panel ----------
const sesMapName = (id) => (id && state.apiMaps?.find((m) => m.normalizedName === id || (m.nameId || '').toLowerCase() === String(id).toLowerCase())?.name) || id;
function sessionHtml() {
  const d = ses.data;
  if (!d) return `<div class="muted small">${esc(T('Henüz oturum bilgisi yok.'))}</div>`;
  const rows = [];
  const left = raidLeftMs();
  if (d.raid?.startAt)
    rows.push(`<div class="ss-row"><b>${esc(T('Raid'))}</b><span>${esc(sesMapName(d.raid.map) || '?')} · <span data-raid-timer>${left != null ? mmss(left) : '—'}</span></span></div>`);
  if (d.lastQueue)
    rows.push(`<div class="ss-row"><b>${esc(T('Son kuyruk'))}</b><span>${mmss(d.lastQueue.sec * 1000)}${d.lastQueue.map ? ` · ${esc(sesMapName(d.lastQueue.map))}` : ''}</span></div>`);
  if (d.server)
    rows.push(`<div class="ss-row"><b>${esc(T('Sunucu'))}</b><span title="${esc(d.server.dc || '')} ${esc(d.server.ip || '')}">${esc(regionName(d.server) || d.server.dc || '?')}</span></div>`);
  if (d.net)
    rows.push(`<div class="ss-row"><b>${esc(T('Son raid bağlantısı'))}</b><span class="${d.net.rtt > 120 || d.net.lost > 0 ? 'bad' : 'ok'}">${esc(T('ping {ms} ms · kayıp {n}', { ms: d.net.rtt, n: d.net.lost }))}</span></div>`);
  const qm = Object.entries(d.queueByMap || {}).filter(([m]) => m !== '?').sort((a, b) => b[1].n - a[1].n).slice(0, 8);
  if (qm.length)
    rows.push(`<div class="ss-sub">${esc(T('Haritaya göre ortalama kuyruk'))}</div>` + qm.map(([m, b]) => `<div class="ss-row"><span>${esc(sesMapName(m))}</span><span>${mmss(b.avg * 1000)} <span class="muted">(${b.n})</span></span></div>`).join(''));
  if (d.flea?.recent?.length) {
    rows.push(`<div class="ss-sub">${esc(T('Flea (son 24 saat): {n} satış · {rub} ₽', { n: d.flea.day.count, rub: fmtNum(d.flea.day.rub) }))}</div>`);
    rows.push(
      d.flea.recent
        .slice(0, 8)
        .map((f) => `<div class="ss-row ${f.kind === 'flea-expired' ? 'muted' : ''}"><span>${esc(itemName(f.itemId))}${f.count > 1 ? ` ×${f.count}` : ''}</span><span>${f.kind === 'flea-expired' ? esc(T('süresi doldu')) : esc(payText(f.pay))}</span></div>`)
        .join('')
    );
  }
  return rows.join('') || `<div class="muted small">${esc(T('Henüz oturum bilgisi yok.'))}</div>`;
}
function alertOptionsHtml() {
  const o = ses.opts;
  const cb = (k, label) => `<label class="check"><input type="checkbox" data-alert="${k}" ${o[k] ? 'checked' : ''}/> ${esc(label)}</label>`;
  return `<div class="field"><label>${esc(T('Sesli uyarılar (bu bilgisayarda, Windows sesiyle)'))}</label>
    <div class="alert-opts">${cb('voice', T('Sesli uyarılar açık'))}${cb('matched', T('Maç bulundu'))}${cb('raidStart', T('Raid başladı'))}${cb('timeLeft', T('Raid süresi: 10/5/2 dk kaldı'))}${cb('flea', T('Flea satışı'))}${cb('insurance', T('Sigorta dönüşü'))}
    <button type="button" id="alertTest">${esc(T('Dene'))}</button></div></div>`;
}
function wireAlertOptions(root) {
  for (const el of root.querySelectorAll('[data-alert]')) {
    el.onchange = () => {
      ses.opts[el.dataset.alert] = el.checked;
      sesSaveOpts();
    };
  }
  const b = root.querySelector('#alertTest');
  if (b) b.onclick = () => say(T('Raid başladı. {n} dakika', { n: 35 }));
}
function renderSessionPanels() {
  for (const el of document.querySelectorAll('[data-session-panel]')) el.innerHTML = sessionHtml();
  sesTick();
}

async function initSession() {
  try {
    ses.data = await tq.getSession();
  } catch {}
  tq.onSession((d) => {
    ses.data = d;
    renderSessionPanels();
  });
  tq.onGameEvent(onGameEvent);
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.getVoices(); // preload the voices
  clearInterval(ses.timer);
  ses.timer = setInterval(sesTick, 1000);
  renderSessionPanels();
}
