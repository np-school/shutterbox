const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const { google } = require('googleapis');
admin.initializeApp();
const db = admin.firestore();
const REGION = 'asia-southeast1';
const drive = () => google.drive({
  version: 'v3',
  auth: new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] }),
});
const admins = () => (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim());
const okDomain = e => !process.env.ALLOWED_DOMAIN || (e || '').endsWith('@' + process.env.ALLOWED_DOMAIN);

// ซิงก์: 1 โฟลเดอร์ย่อยใน ROOT_FOLDER_ID = 1 กิจกรรม
exports.syncDrive = onCall({ region: REGION, timeoutSeconds: 540, memory: '512MiB' }, async (req) => {
  if (!admins().includes(req.auth?.token?.email)) throw new HttpsError('permission-denied', 'admin only');
  const d = drive();
  const list = async (q, fields) => {
    let out = [], pageToken;
    do {
      const r = await d.files.list({ q, fields: `nextPageToken, files(${fields})`, pageSize: 1000, pageToken,
        supportsAllDrives: true, includeItemsFromAllDrives: true });
      out = out.concat(r.data.files); pageToken = r.data.nextPageToken;
    } while (pageToken);
    return out;
  };
  const folders = await list(`'${process.env.ROOT_FOLDER_ID}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`, 'id,name');
  let total = 0;
  for (const f of folders) {
    const files = await list(`'${f.id}' in parents and mimeType contains 'image/' and trashed=false`, 'id,name,createdTime');
    for (let i = 0; i < files.length; i += 400) {
      const batch = db.batch();
      files.slice(i, i + 400).forEach(p => batch.set(db.doc(`photos/${p.id}`),
        { activityId: f.id, name: p.name, createdTime: p.createdTime }, { merge: true }));
      await batch.commit();
    }
    await db.doc(`activities/${f.id}`).set({ name: f.name, count: files.length, coverId: files[0]?.id || null }, { merge: true });
    total += files.length;
  }
  return { activities: folders.length, photos: total };
});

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
