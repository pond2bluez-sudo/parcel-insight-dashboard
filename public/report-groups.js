(() => {
  const groups = {
    cod: ['คงค้าง 1 วัน', 'คงค้าง 2-4 วัน', 'คงค้าง 5 วัน'],
    return: ['คงค้าง 1-4 วัน', 'คงค้าง 5 วัน', 'คงค้าง 6-7 วัน', 'คงค้าง 8-14 วัน', 'คงค้าง 15 วัน']
  };
  const groupKey = 'ช่วงวันคงค้าง';
  const officeKey = 'ที่ทำการสำหรับรายงาน';
  const statusKey = 'สถานะสำหรับรายงาน';
  const dateKey = 'วันที่สำหรับรายงาน';
  const groupView = document.createElement('div');
  groupView.className = 'field hidden';
  groupView.innerHTML = '<label for="viewGroup">ช่วงวันคงค้าง</label><select id="viewGroup"></select>';
  document.querySelector('.filterbar').insertBefore(groupView, $('statusHint'));
  const groupUpload = document.createElement('div');
  groupUpload.className = 'field hidden';
  groupUpload.innerHTML = '<label for="uploadGroup">ช่วงวันคงค้าง</label><select id="uploadGroup"></select>';
  document.querySelector('#uploadPanel .uploadgrid').append(groupUpload);
  const note = document.createElement('p');
  note.className = 'group-note hidden';
  note.textContent = 'เลือกช่วงวันให้ตรงกับไฟล์ Excel ช่วงอื่นในวันและชั่วโมงเดียวกันจะคงอยู่';
  document.querySelector('#uploadPanel .uploadgrid').after(note);
  const uploadGrid = document.querySelector('#uploadPanel .uploadgrid');
  function options(el, cat, view) {
    const list = groups[cat] || [];
    el.replaceChildren();
    if (view) el.add(new Option('ทุกช่วงวัน', ''));
    list.forEach(g => el.add(new Option(g, g)));
    if (view && list.length) el.add(new Option('ไม่ระบุช่วงวัน (ข้อมูลเดิม)', '__legacy'));
  }
  function syncView() {
    groupView.classList.toggle('hidden', !groups[currentCat]);
    options($('viewGroup'), currentCat, true);
  }
  function syncUpload() {
    const cat = $('uploadCat').value;
    groupUpload.classList.toggle('hidden', !groups[cat]);
    note.classList.toggle('hidden', !groups[cat]);
    options($('uploadGroup'), cat, false);
  }
  const originalSetCategory = setCategory;
  setCategory = function(cat) {
    currentCat = cat;
    syncView();
    return originalSetCategory(cat);
  };
  $('uploadCat').addEventListener('change', syncUpload);
  syncView();
  syncUpload();

  const originalRefresh = refresh;
  let generation = 0;
  const cache = new Map();
  function detailAt(date, hour, cat) {
    const key = [date, hour, cat].join('|');
    if (!cache.has(key)) {
      const p = api('snapshot?date=' + encodeURIComponent(date) + '&hour=' + hour + '&category=' + cat);
      cache.set(key, p);
      p.catch(() => cache.delete(key));
    }
    return cache.get(key);
  }
  function filterRows(rows, group) {
    return (rows || []).filter(r => group === '__legacy' ? !r[groupKey] : r[groupKey] === group);
  }
  refresh = async function() {
    const ticket = ++generation;
    const group = $('viewGroup').value;
    const cat = currentCat;
    if (!groups[cat] || !group) return originalRefresh();
    const date = $('viewDate').value;
    const hour = Number($('viewHour').value);
    const compareHour = Number($('compareHour').value);
    if (!date) return;
    try {
      const slots = (await api('snapshots?date=' + encodeURIComponent(date))).filter(s => s.category === cat);
      const details = await Promise.all(slots.map(async s => ({
        hour: s.hour, detail: await detailAt(date, s.hour, cat)
      })));
      if (ticket !== generation) return;
      const counts = Array(24).fill(null);
      details.forEach(x => counts[x.hour] = filterRows(x.detail.rows, group).length);
      renderChart(counts);
      $('chartSub').textContent = 'ปริมาณงานรายชั่วโมง · ' + date;
      $('chartCat').textContent = CAT[cat] + ' · ' + (group === '__legacy' ? 'ไม่ระบุช่วงวัน' : group);
      $('statusHint').textContent = CAT[cat] + ' · ' + date;
      const found = details.find(x => x.hour === hour);
      if (!found || !counts[hour]) {
        activeRows = []; activeHeaders = [];
        showEmpty('ไม่พบข้อมูลช่วงวันและชั่วโมงที่เลือก');
        return;
      }
      const detail = {...found.detail, rows: filterRows(found.detail.rows, group)};
      activeRows = detail.rows;
      activeHeaders = detail.headers || [];
      renderMetrics(detail, counts[compareHour] === null ? undefined : {hour: compareHour, rowCount: counts[compareHour]});
      renderRank(detail);
      renderTable(activeHeaders, activeRows);
    } catch (err) {
      if (ticket !== generation) return;
      $('statusHint').textContent = 'โหลดข้อมูลไม่สำเร็จ';
      showEmpty(err.message);
    }
  };
  $('viewGroup').addEventListener('change', () => refresh());

  const originalSave = $('saveFile').onclick;
  $('saveFile').onclick = async function(e) {
    const cat = $('uploadCat').value;
    if (!groups[cat]) {
      const result = await originalSave.call(this, e);
      cache.clear();
      return result;
    }
    if (!admin || !pendingRows.length) return;
    const date = $('uploadDate').value;
    const hour = Number($('uploadHour').value);
    const group = $('uploadGroup').value;
    if (!date || !groups[cat].includes(group)) return;
    $('saveFile').disabled = true;
    try {
      const slots = await api('snapshots?date=' + encodeURIComponent(date));
      const exists = slots.some(s => s.category === cat && s.hour === hour);
      const old = exists ? await api('snapshot?date=' + encodeURIComponent(date) + '&hour=' + hour + '&category=' + cat) : {rows: [], headers: []};
      if ((old.rows || []).some(r => r[groupKey] === group) &&
          !confirm('มีข้อมูล ' + group + ' ในวันและชั่วโมงนี้แล้ว ต้องการแทนที่ช่วงวันนี้หรือไม่?')) return;
      const retained = (old.rows || []).filter(r => r[groupKey] !== group).map(r => ({
        ...r,
        [officeKey]: r[officeKey] ?? r[old.officeField] ?? '',
        [statusKey]: r[statusKey] ?? r[old.statusField] ?? '',
        [dateKey]: r[dateKey] ?? r[old.dateField] ?? ''
      }));
      const incoming = pendingRows.map(r => ({
        ...r, [groupKey]: group,
        [officeKey]: r[fieldMap.office] ?? '',
        [statusKey]: r[fieldMap.status] ?? '',
        [dateKey]: r[fieldMap.date] ?? ''
      }));
      const headers = [...new Set([...(old.headers || []), ...pendingHeaders, groupKey, officeKey, statusKey, dateKey])];
      if (headers.length > 100 || retained.length + incoming.length > 25000) {
        throw Error('ข้อมูลรวมเกิน 100 คอลัมน์ หรือ 25,000 แถวต่อหมวดและชั่วโมง');
      }
      await api('upload', {method: 'POST', body: JSON.stringify({
        category: cat, date, hour, headers, rows: [...retained, ...incoming],
        officeField: officeKey, statusField: statusKey, dateField: dateKey
      })});
      cache.clear();
      pendingRows = [];
      $('fileInput').value = '';
      $('fileName').textContent = 'ยังไม่ได้เลือกไฟล์';
      $('mapping').classList.add('hidden');
      $('viewDate').value = date;
      $('viewHour').value = String(hour);
      setCategory(cat);
      toast('บันทึก ' + group + ' จำนวน ' + num(incoming.length) + ' รายการแล้ว');
    } catch (err) {
      toast('บันทึกไม่สำเร็จ: ' + err.message);
    } finally {
      $('saveFile').disabled = !pendingRows.length;
    }
  };
})();
