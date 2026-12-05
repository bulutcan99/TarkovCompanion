'use strict';
/* global tq, state, $, esc, toast, modal, MODE_TR, prerequisiteChanges, renderAll, openSettings, IS_MAIN, fold, T, LOCALE */
// First-run wizard: 1) folders and mode, 2) level, 3) quests in progress (earlier chain is completed automatically).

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

  // Step 3: quests in progress
  const picked = new Set(Object.entries(state.progress.quests).filter(([, v]) => v.status === 'started').map(([k]) => k));
  const p3 = modal(
    T('Kurulum 3/3: devam eden görevlerin'),
    `<div class="wz-steps"><i class="on"></i><i class="on"></i><i class="on"></i></div>
     <p>${T('Oyunda şu an <b>aktif olan</b> görevlerini seç. Bunlardan önceki görevleri tamamlanmış sayarım. Sonrasını loglardan ben takip ederim.')}</p>
     <div class="wz-ocr">
       <b>${T('Kolay yol: ekran görüntüsüyle')}</b>
       <div class="small">${T('Oyunda <b>Karakter → Görevler</b> ekranını aç, ekran görüntüsü tuşuna bas (liste uzunsa kaydırıp birkaç tane daha al), sonra buraya dön.')}
       ${T('Görüntüler bu bilgisayarda okunur, hiçbir yere gönderilmez.')}</div>
       <div class="row"><button id="wzOcr" class="primary">${T('Son ekran görüntülerini oku')}</button><button id="wzOcrPick">${T('Dosya seç…')}</button><span id="wzOcrMsg" class="muted small"></span></div>
     </div>
     <input id="wzSearch" type="search" placeholder="${esc(T('Görev ara (ör. gunsmith, shortage)…'))}" />
     <div id="wzPicked" class="wz-picked"></div>
     <ul id="wzList" class="wz-list"></ul>`,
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
    $('wzPicked').innerHTML = picked.size
      ? [...picked].map((id) => `<span class="chip" data-wz="${id}">${esc(state.taskById.get(id)?.name || id)} ✕</span>`).join('')
      : `<span class="muted small">${T('Henüz görev seçilmedi')}</span>`;
  };
  $('wzSearch').oninput = draw;
  const ocrRead = async (pick) => {
    const msg = $('wzOcrMsg');
    $('wzOcr').disabled = $('wzOcrPick').disabled = true;
    msg.textContent = T('Okunuyor…');
    const off = tq.onOcrProgress((p) => {
      if ($('wzOcrMsg') && p.done < p.total) $('wzOcrMsg').textContent = T('Okunuyor… {i}/{n}', { i: p.done + 1, n: p.total });
    });
    try {
      // screenshots taken in the last 30 minutes (or the selected ones)
      const r = await tq.questShots({ since: Date.now() - 30 * 60e3, pick });
      if (!$('wzOcrMsg')) return;
      if (!r.files) {
        msg.textContent = pick ? '' : T('Son 30 dakikada ekran görüntüsü yok. Oyunda Görevler ekranında ekran görüntüsü al ya da "Dosya seç…" kullan.');
        return;
      }
      let added = 0;
      for (const f of r.found) {
        if (!state.taskById.has(f.key) || picked.has(f.key)) continue;
        picked.add(f.key);
        added++;
      }
      msg.textContent = r.found.length
        ? T('{files} görüntüde {found} görev bulundu, {added} tanesi eklendi. Aşağıda kontrol et, yanlışı ✕ ile kaldır.', { files: r.files, found: r.found.length, added })
        : T('{files} görüntüde görev adı okunamadı. Görüntünün Görevler listesi olduğundan emin ol ya da elle seç.', { files: r.files });
      draw();
    } catch (err) {
      if ($('wzOcrMsg')) msg.textContent = T('Okunamadı: {err}', { err: err.message });
    } finally {
      off();
      if ($('wzOcr')) $('wzOcr').disabled = $('wzOcrPick').disabled = false;
    }
  };
  $('modalBody').onclick = (e) => {
    if (e.target.closest('#wzOcr')) return ocrRead(false);
    if (e.target.closest('#wzOcrPick')) return ocrRead(true);
    const el = e.target.closest('[data-wz]');
    if (!el) return;
    const id = el.dataset.wz;
    picked.has(id) ? picked.delete(id) : picked.add(id);
    draw();
  };
  draw();
  $('wzSearch').focus();
  const c3 = await p3;
  $('modalBody').onclick = null;
  if (c3 === 'done' && picked.size) {
    const want = new Map();
    for (const id of picked) for (const ch of prerequisiteChanges(id)) if (want.get(ch.id) !== 'completed') want.set(ch.id, ch.status);
    for (const id of picked) want.set(id, 'started');
    state.progress = await tq.setQuests([...want].map(([id, status]) => ({ id, status, bulk: !picked.has(id) })));
    toast(T('{n} aktif görev, {m} önceki görev tamamlandı olarak işaretlendi', { n: picked.size, m: want.size - picked.size }), 6000);
  }
  if (c3 === 'done') state.progress = await tq.setMeta({ setupDone: true });
  renderAll();
}

function maybeRunWizard() {
  if (!IS_MAIN || state.progress.setupDone || sessionStorage.getItem('wizardShown')) return;
  sessionStorage.setItem('wizardShown', '1');
  setTimeout(runWizard, 600);
}
