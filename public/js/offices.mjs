// Post offices of region 5 by province office (ปจ.): code → name. Public office names and postcodes only, no report data.
const LIST = {
  'ปจ.เชียงใหม่': '50000 เชียงใหม่|50007 หนองหอย|50101 ช้างคลาน|50102 แม่เหียะ|50110 ฝาง|50120 สันป่าตอง|50130 สันกำแพง|50131 บ่อสร้าง|50140 สารภี|50150 แม่แตง|50160 จอมทอง|50170 เชียงดาว|50180 แม่ริม|50190 พร้าว|50201 สามแยกสวนปรุง|50202 มหาวิทยาลัยเชียงใหม่|50204 ท่าอากาศยานเชียงใหม่|50205 พระสิงห์|50211 สันทราย|50220 ดอยสะเก็ด|50230 หางดง|50240 ฮอด|50250 สะเมิง|50260 ดอยเต่า|50270 แม่แจ่ม|50280 แม่อาย|50290 แม่โจ้|50301 แม่ปิง|50302 ช้างเผือก|50303 ศาลากลางเชียงใหม่|50304 ตลาดคำเที่ยง|50310 อมก๋อย|50320 ไชยปราการ|50330 สันป่ายาง|50340 หนองตอง|50350 เวียงแหง|50360 แม่วาง',
  'ปจ.ลำพูน': '51000 ลำพูน|51110 ลี้|51120 ป่าซาง|51130 บ้านโฮ่ง|51140 แม่ทา|51150 อุโมงค์|51160 ทุ่งหัวช้าง|51170 ทากาด|51180 บ้านธิ',
  'ปจ.ลำปาง': '52000 ลำปาง|52100 สบตุ๋ย|52102 แม่วัง|52110 งาว|52120 แจ้ห่ม|52130 เกาะคา|52140 วังเหนือ|52150 แม่ทะ|52160 เถิน|52170 สบปราบ|52180 แม่พริก|52190 ห้างฉัตร|52210 เสริมงาม|52220 แม่เมาะ|52230 แม่วะ|52240 เมืองปาน',
  'ปจ.อุตรดิตถ์': '53000 อุตรดิตถ์|53001 ท่าเสา|53110 น้ำปาด|53120 พิชัย|53130 ลับแล|53140 ตรอน|53150 ท่าปลา|53160 ฟากท่า|53170 วังกะพี้|53180 บ้านโคก|53190 ร่วมจิต|53210 ทุ่งยั้ง|53220 ท่าสัก|53230 ทองแสนขัน',
  'ปจ.แพร่': '54000 แพร่|54001 บ้านทุ่ง|54110 เด่นชัย|54120 สอง|54130 สูงเม่น|54140 ร้องกวาง|54150 ลอง|54160 วังชิ้น|54170 หนองม่วงไข่',
  'ปจ.น่าน': '55000 น่าน|55110 เวียงสา|55120 ปัว|55130 ทุ่งช้าง|55140 ท่าวังผา|55150 นาน้อย|55160 เชียงกลาง|55170 แม่จริม|55180 นาหมื่น|55190 บ้านหลวง|55210 ดู่พงษ์|55220 บ่อเกลือ',
  'ปจ.พะเยา': '56000 พะเยา|56001 หนองระบู|56110 เชียงคำ|56120 ดอกคำใต้|56130 แม่ใจ|56140 ปง|56150 จุน|56160 เชียงม่วน',
  'ปจ.เชียงราย': '57000 เชียงราย|57001 ลานนา|57002 สี่แยกแม่กรณ์|57100 บ้านดู่|57110 แม่จัน|57120 พาน|57130 แม่สาย|57140 เชียงของ|57150 เชียงแสน|57160 เทิง|57170 เวียงป่าเป้า|57180 แม่สรวย|57190 ป่าแดด|57210 เวียงชัย|57220 ห้วยไคร้|57230 ปล้อง|57240 แม่คำ|57250 แม่ลาว|57260 แม่เจดีย์|57270 จันจว้า|57280 แม่เย็น|57290 พญาเม็งราย|57310 เวียงแก่น|57340 ขุนตาล|57350 เวียงเชียงรุ้ง',
  'ปจ.แม่ฮ่องสอน': '58000 แม่ฮ่องสอน|58110 แม่สะเรียง|58120 แม่ลาน้อย|58130 ปาย|58140 ขุนยวม|58150 ปางมะผ้า',
};
// Service counters (เคาน์เตอร์บริการไปรษณีย์, คปณ.): code|name|office that supervises it. Their codes say nothing about the province.
// 00152 was given by the user without a name: the name in the report data is shown.
const COUNTER_LIST = `
00052|ตลาดดอยเวา|ปณ.แม่สาย
00060|นิคมอุตสาหกรรมลำพูน|ปจ.ลำพูน
00095|มหาวิทยาลัยพะเยา|ปจ.พะเยา
00096|มหาวิทยาลัยแม่ฟ้าหลวง|ปณ.บ้านดู่
00111|ศูนย์ราชการลำปาง|ปจ.ลำปาง
00152||ปจ.เชียงใหม่
00171|ท่าอากาศยานแม่ฟ้าหลวงเชียงราย|ปจ.เชียงราย
00174|GCS เชียงใหม่|ปจ.เชียงใหม่
00187|เซ็นทรัล เฟสติวัล เชียงใหม่|ปจ.เชียงใหม่
00196|ถนนพ่อขุนเม็งรายมหาราช|ปจ.เชียงราย
00236|แม่กา|ปจ.พะเยา
00257|ตลาดเมืองพาน|ปณ.พาน
00258|ปตท สันกำแพง|ปจ.เชียงใหม่
00263|ถนนสุเทพ|ปจ.เชียงใหม่
00292|สยามทีวีเชียงใหม่|ปจ.เชียงใหม่
00337|เมญ่า ไลฟ์สไตล์ ช็อปปิ้ง เซ็นเตอร์|ปจ.เชียงใหม่
00338|ท่าสุด|ปณ.บ้านดู่
00339|ป่ายาง|ปณ.แม่สาย
00395|น้ำทองน่าน|ปจ.น่าน
00406|เวียงบูรพา พีทีที สเตชั่น|ปจ.เชียงราย
00441|ศาลากลางจังหวัดเชียงราย|ปจ.เชียงราย
00442|เซ็นทรัลลำปาง|ปจ.ลำปาง
00443|ศรีภูมิ|ปจ.เชียงใหม่
00445|แม็คโครหางดง|ปจ.เชียงใหม่
00446|ภูซาง|ปณ.เชียงคำ`;
/** Offices of each province office, in list order: Map(ปจ. → [{ code, name }]) */
export const PROVINCE_OFFICES = new Map(Object.entries(LIST).map(([p, s]) => [p, s.split('|').map(x => ({ code: x.slice(0, 5), name: x.slice(6) }))]));
/** Counters: Map(code → { code, name, parent: 'ปณ.แม่สาย', parentCode, province }) */
export const COUNTERS = new Map(COUNTER_LIST.trim().split('\n').map(line => {
  const [code, name, parent] = line.split('|');
  for (const [province, list] of PROVINCE_OFFICES) {
    const own = parent === province ? list[0] : list.find(o => 'ปณ.' + o.name === parent); // the first office is the province office itself
    if (own) return [code, { code, name: name && 'คปณ.' + name, parent, parentCode: own.code, province }];
  }
  throw new Error('No supervising office for ' + code);
}));
export const OFFICE_NAMES = new Map([...[...PROVINCE_OFFICES.values()].flat(), ...COUNTERS.values()].map(o => [o.code, o.name]));
/** The province office with its own set of menus. An admin can add offices to it, but only codes that belong to no other province office. */
export const AREA = 'ปจ.เชียงใหม่';
const added = new Map(), edits = new Map();
export const addedOffices = () => [...added.values()];
/**
 * What the admin saved. list: added offices [{ code, name }]; a code that is on the official lists by now keeps its official place.
 * changed: [{ code, name, hidden }] for offices that belong to the area anyway: another name ('' = as before) or left out of its menus.
 */
export function setAreaOffices(list, changed = []) {
  added.clear(); edits.clear();
  for (const o of list || []) if (!OFFICE_NAMES.has(o.code)) added.set(o.code, { code: o.code, name: o.name || '', province: AREA });
  for (const o of changed || []) edits.set(o.code, { name: o.name || '', hidden: !!o.hidden });
}
export const isAdded = code => added.has(code);
/** Left out of the menus of the area by the admin. The menus of the whole region still count it. */
export const isHidden = code => !!edits.get(code)?.hidden;
/** The name the admin gave, '' when there is none. It goes before the names in the lists and in the report data. */
export const givenName = code => edits.get(code)?.name || added.get(code)?.name || '';
export const officeName = code => givenName(code) || OFFICE_NAMES.get(code) || '';
/** The office that supervises a counter, '' for an ordinary office. */
export const parentOf = code => COUNTERS.get(code)?.parent || '';
/** A counter code without its leading zeros (Excel stored it as a number) is completed; any other code stays as written. */
export function officeCode(code) {
  const c = String(code ?? '').trim();
  return /^\d{1,4}$/.test(c) && COUNTERS.has(c.padStart(5, '0')) ? c.padStart(5, '0') : c;
}
