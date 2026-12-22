// Light / dark theme. The choice is kept in localStorage; with no choice the OS setting is followed.
const KEY = 'qms-theme';
const root = document.documentElement;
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
export const FS_STEPS = [['sm', .88, '88%'], ['md', 1, '100%'], ['lg', 1.15, '115%'], ['xl', 1.3, '130%']];
const fsIndex = () => { const i = FS_STEPS.findIndex(s => s[0] === root.dataset.fs); return i < 0 ? 1 : i; };
export const fsk = () => (root.dataset.fs === 'print' ? .8 : FS_STEPS[fsIndex()][1]);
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
// Reports print in the light palette at a compact size, whatever is on screen.
export function initPrint(redraw) {
  let back = null;
  window.addEventListener('beforeprint', () => { if (back) return; back = { theme: root.dataset.theme, fs: root.dataset.fs }; root.classList.add('printing'); root.dataset.theme = 'light'; root.dataset.fs = 'print'; redraw(); });
  window.addEventListener('afterprint', () => { if (!back) return; Object.assign(root.dataset, back); back = null; root.classList.remove('printing'); redraw(); });
}
