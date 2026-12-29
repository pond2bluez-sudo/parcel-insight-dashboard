// ParcelFlow menu: made-up reports from a stand-in for ePOD. No real data and no real token.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';
import { createD1 } from '../dev/d1-shim.mjs';
import { countPhotos, expiryOf, normalizeToken, phoneNumbers, VENDORS } from '../photo.mjs';
import { countRound, hasWaiting, listItems } from '../public/js/photos.mjs';
import { addDays, bangkokNow } from '../public/js/core.mjs';

const HEAD = 'รหัสคำสั่งซื้อ,บาร์โค้ด,สถานะ,รหัสไปรษณีย์,ชื่อไปรษณีย์,เขต,วันที่จัดส่ง,รหัสผู้ขาย,รหัสเนื้อหา,ชื่อผู้ใช้,ชื่อเจ้าหน้าที่,เบอร์โทรศัพท์,ภาพถ่าย';
const row = (code, name, pic, officer = 'สมมติ ทดสอบ') => `1,TESTCODE1,S,${code},${name},5,2026-12-29,1,2,u,${officer},0810000000,${pic}`;
const bytes = (rows, nl = '\n') => new TextEncoder().encode('\ufeff' + [HEAD, ...rows].join(nl) + nl);
const token = (days, mark = 'a') => mark.repeat(12) + '.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000 + days * 86400) })).toString('base64url') + '.' + 's'.repeat(20);
const today = bangkokNow().date, nowAt = () => { const n = bangkokNow(); return `${n.date}T${n.time}`; };

let reports, asked, status;
const realFetch = globalThis.fetch;
function standIn() {
  reports = Object.fromEntries(VENDORS.map(v => [v.id, []])); asked = []; status = 200;
  globalThis.fetch = async (url, o) => {
    const q = new URL(url).searchParams; asked.push({ vendor: q.get('vendorId'), auth: o.headers.Authorization });
    if (status !== 200) return new Response('{}', { status });
    const list = reports[q.get('vendorId')];
    return q.get('isExport') ? new Response(bytes(list)) : Response.json({ data: [], total: list.total ?? list.length, totalPage: 1 });
  };
}
test.after(() => { globalThis.fetch = realFetch; });
async function site(signedIn = true) {
  const env = { DB: createD1(':memory:'), ADMIN_USERNAME: 'tester', ADMIN_PASSWORD: 'local-test-only', SESSION_SECRET: 'x'.repeat(40), EPOD_URL: 'https://epod.invalid/details' };
  let cookie = '';
  const call = async (path, body) => {
    const r = await worker.fetch(new Request('https://t.local/api/' + path, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie, 'CF-Connecting-IP': '127.0.0.1' }, body: body && JSON.stringify(body) }), env);
    if (r.headers.get('Set-Cookie')) cookie = r.headers.get('Set-Cookie').split(';')[0];
    return { status: r.status, data: await r.json() };
  };
  if (signedIn) await call('login', { username: 'tester', password: 'local-test-only' });
  return { env, call };
}

test('counts per office: quotes, commas and line breaks inside names, CRLF, lost zeros, unknown states', () => {
  const rows = [row('50000', 'เชียงใหม่', 'Completed'), row('50000', 'เชียงใหม่', 'NoPhoto', '"ก, ""ข""\nค"'), row('"50110"', '"ฝาง"', '"nophoto"'), row('174', 'x', 'Waiting'), row('50110', 'ฝาง', 'Nothing'), row('50110', 'ฝาง', '')];
  for (const nl of ['\n', '\r\n']) {
    const r = countPhotos(bytes(rows, nl));
    assert.equal(r.rows, 6); assert.equal(r.unknown, 2);
    assert.deepEqual(r.offices, [['50000', 'เชียงใหม่', 2, 1, 0], ['50110', 'ฝาง', 3, 1, 0], ['00174', 'x', 1, 0, 1]]);
    assert.deepEqual(r.items, [['50000', 'TESTCODE1', 'ก, "ข"\nค', '081-000-0000', 0], ['50110', 'TESTCODE1', 'สมมติ ทดสอบ', '081-000-0000', 0], ['00174', 'TESTCODE1', 'สมมติ ทดสอบ', '081-000-0000', 1]]);
  }
  assert.equal(countPhotos(bytes([])).rows, 0);
  assert.throws(() => countPhotos(new TextEncoder().encode('a,b\n1,2\n')), /รูปแบบรายงาน/);
  assert.throws(() => countPhotos(bytes(['1,2,3'])), /ไม่สมบูรณ์/);
  assert.throws(() => countPhotos(bytes([row('50000', '"ไม่ปิด', 'NoPhoto')])), /ไม่สมบูรณ์/);
});

test('token forms', () => {
  const t = token(3);
  for (const s of [t, 'Bearer ' + t, 'Authorization: Bearer ' + t + '\n']) assert.equal(normalizeToken(s), t);
  for (const s of ['', 'abc', t + ' ' + t]) assert.throws(() => normalizeToken(s), /รูปแบบ token/);
  assert.ok(Math.abs(expiryOf(t) - Date.now() - 3 * 86400e3) < 2000);
});

test('everything needs a sign-in, and nothing is asked of ParcelFlow without it', async () => {
  standIn();
  const { call } = await site(false);
  for (const r of [await call('photo?date=' + today), await call('photo/token', { token: token(5) }), await call('photo/fetch', { date: today, vendor: '77', roundAt: nowAt() }), await call('photo/delete', { date: today })]) assert.equal(r.status, 401);
  assert.equal(asked.length, 0);
});

test('a token is tried first, stored encrypted, never given back; a bad one leaves the old one', async () => {
  standIn();
  const { env, call } = await site(), good = token(20);
  assert.equal((await call('photo?date=' + today)).data.token.state, 'missing');
  assert.equal((await call('photo/token', { token: 'Bearer ' + good })).data.token.state, 'ok');
  assert.ok(!JSON.stringify(env.DB.raw.prepare('SELECT * FROM app_settings').all()).includes(good.slice(13, 40)));
  status = 401;
  assert.equal((await call('photo/token', { token: token(9, 'b') })).status, 409);
  assert.match((await call('photo/token', { token: token(-1) })).data.error, /หมดอายุ/);
  status = 200; asked = []; reports['77'] = [row('50000', 'เชียงใหม่', 'NoPhoto')];
  assert.equal((await call('photo/fetch', { date: today, vendor: '77', roundAt: nowAt() })).status, 200);
  assert.ok(asked.length === 3 && asked.every(a => a.auth === 'Bearer ' + good));
  assert.ok(!JSON.stringify((await call('photo?date=' + today)).data).includes(good));
  assert.equal((await call('photo/token', { remove: true })).data.token.state, 'missing');
});

test('rounds: totals must fit, old and future days, wrong input, refused token', async () => {
  standIn();
  const { call } = await site();
  const read = (vendor, date = today, roundAt = nowAt()) => call('photo/fetch', { date, vendor, roundAt });
  assert.match((await read('77')).data.error, /ยังไม่มี token/);
  await call('photo/token', { token: token(20) });
  reports['89759'] = [row('50000', 'เชียงใหม่', 'NoPhoto'), row('51000', 'ลำพูน', 'Completed')];
  reports['77'] = [row('50000', 'เชียงใหม่', 'NoPhoto')];
  const at = nowAt();
  for (const v of VENDORS) assert.equal((await read(v.id, today, at)).status, 200);
  const { rounds, vendors } = (await call('photo?date=' + today)).data;
  assert.equal(rounds.length, 1); assert.equal(rounds[0].complete, true);
  const all = countRound(rounds[0], vendors);
  assert.deepEqual([all.parcels, all.nophoto, all.offices.length], [3, 2, 2]);
  assert.deepEqual([all.offices[0].code, [...all.offices[0].by.map(b => `${b.vendor} ${b.nophoto}`)].sort().join()], ['50000', 'Lazada 1,Shopee 1']);
  reports['89759'].total = 9;
  assert.match((await read('89759')).data.error, /ไม่ตรงกับยอด/);
  for (const r of [await read('77', addDays(today, 1)), await read('77', addDays(today, -91)), await read('1'), await read('77', today, '2026-01-01T00:00'), await call('photo?date=x')]) assert.equal(r.status, 400);
  assert.equal((await read('77', addDays(today, -5))).status, 200);
  status = 403; assert.equal((await read('77')).status, 502);
  assert.equal((await call('photo?date=' + today)).data.token.state, 'ok');
  status = 401; assert.equal((await read('77')).status, 409);
  assert.equal((await call('photo?date=' + today)).data.token.state, 'refused');
});

test('parcels without a photo: encrypted, admins only, only of the newest complete round', async () => {
  standIn();
  const { env, call } = await site(), read = (vendor, roundAt) => call('photo/fetch', { date: today, vendor, roundAt });
  const minute = back => { const n = bangkokNow(new Date(Date.now() - back * 60e3)); return `${n.date}T${n.time}`; }, first = minute(3), second = minute(1);
  await call('photo/token', { token: token(20) });
  reports['89759'] = [row('50000', 'เชียงใหม่', 'NoPhoto'), row('51000', 'ลำพูน', 'NoPhoto'), row('51000', 'ลำพูน', 'NoPhoto', 'กก'), row('51000', 'ลำพูน', 'Completed', 'ถ่ายแล้ว')];
  for (const v of VENDORS) await read(v.id, first);
  const all = async () => (await call('photo?date=' + today)).data, stored = () => env.DB.raw.prepare('SELECT * FROM photo_items').all();
  let d = await all();
  assert.deepEqual(listItems(d.rounds[0], d.vendors).map(i => [i.code, i.barcode, i.officer, i.phones.join(), i.vendor]), [['51000', 'TESTCODE1', 'กก', '081-000-0000', 'Shopee'], ['51000', 'TESTCODE1', 'สมมติ ทดสอบ', '081-000-0000', 'Shopee'], ['50000', 'TESTCODE1', 'สมมติ ทดสอบ', '081-000-0000', 'Shopee']]);
  assert.ok(!JSON.stringify(d).includes('ถ่ายแล้ว'));
  assert.ok(stored().length === 6 && !/TESTCODE1|สมมติ|081-?000/.test(JSON.stringify(stored())));
  for (const v of VENDORS.slice(0, 5)) await read(v.id, second);
  d = await all();
  assert.equal(listItems(d.rounds[0], d.vendors).length, 3); // the newer round is not complete yet
  await read(VENDORS[5].id, second);
  d = await all();
  assert.equal(listItems(d.rounds[1], d.vendors).length, 3);
  assert.equal(d.rounds[0].parts.some(p => p.items), false);
  assert.ok(stored().every(r => r.round_at === second));
  env.DB.raw.exec('DELETE FROM photo_items'); // a round from before parcels were kept
  d = await all();
  assert.equal(listItems(d.rounds[1], d.vendors), null);
});

test('phone numbers: several, twice, a lost zero, and never a citizen number', () => {
  const is = (raw, ...want) => assert.deepEqual(phoneNumbers(raw), want, String(raw));
  is('0812345678', '081-234-5678'); is('812345678', '081-234-5678'); is('66812345678', '081-234-5678'); is('053-123456', '053-123-456');
  is('0812345678, 081-234-5678', '081-234-5678'); is('0812345678 / 0912345678, 0612345678', '081-234-5678', '091-234-5678', '061-234-5678');
  is('0812345678, 0912345678 0612345678', '081-234-5678', '091-234-5678', '061-234-5678'); is('0812345678, -', '081-234-5678'); is('081 234 5678', '081-234-5678');
  is('1234567890123 เลขที่บัตรประชาชน:, 0812345678', '081-234-5678'); is('1234567890123'); is('unknown'); is('name.su'); is(''); is(null);
});

test('timed round: five short runs, the last one reads what is missing; nothing without a token', async () => {
  standIn();
  const { env, call } = await site(), tick = m => worker.scheduled({ scheduledTime: Date.parse(`${today}T13:${m}:00+07:00`) }, env);
  await tick('05'); assert.equal(asked.length, 0);
  await call('photo/token', { token: token(20) }); asked = [];
  await tick('05'); assert.deepEqual([...new Set(asked.map(a => a.vendor))], ['89759']);
  status = 500; await tick('07'); status = 200;
  await tick('09'); await tick('11');
  assert.equal((await call('photo?date=' + today)).data.rounds[0].complete, false);
  asked = []; await tick('13');
  assert.deepEqual([...new Set(asked.map(a => a.vendor))], ['191227']);
  const d = (await call('photo?date=' + today)).data;
  assert.deepEqual([d.rounds.length, d.rounds[0].at, d.rounds[0].auto, d.rounds[0].complete, d.auto.ok], [1, `${today}T13:05`, true, true, true]);
});

test('clean-up: past days keep their newest complete round, old days go, other data stays; delete by hand', async () => {
  standIn();
  const { env, call } = await site(), raw = env.DB.raw;
  await call('photo?date=' + today); // makes the tables
  const add = (date, time, vendors, items = '') => vendors.forEach(v => {
    raw.prepare('INSERT INTO photo_rounds (report_date, round_at, vendor, rows, total, offices_json, read_at) VALUES (?, ?, ?, 1, 1, ?, ?)').run(date, `${date}T${time}`, v.id, '[["50000","x",1,0]]', '');
    raw.prepare('INSERT INTO photo_items VALUES (?, ?, ?, ?)').run(date, `${date}T${time}`, v.id, items);
  });
  const past = addDays(today, -1), old = addDays(today, -31), edge = addDays(today, -30), rest = addDays(today, -2);
  add(past, '12:05', VENDORS); add(past, '20:05', VENDORS); add(past, '21:05', VENDORS.slice(0, 3)); // the last one is not complete
  add(rest, '12:05', VENDORS.slice(0, 2)); add(old, '21:05', VENDORS); add(edge, '21:05', VENDORS); add(today, '12:05', VENDORS); add(today, '13:05', VENDORS);
  raw.prepare("INSERT INTO report_uploads (category, aging_group, report_date, data_at, uploaded_at, file_name, count_mode, total_qty, total_amount, row_count, office_count, warnings_json, offices_json) VALUES ('cod', '', ?, ?, '', '', 'rows', 1, 1, 1, 1, '[]', '[]')").run(old, old + 'T10:00');
  const rounds = () => raw.prepare('SELECT DISTINCT round_at r FROM photo_rounds ORDER BY 1').all().map(x => x.r), items = () => raw.prepare('SELECT DISTINCT round_at r FROM photo_items ORDER BY 1').all().map(x => x.r);
  await worker.scheduled({ scheduledTime: Date.parse(`${today}T13:11:00+07:00`) }, env);
  assert.equal(rounds().length, 8); // only the last run of a round cleans up
  await worker.scheduled({ scheduledTime: Date.parse(`${today}T13:13:00+07:00`) }, env);
  const left = [edge + 'T21:05', rest + 'T12:05', past + 'T20:05', past + 'T21:05', today + 'T12:05', today + 'T13:05'];
  assert.deepEqual(rounds(), left); assert.deepEqual(items(), left);
  const s = (await call('photo?date=' + today)).data.stored;
  assert.deepEqual([s.days, s.rounds, s.keepDays, s.bytes > 0], [4, 6, 30, true]);
  assert.equal((await call('photo/delete', { date: today, roundAt: today + 'T12:05' })).data.deleted, 1);
  assert.equal((await call('photo/delete', { date: past })).data.deleted, 2);
  assert.equal((await call('photo/delete', { date: past })).data.deleted, 0);
  for (const bad of [{}, { date: 'x' }, { date: today, roundAt: '%' }]) assert.equal((await call('photo/delete', bad)).status, 400);
  assert.deepEqual(rounds(), [edge + 'T21:05', rest + 'T12:05', today + 'T13:05']); assert.deepEqual(items(), rounds());
  assert.equal(raw.prepare('SELECT COUNT(*) n FROM report_uploads').get().n, 1);
});

test('Waiting: kept apart from NoPhoto, listed after it; a round from before Waiting was kept is known', async () => {
  standIn();
  const { env, call } = await site(), at = nowAt();
  await call('photo/token', { token: token(20) });
  reports['77'] = [row('50000', 'เชียงใหม่', 'Waiting', 'รอหนึ่ง'), row('50000', 'เชียงใหม่', '"waiting"', 'รอสอง'), row('51000', 'ลำพูน', 'NoPhoto', 'ไม่ถ่าย'), row('51000', 'ลำพูน', 'Waiting', 'รอสาม'), row('51000', 'ลำพูน', 'Completed', 'ถ่ายแล้ว')];
  for (const v of VENDORS) assert.equal((await call('photo/fetch', { date: today, vendor: v.id, roundAt: at })).status, 200);
  let d = (await call('photo?date=' + today)).data;
  const c = countRound(d.rounds[0], d.vendors);
  assert.deepEqual([c.parcels, c.nophoto, c.waiting, hasWaiting(d.rounds[0])], [5, 1, 3, true]);
  assert.deepEqual(c.offices.map(o => [o.code, o.nophoto, o.waiting]), [['51000', 1, 1], ['50000', 0, 2]]);
  assert.deepEqual(listItems(d.rounds[0], d.vendors).map(i => [i.state, i.code, i.officer]), [['nophoto', '51000', 'ไม่ถ่าย'], ['waiting', '50000', 'รอสอง'], ['waiting', '50000', 'รอหนึ่ง'], ['waiting', '51000', 'รอสาม']]);
  assert.ok(!JSON.stringify(d).includes('ถ่ายแล้ว') && !/รอหนึ่ง|TESTCODE1/.test(JSON.stringify(env.DB.raw.prepare('SELECT * FROM photo_items').all())));
  env.DB.raw.prepare("UPDATE photo_rounds SET offices_json = '[[\"50000\",\"เชียงใหม่\",4,1]]' WHERE vendor = '77'").run();
  d = (await call('photo?date=' + today)).data;
  assert.equal(hasWaiting(d.rounds[0]), false); assert.equal(countRound(d.rounds[0], d.vendors).nophoto, 1);
  await call('photo/delete', { date: today });
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) n FROM photo_items').get().n, 0);
});
