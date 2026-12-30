// End-to-end API tests: worker.js + SQLite D1 shim (node:sqlite).
// Real Excel samples are read only when PARCEL_SAMPLE_DIR points at them; they are never stored in the repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import worker from '../worker.js';
import { createD1 } from '../dev/d1-shim.mjs';
import { extractRecords } from '../public/js/core.mjs';

const env = { DB: createD1(':memory:'), ADMIN_USERNAME: 'tester', ADMIN_PASSWORD: 'local-test-only', SESSION_SECRET: 'x'.repeat(40), ASSETS: { fetch: async () => new Response('asset') } };
const D = '2026-12-21';
let cookie = '';
async function call(path, body, method) {
  const r = await worker.fetch(new Request('https://t.local/api/' + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Cookie: cookie, 'CF-Connecting-IP': '127.0.0.1' }, body: body ? JSON.stringify(body) : undefined }), env);
  const sc = r.headers.get('Set-Cookie');
  if (sc) cookie = sc.split(';')[0];
  return { status: r.status, data: await r.json() };
}
const rec = (qty, code = 'T9000') => [{ line: 2, code, name: 'ที่ทำการทดสอบ', qty }];

test('upload requires admin', async () => {
  const r = await call('upload', { category: 'return', group: '1-4', reportDate: D, dataAt: `${D}T09:00`, records: rec(1) });
  assert.equal(r.status, 401);
});

test('login', async () => {
  assert.equal((await call('login', { username: 'tester', password: 'wrong' })).status, 401);
  assert.equal((await call('login', { username: 'tester', password: 'local-test-only' })).status, 200);
  assert.equal((await call('session')).data.admin, true);
});

test('username defaults to admin when ADMIN_USERNAME is unset; password still required', async () => {
  const env2 = { DB: createD1(':memory:'), ADMIN_PASSWORD: 'pw-test-only', SESSION_SECRET: 'y'.repeat(40) };
  const login = (u, p) => worker.fetch(new Request('https://t.local/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '127.0.0.9' }, body: JSON.stringify({ username: u, password: p }) }), env2);
  assert.equal((await login('admin', 'wrong')).status, 401);
  const ok = await login('admin', 'pw-test-only');
  assert.equal(ok.status, 200);
  const c = ok.headers.get('Set-Cookie').split(';')[0];
  const s = await worker.fetch(new Request('https://t.local/api/session', { headers: { Cookie: c } }), env2);
  assert.equal((await s.json()).admin, true);
  const none = await worker.fetch(new Request('https://t.local/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"username":"admin","password":"x"}' }), { DB: env2.DB });
  assert.equal(none.status, 503);
});

test('spec day: five uploads at uneven minutes, stored and returned to the minute', async () => {
  for (const [t, q] of [['16:30', 4500], ['09:00', 10000], ['10:00', 9000], ['15:00', 6000], ['13:00', 7500]]) {
    const r = await call('upload', { category: 'return', group: '1-4', reportDate: D, dataAt: `${D}T${t}`, fileName: 'synthetic.xlsx', records: rec(q) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.totalQty, q);
  }
  const day = await call('day?date=' + D);
  assert.deepEqual(day.data.uploads.map(u => u.dataAt.slice(11)), ['09:00', '10:00', '13:00', '15:00', '16:30']);
  assert.ok(day.data.uploads.every(u => /^\d{4}-\d{2}-\d{2}T/.test(u.uploadedAt)));
});

test('same key → 409 with the existing set; replace only when confirmed', async () => {
  const body = { category: 'return', group: '1-4', reportDate: D, dataAt: `${D}T16:30`, records: rec(4400) };
  const c = await call('upload', body);
  assert.equal(c.status, 409);
  assert.equal(c.data.existing.totalQty, 4500);
  const r = await call('upload', { ...body, replace: true });
  assert.equal(r.status, 200);
  assert.equal(r.data.replaced, true);
  await call('upload', { ...body, records: rec(4500), replace: true });
});

test('16:45 is kept apart from 16:30; another aging group at the same time is a separate set', async () => {
  assert.equal((await call('upload', { category: 'return', group: '1-4', reportDate: D, dataAt: `${D}T16:45`, records: rec(4300) })).status, 200);
  assert.equal((await call('upload', { category: 'return', group: '5', reportDate: D, dataAt: `${D}T16:45`, records: rec(70) })).status, 200);
  const day = (await call('day?date=' + D)).data.uploads.filter(u => u.dataAt.endsWith('16:45'));
  assert.deepEqual(day.map(u => [u.group, u.totalQty]).sort(), [['1-4', 4300], ['5', 70]]);
});

test('server rejects invalid quantities, wrong groups, bad times and row-count totals', async () => {
  const bad = await call('upload', { category: 'return', group: '1-4', reportDate: D, dataAt: `${D}T17:00`, records: [{ line: 2, code: '1', qty: '' }, { line: 3, code: '2', qty: 'abc' }, { line: 4, code: '3', qty: -2 }] });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.issueCount, 3);
  assert.equal((await call('upload', { category: 'cod', group: '1-4', reportDate: D, dataAt: `${D}T17:00`, records: rec(1) })).status, 400);
  assert.equal((await call('upload', { category: 'cod', group: '', reportDate: D, dataAt: `${D}T17:00`, records: rec(1) })).status, 400);
  assert.equal((await call('upload', { category: 'cod', group: '1', reportDate: D, dataAt: `${D}T25:00`, records: rec(1) })).status, 400);
  assert.equal((await call('upload', { category: 'cod', group: '1', reportDate: D, dataAt: '2026-12-25T09:00', records: rec(1) })).status, 400);
  assert.equal((await call('upload', { category: 'return', group: '1-4', reportDate: D, dataAt: `${D}T17:00`, countMode: 'rowcount', records: rec(5) })).status, 422);
  const ship = { category: 'movement', reportDate: D, dataAt: '2026-12-22T00:20' };
  assert.equal((await call('upload', { ...ship, group: '', records: rec(5) })).status, 400); // a customer code is required
  assert.equal((await call('upload', { ...ship, group: '1-4', records: rec(5) })).status, 400);
  assert.equal((await call('upload', { ...ship, group: '89759', countMode: 'rowcount', records: rec(5) })).status, 422);
  for (const [group, qty] of [['89759', 12], ['191226', 5], ['191227', 3]]) assert.equal((await call('upload', { ...ship, group, records: rec(qty, '57701') })).data.totalQty, qty);
  const saved = (await call('day?date=' + D)).data.uploads.filter(u => u.category === 'movement');
  assert.deepEqual(saved.map(u => [u.group, u.totalQty]).sort(), [['191226', 5], ['191227', 3], ['89759', 12]]);
});

test('a set of 0 pieces is stored only when the sender says so', async () => {
  const z = { category: 'cod', group: '5', reportDate: '2026-12-19', dataAt: '2026-12-19T16:30', hasAmount: true, records: [] };
  assert.equal((await call('upload', z)).status, 422);
  assert.equal((await call('upload', { ...z, zero: 'true' })).status, 422);
  assert.deepEqual([(await call('upload', { ...z, zero: true })).data].map(d => [d.ok, d.totalQty, d.totalAmount, d.officeCount]), [[true, 0, 0, 0]]);
  assert.equal((await call('upload', { ...z, dataAt: '2026-12-19T17:00', zero: true, records: rec(4, '57701') })).data.totalQty, 4);
  for (const u of (await call('day?date=2026-12-19')).data.uploads) await call('delete', { id: u.id });
});
test('legacy hourly snapshots are preserved and read as HH:00 sets', async () => {
  const db = env.DB.raw;
  db.prepare(`INSERT INTO snapshots (category, snapshot_date, hour, headers_json, office_field, row_count, updated_at, updated_by) VALUES ('cod','2026-12-20',14,?, 'รหัสที่ทำการปลายทาง', 2, '2026-12-20 07:05:00', 'admin')`)
    .run(JSON.stringify(['ลำดับ', 'รหัสที่ทำการปลายทาง', 'ที่ทำการปลายทาง', 'จำนวน(ชิ้น)', 'จำนวนเงินค้างส่ง(บาท)', 'ช่วงวันคงค้าง']));
  const id = db.prepare('SELECT id FROM snapshots').get().id;
  db.prepare('INSERT INTO snapshot_chunks (snapshot_id, chunk_index, rows_json) VALUES (?,0,?)').run(id, JSON.stringify([
    { 'รหัสที่ทำการปลายทาง': 'T0001', 'ที่ทำการปลายทาง': 'ทดสอบ ก', 'จำนวน(ชิ้น)': '16', 'จำนวนเงินค้างส่ง(บาท)': '800.5', 'ช่วงวันคงค้าง': 'คงค้าง 1 วัน' },
    { 'รหัสที่ทำการปลายทาง': 'T0002', 'ที่ทำการปลายทาง': 'ทดสอบ ข', 'จำนวน(ชิ้น)': '6', 'จำนวนเงินค้างส่ง(บาท)': '300', 'ช่วงวันคงค้าง': 'คงค้าง 2-4 วัน' }
  ]));
  const day = (await call('day?date=2026-12-20')).data.uploads;
  assert.deepEqual(day.map(u => [u.source, u.dataAt, u.group, u.totalQty]).sort(), [['legacy', '2026-12-20T14:00', '1', 16], ['legacy', '2026-12-20T14:00', '2-4', 6]]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM snapshots').get().n, 1);
  const dates = (await call('dates')).data.dates.map(d => d.date);
  assert.ok(dates.includes('2026-12-20') && dates.includes(D));
});

test('the same data under another code, time or day is refused until that very set is accepted', async () => {
  const day = '2026-11-02', records = [1, 2, 3, 4].map((q, i) => ({ line: i + 2, code: String(50100 + i * 10), name: '', qty: q + 70 }));
  const base = { category: 'movement', group: '191226', reportDate: day, dataAt: day + 'T12:43', fileName: 't.xlsx', records };
  assert.equal((await call('upload', base)).status, 200);
  const again = { ...base, group: '89759', dataAt: day + 'T12:50' };
  const no = await call('upload', again);
  assert.equal(no.status, 409);
  assert.deepEqual(no.data.duplicates.map(d => [d.group, d.dataAt]), [['191226', day + 'T12:43']]);
  assert.equal((await call('upload', { ...again, reportDate: '2026-11-09', dataAt: '2026-11-09T09:00' })).status, 409);
  assert.equal((await call('upload', { ...again, accept: ['movement|191227|' + day + '|' + day + 'T12:43'] })).status, 409);
  assert.equal((await call('upload', { ...again, accept: ['movement|191226|' + day + '|' + day + 'T12:43'] })).status, 200);
});

test('delete a set', async () => {
  const day = (await call('day?date=' + D)).data.uploads;
  const target = day.find(u => u.dataAt.endsWith('16:45') && u.group === '5');
  assert.equal((await call('delete', { id: target.id })).data.deleted, 1);
  assert.equal((await call('day?date=' + D)).data.uploads.some(u => u.id === target.id), false);
});

test('delete by date range: admin only, preview first, exact count required, other days and legacy data kept', async () => {
  const add = (date, category, group, qty) => call('upload', { category, group, reportDate: date, dataAt: `${date}T09:00`, records: rec(qty) });
  for (const d of ['2026-01-05', '2026-01-06', '2026-01-07']) { assert.equal((await add(d, 'return', '1-4', 10)).status, 200); assert.equal((await add(d, 'cod', '1', 5)).status, 200); }
  const sets = async d => (await call('day?date=' + d)).data.uploads.length;
  const kept = await sets(D), legacy = env.DB.raw.prepare('SELECT COUNT(*) n FROM snapshots').get().n;
  const range = { from: '2026-01-05', to: '2026-01-06' };

  const admin = cookie; cookie = '';
  assert.equal((await call('purge', { ...range, confirm: 4 })).status, 401);
  assert.equal((await call('storage')).status, 401);
  cookie = admin;

  const p = await call('purge', range);
  assert.deepEqual([p.data.sets, p.data.days, p.data.firstDate, p.data.lastDate], [4, 2, '2026-01-05', '2026-01-06']);
  assert.equal(await sets('2026-01-05'), 2); // a preview deletes nothing
  assert.equal((await call('purge', { ...range, confirm: 3 })).status, 409);
  assert.equal((await call('purge', { ...range, confirm: null })).status, 409);
  assert.equal(await sets('2026-01-05'), 2);
  assert.equal((await call('purge', { from: '2026-01-06', to: '2026-01-05' })).status, 400);
  assert.equal((await call('purge', { from: '', to: '2026-01-05' })).status, 400);
  assert.equal((await call('purge', { ...range, category: 'toString' })).status, 400);

  assert.equal((await call('purge', { ...range, category: 'cod', confirm: 2 })).data.deleted, 2);
  assert.equal(await sets('2026-01-05'), 1);
  assert.equal((await call('purge', { ...range, confirm: 2 })).data.deleted, 2);
  assert.deepEqual([await sets('2026-01-05'), await sets('2026-01-06'), await sets('2026-01-07'), await sets(D)], [0, 0, 2, kept]);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) n FROM snapshots').get().n, legacy);
  assert.equal((await call('storage')).data.firstDate, '2026-01-07');
});

const dir = process.env.PARCEL_SAMPLE_DIR;
// Expected totals are computed independently from the file (no real figures are stored here).
test('real Excel samples: totals come from จำนวน(ชิ้น), not row count', { skip: !dir || !existsSync(join(dir || '', 'Tracking_cod.xlsx')) }, async () => {
  const require = createRequire(import.meta.url);
  const XLSX = require(process.env.XLSX_LIB);
  const load = f => {
    const wb = XLSX.read(readFileSync(join(dir, f)), { type: 'buffer' });
    const sh = wb.Sheets[wb.SheetNames[0]];
    return extractRecords(XLSX.utils.sheet_to_json(sh, { header: 1, raw: true, defval: null }), XLSX.utils.sheet_to_json(sh, { header: 1, raw: false, defval: null }));
  };
  const cod = load('Tracking_cod.xlsx'), ret = load('Tracking_return.xlsx');
  const sumQty = r => r.records.reduce((s, x) => s + x.qty, 0);
  const a = await call('upload', { category: 'cod', group: '1', reportDate: '2026-12-19', dataAt: '2026-12-19T09:00', hasAmount: true, records: cod.records });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.totalQty, sumQty(cod));
  assert.notEqual(a.data.totalQty, cod.records.length);
  assert.equal(a.data.rowCount, cod.records.length);
  assert.equal(a.data.totalAmount, Math.round(cod.records.reduce((s, x) => s + x.amount, 0) * 100) / 100);
  const b = await call('upload', { category: 'return', group: '1-4', reportDate: '2026-12-19', dataAt: '2026-12-19T09:00', records: ret.records });
  assert.equal(b.data.totalQty, sumQty(ret));
  assert.equal(b.data.rowCount, ret.records.length);
  if (process.env.PARCEL_EXPECT) assert.equal(`${a.data.totalQty},${b.data.totalQty}`, process.env.PARCEL_EXPECT);
  const offices = (await call('day?date=2026-12-19')).data.uploads.find(u => u.category === 'return').offices;
  assert.ok(offices.every((o, i) => i === 0 || offices[i - 1].qty >= o.qty));
  assert.equal(offices.reduce((s, o) => s + o.qty, 0), sumQty(ret));
});

test('the latest earlier Shopee / TikTok day is found without signing in', async () => {
  const add = (day, group, code) => call('upload', { category: 'movement', group, reportDate: day, dataAt: day + 'T13:44', fileName: 't.xlsx', records: [{ line: 2, code, name: '', qty: 9 }] });
  assert.equal((await add('2026-10-05', '89759', '00052')).status, 200);
  assert.equal((await add('2026-10-05', 'R191227', '57130')).status, 200);
  assert.equal((await add('2026-10-03', '89759', '57130')).status, 200);
  const latest = async before => (await call('latest?category=movement&before=' + before)).data;
  const a = await latest('2026-10-08');
  assert.deepEqual([a.date, a.uploads.map(u => u.group).sort()], ['2026-10-05', ['89759', 'R191227']]);
  assert.ok(a.uploads.every(u => u.category === 'movement'));
  assert.equal((await latest('2026-10-05')).date, '2026-10-03');
  assert.deepEqual(await latest('2026-10-03'), { date: '', uploads: [] });
  assert.equal((await call('latest?category=movement&before=x')).status, 400);
  assert.equal((await call('latest?category=nope&before=2026-10-08')).status, 400);
  for (const d of ['2026-10-03', '2026-10-05']) for (const u of (await call('day?date=' + d)).data.uploads) await call('delete', { id: u.id });
});

test('automatic rounds: admin only, checked, one row per computer and round, old ones removed', async () => {
  const round = { machineId: 'abcd-1234', machine: 'เครื่อง 1', version: '0.5.0', roundAt: '2026-12-24T08:30', by: 'timer', site: 'Intranet', level: 'part', text: 'ส่งขึ้นเว็บแล้ว 1 รายการ', ended: '', nextAt: '2026-12-24T13:00', items: [{ name: 'COD 1 วัน', state: 'sent', qty: 5, why: '' }, { name: 'Return 5 วัน', state: 'error', qty: null, why: 'x'.repeat(900), offices: ['never kept'] }] };
  const kept = cookie; cookie = '';
  assert.equal((await call('rounds')).status, 401); assert.equal((await call('rounds', round)).status, 401);
  cookie = kept;
  if (!(await call('session')).data.admin) await call('login', { username: 'tester', password: 'local-test-only' });
  assert.equal((await call('rounds', round)).status, 200);
  assert.equal((await call('rounds', { ...round, by: 'later', roundAt: '2020-01-01T08:30', items: [{ name: 'COD', state: 'later' }] })).status, 200); env.DB.raw.prepare("DELETE FROM auto_rounds WHERE started_by = 'later'").run();
  assert.equal((await call('rounds', { ...round, level: 'good' })).status, 200); // told again after a resend
  assert.equal((await call('rounds', { ...round, machineId: 'efgh-5678', nextAt: null, items: [] })).status, 200);
  for (const bad of [{ machineId: '<b>' }, { machineId: undefined }, { roundAt: 'x' }, { by: 'x' }, { level: 'x' }, { nextAt: 'x' }, { items: 'x' }, { items: [{ state: '<i>' }] }, { items: [null] }]) assert.equal((await call('rounds', { ...round, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await call('rounds', { ...round, text: 'x'.repeat(40000) })).status, 413);
  const got = (await call('rounds')).data.rounds;
  assert.equal(got.length, 2);
  const one = got.find(r => r.machineId === 'abcd-1234');
  assert.equal(one.level, 'good'); assert.equal(one.nextAt, '2026-12-24T13:00'); assert.equal(one.items[1].why.length, 300); assert.equal('offices' in one.items[1], false);
  env.DB.raw.prepare("UPDATE auto_rounds SET reported_at = '2020-01-01T00:00:00Z' WHERE machine_id = 'efgh-5678'").run();
  await call('rounds', round);
  assert.equal((await call('rounds')).data.rounds.length, 1);
});

test('offices of the area: anyone reads the list, only an admin changes it, other province offices are refused', async () => {
  const kept = cookie; cookie = '';
  assert.deepEqual((await call('area')).data.offices, []);
  assert.equal((await call('area', { add: { code: '00777' } })).status, 401); assert.equal((await call('area', { remove: '00777' })).status, 401); assert.equal((await call('area/found')).status, 401);
  cookie = kept;
  if (!(await call('session')).data.admin) await call('login', { username: 'tester', password: 'local-test-only' });
  const ok = await call('area', { add: { code: ' 00777 ', name: 'คปณ.ทดสอบ' } });
  assert.equal(ok.status, 200); assert.deepEqual(ok.data.offices.map(o => [o.code, o.name]), [['00777', 'คปณ.ทดสอบ']]);
  for (const [code, status, why] of [['50000', 409, /อยู่แล้ว/], ['00152', 409, /อยู่แล้ว/], ['51000', 409, /ปจ.ลำพูน/], ['00052', 409, /ปจ.เชียงราย/], ['777', 400, /5 หลัก/], ["0077'", 400, /5 หลัก/]]) {
    const r = await call('area', { add: { code } });
    assert.equal(r.status, status, code); assert.match(r.data.error, why);
  }
  assert.equal((await call('area', {})).status, 400);
  assert.equal((await call('area', { add: { code: '00777', name: 'x' } })).status, 409); // there already: changed with edit
  assert.equal((await call('area', { edit: { code: '00777', name: ' ชื่อใหม่ ' } })).data.offices[0].name, 'ชื่อใหม่');
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), old = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10);
  for (const [d, code] of [[today, '00888'], [old, '00889']]) assert.equal((await call('upload', { category: 'return', group: '1-4', reportDate: d, dataAt: d + 'T09:00', records: rec(3, code) })).status, 200);
  const found = (await call('area/found')).data.offices;
  assert.deepEqual(found.filter(o => /^0088/.test(o.code)), [{ code: '00888', name: 'ที่ทำการทดสอบ', lastDate: today }]);
  assert.deepEqual((await call('area', { remove: '00777' })).data.offices, []);
  for (const d of [today, old]) for (const u of (await call('day?date=' + d)).data.uploads) if (u.offices.some(o => /^0088/.test(o.code))) await call('delete', { id: u.id });
});

test('offices of the area: rename, change a code, delete and bring back; report data is not touched', async () => {
  const kept = cookie; cookie = '';
  for (const b of [{ edit: { code: '50110', name: 'x' } }, { restore: '50110' }]) assert.equal((await call('area', b)).status, 401);
  cookie = kept;
  if (!(await call('session')).data.admin) await call('login', { username: 'tester', password: 'local-test-only' });
  const D = '2026-11-02', rec = [{ code: '50110', name: 'ฝาง', qty: 4 }, { code: '50899', name: 'ศูนย์ใหม่', qty: 2 }];
  assert.equal((await call('upload', { category: 'return', group: '1-4', reportDate: D, dataAt: D + 'T09:00', records: rec })).status, 200);
  const stored = async () => (await call('day?date=' + D)).data.uploads.map(u => [u.totalQty, u.offices.map(o => [o.code, o.name, o.qty])]), first = await stored();
  const post = async b => { const r = await call('area', b); return r.status === 200 ? [r.data.offices.map(o => [o.code, o.name]), r.data.edits] : [r.status, r.data.error]; };
  // an office on the official list: only its name
  assert.deepEqual(await post({ edit: { code: '50110', name: 'ฝาง (ใหม่)' } }), [[], [{ code: '50110', name: 'ฝาง (ใหม่)', hidden: false }]]);
  assert.match((await post({ edit: { code: '50110', newCode: '50111', name: 'x' } }))[1], /แก้ได้เฉพาะชื่อ/);
  assert.deepEqual((await post({ remove: '50110' }))[1], [{ code: '50110', name: 'ฝาง (ใหม่)', hidden: true }]);
  assert.deepEqual((await post({ edit: { code: '50110', name: 'ก' } }))[1], [{ code: '50110', name: 'ก', hidden: true }]);
  assert.deepEqual((await post({ restore: '50110' }))[1], [{ code: '50110', name: 'ก', hidden: false }]);
  await post({ remove: '50110' });
  assert.deepEqual((await post({ add: { code: '50110', name: '' } }))[1], [{ code: '50110', name: 'ก', hidden: false }]); // adding it again brings it back
  assert.deepEqual(await post({ edit: { code: '50110', name: '' } }), [[], []]); // no name = as in the list
  // a 50xxx code that is only in the report data
  assert.deepEqual((await post({ edit: { code: '50899', name: 'ข' } }))[1], [{ code: '50899', name: 'ข', hidden: false }]);
  assert.equal((await post({ add: { code: '50899' } }))[0], 409);
  assert.deepEqual((await post({ remove: '50899' }))[1], [{ code: '50899', name: 'ข', hidden: true }]);
  assert.deepEqual((await post({ restore: '50899' }))[1], [{ code: '50899', name: 'ข', hidden: false }]);
  await post({ edit: { code: '50899', name: '' } });
  // offices added by the admin: code and name; a new 50xxx office can be added before it has data
  assert.deepEqual((await post({ add: { code: '50998', name: 'เปิดใหม่' } }))[0], [['50998', 'เปิดใหม่']]);
  assert.deepEqual((await post({ add: { code: '00771', name: 'ค' } }))[0], [['00771', 'ค'], ['50998', 'เปิดใหม่']]);
  assert.deepEqual((await post({ edit: { code: '00771', newCode: '00772', name: 'ง' } }))[0], [['00772', 'ง'], ['50998', 'เปิดใหม่']]);
  for (const [newCode, why] of [['51000', /ปจ.ลำพูน/], ['50998', /อยู่แล้ว/], ['50110', /อยู่แล้ว/], ['12', /5 หลัก/]]) assert.match((await post({ edit: { code: '00772', newCode, name: 'ง' } }))[1], why);
  assert.equal((await post({ edit: { code: '00999', name: 'x' } }))[0], 404); assert.equal((await post({ edit: { code: '51000', name: 'x' } }))[0], 404);
  assert.deepEqual(await post({ remove: '00772' }), [[['50998', 'เปิดใหม่']], []]);
  assert.deepEqual(await post({ remove: '50998' }), [[], []]);
  assert.deepEqual(await stored(), first);
  for (const u of (await call('day?date=' + D)).data.uploads) await call('delete', { id: u.id });
});

test('main computer: cmpost at first, others stand by while it is on duty and step in when it is not', async () => {
  const at = min => new Date(Date.now() + 7 * 3600e3 + min * 60e3).toISOString().slice(0, 16), kept = cookie;
  const turn = async machine => (await call('rounds/turn', { machine })).data, tell = o => call('rounds', { machineId: 'main-0001', machine: 'CMPOST', version: '0.8.0', roundAt: at(-300), by: 'timer', site: 'Intranet', level: 'good', text: '', ended: '', nextAt: null, items: [], ...o });
  if (!(await call('session')).data.admin) await call('login', { username: 'tester', password: 'local-test-only' });
  const signedIn = cookie || kept;
  assert.equal((await call('rounds')).data.main, 'cmpost');
  assert.deepEqual(await turn('อีกเครื่อง'), { role: 'backup', main: 'cmpost' }); // the main computer never reported: nobody waits for it
  for (const [next, role] of [[60, 'standby'], [-30, 'standby'], [-50, 'backup']]) { await tell({ nextAt: at(next) }); assert.equal((await turn('อีกเครื่อง')).role, role, String(next)); }
  await tell({ nextAt: null }); assert.equal((await turn('')).role, 'backup'); // its timer is off
  await tell({ nextAt: at(60) }); assert.equal((await turn(' CmPost ')).role, 'main');
  assert.equal((await tell({ machineId: 'spare-0001', machine: 'อีกเครื่อง', level: 'idle' })).status, 200);
  cookie = '';
  assert.deepEqual(await turn('อีกเครื่อง'), { role: 'standby' }); // the name is for admins only
  assert.equal((await call('rounds/main', { machine: 'อีกเครื่อง' })).status, 401);
  cookie = signedIn;
  assert.equal((await call('rounds/main', { machine: ' ' })).status, 400);
  assert.equal((await call('rounds/main', { machine: 'อีกเครื่อง' })).data.main, 'อีกเครื่อง');
  assert.equal((await turn('อีกเครื่อง')).role, 'main'); assert.equal((await turn('cmpost')).role, 'backup'); assert.equal((await call('rounds')).data.main, 'อีกเครื่อง');
});

test('a computer allowed once sends its own rounds without a sign-in, and nothing else', async () => {
  const at = min => new Date(Date.now() + 7 * 3600e3 + min * 60e3).toISOString().slice(0, 16), now = at(0), day = now.slice(0, 10), kept = cookie;
  const send = async (path, body, key, method) => { const r = await worker.fetch(new Request('https://t.local/api/' + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(key ? { 'X-Upload-Key': key } : {}) }, body: body ? JSON.stringify(body) : undefined }), env); return { status: r.status, data: await r.json() }; };
  const set = { category: 'return', group: '5', reportDate: day, dataAt: now, fileName: `QMS อัตโนมัติ ${now.replace('T', ' ')} (ประมวลผล 08:30)`, hasAmount: false, records: rec(7, '50000') };
  const round = { machineId: 'main-0001', machine: 'cmpost', version: '0.9.0', roundAt: now, by: 'timer', site: 'Intranet', level: 'good', text: '', ended: '', nextAt: at(60), items: [] };
  cookie = '';
  assert.equal((await call('keys', { machineId: 'main-0001', machine: 'cmpost' })).status, 401); assert.equal((await call('keys')).status, 401); assert.equal((await call('keys/revoke', { machineId: 'main-0001' })).status, 401);
  cookie = kept;
  if (!(await call('session')).data.admin) await call('login', { username: 'tester', password: 'local-test-only' });
  for (const bad of [{}, { machineId: '<b>' }, { machineId: 'x' }]) assert.equal((await call('keys', bad)).status, 400);
  const key = (await call('keys', { machineId: 'main-0001', machine: 'cmpost' })).data.key;
  assert.match(key, /^[\w-]{43}$/);
  assert.ok(!JSON.stringify(env.DB.raw.prepare('SELECT * FROM upload_keys').all()).includes(key)); // only its hash is stored
  assert.ok(!JSON.stringify((await call('keys')).data).includes(key)); assert.ok(!JSON.stringify((await call('rounds')).data).includes(key));

  assert.deepEqual((await send('session', null, key)).data, { admin: false, sender: true }); assert.deepEqual((await send('session', null, 'x'.repeat(43))).data, { admin: false });
  assert.equal((await send('upload', set)).status, 401); assert.equal((await send('upload', set, 'x'.repeat(43))).status, 401);
  assert.equal((await send('upload', set, key)).status, 200);
  const saved = (await send('day?date=' + day)).data.uploads.find(u => u.dataAt === now && u.group === '5');
  assert.deepEqual([saved.totalQty, saved.updatedBy], [7, 'auto']); assert.ok(!JSON.stringify(saved).includes('cmpost')); // the day is public, the names of computers are not

  assert.equal((await send('upload', { ...set, replace: true, records: rec(1, '50000') }, key)).status, 403); // never replaces a stored set
  assert.equal((await send('upload', { ...set, records: rec(1, '50000') }, key)).status, 409);
  for (const [name, bad] of [['yesterday', { reportDate: at(-1440).slice(0, 10), dataAt: at(-1440) }], ['too old', { dataAt: at(-300), reportDate: at(-300).slice(0, 10) }], ['the future', { dataAt: at(30), reportDate: at(30).slice(0, 10) }], ['a file by hand', { fileName: 'Tracking.xlsx' }], ['no name', { fileName: undefined }]]) assert.equal((await send('upload', { ...set, group: '6-7', ...bad }, key)).status, 403, name);
  for (const [path, body] of [['delete', { id: saved.id }], ['purge', { from: day, to: day }], ['area', { add: { code: '00777' } }], ['rounds/main', { machine: 'x' }], ['keys', { machineId: 'main-0002', machine: 'x' }], ['keys/revoke', { machineId: 'main-0001' }]]) assert.equal((await send(path, body, key)).status, 401, path);
  for (const path of ['rounds', 'keys', 'storage', 'area/found']) assert.equal((await send(path, null, key)).status, 401, path);

  assert.equal((await send('rounds', round)).status, 401); assert.equal((await send('rounds', round, key)).status, 200);
  assert.equal((await send('rounds', { ...round, machineId: 'spare-0001' }, key)).status, 403); // speaks for its own computer only
  const listed = (await call('keys')).data.keys;
  assert.deepEqual(listed.map(k => [k.machineId, k.machine, !!k.createdAt, !!k.usedAt]), [['main-0001', 'cmpost', true, true]]); assert.equal((await call('rounds')).data.keys.length, 1);

  const second = (await call('keys', { machineId: 'main-0001', machine: 'cmpost' })).data.key; // allowed again: the earlier key stops working
  assert.equal((await send('session', null, key)).data.sender, undefined); assert.equal((await send('session', null, second)).data.sender, true);
  assert.equal((await call('keys/revoke', { machineId: 'main-0001' })).status, 200);
  assert.equal((await send('upload', { ...set, group: '6-7' }, second)).status, 401); assert.equal((await send('rounds', round, second)).status, 401); assert.deepEqual((await call('keys')).data.keys, []);
  await call('delete', { id: saved.id });
});

test('a first request cut off while it prepares the database does not lock out later requests or timed rounds', async () => {
  const DB = createD1(':memory:'), batch = DB.batch;
  DB.batch = () => { DB.batch = batch; return new Promise(() => {}); }; // like the live Worker: work of a request that has ended never settles
  const e = { DB, ADMIN_PASSWORD: 'pw-test-only', SESSION_SECRET: 'y'.repeat(40) };
  const get = () => worker.fetch(new Request('https://t.local/api/session'), e);
  const wait = p => Promise.race([p, new Promise(r => { setTimeout(() => r({ status: 'stuck' }), 1000); })]);
  get();
  assert.equal((await wait(get())).status, 200);
  assert.notEqual((await wait(worker.scheduled({ scheduledTime: Date.parse('2026-12-21T20:00:00Z') }, e)))?.status, 'stuck');
});
