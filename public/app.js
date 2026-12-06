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
const DOMAIN = 'nongki.ac.th';                  // โดเมนโรงเรียน ('' = ทุกบัญชี Google ต้องแก้ rules และ .env ด้วย)
const ADMINS = ['nattapol@nongki.ac.th'];       // ใช้แสดงเมนูแอดมินเท่านั้น (ฝั่งเซิร์ฟเวอร์ตรวจสิทธิ์จริงจาก functions/.env) ให้ตรงกับ firestore.rules
const THRESHOLD = 0.5;                          // ยิ่งต่ำยิ่งเข้มงวด
const MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.12/model';
const UPLOAD_URL = `https://asia-southeast1-${firebaseConfig.projectId}.cloudfunctions.net/upload`;

const app = initializeApp(firebaseConfig), auth = getAuth(app), db = getFirestore(app), fns = getFunctions(app, 'asia-southeast1');
const $ = s => document.querySelector(s), main = $('#main'), go = h => { location.hash = h; };
const call = n => httpsCallable(fns, n);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const kb = b => (b / 1048576).toFixed(1) + ' MB';
const hue = a => [...a.id].reduce((s, c) => s + c.charCodeAt(0), 0) % 360;
const fmt = iso => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const S = { user: null, admin: false, acts: [], photos: null, list: [], li: 0, lk: 0, models: false, step: 1, sel: null, files: [], q: '', nw: false, run: false, ix: false };
const cache = new Map();

function toast(m) { const t = $('#t'); t.textContent = m; t.classList.add('on'); clearTimeout(t.k); t.k = setTimeout(() => t.classList.remove('on'), 3000); }
const login = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(e => toast(e.message));
const hero = (t, sub, s) => `<section class="hero${s ? ' s' : ''}"><h2>${t}</h2><p>${sub}</p></section>`;
const bar = x => `<div class="bar"><a class="btn line" href="#home">← กิจกรรมทั้งหมด</a>${x || ''}</div>`;

// ---------- PWA: ลงทะเบียน + แจ้งเมื่อมีเวอร์ชันใหม่ ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(reg => {
    const ask = w => { $('#upd').classList.remove('hide'); $('#updb').onclick = () => { S.upd = 1; w.postMessage('skip'); }; };
    if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w); }); });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (S.upd) location.reload(); });
}

// ---------- เข้าสู่ระบบ ----------
$('#out').onclick = () => signOut(auth);
$('#adm').onclick = () => go('manage');
$('#homeBtn').onclick = () => go('home');
$('#faceBtn').onclick = () => $('#file').click();
$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) faceSearch(f); };

onAuthStateChanged(auth, async u => {
  if (u && DOMAIN && !u.email.endsWith('@' + DOMAIN)) { main.innerHTML = '<p class="c">ต้องใช้บัญชีโรงเรียน</p>'; return signOut(auth); }
  S.user = u; S.admin = !!u && ADMINS.includes(u.email); S.photos = null;
  ['#out', '#faceBtn', '#homeBtn'].forEach(i => $(i).classList.toggle('hide', !u)); $('#adm').classList.toggle('hide', !S.admin);
  if (!u) return landing();
  main.innerHTML = '<div class="grid acts" style="margin-top:48px">' + '<div class="sk"></div>'.repeat(6) + '</div>';
  try { await loadActs(); } catch (e) { main.innerHTML = `<p class="c err">โหลดข้อมูลไม่สำเร็จ: ${esc(e.message)}</p>`; return; }
  route();
});
function landing() {
  main.innerHTML = hero('ภาพแห่งความทรงจำ<br>ของชาวหนองกี่พิทยาคม', 'เข้าสู่ระบบด้วยบัญชีโรงเรียนเพื่อดูและดาวน์โหลดภาพกิจกรรม') + '<div><button class="btn" id="l">เข้าสู่ระบบด้วย Google</button></div>';
  $('#l').onclick = login;
}
const loadActs = async () => { S.acts = (await getDocs(collection(db, 'activities'))).docs.map(d => ({ id: d.id, ...d.data() })); };
const loadPhotos = async () => { if (!S.photos) S.photos = (await getDocs(collection(db, 'photos'))).docs.map(d => ({ id: d.id, ...d.data() })); return S.photos; };

// ---------- เปลี่ยนหน้า (View Transitions ถ้าเบราว์เซอร์รองรับ) ----------
// ---------- เมนู: แถบเลื่อน + เปลี่ยนหน้า ----------
const nav = $('#nav'), pill = Object.assign(document.createElement('span'), { className: 'nav-pill' });
nav.prepend(pill);
function pillPlace(anim) {
  const t = nav.querySelector('.nav-item.on');
  if (!t || !t.offsetWidth) { pill.style.opacity = 0; return; }
  pill.classList.toggle('no-anim', !anim);
  pill.style.cssText += `;opacity:1;width:${t.offsetWidth}px;height:${t.offsetHeight}px;transform:translate(${t.offsetLeft}px,${t.offsetTop}px)`;
}
if (window.ResizeObserver) new ResizeObserver(() => pillPlace(false)).observe(nav);
function setNav() {
  const h = location.hash.slice(1) || 'home', r = h.startsWith('act-') ? 'home' : h;
  nav.querySelectorAll('.nav-item[data-r]').forEach(b => b.classList.toggle('on', b.dataset.r === r));
  pillPlace(true);
}
let prevH = '';
function route() {
  const h = location.hash.slice(1) || 'home';
  const cls = h.startsWith('act-') || h === 'face' ? 'view-fwd' : prevH.startsWith('act-') || prevH === 'face' ? 'view-back' : 'view-up';
  prevH = h; setNav(); draw();
  main.classList.remove('view-up', 'view-fwd', 'view-back'); void main.offsetWidth; main.classList.add(cls);
}
function draw() {
  const h = location.hash.slice(1) || 'home'; scrollTo(0, 0);
  if (!S.user) return landing();
  return h === 'manage' ? manage() : h === 'face' ? faceView() : h.startsWith('act-') ? act(h.slice(4)) : home();
}
addEventListener('hashchange', route);

// ---------- โหลดภาพผ่าน Function พร้อม ID token ----------
async function img(id, size) {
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

// ---------- หน้าผู้ใช้ ----------
function home() {
  main.innerHTML = hero('ภาพแห่งความทรงจำ<br>ของชาวหนองกี่พิทยาคม', 'คลังภาพกิจกรรม โดยชุมนุมถ่ายภาพ')
    + '<div class="row" style="margin-bottom:28px"><button class="btn" data-a="face">📸 ค้นหาภาพของฉันด้วยใบหน้า</button><input id="q" type="search" placeholder="ค้นหากิจกรรม" aria-label="ค้นหากิจกรรม"></div><div id="g"></div>';
  grid(''); $('#q').oninput = e => grid(e.target.value);
}
function grid(q) {
  q = q.trim(); const L = S.acts.filter(a => (a.name || '').includes(q)), Y = a => a.year || 'อื่น ๆ';
  const ys = [...new Set(L.map(Y))].sort((a, b) => b.localeCompare(a, 'th', { numeric: true }));
  $('#g').innerHTML = ys.map(y => `<section class="yr"><h3>${esc(y)}</h3><div class="grid acts">` + L.filter(a => Y(a) === y)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.name.localeCompare(b.name, 'th'))
    .map(a => `<a class="card act" href="#act-${a.id}">${a.coverId ? lazy(a.coverId) : '<div class="ph"></div>'}<div class="cap"><span>${esc(a.name)}</span><small>${[fmt(a.date), (a.count || 0) + ' ภาพ'].filter(Boolean).join(' · ')}</small></div></a>`).join('')
    + '</div></section>').join('') || '<p class="mut c">ไม่พบกิจกรรม</p>';
  watch();
}
const photos = list => list.length ? '<div class="grid">' + list.map((p, i) => `<div class="card" data-a="lb" data-i="${i}">${lazy(p.id)}</div>`).join('') + '</div>' : '<p class="mut c">ไม่พบภาพ</p>';
async function act(id) {
  const a = S.acts.find(x => x.id === id); if (!a) return go('home');
  const add = S.admin ? `<button class="btn" data-a="add" data-id="${a.id}">＋ เพิ่มภาพในกิจกรรมนี้</button>` : '';
  main.innerHTML = bar(add) + hero(esc(a.name), [fmt(a.date), 'กำลังโหลดภาพ...'].filter(Boolean).join(' · '), 1);
  const list = (await loadPhotos()).filter(p => p.activityId === id); if (location.hash !== '#act-' + id) return;
  S.list = list;
  main.innerHTML = bar(add) + hero(esc(a.name), [fmt(a.date), list.length + ' ภาพ'].filter(Boolean).join(' · '), 1) + photos(list); watch();
}

// ---------- ดูภาพเต็ม ----------
async function lb(i) {
  const n = S.list.length; if (!n) return; S.li = (i + n) % n; const p = S.list[S.li], k = ++S.lk, im = $('#lbImg'), d = $('#dl');
  $('#lb').classList.add('on'); $('#lbn').textContent = `${S.li + 1} / ${n}`; d.removeAttribute('href');
  im.classList.remove('swap'); void im.offsetWidth; im.classList.add('swap');
  try {
    im.src = await img(p.id, 'mid'); if (k !== S.lk) return;
    const u = await img(p.id, 'full'); if (k !== S.lk) return;
    im.src = u; d.href = u; d.download = p.name;
  } catch {}
}
addEventListener('keydown', e => { if (!$('#lb').classList.contains('on')) return; if (e.key === 'ArrowLeft') lb(S.li - 1); if (e.key === 'ArrowRight') lb(S.li + 1); if (e.key === 'Escape') $('#lb').classList.remove('on'); });
let tx = 0; $('#lb').addEventListener('touchstart', e => tx = e.touches[0].clientX, { passive: true });
$('#lb').addEventListener('touchend', e => { const d = e.changedTouches[0].clientX - tx; if (Math.abs(d) > 50) lb(S.li + (d < 0 ? 1 : -1)); });

// ---------- ค้นหาด้วยใบหน้า ----------
async function loadModels() {
  if (S.models) return;
  await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(MODELS), faceapi.nets.faceLandmark68Net.loadFromUri(MODELS), faceapi.nets.faceRecognitionNet.loadFromUri(MODELS)]);
  S.models = true;
}
const detect = el => faceapi.detectAllFaces(el, new faceapi.TinyFaceDetectorOptions({ inputSize: 512 })).withFaceLandmarks().withFaceDescriptors();
const dist = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0));
const descs = found => found.map(x => ({ d: Array.from(x.descriptor).map(v => +v.toFixed(4)) }));
async function faceSearch(file) {
  S.fv = { busy: 1 }; location.hash === '#face' ? faceView() : go('face');
  try {
    await loadModels();
    const found = await detect(await faceapi.bufferToImage(file));            // รูปไม่ถูกส่งขึ้นเซิร์ฟเวอร์
    if (!found.length) S.fv = { msg: 'ไม่พบใบหน้าในรูป ลองรูปที่เห็นหน้าชัดขึ้น' };
    else {
      const q = Array.from(found.sort((a, b) => b.detection.box.area - a.detection.box.area)[0].descriptor);
      S.fv = { list: (await loadPhotos()).map(p => ({ p, d: Math.min(...(p.faces || []).map(f => dist(q, f.d)), 9) })).filter(x => x.d < THRESHOLD).sort((a, b) => a.d - b.d).map(x => x.p) };
    }
  } catch (e) { S.fv = { msg: 'วิเคราะห์ไม่สำเร็จ: ' + e.message }; }
  if (location.hash === '#face') faceView();
}
function faceView() {
  const v = S.fv; if (!v) return home(); S.list = v.list || [];
  main.innerHTML = bar() + hero('ผลค้นหาด้วยใบหน้า', v.busy ? 'กำลังวิเคราะห์ใบหน้า...' : v.msg || `พบ ${v.list.length} ภาพ`, 1) + (v.list ? photos(v.list) : ''); watch();
}

// ---------- แอดมิน: จัดการภาพ (อัปโหลด 3 ขั้นตอน) ----------
function manage() {
  if (!S.admin) { main.innerHTML = hero('สำหรับแอดมินเท่านั้น', 'บัญชีนี้ไม่มีสิทธิ์จัดการภาพ', 1); return; }
  if (!S.sel) S.step = 1;
  const st = ['เลือกกิจกรรม', 'เลือกรูป', 'อัปโหลด'];
  main.innerHTML = hero('จัดการภาพ', 'เพิ่มภาพเข้ากิจกรรมได้ใน 3 ขั้นตอน', 1)
    + `<ol class="steps">${st.map((t, i) => `<li class="${S.step === i + 1 ? 'on' : S.step > i + 1 ? 'done' : ''}"><i>${S.step > i + 1 ? '✓' : i + 1}</i>${t}</li>`).join('')}</ol><div class="panel" id="p"></div>
<div class="panel"><b>เครื่องมือเสริม</b>
<div class="row" style="margin-top:12px"><div style="flex:1 1 240px"><div>ดึงรูปใหม่จาก Google Drive</div><small class="mut">ใช้เมื่อมีคนนำรูปไปใส่ใน Drive เอง</small></div><button class="btn line" data-a="sync">ดึงรูปใหม่</button></div>
<div class="row" style="margin-top:16px"><div style="flex:1 1 240px"><div id="fl">กำลังตรวจสถานะ...</div><progress id="fp" value="0" max="1"></progress></div><button class="btn line" data-a="idx">ประมวลผลที่เหลือ</button></div></div>`;
  [s1, s2, s3][S.step - 1](); faceStat();
}
async function faceStat() {
  try { const ph = await loadPhotos(), n = ph.length, d = ph.filter(p => p.faces).length, l = $('#fl'); if (!l) return;
    l.textContent = `พร้อมค้นหาด้วยใบหน้า ${d}/${n} ภาพ`; $('#fp').max = n || 1; $('#fp').value = d; } catch {}
}
function list() {
  const q = S.q.trim(), L = S.acts.filter(a => ((a.year || '') + a.name).includes(q)).sort((a, b) => (b.year || '').localeCompare(a.year || '') || (b.date || '').localeCompare(a.date || ''));
  $('#ls').innerHTML = L.map(a => `<button class="opt ${S.sel === a.id ? 'on' : ''}" data-a="pick" data-id="${a.id}"><span class="dot" style="background:hsl(${hue(a)} 40% 50%)"></span><b>${esc(a.name)}</b><small>${esc(a.year || '')} · ${a.count || 0} ภาพ</small></button>`).join('') || '<p class="mut">ไม่พบกิจกรรม ลองสร้างกิจกรรมใหม่</p>';
  $('#nx1').disabled = !S.sel;
}
function s1() {
  $('#p').innerHTML = `<div class="row"><input id="sq" type="search" placeholder="ค้นหากิจกรรมหรือปี" aria-label="ค้นหากิจกรรม" value="${esc(S.q)}"><button class="btn line" data-a="new">＋ กิจกรรมใหม่</button></div>
${S.nw ? `<div class="row" style="margin-top:10px"><input id="nt" placeholder="ชื่อกิจกรรม เช่น กีฬาสี"><input id="nd" type="date" aria-label="วันที่จัดกิจกรรม"><input id="ny" style="flex:0 1 110px" placeholder="ปี พ.ศ." aria-label="ปี พ.ศ." value="${new Date().getFullYear() + 543}"><button class="btn" data-a="mk">สร้างกิจกรรม</button></div>` : ''}
<div class="list" id="ls"></div><div class="foot"><span></span><button class="btn" id="nx1" data-a="to2">ถัดไป: เลือกรูป</button></div>`;
  list(); $('#sq').oninput = e => { S.q = e.target.value; list(); };
}
const addFiles = fs => { [...fs].forEach(f => { if (!f.type.startsWith('image/')) return; if (f.size > 30 * 1048576) return toast(f.name + ' ใหญ่เกิน 30 MB'); S.files.push({ f, url: URL.createObjectURL(f), st: 'wait', p: 0 }); }); th(); };
function th() {
  $('#th').innerHTML = S.files.slice(0, 80).map((x, i) => `<div><img src="${x.url}" alt=""><button data-a="rm" data-id="${i}" aria-label="เอารูปออก">✕</button></div>`).join('');
  const n = S.files.length; $('#nx').disabled = !n; $('#nx').textContent = n ? `อัปโหลด ${n} รูป` : 'เลือกรูปก่อน';
  $('#sm').textContent = n ? `เลือกแล้ว ${n} รูป · ${kb(S.files.reduce((s, x) => s + x.f.size, 0))}` : '';
}
function s2() {
  const a = S.acts.find(x => x.id === S.sel);
  $('#p').innerHTML = `<p style="margin:0">กิจกรรม: <b>${esc(a.name)}</b> <a href="#" data-a="to1">เปลี่ยน</a></p>
<label class="drop" id="dz"><input type="file" id="fi" accept="image/*" multiple hidden><b>ลากรูปมาวางที่นี่</b><span>หรือกดเพื่อเลือกไฟล์ (ไม่เกิน 30 MB ต่อรูป)</span></label>
<p class="mut" id="sm" style="margin:10px 0 0"></p><div class="th" id="th"></div>
<div class="foot"><button class="btn line" data-a="to1">← ย้อนกลับ</button><button class="btn" id="nx" data-a="to3">เลือกรูปก่อน</button></div>`;
  const dz = $('#dz'); dz.ondragover = e => { e.preventDefault(); dz.classList.add('on'); }; dz.ondragleave = () => dz.classList.remove('on');
  dz.ondrop = e => { e.preventDefault(); dz.classList.remove('on'); addFiles(e.dataTransfer.files); };
  $('#fi').onchange = e => { addFiles(e.target.files); e.target.value = ''; }; th();
}
let sq = 0; const s3q = () => sq || (sq = requestAnimationFrame(() => { sq = 0; s3(); }));
function s3() {
  if (!$('#p') || S.step !== 3) return;
  const F = S.files, ok = F.filter(x => x.st === 'ok').length, er = F.filter(x => x.st === 'err').length, done = ok === F.length, sc = $('#fls')?.scrollTop || 0;
  $('#p').innerHTML = `<p style="margin:0 0 8px"><b>${esc(S.acts.find(a => a.id === S.sel).name)}</b> · ${done ? 'อัปโหลดครบแล้ว 🎉' : `กำลังอัปโหลด ${ok}/${F.length}`}</p><progress value="${ok}" max="${F.length}"></progress>
<p class="mut" style="font-size:14px">${done ? '<span class="ok">✓</span> สร้างดัชนีใบหน้าให้อัตโนมัติแล้ว' : S.prep ? 'กำลังเตรียมระบบจดจำใบหน้า...' : 'ระบบจะสร้างดัชนีใบหน้าให้เอง กรุณาเปิดหน้านี้ไว้จนเสร็จ'}</p>
<div id="fls" style="max-height:320px;overflow:auto">${F.map(x => `<div class="fr"><span>${esc(x.f.name)}</span><span class="mut">${kb(x.f.size)}</span>${x.st === 'up' ? `<progress value="${x.p}" max="100"></progress>` : x.st === 'ok' ? '<span class="ok">✓</span>' : x.st === 'err' ? `<span class="err" title="${esc(x.err)}">✕ ล้มเหลว</span>` : '<span class="mut">รอคิว</span>'}</div>`).join('')}</div>
<div class="foot">${done ? '<button class="btn line" data-a="more">อัปโหลดเพิ่ม</button><a class="btn" href="#act-' + S.sel + '">ดูอัลบั้ม</a>' : er && !S.run ? `<span class="err">${er} รูปอัปโหลดไม่สำเร็จ (เอาเมาส์ชี้ที่ ✕ เพื่อดูสาเหตุ)</span><button class="btn" data-a="retry">ลองใหม่เฉพาะรูปที่ล้มเหลว</button>` : ''}</div>`;
  if (sc) $('#fls').scrollTop = sc;
}
async function post(x, onp) {
  const tk = await auth.currentUser.getIdToken();
  return new Promise((res, rej) => {
    const r = new XMLHttpRequest(); r.open('POST', `${UPLOAD_URL}?activityId=${S.sel}`);
    r.setRequestHeader('Authorization', 'Bearer ' + tk); r.setRequestHeader('Content-Type', 'application/octet-stream');
    r.setRequestHeader('X-File-Name', encodeURIComponent(x.f.name)); r.setRequestHeader('X-File-Type', x.f.type || 'image/jpeg');
    r.upload.onprogress = e => e.lengthComputable && onp(Math.round(e.loaded / e.total * 100));
    r.onload = () => r.status < 300 ? res(JSON.parse(r.responseText)) : rej(new Error(r.responseText || r.status));
    r.onerror = () => rej(new Error('เครือข่ายขัดข้อง')); r.send(x.f);
  });
}
async function run() {
  if (S.run) return; S.run = true; S.prep = true; s3();
  try { await loadModels(); } catch (e) { console.warn(e); } S.prep = false;
  for (const x of S.files) {
    if (x.st === 'ok') continue; x.st = 'up'; x.p = 0; x.err = ''; s3();
    try {
      let faces = null; try { faces = descs(await detect(await faceapi.bufferToImage(x.f))); } catch (e) { console.warn(e); }
      const { id } = await post(x, p => { x.p = p; s3q(); });
      if (faces) await updateDoc(doc(db, 'photos', id), { faces });
      x.st = 'ok';
    } catch (e) { x.st = 'err'; x.err = e.message; }
    s3();
  }
  S.run = false; S.photos = null; try { await loadActs(); } catch {} s3();
}

// ---------- คลิกทั้งหมด ----------
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b) return; const k = b.dataset.a, id = b.dataset.id;
  if (k === 'face') $('#file').click();
  else if (k === 'lb') lb(+b.dataset.i); else if (k === 'prev') lb(S.li - 1); else if (k === 'next') lb(S.li + 1);
  else if (k === 'lbx') $('#lb').classList.remove('on');
  else if (k === 'add') { S.sel = id; S.step = 2; S.files = []; go('manage'); }
  else if (k === 'pick') { S.sel = id; list(); }
  else if (k === 'new') { S.nw = !S.nw; s1(); }
  else if (k === 'mk') {
    const t = $('#nt').value.trim(), d = $('#nd').value, y = d ? String(+d.slice(0, 4) + 543) : $('#ny').value.trim();
    if (!t || !/^\d{4}$/.test(y)) return toast('กรอกชื่อกิจกรรมและปี (4 หลัก) ก่อน');
    b.disabled = true;
    try { const r = (await call('createActivity')({ year: y, title: t, date: d })).data; await loadActs(); S.sel = r.id; S.nw = false; S.q = ''; s1(); toast('สร้างกิจกรรมแล้ว และเลือกไว้ให้เรียบร้อย'); }
    catch (er) { b.disabled = false; toast(er.message); }
  }
  else if (k === 'to1') { e.preventDefault(); S.step = 1; manage(); }
  else if (k === 'to2') { S.step = 2; manage(); }
  else if (k === 'to3') { S.step = 3; manage(); run(); }
  else if (k === 'rm') { URL.revokeObjectURL(S.files[+id].url); S.files.splice(+id, 1); th(); }
  else if (k === 'retry') { S.files.forEach(f => f.st === 'err' && (f.st = 'wait')); run(); }
  else if (k === 'more') { S.files = []; S.step = 2; manage(); }
  else if (k === 'sync') {
    b.disabled = true; toast('กำลังดึงรูปจาก Google Drive...');
    try { const r = (await call('syncDrive')()).data; S.photos = null; await loadActs(); toast(`เสร็จแล้ว: ${r.activities} กิจกรรม ${r.photos} ภาพ` + (r.removed ? ` (ลบรายการเก่า ${r.removed})` : '')); if (location.hash === '#manage') manage(); }
    catch (er) { toast(er.message); } b.disabled = false;
  }
  else if (k === 'idx') {
    if (S.ix) return; S.ix = true;
    try {
      await loadModels(); const todo = (await loadPhotos()).filter(p => !p.faces); let n = 0;
      if (!todo.length) toast('ประมวลผลใบหน้าครบทุกภาพแล้ว');
      for (const p of todo) {
        try { const el = new Image(); el.src = await img(p.id, 'mid'); await el.decode(); const faces = descs(await detect(el)); await updateDoc(doc(db, 'photos', p.id), { faces }); p.faces = faces; }
        catch (er) { console.warn(p.id, er); }
        const l = $('#fl'); n++; if (l) { l.textContent = `กำลังประมวลผล ${n}/${todo.length}`; $('#fp').max = todo.length; $('#fp').value = n; }
      }
      if (todo.length) toast('สร้างดัชนีใบหน้าเสร็จแล้ว');
    } catch (er) { toast(er.message); }
    S.ix = false; faceStat();
  }
});
