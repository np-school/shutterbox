import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { getFirestore, collection, getDocs, doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js';

const firebaseConfig = {
  apiKey: "AIzaSyD4s6XFH4aTJqQ3m-LW2nKHQOV3YWLCzGQ",
  authDomain: "shutterbox-np.firebaseapp.com",
  projectId: "shutterbox-np",
  storageBucket: "shutterbox-np.firebasestorage.app",
  messagingSenderId: "50446743728",
  appId: "1:50446743728:web:fc479eacc8252f98982375",
  measurementId: "G-0R0R52E261"
};
const DOMAIN = 'nongki.ac.th';       // โดเมนโรงเรียน ('' = ทุกบัญชี Google ต้องแก้ rules และ .env ด้วย)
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
  main.innerHTML = hero('กิจกรรมทั้งหมด', 'ภาพถ่ายโดยชุมนุมถ่ายภาพ โรงเรียนหนองกี่พิทยาคม') + '<div class="grid acts">' + acts.map(a => `<div class="card act" data-a="${a.id}">${a.coverId ? lazy(a.coverId) : '<div class="ph"></div>'}<div class="cap"><span>${a.name}</span><small>${a.count} ภาพ</small></div></div>`).join('') + '</div>'
    + (location.hash === '#admin' ? adminHtml() : '');
  main.querySelectorAll('[data-a]').forEach(c => c.onclick = () => openActivity(c.dataset.a, acts.find(a => a.id === c.dataset.a).name));
  watch(); if (location.hash === '#admin') bindAdmin();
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
const adminHtml = () => '<hr><h3>แอดมิน</h3><button class="p" id="sync">1) ซิงก์รายชื่อภาพจาก Drive</button> <button class="p" id="idx">2) สร้างดัชนีใบหน้า</button><p id="log"></p>';
function bindAdmin() {
  const log = t => $('log').textContent = t;
  $('sync').onclick = async () => { log('กำลังซิงก์...'); try { const r = await httpsCallable(fns, 'syncDrive')(); photosAll = null; log(`เสร็จ: ${r.data.activities} กิจกรรม ${r.data.photos} ภาพ`); } catch (e) { log(e.message); } };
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
