// Shopee / TikTok page: totals, Top 10 per brand, and destination offices grouped by province office (ปจ.).
import { BRANDS, SHIPPERS, SHIP_KINDS, shipperReport, timeLabel, thaiDate, fmtInt, fmtPct } from './core.mjs';
import { ic } from './icons.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BRAND_KEYS = Object.keys(BRANDS);
const officeName = o => o.name.replace(/^ที่ทำการนำจ่าย\s*/, '') || o.code;
const view = { report: null, date: '', all: false }; // all: list offices without backlog too

/** Draws the page. Returns the report, or null when the day has no Shopee / TikTok files. */
export function renderShippers({ uploads, category, viewAt, date }) {
  const r = category === 'movement' ? shipperReport(uploads, viewAt) : null;
  view.report = r; view.date = date;
  ['shipTotals', 'shipTop', 'shipProv', 'shipReturn'].forEach(id => $(id).classList.toggle('hidden', !r));
  if (!r) return null;
  $('shipTotals').innerHTML = BRAND_KEYS.map(k => totalCard(k, r)).join('') + sumCard(r) + returnCard(r.returns);
  $('shipTop').innerHTML = BRAND_KEYS.map(k => topCard(k, r)).join('');
  drawProvinces();
  drawReturns(r.returns);
  return r;
}

function drawProvinces() {
  const r = view.report, list = r.provinces.filter(p => view.all || p.offices.length);
  $('shipProvSub').textContent = `${fmtInt(r.offices.length)} ที่ทำการมีงานคงค้าง ใน ${fmtInt(r.provinces.filter(p => p.offices.length).length)} ปจ. · รายชื่อในสังกัดทั้งหมด ${fmtInt(r.provinces.reduce((t, p) => t + p.listed, 0))} แห่ง · ${thaiDate(view.date)}`;
  $('shipProvGrid').innerHTML = list.map(p => provinceCard(p, r)).join('') || `<div class="empty">${r.total == null ? 'ยังไม่มีไฟล์ชิ้นงานคงค้าง ณ ปลายทาง' : 'ไม่มีที่ทำการที่มีงานคงค้าง'}</div>`;
  document.querySelectorAll('#shipAll button').forEach(b => b.classList.toggle('active', !!b.dataset.all === view.all));
}
function drawReturns(b) {
  $('shipReturnSub').textContent = b.total == null ? thaiDate(view.date)
    : `รวม ${fmtInt(b.total)} ชิ้น · ${fmtInt(b.offices.length)} ที่ทำการ · ${BRAND_KEYS.map(k => `${BRANDS[k].label} ${b.brands[k].qty == null ? 'ยังไม่มีไฟล์' : fmtInt(b.brands[k].qty) + ' ชิ้น'}`).join(' · ')}`;
  $('shipReturnBody').innerHTML = b.offices.length
    ? `<ul class="shretlist">${b.offices.map(o => `<li title="${esc(o.code)} · Shopee ${fmtInt(o.shopee)} · TikTok ${fmtInt(o.tiktok)}"><span>${esc(officeName(o))}<small>${esc(o.province)}</small></span><b>${fmtInt(o.total)}</b></li>`).join('')}</ul>`
    : `<div class="empty small">${b.total == null ? 'ยังไม่มีไฟล์ชิ้นงานที่ต้องส่งคืน' : 'ไม่มีชิ้นงานที่ต้องส่งคืน'}</div>`;
}

const at = t => `${timeLabel(t, view.date)} น.`;
function sourceLine(s) {
  const name = `${s.code}${s.kind ? ' ' + s.kind : ''}`;
  return `<li><span>${esc(name)}</span>${s.qty == null ? `<b class="miss">${s.upload ? 'จำนวนไม่ถูกต้อง' : 'ยังไม่มีไฟล์'}</b>` : `<b>${fmtInt(s.qty)} ชิ้น</b><em>${at(s.upload.dataAt)}</em>`}</li>`;
}
function totalCard(k, r) {
  const b = r.brands[k];
  return `<article class="shcard ${k}"><h2>${BRANDS[k].label.toUpperCase()}</h2><div class="shbig">${b.qty == null ? '—' : fmtInt(b.qty)}<small>ชิ้น</small></div><ul>${b.sources.map(sourceLine).join('')}</ul></article>`;
}
function sumCard(r) {
  const share = k => (r.total && r.brands[k].qty != null ? `<li><span>${BRANDS[k].label}</span><b>${fmtPct((r.brands[k].qty / r.total) * 100)}</b></li>` : '');
  const miss = r.missing.length ? `<li class="warn">ข้อมูลไม่ครบ: ขาด ${esc(r.missing.join(', '))}</li>` : '';
  return `<article class="shcard total"><h2>รวมทั้งหมด</h2><div class="shbig">${r.total == null ? '—' : fmtInt(r.total)}<small>ชิ้น</small></div><ul>${BRAND_KEYS.map(share).join('')}${miss}</ul></article>`;
}
function returnCard(b) {
  return `<article class="shcard ret"><h2>ต้องส่งคืน</h2><div class="shbig">${b.total == null ? '—' : fmtInt(b.total)}<small>ชิ้น</small></div><ul>${b.total == null ? '<li><span>ยังไม่มีไฟล์</span></li>' : BRAND_KEYS.map(k => `<li><span>${BRANDS[k].label}</span>${b.brands[k].qty == null ? '<b class="miss">ยังไม่มีไฟล์</b>' : `<b>${fmtInt(b.brands[k].qty)} ชิ้น</b>`}</li>`).join('') + (b.missing.length && b.missing.length < SHIPPERS.length ? `<li class="warn">ขาด ${esc(b.missing.join(', '))}</li>` : '')}</ul></article>`;
}

function topCard(k, r) {
  const b = r.brands[k], top = b.offices.filter(o => o.qty > 0).slice(0, 10), max = top[0]?.qty || 1;
  const sum = top.reduce((s, o) => s + o.qty, 0);
  const rows = top.map((o, i) => `<tr><td class="num"><span class="rank">${i + 1}</span></td><td class="shname"><b>${esc(officeName(o))}</b><small>${esc(o.code)} · ${esc(o.province)}</small></td><td class="shbar"><i style="width:${(o.qty / max) * 100}%"></i></td><td class="num shqty">${fmtInt(o.qty)}</td></tr>`).join('');
  return `<article class="card shtop ${k}"><header><h2>${BRANDS[k].label} Top 10 ที่ทำการคงค้าง</h2><span>${top.length ? `รวม ${fmtInt(sum)} จาก ${fmtInt(b.qty)} ชิ้น` : ''}</span></header>
    ${top.length ? `<table class="table"><thead><tr><th class="num">อันดับ</th><th>ที่ทำการ</th><th class="shbar"></th><th class="num">จำนวน (ชิ้น)</th></tr></thead><tbody>${rows}</tbody></table>`
      : `<div class="empty small">${b.qty == null ? `ยังไม่มีไฟล์ ${BRANDS[k].label} ในวันที่ ${thaiDate(view.date)}` : 'ไม่มีงานคงค้าง'}</div>`}</article>`;
}

function provinceCard(p, r) {
  const col = k => {
    if (r.brands[k].qty == null) return `<div class="shcol ${k}"><h4>${BRANDS[k].label}<b>—</b></h4><p>ยังไม่มีไฟล์</p></div>`; // no file is not zero
    const list = [...p.offices, ...p.idle].filter(o => view.all || o[k] > 0).sort((a, b) => b[k] - a[k] || a.code.localeCompare(b.code));
    return `<div class="shcol ${k}"><h4>${BRANDS[k].label}<b>${fmtInt(p[k])}</b></h4>${list.length ? `<ul>${list.map(o => `<li${o[k] ? '' : ' class="zero"'} title="${esc(o.code)} ${esc(o.name)}"><span>${esc(officeName(o))}</span><b>${fmtInt(o[k])}</b></li>`).join('')}</ul>` : '<p>ไม่มีงานคงค้าง</p>'}</div>`;
  };
  return `<article class="shprov"><h3>${esc(p.name)}<span>รวม <b>${fmtInt(p.total)}</b> ชิ้น</span><small>มีงานคงค้าง ${fmtInt(p.offices.length)} แห่ง${p.listed ? ` · ในสังกัด ${fmtInt(p.listed)} แห่ง` : ''}</small></h3><div class="shcols">${BRAND_KEYS.map(col).join('')}</div></article>`;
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
    return `<button type="button" class="shslot ${s.brand}" data-slot="${group}"><span class="shno">${i + 1}</span><span class="shtxt"><b>${s.code} - ${esc(s.name)}</b><small>รายงานในชื่อ ${BRANDS[s.brand].label}</small>${state}</span></button>`;
  };
  $('upSlots').innerHTML = SHIP_KINDS.map((k, n) => `<div class="shkind${k.prefix ? ' ret' : ''}"><div class="shslothead"><b>Shopee / TikTok · หมวด ${n + 1}. ${k.label}</b><span class="sub">วันละ 3 ไฟล์ เลือกให้ตรงรหัสลูกค้า</span></div><div class="shslots">${SHIPPERS.map((s, i) => slot(s, i, k.prefix)).join('')}</div></div>`).join('');
}

export function initShippers({ csvDownload, addFiles }) {
  $('shipCsv').onclick = () => {
    const r = view.report;
    if (!r) return;
    const back = new Map(r.returns.offices.map(o => [o.code, o]));
    const known = new Set(r.provinces.flatMap(p => p.offices.map(o => o.code)));
    const cell = (part, o, k) => (part.brands[k].qty == null ? '' : o?.[k] ?? 0); // no file: left blank, not zero
    const line = (o, main) => [o.province, o.code, o.name, ...BRAND_KEYS.map(k => cell(r, main, k)), r.total == null ? '' : main?.total ?? 0,
      ...BRAND_KEYS.map(k => cell(r.returns, back.get(o.code), k)), r.returns.total == null ? '' : back.get(o.code)?.total ?? 0];
    const rows = r.provinces.flatMap(p => [...p.offices, ...(view.all ? p.idle : p.idle.filter(o => back.has(o.code)))].map(o => { known.add(o.code); return line(o, o); }));
    rows.push(...r.returns.offices.filter(o => !known.has(o.code)).map(o => line(o, null))); // to send back only, and not on the office list
    csvDownload(`shopee-tiktok-${view.date}.csv`, [
      ['สังกัด', 'รหัสที่ทำการ', 'ชื่อที่ทำการ', 'คงค้าง Shopee (ชิ้น)', 'คงค้าง TikTok (ชิ้น)', 'คงค้างรวม (ชิ้น)', 'ส่งคืน Shopee (ชิ้น)', 'ส่งคืน TikTok (ชิ้น)', 'ส่งคืนรวม (ชิ้น)'],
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
