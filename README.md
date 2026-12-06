# Shutterbox logo (แบบ AF · กรอบครอปภาพ)

## 1) โลโก้ในหน้าเว็บ
ใส่ใน `<head>`:
```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Kanit:wght@600&display=swap" rel="stylesheet">
```
วางโลโก้ตรงไหนก็ได้ (เช่น header) แล้วโหลดสคริปต์ท้าย `<body>`:
```html
<a class="sbx-logo" href="/" data-size="32"></a>
<script src="shutterbox-logo.js"></script>
```
- `data-size` ขนาดตัวอักษรเป็น px (แนะนำ 24–40 สำหรับ header)
- `data-anim="hover"` ให้เล่นแอนิเมชันตอน hover แทนคลิก (ใช้ถ้าโลโก้เป็นลิงก์ไปหน้าแรก เพราะคลิกแล้วหน้าเปลี่ยนทันที)
- `data-intro` ให้กรอบเปิดออกตอนโหลดหน้า
- ปรับสี: `--sbx-accent` (ส้ม, ค่าเริ่มต้น #ff4d2e) และ `--sbx-page-bg` (สีพื้นหลังเว็บ ใช้ทำเงาจางนอกกรอบตอนครอป)
- รองรับ dark mode ตามระบบอัตโนมัติ และปิดแอนิเมชันถ้าผู้ใช้ตั้ง reduced motion

## 2) ไอคอนแอป / favicon (โฟลเดอร์ icons/)
```html
<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/icons/favicon.ico" sizes="48x48">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
```
manifest.webmanifest:
```json
{ "name": "Shutterbox", "short_name": "Shutterbox", "background_color": "#16161a", "theme_color": "#16161a",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" } ] }
```

## 3) หมายเหตุสำคัญ: ฟอนต์ของไอคอน
ไอคอนในโฟลเดอร์ icons/ ตอนนี้สร้างด้วยฟอนต์ Loma Bold ชั่วคราว (เครื่องที่สร้างไม่มี Kanit)
ตัว "ช" จึงหน้าตาไม่เหมือนโลโก้ในเว็บที่ใช้ Kanit ให้สร้างใหม่ด้วย Kanit:
```
pip install pillow fonttools
python make_icons.py path/to/Kanit-SemiBold.ttf
```
(ดาวน์โหลด Kanit จาก Google Fonts)
