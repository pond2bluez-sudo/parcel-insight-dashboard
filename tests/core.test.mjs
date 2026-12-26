import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPoints, trendRows, daySummary, comparePoints, summarize, extractRecords, parseQuantity, thaiDate, bangkokNow,
  officeComparison, scopeUploads, normalizeGroup, minutesFrom, timeLabel, groupSnapshot, mergeOffices, officeOverview,
  shipperReport, validGroup, provinceOf, groupLabel, comboLabel, areaUploads, nameOffices, splitDb
} from '../public/js/core.mjs';
import { COUNTERS, OFFICE_NAMES, officeName, parentOf, setAreaOffices } from '../public/js/offices.mjs';

const D = '2026-12-21';
const up = (time, qty, extra = {}) => ({ id: time, source: 'upload', category: 'return', group: '1-4', reportDate: D, dataAt: `${D}T${time}`, totalQty: qty, totalAmount: null, offices: [], ...extra });
const sample = [up('16:30', 4500), up('09:00', 10000), up('13:00', 7500), up('10:00', 9000), up('15:00', 6000)]; // out of order on purpose

test('spec example: points sorted by real time, minute precision kept', () => {
  const pts = buildPoints(sample, D);
  assert.deepEqual(pts.map(p => p.label), ['09:00', '10:00', '13:00', '15:00', '16:30']);
  assert.deepEqual(pts.map(p => p.minute), [540, 600, 780, 900, 990]);
});

test('spec example: mode A (previous) diffs, % and rate', () => {
  const rows = trendRows(buildPoints(sample, D), 'previous');
  assert.equal(rows[0].cmp, null);
  const exp = [[1000, 10], [1500, 16.67], [1500, 20], [1500, 25]];
  rows.slice(1).forEach((r, i) => {
    assert.equal(r.cmp.comparable, true);
    assert.equal(-r.cmp.diff, exp[i][0]);
    assert.equal(r.cmp.pctDecrease.toFixed(2), exp[i][1].toFixed(2));
    assert.equal(r.cmp.trend, 'down');
  });
  const last = rows[4].cmp;
  assert.equal(last.minutes, 90);
  assert.equal(last.ratePerHour, 1000);
  assert.equal(rows[4].base.label, '15:00');
  assert.equal(last.pctChange.toFixed(2), '-25.00');
});

test('spec example: day summary 10,000 → 4,500 = −5,500 (55.00%)', () => {
  const s = daySummary(buildPoints(sample, D));
  assert.equal(s.first.qty, 10000);
  assert.equal(s.last.qty, 4500);
  assert.equal(s.cmp.diff, -5500);
  assert.equal(s.cmp.pctDecrease.toFixed(2), '55.00');
  assert.equal(s.uploadsCount, 5);
  assert.equal(s.latest.label, '16:30');
  assert.equal(s.cmp.minutes, 450);
});

test('mode B (first of day) and mode C (custom time)', () => {
  const pts = buildPoints(sample, D);
  const b = trendRows(pts, 'first');
  assert.equal(b[0].isBase, true);
  assert.equal(b[4].cmp.diff, -5500);
  assert.equal(b[2].base.label, '09:00');
  const c = trendRows(pts, 'custom', `${D}T13:00`);
  assert.equal(c[2].cmp, null);
  assert.equal(c[2].isBase, true);
  assert.equal(c[4].cmp.diff, -3000);
  assert.equal(c[4].cmp.pctDecrease.toFixed(2), '40.00');
  assert.equal(c[0].cmp.diff, 2500); // 09:00 vs 13:00 = increase
  assert.equal(c[0].cmp.trend, 'up');
  assert.equal(c[0].cmp.minutes, -240);
});

test('16:45 and several uploads inside one hour stay separate', () => {
  const pts = buildPoints([up('16:30', 4500), up('16:45', 4300), up('16:05', 4700)], D);
  assert.deepEqual(pts.map(p => p.label), ['16:05', '16:30', '16:45']);
  const r = trendRows(pts, 'previous');
  assert.equal(r[2].cmp.minutes, 15);
  assert.equal(r[2].cmp.ratePerHour, 800);
});

test('no data and a single upload', () => {
  const none = daySummary(buildPoints([], D));
  assert.equal(none.first, null);
  assert.match(none.note, /ยังไม่มีข้อมูล/);
  const one = daySummary(buildPoints([up('09:00', 10)], D));
  assert.equal(one.first.qty, 10);
  assert.equal(one.cmp, null);
  assert.match(one.note, /เพียงช่วงเดียว/);
});

test('zero base: show diff, no percentage; zero quantity is valid', () => {
  const pts = buildPoints([up('09:00', 0), up('10:00', 5), up('11:00', 0)], D);
  const r = trendRows(pts, 'previous');
  assert.equal(r[1].cmp.diff, 5);
  assert.equal(r[1].cmp.pctChange, null);
  assert.match(r[1].cmp.reason, /ศูนย์/);
  assert.equal(r[2].cmp.diff, -5);
  assert.equal(r[2].cmp.pctDecrease, 100);
});

test('flat trend', () => {
  const c = comparePoints(...buildPoints([up('09:00', 7), up('09:30', 7)], D).reverse());
  assert.equal(c.trend, 'flat');
  assert.equal(c.pctChange, 0);
});

test('cross-day upload (after midnight) is ordered after the evening', () => {
  const pts = buildPoints([up('23:30', 100), { ...up('00:15', 80), dataAt: '2026-12-22T00:15' }], D);
  assert.deepEqual(pts.map(p => p.label), ['23:30', '00:15 (+1 วัน)']);
  assert.equal(minutesFrom(D, '2026-12-22T00:15'), 1455);
  assert.equal(trendRows(pts, 'previous')[1].cmp.minutes, 45);
  assert.equal(timeLabel('2026-12-22T00:15', D), '00:15 (+1 วัน)');
});

test('categories missing at one time → not comparable, with reason', () => {
  const list = [
    { ...up('09:00', 100), category: 'cod', group: '1' }, { ...up('09:00', 200) },
    { ...up('10:00', 150) }
  ];
  const pts = buildPoints(scopeUploads(list, { category: 'all' }), D);
  assert.equal(pts[0].complete, true);
  assert.equal(pts[1].complete, false);
  const c = comparePoints(pts[1], pts[0]);
  assert.equal(c.comparable, false);
  assert.match(c.reason, /หมวดข้อมูลของสองช่วงไม่ครบเท่ากัน/);
  assert.equal(c.diff, null);
  const s = daySummary(pts);
  assert.equal(s.cmp, null);
  assert.match(s.note, /ข้าม 1 ช่วง/);
});

test('aging groups differ between two times → not comparable', () => {
  const pts = buildPoints([up('09:00', 100), { ...up('10:00', 90), group: '5' }], D);
  const c = comparePoints(pts[1], pts[0]);
  assert.equal(c.comparable, false);
  assert.match(c.reason, /ช่วงวันคงค้างของสองช่วงไม่ตรงกัน/);
});

test('invalid quantity at a point blocks comparison', () => {
  const pts = buildPoints([up('09:00', 100), { ...up('10:00', null), issueSummary: 'ค่าว่าง' }], D);
  assert.equal(pts[1].qty, null);
  const c = comparePoints(pts[1], pts[0]);
  assert.equal(c.comparable, false);
  assert.match(c.reason, /จำนวนชิ้นไม่ถูกต้อง/);
});

test('never sums different times into a whole-day total', () => {
  const s = daySummary(buildPoints(sample, D));
  assert.notEqual(s.last.qty, 10000 + 9000 + 7500 + 6000 + 4500);
  assert.equal(s.last.qty, 4500);
});

test('quantity parsing: blank, negative, text, decimals, commas', () => {
  assert.deepEqual(parseQuantity(null), { ok: false, reason: 'ค่าว่าง' });
  assert.deepEqual(parseQuantity('  '), { ok: false, reason: 'ค่าว่าง' });
  assert.equal(parseQuantity(-3).reason, 'ค่าติดลบ');
  assert.equal(parseQuantity('abc').reason, 'ไม่ใช่ตัวเลข');
  assert.equal(parseQuantity(2.5).reason, 'ไม่ใช่จำนวนเต็ม');
  assert.equal(parseQuantity('2,468').value, 2468);
  assert.equal(parseQuantity(0).value, 0);
});

test('summarize sums จำนวน(ชิ้น), not rows; duplicate offices merged; invalid → no total', () => {
  const matrix = [
    ['ลำดับ', 'รหัสที่ทำการปลายทาง', 'ที่ทำการปลายทาง', 'จำนวน(ชิ้น)', 'จำนวนเงินค้างส่ง(บาท)'],
    [1, '01000', 'A', 16, 800.5], [2, '09999', 'B', 6, 300.25], [3, '01000', 'A', 2, 10], [null, null, 'รวม', 24, 1110.75]
  ];
  const ex = extractRecords(matrix);
  assert.equal(ex.records.length, 3);
  assert.equal(ex.skipped.length, 1);
  const s = summarize(ex.records, { category: 'cod', hasAmount: true });
  assert.equal(s.totalQty, 24);
  assert.equal(s.totalAmount, 1110.75);
  assert.equal(s.offices.length, 2);
  assert.equal(s.offices[0].code, '01000'); // leading zero kept
  assert.equal(s.offices[0].qty, 18);
  assert.deepEqual(s.duplicates, ['01000']);
  const bad = summarize([{ line: 2, code: '1', qty: '' }, { line: 3, code: '2', qty: -1 }, { line: 4, code: '3', qty: 'x' }, { line: 5, code: '4', qty: 4 }], { category: 'return' });
  assert.equal(bad.valid, false);
  assert.equal(bad.totalQty, null);
  assert.deepEqual(bad.issues.map(i => i.reason), ['ค่าว่าง', 'ค่าติดลบ', 'ไม่ใช่ตัวเลข']);
  assert.equal(summarize([{ code: '1', qty: 9 }], { category: 'return', mode: 'rowcount' }).valid, false);
  const mv = summarize([{ code: '1' }, { code: '1' }, { code: '2' }], { category: 'movement', mode: 'rowcount' });
  assert.equal(mv.totalQty, 3);
});

test('office comparison: changes, new offices, and offices not found (not zero)', () => {
  const o = (code, qty) => ({ code, name: code, qty, amount: null });
  const a = up('09:00', 30, { offices: [o('A', 20), o('B', 10)] });
  const b = up('10:00', 25, { offices: [o('A', 15), o('C', 10)] });
  const [p0, p1] = buildPoints([a, b], D);
  const r = officeComparison(p1, p0, comparePoints(p1, p0));
  assert.equal(r.rows[0].code, 'A');
  assert.equal(r.rows[0].diff, -5);
  assert.equal(r.rows[0].pct, -25);
  assert.equal(r.rows.find(x => x.code === 'C').status, 'new');
  assert.equal(r.gone.length, 1);
  assert.equal(r.gone[0].status, 'gone');
  assert.equal(r.gone[0].qty, 10); // keeps base qty, never shown as 0
});

test('Thai date, Bangkok clock and legacy group names', () => {
  assert.equal(thaiDate('2026-12-21'), '21 ธันวาคม 2569');
  assert.deepEqual(bangkokNow(new Date('2026-12-21T09:30:00Z')), { date: '2026-12-21', time: '16:30', dateTime: '2026-12-21T16:30' });
  assert.equal(bangkokNow(new Date('2026-12-21T17:10:00Z')).date, '2026-12-22');
  assert.equal(normalizeGroup('cod', 'คงค้าง 2-4 วัน'), '2-4');
  assert.equal(normalizeGroup('return', 'คงค้าง 8-14 วัน'), '8-14');
  assert.equal(normalizeGroup('return', 'อื่นๆ'), '');
});

test('groupSnapshot: latest time per category, groups at that time only, money kept separate', () => {
  const cod = (time, group, qty, amount, offices = []) => up(time, qty, { category: 'cod', group, totalAmount: amount, offices });
  const list = [
    cod('09:00', '1', 50, 1000.5), cod('09:00', '2-4', 20, 400),
    cod('16:30', '1', 30, 600.25, [{ code: 'T1', name: 'A', qty: 20, amount: 400.25 }, { code: 'T2', name: 'B', qty: 10, amount: 200 }]),
    cod('16:30', '2-4', 10, 300, [{ code: 'T1', name: 'A', qty: 10, amount: 300 }]),
    cod('16:30', '5', 0, 0),
    up('16:45', 99) // return, other category
  ];
  const s = groupSnapshot(list, 'cod');
  assert.equal(s.dataAt, `${D}T16:30`);
  assert.equal(s.totalQty, 40);
  assert.equal(s.totalAmount, 900.25);
  assert.equal(s.complete, true);
  assert.deepEqual(s.groups.map(g => g.qty), [30, 10, 0]);
  const at9 = groupSnapshot(list, 'cod', `${D}T12:00`);
  assert.equal(at9.dataAt, `${D}T09:00`);
  assert.equal(at9.totalQty, 70);
  assert.deepEqual(at9.missing, ['5']);
  assert.equal(at9.complete, false);
  const m = mergeOffices(s.groups).sort((a, b) => b.amount - a.amount);
  assert.deepEqual(m.map(o => [o.code, o.qty, o.amount]), [['T1', 30, 700.25], ['T2', 10, 200]]);
  assert.equal(groupSnapshot(list, 'movement'), null);
  const bad = groupSnapshot([up('10:00', null, { group: '5' }), up('10:00', 7)], 'return');
  assert.deepEqual(bad.invalid, ['5']);
  assert.equal(bad.totalQty, 7);
});
test('officeOverview: COD pieces+money and Return pieces per office, each at its own latest time', () => {
  const o = (code, qty, amount) => ({ code, name: 'N' + code, qty, amount: amount ?? null });
  const list = [
    up('09:00', 5, { category: 'cod', group: '1', totalAmount: 50, offices: [o('A', 5, 50)] }),
    up('16:30', 3, { category: 'cod', group: '1', totalAmount: 30.5, offices: [o('A', 2, 20.25), o('B', 1, 10.25)] }),
    up('16:30', 4, { category: 'cod', group: '2-4', totalAmount: 40, offices: [o('A', 4, 40)] }),
    up('16:00', 10, { group: '1-4', offices: [o('A', 6), o('C', 4)] }),
    up('16:00', 2, { group: '15', offices: [o('C', 2)] }),
    up('15:00', 7, { category: 'movement', group: '', offices: [o('B', 7)] })
  ];
  const v = officeOverview(list);
  assert.equal(v.cod.qty, 7); assert.equal(v.cod.amount, 70.5); assert.equal(v.cod.dataAt, `${D}T16:30`);
  assert.equal(v.ret.qty, 12); assert.equal(v.ret.crit, 2);
  assert.equal(v.mov.qty, 7);
  const A = v.rows.find(r => r.code === 'A'), C = v.rows.find(r => r.code === 'C');
  assert.deepEqual([A.codQty, A.codAmount, A.retQty, A.retCrit, A.total], [6, 60.25, 6, 0, 12]);
  assert.deepEqual([C.codQty, C.codAmount, C.retQty, C.retCrit], [0, null, 6, 2]);
  assert.equal(v.rows[0].code, 'A');
  assert.equal(officeOverview(list, `${D}T10:00`).cod.qty, 5);
});
test('Shopee / TikTok report: brands, own latest set per customer code, province grouping', () => {
  const o = (code, qty, name = 'N' + code) => ({ code, name, qty, amount: null });
  const set = (time, group, offices, extra = {}) => up(time, offices.reduce((s, x) => s + x.qty, 0), { category: 'movement', group, offices, ...extra });
  const list = [
    set('08:00', '89759', [o('57130', 99)]),                          // replaced by the 09:00 set, never added
    set('09:00', '89759', [o('57130', 30), o('57701', 50, 'DB ทดสอบ'), o('50704', 16)]),
    set('09:05', '191226', [o('57130', 4), o('58130', 2)]),
    set('09:10', '191227', [o('57130', 6), o('99999', 1)]),
    up('09:30', 500)                                                   // Return, other category
  ];
  const r = shipperReport(list);
  assert.equal(r.brands.shopee.qty, 96);
  assert.equal(r.brands.tiktok.qty, 13);                               // 191226 + 191227
  assert.equal(r.total, 109);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.brands.tiktok.offices.map(x => [x.code, x.qty]), [['57130', 10], ['58130', 2], ['99999', 1]]);
  assert.deepEqual(r.brands.shopee.offices.map(x => x.code), ['57701', '57130', '50704']);
  assert.deepEqual(r.provinces.filter(p => p.offices.length).map(p => [p.name, p.shopee, p.tiktok, p.total]), [['ปจ.เชียงใหม่', 16, 0, 16], ['ปจ.เชียงราย', 80, 10, 90], ['ปจ.แม่ฮ่องสอน', 0, 2, 2], ['ไม่พบสังกัด', 0, 1, 1]]);
  assert.equal(r.provinces.length, 10);                                // nine province offices and the unknown code
  assert.equal(r.provinces.reduce((s, p) => s + p.listed, 0), 136);
  assert.equal(r.brands.shopee.offices[1].name, 'แม่สาย');              // name from the office list
  const cr = r.provinces.find(p => p.name === 'ปจ.เชียงราย');
  assert.deepEqual([cr.listed, cr.offices.length, cr.idle.length], [25, 2, 24 + 9]); // 57701 is a delivery centre, not on the list; 9 service counters are listed with the offices
  assert.equal(r.provinces.reduce((s, p) => s + p.total, 0), r.total);

  const early = shipperReport(list, D + 'T08:30');
  assert.equal(early.brands.shopee.qty, 99);
  assert.equal(early.brands.tiktok.qty, null);                         // no file is not zero
  assert.equal(early.missing.length, 2);
  assert.equal(shipperReport([set('09:00', '', [o('1', 7)])]), null);  // old sets carry no customer code

  const v = officeOverview(list);
  assert.deepEqual([v.ship.shopee, v.ship.tiktok, v.mov], [96, 13, null]);
  const row = v.rows.find(x => x.code === '57130');
  assert.deepEqual([row.shopee, row.tiktok, row.total], [30, 10, 0]);  // shown beside COD / Return, not added
});

test('province and customer-code labels', () => {
  assert.equal(provinceOf('57701'), 'ปจ.เชียงราย');
  assert.equal(provinceOf('53000'), 'ปจ.อุตรดิตถ์');
  assert.equal(provinceOf('5770'), 'ไม่พบสังกัด');
  assert.equal(provinceOf(''), 'ไม่พบสังกัด');
  assert.equal(groupLabel('89759'), 'Shopee 89759');
  assert.equal(comboLabel('movement|191226'), 'TikTok 191226 DropOff');
  assert.equal(comboLabel('return|1-4'), 'Return 1–4 วัน');
});

test('Shopee / TikTok parcels to send back: own report, never in the backlog', () => {
  const set = (time, group, code, qty) => up(time, qty, { category: 'movement', group, offices: [{ code, name: 'N' + code, qty, amount: null }] });
  const list = [set('09:00', '89759', '52000', 20), set('09:00', 'R89759', '52000', 4), set('09:00', 'R191226', '50240', 3), set('09:20', 'R191226', '50240', 2)];
  const r = shipperReport(list);
  assert.deepEqual([r.total, r.brands.shopee.qty, r.brands.tiktok.qty], [20, 20, null]);
  assert.deepEqual([r.returns.total, r.returns.brands.shopee.qty, r.returns.brands.tiktok.qty], [6, 4, 2]);
  assert.deepEqual(r.returns.offices.map(o => [o.name, o.province, o.total]), [['ลำปาง', 'ปจ.ลำปาง', 4], ['ฮอด', 'ปจ.เชียงใหม่', 2]]);
  assert.equal(r.returns.missing.length, 1);
  assert.deepEqual([r.invalid, r.returns.invalid], [[], []]);           // no file is not a fault
  assert.deepEqual(shipperReport([...list, set('09:30', '191226', '50240', null)]).invalid, ['TikTok 191226 DropOff']); // a file without a usable total is
  assert.deepEqual(scopeUploads(list, { category: 'movement' }).map(u => u.group), ['89759']);
  assert.equal(buildPoints(scopeUploads(list, { category: 'movement' }), D).length, 1);
  const only = shipperReport(list.slice(1));                           // only files to send back that day
  assert.deepEqual([only.total, only.returns.total], [null, 6]);
  assert.equal(officeOverview(list.slice(1)).ship, null);
  assert.equal(officeOverview(list.slice(1)).mov, null);
  assert.equal(validGroup('movement', 'R191227'), true);
  assert.equal(validGroup('movement', 'R1'), false);
  assert.equal(groupLabel('R191227'), 'TikTok 191227 PickUp (ต้องส่งคืน)');
});

test('Shopee / TikTok: the same file saved under two codes is flagged', () => {
  const set = (group, qtys) => up('09:00', qtys.reduce((a, b) => a + b, 0), { category: 'movement', group, offices: qtys.map((qty, i) => ({ code: String(57100 + i * 10), name: '', qty, amount: null })) });
  assert.deepEqual(shipperReport([set('89759', [5, 4, 3]), set('191226', [5, 4, 3])]).repeated, [{ a: '89759', b: '191226', qty: 12 }]);
  assert.equal(shipperReport([set('191226', [5, 4, 3]), set('R191226', [5, 4, 3])]).repeated.length, 1);
  assert.deepEqual(shipperReport([set('89759', [5, 4, 3]), set('191226', [5, 4, 2])]).repeated, []);
  assert.deepEqual(shipperReport([set('89759', [1]), set('191226', [1])]).repeated, []); // too few offices to tell
});

test('Shopee / TikTok: province offices come in postcode order', () => {
  const r = shipperReport([up('09:00', 10, { category: 'movement', group: '89759', offices: [{ code: '58110', name: '', qty: 9, amount: null }, { code: '50270', name: '', qty: 1, amount: null }] })]);
  assert.deepEqual(r.provinces.map(p => p.prefix), ['50', '51', '52', '53', '54', '55', '56', '57', '58']);
  assert.deepEqual(r.provinces.slice(0, 9).map(p => p.name), ['ปจ.เชียงใหม่', 'ปจ.ลำพูน', 'ปจ.ลำปาง', 'ปจ.อุตรดิตถ์', 'ปจ.แพร่', 'ปจ.น่าน', 'ปจ.พะเยา', 'ปจ.เชียงราย', 'ปจ.แม่ฮ่องสอน']);
});

test('service counters (คปณ. 00xxx) belong to the office that supervises them', () => {
  assert.equal(COUNTERS.size, 25);
  for (const c of COUNTERS.values()) assert.ok(OFFICE_NAMES.has(c.parentCode) && !c.parentCode.startsWith('00'), c.code);
  assert.deepEqual([parentOf('00052'), parentOf('00446'), parentOf('00060'), parentOf('57130')], ['ปณ.แม่สาย', 'ปณ.เชียงคำ', 'ปจ.ลำพูน', '']);
  assert.deepEqual(['00052', '00446', '00395', '00111', '00999'].map(provinceOf), ['ปจ.เชียงราย', 'ปจ.พะเยา', 'ปจ.น่าน', 'ปจ.ลำปาง', 'ไม่พบสังกัด']);

  const set = (group, code, qty) => up('09:00', qty, { category: 'movement', group, offices: [{ code, name: '', qty, amount: null }] });
  const r = shipperReport([set('89759', '00052', 5), set('R191227', '00446', 2)]);
  const cr = r.provinces.find(p => p.name === 'ปจ.เชียงราย');
  assert.deepEqual([cr.total, cr.listed, cr.counters], [5, 25, 9]);
  assert.deepEqual([cr.offices[0].name, r.returns.offices[0].province], ['คปณ.ตลาดดอยเวา', 'ปจ.พะเยา']);
  assert.ok(!r.provinces.some(p => p.name === 'ไม่พบสังกัด'));
});

test('a counter code that lost its leading zeros in Excel is restored; other codes are kept as written', () => {
  const s = summarize([{ line: 2, code: '52', name: 'ก', qty: 3 }, { line: 3, code: '00052', name: 'ก', qty: 4 }, { line: 4, code: '53', name: 'ข', qty: 1 }, { line: 5, code: '57130', name: 'ค', qty: 2 }], { category: 'movement' });
  assert.deepEqual(s.offices.map(o => [o.code, o.qty]), [['00052', 7], ['57130', 2], ['53', 1]]);
  assert.equal(s.totalQty, 10);
});

/* ---------- menus of ปจ.เชียงใหม่ ---------- */
test('area: 50xxx and the listed counters, other provinces left out, totals are its own', () => {
  const set = { category: 'cod', group: '1', dataAt: '2026-12-25T09:00', reportDate: '2026-12-25', totalQty: 150, totalAmount: 1500.3, officeCount: 5,
    offices: [{ code: '50000', name: 'ก', qty: 10, amount: 100.1 }, { code: '51000', name: 'ข', qty: 100, amount: 1000 }, { code: '00187', name: 'ค', qty: 5, amount: 50.1 }, { code: '00052', name: 'ง', qty: 30, amount: 300 }, { code: '00777', name: 'จ', qty: 5, amount: 50.1 }] };
  const cut = () => { const [u] = areaUploads([set]); return [u.offices.map(o => o.code).join(), u.totalQty, u.totalAmount, u.officeCount]; };
  assert.deepEqual(cut(), ['50000,00187', 15, 150.2, 2]);
  setAreaOffices([{ code: '00777', name: 'จ' }, { code: '51000', name: 'ข' }]); // a code of another province office keeps its place
  try { assert.deepEqual(cut(), ['50000,00187,00777', 20, 200.3, 3]); assert.equal(provinceOf('51000'), 'ปจ.ลำพูน'); } finally { setAreaOffices([]); }
  setAreaOffices([], [{ code: '50000', name: '', hidden: true }]); // deleted from the menus of the area: not counted there, still counted for the region
  try { assert.deepEqual(cut(), ['00187', 5, 50.1, 1]); assert.equal(provinceOf('50000'), 'ปจ.เชียงใหม่'); } finally { setAreaOffices([]); }
  assert.deepEqual(cut(), ['50000,00187', 15, 150.2, 2]);
  assert.equal(set.totalQty, 150); assert.equal(set.offices.length, 5);
  for (const c of ['00174', '00187', '00263', '00292', '00258', '00337', '00443', '00445', '00152']) assert.equal(provinceOf(c), 'ปจ.เชียงใหม่', c);
});
test('area: names given by the admin go before the lists and the report data; figures stay', () => {
  const D = '2026-12-25', sets = [
    { category: 'movement', group: '89759', dataAt: D + 'T08:00', reportDate: D, totalQty: 12, totalAmount: null, offices: [{ code: '50000', name: 'เชียงใหม่', qty: 7 }, { code: '00777', name: 'เดิม', qty: 5 }] },
    { category: 'return', group: '5', dataAt: D + 'T08:00', reportDate: D, totalQty: 3, totalAmount: null, offices: [{ code: '51000', name: 'ลำพูน', qty: 3 }] }];
  assert.equal(nameOffices(sets)[0], sets[0]); // nothing given: the same sets
  setAreaOffices([{ code: '00777', name: 'ชื่อที่เพิ่ม' }], [{ code: '50000', name: 'ชื่อใหม่' }, { code: '50110', name: 'ฝางใหม่' }, { code: '50140', name: '', hidden: true }]);
  try {
    const [a, b] = nameOffices(sets);
    assert.deepEqual(a.offices, [{ code: '50000', name: 'ชื่อใหม่', qty: 7 }, { code: '00777', name: 'ชื่อที่เพิ่ม', qty: 5 }]); assert.equal(b, sets[1]);
    assert.equal(sets[0].offices[0].name, 'เชียงใหม่'); assert.equal(officeName('50140'), OFFICE_NAMES.get('50140'));
    const of = area => shipperReport(sets, '', area).provinces.find(p => p.name === 'ปจ.เชียงใหม่'), whole = of(false), own = of(true);
    assert.deepEqual(whole.offices.map(o => [o.name, o.total]), [['ชื่อใหม่', 7], ['ชื่อที่เพิ่ม', 5]]);
    assert.equal(whole.idle.find(o => o.code === '50110').name, 'ฝางใหม่');
    assert.ok(whole.idle.some(o => o.code === '50140')); assert.ok(!own.idle.some(o => o.code === '50140')); assert.equal(whole.listed - own.listed, 1); assert.equal(whole.total, own.total);
  } finally { setAreaOffices([]); }
});
test('area: an unusable total stays unusable, and a set without its offices is a true 0', () => {
  const [bad, none] = areaUploads([{ totalQty: null, totalAmount: null, offices: [] }, { totalQty: 9, totalAmount: null, offices: [{ code: '57000', qty: 9 }] }]);
  assert.deepEqual([bad.totalQty, none.totalQty, none.totalAmount], [null, 0, null]);
});

/* ---------- COD of เชียงใหม่: DB 2, DB 3 and DB 4 apart ---------- */
const DB2 = 'DB 2 (แม่เหี้ยะ)', DB4 = 'ที่ทำการนำจ่าย เชียงใหม่ DB4 (พระสิงห์)';
const figures = u => u.offices.map(o => [o.code, o.qty, o.amount]);
test('COD rows of 50000 are shown as DB 2, DB 3, DB 4 by name; the saved set keeps the codes of QMS', () => {
  const s = summarize([[DB2, 4, 100.1], ['เชียงใหม่', 3, 50], [DB4, 2, 20.2], [DB2, 1, 0.1]].map(([name, qty, amount], i) => ({ line: i + 2, code: '50000', name, qty, amount })), { category: 'cod', hasAmount: true });
  assert.deepEqual(figures(s), [['50000', 10, 170.4]]);
  const set = { ...s, category: 'cod' }, before = JSON.stringify(set), [u] = splitDb([set]);
  assert.deepEqual(figures(u), [['50702', 5, 100.2], ['50000', 3, 50], ['50704', 2, 20.2]]);
  assert.deepEqual(u.offices.map(o => o.name), [DB2, 'เชียงใหม่', DB4]);
  assert.equal(u.totalQty, 10); assert.equal(u.totalAmount, 170.4); assert.equal(u.officeCount, 3);
  assert.equal(JSON.stringify(set), before);
  assert.deepEqual(figures(areaUploads([u])[0]), figures(u));
});
test('COD of 50000: one row goes by its name, an older set of several rows says it holds every DB', () => {
  const cod = o => splitDb([{ category: 'cod', totalQty: 9, offices: [{ code: '50000', name: DB2, qty: 9, amount: 90, ...o }] }])[0].offices[0];
  assert.equal(cod({ lines: 1 }).code, '50702');
  assert.deepEqual([cod({ lines: 3 }).code, cod({ lines: 3 }).name], ['50000', 'เชียงใหม่ (COD รวมทุก DB)']);
  const twice = summarize([{ code: '50000', name: DB2, qty: 1, amount: 1 }, { code: '50000', name: DB2, qty: 2, amount: 2 }], { category: 'cod', hasAmount: true });
  assert.deepEqual(figures(splitDb([{ ...twice, category: 'cod' }])[0]), [['50702', 3, 3]]);
  const ret = { category: 'return', offices: [{ code: '50000', name: 'เชียงใหม่', qty: 1, lines: 2 }] };
  assert.equal(splitDb([ret])[0], ret);
});
