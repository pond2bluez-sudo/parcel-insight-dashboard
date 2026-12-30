import {
  CATEGORIES, MAX_ROWS, isDate, isDateTime, validGroup, normalizeGroup, summarize, detectColumns, addDays, bangkokNow, provinceOf, NO_PROVINCE
} from './public/js/core.mjs';
import { duplicateLevel, setKey } from './public/js/checks.mjs';
import { AREA, OFFICE_NAMES } from './public/js/offices.mjs';
import { PHOTO_SCHEMA, photoRoute, photoTick } from './photo.mjs';

// Tables are created on demand (Workers Builds deploys code only and does not run D1 migrations).
// The legacy `snapshots` / `snapshot_chunks` tables are never modified; their rows are read as hourly history.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT NOT NULL, snapshot_date TEXT NOT NULL, hour INTEGER NOT NULL, headers_json TEXT NOT NULL, office_field TEXT NOT NULL DEFAULT '', status_field TEXT NOT NULL DEFAULT '', date_field TEXT NOT NULL DEFAULT '', row_count INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, UNIQUE(category, snapshot_date, hour))`,
  `CREATE TABLE IF NOT EXISTS snapshot_chunks (snapshot_id INTEGER NOT NULL, chunk_index INTEGER NOT NULL, rows_json TEXT NOT NULL, PRIMARY KEY(snapshot_id, chunk_index))`,
  `CREATE TABLE IF NOT EXISTS auth_attempts (ip_key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, failed_count INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS report_uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL CHECK(category IN ('cod','return','movement')),
    aging_group TEXT NOT NULL DEFAULT '',
    report_date TEXT NOT NULL,
    data_at TEXT NOT NULL,
    uploaded_at TEXT NOT NULL,
    file_name TEXT NOT NULL DEFAULT '',
    count_mode TEXT NOT NULL DEFAULT 'quantity',
    total_qty INTEGER,
    total_amount REAL,
    row_count INTEGER NOT NULL DEFAULT 0,
    office_count INTEGER NOT NULL DEFAULT 0,
    warnings_json TEXT NOT NULL DEFAULT '[]',
    offices_json TEXT NOT NULL DEFAULT '[]',
    updated_by TEXT NOT NULL DEFAULT '',
    UNIQUE(category, aging_group, report_date, data_at)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_report_uploads_date ON report_uploads(report_date, data_at)`,
  `CREATE TABLE IF NOT EXISTS auto_rounds (machine_id TEXT NOT NULL, round_at TEXT NOT NULL, started_by TEXT NOT NULL, machine TEXT NOT NULL DEFAULT '', version TEXT NOT NULL DEFAULT '', site TEXT NOT NULL DEFAULT '', level TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', ended TEXT NOT NULL DEFAULT '', next_at TEXT, items_json TEXT NOT NULL DEFAULT '[]', reported_at TEXT NOT NULL, PRIMARY KEY(machine_id, round_at, started_by))`,
  `CREATE TABLE IF NOT EXISTS area_offices (area TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL, PRIMARY KEY(area, code))`,
  `CREATE TABLE IF NOT EXISTS area_edits (area TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', hidden INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY(area, code))`,
  `CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS upload_keys (machine_id TEXT PRIMARY KEY, machine TEXT NOT NULL DEFAULT '', key_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, used_at TEXT)`,
  ...PHOTO_SCHEMA
];
// Remembers only that the tables are there, never the running work: a promise of a request that was cut off
// never settles, and every later request that waits for it fails. Doing the work twice is harmless.
const schemaReady = new WeakSet();
async function ensureSchema(env) {
  if (schemaReady.has(env.DB)) return;
  await env.DB.batch(SCHEMA.map(s => env.DB.prepare(s)));
  schemaReady.add(env.DB);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        await ensureSchema(env);
        return secure(await route(request, env, url));
      }
      return secure(await env.ASSETS.fetch(request));
    } catch (error) {
      console.error('api', url.pathname, error?.message); // seen only in the Worker log
      return secure(json({ error: 'ระบบประมวลผลคำขอไม่สำเร็จ' }, 500));
    }
  },
  /** Timed rounds of the ParcelFlow menu, see `triggers` in wrangler.jsonc. */
  async scheduled(controller, env) {
    await ensureSchema(env);
    await photoTick(env, controller.scheduledTime);
  }
};

async function route(request, env, url) {
  const p = url.pathname, m = request.method;
  if (p === '/api/session' && m === 'GET') return json({ admin: await isAdmin(request, env), ...((await sender(request, env)) ? { sender: true } : {}) });
  if (p === '/api/login' && m === 'POST') return login(request, env);
  if (p === '/api/logout' && m === 'POST') return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': '__Host-parcel_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict' } });
  if (p === '/api/day' && m === 'GET') return readDay(url, env);
  if (p === '/api/dates' && m === 'GET') return readDates(env);
  if (p === '/api/latest' && m === 'GET') return readLatest(url, env);
  if (p === '/api/upload' && m === 'POST') {
    if (await isAdmin(request, env)) return saveUpload(request, env);
    const from = await sender(request, env);
    return from ? saveUpload(request, env, from) : json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
  }
  if (p === '/api/delete' && m === 'POST') {
    if (!(await isAdmin(request, env))) return json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
    return deleteUpload(request, env);
  }
  if (p === '/api/storage' && m === 'GET') {
    if (!(await isAdmin(request, env))) return json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
    return readStorage(env);
  }
  if (p === '/api/purge' && m === 'POST') {
    if (!(await isAdmin(request, env))) return json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
    return purgeRange(request, env);
  }
  if (p === '/api/rounds' && (m === 'GET' || m === 'POST')) {
    const admin = await isAdmin(request, env), from = !admin && m === 'POST' ? await sender(request, env) : null;
    if (!admin && !from) return json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
    return m === 'GET' ? readRounds(env) : saveRound(request, env, from);
  }
  if (['/api/keys', '/api/keys/revoke'].includes(p)) {
    if (!(await isAdmin(request, env))) return json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
    if (p === '/api/keys' && m === 'GET') return json({ keys: await readKeys(env) });
    if (m === 'POST') return p === '/api/keys' ? allowMachine(request, env) : revokeMachine(request, env);
  }
  if (p === '/api/rounds/main' && m === 'POST') {
    if (!(await isAdmin(request, env))) return json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
    return saveMain(request, env);
  }
  if (p === '/api/rounds/turn' && m === 'POST') return readTurn(request, env); // asked by the extension before a timed round, also while signed out
  if (p === '/api/area' && m === 'GET') return readArea(env); // every viewer needs the codes to draw the menus of the area
  if (p === '/api/area' && m === 'POST') {
    if (!(await isAdmin(request, env))) return json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
    return saveArea(request, env);
  }
  if (p === '/api/area/found' && m === 'GET') {
    if (!(await isAdmin(request, env))) return json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
    return readFound(env);
  }
  if (p === '/api/photo' || p.startsWith('/api/photo/')) {
    if (!(await isAdmin(request, env))) return json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
    return photoRoute(request, env, url, json);
  }
  return json({ error: 'ไม่พบ API' }, 404);
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
function secure(response) {
  const h = new Headers(response.headers);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'same-origin');
  h.set('X-Frame-Options', 'DENY');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  h.set('Cache-Control', 'no-store');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: h });
}

/* ---------- auth (unchanged behaviour) ---------- */
function encBytes(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); }
function decBytes(text) { const s = text.replaceAll('-', '+').replaceAll('_', '/'); const raw = atob(s + '='.repeat((4 - s.length % 4) % 4)); return Uint8Array.from(raw, c => c.charCodeAt(0)); }
async function sign(data, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return encBytes(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))));
}
function same(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
// Username is not secret: defaults to 'admin' when ADMIN_USERNAME is not set. Password and session secret stay required.
const adminUser = env => String(env.ADMIN_USERNAME || 'admin');
async function sessionToken(username, env) { const payload = encBytes(new TextEncoder().encode(JSON.stringify({ u: username, exp: Date.now() + 12 * 60 * 60 * 1000 }))); return `${payload}.${await sign(payload, env.SESSION_SECRET)}`; }
async function isAdmin(request, env) {
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(/(?:^|;\s*)__Host-parcel_session=([^;]+)/);
  if (!m || !env.SESSION_SECRET) return false;
  const parts = m[1].split('.');
  if (parts.length !== 2 || !same(await sign(parts[0], env.SESSION_SECRET), parts[1])) return false;
  try { const p = JSON.parse(new TextDecoder().decode(decBytes(parts[0]))); return p.u === adminUser(env) && Number(p.exp) > Date.now(); } catch { return false; }
}
async function login(request, env) {
  if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) return json({ error: 'ระบบผู้ดูแลยังตั้งค่าไม่ครบ: ต้องตั้ง Secrets ' + ['ADMIN_PASSWORD', 'SESSION_SECRET'].filter(k => !env[k]).join(', ') + ' ใน Cloudflare (Workers → parcel-insight-secure → Settings → Variables and Secrets)' }, 503);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipKey = encBytes(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip))));
  const now = Date.now(), windowStart = now - 15 * 60 * 1000;
  const attempts = await env.DB.prepare('SELECT window_start AS start, failed_count AS failed FROM auth_attempts WHERE ip_key = ?').bind(ipKey).first();
  if (attempts && attempts.start > windowStart && attempts.failed >= 10) return json({ error: 'ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอ 15 นาที' }, 429);
  let data;
  try { data = await request.json(); } catch { return json({ error: 'ข้อมูลเข้าสู่ระบบไม่ถูกต้อง' }, 400); }
  if (!same(String(data.username || ''), adminUser(env)) || !same(String(data.password || ''), env.ADMIN_PASSWORD)) {
    const failed = attempts && attempts.start > windowStart ? attempts.failed + 1 : 1;
    await env.DB.prepare('INSERT INTO auth_attempts (ip_key, window_start, failed_count) VALUES (?, ?, ?) ON CONFLICT(ip_key) DO UPDATE SET window_start = excluded.window_start, failed_count = excluded.failed_count').bind(ipKey, attempts && attempts.start > windowStart ? attempts.start : now, failed).run();
    return json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }, 401);
  }
  await env.DB.prepare('DELETE FROM auth_attempts WHERE ip_key = ?').bind(ipKey).run();
  const token = await sessionToken(adminUser(env), env);
  return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': `__Host-parcel_session=${token}; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict` } });
}

/* ---------- computers that send their own rounds ---------- */
// An admin allows a computer once, from the extension on that computer. It then holds a random key; only the hash is stored here.
// The key can add a new set that was read from QMS just now and tell how its rounds went. Everything else stays with a signed-in admin.
const KEYS_MAX = 20, SEND_LATE = 4 * 3600e3, SEND_EARLY = 10 * 60e3; // readings wait up to 3 hours in the extension
const hashOf = async key => encBytes(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))));
async function sender(request, env) {
  const key = request.headers.get('X-Upload-Key') || '';
  if (!/^[\w-]{43}$/.test(key)) return null;
  const row = await env.DB.prepare('SELECT machine_id AS machineId, used_at AS usedAt FROM upload_keys WHERE key_hash = ?').bind(await hashOf(key)).first();
  if (row && (!row.usedAt || Date.now() - Date.parse(row.usedAt) > 60e3)) await env.DB.prepare('UPDATE upload_keys SET used_at = ? WHERE machine_id = ?').bind(new Date().toISOString(), row.machineId).run();
  return row || null;
}
async function readKeys(env) {
  return (await env.DB.prepare('SELECT machine_id AS machineId, machine, created_at AS createdAt, used_at AS usedAt FROM upload_keys ORDER BY created_at').all()).results;
}
const isMachineId = v => typeof v === 'string' && /^[\w-]{8,40}$/.test(v);
const machineIdOf = async request => { try { const input = await request.json(); return isMachineId(input?.machineId) ? input : null; } catch { return null; } };
async function allowMachine(request, env) {
  const input = await machineIdOf(request);
  if (!input) return json({ error: 'ข้อมูลของเครื่องไม่ถูกต้อง' }, 400);
  const others = await env.DB.prepare('SELECT COUNT(*) AS n FROM upload_keys WHERE machine_id <> ?').bind(input.machineId).first();
  if (others.n >= KEYS_MAX) return json({ error: `อนุญาตได้ไม่เกิน ${KEYS_MAX} เครื่อง กรุณายกเลิกสิทธิ์เครื่องที่ไม่ใช้แล้วก่อน` }, 409);
  const key = encBytes(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare('INSERT OR REPLACE INTO upload_keys (machine_id, machine, key_hash, created_at, used_at) VALUES (?, ?, ?, ?, NULL)')
    .bind(input.machineId, typeof input.machine === 'string' ? input.machine.trim().slice(0, 40) : '', await hashOf(key), new Date().toISOString()).run();
  return json({ ok: true, key }); // shown to that computer this one time
}
async function revokeMachine(request, env) {
  const input = await machineIdOf(request);
  if (!input) return json({ error: 'ข้อมูลของเครื่องไม่ถูกต้อง' }, 400);
  const r = await env.DB.prepare('DELETE FROM upload_keys WHERE machine_id = ?').bind(input.machineId).run();
  return json({ ok: true, revoked: r.meta?.changes ?? null });
}
/** Why a computer may not save this set by itself, or ''. */
function notOwn(input) {
  const { reportDate, dataAt, fileName, replace } = input || {}, age = isDateTime(dataAt) ? Date.now() + 7 * 3600e3 - Date.parse(dataAt + ':00Z') : NaN;
  if (replace) return 'การบันทึกทับชุดเดิมต้องเข้าสู่ระบบผู้ดูแล';
  if (!String(fileName || '').startsWith('QMS อัตโนมัติ ')) return 'การอัปโหลดไฟล์เองต้องเข้าสู่ระบบผู้ดูแล';
  if (age < -SEND_EARLY) return 'เวลาของข้อมูลเร็วกว่าเวลาจริง กรุณาตรวจนาฬิกาของเครื่องที่ส่ง';
  if (!(age <= SEND_LATE) || reportDate !== dataAt.slice(0, 10)) return 'เครื่องที่ส่งเองส่งได้เฉพาะข้อมูลที่เพิ่งอ่านจาก QMS ข้อมูลย้อนหลังต้องเข้าสู่ระบบผู้ดูแล';
  return '';
}

/* ---------- reading ---------- */
function uploadFromRow(r) {
  const warnings = JSON.parse(r.warnings_json || '[]');
  return {
    id: r.id, source: 'upload', category: r.category, group: r.aging_group, reportDate: r.report_date, dataAt: r.data_at,
    uploadedAt: r.uploaded_at, fileName: r.file_name, countMode: r.count_mode,
    totalQty: r.total_qty, totalAmount: r.total_amount, rowCount: r.row_count, officeCount: r.office_count,
    warnings, offices: JSON.parse(r.offices_json || '[]'), updatedBy: r.updated_by
  };
}

async function readDay(url, env) {
  const date = url.searchParams.get('date');
  if (!isDate(date)) return json({ error: 'วันที่ไม่ถูกต้อง' }, 400);
  const rows = await env.DB.prepare('SELECT * FROM report_uploads WHERE report_date = ? ORDER BY data_at, category, aging_group').bind(date).all();
  const uploads = rows.results.map(uploadFromRow);
  const legacy = await readLegacy(date, env);
  return json({ date, uploads: [...uploads, ...legacy] });
}

// The newest day before `before` that has sets of a category: some reports (Shopee / TikTok) come later in the day than others.
async function readLatest(url, env) {
  const category = url.searchParams.get('category'), before = url.searchParams.get('before');
  if (!Object.hasOwn(CATEGORIES, category || '') || !isDate(before)) return json({ error: 'หมวดหรือวันที่ไม่ถูกต้อง' }, 400);
  const rows = await env.DB.prepare(`SELECT * FROM report_uploads WHERE category = ?1 AND aging_group <> '' AND report_date =
    (SELECT MAX(report_date) FROM report_uploads WHERE category = ?1 AND aging_group <> '' AND report_date < ?2) ORDER BY data_at, aging_group`).bind(category, before).all();
  return json({ date: rows.results[0]?.report_date || '', uploads: rows.results.map(uploadFromRow) });
}

async function readDates(env) {
  const rows = await env.DB.prepare(`SELECT report_date AS date, COUNT(*) AS n FROM report_uploads GROUP BY report_date
    UNION ALL SELECT snapshot_date AS date, COUNT(*) AS n FROM snapshots GROUP BY snapshot_date ORDER BY date DESC LIMIT 120`).all();
  const by = new Map();
  for (const r of rows.results) by.set(r.date, (by.get(r.date) || 0) + r.n);
  return json({ dates: [...by].map(([date, n]) => ({ date, sets: n })) });
}

// Legacy hourly snapshots → one read-only set per category / aging group, time HH:00, flagged as legacy.
async function readLegacy(date, env) {
  const snaps = await env.DB.prepare('SELECT id, category, hour, headers_json, office_field, updated_at FROM snapshots WHERE snapshot_date = ? ORDER BY hour, category').bind(date).all();
  const out = [];
  for (const s of snaps.results) {
    if (!CATEGORIES[s.category]) continue;
    const chunks = await env.DB.prepare('SELECT rows_json FROM snapshot_chunks WHERE snapshot_id = ? ORDER BY chunk_index').bind(s.id).all();
    const rows = chunks.results.flatMap(c => JSON.parse(c.rows_json));
    const headers = JSON.parse(s.headers_json || '[]');
    const cols = detectColumns(headers);
    const codeKey = cols.code >= 0 ? headers[cols.code] : (s.office_field || '');
    const nameKey = cols.name >= 0 ? headers[cols.name] : '';
    const qtyKey = cols.qty >= 0 ? headers[cols.qty] : '';
    const amountKey = cols.amount >= 0 ? headers[cols.amount] : '';
    const byGroup = new Map();
    for (const r of rows) {
      const g = normalizeGroup(s.category, r['ช่วงวันคงค้าง']);
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g).push(r);
    }
    for (const [group, list] of byGroup) {
      const records = list.map((r, i) => ({ line: i + 2, code: String(r[codeKey] ?? '').trim(), name: String(r[nameKey] ?? '').trim(), qty: qtyKey ? r[qtyKey] : undefined, amount: amountKey ? r[amountKey] : undefined }));
      const mode = qtyKey ? 'quantity' : (CATEGORIES[s.category].requireQty ? 'quantity' : 'rowcount');
      const sum = qtyKey || mode === 'rowcount'
        ? summarize(records, { category: s.category, mode, hasAmount: !!amountKey })
        : { valid: false, totalQty: null, totalAmount: null, rowCount: records.length, offices: [], issues: [{ reason: 'ข้อมูลเดิมไม่มีคอลัมน์ จำนวน(ชิ้น)' }], warnings: [] };
      const hh = String(s.hour).padStart(2, '0');
      out.push({
        id: `legacy-${s.id}-${group || 'all'}`, source: 'legacy', category: s.category, group, reportDate: date, dataAt: `${date}T${hh}:00`,
        uploadedAt: s.updated_at, fileName: 'ข้อมูลเดิม (บันทึกระดับชั่วโมง)', countMode: mode,
        totalQty: sum.totalQty, totalAmount: sum.totalAmount, rowCount: sum.rowCount, officeCount: sum.offices.length,
        warnings: [{ reason: 'ข้อมูลเดิมบันทึกเฉพาะชั่วโมง ไม่มีนาทีจริง' }, ...sum.warnings],
        issueSummary: sum.valid ? '' : [...new Set(sum.issues.map(i => i.reason))].join(', '),
        offices: sum.offices
      });
    }
  }
  return out;
}

/* ---------- writing ---------- */
/** from: the computer that sends by itself, or null when an admin is signed in. */
async function saveUpload(request, env, from = null) {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > 5 * 1024 * 1024) return json({ error: 'ข้อมูลเกินขนาดที่กำหนด (5 MB)' }, 413);
  let input;
  try { input = JSON.parse(text); } catch { return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400); }
  const refused = from ? notOwn(input) : '';
  if (refused) return json({ error: refused }, 403);
  const { category, group = '', reportDate, dataAt, replace = false } = input || {};
  const cat = CATEGORIES[category];
  if (!cat) return json({ error: 'หมวดรายงานไม่ถูกต้อง' }, 400);
  if (!validGroup(category, group)) return json({ error: category === 'movement' ? 'กรุณาเลือกรหัสลูกค้า Shopee / TikTok ให้ถูกต้อง' : 'กรุณาเลือกช่วงวันคงค้างให้ถูกต้อง' }, 400);
  if (!isDate(reportDate) || !isDateTime(dataAt)) return json({ error: 'วันที่หรือเวลาของชุดข้อมูลไม่ถูกต้อง' }, 400);
  const dataDate = dataAt.slice(0, 10);
  if (dataDate !== reportDate && dataDate !== addDays(reportDate, 1)) return json({ error: 'เวลาของชุดข้อมูลต้องอยู่ในวันที่รายงานหรือหลังเที่ยงคืนของวันถัดไป' }, 400);
  if (!Array.isArray(input.records) || input.records.length > MAX_ROWS) return json({ error: `รองรับไม่เกิน ${MAX_ROWS.toLocaleString('en-US')} แถวต่อชุดข้อมูล` }, 413);
  if (input.countMode === 'rowcount') return json({ error: 'ต้องรวมจากคอลัมน์ จำนวน(ชิ้น) ห้ามใช้จำนวนแถว' }, 422);
  const mode = 'quantity';
  const records = input.records.map((r, i) => ({
    line: Number.isInteger(r?.line) ? r.line : i + 2,
    code: String(r?.code ?? '').slice(0, 60).trim(),
    name: String(r?.name ?? '').slice(0, 200).trim(),
    qty: typeof r?.qty === 'number' || typeof r?.qty === 'string' ? r.qty : null,
    amount: typeof r?.amount === 'number' || typeof r?.amount === 'string' ? r.amount : null
  }));
  // Totals are always recomputed on the server.
  // An empty list is an error, unless the sender says that the source itself reports 0 pieces.
  const sum = input.zero === true && !records.length
    ? { valid: true, totalQty: 0, totalAmount: cat.money && input.hasAmount ? 0 : null, rowCount: 0, offices: [], issues: [], warnings: [] }
    : summarize(records, { category, mode, hasAmount: !!input.hasAmount });
  if (!sum.valid) return json({ error: 'ข้อมูลจำนวนชิ้นไม่ถูกต้อง จึงไม่บันทึกยอดรวม', issues: sum.issues.slice(0, 50), issueCount: sum.issues.length }, 422);

  const existing = await env.DB.prepare('SELECT * FROM report_uploads WHERE category = ? AND aging_group = ? AND report_date = ? AND data_at = ?').bind(category, group, reportDate, dataAt).first();
  if (existing && !replace) return json({ error: 'มีชุดข้อมูลที่ตรงกันอยู่แล้ว', existing: uploadFromRow(existing) }, 409);

  // The same pieces at every office as another stored set: one file saved twice. Saved only when the admin accepted that very set.
  const accept = new Set(Array.isArray(input.accept) ? input.accept.map(String) : []);
  const mine = { category, group, reportDate, dataAt, offices: sum.offices, totalAmount: sum.totalAmount };
  const like = await env.DB.prepare('SELECT * FROM report_uploads WHERE total_qty = ? AND office_count = ? ORDER BY data_at DESC LIMIT 200').bind(sum.totalQty, sum.offices.length).all();
  const duplicates = like.results.map(uploadFromRow).filter(u => setKey(u) !== setKey(mine) && !accept.has(setKey(u)) && duplicateLevel(mine, u) === 'confirm');
  if (duplicates.length) return json({ error: 'ข้อมูลเหมือนกับชุดที่บันทึกไว้แล้วทุกที่ทำการ', duplicates: duplicates.slice(0, 5).map(u => ({ category: u.category, group: u.group, reportDate: u.reportDate, dataAt: u.dataAt, totalQty: u.totalQty, officeCount: u.officeCount })) }, 409);

  const uploadedAt = new Date().toISOString();
  const args = [category, group, reportDate, dataAt, uploadedAt, String(input.fileName || '').slice(0, 200), mode, sum.totalQty, sum.totalAmount, sum.rowCount, sum.offices.length, JSON.stringify(sum.warnings.slice(0, 50)), JSON.stringify(sum.offices), from ? 'auto' : adminUser(env)];
  await env.DB.prepare(`INSERT INTO report_uploads (category, aging_group, report_date, data_at, uploaded_at, file_name, count_mode, total_qty, total_amount, row_count, office_count, warnings_json, offices_json, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(category, aging_group, report_date, data_at) DO UPDATE SET uploaded_at=excluded.uploaded_at, file_name=excluded.file_name, count_mode=excluded.count_mode,
    total_qty=excluded.total_qty, total_amount=excluded.total_amount, row_count=excluded.row_count, office_count=excluded.office_count,
    warnings_json=excluded.warnings_json, offices_json=excluded.offices_json, updated_by=excluded.updated_by`).bind(...args).run();
  return json({ ok: true, replaced: !!existing, totalQty: sum.totalQty, totalAmount: sum.totalAmount, rowCount: sum.rowCount, officeCount: sum.offices.length, uploadedAt, warnings: sum.warnings.slice(0, 50) });
}

async function deleteUpload(request, env) {
  let input;
  try { input = await request.json(); } catch { return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400); }
  if (!Number.isInteger(input?.id)) return json({ error: 'รหัสชุดข้อมูลไม่ถูกต้อง' }, 400);
  const r = await env.DB.prepare('DELETE FROM report_uploads WHERE id = ?').bind(input.id).run();
  return json({ ok: true, deleted: r.meta?.changes ?? null });
}

/* ---------- automatic rounds: how each computer's reading and sending went (words only, no report data) ---------- */
const ROUND_DAYS = 31;
const ITEM_STATES = ['sent', 'same', 'error', 'refused', 'waiting', 'held', 'later', 'unread', 'skipped'];
async function saveRound(request, env, from = null) {
  const raw = await request.text();
  if (raw.length > 32 * 1024) return json({ error: 'ข้อมูลเกินขนาดที่กำหนด' }, 413);
  let r;
  try { r = JSON.parse(raw); } catch { return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400); }
  const text = (v, n) => (typeof v === 'string' ? v.slice(0, n).trim() : '');
  if (!isMachineId(r?.machineId) || !isDateTime(r.roundAt) || !['timer', 'user', 'later'].includes(r.by) || !['good', 'part', 'bad', 'idle'].includes(r.level)
    || (r.nextAt != null && !isDateTime(r.nextAt)) || !Array.isArray(r.items) || r.items.length > 40 || r.items.some(i => !ITEM_STATES.includes(i?.state))) return json({ error: 'ผลการทำงานไม่ถูกต้อง' }, 400);
  if (from && from.machineId !== r.machineId) return json({ error: 'สิทธิ์นี้เป็นของเครื่องอื่น' }, 403);
  const items = r.items.map(i => ({ name: text(i.name, 80), state: i.state, qty: Number.isInteger(i.qty) ? i.qty : null, why: text(i.why, 300) }));
  await env.DB.batch([
    env.DB.prepare(`INSERT OR REPLACE INTO auto_rounds (machine_id, round_at, started_by, machine, version, site, level, summary, ended, next_at, items_json, reported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(r.machineId, r.roundAt, r.by, text(r.machine, 40), text(r.version, 20), text(r.site, 20), r.level, text(r.text, 300), text(r.ended, 300), r.nextAt ?? null, JSON.stringify(items), new Date().toISOString()),
    env.DB.prepare('DELETE FROM auto_rounds WHERE reported_at < ?').bind(new Date(Date.now() - ROUND_DAYS * 864e5).toISOString())
  ]);
  return json({ ok: true });
}
async function readRounds(env) {
  const rows = await env.DB.prepare('SELECT * FROM auto_rounds ORDER BY round_at DESC, reported_at DESC LIMIT 200').all();
  return json({ main: await mainMachine(env), keys: await readKeys(env), rounds: rows.results.map(r => ({ machineId: r.machine_id, machine: r.machine, version: r.version, site: r.site, roundAt: r.round_at, by: r.started_by, level: r.level, text: r.summary, ended: r.ended, nextAt: r.next_at, items: JSON.parse(r.items_json), reportedAt: r.reported_at })) });
}

/* ---------- the main computer: the one that reads QMS at the set times; the others stand by for it ---------- */
const MAIN_DEFAULT = 'cmpost', ON_DUTY = 45 * 60e3; // the main computer counts as absent this long after a planned round it did not report
const plainName = v => String(v ?? '').trim().toLowerCase();
async function mainMachine(env) {
  return (await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'main_machine'").first())?.value || MAIN_DEFAULT;
}
async function saveMain(request, env) {
  let input;
  try { input = await request.json(); } catch { return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400); }
  const name = typeof input?.machine === 'string' ? input.machine.trim().slice(0, 40) : '';
  if (!name) return json({ error: 'เครื่องนี้ยังไม่มีชื่อ กรุณาตั้ง "ชื่อเครื่องนี้" ในส่วนเสริมก่อน' }, 400);
  await env.DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('main_machine', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(name, new Date().toISOString()).run();
  return json({ ok: true, main: name });
}
/**
 * { machine }: may the computer with this name read QMS now? role 'main': always; 'standby': no, the main computer is on duty;
 * 'backup': yes, because the main computer has its timer off or did not report its last planned round.
 */
async function readTurn(request, env) {
  let input;
  try { input = await request.json(); } catch { return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400); }
  const main = await mainMachine(env), own = plainName(input?.machine) === plainName(main);
  const last = own ? null : await env.DB.prepare('SELECT next_at AS nextAt FROM auto_rounds WHERE LOWER(machine) = ? ORDER BY reported_at DESC LIMIT 1').bind(plainName(main)).first();
  const role = own ? 'main' : last?.nextAt && last.nextAt >= bangkokNow(new Date(Date.now() - ON_DUTY)).dateTime ? 'standby' : 'backup';
  return json({ role, ...((await isAdmin(request, env)) ? { main } : {}) }); // the name itself is for admins only
}

/* ---------- offices of the area (ปจ.เชียงใหม่) as an admin set them ---------- */
const AREA_MAX = 200, FOUND_DAYS = 14;
async function readArea(env) {
  const all = sql => env.DB.prepare(sql).bind(AREA).all().then(r => r.results);
  const [offices, edits] = await Promise.all([
    all('SELECT code, name, added_at AS addedAt FROM area_offices WHERE area = ? ORDER BY code'),
    all('SELECT code, name, hidden FROM area_edits WHERE area = ? ORDER BY code')
  ]);
  return json({ area: AREA, offices, edits: edits.map(e => ({ ...e, hidden: !!e.hidden })) });
}
const refuse = (error, status = 409) => json({ error }, status);
const inReports = async (env, code) => !!(await env.DB.prepare('SELECT 1 AS n FROM report_uploads WHERE INSTR(offices_json, ?) > 0 LIMIT 1').bind(`"code":"${code}"`).first());
/** Another name for an office that belongs to the area anyway, or left out of its menus. Nothing is kept for one that is as in the lists. */
const putEdit = (env, code, name, hidden) => (name || hidden
  ? env.DB.prepare('INSERT INTO area_edits (area, code, name, hidden, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(area, code) DO UPDATE SET name = excluded.name, hidden = excluded.hidden, updated_at = excluded.updated_at').bind(AREA, code, name, hidden ? 1 : 0, new Date().toISOString())
  : env.DB.prepare('DELETE FROM area_edits WHERE area = ? AND code = ?').bind(AREA, code));
/** Why a code cannot be added, or '' */
async function whyNot(env, code) {
  const province = provinceOf(code);
  if (province !== AREA && province !== NO_PROVINCE) return `รหัส ${code} อยู่ในสังกัด ${province} จึงเพิ่มเข้า ${AREA} ไม่ได้`;
  const there = OFFICE_NAMES.has(code) || await env.DB.prepare('SELECT 1 AS n FROM area_offices WHERE area = ? AND code = ?').bind(AREA, code).first() || province === AREA && await inReports(env, code);
  return there ? `รหัส ${code} อยู่ใน ${AREA} อยู่แล้ว ถ้าต้องการเปลี่ยนชื่อ ให้กด "แก้ไข" ในตาราง` : '';
}
/** One of { add: { code, name } }, { edit: { code, name, newCode } }, { remove: code }, { restore: code }. Answers with the new lists. Report data is never touched. */
async function saveArea(request, env) {
  let input;
  try { input = await request.json(); } catch { return refuse('ข้อมูลไม่ถูกต้อง', 400); }
  const { add, edit, remove, restore } = input || {}, five = v => (/^\d{5}$/.test(String(v ?? '').trim()) ? String(v).trim() : '');
  const code = five(add?.code ?? edit?.code ?? remove ?? restore), newCode = edit?.newCode == null ? code : five(edit.newCode), name = String((add || edit)?.name ?? '').trim().slice(0, 120);
  if (!code || !newCode) return refuse('รหัสที่ทำการต้องเป็นตัวเลข 5 หลัก', 400);
  const own = await env.DB.prepare('SELECT name, added_at AS addedAt FROM area_offices WHERE area = ? AND code = ?').bind(AREA, code).first(); // added by an admin
  const old = await env.DB.prepare('SELECT name, hidden FROM area_edits WHERE area = ? AND code = ?').bind(AREA, code).first(), listed = provinceOf(code) === AREA;
  const insert = (c, at) => env.DB.prepare('INSERT INTO area_offices (area, code, name, added_at) VALUES (?, ?, ?, ?)').bind(AREA, c, name, at);
  const drop = env.DB.prepare('DELETE FROM area_offices WHERE area = ? AND code = ?').bind(AREA, code);
  if (add) {
    if (old?.hidden) await putEdit(env, code, name || old.name, false).run(); // it was left out before: back again
    else {
      const why = await whyNot(env, code);
      if (why) return refuse(why);
      const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM area_offices WHERE area = ?').bind(AREA).first();
      if (n >= AREA_MAX) return refuse(`เพิ่มได้ไม่เกิน ${AREA_MAX} ที่ทำการ`);
      await insert(code, new Date().toISOString()).run();
    }
  } else if (edit) {
    if (!own && !listed) return refuse(`ไม่พบรหัส ${code} ใน ${AREA}`, 404);
    if (newCode !== code) {
      if (!own) return refuse(`รหัส ${code} อยู่ในรายชื่อหลัก แก้ได้เฉพาะชื่อ ถ้ารหัสเปลี่ยน ให้ลบรหัสนี้แล้วเพิ่มรหัสใหม่`);
      const why = await whyNot(env, newCode);
      if (why) return refuse(why);
      await env.DB.batch([drop, insert(newCode, own.addedAt), putEdit(env, newCode, '', false)]);
    } else if (own) await env.DB.prepare('UPDATE area_offices SET name = ? WHERE area = ? AND code = ?').bind(name, AREA, code).run();
    else await putEdit(env, code, name === OFFICE_NAMES.get(code) ? '' : name, old?.hidden).run();
  } else if (restore != null) await putEdit(env, code, old?.name || '', false).run();
  else {
    const stays = listed && (OFFICE_NAMES.has(code) || await inReports(env, code)); // its code alone puts it in the area, so it has to be left out by name
    await env.DB.batch([drop, ...(stays ? [putEdit(env, code, old?.name || own?.name || '', true)] : [])]);
  }
  return readArea(env);
}
/** Every office in the report data of the last two weeks, with the day it was last seen. */
async function readFound(env) {
  const rows = await env.DB.prepare(`SELECT json_extract(o.value, '$.code') AS code, MAX(json_extract(o.value, '$.name')) AS name, MAX(u.report_date) AS lastDate
    FROM report_uploads u, json_each(u.offices_json) o WHERE u.report_date >= ? GROUP BY 1 ORDER BY 1`).bind(addDays(bangkokNow().date, 1 - FOUND_DAYS)).all();
  return json({ days: FOUND_DAYS, offices: rows.results });
}

/* ---------- storage: usage and delete by report-date range ---------- */
const USAGE = 'COUNT(*) AS sets, COUNT(DISTINCT report_date) AS days, MIN(report_date) AS firstDate, MAX(report_date) AS lastDate, COALESCE(SUM(LENGTH(offices_json) + LENGTH(warnings_json) + 200), 0) AS bytes';
async function readStorage(env) {
  const r = await env.DB.prepare(`SELECT ${USAGE} FROM report_uploads`).all();
  return json({ ...r.results[0], databaseBytes: r.meta?.size_after ?? null });
}
// Without `confirm` this only reports what matches. Deleting needs confirm = the number of sets just shown,
// so sets added in the meantime are never removed unseen. Legacy hourly snapshots are not touched.
async function purgeRange(request, env) {
  let input;
  try { input = await request.json(); } catch { return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400); }
  const { from, to, category = '', confirm } = input || {};
  if (!isDate(from) || !isDate(to)) return json({ error: 'กรุณาเลือกวันที่เริ่มต้นและวันที่สิ้นสุด' }, 400);
  if (from > to) return json({ error: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' }, 400);
  if (category !== '' && !Object.hasOwn(CATEGORIES, category)) return json({ error: 'หมวดรายงานไม่ถูกต้อง' }, 400);
  const where = 'WHERE report_date BETWEEN ? AND ?' + (category ? ' AND category = ?' : '');
  const args = category ? [from, to, category] : [from, to];
  const found = await env.DB.prepare(`SELECT ${USAGE} FROM report_uploads ${where}`).bind(...args).first();
  if (confirm === undefined) return json({ from, to, category, ...found });
  if (!Number.isInteger(confirm) || confirm !== found.sets) return json({ error: 'จำนวนชุดข้อมูลเปลี่ยนไปจากที่ตรวจสอบ กรุณาตรวจสอบอีกครั้งก่อนลบ', ...found }, 409);
  const r = await env.DB.prepare(`DELETE FROM report_uploads ${where}`).bind(...args).run();
  return json({ ok: true, deleted: r.meta?.changes ?? found.sets });
}
