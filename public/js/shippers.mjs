// Shopee / TikTok page: totals, Top 10 per brand, and destination offices grouped by province office (ปจ.).
import { BRANDS, SHIPPERS, SHIP_KINDS, shipperReport, groupLabel, timeLabel, thaiDate, fmtInt, fmtPct } from './core.mjs';
import { ic, brandIc, ownerTag } from './icons.mjs';
import { AREA, parentOf } from './offices.mjs';
import { partSizeCtl, initPartSizes, notice, warn } from './theme.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BRAND_KEYS = Object.keys(BRANDS);
const officeName = o => o.name.replace(/^ที่ทำการนำจ่าย\s*/, '') || o.code;
const view = { report: null, date: '', all: false, area: false }; // all: list offices without backlog too

/** Draws the page. Returns the report, or null when the day has no Shopee / TikTok files. wanted: the chosen day, when an earlier report stands in for it. area: the sets hold the offices of ปจ.เชียงใหม่ only. */
export function renderShippers({ uploads, category, viewAt, date, wanted = date, area = false }) {
  const r = category === 'movement' ? shipperReport(uploads, viewAt, area) : null;
  if (r && area) { r.provinces = r.provinces.filter(p => p.name === AREA); r.repeated = []; } // a few offices can hold the same figures by chance
  view.report = r; view.date = date; view.area = area;
  $('shipNote').classList.toggle('hidden', !r || wanted === date || !notice.on); // the page title always gives the date of the report shown
  $('shipNote').innerHTML = `${ic('clock')}<span>ยังไม่มีไฟล์ Shopee / TikTok ของวันที่ ${thaiDate(wanted)} — กำลังแสดงรายงานล่าสุด <b>วันที่ ${thaiDate(date)}</b></span>`;
  // A code without a file is normal: some days there is nothing to upload for it. It is left out quietly, never shown as 0.
  ['shipTotals', 'shipExec', 'shipTop', 'shipProv', 'shipReturn'].forEach(id => $(id).classList.toggle('hidden', !r));
  if (!r) return null;
  $('shipTotals').innerHTML = BRAND_KEYS.map(k => totalCard(k, r)).join('') + sumCard(r) + returnCard(r.returns);
  $('shipExec').classList.toggle('hidden', r.total == null);
  $('shipReturn').classList.toggle('hidden', r.returns.total == null && !(notice.on && r.returns.invalid.length));
  $('shipExec').innerHTML = r.total == null ? '' : execCard(r);
  $('shipTop').innerHTML = BRAND_KEYS.map(k => topCard(k, r)).join('');
  drawProvinces();
  drawReturns(r.returns);
  return r;
}

const byBacklog = r => [...r.provinces].sort((a, b) => b.total - a.total); // highest first; ties keep the list order
const share = (n, total) => (total ? fmtPct((n / total) * 100) : '—');

/** Management summary: three findings and the province offices ranked by backlog. */
function execCard(r) {
  const list = byBacklog(r), lead = list[0], top = r.offices[0], ten = r.offices.slice(0, 10).reduce((s, o) => s + o.total, 0);
  const back = new Map(); // province → pieces to send back
  for (const o of r.returns.offices) back.set(o.province, (back.get(o.province) || 0) + o.total);
  const none = k => r.brands[k].qty == null; // no file is not zero
  const cell = (k, n) => (none(k) ? '—' : fmtInt(n));
  const fact = (label, name, value, note) => `<div class="shfact"><span>${label}</span><b>${esc(name)}</b><strong>${value}</strong><small>${note}</small></div>`;
  const facts = r.total ? [
    view.area ? fact('ที่ทำการที่มีงานคงค้าง', `${fmtInt(r.offices.length)} แห่ง`, `${fmtInt(r.total)} ชิ้น`, `จากในสังกัด ${fmtInt(lead.listed + lead.counters)} แห่ง`)
      : fact('ปจ. ที่คงค้างสูงสุด', lead.name, `${fmtInt(lead.total)} ชิ้น`, `${share(lead.total, r.total)} ของทั้งเขต · ${fmtInt(lead.offices.length)} ที่ทำการ`),
    fact('ที่ทำการที่คงค้างสูงสุด', officeName(top), `${fmtInt(top.total)} ชิ้น`, `${esc(top.province)} · ${BRAND_KEYS.map(k => `${BRANDS[k].label} ${cell(k, top[k])}`).join(' · ')}`),
    fact('ความกระจุกตัว', `${fmtInt(Math.min(10, r.offices.length))} ที่ทำการแรก`, `${fmtInt(ten)} ชิ้น`, `${share(ten, r.total)} ของทั้งหมด จาก ${fmtInt(r.offices.length)} ที่ทำการ`)
  ].join('') : '';
  const own = view.area ? officeRank(r) : null;
  const max = lead.total || 1;
  const rows = own ? own.rows : list.filter(p => p.offices.length || back.get(p.name) || p.listed).map((p, i) => `<tr${p.total ? '' : ' class="zero"'}><td class="num"><span class="rank">${i + 1}</span></td><th scope="row">${esc(p.name)}<small>${p.offices.length ? `สูงสุด: ${esc(officeName(p.offices[0]))} ${fmtInt(p.offices[0].total)} ชิ้น` : 'ไม่มีงานคงค้าง'}</small></th>
    <td class="shstack"><div style="width:${(p.total / max) * 100}%">${BRAND_KEYS.filter(k => p[k]).map(k => `<i class="${k}" style="flex:${p[k]}" title="${BRANDS[k].label} ${fmtInt(p[k])} ชิ้น"></i>`).join('')}</div></td>
    ${BRAND_KEYS.map(k => `<td class="num ${k}">${cell(k, p[k])}</td>`).join('')}<td class="num sum">${fmtInt(p.total)}</td><td class="num pct">${share(p.total, r.total)}</td><td class="num back">${r.returns.total == null ? '—' : fmtInt(back.get(p.name) || 0)}</td></tr>`).join('');
  return `<div class="tablehead"><div class="withic"><span class="hic red">${ic('target')}</span><h2>สรุปสำหรับผู้บริหาร</h2><p class="sub">คงค้าง ณ ปลายทาง ${fmtInt(r.total)} ชิ้น · ${fmtInt(r.offices.length)} ที่ทำการ${r.returns.total == null ? '' : ` · ต้องส่งคืนอีก ${fmtInt(r.returns.total)} ชิ้น (แยกจากยอดคงค้าง)`}</p></div></div>
    ${notice.on && r.invalid.length ? `<p class="shmiss">จำนวนในไฟล์ไม่ถูกต้อง ยอดนี้ยังไม่รวม ${esc(r.invalid.join(', '))}</p>` : ''}
    ${(notice.on ? r.repeated : []).map(x => `<p class="shmiss dup">${ic('alert')}${esc(groupLabel(x.b))} เหมือนกับ ${esc(groupLabel(x.a))} ทุกที่ทำการ (${fmtInt(x.qty)} ชิ้น) — น่าจะบันทึกไฟล์เดียวกันสองช่อง ยอดอาจถูกนับซ้ำ กรุณาตรวจสอบและอัปโหลดไฟล์ที่ถูกต้อง</p>`).join('')}
    <div class="shfacts">${facts}</div>
    <div class="shrankhead"><h3>${own ? own.title : 'อันดับ ปจ. ตามจำนวนชิ้นงานคงค้าง'}</h3><span><i class="shopee"></i>Shopee<i class="tiktok"></i>TikTok</span><div class="tools">${partSizeCtl('shipExec')}</div></div>
    <div class="shscroll"><table class="table shrank"><thead><tr><th class="num">อันดับ</th><th>${own ? 'ที่ทำการ' : 'สังกัด'}</th><th class="shstack"></th>${BRAND_KEYS.map(k => `<th class="num"><span class="thb">${brandIc(k)}${BRANDS[k].label}</span></th>`).join('')}<th class="num sum">รวม (ชิ้น)</th><th class="num pct">สัดส่วน</th><th class="num">ส่งคืน</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td></td><th scope="row">${own ? 'รวม ' + AREA : 'รวมทั้งเขต'}</th><td class="shstack"></td>${BRAND_KEYS.map(k => `<td class="num">${cell(k, r.brands[k].qty)}</td>`).join('')}<td class="num sum">${fmtInt(r.total)}</td><td class="num pct">${r.total ? fmtPct(100) : '—'}</td><td class="num back">${r.returns.total == null ? '—' : fmtInt(r.returns.total)}</td></tr></tfoot></table></div>`;
}

const RANKED = 15;
/** Rows of the ranking for one province office: its own offices instead of the province offices. */
function officeRank(r) {
  const back = new Map(r.returns.offices.map(o => [o.code, o.total])), top = r.offices.slice(0, RANKED), max = top[0]?.total || 1;
  const cell = (k, n) => (r.brands[k].qty == null ? '—' : fmtInt(n));
  return {
    title: r.offices.length > RANKED ? `${RANKED} ที่ทำการที่คงค้างสูงสุด` : 'อันดับที่ทำการตามจำนวนชิ้นงานคงค้าง',
    rows: top.map((o, i) => `<tr><td class="num"><span class="rank">${i + 1}</span></td><th scope="row">${esc(officeName(o))}<small>${esc(o.code)}</small></th>
    <td class="shstack"><div style="width:${(o.total / max) * 100}%">${BRAND_KEYS.filter(k => o[k]).map(k => `<i class="${k}" style="flex:${o[k]}" title="${BRANDS[k].label} ${fmtInt(o[k])} ชิ้น"></i>`).join('')}</div></td>
    ${BRAND_KEYS.map(k => `<td class="num ${k}">${cell(k, o[k])}</td>`).join('')}<td class="num sum">${fmtInt(o.total)}</td><td class="num pct">${share(o.total, r.total)}</td><td class="num back">${r.returns.total == null ? '—' : fmtInt(back.get(o.code) || 0)}</td></tr>`).join('')
  };
}

function drawProvinces() {
  const r = view.report, list = r.provinces.filter(p => view.all || p.offices.length); // postcode order: 50 เชียงใหม่ … 58 แม่ฮ่องสอน
  $('shipProvSub').textContent = `${fmtInt(r.offices.length)} ที่ทำการมีงานคงค้าง ใน ${fmtInt(r.provinces.filter(p => p.offices.length).length)} ปจ. · รายชื่อในสังกัดทั้งหมด ${fmtInt(r.provinces.reduce((t, p) => t + p.listed, 0))} แห่ง และ คปณ. ${fmtInt(r.provinces.reduce((t, p) => t + p.counters, 0))} แห่ง · ${thaiDate(view.date)}`;
  $('shipProvGrid').innerHTML = list.map(p => provinceCard(p, r)).join('') || `<div class="empty">${r.total == null ? 'ไม่มีข้อมูลชิ้นงานคงค้าง ณ ปลายทาง' : 'ไม่มีที่ทำการที่มีงานคงค้าง'}</div>`;
  document.querySelectorAll('#shipAll button').forEach(b => b.classList.toggle('active', !!b.dataset.all === view.all));
}
function drawReturns(b) {
  $('shipReturnSub').textContent = b.total == null ? thaiDate(view.date)
    : `รวม ${fmtInt(b.total)} ชิ้น · ${fmtInt(b.offices.length)} ที่ทำการ · ${BRAND_KEYS.filter(k => b.brands[k].qty != null).map(k => `${BRANDS[k].label} ${fmtInt(b.brands[k].qty)} ชิ้น`).join(' · ')}${notice.on && b.invalid.length ? ` · จำนวนไม่ถูกต้อง: ${b.invalid.join(', ').replaceAll(' (ต้องส่งคืน)', '')}` : ''}`;
  $('shipReturnBody').innerHTML = b.offices.length
    ? `<ul class="shretlist">${b.offices.map(o => `<li title="${esc(o.code)} · Shopee ${fmtInt(o.shopee)} · TikTok ${fmtInt(o.tiktok)}"><span>${esc(officeName(o))}<small>${esc(o.province)}</small>${ownerTag(o.code)}</span><b>${fmtInt(o.total)}</b></li>`).join('')}</ul>`
    : `<div class="empty small">${b.total == null ? warn('จำนวนในไฟล์ไม่ถูกต้อง กรุณาตรวจสอบไฟล์', 'ไม่มีข้อมูล') : 'ไม่มีชิ้นงานที่ต้องส่งคืน'}</div>`;
}

const at = t => `${timeLabel(t, view.date)} น.`;
function sourceLine(s) {
  if (!s.upload) return '';
  const name = `${s.code}${s.kind ? ' ' + s.kind : ''}`;
  return `<li><span>${esc(name)}</span>${s.qty == null ? warn('<b class="miss">จำนวนไม่ถูกต้อง</b>', '<b>—</b>') : `<b>${fmtInt(s.qty)} ชิ้น</b><em>${at(s.upload.dataAt)}</em>`}</li>`;
}
const cardList = items => (items ? `<ul>${items}</ul>` : '');
const badFiles = list => (notice.on && list.length ? `<li class="warn" title="${esc(list.join(', '))}">จำนวนไม่ถูกต้อง ${list.length} ไฟล์</li>` : '');
function totalCard(k, r) {
  const b = r.brands[k];
  return `<article class="shcard ${k}"><h2>${brandIc(k)}${BRANDS[k].label}</h2><div class="shbig">${b.qty == null ? '—' : fmtInt(b.qty)}<small>ชิ้น</small></div>${cardList(b.sources.map(sourceLine).join(''))}</article>`;
}
function sumCard(r) {
  const share = k => (r.total && r.brands[k].qty != null ? `<li><span>${BRANDS[k].label}</span><b>${fmtPct((r.brands[k].qty / r.total) * 100)}</b></li>` : '');
  return `<article class="shcard total"><h2><i class="bic sum">${ic('layers')}</i>รวมทั้งหมด</h2><div class="shbig">${r.total == null ? '—' : fmtInt(r.total)}<small>ชิ้น</small></div>${cardList(BRAND_KEYS.map(share).join('') + badFiles(r.invalid))}</article>`;
}
function returnCard(b) {
  return `<article class="shcard ret"><h2><i class="bic back">${ic('ret')}</i>ต้องส่งคืน</h2><div class="shbig">${b.total == null ? '—' : fmtInt(b.total)}<small>ชิ้น</small></div>${cardList(BRAND_KEYS.filter(k => b.brands[k].qty != null).map(k => `<li><span>${BRANDS[k].label}</span><b>${fmtInt(b.brands[k].qty)} ชิ้น</b></li>`).join('') + badFiles(b.invalid))}</article>`;
}

function topCard(k, r) {
  const b = r.brands[k], top = b.offices.filter(o => o.qty > 0).slice(0, 10), max = top[0]?.qty || 1;
  const sum = top.reduce((s, o) => s + o.qty, 0);
  const rows = top.map((o, i) => `<tr><td class="num"><span class="rank">${i + 1}</span></td><td class="shname"><b>${esc(officeName(o))}</b><small>${esc(o.code)} · ${esc(o.province)}</small>${ownerTag(o.code)}<div class="shbar"><i style="width:${(o.qty / max) * 100}%"></i></div></td><td class="num shqty">${fmtInt(o.qty)}<small>${fmtPct((o.qty / b.qty) * 100)}</small></td></tr>`).join('');
  return `<article class="card shtop ${k}"><header><h2>${brandIc(k)}${BRANDS[k].label} Top 10 ที่ทำการคงค้าง</h2><span>${top.length ? `รวม ${fmtInt(sum)} จาก ${fmtInt(b.qty)} ชิ้น` : ''}</span></header>
    ${top.length ? `<table class="table"><thead><tr><th class="num">อันดับ</th><th>ที่ทำการ</th><th class="num">ชิ้น / สัดส่วน</th></tr></thead><tbody>${rows}</tbody></table>`
      : `<div class="empty small">${b.qty == null ? `ไม่มีข้อมูล ${BRANDS[k].label} ในวันที่ ${thaiDate(view.date)}` : 'ไม่มีงานคงค้าง'}</div>`}</article>`;
}

function provinceCard(p, r) {
  const col = k => {
    if (r.brands[k].qty == null) return `<div class="shcol ${k}"><h4>${brandIc(k)}${BRANDS[k].label}<b>—</b></h4></div>`; // no file is not zero
    const list = [...p.offices, ...p.idle].filter(o => view.all || o[k] > 0).sort((a, b) => b[k] - a[k] || a.code.localeCompare(b.code));
    return `<div class="shcol ${k}"><h4>${brandIc(k)}${BRANDS[k].label}<b>${fmtInt(p[k])}</b></h4>${list.length ? `<ul>${list.map(o => `<li${o[k] ? '' : ' class="zero"'} title="${esc(o.code)} ${esc(o.name)}"><span>${esc(officeName(o))}${ownerTag(o.code)}</span><b>${fmtInt(o[k])}</b></li>`).join('')}</ul>` : '<p>ไม่มีงานคงค้าง</p>'}</div>`;
  };
  return `<article class="shprov"><h3><em>${p.prefix ? `<i title="รหัสไปรษณีย์ขึ้นต้น ${p.prefix}">${p.prefix}</i>` : ''}${esc(p.name)}</em><span>รวม <b>${fmtInt(p.total)}</b> ชิ้น</span><small>มีงานคงค้าง ${fmtInt(p.offices.length)} แห่ง${p.listed ? ` · ในสังกัด ${fmtInt(p.listed)} แห่ง` : ''}${p.counters ? ` · คปณ. ${fmtInt(p.counters)}` : ''}</small></h3><div class="shcols">${BRAND_KEYS.map(col).join('')}</div></article>`;
}

/* ---------- daily upload slots: one per customer code ---------- */
/** queued: files waiting in the upload list; saved: sets already stored for the chosen report date. */
export function renderSlots(queued, saved) {
  const slot = (s, i, prefix) => {
    const group = prefix + s.code, q = queued.find(x => x.group === group);
    const old = saved.filter(u => u.source === 'upload' && u.category === 'movement' && u.group === group).sort((a, b) => (a.dataAt < b.dataAt ? 1 : -1))[0];
    const state = q ? `<em class="on">${ic('check')}${esc(q.fileName)}</em>`
      : old ? `<em class="on">${ic('check')}มีข้อมูลแล้ว ${timeLabel(old.dataAt, old.reportDate)} น. · ${fmtInt(old.totalQty)} ชิ้น</em>`
        : '<em>คลิกหรือลากไฟล์มาวาง</em>';
    return `<button type="button" class="shslot ${s.brand}" data-slot="${group}"><span class="shno">${i + 1}</span><span class="shtxt"><b>${s.code} - ${esc(s.name)}</b><small>รายงานในชื่อ ${BRANDS[s.brand].label}</small>${state}</span>${brandIc(s.brand)}</button>`;
  };
  $('upSlots').innerHTML = SHIP_KINDS.map((k, n) => `<div class="shkind${k.prefix ? ' ret' : ''}"><div class="shslothead"><b>Shopee / TikTok · หมวด ${n + 1}. ${k.label}</b><span class="sub">เลือกให้ตรงรหัสลูกค้า · อัปโหลดเฉพาะไฟล์ที่มีข้อมูล</span></div><div class="shslots">${SHIPPERS.map((s, i) => slot(s, i, k.prefix)).join('')}</div></div>`).join('');
}

export function initShippers({ csvDownload, addFiles }) {
  $('shipProvSize').innerHTML = partSizeCtl('shipProv');
  $('shipReturnSize').innerHTML = partSizeCtl('shipReturn');
  initPartSizes({ shipExec: 'อันดับ ปจ.', shipProv: 'รายชื่อ ปณ. ปลายทาง', shipReturn: 'ชิ้นงานต้องส่งคืน' });
  $('shipCsv').onclick = () => {
    const r = view.report;
    if (!r) return;
    const back = new Map(r.returns.offices.map(o => [o.code, o]));
    const known = new Set(r.provinces.flatMap(p => p.offices.map(o => o.code)));
    const cell = (part, o, k) => (part.brands[k].qty == null ? '' : o?.[k] ?? 0); // no file: left blank, not zero
    const line = (o, main) => [o.province, o.code, o.name, ...BRAND_KEYS.map(k => cell(r, main, k)), r.total == null ? '' : main?.total ?? 0,
      ...BRAND_KEYS.map(k => cell(r.returns, back.get(o.code), k)), r.returns.total == null ? '' : back.get(o.code)?.total ?? 0, parentOf(o.code)];
    const rows = r.provinces.flatMap(p => [...p.offices, ...(view.all ? p.idle : p.idle.filter(o => back.has(o.code)))].map(o => { known.add(o.code); return line(o, o); }));
    rows.push(...r.returns.offices.filter(o => !known.has(o.code)).map(o => line(o, null))); // to send back only, and not on the office list
    csvDownload(`${view.area ? 'chiangmai-' : ''}shopee-tiktok-${view.date}.csv`, [
      ['สังกัด', 'รหัสที่ทำการ', 'ชื่อที่ทำการ', 'คงค้าง Shopee (ชิ้น)', 'คงค้าง TikTok (ชิ้น)', 'คงค้างรวม (ชิ้น)', 'ส่งคืน Shopee (ชิ้น)', 'ส่งคืน TikTok (ชิ้น)', 'ส่งคืนรวม (ชิ้น)', 'ปณ.ควบคุมดูแล'],
      ...rows,
      ['รวมทั้งหมด', '', '', ...[r, r.returns].flatMap(x => [...BRAND_KEYS.map(k => x.brands[k].qty ?? ''), x.total ?? ''])]
    ]);
  };
  $('shipAll').addEventListener('click', e => { const b = e.target.closest('[data-all]'); if (b && view.report) { view.all = !!b.dataset.all; drawProvinces(); } });
  const slots = $('upSlots'), input = $('upSlotFile');
  let code = '';
  const slotOf = e => e.target.closest('[data-slot]');
  slots.addEventListener('click', e => { const b = slotOf(e); if (b) { code = b.dataset.slot; input.click(); } });
  input.onchange = () => { const f = input.files[0]; input.value = ''; if (f) addFiles([f], code); };
  slots.addEventListener('dragover', e => { const b = slotOf(e); if (b) { e.preventDefault(); b.classList.add('over'); } });
  slots.addEventListener('dragleave', e => slotOf(e)?.classList.remove('over'));
  slots.addEventListener('drop', e => {
    const b = slotOf(e), f = e.dataTransfer?.files[0];
    if (!b) return;
    e.preventDefault(); b.classList.remove('over');
    if (f) addFiles([f], b.dataset.slot);
  });
}
