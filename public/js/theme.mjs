// Light / dark theme. The choice is kept in localStorage; with no choice the OS setting is followed.
const KEY = 'qms-theme';
const root = document.documentElement;
/** Warnings about the data (wrong counts, rounds that cannot be compared, repeated files) are for signed-in admins only; others get '' or `plain`. */
export const notice = { on: false };
export const warn = (html, plain = '') => (notice.on ? html : plain);
export const isDark = () => root.dataset.theme === 'dark';
// Pick a colour for SVG attributes, which cannot use CSS variables.
export const tc = (light, dark) => (isDark() ? dark : light);
export function saved() { try { return localStorage.getItem(KEY); } catch { return null; } }
// Colour transitions are switched off while the palette changes, so no card is caught half-way.
export function applyTheme(t) {
  root.classList.add('notrans');
  setTimeout(() => root.classList.remove('notrans'), 60);
  root.dataset.theme = t;
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = t === 'dark' ? '#070d1a' : '#0b1530';
}
export function initTheme(onChange) {
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  applyTheme(saved() || (mq && mq.matches ? 'dark' : 'light'));
  if (mq && mq.addEventListener) mq.addEventListener('change', e => { if (!saved()) { applyTheme(e.matches ? 'dark' : 'light'); onChange(); } });
  return () => {
    const next = isDark() ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch { /* private mode: still switch for this visit */ }
    applyTheme(next);
    onChange();
  };
}

// Text size: CSS reads data-fs; charts ask fsk() because their margins are computed in JS.
const FS_KEY = 'qms-fs';
export const FS_STEPS = [['sm', .9, '90%'], ['md', 1, '100%'], ['lg', 1.15, '115%'], ['xl', 1.3, '130%'], ['xxl', 1.5, '150%']];
const fsIndex = () => { const i = FS_STEPS.findIndex(s => s[0] === root.dataset.fs); return i < 0 ? 1 : i; };
export const fsk = () => FS_STEPS[fsIndex()][1];
export function initFontSize({ minus, plus, label }, onChange) {
  let stored = null;
  try { stored = localStorage.getItem(FS_KEY); } catch { /* private mode */ }
  root.dataset.fs = FS_STEPS.some(s => s[0] === stored) ? stored : 'md';
  const paint = () => { const i = fsIndex(); label.textContent = FS_STEPS[i][2]; minus.disabled = i === 0; plus.disabled = i === FS_STEPS.length - 1; };
  const step = d => {
    const next = FS_STEPS[fsIndex() + d];
    if (!next) return;
    root.dataset.fs = next[0];
    try { localStorage.setItem(FS_KEY, next[0]); } catch { /* still applies for this visit */ }
    paint(); onChange();
  };
  minus.onclick = () => step(-1); plus.onclick = () => step(1);
  paint();
}
// Side menu: full, or icons only. On a wide screen the choice is kept; on a narrow one the full menu lies over the page until it is used.
const NAV_KEY = 'qms-nav';
const GROUP_KEY = 'qms-navgroups';
/** Groups of the side menu that fold by their heading; the choice is kept in this browser.
 *  Returns a function to call when another menu was chosen: a folded group names the menu that is open inside it. */
export function initNavGroups(side) {
  const heads = [...side.querySelectorAll('[data-group]')], listOf = h => document.getElementById(h.getAttribute('aria-controls'));
  let folded = [];
  try { const v = JSON.parse(localStorage.getItem(GROUP_KEY)); if (Array.isArray(v)) folded = v; } catch { /* nothing kept: all open */ }
  const paint = () => heads.forEach(h => {
    const shut = folded.includes(h.dataset.group), list = listOf(h), name = h.querySelector('.groupname').firstChild.textContent, open = list.querySelector('.nav.active');
    h.setAttribute('aria-expanded', String(!shut)); h.title = (shut ? 'ขยาย' : 'ย่อ') + name;
    h.classList.toggle('holds', shut && !!open);
    h.querySelector('small').textContent = shut && open ? 'กำลังดู: ' + open.lastElementChild.textContent : '';
    list.classList.toggle('hidden', shut);
  });
  heads.forEach(h => h.addEventListener('click', () => {
    const id = h.dataset.group;
    folded = folded.includes(id) ? folded.filter(x => x !== id) : [...folded, id];
    try { localStorage.setItem(GROUP_KEY, JSON.stringify(folded)); } catch { /* still applies for this visit */ }
    paint();
  }));
  paint();
  return paint;
}
export function initNav({ side, button, scrim }, onWidth) {
  const narrow = window.matchMedia('(max-width: 1080px)');
  const start = () => { if (narrow.matches) return 'mini'; try { return localStorage.getItem(NAV_KEY) === 'mini' ? 'mini' : 'full'; } catch { return 'full'; } };
  const paint = to => {
    const mini = to === 'mini', word = mini ? 'ขยายเมนู' : 'ย่อเมนู';
    root.dataset.nav = to;
    button.title = word; button.setAttribute('aria-label', word); button.setAttribute('aria-expanded', String(!mini));
    side.querySelectorAll('.nav').forEach(b => { if (mini) b.title = b.dataset.tip || b.lastElementChild.textContent; else b.removeAttribute('title'); });
  };
  const close = () => { if (narrow.matches && root.dataset.nav === 'full') paint('mini'); };
  button.onclick = () => {
    const to = root.dataset.nav === 'mini' ? 'full' : 'mini';
    paint(to);
    if (narrow.matches) return; // the page keeps its width
    try { localStorage.setItem(NAV_KEY, to); } catch { /* still applies for this visit */ }
  };
  scrim.onclick = close;
  side.querySelectorAll('.nav').forEach(b => b.addEventListener('click', close));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  narrow.addEventListener('change', () => paint(start()));
  paint(start());
  // Charts are drawn for the width they have, so they are drawn again once the page has settled at another width (a scroll bar is not one).
  const page = side.parentElement.querySelector('.main');
  let drawn = page.clientWidth, timer;
  new ResizeObserver(() => {
    clearTimeout(timer);
    if (Math.abs(page.clientWidth - drawn) > 20) timer = setTimeout(() => { drawn = page.clientWidth; onWidth(); }, 120);
  }).observe(page);
}
// Text size of one part of the page. CSS reads --z on the section, on top of the site-wide size.
const PART_KEY = 'qms-partfs', PART_STEPS = [.85, 1, 1.15, 1.3, 1.5];
let partNames = {}, partSizes = {};
const partStep = id => { const i = PART_STEPS.indexOf(partSizes[id]); return i < 0 ? 1 : i; };
const partText = id => Math.round(PART_STEPS[partStep(id)] * 100) + '%';
/** The − / + control for a section. Can be drawn again at any time: it shows the size in use. */
export function partSizeCtl(id) {
  const i = partStep(id), btn = (d, sign, word, off) => `<button type="button" data-partstep="${d}" title="${word}เฉพาะส่วนนี้" aria-label="${word}เฉพาะส่วนนี้"${off ? ' disabled' : ''}>${sign}</button>`;
  return `<div class="fsctl partfs" data-part="${id}" role="group" aria-label="ขนาดตัวอักษร ${partNames[id] || 'เฉพาะส่วนนี้'}">${btn(-1, 'ก−', 'ลดขนาดตัวอักษร', i === 0)}<span aria-live="polite">${partText(id)}</span>${btn(1, 'ก+', 'เพิ่มขนาดตัวอักษร', i === PART_STEPS.length - 1)}</div>`;
}
export function initPartSizes(names) {
  partNames = names;
  try { partSizes = JSON.parse(localStorage.getItem(PART_KEY)) || {}; } catch { partSizes = {}; }
  const paint = id => {
    document.getElementById(id).style.setProperty('--z', PART_STEPS[partStep(id)]);
    const box = document.querySelector(`.partfs[data-part="${id}"]`);
    if (!box) return;
    const [minus, plus] = box.querySelectorAll('button');
    box.setAttribute('aria-label', 'ขนาดตัวอักษร ' + names[id]);
    box.querySelector('span').textContent = partText(id);
    minus.disabled = partStep(id) === 0; plus.disabled = partStep(id) === PART_STEPS.length - 1;
  };
  Object.keys(names).forEach(paint);
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-partstep]');
    if (!b) return;
    const id = b.closest('[data-part]').dataset.part, next = PART_STEPS[partStep(id) + Number(b.dataset.partstep)];
    if (!next) return;
    partSizes = { ...partSizes, [id]: next };
    try { localStorage.setItem(PART_KEY, JSON.stringify(partSizes)); } catch { /* still applies for this visit */ }
    paint(id);
  });
}

// Reports print in the light palette at the standard size, whatever is on screen.
export function initPrint(redraw) {
  let back = null;
  window.addEventListener('beforeprint', () => { if (back) return; back = { theme: root.dataset.theme, fs: root.dataset.fs }; root.classList.add('printing'); root.dataset.theme = 'light'; root.dataset.fs = 'md'; redraw(); });
  window.addEventListener('afterprint', () => { if (!back) return; Object.assign(root.dataset, back); back = null; root.classList.remove('printing'); redraw(); });
}
