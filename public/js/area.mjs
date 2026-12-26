// Settings page of the ปจ.เชียงใหม่ menus (admin only): which offices they show; add, rename, delete and bring back.
import { provinceOf, NO_PROVINCE, fmtInt, thaiDate } from './core.mjs';
import { AREA, COUNTERS, OFFICE_NAMES, PROVINCE_OFFICES, addedOffices, givenName, isAdded, isHidden, officeName, setAreaOffices } from './offices.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAGE = 20;
const view = { tab: 'in', page: 1, found: null, days: 14, error: '', busy: false, edit: null }; // edit: { code, newCode, name } of the row being changed

/** All offices to list: [{ code, name, known, lastDate, kind }]. known: the name without the admin's change. kind 'in' = shown in the menus, 'out' = deleted from them, 'free' = belongs nowhere yet, 'other' = another province office. */
function offices() {
  const all = new Map(), seen = new Map((view.found || []).map(o => [o.code, o]));
  for (const o of [...PROVINCE_OFFICES.get(AREA), ...[...COUNTERS.values()].filter(c => c.province === AREA), ...addedOffices(), ...seen.values()]) {
    const known = OFFICE_NAMES.get(o.code) || seen.get(o.code)?.name || '', province = provinceOf(o.code);
    all.set(o.code, { code: o.code, known, name: officeName(o.code) || known, lastDate: seen.get(o.code)?.lastDate || '', province, kind: province === AREA ? (isHidden(o.code) ? 'out' : 'in') : province === NO_PROVINCE ? 'free' : 'other' });
  }
  return [...all.values()].sort((a, b) => a.code.localeCompare(b.code));
}
const TABS = [['in', 'แสดงในเมนู'], ['out', 'ลบออกแล้ว'], ['free', 'เพิ่มได้'], ['other', 'สังกัด ปจ. อื่น']];
const origin = o => (o.kind === 'other' ? esc(o.province) : o.kind === 'free' ? 'ยังไม่มีสังกัด' : (isAdded(o.code) ? '<span class="pill info">เพิ่มโดยผู้ดูแล</span>' : COUNTERS.has(o.code) ? 'คปณ. ตามรายชื่อ' : 'รหัส 50xxx') + (givenName(o.code) && !isAdded(o.code) ? ' <span class="pill info">แก้ชื่อแล้ว</span>' : ''));
const button = (act, o, text, tone = '') => `<button class="btn small ${tone}" type="button" data-act="${act}" data-code="${esc(o.code)}" aria-label="${text} ${esc(o.code)} ${esc(o.name)}">${text}</button>`;
const actions = o => (o.kind === 'free' ? (/^\d{5}$/.test(o.code) ? button('add', o, 'เพิ่ม', 'primary') : '') : o.kind === 'in' ? button('edit', o, 'แก้ไข') + button('remove', o, 'ลบ', 'danger') : o.kind === 'out' ? button('restore', o, 'นำกลับ', 'primary') : '');
const EMPTY = {
  in: 'ไม่พบที่ทำการที่ค้นหา',
  out: 'ยังไม่มีที่ทำการที่ลบออกจากเมนู',
  free: 'ทุกรหัสในข้อมูลที่ดึงมามีสังกัดแล้ว เมื่อมีรหัสใหม่เข้ามา รหัสนั้นจะขึ้นที่นี่ให้กดเพิ่ม',
  other: 'ไม่พบที่ทำการของ ปจ. อื่น'
};
const seenText = o => (o.lastDate ? esc(thaiDate(o.lastDate, true)) : `<span class="t-none">${view.found ? `ไม่พบใน ${view.days} วัน` : '…'}</span>`);
const row = o => `<tr><td class="strong">${esc(o.code)}</td><td>${o.name ? esc(o.name) : '<span class="t-none">ยังไม่มีชื่อ กด "แก้ไข" เพื่อใส่ชื่อ</span>'}${o.known && o.known !== o.name ? `<small class="areaold">ชื่อเดิม ${esc(o.known)}</small>` : ''}</td><td>${origin(o)}</td><td>${seenText(o)}</td><td class="areaact">${actions(o)}</td></tr>`;
const editRow = o => `<tr class="areaedit"><td colspan="5"><form id="areaEdit"><div class="field"><label for="editCode">รหัสไปรษณีย์</label><input id="editCode" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" title="ตัวเลข 5 หลัก" autocomplete="off" required value="${esc(view.edit.newCode)}"${isAdded(o.code) ? '' : ' readonly aria-describedby="editHint"'}></div>
  <div class="field grow"><label for="editName">ชื่อที่ทำการ</label><input id="editName" maxlength="120" autocomplete="off" value="${esc(view.edit.name)}" placeholder="${esc(o.known)}"></div>
  <div class="areabtns"><button class="btn small primary" type="submit">บันทึก</button><button class="btn small" type="button" data-act="cancel">ยกเลิก</button></div>
  <p class="sub" id="editHint">${isAdded(o.code) ? 'รหัสนี้ผู้ดูแลเป็นผู้เพิ่ม จึงแก้ได้ทั้งรหัสและชื่อ' : 'รหัสในรายชื่อหลักแก้ได้เฉพาะชื่อ ถ้ารหัสเปลี่ยน ให้ลบรหัสนี้แล้วเพิ่มรหัสใหม่'}${o.known ? ` · เว้นชื่อว่างไว้เพื่อใช้ชื่อเดิม "${esc(o.known)}"` : ''}</p></form></td></tr>`;

export function drawArea(pagerHtml) {
  view.pager = pagerHtml || view.pager;
  const all = offices(), q = $('areaSearch').value.trim().toLowerCase(), count = k => all.filter(o => o.kind === k).length;
  const on = document.activeElement?.closest?.('#areaEdit') && document.activeElement, at = on?.selectionStart; // typing goes on when the page is drawn again
  $('areaTabs').innerHTML = TABS.map(([k, label]) => `<button type="button" data-tab="${k}" class="${view.tab === k ? 'active' : ''}" aria-pressed="${view.tab === k}">${label} (${view.found || k === 'in' || k === 'out' ? fmtInt(count(k)) : '…'})</button>`).join('');
  $('areaSub').textContent = `แสดง ${fmtInt(count('in'))} แห่ง · รหัส 50xxx และ คปณ. ตามรายชื่อเป็นชุดหลัก · เพิ่มเอง ${fmtInt(addedOffices().length)} แห่ง · ลบออก ${fmtInt(count('out'))} แห่ง`;
  $('areaError').textContent = view.error; $('areaError').classList.toggle('hidden', !view.error);
  const list = all.filter(o => o.kind === view.tab && (!q || `${o.code} ${o.name} ${o.known}`.toLowerCase().includes(q)));
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  view.page = Math.min(Math.max(1, view.page), pages);
  const from = (view.page - 1) * PAGE, rows = list.slice(from, from + PAGE);
  $('areaTable').classList.toggle('other', view.tab === 'other');
  $('areaTable').innerHTML = `<thead><tr><th>รหัส</th><th>ชื่อที่ทำการ</th><th>${view.tab === 'other' ? 'สังกัด' : 'ที่มา'}</th><th>พบในข้อมูลล่าสุด</th><th><span class="sr">จัดการ</span></th></tr></thead><tbody>${rows.map(o => (view.tab === 'in' && view.edit?.code === o.code ? editRow(o) : row(o))).join('')
    || `<tr><td class="emptycell" colspan="5">${!view.found && ['free', 'other'].includes(view.tab) ? 'กำลังอ่านรายชื่อจากข้อมูล…' : q ? 'ไม่พบที่ทำการที่ค้นหา' : EMPTY[view.tab]}</td></tr>`}</tbody>`;
  $('areaPager').innerHTML = view.pager(view.page, pages, from, rows.length, list.length, 'ที่ทำการ');
  if (on && $(on.id)) { $(on.id).focus({ preventScroll: true }); if (at != null) $(on.id).setSelectionRange(at, at); }
}

/** onChange: the menus must be counted again with the new list. */
export function initArea({ api, toast, onChange }) {
  const redraw = () => drawArea();
  async function save(body, done) {
    if (view.busy) return false;
    view.busy = true; view.error = '';
    try {
      const r = await api('area', { method: 'POST', body: JSON.stringify(body) });
      setAreaOffices(r.offices, r.edits);
      view.edit = null;
      toast(done); onChange(); redraw();
      return true;
    } catch (e) { view.error = e.message; redraw(); return false; }
    finally { view.busy = false; }
  }
  $('areaForm').onsubmit = async e => {
    e.preventDefault();
    const code = $('areaCode').value.trim(), name = $('areaName').value.trim();
    if (await save({ add: { code, name } }, `เพิ่ม ${code} แล้ว`)) { $('areaCode').value = $('areaName').value = ''; view.tab = 'in'; $('areaSearch').value = code; view.page = 1; redraw(); }
  };
  const go = change => { Object.assign(view, { edit: null, error: '' }, change); redraw(); };
  $('areaTabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) go({ tab: b.dataset.tab, page: 1 }); };
  $('areaSearch').oninput = () => go({ page: 1 });
  $('areaPager').onclick = e => { const b = e.target.closest('[data-page]'); if (b && !b.disabled) go({ page: Number(b.dataset.page) }); };
  const table = $('areaTable'), back = code => table.querySelector(`[data-act="edit"][data-code="${code}"]`)?.focus();
  table.oninput = () => { if (view.edit) Object.assign(view.edit, { newCode: $('editCode').value, name: $('editName').value }); };
  table.onsubmit = async e => {
    e.preventDefault();
    const { code } = view.edit, newCode = $('editCode').value.trim(), name = $('editName').value.trim();
    if (await save({ edit: { code, newCode, name } }, `บันทึก ${newCode} แล้ว`)) back(newCode);
  };
  table.onkeydown = e => { if (e.key === 'Escape' && view.edit) { const { code } = view.edit; go({}); back(code); } };
  table.onclick = e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, o = offices().find(x => x.code === (b.dataset.code || view.edit?.code)), what = `${o.code}${o.name ? ' ' + o.name : ''}`;
    if (act === 'edit') { go({ edit: { code: o.code, newCode: o.code, name: o.name } }); $('editName').focus(); $('editName').select(); }
    if (act === 'cancel') { go({}); back(o.code); }
    if (act === 'add') save({ add: { code: o.code, name: '' } }, `เพิ่ม ${what} แล้ว`);
    if (act === 'restore') save({ restore: o.code }, `นำ ${what} กลับแล้ว`);
    if (act === 'remove' && confirm(`ลบ ${what} ออกจากเมนู ${AREA}?\nยอดในเมนู ${AREA} จะไม่รวมที่ทำการนี้ ข้อมูลรายงานและเมนูรวมทั้งเขตไม่เปลี่ยน\n${isAdded(o.code) && !(o.lastDate && o.code.startsWith('50')) ? 'ถ้าต้องการใช้อีก ให้เพิ่มรหัสนี้ใหม่' : 'นำกลับได้จากแท็บ "ลบออกแล้ว"'}`)) save({ remove: o.code }, `ลบ ${what} ออกจากเมนูแล้ว`);
  };
  return {
    /** Reads which offices the report data holds; called when the page is opened. */
    async open() {
      view.error = ''; view.edit = null;
      try { const r = await api('area/found'); view.found = r.offices; view.days = r.days; }
      catch (e) { view.error = 'อ่านรายชื่อจากข้อมูลไม่สำเร็จ: ' + e.message; }
      redraw();
    }
  };
}
