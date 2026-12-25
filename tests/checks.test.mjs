// Checks on uploaded files. All data here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFile, duplicateLevel, duplicatePairs, nameFacts, setKey, basisGap } from '../public/js/checks.mjs';

const CODES = Array.from({ length: 12 }, (_, i) => String(50100 + i * 10));
const offices = (f, n = 12) => CODES.slice(0, n).map((code, i) => ({ code, name: '', qty: f(i), amount: null }));
const set = (category, group, dataAt, list, more = {}) => ({ source: 'upload', category, group, reportDate: dataAt.slice(0, 10), dataAt, offices: list, totalQty: list.reduce((s, o) => s + o.qty, 0), totalAmount: null, ...more });
const file = (s, more = {}) => ({ ...s, fileName: '', modifiedAt: '', hasAmount: s.category === 'cod', rows: s.offices.length, seq: s.offices.map((_, i) => i + 1), statedTotal: null, repeatedCodes: 0, ...more });
const state = (r, key) => r.areas.find(a => a.key === key).state;
const A = offices(i => i + 1), B = offices(i => 40 - i * 3), AT = '2026-12-23T08:36';

test('a correct file passes every check', () => {
  const r = checkFile(file(set('return', '5', AT, A), { fileName: 'Tracking - 2026-12-23T083835.332.xlsx' }), { saved: [set('return', '5', '2026-12-22T13:11', offices(i => i + 2)), set('return', '1-4', '2026-12-22T13:11', B)], now: '2026-12-23T08:40' });
  assert.deepEqual(r.areas.map(a => a.state), ['ok', 'ok', 'ok', 'ok', 'ok']);
  assert.equal(r.signature, '');
});
test('repeated data: other slot, old round, waiting file, small sets', () => {
  const mine = file(set('movement', '89759', AT, A)), other = set('movement', '191226', AT, A);
  const r = checkFile(mine, { saved: [other] });
  assert.equal(state(r, 'duplicate'), 'confirm');
  assert.deepEqual(r.repeats, [setKey(other)]);
  assert.equal(state(checkFile(mine, { queued: [other] }), 'duplicate'), 'confirm');
  assert.equal(state(checkFile(mine, { found: [{ ...other, offices: undefined }] }), 'duplicate'), 'confirm');
  assert.equal(state(checkFile(file(set('return', '5', AT, A)), { saved: [set('return', '5', '2026-12-22T13:11', A)] }), 'duplicate'), 'confirm');
  assert.equal(duplicateLevel(set('return', '15', AT, offices(() => 1, 3)), set('return', '15', '2026-12-22T13:11', offices(() => 1, 3))), 'note'); // may really be unchanged
  assert.equal(duplicateLevel(set('cod', '1', AT, A, { totalAmount: 10 }), set('cod', '1', '2026-12-22T13:11', A, { totalAmount: 11 })), '');
  assert.equal(state(checkFile(mine, { saved: [set('movement', '89759', AT, A)] }), 'duplicate'), 'note'); // the set it would replace
  assert.equal(duplicatePairs([other, set('movement', '89759', AT, A), set('return', '5', AT, B)]).length, 1);
});
test('wrong kind of file or wrong slot', () => {
  const slot = (s, more, ctx) => state(checkFile(file(s, more), ctx), 'slot');
  const own = { saved: [set('return', '5', '2026-12-22T13:11', A), set('return', '1-4', '2026-12-22T13:11', B), set('cod', '1', '2026-12-22T13:11', A)] };
  assert.equal(slot(set('cod', '1', AT, A), { hasAmount: false }), 'confirm');
  assert.equal(slot(set('return', '5', AT, A), { hasAmount: true }), 'confirm');
  assert.equal(slot(set('return', '5', AT, A), { fileName: '23-12-2569 - e-Parcel Dashboard.xlsx' }), 'confirm');
  assert.equal(slot(set('movement', '89759', AT, A), { fileName: 'Tracking - 2026-12-23T083658.481.xlsx' }), 'confirm');
  assert.equal(slot(set('return', '5', AT, A), { namedGroup: '8-14' }), 'confirm');
  assert.equal(slot(set('return', '5', AT, offices(i => 41 - i * 3)), {}, own), 'confirm');   // looks like the 1-4 day file
  assert.equal(slot(set('return', '1-4', AT, offices(i => 41 - i * 3)), {}, own), 'ok');
  assert.equal(slot(set('movement', '191227', AT, A)), 'na');                                 // nothing to compare with: says so, does not pass it
});
test('a slot that cannot be told apart is not passed as correct', () => {
  const both = { saved: [set('movement', '89759', '2026-12-22T09:00', A), set('movement', '191226', '2026-12-22T09:00', A)] };
  assert.equal(state(checkFile(file(set('movement', '89759', AT, B)), both), 'slot'), 'na');
});
test('wrong day or time', () => {
  const time = (more, ctx) => state(checkFile(file(set('return', '5', AT, A), more), ctx), 'time');
  assert.equal(time({ fileName: '22-12-2569 - e-Parcel Dashboard.xlsx' }), 'confirm');
  assert.equal(time({ fileName: 'Tracking - 2026-12-22T083835.332.xlsx' }), 'confirm');
  assert.equal(time({ fileName: 'Tracking - 2026-12-23T131403.618.xlsx' }), 'confirm');
  assert.equal(time({ modifiedAt: '2026-12-22T17:00' }), 'confirm');
  assert.equal(time({ modifiedAt: '2026-12-23T07:00' }), 'note');
  assert.equal(time({}, { now: '2026-12-23T08:00' }), 'confirm');
  assert.deepEqual(nameFacts('23-12-2569 - e-Parcel Dashboard (เขต 5) (2).xlsx'), { date: '2026-12-23', stamp: '', system: 'eparcel', kind: '' });
});
test('other region and missing rows', () => {
  const r = (list, more) => checkFile(file(set('return', '5', AT, list), more));
  assert.equal(state(r(offices(i => i + 1).map(o => ({ ...o, code: '10' + o.code.slice(2) }))), 'region'), 'confirm');
  assert.equal(state(r([...A, { code: '10110', name: '', qty: 1 }]), 'region'), 'note');
  assert.equal(state(r(A, { seq: [...A.map((_, i) => i + 1).slice(0, 11), 14] }), 'rows'), 'confirm');
  assert.equal(state(r(A, { statedTotal: 79 }), 'rows'), 'confirm');
  assert.equal(state(r(A, { statedTotal: 78 }), 'rows'), 'ok');
});

test('the same report read again by the extension is not a repeated file; two codes with the same data still are', () => {
  const offices = Array.from({ length: 12 }, (_, i) => ({ code: String(50000 + i), name: 'x', qty: i + 1 }));
  const set = (category, group, at, fileName, qty = 78) => ({ source: 'upload', category, group, reportDate: '2026-12-25', dataAt: '2026-12-25T' + at, fileName, totalQty: qty, totalAmount: null, offices });
  const auto = 'QMS อัตโนมัติ 2026-12-25 (ประมวลผล 10:25)';
  assert.equal(duplicatePairs([set('return', '5', '10:35', auto), set('return', '5', '11:04', auto)]).length, 0);
  assert.equal(duplicatePairs([set('return', '5', '10:35', 'a.xlsx'), set('return', '5', '11:04', 'b.xlsx')]).length, 1);
  assert.equal(duplicatePairs([set('movement', '191226', '10:35', auto), set('movement', '191227', '10:35', auto)]).length, 1);
});
test('Return from a file and from the extension with other reasons is pointed out', () => {
  const set = (group, at, fileName, totalQty, category = 'return') => ({ source: 'upload', category, group, dataAt: '2026-12-25T' + at, fileName, totalQty, offices: [] });
  const file = [set('1-4', '08:47', 'f.xlsx', 6630), set('5', '08:47', 'f.xlsx', 240)], auto = 'QMS อัตโนมัติ x';
  assert.deepEqual(basisGap([...file, set('1-4', '10:35', auto, 20038), set('5', '10:35', auto, 1773), set('15', '10:35', auto, 2488)]), { fileAt: '2026-12-25T08:47', autoAt: '2026-12-25T10:35', file: 6870, auto: 21811 });
  assert.equal(basisGap([...file, set('1-4', '10:35', auto, 6100), set('5', '10:35', auto, 200)]), null);
  assert.equal(basisGap([...file, set('1-4', '16:35', auto, 2000)]), null); // hours later the work may really have gone down
  assert.equal(basisGap([set('1', '08:47', 'f.xlsx', 4380, 'cod'), set('1', '10:35', auto, 627, 'cod')]), null);
});
