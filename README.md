# ShutterBox — ติดตั้ง
1. Firebase Console: เปิด Auth (Google), Firestore, Hosting และอัปเกรดเป็นแผน Blaze (จำเป็นสำหรับ Functions)
2. เปิด Google Drive API ใน Google Cloud Console ของโปรเจกต์เดียวกัน
3. แชร์โฟลเดอร์หลักใน Drive ให้อีเมล service account ของ Functions (ค่าเริ่มต้น: PROJECT_ID@appspot.gserviceaccount.com หรือ Compute default) สิทธิ์ผู้ดู
   ถ้า Workspace บล็อกการแชร์นอกโดเมน ให้แอดมินอนุญาต หรือใช้ Shared drive แล้วเพิ่ม service account เป็นสมาชิก
4. แก้ค่า: functions/.env, firestore.rules (โดเมน+อีเมลแอดมิน), public/app.js (firebaseConfig, DOMAIN)
5. cd functions && npm install && cd ..   แล้ว   firebase deploy
6. เปิดเว็บ /#admin ด้วยบัญชีแอดมิน กด 1) ซิงก์ แล้ว 2) สร้างดัชนีใบหน้า (เปิดหน้าทิ้งไว้จนเสร็จ รันซ้ำเมื่อมีภาพใหม่)


## โครงสร้างโฟลเดอร์ใน Drive
ROOT / ปี / `วันเดือนปี ชื่อกิจกรรม` / ภาพ  เช่น `2569/12 ธ.ค. 2569 กีฬาสี` หรือ `2569/12-12-2569 กีฬาสี` (รองรับ พ.ศ./ค.ศ. และเดือนไทยแบบย่อ/เต็ม)

## อัปโหลดจากเว็บ (แอดมิน)
ต้องให้ service account ของ Functions เป็น **Contributor หรือ Content manager** ของ Shared drive (ไม่ใช่แค่ Viewer) แล้ว deploy functions ใหม่ จากนั้นใช้ /#admin สร้างกิจกรรมและอัปโหลดภาพได้

## อัปเดตหน้าตาใหม่ (v4)
- วางทับโฟลเดอร์ `public/` แล้วรัน `firebase deploy --only hosting` (Functions และ rules ไม่ต้องแก้)
- แอดมินกดปุ่ม **จัดการ** ที่แถบบน (แทนการพิมพ์ /#admin) เมนูนี้แสดงตามรายชื่อ `ADMINS` ใน `public/app.js` ซึ่งต้องตรงกับ `firestore.rules` และ `functions/.env`
- ไฟล์ `functions/.env` ไม่ได้อยู่ในแพ็กเกจนี้ ให้ใช้ของเดิมต่อ
