// Parcel Insight — shared report logic (browser, Worker and tests).
// All times are Asia/Bangkok wall-clock values (UTC+7, no daylight saving).

import { AREA, COUNTERS, OFFICE_NAMES, PROVINCE_OFFICES, addedOffices, givenName, isAdded, isHidden, officeCode, officeName } from './offices.mjs';

// Shopee / TikTok reports arrive as one Excel file per customer code. The file itself does not carry the code.
export const BRANDS = { shopee: { label: 'Shopee' }, tiktok: { label: 'TikTok' } };
export const SHIPPERS = [
  { code: '89759', brand: 'shopee', name: 'SHOPEE', kind: '' },
  { code: '191226', brand: 'tiktok', name: 'Thai Happy Logistics Ltd.(DropOff)', kind: 'DropOff' },
  { code: '191227', brand: 'tiktok', name: 'Thai Happy Logistics Ltd.(PickUp)', kind: 'PickUp' }
];
// Two kinds of daily file per customer code. Stored group: the code itself, or 'R' + code for parcels to send back.
export const SHIP_KINDS = [
  { prefix: '', label: 'ชิ้นงานคงค้าง ณ ปลายทาง' },
  { prefix: 'R', label: 'ชิ้นงานที่ต้องส่งคืน' }
];
export const isReturnGroup = group => /^R\d+$/.test(group || '');
// Province office (ปจ.) by the first two digits of the office code; delivery centres (DB, e.g. 57701) follow their province.
// Service counters (คปณ. 00xxx) follow the office that supervises them.
const PROVINCES = [['50', 'ปจ.เชียงใหม่'], ['51', 'ปจ.ลำพูน'], ['52', 'ปจ.ลำปาง'], ['53', 'ปจ.อุตรดิตถ์'], ['54', 'ปจ.แพร่'], ['55', 'ปจ.น่าน'], ['56', 'ปจ.พะเยา'], ['57', 'ปจ.เชียงราย'], ['58', 'ปจ.แม่ฮ่องสอน']];
export const NO_PROVINCE = 'ไม่พบสังกัด';
export function provinceOf(code) {
  const c = String(code ?? '').trim();
  return COUNTERS.get(c)?.province || (/^\d{5}$/.test(c) && PROVINCES.find(p => c.startsWith(p[0]))?.[1]) || (isAdded(c) && AREA) || NO_PROVINCE;
}
/** The same sets with the names an admin gave to offices. A set without such an office is passed on as it is; the stored sets are not changed. */
export function nameOffices(uploads) {
  return uploads.map(u => ((u.offices || []).some(o => givenName(o.code)) ? { ...u, offices: u.offices.map(o => (givenName(o.code) ? { ...o, name: givenName(o.code) } : o)) } : u));
}
/** The same sets with only the offices of the area and their own totals. The stored sets are not changed; an unusable total stays unusable. */
export function areaUploads(uploads) {
  return uploads.map(u => {
    const offices = (u.offices || []).filter(o => provinceOf(o.code) === AREA && !isHidden(o.code));
    return {
      ...u, offices, officeCount: offices.length,
      totalQty: u.totalQty == null ? null : offices.reduce((s, o) => s + o.qty, 0),
      totalAmount: u.totalAmount == null ? null : Math.round(offices.reduce((s, o) => s + (o.amount || 0), 0) * 100) / 100
    };
  });
}

/**
 * COD lists DB 2, DB 3 and DB 4 of เชียงใหม่ under 50000; the other reports give them codes of their own.
 * Here each gets its own code in COD too, told apart by the name of the row. Totals do not change.
 * Done when reading, not when saving: the stored codes and pieces must stay as QMS has them, because sets are compared by them.
 */
const DB_CODES = [[/DB[\s.]*2(?!\d)/i, '50702'], [/DB[\s.]*3(?!\d)/i, '50703'], [/DB[\s.]*4(?!\d)/i, '50704']];
export function splitDb(uploads) {
  return uploads.map(u => {
    const main = u.category === 'cod' && (u.offices || []).find(o => o.code === '50000');
    if (!main) return u;
    if (main.lines > 1 && !main.parts) return { ...u, offices: u.offices.map(o => (o === main ? { ...o, name: 'เชียงใหม่ (COD รวมทุก DB)' } : o)) }; // saved before the names were kept
    const by = new Map(u.offices.filter(o => o !== main).map(o => [o.code, o]));
    for (const p of main.parts || [main]) {
      const code = DB_CODES.find(([name]) => name.test(p.name))?.[1] || main.code, had = by.get(code);
      by.set(code, {
        code, name: had?.name || (code === main.code ? OFFICE_NAMES.get(code) : p.name), qty: (had?.qty || 0) + p.qty, lines: (had?.lines || 0) + (p.lines || 1),
        amount: p.amount == null ? null : Math.round(((had?.amount || 0) + p.amount) * 100) / 100
      });
    }
    const offices = [...by.values()].sort((x, y) => y.qty - x.qty || x.code.localeCompare(y.code));
    return { ...u, offices, officeCount: offices.length };
  });
}

// The internal key stays 'movement' (stored data and the database constraint use it).
export const CATEGORIES = {
  cod: { label: 'COD Reminder', short: 'COD', groups: ['1', '2-4', '5'], money: true, requireQty: true },
  return: { label: 'Return Reminder', short: 'Return', groups: ['1-4', '5', '6-7', '8-14', '15'], money: false, requireQty: true },
  movement: { label: 'Shopee / TikTok', short: 'Shopee/TikTok', groups: SHIP_KINDS.flatMap(k => SHIPPERS.map(s => k.prefix + s.code)), money: false, requireQty: false }
};
export const CATEGORY_KEYS = Object.keys(CATEGORIES);
export const MAX_ROWS = 20000;

export function groupLabel(group) {
  const back = isReturnGroup(group), s = SHIPPERS.find(x => x.code === (back ? group.slice(1) : group));
  if (s) return `${BRANDS[s.brand].label} ${s.code}${s.kind ? ' ' + s.kind : ''}${back ? ' (ต้องส่งคืน)' : ''}`;
  return group ? `${group.replace('-', '–')} วัน` : 'ไม่แยกช่วงวัน';
}
export function comboLabel(combo) {
  const [cat, group] = combo.split('|');
  const c = CATEGORIES[cat];
  if (cat === 'movement' && group) return groupLabel(group);
  return (c ? c.short : cat) + (group ? ` ${groupLabel(group)}` : '');
}
// Legacy rows stored "คงค้าง 2-4 วัน"; new data stores "2-4".
export function normalizeGroup(category, value) {
  const raw = String(value ?? '').replace(/คงค้าง|วัน/g, '').replace(/[–—]/g, '-').replace(/\s+/g, '');
  const groups = CATEGORIES[category]?.groups || [];
  return groups.includes(raw) ? raw : '';
}
export function validGroup(category, group) {
  const groups = CATEGORIES[category]?.groups;
  if (!groups) return false;
  return groups.length ? groups.includes(group) : group === '';
}

/* ---------- date & time ---------- */
const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const TH_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export function isDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
export function isDateTime(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(v) && isDate(v.slice(0, 10));
}
export function bangkokNow(now = new Date()) {
  const t = new Date(now.getTime() + 7 * 3600 * 1000).toISOString();
  return { date: t.slice(0, 10), time: t.slice(11, 16), dateTime: t.slice(0, 16) };
}
export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function thaiDate(date, short = false) {
  if (!isDate(date)) return '—';
  const [y, m, d] = date.split('-').map(Number);
  return `${d} ${(short ? TH_MONTHS_SHORT : TH_MONTHS)[m - 1]} ${y + 543}`;
}
// Minutes from midnight of reportDate; data after midnight counts beyond 1440.
export function minutesFrom(reportDate, dataAt) {
  const a = Date.parse(`${reportDate}T00:00:00Z`);
  const b = Date.parse(`${dataAt}:00Z`);
  return Math.round((b - a) / 60000);
}
export function minutesBetween(fromAt, toAt) {
  return Math.round((Date.parse(`${toAt}:00Z`) - Date.parse(`${fromAt}:00Z`)) / 60000);
}
export function timeLabel(dataAt, reportDate) {
  const t = dataAt.slice(11, 16);
  if (reportDate && dataAt.slice(0, 10) !== reportDate) {
    const days = Math.round((Date.parse(`${dataAt.slice(0, 10)}T00:00:00Z`) - Date.parse(`${reportDate}T00:00:00Z`)) / 86400000);
    return `${t} (${days > 0 ? '+' : ''}${days} วัน)`;
  }
  return t;
}
export function durationLabel(minutes) {
  if (minutes == null) return '—';
  if (minutes < 0) return `${durationLabel(-minutes)} (ก่อนเวลาฐาน)`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  if (!h) return `${m} นาที`;
  return m ? `${h} ชม. ${m} นาที` : `${h} ชม.`;
}

/* ---------- number formatting ---------- */
export function fmtInt(n) { return n == null || !Number.isFinite(n) ? '—' : Math.round(n).toLocaleString('en-US'); }
export function fmtMoney(n) { return n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
export function fmtPct(n) { return n == null || !Number.isFinite(n) ? '—' : `${n.toFixed(2)}%`; }

/* ---------- Excel parsing ---------- */
const squash = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();
export function detectColumns(headers) {
  const h = headers.map(squash);
  const find = test => h.findIndex(test);
  const code = find(x => x.includes('รหัส') && x.includes('ที่ทำการ'));
  const name = find((x, i) => i !== code && x.includes('ที่ทำการ') && !x.includes('รหัส'));
  const qty = find(x => x.includes('จำนวน') && x.includes('ชิ้น'));
  const amount = find(x => x.includes('เงิน') || x.includes('บาท'));
  const seq = find(x => x === 'ลำดับ' || x === 'no' || x === 'no.');
  return { seq, code, name, qty, amount };
}
export function findHeaderRow(matrix) {
  const limit = Math.min(matrix.length, 20);
  for (let i = 0; i < limit; i++) {
    const c = detectColumns(matrix[i] || []);
    if (c.qty >= 0 && (c.code >= 0 || c.name >= 0)) return i;
  }
  for (let i = 0; i < limit; i++) if ((matrix[i] || []).filter(x => String(x ?? '').trim()).length >= 2) return i;
  return -1;
}

export function parseQuantity(value) {
  if (value == null) return { ok: false, reason: 'ค่าว่าง' };
  let n;
  if (typeof value === 'number') n = value;
  else {
    const s = String(value).trim().replace(/,/g, '');
    if (!s) return { ok: false, reason: 'ค่าว่าง' };
    if (!/^[-+]?\d+(\.\d+)?$/.test(s)) return { ok: false, reason: 'ไม่ใช่ตัวเลข' };
    n = Number(s);
  }
  if (!Number.isFinite(n)) return { ok: false, reason: 'ไม่ใช่ตัวเลข' };
  if (n < 0) return { ok: false, reason: 'ค่าติดลบ' };
  if (!Number.isInteger(n)) return { ok: false, reason: 'ไม่ใช่จำนวนเต็ม' };
  return { ok: true, value: n };
}
export function parseAmount(value) {
  if (value == null || String(value).trim() === '') return { ok: false, reason: 'ค่าว่าง' };
  const n = typeof value === 'number' ? value : (/^[-+]?\d+(\.\d+)?$/.test(String(value).trim().replace(/,/g, '')) ? Number(String(value).trim().replace(/,/g, '')) : NaN);
  if (!Number.isFinite(n)) return { ok: false, reason: 'ไม่ใช่ตัวเลข' };
  if (n < 0) return { ok: false, reason: 'ค่าติดลบ' };
  return { ok: true, value: Math.round(n * 100) / 100 };
}
const text = v => (v == null ? '' : String(v).trim());

/**
 * Turn sheet matrices into plain records.
 * rawMatrix keeps numbers as numbers; textMatrix holds the displayed text (keeps office codes as written).
 */
export function extractRecords(rawMatrix, textMatrix = rawMatrix, columns = null, headerRow = null) {
  const hr = headerRow ?? findHeaderRow(rawMatrix);
  if (hr < 0) return { headerRow: -1, headers: [], columns: null, records: [], skipped: [] };
  const headers = (rawMatrix[hr] || []).map(text);
  const cols = columns || detectColumns(headers);
  const records = [], skipped = [];
  for (let i = hr + 1; i < rawMatrix.length; i++) {
    const raw = rawMatrix[i] || [], txt = textMatrix[i] || [];
    if (!raw.some(v => text(v) !== '')) continue;
    const pick = (k, src) => (cols[k] >= 0 ? src[cols[k]] : undefined);
    const rec = {
      line: i + 1,
      code: text(pick('code', txt) ?? pick('code', raw)),
      name: text(pick('name', txt) ?? pick('name', raw)),
      qty: pick('qty', raw),
      amount: pick('amount', raw)
    };
    const label = text(pick('seq', raw)) + ' ' + rec.name + ' ' + rec.code;
    if (!rec.code && /รวม|total/i.test(label)) { skipped.push({ line: i + 1, reason: 'แถวยอดรวมท้ายตาราง (ไม่นำมารวมซ้ำ)', qty: rec.qty }); continue; }
    records.push(rec);
  }
  return { headerRow: hr, headers, columns: cols, records, skipped };
}

/**
 * Validate records and total them. mode 'quantity' sums จำนวน(ชิ้น); mode 'rowcount' (old Movement sets only) counts one row as one item.
 * Never falls back to row count for COD / Return.
 */
export function summarize(records, { category, mode = 'quantity', hasAmount = false } = {}) {
  const cat = CATEGORIES[category];
  const issues = [], warnings = [];
  if (!cat) return { valid: false, totalQty: null, totalAmount: null, rowCount: 0, offices: [], issues: [{ reason: 'หมวดรายงานไม่ถูกต้อง' }], warnings, duplicates: [] };
  if (mode === 'rowcount' && cat.requireQty) {
    return { valid: false, totalQty: null, totalAmount: null, rowCount: records.length, offices: [], issues: [{ reason: `${cat.label} ต้องรวมจากคอลัมน์ จำนวน(ชิ้น) ห้ามใช้จำนวนแถว` }], warnings, duplicates: [] };
  }
  const offices = new Map(), seen = new Map(), named = new Map(); // named: code → its rows by name
  let total = 0, amount = 0, amountOk = cat.money && hasAmount;
  if (cat.money && !hasAmount) warnings.push({ reason: 'ไม่พบคอลัมน์ จำนวนเงินค้างส่ง(บาท) — ไม่แสดงยอดเงิน' });
  for (const r of records) {
    let q;
    if (mode === 'rowcount') q = { ok: true, value: 1 };
    else q = parseQuantity(r.qty);
    if (!q.ok) { issues.push({ line: r.line, field: 'จำนวน(ชิ้น)', reason: q.reason, value: r.qty == null ? '' : String(r.qty) }); continue; }
    let a = null;
    if (amountOk) {
      const p = parseAmount(r.amount);
      if (p.ok) a = p.value;
      else { amountOk = false; warnings.push({ line: r.line, field: 'จำนวนเงินค้างส่ง(บาท)', reason: `${p.reason} — ไม่แสดงยอดเงินรวม`, value: r.amount == null ? '' : String(r.amount) }); }
    }
    const code = officeCode(r.code);
    if (!code) warnings.push({ line: r.line, field: 'รหัสที่ทำการ', reason: 'ไม่มีรหัสที่ทำการ ใช้ชื่อแทน' });
    const key = code || `ไม่ระบุรหัส:${r.name || r.line}`;
    seen.set(key, (seen.get(key) || 0) + 1);
    const o = offices.get(key) || { code: key, name: r.name || '', qty: 0, amount: 0, lines: 0 };
    o.qty += q.value; o.lines += 1;
    if (a != null) o.amount = Math.round((o.amount + a) * 100) / 100;
    if (!o.name && r.name) o.name = r.name;
    offices.set(key, o);
    const rows = named.get(key) || new Map(), part = rows.get(r.name || '') || { name: r.name || '', qty: 0, amount: 0, lines: 0 };
    part.qty += q.value; part.lines += 1; part.amount = Math.round((part.amount + (a || 0)) * 100) / 100;
    named.set(key, rows.set(part.name, part));
    total += q.value;
    if (a != null) amount = Math.round((amount + a) * 100) / 100;
  }
  const duplicates = [...seen].filter(([, n]) => n > 1 && mode === 'quantity').map(([k]) => k);
  if (duplicates.length) warnings.push({ reason: `พบที่ทำการซ้ำในไฟล์ ${duplicates.length} รหัส — รวมยอดของรหัสเดียวกันแล้ว` });
  const valid = issues.length === 0 && records.length > 0;
  if (!records.length) issues.push({ reason: 'ไม่พบแถวข้อมูล' });
  const list = [...offices.values()].map(o => ({
    ...o, amount: amountOk ? o.amount : null,
    ...(o.lines > 1 && mode === 'quantity' ? { parts: [...named.get(o.code).values()].map(p => ({ ...p, amount: amountOk ? p.amount : null })) } : {})
  })).sort((x, y) => y.qty - x.qty || x.code.localeCompare(y.code));
  return {
    valid,
    totalQty: valid ? total : null,
    totalAmount: valid && amountOk ? amount : null,
    rowCount: records.length,
    offices: valid ? list : [],
    issues, warnings, duplicates
  };
}

/* ---------- intraday series & comparison ---------- */
export const comboOf = u => `${u.category}|${u.group || ''}`;

export function scopeUploads(uploads, { category = 'all', group = '' } = {}) {
  // Shopee / TikTok parcels to send back are a separate report and never part of the backlog totals.
  return uploads.filter(u => (category === 'all' || u.category === category) && (group ? u.group === group : !isReturnGroup(u.group)));
}

// One point per distinct data time. qty is null when any set in the point has no valid total.
export function buildPoints(uploads, reportDate) {
  const by = new Map();
  for (const u of uploads) {
    if (!by.has(u.dataAt)) by.set(u.dataAt, []);
    by.get(u.dataAt).push(u);
  }
  const points = [...by.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([dataAt, list]) => {
    const invalid = list.filter(u => u.totalQty == null);
    return {
      dataAt,
      minute: minutesFrom(reportDate, dataAt),
      label: timeLabel(dataAt, reportDate),
      uploads: list,
      combos: [...new Set(list.map(comboOf))].sort(),
      qty: invalid.length ? null : list.reduce((s, u) => s + u.totalQty, 0),
      amount: list.every(u => u.totalAmount != null) ? list.reduce((s, u) => s + u.totalAmount, 0) : null,
      invalidReasons: invalid.map(u => `${comboLabel(comboOf(u))}: ${u.issueSummary || 'จำนวนชิ้นไม่ถูกต้อง'}`),
      legacy: list.some(u => u.source === 'legacy')
    };
  });
  const expected = [...new Set(points.flatMap(p => p.combos))].sort();
  for (const p of points) {
    p.missing = expected.filter(c => !p.combos.includes(c));
    p.missingLabels = p.missing.map(comboLabel).join(', ');
    p.complete = p.missing.length === 0 && p.qty != null;
  }
  return points;
}

export function trendOf(diff) { return diff == null ? 'none' : diff < 0 ? 'down' : diff > 0 ? 'up' : 'flat'; }

function mismatchReason(cur, base) {
  const onlyCur = cur.combos.filter(c => !base.combos.includes(c));
  const onlyBase = base.combos.filter(c => !cur.combos.includes(c));
  const cats = list => new Set(list.map(c => c.split('|')[0]));
  const curCats = cats(cur.combos), baseCats = cats(base.combos);
  const sameCats = curCats.size === baseCats.size && [...curCats].every(c => baseCats.has(c));
  const parts = [];
  if (onlyBase.length) parts.push(`${base.label} มี ${onlyBase.map(comboLabel).join(', ')} แต่ ${cur.label} ไม่มี`);
  if (onlyCur.length) parts.push(`${cur.label} มี ${onlyCur.map(comboLabel).join(', ')} แต่ ${base.label} ไม่มี`);
  return (sameCats ? (curCats.has('movement') && curCats.size === 1 ? 'รหัสลูกค้าของสองช่วงไม่ตรงกัน: ' : 'ช่วงวันคงค้างของสองช่วงไม่ตรงกัน: ') : 'หมวดข้อมูลของสองช่วงไม่ครบเท่ากัน: ') + parts.join(' · ');
}

/**
 * Compare a point with its base.
 * diff = current − base; pctChange = (current − base) / base × 100;
 * pctDecrease = (base − current) / base × 100 (positive when work went down).
 */
export function comparePoints(cur, base) {
  const out = { comparable: false, reason: '', diff: null, pctChange: null, pctDecrease: null, minutes: null, ratePerHour: null, trend: 'none' };
  if (!cur || !base) { out.reason = 'ไม่มีช่วงเปรียบเทียบ'; return out; }
  out.minutes = minutesBetween(base.dataAt, cur.dataAt);
  if (cur.qty == null || base.qty == null) {
    out.reason = 'ข้อมูลจำนวนชิ้นไม่ถูกต้อง: ' + [...(base.qty == null ? base.invalidReasons : []), ...(cur.qty == null ? cur.invalidReasons : [])].join(' · ');
    return out;
  }
  const same = cur.combos.length === base.combos.length && cur.combos.every(c => base.combos.includes(c));
  if (!same) { out.reason = mismatchReason(cur, base); return out; }
  out.comparable = true;
  out.diff = cur.qty - base.qty;
  out.trend = trendOf(out.diff);
  if (base.qty === 0) out.reason = 'ฐานเปรียบเทียบเป็นศูนย์ จึงไม่คำนวณเปอร์เซ็นต์';
  else {
    out.pctChange = ((cur.qty - base.qty) / base.qty) * 100;
    out.pctDecrease = ((base.qty - cur.qty) / base.qty) * 100;
  }
  if (out.minutes > 0) out.ratePerHour = (base.qty - cur.qty) / (out.minutes / 60);
  return out;
}

// mode: 'previous' (A) | 'first' (B) | 'custom' (C, baseAt = data time of the chosen point)
export function trendRows(points, mode = 'previous', baseAt = '') {
  const custom = points.find(p => p.dataAt === baseAt);
  return points.map((p, i) => {
    let base = null;
    if (mode === 'previous') base = points[i - 1] || null;
    else if (mode === 'first') base = i === 0 ? null : points[0];
    else base = custom && custom !== p ? custom : null;
    const isBase = (mode === 'first' && i === 0) || (mode === 'custom' && custom === p);
    return { seq: i + 1, point: p, base, isBase, cmp: base ? comparePoints(p, base) : null };
  });
}

// Day summary: first and latest complete points (same data sets) — never sums points together.
export function daySummary(points) {
  const complete = points.filter(p => p.complete);
  const uploadsCount = points.reduce((s, p) => s + p.uploads.length, 0);
  const latestAt = points.length ? points[points.length - 1] : null;
  const res = { uploadsCount, pointsCount: points.length, latest: latestAt, first: null, last: null, cmp: null, note: '' };
  if (!points.length) { res.note = 'ยังไม่มีข้อมูลในวันที่เลือก'; return res; }
  if (!complete.length) {
    res.note = 'ยังไม่มีช่วงเวลาที่ข้อมูลครบทุกหมวด/ช่วงวัน จึงไม่สรุปยอดสะสม';
    return res;
  }
  res.first = complete[0];
  res.last = complete[complete.length - 1];
  if (complete.length === 1) res.note = 'มีข้อมูลครบเพียงช่วงเดียว ยังเปรียบเทียบไม่ได้';
  else res.cmp = comparePoints(res.last, res.first);
  const skipped = points.length - complete.length;
  if (skipped) res.note = (res.note ? res.note + ' · ' : '') + `ข้าม ${skipped} ช่วงที่ข้อมูลไม่ครบหรือจำนวนไม่ถูกต้อง`;
  return res;
}

/* ---------- offices ---------- */
export function officesOf(point) {
  const m = new Map();
  if (!point || point.qty == null) return m;
  for (const u of point.uploads) for (const o of u.offices || []) {
    const x = m.get(o.code) || { code: o.code, name: o.name, qty: 0, amount: null };
    x.qty += o.qty;
    if (o.amount != null) x.amount = (x.amount || 0) + o.amount;
    if (!x.name) x.name = o.name;
    m.set(o.code, x);
  }
  return m;
}

/**
 * Rank offices at `point`, compared with `base`.
 * Offices that disappear are reported as "not found in the current set" — never assumed to be zero.
 */
export function officeComparison(point, base, cmp) {
  const cur = officesOf(point), prev = base ? officesOf(base) : new Map();
  const canCompare = !!(base && cmp && cmp.comparable);
  const rows = [...cur.values()].map(o => {
    const b = prev.get(o.code);
    let status = 'none', diff = null, pct = null;
    if (!base) status = 'nobase';
    else if (!canCompare) status = 'incomparable';
    else if (!b) status = 'new';
    else {
      diff = o.qty - b.qty;
      pct = b.qty === 0 ? null : (diff / b.qty) * 100;
      status = trendOf(diff);
    }
    return { ...o, baseQty: b ? b.qty : null, diff, pct, status };
  }).sort((x, y) => y.qty - x.qty || String(x.code).localeCompare(String(y.code)));
  rows.forEach((r, i) => { r.rank = i + 1; });
  const gone = canCompare ? [...prev.values()].filter(o => !cur.has(o.code)).map(o => ({ ...o, baseQty: o.qty, status: 'gone' })) : [];
  return { rows, gone, canCompare };
}

/* ---------- aging-group snapshot (COD / Return breakdown) ---------- */
// Latest data time of one category (at or before `at`), with one entry per aging group at that exact time.
// Groups are disjoint buckets of the same moment, so they may be added together; different times never are.
export function groupSnapshot(uploads, category, at = '') {
  const def = CATEGORIES[category];
  if (!def) return null;
  const list = (uploads || []).filter(u => u.category === category && (!at || u.dataAt <= at));
  if (!list.length) return null;
  const dataAt = list.map(u => u.dataAt).sort().pop();
  const atTime = list.filter(u => u.dataAt === dataAt);
  const groups = def.groups.map(g => {
    const u = atTime.find(x => x.group === g) || null;
    return { group: g, upload: u, missing: !u, invalid: !!u && u.totalQty == null, qty: u ? u.totalQty : null, amount: u ? u.totalAmount : null, offices: u ? u.offices || [] : [] };
  });
  const ok = groups.filter(g => !g.missing && !g.invalid);
  const round2 = v => Math.round(v * 100) / 100;
  return {
    category, dataAt, groups,
    totalQty: ok.length ? ok.reduce((s, g) => s + g.qty, 0) : null,
    totalAmount: def.money && ok.length && ok.every(g => g.amount != null) ? round2(ok.reduce((s, g) => s + g.amount, 0)) : null,
    complete: ok.length === groups.length,
    missing: groups.filter(g => g.missing).map(g => g.group),
    invalid: groups.filter(g => g.invalid).map(g => g.group)
  };
}

// Offices of the chosen groups of a snapshot, summed by office code (same time, different aging buckets).
export function mergeOffices(groups) {
  const m = new Map();
  for (const g of groups) {
    if (g.missing || g.invalid) continue;
    for (const o of g.offices) {
      const x = m.get(o.code) || { code: o.code, name: o.name, qty: 0, amount: null };
      x.qty += o.qty;
      if (o.amount != null) x.amount = Math.round(((x.amount || 0) + o.amount) * 100) / 100;
      if (!x.name) x.name = o.name;
      m.set(o.code, x);
    }
  }
  return [...m.values()];
}
/* ---------- Shopee / TikTok ---------- */
/**
 * One day's Shopee / TikTok report. Every customer code uses its own latest set (at or before `at`), so files saved at
 * different minutes still make one report; two sets of the same code are never added together.
 * The top level is the backlog at destination; `returns` holds the parcels to send back, which are not in `total`.
 * area: for the menus of ปจ.เชียงใหม่, without the offices an admin left out there.
 * Null when the day has no set with a customer code.
 */
export function shipperReport(uploads, at = '', area = false) {
  const list = (uploads || []).filter(u => u.category === 'movement' && (!at || u.dataAt <= at));
  const main = shipperPart(list, ''), returns = shipperPart(list, 'R');
  if (!main.dataAt && !returns.dataAt) return null;
  const provinces = [...PROVINCES.map(p => p[1]), NO_PROVINCE].map(name => {
    const own = main.offices.filter(o => o.province === name), sum = k => own.reduce((t, o) => t + o[k], 0);
    const shown = o => !area || !isHidden(o.code);
    const listed = (PROVINCE_OFFICES.get(name) || []).filter(shown), counters = [...COUNTERS.values(), ...addedOffices()].filter(c => c.province === name && shown(c)), busy = new Set(own.map(o => o.code));
    // offices on the official list with nothing outstanding
    const idle = [...listed, ...counters].filter(o => !busy.has(o.code)).map(o => ({ code: o.code, name: officeName(o.code), province: name, shopee: 0, tiktok: 0, total: 0 }));
    return { name, prefix: PROVINCES.find(p => p[1] === name)?.[0] || '', offices: own, idle, listed: listed.length, counters: counters.length, shopee: sum('shopee'), tiktok: sum('tiktok'), total: sum('total') };
  }).filter(p => p.offices.length || p.listed);
  return { ...main, provinces, returns, repeated: repeatedSets([...sourcesOf(main), ...sourcesOf(returns)]) };
}
const sourcesOf = part => Object.values(part.brands).flatMap(b => b.sources).filter(s => s.upload);
/** Pairs of sets with the same pieces at every office: almost always one file saved under two codes, which counts it twice. */
function repeatedSets(sources) {
  const print = u => JSON.stringify((u.offices || []).map(o => [o.code, o.qty]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  const seen = new Map(), out = [];
  for (const { upload } of sources) {
    if ((upload.offices || []).length < 3) continue; // one or two offices can match by chance
    const k = print(upload), first = seen.get(k);
    if (first) out.push({ a: first.group, b: upload.group, qty: upload.totalQty });
    else seen.set(k, upload);
  }
  return out;
}
function shipperPart(list, prefix) {
  const sources = SHIPPERS.map(s => {
    const upload = list.filter(u => u.group === prefix + s.code).sort((a, b) => (a.dataAt < b.dataAt ? 1 : -1))[0] || null;
    return { ...s, upload, qty: upload ? upload.totalQty : null };
  });
  const add = (a, b) => (b == null ? a : (a ?? 0) + b);
  const brands = {}, offices = new Map();
  for (const key of Object.keys(BRANDS)) {
    const own = sources.filter(s => s.brand === key);
    for (const s of own) if (s.qty != null) for (const o of s.upload.offices || []) {
      const x = offices.get(o.code) || { code: o.code, name: officeName(o.code) || o.name || '', province: provinceOf(o.code), shopee: 0, tiktok: 0, total: 0 };
      x[key] += o.qty; x.total += o.qty; if (!x.name) x.name = o.name || '';
      offices.set(o.code, x);
    }
    brands[key] = { sources: own, qty: own.reduce((t, s) => add(t, s.qty), null) };
  }
  const rank = k => [...offices.values()].filter(o => o[k] > 0).sort((a, b) => b[k] - a[k] || a.code.localeCompare(b.code));
  for (const key of Object.keys(BRANDS)) brands[key].offices = rank(key).map(o => ({ code: o.code, name: o.name, province: o.province, qty: o[key] }));
  return {
    brands, offices: rank('total'),
    total: sources.reduce((t, s) => add(t, s.qty), null),
    missing: sources.filter(s => s.qty == null).map(s => groupLabel(prefix + s.code)),
    invalid: sources.filter(s => s.upload && s.qty == null).map(s => groupLabel(prefix + s.code)), // saved, but without a usable total
    dataAt: sources.filter(s => s.upload).map(s => s.upload.dataAt).sort().pop() || ''
  };
}

// Per-office overview for the dashboard: COD pieces + money, Return pieces (+ critical 8-15 days), and Shopee / TikTok pieces.
// Shopee / TikTok pieces are shown beside COD and Return but left out of `total`: the same parcel can also be a Return item.
// Each category uses its own latest data time (at or before `at`); values from different times are never added
// within one category, and categories are shown side by side rather than summed into one backlog figure.
export function officeOverview(uploads, at = '') {
  const cod = groupSnapshot(uploads, 'cod', at);
  const ret = groupSnapshot(uploads, 'return', at);
  const report = shipperReport(uploads, at), ship = report?.dataAt ? report : null;
  const movList = ship ? [] : (uploads || []).filter(u => u.category === 'movement' && !u.group && (!at || u.dataAt <= at)); // old sets without a customer code
  const movAt = movList.length ? movList.map(u => u.dataAt).sort().pop() : '';
  const movUps = movList.filter(u => u.dataAt === movAt && u.totalQty != null);
  const m = new Map();
  const row = (o) => {
    const r = m.get(o.code) || { code: o.code, name: o.name || '', codQty: 0, codAmount: null, retQty: 0, retCrit: 0, movQty: 0, shopee: 0, tiktok: 0 };
    if (!r.name && o.name) r.name = o.name;
    m.set(o.code, r);
    return r;
  };
  for (const o of cod ? mergeOffices(cod.groups) : []) { const r = row(o); r.codQty += o.qty; if (o.amount != null) r.codAmount = Math.round(((r.codAmount || 0) + o.amount) * 100) / 100; }
  if (ret) for (const g of ret.groups) {
    if (g.missing || g.invalid) continue;
    for (const o of g.offices) { const r = row(o); r.retQty += o.qty; if (g.group === '8-14' || g.group === '15') r.retCrit += o.qty; }
  }
  for (const u of movUps) for (const o of u.offices || []) row(o).movQty += o.qty;
  if (ship) for (const o of ship.offices) { const r = row(o); r.shopee = o.shopee; r.tiktok = o.tiktok; }
  const rows = [...m.values()].map(r => ({ ...r, total: r.codQty + r.retQty }))
    .sort((a, b) => b.total - a.total || (b.codAmount || 0) - (a.codAmount || 0) || a.code.localeCompare(b.code));
  const crit = ret ? ret.groups.filter(g => (g.group === '8-14' || g.group === '15') && !g.missing && !g.invalid).reduce((s, g) => s + g.qty, 0) : 0;
  return {
    rows,
    cod: cod && { dataAt: cod.dataAt, qty: cod.totalQty, amount: cod.totalAmount, complete: cod.complete, invalid: cod.invalid },
    ret: ret && { dataAt: ret.dataAt, qty: ret.totalQty, crit, complete: ret.complete },
    ship: ship && { dataAt: ship.dataAt, shopee: ship.brands.shopee.qty, tiktok: ship.brands.tiktok.qty, missing: ship.missing },
    mov: movAt ? { dataAt: movAt, qty: movUps.reduce((s, u) => s + u.totalQty, 0) } : null
  };
}