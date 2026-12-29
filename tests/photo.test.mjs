// ParcelFlow menu: made-up reports from a stand-in for ePOD. No real data and no real token.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';
import { createD1 } from '../dev/d1-shim.mjs';
import { countPhotos, expiryOf, normalizeToken, VENDORS } from '../photo.mjs';
import { countRound } from '../public/js/photos.mjs';
import { addDays, bangkokNow } from '../public/js/core.mjs';

const HEAD = 'รหัสคำสั่งซื้อ,บาร์โค้ด,สถานะ,รหัสไปรษณีย์,ชื่อไปรษณีย์,เขต,วันที่จัดส่ง,รหัสผู้ขาย,รหัสเนื้อหา,ชื่อผู้ใช้,ชื่อเจ้าหน้าที่,เบอร์โทรศัพท์,ภาพถ่าย';
const row = (code, name, pic, officer = 'สมมติ ทดสอบ') => `1,TESTCODE1,S,${code},${name},5,2026-12-29,1,2,u,${officer},0000000000,${pic}`;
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
    assert.deepEqual(r.offices, [['50000', 'เชียงใหม่', 2, 1], ['50110', 'ฝาง', 3, 1], ['00174', 'x', 1, 0]]);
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
  for (const r of [await call('photo?date=' + today), await call('photo/token', { token: token(5) }), await call('photo/fetch', { date: today, vendor: '77', roundAt: nowAt() })]) assert.equal(r.status, 401);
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
  const seen = JSON.stringify((await call('photo?date=' + today)).data);
  assert.ok(!seen.includes(good) && !/TESTCODE1|สมมติ|0000000000/.test(seen + JSON.stringify(env.DB.raw.prepare('SELECT * FROM photo_rounds').all())));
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
  const all = countRound(rounds[0], vendors), area = countRound(rounds[0], vendors, true);
  assert.deepEqual([all.parcels, all.nophoto, all.offices.length], [3, 2, 2]);
  assert.deepEqual([area.parcels, area.nophoto, [...area.offices[0].by].sort().join()], [2, 2, 'Lazada 1,Shopee 1']);
  reports['89759'].total = 9;
  assert.match((await read('89759')).data.error, /ไม่ตรงกับยอด/);
  for (const r of [await read('77', addDays(today, 1)), await read('77', addDays(today, -91)), await read('1'), await read('77', today, '2026-01-01T00:00'), await call('photo?date=x')]) assert.equal(r.status, 400);
  assert.equal((await read('77', addDays(today, -5))).status, 200);
  status = 403; assert.equal((await read('77')).status, 502);
  assert.equal((await call('photo?date=' + today)).data.token.state, 'ok');
  status = 401; assert.equal((await read('77')).status, 409);
  assert.equal((await call('photo?date=' + today)).data.token.state, 'refused');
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
