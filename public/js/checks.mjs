// Checks on an uploaded file before it is saved: repeated data, wrong file or slot, wrong day, other region, missing rows.
// Pure functions, used by the upload page and (repeated data) by the server.
import { CATEGORIES, comboLabel, comboOf, fmtInt, isDate, isDateTime, minutesBetween, provinceOf, NO_PROVINCE, thaiDate, timeLabel } from './core.mjs';

export const setKey = u => `${comboOf(u)}|${u.reportDate}|${u.dataAt}`;
const officePrint = list => JSON.stringify((list || []).map(o => [o.code, o.qty]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
const setName = u => `${comboLabel(comboOf(u))} วันที่ ${thaiDate(u.reportDate, true)} เวลา ${timeLabel(u.dataAt, u.reportDate)} น.`;

/**
 * Do two sets hold the same pieces at every office? '' | 'note' | 'confirm'.
 * A few offices can match by chance, and a small set may really stay unchanged until the next round.
 */
export function duplicateLevel(a, b) {
  const n = (a.offices || []).length;
  if (!n || n !== (b.offices || []).length) return '';
  if (a.totalAmount != null && b.totalAmount != null && a.totalAmount !== b.totalAmount) return '';
  if (officePrint(a.offices) !== officePrint(b.offices)) return '';
  return n >= (comboOf(a) === comboOf(b) ? 10 : 3) ? 'confirm' : 'note';
}
/** Saved sets that repeat each other: [[first, second]] */
export function duplicatePairs(uploads) {
  const same = (a, b) => comboOf(a) === comboOf(b) && (byExtension(a) || byExtension(b)); // the extension read the same report again and the figures had not moved: no file was mixed up
  const list = uploads.filter(u => u.source === 'upload'), out = [];
  list.forEach((a, i) => list.slice(i + 1).forEach(b => { if (!same(a, b) && duplicateLevel(a, b) === 'confirm') out.push([a, b]); }));
  return out;
}

const byExtension = u => /^QMS อัตโนมัติ/.test(u.fileName || '');
/** Return read by the extension and Return from a file, within 3 hours, that are too far apart to be the same choice of reasons. Only day ranges both have are added up. */
export function basisGap(uploads) {
  const rounds = new Map();
  for (const u of uploads) if (u.category === 'return' && u.source === 'upload' && u.totalQty != null) { const k = (byExtension(u) ? 'a' : 'f') + u.dataAt; if (!rounds.has(k)) rounds.set(k, { at: u.dataAt, auto: byExtension(u), of: new Map() }); rounds.get(k).of.set(u.group, u.totalQty); }
  const list = [...rounds.values()].sort((a, b) => (a.at < b.at ? 1 : -1));
  for (const f of list.filter(r => !r.auto)) for (const a of list.filter(r => r.auto && Math.abs(minutesBetween(f.at, r.at)) <= 180).reverse()) {
    const both = [...f.of.keys()].filter(g => a.of.has(g)), file = both.reduce((s, g) => s + f.of.get(g), 0), auto = both.reduce((s, g) => s + a.of.get(g), 0);
    if (Math.abs(file - auto) >= 500 && Math.max(file, auto) >= 1.5 * Math.min(file, auto)) return { fileAt: f.at, autoAt: a.at, file, auto };
  }
  return null;
}

/** What the file name says: report date, download time, which system exported it, and the kind of work. */
export function nameFacts(name) {
  const n = String(name || '').toLowerCase();
  const d = n.match(/(?:^|\D)(\d{1,2})-(\d{1,2})-(25\d{2})(?!\d)/);
  const date = d ? `${d[3] - 543}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : '';
  const s = n.match(/(20\d{2}-\d{2}-\d{2})t(\d{2})(\d{2})\d{2}/); // "Tracking - 2026-12-23T083658.481.xlsx"
  const stamp = s ? `${s[1]}T${s[2]}:${s[3]}` : '';
  return {
    date: isDate(date) ? date : '', stamp: isDateTime(stamp) ? stamp : '',
    system: /e-?parcel/.test(n) ? 'eparcel' : /tracking/.test(n) ? 'tracking' : '',
    kind: /shopee|tiktok|89759|19122[67]/.test(n) ? 'movement' : /cod/.test(n) ? 'cod' : /return|ตีกลับ/.test(n) ? 'return' : ''
  };
}

/** 0 = the same pieces at every office, 1 = nothing in common. */
export function setDistance(a, b) {
  const left = new Map((a.offices || []).map(o => [o.code, o.qty]));
  let diff = 0, total = 0;
  for (const o of b.offices || []) { diff += Math.abs((left.get(o.code) || 0) - o.qty); total += o.qty + (left.get(o.code) || 0); left.delete(o.code); }
  for (const q of left.values()) { diff += q; total += q; }
  return total ? diff / total : 0;
}

/**
 * item: { category, group, namedGroup, reportDate, dataAt, fileName, modifiedAt, hasAmount, rows, seq, statedTotal, offices, totalQty, totalAmount, repeatedCodes }
 * saved: stored sets of this day and the days before; queued: the other files waiting; found: repeats reported by the server; now: 'YYYY-MM-DDTHH:MM'.
 * Returns { areas: [{ key, label, state, notes: [{ level, text }] }], confirm: [text], repeats: [key], signature }.
 * Levels: 'confirm' must be ticked before saving, 'note' is shown only, 'na' could not be checked.
 */
export function checkFile(item, { saved = [], queued = [], found = [], now = '' } = {}) {
  const areas = [], repeats = [];
  const area = (key, label) => { const a = { key, label, notes: [] }; a.add = (level, text) => a.notes.push({ level, text }); areas.push(a); return a; };
  const facts = nameFacts(item.fileName), me = setKey(item), cat = CATEGORIES[item.category];
  const stored = saved.filter(u => u.source === 'upload');

  const dup = area('duplicate', 'ข้อมูลซ้ำ');
  const seen = new Set();
  const repeat = (u, level, where) => {
    const key = setKey(u);
    if (seen.has(key + where)) return;
    seen.add(key + where);
    if (level === 'confirm') repeats.push(key);
    dup.add(level, `ข้อมูลเหมือนกับ${where}${setName(u)} ทุกที่ทำการ (${fmtInt(item.totalQty)} ชิ้น ${fmtInt(item.offices.length)} แห่ง)${level === 'confirm' ? (comboOf(u) === comboOf(item) ? ' — อาจเป็นไฟล์รอบเก่า' : ' — อาจเป็นไฟล์เดียวกันที่ใส่ผิดช่อง') : ''}`);
  };
  for (const u of queued) { const level = duplicateLevel(item, u); if (level) repeat(u, level, 'ไฟล์ที่รอบันทึกของ '); }
  for (const u of stored) {
    const level = duplicateLevel(item, u);
    if (!level) continue;
    if (setKey(u) === me) dup.add('note', 'ข้อมูลเหมือนกับชุดเดิมที่เวลานี้ทุกที่ทำการ ไม่จำเป็นต้องแทนที่');
    else repeat(u, level, 'ชุดที่บันทึกแล้ว: ');
  }
  for (const u of found) repeat(u, 'confirm', 'ชุดที่บันทึกแล้ว: ');

  const slot = area('slot', 'ประเภทและช่อง');
  if (cat.money && !item.hasAmount) slot.add('confirm', 'ไฟล์ COD ต้องมีคอลัมน์จำนวนเงินค้างส่ง แต่ไฟล์นี้ไม่มี — อาจเป็นไฟล์ Return หรือ Shopee / TikTok');
  if (!cat.money && item.hasAmount) slot.add('confirm', `ไฟล์นี้มีคอลัมน์จำนวนเงินค้างส่ง — อาจเป็นไฟล์ COD ไม่ใช่ ${cat.label}`);
  if (facts.system === 'eparcel' && item.category !== 'movement') slot.add('confirm', `ชื่อไฟล์เป็น e-Parcel Dashboard ซึ่งใช้กับ Shopee / TikTok แต่กำลังบันทึกเป็น ${cat.label}`);
  else if (facts.system === 'tracking' && item.category === 'movement') slot.add('confirm', 'ชื่อไฟล์เป็น Tracking ซึ่งใช้กับ COD / Return แต่กำลังบันทึกเป็น Shopee / TikTok');
  else if (facts.kind && facts.kind !== item.category) slot.add('confirm', `ชื่อไฟล์ระบุ ${CATEGORIES[facts.kind].label} แต่กำลังบันทึกเป็น ${cat.label}`);
  const label = g => comboLabel(`${item.category}|${g}`);
  if (item.namedGroup && item.group && item.namedGroup !== item.group && item.namedGroup !== item.group.replace(/^R/, '')) slot.add('confirm', `ชื่อไฟล์ระบุ ${label(item.namedGroup)} แต่กำลังบันทึกเป็น ${label(item.group)}`);
  if (item.group && isDateTime(item.dataAt)) {
    const last = new Map(); // latest earlier round of each group of this kind of work
    for (const u of stored) if (u.category === item.category && u.group && u.dataAt < item.dataAt && !(last.get(u.group)?.dataAt > u.dataAt)) last.set(u.group, u);
    const own = last.get(item.group), d = own ? setDistance(item, own) : null;
    const [near] = [...last.values()].filter(u => u.group !== item.group).map(u => ({ u, d: setDistance(item, u) })).sort((a, b) => a.d - b.d);
    // Limits measured on real rounds of 21-23 Dec 2026: no correct file was flagged.
    if (near && !dup.notes.length && (own ? near.d < d * 0.6 && d - near.d > 0.15 : near.d < 0.15)) slot.add('confirm', `ข้อมูลใกล้เคียงกับ ${setName(near.u)} มากกว่า${own ? 'รอบก่อนของ ' : ' '}${label(item.group)} — อาจเลือกผิดช่อง`);
    else if (!own) slot.add('na', item.category === 'movement' ? `ในไฟล์ไม่มีรหัสลูกค้า และยังไม่มีรอบก่อนของ ${label(item.group)} ให้เทียบ — กรุณาตรวจด้วยตนเองว่าเลือกไฟล์ถูกช่อง` : `ในไฟล์ไม่ได้ระบุช่วงวันคงค้าง และยังไม่มีรอบก่อนของ ${label(item.group)} ให้เทียบ — กรุณาตรวจด้วยตนเอง`);
    else if (near ? d >= near.d * 0.5 : d > 0.5) slot.add('na', near ? `ข้อมูลใกล้เคียงกับรอบก่อนของ ${label(near.u.group)} ด้วย ระบบแยกช่องได้ไม่ชัดเจน — กรุณาตรวจด้วยตนเองว่าเป็นไฟล์ของ ${label(item.group)}` : `ข้อมูลต่างจากรอบก่อนของ ${label(item.group)} มาก — กรุณาตรวจด้วยตนเองว่าเลือกไฟล์ถูกช่อง`);
    if (own && Math.abs(own.totalQty - item.totalQty) >= 100 && (item.totalQty > own.totalQty * 3 || item.totalQty * 3 < own.totalQty)) slot.add('note', `ยอดต่างจากรอบก่อนมาก: ${fmtInt(own.totalQty)} → ${fmtInt(item.totalQty)} ชิ้น (เทียบกับ ${setName(own)})`);
  }

  const when = area('time', 'วันที่และเวลา');
  if (isDate(item.reportDate) && isDateTime(item.dataAt)) {
    if (now && item.dataAt > now) when.add('confirm', 'เวลาของชุดข้อมูลอยู่ในอนาคต');
    if (facts.date && facts.date !== item.reportDate) when.add('confirm', `ชื่อไฟล์ระบุวันที่ ${thaiDate(facts.date)} แต่กำลังบันทึกเป็นวันที่ ${thaiDate(item.reportDate)}`);
    if (facts.stamp && Math.abs(minutesBetween(facts.stamp, item.dataAt)) > 60) when.add('confirm', `ชื่อไฟล์ระบุเวลาดาวน์โหลด ${thaiDate(facts.stamp.slice(0, 10), true)} ${facts.stamp.slice(11)} น. แต่ตั้งเวลาข้อมูลเป็น ${thaiDate(item.dataAt.slice(0, 10), true)} ${item.dataAt.slice(11)} น.`);
    else if (!facts.stamp && item.modifiedAt) {
      if (item.modifiedAt.slice(0, 10) < item.reportDate) when.add('confirm', `ไฟล์นี้บันทึกลงเครื่องเมื่อ ${thaiDate(item.modifiedAt.slice(0, 10), true)} ก่อนวันที่รายงาน — อาจเป็นไฟล์เก่า`);
      else if (minutesBetween(item.modifiedAt, item.dataAt) > 60) when.add('note', `ไฟล์นี้บันทึกลงเครื่องเมื่อ ${item.modifiedAt.slice(11)} น. ก่อนเวลาข้อมูลที่ตั้งไว้เกิน 1 ชั่วโมง`);
    }
  }

  const region = area('region', 'ที่ทำการในเขต 5');
  const outside = item.offices.filter(o => provinceOf(o.code) === NO_PROVINCE);
  if (outside.length) region.add(outside.length >= item.offices.length * 0.2 ? 'confirm' : 'note', `พบรหัสที่ไม่อยู่ในเขต 5 จำนวน ${fmtInt(outside.length)} จาก ${fmtInt(item.offices.length)} แห่ง: ${outside.slice(0, 5).map(o => o.code).join(', ')}${outside.length > 5 ? ' …' : ''}`);

  const rows = area('rows', 'ความครบถ้วน');
  const seq = item.seq || [];
  if (seq.length >= 3 && seq.every(Number.isInteger) && (Math.max(...seq) !== item.rows || new Set(seq).size !== seq.length)) rows.add('confirm', `ลำดับสุดท้ายในไฟล์คือ ${fmtInt(Math.max(...seq))} แต่พบ ${fmtInt(item.rows)} แถว — อาจมีแถวหายหรือซ้ำ`);
  if (Number.isFinite(item.statedTotal) && item.statedTotal !== item.totalQty) rows.add('confirm', `แถวยอดรวมในไฟล์คือ ${fmtInt(item.statedTotal)} ชิ้น แต่รวมทุกแถวได้ ${fmtInt(item.totalQty)} ชิ้น`);
  if (item.repeatedCodes) rows.add('note', `พบที่ทำการซ้ำในไฟล์ ${fmtInt(item.repeatedCodes)} รหัส — รวมยอดของรหัสเดียวกันแล้ว`);

  const confirm = areas.flatMap(a => a.notes.filter(n => n.level === 'confirm').map(n => n.text));
  return {
    areas: areas.map(({ key, label, notes }) => ({ key, label, notes, state: ['confirm', 'na', 'note'].find(l => notes.some(n => n.level === l)) || 'ok' })),
    confirm, repeats, signature: confirm.join('\n')
  };
}
