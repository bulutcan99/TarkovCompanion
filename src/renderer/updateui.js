// Update UI: status bar badge, "new version" message and the Settings → About section.
// Nothing is downloaded until the user clicks Update; then it downloads, installs and restarts the app.
const upd = { s: null, toasted: null };

function updateText(s) {
  if (!s) return '';
  switch (s.state) {
    case 'disabled':
      return s.error === 'unconfigured' ? T('Güncelleme adresi ayarlanmamış') : T('Geliştirici sürümü: güncelleme kapalı');
    case 'checking':
      return T('Güncellemeler denetleniyor…');
    case 'latest':
      return T('En son sürümü kullanıyorsun');
    case 'available':
      return T('Yeni sürüm var: v{v}', { v: s.version });
    case 'downloading':
      return T('v{v} indiriliyor… %{p}', { v: s.version || '', p: s.percent || 0 });
    case 'ready':
      return T('v{v} kuruluyor, uygulama yeniden açılacak…', { v: s.version });
    case 'error':
      return T('Güncelleme denetlenemedi: {err}', { err: s.error || '' });
    default:
      return '';
  }
}

// Shown in the status bar only while a download is in progress and when an update is ready
function updateBadge() {
  const el = $('sbUpd');
  if (!el) return;
  const s = upd.s;
  const offer = s?.state === 'available' || s?.state === 'ready';
  el.hidden = !(offer || s?.state === 'downloading');
  el.classList.toggle('sb-update', offer);
  el.textContent = offer ? '⬆ ' + T('Güncelle (v{v})', { v: s.version }) : `⬇ v${s?.version || ''} ${s?.percent || 0}%`;
  el.title = updateText(s);
}

function renderUpdateBox() {
  const box = $('updBox');
  if (!box) return;
  const s = upd.s || {};
  const off = s.state === 'disabled';
  box.querySelector('.upd-msg').textContent = updateText(s);
  box.querySelector('[data-upd="check"]').hidden = off || ['available', 'downloading', 'ready'].includes(s.state);
  box.querySelector('[data-upd="install"]').hidden = !['available', 'ready'].includes(s.state);
}

// HTML placed inside Settings → About
function updateSectionHtml(st) {
  return `<div class="field" id="updBox"><label>${T('Güncellemeler')}</label>
    <div class="line"><span class="upd-msg muted"></span></div>
    <div class="line"><button data-upd="check">${T('Şimdi denetle')}</button><button data-upd="install" class="primary" hidden>${T('Şimdi güncelle')}</button></div>
    <label class="check"><input type="checkbox" id="setBeta" ${st.betaUpdates ? 'checked' : ''}/> ${T('Beta sürümleri de al (yeni özellikler daha erken gelir, hata olabilir)')}</label>
    <p class="muted">${T('Uygulama yalnızca GitHub\'a en son sürümü sorar; hesabın ya da ilerlemen gönderilmez. Güncelleme oyuna dokunmaz, ilerlemen korunur.')}</p></div>`;
}

// the beta checkbox saves at once and checks again
document.addEventListener('change', (e) => {
  if (e.target.id !== 'setBeta') return;
  tq.setSettings({ betaUpdates: e.target.checked }).then(() => tq.updateCheck());
});

function updateClick(e) {
  const a = e.target.dataset?.upd;
  if (!a) return false;
  if (a === 'check') tq.updateCheck();
  else if (a === 'install') tq.updateInstall();
  return true;
}

// "New version" message with an Update button, once per version
function offerUpdate(s) {
  if (s?.state !== 'available' || upd.toasted === s.version) return;
  upd.toasted = s.version;
  toast(T('Tarkov Companion v{v} çıktı. Güncellemek istersen indirip kurar ve uygulamayı yeniden açar.', { v: s.version }), {
    type: 'ok',
    ms: 30000,
    action: { label: T('Şimdi güncelle'), fn: () => tq.updateInstall() },
  });
}

async function initUpdateUi(st) {
  const el = $('sbUpd');
  if (el) el.onclick = () => (['available', 'ready'].includes(upd.s?.state) ? tq.updateInstall() : ((openSettings.tab = 'about'), openSettings()));
  upd.s = st.update;
  updateBadge();
  tq.onUpdateStatus((s) => {
    upd.s = s;
    updateBadge();
    renderUpdateBox();
    offerUpdate(s);
  });
  offerUpdate(st.update); // found before this window was ready
  setTimeout(() => showWhatsNew(false), 1500);
}

// "What's new" once after an update: this version's CHANGELOG lines (English, as written in CHANGELOG.md).
// A fresh install only remembers the version; the setup wizard comes first there.
function changelogHtml(lines) {
  const md = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  let html = '<ul class="whatsnew">';
  let sub = false;
  for (const l of lines) {
    const m = /^(\s*)- (.*)$/.exec(l);
    if (!m) continue;
    const nested = m[1].length >= 2;
    if (nested && !sub) (html = html.replace(/<\/li>$/, '') + '<ul>'), (sub = true);
    else if (!nested && sub) (html += '</ul></li>'), (sub = false);
    html += `<li>${md(m[2])}</li>`;
  }
  return html + (sub ? '</ul></li>' : '') + '</ul>';
}
async function showWhatsNew(force) {
  const r = await tq.changelog().catch(() => null);
  if (!r) return;
  const last = localStorage.getItem('lastVersion');
  localStorage.setItem('lastVersion', r.version);
  // no version remembered yet: an update from before this card existed if setup was done, else a fresh install
  const updated = last ? last !== r.version : !!state.progress?.setupDone;
  if (!force && (!updated || !r.lines.length)) return;
  await modal(T('Yenilikler · v{v}', { v: esc(r.version) }), r.lines.length ? changelogHtml(r.lines) : `<p class="muted">${T('Bu sürüm için not yok.')}</p>`, [{ id: 'ok', label: T('Tamam'), primary: true }]);
}
