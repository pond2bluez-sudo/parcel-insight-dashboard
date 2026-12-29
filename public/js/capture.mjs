// Save the current page (or one section of it) as a PNG.
// The section is copied into an off-screen frame with the page's own CSS and fonts, then drawn through an
// SVG image. Everything happens in the browser: no report data is sent anywhere.
const $ = id => document.getElementById(id);
const SHEET = { movement: 1080, 'cm:movement': 1080, photo: 1080 }; // menus drawn at one fixed width, so that the text in the image is equally large from any screen
const SKIP = '.topactions, .toolbar, .uploadbox, .tools, .topgroups, .phototabs, .photostored, .copybtn, [data-drop], .lock, .pager, .hidden, script';

/** Parts with a paged table, and the tick that writes it out in full. */
const PAGED = { officeCard: 'แสดงครบทุกที่ทำการ (ไม่ใช่เฉพาะหน้าที่เปิดอยู่)', photoList: 'แสดงครบทุกรายการ (ไม่ใช่เฉพาะหน้าที่เปิดอยู่)' };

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
const NAMES = { shipTotals: 'การ์ดยอดรวม Shopee / TikTok', shipExec: 'สรุปสำหรับผู้บริหาร และตารางอันดับ', shipTop: 'Top 10 Shopee และ TikTok', shipProv: 'ปณ. ปลายทาง แยกตามสังกัด ปจ.', kpis: 'ตัวชี้วัดหลัก (KPI)', execCard: 'สรุปสำหรับผู้บริหาร · Executive Summary', breakdown: 'สรุปตามช่วงวันคงค้าง', trendGrid: 'แนวโน้มระหว่างวัน', officeCard: 'ตารางที่ทำการคงค้าง' };
const textOf = h => [...h.childNodes].map(n => (n.nodeType === 3 || !n.matches?.('i, svg')) && n.textContent.trim()).find(Boolean);
const title = el => [...el.querySelectorAll('h2')].map(textOf).find(Boolean) || el.querySelector('.bdtag')?.textContent.trim() || 'ส่วนรายงาน';
/**
 * Parts of the page on screen that can be ticked on or off: [{ key, name, el, cards: [{ key, name, el }] }].
 * Keys stay the same from day to day, so a choice can be kept.
 */
export function parts() {
  return [...main().children].filter(el => el.offsetParent && (el.matches('.topbar') || el.matches('section:not(.toolbar):not(.uploadbox)') && !el.querySelector('#setTable, #autoBody'))).map((el, i) => {
    if (el.matches('.topbar')) return { key: 'head', name: 'ชื่อรายงานและวันที่', el, cards: [] };
    const key = el.id || 'part' + i, inner = el.matches('.bdgrid, .grid2, .shcards, .shtops') ? [...el.children].filter(x => x.offsetParent) : [];
    const cards = inner.length > 1 ? inner.map((x, n) => ({ key: `${key}/${x.id || [...x.classList].pop() || n}`, name: title(x), el: x })) : [];
    return { key, name: NAMES[key] || title(el), el, cards };
  });
}
/** The ticks behind a part: its cards, or the part itself. */
const leaves = p => (p.cards.length ? p.cards : [p]);

/** Copies the ticked parts of the page on screen. Runs in one go, so another menu can be shown just for the copy. Null when nothing is ticked. */
function copyPage({ head, skip = new Set(), every = false, allRows = () => {}, sheet = 0 }) {
  if (every) allRows(true); // all offices, not just this page of the table; drawn again, so the parts are read after it
  try {
    const src = main(), all = parts(), on = all.flatMap(leaves).filter(x => !skip.has(x.key)), body = on.filter(x => x.key !== 'head');
    if (!on.length) return null;
    const lone = body.length === 1 && all.some(p => p.cards.includes(body[0])) ? body[0].el : null; // one card out of a grid keeps about its own width
    const vw = sheet ? 1280 : window.innerWidth, w = sheet ? (lone ? Math.min(sheet, 640) : sheet) : lone ? Math.min(src.clientWidth, Math.max(460, lone.offsetWidth + 48)) : src.clientWidth; // same breakpoints and widths as on screen
    const page = src.cloneNode(false);
    page.classList.add('capture'); page.classList.toggle('sheet', !!sheet); page.classList.toggle('solo', body.length === 1);
    const bar = document.createElement('div');
    bar.className = 'printhead'; bar.innerHTML = head;
    page.append(bar);
    const byEl = new Map(all.map(p => [p.el, p]));
    let kpis = false;
    for (const el of src.children) {
      const p = byEl.get(el);
      if (!p) { if (el.id === 'kpiNote' && kpis && el.offsetParent) page.append(el.cloneNode(true)); continue; }
      const kept = leaves(p).filter(x => !skip.has(x.key));
      if (el.id === 'kpis') kpis = kept.length > 0;
      if (!kept.length) {
        // the figures are not to be shared without the warning that they may be counted twice
        if (el.id === 'shipExec' && body.length) el.querySelectorAll('.shmiss.dup').forEach(n => page.append(n.cloneNode(true)));
        continue;
      }
      const copy = (lone && kept[0].el === lone ? lone : el).cloneNode(true);
      if (p.cards.length && copy.children.length === el.children.length && !(lone && kept[0].el === lone)) {
        const gone = p.cards.filter(x => skip.has(x.key)).map(x => copy.children[[...el.children].indexOf(x.el)]);
        gone.forEach(x => x.remove());
        if (gone.length && sheet) copy.style.gridTemplateColumns = `repeat(${kept.length}, minmax(0, 1fr))`;
        else if (gone.length) { // the cards left share the width
          const half = kept.filter(x => x.el.offsetWidth < el.clientWidth * 0.9).length, cols = getComputedStyle(el).gridTemplateColumns.split(' ').length;
          if (half < cols) copy.style.gridTemplateColumns = `repeat(${Math.max(1, half)}, minmax(0, 1fr))`;
        }
      }
      const paged = copy.querySelector(':is(#officePager, #photoPager) .sub')?.textContent; // which rows of the paged table are shown
      copy.querySelectorAll(SKIP).forEach(x => x.remove());
      if (!el.matches('.bdgrid, .grid2')) copy.classList.add('fullrows'); // a picture cannot scroll: tables are written out in full
      if (paged) { const note = document.createElement('p'); note.className = 'capnote'; note.textContent = paged; copy.append(note); }
      page.append(copy);
    }
    return { page, w, vw, sheet };
  } finally { if (every) allRows(false); }
}

/** Lays the copy out in an off-screen frame and turns it into an image. */
async function draw({ page, w, vw, sheet }, css) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:-${vw + 100}px;top:0;width:${vw}px;height:800px;border:0;visibility:hidden`;
  frame.srcdoc = '<!doctype html><html><head></head><body></body></html>';
  try {
    await new Promise(ok => { frame.onload = ok; document.body.append(frame); });
    const doc = frame.contentDocument, html = doc.documentElement, style = doc.createElement('style');
    for (const k of ['theme', 'fs']) html.dataset[k] = document.documentElement.dataset[k] || '';
    if (sheet) html.dataset.fs = ''; // the sheet has its own text sizes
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
  const w = Math.max(...parts.map(p => p.w)), wide = p => w / p.w, h = parts.reduce((s, p) => s + p.h * wide(p), 0); // every page fills the width
  const small = matchMedia('(pointer: coarse)').matches; // phones and tablets allow a smaller canvas
  const scale = Math.min(3, (small ? 16000 : 32000) / h, Math.sqrt((small ? 16e6 : 100e6) / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  const g = canvas.getContext('2d');
  g.fillStyle = parts[0].bg;
  g.fillRect(0, 0, canvas.width, canvas.height);
  let y = 0;
  for (const p of parts) { const k = scale * wide(p); g.drawImage(p.img, 0, y * scale, p.vw * k, p.h * k); y += p.h * wide(p); }
  const blob = await new Promise(ok => canvas.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('สร้างไฟล์ภาพไม่สำเร็จ');
  return { blob, width: canvas.width, height: canvas.height, scale };
}

const STORE = 'qms-capture-skip'; // parts the viewer left out last time, per menu
const loadSkips = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };

/** menus(): { key: label }, those the viewer may see; prepare(key): a promise when that menu's figures must be read first; showMenu(key, fn): runs fn with that menu on screen, then puts the user's own view back. */
export function initCapture({ menus: menuList, current, showMenu, prepare, info, toast, allRows }) {
  const back = $('capBack'), box = $('capPreview'), menuBox = $('capMenus'), partBox = $('capParts');
  let menus = {}, results = [], urls = [], drawn = new Map(), lists = new Map(), joined = false, run = 0, timer;
  const ready = new Map(); // menu → its figures being read, once per opening of the dialog
  let skips = {}; // menu → Set of parts left out
  const everyRow = new Set(); // menus whose office table is written out in full
  const picked = () => [...menuBox.querySelectorAll('input:checked')].map(i => i.value);
  const skipOf = k => (skips[k] ||= new Set());
  const listOf = k => { if (!lists.has(k)) lists.set(k, showMenu(k, () => parts().map(p => ({ key: p.key, name: p.name, paged: PAGED[p.key], cards: p.cards.map(x => ({ key: x.key, name: x.name })) })))); return lists.get(k); };
  const ticks = k => listOf(k).flatMap(leaves).map(x => x.key);
  const onOf = k => ticks(k).filter(x => !skipOf(k).has(x));
  const store = () => { try { localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(Object.entries(skips).map(([k, s]) => [k, [...s]])))); } catch { /* private mode: kept for this visit */ } };
  const clear = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; results = []; $('capSave').disabled = $('capCopy').disabled = true; };
  const saveLabel = n => { $('capSaveText').textContent = n > 1 ? `ดาวน์โหลด ${n} ภาพ` : 'ดาวน์โหลด PNG'; };
  /** One menu with its ticked parts as a drawn page. Pages already drawn are kept while the dialog is open. */
  async function drawMenu(key, css) {
    const on = onOf(key), every = everyRow.has(key) && on.some(x => PAGED[x]), id = JSON.stringify([key, on, every]);
    if (drawn.has(id)) return drawn.get(id);
    const { copy, file } = showMenu(key, () => { const i = info(); return { copy: copyPage({ head: i.head, skip: skipOf(key), every, allRows, sheet: SHEET[key] }), file: i.file }; });
    const r = { ...await draw(copy, css), file: file + (on.length < ticks(key).length ? '_selected' : '') + '.png', label: menus[key] };
    drawn.set(id, r);
    return r;
  }
  async function make() {
    const id = ++run, keys = picked().filter(k => onOf(k).length);
    clear(); saveLabel(1); $('capInfo').textContent = '';
    if (!keys.length) { box.textContent = picked().length ? 'กรุณาเลือกอย่างน้อย 1 ส่วน' : 'กรุณาเลือกอย่างน้อย 1 เมนู'; return; }
    try {
      const css = await loadAssets(), pages = [];
      for (const key of keys) {
        if (id !== run) return;
        box.textContent = keys.length > 1 ? `กำลังสร้างภาพ ${pages.length + 1} จาก ${keys.length}: ${menus[key]}…` : 'กำลังสร้างภาพ…';
        await new Promise(ok => setTimeout(ok)); // let the message show
        pages.push(await drawMenu(key, css));
      }
      const made = [];
      if (joined && pages.length > 1) made.push({ ...await toPng(pages), file: info().file.replace(/^QMS_[a-z-]+_/, 'QMS_combined_') + '.png', label: pages.map(p => p.label).join(' + ') });
      else for (const p of pages) made.push({ ...await toPng([p]), file: p.file, label: p.label });
      if (id !== run) return;
      results = made; urls = made.map(r => URL.createObjectURL(r.blob));
      const figures = await Promise.all(made.map(async (r, i) => {
        const f = document.createElement('figure'), img = new Image();
        img.alt = 'ตัวอย่างภาพ: ' + r.label;
        await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = urls[i]; }); // not decode(): that waits for a repaint, which a covered window never gets
        if (made.length > 1) { const cap = document.createElement('figcaption'); cap.textContent = `${i + 1}. ${r.label}`; f.append(cap); }
        f.append(img);
        return f;
      }));
      if (id !== run) return;
      box.replaceChildren(...figures); box.scrollTop = 0;
      const mb = (made.reduce((s, r) => s + r.blob.size, 0) / 1048576).toFixed(1);
      $('capInfo').textContent = made.length > 1 ? `${made.length} ไฟล์ · รวม ${mb} MB · ${made.map(r => r.file).join(', ')}`
        : `${made[0].file} · ${made[0].width.toLocaleString()} × ${made[0].height.toLocaleString()} พิกเซล · ${mb} MB${made[0].scale < 1.5 ? ' · ภาพยาวมาก ตัวหนังสือจะคมชัดน้อยลง หากต้องการคมชัดให้ลดส่วนที่เลือก' + (pages.length > 1 ? ' หรือเลือก "แยกภาพละเมนู"' : '') : ''}`;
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
  const later = () => { run++; clear(); saveLabel(1); $('capInfo').textContent = ''; box.textContent = 'กำลังสร้างภาพ…'; clearTimeout(timer); timer = setTimeout(make, 350); }; // several ticks in a row make one run

  const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text) x.textContent = text; return x; };
  const tick = (cls, name, data) => { const l = el('label', 'capitem ' + cls), i = el('input'); i.type = 'checkbox'; Object.assign(i.dataset, data); l.append(i, el('span', '', name)); return l; };
  /** The list of parts, one block per ticked menu. Blocks the viewer opened stay open. */
  function drawParts() {
    const keys = picked(), open = new Set([...partBox.querySelectorAll('details[open]')].map(d => d.dataset.menu)), known = new Set([...partBox.children].map(d => d.dataset.menu));
    partBox.replaceChildren(...keys.map(k => {
      const d = el('details'), s = el('summary'), quick = el('div', 'capquick');
      d.dataset.menu = k; d.open = known.has(k) ? open.has(k) : keys.length === 1;
      if (keys.length === 1) d.open = true;
      s.append(el('b', '', menus[k]), el('span', 'capcount'));
      for (const [v, t] of [['1', 'เลือกทั้งหมด'], ['', 'ไม่เลือกเลย']]) { const b = el('button', 'btn ghost small', t); b.type = 'button'; b.dataset.quick = v; quick.append(b); }
      d.append(s, quick);
      for (const p of listOf(k)) {
        d.append(tick('', p.name, { part: p.key }));
        p.cards.forEach(x => d.append(tick('sub', x.name, { part: x.key })));
        if (p.paged) d.append(tick('sub', p.paged, { every: '1' }));
      }
      return d;
    }));
    partBox.classList.toggle('hidden', !keys.length);
    syncParts();
  }
  function syncParts() {
    for (const d of partBox.children) {
      const k = d.dataset.menu, skip = skipOf(k), all = ticks(k), on = all.filter(x => !skip.has(x)).length;
      for (const p of listOf(k)) {
        const box1 = d.querySelector(`[data-part="${CSS.escape(p.key)}"]`), own = leaves(p).map(x => x.key), n = own.filter(x => !skip.has(x)).length;
        box1.checked = n === own.length; box1.indeterminate = n > 0 && n < own.length;
        p.cards.forEach(x => { d.querySelector(`[data-part="${CSS.escape(x.key)}"]`).checked = !skip.has(x.key); });
      }
      const every = d.querySelector('[data-every]');
      if (every) { every.checked = everyRow.has(k); every.disabled = listOf(k).some(p => p.paged && skip.has(p.key)); }
      const count = d.querySelector('.capcount');
      count.textContent = `เลือก ${on} จาก ${all.length} ส่วน`; count.classList.toggle('none', !on);
    }
  }
  /** After the choice of menus changed. */
  async function choose() {
    const n = picked().length, waits = picked().map(k => { if (!ready.has(k)) ready.set(k, prepare(k)); return ready.get(k); }).filter(Boolean);
    $('capJoinField').classList.toggle('hidden', n < 2);
    $('capAll').textContent = n === Object.keys(menus).length ? 'ล้างการเลือก' : 'เลือกทุกเมนู';
    if (waits.length) {
      const id = ++run;
      clearTimeout(timer); clear(); $('capInfo').textContent = ''; box.textContent = 'กำลังโหลดข้อมูล…';
      await Promise.all(waits);
      if (id !== run) return; // closed, or another choice was made
      picked().forEach(k => ready.set(k, null));
    }
    drawParts(); later();
  }
  const close = () => { run++; clearTimeout(timer); back.classList.remove('open'); box.replaceChildren(); clear(); drawn = new Map(); lists = new Map(); $('capBtn').focus(); };
  $('capBtn').onclick = () => {
    menus = menuList(); ready.clear();
    menuBox.innerHTML = Object.entries(menus).map(([k, label]) => `<label class="capmenu"><input type="checkbox" value="${k}"><span>${label}</span></label>`).join('');
    menuBox.querySelectorAll('input').forEach(i => { i.checked = i.value === current(); });
    drawn = new Map(); lists = new Map(); partBox.replaceChildren();
    skips = Object.fromEntries(Object.entries(loadSkips()).filter(([, s]) => Array.isArray(s)).map(([k, s]) => [k, new Set(s)]));
    back.classList.add('open'); menuBox.querySelector('input:checked')?.focus(); choose();
  };
  menuBox.addEventListener('change', () => choose());
  partBox.addEventListener('change', e => {
    const k = e.target.closest('details').dataset.menu, on = e.target.checked, skip = skipOf(k);
    if (e.target.dataset.every) on ? everyRow.add(k) : everyRow.delete(k);
    else {
      const p = listOf(k).find(x => x.key === e.target.dataset.part);
      (p ? leaves(p).map(x => x.key) : [e.target.dataset.part]).forEach(x => (on ? skip.delete(x) : skip.add(x)));
      store();
    }
    syncParts(); later();
  });
  partBox.addEventListener('click', e => {
    const b = e.target.closest('[data-quick]');
    if (!b) return;
    const k = b.closest('details').dataset.menu;
    ticks(k).forEach(x => (b.dataset.quick ? skipOf(k).delete(x) : skipOf(k).add(x)));
    store(); syncParts(); later();
  });
  $('capAll').onclick = () => { const all = [...menuBox.querySelectorAll('input')], on = all.some(i => !i.checked); all.forEach(i => { i.checked = on; }); choose(); };
  $('capJoin').addEventListener('click', e => {
    const b = e.target.closest('[data-join]');
    if (!b) return;
    joined = !!b.dataset.join;
    $('capJoin').querySelectorAll('button').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    make();
  });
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
  return { close: () => { if (back.classList.contains('open')) close(); } };
}
