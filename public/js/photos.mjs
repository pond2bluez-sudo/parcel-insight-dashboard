// ParcelFlow menu (signed-in admins only): parcels without a photo (NoPhoto) or still waiting for one (Waiting), per post office. The figures come from /api/photo; the token never comes back from it.
import { bangkokNow, fmtInt, fmtPct, provinceOf, thaiDate, timeLabel } from './core.mjs';
import { ic, ownerTag } from './icons.mjs';
import { officeName, parentOf } from './offices.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAGE = 20, OLD_MS = 60 * 60e3, OLD_PAST_MS = 12 * 60 * 60e3, AT_ONCE = 2;
const stamp = at => Date.parse(at + ':00+07:00');

/** What the page can show: which parcels count for each choice. */
const STATES = {
  both: { label: 'ทั้งสองสถานะ', code: '', file: 'nophoto-waiting', none: 'ไม่พบชิ้นงานที่ไม่ได้ถ่ายภาพหรือรอภาพ', of: o => o.nophoto + o.waiting },
  nophoto: { label: 'ไม่ได้ถ่ายภาพ', code: ' (NoPhoto)', file: 'nophoto', none: 'ไม่พบชิ้นงานที่ไม่ได้ถ่ายภาพ', of: o => o.nophoto },
  waiting: { label: 'รอภาพ', code: ' (Waiting)', file: 'waiting', none: 'ไม่พบชิ้นงานที่รอภาพ', of: o => o.waiting }
};
/** Rounds read before Waiting was kept have no fifth figure per office. */
export const hasWaiting = round => round.parts.every(p => p.offices.every(o => o.length > 4));

/** One round as the page counts it, all offices of the region. → { at, auto, complete, parcels, nophoto, waiting, offices }, offices with most NoPhoto first, then most Waiting. */
export function countRound(round, vendors) {
  const label = new Map(vendors.map(v => [v.id, v.label])), offices = new Map();
  for (const part of round.parts) for (const [code, name, parcels, nophoto, waiting = 0] of part.offices) {
    const province = provinceOf(code);
    const o = offices.get(code) || { code, name: officeName(code) || name, province, parcels: 0, nophoto: 0, waiting: 0, by: [] };
    o.parcels += parcels; o.nophoto += nophoto; o.waiting += waiting;
    if (nophoto || waiting) o.by.push({ vendor: label.get(part.vendor) || part.vendor, nophoto, waiting });
    offices.set(code, o);
  }
  const list = [...offices.values()].sort((a, b) => b.nophoto - a.nophoto || b.waiting - a.waiting || b.parcels - a.parcels || a.code.localeCompare(b.code));
  const sum = k => list.reduce((s, o) => s + o[k], 0);
  return { at: round.at, auto: round.auto, complete: round.complete, parcels: sum('parcels'), nophoto: sum('nophoto'), waiting: sum('waiting'), unknown: round.parts.reduce((s, p) => s + p.unknown, 0), offices: list };
}

/** The parcels without a photo, then those waiting for one; offices with most of that kind first. null when the round was read before parcels were kept. */
export function listItems(round, vendors) {
  if (round.parts.some(p => !p.items && p.offices.some(o => o[3] || o[4]))) return null;
  const label = new Map(vendors.map(v => [v.id, v.label])), offices = new Map(countRound(round, vendors).offices.map(o => [o.code, o]));
  return round.parts.flatMap(p => (p.items || []).map(([code, barcode, officer, phone, waits]) => {
    const o = offices.get(code);
    return { code, name: o.name, province: o.province, state: waits ? 'waiting' : 'nophoto', most: waits ? o.waiting : o.nophoto, barcode, officer, phones: phone ? phone.split(', ') : [], vendor: label.get(p.vendor) || p.vendor };
  })).sort((a, b) => a.state.localeCompare(b.state) || b.most - a.most || a.code.localeCompare(b.code) || a.officer.localeCompare(b.officer, 'th') || a.barcode.localeCompare(b.barcode));
}

const WORD = { nophoto: 'ไม่ได้ถ่ายภาพ (NoPhoto)', waiting: 'รอภาพ (Waiting)' };
const TOKEN = {
  ok: ['down', 'ใช้ได้'], soon: ['warn', 'ใกล้หมดอายุ'], unknown: ['none', 'อ่านวันหมดอายุไม่ได้'],
  expired: ['up', 'หมดอายุแล้ว'], refused: ['up', 'ParcelFlow ไม่ยอมรับ'], missing: ['none', 'ยังไม่มี token']
};
const usable = t => !!t && !['missing', 'expired', 'refused'].includes(t.state);

/** env: { api, toast, csvDownload, pagerHtml, every, signedOut }. every(): list all offices (print). */
export function initPhotos({ api, toast, csvDownload, pagerHtml, every, signedOut }) {
  const view = { date: '', data: null, error: '', tab: 'items', state: 'both', page: 1, busy: '', run: 0, tried: new Set() };
  const latest = () => view.data?.rounds.findLast(r => r.complete);
  const rowsOf = () => {
    const round = latest(), q = $('photoSearch').value.trim().toLowerCase(), has = (...words) => !q || words.join(' ').toLowerCase().includes(q);
    const all = round ? countRound(round, view.data.vendors).offices : [], items = round ? listItems(round, view.data.vendors) : [];
    const { of } = STATES[view.state], rows = view.tab === 'items' ? (items || []).filter(i => (view.state === 'both' || i.state === view.state) && has(i.barcode, i.code, i.name, i.province, i.officer, ...i.phones, ...i.phones.map(p => p.replaceAll('-', '')), i.vendor))
      : all.filter(o => (view.tab === 'all' || of(o)) && has(o.code, o.name, o.province)).sort((a, b) => of(b) - of(a)); // equal ones keep their order
    return { all, items, rows };
  };
  const itemLines = i => [`📦 บาร์โค้ด : ${i.barcode || '—'}`, `🏤 ที่ทำการ : ${i.code} - ${i.name || '—'}`, `👤 ชื่อเจ้าหน้าที่ : ${i.officer || 'ไม่ระบุ'}`, `📞 เบอร์โทร : ${i.phones.join(', ') || 'ไม่ระบุ'}`, ...(view.state === 'nophoto' ? [] : [`📷 สถานะ : ${WORD[i.state]}`])];
  const byText = o => o.by.map(v => [v.vendor, STATES[view.state].of(v)]).filter(v => v[1]).map(v => `${v[0]} ${fmtInt(v[1])}`).join(', ');
  const copy = async (text, done) => { try { await navigator.clipboard.writeText(text); toast(done); } catch { toast('เบราว์เซอร์นี้คัดลอกไม่ได้ กรุณาเลือกข้อความเอง'); } };

  function problems() {
    const { data } = view, out = [], state = data?.token.state;
    if (view.error) out.push(view.error);
    if (state === 'expired' || state === 'refused') out.push(`token ของ ParcelFlow ${TOKEN[state][1]} กรุณาวาง token ใหม่ที่ด้านล่าง ระหว่างนี้จะไม่มีข้อมูลใหม่`);
    if (state === 'soon') out.push(`token ของ ParcelFlow จะหมดอายุ ${when(data.token.expiresAt)}`);
    if (data?.auto && !data.auto.ok && data.auto.at.slice(0, 10) === view.date) out.push(`รอบอัตโนมัติ ${data.auto.at.slice(11)} น. ดึงไม่ครบ${data.auto.error ? ': ' + data.auto.error : ''}`);
    const round = latest();
    if (round && round.parts.some(p => p.unknown)) out.push(`พบสถานะภาพที่ระบบไม่รู้จัก ${fmtInt(round.parts.reduce((s, p) => s + p.unknown, 0))} ชิ้น จำนวนที่ไม่ได้ถ่ายภาพหรือรอภาพอาจไม่ครบ`);
    return out;
  }
  const when = ms => { const n = bangkokNow(new Date(ms)); return `${thaiDate(n.date, true)} ${n.time} น.`; };
  const tile = (cls, label, value, unit, note) => `<div class="ostile ${cls}"><span>${label}</span><b>${value}${unit ? `<small>${unit}</small>` : ''}</b><em>${note}</em></div>`;
  const chip = d => (d == null ? '—' : `<span class="chg ${d < 0 ? 'down' : d > 0 ? 'up' : 'flat'}"><i>${d < 0 ? '▼' : d > 0 ? '▲' : '●'}</i>${d > 0 ? '+' : ''}${fmtInt(d)}</span>`);

  function draw() {
    const { data } = view, round = latest(), now = round && countRound(round, data.vendors);
    const bad = problems();
    $('photoAlert').innerHTML = bad.length ? `${ic('alert')}<div>${bad.map(esc).join('<br>')}</div>` : '';
    $('photoAlert').classList.toggle('hidden', !bad.length);
    $('photoSub').textContent = view.busy || (!data ? (view.error ? 'ไม่มีข้อมูลแสดง' : 'กำลังโหลดข้อมูล…') : round ? `ข้อมูลเวลา ${timeLabel(round.at, view.date)} น. ปข.5 · ยอดครบตาม ePOD ทุกผู้ขาย` : usable(data.token) ? 'ยังไม่มีข้อมูลของวันที่เลือก กด "ดึงข้อมูลตอนนี้"' : 'ยังไม่มีข้อมูล');
    $('photoRun').disabled = !!view.busy || !usable(data?.token);
    const hit = now ? now.offices.filter(o => o.nophoto) : [];
    $('photoTiles').innerHTML = !now ? '' :
      tile('money', 'ไม่ได้ถ่ายภาพ', fmtInt(now.nophoto), 'ชิ้น', now.nophoto ? `${fmtPct(now.nophoto / now.parcels * 100)} ของชิ้นงานทั้งหมด` : 'ไม่พบชิ้นงานที่ไม่ได้ถ่ายภาพ') +
      tile('ret', 'รอภาพ (Waiting)', hasWaiting(round) ? fmtInt(now.waiting) : '—', hasWaiting(round) ? 'ชิ้น' : '', !hasWaiting(round) ? 'รอบนี้ยังไม่ได้เก็บ' : now.waiting ? `${fmtPct(now.waiting / now.parcels * 100)} ของชิ้นงานทั้งหมด` : 'ไม่พบชิ้นงานที่รอภาพ') +
      tile('ofc', 'ที่ทำการที่พบ NoPhoto', fmtInt(hit.length), 'แห่ง', `จาก ${fmtInt(now.offices.length)} แห่งที่มีชิ้นงาน`) +
      tile('', 'ชิ้นงานทั้งหมด', fmtInt(now.parcels), 'ชิ้น', 'ชิ้นงานใน ePOD ของวันที่เลือก') +
      tile('mov', 'พบ NoPhoto มากที่สุด', hit[0] ? esc(hit[0].name || hit[0].code) : '—', '', hit[0] ? `${esc(hit[0].code)} · ${fmtInt(hit[0].nophoto)} ชิ้น` : 'ไม่มีที่ทำการที่ต้องติดตาม');
    drawOffices(); drawRounds(); drawToken();
  }
  const itemsTable = (page, from) => '<thead><tr><th class="num">ลำดับ</th><th>📦 บาร์โค้ด</th><th>🏤 ที่ทำการ</th><th>👤 ชื่อเจ้าหน้าที่</th><th>📞 เบอร์โทร</th><th>สถานะ</th><th>ผู้ขาย</th></tr></thead><tbody>' +
    page.map((i, n) => `<tr class="${n && page[n - 1].code === i.code && page[n - 1].state === i.state ? '' : 'newoffice'}"><td class="num" data-l="ลำดับ">${fmtInt(from + n + 1)}</td>
      <td class="strong" data-l="📦 บาร์โค้ด"><span class="barcode">${esc(i.barcode || '—')}</span>${i.barcode ? `<button type="button" class="copybtn" data-copy="${esc(i.barcode)}" title="คัดลอกบาร์โค้ด" aria-label="คัดลอกบาร์โค้ด ${esc(i.barcode)}">${ic('copy')}</button>` : ''}</td>
      <td data-l="🏤 ที่ทำการ"><span><b class="ink">${esc(i.code)} - ${esc(i.name || '—')}</b><small class="owner">${esc(i.province)}</small></span></td>
      <td data-l="👤 ชื่อเจ้าหน้าที่">${i.officer ? esc(i.officer) : '<span class="t-none">ไม่ระบุ</span>'}</td>
      <td data-l="📞 เบอร์โทร"><span>${i.phones.map(p => `<a class="tel" href="tel:${esc(p.replaceAll('-', ''))}">${esc(p)}</a>`).join('') || '<span class="t-none">ไม่ระบุ</span>'}</span></td>
      <td data-l="สถานะ"><span class="pill ${i.state === 'waiting' ? 'warn' : 'up'}">${WORD[i.state]}</span></td>
      <td data-l="ผู้ขาย">${esc(i.vendor)}</td></tr>`).join('');
  function drawOffices() {
    const { all, items, rows } = rowsOf(), byItem = view.tab === 'items', { of, none: nothing } = STATES[view.state], total = f => all.reduce((s, o) => s + f(o), 0), pages = Math.max(1, Math.ceil(rows.length / PAGE)), full = every();
    view.page = Math.min(Math.max(1, view.page), pages);
    const from = full ? 0 : (view.page - 1) * PAGE, page = full ? rows : rows.slice(from, from + PAGE);
    $('photoState').innerHTML = Object.entries(STATES).map(([k, v]) => `<button type="button" data-state="${k}" class="${view.state === k ? 'active' : ''}" aria-pressed="${view.state === k}">${v.label}<span class="hide-sm">${v.code}</span> (${fmtInt(total(v.of))})</button>`).join('');
    $('photoTabs').innerHTML = [['items', 'รายชิ้น', total(of)], ['no', 'สรุปรายที่ทำการ', all.filter(of).length], ['all', 'ทุกที่ทำการ', all.length]]
      .map(([k, t, n]) => `<button type="button" data-tab="${k}" class="${view.tab === k ? 'active' : ''}" aria-pressed="${view.tab === k}">${t} (${fmtInt(n)})</button>`).join('');
    const none = !latest() ? 'ยังไม่มีข้อมูลของวันที่เลือก' : byItem && !items ? 'รอบนี้ดึงก่อนที่ระบบจะเก็บรายละเอียดรายชิ้น กด "ดึงข้อมูลตอนนี้"' : view.state !== 'nophoto' && !hasWaiting(latest()) && !rows.length ? 'รอบนี้ดึงก่อนที่ระบบจะเก็บสถานะ Waiting กด "ดึงข้อมูลตอนนี้"' : $('photoSearch').value.trim() ? 'ไม่พบรายการที่ค้นหา' : nothing;
    $('photoCopy').classList.toggle('hidden', !byItem); $('photoCopy').disabled = !rows.length;
    $('photoTable').classList.toggle('itemtable', byItem);
    $('photoTable').innerHTML = byItem ? itemsTable(page, from) + (page.length ? '' : `<tr><td class="emptycell" colspan="7">${none}</td></tr>`) + '</tbody>' : '<thead><tr><th>รหัส</th><th>ชื่อที่ทำการ</th><th>สังกัด</th><th class="num">ไม่ได้ถ่ายภาพ (ชิ้น)</th><th class="num">รอภาพ (ชิ้น)</th><th class="num">ชิ้นงานทั้งหมด</th><th class="num">%</th><th>ผู้ขายที่พบ</th></tr></thead><tbody>' +
      (page.map(o => `<tr><td class="strong">${esc(o.code)}</td><td>${esc(o.name || '—')}${ownerTag(o.code)}</td><td>${esc(o.province)}</td><td class="num qty${o.nophoto ? ' photohit' : ''}">${fmtInt(o.nophoto)}</td><td class="num">${fmtInt(o.waiting)}</td><td class="num">${fmtInt(o.parcels)}</td><td class="num">${fmtPct(of(o) / o.parcels * 100)}</td><td>${esc(byText(o) || '—')}</td></tr>`).join('') ||
      `<tr><td class="emptycell" colspan="8">${none}</td></tr>`) + '</tbody>';
    const q = $('photoSearch').value.trim(); // the picture has no buttons: this line says what is listed
    $('photoShown').textContent = latest() ? `แสดง: ${STATES[view.state].label}${STATES[view.state].code} · ${{ items: 'รายชิ้น', no: 'สรุปรายที่ทำการ', all: 'ทุกที่ทำการ' }[view.tab]}${q ? ` · ค้นหา "${q}"` : ''} · ${fmtInt(rows.length)} รายการ · ข้อมูลเวลา ${timeLabel(latest().at, view.date)} น.` : '';
    $('photoPager').innerHTML = full ? '' : pagerHtml(view.page, pages, from, page.length, rows.length, byItem ? 'ชิ้น' : 'ที่ทำการ');
  }
  function drawRounds() {
    const { data } = view;
    let before = null;
    const rows = (data?.rounds || []).map(r => {
      const c = countRound(r, data.vendors), diff = r.complete && before != null ? c.nophoto - before : null;
      if (r.complete) before = c.nophoto;
      return `<tr><td class="strong">${esc(timeLabel(r.at, view.date))} น.</td><td class="num qty">${r.complete ? fmtInt(c.nophoto) : '—'}</td><td class="num">${chip(diff)}</td><td class="num">${r.complete && hasWaiting(r) ? fmtInt(c.waiting) : '—'}</td><td class="num">${r.complete ? fmtInt(c.offices.filter(o => o.nophoto).length) : '—'}</td><td>${r.auto ? 'อัตโนมัติ' : 'กดดึงเอง'}</td><td>${r.complete ? '<span class="pill down">ครบ</span>' : `<span class="pill warn">ได้ ${r.parts.length} จาก ${data.vendors.length} ผู้ขาย</span>`}</td><td class="num"><button type="button" class="copybtn drop" data-drop="${esc(r.at)}" title="ลบรอบนี้" aria-label="ลบรอบ ${esc(timeLabel(r.at, view.date))} น."${view.busy ? ' disabled' : ''}>${ic('trash')}</button></td></tr>`;
    });
    $('photoRounds').innerHTML = '<thead><tr><th>เวลา</th><th class="num">ไม่ได้ถ่ายภาพ (ชิ้น)</th><th class="num">เทียบรอบก่อน</th><th class="num">รอภาพ (ชิ้น)</th><th class="num">ที่ทำการที่ไม่ได้ถ่ายภาพ</th><th>ที่มา</th><th>ผลการดึง</th><th></th></tr></thead><tbody>' + (rows.reverse().join('') || '<tr><td class="emptycell" colspan="8">ยังไม่มีรอบของวันที่เลือก</td></tr>') + '</tbody>';
    const s = data?.stored;
    $('photoStored').textContent = s ? `เก็บไว้ ${fmtInt(s.days)} วัน ${fmtInt(s.rounds)} รอบ ใช้พื้นที่ ${s.bytes < 1048576 ? fmtInt(Math.ceil(s.bytes / 1024)) + ' KB' : (s.bytes / 1048576).toFixed(1) + ' MB'} · วันที่ผ่านไปแล้วเก็บเฉพาะรอบล่าสุดที่ครบ และลบเองเมื่อเกิน ${s.keepDays} วัน` : '';
    $('photoDropDay').disabled = !!view.busy || !data?.rounds.length;
  }
  function drawToken() {
    const t = view.data?.token, [cls, word] = TOKEN[t?.state] || ['none', '—'];
    $('photoTokenState').innerHTML = `<span class="pill ${cls}">${word}</span>${t?.expiresAt ? ` <span class="sub">หมดอายุ ${when(t.expiresAt)}</span>` : ''}`;
    $('photoTokenDrop').classList.toggle('hidden', !t || t.state === 'missing');
  }

  async function load() {
    const run = ++view.run, date = view.date;
    try {
      const data = await api('photo?date=' + date);
      if (run !== view.run) return;
      Object.assign(view, { data, error: '' });
    } catch (e) {
      if (run !== view.run) return;
      if (e.status === 401) return signedOut();
      Object.assign(view, { data: null, error: 'โหลดข้อมูลไม่สำเร็จ: ' + e.message });
    }
    draw();
  }
  /** Reads every vendor of the shown day, two at a time. A vendor that fails is named; what was read stays. */
  async function fetchNow() {
    if (view.busy || !usable(view.data?.token)) return;
    const date = view.date, n = bangkokNow(), roundAt = `${n.date}T${n.time}`, queue = [...view.data.vendors], failed = [], all = queue.length;
    let done = 0, stop = false;
    const say = () => { view.busy = `กำลังดึงจาก ParcelFlow ของวันที่ ${thaiDate(date, true)} · เสร็จ ${done} จาก ${all} ผู้ขาย`; if (view.date) draw(); };
    say();
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (queue.length && !stop) {
        const v = queue.shift();
        try { await api('photo/fetch', { method: 'POST', body: JSON.stringify({ date, vendor: v.id, roundAt }) }); done++; }
        catch (e) { failed.push(`${v.label}: ${e.message}`); if ([401, 409, 503].includes(e.status)) stop = true; }
        say();
      }
    }));
    view.busy = '';
    if (!view.date) return; // signed out meanwhile
    await (view.date === date ? load() : page.open(view.date)); // another day was chosen meanwhile: read that one too if needed
    if (failed.length) { view.error = (view.date === date ? '' : `วันที่ ${thaiDate(date, true)} · `) + 'ดึงไม่ครบ ' + failed.join(' · '); draw(); } else toast('ดึงข้อมูลจาก ParcelFlow ครบแล้ว');
  }

  /** Deletes one round, or the whole shown day. The day is not read again by itself during this visit. */
  async function drop(roundAt) {
    const date = view.date, what = roundAt ? `รอบ ${timeLabel(roundAt, date)} น. ของวันที่ ${thaiDate(date, true)}` : `ทุกรอบของวันที่ ${thaiDate(date, true)}`;
    if (view.busy || !confirm(`ลบข้อมูล ParcelFlow ${what}?\nลบแล้วกู้คืนรอบนั้นไม่ได้ แต่ดึงข้อมูลปัจจุบันจาก ePOD ใหม่ได้ ข้อมูล COD / Return / Shopee / TikTok ไม่เปลี่ยน`)) return;
    try {
      const r = await api('photo/delete', { method: 'POST', body: JSON.stringify({ date, ...(roundAt ? { roundAt } : {}) }) });
      view.tried.add(date); toast(`ลบแล้ว ${fmtInt(r.deleted)} รอบ`);
    } catch (e) { if (e.status === 401) return signedOut(); toast('ลบไม่สำเร็จ: ' + e.message); }
    if (view.date === date) await load();
  }
  $('photoRounds').onclick = e => { const b = e.target.closest('[data-drop]'); if (b && !b.disabled) drop(b.dataset.drop); };
  $('photoDropDay').onclick = () => drop();
  $('photoRun').onclick = fetchNow;
  $('photoSearch').oninput = () => { view.page = 1; drawOffices(); };
  $('photoTabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) { view.tab = b.dataset.tab; view.page = 1; drawOffices(); } };
  $('photoState').onclick = e => { const b = e.target.closest('[data-state]'); if (b) { view.state = b.dataset.state; view.page = 1; drawOffices(); } };
  $('photoPager').onclick = e => { const b = e.target.closest('[data-page]'); if (b && !b.disabled) { view.page = Number(b.dataset.page); drawOffices(); } };
  $('photoTable').onclick = e => { const b = e.target.closest('[data-copy]'); if (b) copy(b.dataset.copy, 'คัดลอกบาร์โค้ดแล้ว ' + b.dataset.copy); };
  $('photoCopy').onclick = () => {
    const { rows } = rowsOf();
    copy(`ชิ้นงานที่${view.state === 'both' ? 'ไม่ได้ถ่ายภาพ (NoPhoto) และรอภาพ (Waiting)' : WORD[view.state]} ปข.5 วันที่ ${thaiDate(view.date, true)} · ข้อมูลเวลา ${timeLabel(latest().at, view.date)} น. · ${fmtInt(rows.length)} ชิ้น\n\n` + rows.map((i, n) => `${n + 1}. ${itemLines(i).join('\n')}`).join('\n\n'), `คัดลอก ${fmtInt(rows.length)} รายการแล้ว`);
  };
  const cell = s => (/^[=+\-@]/.test(s) ? "'" + s : s); // a name must not start a formula in Excel
  $('photoCsv').onclick = () => view.tab === 'items' ? csvDownload(`parcelflow-${STATES[view.state].file}-items-${view.date}.csv`, [
    ['ลำดับ', 'บาร์โค้ด', 'รหัสที่ทำการ', 'ชื่อที่ทำการ', 'สังกัด', 'ชื่อเจ้าหน้าที่', 'เบอร์โทร', 'สถานะ', 'ผู้ขาย'],
    ...rowsOf().rows.map((i, n) => [n + 1, cell(i.barcode), i.code, i.name, i.province, cell(i.officer), i.phones.join(', '), WORD[i.state], i.vendor])
  ]) : csvDownload(`parcelflow-${STATES[view.state].file}-${view.date}.csv`, [
    ['รหัสที่ทำการ', 'ชื่อที่ทำการ', 'สังกัด', 'ไม่ได้ถ่ายภาพ (ชิ้น)', 'รอภาพ (ชิ้น)', 'ชิ้นงานทั้งหมด', 'เปอร์เซ็นต์', 'ผู้ขายที่พบ', 'ควบคุมโดย'],
    ...rowsOf().rows.map(o => [o.code, o.name, o.province, o.nophoto, o.waiting, o.parcels, (STATES[view.state].of(o) / o.parcels * 100).toFixed(2), byText(o), parentOf(o.code)])
  ]);
  async function saveToken(body, done) {
    const say = $('photoTokenSay'), buttons = [$('photoTokenSave'), $('photoTokenDrop')];
    buttons.forEach(b => { b.disabled = true; }); say.className = 'sub'; say.textContent = body.token ? 'กำลังตรวจกับ ParcelFlow…' : 'กำลังลบ…';
    try {
      const r = await api('photo/token', { method: 'POST', body: JSON.stringify(body) });
      $('photoToken').value = ''; say.textContent = done;
      if (view.data) view.data.token = r.token;
      view.error = ''; draw();
      if (body.token && !latest()) fetchNow();
    } catch (e) { if (e.status === 401) return signedOut(); say.className = 'error'; say.textContent = e.message; }
    finally { buttons.forEach(b => { b.disabled = false; }); }
  }
  $('photoTokenForm').onsubmit = e => {
    e.preventDefault();
    const token = $('photoToken').value.trim();
    if (token) saveToken({ token }, 'บันทึก token แล้ว มีผลทันที'); else { $('photoTokenSay').className = 'error'; $('photoTokenSay').textContent = 'วาง token ก่อน'; }
  };
  $('photoTokenDrop').onclick = () => { if (confirm('ลบ token ของ ParcelFlow ออกจาก Dashboard?\nเมนูนี้จะไม่ดึงข้อมูลใหม่จนกว่าจะวาง token อีกครั้ง ข้อมูลที่ดึงไว้แล้วและบอท Telegram ไม่เปลี่ยน')) saveToken({ remove: true }, 'ลบ token แล้ว'); };

  const page = {
    draw,
    /** Called when the menu or the day changes, and by the reload button. */
    async open(date) {
      if (date !== view.date) { Object.assign(view, { data: null, error: '' }); }
      Object.assign(view, { date, page: 1 });
      draw(); await load();
      const round = latest(), old = !round || !hasWaiting(round) || !listItems(round, view.data.vendors) || Date.now() - stamp(round.at) > (date === bangkokNow().date ? OLD_MS : OLD_PAST_MS); // ePOD still turns Waiting into NoPhoto days later
      if (view.date === date && old && !view.busy && !view.tried.has(date) && usable(view.data?.token)) { view.tried.add(date); fetchNow(); } // once per day and visit
    },
    /** For a picture made from another menu: the day's newest stored figures, without reading ePOD again. */
    async peek(date) {
      if (date !== view.date) Object.assign(view, { data: null, error: '', date, page: 1 });
      await load();
    },
    /** Signed out: nothing of this menu stays on the page. */
    clear() {
      Object.assign(view, { date: '', data: null, error: '', busy: '' }); view.run++; view.tried.clear();
      ['photoTiles', 'photoTable', 'photoPager', 'photoRounds', 'photoTokenState', 'photoAlert', 'photoTabs', 'photoState', 'photoShown'].forEach(id => { $(id).innerHTML = ''; });
      $('photoSearch').value = $('photoToken').value = $('photoTokenSay').textContent = $('photoSub').textContent = $('photoStored').textContent = '';
    }
  };
  return page;
}
