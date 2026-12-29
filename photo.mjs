// ParcelFlow menu (signed-in admins only): reads ePOD with the dashboard's own token and stores counts per post office.
// Barcode, officer and phone number are kept only for parcels without a photo: encrypted, for the newest complete round of a day.
import { addDays, bangkokNow, isDate, isDateTime } from './public/js/core.mjs';
import { officeCode } from './public/js/offices.mjs';

export const PHOTO_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS photo_rounds (report_date TEXT NOT NULL, round_at TEXT NOT NULL, vendor TEXT NOT NULL, rows INTEGER NOT NULL, total INTEGER NOT NULL, unknown INTEGER NOT NULL DEFAULT 0, auto INTEGER NOT NULL DEFAULT 0, offices_json TEXT NOT NULL, read_at TEXT NOT NULL, PRIMARY KEY(report_date, round_at, vendor))`,
  `CREATE TABLE IF NOT EXISTS photo_items (report_date TEXT NOT NULL, round_at TEXT NOT NULL, vendor TEXT NOT NULL, items TEXT NOT NULL, PRIMARY KEY(report_date, round_at, vendor))`
];
export const VENDORS = [['89759', 'Shopee'], ['204618', 'Shopee (4PL)'], ['77', 'Lazada'], ['191226', 'TikTok 191226'], ['191227', 'TikTok 191227'], ['191228', 'TikTok 191228']].map(([id, label]) => ({ id, label }));
const FETCH_DAYS = 90, KEEP_DAYS = 30, // how far back a day can be read, and how long it stays stored (it can be read again)
  WARN_MS = 3 * 86400e3, ASK_MS = 45e3;

/** A message that is safe to show. */
class PhotoError extends Error { constructor(text, status = 400) { super(text); this.status = status; } }

/* ---------- encryption, and the token: it is never sent to a browser ---------- */
const b64 = bytes => { let s = ''; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s); };
const unb64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
async function cryptoKey(env) {
  if (!env.SESSION_SECRET) throw new PhotoError('ระบบผู้ดูแลยังตั้งค่าไม่ครบ', 503);
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SESSION_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('parcelflow-token') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** Text → encrypted text for the database, and back. open() gives null when SESSION_SECRET was changed. */
async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return b64(iv) + '.' + b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(env), new TextEncoder().encode(text)));
}
async function open(env, sealed) {
  try {
    const [iv, data] = sealed.split('.').map(unb64);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await cryptoKey(env), data));
  } catch { return null; }
}
const readSetting = async (env, key) => (await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first())?.value || '';
const writeSetting = (env, key, value) => env.DB.prepare('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').bind(key, value, new Date().toISOString()).run();
const dropSetting = (env, key) => env.DB.prepare('DELETE FROM app_settings WHERE key = ?').bind(key).run();
async function readToken(env) {
  const stored = await readSetting(env, 'photo_token');
  return stored ? await open(env, stored) || '' : ''; // unreadable: the token must be pasted again
}
async function writeToken(env, token) {
  await writeSetting(env, 'photo_token', await seal(env, token));
  await dropSetting(env, 'photo_refused');
}
/** Accepts a bare token, "Bearer …" or a copied Authorization header. */
export function normalizeToken(raw) {
  const found = String(raw ?? '').match(/[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g) || [];
  if (found.length !== 1 || found[0].length > 6000) throw new PhotoError('รูปแบบ token ไม่ถูกต้อง ต้องเป็น token ชุดเดียวที่มี 3 ส่วนคั่นด้วยจุด');
  return found[0];
}
export function expiryOf(token) {
  try {
    const exp = JSON.parse(new TextDecoder().decode(unb64(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')))).exp;
    return Number.isFinite(exp) ? exp * 1000 : null;
  } catch { return null; }
}
async function tokenStatus(env) {
  const token = await readToken(env);
  if (!token) return { state: 'missing', expiresAt: null };
  const expiresAt = expiryOf(token), left = expiresAt - Date.now();
  const state = expiresAt && left <= 0 ? 'expired' : await readSetting(env, 'photo_refused') ? 'refused' : !expiresAt ? 'unknown' : left <= WARN_MS ? 'soon' : 'ok';
  return { state, expiresAt };
}

/* ---------- reading ePOD ---------- */
async function ask(env, token, params) {
  if (!/^https:\/\//.test(env.EPOD_URL || '')) throw new PhotoError('ยังไม่ได้ตั้งที่อยู่ของ ePOD (EPOD_URL) ใน Cloudflare', 503);
  let r;
  try { r = await fetch(env.EPOD_URL + '?' + new URLSearchParams(params), { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(ASK_MS) }); }
  catch { throw new PhotoError('ติดต่อ ParcelFlow ไม่ได้ หรือตอบช้าเกินไป กรุณาลองใหม่', 502); }
  if (r.status === 401) throw Object.assign(new PhotoError('ParcelFlow ไม่ยอมรับ token นี้', 409), { refused: true });
  if (r.status !== 200) throw new PhotoError(`ParcelFlow ตอบ HTTP ${r.status} กรุณาลองใหม่`, 502);
  return r;
}
async function readTotal(env, token, date, vendor) {
  const r = await ask(env, token, { from: date, to: date, vendorId: vendor, page: 1 });
  let total;
  try { total = (await r.json()).total; } catch { /* checked below */ }
  if (!Number.isInteger(total) || total < 0) throw new PhotoError('ParcelFlow ตอบข้อมูลไม่ครบ กรุณาลองใหม่', 502);
  return total;
}
const COLUMNS = 'รหัสคำสั่งซื้อ,บาร์โค้ด,สถานะ,รหัสไปรษณีย์,ชื่อไปรษณีย์,เขต,วันที่จัดส่ง,รหัสผู้ขาย,รหัสเนื้อหา,ชื่อผู้ใช้,ชื่อเจ้าหน้าที่,เบอร์โทรศัพท์,ภาพถ่าย';
const WIDTH = COLUMNS.split(',').length, BARCODE = 1, CODE = 3, NAME = 4, OFFICER = 10, PHONE = 11, PICTURE = WIDTH - 1;
/**
 * The phone numbers of a field, in groups and each once. The field is free text in ParcelFlow: several numbers, "unknown",
 * sometimes a citizen number. Only what is a Thai phone number is kept.
 */
export function phoneNumbers(raw) {
  const found = new Set();
  for (const part of String(raw ?? '').split(/[,/;]|\s+(?=0\d)/)) {
    if (!/^[\d\s+()-]+$/.test(part)) continue;
    let d = part.replace(/\D/g, '');
    if (/^66\d{8,9}$/.test(d)) d = '0' + d.slice(2); else if (/^[689]\d{8}$/.test(d)) d = '0' + d; // country code, or the first zero lost
    if (/^0[2-9]\d{7,8}$/.test(d)) found.add(`${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`);
  }
  return [...found];
}
/**
 * Counts an exported report. A report has about 1 MB and a Worker has little computing time,
 * so a line without quotes is only searched for the three fields that count; the others are taken apart.
 * → { rows, unknown, offices: [[code, name, parcels, without photo]], items: [[code, barcode, officer, phone]] }.
 * unknown: photo states this program does not know. items: the parcels without a photo.
 */
export function countPhotos(bytes) {
  const text = new TextDecoder().decode(bytes), size = text.length; // decode() drops the byte order mark
  const broken = () => new PhotoError('รายงานของ ParcelFlow ไม่สมบูรณ์ จึงยังไม่บันทึก', 502);
  const plain = s => { s = s.trim(); return (s[0] === '"' ? s.slice(1, -1).replaceAll('""', '"') : s).trim(); };
  const lineEnd = from => { const i = text.indexOf('\n', from); return i < 0 ? size : i; };
  let end = lineEnd(0);
  if (text.slice(0, end).replaceAll('"', '').trim() !== COLUMNS) throw new PhotoError('รูปแบบรายงานของ ParcelFlow เปลี่ยนไป จึงยังไม่บันทึก', 502);
  const byKey = new Map(), byCode = new Map(), items = [];
  let rows = 0, unknown = 0, quote = 0;
  /** Counts one parcel. → [code of its office, 1 when it waits for its photo] when it has no photo yet */
  const add = (key, name, picture) => {
    let office = byKey.get(key);
    if (!office) {
      const code = officeCode(plain(key));
      office = byCode.get(code) || [code, plain(name), 0, 0, 0]; // the same code can be written in more than one way
      byKey.set(key, office); byCode.set(code, office);
    }
    rows++; office[2]++;
    if (picture === 'Completed') return null;
    picture = plain(picture).toLowerCase();
    if (picture === 'nophoto') { office[3]++; return [office[0], 0]; }
    if (picture === 'waiting') { office[4]++; return [office[0], 1]; }
    if (picture !== 'completed') unknown++;
    return null;
  };
  const keep = (hit, fields) => { if (hit) items.push([hit[0], plain(fields[BARCODE]), plain(fields[OFFICER]), phoneNumbers(plain(fields[PHONE])).join(', '), hit[1]]); };
  for (let at = end + 1; at < size; at = end + 1) {
    end = lineEnd(at);
    if (quote >= 0 && quote < at) quote = text.indexOf('"', at);
    if (quote >= 0 && quote < end) { // commas and line breaks between quotes belong to the field
      let parts = text.slice(at, end).split('"');
      while (parts.length % 2 === 0) { if (end >= size) throw broken(); end = lineEnd(end + 1); parts = text.slice(at, end).split('"'); }
      for (let k = 1; k < parts.length; k += 2) parts[k] = parts[k].replaceAll(',', '\u0001');
      const fields = parts.join('"').split(',').map(f => f.replaceAll('\u0001', ','));
      if (fields.length !== WIDTH) throw broken();
      keep(add(fields[CODE], fields[NAME], fields[PICTURE]), fields);
      continue;
    }
    const stop = text[end - 1] === '\r' ? end - 1 : end;
    if (stop <= at) continue; // empty line
    let from = at;
    for (let k = 0; k < CODE; k++) { from = text.indexOf(',', from) + 1; if (!from || from > stop) throw broken(); }
    const codeEnd = text.indexOf(',', from), nameEnd = text.indexOf(',', codeEnd + 1), last = text.lastIndexOf(',', stop - 1);
    if (codeEnd < 0 || nameEnd < 0 || last <= nameEnd) throw broken();
    const hit = add(text.slice(from, codeEnd), text.slice(codeEnd + 1, nameEnd), text.slice(last + 1, stop));
    if (hit) { const fields = text.slice(at, stop).split(','); if (fields.length !== WIDTH) throw broken(); keep(hit, fields); }
  }
  return { rows, unknown, offices: [...byCode.values()], items };
}
/** One vendor of one day, stored only when the number of rows fits the totals read just before and after. */
async function readVendor(env, { date, vendor, roundAt, auto = false }) {
  const token = await readToken(env);
  if (!token) throw new PhotoError('ยังไม่มี token ของ ParcelFlow กรุณาวาง token ก่อน', 409);
  if ((expiryOf(token) ?? Infinity) <= Date.now()) throw new PhotoError('token หมดอายุแล้ว กรุณาวาง token ใหม่', 409);
  try {
    let before = await readTotal(env, token, date, vendor);
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await ask(env, token, { from: date, to: date, vendorId: vendor, isExport: 'true' });
      const found = countPhotos(new Uint8Array(await r.arrayBuffer())), after = await readTotal(env, token, date, vendor);
      if (found.rows >= Math.min(before, after) && found.rows <= Math.max(before, after)) {
        const items = found.items.length ? await seal(env, JSON.stringify(found.items)) : '';
        await env.DB.batch([env.DB.prepare('INSERT OR REPLACE INTO photo_rounds (report_date, round_at, vendor, rows, total, unknown, auto, offices_json, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(date, roundAt, vendor, found.rows, after, found.unknown, auto ? 1 : 0, JSON.stringify(found.offices), new Date().toISOString()),
        env.DB.prepare('INSERT OR REPLACE INTO photo_items (report_date, round_at, vendor, items) VALUES (?, ?, ?, ?)').bind(date, roundAt, vendor, items),
        // a complete round replaces the parcels of the rounds before it
        env.DB.prepare('DELETE FROM photo_items WHERE report_date = ?1 AND round_at < ?2 AND (SELECT COUNT(*) FROM photo_rounds WHERE report_date = ?1 AND round_at = ?2) = ?3').bind(date, roundAt, VENDORS.length)]);
        return { rows: found.rows, total: after };
      }
      before = after;
    }
  } catch (e) {
    if (e.refused) await writeSetting(env, 'photo_refused', new Date().toISOString());
    throw e;
  }
  throw new PhotoError('จำนวนที่ดึงได้ไม่ตรงกับยอดของ ePOD จึงยังไม่บันทึก กรุณาลองใหม่', 502);
}

/* ---------- clean-up ---------- */
/** Removes days that are too old and, for days that are over, every round that a later complete round replaced. */
async function cleanUp(env, today) {
  await env.DB.batch([
    ...['photo_rounds', 'photo_items'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE report_date < ?`).bind(addDays(today, -KEEP_DAYS))),
    env.DB.prepare('DELETE FROM photo_rounds WHERE report_date < ?1 AND EXISTS (SELECT 1 FROM photo_rounds n WHERE n.report_date = photo_rounds.report_date AND n.round_at > photo_rounds.round_at GROUP BY n.round_at HAVING COUNT(*) = ?2)').bind(today, VENDORS.length),
    env.DB.prepare('DELETE FROM photo_items WHERE NOT EXISTS (SELECT 1 FROM photo_rounds r WHERE r.report_date = photo_items.report_date AND r.round_at = photo_items.round_at)')
  ]);
}
async function readStored(env) {
  const size = c => `COALESCE(SUM(LENGTH(CAST(${c} AS BLOB))), 0)`;
  const r = await env.DB.prepare(`SELECT COUNT(DISTINCT report_date) days, COUNT(DISTINCT round_at || report_date) rounds, ${size('offices_json')} + (SELECT ${size('items')} FROM photo_items) bytes FROM photo_rounds`).first();
  return { ...r, keepDays: KEEP_DAYS };
}
/** One round of a day, or the whole day when no round is given. */
async function deletePhotos(env, date, roundAt) {
  const where = 'report_date = ?1 AND (?2 IS NULL OR round_at = ?2)', at = roundAt ?? null;
  const [{ n }] = (await env.DB.prepare(`SELECT COUNT(DISTINCT round_at) n FROM photo_rounds WHERE ${where}`).bind(date, at).all()).results;
  await env.DB.batch(['photo_items', 'photo_rounds'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE ${where}`).bind(date, at)));
  return n;
}

/* ---------- API ---------- */
/** The day's rounds, oldest first. All offices for the newest complete round; the others carry only offices without photos.
 *  items of a part: its parcels without a photo; null = that round was read before they were kept. */
async function readPhotos(env, date) {
  const rows = (await env.DB.prepare('SELECT * FROM photo_rounds WHERE report_date = ? ORDER BY round_at, vendor').bind(date).all()).results;
  const rounds = new Map();
  for (const r of rows) {
    if (!rounds.has(r.round_at)) rounds.set(r.round_at, { at: r.round_at, auto: !!r.auto, parts: [] });
    rounds.get(r.round_at).parts.push({ vendor: r.vendor, rows: r.rows, total: r.total, unknown: r.unknown, offices: JSON.parse(r.offices_json) });
  }
  const list = [...rounds.values()].map(r => ({ ...r, complete: VENDORS.every(v => r.parts.some(p => p.vendor === v.id)) }));
  const newest = list.findLast(r => r.complete);
  for (const r of list) if (r !== newest) for (const p of r.parts) p.offices = p.offices.filter(o => o[3] || o[4]);
  if (newest) {
    const kept = new Map((await env.DB.prepare('SELECT vendor, items FROM photo_items WHERE report_date = ? AND round_at = ?').bind(date, newest.at).all()).results.map(r => [r.vendor, r.items]));
    for (const p of newest.parts) p.items = !kept.has(p.vendor) ? null : kept.get(p.vendor) ? JSON.parse(await open(env, kept.get(p.vendor)) || 'null') : [];
  }
  let auto = null;
  try { auto = JSON.parse(await readSetting(env, 'photo_auto')); } catch { /* no timed round yet */ }
  return { date, vendors: VENDORS, token: await tokenStatus(env), auto, stored: await readStored(env), rounds: list };
}
/** The caller has checked that an admin is signed in. */
export async function photoRoute(request, env, url, json) {
  const p = url.pathname.slice('/api/photo'.length), post = request.method === 'POST';
  try {
    if (!p && !post) {
      const date = url.searchParams.get('date');
      if (!isDate(date)) throw new PhotoError('วันที่ไม่ถูกต้อง');
      return json(await readPhotos(env, date));
    }
    if (!post || !['/token', '/fetch', '/delete'].includes(p)) return json({ error: 'ไม่พบ API' }, 404);
    if (Number(request.headers.get('Content-Length')) > 10000) throw new PhotoError('ข้อมูลเกินขนาดที่กำหนด', 413);
    let input;
    try { input = await request.json(); } catch { /* checked next */ }
    if (!input || typeof input !== 'object') throw new PhotoError('ข้อมูลไม่ถูกต้อง');
    if (p === '/token') {
      if (input.remove === true) { await dropSetting(env, 'photo_token'); await dropSetting(env, 'photo_refused'); return json({ ok: true, token: await tokenStatus(env) }); }
      const token = normalizeToken(input.token), expires = expiryOf(token);
      if (expires && expires <= Date.now()) throw new PhotoError('token นี้หมดอายุแล้ว ระบบยังใช้ค่าเดิม');
      await readTotal(env, token, bangkokNow().date, '77'); // ParcelFlow must accept it before it replaces the old one
      await writeToken(env, token);
      return json({ ok: true, token: await tokenStatus(env) });
    }
    const { date, vendor, roundAt } = input, now = bangkokNow();
    if (p === '/delete') {
      if (!isDate(date) || (roundAt != null && !isDateTime(roundAt))) throw new PhotoError('วันที่หรือรอบไม่ถูกต้อง');
      return json({ ok: true, deleted: await deletePhotos(env, date, roundAt) });
    }
    if (!isDate(date) || date > now.date || date < addDays(now.date, -FETCH_DAYS)) throw new PhotoError(`ดึงได้เฉพาะวันนี้และย้อนหลังไม่เกิน ${FETCH_DAYS} วัน`);
    if (!VENDORS.some(v => v.id === vendor)) throw new PhotoError('ไม่รู้จักผู้ขายนี้');
    if (!isDateTime(roundAt) || Math.abs(Date.parse(roundAt + ':00+07:00') - Date.now()) > 15 * 60e3) throw new PhotoError('เวลาของรอบไม่ถูกต้อง กรุณาตรวจนาฬิกาของเครื่องนี้');
    return json({ ok: true, ...await readVendor(env, { date, vendor, roundAt }) });
  } catch (e) {
    if (e instanceof PhotoError) return json({ error: e.message, ...(e.refused ? { refused: true } : {}) }, e.status);
    throw e;
  }
}

/* ---------- timed rounds ---------- */
// A round is spread over five runs two minutes apart, so that each run has little to count. The last one reads what is still missing.
const STEPS = [['89759'], ['191227'], ['204618', '77'], ['191226', '191228']];
export async function photoTick(env, time) {
  const now = bangkokNow(new Date(time)), minute = Number(now.time.slice(3)), step = Math.floor((minute - 5) / 2);
  if (step < 0 || step > STEPS.length) return;
  if (step === STEPS.length) await cleanUp(env, now.date);
  if (await readSetting(env, 'photo_token') === '') return; // not in use yet
  const roundAt = `${now.date}T${now.time.slice(0, 2)}:05`, have = async () => new Set((await env.DB.prepare('SELECT vendor FROM photo_rounds WHERE report_date = ? AND round_at = ?').bind(now.date, roundAt).all()).results.map(r => r.vendor));
  const done = await have(), todo = (STEPS[step] || VENDORS.map(v => v.id)).filter(v => !done.has(v));
  let error = '';
  for (const vendor of todo) {
    try { await readVendor(env, { date: now.date, vendor, roundAt, auto: true }); }
    catch (e) { error = e instanceof PhotoError ? e.message : 'ระบบประมวลผลไม่สำเร็จ'; if (e.refused || !(e instanceof PhotoError)) break; }
  }
  if (step < STEPS.length) return;
  await writeSetting(env, 'photo_auto', JSON.stringify({ at: roundAt, ok: (await have()).size === VENDORS.length, error }));
}
