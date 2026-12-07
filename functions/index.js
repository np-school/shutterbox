const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const { Readable } = require('stream');
admin.initializeApp();
const db = admin.firestore();
const REGION = 'asia-southeast1';
// แปลง error ของ Drive เป็นข้อความที่อ่านออก แทนที่จะขึ้นแค่ "internal"
const wrap = fn => async (req) => {
  try { return await fn(req); }
  catch (e) { if (e instanceof HttpsError) throw e; console.error(e); throw new HttpsError('failed-precondition', 'Drive: ' + (e.errors?.[0]?.message || e.message)); }
};
// v33: โหลด googleapis (ไลบรารีใหญ่) ตอนใช้ Drive จริงเท่านั้น ฟังก์ชันที่ไม่แตะ Drive เช่น listPhotographers จะสตาร์ทเย็นเร็วขึ้นมาก
let _google; const drive = () => { _google ||= require('googleapis').google; return _google.drive({
  version: 'v3',
  auth: new _google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] }),
}); };
const admins = () => (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim());
const okDomain = e => !process.env.ALLOWED_DOMAIN || (e || '').endsWith('@' + process.env.ALLOWED_DOMAIN);

const bkk = t => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });   // วันที่ของภาพ (เวลาไทย) จากเวลาที่ภาพถูกอัปโหลดขึ้น Drive
// วันของภาพ: ฟิลด์ day ที่ระบุเอง ('YYYY-MM-DD' = วันนั้น, 'all' = รวมทั้งหมดไม่แยกวัน) ถ้าไม่มีให้นับจากเวลาที่ภาพขึ้น Drive
const dayOf = (day, createdTime) => day === 'all' ? '' : day || (createdTime ? bkk(createdTime) : '');
const isAdmin = async e => !!e && (admins().includes(e) || (await db.doc(`staff/${e}`).get()).exists);   // แอดมินหลักจาก .env + เจ้าหน้าที่ที่เพิ่มในหน้าตั้งค่า (staff/{อีเมล})
// โครงสร้างใน Drive: ROOT / ปี / "วันเดือนปี ชื่อกิจกรรม" / ภาพ
const TH = {'ม.ค.':1,'มกราคม':1,'ก.พ.':2,'กุมภาพันธ์':2,'มี.ค.':3,'มีนาคม':3,'เม.ย.':4,'เมษายน':4,'พ.ค.':5,'พฤษภาคม':5,'มิ.ย.':6,'มิถุนายน':6,'ก.ค.':7,'กรกฎาคม':7,'ส.ค.':8,'สิงหาคม':8,'ก.ย.':9,'กันยายน':9,'ต.ค.':10,'ตุลาคม':10,'พ.ย.':11,'พฤศจิกายน':11,'ธ.ค.':12,'ธันวาคม':12};
const THKEYS = Object.keys(TH).sort((a, b) => b.length - a.length).map(k => k.replace(/\./g, '\\.')).join('|');
// รองรับ "12/12/2569 กีฬาสี", "12-12-2025 กีฬาสี", "12 ธ.ค. 2569 กีฬาสี", "12 ธันวาคม 2569 กีฬาสี"
// และหลายวัน: "2-4 ธ.ค. 2569 กีฬาสี", "30 พ.ย.-2 ธ.ค. 2569 ค่าย", "30 ธ.ค. 2569-2 ม.ค. 2570 ค่าย"
function parseName(raw) {
  const name = raw.trim(), p = n => String(n).padStart(2, '0'), be = y => (y > 2400 ? y - 543 : y);
  const okd = (d, mo) => mo >= 1 && mo <= 12 && d >= 1 && d <= 31, iso = (y, mo, d) => `${y}-${p(mo)}-${p(d)}`;
  let m = name.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})\s*[-–:]?\s*(.*)$/);
  if (m) {
    const d = +m[1], mo = +m[2], y = be(+m[3]);
    return okd(d, mo) ? { title: m[4] || name, date: iso(y, mo, d), dateEnd: null } : { title: name, date: null, dateEnd: null };
  }
  m = name.match(new RegExp(`^(\\d{1,2})(?:\\s*(${THKEYS})(?:\\s*(\\d{4}))?)?\\s*[-–]\\s*(\\d{1,2})\\s*(${THKEYS})\\s*(\\d{4})\\s*[-–:]?\\s*(.*)$`));
  if (m) {   // ช่วงหลายวัน
    const d2 = +m[4], mo2 = TH[m[5]], y2 = be(+m[6]), d1 = +m[1], mo1 = m[2] ? TH[m[2]] : mo2;
    let y1 = m[3] ? be(+m[3]) : y2;
    if (okd(d1, mo1) && okd(d2, mo2)) {
      if (!m[3] && iso(y1, mo1, d1) > iso(y2, mo2, d2)) y1 -= 1;   // เช่น 30 ธ.ค.-2 ม.ค. 2570
      const a = iso(y1, mo1, d1), b = iso(y2, mo2, d2);
      return { title: m[7] || name, date: a, dateEnd: b > a ? b : null };
    }
    return { title: name, date: null, dateEnd: null };
  }
  m = name.match(new RegExp(`^(\\d{1,2})\\s*(${THKEYS})\\s*(\\d{4})\\s*[-–:]?\\s*(.*)$`));
  if (m) {
    const d = +m[1], mo = TH[m[2]], y = be(+m[3]);
    return okd(d, mo) ? { title: m[4] || name, date: iso(y, mo, d), dateEnd: null } : { title: name, date: null, dateEnd: null };
  }
  return { title: name, date: null, dateEnd: null };
}

exports.syncDrive = onCall({ region: REGION, timeoutSeconds: 540, memory: '512MiB' }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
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
        const myDay = new Map((await db.collection('photos').where('activityId', '==', f.id).select('day').get()).docs.map(x => [x.id, x.data().day]));   // วันที่ระบุเองตอนอัปโหลด (ซิงก์ไม่ทับ)
        for (let j = 0; j < files.length; j += 400) {
          const batch = db.batch();
          files.slice(j, j + 400).forEach(p => batch.set(db.doc(`photos/${p.id}`),
            { activityId: f.id, name: p.name, createdTime: p.createdTime }, { merge: true }));
          await batch.commit();
        }
        const { title, date, dateEnd } = parseName(f.name);
        await db.doc(`activities/${f.id}`).set({ name: title, folderName: f.name, ...(date ? { date, dateEnd: dateEnd || null } : {}), year: y.name,
          count: files.length, coverId: files[0]?.id || null }, { merge: true });
        // กิจกรรมหลายวัน: นับภาพและเลือกภาพปกแยกตามวัน (dayStats) เพื่อแสดงแยกรายวันในหน้าเว็บ
        if (date && dateEnd) {
          const ds = {};
          [...files].sort((a, b) => (a.createdTime || '').localeCompare(b.createdTime || '')).forEach(p => {
            const k = dayOf(myDay.get(p.id), p.createdTime);
            if (k && k >= date && k <= dateEnd) (ds[k] ||= { count: 0, coverId: p.id }).count++;
          });
          await db.doc(`activities/${f.id}`).update({ dayStats: ds });
        } else await db.doc(`activities/${f.id}`).update({ dayStats: admin.firestore.FieldValue.delete() });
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
    const ph = await db.doc(`photos/${id}`).get();
    if (!ph.exists || (ph.data().hidden && !(await isAdmin(user.email)))) return res.status(404).send('not found');   // ภาพที่ซ่อนไว้ เห็นได้เฉพาะเจ้าหน้าที่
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
// วันที่ในชื่อโฟลเดอร์: "6 ธ.ค. 2569" · "2-4 ธ.ค. 2569" · "30 พ.ย.-2 ธ.ค. 2569" · "30 ธ.ค. 2569-2 ม.ค. 2570"
function folderDate(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  if (!b) return `${d1} ${THAB[m1]} ${y1 + 543}`;
  const [y2, m2, d2] = b.split('-').map(Number);
  return y1 !== y2 ? `${d1} ${THAB[m1]} ${y1 + 543}-${d2} ${THAB[m2]} ${y2 + 543}` : m1 !== m2 ? `${d1} ${THAB[m1]}-${d2} ${THAB[m2]} ${y2 + 543}` : `${d1}-${d2} ${THAB[m1]} ${y1 + 543}`;
}

exports.createActivity = onCall({ region: REGION }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
  const { year, title, date, dateEnd } = req.data || {};
  const y = String(year || '').trim(), t = String(title || '').trim();
  if (!/^\d{4}$/.test(y) || !t) throw new HttpsError('invalid-argument', 'ต้องระบุปี (4 หลัก) และชื่อกิจกรรม');
  let iso = null, isoEnd = null, folderName = t;
  if (date) {
    const m = String(date).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) throw new HttpsError('invalid-argument', 'รูปแบบวันที่ไม่ถูกต้อง');
    iso = date;
    if (dateEnd) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateEnd))) throw new HttpsError('invalid-argument', 'รูปแบบวันที่สิ้นสุดไม่ถูกต้อง');
      if (String(dateEnd) > iso) isoEnd = String(dateEnd);
    }
    folderName = folderDate(iso, isoEnd) + ' ' + t;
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
  await db.doc(`activities/${f.id}`).set({ name: t, folderName, date: iso, dateEnd: isoEnd, year: y, count: 0, coverId: null });
  return { id: f.id, name: t, year: y };
}));

// แอดมิน/เจ้าหน้าที่: แก้ไขวันที่ของกิจกรรม (วันเดียวหรือช่วงวัน) พร้อมเปลี่ยนชื่อโฟลเดอร์ใน Drive ให้ตรงกัน
exports.updateActivity = onCall({ region: REGION }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
  const { id, date, dateEnd } = req.data || {};
  const okIso = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '')); if (!m) return false; const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return +m[1] >= 1900 && +m[1] <= 2200 && t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[3]; };
  if (!id || !okIso(date)) throw new HttpsError('invalid-argument', 'วันที่ไม่ถูกต้อง (ใช้ปี ค.ศ.)');
  if (dateEnd && !okIso(dateEnd)) throw new HttpsError('invalid-argument', 'วันที่สิ้นสุดไม่ถูกต้อง');
  const ref = db.doc(`activities/${String(id)}`), snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'ไม่พบกิจกรรม');
  const isoEnd = dateEnd && String(dateEnd) > date ? String(dateEnd) : null, folderName = folderDate(date, isoEnd) + ' ' + (snap.data().name || '');
  let renamed = true;
  try { await drive().files.update({ fileId: String(id), requestBody: { name: folderName }, fields: 'id', supportsAllDrives: true }); }
  catch (e) { renamed = false; console.error('rename folder failed', e.message); }   // ต้องมีสิทธิ์ Content manager ถึงจะเปลี่ยนชื่อโฟลเดอร์ได้
  await ref.update({ date, dateEnd: isoEnd, ...(renamed ? { folderName } : {}) });
  return { date, dateEnd: isoEnd, folderName, renamed };
}));

// ---------- ช่างภาพของกิจกรรม (activities/{id}.photographers = [{email,name,photo}]) ----------
// ช่างภาพทุกคนเป็นแอดมิน/เจ้าหน้าที่อยู่แล้ว: รายชื่อให้เลือก = ADMIN_EMAILS + เอกสาร staff
const whoIs = async emails => {
  const found = new Map();
  for (let i = 0; i < emails.length; i += 30) {
    (await db.collection('users').where('email', 'in', emails.slice(i, i + 30)).get()).docs.forEach(d => found.set(d.data().email, d.data()));
  }
  return emails.map(e => ({ email: e, name: found.get(e)?.name || e.split('@')[0], photo: found.get(e)?.photo || '' }));
};
const staffPool = async () => [...new Set([...admins().filter(Boolean), ...(await db.collection('staff').select().get()).docs.map(d => d.id)])];
exports.listPhotographers = onCall({ region: REGION }, wrap(async (req) => {
  const [ok, list] = await Promise.all([isAdmin(req.auth?.token?.email), staffPool().then(whoIs)]);   // v33: ตรวจสิทธิ์กับโหลดรายชื่อพร้อมกัน
  if (!ok) throw new HttpsError('permission-denied', 'admin only');
  return { list: list.sort((a, b) => a.name.localeCompare(b.name, 'th')) };
}));
exports.setPhotographers = onCall({ region: REGION }, wrap(async (req) => {
  const { id, emails } = req.data || {};
  if (!id || !Array.isArray(emails)) throw new HttpsError('invalid-argument', 'ข้อมูลไม่ถูกต้อง');
  const asked = [...new Set(emails.map(e => String(e).trim().toLowerCase()))].slice(0, 60);
  const ref = db.doc(`activities/${String(id)}`);
  // v33: ทุกอย่างที่ต้องอ่านวิ่งพร้อมกัน (เดิมต่อคิวกัน 4 รอบ) แล้วค่อยตรวจผล
  const [ok, snap, poolList, who] = await Promise.all([isAdmin(req.auth?.token?.email), ref.get(), staffPool(), whoIs(asked)]);
  if (!ok) throw new HttpsError('permission-denied', 'admin only');
  if (!snap.exists) throw new HttpsError('not-found', 'ไม่พบกิจกรรม');
  const cur = snap.data().photographers || [], pool = new Set(poolList);
  const want = asked.filter(e => pool.has(e) || cur.some(x => x.email === e)).slice(0, 30);
  const keep = new Map(cur.map(x => [x.email, x])), byE = new Map(who.map(x => [x.email, x]));
  const photographers = want.map(e => keep.get(e) || byE.get(e));
  await ref.update({ photographers });
  return { photographers };
}));

// แอดมิน/ช่างภาพ: ลบอัลบั้ม = ย้ายโฟลเดอร์ใน Drive ไปถังขยะ + ลบกิจกรรมและภาพของมันออกจาก Firestore
// ย้ายโฟลเดอร์ก่อน ถ้าไม่สำเร็จ (เช่นไม่มีสิทธิ์ Content manager) จะไม่ลบอะไรเลย เพื่อกันการซิงก์ดึงอัลบั้มกลับมา
exports.deleteActivity = onCall({ region: REGION, timeoutSeconds: 300 }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
  const id = String(req.data?.id || '');
  if (!id) throw new HttpsError('invalid-argument', 'ข้อมูลไม่ถูกต้อง');
  const ref = db.doc(`activities/${id}`);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'ไม่พบอัลบั้ม (อาจถูกลบไปแล้ว)');
  try { await drive().files.update({ fileId: id, requestBody: { trashed: true }, fields: 'id', supportsAllDrives: true }); }
  catch (e) {
    if (e.code !== 404 && e.status !== 404)   // 404 = โฟลเดอร์ไม่อยู่ใน Drive แล้ว ลบฝั่งเว็บต่อได้
      throw new HttpsError('failed-precondition', 'ย้ายโฟลเดอร์ใน Drive ไปถังขยะไม่ได้ (service account ต้องเป็น Content manager): ' + (e.errors?.[0]?.message || e.message));
  }
  const ps = (await db.collection('photos').where('activityId', '==', id).select().get()).docs;
  for (let i = 0; i < ps.length; i += 400) { const batch = db.batch(); ps.slice(i, i + 400).forEach(x => batch.delete(x.ref)); await batch.commit(); }
  const fx = (await db.collection('faceidx').where('act', '==', id).select().get()).docs;   // ดัชนีใบหน้าของอัลบั้มนี้
  for (let i = 0; i < fx.length; i += 400) { const batch = db.batch(); fx.slice(i, i + 400).forEach(x => batch.delete(x.ref)); await batch.commit(); }
  await ref.delete();
  return { id, photos: ps.length };
}));

// รับไฟล์ภาพ/วิดีโอทีละไฟล์ (สูงสุด ~32 MB ต่อไฟล์ ตามข้อจำกัดของ Cloud Functions)
exports.upload = onRequest({ region: REGION, cors: true, memory: '1GiB', timeoutSeconds: 300, maxInstances: 5 }, async (req, res) => {
  try {
    if (req.method !== 'POST') return res.status(405).send('POST only');
    const user = await admin.auth().verifyIdToken((req.headers.authorization || '').replace('Bearer ', ''));
    if (!(await isAdmin(user.email))) return res.status(403).send('admin only');
    const activityId = String(req.query.activityId || '');
    const act = await db.doc(`activities/${activityId}`).get();
    if (!act.exists) return res.status(404).send('activity not found');
    const name = decodeURIComponent(req.get('x-file-name') || 'photo.jpg');
    const type = req.get('x-file-type') || 'image/jpeg';
    const isVideo = type.startsWith('video/');
    const isImage = type.startsWith('image/');
    if (!isImage && !isVideo) return res.status(400).send('images and videos only');
    if (!req.rawBody || !req.rawBody.length) return res.status(400).send('empty file');
    const r = await drive().files.create({
      requestBody: { name, parents: [activityId] },
      media: { mimeType: type, body: Readable.from(req.rawBody) },
      fields: 'id,name,createdTime', supportsAllDrives: true });
    const p = r.data, ad = act.data();
    // กิจกรรมหลายวัน: เลือกวันของภาพได้ (day=YYYY-MM-DD ต้องอยู่ในช่วงวันที่จัดกิจกรรม) หรือ day=all เพื่อรวมทั้งหมดไม่แยกวัน
    const dq = String(req.query.day || ''), multi = !!(ad.date && ad.dateEnd);
    const dayField = multi && (dq === 'all' || (/^\d{4}-\d{2}-\d{2}$/.test(dq) && dq >= ad.date && dq <= ad.dateEnd)) ? dq : null;
    // บันทึก type: 'video' เฉพาะวิดีโอ (ภาพปกติไม่บันทึก field นี้ เพื่อ backward compatibility)
    await db.doc(`photos/${p.id}`).set({ activityId, name: p.name, createdTime: p.createdTime, ...(isVideo ? { type: 'video' } : {}), ...(dayField ? { day: dayField } : {}) });
    const inc = admin.firestore.FieldValue.increment(1), dk = dayOf(dayField, p.createdTime);
    const inRange = multi && dk && dk >= ad.date && dk <= ad.dateEnd;   // กิจกรรมหลายวัน: นับภาพแยกตามวัน
    // วิดีโอไม่ใช้เป็นปกอัลบั้ม (coverId เก็บเฉพาะภาพ)
    await act.ref.update({ count: inc, ...(!isVideo && !ad.coverId ? { coverId: p.id } : {}),
      ...(inRange ? { [`dayStats.${dk}.count`]: inc, ...(!isVideo && !ad.dayStats?.[dk]?.coverId ? { [`dayStats.${dk}.coverId`]: p.id } : {}) } : {}) });
    // คนที่อัปโหลดภาพ ถูกเพิ่มเป็นช่างภาพของกิจกรรมอัตโนมัติ (ถ้ายังไม่มีในรายชื่อ)
    if (!(ad.photographers || []).some(x => x.email === user.email)) {
      const me = { email: user.email, name: user.name || user.email.split('@')[0], photo: user.picture || '' };
      await db.runTransaction(async t => {
        const cur = (await t.get(act.ref)).data().photographers || [];
        if (!cur.some(x => x.email === me.email)) t.update(act.ref, { photographers: [...cur, me] });
      });
    }
    res.json({ id: p.id, name: p.name });
  } catch (e) { console.error(e); res.status(500).send(String(e.message || e).slice(0, 200)); }
});
