// Light / dark theme. The choice is kept in localStorage; with no choice the OS setting is followed.
const KEY = 'qms-theme';
const root = document.documentElement;
export const isDark = () => root.dataset.theme === 'dark';
// Pick a colour for SVG attributes, which cannot use CSS variables.
export const tc = (light, dark) => (isDark() ? dark : light);
export function saved() { try { return localStorage.getItem(KEY); } catch { return null; } }
export function applyTheme(t) {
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
