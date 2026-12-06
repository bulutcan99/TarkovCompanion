'use strict';
/* global tq, T, LANG, esc, $, toast, IS_MAIN, idb, loadItemDb, itemOf, itemImg, fold, say, kitAnalyzeImage, kitCounts, kitCompare, page, modal, gs, loadGuns, loadoutHtml, loClick, loChange, loInput */
// Kits page: item lists you want to bring into each raid. When a screenshot is taken on the inventory screen (Character → Equipment),
// the app reports what's missing; when a match is found / the map is loading it reminds you again if anything is missing.
// Images are only read on this computer. The page's second tab, Equipment, is the loadout builder (loadout.js).

const kitst = {
  tab: localStorage.getItem('kitTab') === 'gear' ? 'gear' : 'kits', // kits (the pre-raid check) | gear (the loadout builder)
  data: null, // { active, kits:[{id,name,items:[{id,count}]}], lastCheck, remind }
  sel: null,
  q: '',
  busy: false,
  progress: '',
  detail: null, // details of the last check (everything recognised), in memory
  timer: null,
  remindedAt: 0,
};

const kitById = (id) => kitst.data?.kits.find((k) => k.id === id) || null;
const activeKit = () => kitById(kitst.data?.active);
const editKit = () => kitById(kitst.sel) || activeKit() || kitst.data?.kits[0] || null;
const itName = (id) => itemOf(id)?.name || id;
const itShort = (id) => itemOf(id)?.short || itName(id);

async function kitsSave(patch) {
  try {
    kitst.data = await tq.kitsSave({ ...kitst.data, ...patch });
  } catch (e) {
    toast(T('Kit kaydedilemedi: {err}', { err: e.message || String(e) }), { type: 'err' });
  }
  return kitst.data;
}
function newKitId() {
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// ---------- check ----------
async function runKitCheck({ pick = false, since = null, create = false, auto = false } = {}) {
  if (kitst.busy) {
    if (auto) kitst.again = true; // a screenshot came in during a check: check again when it ends
    return;
  }
  const kit = activeKit();
  if (!create && !auto && !kit?.items.length) return toast(T('Önce bir kit oluştur ve içine eşya ekle.'), { type: 'err' });
  if (auto && !kit?.items.length) return;
  kitst.busy = true;
  kitst.progress = T('Ekran görüntüleri aranıyor…');
  renderKitsSoft();
  try {
    if (!idb.data) await loadItemDb(false);
    const files = await tq.kitShots({ since: since ?? Date.now() - 3 * 60e3, pick });
    if (!files.length) {
      if (!pick) toast(T('Son 3 dakikada menüde alınmış ekran görüntüsü yok. Oyunda envanter ekranını açıp ekran görüntüsü tuşuna bas.'), 7000);
      return;
    }
    // quest kit: keys and items your active quests on the selected map need
    const qMap = state.currentMap;
    const qk = !create && localStorage.getItem('kitQuest') !== '0' ? questKitFor(qMap) : [];
    const want = create ? null : new Set([...kit.items.map((x) => x.id), ...qk.map((x) => x.id)]);
    const found = {};
    const per = [];
    let n = 0;
    for (const f of files) {
      n++;
      kitst.progress = T('Okunuyor {i}/{n}: yazılar…', { i: n, n: files.length });
      renderKitsSoft(true); // only the progress line: don't steal focus from the kit name / search
      const lay = await tq.kitLayout(f.file);
      const bytes = await tq.kitShotBytes(f.file);
      const res = await kitAnalyzeImage(bytes, lay, (i, tot) => {
        kitst.progress = T('Okunuyor {i}/{n}: eşyalar {a}/{b}', { i: n, n: files.length, a: i, b: tot });
        renderKitsSoft(true);
      });
      const c = kitCounts(res, want);
      // multiple images (e.g. injector case open in the second): highest count per item
      for (const [id, v] of Object.entries(c)) found[id] = Math.max(found[id] || 0, v);
      per.push({ name: f.name, items: res.items.length, slots: res.slots.length, ms: res.ms, inv: !!lay.headers.length });
    }
    if (!per.some((p) => p.inv)) {
      toast(T('Bu görüntüde envanter ekranı bulunamadı. Karakter → Ekipman (Gear) ekranında ekran görüntüsü al.'), { ms: 8000, type: 'err' });
    }
    kitst.detail = { at: Date.now(), files: per, found };
    if (create) {
      const items = Object.entries(found)
        .filter(([id]) => itemOf(id))
        .map(([id, count]) => ({ id, count }))
        .sort((a, b) => itName(a.id).localeCompare(itName(b.id)));
      const k = { id: newKitId(), name: T('Yeni kit {n}', { n: kitst.data.kits.length + 1 }), items };
      await kitsSave({ kits: [...kitst.data.kits, k], active: k.id });
      kitst.sel = k.id;
      toast(T('{n} eşyalı kit oluşturuldu. Fazlaları ✕ ile kaldır, adını değiştir.', { n: items.length }), { ms: 7000, type: 'ok' });
      return;
    }
    const cmp = kitCompare(kit, found);
    for (const q of qk) {
      const have = found[q.id] || 0;
      if (have < q.need && !kit.items.some((x) => x.id === q.id)) cmp.missing.push({ id: q.id, need: q.need, have, quest: true });
    }
    await kitsSave({ lastCheck: { at: Date.now(), kitId: kit.id, files: per.map((p) => p.name), found, missing: cmp.missing, quest: qk, questMap: qMap } });
    announceKit(kit, cmp.missing, false);
  } catch (e) {
    toast(T('Kit kontrolü yapılamadı: {e}', { e: e.message }), { type: 'err' });
  } finally {
    kitst.busy = false;
    kitst.progress = '';
    renderKitsSoft();
    if (kitst.again) {
      kitst.again = false;
      setTimeout(() => runKitCheck({ auto: true, since: Date.now() - 3 * 60e3 }), 500);
    }
  }
}

function missingText(missing, max = 5) {
  const parts = missing.slice(0, max).map((m) => (m.need > 1 ? `${itShort(m.id)} ${m.have}/${m.need}` : itShort(m.id)));
  if (missing.length > max) parts.push(T('+{n} daha', { n: missing.length - max }));
  return parts.join(', ');
}
function announceKit(kit, missing, reminder) {
  if (!missing.length) {
    if (!reminder) {
      toast(T('Kit tamam ✓ — {name}', { name: kit.name }), { ms: 5000, type: 'ok' });
      say(T('Kit tamam'));
    }
    return;
  }
  const msg = reminder
    ? T('Raid öncesi hatırlatma — {name}: eksik {list}', { name: kit.name, list: missingText(missing) })
    : T('{name}: {n} eksik — {list}', { name: kit.name, n: missing.length, list: missingText(missing) });
  toast(msg, { ms: 12000, type: 'err' });
  say(missing.length === 1 ? T('Kitte bir eksik: {item}', { item: itShort(missing[0].id) }) : T('Kitte {n} eksik var', { n: missing.length }));
}
// When a match is found / the map starts loading: remind if the last check found anything missing
function kitReminder() {
  const lc = kitst.data?.lastCheck;
  const kit = activeKit();
  if (!kitst.data?.remind || !lc || !kit || lc.kitId !== kit.id) return;
  if (Date.now() - lc.at > 45 * 60e3 || Date.now() - kitst.remindedAt < 5 * 60e3) return;
  if (!lc.missing.length) return;
  kitst.remindedAt = Date.now();
  announceKit(kit, lc.missing, true);
}

// ---------- page ----------
function kitSearchHtml() {
  const q = fold(kitst.q.trim());
  if (q.length < 2 || !idb.data) return '';
  const res = [];
  for (const [id, it] of Object.entries(idb.data.items)) {
    const s = fold(`${it.short} ${it.name}`);
    if (!s.includes(q)) continue;
    res.push([fold(it.short) === q ? 0 : fold(it.short).startsWith(q) ? 1 : 2, id, it]);
    if (res.length > 300) break;
  }
  res.sort((a, b) => a[0] - b[0] || a[2].name.length - b[2].name.length);
  return `<ul class="kt-results">${res
    .slice(0, 10)
    .map(([, id, it]) => `<li data-kadd="${id}">${itemImg(id, 'kt-ico')}<b>${esc(it.short || '')}</b> <span>${esc(it.name)}</span></li>`)
    .join('')}</ul>`;
}

// ---------- shopping list for what's missing ----------
// Buying is always done by the player in the game: the app only says where it's cheapest, copies a name for the flea
// search box and keeps the ticks. It never clicks or buys anything.
function kitBuy(id) {
  const it = itemOf(id);
  if (!it) return null;
  const lvl = state.progress.level;
  const opts = [];
  if (it.buy) opts.push({ price: it.buy.price, trader: it.buy.trader, level: it.buy.level });
  if (fleaOpen() && it.flea && !(lvl && it.fleaMinLevel && lvl < it.fleaMinLevel)) opts.push({ price: it.flea, flea: true });
  return opts.sort((a, b) => a.price - b.price)[0] || null;
}

function kitShopHtml(lc) {
  const bought = new Set(lc.bought || []);
  const groups = new Map(); // where to buy -> rows
  let left = 0;
  let leftN = 0;
  for (const m of lc.missing) {
    const n = Math.max(1, m.need - m.have);
    const src = kitBuy(m.id);
    const key = !src ? '~none' : src.flea ? '~flea' : src.trader;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ id: m.id, n, src, done: bought.has(m.id) });
    if (!bought.has(m.id)) {
      leftN++;
      if (src) left += src.price * n;
    }
  }
  // traders first (most items first), then the flea market, then what can't be bought
  const rank = (k) => (k === '~flea' ? 1 : k === '~none' ? 2 : 0);
  const order = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || groups.get(b).length - groups.get(a).length || a.localeCompare(b));
  const title = (k) => (k === '~flea' ? T('Bit pazarı') : k === '~none' ? T('Tüccarda ve bit pazarında yok') : k);
  const rows = (list) =>
    list
      .map((r) => {
        const name = itName(r.id);
        const price = r.src ? `<span class="kt-price">${rub(r.src.price * r.n)}${r.n > 1 ? `<small>${esc(T('{n} × {p}', { n: r.n, p: rub(r.src.price) }))}</small>` : ''}</span>` : '';
        const ll = r.src?.trader ? `<span class="tag">LL${r.src.level}</span>` : '';
        return `<li class="${r.done ? 'done' : ''}">
          <button class="kt-tick" data-kbought="${r.id}" aria-pressed="${r.done}" title="${esc(r.done ? T('Alınmadı olarak işaretle') : T('Aldım olarak işaretle'))}">${r.done ? '☑' : '☐'}</button>
          ${itemImg(r.id, 'kt-ico')}
          <button class="kt-copy" data-kcopy="${esc(name)}" title="${esc(T('Adı kopyala (bit pazarı aramasına Ctrl+V)'))}"><b>${esc(name)}</b>${r.n > 1 ? ` ×${r.n}` : ''}</button>
          ${ll}${price}</li>`;
      })
      .join('');
  return `<div class="kt-shop">
    <div class="kt-shop-head"><b>${esc(T('Alışveriş listesi'))}</b><span class="muted small">${
      leftN ? esc(T('{n} eşya · toplam {sum}', { n: leftN, sum: rub(left) })) : esc(T('Hepsi alındı ✓'))
    }</span></div>
    ${order.map((k) => `<div class="label">${esc(title(k))}</div><ul class="kt-shop-list">${rows(groups.get(k))}</ul>`).join('')}
    <p class="muted small">${esc(T('Satın almayı oyunda sen yaparsın: bir eşyanın adına tıkla, kopyalanır; bit pazarı aramasına Ctrl+V ile yapıştır. Fiyatlar tarkov.dev ortalamaları, oyundakinden biraz farklı olabilir.'))}</p>
  </div>`;
}

function kitResultHtml(kit) {
  const lc = kitst.data.lastCheck;
  if (!lc || lc.kitId !== kit.id) return `<div class="muted small">${esc(T('Bu kit henüz kontrol edilmedi.'))}</div>`;
  const ago = Math.max(1, Math.round((Date.now() - lc.at) / 60000));
  const found = lc.found || {};
  const rows = kit.items
    .map((x) => {
      const have = found[x.id] || 0;
      const ok = have >= x.count;
      return `<li class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${itemImg(x.id, 'kt-ico')}<span>${esc(itName(x.id))}</span><b>${have}/${x.count}</b></li>`;
    })
    .join('');
  const quest = (lc.quest || []).filter((q) => !kit.items.some((x) => x.id === q.id));
  const qRows = quest
    .map((q) => {
      const have = found[q.id] || 0;
      const ok = have >= q.need;
      return `<li class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${itemImg(q.id, 'kt-ico')}<span>${esc(itName(q.id))} <span class="muted small">${esc(state.taskById.get(q.task)?.name || '')}${q.kind === 'key' ? ' · ' + esc(T('anahtar kutusunda olabilir')) : ''}</span></span><b>${have}/${q.need}</b></li>`;
    })
    .join('');
  const qMapName = state.apiMaps.find((x) => x.normalizedName === lc.questMap)?.name || lc.questMap || '';
  const extra = Object.entries(found).filter(([id]) => !kit.items.some((x) => x.id === id) && !quest.some((q) => q.id === id) && itemOf(id));
  return `<div class="kt-res-head ${lc.missing.length ? 'bad' : 'ok'}">${
    lc.missing.length ? esc(T('{n} eksik', { n: lc.missing.length })) : esc(T('Kit tamam ✓'))
  } <span class="muted small">· ${esc(T('{n} dk önce', { n: ago }))} · ${esc(lc.files.join(', '))}</span></div>
    <ul class="kt-res">${rows}</ul>
    ${lc.missing.length ? kitShopHtml(lc) : ''}
    ${qRows ? `<div class="label">${esc(T('Görev eşyaları ({map})', { map: qMapName }))}</div><ul class="kt-res">${qRows}</ul>` : ''}
    ${extra.length ? `<details class="small"><summary>${esc(T('Kitte olmayan, tanınan eşyalar ({n})', { n: extra.length }))}</summary><div class="kt-extra">${extra.map(([id, n]) => `<span>${esc(itShort(id))}${n > 1 ? ' ×' + n : ''}</span>`).join('')}</div></details>` : ''}`;
}

function kitTabsHtml() {
  return `<div class="kt-tabbar"><div class="tabs seg" role="tablist">${[
    ['kits', 'Kitler'],
    ['gear', 'Ekipman'],
  ]
    .map(([k, l]) => `<button role="tab" aria-selected="${kitst.tab === k}" data-kittab="${k}" class="${kitst.tab === k ? 'active' : ''}">${esc(T(l))}</button>`)
    .join('')}</div></div>`;
}
// The Equipment tab: the loadout builder, on the gun and gear data of the Guns page
function renderGear(root) {
  if (!gs.data) {
    root.innerHTML = kitTabsHtml() + (gs.error ? `<p class="bad pad">${esc(T('Silah verisi alınamadı: {err}', { err: gs.error }))}</p>` : `<div class="gn-wrap"><div class="skeleton-list">${'<div class="sk"></div>'.repeat(6)}</div></div>`);
    if (!gs.error) loadGuns();
    return;
  }
  if (!idb.data && !idb.loading && !idb.error) loadItemDb(false).then(() => page.current === 'kits' && renderKits());
  // keep the cursor in the search box over a redraw
  const act = document.activeElement;
  const typing = act?.id === 'loSearch' ? act.selectionStart : null;
  const scroll = root.scrollTop;
  root.innerHTML = kitTabsHtml() + loadoutHtml();
  root.scrollTop = scroll;
  if (typing != null && $('loSearch')) {
    $('loSearch').focus();
    $('loSearch').setSelectionRange(typing, typing);
  }
}
function renderKits() {
  const root = $('page-kits');
  if (!root) return;
  if (kitst.tab === 'gear') return renderGear(root);
  if (!kitst.data) {
    root.innerHTML = kitst.error
      ? `<p class="bad pad">${esc(T('Kitler okunamadı: {err}', { err: kitst.error }))} <button data-retry="kits">${esc(T('Tekrar dene'))}</button></p>`
      : `<p class="muted pad">${esc(T('Yükleniyor…'))}</p>`;
    return;
  }
  if (!idb.data && !idb.loading && !idb.error) loadItemDb(false).then(() => page.current === 'kits' && renderKits());
  const d = kitst.data;
  const kit = editKit();
  const list = d.kits
    .map(
      (k) => `<li class="${k.id === kit?.id ? 'sel' : ''}" data-ksel="${k.id}">
      <button class="kt-star ${k.id === d.active ? 'on' : ''}" data-kactive="${k.id}" title="${esc(T('Aktif kit (kontrol buna göre yapılır)'))}">${k.id === d.active ? '★' : '☆'}</button>
      <span class="kt-name">${esc(k.name)}</span><span class="muted small">${k.items.reduce((s, x) => s + x.count, 0)}</span></li>`
    )
    .join('');
  const items = kit
    ? kit.items
        .map(
          (x) => `<li>${itemImg(x.id, 'kt-ico')}<span class="kt-iname"><b>${esc(itShort(x.id))}</b> <span class="muted small">${esc(itName(x.id))}</span></span>
        <span class="ctr"><button data-kdec="${x.id}">−</button><b>${x.count}</b><button data-kinc="${x.id}">+</button></span><button class="kt-del" data-kdel="${x.id}" title="${esc(T('Kaldır'))}">✕</button></li>`
        )
        .join('')
    : '';
  root.innerHTML = `${kitTabsHtml()}<div class="kt-wrap">
    <aside class="kt-side">
      <div class="kt-side-head"><b>${esc(T('Kitlerin'))}</b><button data-knew="1">+ ${esc(T('Yeni kit'))}</button></div>
      <ul class="kt-list">${list || `<li class="muted small">${esc(T('Henüz kit yok.'))}</li>`}</ul>
      <button data-kcreate="1" title="${esc(T('Son envanter ekran görüntüsündeki eşyalardan yeni kit yap'))}">📷 ${esc(T('Ekran görüntüsünden kit oluştur'))}</button>
      <label class="check small"><input type="checkbox" id="kRemind" ${d.remind ? 'checked' : ''}/> ${esc(T('Eşleşme bulununca eksikleri hatırlat (sesli)'))}</label>
      <label class="check small" title="${esc(T('Seçili haritadaki aktif görevlerin anahtarları ve yerleştirilecek eşyaları da kontrol edilir'))}"><input type="checkbox" id="kQuest" ${localStorage.getItem('kitQuest') !== '0' ? 'checked' : ''}/> ${esc(T('Görev eşyalarını da kontrol et (seçili harita)'))}</label>
    </aside>
    <section class="kt-main">
      ${
        kit
          ? `<div class="kt-head"><input id="kName" value="${esc(kit.name)}" maxlength="60" />
        ${kit.id === d.active ? `<span class="tag g">${esc(T('aktif'))}</span>` : `<button data-kactive="${kit.id}">${esc(T('Aktif yap'))}</button>`}
        <button data-kdup="${kit.id}">${esc(T('Kopyala'))}</button><button data-kremove="${kit.id}" class="danger">${esc(T('Sil'))}</button></div>
      <div class="kt-add"><input id="kSearch" type="search" placeholder="${esc(T('Eşya ekle (ör. salewa, morphine, m4a1)…'))}" value="${esc(kitst.q)}" autocomplete="off"/>
        <div id="kResults">${kitSearchHtml()}</div></div>
      <ul class="kt-items">${items || `<li class="muted small">${esc(T('Kit boş. Yukarıdan eşya ara ya da ekran görüntüsünden oluştur.'))}</li>`}</ul>`
          : `<div class="kt-empty"><b>${esc(T('Raid öncesi kit kontrolü'))}</b><p>${esc(T('Her raid\'e girdiğin eşyaları bir kere listele. Oyunda envanter ekranının ekran görüntüsünü alınca eksik olanları söylerim.'))}</p><button data-knew="1" class="primary">+ ${esc(T('Yeni kit'))}</button></div>`
      }
    </section>
    <section class="kt-check">
      <b>${esc(T('Kontrol'))}</b>
      <div class="row"><button data-kcheck="1" class="${kit ? 'primary' : ''}" ${kitst.busy || !kit ? 'disabled' : ''} title="${kit ? '' : esc(T('Önce bir kit oluştur'))}">${esc(T('Son ekran görüntülerini kontrol et'))}</button><button data-kpick="1" ${kitst.busy ? 'disabled' : ''}>${esc(T('Dosya seç…'))}</button></div>
      <div id="kProg" class="muted small">${esc(kitst.progress)}</div>
      <div id="kRes">${kit && !kitst.busy ? kitResultHtml(kit) : ''}</div>
      <ul class="kt-tips small muted">
        <li>${T('Oyunda <b>Karakter → Ekipman</b> (ya da raid öncesi envanter) ekranını aç ve ekran görüntüsü tuşuna bas. Kontrol kendiliğinden başlar.')}</li>
        <li>${T('Kutuların içi (enjektör kutusu, doküman çantası…) sadece açıkken görünür: kutuyu açıp bir görüntü daha al, ikisi birlikte sayılır.')}</li>
        <li>${T('Sağdaki depo ve alttaki hızlı kullanım çubuğu sayılmaz. Mermi yığınlarında adet değil yığın sayılır.')}</li>
      </ul>
    </section>
  </div>`;
}
// While typing in search, don't redraw the whole page (so focus isn't lost): only update the results
function renderKitsSoft(progressOnly) {
  if (page.current !== 'kits') return;
  if (progressOnly && $('kProg')) {
    $('kProg').textContent = kitst.progress;
    return;
  }
  renderKits();
}

async function kitMutate(fn) {
  const kit = editKit();
  if (!kit) return;
  const kits = kitst.data.kits.map((k) => (k.id === kit.id ? fn({ ...k, items: k.items.map((x) => ({ ...x })) }) : k));
  await kitsSave({ kits });
  renderKits();
}

function initKitsData() {
  tq.kitsGet()
    .then((d) => {
      kitst.data = d;
      kitst.error = null;
    })
    .catch((e) => (kitst.error = e.message || String(e)))
    .finally(() => page.current === 'kits' && renderKits());
}
function initKitsUi() {
  if (!IS_MAIN) return;
  initKitsData();
  // Screenshot taken in the menu: wait a few seconds (the player may take several images), then check
  tq.onKitShot(() => {
    clearTimeout(kitst.timer);
    kitst.timer = setTimeout(() => runKitCheck({ auto: true, since: Date.now() - 3 * 60e3 }), 4000);
  });
  tq.onGameEvent((ev) => {
    if (ev?.kind === 'matched' || ev?.kind === 'raid-loading') kitReminder();
  });
  const root = $('page-kits');
  if (!root) return;
  // the tabs, and the Equipment tab's clicks (loadout.js)
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.kittab) {
      kitst.tab = b.dataset.kittab;
      localStorage.setItem('kitTab', kitst.tab);
      renderKits();
      root.scrollTop = 0;
    } else if (kitst.tab === 'gear') loClick(b.dataset);
  });
  root.addEventListener('click', async (e) => {
    if (kitst.tab === 'gear') return;
    const t = e.target.closest('[data-ksel],[data-kactive],[data-knew],[data-kcreate],[data-kdup],[data-kremove],[data-kadd],[data-kinc],[data-kdec],[data-kdel],[data-kcheck],[data-kpick],[data-kbought],[data-kcopy]');
    if (!t) return;
    const ds = t.dataset;
    if (ds.kactive) {
      e.stopPropagation();
      await kitsSave({ active: ds.kactive });
      kitst.sel = ds.kactive;
    } else if (ds.ksel) kitst.sel = ds.ksel;
    else if (ds.knew) {
      const k = { id: newKitId(), name: T('Yeni kit {n}', { n: kitst.data.kits.length + 1 }), items: [] };
      await kitsSave({ kits: [...kitst.data.kits, k], active: kitst.data.active || k.id });
      kitst.sel = k.id;
    } else if (ds.kcreate) return runKitCheck({ create: true, since: Date.now() - 10 * 60e3 });
    else if (ds.kdup) {
      const src = kitById(ds.kdup);
      const k = { ...src, id: newKitId(), name: T('{name} (kopya)', { name: src.name }), items: src.items.map((x) => ({ ...x })) };
      await kitsSave({ kits: [...kitst.data.kits, k] });
      kitst.sel = k.id;
    } else if (ds.kremove) {
      const k = kitById(ds.kremove);
      const c = await modal(T('Kiti sil'), `<p>${esc(T('"{name}" silinsin mi?', { name: k.name }))}</p>`, [
        { id: 'no', label: T('Vazgeç') },
        { id: 'yes', label: T('Sil'), primary: true },
      ]);
      if (c !== 'yes') return;
      const kits = kitst.data.kits.filter((x) => x.id !== k.id);
      await kitsSave({ kits, active: kitst.data.active === k.id ? kits[0]?.id || null : kitst.data.active });
      kitst.sel = null;
    } else if (ds.kadd) {
      const id = ds.kadd;
      kitst.q = '';
      return kitMutate((k) => {
        const x = k.items.find((i) => i.id === id);
        if (x) x.count = Math.min(99, x.count + 1);
        else k.items.push({ id, count: 1 });
        return k;
      }).then(() => $('kSearch')?.focus());
    } else if (ds.kinc || ds.kdec) {
      const id = ds.kinc || ds.kdec;
      return kitMutate((k) => {
        const x = k.items.find((i) => i.id === id);
        if (x) x.count = Math.max(1, Math.min(99, x.count + (ds.kinc ? 1 : -1)));
        return k;
      });
    } else if (ds.kdel) return kitMutate((k) => ({ ...k, items: k.items.filter((i) => i.id !== ds.kdel) }));
    else if (ds.kbought) {
      const lc = kitst.data.lastCheck;
      const set = new Set(lc.bought || []);
      set.has(ds.kbought) ? set.delete(ds.kbought) : set.add(ds.kbought);
      await kitsSave({ lastCheck: { ...lc, bought: [...set] } });
    } else if (ds.kcopy) {
      return navigator.clipboard
        .writeText(ds.kcopy)
        .then(() => toast(T('Kopyalandı: {name}', { name: ds.kcopy }), { type: 'ok', ms: 1800 }))
        .catch(() => toast(T('Kopyalanamadı; adı seçip Ctrl+C ile kopyala.'), { type: 'err' }));
    } else if (ds.kcheck) return runKitCheck({});
    else if (ds.kpick) return runKitCheck({ pick: true });
    renderKits();
  });
  root.addEventListener('input', (e) => {
    if (kitst.tab === 'gear') return loInput(e) && renderKits();
    if (e.target.id === 'kSearch') {
      kitst.q = e.target.value;
      $('kResults').innerHTML = kitSearchHtml();
    }
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.id === 'kSearch' && e.key === 'Enter') root.querySelector('[data-kadd]')?.click();
  });
  root.addEventListener('change', async (e) => {
    if (kitst.tab === 'gear') return loChange(e) && renderKits();
    if (e.target.id === 'kName') {
      const name = e.target.value.trim();
      if (name) await kitMutate((k) => ({ ...k, name }));
    } else if (e.target.id === 'kRemind') await kitsSave({ remind: e.target.checked });
    else if (e.target.id === 'kQuest') localStorage.setItem('kitQuest', e.target.checked ? '1' : '0');
  });
}
