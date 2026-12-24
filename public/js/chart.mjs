// SVG line chart on a real time scale (minutes), no library.
import { fmtInt, fmtPct, comparePoints, durationLabel } from './core.mjs';
import { tc, fsk, notice, warn } from './theme.mjs';

const NS = 'http://www.w3.org/2000/svg';
const el = (name, attrs = {}, parent) => {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clock = m => {
  const d = Math.floor(m / 1440), r = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}${d > 0 ? ` +${d}` : ''}`;
};
function niceMax(v) {
  if (v <= 0) return 10;
  const p = 10 ** Math.floor(Math.log10(v)), n = v / p;
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(s => n <= s) || 10) * p;
}

export function changeText(cmp) {
  if (!cmp) return { cls: 'none', text: 'ยอดเริ่มต้น' };
  if (!cmp.comparable) return { cls: 'none', text: warn(`เปรียบเทียบไม่ได้ — ${cmp.reason}`, '—') };
  if (cmp.diff === 0) return { cls: 'none', text: 'คงที่' };
  const word = cmp.diff < 0 ? 'ลดลง' : 'เพิ่มขึ้น';
  const pct = cmp.pctChange == null ? 'ไม่คำนวณ % (ฐานเป็นศูนย์)' : `${word} ${fmtPct(Math.abs(cmp.pctChange))}`;
  return { cls: cmp.diff < 0 ? 'down' : 'up', text: `${word} ${fmtInt(Math.abs(cmp.diff))} ชิ้น · ${pct}` };
}

/** Chart height: at least `base`, more when a taller card beside it would leave an empty gap below the chart. */
export function fillHeight(host, base, reserve = 0) {
  const card = host.closest('.card'), top = card.getBoundingClientRect().top;
  const beside = [...card.parentElement.children].some(c => c !== card && c.offsetParent && Math.abs(c.getBoundingClientRect().top - top) < 8);
  if (!beside) return base;
  host.replaceChildren();
  const min = host.style.minHeight;
  host.style.minHeight = '0';
  const free = card.getBoundingClientRect().bottom - parseFloat(getComputedStyle(card).paddingBottom) - host.getBoundingClientRect().top - reserve - 4;
  host.style.minHeight = min;
  return Math.round(Math.max(base, Math.min(free, base * 1.7)));
}

/**
 * series: [{key,label,color,points:[{dataAt,minute,label,qty,complete,missing,invalidReasons,combos}]}]
 */
export function renderLineChart(host, series, { hidden = new Set(), tooltip, emptyText = 'ยังไม่มีข้อมูล' } = {}) {
  host.replaceChildren();
  const visible = series.filter(s => !hidden.has(s.key) && s.points.length);
  if (!visible.length) {
    const d = document.createElement('div');
    d.className = 'empty';
    d.textContent = emptyText;
    host.appendChild(d);
    return;
  }
  const W = Math.max(320, host.clientWidth || 640), k = fsk(), H = fillHeight(host, Math.round((host.clientWidth < 520 ? 206 : 246) + 54 * k));
  const m = { t: 16, r: Math.round(18 * k), b: Math.round(54 * k), l: Math.round(58 * k) };
  const all = visible.flatMap(s => s.points);
  const minutes = all.map(p => p.minute);
  let x0 = Math.min(...minutes), x1 = Math.max(...minutes);
  const span = Math.max(x1 - x0, 0);
  const pad = span === 0 ? 60 : Math.max(10, span * 0.05);
  x0 -= pad; x1 += pad;
  const yMax = niceMax(Math.max(...all.map(p => p.qty ?? 0)) * 1.08);
  const X = v => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = v => H - m.b - (v / yMax) * (H - m.t - m.b);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'กราฟแนวโน้มงานคงค้างตามเวลาอัปโหลด' });

  // horizontal grid + y labels
  const grid = el('g', { class: 'grid' }, svg), axis = el('g', { class: 'axis' }, svg);
  for (let i = 0; i <= 4; i++) {
    const v = (yMax / 4) * i, y = Y(v);
    el('line', { x1: m.l, x2: W - m.r, y1: y, y2: y }, grid);
    el('text', { x: m.l - 8, y: y + 4, 'text-anchor': 'end' }, axis).textContent = fmtInt(v);
  }
  // hour gridlines (light), labels only at actual data times
  const step = span > 720 ? 180 : span > 360 ? 120 : 60;
  for (let t = Math.ceil(x0 / step) * step; t <= x1; t += step) el('line', { x1: X(t), x2: X(t), y1: m.t, y2: H - m.b, 'stroke-dasharray': '2 4' }, grid);
  const times = [...new Set(all.map(p => p.minute))].sort((a, b) => a - b);
  let lastX = [-1e9, -1e9];
  times.forEach(t => {
    const x = X(t);
    const row = x - lastX[0] >= 40 * k ? 0 : x - lastX[1] >= 40 * k ? 1 : 0;
    lastX[row] = x;
    el('line', { x1: x, x2: x, y1: H - m.b, y2: H - m.b + 5 + row * 14 * k, stroke: tc('#c9d0e0', '#3a4762') }, axis);
    el('text', { x, y: H - m.b + (17 + row * 14) * k, 'text-anchor': 'middle', 'font-weight': 700, fill: tc('#44506a', '#b4bfd6') }, axis).textContent = clock(t);
  });
  el('text', { x: m.l, y: H - 6, 'text-anchor': 'start' }, axis).textContent = W < 520 ? 'เวลาของชุดข้อมูล' : 'เวลาของชุดข้อมูล (ระยะห่างตามเวลาจริง)';

  for (const s of visible) {
    const g = el('g', {}, svg);
    for (let i = 1; i < s.points.length; i++) {
      const a = s.points[i - 1], b = s.points[i];
      if (a.qty == null || b.qty == null) continue;
      const ok = comparePoints(b, a).comparable;
      el('line', { x1: X(a.minute), y1: Y(a.qty), x2: X(b.minute), y2: Y(b.qty), stroke: ok ? s.color : tc('#b8c0d2', '#55627e'), 'stroke-width': ok ? 3 : 2, 'stroke-dasharray': ok ? '' : '5 5', 'stroke-linecap': 'round' }, g);
    }
    for (const p of s.points) {
      if (p.qty == null) {
        if (notice.on) el('text', { x: X(p.minute), y: H - m.b - 8, 'text-anchor': 'middle', fill: tc('#dc2626', '#ff6b61'), 'font-size': 14, 'font-weight': 800 }, g).textContent = '!';
        continue;
      }
      el('circle', { class: 'pt', 'data-m': p.minute, cx: X(p.minute), cy: Y(p.qty), r: 5, fill: p.complete ? s.color : tc('#fff', '#121b2f'), stroke: s.color, 'stroke-width': 2.5, 'stroke-dasharray': p.complete ? '' : '3 2' }, g);
    }
  }
  const guide = el('line', { y1: m.t, y2: H - m.b, stroke: tc('#0f2a5f', '#c7d2fe'), 'stroke-width': 1, opacity: 0 }, svg);
  host.appendChild(svg);

  if (!tooltip) return;
  const mark = t => svg.querySelectorAll('.pt').forEach(el => el.classList.toggle('on', el.dataset.m === String(t)));
  const hide = () => { tooltip.classList.add('hidden'); guide.setAttribute('opacity', 0); mark(null); };
  const show = evt => {
    const r = svg.getBoundingClientRect();
    const px = ((evt.clientX - r.left) / r.width) * W;
    let best = times[0];
    for (const t of times) if (Math.abs(X(t) - px) < Math.abs(X(best) - px)) best = t;
    if (Math.abs(X(best) - px) > 60) return hide();
    guide.setAttribute('x1', X(best)); guide.setAttribute('x2', X(best)); guide.setAttribute('opacity', .35);
    mark(best);
    let html = '';
    for (const s of visible) {
      const i = s.points.findIndex(p => p.minute === best);
      if (i < 0) continue;
      const p = s.points[i], prev = s.points[i - 1];
      html += `<div class="tt-row"><i style="--c:${s.color}"></i>${esc(s.label)}<b>${p.qty == null ? 'ไม่มียอด' : fmtInt(p.qty) + ' ชิ้น'}</b></div>`;
      if (p.qty == null) html += notice.on ? `<div class="tt-sub tt-up">${esc(p.invalidReasons.join(' · '))}</div>` : '';
      else {
        const cmp = prev ? comparePoints(p, prev) : null;
        const c = changeText(cmp);
        html += `<div class="tt-sub tt-${c.cls}">${prev ? `เทียบ ${esc(prev.label)} (${durationLabel(cmp.minutes)}): ` : ''}${esc(c.text)}</div>`;
        if (notice.on && !p.complete && p.missing.length) html += `<div class="tt-sub">รอบนี้ไม่มีข้อมูล ${esc(p.missingLabels)}</div>`;
      }
    }
    tooltip.innerHTML = `<div class="tt-time">เวลา ${esc(clock(best))} น.</div>${html}`;
    tooltip.classList.remove('hidden');
    const tw = tooltip.offsetWidth, th = tooltip.offsetHeight;
    let left = evt.clientX + 14, top = evt.clientY - th - 10;
    if (left + tw > window.innerWidth - 8) left = evt.clientX - tw - 14;
    if (top < 8) top = evt.clientY + 16;
    tooltip.style.left = `${Math.max(8, left)}px`;
    tooltip.style.top = `${top}px`;
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', hide);
}
