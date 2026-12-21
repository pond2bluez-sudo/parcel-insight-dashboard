export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        let response;
        if (url.pathname === '/api/session' && request.method === 'GET') {
          response = json({ admin: await isAdmin(request, env) });
        } else if (url.pathname === '/api/login' && request.method === 'POST') {
          response = await login(request, env);
        } else if (url.pathname === '/api/logout' && request.method === 'POST') {
          response = new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': '__Host-parcel_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict' } });
        } else if (url.pathname === '/api/snapshots' && request.method === 'GET') {
          const date = url.searchParams.get('date');
          if (!validDate(date)) return json({ error: 'วันที่ไม่ถูกต้อง' }, 400);
          const rows = await env.DB.prepare('SELECT category, snapshot_date AS date, hour, row_count AS rowCount, updated_at AS updatedAt FROM snapshots WHERE snapshot_date = ? ORDER BY category, hour').bind(date).all();
          response = json(rows.results);
        } else if (url.pathname === '/api/snapshot' && request.method === 'GET') {
          response = await readSnapshot(url, env);
        } else if (url.pathname === '/api/upload' && request.method === 'POST') {
          if (!(await isAdmin(request, env))) return json({ error: 'ต้องเข้าสู่ระบบผู้ดูแลก่อน' }, 401);
          response = await saveSnapshot(request, env);
        } else {
          response = json({ error: 'ไม่พบ API' }, 404);
        }
        return secure(response);
      }
      const asset = await env.ASSETS.fetch(request);
      return secure(asset);
    } catch (error) {
      return secure(json({ error: 'ระบบประมวลผลคำขอไม่สำเร็จ' }, 500));
    }
  }
};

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
function validDate(value) { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)); }
function validCategory(value) { return ['return', 'movement', 'cod'].includes(value); }
function encBytes(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); }
function decBytes(text) { const s = text.replaceAll('-', '+').replaceAll('_', '/'); const raw = atob(s + '='.repeat((4 - s.length % 4) % 4)); return Uint8Array.from(raw, c => c.charCodeAt(0)); }
async function sign(data, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return encBytes(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))));
}
function same(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
async function sessionToken(username, env) { const payload = encBytes(new TextEncoder().encode(JSON.stringify({ u: username, exp: Date.now() + 12 * 60 * 60 * 1000 }))); return `${payload}.${await sign(payload, env.SESSION_SECRET)}`; }
async function isAdmin(request, env) {
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(/(?:^|;\s*)__Host-parcel_session=([^;]+)/);
  if (!m || !env.SESSION_SECRET) return false;
  const parts = m[1].split('.');
  if (parts.length !== 2 || !same(await sign(parts[0], env.SESSION_SECRET), parts[1])) return false;
  try { const p = JSON.parse(new TextDecoder().decode(decBytes(parts[0]))); return p.u === env.ADMIN_USERNAME && Number(p.exp) > Date.now(); } catch { return false; }
}
async function login(request, env) {
  if (!env.ADMIN_USERNAME || !env.ADMIN_PASSWORD || !env.SESSION_SECRET) return json({ error: 'ระบบผู้ดูแลยังตั้งค่าไม่ครบ' }, 503);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipKey = encBytes(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip))));
  const now = Date.now(), windowStart = now - 15 * 60 * 1000;
  const attempts = await env.DB.prepare('SELECT window_start AS start, failed_count AS failed FROM auth_attempts WHERE ip_key = ?').bind(ipKey).first();
  if (attempts && attempts.start > windowStart && attempts.failed >= 10) return json({ error: 'ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอ 15 นาที' }, 429);
  let data;
  try { data = await request.json(); } catch { return json({ error: 'ข้อมูลเข้าสู่ระบบไม่ถูกต้อง' }, 400); }
  if (!same(String(data.username || ''), env.ADMIN_USERNAME) || !same(String(data.password || ''), env.ADMIN_PASSWORD)) {
    const failed = attempts && attempts.start > windowStart ? attempts.failed + 1 : 1;
    await env.DB.prepare('INSERT INTO auth_attempts (ip_key, window_start, failed_count) VALUES (?, ?, ?) ON CONFLICT(ip_key) DO UPDATE SET window_start = excluded.window_start, failed_count = excluded.failed_count').bind(ipKey, attempts && attempts.start > windowStart ? attempts.start : now, failed).run();
    return json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }, 401);
  }
  await env.DB.prepare('DELETE FROM auth_attempts WHERE ip_key = ?').bind(ipKey).run();
  const token = await sessionToken(env.ADMIN_USERNAME, env);
  return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': `__Host-parcel_session=${token}; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict` } });
}
async function readSnapshot(url, env) {
  const date = url.searchParams.get('date');
  const hour = Number(url.searchParams.get('hour'));
  const category = url.searchParams.get('category');
  if (!validDate(date) || !Number.isInteger(hour) || hour < 0 || hour > 23 || !(category === 'all' || validCategory(category))) return json({ error: 'ตัวกรองไม่ถูกต้อง' }, 400);
  const sql = category === 'all'
    ? 'SELECT id, category, snapshot_date AS date, hour, headers_json AS headersJson, office_field AS officeField, status_field AS statusField, date_field AS dateField, row_count AS rowCount FROM snapshots WHERE snapshot_date = ? AND hour = ? ORDER BY category'
    : 'SELECT id, category, snapshot_date AS date, hour, headers_json AS headersJson, office_field AS officeField, status_field AS statusField, date_field AS dateField, row_count AS rowCount FROM snapshots WHERE snapshot_date = ? AND hour = ? AND category = ? ORDER BY category';
  const found = category === 'all' ? await env.DB.prepare(sql).bind(date, hour).all() : await env.DB.prepare(sql).bind(date, hour, category).all();
  if (!found.results.length) return json({ rows: [], headers: [], rowCount: 0 });
  const headers = [...new Set(found.results.flatMap(x => JSON.parse(x.headersJson)))];
  if (category === 'all') headers.unshift('หมวดรายงาน');
  const allRows = [];
  for (const s of found.results) {
    const chunks = await env.DB.prepare('SELECT rows_json AS rowsJson FROM snapshot_chunks WHERE snapshot_id = ? ORDER BY chunk_index').bind(s.id).all();
    for (const c of chunks.results) {
      const rows = JSON.parse(c.rowsJson);
      if (category === 'all') {
        const name = { return: 'Return Minder', movement: 'Movement Notifications', cod: 'COD Reminder' }[s.category];
        allRows.push(...rows.map(row => ({ ...row, 'หมวดรายงาน': name })));
      } else allRows.push(...rows);
    }
  }
  return json({ category: category === 'all' ? 'all' : found.results[0].category, date, hour, headers, rows: allRows, rowCount: allRows.length, officeField: found.results[0].officeField, statusField: found.results[0].statusField });
}
async function saveSnapshot(request, env) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > 5 * 1024 * 1024) return json({ error: 'ไฟล์มีข้อมูลเกินขนาดที่กำหนด (5 MB)' }, 413);
  const text = await request.text();
  if (new TextEncoder().encode(text).length > 5 * 1024 * 1024) return json({ error: 'ไฟล์มีข้อมูลเกินขนาดที่กำหนด (5 MB)' }, 413);
  let input;
  try { input = JSON.parse(text); } catch { return json({ error: 'ข้อมูลไฟล์ไม่ถูกต้อง' }, 400); }
  if (!validCategory(input.category) || !validDate(input.date) || !Number.isInteger(input.hour) || input.hour < 0 || input.hour > 23 || !Array.isArray(input.headers) || !Array.isArray(input.rows)) return json({ error: 'หมวด วันที่ ชั่วโมง หรือข้อมูลแถวไม่ถูกต้อง' }, 400);
  if (input.headers.length > 100 || input.rows.length > 25000) return json({ error: 'รองรับไม่เกิน 100 คอลัมน์และ 25,000 แถวต่อชุดข้อมูล' }, 413);
  const headers = input.headers.map(x => String(x).slice(0, 200));
  const rows = input.rows.map(row => {
    const out = {};
    for (const h of headers) { const value = row?.[h]; out[h] = value == null ? '' : String(value).slice(0, 5000); }
    return out;
  });
  const meta = await env.DB.prepare(`INSERT INTO snapshots (category, snapshot_date, hour, headers_json, office_field, status_field, date_field, row_count, updated_at, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
    ON CONFLICT(category, snapshot_date, hour) DO UPDATE SET headers_json=excluded.headers_json, office_field=excluded.office_field, status_field=excluded.status_field, date_field=excluded.date_field, row_count=excluded.row_count, updated_at=datetime('now'), updated_by=excluded.updated_by`).bind(input.category, input.date, input.hour, JSON.stringify(headers), String(input.officeField || ''), String(input.statusField || ''), String(input.dateField || ''), rows.length, env.ADMIN_USERNAME).run();
  const snapshot = await env.DB.prepare('SELECT id FROM snapshots WHERE category = ? AND snapshot_date = ? AND hour = ?').bind(input.category, input.date, input.hour).first();
  const statements = [env.DB.prepare('DELETE FROM snapshot_chunks WHERE snapshot_id = ?').bind(snapshot.id)];
  const chunks = [];
  for (let i = 0; i < rows.length; i += 50) chunks.push(rows.slice(i, i + 50));
  for (let i = 0; i < chunks.length; i += 80) {
    const batch = [...statements.splice(0, statements.length)];
    for (let j = i; j < Math.min(i + 80, chunks.length); j++) batch.push(env.DB.prepare('INSERT INTO snapshot_chunks (snapshot_id, chunk_index, rows_json) VALUES (?, ?, ?)').bind(snapshot.id, j, JSON.stringify(chunks[j])));
    await env.DB.batch(batch);
  }
  if (chunks.length === 0) await env.DB.prepare('DELETE FROM snapshot_chunks WHERE snapshot_id = ?').bind(snapshot.id).run();
  return json({ ok: true, rowCount: rows.length });
}
