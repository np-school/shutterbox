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
// access token ของ service account (ใช้เริ่ม resumable session ฝั่งเซิร์ฟเวอร์เท่านั้น ไม่ส่งให้เบราว์เซอร์)
const driveToken = () => { _google ||= require('googleapis').google; return new _google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] }).getAccessToken(); };
const admins = () => (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim());
const roots = () => (process.env.ROOT_FOLDER_ID || '').split(',').map(x => x.trim()).filter(Boolean);   // v40
const okDomain = e => !process.env.ALLOWED_DOMAIN || (e || '').endsWith('@' + process.env.ALLOWED_DOMAIN);

const bkk = t => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });   // วันที่ของภาพ (เวลาไทย) จากเวลาที่ภาพถูกอัปโหลดขึ้น Drive
// วันของภาพ: ฟิลด์ day ที่ระบุเอง ('YYYY-MM-DD' = วันนั้น, 'all' = รวมทั้งหมดไม่แยกวัน) ถ้าไม่มีให้นับจากเวลาที่ภาพขึ้น Drive
const dayOf = (day, createdTime) => day === 'all' ? '' : day || (createdTime ? bkk(createdTime) : '');
// v38: นับภาพรายวัน + เลือกปกรายวัน (ps ต้องเรียงตาม createdTime) · covers = { 'YYYY-MM-DD': photoId } ปกรายวันที่แอดมินเลือกเอง (ใช้ถ้าภาพนั้นยังอยู่ในวันนั้นและเป็นภาพ)
const dayStatsFrom = (ps, date, dateEnd, covers) => {
  const ds = {}, at = new Map();
  ps.forEach(p => {
    const k = dayOf(p.day, p.createdTime), img = p.type !== 'video';
    if (k && k >= date && k <= dateEnd) { const e = (ds[k] ||= { count: 0 }); e.count++; at.set(p.id, { k, img }); if (!e.coverId && img) e.coverId = p.id; }
  });
  Object.entries(covers || {}).forEach(([k, pid]) => { const t = at.get(pid); if (ds[k] && t && t.k === k && t.img) ds[k].coverId = pid; });
  return ds;
};
// จำนวนภาพและปกของแต่ละอัลบั้มย่อย (ใช้แสดงการ์ดหน้ารวมโดยไม่ต้องโหลดภาพ) · ps ต้องเรียงตามเวลา · ไม่นับภาพที่ซ่อน
const subStats = (subs, ps) => subs.map(({ id, name }) => { const L = ps.filter(p => p.sub === id && !p.hidden); return { id, name, count: L.length, coverId: L.find(p => p.type !== 'video')?.id || null }; });
// สิทธิ์เพิ่มภาพ: แอดมิน/เจ้าหน้าที่เสมอ · หรืออัลบั้มที่เปิด memberUpload และผู้ใช้เข้าถึงอัลบั้มนั้นได้ (members = คนในโดเมน, private = อยู่ในรายชื่อ)
const canUpload = async (tok, ad) => {
  const e = tok?.email; if (!e) return false;
  if (await isAdmin(e)) return true;
  if (!tok.email_verified || !okDomain(e) || !ad || ad.memberUpload !== true) return false;
  return ad.access === 'private' ? (ad.allowedEmails || []).includes(e.toLowerCase()) : (ad.access || 'members') === 'members';
};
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
  // v39: ช่วงวันแบบตัวเลข "02-04/12/2569 ค่าย" (ข้ามเดือน: "30/11-02/12/2569 ค่าย")
  m = name.match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})\s*[-–:]?\s*(.*)$/);
  if (m) {
    const d1 = +m[1], d2 = +m[2], mo = +m[3], y = be(+m[4]);
    if (okd(d1, mo) && okd(d2, mo)) { const a = iso(y, mo, d1), b = iso(y, mo, d2); return { title: m[5] || name, date: a, dateEnd: b > a ? b : null }; }
    return { title: name, date: null, dateEnd: null };
  }
  m = name.match(/^(\d{1,2})[\/.](\d{1,2})\s*[-–]\s*(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})\s*[-–:]?\s*(.*)$/);
  if (m) {
    const d1 = +m[1], mo1 = +m[2], d2 = +m[3], mo2 = +m[4], y2 = be(+m[5]);
    if (okd(d1, mo1) && okd(d2, mo2)) {
      let y1 = y2; if (iso(y1, mo1, d1) > iso(y2, mo2, d2)) y1 -= 1;   // เช่น 30/12-02/01/2570
      const a = iso(y1, mo1, d1), b = iso(y2, mo2, d2);
      return { title: m[6] || name, date: a, dateEnd: b > a ? b : null };
    }
    return { title: name, date: null, dateEnd: null };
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

// v39: รองรับโฟลเดอร์ ROOT / ปี / [เดือน /] กิจกรรม — โฟลเดอร์ปีเป็น "ปี 2569" ได้ (เอาเลข 4 หลักเป็นปี) และมีชั้นเดือนคั่นได้
// โฟลเดอร์ที่ชื่อขึ้นต้นด้วยวันที่ = กิจกรรม · โฟลเดอร์ที่ชื่อเป็นเดือน (เช่น "12 ธันวาคม") หรือมีกิจกรรมที่มีวันที่อยู่ข้างใน = โฟลเดอร์เดือน ให้ลงไปหากิจกรรมชั้นถัดไป · นอกนั้นเป็นกิจกรรมที่ไม่มีวันที่ (เหมือนเดิม)
const yearLabel = n => (String(n).match(/\d{4}/) || [String(n).trim()])[0];
const MONTH_FOLDER = new RegExp(`^\\s*\\d{0,2}\\s*(${THKEYS})\\s*$`);
async function collectActivities(years, listFolders) {
  const out = [];
  for (const y of years) {
    const year = yearLabel(y.name);
    for (const f of await listFolders(y.id)) {
      if (parseName(f.name).date) { out.push({ ...f, year }); continue; }
      const subs = await listFolders(f.id);
      if (subs.length && (MONTH_FOLDER.test(f.name) || subs.some(x => parseName(x.name).date))) subs.forEach(x => out.push({ ...x, year }));
      else out.push({ ...f, year });
    }
  }
  return out;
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
  const seenA = new Set(), seenP = new Set(), cand = []; let force = !!req.data?.force; let nAct = 0, total = 0, skipped = 0, partial = false; const t0 = Date.now(), BUDGET = 470000;   // v43: หยุดรับอัลบัมใหม่เมื่อใกล้ครบ 540 วินาที (ทำต่อได้โดยกดซิงก์อีกครั้ง)
  const onlyNew = !!req.data?.onlyNew;

  const syncOne = async (f, uploadId) => {
    // เก็บว่าแต่ละไฟล์อยู่ในโฟลเดอร์ย่อยชั้นแรกไหน (= อัลบั้มย่อย) · ชั้นที่ลึกกว่านั้นนับรวมกับโฟลเดอร์ชั้นแรก
    const deep = async (id, depth = 0, sub = null) => {
      const items = await list(`'${id}' in parents and trashed=false and (mimeType='${FOLDER_MIME}' or mimeType contains 'image/' or mimeType contains 'video/')`, 'id,name,createdTime,mimeType');
      let out = items.filter(x => x.mimeType !== FOLDER_MIME).map(x => (sub ? { ...x, sub } : x));
      if (depth < 4) for (const s of items.filter(x => x.mimeType === FOLDER_MIME)) out = out.concat(await deep(s.id, depth + 1, sub || { id: s.id, name: s.name.trim() }));
      return out;
    };
    const files = (await deep(f.id)).concat(uploadId ? await deep(uploadId) : []);
    // โฟลเดอร์ย่อยชื่อเดียวกันในโฟลเดอร์หลักและโฟลเดอร์อัปโหลด นับเป็นอัลบั้มย่อยเดียวกัน
    const byName = new Map();
    files.forEach(p => { if (!p.sub) return; if (!byName.has(p.sub.name)) byName.set(p.sub.name, p.sub.id); p.sub = byName.get(p.sub.name); });
    const subs = [...byName].map(([name, id]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'th', { numeric: true }));
    if (!files.length && MONTH_FOLDER.test(f.name)) return;   // v39: โฟลเดอร์เดือนที่ว่าง (ยังไม่มีกิจกรรม) ไม่สร้างเป็นอัลบั้มเปล่า
    const isVid = p => String(p.mimeType || '').startsWith('video/'), imgs = files.filter(p => !isVid(p));
    const { title, date, dateEnd } = parseName(f.name);
    files.forEach(p => seenP.add(p.id)); seenA.add(f.id); nAct++; total += files.length;
    // v41: ประหยัดโควตา Firestore (แผนฟรี อ่าน 50K / เขียน 20K ต่อวัน) — อัลบั้มที่รายการไฟล์ใน Drive ไม่เปลี่ยน (sig ตรงกัน) ข้ามทั้งหมด
    // เดิมทุกครั้งที่ซิงก์ อ่านภาพทุกใบ 2 รอบ และเขียนทับทุกใบ แม้ไม่มีอะไรเปลี่ยน · ส่ง force: true เพื่อบังคับซิงก์ทุกอัลบั้ม
    const sig = require('crypto').createHash('md5').update(files.map(p => `${p.id}|${p.name}|${p.createdTime}|${p.mimeType}`).sort().join('\n') + `#${f.name}#${f.year}`
      + (subs.length ? '#v2' + JSON.stringify(subs) + files.filter(p => p.sub).map(p => `${p.id}>${p.sub}`).sort().join() : '')).digest('hex');
    const ex = (await db.doc(`activities/${f.id}`).get()).data() || {};
    if (!force && ex.syncSig === sig) {
      if (f.createdTime && ex.folderCreated !== f.createdTime) await db.doc(`activities/${f.id}`).update({ folderCreated: f.createdTime });
      skipped++; return;
    }
    const old = new Map((await db.collection('photos').where('activityId', '==', f.id).select('name', 'createdTime', 'day', 'type', 'sub', 'hidden').get()).docs.map(x => [x.id, x.data()]));
    const myDay = new Map([...old].map(([id, x]) => [id, x.day]));   // วันที่ระบุเองตอนอัปโหลด (ซิงก์ไม่ทับ)
    const mine = new Set(files.map(p => p.id)); old.forEach((_, id) => mine.has(id) || cand.push(id));   // ผู้ต้องสงสัยว่าถูกลบ (เช็กซ้ำกับทุกอัลบั้มตอนท้าย เผื่อย้ายอัลบั้ม)
    const chg = files.filter(p => { const o = old.get(p.id); return !o || o.name !== p.name || o.createdTime !== p.createdTime || (o.type === 'video') !== isVid(p) || o.sub !== p.sub; });   // เขียนเฉพาะใหม่/เปลี่ยน
    for (let j = 0; j < chg.length; j += 400) {
      const batch = db.batch();
      chg.slice(j, j + 400).forEach(p => batch.set(db.doc(`photos/${p.id}`),
        { activityId: f.id, name: p.name, createdTime: p.createdTime, ...(isVid(p) ? { type: 'video' } : {}), sub: p.sub || admin.firestore.FieldValue.delete() }, { merge: true }));   // ภาพไม่บันทึก type (เหมือน exports.upload)
      await batch.commit();
    }
    const keepCover = !!ex.coverCustom && imgs.some(p => p.id === ex.coverId);   // v38: ปกที่แอดมินเลือกเองไม่ถูกซิงก์ทับ
    await db.doc(`activities/${f.id}`).set({ name: title, folderName: f.name, ...(date ? { date, dateEnd: dateEnd || null } : {}), year: f.year, subs: subs.length ? subStats(subs, [...files].sort((a, b) => (a.createdTime || '').localeCompare(b.createdTime || '') || (a.name || '').localeCompare(b.name || '')).map(p => ({ id: p.id, sub: p.sub, hidden: old.get(p.id)?.hidden, type: isVid(p) ? 'video' : undefined }))) : admin.firestore.FieldValue.delete(),
      count: files.length, coverId: keepCover ? ex.coverId : imgs[0]?.id || null, syncSig: sig, ...(f.createdTime ? { folderCreated: f.createdTime } : {}),
      ...(ex.coverCustom && !keepCover ? { coverCustom: admin.firestore.FieldValue.delete() } : {}) }, { merge: true });   // count รวมวิดีโอ · ปกใช้เฉพาะภาพ (ตรงกับ upload/registerVideo)
    // กิจกรรมหลายวัน: นับภาพและเลือกภาพปกแยกตามวัน (dayStats) เพื่อแสดงแยกรายวันในหน้าเว็บ
    if (date && dateEnd) {
      const ds = dayStatsFrom([...files].sort((a, b) => (a.createdTime || '').localeCompare(b.createdTime || '')).map(p => ({ id: p.id, createdTime: p.createdTime, day: myDay.get(p.id), type: isVid(p) ? 'video' : undefined })), date, dateEnd, ex.dayCovers);
      await db.doc(`activities/${f.id}`).update({ dayStats: ds });
    } else await db.doc(`activities/${f.id}`).update({ dayStats: admin.firestore.FieldValue.delete() });
  };

  // ซิงก์เฉพาะอัลบั้มเดียว: อ่าน Drive แค่โฟลเดอร์นั้น และลบเฉพาะรายการภาพของอัลบั้มนั้นที่หายจาก Drive
  const one = String(req.data?.activityId || '');
  if (one) {
    const snap = await db.doc(`activities/${one}`).get();
    if (!snap.exists) throw new HttpsError('not-found', 'ไม่พบอัลบั้ม');
    let f;
    try { f = (await d.files.get({ fileId: one, fields: 'id,name,createdTime,trashed', supportsAllDrives: true })).data; }
    catch (e) { if (e.code !== 404 && e.status !== 404) throw e; }
    if (!f || f.trashed) throw new HttpsError('not-found', 'ไม่พบโฟลเดอร์ของอัลบั้มนี้ใน Drive (อาจถูกลบหรือย้ายไปถังขยะ)');
    force = true;
    await syncOne({ ...f, year: snap.data().year || '' }, snap.data().uploadFolderId);
    const gone = cand.filter(id => !seenP.has(id));
    for (let i = 0; i < gone.length; i += 400) { const batch = db.batch(); gone.slice(i, i + 400).forEach(id => batch.delete(db.doc(`photos/${id}`))); await batch.commit(); }
    return { activities: nAct, photos: total, removed: gone.length };
  }

  // v40: ROOT_FOLDER_ID ใส่ได้หลายโฟลเดอร์คั่นด้วยจุลภาค (เช่น Shared drive เดิม + โฟลเดอร์ใหม่) ถ้าโฟลเดอร์ใดเข้าไม่ได้ ซิงก์จะหยุดด้วย error โดยไม่ลบอะไร
  const allYears = (await Promise.all([...new Set([...roots(), uploadRoot()])].map(r => list(`'${r}' in parents and ${FOLDER}`, 'id,name')))).flat();
  // v42: โหลดเฉพาะปีตั้งแต่ MIN_YEAR (พ.ศ. · ค่าเริ่มต้น 2567 = ปี 67) — โฟลเดอร์ปีที่เก่ากว่าจะไม่ถูกซิงก์ และอัลบั้มเก่าที่เคยซิงก์ไว้จะถูกลบออกจาก Firestore (ไฟล์ใน Drive ไม่ถูกแตะ)
  // ตั้งได้ที่ functions/.env: MIN_YEAR=2567 หรือส่ง minYear มากับการเรียก · อยากได้ปีเก่ากลับมา ลดเลขแล้วซิงก์ใหม่ · โฟลเดอร์ที่ไม่มีเลข 4 หลักในชื่อจะไม่ถูกกรอง
  const MIN_YEAR = Number(req.data?.minYear) || Number(process.env.MIN_YEAR) || 2567;
  const yearOf = n => { const m = String(n).match(/\d{4}/); if (!m) return null; const v = +m[0]; return v < 2400 ? v + 543 : v; };   // ค.ศ. -> พ.ศ.
  const years = allYears.filter(y => { const v = yearOf(y.name); return v === null || v >= MIN_YEAR; });

  {   // v39: acts = กิจกรรมทั้งหมดที่พบ (รวมที่อยู่ใต้โฟลเดอร์เดือน) พร้อมปีของแต่ละกิจกรรม
    let acts = await collectActivities(years, id => list(`'${id}' in parents and ${FOLDER}`, 'id,name,createdTime'));   // v57: createdTime = เวลาสร้างโฟลเดอร์ (ใช้เรียงกิจกรรมล่าสุดไว้บนสุดในหน้าจัดการภาพ)
    const known = (await db.collection('activities').select('uploadFolderId').get()).docs;
    const extra = new Map(known.filter(x => x.data().uploadFolderId).map(x => [x.id, x.data().uploadFolderId]));
    const found = new Set(acts.map(a => a.id)), mirrors = new Set([...extra].filter(([id]) => found.has(id)).map(([, m]) => m));
    acts = acts.filter(a => !mirrors.has(a.id));   // โฟลเดอร์คู่นับรวมกับอัลบั้มเดิม ไม่สร้างอัลบั้มซ้ำ
    if (onlyNew) { const have = new Set(known.map(x => x.id)); acts = acts.filter(a => !have.has(a.id)); }
    for (let i = 0; i < acts.length; i += 5) {
      if (Date.now() - t0 > BUDGET) { partial = true; break; }
      await Promise.all(acts.slice(i, i + 5).map(f => syncOne(f, extra.get(f.id))));
    }
  }

  // ลบรายการที่ไม่มีใน Drive แล้ว (ข้ามถ้าไม่พบกิจกรรมเลย กันลบทั้งหมดเมื่อเกิดปัญหาสิทธิ์)
  let removed = 0;
  if (nAct > 0 && !partial && !onlyNew) {   // ดึงเฉพาะอัลบั้มใหม่ หรือซิงก์ไม่ครบ = ยังไม่รู้ว่าอะไรหายจริง จึงไม่ลบ
    // v41: อ่านเฉพาะรายการที่เกี่ยวข้อง (เดิมสแกนทุกภาพทุกครั้ง) · ภาพที่หายจาก Drive = ผู้ต้องสงสัยจากอัลบั้มที่เปลี่ยน + ภาพในอัลบั้มที่ถูกลบทั้งอัลบั้ม
    const deadA = (await db.collection('activities').select().get()).docs.filter(x => !seenA.has(x.id));
    const deadP = new Set(cand.filter(id => !seenP.has(id)));
    for (const a of deadA) (await db.collection('photos').where('activityId', '==', a.id).select().get()).docs.forEach(x => seenP.has(x.id) || deadP.add(x.id));
    const fxRefs = []; for (const a of deadA) (await db.collection('faceidx').where('act', '==', a.id).select().get()).docs.forEach(x => fxRefs.push(x.ref));   // ดัชนีใบหน้าของอัลบั้มที่ถูกลบ
    const refs = [...[...deadP].map(id => db.doc(`photos/${id}`)), ...fxRefs, ...deadA.map(x => x.ref)];
    for (let i = 0; i < refs.length; i += 400) { const batch = db.batch(); refs.slice(i, i + 400).forEach(r => batch.delete(r)); await batch.commit(); }
    removed = deadP.size + deadA.length;
  }
  return { years: years.length, activities: nAct, photos: total, removed, skipped, partial, minYear: MIN_YEAR, skippedYears: allYears.length - years.length };
}));

// ตรวจสิทธิ์เข้าถึงอัลบั้ม: คืน true ถ้าผู้ใช้ (อาจเป็น null ถ้าไม่ login) มีสิทธิ์ดูอัลบั้มนั้น
// access: "public" = ทุกคน, "members" = ในโดเมน (default), "staff" = staff/admin, "private" = allowedEmails
async function canViewActivity(actData, userEmail) {
  const a = actData.access;
  if (a === 'public' || !a) return a === 'public' || (!!userEmail && okDomain(userEmail));
  if (!userEmail || !okDomain(userEmail)) return false;
  if (a === 'members') return true;
  if (a === 'staff') return isAdmin(userEmail);
  if (a === 'private') {
    if (await isAdmin(userEmail)) return true;
    return (actData.allowedEmails || []).includes(userEmail);
  }
  return false;
}

// v58: แคชในหน่วยความจำของอินสแตนซ์ (ลด Firestore reads ต่อรูป จาก 2 เหลือ ~1) · สิทธิ์อัลบั้มที่เปลี่ยนจะมีผลกับการส่งรูปภายใน TTL (60 วินาที / แอดมิน 5 นาที)
const _mc = new Map();
async function memo(key, ttl, fn) {
  const h = _mc.get(key); if (h && h.e > Date.now()) return h.v;
  const v = await fn(); _mc.set(key, { v, e: Date.now() + ttl }); if (_mc.size > 2000) _mc.delete(_mc.keys().next().value); return v;
}
// ลิงก์ภาพย่อของ Drive: จำไว้ในอินสแตนซ์ 1 ชม. ลดเวลาเรียก Drive ซ้ำ (เวลาที่ฟังก์ชันรอ = ค่า CPU) · ลิงก์หมดอายุก่อนก็ขอใหม่
const _tl = new Map();
async function thumbLink(id, fresh) {
  const h = _tl.get(id); if (!fresh && h && h.e > Date.now()) return h.v;
  const v = drive().files.get({ fileId: id, fields: 'thumbnailLink', supportsAllDrives: true }).then(r => r.data.thumbnailLink || '');
  _tl.set(id, { v, e: Date.now() + 3600000 }); if (_tl.size > 3000) _tl.delete(_tl.keys().next().value);
  v.then(x => x || _tl.delete(id), () => _tl.delete(id));   // ไม่จำผลที่ว่างหรือผิดพลาด
  return v;
}
const PX = { thumb: 300, mid: 800, large: 2048 };
// ดึงภาพย่อจาก Drive · webp ใช้ไม่ได้ = กลับไปใช้ชนิดเดิม · ลิงก์ที่จำไว้เสีย = ขอใหม่ 1 ครั้ง
async function fetchThumb(id, link, px, webp) {
  const get = async (l, w) => { const r = await fetch(l.replace(/=s\d+$/, `=s${px}${w ? '-rw' : ''}`)); return r.ok && String(r.headers.get('content-type') || '').startsWith('image/') ? r : null; };
  let r = await get(link, webp);
  if (!r) { const nl = await thumbLink(id, true); if (nl) r = (webp && await get(nl, true)) || await get(nl, false); }
  return r;
}
// ส่งภาพจาก Drive — รองรับ public (ไม่ต้อง login) และ members/staff/private (ต้อง login)
// v66: จำกัดเพดานกันบิลพุ่งจากบอท/ลูปผิดพลาด · cpu:1 + concurrency:20 ให้ 1 instance รับหลายคำขอพร้อมกัน (หน้าอัลบั้มยิงภาพรัวๆ) → maxInstances:10 รับได้ ~200 คำขอพร้อมกัน
exports.image = onRequest({ region: REGION, memory: '512MiB', cpu: 1, concurrency: 20, maxInstances: 10 }, async (req, res) => {
  try {
    // พยายาม verify token ถ้ามี (อัลบัม public ไม่บังคับ)
    let userEmail = null;
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (token) {
      try { const u = await admin.auth().verifyIdToken(token); userEmail = u.email_verified ? u.email : null; }
      catch { /* token ไม่ถูกต้อง ถือว่าไม่ login */ }
    }

    const id = String(req.query.id || '');
    const ph = await memo('ph:' + id, 60000, () => db.doc(`photos/${id}`).get());   // v67: จำเอกสารภาพ 60 วินาที (เท่า TTL ของสิทธิ์อัลบั้ม) ลด Firestore reads ต่อคำขอภาพ · ซ่อน/ย้ายภาพมีผลภายใน 1 นาที
    if (!ph.exists) { _mc.delete('ph:' + id); return res.status(404).send('not found'); }   // ไม่จำผล "ไม่พบ"
    const phData = ph.data();

    // ภาพที่ซ่อนไว้ เห็นได้เฉพาะเจ้าหน้าที่
    if (phData.hidden && !(userEmail && await memo('adm:' + userEmail, 300000, () => isAdmin(userEmail)))) return res.status(404).send('not found');

    if (PX[req.query.size]) thumbLink(id).catch(() => {});   // ขอลิงก์ล่วงหน้าไปพร้อมกับตรวจสิทธิ์
    // เช็คสิทธิ์จากอัลบั้ม
    const act = await memo('act:' + phData.activityId, 60000, () => db.doc(`activities/${phData.activityId}`).get());
    if (!act.exists) return res.status(404).send('not found');
    // v52: แอดมินเปิด "แสดงภาพปกในลิงก์แชร์" → ให้ LINE/Facebook (ไม่ได้ล็อกอิน) ดึงเฉพาะภาพปกใบนี้ขนาด mid ได้ · อัลบั้มส่วนตัวไม่รองรับ
    const ad = act.data(), coverShare = ad.shareCover === true && ad.access !== 'private' && ad.coverId === id && req.query.size === 'mid';
    if (!coverShare && !(await canViewActivity(ad, userEmail))) return res.status(403).send('forbidden');

    // ขนาดที่ขอ: thumb / mid / large (2048px) / full (ต้นฉบับ) · ต้นฉบับของภาพให้เฉพาะแอดมิน/เจ้าหน้าที่ คนอื่นได้ large เพื่อลดค่าส่งข้อมูล
    const original = !PX[req.query.size];
    let size = original ? 'full' : req.query.size;
    if (original && phData.type !== 'video' && !(userEmail && await memo('adm:' + userEmail, 300000, () => isAdmin(userEmail)))) size = 'large';
    const isPublic = ad.access === 'public';
    // คำขอต้นฉบับ (size=full) ได้ผลต่างกันตามคนขอ จึงห้าม CDN เก็บ
    const cc = coverShare ? 'public, max-age=3600' : isPublic && !original ? 'public, max-age=2592000, immutable' : 'private, max-age=2592000';   // ภาพปกที่แชร์แคชสั้น 1 ชม. เผื่อแอดมินปิดสวิตช์ · v61: ตั้งเฉพาะตอนสำเร็จ ไม่ให้ error ถูกแคชนาน
    const fail = (code, msg) => res.set('Cache-Control', 'no-store').status(code).send(msg);
    // v65: ลิงก์ตรงจาก Drive สำหรับ thumb/mid → ไบต์ภาพไม่ผ่าน Function/Hosting (ลดค่า egress) · เปิดด้วย DIRECT_THUMBS ใน functions/.env: ว่าง=ปิด · admin=เฉพาะแอดมิน (ไว้ทดสอบ) · all=ทุกคน
    // ลิงก์ที่ได้เป็นของชั่วคราว ใครถือลิงก์ก็เปิดดูได้จนหมดอายุ จึงไม่ใช้กับ coverShare/large/full (ยังเช็กสิทธิ์ผ่าน Function ตามเดิม)
    if (req.query.fmt === 'url' && !coverShare && (size === 'thumb' || size === 'mid')) {
      const mode = String(process.env.DIRECT_THUMBS || '').trim().toLowerCase();
      if (mode === 'all' || (mode === 'admin' && userEmail && await memo('adm:' + userEmail, 300000, () => isAdmin(userEmail)))) {
        const h = _tl.get(id), link = await thumbLink(id, !!h && Date.now() - (h.e - 3600000) > 600000);   // ลิงก์ที่จำไว้เกิน 10 นาทีให้ขอใหม่ (ฝั่งเบราว์เซอร์ใช้ต่ออีก ≤20 นาที)
        if (link && /=s\d+$/.test(link)) {
          console.log(JSON.stringify({ k: 'img', size, direct: 1, pub: isPublic }));
          res.set('Cache-Control', 'private, no-store');
          return res.json({ url: link.replace(/=s\d+$/, `=s${PX[size]}-rw`), ttl: 1200 });
        }
      }   // เงื่อนไขไม่ครบ/ไม่มีลิงก์ → ตกลงไปส่งไบต์ผ่าน Function แบบเดิม
    }
    if (size !== 'full') {
      const link = await thumbLink(id);
      const webp = req.query.w === '1' && !coverShare && size !== 'large';   // ลิงก์แชร์ (LINE/Facebook) ใช้ชนิดเดิม
      const r = link && await fetchThumb(id, link, PX[size], webp);
      if (r) {
        res.set('Cache-Control', cc);
        res.set('Content-Type', r.headers.get('content-type'));
        const buf = Buffer.from(await r.arrayBuffer());
        console.log(JSON.stringify({ k: 'img', size, kb: Math.round(buf.length / 1024), pub: isPublic }));   // v58: วัดว่าไบต์มาจากขนาดไหน (ดูใน Cloud Logging: jsonPayload.k="img")
        return res.send(buf);
      }
      if (size !== 'large') return fail(link ? 502 : 404, 'thumbnail unavailable');   // เช่นไฟล์เพิ่งอัปโหลด Drive ยังสร้างภาพย่อไม่เสร็จ
    }
    console.log(JSON.stringify({ k: 'img', size: 'full', pub: isPublic }));
    const r = await drive().files.get({ fileId: id, alt: 'media', supportsAllDrives: true }, { responseType: 'stream' });
    res.set('Cache-Control', size === 'full' ? cc : 'no-store');   // large ที่ยังไม่มีภาพย่อ: ส่งต้นฉบับชั่วคราว ไม่ให้ค้างในแคช
    res.set('Content-Type', r.headers['content-type'] || 'image/jpeg');
    r.data.pipe(res);
  } catch (e) { console.error(e); res.set('Cache-Control', 'no-store'); res.status(401).send('unauthorized'); }
});

// ---------- v36: เล่นวิดีโอแบบสตรีม ----------
// เดิมโหลดวิดีโอทั้งไฟล์ผ่าน /api/image (Hosting rewrite → ติดเพดาน 60 วินาที และไม่รองรับ Range) จึงเล่นไฟล์ใหญ่ไม่ได้
// ตอนนี้: 1) เบราว์เซอร์เรียก videoUrl (ต้องล็อกอิน) ได้ลิงก์ชั่วคราวที่เซ็นลายเซ็น  2) <video src> ชี้ไปที่ฟังก์ชัน video โดยตรง (ไม่ผ่าน Hosting)
// ฟังก์ชัน video รองรับ Range (206) และตัดก้อนละ ≤ 16 MiB จึงไม่ติดเพดานขนาดตอบกลับ/เวลา · <video> ส่ง Authorization header ไม่ได้ จึงใช้ลายเซ็นในลิงก์แทน
const crypto = require('crypto');
const VIDEO_TTL = 6 * 3600, VIDEO_CHUNK = 16 * 1048576;
let _vkey;
async function videoKey() {   // กุญแจเซ็นลิงก์: สร้างครั้งแรกเก็บใน Firestore (config/videoKey — กฎ Firestore ไม่เปิดให้ไคลเอนต์อ่าน) ไม่ต้องตั้งค่า env เพิ่ม
  if (_vkey) return _vkey;
  const ref = db.doc('config/videoKey');
  try { await ref.create({ k: crypto.randomBytes(32).toString('hex'), at: Date.now() }); } catch (e) { if (e.code !== 6 && !/ALREADY_EXISTS/.test(String(e.message))) throw e; }
  return (_vkey = (await ref.get()).data().k);
}
const vsig = async (id, exp) => crypto.createHmac('sha256', await videoKey()).update(`${id}.${exp}`).digest('hex');
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

exports.videoUrl = onCall({ region: REGION }, wrap(async (req) => {
  const email = req.auth?.token?.email_verified ? req.auth?.token?.email : null;
  const id = String((req.data || {}).id || '');
  const ph = id ? await db.doc(`photos/${id}`).get() : null;
  if (!ph?.exists || ph.data().type !== 'video' || (ph.data().hidden && !(email && await isAdmin(email)))) throw new HttpsError('not-found', 'ไม่พบวิดีโอ');
  // เช็คสิทธิ์จากอัลบั้ม
  const act = await db.doc(`activities/${ph.data().activityId}`).get();
  if (!act.exists || !(await canViewActivity(act.data(), email))) throw new HttpsError('permission-denied', 'forbidden');
  const exp = Math.floor(Date.now() / 1000) + VIDEO_TTL;
  const base = `https://${REGION}-${process.env.GCLOUD_PROJECT}.cloudfunctions.net/video`;
  return { url: `${base}?id=${encodeURIComponent(id)}&e=${exp}&s=${await vsig(id, exp)}`, exp };
}));

// v66: วิดีโอส่งแบบสตรีม (pipe) ไม่กินหน่วยความจำตามขนาดไฟล์ · รับได้ ~25 สตรีมพร้อมกัน (5 instance × 5)
exports.video = onRequest({ region: REGION, memory: '512MiB', timeoutSeconds: 300, cpu: 1, concurrency: 5, maxInstances: 5 }, async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).send('GET only');
    const id = String(req.query.id || ''), exp = Number(req.query.e), sig = String(req.query.s || '');
    if (!id || !Number.isFinite(exp) || exp < Date.now() / 1000 || !safeEq(sig, await vsig(id, exp))) return res.status(403).send('expired');
    const ph = await db.doc(`photos/${id}`).get();
    if (!ph.exists || ph.data().type !== 'video') return res.status(404).send('not found');   // ถ้าถูกซ่อนหลังออกลิงก์แล้ว ลิงก์เดิมยังใช้ได้จนหมดอายุ (≤ 6 ชม.)
    const d = drive(), range = String(req.headers.range || '');
    const m = range.match(/^bytes=(\d*)-(\d*)$/);
    const headers = {};
    if (m && (m[1] || m[2])) {   // m[1]='' คือ suffix range (bytes=-N) ส่งต่อให้ Drive ตรงๆ
      if (m[1]) { const a = +m[1], b = m[2] ? Math.min(+m[2], a + VIDEO_CHUNK - 1) : a + VIDEO_CHUNK - 1; headers.Range = `bytes=${a}-${b}`; }
      else headers.Range = range;
    }
    const r = await d.files.get({ fileId: id, alt: 'media', supportsAllDrives: true }, { responseType: 'stream', headers, validateStatus: s => s < 400 || s === 416 });
    res.status(r.status);
    for (const h of ['content-type', 'content-length', 'content-range']) if (r.headers[h]) res.set(h, r.headers[h]);
    res.set({ 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' });
    if (!r.headers['content-type']) res.set('Content-Type', 'video/mp4');
    if (req.method === 'HEAD') { r.data.destroy(); return res.end(); }
    r.data.on('error', e => { console.error(e); res.destroy(); }); res.on('close', () => r.data.destroy());   // ผู้ชมเลื่อน/ปิดวิดีโอ → เลิกดึงจาก Drive ทันที
    r.data.pipe(res);
  } catch (e) { console.error(e); if (!res.headersSent) res.status(500).send('error'); else res.destroy(); }
});

// ---------- แอดมิน: สร้างโฟลเดอร์กิจกรรม + อัปโหลดภาพจากเว็บ ----------
const THAB = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const esc = x => String(x).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const FOLDER_MIME = 'application/vnd.google-apps.folder';
// ไฟล์ที่อัปโหลดใหม่ต้องอยู่ใน Shared drive นี้ (service account ไม่มีพื้นที่ของตัวเอง): ปี / เดือน / "วันเดือนปี ชื่อกิจกรรม"
const uploadRoot = () => process.env.UPLOAD_ROOT_ID || '0ADYf4SFE2AZ8Uk9PVA';
const MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const newFolder = async (parent, name) => (await drive().files.create({ requestBody: { name, mimeType: FOLDER_MIME, parents: [parent] }, fields: 'id', supportsAllDrives: true })).data.id;
async function childFolder(parent, names) {
  const r = await drive().files.list({ q: `'${parent}' in parents and (${names.map(n => `name='${esc(n)}'`).join(' or ')}) and mimeType='${FOLDER_MIME}' and trashed=false`,
    fields: 'files(id)', supportsAllDrives: true, includeItemsFromAllDrives: true, corpora: 'allDrives' });
  return r.data.files[0]?.id || newFolder(parent, names[0]);
}
async function makeActivityFolder(year, iso, folderName) {
  const m = iso ? Number(iso.slice(5, 7)) : new Date(Date.now() + 7 * 3600e3).getUTCMonth() + 1;   // ไม่ระบุวันที่ = เดือนปัจจุบัน (เวลาไทย)
  const yid = await childFolder(uploadRoot(), [String(year), 'ปี ' + year]);
  const mid = await childFolder(yid, [`${String(m).padStart(2, '0')} ${MONTHS_FULL[m - 1]}`, MONTHS_FULL[m - 1]]);
  return newFolder(mid, folderName);
}
const inUploadDrive = async id => (await drive().files.get({ fileId: id, fields: 'driveId', supportsAllDrives: true })).data.driveId === uploadRoot();
// โฟลเดอร์ที่ใช้รับไฟล์ของอัลบั้ม: อัลบั้มเก่าที่อยู่นอก Shared drive จะได้โฟลเดอร์คู่ใน Shared drive (เก็บที่ uploadFolderId)
async function uploadFolder(id) {
  const ref = db.doc(`activities/${id}`), a = (await ref.get()).data() || {};
  if (a.uploadFolderId) return a.uploadFolderId;
  if (await inUploadDrive(id)) return id;
  const made = await makeActivityFolder(a.year, a.date, a.folderName || a.name);
  const kept = await db.runTransaction(async t => {
    const cur = (await t.get(ref)).data().uploadFolderId;
    if (!cur) t.update(ref, { uploadFolderId: made });
    return cur || made;
  });
  if (kept !== made) await drive().files.update({ fileId: made, requestBody: { trashed: true }, supportsAllDrives: true });
  return kept;
}
// วันที่ในชื่อโฟลเดอร์: "6 ธ.ค. 2569" · "2-4 ธ.ค. 2569" · "30 พ.ย.-2 ธ.ค. 2569" · "30 ธ.ค. 2569-2 ม.ค. 2570"
function folderDate(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  if (!b) return `${d1} ${THAB[m1]} ${y1 + 543}`;
  const [y2, m2, d2] = b.split('-').map(Number);
  return y1 !== y2 ? `${d1} ${THAB[m1]} ${y1 + 543}-${d2} ${THAB[m2]} ${y2 + 543}` : m1 !== m2 ? `${d1} ${THAB[m1]}-${d2} ${THAB[m2]} ${y2 + 543}` : `${d1}-${d2} ${THAB[m1]} ${y1 + 543}`;
}

// ---------- ตั้งค่าสิทธิ์การเข้าถึงอัลบั้ม ----------
// access: "public" = ทุกคน, "members" = ในโดเมน (default), "staff" = staff/admin, "private" = ระบุอีเมล
// allowedEmails: ใช้เมื่อ access = "private" เป็น array ของ email ที่อนุญาต (นอกจาก staff/admin ที่เข้าได้เสมอ)
exports.setAccess = onCall({ region: REGION }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
  const { id, access, allowedEmails, memberUpload } = req.data || {};
  const aid = String(id || '');
  if (!aid) throw new HttpsError('invalid-argument', 'ข้อมูลไม่ถูกต้อง');
  const VALID = ['public', 'members', 'staff', 'private'];
  if (!VALID.includes(access)) throw new HttpsError('invalid-argument', `access ต้องเป็น ${VALID.join(' | ')}`);
  const ref = db.doc(`activities/${aid}`);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'ไม่พบอัลบั้ม');
  const upd = { access };
  if (access === 'private') {
    const emails = Array.isArray(allowedEmails) ? [...new Set(allowedEmails.map(e => String(e).trim().toLowerCase()).filter(Boolean))].slice(0, 200) : [];
    upd.allowedEmails = emails;
  } else {
    upd.allowedEmails = admin.firestore.FieldValue.delete();
  }
  // memberUpload: ให้ผู้ที่ไม่ใช่แอดมินเพิ่มภาพได้ (ใช้ได้เฉพาะ members/private)
  const mu = (access === 'members' || access === 'private') && memberUpload === true;
  upd.memberUpload = mu ? true : admin.firestore.FieldValue.delete();
  if (access === 'private' || access === 'public') upd.shareCover = admin.firestore.FieldValue.delete();   // v52: public ไม่ต้องใช้ · private ไม่รองรับ
  await ref.update(upd);
  return { id: aid, access, memberUpload: mu, allowedEmails: upd.allowedEmails instanceof admin.firestore.FieldValue ? [] : (upd.allowedEmails || []) };
}));

// v52: เปิด/ปิด "แสดงภาพปกในการ์ดลิงก์แชร์" ของอัลบั้ม (ใช้กับอัลบั้มที่ไม่ใช่สาธารณะ) · ภาพปกใบนั้นจะเปิดดูได้ทุกคนที่มีลิงก์
exports.setShareCover = onCall({ region: REGION }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
  const { id, on } = req.data || {}, aid = String(id || '');
  if (!aid) throw new HttpsError('invalid-argument', 'ข้อมูลไม่ถูกต้อง');
  const ref = db.doc(`activities/${aid}`), snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'ไม่พบอัลบั้ม');
  const a = snap.data();
  if (on === true && a.access === 'private') throw new HttpsError('failed-precondition', 'อัลบั้มเฉพาะรายชื่อไม่รองรับการแสดงภาพปกในลิงก์');
  if (on === true && !a.coverId) throw new HttpsError('failed-precondition', 'อัลบั้มนี้ยังไม่มีภาพปก');
  await ref.update({ shareCover: on === true ? true : admin.firestore.FieldValue.delete() });
  return { id: aid, shareCover: on === true };
}));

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
  const f = { id: await makeActivityFolder(y, iso, folderName) };
  await db.doc(`activities/${f.id}`).set({ name: t, folderName, date: iso, dateEnd: isoEnd, year: y, count: 0, coverId: null, folderCreated: new Date().toISOString() });
  return { id: f.id, name: t, year: y };
}));

// แอดมิน/เจ้าหน้าที่: แก้ไขชื่อและ/หรือวันที่ของกิจกรรม (วันเดียวหรือช่วงวัน) พร้อมเปลี่ยนชื่อโฟลเดอร์ใน Drive ให้ตรงกัน
// v37: รับ name ได้ (ส่งเฉพาะ name หรือเฉพาะ date ก็ได้) และคำนวณ dayStats ใหม่เมื่อช่วงวันเปลี่ยน
async function dayStatsFor(id, date, dateEnd, covers) {
  const ps = (await db.collection('photos').where('activityId', '==', id).select('day', 'createdTime', 'type').get()).docs
    .map(x => ({ id: x.id, ...x.data() })).sort((a, b) => (a.createdTime || '').localeCompare(b.createdTime || ''));
  return dayStatsFrom(ps, date, dateEnd, covers);
}
exports.updateActivity = onCall({ region: REGION, timeoutSeconds: 120 }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
  const { id, name, date, dateEnd } = req.data || {};
  const okIso = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '')); if (!m) return false; const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return +m[1] >= 1900 && +m[1] <= 2200 && t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[3]; };
  if (!id) throw new HttpsError('invalid-argument', 'ข้อมูลไม่ถูกต้อง');
  const hasName = name !== undefined && name !== null, hasDate = !!date;
  if (!hasName && !hasDate) throw new HttpsError('invalid-argument', 'ไม่มีข้อมูลที่จะแก้ไข');
  if (hasDate && !okIso(date)) throw new HttpsError('invalid-argument', 'วันที่ไม่ถูกต้อง (ใช้ปี ค.ศ.)');
  if (hasDate && dateEnd && !okIso(dateEnd)) throw new HttpsError('invalid-argument', 'วันที่สิ้นสุดไม่ถูกต้อง');
  const newName = hasName ? String(name).replace(/\s+/g, ' ').trim() : null;
  if (hasName && (!newName || newName.length > 200)) throw new HttpsError('invalid-argument', 'ชื่ออัลบั้มต้องไม่ว่างและยาวไม่เกิน 200 ตัวอักษร');
  const ref = db.doc(`activities/${String(id)}`), snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'ไม่พบกิจกรรม');
  const cur = snap.data(), title = hasName ? newName : (cur.name || '');
  const nd = hasDate ? String(date) : (cur.date || null);
  const ne = hasDate ? (dateEnd && String(dateEnd) > nd ? String(dateEnd) : null) : (cur.dateEnd || null);
  const folderName = nd ? folderDate(nd, ne) + ' ' + title : title;
  let renamed = true;
  try { await drive().files.update({ fileId: String(id), requestBody: { name: folderName }, fields: 'id', supportsAllDrives: true }); }
  catch (e) { renamed = false; console.error('rename folder failed', e.message); }   // ต้องมีสิทธิ์ Content manager ถึงจะเปลี่ยนชื่อโฟลเดอร์ได้
  const upd = { name: title, ...(renamed ? { folderName } : {}) };
  if (nd) { upd.date = nd; upd.dateEnd = ne; }
  let dayStats = null;
  if (nd && ne) { dayStats = await dayStatsFor(String(id), nd, ne, cur.dayCovers); upd.dayStats = dayStats; }
  else if (nd) upd.dayStats = admin.firestore.FieldValue.delete();
  await ref.update(upd);
  return { name: title, date: nd, dateEnd: ne, folderName: renamed ? folderName : cur.folderName || null, renamed, dayStats };
}));

// ---------- v38: ปกอัลบั้ม · ลบภาพรายภาพ · ย้ายภาพ (ข้ามวัน/ข้ามอัลบั้ม) ----------
const MAX_PHOTOS_OP = 300;
const FXC = 'faceidx';
// ดัชนีใบหน้า: เอกสารย่อย { act, ids[], fp[], fd(base64 ของ Int8 128 ค่าต่อใบหน้า) } รูปแบบเดียวกับฝั่งเว็บ
const fxDecode = d => {
  const buf = d.fd ? Buffer.from(d.fd, 'base64') : Buffer.alloc(0), m = new Map((d.ids || []).map(id => [id, []]));
  (d.fp || []).forEach((pi, i) => m.get(d.ids[pi]).push(buf.subarray(i * 128, i * 128 + 128)));
  return m;
};
const fxEncode = m => {
  const ids = [], fp = [], fs = [];
  for (const [id, faces] of m) { faces.forEach(f => { fp.push(ids.length); fs.push(f); }); ids.push(id); }
  return { v: 1, ids, fp, fd: Buffer.concat(fs).toString('base64') };
};
// ดึงรายการของภาพ ids ออกจากดัชนีของอัลบั้ม act คืน Map(photoId -> [Buffer]) ของที่ดึงออกมา
async function fxPull(act, ids) {
  const out = new Map(), snap = await db.collection(FXC).where('act', '==', act).get(), b = db.batch(); let n = 0;
  for (const s of snap.docs) {
    const m = fxDecode(s.data()); let hit = false;
    for (const id of ids) if (m.has(id)) { out.set(id, m.get(id)); m.delete(id); hit = true; }
    if (hit) { b.set(s.ref, { act, ...fxEncode(m), upd: admin.firestore.FieldValue.serverTimestamp() }); n++; }
  }
  if (n) await b.commit();
  return out;
}
async function fxPush(act, entries) {   // เพิ่มรายการเป็นเอกสารย่อยใหม่ (ฝั่งเว็บรวม/จัดชุดใหม่เองตอนเขียนดัชนีรอบถัดไป)
  if (!entries.size) return;
  const parts = []; let cur = null, faces = 0;
  for (const [id, fs] of entries) {
    if (!cur || cur.size >= 600 || (cur.size && faces + fs.length > 3000)) { cur = new Map(); parts.push(cur); faces = 0; }
    cur.set(id, fs); faces += fs.length;
  }
  const b = db.batch(), tag = Date.now().toString(36);
  parts.forEach((m, k) => b.set(db.collection(FXC).doc(`${act}_m${tag}${k}`), { act, ...fxEncode(m), upd: admin.firestore.FieldValue.serverTimestamp() }));
  await b.commit();
}
// คำนวณจำนวนภาพ ปก และ dayStats ของอัลบั้มใหม่จากภาพที่มีจริง (คงปกที่แอดมินเลือกเองไว้ถ้าภาพนั้นยังอยู่)
async function refreshActivity(id) {
  const ref = db.doc(`activities/${id}`), snap = await ref.get(); if (!snap.exists) return null;
  const a = snap.data();
  const ps = (await db.collection('photos').where('activityId', '==', id).select('day', 'createdTime', 'type', 'sub', 'hidden').get()).docs
    .map(x => ({ id: x.id, ...x.data() })).sort((x, y) => (x.createdTime || '').localeCompare(y.createdTime || ''));
  const imgs = ps.filter(p => p.type !== 'video'), keep = !!a.coverCustom && imgs.some(p => p.id === a.coverId);
  const upd = { count: ps.length, coverId: keep ? a.coverId : imgs[0]?.id || null };
  if (a.coverCustom && !keep) upd.coverCustom = admin.firestore.FieldValue.delete();
  if (a.subs) upd.subs = subStats(a.subs, ps);
  let dayStats = null;
  if (a.date && a.dateEnd) { dayStats = dayStatsFrom(ps, a.date, a.dateEnd, a.dayCovers); upd.dayStats = dayStats; }
  else if (a.dayStats) upd.dayStats = admin.firestore.FieldValue.delete();
  await ref.update(upd);
  return { count: upd.count, coverId: upd.coverId, dayStats };
}
const photoIdList = ids => [...new Set((Array.isArray(ids) ? ids : []).map(x => String(x)).filter(Boolean))].slice(0, MAX_PHOTOS_OP);
const errMsg = e => e.errors?.[0]?.message || e.message;
const isoDay = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

// ตั้งภาพปกอัลบั้ม (หรือปกของวันหนึ่งในอัลบั้มหลายวันถ้าส่ง day) ปกที่ตั้งเองไม่ถูกซิงก์/ลบภาพอื่นทับ
exports.setCover = onCall({ region: REGION }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
  const { id, photoId, day } = req.data || {}, aid = String(id || ''), pid = String(photoId || '');
  if (!aid || !pid) throw new HttpsError('invalid-argument', 'ข้อมูลไม่ถูกต้อง');
  const [act, ph] = await Promise.all([db.doc(`activities/${aid}`).get(), db.doc(`photos/${pid}`).get()]);
  if (!act.exists) throw new HttpsError('not-found', 'ไม่พบอัลบั้ม');
  if (!ph.exists || ph.data().activityId !== aid) throw new HttpsError('not-found', 'ไม่พบภาพในอัลบั้มนี้');
  const p = ph.data(), a = act.data();
  if (p.type === 'video') throw new HttpsError('invalid-argument', 'วิดีโอใช้เป็นปกไม่ได้');
  if (p.hidden) throw new HttpsError('failed-precondition', 'ภาพที่ซ่อนอยู่ใช้เป็นปกไม่ได้ (ผู้ใช้ทั่วไปจะมองไม่เห็นปก) ให้แสดงภาพก่อน');
  if (day) {
    const k = dayOf(p.day, p.createdTime);
    if (!(a.date && a.dateEnd) || k !== String(day) || k < a.date || k > a.dateEnd) throw new HttpsError('failed-precondition', 'ภาพนี้ไม่ได้อยู่ในวันที่เลือก');
    await act.ref.update({ [`dayStats.${k}.coverId`]: pid, [`dayCovers.${k}`]: pid });
    return { day: k, coverId: pid };
  }
  await act.ref.update({ coverId: pid, coverCustom: true });
  return { coverId: pid };
}));

// v56: ย้ายไปถังขยะไม่ได้ → บอกว่าไฟล์อยู่ที่ไหน ใครเป็นเจ้าของ และบัญชีที่ระบบใช้คือบัญชีไหน (ให้แก้สิทธิ์ถูกที่)
async function trashWhy(d, id, e) {
  const base = errMsg(e);
  try {
    const m = (await d.files.get({ fileId: id, fields: 'driveId,owners(emailAddress),capabilities(canTrash)', supportsAllDrives: true })).data;
    let sa = ''; try { sa = (await new (require('googleapis').google.auth.GoogleAuth)({ scopes: ['https://www.googleapis.com/auth/drive'] }).getCredentials()).client_email || ''; } catch {}
    const where = m.driveId ? `Shared drive ${m.driveId === uploadRoot() ? '(ไดรฟ์อัปโหลด) ' : ''}รหัส ${m.driveId}` : `My Drive ของ ${m.owners?.[0]?.emailAddress || 'ไม่ทราบ'} (ไม่ใช่ Shared drive)`;
    return `${base} | ไฟล์อยู่ใน ${where} | canTrash=${m.capabilities?.canTrash} | บัญชีที่ระบบใช้: ${sa || 'ไม่ทราบ'}`;
  } catch (e2) { return `${base} | อ่านสิทธิ์ไฟล์ไม่ได้ (${errMsg(e2)}) ซึ่งแปลว่าบัญชีของระบบไม่เห็นไฟล์นี้เลย`; }
}
// ลบภาพรายภาพ: ย้ายไฟล์ใน Drive ไปถังขยะก่อน ไฟล์ที่ย้ายไม่ได้จะไม่ถูกลบจากเว็บ แล้วหักจำนวนภาพ/ปก/ดัชนีใบหน้าให้ตรง
exports.deletePhotos = onCall({ region: REGION, timeoutSeconds: 300, memory: '512MiB' }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
  const list = photoIdList(req.data?.ids);
  if (!list.length) throw new HttpsError('invalid-argument', 'ยังไม่ได้เลือกภาพ');
  const have = (await Promise.all(list.map(i => db.doc(`photos/${i}`).get()))).filter(d => d.exists);
  if (!have.length) return { deleted: 0, failed: 0 };
  const d = drive(), ok = [], failed = [];
  for (let i = 0; i < have.length; i += 5) await Promise.all(have.slice(i, i + 5).map(async x => {
    try { await d.files.update({ fileId: x.id, requestBody: { trashed: true }, fields: 'id', supportsAllDrives: true }); ok.push(x); }
    catch (e) { if (e.code === 404 || e.status === 404) ok.push(x); else failed.push(await trashWhy(d, x.id, e)); }   // 404 = ไม่มีใน Drive แล้ว ลบฝั่งเว็บต่อได้
  }));
  if (!ok.length) throw new HttpsError('failed-precondition', 'ย้ายไฟล์ใน Drive ไปถังขยะไม่ได้ (service account ต้องเป็น Content manager): ' + failed[0]);
  for (let i = 0; i < ok.length; i += 400) { const b = db.batch(); ok.slice(i, i + 400).forEach(x => b.delete(x.ref)); await b.commit(); }
  const by = new Map(); ok.forEach(x => { const a = x.data().activityId; (by.get(a) || by.set(a, []).get(a)).push(x.id); });
  for (const [act, ids] of by) { await fxPull(act, new Set(ids)); await refreshActivity(act); }
  return { deleted: ok.length, failed: failed.length, error: failed[0] || null };
}));

// v54: ข้อมูลสำหรับตรวจภาพซ้ำ — อ่าน md5Checksum/เวลาถ่าย/ขนาดภาพจาก Drive โดยตรง (ไม่โหลดรูป ไม่ใช้ Hosting bandwidth) · อ่าน Firestore แค่ 1 ครั้ง
exports.dupInfo = onCall({ region: REGION, timeoutSeconds: 120, memory: '512MiB' }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
  const id = String(req.data?.id || ''); if (!id) throw new HttpsError('invalid-argument', 'ไม่พบอัลบั้ม');
  const act = await db.doc(`activities/${id}`).get(); if (!act.exists) throw new HttpsError('not-found', 'ไม่พบอัลบั้ม');
  const d = drive(), out = [];
  const deep = async (fid, depth = 0) => {
    let pageToken; const subs = [];
    do {
      const r = await d.files.list({ q: `'${fid}' in parents and trashed=false and (mimeType='${FOLDER_MIME}' or mimeType contains 'image/')`,
        fields: 'nextPageToken, files(id,mimeType,size,md5Checksum,imageMediaMetadata(time,width,height))', pageSize: 1000, pageToken,
        supportsAllDrives: true, includeItemsFromAllDrives: true, corpora: 'allDrives' });
      for (const x of r.data.files) {
        if (x.mimeType === FOLDER_MIME) subs.push(x.id);
        else out.push({ i: x.id, m: x.md5Checksum || '', t: x.imageMediaMetadata?.time || '', w: x.imageMediaMetadata?.width || 0, h: x.imageMediaMetadata?.height || 0, s: +x.size || 0 });
      }
      pageToken = r.data.nextPageToken;
    } while (pageToken);
    if (depth < 4) for (const s of subs) await deep(s, depth + 1);
  };
  await deep(id);
  if (act.data().uploadFolderId) await deep(act.data().uploadFolderId);
  return { files: out };
}));

// ย้ายภาพ: เปลี่ยนวันในอัลบั้มหลายวัน (day = 'YYYY-MM-DD' | 'all' | '' = ตามเวลาอัปโหลด) และ/หรือย้ายไปอัลบั้มอื่น (to)
// ย้ายอัลบั้มแล้วใช้วันตามเวลาอัปโหลด เว้นแต่ส่ง day ที่อยู่ในช่วงของอัลบั้มปลายทาง · ข้อมูลใบหน้าย้ายตามไปโดยไม่ต้องตรวจจับใหม่
exports.movePhotos = onCall({ region: REGION, timeoutSeconds: 300, memory: '512MiB' }, wrap(async (req) => {
  if (!(await isAdmin(req.auth?.token?.email))) throw new HttpsError('permission-denied', 'admin only');
  const { to, day } = req.data || {}, list = photoIdList(req.data?.ids);
  if (!list.length) throw new HttpsError('invalid-argument', 'ยังไม่ได้เลือกภาพ');
  const docs = await Promise.all(list.map(i => db.doc(`photos/${i}`).get()));
  if (docs.some(x => !x.exists)) throw new HttpsError('not-found', 'ไม่พบภาพบางภาพ (อาจถูกลบหรือย้ายไปแล้ว) ลองโหลดหน้าใหม่');
  const from = docs[0].data().activityId;
  if (docs.some(x => x.data().activityId !== from)) throw new HttpsError('invalid-argument', 'ต้องเลือกภาพจากอัลบั้มเดียวกัน');
  const dest = to && String(to) !== from ? String(to) : from;
  const dAct = await db.doc(`activities/${dest}`).get();
  if (!dAct.exists) throw new HttpsError('not-found', 'ไม่พบอัลบั้มปลายทาง');
  const ad = dAct.data(), dq = String(day || '');
  if (dq && !(ad.date && ad.dateEnd && (dq === 'all' || (isoDay(dq) && dq >= ad.date && dq <= ad.dateEnd)))) throw new HttpsError('invalid-argument', 'วันที่ไม่ถูกต้องสำหรับอัลบั้มนี้');
  const moved = [], failed = [];
  if (dest !== from) {
    const d = drive();
    for (let i = 0; i < list.length; i += 5) await Promise.all(list.slice(i, i + 5).map(async pid => {
      try {
        const cur = (await d.files.get({ fileId: pid, fields: 'parents', supportsAllDrives: true })).data.parents || [from];   // ภาพอาจอยู่ในโฟลเดอร์ย่อย
        await d.files.update({ fileId: pid, addParents: (await inUploadDrive(pid)) ? await uploadFolder(dest) : dest, removeParents: cur.join(','), fields: 'id', supportsAllDrives: true }); moved.push(pid);
      }
      catch (e) { failed.push(errMsg(e)); }
    }));
    if (!moved.length) throw new HttpsError('failed-precondition', 'ย้ายไฟล์ใน Drive ไม่ได้ (service account ต้องเป็น Content manager): ' + failed[0]);
  } else moved.push(...list);
  for (let i = 0; i < moved.length; i += 400) {
    const b = db.batch();
    moved.slice(i, i + 400).forEach(pid => b.update(db.doc(`photos/${pid}`), { ...(dest !== from ? { activityId: dest, sub: admin.firestore.FieldValue.delete() } : {}), day: dq || admin.firestore.FieldValue.delete() }));
    await b.commit();
  }
  if (dest !== from) await fxPush(dest, await fxPull(from, new Set(moved)));
  await refreshActivity(from); if (dest !== from) await refreshActivity(dest);
  return { moved: moved.length, failed: failed.length, error: failed[0] || null };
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
  const extraId = (await ref.get()).data().uploadFolderId;
  if (extraId) await drive().files.update({ fileId: extraId, requestBody: { trashed: true }, fields: 'id', supportsAllDrives: true });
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
    const activityId = String(req.query.activityId || '');
    const act = await db.doc(`activities/${activityId}`).get();
    if (!act.exists || !(await canUpload(user, act.data()))) return res.status(403).send('ไม่มีสิทธิ์เพิ่มภาพในอัลบั้มนี้');
    const name = decodeURIComponent(req.get('x-file-name') || 'photo.jpg');
    const type = req.get('x-file-type') || 'image/jpeg';
    const isVideo = type.startsWith('video/');
    const isImage = type.startsWith('image/');
    if (!isImage && !isVideo) return res.status(400).send('images and videos only');
    if (!req.rawBody || !req.rawBody.length) return res.status(400).send('empty file');
    const r = await drive().files.create({
      requestBody: { name, parents: [await uploadFolder(activityId)] },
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

// ---------- วิดีโอขนาดใหญ่: เบราว์เซอร์อัปโหลดตรงเข้า Drive (ไม่ผ่าน Cloud Functions จึงไม่ติดเพดาน ~32 MB) ----------
// 1) uploadVideoUrl  เริ่ม resumable session ด้วยสิทธิ์ service account แล้วส่ง session URL กลับไป
//    (URL นี้เป็นกุญแจในตัว: เบราว์เซอร์ PUT ไฟล์เข้าได้เลยโดยไม่ต้องมี token และใช้ได้ราว 1 สัปดาห์; ตัว token ของ service account ไม่หลุดออกไป)
// 2) เบราว์เซอร์ PUT ไฟล์เป็นก้อนๆ เข้า URL นั้นเอง
// 3) registerVideo   ตรวจกับ Drive ว่าไฟล์มีจริงและอยู่ในโฟลเดอร์กิจกรรมนี้ แล้วค่อยบันทึกลง Firestore (ทำซ้ำได้ ไม่นับซ้ำ)
exports.uploadVideoUrl = onCall({ region: REGION }, wrap(async (req) => {
  const { activityId, name, type, size } = req.data || {};
  const id = String(activityId || ''), fname = String(name || '').trim().slice(0, 255), mime = String(type || ''), bytes = Number(size);
  if (!id || !fname || !mime.startsWith('video/') || !Number.isSafeInteger(bytes) || bytes <= 0) throw new HttpsError('invalid-argument', 'ข้อมูลวิดีโอไม่ถูกต้อง');
  const actSnap = await db.doc(`activities/${id}`).get();
  if (!actSnap.exists || !(await canUpload(req.auth?.token, actSnap.data()))) throw new HttpsError('permission-denied', 'ไม่มีสิทธิ์เพิ่มภาพในอัลบั้มนี้');
  // Drive จะเปิด CORS ให้ session URL ก็ต่อเมื่อเริ่ม session พร้อม Origin ของหน้าเว็บที่จะอัปโหลด
  let origin; try { origin = new URL(req.rawRequest?.headers?.origin || '').origin; } catch { throw new HttpsError('failed-precondition', 'ไม่พบ Origin ของหน้าเว็บ'); }
  const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id', {
    method: 'POST', redirect: 'manual',
    headers: { Authorization: 'Bearer ' + await driveToken(), 'Content-Type': 'application/json; charset=UTF-8', Origin: origin,
      'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(bytes) },
    body: JSON.stringify({ name: fname, parents: [await uploadFolder(id)] }) });
  const url = r.headers.get('location');
  if (!r.ok || !url) throw new HttpsError('failed-precondition', 'Drive: ' + ((await r.text()).slice(0, 200) || r.status));
  return { url };
}));

exports.registerVideo = onCall({ region: REGION }, wrap(async (req) => {
  const email = req.auth?.token?.email;
  const { activityId, fileId, day } = req.data || {};
  const aid = String(activityId || ''), fid = String(fileId || '');
  if (!aid || !fid) throw new HttpsError('invalid-argument', 'ข้อมูลไม่ถูกต้อง');
  const pre = await db.doc(`activities/${aid}`).get();
  if (!pre.exists || !(await canUpload(req.auth?.token, pre.data()))) throw new HttpsError('permission-denied', 'ไม่มีสิทธิ์เพิ่มภาพในอัลบั้มนี้');
  // ไม่เชื่อ fileId จากเบราว์เซอร์: ต้องมีอยู่จริงใน Drive เป็นวิดีโอ และอยู่ในโฟลเดอร์ของกิจกรรมนี้ (กันลงทะเบียนไฟล์อื่นของ service account)
  let p;
  try { p = (await drive().files.get({ fileId: fid, fields: 'id,name,mimeType,parents,createdTime', supportsAllDrives: true })).data; }
  catch (e) { if (e.code === 404 || e.status === 404) throw new HttpsError('not-found', 'ไม่พบไฟล์ใน Drive (การอัปโหลดอาจยังไม่เสร็จ)'); throw e; }
  if (!(p.parents || []).includes(await uploadFolder(aid)) || !String(p.mimeType || '').startsWith('video/')) throw new HttpsError('failed-precondition', 'ไฟล์นี้ไม่ใช่วิดีโอในกิจกรรมที่เลือก');
  const actRef = db.doc(`activities/${aid}`), phRef = db.doc(`photos/${fid}`), tok = req.auth.token;
  await db.runTransaction(async t => {
    const [ph, act] = await Promise.all([t.get(phRef), t.get(actRef)]);
    if (!act.exists) throw new HttpsError('not-found', 'ไม่พบกิจกรรม');
    if (ph.exists) return;   // เคยบันทึกแล้ว (เรียกซ้ำจากการลองใหม่) ไม่นับซ้ำ
    const ad = act.data(), dq = String(day || ''), multi = !!(ad.date && ad.dateEnd);   // กติกาวันของภาพเหมือน exports.upload
    const dayField = multi && (dq === 'all' || (/^\d{4}-\d{2}-\d{2}$/.test(dq) && dq >= ad.date && dq <= ad.dateEnd)) ? dq : null;
    const inc = admin.firestore.FieldValue.increment(1), dk = dayOf(dayField, p.createdTime);
    const inRange = multi && dk && dk >= ad.date && dk <= ad.dateEnd;
    const pgs = ad.photographers || [];
    t.set(phRef, { activityId: aid, name: p.name, createdTime: p.createdTime, type: 'video', ...(dayField ? { day: dayField } : {}) });
    t.update(actRef, { count: inc,   // วิดีโอไม่เป็นปกอัลบั้ม
      ...(inRange ? { [`dayStats.${dk}.count`]: inc } : {}),
      ...(pgs.some(x => x.email === email) ? {} : { photographers: [...pgs, { email, name: tok.name || email.split('@')[0], photo: tok.picture || '' }] }) });
  });
  return { id: p.id, name: p.name };
}));

// รายการอัลบั้มสำหรับผู้ที่ล็อกอิน: Firestore rules ไม่ได้กรองผลให้ จึงกรองสิทธิ์ที่ฝั่งเซิร์ฟเวอร์
exports.listActivities = onCall({ region: REGION }, async (req) => {
  const t = req.auth?.token;
  if (!t?.email || !t.email_verified) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  const staff = await isAdmin(t.email), member = okDomain(t.email);
  // v67: จำรายการอัลบั้มทั้งหมดในอินสแตนซ์ 30 วินาที (คนเปิดพร้อมกันหลายคนอ่าน Firestore ครั้งเดียว) · client ส่ง fresh:true หลังแอดมินแก้ข้อมูล เพื่อข้ามแคชนี้
  const readActs = async () => (await db.collection('activities').get()).docs.map(d => ({ ...d.data(), id: d.id }));
  let rows; if (req.data?.fresh === true) { rows = await readActs(); _mc.set('acts:all', { v: rows, e: Date.now() + 30000 }); } else rows = await memo('acts:all', 30000, readActs);
  const items = rows.filter(a =>
    staff || a.access === 'public' || (member && ((a.access || 'members') === 'members'
      || (a.access === 'private' && (a.allowedEmails || []).includes(t.email.toLowerCase())))));
  return { items };
});

// หน้าแชร์ /s/ID: ให้ LINE/Facebook อ่านชื่อและปกอัลบั้ม แล้วพาผู้ใช้ไปหน้าอัลบั้ม
// ปกแสดงเฉพาะอัลบั้มสาธารณะ · อัลบั้ม "เฉพาะรายชื่อ" ไม่เปิดเผยชื่อ
// v51: วันที่แบบไทย ต้องให้ผลเหมือน fmtR ใน public/app.js · วันเดียว "6 ธ.ค. 2569" · หลายวัน "2–4 ธ.ค. 2569"
const MS_TH = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
function thRange(a) {
  if (!a || !a.date) return '';
  const pd = iso => { const [y, m, d] = String(iso).split('-').map(Number); return { y: y + 543, m, d }; };
  const s = pd(a.date); if (!a.dateEnd || a.dateEnd <= a.date) return `${s.d} ${MS_TH[s.m]} ${s.y}`;
  const e = pd(a.dateEnd);
  return s.y !== e.y ? `${s.d} ${MS_TH[s.m]} ${s.y} – ${e.d} ${MS_TH[e.m]} ${e.y}` : s.m !== e.m ? `${s.d} ${MS_TH[s.m]} – ${e.d} ${MS_TH[e.m]} ${e.y}` : `${s.d}–${e.d} ${MS_TH[s.m]} ${s.y}`;
}
exports.share = onRequest({ region: REGION }, async (req, res) => {
  try {
    const key = decodeURIComponent(req.path.split('/').filter(Boolean).pop() || '');
    if (!/^[\w-]+(~[\w-]+)?$/.test(key)) return res.redirect('/');
    const a = (await db.doc(`activities/${key.split('~')[0]}`).get()).data();
    if (!a) return res.redirect('/');
    const h = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const origin = 'https://' + (req.get('x-forwarded-host') || req.get('host'));
    const title = a.access === 'private' ? 'อัลบั้มส่วนตัว · ShutterBox' : a.name;
    const desc = [a.access === 'private' ? '' : thRange(a), a.access === 'public' ? '' : 'ต้องเข้าสู่ระบบเพื่อดูภาพ'].filter(Boolean).join(' · ') || 'ShutterBox';   // v51: แสดงวันที่จัดงานแทนชื่อโฟลเดอร์ (ให้ตรงกับตัวอย่างในหน้าต่างแชร์ของ app.js)
    const aid = key.split('~')[0];
    let cover = null;   // v52: ไม่ใช่สาธารณะ → ใช้ภาพปกเฉพาะเมื่อแอดมินเปิด shareCover · v61: อัลบั้มสาธารณะที่ภาพปกใช้ไม่ได้ (ถูกซ่อน/ลบ/เป็นวิดีโอ) → ใช้ภาพแรกที่แสดงได้แทน
    if (a.access === 'public') {
      const okPhoto = async pid => { if (!pid) return false; const d = await db.doc(`photos/${pid}`).get(); return d.exists && d.data().type !== 'video' && !d.data().hidden; };
      cover = (await okPhoto(a.coverId)) ? a.coverId : null;
      if (!cover) {
        const q = await db.collection('photos').where('activityId', '==', aid).limit(40).get();
        cover = q.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => p.type !== 'video' && !p.hidden)
          .sort((x, y) => String(x.createdTime || '').localeCompare(String(y.createdTime || '')) || String(x.name || '').localeCompare(String(y.name || '')))[0]?.id || null;
      }
    } else if (a.shareCover === true && a.access !== 'private' && a.coverId) cover = a.coverId;
    console.log(JSON.stringify({ k: 'share', id: aid, access: a.access || null, coverId: a.coverId || null, cover }));
    const img = origin + (cover ? `/api/image?id=${encodeURIComponent(cover)}&size=mid` : '/icons/icon-192.png');
    res.set('Cache-Control', 'no-cache');
    res.send(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${h(title)}</title>
<meta property="og:type" content="website"><meta property="og:title" content="${h(title)}"><meta property="og:description" content="${h(desc)}">
<meta property="og:image" content="${h(img)}">${cover ? '<meta property="og:image:width" content="800">' : ''}<meta property="og:url" content="${h(origin + '/s/' + key)}"><meta property="og:site_name" content="ShutterBox"><meta name="twitter:card" content="summary_large_image"></head>
<body><a href="/#act-${key}">เปิดอัลบั้ม</a><script>location.replace('/#act-${key}')</script></body></html>`);
  } catch (e) { console.error(e); res.redirect('/'); }
});
