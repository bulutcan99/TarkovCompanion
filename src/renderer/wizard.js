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

  // Step 3: quests. The logs first; when they don't reach back to the start of the profile, the quests are read from
  // screenshots of the Traders → Tasks screen, where each row's colour tells its state (done, taken, can be taken,
  // locked). Quests before an active or completed one are marked completed.
  const info = await tq.logsInfo().catch(() => ({ ok: false }));
  const fromLog = Object.entries(state.progress.quests).filter(([, v]) => v.source === 'log' && v.status);
  const cnt = (st) => fromLog.filter(([, v]) => v.status === st).length;
  // a starter quest (no quest before it, level 1) in the logs: they go back to the start of the profile
  const logsFull =
    fromLog.some(([id]) => {
      const t = state.taskById.get(id);
      return t && !(t.taskRequirements || []).length && (t.minPlayerLevel || 1) <= 1;
    }) || (!fromLog.length && state.progress.level === 1);
  // Setup starts over: only what the logs say is kept. Earlier setup and hand marks are dropped on Finish (after a
  // backup); someone who opens setup again usually found something wrong.
  const logOnly = Object.fromEntries(Object.entries(state.progress.quests).filter(([, v]) => v.source === 'log'));
  const dropped = Object.keys(state.progress.quests).filter((id) => !logOnly[id]);
  const picked = new Set(Object.entries(logOnly).filter(([, v]) => v.status === 'started').map(([k]) => k));
  const review = new Map(); // read from a screenshot but not sure: applied only when confirmed
  // read from the Traders → Tasks screen: id -> 'completed' | 'started' | 'available' | 'locked' (the row's colour)
  const shot = new Map();
  let doneOpen = false;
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
     ${dropped.length ? `<div class="wz-verdict warn">${T('Baştan kuruyoruz: önceki kurulumdan ve elle işaretlediğin {n} görev Bitir’e basınca kaldırılır (önce yedek alınır). Loglardan gelenler kalır.', { n: dropped.length })}</div>` : ''}
     <div class="wz-logs"><b>${T('1. Loglardan')}</b>${logBox}</div>
     <div class="wz-ocr">
       <b>${logsFull ? T('2. Ekran görüntüsüyle (isteğe bağlı)') : T('2. Ekran görüntüsüyle')}</b>
       <ol class="small">
         <li>${T('Oyunda <b>Tüccarlar → Görevler</b> ekranını aç. Üstte <b>Show completed</b> ve <b>Show locked</b> işaretli olsun; soldaki oklarla alt görevleri de aç.')}</li>
         <li>${T('Her tüccarı seç ve ekran görüntüsü tuşuna bas. Liste uzunsa kaydır ve her ekranda bir kez daha bas. Görevin durumunu (tamamlandı, aktif, alınabilir, kilitli) satırın renginden okurum.')}</li>
         <li>${T('Buraya dönmene gerek yok: bu pencere açıkken aldığın görüntüleri kendiliğinden okurum. Görüntüler bu bilgisayarda okunur, hiçbir yere gönderilmez.')}</li>
       </ol>
       <div class="row"><span class="wz-live" aria-hidden="true"></span><span id="wzOcrMsg" class="small" role="status">${T('Dinleniyor · ekran görüntüsü bekleniyor')}</span><button id="wzOcrPick">${T('Dosya seç…')}</button></div>
       <div id="wzReview"></div>
     </div>
     <b>${T('3. Aktif görevlerin')}</b> <span class="muted small">${T('Bunlardan önceki görevleri tamamlanmış sayarım.')}</span>
     <div id="wzPicked" class="wz-picked"></div>
     <div id="wzDone"></div>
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
          `<div class="wz-rv"><span><b>${esc(state.taskById.get(f.key)?.name || f.key)}</b> <span class="muted small">${T('okunan: “{text}”', { text: esc(f.text) })}${f.status ? ` · ${esc(SHOT_TR[f.status] || f.status)}` : ''}</span></span><span class="row"><button data-rvok="${f.key}">${T('Aktif')}</button><button data-rvdone="${f.key}">${T('Tamamlandı')}</button><button data-rvno="${f.key}">${T('Hiçbiri')}</button></span></div>`
      )
      .join('');
    const done = [...shot].filter(([, st]) => st === 'completed').map(([id]) => state.taskById.get(id)).filter(Boolean);
    $('wzDone').innerHTML = done.length
      ? `<details class="wz-done" ${doneOpen ? 'open' : ''}><summary>${T('Tamamlandı olarak işaretlenecek: {n} görev', { n: done.length })}</summary><div class="wz-chips">${done
          .sort((x, y) => (x.trader?.name || '').localeCompare(y.trader?.name || '', LOCALE) || (x.minPlayerLevel || 0) - (y.minPlayerLevel || 0))
          .map((t) => `<span class="chip" data-wzd="${t.id}" title="${esc(T('Kaldır'))}">${esc(t.name)} ✕</span>`)
          .join('')}</div></details>`
      : '';
    $('wzReview').innerHTML = review.size ? `<div class="wz-review"><b class="small">${T('Kontrol et: emin olamadıklarım ({n})', { n: review.size })}</b>${rv}</div>` : '';
  };
  $('wzSearch').oninput = draw;
  // listening: only screenshots taken while this step is open are read (once each); older ones via "Choose files…".
  // Screenshots taken in another game mode are skipped (their version label says the mode).
  const openedAt = Date.now() - 5000;
  const seen = new Set();
  const tally = { files: 0, other: 0 };
  const SHOT_TR = { completed: T('tamamlandı'), started: T('aktif'), available: T('alınabilir'), locked: T('kilitli') };
  const take = (id, st) => {
    review.delete(id);
    shot.set(id, st);
    if (st === 'started') picked.add(id);
    else picked.delete(id);
  };
  let busy = false;
  const ocrRead = async (pick) => {
    if (busy) return;
    busy = true;
    const off = tq.onOcrProgress((pr) => {
      if ($('wzOcrMsg') && pr.done < pr.total) $('wzOcrMsg').textContent = T('Okunuyor… {i}/{n}', { i: pr.done + 1, n: pr.total });
    });
    try {
      const r = await tq.questShots({ since: openedAt, skip: [...seen], pick });
      if (!$('wzOcrMsg')) return;
      for (const n of r.names || []) seen.add(n);
      if (!r.files) return;
      tally.files += r.files;
      tally.other += r.other_mode || 0;
      for (const f of r.found) {
        if (!state.taskById.has(f.key)) continue;
        // sure: the name read well and the row said its state (Traders → Tasks); else it waits under "Check these"
        if (f.score >= 0.95 && f.status) take(f.key, f.status);
        else if (!shot.has(f.key) && !review.has(f.key)) review.set(f.key, f);
      }
      const n = (st) => [...shot.values()].filter((x) => x === st).length;
      $('wzOcrMsg').textContent = T('Dinleniyor · {files} görüntü · {c} tamamlandı, {a} aktif, {v} alınabilir, {l} kilitli', {
        files: tally.files,
        c: n('completed'),
        a: n('started'),
        v: n('available'),
        l: n('locked'),
      });
      if (tally.other) $('wzOcrMsg').textContent += ' · ' + T('{n} görüntü başka moddan, atlandı', { n: tally.other });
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
    if (e.target.closest('.wz-done summary')) return setTimeout(() => (doneOpen = !!document.querySelector('.wz-done')?.open));
    const ok = e.target.closest('[data-rvok]');
    const fin = e.target.closest('[data-rvdone]');
    const no = e.target.closest('[data-rvno]');
    if (ok) take(ok.dataset.rvok, 'started');
    if (fin) take(fin.dataset.rvdone, 'completed');
    if (no) review.delete(no.dataset.rvno);
    if (ok || fin || no) return draw();
    const d = e.target.closest('[data-wzd]');
    if (d) {
      shot.delete(d.dataset.wzd);
      return draw();
    }
    const el = e.target.closest('[data-wz]');
    if (!el) return;
    const id = el.dataset.wz;
    if (picked.has(id)) {
      picked.delete(id);
      if (shot.get(id) === 'started') shot.delete(id);
    } else picked.add(id);
    draw();
  };
  draw();
  ocrRead(false);
  if (!page.traders && typeof loadTraders === 'function') loadTraders().then(() => $('wzPicked') && draw(), () => {});
  const c3 = await p3;
  clearInterval(timer);
  $('modalBody').onclick = null;
  if (c3 === 'done') {
    // Built from scratch on top of what the logs say: done on the screen, done in the logs, and everything before
    // them or an active quest counts as completed. The chain is worked out against the logs only, since the earlier
    // marks are going away.
    const shotDone = [...shot].filter(([, st]) => st === 'completed').map(([id]) => id);
    const done = Object.entries(logOnly)
      .filter(([, v]) => v.status === 'completed' || v.status === 'failed')
      .map(([k]) => k);
    const want = new Map();
    const all = state.progress.quests;
    state.progress.quests = logOnly;
    try {
      for (const id of [...picked, ...done, ...shotDone]) for (const ch of prerequisiteChanges(id)) if (want.get(ch.id) !== 'completed') want.set(ch.id, ch.status);
    } finally {
      state.progress.quests = all;
    }
    for (const id of shotDone) want.set(id, 'completed');
    for (const id of picked) want.set(id, 'started');
    // the screen says not taken (can be taken / locked): not active, not done
    for (const [id, st] of shot) if ((st === 'available' || st === 'locked') && !picked.has(id)) want.set(id, null);
    // a log quest taken off the active list here, and every earlier mark not set again: removed
    for (const id of Object.keys(all)) if (!want.has(id) && (dropped.includes(id) || (all[id].status === 'started' && !picked.has(id)))) want.set(id, null);
    const changes = [...want].filter(([id, st]) => (all[id]?.status ?? null) !== st);
    if (changes.length) {
      if (dropped.length) await tq.progressBackup().catch(() => {});
      state.progress = await tq.setQuests(changes.map(([id, status]) => ({ id, status, bulk: !picked.has(id) })));
      const m = changes.filter(([, st]) => st === 'completed').length;
      toast(T('{n} aktif görev, {m} görev tamamlandı olarak işaretlendi', { n: picked.size, m }), 6000);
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
