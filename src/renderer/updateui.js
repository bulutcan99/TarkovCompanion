// Auto-update UI: status bar badge, "ready" notification and the Settings → About section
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
      return T('v{v} hazır: yeniden başlatınca kurulur', { v: s.version });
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
  const ready = s?.state === 'ready';
  el.hidden = !(ready || s?.state === 'downloading' || s?.state === 'available');
  el.classList.toggle('sb-update', ready);
  el.textContent = ready ? '⬆ ' + T('Güncelle (v{v})', { v: s.version }) : s?.state === 'downloading' ? `⬇ v${s.version || ''} ${s.percent || 0}%` : '⬆ v' + (s?.version || '');
  el.title = updateText(s);
}

function renderUpdateBox() {
  const box = $('updBox');
  if (!box) return;
  const s = upd.s || {};
  const off = s.state === 'disabled';
  box.querySelector('.upd-msg').textContent = updateText(s);
  box.querySelector('[data-upd="check"]').hidden = off || s.state === 'ready';
  box.querySelector('[data-upd="download"]').hidden = s.state !== 'available';
  box.querySelector('[data-upd="install"]').hidden = s.state !== 'ready';
}

// HTML placed inside Settings → About
function updateSectionHtml(st) {
  return `<div class="field" id="updBox"><label>${T('Güncellemeler')}</label>
    <div class="line"><span class="upd-msg muted"></span></div>
    <div class="line"><button data-upd="check">${T('Şimdi denetle')}</button><button data-upd="download" hidden>${T('İndir')}</button><button data-upd="install" class="primary" hidden>${T('Yeniden başlat ve kur')}</button></div>
    <label class="check"><input type="checkbox" id="setAutoUpdate" ${st.autoUpdate !== false ? 'checked' : ''}/> ${T('Yeni sürümleri arka planda otomatik indir')}</label>
    <p class="muted">${T('Uygulama yalnızca GitHub\'a en son sürümü sorar; hesabın ya da ilerlemen gönderilmez. Güncelleme oyuna dokunmaz, ilerlemen korunur.')}</p></div>`;
}

function updateClick(e) {
  const a = e.target.dataset?.upd;
  if (!a) return false;
  if (a === 'check') tq.updateCheck();
  else if (a === 'download') tq.updateDownload();
  else if (a === 'install') tq.updateInstall();
  return true;
}

async function initUpdateUi(st) {
  const el = $('sbUpd');
  if (el) el.onclick = () => (upd.s?.state === 'ready' ? tq.updateInstall() : ((openSettings.tab = 'about'), openSettings()));
  upd.s = st.update;
  updateBadge();
  tq.onUpdateStatus((s) => {
    upd.s = s;
    updateBadge();
    renderUpdateBox();
    if (s.state === 'ready' && upd.toasted !== s.version) {
      upd.toasted = s.version;
      toast(T('Tarkov Companion v{v} indirildi. Şimdi yeniden başlat ya da uygulamayı kapatınca kendiliğinden kurulsun.', { v: s.version }), {
        type: 'ok',
        ms: 20000,
        action: { label: T('Yeniden başlat'), fn: () => tq.updateInstall() },
      });
    }
  });
}
