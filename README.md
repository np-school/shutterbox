# ShutterBox — ติดตั้ง
1. Firebase Console: เปิด Auth (Google), Firestore, Hosting และอัปเกรดเป็นแผน Blaze (จำเป็นสำหรับ Functions)
2. เปิด Google Drive API ใน Google Cloud Console ของโปรเจกต์เดียวกัน
3. แชร์โฟลเดอร์หลักใน Drive ให้อีเมล service account ของ Functions (ค่าเริ่มต้น: PROJECT_ID@appspot.gserviceaccount.com หรือ Compute default) สิทธิ์ผู้ดู
   ถ้า Workspace บล็อกการแชร์นอกโดเมน ให้แอดมินอนุญาต หรือใช้ Shared drive แล้วเพิ่ม service account เป็นสมาชิก
4. แก้ค่า: functions/.env, firestore.rules (โดเมน+อีเมลแอดมิน), public/app.js (firebaseConfig, DOMAIN)
5. cd functions && npm install && cd ..   แล้ว   firebase deploy
6. เปิดเว็บ /#admin ด้วยบัญชีแอดมิน กด 1) ซิงก์ แล้ว 2) สร้างดัชนีใบหน้า (เปิดหน้าทิ้งไว้จนเสร็จ รันซ้ำเมื่อมีภาพใหม่)
