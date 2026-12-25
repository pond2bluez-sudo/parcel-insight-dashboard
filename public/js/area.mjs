// Settings page of the ปจ.เชียงใหม่ menus (admin only): which offices they show, and adding one.
import { provinceOf, NO_PROVINCE, fmtInt, thaiDate } from './core.mjs';
import { AREA, COUNTERS, OFFICE_NAMES, PROVINCE_OFFICES, addedOffices, isAdded, setAddedOffices } from './offices.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAGE = 20;
const view = { tab: 'in', page: 1, found: null, days: 14, error: '', busy: false };

/** All offices to list: [{ code, name, lastDate, kind }]; kind 'in' = shown in the menus, 'free' = belongs nowhere yet, 'other' = another province office. */
function offices() {
  const all = new Map();
  for (const o of [...PROVINCE_OFFICES.get(AREA), ...[...COUNTERS.values()].filter(c => c.province === AREA), ...addedOffices()]) all.set(o.code, { code: o.code, name: o.name, lastDate: '' });
  for (const o of view.found || []) all.set(o.code, { code: o.code, name: all.get(o.code)?.name || OFFICE_NAMES.get(o.code) || o.name || '', lastDate: o.lastDate });
  return [...all.values()].map(o => {
    const province = provinceOf(o.code);
    return { ...o, province, kind: province === AREA ? 'in' : province === NO_PROVINCE ? 'free' : 'other' };
  }).sort((a, b) => a.code.localeCompare(b.code));
}
const TABS = [['in', 'แสดงในเมนู'], ['free', 'เพิ่มได้'], ['other', 'สังกัด ปจ. อื่น']];
const origin = o => (o.kind === 'other' ? esc(o.province) : o.kind === 'free' ? 'ยังไม่มีสังกัด' : isAdded(o.code) ? '<span class="pill info">เพิ่มโดยผู้ดูแล</span>' : COUNTERS.has(o.code) ? 'คปณ. ตามรายชื่อ' : 'รหัส 50xxx');
const action = o => (o.kind === 'free' && /^\d{5}$/.test(o.code) ? `<button class="btn small primary" type="button" data-add="${esc(o.code)}">เพิ่ม</button>`
  : isAdded(o.code) ? `<button class="btn small danger" type="button" data-remove="${esc(o.code)}">นำออก</button>` : '');
const EMPTY = {
  in: 'ไม่พบที่ทำการที่ค้นหา',
  free: 'ทุกรหัสในข้อมูลที่ดึงมามีสังกัดแล้ว เมื่อมีรหัสใหม่เข้ามา รหัสนั้นจะขึ้นที่นี่ให้กดเพิ่ม',
  other: 'ไม่พบที่ทำการของ ปจ. อื่น'
};

export function drawArea(pagerHtml) {
  view.pager = pagerHtml || view.pager;
  const all = offices(), q = $('areaSearch').value.trim().toLowerCase(), count = k => all.filter(o => o.kind === k).length;
  $('areaTabs').innerHTML = TABS.map(([k, label]) => `<button type="button" data-tab="${k}" class="${view.tab === k ? 'active' : ''}" aria-pressed="${view.tab === k}">${label} (${view.found || k === 'in' ? fmtInt(count(k)) : '…'})</button>`).join('');
  $('areaSub').textContent = `แสดง ${fmtInt(count('in'))} แห่ง · รหัส 50xxx และ คปณ. ตามรายชื่อเป็นชุดหลัก · เพิ่มเอง ${fmtInt(addedOffices().length)} แห่ง`;
  $('areaError').textContent = view.error; $('areaError').classList.toggle('hidden', !view.error);
  const list = all.filter(o => o.kind === view.tab && (!q || `${o.code} ${o.name}`.toLowerCase().includes(q)));
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  view.page = Math.min(Math.max(1, view.page), pages);
  const from = (view.page - 1) * PAGE, rows = list.slice(from, from + PAGE);
  $('areaTable').innerHTML = `<thead><tr><th>รหัส</th><th>ชื่อที่ทำการ</th><th>${view.tab === 'other' ? 'สังกัด' : 'ที่มา'}</th><th>พบในข้อมูลล่าสุด</th><th></th></tr></thead><tbody>${rows.map(o => `<tr><td class="strong">${esc(o.code)}</td><td>${o.name ? esc(o.name) : '<span class="t-none">ยังไม่มีชื่อในข้อมูล</span>'}</td><td>${origin(o)}</td><td>${o.lastDate ? esc(thaiDate(o.lastDate, true)) : `<span class="t-none">${view.found ? `ไม่พบใน ${view.days} วัน` : '…'}</span>`}</td><td class="num">${action(o)}</td></tr>`).join('')
    || `<tr><td class="emptycell" colspan="5">${!view.found && view.tab !== 'in' ? 'กำลังอ่านรายชื่อจากข้อมูล…' : q ? 'ไม่พบที่ทำการที่ค้นหา' : EMPTY[view.tab]}</td></tr>`}</tbody>`;
  $('areaPager').innerHTML = view.pager(view.page, pages, from, rows.length, list.length, 'ที่ทำการ');
}

/** onChange: the menus must be counted again with the new list. */
export function initArea({ api, toast, onChange }) {
  const redraw = () => drawArea();
  async function save(body, done) {
    if (view.busy) return false;
    view.busy = true; view.error = '';
    try {
      setAddedOffices((await api('area', { method: 'POST', body: JSON.stringify(body) })).offices);
      toast(done); onChange();
      return true;
    } catch (e) { view.error = e.message; redraw(); return false; }
    finally { view.busy = false; }
  }
  $('areaForm').onsubmit = async e => {
    e.preventDefault();
    const code = $('areaCode').value.trim(), name = $('areaName').value.trim();
    if (await save({ add: { code, name } }, `เพิ่ม ${code} แล้ว`)) { $('areaCode').value = $('areaName').value = ''; view.tab = 'in'; $('areaSearch').value = code; view.page = 1; redraw(); }
  };
  $('areaTabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) { view.tab = b.dataset.tab; view.page = 1; redraw(); } };
  $('areaSearch').oninput = () => { view.page = 1; redraw(); };
  $('areaPager').onclick = e => { const b = e.target.closest('[data-page]'); if (b && !b.disabled) { view.page = Number(b.dataset.page); redraw(); } };
  $('areaTable').onclick = e => {
    const add = e.target.closest('[data-add]')?.dataset.add, remove = e.target.closest('[data-remove]')?.dataset.remove;
    if (add) save({ add: { code: add, name: offices().find(o => o.code === add)?.name || '' } }, `เพิ่ม ${add} แล้ว`);
    if (remove && confirm(`นำ ${remove} ออกจากเมนู ${AREA}?\nข้อมูลรายงานไม่ถูกลบ และเพิ่มกลับได้`)) save({ remove }, `นำ ${remove} ออกแล้ว`);
  };
  return {
    /** Reads which offices the report data holds; called when the page is opened. */
    async open() {
      view.error = '';
      try { const r = await api('area/found'); view.found = r.offices; view.days = r.days; }
      catch (e) { view.error = 'อ่านรายชื่อจากข้อมูลไม่สำเร็จ: ' + e.message; }
      redraw();
    }
  };
}
