import {
  CATEGORIES, CATEGORY_KEYS, groupLabel, comboLabel, isDate, bangkokNow, addDays, thaiDate, timeLabel, durationLabel,
  isReturnGroup, fmtInt, fmtMoney, fmtPct, findHeaderRow, detectColumns, extractRecords, summarize,
  scopeUploads, buildPoints, trendRows, daySummary, officeComparison, comparePoints, comboOf, groupSnapshot, officeOverview, areaUploads, nameOffices, splitDb
} from './core.mjs';
import { renderLineChart, changeText } from './chart.mjs';
import { renderBreakdown, initBreakdown } from './breakdown.mjs';
import { ic, brandIc, ownerTag, hydrateIcons } from './icons.mjs';
import { AREA, officeName, parentOf, setAreaOffices } from './offices.mjs';
import { drawArea, initArea } from './area.mjs';
import { initTheme, initFontSize, initNav, initNavGroups, initPrint, isDark, notice, warn } from './theme.mjs';
import { initCapture } from './capture.mjs';
import { basisGap, checkFile, duplicatePairs } from './checks.mjs';
import { renderShippers, renderSlots, initShippers } from './shippers.mjs';
import { initPhotos } from './photos.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Thailand Post palette: navy, post red, royal blue, gold. Trend colours (green/red chips) stay separate.
const COLORS_LIGHT = { all: '#0f2a5f', cod: '#e2231a', return: '#1d4ed8', movement: '#f59e0b' };
const COLORS_DARK = { all: '#c7d2fe', cod: '#ff5a4f', return: '#60a5fa', movement: '#fbbf24' };
const COLORS = new Proxy({}, { get: (_, k) => (isDark() ? COLORS_DARK : COLORS_LIGHT)[k] });
const GROUP_COLORS = ['#e2231a', '#1d4ed8', '#f59e0b', '#0d9488', '#7c3aed'];
const TITLES = { all: 'ภาพรวมทั้งหมด', cod: 'COD Reminder', return: 'Return Reminder', movement: 'Shopee / TikTok' };
// Two sets of menus over the same data: the whole region, and ปจ.เชียงใหม่ ('cm:' in front of the menu key).
const MENUS = { ...TITLES, ...Object.fromEntries(Object.entries(TITLES).map(([k, t]) => ['cm:' + k, `${k === 'all' ? 'ภาพรวม' : t} · ${AREA}`])) };

const state = {
  area: '', // '' = whole region, 'cm' = ปจ.เชียงใหม่
  date: bangkokNow().date, category: 'all', group: '', mode: 'previous', customBase: '', viewAt: '',
  uploads: [], shipLast: null, admin: false, hidden: new Set(), loading: 0, setPage: 1, officePage: 1, officeAll: false,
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
const menuKey = () => (state.area ? 'cm:' : '') + state.category;
const menuTitle = () => (inPhotos() ? 'ParcelFlow' : MENUS[menuKey()]);
const inSettings = () => state.category === 'offices';
const inPhotos = () => state.category === 'photo'; // ParcelFlow, for signed-in admins and the whole region only; its figures are not in state.uploads
const openPhotos = () => photoPage.open(state.date);
/** key: a menu of the region ('cod') or of ปจ.เชียงใหม่ ('cm:cod'); 'cm:offices' is the settings page of the latter. */
function setCategory(key) {
  state.area = key.startsWith('cm:') ? 'cm' : ''; state.category = key.replace('cm:', ''); state.group = ''; state.viewAt = ''; state.customBase = ''; state.hidden.clear(); state.setPage = state.officePage = 1;
  render();
  if (inSettings()) areaPage.open();
  if (inPhotos()) openPhotos();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function setDate(date) {
  if (!isDate(date)) return;
  state.date = date; state.viewAt = ''; state.customBase = ''; state.setPage = state.officePage = 1;
  load();
}

/** Best effort: without an answer the page just says the day has no Shopee / TikTok files. */
async function findShipLast(ticket) {
  const last = await api('latest?category=movement&before=' + state.date).catch(() => null);
  if (ticket !== state.loading || !last?.uploads?.length) return;
  state.shipLast = last;
  if (state.category === 'movement') render();
}
async function load() {
  const ticket = ++state.loading;
  $('viewDate').value = state.date;
  if (inPhotos()) openPhotos();
  $('statusLine').textContent = 'กำลังโหลดข้อมูล…';
  try {
    const data = await api('day?date=' + encodeURIComponent(state.date));
    if (ticket !== state.loading) return;
    state.uploads = data.uploads || []; state.shipLast = null; state.loadError = '';
    render();
    if (!state.uploads.some(u => u.category === 'movement')) findShipLast(ticket);
    if (state.admin) { up.dayCache.clear(); refreshTimeChips(); refreshQueue(); refreshRounds(); }
  } catch (e) {
    if (ticket !== state.loading) return;
    state.uploads = []; state.shipLast = null; state.loadError = 'โหลดข้อมูลไม่สำเร็จ: ' + e.message;
    render();
  }
}

/* ---------- derived data ---------- */
// The overview adds up COD and Return only. Shopee / TikTok files come once a day and may hold the same parcels as Return,
// so mixing them in would double count and leave most times of the day incomplete.
/** The newest earlier Shopee / TikTok report, while the chosen day has none of its own (its files come later in the day). Null otherwise. */
const standIn = () => (state.category === 'movement' && state.shipLast && !state.uploads.some(u => u.category === 'movement') ? state.shipLast : null);
const shownDate = () => standIn()?.date ?? state.date;
let splits = new WeakMap(); // stored sets → the same sets with DB 2–4 apart in COD and the names the admin gave
let areaCuts = new WeakMap(); // sets → the same sets with the offices of ปจ.เชียงใหม่ only
function ofArea(stored) {
  if (!splits.has(stored)) splits.set(stored, nameOffices(splitDb(stored)));
  const list = splits.get(stored);
  if (!state.area) return list;
  if (!areaCuts.has(list)) areaCuts.set(list, areaUploads(list));
  return areaCuts.get(list);
}
/** The day's sets as the chosen menus count them. The admin's list of stored sets always uses state.uploads itself. */
const dayUploads = () => ofArea(state.uploads);
const shownUploads = () => ofArea(standIn()?.uploads ?? state.uploads);
const overviewUploads = () => dayUploads().filter(u => u.category !== 'movement');
function scope() {
  if (state.category === 'all') return overviewUploads();
  const list = scopeUploads(shownUploads(), { category: state.category, group: state.group });
  // an old Movement set without a customer code is not a round of the Shopee / TikTok report
  return state.category === 'movement' && list.some(u => u.group) ? list.filter(u => u.group) : list;
}
function scopePoints() { return buildPoints(scope(), shownDate()); }

/* ---------- render ---------- */
function renderFrame() {
  const key = menuKey(), settings = inSettings();
  document.querySelectorAll('.nav[data-cat], #areaSwitch [data-cat]').forEach(b => b.classList.toggle('active', b.dataset.cat === key));
  document.querySelectorAll('[data-mcat]').forEach(b => b.classList.toggle('active', b.dataset.mcat === state.category));
  document.querySelectorAll('#areaSwitch [data-area]').forEach(b => b.classList.toggle('active', b.dataset.area === state.area && !settings));
  ['areaNav', 'areaGear'].forEach(id => $(id).classList.toggle('hidden', !state.admin));
  document.querySelectorAll('[data-admin]').forEach(b => b.classList.toggle('hidden', !state.admin));
  paintGroups?.();
  document.querySelector('.main').classList.toggle('settings', settings);
  document.querySelector('.main').classList.toggle('photos', inPhotos());
  document.querySelectorAll('.photocard').forEach(c => c.classList.toggle('hidden', !inPhotos()));
  $('areaPanel').classList.toggle('hidden', !settings);
  // uploading, sending status and stored sets belong to the whole region
  ['uploadPanel', 'autoPanel'].forEach(id => $(id).classList.toggle('hidden', !state.admin || !!state.area));
}
function render() {
  renderFrame();
  if (inSettings()) {
    $('eyebrow').textContent = AREA; $('title').textContent = 'ตั้งค่าที่ทำการ ' + AREA;
    drawArea(pagerHtml);
    return;
  }
  const today = bangkokNow().date, own = state.area ? ' ' + AREA : '';
  if (inPhotos()) {
    $('thaiDate').textContent = thaiDate(state.date); $('todayBadge').classList.toggle('hidden', state.date !== today); $('viewDate').value = state.date;
    $('eyebrow').textContent = menuTitle(); $('title').textContent = 'ชิ้นงานที่ไม่ได้ถ่ายภาพและรอภาพ ปข.5';
    photoPage.draw();
    return;
  }
  $('thaiDate').textContent = thaiDate(shownDate());
  $('todayBadge').classList.toggle('hidden', shownDate() !== today);
  $('eyebrow').textContent = menuTitle();
  $('title').textContent = (state.category === 'all' ? 'รายงานงานคงค้างระหว่างวัน' : state.category === 'movement' ? 'รายงานชิ้นงานคงค้าง Shopee และ TikTok' : `${TITLES[state.category]} · งานคงค้างระหว่างวัน`) + own;
  $('viewDate').value = state.date;
  renderToolbar();
  const points = scopePoints();
  if (state.viewAt && !points.some(p => p.dataAt === state.viewAt)) state.viewAt = '';
  if (state.customBase && !points.some(p => p.dataAt === state.customBase)) state.customBase = '';
  renderSelectors(points);
  const rows = trendRows(points, state.mode, state.customBase || points[0]?.dataAt || '');
  renderExec();
  renderKpis(points);
  renderBreakdown({ uploads: dayUploads(), category: state.category, viewAt: state.viewAt, date: state.date });
  const ship = renderShippers({ uploads: shownUploads(), category: state.category, viewAt: state.viewAt, date: shownDate(), wanted: state.date, area: !!state.area });
  // Shopee / TikTok normally has one round a day: the intraday sections appear once two complete
  // rounds can be compared (files saved minutes apart are one round, not three incomplete ones).
  const intraday = !ship || points.filter(p => p.complete).length > 1;
  ['kpis', 'kpiNote', 'trendGrid', 'trendCard', 'officeCard', 'compareField'].forEach(id => $(id).classList.toggle('hidden', !intraday));
  $('topCard').classList.toggle('hidden', !!ship); // the page has its own two Top 10 lists
  if (ship) $('trendGrid').classList.add('solo');
  renderTrend(rows);
  renderOffices(points, rows);
  if (intraday) renderChart(); // after Top 10: the chart fills the height that card gives the row
  if (state.category === 'all') renderOfficeOverview();
  else { $('officeSummary').classList.add('hidden'); $('officeTable').classList.remove('ovtable'); $('officeTitle').textContent = 'ที่ทำการคงค้าง' + own; }
  renderSets();
  const n = state.category === 'movement' ? shownUploads().filter(u => u.category === 'movement').length : scope().length; // includes sets to send back
  const shipSets = state.category === 'all' ? state.uploads.length - n : 0;
  $('statusLine').textContent = state.loadError ? state.loadError : n
    ? `${thaiDate(shownDate())} · ${n} ชุดข้อมูล · ${points.length} ช่วงเวลา${shipSets ? ` · Shopee/TikTok ${shipSets} ชุด` : ''}`
    : `ไม่มีข้อมูล${state.category === 'all' ? (shipSets ? ' COD / Return' : '') : ' ' + TITLES[state.category]}${state.group ? ' ' + groupLabel(state.group) : ''} ในวันที่ ${thaiDate(state.date)}${shipSets ? ` · Shopee/TikTok ${shipSets} ชุด` : ''}`;
}

function renderToolbar() {
  const groups = CATEGORIES[state.category]?.groups || [];
  $('groupField').classList.toggle('hidden', !groups.length || state.category === 'movement');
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
    list.forEach(p => sel.add(new Option(`${p.label} น.${p.qty == null ? warn(' (จำนวนไม่ถูกต้อง)') : ''}`, p.dataAt)));
    sel.value = value;
    sel.disabled = !list.length;
  };
  opts($('viewAt'), state.viewAt, points, points.length ? `ล่าสุด (${points[points.length - 1].label} น.)` : 'ไม่มีข้อมูล');
  opts($('customBase'), state.customBase, points, points.length ? `ครั้งแรก (${points[0].label} น.)` : 'ไม่มีข้อมูล');
}

const ARROW = { down: '▼', up: '▲', flat: '●', none: '' };
// Coloured change chip: green when work went down, red when it went up, grey otherwise.
const chip = (cls, text) => `<span class="chg ${cls}">${ARROW[cls] ? `<i>${ARROW[cls]}</i>` : ''}${text}</span>`;
const arw = cls => (ARROW[cls] ? `<i class="arw">${ARROW[cls]}</i>` : '');
function kpi(label, value, note, cls = '', icon = '•', tone = 'navy') {
  return `<article class="card kpi ${cls} tone-${tone}"><div class="kpitop"><span class="kicon">${icon}</span><div class="label">${label}</div></div><div class="value">${value}</div><div class="note">${note}</div></article>`;
}
function renderKpis(points) {
  const s = daySummary(points);
  const isCod = state.category === 'cod';
  const cards = [];
  const latestUploaded = s.latest ? s.latest.uploads.map(u => u.uploadedAt).sort().pop() : null;
  if (s.first) {
    cards.push(kpi('จำนวนชิ้นงานเริ่มต้น', `${fmtInt(s.first.qty)}<small>ชิ้น</small>`, `เวลา ${s.first.label} น.`, '', ic('play'), 'navy'));
    cards.push(kpi('จำนวนชิ้นงานล่าสุด', `${fmtInt(s.last.qty)}<small>ชิ้น</small>`, `เวลา ${s.last.label} น.${isCod && s.last.amount != null ? ` · เงินค้างส่ง ${fmtMoney(s.last.amount)} บาท` : ''}`, '', ic('target'), 'hero'));
  } else {
    cards.push(kpi('จำนวนชิ้นงานเริ่มต้น', '—', warn('ยังไม่มีช่วงที่ข้อมูลครบ', '—'), 'none', ic('play')));
    cards.push(kpi('จำนวนชิ้นงานล่าสุด', '—', warn('ยังไม่มีช่วงที่ข้อมูลครบ', '—'), 'none', ic('target')));
  }
  const c = s.cmp;
  if (c && c.comparable) {
    const cls = trendCls(c.diff);
    const word = c.diff > 0 ? 'เพิ่มขึ้นสะสม' : 'ลดลงสะสม';
    cards.push(kpi(`จำนวนชิ้นงาน${word}`, `${arw(cls)}${fmtInt(Math.abs(c.diff))}<small>ชิ้น</small>`, `${s.first.label} → ${s.last.label} น. · ${trendWord(c.diff)}`, cls, ic(cls === 'down' ? 'down' : cls === 'up' ? 'up' : 'flat'), cls));
    cards.push(kpi(`เปอร์เซ็นต์${word}`, c.pctDecrease == null ? '—' : `${arw(cls)}${fmtPct(Math.abs(c.pctDecrease))}`, c.pctDecrease == null ? warn(c.reason, '—') : (c.diff > 0 ? 'สูตร (ล่าสุด − เริ่มต้น) ÷ เริ่มต้น × 100' : 'สูตร (เริ่มต้น − ล่าสุด) ÷ เริ่มต้น × 100'), c.pctDecrease == null ? 'none' : cls, ic('percent'), c.pctDecrease == null ? 'navy' : cls));
  } else {
    const why = c ? c.reason : (s.note || 'ต้องมีอย่างน้อย 2 ช่วงที่ข้อมูลครบ');
    cards.push(kpi('จำนวนชิ้นงานลดลงสะสม', '—', warn(esc(why), '—'), 'none', ic('down')));
    cards.push(kpi('เปอร์เซ็นต์ลดลงสะสม', '—', warn('เปรียบเทียบไม่ได้', '—'), 'none', ic('percent')));
  }
  cards.push(kpi('เวลาอัปเดตล่าสุด', s.latest ? `${s.latest.label}<small>น.</small>` : '—', latestUploaded ? `บันทึกเข้าระบบ ${bkkTime(latestUploaded).time} น.` : 'ยังไม่มีการอัปโหลด', s.latest ? '' : 'none', ic('clock'), 'blue'));
  $('kpis').innerHTML = cards.join('');
  const parts = [];
  if (s.first && s.last) parts.push(`ช่วงเปรียบเทียบ <b>${s.first.label} น. → ${s.last.label} น.</b> (${durationLabel(c ? c.minutes : 0)})`);
  if (s.note && notice.on) parts.push(esc(s.note));
  $('kpiNote').innerHTML = parts.join(' · ');
}

function seriesFor(cat, group, key, label, color) {
  const pts = buildPoints(cat === 'all' ? overviewUploads() : scopeUploads(shownUploads(), { category: cat, group }), shownDate());
  return { key, label, color, points: pts };
}
function renderChart() {
  if (inSettings() || inPhotos()) return;
  let series;
  if (state.category === 'all') {
    series = [seriesFor('all', '', 'all', 'รวม COD + Return', COLORS.all), ...CATEGORY_KEYS.map(c => seriesFor(c, '', c, CATEGORIES[c].short, COLORS[c]))];
  } else if (state.group) {
    series = [seriesFor(state.category, state.group, state.group, `${CATEGORIES[state.category].short} ${groupLabel(state.group)}`, COLORS[state.category])];
  } else {
    const groups = CATEGORIES[state.category].groups.filter(g => !isReturnGroup(g));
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
  renderLineChart($('lineChart'), series, { hidden: state.hidden, tooltip: $('tooltip'), emptyText: `ยังไม่มีชุดข้อมูลในวันที่ ${thaiDate(state.date)}${warn(' — ระบบไม่สร้างข้อมูลสมมติในเวลาที่ไม่มีไฟล์')}` });
  $('chartSub').textContent = warn('จุดทึบ = ข้อมูลครบ · จุดโปร่ง = รอบที่บางหมวด/ช่วงวันไม่มีข้อมูล · เส้นประ = เปรียบเทียบไม่ได้ · ! = จำนวนชิ้นไม่ถูกต้อง', 'แกนเวลาใช้ระยะห่างจริงระหว่างการอัปโหลด');
}

function cmpCells(cmp) {
  if (!cmp) return ['—', '—', '—', '—', '<span class="pill none">—</span>'];
  if (!cmp.comparable) return [durationLabel(cmp.minutes), '—', '—', '—', `<span class="pill none">${warn('เปรียบเทียบไม่ได้', '—')}</span>`];
  const cls = trendCls(cmp.diff);
  const diff = cmp.diff === 0 ? '0' : `${cmp.diff < 0 ? 'ลดลง' : 'เพิ่มขึ้น'} ${fmtInt(Math.abs(cmp.diff))}`;
  const pct = cmp.pctChange == null ? '<span class="t-none">ไม่คำนวณ (ฐาน 0)</span>'
    : cmp.diff === 0 ? '0.00%' : `${cmp.diff < 0 ? 'ลดลง' : 'เพิ่มขึ้น'} ${fmtPct(Math.abs(cmp.pctChange))}`;
  const rate = cmp.ratePerHour == null ? '—' : cmp.ratePerHour === 0 ? '0' : `${cmp.ratePerHour > 0 ? 'ลด' : 'เพิ่ม'} ${fmtInt(Math.abs(cmp.ratePerHour))}/ชม.`;
  return [durationLabel(cmp.minutes), chip(cls, diff), cmp.pctChange == null ? pct : chip(cls, pct), rate, `<span class="pill ${cls}">${trendWord(cmp.diff)}</span>`];
}
function trendNote(r) {
  const notes = [];
  const p = r.point;
  if (r.seq === 1 && state.mode !== 'custom') notes.push('ยอดเริ่มต้นของวัน');
  if (r.isBase) notes.push('ฐานเปรียบเทียบ');
  if (r.cmp && !r.cmp.comparable) notes.push(r.cmp.reason);
  else if (r.cmp && r.cmp.reason) notes.push(r.cmp.reason);
  if (p.qty == null) notes.push(p.invalidReasons.join(' · '));
  if (!p.complete && p.missing.length) notes.push(`รอบนี้ไม่มีข้อมูล ${p.missingLabels}`);
  if (p.legacy) notes.push('ข้อมูลเดิมบันทึกระดับชั่วโมง');
  return notes.join(' · ');
}
function renderTrend(rows) {
  const noted = state.admin; // the note column is for signed-in admins only
  $('trendSearch').placeholder = noted ? 'ค้นหาเวลา / หมายเหตุ…' : 'ค้นหาเวลา…';
  const modeText = { previous: 'A · เทียบกับการอัปโหลดครั้งก่อน', first: 'B · เทียบกับการอัปโหลดครั้งแรกของวัน', custom: 'C · เทียบกับเวลาที่เลือก' }[state.mode];
  $('trendSub').textContent = `${modeText} · ผลต่าง = ยอดปัจจุบัน − ยอดเทียบ · % = (ปัจจุบัน − เทียบ) ÷ เทียบ × 100 · อัตรา = ชิ้นที่ลดลง ÷ (นาที ÷ 60)`;
  const q = $('trendSearch').value.trim().toLowerCase();
  const body = rows.map(r => {
    const [dur, diff, pct, rate, trend] = cmpCells(r.cmp);
    const note = noted ? trendNote(r) : '';
    const sets = r.point.uploads.map(u => comboLabel(comboOf(u))).join(', ');
    return { text: `${r.point.label} ${note} ${sets}`.toLowerCase(), html: `<tr>
      <td class="num"><span class="seq">${r.seq}</span></td><td class="strong">${esc(r.point.label)} น.</td>
      <td class="num qty">${r.point.qty == null ? warn('<span class="t-up">ไม่ถูกต้อง</span>', '—') : fmtInt(r.point.qty)}</td>
      <td>${r.base ? esc(r.base.label) + ' น.' : '—'}</td><td>${dur}</td><td class="num">${diff}</td><td class="num">${pct}</td><td class="num">${rate}</td><td>${trend}</td>${noted ? `
      <td class="wrap">${esc(note) || '<span class="t-none">—</span>'}</td>` : ''}</tr>` };
  }).filter(r => !q || r.text.includes(q));
  $('trendTable').innerHTML = `<thead><tr><th class="num">ครั้งที่</th><th>เวลาอัปโหลด</th><th class="num">จำนวนชิ้นงาน</th><th>เวลาเปรียบเทียบ</th><th>ระยะเวลา</th><th class="num">ผลต่างจำนวนชิ้น</th><th class="num">เปอร์เซ็นต์เปลี่ยนแปลง</th><th class="num">อัตราเฉลี่ย</th><th>แนวโน้ม</th>${noted ? '<th>ข้อจำกัด / หมายเหตุ</th>' : ''}</tr></thead>
    <tbody>${body.map(r => r.html).join('') || `<tr><td class="emptycell" colspan="${noted ? 10 : 9}">${rows.length ? 'ไม่พบรายการที่ค้นหา' : 'ยังไม่มีชุดข้อมูลในขอบเขตที่เลือก'}</td></tr>`}</tbody>`;
  state.trendRows = rows;
}

function renderOffices(points, rows) {
  const row = state.viewAt ? rows.find(r => r.point.dataAt === state.viewAt) : rows[rows.length - 1];
  const scopeText = `${menuTitle()}${state.group ? ' · ' + groupLabel(state.group) : ''}`;
  if (!row) {
    $('topSub').textContent = scopeText;
    $('topChart').innerHTML = '<div class="empty">ยังไม่มีข้อมูล</div>';
    $('goneNote').textContent = '';
    $('officeSub').textContent = scopeText;
    $('officeTable').innerHTML = '<tbody><tr><td class="emptycell">ยังไม่มีข้อมูล</td></tr></tbody>';
    state.officeRows = [];
    $('officePager').innerHTML = '';
    return;
  }
  const p = row.point;
  const result = officeComparison(p, row.base, row.cmp);
  const baseText = row.base ? `เทียบ ${row.base.label} น.` : 'ไม่มีช่วงเปรียบเทียบ';
  const sub = `${scopeText} · เวลา ${p.label} น. · ${baseText}${row.cmp && !row.cmp.comparable ? warn(' (เปรียบเทียบไม่ได้)') : ''}`;
  $('topSub').textContent = sub;
  $('officeSub').textContent = sub + (p.qty == null ? warn(' · จำนวนชิ้นไม่ถูกต้อง ไม่จัดอันดับ') : '');
  const top = result.rows.slice(0, 10), max = Math.max(1, ...top.map(r => r.qty));
  const changeCell = r => {
    if (r.status === 'new') return '<small class="t-none">ใหม่ (ไม่พบในช่วงก่อน)</small>';
    if (r.status === 'nobase') return '<small class="t-none">ยอดเริ่มต้น</small>';
    if (r.status === 'incomparable') return warn('<small class="t-none">เปรียบเทียบไม่ได้</small>');
    if (r.diff === 0) return '<small class="t-flat">คงที่</small>';
    return chip(trendCls(r.diff), `${fmtInt(Math.abs(r.diff))}${r.pct == null ? '' : ` · ${fmtPct(Math.abs(r.pct))}`}`);
  };
  $('topChart').innerHTML = top.length ? top.map(r => `<div class="bar"><div class="rk">${r.rank}</div>
    <div><div class="nm"><small>${esc(r.code)}</small>${esc(r.name || officeName(r.code))}${ownerTag(r.code)}</div><div class="track"><div class="fill" style="width:${(r.qty / max) * 100}%"></div></div></div>
    <div class="val">${fmtInt(r.qty)}${changeCell(r)}</div></div>`).join('') : `<div class="empty">${p.qty == null ? warn('จำนวนชิ้นของช่วงนี้ไม่ถูกต้อง จึงไม่จัดอันดับ', 'ไม่มีข้อมูล') : 'ไม่มีรายการที่ทำการ'}</div>`;
  $('goneNote').textContent = notice.on && result.gone.length ? `มี ${result.gone.length} ที่ทำการที่พบใน ${row.base.label} น. แต่ไม่พบในชุดข้อมูล ${p.label} น. (แสดงในตารางด้านล่าง ไม่ถือเป็นศูนย์)` : '';
  const isCod = state.category === 'cod';
  const statusPill = r => ({
    down: '<span class="pill down">ลดลง</span>', up: '<span class="pill up">เพิ่มขึ้น</span>', flat: '<span class="pill flat">คงที่</span>',
    new: '<span class="pill info">ไม่พบในช่วงก่อนหน้า</span>', nobase: '<span class="pill none">ไม่มีช่วงเทียบ</span>',
    incomparable: `<span class="pill none">${warn('เปรียบเทียบไม่ได้', '—')}</span>`, gone: '<span class="pill warn">ไม่พบในชุดข้อมูลนี้</span>'
  }[r.status] || '');
  const all = [...result.rows, ...result.gone];
  state.officeRows = all;
  const q = $('officeSearch').value.trim().toLowerCase();
  const list = all.filter(r => !q || `${r.code} ${r.name} ${parentOf(r.code)}`.toLowerCase().includes(q));
  const page = officePage(list);
  const isRet = state.category === 'return';
  $('officeTable').innerHTML = `<thead><tr><th class="num">อันดับ</th><th>รหัสที่ทำการ</th><th>ชื่อที่ทำการ</th><th class="num">จำนวนชิ้นคงค้าง</th>${isCod ? '<th class="num">เงินค้างส่ง (บาท)</th>' : ''}<th class="num">ยอดช่วงเทียบ</th><th class="num">ผลต่าง</th><th class="num">% เปลี่ยนแปลง</th><th>สถานะ</th></tr></thead>
    <tbody>${page.map(r => `<tr><td class="num">${r.rank ?? '—'}</td><td class="strong">${esc(r.code)}</td><td>${esc(r.name || officeName(r.code))}${ownerTag(r.code)}</td>
      <td class="num qty${isRet && r.status !== 'gone' && r.qty > 0 ? ' blink' : ''}">${r.status === 'gone' ? '<span class="t-none">ไม่พบ</span>' : fmtInt(r.qty)}</td>${isCod ? `<td class="num${r.status !== 'gone' && r.amount > 0 ? ' blink' : ''}">${r.status === 'gone' ? '—' : fmtMoney(r.amount)}</td>` : ''}
      <td class="num">${r.baseQty == null ? '—' : fmtInt(r.baseQty)}</td>
      <td class="num">${r.diff == null ? '—' : chip(trendCls(r.diff), `${r.diff > 0 ? '+' : ''}${fmtInt(r.diff)}`)}</td>
      <td class="num">${r.diff == null ? '—' : r.pct == null ? '<span class="t-none">ฐาน 0</span>' : chip(trendCls(r.diff), `${r.pct > 0 ? '+' : ''}${fmtPct(r.pct)}`)}</td>
      <td>${statusPill(r)}</td></tr>`).join('') || `<tr><td class="emptycell" colspan="9">${all.length ? 'ไม่พบที่ทำการที่ค้นหา' : 'ไม่มีข้อมูลที่ทำการ'}</td></tr>`}</tbody>`;
}

const SET_PAGE = 10;
function pagerHtml(p, pages, from, shown, total, unit) {
  const nums = [];
  for (let i = 1; i <= pages; i++) if (i === 1 || i === pages || Math.abs(i - p) <= 1) nums.push(i); else if (nums[nums.length - 1] !== '…') nums.push('…');
  return !total ? '' : '<span class="sub">แสดง ' + fmtInt(from + 1) + '–' + fmtInt(from + shown) + ' จาก ' + fmtInt(total) + ' ' + unit + '</span>' +
    (pages > 1 ? '<div class="pagebtns"><button class="btn small ghost" data-page="' + (p - 1) + '"' + (p === 1 ? ' disabled' : '') + '>‹ ก่อนหน้า</button>' +
      nums.map(i => i === '…' ? '<span class="sub">…</span>' : '<button class="btn small ' + (i === p ? 'primary' : 'ghost') + '" data-page="' + i + '"' + (i === p ? ' aria-current="page"' : '') + '>' + i + '</button>').join('') +
      '<button class="btn small ghost" data-page="' + (p + 1) + '"' + (p === pages ? ' disabled' : '') + '>ถัดไป ›</button></div>' : '');
}
const OFFICE_PAGE = 20;
// A picture of the table and a printed report list every office.
const everyOffice = () => state.officeAll || document.documentElement.classList.contains('printing');
/** Rows of the current office-table page; also draws its pager. */
function officePage(rows) {
  if (everyOffice()) { $('officePager').innerHTML = ''; return rows; }
  const pages = Math.max(1, Math.ceil(rows.length / OFFICE_PAGE));
  state.officePage = Math.min(Math.max(1, state.officePage), pages);
  const from = (state.officePage - 1) * OFFICE_PAGE, page = rows.slice(from, from + OFFICE_PAGE);
  $('officePager').innerHTML = pagerHtml(state.officePage, pages, from, page.length, rows.length, 'ที่ทำการ');
  return page;
}

/* ---------- dashboard office overview (COD + Return per office) ---------- */
const oview = { sort: 'total', dir: -1 };
const OV_COLS = [['code', 'รหัส', ''], ['name', 'ชื่อที่ทำการ', ''], ['codQty', 'COD (ชิ้น)', 'num'], ['codAmount', 'COD เงินค้างส่ง (บาท)', 'num'], ['retQty', 'Return (ชิ้น)', 'num'], ['retCrit', 'วิกฤต 8-15 วัน', 'num'], ['total', 'รวม COD + Return', 'num'], ['shopee', 'Shopee (ชิ้น)', 'num'], ['tiktok', 'TikTok (ชิ้น)', 'num'], ['movQty', 'Movement เดิม (ชิ้น)', 'num']];
function overviewRows() {
  const v = officeOverview(dayUploads(), state.viewAt);
  const q = $('officeSearch').value.trim().toLowerCase();
  const k = oview.sort, d = oview.dir;
  const rows = v.rows.filter(r => !q || (r.code + ' ' + r.name + ' ' + parentOf(r.code)).toLowerCase().includes(q)).sort((a, b) => {
    const x = a[k], y = b[k];
    if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
    return (typeof x === 'string' ? x.localeCompare(y, 'th') : x - y) * d || b.total - a.total;
  });
  return { v, rows };
}
function renderOfficeOverview() {
  const { v, rows } = overviewRows();
  state.overviewRows = rows;
  const at = x => (x ? timeLabel(x.dataAt, state.date) + ' น.' : '—');
  const cols = OV_COLS.filter(c => (c[0] === 'movQty' ? v.mov : c[0] === 'shopee' || c[0] === 'tiktok' ? v.ship : true));
  $('officeTitle').textContent = 'ที่ทำการคงค้าง' + (state.area ? ' ' + AREA : '') + ' — ภาพรวม COD และ Return' + (v.ship ? ' · Shopee / TikTok' : '');
  $('officeSub').textContent = 'แต่ละหมวดใช้ชุดข้อมูลเวลาล่าสุดของหมวดนั้น (หรือเวลาที่เลือก) · คลิกหัวตารางเพื่อเรียงลำดับ' + (v.ship ? ' · Shopee / TikTok แสดงแยก ไม่รวมในยอดรวม เพราะอาจเป็นชิ้นเดียวกับ Return' : '');
  const TILE_IC = { cod: 'box', money: 'cash', ret: 'ret', mov: 'swap', ofc: 'office' };
  const tile = (cls, label, value, unit, note) => '<div class="ostile ' + cls + '"><span>' + (cls === 'shopee' || cls === 'tiktok' ? brandIc(cls) : '<i class="oic">' + ic(TILE_IC[cls]) + '</i>') + label + '</span><b>' + value + '<small>' + unit + '</small></b><em>' + note + '</em></div>';
  $('officeSummary').classList.remove('hidden');
  $('officeSummary').innerHTML =
    tile('cod', 'COD ค้างส่งเงิน · ชิ้นงานทั้งหมด', v.cod && v.cod.qty != null ? fmtInt(v.cod.qty) : '—', 'ชิ้น', 'ข้อมูล ณ ' + at(v.cod) + (notice.on && v.cod?.invalid.length ? ' · จำนวนไม่ถูกต้อง ' + v.cod.invalid.map(groupLabel).join(', ') : '')) +
    tile('money', 'COD จำนวนเงินค้างส่งทั้งหมด', v.cod && v.cod.amount != null ? fmtMoney(v.cod.amount) : '—', 'บาท', 'รวมทุกช่วงวันที่มีข้อมูล') +
    tile('ret', 'Return Reminder · ชิ้นงานทั้งหมด', v.ret && v.ret.qty != null ? fmtInt(v.ret.qty) : '—', 'ชิ้น', 'ข้อมูล ณ ' + at(v.ret) + (v.ret ? ' · วิกฤต 8-15 วัน ' + fmtInt(v.ret.crit) + ' ชิ้น' : '')) +
    (v.ship ? ['shopee', 'tiktok'].map(k => tile(k, (k === 'shopee' ? 'Shopee' : 'TikTok') + ' · ชิ้นงานคงค้าง', v.ship[k] == null ? '—' : fmtInt(v.ship[k]), 'ชิ้น', v.ship[k] == null ? 'ไม่มีข้อมูล' : 'ข้อมูล ณ ' + at(v.ship))).join('') : '') +
    (v.mov ? tile('mov', 'Movement เดิม · ชิ้นงานทั้งหมด', fmtInt(v.mov.qty), 'ชิ้น', 'ข้อมูล ณ ' + at(v.mov)) : '') +
    tile('ofc', 'จำนวนที่ทำการที่มีงานคงค้าง', fmtInt(v.rows.filter(r => r.total > 0).length), 'แห่ง', 'จาก COD และ Return');
  const sum = key => rows.reduce((s, r) => s + (r[key] || 0), 0);
  const cell = (key, r) => key === 'code' ? '<td class="strong">' + esc(r.code) + '</td>' : key === 'name' ? '<td>' + esc(r.name || officeName(r.code)) + ownerTag(r.code) + '</td>'
    : key === 'codAmount' ? '<td class="num money">' + (r.codAmount == null ? '—' : fmtMoney(r.codAmount)) + '</td>'
    : key === 'retCrit' ? '<td class="num">' + (r.retCrit ? '<span class="chg up">' + fmtInt(r.retCrit) + '</span>' : '<span class="t-none">0</span>') + '</td>'
    : key === 'total' ? '<td class="num qty">' + fmtInt(r.total) + '</td>'
    : '<td class="num">' + (r[key] ? fmtInt(r[key]) : '<span class="t-none">0</span>') + '</td>';
  const foot = key => key === 'code' ? '<td colspan="2">รวม ' + fmtInt(rows.length) + ' ที่ทำการ' + ($('officeSearch').value.trim() ? ' (ตามที่ค้นหา)' : '') + '</td>' : key === 'name' ? ''
    : key === 'codAmount' ? '<td class="num money">' + fmtMoney(Math.round(sum('codAmount') * 100) / 100) + '</td>' : '<td class="num">' + fmtInt(sum(key)) + '</td>';
  $('officeTable').classList.add('ovtable');
  const page = officePage(rows), first = everyOffice() ? 0 : (state.officePage - 1) * OFFICE_PAGE;
  $('officeTable').innerHTML = '<thead><tr><th class="num">อันดับ</th>' + cols.map(c => '<th class="' + c[2] + ' sortable' + (oview.sort === c[0] ? ' on' : '') + '" data-osort="' + c[0] + '">' + c[1] + ' <span>' + (oview.sort === c[0] ? (oview.dir < 0 ? '▼' : '▲') : '↕') + '</span></th>').join('') + '</tr></thead>' +
    '<tbody>' + (page.map((r, i) => '<tr><td class="num"><span class="rank r' + (first + i + 1) + '">' + fmtInt(first + i + 1) + '</span></td>' + cols.map(c => cell(c[0], r)).join('') + '</tr>').join('') ||
      '<tr><td class="emptycell" colspan="' + (cols.length + 1) + '">' + (v.rows.length ? 'ไม่พบที่ทำการที่ค้นหา' : 'ไม่มีข้อมูลที่ทำการ') + '</td></tr>') + '</tbody>' +
    (rows.length ? '<tfoot><tr><td></td>' + cols.map(c => foot(c[0])).join('') + '</tr></tfoot>' : '');
}

/* ---------- executive summary ---------- */
function renderExec() {
  const show = state.category === 'all';
  $('execCard').classList.toggle('hidden', !show);
  if (!show) return;
  const at = state.viewAt;
  const uploads = dayUploads(), cod = groupSnapshot(uploads, 'cod', at), ret = groupSnapshot(uploads, 'return', at);
  const v = officeOverview(uploads, at);
  const trendOf = cat => {
    const pts = buildPoints(scopeUploads(uploads, { category: cat, group: '' }), state.date).filter(p => !at || p.dataAt <= at);
    const s = daySummary(pts), c = s.cmp;
    if (!c || !c.comparable) return warn('<span class="t-none">ยังเทียบไม่ได้' + (c && c.reason ? ' (' + esc(c.reason) + ')' : pts.length < 2 ? ' (มีข้อมูลช่วงเดียว)' : '') + '</span>');
    const cls = trendCls(c.diff);
    return chip(cls, (c.diff < 0 ? 'ลดลง ' : c.diff > 0 ? 'เพิ่มขึ้น ' : 'คงที่ ') + fmtInt(Math.abs(c.diff)) + ' ชิ้น' + (c.pctDecrease == null ? '' : ' (' + fmtPct(Math.abs(c.pctDecrease)) + ')')) + ' ตั้งแต่ ' + s.first.label + ' น.';
  };
  const g = (s, k) => (s ? s.groups.find(x => x.group === k) : null);
  const cod5 = g(cod, '5'), r15 = g(ret, '15');
  const crit = v.ret ? v.ret.crit : 0;
  const latest = [cod, ret].filter(Boolean).map(x => x.dataAt).sort().pop();
  $('execTitle').textContent = 'สถานะงานคงค้าง ' + (state.area ? AREA + ' ' : '') + thaiDate(state.date) + (latest ? ' · ข้อมูลล่าสุด ' + timeLabel(latest, state.date) + ' น.' : '');
  let st = ['none', 'ยังไม่มีข้อมูล'];
  if (cod || ret) {
    const urgent = (cod5 && cod5.qty > 0) || (r15 && r15.qty > 0);
    const watch = crit > 0 || (cod && !cod.complete) || (ret && !ret.complete);
    st = urgent ? ['up', 'ต้องเร่งดำเนินการ', 'alert'] : watch ? ['warn', 'เฝ้าระวัง', 'eye'] : ['down', 'อยู่ในเกณฑ์ดี', 'check'];
  }
  $('execStatus').className = 'execstatus ' + st[0];
  $('execStatus').innerHTML = (st[2] ? ic(st[2]) : '') + esc(st[1]);
  const topCod = v.rows.filter(r => r.codAmount).sort((a, b) => b.codAmount - a.codAmount)[0];
  const topCrit = v.rows.filter(r => r.retCrit).sort((a, b) => b.retCrit - a.retCrit)[0];
  const item = (cls, icon, label, big, lines) => '<div class="execitem ' + cls + '"><div class="eicon">' + icon + '</div><div class="ebody"><div class="elabel">' + label + '</div><div class="ebig">' + big + '</div>' + lines.filter(Boolean).map(l => '<div class="eline">' + l + '</div>').join('') + '</div></div>';
  const miss = s => (notice.on && s && s.invalid.length ? '<span class="t-up">จำนวนไม่ถูกต้อง: ' + esc(s.invalid.map(groupLabel).join(', ')) + '</span>' : ''); // a day range without a file is normal and not a warning
  $('execGrid').innerHTML = [
    item('cod', ic('cash'), 'COD ค้างส่งเงิน', cod && cod.totalQty != null ? fmtInt(cod.totalQty) + ' <small>ชิ้น</small>' : '<span class="t-none">ไม่มีข้อมูล</span>',
      cod ? [cod.totalAmount == null ? '' : '<span class="ecap">เงินค้างส่ง</span><b class="money">' + fmtMoney(cod.totalAmount) + '</b> <small>บาท</small>', trendOf('cod'), cod5 && !cod5.missing ? 'ค้างส่ง 5 วัน: ' + (cod5.qty > 0 ? '<b class="t-up">' + fmtInt(cod5.qty) + ' ชิ้น</b>' : '<b class="t-down">0 ชิ้น ✓</b>') : '', miss(cod)] : []),
    item('ret', ic('ret'), 'Return Reminder <span class="lpart">ชิ้นงานที่ยังนำจ่ายไม่สำเร็จ</span>', ret && ret.totalQty != null ? fmtInt(ret.totalQty) + ' <small>ชิ้น</small>' : '<span class="t-none">ไม่มีข้อมูล</span>',
      ret ? ['<span class="ecap">วิกฤต 8-15 วัน</span>' + (crit > 0 ? '<b class="money">' + fmtInt(crit) + '</b> <small>ชิ้น</small>' + (ret.totalQty ? ' (' + fmtPct((crit / ret.totalQty) * 100) + ')' : '') : '<b class="t-down">0 ชิ้น ✓</b>'), trendOf('return'), miss(ret)] : []),
    item('focus', ic('flag'), 'ที่ทำการที่ควรเร่งติดตาม', topCod || topCrit ? '' : '<span class="t-none">—</span>', [
      topCod ? '<span class="ecap">COD เงินค้างสูงสุด</span><b class="ename">' + esc(topCod.name || topCod.code) + '</b><b class="money">' + fmtMoney(topCod.codAmount) + '</b> <small>บาท · ' + fmtInt(topCod.codQty) + ' ชิ้น</small>' : '',
      topCrit ? '<span class="ecap">Return วิกฤตสูงสุด</span><b class="ename">' + esc(topCrit.name || topCrit.code) + '</b><b class="money">' + fmtInt(topCrit.retCrit) + '</b> <small>ชิ้น</small>' : '',
      '']),
    item('data', ic('clock'), 'ความเป็นปัจจุบันของข้อมูล', latest ? timeLabel(latest, state.date) + ' <small>น.</small>' : '—', [
      v.rows.length ? '<span class="ecap">ที่ทำการที่มีงานคงค้าง</span><b class="enum">' + fmtInt(v.rows.filter(r => r.total > 0).length) + '</b> <small>แห่ง</small>' : '',
      fmtInt(state.uploads.length) + ' ชุดข้อมูลในวันนี้' + (state.viewAt ? ' · กำลังดู ณ ' + timeLabel(state.viewAt, state.date) + ' น.' : ''),
      cod && ret && cod.dataAt !== ret.dataAt ? '<span class="t-none">COD ' + timeLabel(cod.dataAt, state.date) + ' น. · Return ' + timeLabel(ret.dataAt, state.date) + ' น.</span>' : ''])
  ].join('');
}

function renderSets() {
  $('setsPanel').classList.toggle('hidden', !state.admin || !!state.area);
  if (!state.admin || state.area) { $('setTable').innerHTML = $('setPager').innerHTML = ''; return; }
  const list = state.uploads.filter(u => state.category === 'all' || u.category === state.category)
    .sort((a, b) => (a.dataAt < b.dataAt ? -1 : a.dataAt > b.dataAt ? 1 : comboOf(a).localeCompare(comboOf(b))));
  const q = $('setSearch').value.trim().toLowerCase();
  const matched = list.filter(u => !q || `${u.dataAt} ${CATEGORIES[u.category].label} ${groupLabel(u.group)} ${u.fileName}`.toLowerCase().includes(q));
  const pages = Math.max(1, Math.ceil(matched.length / SET_PAGE));
  state.setPage = Math.min(Math.max(1, state.setPage), pages);
  const from = (state.setPage - 1) * SET_PAGE;
  const rows = matched.slice(from, from + SET_PAGE);
  $('setPager').innerHTML = pagerHtml(state.setPage, pages, from, rows.length, matched.length, 'ชุดข้อมูล');
  const pairs = duplicatePairs(state.uploads), twinOf = new Map(), nameOf = u => `${comboLabel(comboOf(u))} ${timeLabel(u.dataAt, state.date)} น.`;
  for (const [a, b] of pairs) { twinOf.set(a.id, [...(twinOf.get(a.id) || []), b]); twinOf.set(b.id, [...(twinOf.get(b.id) || []), a]); }
  const gap = basisGap(state.uploads);
  $('setAlert').classList.toggle('hidden', !pairs.length && !gap);
  $('setAlert').innerHTML = (gap ? `${ic('alert')}<div><b>ยอด Return จากไฟล์กับจากส่วนเสริมน่าจะใช้สาเหตุไม่ตรงกัน</b><span>ไฟล์ที่อัปโหลดเอง ${esc(timeLabel(gap.fileAt, state.date))} น. ${fmtInt(gap.file)} ชิ้น · ส่วนเสริม ${esc(timeLabel(gap.autoAt, state.date))} น. ${fmtInt(gap.auto)} ชิ้น</span><span>เลือกสาเหตุของ Return ในส่วนเสริมให้ตรงกับที่ใช้ตอนดาวน์โหลดไฟล์ มิฉะนั้นแนวโน้มของวันนี้เทียบกันไม่ได้</span></div>` : '') + (pairs.length ? `${ic('alert')}<div><b>พบชุดข้อมูลที่เหมือนกันทุกที่ทำการ ${pairs.length} คู่</b>${pairs.map(([a, b]) => `<span>${esc(nameOf(a))} กับ ${esc(nameOf(b))} (${fmtInt(a.totalQty)} ชิ้น)</span>`).join('')}<span>ตรวจว่าชุดใดผิด แล้วลบชุดนั้นหรืออัปโหลดไฟล์ที่ถูกต้อง</span></div>` : '');
  $('setTable').innerHTML = `<thead><tr><th>เวลาของชุดข้อมูล</th><th>ประเภทงาน</th><th>ช่วงวันคงค้าง / ลูกค้า</th><th>วันที่รายงาน</th><th class="num">จำนวนชิ้นรวม</th><th class="num">เงินค้างส่ง (บาท)</th><th class="num">แถว / ที่ทำการ</th><th>ไฟล์</th><th>บันทึกเข้าระบบ</th><th>หมายเหตุ</th>${state.admin ? '<th></th>' : ''}</tr></thead>
  <tbody>${rows.map(u => {
    const up = bkkTime(u.uploadedAt);
    const warn = [u.issueSummary, ...(u.warnings || []).map(w => w.reason)].filter(Boolean);
    return `<tr><td class="strong">${esc(timeLabel(u.dataAt, state.date))} น.</td><td>${esc(CATEGORIES[u.category].label)}</td><td>${esc(groupLabel(u.group))}</td><td>${esc(thaiDate(u.reportDate, true))}</td>
      <td class="num qty">${u.totalQty == null ? '<span class="t-up">ไม่ถูกต้อง</span>' : fmtInt(u.totalQty)}</td><td class="num">${u.category === 'cod' ? fmtMoney(u.totalAmount) : '—'}</td>
      <td class="num">${fmtInt(u.rowCount)} / ${fmtInt(u.officeCount)}</td><td>${esc(u.fileName || '—')}${u.countMode === 'rowcount' ? ' <span class="pill warn">นับแถว</span>' : ''}</td>
      <td>${up === '—' ? esc(u.uploadedAt || '—') : `${esc(thaiDate(up.date, true))} ${up.time} น.`}</td>
      <td class="wrap">${twinOf.has(u.id) ? `<span class="pill up">ซ้ำกับ ${esc(twinOf.get(u.id).map(nameOf).join(', '))}</span> ` : ''}${warn.length ? `<span class="warnline">${esc([...new Set(warn)].join(' · '))}</span>` : twinOf.has(u.id) ? '' : '<span class="t-none">—</span>'}</td>
      ${state.admin ? `<td>${u.source === 'upload' ? `<button class="btn small danger" data-del="${u.id}">ลบ</button>` : '<span class="t-none">ข้อมูลเดิม</span>'}</td>` : ''}</tr>`;
  }).join('') || `<tr><td class="emptycell" colspan="11">${list.length ? 'ไม่พบชุดข้อมูลที่ค้นหา' : 'ยังไม่มีชุดข้อมูลในวันที่เลือก'}</td></tr>`}</tbody>`;
  $('setTable').querySelectorAll('[data-del]').forEach(b => b.onclick = () => removeUpload(Number(b.dataset.del)));
}

async function removeUpload(id) {
  const u = state.uploads.find(x => x.id === id);
  if (!u) return;
  if (!confirm(`ลบชุดข้อมูล ${comboLabel(comboOf(u))} เวลา ${timeLabel(u.dataAt, state.date)} น. (${fmtInt(u.totalQty)} ชิ้น)?\nการลบไม่สามารถย้อนกลับได้`)) return;
  try { await api('delete', { method: 'POST', body: JSON.stringify({ id }) }); toast('ลบชุดข้อมูลแล้ว'); load(); refreshStorage(); }
  catch (e) { toast('ลบไม่สำเร็จ: ' + e.message); }
}

/* ---------- admin: rounds of the Chrome extension ---------- */
const ROUND = { good: ['สำเร็จ', 'down'], part: ['สำเร็จบางส่วน', 'warn'], bad: ['ไม่สำเร็จ', 'up'], idle: ['สำรอง', 'none'] }; // idle: the main computer was on duty
const ITEM = { sent: 'ส่งขึ้นเว็บแล้ว', same: 'ไม่มีข้อมูลใหม่', error: 'อ่านไม่สำเร็จ (ข้าม)', refused: 'ส่งไม่สำเร็จ (ข้าม)', waiting: 'รอส่ง', held: 'รออ่านซ้ำ', later: 'รออ่านใหม่', unread: 'ยังไม่ได้อ่าน', skipped: 'ไม่ได้ดึง' };
const OVERDUE = 45; // minutes after the planned time; a round may wait 20 minutes for a sign-in
const ROUND_PAGE = 10, STANDS_BY = '0.8.0', SENDS = '0.9.0'; // the first versions of the extension that know the main computer, and that can send without a sign-in
let roundsHtml = '', autoRounds = [], autoMain = '', autoKeys = [], roundPage = 1; // autoKeys: computers allowed to send without a sign-in
const plainName = v => String(v ?? '').trim().toLowerCase(), isMain = r => !!autoMain && plainName(r.machine) === plainName(autoMain);
const before = (a, b) => { const [x, y] = [a, b].map(v => String(v || '0').split('.').map(Number)); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false; };
async function refreshRounds() {
  if (!state.admin) return;
  let html;
  try { ({ rounds: autoRounds, main: autoMain, keys: autoKeys = [] } = await api('rounds')); html = roundsView(autoRounds); } catch (e) { html = `<p class="autonone">อ่านสถานะไม่สำเร็จ: ${esc(e.message)}</p>`; }
  drawRounds(html);
}
function drawRounds(html) {
  if (html !== roundsHtml) $('autoBody').innerHTML = roundsHtml = html; // unchanged: an opened row stays open
}
function roundsView(rounds) {
  const keyOf = id => autoKeys.find(k => k.machineId === id), day = iso => { const b = bangkokNow(new Date(iso)); return esc(thaiDate(b.date, true)); };
  const takeBack = (id, name) => `<button class="btn small" type="button" data-revoke="${esc(id)}" data-name="${name}">ยกเลิกสิทธิ์</button>`;
  const silent = autoKeys.filter(k => !rounds.some(r => r.machineId === k.machineId)).map(k => { const name = esc(k.machine || 'เครื่อง ' + k.machineId.slice(0, 4)); return `<p class="autokey"><span><b>${name}</b> ส่งเองได้ตั้งแต่ ${day(k.createdAt)} ยังไม่มีรอบที่รายงานเข้ามา</span>${takeBack(k.machineId, name)}</p>`; }).join('');
  if (!rounds.length) return silent + '<p class="autonone">ยังไม่มีเครื่องใดรายงานผล ต้องใช้ส่วนเสริมรุ่น 0.5.0 ขึ้นไป และติ๊ก "ส่งขึ้นเว็บจริงอัตโนมัติเมื่อดึงเสร็จ"</p>';
  const when = at => `${esc(thaiDate(at.slice(0, 10), true))} ${esc(at.slice(11))} น.`, nameOf = r => esc(r.machine || 'เครื่อง ' + r.machineId.slice(0, 4));
  const newest = new Map(), told = new Map(); // per computer: the newest round, and what it said last about its next one
  for (const r of rounds) {
    if (!newest.has(r.machineId)) newest.set(r.machineId, r);
    if (!told.has(r.machineId) || told.get(r.machineId).reportedAt < r.reportedAt) told.set(r.machineId, r);
  }
  const n = bangkokNow(), minutes = at => Date.parse(at + ':00Z') / 60e3, now = minutes(`${n.date}T${n.time}`);
  let care = 0; // computers that need a look
  const onDuty = t => t?.nextAt && now - minutes(t.nextAt) <= OVERDUE, mains = [...told.values()].filter(isMain).sort((a, b) => (a.reportedAt < b.reportedAt ? 1 : -1)), main = mains[0];
  const cards = [...newest.values()].sort((a, b) => isMain(told.get(b.machineId)) - isMain(told.get(a.machineId))).map(r => {
    const t = told.get(r.machineId), late = t.nextAt && now - minutes(t.nextAt) > OVERDUE, spare = !isMain(t) && onDuty(main), [word, tone] = late ? ['ขาดรายงาน', spare ? 'none' : 'up'] : ROUND[r.level];
    const bad = r.items.filter(i => !['sent', 'same'].includes(i.state)), all = r.items.length, done = all - bad.length;
    if (!['down', 'none'].includes(tone) || (isMain(t) && !t.nextAt)) care++;
    return `<div class="autocard ${tone}"><div class="autotop"><b>${nameOf(t)}</b>${isMain(t) ? '<span class="pill info">เครื่องหลัก</span>' : ''}<span class="pill ${tone}">${word}</span></div>
      ${late ? `<p class="t-up">ยังไม่มีรายงานของรอบ ${when(t.nextAt)} เครื่องหรือ Chrome อาจปิดอยู่${keyOf(r.machineId) ? '' : ' หรือยังไม่ได้เข้าสู่ระบบเว็บนี้ในเครื่องนั้น'}</p>` : ''}
      ${all ? `<div class="autobar" role="img" aria-label="ขึ้นเว็บแล้ว ${done} จาก ${all} รายการ"><i style="width:${Math.round(done / all * 100)}%"></i></div>` : ''}
      <dl><div><dt>รอบล่าสุด</dt><dd>${when(r.roundAt)}</dd></div><div><dt>ขึ้นเว็บแล้ว</dt><dd>${all ? `${done}/${all} รายการ` : '—'}</dd></div><div><dt>รอบถัดไป</dt><dd>${t.nextAt ? when(t.nextAt) : 'ไม่ได้ตั้งเวลา'}</dd></div></dl>
      <p>${esc(r.text)}</p>${r.ended && r.ended !== r.text ? `<p>${esc(r.ended)}</p>` : ''}
      ${bad.length ? `<ul>${bad.map(i => `<li><b>${esc(i.name)}</b> ${ITEM[i.state]}${i.why ? ': ' + esc(i.why) : ''}</li>`).join('')}</ul>` : ''}
      <p class="autokey">${keyOf(r.machineId) ? `<span>${ic('check')}ส่งเองได้ตั้งแต่ ${day(keyOf(r.machineId).createdAt)}</span>${takeBack(r.machineId, nameOf(t))}` : `<span class="sub">ต้องเข้าสู่ระบบเว็บในเครื่องนั้นทุก 12 ชั่วโมง ${before(t.version, SENDS) ? `อัปเดตส่วนเสริมเป็น ${SENDS} แล้ว` : 'ในส่วนเสริม '}กด "อนุญาตเครื่องนี้" เพื่อให้ส่งเอง</span>`}</p>
      <div class="autofoot"><p class="sub">${r.site ? 'ผ่าน ' + esc(r.site) + ' · ' : ''}ส่วนเสริมรุ่น ${esc(t.version || '—')}</p>${isMain(t) ? '' : t.machine ? `<button class="btn small" type="button" data-main="${esc(t.machine)}">ตั้งเป็นเครื่องหลัก</button>` : '<span class="sub">ตั้งชื่อเครื่องในส่วนเสริมก่อน จึงตั้งเป็นเครื่องหลักได้</span>'}</div></div>`;
  });
  const old = onDuty(main) ? [...told.values()].filter(t => !isMain(t) && onDuty(t) && before(t.version, STANDS_BY)) : [], twins = mains.filter(onDuty), instead = onDuty(main) ? [] : [...told.values()].filter(onDuty);
  const box = (good, title, text) => `<div class="autoduty${good ? '' : ' warn'}">${ic(good ? 'check' : 'alert')}<div><b>${title}</b><span>${text}</span></div></div>`, name = esc(autoMain);
  const duty = !main ? box(false, `เครื่องหลัก: ${name} ยังไม่มีรายงานเข้ามา`, `ในเครื่องนั้น เปิดส่วนเสริม แท็บ "ตั้งค่า" ใส่ "ชื่อเครื่องนี้" เป็น ${name} เปิดดึงตามเวลาและส่งขึ้นเว็บ แล้วบันทึก ระหว่างนี้เครื่องอื่นที่ตั้งเวลาไว้ยังดึงข้อมูลตามปกติ`)
    : !main.nextAt ? box(false, `เครื่องหลัก: ${name} ยังไม่ได้ตั้งเวลา`, 'เปิด "ดึงข้อมูลตามเวลา" และ "ส่งขึ้นเว็บจริงอัตโนมัติ" ในส่วนเสริมของเครื่องนั้น ระหว่างนี้เครื่องสำรองที่ตั้งเวลาไว้จะดึงแทน')
    : !onDuty(main) ? box(false, `เครื่องหลัก: ${name} ขาดรายงานตั้งแต่รอบ ${when(main.nextAt)}`, 'เครื่องสำรองที่ตั้งเวลาไว้จะดึงแทนในรอบถัดไปของเครื่องนั้น จนกว่าเครื่องหลักจะกลับมา')
    : box(true, `เครื่องหลัก: ${name} ทำหน้าที่อยู่`, `รอบถัดไป ${when(main.nextAt)} · เครื่องอื่นเป็นเครื่องสำรอง`);
  const clash = (instead.length > 1 ? box(false, `มี ${instead.length} เครื่องเปิดดึงข้อมูลตามเวลาพร้อมกัน`, `${instead.map(nameOf).join(', ')} จะดึงพร้อมกันจนกว่าเครื่องหลักจะทำหน้าที่ ระหว่างนี้ควรเปิดไว้เครื่องเดียว`) : '')
    + (twins.length > 1 ? box(false, `มี ${twins.length} เครื่องใช้ชื่อ ${name}`, 'ทุกเครื่องที่ใช้ชื่อนี้จะดึงข้อมูลตามเวลาพร้อมกัน กรุณาตั้งชื่อให้ต่างกัน') : '')
    + (old.length ? box(false, `${old.map(nameOf).join(', ')} ยังดึงข้อมูลตามเวลาด้วย`, `ส่วนเสริมรุ่นก่อน ${STANDS_BY} ยังไม่รู้จักเครื่องหลัก กรุณาอัปเดตส่วนเสริม หรือปิด "ดึงข้อมูลตามเวลา" ในเครื่องนั้น`) : '');
  const pages = Math.ceil(rounds.length / ROUND_PAGE);
  roundPage = Math.min(Math.max(1, roundPage), pages);
  const from = (roundPage - 1) * ROUND_PAGE, page = rounds.slice(from, from + ROUND_PAGE);
  return `${duty}${clash}${silent}<p class="autosum ${care ? 'warn' : 'down'}">${care ? `ต้องตรวจ ${care} จาก ${cards.length} เครื่อง` : `ทำงานปกติทั้ง ${cards.length} เครื่อง`}</p>
    <div class="autogrid">${cards.join('')}</div>
    <h3 class="autohead">ประวัติการทำงาน</h3>
    <div class="scroll"><table class="table"><thead><tr><th>รอบ</th><th>เครื่อง</th><th>เริ่มโดย</th><th>ผล</th><th>รายละเอียด</th></tr></thead><tbody>${page.map(r => `<tr><td class="strong">${when(r.roundAt)}</td><td>${nameOf(r)}</td><td>${{ timer: 'ตามเวลา', later: 'อ่านซ้ำ' }[r.by] || 'กดเอง'}</td><td><span class="pill ${ROUND[r.level][1]}">${ROUND[r.level][0]}</span></td>
      <td class="wrap">${r.items.length ? `<details><summary>${esc(r.text)}</summary><ul>${r.items.map(i => `<li>${esc(i.name)}: ${ITEM[i.state]}${i.qty == null ? '' : ` ${fmtInt(i.qty)} ชิ้น`}${i.why ? ` (${esc(i.why)})` : ''}</li>`).join('')}</ul></details>` : esc(r.ended || r.text)}</td></tr>`).join('')}</tbody></table></div><div class="pager">${pagerHtml(roundPage, pages, from, page.length, rounds.length, 'รอบ')}</div>`;
}

/* ---------- admin: delete by report-date range ---------- */
const purge = { found: null, first: '' };
const fmtSize = b => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)).toLocaleString('en-US') + ' KB');
const rangeText = (x, y) => (x === y ? thaiDate(x, true) : thaiDate(x, true) + ' – ' + thaiDate(y, true));
async function refreshStorage() {
  try {
    const s = await api('storage');
    purge.first = s.firstDate || '';
    $('storageInfo').textContent = s.sets
      ? `เก็บอยู่ ${fmtInt(s.sets)} ชุด ใน ${fmtInt(s.days)} วัน (${rangeText(s.firstDate, s.lastDate)}) · ${s.databaseBytes ? 'ฐานข้อมูลใช้พื้นที่ ' + fmtSize(s.databaseBytes) : 'ประมาณ ' + fmtSize(s.bytes)}`
      : 'ยังไม่มีชุดข้อมูลในระบบ';
  } catch (e) { $('storageInfo').textContent = 'อ่านข้อมูลพื้นที่จัดเก็บไม่สำเร็จ: ' + e.message; }
}
function initPurge() {
  const values = () => ({ from: $('purgeFrom').value, to: $('purgeTo').value, category: $('purgeCat').value });
  const reset = () => { purge.found = null; $('purgeResult').classList.add('hidden'); };
  const show = (text, canDelete) => { $('purgeText').textContent = text; $('purgeRun').classList.toggle('hidden', !canDelete); $('purgeResult').classList.remove('hidden'); };
  const check = async () => {
    reset();
    try {
      const v = values(), f = await api('purge', { method: 'POST', body: JSON.stringify(v) });
      if (!f.sets) return show('ไม่พบชุดข้อมูลในช่วงวันที่ที่เลือก', false);
      purge.found = { ...v, sets: f.sets, text: `${fmtInt(f.sets)} ชุด ใน ${fmtInt(f.days)} วัน (${rangeText(f.firstDate, f.lastDate)}) · ${$('purgeCat').selectedOptions[0].textContent}` };
      $('purgeRun').querySelector('span').textContent = `ลบ ${fmtInt(f.sets)} ชุด`;
      show(`พบ ${purge.found.text} · ประมาณ ${fmtSize(f.bytes)}`, true);
    } catch (e) { show(e.message, false); }
  };
  ['purgeFrom', 'purgeTo', 'purgeCat'].forEach(id => $(id).addEventListener('change', reset)); // never delete a range that was not checked
  $('purgeCheck').onclick = check;
  $('purgeQuick').onclick = e => {
    const b = e.target.closest('[data-keep]');
    if (!b) return;
    const to = addDays(bangkokNow().date, -Number(b.dataset.keep) - 1);
    $('purgeTo').value = to;
    $('purgeFrom').value = purge.first && purge.first < to ? purge.first : to;
    check();
  };
  $('purgeRun').onclick = async () => {
    const f = purge.found;
    if (!f || !confirm(`ลบข้อมูลถาวร ${f.text}?\n\nการลบไม่สามารถย้อนกลับได้`)) return;
    $('purgeRun').disabled = true;
    try {
      const r = await api('purge', { method: 'POST', body: JSON.stringify({ from: f.from, to: f.to, category: f.category, confirm: f.sets }) });
      reset(); toast(`ลบแล้ว ${fmtInt(r.deleted)} ชุดข้อมูล`); load(); refreshStorage();
    } catch (e) { reset(); show('ลบไม่สำเร็จ: ' + e.message, false); }
    finally { $('purgeRun').disabled = false; }
  };
}

/* ---------- admin & upload ---------- */
async function checkSession() {
  const before = state.admin;
  try { state.admin = !!(await api('session')).admin; } catch { state.admin = false; }
  notice.on = state.admin;
  $('adminBtn').textContent = state.admin ? 'ออกจากระบบ' : 'เข้าสู่ระบบผู้ดูแล';
  if (!state.admin) { photoPage.clear(); if (before) capture.close(); if (inSettings()) setCategory('cm:all'); if (inPhotos()) setCategory('all'); }
  renderFrame();
  if (!state.admin) { $('autoBody').innerHTML = roundsHtml = autoMain = ''; autoRounds = []; autoKeys = []; roundPage = 1; }
  $('footNote').classList.toggle('hidden', !state.admin);
  if (state.admin !== before && state.trendRows) render(); // before the first load there is nothing to draw again
  if (state.admin) { refreshTimeChips(); refreshQueue(); refreshStorage(); refreshRounds(); }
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
      await checkSession(); toast('เข้าสู่ระบบแล้ว'); if (!state.area && !inPhotos()) $('uploadPanel').scrollIntoView({ behavior: 'smooth' });
    } catch (err) { $('loginError').textContent = err.message; }
  };
}

/* ---------- batch upload (several files share one data time) ---------- */
const up = { items: [], seq: 0, dayCache: new Map(), dates: null, saving: false };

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
async function dayFor(date) {
  if (date === state.date) return state.uploads;
  if (!up.dayCache.has(date)) up.dayCache.set(date, api('day?date=' + date).then(d => d.uploads || []).catch(() => []));
  return up.dayCache.get(date);
}
/** Sets of this report date and the two days with data before it, to compare a new file with. */
async function recentSets(date) {
  if (!isDate(date)) return [];
  up.dates ||= api('dates').then(d => (d.dates || []).map(x => x.date)).catch(() => []);
  const before = (await up.dates).filter(d => d < date).sort().slice(-2);
  return (await Promise.all([...before, date].map(dayFor))).flat();
}
async function refreshTimeChips() {
  const date = $('upDate').value;
  const list = isDate(date) ? await dayFor(date) : [];
  const times = [...new Set(list.filter(u => u.source === 'upload').map(u => u.dataAt))].sort().slice(-8);
  $('upTimeChips').replaceChildren(...(times.length ? times.map(t => {
    const b = document.createElement('button');
    b.className = 'chip'; b.type = 'button'; b.textContent = timeLabel(t, date);
    b.onclick = () => { $('upTime').value = t.slice(11, 16); $('upNextDay').checked = t.slice(0, 10) !== date; refreshQueue(); };
    return b;
  }) : [Object.assign(document.createElement('span'), { className: 'sub', textContent: 'ยังไม่มีรอบในวันนี้' })]));
}

// Guess the work type from the file name, then from the columns.
function guessCategory(name, cols) {
  const n = name.toLowerCase();
  if (/shopee|tiktok|happy|89759|19122[67]/.test(n)) return 'movement';
  if (/cod/.test(n)) return 'cod';
  if (/return|ตีกลับ|คืน/.test(n)) return 'return';
  if (/movement|move|e-?parcel/.test(n)) return 'movement';
  if (cols.amount >= 0) return 'cod';
  if (cols.qty >= 0) return 'return';
  return 'movement';
}
// Aging group from the file name, e.g. "return_8-14วัน.xlsx", "COD 2-4 days.xlsx". Empty when unsure.
function guessGroup(name, cat) {
  const n = name.toLowerCase().replace(/[–—_]/g, '-');
  if (cat === 'movement') {
    const code = CATEGORIES.movement.groups.find(g => n.includes(g)) || '';
    return code && /คืน|return/.test(n) ? 'R' + code : code;
  }
  const groups = [...CATEGORIES[cat].groups].sort((a, b) => b.length - a.length);
  for (const g of groups) {
    const re = new RegExp(`(^|[^\\d])${g.replace('-', '\\s*-\\s*')}\\s*(วัน|d\\b|day)`);
    if (re.test(n)) return g;
  }
  return '';
}

/** slot: stored group (customer code, 'R' + code for parcels to send back) when the file was dropped on a Shopee / TikTok slot. */
async function addFiles(files, slot = '') {
  if (!window.XLSX) { toast('ยังโหลดตัวอ่าน Excel ไม่เสร็จ กรุณาลองอีกครั้ง'); return; }
  for (const file of files) {
    const saved = file.lastModified ? bangkokNow(new Date(file.lastModified)) : null;
    const item = { id: ++up.seq, fileName: file.name, size: file.size, status: 'ready', message: '', confirm: false, reviewed: '', found: [], modifiedAt: saved ? `${saved.date}T${saved.time}` : '' };
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('ไฟล์ใหญ่เกิน 10 MB');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false, raw: /\.csv$/i.test(file.name) });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      item.sheet = wb.SheetNames[0];
      item.raw = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null, blankrows: false });
      item.txt = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: null, blankrows: false });
      item.headerRow = findHeaderRow(item.raw);
      item.headers = item.headerRow >= 0 ? (item.raw[item.headerRow] || []).map(h => String(h ?? '').trim()) : [];
      const c = detectColumns(item.headers);
      item.cols = { seq: -1, code: c.code, name: c.name, qty: c.qty, amount: c.amount };
      item.cat = guessCategory(file.name, c);
      item.group = guessGroup(file.name, item.cat);
      if (slot) {
        item.cat = 'movement'; item.group = slot;
        up.items = up.items.filter(x => x.status === 'saved' || x.cat !== 'movement' || x.group !== slot); // a slot holds one file
      }
      if (item.headerRow < 0) { item.status = 'error'; item.message = 'ไม่พบแถวหัวคอลัมน์ในชีตแรก'; }
    } catch (e) {
      item.status = 'error'; item.message = 'อ่านไฟล์ไม่สำเร็จ: ' + e.message;
    }
    up.items.push(item);
  }
  await refreshQueue();
}

function computeItem(item) {
  const ex = extractRecords(item.raw, item.txt, item.cols, item.headerRow);
  const mode = 'quantity';
  const sum = item.cols.qty < 0
    ? { valid: false, totalQty: null, totalAmount: null, rowCount: ex.records.length, offices: [], issues: [{ reason: 'ไม่พบคอลัมน์ จำนวน(ชิ้น) — ต้องรวมจากคอลัมน์นี้ ห้ามใช้จำนวนแถว' }], warnings: [], duplicates: [] }
    : summarize(ex.records, { category: item.cat, mode, hasAmount: item.cols.amount >= 0 });
  if (item.cols.code < 0) sum.warnings.unshift({ reason: 'ไม่ได้เลือกคอลัมน์รหัสที่ทำการ' });
  ex.skipped.forEach(s => sum.warnings.push({ line: s.line, reason: s.reason }));
  const total = ex.skipped.map(s => (s.qty == null || s.qty === '' ? NaN : Number(String(s.qty).replace(/,/g, '')))).filter(Number.isFinite);
  item.statedTotal = total.length === 1 ? total[0] : null;
  const seq = detectColumns(item.headers).seq;
  item.seqs = seq < 0 ? [] : ex.records.map(r => Number(item.raw[r.line - 1]?.[seq] ?? NaN));
  item.mode = mode; item.records = ex.records; item.sum = sum;
}
/** The queued file as checks.mjs reads it. */
const asSet = (it, date, dataAt) => ({
  category: it.cat, group: it.group, namedGroup: guessGroup(it.fileName, it.cat), reportDate: date, dataAt, fileName: it.fileName, modifiedAt: it.modifiedAt,
  hasAmount: it.cols.amount >= 0, rows: it.sum.rowCount, seq: it.seqs, statedTotal: it.statedTotal, offices: it.sum.offices,
  totalQty: it.sum.totalQty, totalAmount: it.sum.totalAmount, repeatedCodes: it.sum.duplicates.length
});

// Re-evaluate every queued file: totals, matching saved set, duplicates inside the batch, readiness.
async function refreshQueue() {
  const date = $('upDate').value, dataAt = upDataAt();
  const existing = isDate(date) && dataAt ? await dayFor(date) : [];
  const keys = new Map();
  for (const it of up.items) {
    if (it.status === 'saved' || !it.raw) continue;
    if (it.headerRow >= 0) computeItem(it);
    const k = `${it.cat}|${it.group}`;
    keys.set(k, (keys.get(k) || 0) + 1);
  }
  const savedDay = isDate(date) ? await dayFor(date) : [], recent = await recentSets(date);
  const n = bangkokNow(), now = `${n.date}T${n.time}`;
  for (const it of up.items) {
    if (it.status === 'saved' || !it.raw || it.headerRow < 0) continue;
    const others = up.items.filter(x => x !== it && x.status !== 'saved' && x.sum?.valid).map(x => asSet(x, date, dataAt));
    it.checks = it.sum.valid && dataAt ? checkFile(asSet(it, date, dataAt), { saved: recent, queued: others, found: it.found, now }) : null;
    const open = it.checks && it.checks.signature && it.reviewed !== it.checks.signature; // a tick covers only what was on screen
    const needGroup = CATEGORIES[it.cat].groups.length > 0;
    it.match = dataAt ? existing.find(u => u.source === 'upload' && u.category === it.cat && u.group === it.group && u.dataAt === dataAt) || null : null;
    it.dupInBatch = keys.get(`${it.cat}|${it.group}`) > 1;
    it.problem = !it.sum.valid ? 'จำนวนชิ้นไม่ถูกต้อง — แก้ไฟล์ก่อนบันทึก'
      : needGroup && !it.group ? (it.cat === 'movement' ? 'เลือกรหัสลูกค้า' : 'เลือกช่วงวันคงค้าง')
      : it.dupInBatch ? 'ประเภทงานและช่วงวัน/รหัสลูกค้าซ้ำกับไฟล์อื่นในรายการนี้'
      : !dataAt ? 'ระบุวันที่และเวลาของชุดข้อมูล'
      : open ? `พบ ${it.checks.confirm.length} จุดที่ต้องตรวจสอบก่อนบันทึก`
      : it.match && !it.confirm ? 'มีชุดเดิมที่เวลาเดียวกัน — ติ๊กยืนยันเพื่อแทนที่'
      : '';
    if (it.status !== 'error' || it.sum) it.status = it.problem ? 'blocked' : 'ready';
  }
  renderSlots(up.items.filter(i => i.status !== 'saved' && i.cat === 'movement'), savedDay);
  renderQueue();
}

const opt = (v, label, sel) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(label)}</option>`;
const CHECK_LOOK = { ok: ['down', 'check', ''], note: ['warn', 'alert', ' · ควรดู'], confirm: ['up', 'alert', ' · ต้องตรวจ'], na: ['none', 'eye', ' · ตรวจเอง'] };
function checksHtml(it) {
  const c = it.checks;
  if (!c) return '';
  const notes = c.areas.flatMap(a => a.notes), cls = { confirm: 'issue', note: 'warnline', na: 'sub' };
  return `<div class="qcheck${c.confirm.length ? ' bad' : ''}"><b>ผลตรวจสอบไฟล์ก่อนบันทึก</b>
    <div class="qareas">${c.areas.map(a => { const [tone, icon, tail] = CHECK_LOOK[a.state]; return `<span class="pill ${tone}">${ic(icon)}${a.label}${tail}</span>`; }).join('')}</div>
    ${notes.length ? `<ul class="qlist">${notes.map(n => `<li class="${cls[n.level]}">${esc(n.text)}</li>`).join('')}</ul>` : ''}
    ${c.confirm.length ? `<label class="check"><input type="checkbox" data-f="reviewed"${it.reviewed === c.signature ? ' checked' : ''}> ตรวจสอบแล้ว ยืนยันว่าไฟล์นี้ถูกต้องและต้องการบันทึก</label>` : ''}</div>`;
}
function itemHtml(it) {
  const date = $('upDate').value, dataAt = upDataAt();
  const head = `<div class="qhead"><div class="qfile"><span class="qicon">XLS</span><div><b>${esc(it.fileName)}</b><div class="sub">${it.sheet ? `ชีต ${esc(it.sheet)} · ` : ''}${fmtInt(Math.round((it.size || 0) / 1024))} KB</div></div></div>
    ${it.status === 'saved' ? '<span class="pill down">บันทึกแล้ว</span>' : `<button class="iconbtn" data-act="remove" title="นำออก" aria-label="นำไฟล์ออก">×</button>`}</div>`;
  if (!it.sum) return `<div class="qitem err" data-id="${it.id}">${head}<div class="qmsg issue">${esc(it.message)}</div></div>`;
  if (it.status === 'saved') return `<div class="qitem ok" data-id="${it.id}">${head}<div class="qmsg">${esc(it.message)}</div></div>`;
  const s = it.sum, isCod = it.cat === 'cod', groups = CATEGORIES[it.cat].groups;
  const list = (items, cls) => items.length ? `<ul class="qlist">${items.slice(0, 6).map(i => `<li class="${cls}">${i.line ? `แถว ${i.line}: ` : ''}${i.field ? esc(i.field) + ' ' : ''}${esc(i.reason)}${i.value ? ` (“${esc(i.value)}”)` : ''}</li>`).join('')}${items.length > 6 ? `<li class="${cls}">และอีก ${items.length - 6} รายการ</li>` : ''}</ul>` : '';
  const colSel = (key, label, optional) => `<div class="field"><label>${label}</label><select data-col="${key}">${opt('-1', optional ? '— ไม่มี —' : '— เลือก —', String(it.cols[key]))}${it.headers.map((h, i) => opt(String(i), h || `คอลัมน์ ${i + 1}`, String(it.cols[key]))).join('')}</select></div>`;
  const badge = it.status === 'saving' ? '<span class="pill info">กำลังบันทึก…</span>'
    : it.problem ? `<span class="pill ${s.valid ? 'warn' : 'up'}">${esc(it.problem)}</span>`
    : `<span class="pill down">${it.match ? 'พร้อมแทนที่ชุดเดิม' : 'พร้อมบันทึก'}</span>`;
  return `<div class="qitem ${it.problem ? (s.valid ? 'warn' : 'err') : 'ready'}" data-id="${it.id}">${head}
    <div class="qgrid">
      <div class="field"><label>ประเภทงาน</label><select data-f="cat">${CATEGORY_KEYS.map(k => opt(k, CATEGORIES[k].label, it.cat)).join('')}</select></div>
      <div class="field${groups.length ? '' : ' hidden'}"><label>${it.cat === 'movement' ? 'หมวด / รหัสลูกค้า' : 'ช่วงวันคงค้าง'}</label><select data-f="group">${opt('', '— เลือก —', it.group)}${groups.map(g => opt(g, groupLabel(g), it.group)).join('')}</select></div>
      <div class="qstat"><b class="${s.valid ? '' : 'issue'}">${s.valid ? fmtInt(s.totalQty) : '—'}</b><span>ชิ้น (${it.mode === 'rowcount' ? 'นับแถว' : 'จาก จำนวน(ชิ้น)'})</span></div>
      <div class="qstat"><b>${fmtInt(s.rowCount)}</b><span>แถว · ${s.valid ? fmtInt(s.offices.length) : '—'} ที่ทำการ${s.duplicates.length ? ` · ซ้ำ ${s.duplicates.length}` : ''}</span></div>
      ${isCod ? `<div class="qstat"><b>${fmtMoney(s.totalAmount)}</b><span>เงินค้างส่ง (บาท)</span></div>` : ''}
    </div>
    <div class="qmsg">${badge}${it.message ? ` <span class="${it.status === 'blocked' ? 'issue' : 'sub'}">${esc(it.message)}</span>` : ''}</div>
    ${checksHtml(it)}
    ${it.match ? `<div class="qmatch"><b>ชุดเดิมที่ตรงกัน:</b> ${esc(comboLabel(it.cat + '|' + it.group))} · ${esc(thaiDate(date, true))} ${esc(timeLabel(dataAt, date))} น. · ${fmtInt(it.match.totalQty)} ชิ้น · ${fmtInt(it.match.rowCount)} แถว · ไฟล์ ${esc(it.match.fileName || '—')} · บันทึกเมื่อ ${esc(bkkTime(it.match.uploadedAt).time || '—')} น.
      <label class="check"><input type="checkbox" data-f="confirm"${it.confirm ? ' checked' : ''}> ยืนยันแทนที่ชุดเดิมด้วยไฟล์นี้</label></div>` : ''}
    ${s.issues.length ? `<div class="issue"><b>ข้อมูลจำนวนชิ้นไม่ถูกต้อง ${fmtInt(s.issues.length)} รายการ</b></div>${list(s.issues, 'issue')}` : ''}
    ${list(s.warnings, 'warnline')}
    <details class="qcols"><summary>ตรวจ/ปรับคอลัมน์ที่ใช้ (หัวตารางแถวที่ ${it.headerRow + 1})</summary><div class="qgrid">${colSel('code', 'รหัสที่ทำการ')}${colSel('name', 'ชื่อที่ทำการ', true)}${colSel('qty', 'จำนวน(ชิ้น)', true)}${colSel('amount', 'จำนวนเงินค้างส่ง(บาท)', true)}</div></details>
  </div>`;
}
function renderQueue() {
  const q = $('upQueue');
  q.innerHTML = up.items.map(itemHtml).join('');
  q.classList.toggle('hidden', !up.items.length);
  const ready = up.items.filter(i => i.status === 'ready');
  const pending = up.items.filter(i => i.status !== 'saved');
  $('upSave').disabled = up.saving || !ready.length;
  $('upSave').textContent = ready.length ? `บันทึก ${ready.length} ไฟล์` : 'บันทึกชุดข้อมูล';
  $('upClear').classList.toggle('hidden', !up.items.length);
  const dataAt = upDataAt(), date = $('upDate').value;
  $('upMsg').textContent = !up.items.length ? 'เลือกหรือลากไฟล์มาวางได้หลายไฟล์ ทุกไฟล์จะใช้วันที่และเวลาเดียวกัน'
    : !dataAt ? 'ระบุวันที่และเวลาของชุดข้อมูล (เช่น 16:30)'
    : `${thaiDate(date)} เวลา ${timeLabel(dataAt, date)} น. · พร้อม ${ready.length}/${pending.length} ไฟล์`;
}
function itemOf(el) { const box = el.closest('.qitem'); return box && up.items.find(i => i.id === Number(box.dataset.id)); }

async function saveAll() {
  const date = $('upDate').value, dataAt = upDataAt();
  const ready = up.items.filter(i => i.status === 'ready');
  if (!ready.length || !dataAt) return;
  up.saving = true;
  let ok = 0, fail = 0;
  for (const it of ready) {
    it.status = 'saving'; renderQueue();
    try {
      const res = await api('upload', { method: 'POST', body: JSON.stringify({
        category: it.cat, group: CATEGORIES[it.cat].groups.length ? it.group : '', reportDate: date, dataAt,
        fileName: it.fileName, countMode: it.mode, hasAmount: it.cols.amount >= 0, replace: !!(it.match && it.confirm), accept: it.checks?.repeats || [],
        records: it.records.map(r => ({ line: r.line, code: r.code, name: r.name, qty: r.qty, amount: r.amount }))
      }) });
      it.status = 'saved'; ok++;
      it.message = `${res.replaced ? 'แทนที่' : 'บันทึก'} ${comboLabel(it.cat + '|' + it.group)} · ${thaiDate(date, true)} ${timeLabel(dataAt, date)} น. · ${fmtInt(res.totalQty)} ชิ้น${res.totalAmount != null ? ` · ${fmtMoney(res.totalAmount)} บาท` : ''}`;
    } catch (e) {
      fail++;
      it.status = 'blocked';
      if (e.data?.duplicates) it.found = e.data.duplicates;
      it.message = e.data?.duplicates ? 'ยังไม่ได้บันทึก: ข้อมูลเหมือนกับชุดที่มีอยู่แล้วในระบบ' : e.status === 409 ? 'มีชุดเดิมที่ตรงกัน กรุณาตรวจและยืนยันการแทนที่' : e.status === 401 ? 'หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่' : `บันทึกไม่สำเร็จ: ${e.message}`;
      if (e.status === 401) { await checkSession(); break; }
    }
  }
  up.saving = false;
  up.dayCache.clear(); up.dates = null;
  toast(`บันทึกสำเร็จ ${ok} ไฟล์${fail ? ` · ไม่สำเร็จ ${fail} ไฟล์` : ''}`);
  if (ok) {
    state.date = date; state.viewAt = ''; state.customBase = '';
    await load();
    refreshTimeChips();
    refreshStorage();
  }
  await refreshQueue();
}

function initUpload() {
  const now = bangkokNow();
  $('upDate').value = now.date; $('upTime').value = now.time;
  $('upTime').addEventListener('change', () => { const t = normTime($('upTime').value); if (t) $('upTime').value = t; refreshQueue(); });
  $('upTime').addEventListener('input', () => renderQueue());
  $('upNextDay').addEventListener('change', refreshQueue);
  $('upDate').addEventListener('change', () => { refreshTimeChips(); refreshQueue(); });
  $('upNow').onclick = () => { const n = bangkokNow(); $('upDate').value = n.date; $('upTime').value = n.time; $('upNextDay').checked = false; refreshTimeChips(); refreshQueue(); };
  const drop = $('upDrop'), input = $('upFile');
  drop.onclick = () => input.click();
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
  input.onchange = async () => { const files = [...input.files]; input.value = ''; if (files.length) await addFiles(files); };
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => {
    const files = [...(e.dataTransfer?.files || [])].filter(f => /\.(xlsx|xls|csv)$/i.test(f.name));
    if (files.length) addFiles(files); else toast('รองรับไฟล์ .xlsx .xls .csv');
  });
  const q = $('upQueue');
  q.addEventListener('click', e => {
    const b = e.target.closest('[data-act=remove]');
    if (!b) return;
    const it = itemOf(b);
    up.items = up.items.filter(x => x !== it);
    refreshQueue();
  });
  q.addEventListener('change', e => {
    const it = itemOf(e.target);
    if (!it) return;
    const f = e.target.dataset.f, col = e.target.dataset.col;
    if (f === 'cat') { it.cat = e.target.value; it.group = guessGroup(it.fileName, it.cat); it.confirm = false; it.reviewed = ''; it.found = []; }
    else if (f === 'group') { it.group = e.target.value; it.confirm = false; it.reviewed = ''; it.found = []; }
    else if (f === 'confirm') it.confirm = e.target.checked;
    else if (f === 'reviewed') it.reviewed = e.target.checked ? it.checks?.signature || '' : '';
    else if (col) { it.cols[col] = Number(e.target.value); it.reviewed = ''; it.found = []; }
    it.message = '';
    refreshQueue();
  });
  $('upClear').onclick = () => { up.items = []; refreshQueue(); };
  $('upSave').onclick = saveAll;
  refreshTimeChips();
  renderQueue();
  renderSlots([], []);
}

/* ---------- offices of ปจ.เชียงใหม่ ---------- */
let areaPage, photoPage, capture, paintGroups;
const recount = () => { splits = new WeakMap(); areaCuts = new WeakMap(); render(); };
/** The offices an admin added, renamed or left out. Without an answer the menus use the official lists alone, and the admin is told. */
async function loadArea() {
  try { const r = await api('area'); setAreaOffices(r.offices, r.edits); if (state.trendRows) recount(); }
  catch { if (state.admin) toast('อ่านรายชื่อที่ทำการที่ตั้งค่าไว้ไม่สำเร็จ เมนู ' + AREA + ' จึงแสดงตามรายชื่อหลัก'); }
}

/* ---------- boot ---------- */
function init() {
  tick(); setInterval(tick, 15000);
  setInterval(() => { if (!document.hidden) refreshRounds(); }, 120000);
  hydrateIcons();
  const themeLabel = () => { $('themeBtn').querySelector('.tlabel').textContent = isDark() ? 'โหมดสว่าง' : 'โหมดมืด'; };
  const toggleTheme = initTheme(() => { themeLabel(); render(); });
  themeLabel();
  $('themeBtn').onclick = toggleTheme;
  initFontSize({ minus: $('fsMinus'), plus: $('fsPlus'), label: $('fsLabel') }, () => render());
  paintGroups = initNavGroups($('sidebar'));
  initNav({ side: $('sidebar'), button: $('navToggle'), scrim: $('navScrim') }, () => render());
  initPrint(() => render());
  initBreakdown(csvDownload);
  initShippers({ csvDownload, addFiles });
  document.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => setCategory(b.dataset.cat)));
  document.querySelectorAll('[data-mcat]').forEach(b => b.addEventListener('click', () => setCategory((state.area && b.dataset.mcat !== 'photo' ? 'cm:' : '') + b.dataset.mcat)));
  document.querySelectorAll('#areaSwitch [data-area]').forEach(b => b.addEventListener('click', () => setCategory((b.dataset.area ? 'cm:' : '') + (inSettings() || (inPhotos() && b.dataset.area) ? 'all' : state.category))));
  areaPage = initArea({ api, toast, onChange: recount });
  photoPage = initPhotos({ api, toast, csvDownload, pagerHtml, every: everyOffice, signedOut: checkSession });
  $('viewDate').addEventListener('change', e => setDate(e.target.value));
  $('prevDay').onclick = () => setDate(addDays(state.date, -1));
  $('nextDay').onclick = () => setDate(addDays(state.date, 1));
  $('todayBtn').onclick = () => setDate(bangkokNow().date);
  $('reloadBtn').onclick = () => load();
  document.querySelectorAll('#compareMode button').forEach(b => b.onclick = () => { state.mode = b.dataset.mode; render(); });
  $('customBase').onchange = e => { state.customBase = e.target.value; render(); };
  $('viewAt').onchange = e => { state.viewAt = e.target.value; render(); };
  $('trendSearch').oninput = () => renderTrend(state.trendRows || []);
  $('officeSearch').oninput = () => { state.officePage = 1; render(); };
  $('officePager').addEventListener('click', e => { const b = e.target.closest('[data-page]'); if (b && !b.disabled) { state.officePage = Number(b.dataset.page); render(); $('officeTable').closest('section').scrollIntoView({ block: 'start', behavior: 'smooth' }); } });
  $('setSearch').oninput = () => { state.setPage = 1; renderSets(); };
  $('autoBody').addEventListener('click', e => { const b = e.target.closest('[data-page]'); if (b && !b.disabled) { roundPage = Number(b.dataset.page); drawRounds(roundsView(autoRounds)); $('autoBody').querySelector('.autohead').scrollIntoView({ block: 'start', behavior: 'smooth' }); } });
  $('autoBody').addEventListener('click', async e => {
    const name = e.target.closest('[data-main]')?.dataset.main;
    if (!name || !confirm(`ตั้ง ${name} เป็นเครื่องหลักในการดึงข้อมูลตามเวลา?\nเครื่องอื่นจะเป็นเครื่องสำรอง และดึงแทนเฉพาะเมื่อเครื่องหลักขาดรายงาน`)) return;
    try { await api('rounds/main', { method: 'POST', body: JSON.stringify({ machine: name }) }); toast(`ตั้ง ${name} เป็นเครื่องหลักแล้ว`); } catch (err) { toast('ตั้งเครื่องหลักไม่สำเร็จ: ' + err.message); }
    refreshRounds();
  });
  $('autoBody').addEventListener('click', async e => {
    const b = e.target.closest('[data-revoke]');
    if (!b || !confirm(`ยกเลิกสิทธิ์ส่งข้อมูลเองของ ${b.dataset.name}?\nรอบต่อไปของเครื่องนั้นจะรอจนกว่าจะเข้าสู่ระบบเว็บ หรืออนุญาตใหม่จากเครื่องนั้น`)) return;
    try { await api('keys/revoke', { method: 'POST', body: JSON.stringify({ machineId: b.dataset.revoke }) }); toast('ยกเลิกสิทธิ์แล้ว'); } catch (err) { toast('ยกเลิกสิทธิ์ไม่สำเร็จ: ' + err.message); }
    refreshRounds();
  });
  $('setPager').addEventListener('click', e => { const b = e.target.closest('[data-page]'); if (b && !b.disabled) { state.setPage = Number(b.dataset.page); renderSets(); $('setTable').closest('section').scrollIntoView({ block: 'start', behavior: 'smooth' }); } });
  $('officeTable').addEventListener('click', e => {
    const h = e.target.closest('[data-osort]');
    if (!h) return;
    const k = h.dataset.osort;
    if (oview.sort === k) oview.dir = -oview.dir; else { oview.sort = k; oview.dir = k === 'code' || k === 'name' ? 1 : -1; }
    state.officePage = 1;
    renderOfficeOverview();
  });
  const reportHead = verb => {
    const n = bangkokNow();
    return '<div><b>QMS COD &amp; RETURN REMINDER ปข.5</b> · ส่วนบริการหลังการขายและคุณภาพ ปข.5</div><span>รายงานวันที่ ' + esc(thaiDate(shownDate())) + ' · ' + esc(menuTitle()) + ' · ' + verb + ' ' + esc(thaiDate(n.date)) + ' ' + n.time + ' น.</span>';
  };
  $('printBtn').onclick = () => window.print();
  window.addEventListener('beforeprint', () => { $('printHead').innerHTML = reportHead('พิมพ์เมื่อ'); });
  /** Shows another menu just long enough to copy it, with its latest data and no search filter, then restores the user's own view. */
  const showMenu = (cat, fn) => {
    if (cat === menuKey()) return fn();
    const { area, category, group, viewAt, customBase, hidden, setPage, officePage } = state, top = window.scrollY;
    const search = [$('trendSearch'), $('officeSearch'), $('photoSearch')].map(i => [i, i.value]);
    Object.assign(state, { area: cat.startsWith('cm:') ? 'cm' : '', category: cat.replace('cm:', ''), group: '', viewAt: '', customBase: '', hidden: new Set(), setPage: 1, officePage: 1 });
    search.forEach(([i]) => { i.value = ''; });
    try { render(); return fn(); }
    finally {
      Object.assign(state, { area, category, group, viewAt, customBase, hidden, setPage, officePage });
      search.forEach(([i, v]) => { i.value = v; });
      render(); window.scrollTo({ top, behavior: 'instant' });
    }
  };
  capture = initCapture({ menus: () => (state.admin ? { ...MENUS, photo: 'ParcelFlow' } : MENUS), current: menuKey, showMenu, prepare: k => (k === 'photo' && !inPhotos() ? photoPage.peek(state.date) : null), toast, allRows: on => { state.officeAll = on; render(); }, info: () => ({ head: reportHead('บันทึกภาพเมื่อ'), file: `QMS_${state.area ? 'chiangmai-' : ''}${state.category === 'all' ? 'overview' : inPhotos() ? 'parcelflow' : state.category}_${shownDate()}_${bangkokNow().time.replace(':', '')}` }) });
  $('trendCsv').onclick = () => csvDownload(`${state.area ? 'chiangmai-' : ''}trend-${state.category}-${shownDate()}.csv`, [
    ['ครั้งที่', 'เวลาอัปโหลด', 'จำนวนชิ้นงาน', 'เวลาเปรียบเทียบ', 'ระยะเวลา(นาที)', 'ผลต่างจำนวนชิ้น', 'เปอร์เซ็นต์เปลี่ยนแปลง', 'อัตราลดลงต่อชั่วโมง', 'แนวโน้ม', ...(state.admin ? ['หมายเหตุ'] : [])],
    ...(state.trendRows || []).map(r => [r.seq, r.point.label, r.point.qty ?? '', r.base?.label ?? '', r.cmp?.minutes ?? '', r.cmp?.comparable ? r.cmp.diff : '',
      r.cmp?.comparable && r.cmp.pctChange != null ? r.cmp.pctChange.toFixed(2) : '', r.cmp?.comparable && r.cmp.ratePerHour != null ? r.cmp.ratePerHour.toFixed(2) : '',
      r.cmp ? (r.cmp.comparable ? trendWord(r.cmp.diff) : warn('เปรียบเทียบไม่ได้')) : '', ...(state.admin ? [trendNote(r)] : [])])
  ]);
  $('officeCsv').onclick = () => state.category === 'all' ? csvDownload((state.area ? 'chiangmai-' : '') + 'offices-overview-' + state.date + '.csv', [
    ['อันดับ', 'รหัสที่ทำการ', 'ชื่อที่ทำการ', 'COD (ชิ้น)', 'COD เงินค้างส่ง (บาท)', 'Return (ชิ้น)', 'Return วิกฤต 8-15 วัน (ชิ้น)', 'รวม COD + Return (ชิ้น)', 'Shopee (ชิ้น)', 'TikTok (ชิ้น)', 'Movement เดิม (ชิ้น)', 'ปณ.ควบคุมดูแล'],
    ...(state.overviewRows || []).map((r, i) => [i + 1, r.code, r.name, r.codQty, r.codAmount ?? '', r.retQty, r.retCrit, r.total, r.shopee, r.tiktok, r.movQty, parentOf(r.code)])
  ]) : csvDownload(`${state.area ? 'chiangmai-' : ''}offices-${state.category}-${shownDate()}.csv`, [
    ['อันดับ', 'รหัสที่ทำการ', 'ชื่อที่ทำการ', 'จำนวนชิ้นคงค้าง', 'เงินค้างส่ง(บาท)', 'ยอดช่วงเทียบ', 'ผลต่าง', 'เปอร์เซ็นต์เปลี่ยนแปลง', 'สถานะ', 'ปณ.ควบคุมดูแล'],
    ...(state.officeRows || []).map(r => [r.rank ?? '', r.code, r.name, r.status === 'gone' ? '' : r.qty, r.amount ?? '', r.baseQty ?? '', r.diff ?? '', r.pct == null ? '' : r.pct.toFixed(2), r.status, parentOf(r.code)])
  ]);
  let rz;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(renderChart, 150); });
  initLogin();
  initPurge();
  initUpload();
  checkSession();
  loadArea();
  load();
}
init();
