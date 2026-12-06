'use strict';
/* global tq, page, traderImg, loadTraders, state, $, esc, toast, modal, MODE_TR, prerequisiteChanges, renderAll, openSettings, IS_MAIN, fold, T, LOCALE */
// First-run wizard: 1) folders and mode, 2) level, 3) quests: from the logs, and from screenshots of the Tasks screen
// when the logs do not reach back far enough (the earlier chain is completed automatically).

async function runWizard() {
  // Step 1: folders
  for (;;) {
    const s = await tq.getSettings();
    const ok = (i) => `<span class="${i.ok ? 'ok' : 'bad'}">${i.ok ? '✓' : '✗'}</span> ${esc(i.text)}`;
    const c = await modal(
      T('Hoş geldin! Kurulum 1/3'),
      `<div class="wz-steps"><i class="on"></i><i></i><i></i></div>
       <p>${T('Bu uygulama sadece oyunun diske yazdığı <b>logları</b> ve <b>ekran görüntüsü adlarını</b> okur. Oyuna, belleğe veya ağa dokunmaz.')}</p>
       <div class="wz-check"><b>${T('Log klasörü')}</b><div>${ok(s.info.logs)}</div></div>
       <div class="wz-check"><b>${T('Ekran görüntüsü klasörü')}</b><div>${ok(s.info.shots)}</div></div>
       <div class="wz-check"><b>${T('Oyun modu')}</b><div>${s.logMode ? `✓ ${T('Loglardan: {mode}', { mode: esc(MODE_TR[s.logMode]) })}` : `<span class="muted">${T("Henüz loglarda yok, ilk raid'de algılanır")}</span>`}</div></div>
       <ul class="wz-tips">
         <li>${T('Tarkov ayarlarında <b>Ekran modu: Borderless</b> seç (yoksa oyun üstü pencereler görünmez).')}</li>
         <li>${T("Oyunda bir <b>ekran görüntüsü tuşu</b> ata (Steam'in F12'si değil). Bastığında haritada yerini gösteririm.")}</li>
       </ul>`,
      [
        { id: 'skip', label: T('Sonra') },
        { id: 'folders', label: T('Klasörleri değiştir') },
        { id: 'next', label: T('Devam'), primary: true },
      ]
    );
    if (c === 'folders') {
      await openSettings();
      continue;
    }
    if (c !== 'next') return;
    break;
  }

  // Step 2: level
  const c2 = await modal(
    T('Kurulum 2/3: seviyen'),
    `<div class="wz-steps"><i class="on"></i><i class="on"></i><i></i></div>
     <p>${T('Alınabilir görevleri ve bit pazarı fiyatlarını seviyene göre gösteririm.')}</p>
     <div class="field"><label>${T('PMC seviyen')}</label><input id="wzLevel" type="number" min="1" max="100" value="${state.progress.level || ''}" placeholder="${esc(T('ör. 23'))}"/></div>`,
    [
      { id: 'skip', label: T('Sonra') },
      { id: 'next', label: T('Devam'), primary: true },
    ]
  );
  const lv = parseInt($('wzLevel')?.value, 10);
  if (Number.isInteger(lv) && lv >= 1 && lv <= 100) state.progress = await tq.setMeta({ level: lv });
  if (c2 !== 'next') return renderAll();

  // Step 3: quests. The logs first; when they don't reach back to the start of the profile, the active quests are read
  // from screenshots of the Tasks screen. Quests before an active or completed one are marked completed.
  const info = await tq.logsInfo().catch(() => ({ ok: false }));
  const fromLog = Object.entries(state.progress.quests).filter(([, v]) => v.source === 'log' && v.status);
  const cnt = (st) => fromLog.filter(([, v]) => v.status === st).length;
  // a starter quest (no quest before it, level 1) in the logs: they go back to the start of the profile
  const logsFull =
    fromLog.some(([id]) => {
      const t = state.taskById.get(id);
      return t && !(t.taskRequirements || []).length && (t.minPlayerLevel || 1) <= 1;
    }) || (!fromLog.length && state.progress.level === 1);
  const picked = new Set(Object.entries(state.progress.quests).filter(([, v]) => v.status === 'started').map(([k]) => k));
  const review = new Map(); // read from a screenshot but not sure: applied only when confirmed
  const verdict = logsFull
    ? `<div class="wz-verdict ok">✓ ${T('Loglar profilinin başından beri tutuyor. Listeyi kontrol et ve Bitir’e bas.')}</div>`
    : `<div class="wz-verdict warn">${T('Loglar {date} öncesini göstermiyor: o tarihten önce aldığın görevler eksik kalır. Aktif görevlerini bir kez ekran görüntüsüyle ekle.', { date: esc(info.oldest || '-') })}</div>`;
  const accounts = (info.accounts || []).length > 1 ? `<div class="small muted">${T('Loglarda {n} farklı hesap var; görevler hepsinden okundu.', { n: info.accounts.length })}</div>` : '';
  const logBox = !info.ok || !info.folders
    ? `<div class="wz-verdict warn">${T('Log bulunamadı. Aktif görevlerini ekran görüntüsüyle ekle.')}</div>`
    : `<div class="small muted">${T('{n} oyun oturumu · {from} → {to}', { n: info.folders, from: esc(info.oldest || '-'), to: esc(info.newest || '-') })}</div>
       <div class="small">${T('{a} aktif · {c} tamamlandı · {f} başarısız görev bulundu', { a: cnt('started'), c: cnt('completed'), f: cnt('failed') })}</div>
       ${verdict}${accounts}`;
  const p3 = modal(
    T('Kurulum 3/3: görevlerin'),
    `<div class="wz-steps"><i class="on"></i><i class="on"></i><i class="on"></i></div>
     <div class="wz-logs"><b>${T('1. Loglardan')}</b>${logBox}</div>
     <div class="wz-ocr">
       <b>${logsFull ? T('2. Ekran görüntüsüyle (isteğe bağlı)') : T('2. Ekran görüntüsüyle')}</b>
       <ol class="small">
         <li>${T('Oyunda ana menüden <b>Karakter → Görevler</b> ekranını aç.')}</li>
         <li>${T('Ekran görüntüsü tuşuna bas. Liste uzunsa kaydır ve her ekranda bir kez daha bas.')}</li>
         <li>${T('Buraya dönmene gerek yok: bu pencere açıkken aldığın görüntüleri kendiliğinden okurum. Görüntüler bu bilgisayarda okunur, hiçbir yere gönderilmez.')}</li>
       </ol>
       <div class="row"><span class="wz-live" aria-hidden="true"></span><span id="wzOcrMsg" class="small" role="status">${T('Dinleniyor · ekran görüntüsü bekleniyor')}</span><button id="wzOcrPick">${T('Dosya seç…')}</button></div>
       <div id="wzReview"></div>
     </div>
     <b>${T('3. Aktif görevlerin')}</b> <span class="muted small">${T('Bunlardan önceki görevleri tamamlanmış sayarım.')}</span>
     <div id="wzPicked" class="wz-picked"></div>
     <input id="wzSearch" type="search" placeholder="${esc(T('Eksik varsa ara ve ekle (ör. gunsmith, shortage)…'))}" />
     <ul id="wzList" class="wz-list short"></ul>`,
    [
      { id: 'skip', label: T('Sonra') },
      { id: 'done', label: T('Bitir'), primary: true },
    ]
  );
  const draw = () => {
    const q = fold($('wzSearch').value.trim());
    const rows = state.tasks
      .filter((t) => !q || fold(`${t.name} ${t.trader?.name}`).includes(q))
      .sort((a, b) => (a.trader?.name || '').localeCompare(b.trader?.name || '', LOCALE) || (a.minPlayerLevel || 0) - (b.minPlayerLevel || 0))
      .slice(0, 80);
    $('wzList').innerHTML = rows
      .map((t) => `<li data-wz="${t.id}" class="${picked.has(t.id) ? 'on' : ''}"><span class="cb">${picked.has(t.id) ? '✓' : ''}</span><b>${esc(t.name)}</b><span class="muted">${esc(t.trader?.name || '')} · ${T('Sv {n}', { n: t.minPlayerLevel ?? '-' })}</span></li>`)
      .join('');
    // active quests grouped under their trader (picture, name, count), traders in the game's order
    const groups = new Map();
    for (const id of picked) {
      const tr = state.taskById.get(id)?.trader?.name || '?';
      if (!groups.has(tr)) groups.set(tr, []);
      groups.get(tr).push(id);
    }
    const order = (page.traders?.list || []).map((t) => t.name);
    const rank = (n) => (order.includes(n) ? order.indexOf(n) : 99);
    $('wzPicked').innerHTML = picked.size
      ? [...groups]
          .sort((x, y) => rank(x[0]) - rank(y[0]) || x[0].localeCompare(y[0], LOCALE))
          .map(
            ([tr, ids]) =>
              `<div class="wz-tr">${traderImg(tr)}<div><div class="wz-trn">${esc(tr)} <span class="muted">${ids.length}</span></div><div class="wz-chips">${ids
                .map((id) => state.taskById.get(id))
                .sort((x, y) => (x?.minPlayerLevel || 0) - (y?.minPlayerLevel || 0))
                .map((t) => `<span class="chip" data-wz="${t.id}" title="${esc(T('Kaldır'))}">${esc(t.name)} ✕</span>`)
                .join('')}</div></div></div>`
          )
          .join('')
      : `<span class="muted small">${T('Henüz aktif görev yok')}</span>`;
    const rv = [...review.values()]
      .map(
        (f) =>
          `<div class="wz-rv"><span><b>${esc(state.taskById.get(f.key)?.name || f.key)}</b> <span class="muted small">${T('okunan: “{text}”', { text: esc(f.text) })}</span></span><span class="row"><button data-rvok="${f.key}">${T('Aktif')}</button><button data-rvno="${f.key}">${T('Değil')}</button></span></div>`
      )
      .join('');
    $('wzReview').innerHTML = review.size ? `<div class="wz-review"><b class="small">${T('Kontrol et: emin olamadıklarım ({n})', { n: review.size })}</b>${rv}</div>` : '';
  };
  $('wzSearch').oninput = draw;
  // listening: screenshots taken while this step is open (and in the last 30 minutes) are read once each
  const seen = new Set();
  const tally = { files: 0, added: 0 };
  let busy = false;
  const ocrRead = async (pick) => {
    if (busy) return;
    busy = true;
    const off = tq.onOcrProgress((pr) => {
      if ($('wzOcrMsg') && pr.done < pr.total) $('wzOcrMsg').textContent = T('Okunuyor… {i}/{n}', { i: pr.done + 1, n: pr.total });
    });
    try {
      const r = await tq.questShots({ since: Date.now() - 30 * 60e3, skip: [...seen], pick });
      if (!$('wzOcrMsg')) return;
      for (const n of r.names || []) seen.add(n);
      if (!r.files) return;
      tally.files += r.files;
      for (const f of r.found) {
        if (!state.taskById.has(f.key) || picked.has(f.key)) continue;
        if (f.score >= 0.95) {
          picked.add(f.key);
          review.delete(f.key);
          tally.added++;
        } else if (!review.has(f.key)) review.set(f.key, f);
      }
      $('wzOcrMsg').textContent = T('Dinleniyor · {files} görüntü okundu, {added} görev eklendi', tally);
      draw();
    } catch (err) {
      if ($('wzOcrMsg')) $('wzOcrMsg').textContent = T('Okunamadı: {err}', { err: err.message });
    } finally {
      off();
      busy = false;
    }
  };
  const timer = setInterval(() => (document.getElementById('wzOcrMsg') ? ocrRead(false) : clearInterval(timer)), 2500);
  $('modalBody').onclick = (e) => {
    if (e.target.closest('#wzOcrPick')) return ocrRead(true);
    const ok = e.target.closest('[data-rvok]');
    const no = e.target.closest('[data-rvno]');
    if (ok || no) {
      const id = ok ? ok.dataset.rvok : no.dataset.rvno;
      review.delete(id);
      if (ok) picked.add(id);
      return draw();
    }
    const el = e.target.closest('[data-wz]');
    if (!el) return;
    const id = el.dataset.wz;
    picked.has(id) ? picked.delete(id) : picked.add(id);
    draw();
  };
  draw();
  ocrRead(false);
  if (!page.traders && typeof loadTraders === 'function') loadTraders().then(() => $('wzPicked') && draw(), () => {});
  const c3 = await p3;
  clearInterval(timer);
  $('modalBody').onclick = null;
  if (c3 === 'done') {
    // everything before an active quest, and before a quest the logs say is done, counts as completed
    const done = Object.entries(state.progress.quests)
      .filter(([, v]) => v.status === 'completed' || v.status === 'failed')
      .map(([k]) => k);
    const want = new Map();
    for (const id of [...picked, ...done]) for (const ch of prerequisiteChanges(id)) if (want.get(ch.id) !== 'completed') want.set(ch.id, ch.status);
    for (const id of picked) want.set(id, 'started');
    const changes = [...want].filter(([id, st]) => state.progress.quests[id]?.status !== st);
    if (changes.length) {
      state.progress = await tq.setQuests(changes.map(([id, status]) => ({ id, status, bulk: !picked.has(id) })));
      const m = changes.filter(([id]) => !picked.has(id)).length;
      toast(T('{n} aktif görev, {m} önceki görev tamamlandı olarak işaretlendi', { n: picked.size, m }), 6000);
    }
    state.progress = await tq.setMeta({ setupDone: true });
  }
  renderAll();
}

function maybeRunWizard() {
  if (!IS_MAIN || state.progress.setupDone || sessionStorage.getItem('wizardShown')) return;
  sessionStorage.setItem('wizardShown', '1');
  setTimeout(runWizard, 600);
}
