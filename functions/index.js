const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const { Readable } = require('stream');
const { google } = require('googleapis');
admin.initializeApp();
const db = admin.firestore();
const REGION = 'asia-southeast1';
// แปลง error ของ Drive เป็นข้อความที่อ่านออก แทนที่จะขึ้นแค่ "internal"
const wrap = fn => async (req) => {
  try { return await fn(req); }
  catch (e) { if (e instanceof HttpsError) throw e; console.error(e); throw new HttpsError('failed-precondition', 'Drive: ' + (e.errors?.[0]?.message || e.message)); }
};
const drive = () => google.drive({
  version: 'v3',
  auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] }),
});
const admins = () => (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim());
const okDomain = e => !process.env.ALLOWED_DOMAIN || (e || '').endsWith('@' + process.env.ALLOWED_DOMAIN);

// โครงสร้างใน Drive: ROOT / ปี / "วันเดือนปี ชื่อกิจกรรม" / ภาพ
const TH = {'ม.ค.':1,'มกราคม':1,'ก.พ.':2,'กุมภาพันธ์':2,'มี.ค.':3,'มีนาคม':3,'เม.ย.':4,'เมษายน':4,'พ.ค.':5,'พฤษภาคม':5,'มิ.ย.':6,'มิถุนายน':6,'ก.ค.':7,'กรกฎาคม':7,'ส.ค.':8,'สิงหาคม':8,'ก.ย.':9,'กันยายน':9,'ต.ค.':10,'ตุลาคม':10,'พ.ย.':11,'พฤศจิกายน':11,'ธ.ค.':12,'ธันวาคม':12};
const THKEYS = Object.keys(TH).sort((a, b) => b.length - a.length).map(k => k.replace(/\./g, '\\.')).join('|');
// รองรับ "12/12/2569 กีฬาสี", "12-12-2025 กีฬาสี", "12 ธ.ค. 2569 กีฬาสี", "12 ธันวาคม 2569 กีฬาสี"
function parseName(raw) {
  const name = raw.trim();
  let m = name.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})\s*[-–:]?\s*(.*)$/), d, mo, y, rest;
  if (m) { [, d, mo, y, rest] = m; }
  else if ((m = name.match(new RegExp(`^(\\d{1,2})\\s*(${THKEYS})\\s*(\\d{4})\\s*[-–:]?\\s*(.*)$`)))) { d = m[1]; mo = TH[m[2]]; y = m[3]; rest = m[4]; }
  else return { title: name, date: null };
  d = +d; mo = +mo; y = +y; if (y > 2400) y -= 543;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return { title: name, date: null };
  const p = n => String(n).padStart(2, '0');
  return { title: rest || name, date: `${y}-${p(mo)}-${p(d)}` };
}

exports.syncDrive = onCall({ region: REGION, timeoutSeconds: 540, memory: '512MiB' }, wrap(async (req) => {
  if (!admins().includes(req.auth?.token?.email)) throw new HttpsError('permission-denied', 'admin only');
  const d = drive();
  const list = async (q, fields) => {
    let out = [], pageToken;
    do {
      const r = await d.files.list({ q, fields: `nextPageToken, files(${fields})`, pageSize: 1000, pageToken,
        supportsAllDrives: true, includeItemsFromAllDrives: true, corpora: 'allDrives' });
      out = out.concat(r.data.files); pageToken = r.data.nextPageToken;
    } while (pageToken);
    return out;
  };
  const FOLDER = "mimeType='application/vnd.google-apps.folder' and trashed=false";
  const years = await list(`'${process.env.ROOT_FOLDER_ID}' in parents and ${FOLDER}`, 'id,name');
  const seenA = new Set(), seenP = new Set(); let nAct = 0, total = 0;

  for (const y of years) {
    const acts = await list(`'${y.id}' in parents and ${FOLDER}`, 'id,name');
    for (let i = 0; i < acts.length; i += 5) {
      await Promise.all(acts.slice(i, i + 5).map(async f => {
        const files = await list(`'${f.id}' in parents and mimeType contains 'image/' and trashed=false`, 'id,name,createdTime');
        for (let j = 0; j < files.length; j += 400) {
          const batch = db.batch();
          files.slice(j, j + 400).forEach(p => batch.set(db.doc(`photos/${p.id}`),
            { activityId: f.id, name: p.name, createdTime: p.createdTime }, { merge: true }));
          await batch.commit();
        }
        const { title, date } = parseName(f.name);
        await db.doc(`activities/${f.id}`).set({ name: title, folderName: f.name, date, year: y.name,
          count: files.length, coverId: files[0]?.id || null }, { merge: true });
        seenA.add(f.id); files.forEach(p => seenP.add(p.id)); nAct++; total += files.length;
      }));
    }
  }

  // ลบรายการที่ไม่มีใน Drive แล้ว (ข้ามถ้าไม่พบกิจกรรมเลย กันลบทั้งหมดเมื่อเกิดปัญหาสิทธิ์)
  let removed = 0;
  if (nAct > 0) {
    for (const [col, seen] of [['activities', seenA], ['photos', seenP]]) {
      const dead = (await db.collection(col).select().get()).docs.filter(x => !seen.has(x.id));
      for (let i = 0; i < dead.length; i += 400) {
        const batch = db.batch(); dead.slice(i, i + 400).forEach(x => batch.delete(x.ref)); await batch.commit();
      }
      removed += dead.length;
    }
  }
  return { years: years.length, activities: nAct, photos: total, removed };
}));

// ส่งภาพจาก Drive ให้ผู้ใช้ที่ล็อกอินแล้วเท่านั้น
exports.image = onRequest({ region: REGION, memory: '512MiB' }, async (req, res) => {
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    const user = await admin.auth().verifyIdToken(token);
    if (!user.email_verified || !okDomain(user.email)) return res.status(403).send('forbidden');
    const id = String(req.query.id || '');
    if (!(await db.doc(`photos/${id}`).get()).exists) return res.status(404).send('not found');
    const size = req.query.size;
    res.set('Cache-Control', 'private, max-age=86400');
    const d = drive();
    if (size === 'thumb' || size === 'mid') {
      const m = await d.files.get({ fileId: id, fields: 'thumbnailLink', supportsAllDrives: true });
      const link = (m.data.thumbnailLink || '').replace(/=s\d+$/, size === 'thumb' ? '=s400' : '=s1024');
      const r = await fetch(link);
      res.set('Content-Type', r.headers.get('content-type') || 'image/jpeg');
      return res.send(Buffer.from(await r.arrayBuffer()));
    }
    const r = await d.files.get({ fileId: id, alt: 'media', supportsAllDrives: true }, { responseType: 'stream' });
    res.set('Content-Type', r.headers['content-type'] || 'image/jpeg');
    r.data.pipe(res);
  } catch (e) { console.error(e); res.status(401).send('unauthorized'); }
});

// ---------- แอดมิน: สร้างโฟลเดอร์กิจกรรม + อัปโหลดภาพจากเว็บ ----------
const THAB = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const esc = x => String(x).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const FOLDER_MIME = 'application/vnd.google-apps.folder';

exports.createActivity = onCall({ region: REGION }, wrap(async (req) => {
  if (!admins().includes(req.auth?.token?.email)) throw new HttpsError('permission-denied', 'admin only');
  const { year, title, date } = req.data || {};
  const y = String(year || '').trim(), t = String(title || '').trim();
  if (!/^\d{4}$/.test(y) || !t) throw new HttpsError('invalid-argument', 'ต้องระบุปี (4 หลัก) และชื่อกิจกรรม');
  let iso = null, folderName = t;
  if (date) {
    const m = String(date).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) throw new HttpsError('invalid-argument', 'รูปแบบวันที่ไม่ถูกต้อง');
    iso = date; folderName = `${+m[3]} ${THAB[+m[2]]} ${+m[1] + 543} ${t}`;
  }
  const d = drive(), root = process.env.ROOT_FOLDER_ID;
  const found = await d.files.list({
    q: `'${root}' in parents and name='${esc(y)}' and mimeType='${FOLDER_MIME}' and trashed=false`,
    fields: 'files(id)', supportsAllDrives: true, includeItemsFromAllDrives: true, corpora: 'allDrives' });
  let yearId = found.data.files[0]?.id;
  if (!yearId) yearId = (await d.files.create({ requestBody: { name: y, mimeType: FOLDER_MIME, parents: [root] },
    fields: 'id', supportsAllDrives: true })).data.id;
  const f = (await d.files.create({ requestBody: { name: folderName, mimeType: FOLDER_MIME, parents: [yearId] },
    fields: 'id', supportsAllDrives: true })).data;
  await db.doc(`activities/${f.id}`).set({ name: t, folderName, date: iso, year: y, count: 0, coverId: null });
  return { id: f.id, name: t, year: y };
}));

// รับไฟล์ภาพทีละไฟล์ (สูงสุด ~32 MB ต่อไฟล์ ตามข้อจำกัดของ Cloud Functions)
exports.upload = onRequest({ region: REGION, cors: true, memory: '1GiB', timeoutSeconds: 300, maxInstances: 5 }, async (req, res) => {
  try {
    if (req.method !== 'POST') return res.status(405).send('POST only');
    const user = await admin.auth().verifyIdToken((req.headers.authorization || '').replace('Bearer ', ''));
    if (!admins().includes(user.email)) return res.status(403).send('admin only');
    const activityId = String(req.query.activityId || '');
    const act = await db.doc(`activities/${activityId}`).get();
    if (!act.exists) return res.status(404).send('activity not found');
    const name = decodeURIComponent(req.get('x-file-name') || 'photo.jpg');
    const type = req.get('x-file-type') || 'image/jpeg';
    if (!type.startsWith('image/')) return res.status(400).send('images only');
    if (!req.rawBody || !req.rawBody.length) return res.status(400).send('empty file');
    const r = await drive().files.create({
      requestBody: { name, parents: [activityId] },
      media: { mimeType: type, body: Readable.from(req.rawBody) },
      fields: 'id,name,createdTime', supportsAllDrives: true });
    const p = r.data;
    await db.doc(`photos/${p.id}`).set({ activityId, name: p.name, createdTime: p.createdTime });
    await act.ref.update({ count: admin.firestore.FieldValue.increment(1), ...(act.data().coverId ? {} : { coverId: p.id }) });
    res.json({ id: p.id, name: p.name });
  } catch (e) { console.error(e); res.status(500).send(String(e.message || e).slice(0, 200)); }
});
