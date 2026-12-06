'use strict';
/* global tq, state, $, esc, questFocus, focusQuest, IS_MAIN */
// The card for the quest in focus on the map: its objectives as steps (click one to show it) and the photos from
// the quest's guide on the Tarkov wiki (fetched only when a quest is opened, cached for 7 days; CC BY-SA, with a link back).

const wikiGuides = new Map(); // wikiLink → { state: 'loading' | 'ok' | 'none' | 'error', steps }

// The wiki page's "Guide" section: each paragraph and the photos under it make a step
function parseWikiGuide(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const h = doc.getElementById('Guide')?.closest('h2');
  if (!h) return [];
  const steps = [];
  let cur = null;
  for (let n = h.nextElementSibling; n && n.tagName !== 'H2'; n = n.nextElementSibling) {
    if (n.matches('table, .navbox, .mw-editsection')) continue;
    const imgs = [...n.querySelectorAll('img')].filter((im) => !im.closest('table') && +(im.getAttribute('width') || 0) >= 120);
    if (!imgs.length) {
      const text = n.textContent.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      if (cur && !cur.photos.length) cur.text += (cur.text ? '\n' : '') + text;
      else steps.push((cur = { text, photos: [] }));
      continue;
    }
    if (!cur) steps.push((cur = { text: '', photos: [] }));
    for (const im of imgs) {
      const src = im.getAttribute('data-src') || im.getAttribute('src') || '';
      if (!/^https:\/\/static\.wikia\.nocookie\.net\//.test(src)) continue;
      const cap = (im.closest('.thumb, figure, .gallerybox')?.querySelector('.thumbcaption, figcaption, .gallerytext, .lightbox-caption')?.textContent || im.alt || '').trim();
      cur.photos.push({ src, cap });
    }
  }
  return steps.filter((s) => s.photos.length);
}
// The photos come through the app (the window can't load them from the wiki's image host itself)
const wikiImgs = new Map(); // url → Promise<data: URL>
function fillWikiImgs(root) {
  for (const img of root.querySelectorAll('img[data-wsrc]')) {
    const u = img.dataset.wsrc;
    if (!wikiImgs.has(u)) wikiImgs.set(u, tq.getWikiImage(u).catch(() => (wikiImgs.delete(u), null)));
    wikiImgs.get(u).then((d) => {
      if (d && img.dataset.wsrc === u) img.src = d;
      else if (!d) img.classList.add('broken');
    });
  }
}
const wikiSized = (src, w) => (/\/scale-to-width-down\/\d+/.test(src) ? src.replace(/\/scale-to-width-down\/\d+/, `/scale-to-width-down/${w}`) : src.replace(/\/revision\/latest/, `/revision/latest/scale-to-width-down/${w}`));

async function loadWikiGuide(link) {
  if (!link || wikiGuides.has(link)) return;
  wikiGuides.set(link, { state: 'loading', steps: [] });
  try {
    const j = JSON.parse(await tq.getWikiGuide(link));
    const steps = j.parse?.text ? parseWikiGuide(j.parse.text) : [];
    wikiGuides.set(link, { state: steps.length ? 'ok' : 'none', steps });
  } catch {
    wikiGuides.set(link, { state: 'error', steps: [] });
  }
  const t = questFocus.quest && state.taskById.get(questFocus.quest);
  if (t?.wikiLink === link) renderFocusBar(t);
}

// Steps that talk about the map shown come first (the wiki writes map names in English, like the map ids)
function guideStepsFor(steps, mapId) {
  const name = String(mapId || '').replace(/-/g, ' ').replace(/^the /, '');
  const here = (s) => name && (s.text + ' ' + s.photos.map((p) => p.cap).join(' ')).toLowerCase().includes(name);
  return [...steps.filter(here), ...steps.filter((s) => !here(s))];
}

function renderFocusBar(t) {
  const bar = $('questFocusBar');
  if (!bar) return;
  bar.hidden = !t;
  if (!t) {
    closeGuidePhoto();
    return (bar.innerHTML = '');
  }
  const scroll = bar.querySelector('.qc-strip')?.scrollLeft || 0; // the list re-renders often: keep the photo strip where it was
  const min = localStorage.getItem('qcMin') === '1';
  const o = (t.objectives || []).find((x) => x.id === questFocus.obj);
  const other = questFocus.other && state.apiMaps.find((m) => m.normalizedName === questFocus.other);
  const mapName = (id) => state.apiMaps.find((m) => m.normalizedName === id)?.name || id;
  const steps = (t.objectives || [])
    .map((x, i) => {
      const placed = !!x.places?.length;
      const here = (x.places || []).some((p) => p.map === state.currentMap);
      const done = !!state.progress.objectives[x.id];
      const where = placed && !here ? ` <span class="qc-map">${esc(mapName(x.places[0].map))}</span>` : '';
      return `<li class="${x.id === questFocus.obj ? 'on' : ''}${done ? ' done' : ''}${placed ? ' placed' : ''}"${placed ? ` data-qcobj="${esc(x.id)}" tabindex="0"` : ''}><i>${i + 1}</i><span>${esc(x.description)}${x.optional ? ` <em>${esc(T('(isteğe bağlı)'))}</em>` : ''}${where}</span></li>`;
    })
    .join('');
  const g = t.wikiLink ? wikiGuides.get(t.wikiLink) : null;
  if (t.wikiLink && !g) loadWikiGuide(t.wikiLink);
  let guide = '';
  if (!t.wikiLink) guide = '';
  else if (!g || g.state === 'loading') guide = `<div class="qc-note">${esc(T('Wiki rehberi yükleniyor…'))}</div>`;
  else if (g.state === 'error') guide = `<div class="qc-note">${esc(T("Wiki'ye ulaşılamadı."))}</div>`;
  else if (g.state === 'none') guide = `<div class="qc-note">${esc(T('Wiki rehberinde bu görev için fotoğraf yok.'))}</div>`;
  else {
    const photos = guideStepsFor(g.steps, state.currentMap).flatMap((s) => s.photos);
    guide = `<div class="qc-strip">${photos
      .map((p, k) => `<button class="qc-ph" data-qcphoto="${k}" title="${esc(p.cap)}"><img data-wsrc="${esc(wikiSized(p.src, 240))}" alt=""/><span>${esc(p.cap)}</span></button>`)
      .join('')}</div>`;
  }
  const src = t.wikiLink
    ? `<div class="qc-src">${esc(T('Fotoğraflar: Escape from Tarkov Wiki (CC BY-SA)'))} · <a href="#" data-qcwiki>${esc(T("Wiki'de aç"))}</a></div>`
    : '';
  bar.classList.toggle('min', min);
  bar.innerHTML = `<div class="qc-head"><span class="qf-t"><b>${esc(t.name)}</b>${o ? `<small>${esc(o.description)}</small>` : ''}</span>${
    other ? `<button data-qfmap="${esc(other.normalizedName)}">${esc(T('{map} haritasında · aç', { map: other.name }))}</button>` : ''
  }<button class="qf-x" data-qcmin title="${esc(min ? T('Kartı aç') : T('Kartı küçült'))}" aria-label="${esc(min ? T('Kartı aç') : T('Kartı küçült'))}" aria-expanded="${!min}">${min ? '▴' : '▾'}</button><button class="qf-x" data-qfclose title="${esc(T('Odağı kapat'))}" aria-label="${esc(T('Odağı kapat'))}">✕</button></div>${
    min ? '' : `<div class="qc-body"><ol class="qc-steps">${steps}</ol>${guide}${src}</div>`
  }`;
  const strip = bar.querySelector('.qc-strip');
  if (strip) strip.scrollLeft = scroll;
  fillWikiImgs(bar);
}

// ---------- a photo, large ----------
function guidePhotos() {
  const t = questFocus.quest && state.taskById.get(questFocus.quest);
  const g = t?.wikiLink && wikiGuides.get(t.wikiLink);
  if (!g || g.state !== 'ok') return [];
  return guideStepsFor(g.steps, state.currentMap).flatMap((s) => s.photos.map((p) => ({ ...p, step: s })));
}
function openGuidePhoto(k) {
  const list = guidePhotos();
  if (!list.length) return;
  k = (k + list.length) % list.length;
  const p = list[k];
  let box = $('guidePhoto');
  if (!box) {
    box = document.createElement('div');
    box.id = 'guidePhoto';
    box.className = 'gp-box';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    document.body.appendChild(box);
    box.onclick = (e) => {
      const b = e.target.closest('[data-gp]');
      if (b) return openGuidePhoto(+box.dataset.k + (b.dataset.gp === 'next' ? 1 : -1));
      if (e.target.closest('[data-gpclose]') || e.target === box) closeGuidePhoto();
    };
  }
  box.dataset.k = k;
  box.hidden = false;
  box.innerHTML = `<figure><img data-wsrc="${esc(wikiSized(p.src, 1200))}" alt="${esc(p.cap)}"/><figcaption><b>${esc(p.cap)}</b>${
    p.step.text ? `<p>${esc(p.step.text)}</p>` : ''
  }<small>${k + 1} / ${list.length} · ${esc(T('Fotoğraflar: Escape from Tarkov Wiki (CC BY-SA)'))}</small></figcaption></figure>
  <button class="gp-nav prev" data-gp="prev" aria-label="${esc(T('Önceki'))}">‹</button><button class="gp-nav next" data-gp="next" aria-label="${esc(T('Sonraki'))}">›</button>
  <button class="gp-x" data-gpclose aria-label="${esc(T('Kapat'))}">✕</button>`;
  fillWikiImgs(box);
  box.querySelector('.gp-x').focus();
}
function closeGuidePhoto() {
  const box = $('guidePhoto');
  if (box) box.hidden = true;
}

function wireQuestCard() {
  if (!IS_MAIN || !$('questFocusBar')) return;
  $('questFocusBar').addEventListener('click', (e) => {
    const s = e.target.closest('[data-qcobj]');
    if (s) return focusQuest(questFocus.quest, s.dataset.qcobj);
    const ph = e.target.closest('[data-qcphoto]');
    if (ph) return openGuidePhoto(+ph.dataset.qcphoto);
    if (e.target.closest('[data-qcmin]')) {
      localStorage.setItem('qcMin', localStorage.getItem('qcMin') === '1' ? '0' : '1');
      return renderFocusBar(state.taskById.get(questFocus.quest));
    }
    if (e.target.closest('[data-qcwiki]')) {
      e.preventDefault();
      const t = state.taskById.get(questFocus.quest);
      if (t?.wikiLink) tq.openExternal(t.wikiLink);
    }
  });
  $('questFocusBar').addEventListener('keydown', (e) => {
    const s = e.target.closest('[data-qcobj]');
    if (s && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      focusQuest(questFocus.quest, s.dataset.qcobj);
    }
  });
  document.addEventListener('keydown', (e) => {
    const box = $('guidePhoto');
    if (!box || box.hidden) return;
    if (e.key === 'Escape') closeGuidePhoto();
    else if (e.key === 'ArrowRight') openGuidePhoto(+box.dataset.k + 1);
    else if (e.key === 'ArrowLeft') openGuidePhoto(+box.dataset.k - 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}
wireQuestCard();
