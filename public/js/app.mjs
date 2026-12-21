import {
  CATEGORIES, CATEGORY_KEYS, groupLabel, comboLabel, isDate, bangkokNow, addDays, thaiDate, timeLabel, durationLabel,
  fmtInt, fmtMoney, fmtPct, findHeaderRow, detectColumns, extractRecords, summarize,
  scopeUploads, buildPoints, trendRows, daySummary, officeComparison, comparePoints, comboOf
} from './core.mjs';
import { renderLineChart, changeText } from './chart.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = { all: '#1b2c5c', cod: '#4f46e5', return: '#0d9488', movement: '#0284c7' };
const GROUP_COLORS = ['#4f46e5', '#0d9488', '#0284c7', '#7c3aed', '#64748b'];
const TITLES = { all: 'ภาพรวมทั้งหมด', cod: 'COD Reminder', return: 'Return Minder', movement: 'Movement Notifications' };

const state = {
  date: bangkokNow().date, category: 'all', group: '', mode: 'previous', customBase: '', viewAt: '',
  uploads: [], admin: false, hidden: new Set(), loading: 0,
  pending: null // upload preview
};

/* ---------- utilities ---------- */
async function api(path, options = {}) {
  const res = await fetch('/api/' + path, { credentials: 'same-origin', headers: options.body ? { 'Content-Type': 'application/json' } : {}, ...options });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; e.data = data; throw e; }
  return data;
}
let toastTimer;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 4200);
}
const bkkTime = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '—' : bangkokNow(d); };
function csvDownload(name, rows) {
  const text = '\ufeff' + rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const trendWord = d => (d == null ? 'ไม่มีข้อมูล' : d < 0 ? 'ลดลง' : d > 0 ? 'เพิ่มขึ้น' : 'คงที่');
const trendCls = d => (d == null ? 'none' : d < 0 ? 'down' : d > 0 ? 'up' : 'flat');

/* ---------- clock ---------- */
function tick() {
  const n = bangkokNow();
  $('clock').textContent = n.time;
  $('clockDate').textContent = thaiDate(n.date);
}

/* ---------- navigation ---------- */
function setCategory(cat) {
  state.category = cat; state.group = ''; state.viewAt = ''; state.customBase = ''; state.hidden.clear();
  document.querySelectorAll('[data-cat]').forEach(b => b.classList.toggle('active', b.dataset.cat === cat));
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function setDate(date) {
  if (!isDate(date)) return;
  state.date = date; state.viewAt = ''; state.customBase = '';
  load();
}

async function load() {
  const ticket = ++state.loading;
  $('viewDate').value = state.date;
  $('statusLine').textContent = 'กำลังโหลดข้อมูล…';
  try {
    const data = await api('day?date=' + encodeURIComponent(state.date));
    if (ticket !== state.loading) return;
    state.uploads = data.uploads || [];
    render();
  } catch (e) {
    if (ticket !== state.loading) return;
    state.uploads = [];
    render();
    $('statusLine').textContent = 'โหลดข้อมูลไม่สำเร็จ: ' + e.message;
  }
}

/* ---------- derived data ---------- */
function scope() { return scopeUploads(state.uploads, { category: state.category, group: state.group }); }
function scopePoints() { return buildPoints(scope(), state.date); }

/* ---------- render ---------- */
function render() {
  const today = bangkokNow().date;
  $('thaiDate').textContent = thaiDate(state.date);
  $('todayBadge').classList.toggle('hidden', state.date !== today);
  $('eyebrow').textContent = TITLES[state.category];
  $('title').textContent = state.category === 'all' ? 'รายงานงานคงค้างระหว่างวัน' : `${TITLES[state.category]} · งานคงค้างระหว่างวัน`;
  $('viewDate').value = state.date;
  renderToolbar();
  const points = scopePoints();
  if (state.viewAt && !points.some(p => p.dataAt === state.viewAt)) state.viewAt = '';
  if (state.customBase && !points.some(p => p.dataAt === state.customBase)) state.customBase = '';
  renderSelectors(points);
  const rows = trendRows(points, state.mode, state.customBase || points[0]?.dataAt || '');
  renderKpis(points);
  renderChart();
  renderTrend(rows);
  renderOffices(points, rows);
  renderSets();
  const n = scope().length;
  $('statusLine').textContent = n
    ? `${thaiDate(state.date)} · ${n} ชุดข้อมูล · ${points.length} ช่วงเวลา`
    : `ไม่มีข้อมูล${state.category === 'all' ? '' : ' ' + TITLES[state.category]}${state.group ? ' ' + groupLabel(state.group) : ''} ในวันที่ ${thaiDate(state.date)}`;
}

function renderToolbar() {
  const groups = CATEGORIES[state.category]?.groups || [];
  $('groupField').classList.toggle('hidden', !groups.length);
  $('groupChips').replaceChildren(...['', ...groups].map(g => {
    const b = document.createElement('button');
    b.className = 'chip' + (state.group === g ? ' active' : '');
    b.textContent = g ? groupLabel(g) : 'ทุกช่วงวัน';
    b.onclick = () => { state.group = g; state.viewAt = ''; state.customBase = ''; render(); };
    return b;
  }));
  document.querySelectorAll('#compareMode button').forEach(b => b.classList.toggle('active', b.dataset.mode === state.mode));
  $('customBaseField').classList.toggle('hidden', state.mode !== 'custom');
}

function renderSelectors(points) {
  const opts = (sel, value, list, first) => {
    sel.replaceChildren();
    if (first) sel.add(new Option(first, ''));
    list.forEach(p => sel.add(new Option(`${p.label} น.${p.complete ? '' : ' (ข้อมูลไม่ครบ)'}`, p.dataAt)));
    sel.value = value;
    sel.disabled = !list.length;
  };
  opts($('viewAt'), state.viewAt, points, points.length ? `ล่าสุด (${points[points.length - 1].label} น.)` : 'ไม่มีข้อมูล');
  opts($('customBase'), state.customBase, points, points.length ? `ครั้งแรก (${points[0].label} น.)` : 'ไม่มีข้อมูล');
}

function kpi(label, value, note, cls = '') {
  return `<article class="card kpi ${cls}"><div class="label">${label}</div><div class="value">${value}</div><div class="note">${note}</div></article>`;
}
function renderKpis(points) {
  const s = daySummary(points);
  const isCod = state.category === 'cod';
  const cards = [];
  const latestUploaded = s.latest ? s.latest.uploads.map(u => u.uploadedAt).sort().pop() : null;
  if (s.first) {
    cards.push(kpi('จำนวนชิ้นงานเริ่มต้น', `${fmtInt(s.first.qty)}<small>ชิ้น</small>`, `เวลา ${s.first.label} น.`));
    cards.push(kpi('จำนวนชิ้นงานล่าสุด', `${fmtInt(s.last.qty)}<small>ชิ้น</small>`, `เวลา ${s.last.label} น.${isCod && s.last.amount != null ? ` · เงินค้างส่ง ${fmtMoney(s.last.amount)} บาท` : ''}`, 'teal'));
  } else {
    cards.push(kpi('จำนวนชิ้นงานเริ่มต้น', '—', 'ยังไม่มีช่วงที่ข้อมูลครบ', 'none'));
    cards.push(kpi('จำนวนชิ้นงานล่าสุด', '—', 'ยังไม่มีช่วงที่ข้อมูลครบ', 'none'));
  }
  const c = s.cmp;
  if (c && c.comparable) {
    const cls = trendCls(c.diff);
    const word = c.diff > 0 ? 'เพิ่มขึ้นสะสม' : 'ลดลงสะสม';
    cards.push(kpi(`จำนวนชิ้นงาน${word}`, `${fmtInt(Math.abs(c.diff))}<small>ชิ้น</small>`, `${s.first.label} → ${s.last.label} น. · ${trendWord(c.diff)}`, cls));
    cards.push(kpi(`เปอร์เซ็นต์${word}`, c.pctDecrease == null ? '—' : fmtPct(Math.abs(c.pctDecrease)), c.pctDecrease == null ? c.reason : (c.diff > 0 ? 'สูตร (ล่าสุด − เริ่มต้น) ÷ เริ่มต้น × 100' : 'สูตร (เริ่มต้น − ล่าสุด) ÷ เริ่มต้น × 100'), c.pctDecrease == null ? 'none' : cls));
  } else {
    const why = c ? c.reason : (s.note || 'ต้องมีอย่างน้อย 2 ช่วงที่ข้อมูลครบ');
    cards.push(kpi('จำนวนชิ้นงานลดลงสะสม', '—', esc(why), 'none'));
    cards.push(kpi('เปอร์เซ็นต์ลดลงสะสม', '—', 'เปรียบเทียบไม่ได้', 'none'));
  }
  cards.push(kpi('ชุดข้อมูลที่อัปโหลด', `${fmtInt(s.uploadsCount)}<small>ชุด</small>`, `${s.pointsCount} ช่วงเวลา · ${thaiDate(state.date, true)}`));
  cards.push(kpi('เวลาอัปเดตล่าสุด', s.latest ? `${s.latest.label}<small>น.</small>` : '—', latestUploaded ? `บันทึกเข้าระบบ ${bkkTime(latestUploaded).time} น.` : 'ยังไม่มีการอัปโหลด', s.latest ? '' : 'none'));
  $('kpis').innerHTML = cards.join('');
  const parts = [];
  if (s.first && s.last) parts.push(`ช่วงเปรียบเทียบ <b>${s.first.label} น. → ${s.last.label} น.</b> (${durationLabel(c ? c.minutes : 0)})`);
  if (s.note) parts.push(esc(s.note));
  $('kpiNote').innerHTML = parts.join(' · ');
}

function seriesFor(cat, group, key, label, color) {
  const pts = buildPoints(scopeUploads(state.uploads, { category: cat, group }), state.date);
  return { key, label, color, points: pts };
}
function renderChart() {
  let series;
  if (state.category === 'all') {
    series = [seriesFor('all', '', 'all', 'รวมทุกหมวด', COLORS.all), ...CATEGORY_KEYS.map(c => seriesFor(c, '', c, CATEGORIES[c].short, COLORS[c]))];
  } else if (state.group) {
    series = [seriesFor(state.category, state.group, state.group, `${CATEGORIES[state.category].short} ${groupLabel(state.group)}`, COLORS[state.category])];
  } else {
    const groups = CATEGORIES[state.category].groups;
    series = [seriesFor(state.category, '', 'total', `${CATEGORIES[state.category].short} รวม`, COLORS.all),
      ...groups.map((g, i) => seriesFor(state.category, g, g, groupLabel(g), GROUP_COLORS[i % GROUP_COLORS.length]))];
  }
  const withData = series.filter(s => s.points.length);
  $('legend').replaceChildren(...withData.map(s => {
    const b = document.createElement('button');
    b.className = 'legendbtn' + (state.hidden.has(s.key) ? ' off' : '');
    b.style.setProperty('--c', s.color);
    b.innerHTML = `<i></i>${esc(s.label)}`;
    b.setAttribute('aria-pressed', String(!state.hidden.has(s.key)));
    b.onclick = () => { state.hidden.has(s.key) ? state.hidden.delete(s.key) : state.hidden.add(s.key); renderChart(); };
    return b;
  }));
  state.lastSeries = series;
  renderLineChart($('lineChart'), series, { hidden: state.hidden, tooltip: $('tooltip'), emptyText: `ยังไม่มีชุดข้อมูลในวันที่ ${thaiDate(state.date)} — ระบบไม่สร้างข้อมูลสมมติในเวลาที่ไม่มีไฟล์` });
  $('chartSub').textContent = 'จุดทึบ = ข้อมูลครบ · จุดโปร่ง = ข้อมูลบางหมวด/ช่วงวันไม่ครบ · เส้นประ = เปรียบเทียบไม่ได้ · ! = จำนวนชิ้นไม่ถูกต้อง';
}

function cmpCells(cmp) {
  if (!cmp) return ['—', '—', '—', '—', '<span class="pill none">—</span>'];
  if (!cmp.comparable) return [durationLabel(cmp.minutes), '—', '—', '—', '<span class="pill none">เปรียบเทียบไม่ได้</span>'];
  const cls = trendCls(cmp.diff);
  const diff = cmp.diff === 0 ? '0' : `${cmp.diff < 0 ? 'ลดลง' : 'เพิ่มขึ้น'} ${fmtInt(Math.abs(cmp.diff))}`;
  const pct = cmp.pctChange == null ? '<span class="t-none">ไม่คำนวณ (ฐาน 0)</span>'
    : cmp.diff === 0 ? '0.00%' : `${cmp.diff < 0 ? 'ลดลง' : 'เพิ่มขึ้น'} ${fmtPct(Math.abs(cmp.pctChange))}`;
  const rate = cmp.ratePerHour == null ? '—' : cmp.ratePerHour === 0 ? '0' : `${cmp.ratePerHour > 0 ? 'ลด' : 'เพิ่ม'} ${fmtInt(Math.abs(cmp.ratePerHour))}/ชม.`;
  return [durationLabel(cmp.minutes), `<span class="t-${cls}">${diff}</span>`, `<span class="t-${cls}">${pct}</span>`, rate, `<span class="pill ${cls}">${trendWord(cmp.diff)}</span>`];
}
function trendNote(r) {
  const notes = [];
  const p = r.point;
  if (r.seq === 1 && state.mode !== 'custom') notes.push('ยอดเริ่มต้นของวัน');
  if (r.isBase) notes.push('ฐานเปรียบเทียบ');
  if (r.cmp && !r.cmp.comparable) notes.push(r.cmp.reason);
  else if (r.cmp && r.cmp.reason) notes.push(r.cmp.reason);
  if (p.qty == null) notes.push(p.invalidReasons.join(' · '));
  if (!p.complete && p.missing.length) notes.push(`ข้อมูลไม่ครบ: ขาด ${p.missingLabels}`);
  if (p.legacy) notes.push('ข้อมูลเดิมบันทึกระดับชั่วโมง');
  return notes.join(' · ');
}
function renderTrend(rows) {
  const modeText = { previous: 'A · เทียบกับการอัปโหลดครั้งก่อน', first: 'B · เทียบกับการอัปโหลดครั้งแรกของวัน', custom: 'C · เทียบกับเวลาที่เลือก' }[state.mode];
  $('trendSub').textContent = `${modeText} · ผลต่าง = ยอดปัจจุบัน − ยอดเทียบ · % = (ปัจจุบัน − เทียบ) ÷ เทียบ × 100 · อัตรา = ชิ้นที่ลดลง ÷ (นาที ÷ 60)`;
  const q = $('trendSearch').value.trim().toLowerCase();
  const body = rows.map(r => {
    const [dur, diff, pct, rate, trend] = cmpCells(r.cmp);
    const note = trendNote(r);
    const sets = r.point.uploads.map(u => comboLabel(comboOf(u))).join(', ');
    return { text: `${r.point.label} ${note} ${sets}`.toLowerCase(), html: `<tr>
      <td class="num">${r.seq}</td><td class="strong">${esc(r.point.label)} น.</td>
      <td class="num strong">${r.point.qty == null ? '<span class="t-up">ไม่ถูกต้อง</span>' : fmtInt(r.point.qty)}</td>
      <td>${r.base ? esc(r.base.label) + ' น.' : '—'}</td><td>${dur}</td><td class="num">${diff}</td><td class="num">${pct}</td><td class="num">${rate}</td><td>${trend}</td>
      <td class="wrap">${esc(note) || '<span class="t-none">—</span>'}</td></tr>` };
  }).filter(r => !q || r.text.includes(q));
  $('trendTable').innerHTML = `<thead><tr><th class="num">ครั้งที่</th><th>เวลาอัปโหลด</th><th class="num">จำนวนชิ้นงาน</th><th>เวลาเปรียบเทียบ</th><th>ระยะเวลา</th><th class="num">ผลต่างจำนวนชิ้น</th><th class="num">เปอร์เซ็นต์เปลี่ยนแปลง</th><th class="num">อัตราเฉลี่ย</th><th>แนวโน้ม</th><th>ข้อจำกัด / หมายเหตุ</th></tr></thead>
    <tbody>${body.map(r => r.html).join('') || `<tr><td class="emptycell" colspan="10">${rows.length ? 'ไม่พบรายการที่ค้นหา' : 'ยังไม่มีชุดข้อมูลในขอบเขตที่เลือก'}</td></tr>`}</tbody>`;
  state.trendRows = rows;
}

function renderOffices(points, rows) {
  const row = state.viewAt ? rows.find(r => r.point.dataAt === state.viewAt) : rows[rows.length - 1];
  const scopeText = `${TITLES[state.category]}${state.group ? ' · ' + groupLabel(state.group) : ''}`;
  if (!row) {
    $('topSub').textContent = scopeText;
    $('topChart').innerHTML = '<div class="empty">ยังไม่มีข้อมูล</div>';
    $('goneNote').textContent = '';
    $('officeSub').textContent = scopeText;
    $('officeTable').innerHTML = '<tbody><tr><td class="emptycell">ยังไม่มีข้อมูล</td></tr></tbody>';
    state.officeRows = [];
    return;
  }
  const p = row.point;
  const result = officeComparison(p, row.base, row.cmp);
  const baseText = row.base ? `เทียบ ${row.base.label} น.` : 'ไม่มีช่วงเปรียบเทียบ';
  const sub = `${scopeText} · เวลา ${p.label} น. · ${baseText}${row.cmp && !row.cmp.comparable ? ' (เปรียบเทียบไม่ได้)' : ''}`;
  $('topSub').textContent = sub;
  $('officeSub').textContent = sub + (p.qty == null ? ' · จำนวนชิ้นไม่ถูกต้อง ไม่จัดอันดับ' : '');
  const top = result.rows.slice(0, 10), max = Math.max(1, ...top.map(r => r.qty));
  const changeCell = r => {
    if (r.status === 'new') return '<small class="t-none">ใหม่ (ไม่พบในช่วงก่อน)</small>';
    if (r.status === 'nobase') return '<small class="t-none">ยอดเริ่มต้น</small>';
    if (r.status === 'incomparable') return '<small class="t-none">เปรียบเทียบไม่ได้</small>';
    if (r.diff === 0) return '<small class="t-flat">คงที่</small>';
    return `<small class="t-${trendCls(r.diff)}">${r.diff < 0 ? '▼' : '▲'} ${fmtInt(Math.abs(r.diff))}${r.pct == null ? '' : ` (${fmtPct(Math.abs(r.pct))})`}</small>`;
  };
  $('topChart').innerHTML = top.length ? top.map(r => `<div class="bar"><div class="rk">${r.rank}</div>
    <div><div class="nm"><small>${esc(r.code)}</small>${esc(r.name)}</div><div class="track"><div class="fill" style="width:${(r.qty / max) * 100}%"></div></div></div>
    <div class="val">${fmtInt(r.qty)}${changeCell(r)}</div></div>`).join('') : `<div class="empty">${p.qty == null ? 'จำนวนชิ้นของช่วงนี้ไม่ถูกต้อง จึงไม่จัดอันดับ' : 'ไม่มีรายการที่ทำการ'}</div>`;
  $('goneNote').textContent = result.gone.length ? `มี ${result.gone.length} ที่ทำการที่พบใน ${row.base.label} น. แต่ไม่พบในชุดข้อมูล ${p.label} น. (แสดงในตารางด้านล่าง ไม่ถือเป็นศูนย์)` : '';
  const isCod = state.category === 'cod';
  const statusPill = r => ({
    down: '<span class="pill down">ลดลง</span>', up: '<span class="pill up">เพิ่มขึ้น</span>', flat: '<span class="pill flat">คงที่</span>',
    new: '<span class="pill info">ไม่พบในช่วงก่อนหน้า</span>', nobase: '<span class="pill none">ไม่มีช่วงเทียบ</span>',
    incomparable: '<span class="pill none">เปรียบเทียบไม่ได้</span>', gone: '<span class="pill warn">ไม่พบในชุดข้อมูลนี้</span>'
  }[r.status] || '');
  const all = [...result.rows, ...result.gone];
  state.officeRows = all;
  const q = $('officeSearch').value.trim().toLowerCase();
  const list = all.filter(r => !q || `${r.code} ${r.name}`.toLowerCase().includes(q));
  $('officeTable').innerHTML = `<thead><tr><th class="num">อันดับ</th><th>รหัสที่ทำการ</th><th>ชื่อที่ทำการ</th><th class="num">จำนวนชิ้นคงค้าง</th>${isCod ? '<th class="num">เงินค้างส่ง (บาท)</th>' : ''}<th class="num">ยอดช่วงเทียบ</th><th class="num">ผลต่าง</th><th class="num">% เปลี่ยนแปลง</th><th>สถานะ</th></tr></thead>
    <tbody>${list.map(r => `<tr><td class="num">${r.rank ?? '—'}</td><td class="strong">${esc(r.code)}</td><td>${esc(r.name)}</td>
      <td class="num strong">${r.status === 'gone' ? '<span class="t-none">ไม่พบ</span>' : fmtInt(r.qty)}</td>${isCod ? `<td class="num">${r.status === 'gone' ? '—' : fmtMoney(r.amount)}</td>` : ''}
      <td class="num">${r.baseQty == null ? '—' : fmtInt(r.baseQty)}</td>
      <td class="num">${r.diff == null ? '—' : `<span class="t-${trendCls(r.diff)}">${r.diff > 0 ? '+' : ''}${fmtInt(r.diff)}</span>`}</td>
      <td class="num">${r.diff == null ? '—' : r.pct == null ? '<span class="t-none">ฐาน 0</span>' : `<span class="t-${trendCls(r.diff)}">${r.pct > 0 ? '+' : ''}${fmtPct(r.pct)}</span>`}</td>
      <td>${statusPill(r)}</td></tr>`).join('') || `<tr><td class="emptycell" colspan="9">${all.length ? 'ไม่พบที่ทำการที่ค้นหา' : 'ไม่มีข้อมูลที่ทำการ'}</td></tr>`}</tbody>`;
}

function renderSets() {
  const list = state.uploads.filter(u => state.category === 'all' || u.category === state.category)
    .sort((a, b) => (a.dataAt < b.dataAt ? -1 : a.dataAt > b.dataAt ? 1 : comboOf(a).localeCompare(comboOf(b))));
  const q = $('setSearch').value.trim().toLowerCase();
  const rows = list.filter(u => !q || `${u.dataAt} ${CATEGORIES[u.category].label} ${groupLabel(u.group)} ${u.fileName}`.toLowerCase().includes(q));
  $('setTable').innerHTML = `<thead><tr><th>เวลาของชุดข้อมูล</th><th>ประเภทงาน</th><th>ช่วงวันคงค้าง</th><th>วันที่รายงาน</th><th class="num">จำนวนชิ้นรวม</th><th class="num">เงินค้างส่ง (บาท)</th><th class="num">แถว / ที่ทำการ</th><th>ไฟล์</th><th>บันทึกเข้าระบบ</th><th>หมายเหตุ</th>${state.admin ? '<th></th>' : ''}</tr></thead>
  <tbody>${rows.map(u => {
    const up = bkkTime(u.uploadedAt);
    const warn = [u.issueSummary, ...(u.warnings || []).map(w => w.reason)].filter(Boolean);
    return `<tr><td class="strong">${esc(timeLabel(u.dataAt, state.date))} น.</td><td>${esc(CATEGORIES[u.category].label)}</td><td>${esc(groupLabel(u.group))}</td><td>${esc(thaiDate(u.reportDate, true))}</td>
      <td class="num strong">${u.totalQty == null ? '<span class="t-up">ไม่ถูกต้อง</span>' : fmtInt(u.totalQty)}</td><td class="num">${u.category === 'cod' ? fmtMoney(u.totalAmount) : '—'}</td>
      <td class="num">${fmtInt(u.rowCount)} / ${fmtInt(u.officeCount)}</td><td>${esc(u.fileName || '—')}${u.countMode === 'rowcount' ? ' <span class="pill warn">นับแถว</span>' : ''}</td>
      <td>${up === '—' ? esc(u.uploadedAt || '—') : `${esc(thaiDate(up.date, true))} ${up.time} น.`}</td>
      <td class="wrap">${warn.length ? `<span class="warnline">${esc([...new Set(warn)].join(' · '))}</span>` : '<span class="t-none">—</span>'}</td>
      ${state.admin ? `<td>${u.source === 'upload' ? `<button class="btn small danger" data-del="${u.id}">ลบ</button>` : '<span class="t-none">ข้อมูลเดิม</span>'}</td>` : ''}</tr>`;
  }).join('') || `<tr><td class="emptycell" colspan="11">${list.length ? 'ไม่พบชุดข้อมูลที่ค้นหา' : 'ยังไม่มีชุดข้อมูลในวันที่เลือก'}</td></tr>`}</tbody>`;
  $('setTable').querySelectorAll('[data-del]').forEach(b => b.onclick = () => removeUpload(Number(b.dataset.del)));
}

async function removeUpload(id) {
  const u = state.uploads.find(x => x.id === id);
  if (!u) return;
  if (!confirm(`ลบชุดข้อมูล ${CATEGORIES[u.category].label} ${groupLabel(u.group)} เวลา ${timeLabel(u.dataAt, state.date)} น. (${fmtInt(u.totalQty)} ชิ้น)?\nการลบไม่สามารถย้อนกลับได้`)) return;
  try { await api('delete', { method: 'POST', body: JSON.stringify({ id }) }); toast('ลบชุดข้อมูลแล้ว'); load(); }
  catch (e) { toast('ลบไม่สำเร็จ: ' + e.message); }
}

/* ---------- admin & upload ---------- */
async function checkSession() {
  try { state.admin = !!(await api('session')).admin; } catch { state.admin = false; }
  $('adminBtn').textContent = state.admin ? 'ออกจากระบบ' : 'เข้าสู่ระบบผู้ดูแล';
  $('uploadPanel').classList.toggle('hidden', !state.admin);
  renderSets();
}
function initLogin() {
  $('adminBtn').onclick = async () => {
    if (state.admin) { await api('logout', { method: 'POST' }).catch(() => {}); await checkSession(); toast('ออกจากระบบแล้ว'); return; }
    $('loginError').textContent = ''; $('loginBack').classList.add('open'); $('loginUser').focus();
  };
  $('loginCancel').onclick = () => $('loginBack').classList.remove('open');
  $('loginForm').onsubmit = async e => {
    e.preventDefault();
    try {
      await api('login', { method: 'POST', body: JSON.stringify({ username: $('loginUser').value, password: $('loginPass').value }) });
      $('loginPass').value = ''; $('loginBack').classList.remove('open');
      await checkSession(); toast('เข้าสู่ระบบแล้ว'); $('uploadPanel').scrollIntoView({ behavior: 'smooth' });
    } catch (err) { $('loginError').textContent = err.message; }
  };
}

const up = { headers: [], raw: [], txt: [], headerRow: -1, fileName: '', dayCache: new Map() };
// Accepts 16:30, 16.30, 1630, 9:05 → 24-hour HH:MM (minute precision, never rounded).
function normTime(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})[:.]?(\d{2})$/);
  if (!m) return '';
  const h = Number(m[1]), mi = Number(m[2]);
  return h < 24 && mi < 60 ? `${String(h).padStart(2, '0')}:${m[2]}` : '';
}
function upDataAt() {
  const date = $('upDate').value, time = normTime($('upTime').value);
  if (!isDate(date) || !time) return '';
  return `${$('upNextDay').checked ? addDays(date, 1) : date}T${time}`;
}
function syncUpGroups() {
  const cat = $('upCat').value, groups = CATEGORIES[cat].groups;
  $('upGroupField').classList.toggle('hidden', !groups.length);
  $('upGroup').replaceChildren(new Option('— เลือกช่วงวันคงค้าง —', ''), ...groups.map(g => new Option(groupLabel(g), g)));
}
async function dayFor(date) {
  if (date === state.date) return state.uploads;
  if (!up.dayCache.has(date)) up.dayCache.set(date, api('day?date=' + date).then(d => d.uploads || []).catch(() => []));
  return up.dayCache.get(date);
}
async function refreshTimeChips() {
  const date = $('upDate').value;
  const list = isDate(date) ? await dayFor(date) : [];
  const times = [...new Set(list.filter(u => u.source === 'upload').map(u => u.dataAt))].sort().slice(-6);
  $('upTimeChips').replaceChildren(...(times.length ? times.map(t => {
    const b = document.createElement('button');
    b.className = 'chip'; b.type = 'button'; b.textContent = timeLabel(t, date);
    b.onclick = () => { $('upTime').value = t.slice(11, 16); $('upNextDay').checked = t.slice(0, 10) !== date; updateUpload(); };
    return b;
  }) : [Object.assign(document.createElement('span'), { className: 'sub', textContent: 'ยังไม่มี' })]));
}
function mappingSelect(id, idx, optional) {
  const sel = $(id);
  sel.replaceChildren(new Option(optional ? '— ไม่มี —' : '— เลือกคอลัมน์ —', '-1'), ...up.headers.map((h, i) => new Option(h || `คอลัมน์ ${i + 1}`, String(i))));
  sel.value = String(idx);
}
async function readFile(file) {
  if (!window.XLSX) throw new Error('ยังโหลดตัวอ่าน Excel ไม่เสร็จ กรุณาลองอีกครั้ง');
  // CSV is read as text so office codes such as 01000 keep their leading zeros.
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false, raw: /\.csv$/i.test(file.name) });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  up.raw = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null, blankrows: false });
  up.txt = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: null, blankrows: false });
  up.headerRow = findHeaderRow(up.raw);
  up.headers = up.headerRow >= 0 ? (up.raw[up.headerRow] || []).map(h => String(h ?? '').trim()) : [];
  up.fileName = file.name;
  const c = detectColumns(up.headers);
  mappingSelect('mapCode', c.code, false); mappingSelect('mapName', c.name, true); mappingSelect('mapQty', c.qty, true); mappingSelect('mapAmount', c.amount, true);
  $('upMapping').classList.toggle('hidden', up.headerRow < 0);
  $('upFileName').textContent = `${file.name} · ชีต ${wb.SheetNames[0]}`;
}
function computePending() {
  const cat = $('upCat').value, catDef = CATEGORIES[cat];
  if (up.headerRow < 0) return null;
  const cols = { seq: -1, code: Number($('mapCode').value), name: Number($('mapName').value), qty: Number($('mapQty').value), amount: Number($('mapAmount').value) };
  const ex = extractRecords(up.raw, up.txt, cols, up.headerRow);
  const mode = cols.qty >= 0 ? 'quantity' : (catDef.requireQty ? 'quantity' : 'rowcount');
  const sum = cols.qty < 0 && catDef.requireQty
    ? { valid: false, totalQty: null, totalAmount: null, rowCount: ex.records.length, offices: [], issues: [{ reason: 'ไม่พบคอลัมน์ จำนวน(ชิ้น) — COD และ Return ต้องรวมจากคอลัมน์นี้ ห้ามใช้จำนวนแถว' }], warnings: [], duplicates: [] }
    : summarize(ex.records, { category: cat, mode, hasAmount: cols.amount >= 0 });
  if (mode === 'rowcount') sum.warnings.unshift({ reason: 'ไฟล์ไม่มีคอลัมน์ จำนวน(ชิ้น) — Movement นับ 1 แถว = 1 ชิ้น' });
  if (cols.code < 0) sum.warnings.unshift({ reason: 'ไม่ได้เลือกคอลัมน์รหัสที่ทำการ' });
  ex.skipped.forEach(s => sum.warnings.push({ line: s.line, reason: s.reason }));
  return { cat, mode, cols, records: ex.records, sum };
}
async function updateUpload() {
  const pending = up.headerRow >= 0 ? computePending() : null;
  state.pending = pending;
  const pv = $('upPreview');
  if (!pending) {
    pv.classList.toggle('hidden', !up.fileName);
    pv.innerHTML = up.fileName ? '<span class="issue">ไม่พบแถวหัวคอลัมน์ในชีตแรก</span>' : '';
  } else {
    const s = pending.sum, isCod = pending.cat === 'cod';
    const list = (items, cls) => items.length ? `<ul>${items.slice(0, 8).map(i => `<li class="${cls}">${i.line ? `แถว ${i.line}: ` : ''}${i.field ? esc(i.field) + ' ' : ''}${esc(i.reason)}${i.value ? ` (“${esc(i.value)}”)` : ''}</li>`).join('')}${items.length > 8 ? `<li class="${cls}">และอีก ${items.length - 8} รายการ</li>` : ''}</ul>` : '';
    pv.classList.remove('hidden');
    pv.innerHTML = `<div class="stats">
      <div class="stat"><b class="${s.valid ? '' : 'issue'}">${s.valid ? fmtInt(s.totalQty) : 'ไม่แสดงยอด'}</b><span>จำนวนชิ้นรวม (จาก${pending.mode === 'rowcount' ? 'จำนวนแถว' : 'คอลัมน์ จำนวน(ชิ้น)'})</span></div>
      <div class="stat"><b>${fmtInt(s.rowCount)}</b><span>แถวข้อมูล</span></div>
      <div class="stat"><b>${s.valid ? fmtInt(s.offices.length) : '—'}</b><span>ที่ทำการ${s.duplicates.length ? ` · ซ้ำ ${s.duplicates.length} รหัส` : ''}</span></div>
      <div class="stat"><b>${isCod ? fmtMoney(s.totalAmount) : '—'}</b><span>${isCod ? 'เงินค้างส่งรวม (บาท) — แยกจากจำนวนชิ้น' : 'เงินค้างส่ง (เฉพาะ COD)'}</span></div></div>
      ${s.issues.length ? `<div class="issue"><b>ข้อมูลจำนวนชิ้นไม่ถูกต้อง ${fmtInt(s.issues.length)} รายการ — บันทึกไม่ได้จนกว่าจะแก้ไฟล์</b></div>${list(s.issues, 'issue')}` : ''}
      ${list(s.warnings, 'warnline')}`;
  }
  // matching set
  const cat = $('upCat').value, group = CATEGORIES[cat].groups.length ? $('upGroup').value : '';
  const date = $('upDate').value, dataAt = upDataAt();
  const box = $('upMatch');
  let match = null;
  if (isDate(date) && dataAt) {
    const list = await dayFor(date);
    match = list.find(u => u.source === 'upload' && u.category === cat && u.group === group && u.dataAt === dataAt) || null;
    const related = list.filter(u => u.category === cat && u.group === group && u !== match);
    if (match) {
      box.classList.remove('hidden');
      box.innerHTML = `<b>พบชุดข้อมูลที่ตรงกัน — การบันทึกจะแทนที่ชุดนี้</b><ul><li>${esc(CATEGORIES[cat].label)} · ${esc(groupLabel(group))} · ${esc(thaiDate(date))} · เวลา ${esc(timeLabel(dataAt, date))} น.</li>
        <li>จำนวนชิ้นเดิม ${fmtInt(match.totalQty)} ชิ้น · ${fmtInt(match.rowCount)} แถว · ไฟล์ ${esc(match.fileName || '—')} · บันทึกเมื่อ ${bkkTime(match.uploadedAt).time || '—'} น.</li></ul>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="upConfirm"> ยืนยันแทนที่ชุดข้อมูลเดิม</label>`;
      $('upConfirm').onchange = syncSave;
    } else if (related.length) {
      box.classList.remove('hidden');
      box.innerHTML = `<b>ชุดอื่นของ ${esc(CATEGORIES[cat].short)} ${esc(groupLabel(group))} ในวันที่นี้</b> (จะบันทึกเป็นเวลาใหม่ ไม่แทนที่)<ul>${related.map(u => `<li>${esc(timeLabel(u.dataAt, date))} น. · ${fmtInt(u.totalQty)} ชิ้น${u.source === 'legacy' ? ' · ข้อมูลเดิม' : ''}</li>`).join('')}</ul>`;
    } else box.classList.add('hidden');
  } else box.classList.add('hidden');
  up.match = match;
  syncSave();
}
function syncSave() {
  const p = state.pending, cat = $('upCat').value;
  const groupOk = !CATEGORIES[cat].groups.length || $('upGroup').value;
  const ok = p && p.sum.valid && groupOk && upDataAt() && (!up.match || $('upConfirm')?.checked);
  $('upSave').disabled = !ok;
  $('upMsg').textContent = !up.fileName ? '' : !groupOk ? 'กรุณาเลือกช่วงวันคงค้าง' : !upDataAt() ? 'กรุณาระบุวันที่และเวลา' : p && !p.sum.valid ? 'แก้ไขข้อมูลจำนวนชิ้นก่อนบันทึก' : up.match && !$('upConfirm')?.checked ? 'ยืนยันการแทนที่ก่อนบันทึก' : '';
}
async function saveUpload() {
  const p = state.pending;
  if (!p) return;
  const cat = $('upCat').value, group = CATEGORIES[cat].groups.length ? $('upGroup').value : '', reportDate = $('upDate').value, dataAt = upDataAt();
  $('upSave').disabled = true; $('upMsg').textContent = 'กำลังบันทึก…';
  try {
    const res = await api('upload', { method: 'POST', body: JSON.stringify({
      category: cat, group, reportDate, dataAt, fileName: up.fileName, countMode: p.mode, hasAmount: p.cols.amount >= 0,
      replace: !!up.match, records: p.records.map(r => ({ line: r.line, code: r.code, name: r.name, qty: r.qty, amount: r.amount }))
    }) });
    toast(`${res.replaced ? 'แทนที่' : 'บันทึก'} ${CATEGORIES[cat].short} ${groupLabel(group)} เวลา ${timeLabel(dataAt, reportDate)} น. · ${fmtInt(res.totalQty)} ชิ้น`);
    up.dayCache.clear(); up.fileName = ''; up.headerRow = -1; state.pending = null;
    $('upFile').value = ''; $('upFileName').textContent = 'ยังไม่ได้เลือกไฟล์'; $('upMapping').classList.add('hidden'); $('upPreview').classList.add('hidden'); $('upMatch').classList.add('hidden');
    state.date = reportDate;
    setCategory(cat);
    await load();
    refreshTimeChips();
    syncSave();
  } catch (e) {
    if (e.status === 409 && e.data.existing) { up.dayCache.clear(); await load(); await updateUpload(); toast('มีชุดข้อมูลที่ตรงกัน กรุณาตรวจสอบและยืนยันการแทนที่'); }
    else if (e.status === 422) { $('upMsg').textContent = e.message; toast(e.message); }
    else { $('upMsg').textContent = 'บันทึกไม่สำเร็จ: ' + e.message; }
    syncSave();
  }
}
function initUpload() {
  const now = bangkokNow();
  $('upDate').value = now.date; $('upTime').value = now.time;
  syncUpGroups();
  $('upCat').onchange = () => { syncUpGroups(); updateUpload(); };
  $('upTime').addEventListener('change', () => { const t = normTime($('upTime').value); if (t) $('upTime').value = t; });
  $('upTime').addEventListener('input', () => syncSave());
  ['upGroup', 'upTime', 'upNextDay', 'mapCode', 'mapName', 'mapQty', 'mapAmount'].forEach(id => $(id).addEventListener('change', updateUpload));
  $('upDate').addEventListener('change', () => { refreshTimeChips(); updateUpload(); });
  $('upNow').onclick = () => { const n = bangkokNow(); $('upDate').value = n.date; $('upTime').value = n.time; $('upNextDay').checked = false; refreshTimeChips(); updateUpload(); };
  $('upChoose').onclick = () => $('upFile').click();
  $('upFile').onchange = async () => {
    const f = $('upFile').files[0];
    if (!f) return;
    try { await readFile(f); } catch (e) { up.headerRow = -1; up.fileName = f.name; toast('อ่านไฟล์ไม่สำเร็จ: ' + e.message); }
    updateUpload();
  };
  $('upSave').onclick = saveUpload;
  refreshTimeChips();
}

/* ---------- boot ---------- */
function init() {
  tick(); setInterval(tick, 15000);
  document.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => setCategory(b.dataset.cat)));
  $('viewDate').addEventListener('change', e => setDate(e.target.value));
  $('prevDay').onclick = () => setDate(addDays(state.date, -1));
  $('nextDay').onclick = () => setDate(addDays(state.date, 1));
  $('todayBtn').onclick = () => setDate(bangkokNow().date);
  $('reloadBtn').onclick = () => load();
  document.querySelectorAll('#compareMode button').forEach(b => b.onclick = () => { state.mode = b.dataset.mode; render(); });
  $('customBase').onchange = e => { state.customBase = e.target.value; render(); };
  $('viewAt').onchange = e => { state.viewAt = e.target.value; render(); };
  $('trendSearch').oninput = () => renderTrend(state.trendRows || []);
  $('officeSearch').oninput = () => render();
  $('setSearch').oninput = () => renderSets();
  $('trendCsv').onclick = () => csvDownload(`trend-${state.category}-${state.date}.csv`, [
    ['ครั้งที่', 'เวลาอัปโหลด', 'จำนวนชิ้นงาน', 'เวลาเปรียบเทียบ', 'ระยะเวลา(นาที)', 'ผลต่างจำนวนชิ้น', 'เปอร์เซ็นต์เปลี่ยนแปลง', 'อัตราลดลงต่อชั่วโมง', 'แนวโน้ม', 'หมายเหตุ'],
    ...(state.trendRows || []).map(r => [r.seq, r.point.label, r.point.qty ?? '', r.base?.label ?? '', r.cmp?.minutes ?? '', r.cmp?.comparable ? r.cmp.diff : '',
      r.cmp?.comparable && r.cmp.pctChange != null ? r.cmp.pctChange.toFixed(2) : '', r.cmp?.comparable && r.cmp.ratePerHour != null ? r.cmp.ratePerHour.toFixed(2) : '',
      r.cmp ? (r.cmp.comparable ? trendWord(r.cmp.diff) : 'เปรียบเทียบไม่ได้') : '', trendNote(r)])
  ]);
  $('officeCsv').onclick = () => csvDownload(`offices-${state.category}-${state.date}.csv`, [
    ['อันดับ', 'รหัสที่ทำการ', 'ชื่อที่ทำการ', 'จำนวนชิ้นคงค้าง', 'เงินค้างส่ง(บาท)', 'ยอดช่วงเทียบ', 'ผลต่าง', 'เปอร์เซ็นต์เปลี่ยนแปลง', 'สถานะ'],
    ...(state.officeRows || []).map(r => [r.rank ?? '', r.code, r.name, r.status === 'gone' ? '' : r.qty, r.amount ?? '', r.baseQty ?? '', r.diff ?? '', r.pct == null ? '' : r.pct.toFixed(2), r.status])
  ]);
  let rz;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(renderChart, 150); });
  initLogin();
  initUpload();
  checkSession();
  load();
}
init();
