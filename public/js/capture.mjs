// Save the current page (or one section of it) as a PNG.
// The section is copied into an off-screen frame with the page's own CSS and fonts, then drawn through an
// SVG image. Everything happens in the browser: no report data is sent anywhere.
const $ = id => document.getElementById(id);
const SKIP = '.topactions, .toolbar, .uploadbox, .tools, .topgroups, .pager, .hidden, script';

let assets; // css + fonts, loaded once
const dataUrl = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
async function getText(url) { const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }
async function fontCss() {
  const link = document.querySelector('link[href*="fonts.googleapis.com/css"]');
  if (!link) return '';
  const css = await getText(link.href);
  // only the Thai and Latin subsets are used by the report
  const faces = (css.match(/@font-face\s*\{[^}]*\}/g) || []).filter(f => !/unicode-range/.test(f) || /U\+0?E01|U\+0000-00FF/i.test(f));
  const cache = new Map();
  return (await Promise.all(faces.map(async f => {
    const url = (f.match(/url\(([^)]+)\)/) || [])[1]?.replace(/["']/g, '');
    if (!url) return '';
    if (!cache.has(url)) cache.set(url, fetch(url).then(r => r.blob()).then(dataUrl));
    return f.replace(/url\([^)]+\)/, `url(${await cache.get(url)})`);
  }))).join('\n');
}
function loadAssets() {
  assets ||= Promise.all([getText(document.querySelector('link[href*="app.css"]').href), fontCss().catch(() => '')])
    .then(([css, fonts]) => fonts + '\n' + css + '\n*, *::before, *::after { animation: none !important; transition: none !important; }')
    .catch(e => { assets = null; throw e; });
  return assets;
}

const main = () => document.querySelector('.main');
/** Report sections on screen now, and the single cards inside the two grids: [{ el, name, card }] */
export function sections() {
  const title = el => [...el.querySelectorAll('h2')].map(h => h.firstChild?.textContent.trim()).find(Boolean)
    || el.querySelector('.bdtag')?.textContent.trim() || 'ส่วนรายงาน';
  const fixed = { shipTotals: 'ยอดรวม Shopee / TikTok', shipExec: 'สรุปสำหรับผู้บริหาร (อันดับ ปจ.)', shipTop: 'Top 10 Shopee และ TikTok', kpis: 'ตัวชี้วัดหลัก (KPI)', execCard: 'สรุปสำหรับผู้บริหาร', breakdown: 'สรุปตามช่วงวันคงค้าง (การ์ด กราฟ และตาราง)', trendGrid: 'แนวโน้มระหว่างวัน (กราฟทั้งแถว)' };
  return [...main().children].filter(el => el.offsetParent && el.matches('section:not(.toolbar):not(.uploadbox)') && !el.querySelector('#setTable')).flatMap(el => {
    const cards = el.matches('.bdgrid, .grid2') ? [...el.children].filter(c => c.offsetParent) : [];
    return [{ el, name: fixed[el.id] || title(el) }, ...(cards.length > 1 ? cards.map(c => ({ el: c, name: '   เฉพาะ: ' + title(c), card: true })) : [])];
  });
}

export async function capture({ head, only = null, allRows = () => {} }) {
  const css = await loadAssets(), src = main();
  const single = only && only.parentElement !== src; // one card out of a grid keeps its own width
  const vw = window.innerWidth, w = single ? Math.min(vw, only.offsetWidth + 48) : src.clientWidth; // same breakpoints and widths as on screen
  const keep = new Set(only ? [only] : sections().map(s => s.el));
  const page = src.cloneNode(false);
  page.classList.add('capture');
  const bar = document.createElement('div');
  bar.className = 'printhead'; bar.innerHTML = head;
  page.append(bar);
  const everyOffice = !!only?.querySelector('#officeTable'); // that section alone: all offices, not just this page
  if (everyOffice) allRows(true);
  for (const el of single ? [only] : src.children) {
    if (!(keep.has(el) || (!only && (el.matches('.topbar') || el.id === 'kpiNote')))) continue;
    const c = el.cloneNode(true);
    const paged = c.querySelector('#officePager .sub')?.textContent; // which rows of the paged office table are shown
    c.querySelectorAll(SKIP).forEach(x => x.remove());
    if (!el.matches('.bdgrid, .grid2')) c.classList.add('fullrows'); // a picture cannot scroll: tables are written out in full
    if (paged) { const note = document.createElement('p'); note.className = 'capnote'; note.textContent = paged; c.append(note); }
    page.append(c);
  }
  if (everyOffice) allRows(false);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:-${vw + 100}px;top:0;width:${vw}px;height:800px;border:0;visibility:hidden`;
  frame.srcdoc = '<!doctype html><html><head></head><body></body></html>';
  try {
    await new Promise(ok => { frame.onload = ok; document.body.append(frame); });
    const doc = frame.contentDocument, html = doc.documentElement, style = doc.createElement('style');
    for (const k of ['theme', 'fs']) html.dataset[k] = document.documentElement.dataset[k] || '';
    style.textContent = css + `\nbody { width: ${w}px; }`;
    doc.body.append(style, doc.importNode(page, true));
    void doc.body.offsetHeight; // lay out once so the fonts in use start loading
    await doc.fonts.ready;
    const h = Math.ceil(doc.querySelector('.capture').getBoundingClientRect().height);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${h}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(html)}</foreignObject></svg>`;
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const area = matchMedia('(pointer: coarse)').matches ? 16e6 : 64e6; // canvas limits
    const scale = Math.min(2, 16000 / h, Math.sqrt(area / (w * h)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    const g = canvas.getContext('2d');
    g.fillStyle = doc.defaultView.getComputedStyle(doc.body).backgroundColor;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, vw * scale, h * scale);
    const blob = await new Promise(ok => canvas.toBlob(ok, 'image/png'));
    if (!blob) throw new Error('สร้างไฟล์ภาพไม่สำเร็จ');
    return { blob, width: canvas.width, height: canvas.height };
  } finally { frame.remove(); }
}

export function initCapture({ info, toast, allRows }) {
  const back = $('capBack'), scope = $('capScope'), box = $('capPreview');
  let list = [], result = null, url = '', run = 0;
  const ready = on => { $('capSave').disabled = $('capCopy').disabled = !on; };
  const clear = () => { if (url) URL.revokeObjectURL(url); url = ''; result = null; ready(false); };
  async function make() {
    const id = ++run, i = info();
    clear(); box.textContent = 'กำลังสร้างภาพ…'; $('capInfo').textContent = '';
    try {
      const n = Number(scope.value), r = await capture({ head: i.head, only: n < 0 ? null : list[n].el, allRows });
      if (id !== run) return;
      result = { ...r, file: i.file + (n < 0 ? '' : '_' + (list[n].el.id.replace('Card', '') || list[n].el.querySelector('table')?.id.replace('Table', '') || n + 1)) + '.png' };
      url = URL.createObjectURL(r.blob);
      const img = new Image();
      img.alt = 'ตัวอย่างภาพ: ' + scope.selectedOptions[0].textContent; img.src = url;
      await img.decode();
      if (id !== run) return;
      box.replaceChildren(img);
      $('capInfo').textContent = `${result.file} · ${r.width.toLocaleString()} × ${r.height.toLocaleString()} พิกเซล · ${(r.blob.size / 1048576).toFixed(1)} MB`;
      ready(true);
    } catch (e) {
      if (id !== run) return;
      console.error(e);
      box.textContent = 'สร้างภาพไม่สำเร็จ กรุณาลองอีกครั้ง หรือใช้ปุ่ม "พิมพ์ / PDF" แทน';
    }
  }
  const close = () => { run++; back.classList.remove('open'); box.replaceChildren(); clear(); $('capBtn').focus(); };
  $('capBtn').onclick = () => {
    list = sections();
    scope.replaceChildren(new Option('ทั้งหน้า: ' + info().page, '-1'), ...list.map((s, n) => new Option(s.name, String(n))));
    back.classList.add('open'); scope.focus(); make();
  };
  scope.onchange = make;
  $('capClose').onclick = close;
  back.addEventListener('click', e => { if (e.target === back) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && back.classList.contains('open')) close(); });
  $('capSave').onclick = () => { const a = document.createElement('a'); a.href = url; a.download = result.file; a.click(); toast('กำลังดาวน์โหลด: ' + result.file); };
  $('capCopy').onclick = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': result.blob })]); toast('คัดลอกภาพแล้ว วางใน LINE, Word หรือ PowerPoint ได้เลย'); }
    catch { toast('เบราว์เซอร์นี้คัดลอกภาพไม่ได้ กรุณาใช้ปุ่มดาวน์โหลด'); }
  };
}
