# Parcel Insight — รุ่นจำกัดสิทธิ์และบันทึก snapshot รายชั่วโมง

เว็บนี้มีแดชบอร์ด COD/Return/Movement, เลือกวันที่และชั่วโมง 00:00–23:00, เลือกชั่วโมงสำหรับเปรียบเทียบ, Top 10 ที่ทำการ, ตารางค้นหา และ CSV export ผู้ชมทั่วไปอ่านข้อมูลได้ แต่การบันทึก/แทนที่ snapshot ต้องมี session ผู้ดูแลที่ตรวจโดย Worker ฝั่งเซิร์ฟเวอร์

## ทำไมต้องย้ายจาก GitHub Pages

GitHub Pages ให้บริการ static files จึงไม่สามารถตรวจรหัสผ่านฝั่งเซิร์ฟเวอร์หรือบันทึกข้อมูลร่วมกันได้ รุ่นนี้ใช้ Cloudflare Workers + D1 โดยไม่ฝังรหัสผ่านใน HTML, source code หรือไฟล์ config

Workers Free มี 100,000 requests/day; D1 Free มี 5 ล้าน rows read/day, 100,000 rows written/day และพื้นที่รวม 5 GB. หากเกินโควตาประจำวัน D1 จะปฏิเสธ query จนกว่าจะรีเซ็ต [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)

## เผยแพร่ฟรีบน Cloudflare Workers

1. ใช้บัญชี Cloudflare แล้วติดตั้ง Node.js
2. เปิด PowerShell ที่โฟลเดอร์นี้และรัน `npx wrangler login`
3. สร้าง D1: `npx wrangler d1 create parcel-insight`
4. นำ `database_id` จากผลลัพธ์ไปแทน `SET_AFTER_CREATING_D1` ใน `wrangler.jsonc`
5. สร้างตาราง: `npx wrangler d1 execute parcel-insight --remote --file=schema.sql`
6. ใน Cloudflare Dashboard → Workers & Pages → Worker → Settings → Variables and Secrets ให้สร้าง **Secrets**:
   - `ADMIN_USERNAME` — ตั้งค่าเป็น `admin`
   - `ADMIN_PASSWORD` — ป้อนรหัสผ่านในช่อง Secret ของ Dashboard
   - `SESSION_SECRET` — สุ่ม string ยาวอย่างน้อย 32 ตัวอักษร
7. เผยแพร่: `npx wrangler deploy`

ห้ามใส่รหัสผ่านหรือ session secret ใน `wrangler.jsonc`, HTML, README หรือ repository. แนะนำเปลี่ยนรหัสผ่านก่อนตั้งค่า เพราะรหัสเดิมถูกพิมพ์ไว้ในแชตแล้ว

หลัง deploy เว็บไซต์จะได้ URL `*.workers.dev`. การตั้งค่านี้ยังต้องทำในบัญชี Cloudflare ของเจ้าของเว็บไซต์; ไฟล์ชุดนี้ไม่รวม credentials

## วิธีใช้งาน

- ผู้ดูแลเข้าสู่ระบบ แล้วเลือกหมวด, วันที่ และชั่วโมง จากนั้นเลือกไฟล์ Excel/CSV (ชีตแรก; แถวแรกเป็นหัวคอลัมน์)
- ตรวจคอลัมน์ที่ทำการและสถานะ แล้วกดบันทึก
- หากมี snapshot หมวด/วันที่/ชั่วโมงเดียวกัน ระบบขอให้ยืนยันก่อนแทนที่
- ทุกคนเลือกวันที่, ชั่วโมงที่ดู และชั่วโมงเปรียบเทียบ; กราฟแสดงข้อมูลทุกชั่วโมงที่มี snapshot
- หนึ่งแถวในไฟล์นับเป็นหนึ่งชิ้นงาน; สถานะว่างหรือไม่ตรงคำปิดงานจะนับเป็นคงค้าง

ข้อจำกัด: ไม่เกิน 25,000 แถวและ 5 MB ต่อ snapshot. วันที่และชั่วโมงที่ผู้ดูแลเลือกเป็นตัวระบุชุดข้อมูล; คอลัมน์วันที่/เวลาใน Excel ใช้ประกอบตารางเท่านั้น

## สถานะเว็บเดิม

เว็บไซต์ GitHub Pages เดิมยังเป็นรุ่น static และไม่มี authentication หรือฐานข้อมูลร่วมกัน จึงต้อง deploy รุ่น Workers นี้ก่อนจึงจะใช้อัปโหลดข้อมูลที่จำกัดผู้แก้ไขได้
