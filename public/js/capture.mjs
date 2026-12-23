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

/** Copies the page on screen (or one section). Runs in one go, so another menu can be shown just for the copy. */
function copyPage({ head, only = null, allRows = () => {} }) {
  const src = main();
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
  return { page, w, vw };
}

/** Lays the copy out in an off-screen frame and turns it into an image. */
async function draw({ page, w, vw }, css) {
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
    return { img, w, h, vw, bg: doc.defaultView.getComputedStyle(doc.body).backgroundColor };
  } finally { frame.remove(); }
}

/** One PNG from one or more drawn pages, placed one below the other. */
async function toPng(parts) {
  const w = Math.max(...parts.map(p => p.w)), h = parts.reduce((s, p) => s + p.h, 0);
  const area = matchMedia('(pointer: coarse)').matches ? 16e6 : 64e6; // canvas limits
  const scale = Math.min(2, 16000 / h, Math.sqrt(area / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  const g = canvas.getContext('2d');
  g.fillStyle = parts[0].bg;
  g.fillRect(0, 0, canvas.width, canvas.height);
  let y = 0;
  for (const p of parts) { g.drawImage(p.img, 0, y * scale, p.vw * scale, p.h * scale); y += p.h; }
  const blob = await new Promise(ok => canvas.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('สร้างไฟล์ภาพไม่สำเร็จ');
  return { blob, width: canvas.width, height: canvas.height, scale };
}

/** menus: { key: label }; showMenu(key, fn): runs fn with that menu on screen, then puts the user's own view back. */
export function initCapture({ menus, current, showMenu, info, toast, allRows }) {
  const back = $('capBack'), scope = $('capScope'), box = $('capPreview'), menuBox = $('capMenus');
  let results = [], urls = [], drawn = new Map(), joined = false, run = 0, timer;
  const picked = () => [...menuBox.querySelectorAll('input:checked')].map(i => i.value);
  const clear = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; results = []; $('capSave').disabled = $('capCopy').disabled = true; };
  const saveLabel = n => { $('capSaveText').textContent = n > 1 ? `ดาวน์โหลด ${n} ภาพ` : 'ดาวน์โหลด PNG'; };
  /** One menu, or one section of it, as a drawn page. Whole menus are kept while the dialog is open. */
  async function drawMenu(key, n, css) {
    if (n < 0 && drawn.has(key)) return drawn.get(key);
    const { copy, file } = showMenu(key, () => {
      const i = info(), part = n < 0 ? null : sections()[n];
      const id = part && (part.el.id.replace('Card', '') || part.el.querySelector('table')?.id.replace('Table', '') || n + 1);
      return { copy: copyPage({ head: i.head, only: part?.el, allRows }), file: i.file + (part ? '_' + id : '') + '.png' };
    });
    const r = { ...await draw(copy, css), file, label: menus[key] };
    if (n < 0) drawn.set(key, r);
    return r;
  }
  async function make() {
    const id = ++run, keys = picked(), n = keys.length === 1 ? Number(scope.value) : -1;
    clear(); saveLabel(1); $('capInfo').textContent = '';
    if (!keys.length) { box.textContent = 'กรุณาเลือกอย่างน้อย 1 เมนู'; return; }
    try {
      const css = await loadAssets(), parts = [];
      for (const key of keys) {
        if (id !== run) return;
        box.textContent = keys.length > 1 ? `กำลังสร้างภาพ ${parts.length + 1} จาก ${keys.length}: ${menus[key]}…` : 'กำลังสร้างภาพ…';
        await new Promise(ok => setTimeout(ok)); // let the message show
        parts.push(await drawMenu(key, n, css));
      }
      const made = [];
      if (joined && parts.length > 1) made.push({ ...await toPng(parts), file: info().file.replace(/^QMS_[a-z]+_/, 'QMS_combined_') + '.png', label: parts.map(p => p.label).join(' + ') });
      else for (const p of parts) made.push({ ...await toPng([p]), file: p.file, label: p.label });
      if (id !== run) return;
      results = made; urls = made.map(r => URL.createObjectURL(r.blob));
      const figures = await Promise.all(made.map(async (r, i) => {
        const f = document.createElement('figure'), img = new Image();
        img.alt = 'ตัวอย่างภาพ: ' + r.label; img.src = urls[i];
        await img.decode();
        if (made.length > 1) { const c = document.createElement('figcaption'); c.textContent = `${i + 1}. ${r.label}`; f.append(c); }
        f.append(img);
        return f;
      }));
      if (id !== run) return;
      box.replaceChildren(...figures); box.scrollTop = 0;
      const mb = (made.reduce((s, r) => s + r.blob.size, 0) / 1048576).toFixed(1);
      $('capInfo').textContent = made.length > 1 ? `${made.length} ไฟล์ · รวม ${mb} MB · ${made.map(r => r.file).join(', ')}`
        : `${made[0].file} · ${made[0].width.toLocaleString()} × ${made[0].height.toLocaleString()} พิกเซล · ${mb} MB${joined && parts.length > 1 && made[0].scale < 1.5 ? ' · ภาพยาวมาก ตัวหนังสือจะคมชัดน้อยลง หากต้องการคมชัดให้เลือก "แยกภาพละเมนู"' : ''}`;
      saveLabel(made.length);
      $('capSave').disabled = false;
      $('capCopy').disabled = made.length > 1; // the clipboard holds one picture
      $('capCopy').title = made.length > 1 ? 'คัดลอกได้ครั้งละ 1 ภาพ: เลือกเมนูเดียว หรือเลือก "รวมเป็นภาพเดียว"' : '';
    } catch (e) {
      if (id !== run) return;
      console.error(e);
      box.textContent = 'สร้างภาพไม่สำเร็จ กรุณาลองอีกครั้ง หรือใช้ปุ่ม "พิมพ์ / PDF" แทน';
    }
  }
  /** After the choice of menus changed: one menu offers its sections, several offer separate or joined pictures. */
  function choose() {
    const keys = picked(), one = keys.length === 1;
    $('capScopeField').classList.toggle('hidden', !one);
    $('capJoinField').classList.toggle('hidden', keys.length < 2);
    $('capAll').textContent = keys.length === Object.keys(menus).length ? 'ล้างการเลือก' : 'เลือกทุกเมนู';
    if (one) scope.replaceChildren(new Option('ทั้งหน้า: ' + menus[keys[0]], '-1'), ...showMenu(keys[0], sections).map((s, n) => new Option(s.name, String(n))));
    run++; clear(); saveLabel(1); $('capInfo').textContent = '';
    box.textContent = keys.length ? 'กำลังสร้างภาพ…' : 'กรุณาเลือกอย่างน้อย 1 เมนู';
    clearTimeout(timer); timer = setTimeout(make, 350); // several ticks in a row make one run
  }
  const close = () => { run++; clearTimeout(timer); back.classList.remove('open'); box.replaceChildren(); clear(); drawn = new Map(); $('capBtn').focus(); };
  menuBox.innerHTML = Object.entries(menus).map(([k, label]) => `<label class="capmenu"><input type="checkbox" value="${k}"><span>${label}</span></label>`).join('');
  $('capBtn').onclick = () => {
    menuBox.querySelectorAll('input').forEach(i => { i.checked = i.value === current(); });
    drawn = new Map();
    back.classList.add('open'); menuBox.querySelector('input:checked')?.focus(); choose();
  };
  menuBox.addEventListener('change', choose);
  $('capAll').onclick = () => { const all = [...menuBox.querySelectorAll('input')], on = all.some(i => !i.checked); all.forEach(i => { i.checked = on; }); choose(); };
  $('capJoin').addEventListener('click', e => {
    const b = e.target.closest('[data-join]');
    if (!b) return;
    joined = !!b.dataset.join;
    $('capJoin').querySelectorAll('button').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    make();
  });
  scope.onchange = make;
  $('capClose').onclick = close;
  back.addEventListener('click', e => { if (e.target === back) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && back.classList.contains('open')) close(); });
  $('capSave').onclick = async () => {
    const files = results.map((r, i) => [r.file, urls[i]]);
    toast(files.length > 1 ? `กำลังดาวน์โหลด ${files.length} ภาพ หากเบราว์เซอร์ถาม ให้กดอนุญาตดาวน์โหลดหลายไฟล์` : 'กำลังดาวน์โหลด: ' + files[0][0]);
    for (const [file, href] of files) {
      const a = document.createElement('a'); a.href = href; a.download = file; a.click();
      if (files.length > 1) await new Promise(ok => setTimeout(ok, 500)); // browsers drop downloads fired together
    }
  };
  $('capCopy').onclick = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': results[0].blob })]); toast('คัดลอกภาพแล้ว วางใน LINE, Word หรือ PowerPoint ได้เลย'); }
    catch { toast('เบราว์เซอร์นี้คัดลอกภาพไม่ได้ กรุณาใช้ปุ่มดาวน์โหลด'); }
  };
}
