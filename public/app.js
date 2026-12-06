import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { getFirestore, collection, getDocs, doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';

const firebaseConfig = { /* วางค่าจาก Firebase Console > Project settings */ };const firebaseConfig = {
  apiKey: "AIzaSyD4s6XFH4aTJqQ3m-LW2nKHQOV3YWLCzGQ",
  authDomain: "shutterbox-np.firebaseapp.com",
  projectId: "shutterbox-np",
  storageBucket: "shutterbox-np.firebasestorage.app",
  messagingSenderId: "50446743728",
  appId: "1:50446743728:web:fc479eacc8252f98982375",
  measurementId: "G-0R0R52E261"
};const DOMAIN = 'nongki.ac.th';       // โดเมนโรงเรียน ('' = ทุกบัญชี Google ต้องแก้ rules และ .env ด้วย)
const THRESHOLD = 0.5;                   // ยิ่งต่ำยิ่งเข้มงวด
const MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.12/model';

const app = initializeApp(firebaseConfig), auth = getAuth(app), db = getFirestore(app);
const fns = getFunctions(app, 'asia-southeast1');
const $ = id => document.getElementById(id), main = $('main');
const BRAND = 'Shutter<b>Box</b>';
const cache = new Map(); let photosAll = null, modelsReady = false;
const hero = (t, sub) => `<section class="hero"><h2>${t}</h2><p>${sub}</p></section>`;
const login = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(e => alert(e.message));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
$('out').onclick = () => signOut(auth);
$('back').onclick = () => home();
$('lbx').onclick = () => $('lb').classList.remove('on');
$('faceBtn').onclick = () => $('file').click();
$('file').onchange = e => e.target.files[0] && faceSearch(e.target.files[0]);

onAuthStateChanged(auth, u => {
  ['out', 'faceBtn'].forEach(i => $(i).classList.toggle('hide', !u));
  if (!u) { $('title').innerHTML = BRAND; main.innerHTML = hero('ภาพแห่งความทรงจำ<br>ของชาวหนองกี่พิทยาคม', 'เข้าสู่ระบบด้วยบัญชีโรงเรียนเพื่อดูและดาวน์โหลดภาพกิจกรรม') + '<div class="center"><button class="p" id="l">เข้าสู่ระบบด้วย Google</button></div>'; $('l').onclick = login; return; }
  if (DOMAIN && !u.email.endsWith('@' + DOMAIN)) { main.innerHTML = '<p class="center">ต้องใช้บัญชีโรงเรียน</p>'; return signOut(auth); }
  home();
});

async function img(id, size) {                       // โหลดภาพผ่าน Function พร้อม ID token
  const k = id + size; if (cache.has(k)) return cache.get(k);
  const r = await fetch(`/api/image?id=${id}&size=${size}`, { headers: { Authorization: 'Bearer ' + await auth.currentUser.getIdToken() } });
  if (!r.ok) throw new Error(r.status);
  const url = URL.createObjectURL(await r.blob()); cache.set(k, url); return url;
}
const io = new IntersectionObserver(es => es.forEach(async e => {
  if (!e.isIntersecting) return; io.unobserve(e.target);
  try { e.target.onload = () => e.target.classList.add('in'); e.target.src = await img(e.target.dataset.id, 'thumb'); } catch {}
}), { rootMargin: '200px' });
const lazy = id => `<img class="ph" data-id="${id}" alt="">`;
const watch = () => main.querySelectorAll('img[data-id]').forEach(i => io.observe(i));

async function home() {
  $('back').classList.add('hide'); $('title').innerHTML = BRAND;
  main.innerHTML = '<p class="center muted">กำลังโหลด...</p>';
  const s = await getDocs(collection(db, 'activities'));
  const acts = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.name.localeCompare(a.name, 'th'));
  const groups = {};
  acts.forEach(a => (groups[a.year || 'อื่น ๆ'] ??= []).push(a));
  const fmt = iso => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  main.innerHTML = hero('กิจกรรมทั้งหมด', 'ภาพถ่ายโดยชุมนุมถ่ายภาพ โรงเรียนหนองกี่พิทยาคม')
    + Object.keys(groups).sort((a, b) => b.localeCompare(a, 'th', { numeric: true })).map(y =>
      `<section class="yr"><h3>${y}</h3><div class="grid acts">` + groups[y]
        .sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.name.localeCompare(b.name, 'th'))
        .map(a => `<div class="card act" data-a="${a.id}">${a.coverId ? lazy(a.coverId) : '<div class="ph"></div>'}<div class="cap"><span>${a.name}</span><small>${[fmt(a.date), a.count + ' ภาพ'].filter(Boolean).join(' · ')}</small></div></div>`).join('')
      + '</div></section>').join('')
    + (location.hash === '#admin' ? adminHtml(acts) : '');
  main.querySelectorAll('[data-a]').forEach(c => c.onclick = () => openActivity(c.dataset.a, acts.find(a => a.id === c.dataset.a).name));
  watch(); if (location.hash === '#admin') bindAdmin(acts);
}

async function loadPhotos() {
  if (!photosAll) photosAll = (await getDocs(collection(db, 'photos'))).docs.map(d => ({ id: d.id, ...d.data() }));
  return photosAll;
}
async function openActivity(id, name) {
  $('back').classList.remove('hide'); $('title').textContent = name;
  show((await loadPhotos()).filter(p => p.activityId === id));
}
function show(list) {
  main.innerHTML = list.length ? '<div class="grid">' + list.map(p => `<div class="card" data-p="${p.id}">${lazy(p.id)}</div>`).join('') + '</div>' : '<p class="center">ไม่พบภาพ</p>';
  main.querySelectorAll('[data-p]').forEach(c => c.onclick = () => openPhoto(c.dataset.p, list.find(p => p.id === c.dataset.p).name));
  watch();
}
async function openPhoto(id, name) {
  $('lb').classList.add('on'); $('lbImg').src = await img(id, 'mid');
  img(id, 'full').then(u => { $('lbImg').src = u; $('dl').href = u; $('dl').download = name; });
}

async function loadModels() {
  if (modelsReady) return;
  await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(MODELS), faceapi.nets.faceLandmark68Net.loadFromUri(MODELS), faceapi.nets.faceRecognitionNet.loadFromUri(MODELS)]);
  modelsReady = true;
}
const detect = el => faceapi.detectAllFaces(el, new faceapi.TinyFaceDetectorOptions({ inputSize: 512 })).withFaceLandmarks().withFaceDescriptors();
const dist = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0));

async function faceSearch(file) {
  $('back').classList.remove('hide'); $('title').textContent = 'ผลค้นหาด้วยใบหน้า';
  main.innerHTML = '<p class="center">กำลังวิเคราะห์ใบหน้า...</p>';
  await loadModels();
  const el = await faceapi.bufferToImage(file), found = await detect(el);   // รูปไม่ถูกส่งขึ้นเซิร์ฟเวอร์
  if (!found.length) return main.innerHTML = '<p class="center">ไม่พบใบหน้าในรูป ลองรูปที่เห็นหน้าชัดขึ้น</p>';
  const q = Array.from(found.sort((a, b) => b.detection.box.area - a.detection.box.area)[0].descriptor);
  const res = (await loadPhotos()).map(p => ({ p, d: Math.min(...(p.faces || []).map(f => dist(q, f.d)), 9) }))
    .filter(x => x.d < THRESHOLD).sort((a, b) => a.d - b.d).map(x => x.p);
  show(res);
}

// ---------- แอดมิน (เปิดด้วย /#admin) ----------
const UPLOAD_URL = `https://asia-southeast1-${firebaseConfig.projectId}.cloudfunctions.net/upload`;
const adminHtml = acts => {
  const years = [...new Set(acts.map(a => a.year).filter(Boolean))].sort().reverse();
  const opts = acts.slice().sort((a, b) => (b.year || '').localeCompare(a.year || '') || (b.date || '').localeCompare(a.date || ''))
    .map(a => `<option value="${a.id}">${a.year || ''} · ${a.name}</option>`).join('');
  return `<hr><h3>แอดมิน</h3>
<fieldset class="adm"><legend>1) สร้างกิจกรรมใหม่</legend>
<input id="nYear" list="yl" placeholder="ปี เช่น 2569" size="10"><datalist id="yl">${years.map(y => `<option value="${y}">`).join('')}</datalist>
<input id="nDate" type="date"><input id="nTitle" placeholder="ชื่อกิจกรรม" size="24"><button class="p" id="mk">สร้างโฟลเดอร์</button></fieldset>
<fieldset class="adm"><legend>2) อัปโหลดภาพ</legend>
<select id="upAct">${opts}</select><input type="file" id="upFiles" accept="image/*" multiple>
<label><input type="checkbox" id="upFace" checked> สร้างดัชนีใบหน้าอัตโนมัติ</label><button class="p" id="up">อัปโหลด</button></fieldset>
<fieldset class="adm"><legend>เครื่องมือ</legend><button class="p" id="sync">ซิงก์จาก Drive</button><button class="p" id="idx">สร้างดัชนีใบหน้าที่ค้าง</button></fieldset>
<p id="log" class="muted"></p>`;
};
function bindAdmin() {
  const log = t => $('log').textContent = t;
  const refresh = async (select, msg) => { photosAll = null; await home(); if (select) $('upAct').value = select; log(msg); };

  $('mk').onclick = async () => {
    const date = $('nDate').value, title = $('nTitle').value.trim();
    const year = $('nYear').value.trim() || (date ? String(+date.slice(0, 4) + 543) : '');
    if (!year || !title) return log('กรอกปีและชื่อกิจกรรมก่อน');
    log('กำลังสร้างโฟลเดอร์...');
    try { const r = await httpsCallable(fns, 'createActivity')({ year, title, date }); await refresh(r.data.id, `สร้าง "${r.data.name}" ในปี ${r.data.year} แล้ว เลือกไว้ให้อัปโหลดภาพต่อได้เลย`); }
    catch (e) { log(e.message); }
  };

  $('up').onclick = async () => {
    const files = [...$('upFiles').files], id = $('upAct').value, useFace = $('upFace').checked;
    if (!id || !files.length) return log('เลือกกิจกรรมและไฟล์ภาพก่อน');
    if (useFace) { log('กำลังโหลดโมเดลใบหน้า...'); await loadModels(); }
    let ok = 0, fail = 0;
    for (const [i, f] of files.entries()) {
      log(`กำลังอัปโหลด ${i + 1}/${files.length}: ${f.name}`);
      try {
        if (f.size > 30 * 1024 * 1024) throw new Error('ไฟล์ใหญ่เกิน 30 MB');
        let faces = null;
        if (useFace) { try { faces = (await detect(await faceapi.bufferToImage(f))).map(x => ({ d: Array.from(x.descriptor).map(v => +v.toFixed(4)) })); } catch (e) { console.warn(e); } }
        const r = await fetch(`${UPLOAD_URL}?activityId=${id}`, { method: 'POST', body: f, headers: {
          Authorization: 'Bearer ' + await auth.currentUser.getIdToken(), 'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(f.name), 'X-File-Type': f.type || 'image/jpeg' } });
        if (!r.ok) throw new Error(await r.text());
        const { id: pid } = await r.json();
        if (faces) await updateDoc(doc(db, 'photos', pid), { faces });
        ok++;
      } catch (e) { fail++; console.warn(f.name, e); }
    }
    await refresh(id, `เสร็จ: สำเร็จ ${ok} ภาพ${fail ? ` ล้มเหลว ${fail} ภาพ (ดูรายละเอียดใน Console)` : ''}`);
  };

  $('sync').onclick = async () => {
    log('กำลังซิงก์...');
    try { const r = await httpsCallable(fns, 'syncDrive')(); await refresh(null, `เสร็จ: ${r.data.years} ปี ${r.data.activities} กิจกรรม ${r.data.photos} ภาพ (ลบรายการเก่า ${r.data.removed})`); }
    catch (e) { log(e.message); }
  };

  $('idx').onclick = async () => {
    await loadModels(); const todo = (await loadPhotos()).filter(p => !p.faces); let n = 0;
    for (const p of todo) {
      try {
        const el = new Image(); el.src = await img(p.id, 'mid'); await el.decode();
        const faces = (await detect(el)).map(f => ({ d: Array.from(f.descriptor).map(x => +x.toFixed(4)) }));
        await updateDoc(doc(db, 'photos', p.id), { faces }); p.faces = faces;
      } catch (e) { console.warn(p.id, e); }
      log(`ทำแล้ว ${++n}/${todo.length}`);
    }
    log('สร้างดัชนีเสร็จ');
  };
}
