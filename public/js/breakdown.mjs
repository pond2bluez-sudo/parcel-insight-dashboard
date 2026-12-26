// COD / Return breakdown by aging group: summary cards, COD money+pieces combo chart,
// Return share donut and the COD Top 15 offices table. Uses one data time per category.
import { groupLabel, timeLabel, thaiDate, fmtInt, fmtMoney, groupSnapshot, mergeOffices } from './core.mjs';
import { ic, ownerTag } from './icons.mjs';
import { officeName, parentOf } from './offices.mjs';
import { tc, fsk, notice, warn } from './theme.mjs';
import { fillHeight } from './chart.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct2 = v => (Math.round(v * 100) / 100).toFixed(2) + '%';

export const GROUP_STYLE = {
  cod: {
    '1': { get c() { return tc('#1e3a8a', '#6d8dff'); }, tone: 'slate', word: 'ค้างส่ง 1 วัน', ic: 'clock' },
    '2-4': { c: '#f59e0b', tone: 'amber', word: 'ค้างส่ง 2-4 วัน', ic: 'hourglass' },
    '5': { get c() { return tc('#dc2626', '#ff6b61'); }, tone: 'red', word: 'ค้างส่ง 5 วัน', ic: 'alert' }
  },
  return: {
    '1-4': { get c() { return tc('#1e3a8a', '#6d8dff'); }, tone: 'blue', word: 'ปกติ', ic: 'check' },
    '5': { c: '#f59e0b', tone: 'amber', word: 'เฝ้าระวัง', ic: 'eye' },
    '6-7': { c: '#f97316', tone: 'orange', word: 'เร่งส่งคืน', ic: 'hourglass' },
    '8-14': { c: '#dc2626', tone: 'red', word: 'เกินกำหนด', ic: 'alert' },
    '15': { get c() { return tc('#7f1d1d', '#fb7185'); }, tone: 'crit', word: 'วิกฤตสูงสุด', ic: 'flame' }
  }
};
const CRITICAL = ['8-14', '15'];

const view = { cod: null, ret: null, date: '' };
const top = { group: '1', sort: 'amount', dir: -1, q: '' };

/* ---------- entry ---------- */
export function renderBreakdown({ uploads, category, viewAt, date }) {
  view.date = date;
  view.cod = groupSnapshot(uploads, 'cod', viewAt);
  view.ret = groupSnapshot(uploads, 'return', viewAt);
  const show = { all: ['codCard', 'retCard', 'codChartCard', 'retDonutCard', 'codTopCard'], cod: ['codCard', 'codChartCard', 'codTopCard'], return: ['retCard', 'retDonutCard'], movement: [] }[category] || [];
  ['codCard', 'retCard', 'codChartCard', 'retDonutCard', 'codTopCard'].forEach(id => $(id).classList.toggle('hidden', !show.includes(id)));
  $('breakdown').classList.toggle('hidden', !show.length);
  $('breakdown').classList.toggle('one', category !== 'all');
  // Return page: Top 10 offices sits next to the Return donut; elsewhere it stays beside the trend chart.
  const topCard = $('topCard'), home = $('trendGrid');
  if (category === 'return') { if (topCard.parentElement !== $('breakdown')) $('breakdown').appendChild(topCard); }
  else if (topCard.parentElement !== home) home.appendChild(topCard);
  home.classList.toggle('solo', category === 'return');
  if (show.includes('codCard')) $('codCard').innerHTML = codCard(view.cod);
  if (show.includes('retCard')) $('retCard').innerHTML = retCard(view.ret);
  if (show.includes('retDonutCard')) renderDonut();
  if (show.includes('codTopCard')) renderTop();
  if (show.includes('codChartCard')) renderCombo(); // last: it fills the height its neighbour gives the row
}

const timeNote = s => `ข้อมูล ณ ${timeLabel(s.dataAt, view.date)} น.${notice.on && s.invalid.length ? ` · <span class="t-up">จำนวนไม่ถูกต้อง: ${s.invalid.map(groupLabel).join(', ')} — ยอดรวมไม่นับช่วงนี้</span>` : ''}`;
const emptyCard = (tag, cls, icon, text) => `<div class="bdhead"><span class="bdtag ${cls}">${tag}</span><span class="bdicon ${cls}">${icon}</span></div><div class="empty small">${text}</div>`;

/* ---------- summary cards ---------- */
function box(cat, g, centered) {
  const st = GROUP_STYLE[cat][g.group];
  const zero = g.qty === 0;
  const tone = g.missing || g.invalid ? 'none' : zero ? 'good' : st.tone;
  const label = cat === 'cod' ? st.word : groupLabel(g.group);
  const val = g.missing ? '—' : g.invalid ? warn('!', '—') : fmtInt(g.qty);
  const sub = g.missing ? '<div class="bm">ไม่มีข้อมูล ณ เวลานี้</div>' : g.invalid ? warn('<div class="bm">จำนวนชิ้นไม่ถูกต้อง</div>')
    : cat === 'cod' && g.amount != null ? `<div class="bm">${fmtMoney(g.amount)} บาท</div>` : '';
  const ok = zero && !g.missing ? '<span class="okbadge">' + ic('check') + 'ดีเยี่ยม คงค้าง 0 ชิ้น!</span>' : '';
  return `<div class="bdbox ${tone}${centered ? ' center' : ''}"><div class="bl">${ic(st.ic, 'gic')}${esc(label)}</div><div class="bv">${val}${g.missing || g.invalid ? '' : '<small>ชิ้น</small>'}</div>${sub}${ok}</div>`;
}
function codCard(s) {
  if (!s) return emptyCard(ic('cash') + ' หมวด COD ค้างส่งเงิน', 'cod', ic('cash'), `ยังไม่มีข้อมูล COD ในวันที่ ${thaiDate(view.date)}`);
  return `<div class="bdhead"><span class="bdtag cod">${ic('cash')} หมวด COD ค้างส่งเงิน</span><span class="bdicon cod">${ic('cash')}</span></div>
    <div class="bdtotal"><b>${s.totalQty == null ? '—' : fmtInt(s.totalQty)}</b><small>ชิ้น</small><b class="money">${s.totalAmount == null ? '—' : fmtMoney(s.totalAmount)}</b><small>บาท</small></div>
    <div class="bdmeta">${timeNote(s)}</div>
    <div class="bdboxes n3">${s.groups.map(g => box('cod', g, false)).join('')}</div>`;
}
function retCard(s) {
  if (!s) return emptyCard(ic('ret') + ' Return Reminder ชิ้นงานที่ยังนำจ่ายไม่สำเร็จ', 'ret', ic('ret'), `ยังไม่มีข้อมูล Return ในวันที่ ${thaiDate(view.date)}`);
  const crit = s.groups.filter(g => CRITICAL.includes(g.group) && !g.missing && !g.invalid);
  const critQty = crit.reduce((t, g) => t + g.qty, 0);
  const badge = !crit.length ? '' : critQty > 0 ? `<span class="critbadge">${ic('alert')}วิกฤต 8-15 วัน: ${fmtInt(critQty)} ชิ้น</span>` : '<span class="okbadge big">' + ic('check') + 'ไม่มีงานวิกฤต 8-15 วัน</span>';
  return `<div class="bdhead"><span class="bdtag ret">${ic('ret')} Return Reminder ชิ้นงานที่ยังนำจ่ายไม่สำเร็จ</span><span class="bdicon ret">${ic('ret')}</span></div>
    <div class="bdtotal"><b>${s.totalQty == null ? '—' : fmtInt(s.totalQty)}</b><small>ชิ้น</small>${badge}</div>
    <div class="bdmeta">${timeNote(s)}</div>
    <div class="bdboxes n5">${s.groups.map(g => box('return', g, true)).join('')}</div>`;
}

/* ---------- charts ---------- */
function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const s of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (s * p >= v) return s * p;
  return 10 * p;
}
const kfmt = v => (v >= 1000 ? fmtInt(Math.round(v / 1000)) + 'k' : fmtInt(Math.round(v)));
const svgEl = (w, h, body) => `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img">${body}</svg>`;

function renderCombo() {
  const s = view.cod, host = $('codCombo');
  if (!s) { host.innerHTML = '<div class="empty small">ยังไม่มีข้อมูล COD</div>'; $('codChartSub').textContent = ''; return; }
  $('codChartSub').innerHTML = `แกนซ้าย: ยอดเงินคงค้าง (บาท) | แกนขวา: จำนวนชิ้นงาน (ชิ้น) · ${timeNote(s)}`;
  const W = Math.max(320, Math.round(host.clientWidth || 560)), k = fsk(), H = fillHeight(host, Math.round(242 + 58 * k), 30 * k), m = { l: Math.round(62 * k), r: Math.round(52 * k), t: 26, b: Math.round(58 * k) };
  const pw = W - m.l - m.r, ph = H - m.t - m.b, narrow = W < 480 * k;
  const gs = s.groups, band = pw / gs.length, bw = Math.min(72, band * 0.5);
  const maxA = niceMax(Math.max(0, ...gs.map(g => g.amount || 0))), maxQ = niceMax(Math.max(5, ...gs.map(g => g.qty || 0)));
  const YA = v => m.t + ph - (v / maxA) * ph, YQ = v => m.t + ph - (v / maxQ) * ph, X = i => m.l + band * i + band / 2;
  let o = '';
  for (let i = 0; i <= 5; i++) {
    const y = m.t + ph - (ph * i) / 5;
    o += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" stroke="${tc('#edf0f6', '#25314a')}"/>`;
    o += `<text x="${m.l - 8}" y="${y + 4}" text-anchor="end" class="ax">${kfmt((maxA * i) / 5)}</text>`;
    o += `<text x="${W - m.r + 8}" y="${y + 4}" class="ax">${fmtInt(Math.round((maxQ * i) / 5))}</text>`;
  }
  o += `<text transform="translate(${14 * k} ${m.t + ph / 2}) rotate(-90)" text-anchor="middle" class="axt navy">บาท</text>`;
  o += `<text transform="translate(${W - 13 * k} ${m.t + ph / 2}) rotate(90)" text-anchor="middle" class="axt red">ชิ้น</text>`;
  gs.forEach((g, i) => {
    const st = GROUP_STYLE.cod[g.group];
    o += `<text x="${X(i)}" y="${H - m.b + 20 * k}" text-anchor="middle" class="axl">${esc(narrow ? groupLabel(g.group) : st.word)}</text>`;
    if (!g.missing && !g.invalid && g.amount != null) o += `<text x="${X(i)}" y="${H - m.b + 38 * k}" text-anchor="middle" class="barval${narrow ? ' sm' : ''}" fill="${st.c}">${narrow ? fmtInt(Math.round(g.amount)) : fmtMoney(g.amount) + ' บาท'}</text>`;
    if (g.missing || g.invalid || g.amount == null) { o += `<text x="${X(i)}" y="${m.t + ph - 8}" text-anchor="middle" class="ax">ไม่มีข้อมูล</text>`; return; }
    const y = YA(g.amount), h = m.t + ph - y;
    o += `<rect class="cbar" data-g="${g.group}" x="${X(i) - bw / 2}" y="${y}" width="${bw}" height="${Math.max(h, g.amount > 0 ? 2 : 0)}" rx="6" fill="${st.c}"><title>${esc(st.word)}: ${fmtMoney(g.amount)} บาท</title></rect>`;
  });
  const pts = gs.map((g, i) => (g.missing || g.invalid ? null : [X(i), YQ(g.qty), g])).filter(Boolean);
  if (pts.length > 1) o += `<polyline points="${pts.map(p => p.slice(0, 2).join(',')).join(' ')}" fill="none" stroke="${tc('#dc2626', '#ff6b61')}" stroke-width="3" stroke-linejoin="round"/>`;
  pts.forEach(([x, y, g]) => {
    o += `<circle class="cpt" data-g="${g.group}" cx="${x}" cy="${y}" r="7" fill="${tc('#fff', '#121b2f')}" stroke="${tc('#dc2626', '#ff6b61')}" stroke-width="3"><title>${esc(GROUP_STYLE.cod[g.group].word)}: ${fmtInt(g.qty)} ชิ้น</title></circle>`;
    o += `<text x="${x + 12}" y="${y + 4}" class="ptval">${fmtInt(g.qty)} ชิ้น</text>`;
  });
  host.innerHTML = svgEl(W, H, o) + '<div class="combolegend"><span><i class="ln"></i>จำนวนชิ้นงาน (ชิ้น)</span><span><i class="sq"></i>ยอดเงินคงค้าง (บาท)</span></div>';
}

const TIERS = [
  { key: 'ok', label: 'ปกติ', range: '1-4 วัน', groups: ['1-4'], icon: 'check' },
  { key: 'warn', label: 'เฝ้าระวัง / เร่งส่งคืน', range: '5-7 วัน', groups: ['5', '6-7'], icon: 'eye' },
  { key: 'crit', label: 'วิกฤต', range: '8-15 วัน', groups: ['8-14', '15'], icon: 'flame' }
];
function renderDonut() {
  const s = view.ret, host = $('retDonut');
  if (!s) { host.innerHTML = '<div class="empty small">ยังไม่มีข้อมูล Return</div>'; $('retDonutSub').textContent = ''; return; }
  const ok = s.groups.filter(g => !g.missing && !g.invalid);
  const total = ok.reduce((t, g) => t + g.qty, 0);
  const crit = ok.filter(g => CRITICAL.includes(g.group)).reduce((t, g) => t + g.qty, 0);
  const share = q => (total ? (q / total) * 100 : 0);
  $('retDonutSub').innerHTML = `รวมทั้งหมด ${fmtInt(total)} ชิ้น · ${timeNote(s)}`;
  // Arcs: slices under 1.5% are widened so every non-zero group stays visible; numbers always show real values.
  const r = 80, C = 2 * Math.PI * r, minLen = C * 0.015, live = ok.filter(g => g.qty > 0);
  const raw = live.map(g => (g.qty / (total || 1)) * C);
  const small = raw.map(l => l < minLen);
  const bigSum = raw.reduce((t, l, i) => t + (small[i] ? 0 : l), 0);
  const rest = C - small.filter(Boolean).length * minLen;
  const lens = raw.map((l, i) => (small[i] ? minLen : bigSum ? (l / bigSum) * rest : l));
  const widened = small.some(Boolean) && live.length > 1;
  const gap = live.length > 1 ? 2 : 0;
  let off = 0, segs = `<circle cx="110" cy="110" r="${r}" fill="none" stroke="${tc('#eef1f6', '#1f2a42')}" stroke-width="30"/>`;
  live.forEach((g, i) => {
    const st = GROUP_STYLE.return[g.group], len = Math.max(lens[i] - gap, 1);
    segs += `<circle class="dseg" data-g="${g.group}" cx="110" cy="110" r="${r}" fill="none" stroke="${st.c}" stroke-width="30" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 110 110)"><title>${esc(groupLabel(g.group))}: ${fmtInt(g.qty)} ชิ้น (${pct2(share(g.qty))})</title></circle>`;
    off += lens[i];
  });
  segs += `<text x="110" y="96" text-anchor="middle" class="dnl">ยอดรวม</text><text x="110" y="124" text-anchor="middle" class="dnv">${fmtInt(total)}</text><text x="110" y="144" text-anchor="middle" class="dnl">ชิ้น</text>`;
  const tiers = TIERS.map(t => {
    const gs = s.groups.filter(g => t.groups.includes(g.group));
    const have = gs.filter(g => !g.missing && !g.invalid);
    const q = have.reduce((x, g) => x + g.qty, 0);
    const none = !have.length;
    const cls = t.key === 'ok' ? 'ok' : q > 0 ? t.key : 'good';
    return `<div class="dtier ${none ? 'none' : cls}"><span class="dti">${ic(q === 0 && !none && t.key !== 'ok' ? 'check' : t.icon)}</span><div><div class="dtl">${t.label} <em>${t.range}</em></div><div class="dtv">${none ? '—' : fmtInt(q)}<small>${none ? 'ไม่มีข้อมูล' : 'ชิ้น · ' + pct2(share(q))}</small></div></div></div>`;
  }).join('');
  const rows = s.groups.map(g => {
    const st = GROUP_STYLE.return[g.group], p = share(g.qty);
    const bad = g.missing || g.invalid;
    const v = g.missing ? '<span class="t-none">ไม่มีข้อมูล</span>' : g.invalid ? warn('<span class="t-up">ไม่ถูกต้อง</span>', '—')
      : `<b class="${CRITICAL.includes(g.group) && g.qty > 0 ? 't-up' : ''}">${fmtInt(g.qty)}</b><small>${pct2(p)}</small>`;
    return `<li style="--c:${st.c}" data-g="${g.group}"><span class="dgi">${ic(st.ic)}</span><span class="dgl">${esc(groupLabel(g.group))}<em>${st.word}</em></span><span class="dbar"><i style="width:${bad || !g.qty ? 0 : Math.max(p, 0.8)}%"></i></span><span class="lv">${v}</span></li>`;
  }).join('');
  host.innerHTML = `<div class="dwrap"><div class="dtop"><div class="dchart">${svgEl(220, 220, segs)}</div><div class="dtiers">${tiers}</div></div>
    <ul class="dlegend2">${rows}</ul>${widened ? '<p class="dnote">* ช่วงที่มีสัดส่วนน้อยกว่า 1.5% ขยายส่วนโค้งให้มองเห็นได้ ตัวเลขและแถบด้านล่างเป็นสัดส่วนจริง</p>' : ''}</div>`;
  linkHover(host);
}

// Pointing at a slice or its legend row highlights both, and dims the other groups.
function linkHover(host) {
  const set = g => {
    host.classList.toggle('linked', !!g);
    host.querySelectorAll('[data-g]').forEach(el => el.classList.toggle('on', el.dataset.g === g));
  };
  host.querySelectorAll('[data-g]').forEach(el => {
    el.addEventListener('pointerenter', () => set(el.dataset.g));
    el.addEventListener('pointerleave', () => set(''));
  });
}

/* ---------- COD Top 15 table ---------- */
const SORTS = { code: 'รหัส', name: 'ชื่อที่ทำการ', qty: 'จำนวนชิ้น', amount: 'ยอดเงิน', avg: 'เฉลี่ย/ชิ้น' };
function topRows() {
  const s = view.cod;
  if (!s) return { rows: [], label: '', missing: true };
  const groups = top.group === 'all' ? s.groups : s.groups.filter(g => g.group === top.group);
  const label = top.group === 'all' ? 'ทุกช่วงวัน' : groupLabel(top.group);
  const missing = groups.every(g => g.missing || g.invalid);
  const q = top.q.trim().toLowerCase();
  let rows = mergeOffices(groups).map(o => ({ ...o, avg: o.amount != null && o.qty > 0 ? o.amount / o.qty : null }));
  if (q) rows = rows.filter(o => `${o.code} ${o.name} ${parentOf(o.code)}`.toLowerCase().includes(q));
  const k = top.sort, d = top.dir;
  rows.sort((a, b) => {
    const x = a[k], y = b[k];
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    const c = typeof x === 'string' ? x.localeCompare(y, 'th') : x - y;
    return c * d || (b.amount || 0) - (a.amount || 0);
  });
  return { rows: rows.slice(0, 15), all: rows, label, missing };
}
function renderTop() {
  $('codTopGroups').innerHTML = ['1', '2-4', '5', 'all'].map(g => `<button class="chip${top.group === g ? ' active' : ''}" data-topgroup="${g}">${g === 'all' ? 'ทุกช่วงวัน' : groupLabel(g)}</button>`).join('');
  const { rows, label, missing } = topRows();
  $('codTopTitle').innerHTML = `ตารางข้อมูล — Top 15 ที่ทำการ COD ค้างส่งเงิน ${esc(label)} (เรียงตาม${SORTS[top.sort]}) <span class="countbadge">${fmtInt(rows.length)} รายการ</span>`;
  $('codTopSub').innerHTML = view.cod ? `${timeNote(view.cod)} · พิมพ์ชื่อหรือรหัสที่ทำการเพื่อค้นหา และคลิกที่หัวตารางเพื่อเรียงลำดับข้อมูล` : 'ยังไม่มีข้อมูล COD';
  const max = Math.max(1, ...rows.map(r => r.amount || 0));
  const th = (k, text, cls = '') => `<th class="${cls} sortable${top.sort === k ? ' on' : ''}" data-sort="${k}">${text} <span>${top.sort === k ? (top.dir < 0 ? '▼' : '▲') : '↕'}</span></th>`;
  const body = rows.length ? rows.map((r, i) => `<tr><td class="num"><span class="rank r${i + 1}">${i + 1}</span></td><td class="mono">${esc(r.code)}</td>
      <td class="nmcell"><b>${esc(r.name || officeName(r.code) || '—')}</b>${ownerTag(r.code)}<div class="mini"><i style="width:${((r.amount || 0) / max) * 100}%"></i></div></td>
      <td class="num">${fmtInt(r.qty)}</td><td class="num money">${r.amount == null ? '—' : fmtMoney(r.amount)}</td><td class="num muted">${r.avg == null ? '—' : fmtMoney(r.avg)}</td></tr>`).join('')
    : `<tr><td colspan="6" class="emptycell">${missing ? `ไม่มีข้อมูล COD ค้างส่ง ${esc(label)} ณ เวลานี้` : 'ไม่พบที่ทำการที่ค้นหา'}</td></tr>`;
  $('codTopTable').innerHTML = `<thead><tr><th class="num">อันดับ</th>${th('code', 'รหัส')}${th('name', 'ชื่อที่ทำการ')}${th('qty', 'จำนวน (ชิ้น)', 'num')}${th('amount', 'ยอดเงิน (บาท)', 'num')}${th('avg', 'เฉลี่ย/ชิ้น', 'num')}</tr></thead><tbody>${body}</tbody>`;
}

export function initBreakdown(csvDownload) {
  $('codTopGroups').addEventListener('click', e => { const b = e.target.closest('[data-topgroup]'); if (b) { top.group = b.dataset.topgroup; renderTop(); } });
  $('codTopTable').addEventListener('click', e => {
    const h = e.target.closest('[data-sort]');
    if (!h) return;
    const k = h.dataset.sort;
    if (top.sort === k) top.dir = -top.dir; else { top.sort = k; top.dir = k === 'code' || k === 'name' ? 1 : -1; }
    renderTop();
  });
  $('codTopSearch').addEventListener('input', e => { top.q = e.target.value; renderTop(); });
  $('codTopCsv').addEventListener('click', () => {
    const { all, label } = topRows();
    csvDownload(`cod-offices-${view.date}-${top.group}.csv`, [['ช่วงวันคงค้าง', 'รหัส', 'ชื่อที่ทำการ', 'จำนวน (ชิ้น)', 'ยอดเงิน (บาท)', 'เฉลี่ย/ชิ้น', 'ปณ.ควบคุมดูแล'], ...(all || []).map(r => [label, r.code, r.name, r.qty, r.amount ?? '', r.avg == null ? '' : r.avg.toFixed(2), parentOf(r.code)])]);
  });
  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (!$('codChartCard').classList.contains('hidden')) renderCombo(); }, 150); });
}
