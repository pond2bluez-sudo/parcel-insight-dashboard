// Shopee / TikTok page: totals, Top 10 per brand, and destination offices grouped by province office (ปจ.).
import { BRANDS, SHIPPERS, shipperReport, timeLabel, thaiDate, fmtInt, fmtPct } from './core.mjs';
import { ic } from './icons.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BRAND_KEYS = Object.keys(BRANDS);
const officeName = o => o.name.replace(/^ที่ทำการนำจ่าย\s*/, '') || o.code;
const view = { report: null, date: '' };

/** Draws the page. Returns the report, or null when the day has no Shopee / TikTok files. */
export function renderShippers({ uploads, category, viewAt, date }) {
  const r = category === 'movement' ? shipperReport(uploads, viewAt) : null;
  view.report = r; view.date = date;
  ['shipTotals', 'shipTop', 'shipProv'].forEach(id => $(id).classList.toggle('hidden', !r));
  if (!r) return null;
  $('shipTotals').innerHTML = BRAND_KEYS.map(k => totalCard(k, r)).join('') + sumCard(r);
  $('shipTop').innerHTML = BRAND_KEYS.map(k => topCard(k, r)).join('');
  $('shipProvSub').textContent = `รวมตามสังกัด ${fmtInt(r.provinces.length)} ปจ. · ${fmtInt(r.offices.length)} ที่ทำการที่มีงานคงค้าง · ${thaiDate(date)}`;
  $('shipProvGrid').innerHTML = r.provinces.map(p => provinceCard(p, r)).join('') || '<div class="empty">ไม่มีที่ทำการที่มีงานคงค้าง</div>';
  return r;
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
    const list = p.offices.filter(o => o[k] > 0).sort((a, b) => b[k] - a[k] || a.code.localeCompare(b.code));
    return `<div class="shcol ${k}"><h4>${BRANDS[k].label}<b>${fmtInt(p[k])}</b></h4>${list.length ? `<ul>${list.map(o => `<li title="${esc(o.code)} ${esc(o.name)}"><span>${esc(officeName(o))}</span><b>${fmtInt(o[k])}</b></li>`).join('')}</ul>` : '<p>ไม่มีงานคงค้าง</p>'}</div>`;
  };
  return `<article class="shprov"><h3>${esc(p.name)}<span>รวม <b>${fmtInt(p.total)}</b> ชิ้น</span></h3><div class="shcols">${BRAND_KEYS.map(col).join('')}</div></article>`;
}

/* ---------- daily upload slots: one per customer code ---------- */
/** queued: files waiting in the upload list; saved: sets already stored for the chosen report date. */
export function renderSlots(queued, saved) {
  $('upSlots').innerHTML = SHIPPERS.map((s, i) => {
    const q = queued.find(x => x.group === s.code);
    const old = saved.filter(u => u.source === 'upload' && u.category === 'movement' && u.group === s.code).sort((a, b) => (a.dataAt < b.dataAt ? 1 : -1))[0];
    const state = q ? `<em class="on">${ic('check')}${esc(q.fileName)}</em>`
      : old ? `<em class="on">${ic('check')}มีข้อมูลแล้ว ${timeLabel(old.dataAt, old.reportDate)} น. · ${fmtInt(old.totalQty)} ชิ้น</em>`
        : '<em>คลิกหรือลากไฟล์มาวาง</em>';
    return `<button type="button" class="shslot ${s.brand}" data-slot="${s.code}"><span class="shno">${i + 1}</span><span class="shtxt"><b>${s.code} - ${esc(s.name)}</b><small>รายงานในชื่อ ${BRANDS[s.brand].label}</small>${state}</span></button>`;
  }).join('');
}

export function initShippers({ csvDownload, addFiles }) {
  $('shipCsv').onclick = () => {
    const r = view.report;
    if (!r) return;
    csvDownload(`shopee-tiktok-${view.date}.csv`, [
      ['สังกัด', 'รหัสที่ทำการ', 'ชื่อที่ทำการ', 'Shopee (ชิ้น)', 'TikTok (ชิ้น)', 'รวม (ชิ้น)'],
      ...r.provinces.flatMap(p => p.offices.map(o => [p.name, o.code, o.name, ...BRAND_KEYS.map(k => (r.brands[k].qty == null ? '' : o[k])), o.total])),
      ['รวมทั้งหมด', '', '', r.brands.shopee.qty ?? '', r.brands.tiktok.qty ?? '', r.total ?? '']
    ]);
  };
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
