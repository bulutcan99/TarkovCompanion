'use strict';
/* global gs, ls, esc, T, toast, rub, fold, LOCALE, idb, gunPrice, sellOf, buildParts, buildStats, getBuild, gunAmmo, renderKits, showPage, priceOptsHtml */
// Loadout builder (the Kits page's "Ekipman" tab): headwear, face cover, eyewear, headset, body armor, chest rig,
// backpack and a gun, with the total weight, the movement, turning and ergonomics penalties, armor classes and price.
// Gear data: tarkov.dev's item list (data:guns -> gear). Armor numbers are the item as sold, with its default plates.
// The gun is the build you have for it on the builder. Buying is done by the player in the game.

const LO_SLOTS = [
  ['head', 'Başlık'],
  ['face', 'Yüz örtüsü'],
  ['eyes', 'Gözlük'],
  ['ears', 'Kulaklık'],
  ['armor', 'Zırh'],
  ['rig', 'Yelek'],
  ['back', 'Sırt çantası'],
];
const lo = {
  cur: ls('loCur', {}), // slot -> item id, gun -> gun id
  saved: ls('loSaved', []), // [{ name, cur }]
  open: null, // the slot whose picker is open
  q: '',
  sort: ls('loSort', { k: 'cls', dir: -1 }),
  minCls: 0,
  maxKg: '',
  maxPen: '',
  buyable: false,
  showOff: false, // list what can't be worn with what's on too (disabled)
  saveOpen: false,
};
const loSave = () => {
  localStorage.setItem('loCur', JSON.stringify(lo.cur));
  localStorage.setItem('loSaved', JSON.stringify(lo.saved));
  localStorage.setItem('loSort', JSON.stringify(lo.sort));
};
const loItem = (slot, id) => gs.data?.gear?.[slot]?.[id] || null;
const loName = (it) => it?.name || it?.short || '?';

// Hit zones in plain words ("Collider Type RibcageUp" arrives as "RibcageUp")
const LO_ZONES = {
  ParietalHead: 'Tepe',
  BackHead: 'Ense',
  Ears: 'Kulaklar',
  HeadCommon: 'Yüz',
  Eyes: 'Gözler',
  Jaws: 'Çene',
  NeckFront: 'Boyun',
  NeckBack: 'Boyun',
  plate: 'Plaka',
  RibcageUp: 'Göğüs',
  SpineTop: 'Göğüs',
  RibcageLow: 'Karın',
  SpineDown: 'Karın',
  LeftSideChestUp: 'Yanlar',
  RightSideChestUp: 'Yanlar',
  LeftSideChestDown: 'Yanlar',
  RightSideChestDown: 'Yanlar',
  LeftUpperArm: 'Omuzlar',
  RightUpperArm: 'Omuzlar',
  Pelvis: 'Kasık',
  PelvisBack: 'Kasık',
};
const loZones = (it) => [...new Set((it.zones || []).map((z) => (LO_ZONES[z] ? T(LO_ZONES[z]) : z)))];
const LO_DEAF = { None: 0, Low: 1, Medium: 2, High: 3 };
const LO_DEAF_LABEL = ['Yok', 'Az', 'Orta', 'Çok'];

// What the worn items block: { slot: the slot of the item that blocks it }
function loBlocks(cur) {
  const out = {};
  for (const s of ['head', 'face']) {
    const it = loItem(s, cur[s]);
    if (!it) continue;
    if (it.bh) out.ears ||= s;
    if (it.be) out.eyes ||= s;
    if (s === 'face' && it.bw) out.head ||= s;
  }
  if (loItem('rig', cur.rig)?.cls > 0) out.armor = 'rig'; // an armored rig takes the place of body armor
  return out;
}
// Two worn items that the game won't put on together (an Altyn and most masks): either lists the other, or its slot
function loClash(sa, a, sb, b) {
  const x = loItem(sa, a);
  const y = loItem(sb, b);
  if (!x || !y) return false;
  return (x.conf || []).includes(b) || (y.conf || []).includes(a) || (x.cs || []).includes(sb) || (y.cs || []).includes(sa);
}
// The loadout with an item put on in a slot: whatever it blocks or clashes with comes off, and so does whatever blocks
// its own slot (the new item wins). -> { cur, removed: [[slot, id]] }
function loResolve(slot, id) {
  const cur = { ...lo.cur, [slot]: id };
  const removed = [];
  for (let i = 0; i < 8; i++) {
    const hit = Object.entries(loBlocks(cur)).find(([s]) => cur[s]);
    const drop = hit ? (hit[0] === slot ? hit[1] : hit[0]) : LO_SLOTS.map(([s]) => s).find((s) => s !== slot && cur[s] && loClash(slot, id, s, cur[s]));
    if (!drop) break;
    removed.push([drop, cur[drop]]);
    delete cur[drop];
  }
  return { cur, removed };
}
// Put an item on. Returns what came off: [[slot, id]]
function loPut(slot, id) {
  const { cur, removed } = loResolve(slot, id);
  lo.cur = cur;
  loSave();
  return removed;
}

function loGun() {
  const gun = lo.cur.gun && gs.byId?.get(lo.cur.gun);
  if (!gun) return null;
  const tree = getBuild(gun);
  const st = buildStats(gun, tree, gunAmmo(gun));
  // price of the build as on the builder: the gun (with its default parts, if so chosen) and every other part
  const def = new Set(gun.preset || []);
  const gp = gunPrice(gun.id);
  let buy = gs.buyGun && gp ? gp.price : 0;
  let sell = sellOf(gun.id);
  let none = gs.buyGun && !gp ? 1 : 0;
  for (const id of buildParts(tree)) {
    sell += sellOf(id);
    if (gs.buyGun && def.has(id)) continue;
    const pr = gunPrice(id);
    if (pr) buy += pr.price;
    else none++;
  }
  return { gun, st, buy, sell, none };
}

function loTotals() {
  const t = { w: 0, sp: 0, tp: 0, ep: 0, buy: 0, sell: 0, none: 0, head: 0, body: 0 };
  for (const [s] of LO_SLOTS) {
    const it = loItem(s, lo.cur[s]);
    if (!it) continue;
    t.w += it.w || 0;
    t.sp += it.sp || 0;
    t.tp += it.tp || 0;
    t.ep += it.ep || 0;
    const pr = gunPrice(lo.cur[s]);
    if (pr) t.buy += pr.price;
    else t.none++;
    t.sell += sellOf(lo.cur[s]);
    if ((s === 'head' || s === 'face') && it.cls > t.head) t.head = it.cls;
    if ((s === 'armor' || s === 'rig') && it.cls > t.body) t.body = it.cls;
  }
  const g = loGun();
  if (g) {
    t.w += g.st.weight;
    t.buy += g.buy;
    t.sell += g.sell;
    t.none += g.none;
    // gear's ergonomics penalty is a percentage of the gun's ergonomics
    t.gunErgo = Math.max(0, Math.round(g.st.ergo * (1 + t.ep / 100)));
  }
  t.g = g;
  return t;
}

const loPct = (v) => (v ? `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}%` : '0%');
const loImg = (it, cls) => (it?.img ? `<img class="${cls}" src="${esc(it.img)}" alt="" loading="lazy"/>` : `<span class="noimg ${cls}"></span>`);
function loBrief(slot, it) {
  const bits = [];
  if (it.cls) bits.push(T('Sınıf {n}', { n: it.cls }));
  if (it.cap) bits.push(T('{n} hücre', { n: it.cap }));
  if (it.sp || it.tp || it.ep) bits.push(`${loPct(it.sp)} / ${loPct(it.tp)} / ${loPct(it.ep)}`);
  bits.push(`${(it.w || 0).toFixed(2)} kg`);
  return bits.join(' · ');
}

function loCardHtml(slot, label, blocks) {
  const id = lo.cur[slot];
  const it = loItem(slot, id);
  const by = blocks[slot];
  const open = lo.open === slot;
  const pr = it ? gunPrice(id) : null;
  return `<div class="lo-card ${open ? 'open' : ''} ${by ? 'blocked' : ''}">
    <button class="lo-pick" data-loopen="${slot}" aria-expanded="${open}">
      <span class="lo-sl">${esc(T(label))}</span>
      ${it ? loImg(it, 'lo-img') : `<span class="lo-empty">${esc(by ? T('{name} engelliyor', { name: loName(loItem(by, lo.cur[by])) }) : T('boş'))}</span>`}
      ${it ? `<span class="lo-nm">${esc(loName(it))}</span><span class="lo-br small muted">${esc(loBrief(slot, it))}</span><span class="lo-pr small">${pr ? rub(pr.price) : esc(T('satılmıyor'))}</span>` : ''}
    </button>
    ${it ? `<button class="lo-x" data-lodel="${slot}" title="${esc(T('Çıkar'))}" aria-label="${esc(T('Çıkar'))}">✕</button>` : ''}
  </div>`;
}

function loGunCardHtml(g) {
  const guns = [...gs.data.guns].sort((a, b) => a.name.localeCompare(b.name, LOCALE));
  return `<div class="lo-card lo-gun">
    <div class="lo-pick">
      <span class="lo-sl">${esc(T('Silah'))}</span>
      <select id="loGunSel" aria-label="${esc(T('Silah'))}"><option value="">${esc(T('Silah yok'))}</option>${guns.map((x) => `<option value="${x.id}" ${x.id === lo.cur.gun ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      ${
        g
          ? `<span class="lo-br small muted">${esc(T('Ergo {e} · tepme {r}/{h} · {w} kg', { e: g.st.ergo, r: g.st.rv, h: g.st.rh, w: g.st.weight.toFixed(2) }))}</span>
             <span class="lo-pr small">${rub(g.buy)}</span>
             <button data-loedit="1">${esc(T('Dizilimi düzenle'))}</button>`
          : `<span class="small muted">${esc(T('Silahın, Silahlar sayfasında kurduğun dizilimiyle sayılır.'))}</span>`
      }
    </div>
  </div>`;
}

// Columns of the picker, per slot: [key, label, value for sorting, cell html, best first (-1 = high first)]
const LO_COLS = {
  cls: ['Sınıf', (it) => it.cls || 0, (it) => (it.cls ? `<b>${it.cls}</b>` : '—'), -1],
  dur: ['Dayanıklılık', (it) => it.dur || 0, (it) => (it.dur ? Math.round(it.dur) : '—'), -1],
  zones: ['Bölgeler', (it) => (it.zones || []).length, (it) => `<span class="small">${esc(loZones(it).join(', ') || '—')}</span>`, -1],
  ric: ['Sekme', (it) => it.ric ?? -1, (it) => (it.ric == null ? '—' : `${it.ric}%`), -1],
  deaf: ['Ses kısma', (it) => LO_DEAF[it.deaf] ?? -1, (it) => (it.deaf ? esc(T(LO_DEAF_LABEL[LO_DEAF[it.deaf]] || it.deaf)) : '—'), 1],
  cap: ['Hücre', (it) => it.cap || 0, (it) => it.cap || '—', -1],
  sp: ['Hız', (it) => it.sp || 0, (it) => loPct(it.sp), -1],
  tp: ['Dönüş', (it) => it.tp || 0, (it) => loPct(it.tp), -1],
  ep: ['Ergo', (it) => it.ep || 0, (it) => loPct(it.ep), -1],
  w: ['Kg', (it) => it.w || 0, (it) => (it.w || 0).toFixed(2), 1],
};
const LO_SLOT_COLS = {
  head: ['cls', 'dur', 'zones', 'ric', 'deaf', 'sp', 'tp', 'ep', 'w'],
  face: ['cls', 'dur', 'zones', 'ric', 'w'],
  eyes: ['cls', 'dur', 'w'],
  ears: ['w'],
  armor: ['cls', 'dur', 'zones', 'sp', 'tp', 'ep', 'w'],
  rig: ['cls', 'dur', 'zones', 'cap', 'sp', 'tp', 'ep', 'w'],
  back: ['cap', 'sp', 'tp', 'ep', 'w'],
};

function loPickerHtml(slot, blocks) {
  const all = Object.entries(gs.data.gear?.[slot] || {});
  const cols = LO_SLOT_COLS[slot];
  const q = fold(lo.q.trim());
  const maxKg = parseFloat(lo.maxKg);
  const maxPen = parseFloat(lo.maxPen);
  let rows = all
    .map(([id, it]) => ({ id, it, pr: gunPrice(id) }))
    .filter(({ it, pr }) => {
      if (q && !fold(`${it.name} ${it.short}`).includes(q)) return false;
      if (lo.minCls && (it.cls || 0) < lo.minCls) return false;
      if (maxKg > 0 && (it.w || 0) > maxKg) return false;
      if (maxPen >= 0 && Math.max(-(it.sp || 0), -(it.tp || 0), -(it.ep || 0)) > maxPen) return false;
      return !lo.buyable || !!pr;
    });
  const k = cols.includes(lo.sort.k) || lo.sort.k === 'price' ? lo.sort.k : cols[0];
  const val = (r) => (k === 'price' ? (r.pr ? r.pr.price : Infinity) : LO_COLS[k][1](r.it));
  const dir = k === 'price' ? 1 : lo.sort.dir;
  // what's worn first stays: an item that would take something off (it blocks it, or the game won't wear the two
  // together, like an Altyn and most masks and headsets) can't be picked; it is hidden unless asked for, then greyed
  const offOf = (id) => loResolve(slot, id).removed.map(([s, x]) => loName(loItem(s, x)));
  for (const r of rows) r.off = offOf(r.id);
  const nOff = rows.filter((r) => r.off.length).length;
  if (!lo.showOff) rows = rows.filter((r) => !r.off.length);
  rows.sort((a, b) => (k === 'cls' ? 0 : (a.off.length > 0) - (b.off.length > 0)) || (val(a) - val(b)) * dir || (a.pr?.price ?? Infinity) - (b.pr?.price ?? Infinity));
  const shown = rows.length;
  rows = rows.slice(0, 300);
  const th = (key, label) => `<th class="num"><button class="gn-th ${k === key ? 'on' : ''}" data-losort="${key}">${esc(T(label))}${k === key ? (dir < 0 ? ' ▾' : ' ▴') : ''}</button></th>`;
  let lastCls = null;
  const body = rows
    .map(({ id, it, pr, off }) => {
      const head = k === 'cls' && it.cls !== lastCls ? `<tr class="lo-grp"><td colspan="${cols.length + 3}">${esc(it.cls ? T('Sınıf {n}', { n: it.cls }) : T('Zırhsız'))}</td></tr>` : '';
      lastCls = it.cls;
      const on = lo.cur[slot] === id;
      const notes = [it.bh && T('kulaklık takılmaz'), it.be && T('gözlük takılmaz'), slot === 'face' && it.bw && T('başlık takılmaz'), slot === 'rig' && it.cls > 0 && T('zırhlı yelek: zırh takılmaz'), it.plates && T('{n} plaka yuvası', { n: it.plates })].filter(Boolean);
      return `${head}<tr class="${on ? 'on' : ''} ${off.length ? 'lo-off' : ''}">
        <td><button class="gb-put" data-loput="${id}" ${off.length ? 'disabled' : ''}>${loImg(it, 'kt-ico')}<span class="gb-name"><b>${esc(loName(it))}</b>${notes.length ? `<span class="small muted">${esc(notes.join(' · '))}</span>` : ''}${off.length ? `<span class="small bad">${esc(T('Şununla takılmaz: {list}', { list: off.join(', ') }))}</span>` : ''}</span></button></td>
        ${cols.map((c) => `<td class="num">${LO_COLS[c][2](it)}</td>`).join('')}
        <td class="num">${pr ? `${rub(pr.price)}<div class="small muted">${esc(pr.flea ? T('Bit pazarı') : `${pr.trader} LL${pr.level}`)}</div>` : `<span class="muted">${esc(T('satılmıyor'))}</span>`}</td>
      </tr>`;
    })
    .join('');
  const by = blocks[slot];
  return `<div class="lo-picker">
    ${by ? `<p class="small bad">${esc(T('{name} bu slotu engelliyor: önce onu çıkar.', { name: loName(loItem(by, lo.cur[by])) }))}</p>` : ''}
    <div class="row wrap lo-filters">
      <input id="loSearch" type="search" placeholder="${esc(T('Ara…'))}" value="${esc(lo.q)}" aria-label="${esc(T('Ara…'))}"/>
      ${cols.includes('cls') ? `<label class="small">${esc(T('En az sınıf'))} <select id="loMinCls">${[0, 1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}" ${n === lo.minCls ? 'selected' : ''}>${n || '—'}</option>`).join('')}</select></label>` : ''}
      <label class="small">${esc(T('En fazla kg'))} <input id="loMaxKg" type="number" min="0" step="0.5" value="${esc(lo.maxKg)}" style="width:70px"/></label>
      ${cols.includes('sp') ? `<label class="small">${esc(T('En fazla ceza %'))} <input id="loMaxPen" type="number" min="0" step="1" value="${esc(lo.maxPen)}" style="width:70px"/></label>` : ''}
      <label class="check small"><input type="checkbox" id="loBuyable" ${lo.buyable ? 'checked' : ''}/> ${esc(T('Sadece satın alınabilenler'))}</label>
      ${nOff ? `<label class="check small"><input type="checkbox" id="loShowOff" ${lo.showOff ? 'checked' : ''}/> ${esc(T('Takılamayanları da göster ({n})', { n: nOff }))}</label>` : ''}
      <span class="muted small">${esc(T('{n} eşya', { n: shown }))}</span>
    </div>
    <div class="gb-opts"><table class="gb-ptable lo-table"><thead><tr><th>${esc(T('Eşya'))}</th>${cols.map((c) => th(c, LO_COLS[c][0])).join('')}${th('price', 'Fiyat')}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length + 2}" class="muted">${esc(T('Eşleşen eşya yok.'))}</td></tr>`}</tbody></table></div>
  </div>`;
}

function loStat(label, v, cls = '') {
  return `<div class="lo-stat ${cls}"><span class="muted small">${esc(T(label))}</span><b>${v}</b></div>`;
}

function loadoutHtml() {
  const blocks = loBlocks(lo.cur);
  const t = loTotals();
  const pen = (v) => `<span class="${v < 0 ? 'bad' : ''}">${loPct(v)}</span>`;
  return `<div class="gn-wrap lo-wrap">
    <p class="muted small">${esc(T('Raid ekipmanını kur: toplam ağırlık, hareket, dönüş ve ergonomi cezaları, koruma sınıfları ve fiyat. Zırhlar satıldığı hâliyle (varsayılan plakalarıyla) sayılır.'))}</p>
    ${priceOptsHtml()}
    <div class="row wrap lo-savebar">
      <label class="small">${esc(T('Kayıtlı ekipman'))} <select id="loSavedSel"><option value="">—</option>${lo.saved.map((s, i) => `<option value="${i}">${esc(s.name)}</option>`).join('')}</select></label>
      <button data-losaveopen="1">${esc(T('Kaydet…'))}</button>
      <button data-losaveddel="1">${esc(T('Kaydı sil'))}</button>
      <button data-loclear="1">${esc(T('Hepsini çıkar'))}</button>
      ${lo.saveOpen ? `<span class="gb-inline"><input id="loSaveName" maxlength="40" value="${esc(T('Ekipman {n}', { n: lo.saved.length + 1 }))}" aria-label="${esc(T('Ad'))}"/><button class="primary" data-losave="1">${esc(T('Kaydet'))}</button><button data-losaveopen="0">${esc(T('Vazgeç'))}</button></span>` : ''}
    </div>
    <div class="lo-totals" role="status">
      ${loStat('Ağırlık', `${t.w.toFixed(2)} kg`)}
      ${loStat('Hareket hızı', pen(t.sp))}
      ${loStat('Dönüş hızı', pen(t.tp))}
      ${loStat('Ergonomi', pen(t.ep))}
      ${t.gunErgo != null ? loStat('Silah ergonomisi', `${t.gunErgo} <span class="muted small">/ ${t.g.st.ergo}</span>`) : ''}
      ${loStat('Kafa koruması', t.head ? T('Sınıf {n}', { n: t.head }) : '—')}
      ${loStat('Gövde koruması', t.body ? T('Sınıf {n}', { n: t.body }) : '—')}
      ${loStat('Satın alma', idb.data ? rub(t.buy) : '…', 'lo-money')}
      ${loStat('Tüccara satış', idb.data ? rub(t.sell) : '…', 'lo-money')}
    </div>
    ${t.none ? `<p class="small bad">${esc(T('{n} eşya şu ayarlarla satın alınamıyor; fiyata dahil değil.', { n: t.none }))}</p>` : ''}
    <div class="lo-grid">
      ${LO_SLOTS.map(([s, l]) => loCardHtml(s, l, blocks)).join('')}
      ${loGunCardHtml(t.g)}
    </div>
    ${lo.open ? loPickerHtml(lo.open, blocks) : `<p class="muted small">${esc(T('Bir slota tıkla, takılabilecekleri listele.'))}</p>`}
    <p class="muted small">${esc(T('Silah ergonomisi, ekipmanın ergonomi cezası kadar düşer. Satın almayı oyunda sen yaparsın.'))}</p>
  </div>`;
}

// Event hooks called from guns.js; each returns true when it handled the event (and redrew the page)
function loClick(ds) {
  if (ds.loopen) {
    lo.open = lo.open === ds.loopen ? null : ds.loopen;
    lo.q = '';
  } else if (ds.lodel) {
    delete lo.cur[ds.lodel];
    loSave();
  } else if (ds.loput) {
    const slot = lo.open;
    if (loResolve(slot, ds.loput).removed.length) return true; // can't be worn with what's on
    const removed = loPut(slot, ds.loput);
    if (removed.length) toast(T('Çıkarıldı: {list}', { list: removed.map(([s, id]) => loName(loItem(s, id))).join(', ') }), { ms: 2500 });
    lo.open = null;
  } else if (ds.losort) {
    lo.sort = lo.sort.k === ds.losort && ds.losort !== 'price' ? { k: ds.losort, dir: -lo.sort.dir } : { k: ds.losort, dir: LO_COLS[ds.losort]?.[3] || 1 };
    loSave();
  } else if (ds.loedit) {
    // the gun's build is edited on the Guns page; its Back button comes back here
    gs.gun = lo.cur.gun;
    gs.open = null;
    gs.from = 'kits';
    gs.btab = 'build';
    showPage('guns');
    return true;
  } else if (ds.losaveopen) {
    lo.saveOpen = ds.losaveopen === '1';
  } else if (ds.losave) {
    const name = (document.getElementById('loSaveName')?.value || '').trim() || T('Ekipman {n}', { n: lo.saved.length + 1 });
    lo.saved = [...lo.saved.filter((s) => s.name !== name), { name, cur: { ...lo.cur } }];
    lo.saveOpen = false;
    loSave();
    toast(T('Kaydedildi: {name}', { name }), { type: 'ok', ms: 1800 });
  } else if (ds.losaveddel) {
    const i = +(document.getElementById('loSavedSel')?.value ?? '');
    const s = document.getElementById('loSavedSel')?.value !== '' && lo.saved[i];
    if (!s) return toast(T('Önce silinecek kaydı seç.')), true;
    lo.saved = lo.saved.filter((_, j) => j !== i);
    loSave();
    toast(T('Silindi: {name}', { name: s.name }), { ms: 1800 });
  } else if (ds.loclear) {
    lo.cur = {};
    loSave();
  } else return false;
  renderKits();
  return true;
}
function loChange(e) {
  const id = e.target.id;
  if (id === 'gunOnlyLL' || id === 'gunFleaOpt') {
    // the price options, shared with the Guns page
    if (id === 'gunOnlyLL') gs.onlyLL = e.target.checked;
    else gs.flea = e.target.checked;
    localStorage.setItem(id === 'gunOnlyLL' ? 'gunOnlyLL' : 'gunFlea', e.target.checked ? '1' : '0');
  } else if (id === 'loGunSel') {
    lo.cur = { ...lo.cur, gun: e.target.value || undefined };
    loSave();
  } else if (id === 'loSavedSel' && e.target.value !== '') {
    const s = lo.saved[+e.target.value];
    if (s) lo.cur = { ...s.cur };
    loSave();
  } else if (id === 'loMinCls') lo.minCls = +e.target.value;
  else if (id === 'loBuyable') lo.buyable = e.target.checked;
  else if (id === 'loShowOff') lo.showOff = e.target.checked;
  else if (id === 'loMaxKg') lo.maxKg = e.target.value;
  else if (id === 'loMaxPen') lo.maxPen = e.target.value;
  else return false;
  return true;
}
function loInput(e) {
  if (e.target.id !== 'loSearch') return false;
  lo.q = e.target.value;
  return true;
}
