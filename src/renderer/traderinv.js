'use strict';
/* global $, esc, state, page, idb, loadItemDb, itemOf, itemImg, needsOf, haveOf, moneyFmt, rub, modal, fold, openItem, showPage */
// Trader inventory: cash sales + barters, open/locked by loyalty level.
// Items "cheaper than the flea market" and those needed for quests/hideout are marked.

const tinv = { trader: null, tab: 'cash', q: '', onlyOpen: false };

function tinvRows() {
  const d = idb.data;
  const ll = state.progress.traderLevels?.[tinv.trader] ?? null;
  const q = fold(tinv.q.trim());
  const match = (id) => {
    if (!q) return true;
    const it = itemOf(id);
    return it && (fold(it.name).includes(q) || fold(it.short).includes(q));
  };
  const lockInfo = (level, task) => {
    const t = task ? state.taskById.get(task) : null;
    const taskDone = !task || state.progress.quests[task]?.status === 'completed';
    const llOk = ll == null || level <= ll;
    return { open: llOk && taskDone, llOk, taskDone, taskName: t?.name || (task ? T('görev') : null), known: ll != null };
  };
  if (tinv.tab === 'cash') {
    return (d.offers || [])
      .filter((o) => o.traderKey === tinv.trader && match(o.item))
      .map((o) => ({ ...o, lock: lockInfo(o.level, o.task) }))
      .filter((o) => !tinv.onlyOpen || o.lock.open)
      .sort((a, b) => a.level - b.level || (itemOf(a.item)?.name || '').localeCompare(itemOf(b.item)?.name || '', LOCALE));
  }
  return (d.barters || [])
    .filter((b) => b.traderKey === tinv.trader && (match(b.output.item) || b.inputs.some((i) => match(i.item))))
    .map((b) => ({ ...b, lock: lockInfo(b.level, b.task) }))
    .filter((b) => !tinv.onlyOpen || b.lock.open)
    .sort((a, b) => a.level - b.level);
}

function tinvLockHtml(l, level) {
  if (l.open) return `<span class="tl ok">LL${level}</span>`;
  const why = [!l.llOk ? T('LL{n} gerekli', { n: level }) : null, !l.taskDone ? T('görev: {name}', { name: esc(l.taskName) }) : null].filter(Boolean).join(' · ');
  return `<span class="tl lock" title="${why}">🔒 LL${level}${!l.taskDone ? ' + ' + T('görev') : ''}</span>`;
}
function tinvNeedTag(id) {
  const n = needsOf(id);
  const left = Math.max(0, n.total - haveOf(id));
  return left ? `<span class="tag a">${T('gerekli {n}', { n: left })}${n.fir ? ' · FiR' : ''}</span>` : '';
}

function tinvBody() {
  const rows = tinvRows();
  const head = `<div class="tinv-head">
      <div class="tabs seg"><button data-ttab="cash" class="${tinv.tab === 'cash' ? 'active' : ''}">${T('Satın al')}</button><button data-ttab="barter" class="${tinv.tab === 'barter' ? 'active' : ''}">${T('Takas')}</button></div>
      <input id="tinvQ" type="search" placeholder="${T('Eşya ara…')}" value="${esc(tinv.q)}"/>
      <label class="check"><input type="checkbox" id="tinvOpen" ${tinv.onlyOpen ? 'checked' : ''}/> ${T('sadece açık olanlar')}</label>
    </div>`;
  const ll = state.progress.traderLevels?.[tinv.trader];
  const note = ll == null ? `<p class="muted small">${T('Sadakat seviyeni Tüccarlar sayfasında seçersen kilitli olanlar ayrıca işaretlenir.')}</p>` : '';
  if (!rows.length) return `${head}${note}<p class="muted">${T('Bu tüccarda gösterilecek bir şey yok.')}</p>`;
  const list =
    tinv.tab === 'cash'
      ? rows
          .slice(0, 400)
          .map((o) => {
            const it = itemOf(o.item);
            if (!it) return '';
            const cheaper = it.flea && o.priceRUB && o.priceRUB < it.flea ? `<span class="tag g" title="${T('Bit pazarı ~{price}', { price: rub(it.flea) })}">${T('bit pazarından %{n} ucuz', { n: Math.round((1 - o.priceRUB / it.flea) * 100) })}</span>` : '';
            return `<li class="${o.lock.open ? '' : 'locked'}" data-open="${o.item}">${itemImg(o.item, 'ic')}
              <span class="nm">${esc(it.name)} ${tinvNeedTag(o.item)} ${cheaper}</span>
              <span class="pr">${moneyFmt(o.price, o.currency)}${o.limit ? `<small>${T('limit {n}', { n: o.limit })}</small>` : ''}</span>${tinvLockHtml(o.lock, o.level)}</li>`;
          })
          .join('')
      : rows
          .slice(0, 300)
          .map((b) => {
            const cost = b.inputs.reduce((s, i) => s + (itemOf(i.item)?.flea || itemOf(i.item)?.buy?.price || 0) * i.count, 0);
            const val = itemOf(b.output.item)?.flea || 0;
            const prof = cost && val ? val * b.output.count - cost : null;
            return `<li class="barter ${b.lock.open ? '' : 'locked'}">
              <span class="ins">${b.inputs.map((i) => `<span class="bi" data-open="${i.item}" title="${esc(itemOf(i.item)?.name || '')}">${itemImg(i.item, 'ic')}<b>${i.count}</b></span>`).join('')}</span>
              <span class="arrow">→</span>
              <span class="bi out" data-open="${b.output.item}">${itemImg(b.output.item, 'ic')}<span class="nm">${esc(itemOf(b.output.item)?.name || '?')}${b.output.count > 1 ? ' ×' + b.output.count : ''} ${tinvNeedTag(b.output.item)}</span></span>
              <span class="pr">${prof != null ? `<span class="${prof >= 0 ? 'ok' : 'bad'}">${prof >= 0 ? '+' : ''}${rub(prof)}</span><small>${T('bit pazarına göre')}</small>` : ''}</span>${tinvLockHtml(b.lock, b.level)}</li>`;
          })
          .join('');
  return `${head}${note}<ul class="tinv-list">${list}</ul><p class="muted small">${T("{n} satır. Fiyatlar tarkov.dev'den (mod: {mode}); tüccar indirimleri ve itibar dahil değil.", { n: rows.length, mode: esc(MODE_TR[state.progress.mode] || state.progress.mode || '') })}</p>`;
}

async function openTraderInventory(key) {
  if (!idb.data) await loadItemDb(false);
  if (!idb.data) return toast(T('Eşya verisi alınamadı: {err}', { err: idb.error || '?' }), { type: 'err' });
  tinv.trader = key;
  const tr = page.traders?.list?.find((t) => t.normalizedName === key);
  const p = modal(`${tr?.imageLink ? `<img class="tinv-av" src="${esc(tr.imageLink)}" alt=""/>` : ''}${esc(tr?.name || key)} · ${T('envanter')}`, `<div id="tinvBody">${tinvBody()}</div>`, [{ id: 'ok', label: T('Kapat'), primary: true }]);
  document.querySelector('#modal .dialog')?.classList.add('wide');
  const rerender = () => {
    const pos = $('tinvQ')?.selectionStart;
    $('tinvBody').innerHTML = tinvBody();
    const q = $('tinvQ');
    if (q && pos != null) {
      q.focus();
      q.setSelectionRange(pos, pos);
    }
  };
  $('modalBody').oninput = (e) => {
    if (e.target.id === 'tinvQ') {
      tinv.q = e.target.value;
      rerender();
    }
  };
  $('modalBody').onchange = (e) => {
    if (e.target.id === 'tinvOpen') {
      tinv.onlyOpen = e.target.checked;
      rerender();
    }
  };
  $('modalBody').onclick = (e) => {
    const t = e.target.closest('[data-ttab]');
    if (t) {
      tinv.tab = t.dataset.ttab;
      return rerender();
    }
    const o = e.target.closest('[data-open]');
    if (o && typeof openItem === 'function') {
      document.querySelector('#modalButtons [data-choice="ok"]')?.click();
      openItem(o.dataset.open);
    }
  };
  await p;
  document.querySelector('#modal .dialog')?.classList.remove('wide');
  $('modalBody').oninput = $('modalBody').onchange = $('modalBody').onclick = null;
}
