import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { getFirestore, collection, getDocs, getDoc, setDoc, deleteDoc, serverTimestamp, doc, updateDoc, writeBatch, query, where, orderBy, Timestamp, deleteField, documentId } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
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
const THRESHOLD = 0.45;                         // ยิ่งต่ำยิ่งเข้มงวด (โมเดลนี้แม่นน้อยลงกับใบหน้าเด็ก/ชาวเอเชีย จึงใช้เกณฑ์เข้มกว่าค่ามาตรฐาน 0.6)
const MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.12/model';
const UPLOAD_URL = `https://asia-southeast1-${firebaseConfig.projectId}.cloudfunctions.net/upload`;

const app = initializeApp(firebaseConfig), auth = getAuth(app), db = getFirestore(app), fns = getFunctions(app, 'asia-southeast1');
const $ = s => document.querySelector(s), main = $('#main'), go = h => { location.hash = h; };
// เรียก Cloud Function · เมื่อเรียกฟังก์ชันที่แก้ข้อมูลสำเร็จ ล้างแคชรายการอัลบั้ม (ดู loadActs) เพื่อไม่ให้เห็นข้อมูลเก่า
const call = n => { const f = httpsCallable(fns, n, /^(syncDrive|deletePhotos|movePhotos|deleteActivity|updateActivity)$/.test(n) ? { timeout: 540000 } : undefined);   // ค่าเริ่มต้น 70 วินาทีสั้นเกินสำหรับงานหนัก (ขึ้น deadline-exceeded ทั้งที่ฟังก์ชันยังทำงานอยู่)
   return async (...a) => { const r = await f(...a); if (!/^(videoUrl|listPhotographers)$/.test(n)) actsDrop(); return r; }; };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const kb = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(1) + ' MB';
const hue = a => [...a.id].reduce((s, c) => s + c.charCodeAt(0), 0) % 360;
const fmt = iso => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const MS = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const pd = iso => { const [y, m, d] = iso.split('-').map(Number); return { y: y + 543, m, d }; };
// วันที่ของกิจกรรม: วันเดียว "6 ธ.ค. 2569" · หลายวัน "2-4 ธ.ค. 2569" · ข้ามเดือน "30 พ.ย. - 2 ธ.ค. 2569"
const fmtR = a => {
  if (!a || !a.date) return '';
  const s = pd(a.date); if (!a.dateEnd || a.dateEnd <= a.date) return `${s.d} ${MS[s.m]} ${s.y}`;
  const e = pd(a.dateEnd);
  return s.y !== e.y ? `${s.d} ${MS[s.m]} ${s.y} – ${e.d} ${MS[e.m]} ${e.y}` : s.m !== e.m ? `${s.d} ${MS[s.m]} – ${e.d} ${MS[e.m]} ${e.y}` : `${s.d}–${e.d} ${MS[s.m]} ${s.y}`;
};
const S = { cal: { y: new Date().getFullYear(), m: new Date().getMonth(), sel: '', end: '', open: false }, user: null, admin: false, acts: [], photos: null, list: [], li: 0, lk: 0, models: false, step: 1, sel: null, files: [], q: '', nw: false, run: false, ix: false };
const cache = new Map(), inflight = new Map(), BIG = new Set();   // cache ภาพ (blob URL) · คำขอที่กำลังโหลด · คิว LRU ของภาพขนาด mid/full
const debounce = (f, ms = 140) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
S.prof = new Map();   // โปรไฟล์ที่ตั้งเอง profiles/{อีเมล} = { name, photo } ใช้แทนชื่อ/รูปจาก Google ทุกที่ที่แสดงช่างภาพ
const pf = x => { const p = S.prof.get(x.email); return p && (p.name || p.photo) ? { ...x, name: p.name || x.name, photo: p.photo || x.photo } : x; };
const shown = p => !p.hidden;                                   // ภาพที่เจ้าหน้าที่ซ่อนไว้ ผู้ใช้ทั่วไปจะไม่เห็น
const pday = p => p.day === 'all' ? '' : p.day || (p.createdTime ? new Date(p.createdTime).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }) : '');   // p.day = วันที่ระบุเองตอนอัปโหลด ('all' = รวมทั้งหมด ไม่แยกวัน)

// ---------- อนิเมชันกดปุ่ม/สลับแท็บ แบบลูกบอลเด้งดึ๋ง ----------
const REDUCE = matchMedia('(prefers-reduced-motion:reduce)');
const BOING = '.btn,.seg button,.nav-item,.hbtn,.opt,.roll,.cal-g button,.th button,.dtabs a,.dtabs button';
// เด้งแบบค่อยๆ คลาย (แต่ละช่วงมี easing ของตัวเอง ไม่กระตุกเป็นเส้นตรง) ใช้ Web Animations จึงไม่ต้อง reflow หน้าทั้งหน้า
const BOING_KF = [
  { transform: 'scale(1.05,.92)', easing: 'cubic-bezier(.2,.7,.3,1)' },
  { transform: 'scale(.97,1.05)', offset: .3, easing: 'ease-in-out' },
  { transform: 'scale(1.015,.985)', offset: .58, easing: 'ease-in-out' },
  { transform: 'scale(.997,1.003)', offset: .8, easing: 'ease-out' },
  { transform: 'none' }
];
function boing(el) {
  if (!el || !el.animate || REDUCE.matches) return;
  el.getAnimations().forEach(a => { if (a.id === 'boing') a.cancel(); });
  el.animate(BOING_KF, { duration: 520, id: 'boing' });
}
// คลิกด้วยเมาส์/นิ้ว: CSS (:active + สปริงตอนปล่อย) จัดการให้แล้ว · JS เด้งให้เฉพาะตอนกดด้วยคีย์บอร์ด (e.detail = 0)
document.addEventListener('click', e => { if (e.detail) return; const t = e.target.closest(BOING); if (t && !t.disabled) boing(t); }, true);
document.addEventListener('touchstart', () => {}, { passive: true });   // ให้ :active ทำงานบน iOS Safari

// v25-begin ---------- แท็บทุกชุด (วันในอัลบั้ม · ตั้งค่า · เรียงลำดับ · วันตอนอัปโหลด) เลื่อนแถบสีเหมือนเมนูหลัก + เปลี่ยนเฉพาะเนื้อหา ไม่วาดทั้งหน้า ----------
const tabRO = window.ResizeObserver ? new ResizeObserver(es => { const s = new Set(); es.forEach(e => { const b = e.target.closest('.dtabs,.seg'); if (b && b.isConnected) s.add(b); }); s.forEach(b => tabPill(b, false)); }) : null;
function tabPill(bar, anim) {   // anim=false: วางตำแหน่งทันที (วาดครั้งแรก/ปรับขนาด) · anim=true: เลื่อนด้วยสปริงเดียวกับเมนูหลัก
  if (!bar) return;
  let p = bar.querySelector(':scope>.tab-pill');
  if (!p) {
    p = document.createElement('span'); p.className = 'tab-pill no-anim'; bar.append(p); bar.classList.add('pl'); anim = false;
    if (tabRO) { tabRO.observe(bar); [...bar.children].forEach(c => c !== p && tabRO.observe(c)); }   // ฟอนต์โหลดเสร็จ/หมุนจอ แล้วขนาดปุ่มเปลี่ยน แถบต้องตามไปด้วย
  }
  const t = bar.querySelector(':scope>.on');
  if (!t || !t.offsetWidth) { p.style.opacity = 0; return; }
  p.classList.toggle('no-anim', !anim || REDUCE.matches);
  Object.assign(p.style, { opacity: 1, width: t.offsetWidth + 'px', height: t.offsetHeight + 'px', transform: `translate(${t.offsetLeft}px,${t.offsetTop}px)` });
  if (bar.scrollWidth > bar.clientWidth + 1) bar.scrollTo({ left: Math.max(0, t.offsetLeft - (bar.clientWidth - t.offsetWidth) / 2), behavior: anim && !REDUCE.matches ? 'smooth' : 'auto' });   // แท็บยาวเลื่อนได้: พาแท็บที่เลือกมาไว้กลาง
}
const pills = (root = main) => root.querySelectorAll('.dtabs,.seg').forEach(b => tabPill(b, false));
if (document.fonts?.ready) document.fonts.ready.then(() => pills());
function enter(el, dir = 0) {   // เนื้อหาใหม่สไลด์+เฟดเข้าตามทิศของแท็บ (Web Animations เหมือนอนิเมชันเปลี่ยนหน้า)
  if (!el || REDUCE.matches || !el.animate) return;
  el.getAnimations().forEach(a => a.id === 'tabin' && a.cancel());
  el.classList.add('nr'); clearTimeout(el._nr); el._nr = setTimeout(() => el.classList.remove('nr'), 340);   // ระหว่างนี้ไม่ให้การ์ดเด้งซ้ำทีละใบ
  el.animate([{ opacity: 0, transform: `translateX(${dir * 26}px)` }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.22,.8,.2,1)', id: 'tabin' });
}
const swapPane = (el, html, dir) => { el.innerHTML = html; enter(el, dir); };
// v25-end
function toast(m) { const t = $('#t'); t.textContent = m; t.classList.add('on'); clearTimeout(t.k); t.k = setTimeout(() => t.classList.remove('on'), 3000); }
const login = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(e => toast(e.message));
const hero = (t, sub, s) => `<section class="hero${s ? ' s' : ''}"><h2>${t}</h2><p>${sub}</p></section>`;
const bar = x => `<div class="bar"><a class="btn line" href="#activities">← กิจกรรมทั้งหมด</a>${x || ''}</div>`;

// ---------- PWA: ลงทะเบียน + แจ้งเมื่อมีเวอร์ชันใหม่ ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(reg => {
    const ask = w => { const u = $('#upd'), b = $('#updb'); if (!u || !b) return; u.classList.remove('hide'); b.onclick = () => { S.upd = 1; w.postMessage('skip'); }; };
    if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w); }); });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (S.upd) location.reload(); });
}

// ---------- เข้าสู่ระบบ ----------
const outBtn = $('#out'); if (outBtn) outBtn.onclick = () => signOut(auth);
$('#file').onchange = $('#cam').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) faceSearch(f); };

let authRun = 0;   // v43: กันผลของรอบเก่าทับรอบใหม่ (เช่น token เก่าหมดอายุแล้วถูกล็อกเอาต์เอง ทำให้ onAuthStateChanged ทำงาน 2 รอบ)
onAuthStateChanged(auth, async u => {
  const my = ++authRun;
  if (u && DOMAIN && !u.email.endsWith('@' + DOMAIN)) { main.innerHTML = '<p class="c">ต้องใช้บัญชีโรงเรียน</p>'; return signOut(auth); }
  S.user = u; S.admin = !!u && ADMINS.includes(u.email); S.ph = new Map(); S.fv = null; S.pgData = null; if (!u) { faceClear(); S.me = false; actsDrop(); profDrop(); } else meRefresh();
  if (u && !S.admin) { try { S.admin = (await getDoc(doc(db, 'staff', u.email))).exists(); } catch {} }
  if (my !== authRun) return;
  if (u) {   // บันทึก lastSeen วันละครั้งต่อเครื่อง (เดิมเขียนทุกครั้งที่เปิดหน้าเว็บ = กินโควต้าเขียน)
    const k = 'seen:' + u.uid, day = new Date().toDateString(); let skip = false; try { skip = localStorage.getItem(k) === day; } catch {}
    if (!skip) setDoc(doc(db, 'users', u.uid), { email: u.email, name: u.displayName || '', photo: u.photoURL || '', lastSeen: serverTimestamp() }, { merge: true }).then(() => { try { localStorage.setItem(k, day); } catch {} }).catch(() => {});
  }
  ['#homeBtn', '#actBtn', '#pgBtn'].forEach(i => $(i).classList.toggle('hide', !u)); ['#adm', '#set'].forEach(i => $(i).classList.toggle('hide', !S.admin)); $('#out').classList.toggle('hide', !u || S.admin);
  main.innerHTML = '<div class="grid acts" style="margin-top:48px">' + '<div class="sk"></div>'.repeat(6) + '</div>';
  try { await loadActs(); } catch (e) { if (my !== authRun) return; main.innerHTML = `<p class="c err">โหลดข้อมูลไม่สำเร็จ: ${esc(e.message)}</p><p class="c"><button class="btn line" id="rt">ลองใหม่</button></p>`; $('#rt').onclick = () => location.reload(); return; }
  if (my !== authRun) return;
  $('#adm').classList.toggle('hide', !S.user || !(S.admin || S.acts.some(canUp)));   // ผู้ที่ได้รับอนุญาตเพิ่มภาพ (ไม่ใช่แอดมิน) เห็นเมนูจัดการด้วย
  route();
});
function landing() { /* ไม่ใช้แล้ว — ผู้ที่ไม่ login เห็นหน้า home พร้อมอัลบัม public */ }
// สิทธิ์เพิ่มภาพของผู้ใช้ปัจจุบันในอัลบั้ม a (ต้องตรงกับ canUpload ใน functions/index.js — ฝั่งเซิร์ฟเวอร์ตรวจจริงอีกชั้น)
const canUp = a => !!a && (S.admin || (!!S.user && a.memberUpload === true
  && (a.access === 'private' ? (a.allowedEmails || []).includes((S.user.email || '').toLowerCase()) : (a.access || 'members') === 'members')));
// ประหยัดโควต้าอ่าน Firestore: จำรายการอัลบั้ม+โปรไฟล์ไว้ในเครื่อง 10 นาที (เดิมอ่านทุกอัลบั้มทุกครั้งที่เปิดหน้าเว็บ) · force = โหลดสดจากเซิร์ฟเวอร์
const ACTS_TTL = 10 * 60 * 1000, actsKey = () => 'sbx-acts:' + (S.user ? S.user.uid : 'anon');
function actsDrop() { try { Object.keys(localStorage).filter(k => k.startsWith('sbx-acts:')).forEach(k => localStorage.removeItem(k)); } catch {} }
// v67: โปรไฟล์ดึงเฉพาะเอกสารที่เปลี่ยนตั้งแต่ครั้งก่อน (where at > ล่าสุด) แทนการอ่านทั้งคอลเลกชันซ้ำ · เก็บแยกจากแคชอัลบั้ม (call() ล้างแคชอัลบั้มทุกครั้งที่เรียกฟังก์ชัน) · อ่านเต็มรอบใหม่ทุก 24 ชม. กันข้อมูลคลาดเคลื่อน
const PF_FULL = 24 * 3600 * 1000, profKey = () => 'sbx-prof:' + (S.user ? S.user.uid : 'anon');
const profRead = () => { try { return JSON.parse(localStorage.getItem(profKey()) || 'null'); } catch { return null; } };
function profDrop() { try { Object.keys(localStorage).filter(k => k.startsWith('sbx-prof:')).forEach(k => localStorage.removeItem(k)); } catch {} }
const pfSince = arr => {   // เวลา at ล่าสุดในแคช (รองรับทั้ง Timestamp จริงและที่ผ่าน JSON มา) · ไม่มีเลย = null
  let s = -1, n = 0;
  arr.forEach(([, d]) => { const t = d && d.at; if (t && Number.isFinite(t.seconds) && (t.seconds > s || (t.seconds === s && (t.nanoseconds || 0) > n))) { s = t.seconds; n = t.nanoseconds || 0; } });
  return s < 0 ? null : new Timestamp(s, n);
};
async function fetchProfiles() {
  const key = profKey(), old = profRead(), base = old && Array.isArray(old.p) && Date.now() - (old.pf || 0) < PF_FULL ? old.p : null, since = base && pfSince(base);
  let m, pf;
  if (since) { m = new Map(base); (await getDocs(query(collection(db, 'profiles'), where('at', '>', since)))).docs.forEach(d => m.set(d.id, d.data())); pf = old.pf; }
  else { m = new Map((await getDocs(collection(db, 'profiles'))).docs.map(d => [d.id, d.data()])); pf = Date.now(); }
  try { localStorage.setItem(key, JSON.stringify({ pf, p: [...m] })); } catch {}
  return m;
}
const loadActs = async force => {
  if (!force) { try { const c = JSON.parse(localStorage.getItem(actsKey()) || 'null'); if (c && Date.now() - c.t < ACTS_TTL && Array.isArray(c.a)) { const pc = S.user ? profRead() : null, pp = pc && Array.isArray(pc.p) ? pc.p : c.p; if (!S.user || pp) { S.acts = c.a; if (pp) S.prof = new Map(pp); return; } } } catch {} }
  // ถ้าไม่ login: โหลดเฉพาะอัลบัม public (Firestore rules เปิดให้อ่านได้โดยไม่ต้อง auth)
  // ถ้า login: ให้ฟังก์ชัน listActivities กรองตามสิทธิ์ (rules ไม่กรองผล query ให้) · fresh = ข้ามแคชฝั่งเซิร์ฟเวอร์ (หลังแอดมินแก้ข้อมูลต้องเห็นผลทันที)
  const who = S.user ? S.user.uid : '';
  const actQ = S.user
    ? call('listActivities')({ fresh: !!force }).then(r => r.data.items)
    : getDocs(query(collection(db, 'activities'), where('access', '==', 'public'))).then(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
  const [a, p] = await Promise.all([actQ, S.user ? fetchProfiles().catch(() => null) : Promise.resolve(null)]);
  if ((S.user ? S.user.uid : '') !== who) return;   // ผู้ใช้เปลี่ยนระหว่างรอ: ทิ้งผลรอบเก่า
  S.acts = a; if (p) S.prof = p;
  try { localStorage.setItem(actsKey(), JSON.stringify({ t: Date.now(), a: S.acts })); } catch {}
};
// โหลดภาพรายอัลบั้ม (ไม่โหลดทั้งคลัง) — อ่านเฉพาะภาพของกิจกรรมที่เปิด และจำไว้ตลอดเซสชัน
const loadAlbum = async (id, force) => { const M = (S.ph ||= new Map()); if (force || !M.has(id)) M.set(id, (await getDocs(query(collection(db, 'photos'), where('activityId', '==', id)))).docs.map(d => ({ id: d.id, ...d.data() }))); return M.get(id); };

// ---------- เปลี่ยนหน้า (View Transitions ถ้าเบราว์เซอร์รองรับ) ----------
// ---------- เมนู: แถบเลื่อน + เปลี่ยนหน้า ----------
const nav = $('#nav'), pill = Object.assign(document.createElement('span'), { className: 'nav-pill' });
nav.prepend(pill);
function pillPlace(anim) {
  const t = nav.querySelector('.nav-item.on');
  if (!t || !t.offsetWidth) { pill.style.opacity = 0; return; }
  pill.classList.toggle('no-anim', !anim);
  Object.assign(pill.style, { opacity: 1, width: t.offsetWidth + 'px', height: t.offsetHeight + 'px', transform: `translate(${t.offsetLeft}px,${t.offsetTop}px)` });
}
if (window.ResizeObserver) new ResizeObserver(() => pillPlace(false)).observe(nav);
const subPg = h => h.startsWith('act-') || h.startsWith('pg-') || h === 'face';   // หน้าย่อยที่ให้เมนู "กิจกรรม" ค้างไว้
function setNav() {
  const h = location.hash.slice(1) || 'home', r = h.startsWith('pg-') ? 'photographers' : subPg(h) ? 'activities' : h;
  nav.querySelectorAll('.nav-item[data-r]').forEach(b => b.classList.toggle('on', b.dataset.r === r));
  pillPlace(true);
}
let prevH = '';
const scrolls = new Map();   // จำตำแหน่งเลื่อนของแต่ละหน้า เพื่อกด "กลับ" แล้วอยู่ตำแหน่งเดิม
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
const baseH = h => h.split('~')[0];
const ENTER = {
  up: [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
  fwd: [{ opacity: 0, transform: 'translateX(28px)' }, { opacity: 1, transform: 'none' }],
  back: [{ opacity: 0, transform: 'translateX(-28px)' }, { opacity: 1, transform: 'none' }],
  fade: [{ opacity: 0 }, { opacity: 1 }]
};
let enterAnim = null;
function fadeMain(cls) {   // อนิเมชันเข้าของหน้า (Web Animations: ไม่ต้องสลับคลาส/บังคับ reflow)
  if (enterAnim) { enterAnim.cancel(); enterAnim = null; }
  if (REDUCE.matches || !main.animate) return;
  enterAnim = main.animate(ENTER[cls], { duration: cls === 'fade' ? 180 : 280, easing: 'cubic-bezier(.22,.8,.2,1)' });
}
function route() {
  const h = location.hash.slice(1) || 'home';
  if (prevH) scrolls.set(prevH, scrollY);
  // สลับแท็บวันในอัลบั้มเดียวกัน = แค่เฟด · เข้าหน้าย่อย = สไลด์เข้า · ย้อนกลับ = สไลด์กลับ + คืนตำแหน่งเลื่อน
  const cls = prevH && baseH(h) === baseH(prevH) ? 'fade' : subPg(h) ? 'fwd' : subPg(prevH) ? 'back' : 'up';
  if (cls === 'fade' && albumSwap(h)) { prevH = h; return; }   // v25: สลับแท็บวันในอัลบั้มเดิม ไม่วาดทั้งหน้า ไม่เด้งขึ้นบน
  const y = cls === 'back' ? scrolls.get(h) || 0 : 0;
  prevH = h; setNav(); draw(); scrollTo(0, y); fadeMain(cls);
}
function draw() {
  const h = location.hash.slice(1) || 'home';
  const pol = ['home', 'activities', 'photographers', 'manage', 'settings'].includes(h) || h.startsWith('pg-');   // v19: หน้าแรก/กิจกรรม พื้นดำ
  main.classList.toggle('pol-pg', pol); document.body.classList.toggle('pol-bg', pol);   // v22: พื้นดำที่ body (เฟดสีได้ ไม่กระพริบ)
  // หน้าที่ต้อง login เท่านั้น
  if (!S.user && (h === 'manage' || h === 'settings' || h === 'face')) return home();
  return h === 'manage' ? manage() : h === 'settings' ? settings() : h === 'activities' ? activities() : h === 'photographers' ? photographers() : h === 'face' ? faceView() : h.startsWith('act-') ? act(h.slice(4)) : h.startsWith('pg-') ? photographer(h.slice(3)) : home();
}
addEventListener('hashchange', route);

// ---------- โหลดภาพผ่าน Function พร้อม ID token ----------
// v65: ภาพย่อแบบลิงก์ตรงจาก Drive (ถ้าเซิร์ฟเวอร์เปิด DIRECT_THUMBS) หมดอายุเร็ว → จำเวลาหมดอายุไว้ใน EXP · โหลดลิงก์ไม่ได้ 3 ครั้งติด = เลิกใช้ในรอบนี้ แล้วกลับไปโหลดผ่าน Function เหมือนเดิม
const EXP = new Map(); let directFails = 0;
const fresh = k => { const e = EXP.get(k); if (e && e < Date.now()) { cache.delete(k); EXP.delete(k); BIG.delete(k); } return cache.get(k); };
const probe = u => new Promise((ok, no) => { const i = new Image(); i.referrerPolicy = 'no-referrer'; i.onload = ok; i.onerror = () => no(new Error('direct')); i.src = u; });
const touch = k => { if (BIG.has(k)) { BIG.delete(k); BIG.add(k); } };
function keep(k, url) {   // เก็บ blob URL; ภาพ mid/full เก็บแค่ 14 ภาพล่าสุด (คืนหน่วยความจำ ไม่ให้เครื่องอืดเมื่อดูภาพเต็มเยอะๆ)
  cache.set(k, url);
  if (k.endsWith('thumb')) return;
  BIG.delete(k); BIG.add(k);
  while (BIG.size > 14) { const o = BIG.values().next().value; BIG.delete(o); URL.revokeObjectURL(cache.get(o)); cache.delete(o); EXP.delete(o); }
}
async function img(id, size, asBlob) {   // asBlob = ต้องการไบต์จริงของภาพ (เช่นวาดลง canvas) ห้ามใช้ลิงก์ตรง เพราะติด CORS
  const k = id + size + (asBlob ? '#b' : ''), hit = fresh(k); if (hit) { touch(k); return hit; }
  if (inflight.has(k)) return inflight.get(k);   // ขอซ้ำพร้อมกัน (เช่นปกเดียวกันขึ้นหลายที่) ใช้คำขอเดียว
  const p = (async () => {
    // อัลบัม public: ไม่ต้องส่ง Authorization · อัลบัม members/staff/private: แนบ token เสมอ
    const headers = {};
    if (auth.currentUser) headers.Authorization = 'Bearer ' + await auth.currentUser.getIdToken();
    const tryDirect = !asBlob && (size === 'thumb' || size === 'mid') && directFails < 3;
    const r = await fetch(`/api/image?id=${id}&size=${size}&w=1${tryDirect ? '&fmt=url' : ''}`, { headers });
    if (!r.ok) throw new Error(r.status);
    if ((r.headers.get('content-type') || '').includes('application/json')) {   // เซิร์ฟเวอร์ให้ลิงก์ตรงมา
      const j = await r.json();
      try { await probe(j.url); directFails = 0; keep(k, j.url); EXP.set(k, Date.now() + (j.ttl || 1200) * 1000); return j.url; }
      catch { directFails++; const r2 = await fetch(`/api/image?id=${id}&size=${size}&w=1`, { headers }); if (!r2.ok) throw new Error(r2.status); const u2 = URL.createObjectURL(await r2.blob()); keep(k, u2); return u2; }
    }
    const url = URL.createObjectURL(await r.blob()); keep(k, url); return url;
  })().finally(() => inflight.delete(k));
  inflight.set(k, p); return p;
}
// โหลดภาพย่อทีละไม่เกิน 6 รูป เริ่มจากรูปที่ใกล้หน้าจอที่สุด · รอถอดรหัสภาพเสร็จก่อนค่อยเฟดเข้า (เลื่อนเร็วแล้วไม่สะดุด)
const imgQ = []; let imgBusy = 0;
const io = new IntersectionObserver(es => { es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); imgQ.push(e.target); } }); pump(); }, { rootMargin: '700px 0px' });
function pump() {
  while (imgBusy < 6 && imgQ.length) {
    const vh = innerHeight; let bi = 0, bd = Infinity;
    imgQ.forEach((t, i) => { const r = t.getBoundingClientRect(), d = r.bottom < -1000 || r.top > vh + 1000 ? 1e9 : Math.abs(r.top + r.height / 2 - vh / 2); if (d < bd) { bd = d; bi = i; } });
    const t = imgQ.splice(bi, 1)[0];
    if (!t.isConnected || t.getAttribute('src')) continue;
    if (bd >= 1e9) { io.observe(t); continue; }   // เลื่อนผ่านไปไกลแล้ว: รอจนกลับมาใกล้ค่อยโหลด
    imgBusy++; loadThumb(t).finally(() => { imgBusy--; pump(); });
  }
}
async function loadThumb(t) {
  try {
    const u = await img(t.dataset.id, 'thumb'); if (!t.isConnected) return;
    t.decoding = 'async'; t.src = u;
    try { await t.decode(); } catch {}
    t.classList.add('in');
  } catch {}
}
const lazy = id => { const u = fresh(id + 'thumb'); return `<img class="ph${u ? ' in' : ''}" data-id="${id}" alt="" decoding="async"${u ? ` src="${u}"` : ''}>`; };   // v25: ภาพที่เคยโหลดแล้วใส่ src ทันที ไม่กะพริบตอนสลับแท็บ
const watch = () => main.querySelectorAll('img[data-id]:not([src])').forEach(i => io.observe(i));

// ---------- โหลด URL วิดีโอ (v36: สตรีมผ่านลิงก์ชั่วคราวที่เซ็นลายเซ็น ไม่โหลดทั้งไฟล์เป็น blob) ----------
async function setVideoSrc(vid) {
  const { data } = await call('videoUrl')({ id: vid.dataset.vid });
  vid.preload = 'metadata'; vid.src = data.url;   // โหลดแค่ metadata/เฟรมแรกก่อน ที่เหลือดึงตาม Range ตอนเล่น/เลื่อน
}
// v60: ไม่โหลดวิดีโออัตโนมัติอีกต่อไป — เดิมการ์ดวิดีโอทุกใบที่เลื่อนเข้าใกล้จอจะขอลิงก์ + ดึง metadata (สูงสุด 16 MiB ต่อใบ) ผ่านฟังก์ชัน video โดยตรง
// ซึ่งคิดค่า "Network Internet Data Transfer Out" ของ Cloud Run Functions (ไม่ผ่าน Hosting จึงไม่เห็นในกราฟ Hosting) · ตอนนี้แสดงภาพปกเล็ก (~30KB) แล้วค่อยดึงวิดีโอเมื่อกดเล่นเท่านั้น
const watchVid = () => {};
async function playVid(b) {
  const box = b.closest('.vbox'); if (!box || box.dataset.busy) return; box.dataset.busy = '1'; b.disabled = true; b.textContent = '…';
  const vid = document.createElement('video'); vid.className = 'vthumb'; vid.dataset.vid = b.dataset.vid; vid.controls = true; vid.playsInline = true; vid.autoplay = true;
  vid.addEventListener('error', async () => {   // ลิงก์หมดอายุ (เปิดหน้าค้างไว้นาน) → ขอลิงก์ใหม่ 1 ครั้ง แล้วเล่นต่อจากตำแหน่งเดิม
    if (vid.dataset.retry || !vid.isConnected) return; vid.dataset.retry = '1';
    const t = vid.currentTime, playing = !vid.paused;
    try { await setVideoSrc(vid); vid.addEventListener('loadedmetadata', () => { vid.currentTime = t; if (playing) vid.play().catch(() => {}); }, { once: true }); } catch (x) { console.warn('video retry', x); }
  });
  try { await setVideoSrc(vid); box.replaceChildren(vid); vid.play().catch(() => {}); }
  catch (x) { console.warn('video load', x); delete box.dataset.busy; b.disabled = false; b.textContent = '▶'; toast('เล่นวิดีโอไม่สำเร็จ ลองอีกครั้ง'); }
}

// ---------- หน้าผู้ใช้ ----------
// ---------- การ์ดกิจกรรมแบบไทม์ไลน์ (v10): รูปใหญ่ · วันที่เป็นป้ายเหลือง · กิจกรรมหลายวันแสดงแยกรายวัน ----------
const MF = ['', 'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const WD = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'], WDS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const PIC = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M4 16l4.5-4.5 3.5 3.5 2.5-2.5L20 17"/><circle cx="15.5" cy="8.8" r="1.2"/></svg>';
const faceBtn = () => `<button class="fbtn" data-a="face"><span class="fb-i">${FACE}</span><span class="fb-t"><b>ค้นหาภาพของฉัน</b><small>ด้วยใบหน้า</small></span></button>`;
const CLOUD = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5 3.8 3.8 0 0 1 17.5 18"/><path d="M12 11v8m-3-3 3 3 3-3"/></svg>';
const FACE = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="11" r="3"/><path d="M7 17c.8-2 2.7-3 5-3s4.2 1 5 3"/></svg>';
const rng = a => !!(a.date && a.dateEnd && a.dateEnd > a.date);
const dow = iso => new Date(iso + 'T00:00:00').getDay();
const dayNo = (a, iso) => Math.round((new Date(iso + 'T00:00:00') - new Date(a.date + 'T00:00:00')) / 864e5) + 1;
const sday = iso => { const p = pd(iso); return `${p.d} ${MS[p.m]}`; };
const dowTxt = a => {
  if (!a.date) return a.year ? 'ปี ' + esc(a.year) : '';
  if (rng(a)) return `${esc(fmtR(a))} · ${dayNo(a, a.dateEnd)} วัน`;
  const p = pd(a.date); return `วัน${WD[dow(a.date)]}ที่ ${p.d} ${MS[p.m]} ${p.y}`;
};
const cnt = a => `<span class="c-cnt">${PIC}${rng(a) ? dayNo(a, a.dateEnd) + ' วัน · ' : ''}${a.count || 0} ภาพ</span>`;
const cover = id => `<div class="pw">${id ? lazy(id) : '<div class="ph"></div>'}</div>`;
// ---------- การ์ดอัลบั้มแบบโปสเตอร์ (v16): รูปปกเต็มใบ · ป้ายวันที่ใหญ่ · ชื่อช่างภาพทับรูป · ไทล์ดูแยกวันใต้รูป ----------
const ovDate = a => {
  if (!a.date) return a.year ? 'ปี ' + esc(a.year) : '';
  const s = pd(a.date); if (!rng(a)) return `วัน${WD[dow(a.date)]}ที่ ${s.d} ${MF[s.m]} ${s.y}`;
  const e = pd(a.dateEnd); return `วัน${WD[dow(a.date)]}ที่ ${s.d}${s.m !== e.m || s.y !== e.y ? ' ' + MF[s.m] : ''} – วัน${WD[dow(a.dateEnd)]}ที่ ${e.d} ${MF[e.m]} ${e.y}`;
};
const pcWhen = a => {
  if (!a.date) return '';
  const s = pd(a.date), e = rng(a) ? pd(a.dateEnd) : null;
  return `<div class="pc-when" aria-hidden="true"><b>${e ? s.d + '–' + e.d : s.d}</b><span>${e && e.m !== s.m ? MS[s.m] + '–' + MS[e.m] : MS[s.m]} ${(e || s).y}</span></div>`;
};
// ชื่อช่างภาพ: รูปซ้อนกัน + ชื่อแต่ละคนเป็นลิงก์ไปอัลบั้มทั้งหมดของคนนั้น (สูงสุด 3 คน ที่เหลือเป็น +N)
const pcPgs = a => {
  const L = (a.photographers || []).map(pf); if (!L.length) return '';
  const sh = L.slice(0, 3), more = L.length - sh.length;
  return `<div class="pc-pg">${sh.map(x => `<a class="pc-pgc" href="#pg-${encodeURIComponent(x.email)}" title="ดูอัลบั้มทั้งหมดของ ${esc(x.name || x.email)}"><span class="pc-av" aria-hidden="true">${uAv(x)}</span><span>${esc(x.name || x.email.split('@')[0])}</span></a>`).join('')}${more ? `<em class="pc-more">+${more}</em>` : ''}</div>`;
};
// ช่างภาพ: ชิปรูป + ชื่อ กดไปอัลบั้มทั้งหมดของคนนั้น (สูงสุด 3 คน ที่เหลือเป็น +N)
// ไทล์รายวัน (เฉพาะกิจกรรมหลายวันที่มีข้อมูล dayStats จากการซิงก์/อัปโหลด) กดแล้วเปิดภาพของวันนั้น
// อัลบั้มย่อยแบบชื่อโฟลเดอร์ (เช่น แยกตามครู) · ข้อมูลจำนวน/ปกมาจากการซิงก์
const SUB_MAX = 12;
const pcSubs = a => {
  const L = (a.subs || []).filter(s => s.count); if (!L.length) return '';
  const more = L.length - SUB_MAX;
  return `<div class="pc-days subs" data-n="${L.length} อัลบั้ม">${L.slice(0, SUB_MAX).map(s => `<a href="#act-${a.id}~f-${s.id}"><span class="pw">${s.coverId ? lazy(s.coverId) : '<span class="ph"></span>'}</span><b>${esc(s.name)}</b><i>${s.count} ภาพ</i></a>`).join('')}${more > 0 ? `<a class="more" href="#act-${a.id}">ดูอีก ${more} อัลบั้ม</a>` : ''}</div>`;
};
const pcDays = a => {
  const ds = a.dayStats; if (!rng(a) || !ds) return pcSubs(a);
  const L = Object.keys(ds).filter(k => k >= a.date && k <= a.dateEnd && ds[k].count).sort(); if (!L.length) return pcSubs(a);
  return `<div class="pc-days" data-n="${L.length} วัน">${L.map(k => `<a href="#act-${a.id}~${k}"><span class="pw">${ds[k].coverId ? lazy(ds[k].coverId) : '<span class="ph"></span>'}</span><b>วันที่ ${dayNo(a, k)}</b><span>${WDS[dow(k)]} ${sday(k)}</span><i>${ds[k].count} ภาพ</i></a>`).join('')}</div>`;
};
const NEW_DAYS = 7;
const isNew = a => { const d = a.dateEnd || a.date; if (!d) return false; const x = (Date.now() - new Date(d + 'T23:59:59+07:00')) / 864e5; return x >= -1 && x <= NEW_DAYS; };
const pcCard = (a, feat) => `<article class="pc${feat ? ' pc-feat' : ''}"><div class="pc-cv"><a class="pc-img" href="#act-${a.id}" aria-label="${esc(a.name)}">${cover(a.coverId)}</a>${pcWhen(a)}<span class="pc-cnt">${a.count || 0} ภาพ${rng(a) ? ' · ' + dayNo(a, a.dateEnd) + ' วัน' : ''}</span><div class="pc-ov">${feat ? '<span class="c-chip">ล่าสุด</span>' : isNew(a) ? '<span class="c-chip">ใหม่</span>' : ''}<span class="pc-dow">${ovDate(a)}</span><a class="pc-t" href="#act-${a.id}">${esc(a.name)}</a>${pcPgs(a)}</div></div>${pcDays(a)}</article>`;
const actList = L => `<div class="pol-wall">${polList(L)}</div>`;
// ---------- v19 · กระดานโพลารอยด์: พื้นดำ · ภาพเอียงสุ่ม · แยกกลุ่มตามเดือน · ครบทั้งวันที่และช่างภาพ ----------
const rnd = (lo, hi) => (lo + Math.random() * (hi - lo)).toFixed(1);
const polDate = a => {
  if (!a.date) return a.year ? `<div class="pol-date"><span class="pd-t"><strong>ปี ${esc(a.year)}</strong></span></div>` : '';
  const s = pd(a.date), r = rng(a), e = r ? pd(a.dateEnd) : null;
  const mon = r && e.m !== s.m ? MS[s.m] + ' – ' + MS[e.m] : MF[s.m], wd = r ? `วัน${WD[dow(a.date)]} – วัน${WD[dow(a.dateEnd)]}` : `วัน${WD[dow(a.date)]}`;
  return `<div class="pol-date"><b class="pd-n">${r ? s.d + '–' + e.d : s.d}</b><span class="pd-t"><strong>${mon} ${(e || s).y}</strong><small>${wd}</small></span></div>`;
};
const polCard = a => { const has = (a.photographers || []).length, dz = pcDays(a);
  return `<article class="pol-w${dz ? ' multi' : ''}" style="--r:${rnd(-7, 7)}deg;--t:${rnd(-10, 10)}deg;margin-top:${rnd(0, 26)}px"><div class="pol"><div class="pol-ph"><a class="pol-img" href="#act-${a.id}" tabindex="-1" aria-hidden="true">${cover(a.coverId)}</a><span class="pc-cnt">${a.count || 0} ภาพ${rng(a) ? ' · ' + dayNo(a, a.dateEnd) + ' วัน' : ''}</span>${isNew(a) ? '<span class="c-chip">ใหม่</span>' : ''}</div>${polDate(a)}<a class="pol-t" href="#act-${a.id}">${esc(a.name)}</a><div class="pol-by">${has ? '<small>ถ่ายภาพโดย</small>' + pcPgs(a) : '<small>ยังไม่ระบุช่างภาพ</small>'}</div></div>${dz}</article>`; };
const polList = L => `<div class="pol-list">${L.map(polCard).join('')}</div>`;
function monthGroups(L) {
  const g = new Map(); L.forEach(a => { const k = a.date ? a.date.slice(0, 7) : 'x'; if (!g.has(k)) g.set(k, []); g.get(k).push(a); });
  return '<div class="pol-wall">' + [...g].map(([k, l]) => `<section><h2 class="c-mon">${k === 'x' ? 'ไม่ระบุวันที่' : MF[+k.slice(5)] + '<small>' + (+k.slice(0, 4) + 543) + ' · ' + l.length + ' กิจกรรม</small>'}</h2>${polList(l)}</section>`).join('') + '</div>';
}
// ปุ่ม "ดูเพิ่มเติม": แสดงทีละ PAGE_N อัลบั้ม กดแล้วเพิ่มอีกชุด (รีเซ็ตเมื่อค้นหา/กรอง/เรียงใหม่)
const PAGE_N = 12;
const moreBtn = (shown, total) => shown >= total ? '' : `<div class="c more-wrap"><button type="button" class="btn line" data-a="gmore">ดูเพิ่มเติม<small>อีก ${Math.min(PAGE_N, total - shown)} จาก ${total - shown} อัลบั้ม</small></button></div>`;
// "สัปดาห์นี้เมื่อปีก่อน": อัลบั้มของปีก่อน ๆ ที่ช่วงวันจัดงานซ้อนกับสัปดาห์ปัจจุบัน (จันทร์–อาทิตย์ เวลาไทย) เลื่อนย้อนไปทีละปี
const lastYears = () => {
  const t = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }), T = new Date(t + 'T00:00:00Z'), y = T.getUTCFullYear();
  const off = (T.getUTCDay() + 6) % 7, ws = new Date(T - off * 864e5), we = new Date(+ws + 6 * 864e5);
  const shift = (d, n) => { const x = new Date(d); x.setUTCFullYear(x.getUTCFullYear() - n); return x.toISOString().slice(0, 10); };
  const out = [], seen = new Set();
  S.acts.forEach(a => {
    if (!a.date) return;
    const ay = +a.date.slice(0, 4); if (ay >= y) return;
    for (let n = 1; n <= y - ay + 1; n++) {   // ลองเลื่อนสัปดาห์นี้ย้อนไป n ปี แล้วดูว่าซ้อนกับอัลบั้มไหม
      const s0 = shift(ws, n), e0 = shift(we, n);
      if (a.date <= e0 && (a.dateEnd || a.date) >= s0) { if (!seen.has(a.id)) { seen.add(a.id); out.push({ a, n: y - ay }); } break; }
    }
  });
  return out.sort((p, q) => q.a.date.slice(5).localeCompare(p.a.date.slice(5)) || p.n - q.n);
};
const sec = (t, href, body) => `<section class="hsec"><div class="hs"><h2>${t}</h2>${href ? `<a href="${href}">ดูทั้งหมด →</a>` : ''}</div>${body}</section>`;
function home() {
  const L = [...S.acts].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (a.name || '').localeCompare(b.name || '', 'th'));
  // banner สำหรับคนที่ยังไม่ login: แสดงเหนือเนื้อหา public
  const loginBanner = S.user ? '' : `<div class="login-banner"><div><b>ภาพแห่งความทรงจำ ของชาวหนองกี่พิทยาคม</b><p>เข้าสู่ระบบด้วยบัญชีโรงเรียนเพื่อดูและดาวน์โหลดภาพกิจกรรมทั้งหมด</p></div><button class="btn" id="l">เข้าสู่ระบบ</button></div>`;
  if (!L.length) {
    main.innerHTML = loginBanner + '<p class="mut c" style="margin-top:48px">ยังไม่มีกิจกรรมสาธารณะ</p>';
    if (!S.user) $('#l').onclick = login;
    return;
  }
  const f = L[0], P = S.user ? pgList().slice(0, 16) : [], Y = S.user ? lastYears() : [];
  main.innerHTML = loginBanner
    + `<section class="c-intro"><div><h1>ภาพแห่งความทรงจำ</h1><p>${L.length} กิจกรรม${f.date ? ' · อัปเดตล่าสุด ' + esc(fmtR(f)) : ''}</p></div>${S.user ? faceBtn() : ''}</section>`
    + sec('อัลบั้มล่าสุด', '#activities', `<div class="pol-wall">${polList(L.slice(0, 8))}</div>`)
    + (P.length ? sec('ช่างภาพ', '#photographers', `<div class="hrow pgr">${P.map(u => `<a href="#pg-${encodeURIComponent(u.email)}">${uAv(u)}<b>${esc(u.name || u.email.split('@')[0])}</b><small>${u.albums} อัลบั้ม</small></a>`).join('')}</div>`) : '')
    + (Y.length ? sec('สัปดาห์นี้เมื่อปีก่อน', '', `<div class="ty-list">${Y.map(({ a, n }, i) => `<a class="ty" href="#act-${a.id}" style="--r:${(i % 2 ? 1 : -1) * (1 + (i * 7 % 4) * .5)}deg"><span class="ty-ph"><span class="pw">${a.coverId ? lazy(a.coverId) : '<span class="ph"></span>'}</span><em>${n} ปีที่แล้ว</em></span><b>${esc(a.name)}</b><i>${esc(fmtR(a))} · ${a.count || 0} ภาพ</i></a>`).join('')}</div>`) : '')
    + (L.length > 8 ? sec('อัลบั้มอื่น ๆ', '', '') + monthGroups(L.slice(8, 20)) : '')
    + '<div class="c" style="margin:36px 0 40px"><a class="btn line" href="#activities">ดูกิจกรรมทั้งหมด</a></div>';
  if (!S.user) $('#l').onclick = login;
  watch();
}
const SORTS = [['new', 'ล่าสุดก่อน'], ['az', 'ตามตัวอักษร ก-ฮ']];
function activities() {
  S.sort = 'new';   // เปิดแท็บนี้ทุกครั้งให้เรียงวันที่ล่าสุดขึ้นก่อนเสมอ
  main.innerHTML = hero('กิจกรรม', 'ภาพทั้งหมด เรียงจากล่าสุด', 1)
    + '<div class="row" style="margin-bottom:16px"><input id="q" type="search" placeholder="ค้นหากิจกรรม วันที่ หรือช่างภาพ" aria-label="ค้นหา">' + faceBtn() + '</div>'
    + '<div class="ymbar"><div class="ym-r" id="ymy" role="group" aria-label="เลือกปี"></div><div class="ym-r" id="ymm" role="group" aria-label="เลือกเดือน"></div></div>'
    + `<div class="row sortbar" style="margin-bottom:28px"><span class="mut">เรียงลำดับ</span><div class="seg" role="group" aria-label="เรียงลำดับอัลบั้ม">${SORTS.map(([k, t]) => `<button type="button" class="${S.sort === k ? 'on' : ''}" aria-pressed="${S.sort === k}" data-a="sort" data-id="${k}">${t}</button>`).join('')}</div></div><div id="g"></div>`;
  ymYears(); ymMonths(); grid(''); pills(); $('#q').oninput = debounce(() => { const q = $('#q'); if (q) grid(q.value); });
}
// v41: แถบเลือกปี/เดือน (S.fy = ปี ค.ศ. 'YYYY' | 'x' = ไม่ระบุวันที่ | '' = ทั้งหมด · S.fm = เดือน 1-12 | 0 = ทั้งปี)
const ymOf = a => a.date ? a.date.slice(0, 4) : 'x';
const ymPass = a => (!S.fy || ymOf(a) === S.fy) && (!S.fm || (!!a.date && +a.date.slice(5, 7) === S.fm));
const ymChip = (k, id, on, t, n) => `<button type="button" class="${on ? 'on' : ''}" aria-pressed="${on}" data-a="${k}" data-id="${id}">${t}<small>${n}</small></button>`;
function ymYears() {
  const el = $('#ymy'); if (!el) return;
  const Y = new Map(); S.acts.forEach(a => Y.set(ymOf(a), (Y.get(ymOf(a)) || 0) + 1));
  if (S.fy && !Y.has(S.fy)) { S.fy = ''; S.fm = 0; }
  const ys = [...Y.keys()].filter(k => k !== 'x').sort().reverse();
  el.innerHTML = '<span class="mut">ปี</span>' + ymChip('fyr', '', !S.fy, 'ทั้งหมด', S.acts.length)
    + ys.map(y => ymChip('fyr', y, S.fy === y, +y + 543, Y.get(y))).join('') + (Y.has('x') ? ymChip('fyr', 'x', S.fy === 'x', 'ไม่ระบุวันที่', Y.get('x')) : '');
}
function ymMonths() {
  const el = $('#ymm'); if (!el) return;
  if (!S.fy || S.fy === 'x') { el.innerHTML = ''; return; }
  const M = new Map(); let n = 0; S.acts.forEach(a => { if (ymOf(a) === S.fy) { const m = +a.date.slice(5, 7); M.set(m, (M.get(m) || 0) + 1); n++; } });
  el.innerHTML = '<span class="mut">เดือน</span>' + ymChip('fmo', 0, !S.fm, 'ทั้งปี', n)
    + [...M.keys()].sort((a, b) => a - b).map(m => ymChip('fmo', m, S.fm === m, MS[m], M.get(m))).join('');
}
const byNew = (a, b) => (b.date || '').localeCompare(a.date || '') || (a.name || '').localeCompare(b.name || '', 'th');
const byAz = (a, b) => (a.name || '').localeCompare(b.name || '', 'th') || (b.date || '').localeCompare(a.date || '');
function grid(q, keep) {
  q = q.trim(); S.gk = (S.gk || 0) + 1; if (!keep) S.gn = PAGE_N;
  const ql = q.toLowerCase(), L = S.acts.filter(ymPass).filter(a => !q || (a.name || '').toLowerCase().includes(ql) || (a.date || '').includes(q) || (a.dateEnd || '').includes(q) || fmtR(a).includes(q) || (a.photographers || []).some(x => (x.name || x.email || '').toLowerCase().includes(ql)));
  const sorted = S.sort === 'az' ? [...L].sort(byAz) : [...L].sort(byNew), shown = sorted.slice(0, S.gn || PAGE_N);
  $('#g').innerHTML = !L.length ? '<p class="mut c">ไม่พบกิจกรรม</p>'
    : (S.sort === 'az' ? actList(shown)   // เรียงตามตัวอักษร: รวมเป็นรายการเดียว
    : monthGroups(shown))                  // ค่าเริ่มต้น: เดือนล่าสุดก่อน และวันที่ล่าสุดก่อนในแต่ละเดือน
      + moreBtn(shown.length, L.length);
  watch();
}
const photos = list => {
  if (!list.length) return '<p class="mut c">ไม่พบภาพ</p>';
  const imgs = list.filter(p => p.type !== 'video');
  const vids = list.filter(p => p.type === 'video');
  // สร้าง index ใน S.list เฉพาะภาพ (lightbox ไม่เปิดวิดีโอ) แต่ list ทั้งหมดยังอยู่ใน S.list
  let html = '';
  if (imgs.length) {
    let vn = 0; const gridImgs = list.map((p, i) => p.type !== 'video' ? `<div class="card" data-n="${String(++vn).padStart(2, '0')}" data-a="lb" data-i="${i}">${lazy(p.id)}</div>` : '').join('');
    html += '<div class="grid">' + gridImgs + '</div>';
  }
  if (vids.length) {
    html += `<div class="alb-sec-hd"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3V10z"/></svg>วิดีโอ <span class="sec-cnt">${vids.length}</span></div>`;
    html += '<div class="vgrid">' + vids.map(p => `<div class="vcard"><div class="vbox"><img class="vposter" data-id="${p.id}" alt=""><button type="button" class="vplay" data-a="vplay" data-vid="${p.id}" aria-label="เล่นวิดีโอ ${esc(p.name || '')}">▶</button></div><span class="vname">${esc(p.name || '')}</span></div>`).join('') + '</div>';
  }
  return html;
};
const albumPhotos = id => (S.ph.get(id) || []).slice().sort((x, y) => (x.createdTime || '').localeCompare(y.createdTime || '') || (x.name || '').localeCompare(y.name || ''));
async function act(raw) {
  const [id, day = ''] = raw.split('~'), a = S.acts.find(x => x.id === id); if (!a) return go('home');   // #act-ID หรือ #act-ID~2026-11-04 (เฉพาะวันนั้น)
  S.edit = false; S.pick = new Set(); S.df = S.dt = ''; S.dl = false; S.dpick = new Set();
  if (S.ph?.has(id)) { S.alb = { a, all: albumPhotos(id), day }; return album(); }   // มีข้อมูลในเครื่องแล้ว: วาดครั้งเดียวทันที ไม่ผ่านหน้า "กำลังโหลด"
  main.innerHTML = bar() + hero(esc(a.name), [fmtR(a), 'กำลังโหลดภาพ...'].filter(Boolean).join(' · '), 1) + '<div class="grid">' + '<div class="sk"></div>'.repeat(12) + '</div>';
  try { await loadAlbum(id); } catch (e) { main.innerHTML = `<p class="c err">โหลดภาพไม่สำเร็จ: ${esc(e.message)}</p>`; return; }
  if (location.hash !== '#act-' + raw) return;
  S.alb = { a, all: albumPhotos(id), day }; album(true);
}
// อัลบั้มย่อย = โฟลเดอร์ย่อยใน Drive · ใช้ ~f-<id โฟลเดอร์> ต่อท้ายลิงก์ (ช่องเดียวกับแท็บวัน)
const subOf = (a, key) => key.startsWith('f-') ? (a.subs || []).find(x => x.id === key.slice(2)) : null;
const inKey = (a, key) => { const s = subOf(a, key); return s ? p => p.sub === s.id : key && !key.startsWith('f-') ? p => pday(p) === key : () => true; };
const subCards = (a, vis) => (a.subs || []).map(s => { const L = vis.filter(p => p.sub === s.id), c = L.find(p => p.type !== 'video');
  return L.length ? `<a class="subal" href="#act-${a.id}~f-${s.id}">${cover(c?.id)}<b>${esc(s.name)}</b><small>${L.length} ภาพ</small></a>` : ''; }).join('');
const albSub = (a, day, n, hid) => subOf(a, day) ? `${esc(subOf(a, day).name)} · ${n} ภาพ${S.edit && hid ? ` (ซ่อน ${hid})` : ''}` : [day && !day.startsWith('f-') ? `${a.date && day >= a.date && day <= (a.dateEnd || a.date) ? 'วันที่ ' + dayNo(a, day) + ' · ' : ''}${WDS[dow(day)]} ${sday(day)} ${pd(day).y}` : fmtR(a), n + ' ภาพ' + (S.edit && hid ? ` (ซ่อน ${hid})` : '')].filter(Boolean).join(' · ');
function album(fresh) {
  if (S.admin && !S.pgData && !S.pgP) pgLoad().catch(() => {});   // v33: อุ่นฟังก์ชัน + โหลดรายชื่อช่างภาพรอไว้ กดเลือกแล้วขึ้นทันที
  const { a, all, day } = S.alb, vis = S.edit ? all : all.filter(shown), list = vis.filter(inKey(a, day)); S.list = list;
  const sub = subOf(a, day), cards = sub ? '' : subCards(a, vis);
  const subNav = sub ? `<p><a class="btn line sm" href="#act-${a.id}">← อัลบั้มย่อยทั้งหมด</a></p>` : cards && !day ? `<div class="subals">${cards}</div>` : '';
  const dk = [...new Set(vis.map(pday).filter(Boolean))].sort();
  const tabs = !sub && rng(a) && dk.length > 1 ? `<nav class="dtabs" aria-label="เลือกวัน"><a href="#act-${a.id}" class="${day ? '' : 'on'}">ทุกวัน<small>${vis.length}</small></a>${dk.map(k => `<a href="#act-${a.id}~${k}" class="${day === k ? 'on' : ''}">${k >= a.date && k <= a.dateEnd ? 'วันที่ ' + dayNo(a, k) + ' · ' : ''}${WDS[dow(k)]} ${sday(k)}<small>${vis.filter(p => pday(p) === k).length}</small></a>`).join('')}</nav>` : '';
  const hid = all.filter(p => p.hidden).length, days = all.map(pday).filter(Boolean).sort(), lo = days[0] || '', hi = days[days.length - 1] || '';
  // ปุ่มดาวน์โหลด/แชร์เฉพาะ login · ปุ่มเข้าสู่ระบบสำหรับคนที่ยังไม่ login
  const loginPrompt = S.user ? '' : `<button class="btn" id="l">เข้าสู่ระบบเพื่อดาวน์โหลด</button>`;
  const ACCESS_LABEL = { public: '🌐 สาธารณะ', members: '🏫 บุคลากรโรงเรียน', staff: '🔒 เจ้าหน้าที่', private: '👤 เฉพาะรายชื่อ' };
  const accLabel = ACCESS_LABEL[a.access] || ACCESS_LABEL.members;
  // v55: แถวบน = ปุ่มของผู้ชม (แชร์ · ดาวน์โหลดเมนูเดียว) · ปุ่มแอดมินแยกเป็นกล่อง 2 กลุ่ม + ลิงก์ลบอัลบั้มอยู่ขวาสุด
  const addBtn = `<button class="btn" data-a="add" data-id="${a.id}">＋ เพิ่มภาพ</button>`;
  const add = `<span class="row">${S.user ? `<button class="btn line" data-a="ashare">แชร์</button>${S.edit ? '' : dlMenu(vis, list, day)}` : loginPrompt}${!S.admin && canUp(a) ? addBtn : ''}</span>`;
  const tools = S.admin ? `<section class="atools" aria-label="เครื่องมือแอดมิน"><div class="ag"><small>จัดการภาพ</small><div class="ar">${addBtn}<button class="btn line" data-a="aedit">${S.edit ? 'เสร็จสิ้น' : 'เลือก/ซ่อนภาพ'}</button><button class="btn line" data-a="adup">ตรวจภาพซ้ำ</button><button class="btn line" data-a="syncone" data-id="${a.id}" title="ดึงรูปและโฟลเดอร์ย่อยของอัลบั้มนี้จาก Google Drive">ซิงก์อัลบั้มนี้</button></div></div>`
    + `<div class="ag"><small>ข้อมูลอัลบั้ม</small><div class="ar"><button class="btn line" data-a="ainfo" data-id="${a.id}">แก้ชื่อ/วันที่</button><button class="btn line" data-a="aaccess" data-id="${a.id}" title="สิทธิ์การเข้าถึง: ${esc(accLabel)}">สิทธิ์เข้าถึง</button><button class="btn line" data-a="pgm" data-id="${a.id}">ช่างภาพ</button></div></div>`
    + `<button type="button" class="alink" data-a="adel" data-id="${a.id}">ลบอัลบั้ม…</button></section>` : '';
  const ebar = S.edit ? `<div class="ebar"><div class="row"><label>จากวันที่<input type="date" id="df" value="${S.df}"></label><label>ถึงวันที่<input type="date" id="dt" value="${S.dt}"></label></div>`
    + `<p class="mut">${lo ? `เลือกช่วงวันที่ได้อิสระ รวมถึงวันที่ย้อนหลัง (ภาพในอัลบั้มนี้ถ่ายระหว่าง ${fmt(lo)} ถึง ${fmt(hi)}) หรือแตะที่ภาพเพื่อเลือกทีละภาพ` : 'แตะที่ภาพเพื่อเลือก'}</p>`
    + `<div class="row"><button class="btn line" data-a="aall">เลือกทั้งหมด</button><button class="btn line" data-a="anone">ล้างที่เลือก</button><span class="mut" id="ecnt"></span></div>`
    + `<div class="row"><button class="btn hide" id="ehide" data-a="ahide"></button><button class="btn line hide" id="eshow" data-a="ashow"></button></div>`
    + `<div class="row eops"><button class="btn line hide" id="ecov" data-a="acov">ตั้งเป็นปกอัลบั้ม</button><button class="btn line hide" id="ecovd" data-a="acovd"></button><button class="btn line hide" id="emvd" data-a="amvd"></button><button class="btn line hide" id="emva" data-a="amva"></button><button class="btn line danger hide" id="edelp" data-a="adelp"></button></div></div>` : '';
  const pgs = (a.photographers || []).map(pf);
  const pgHtml = pgs.length || S.admin ? `<div class="pgs">${S.admin ? `<span class="achip">${accLabel}</span>` : ''}<span class="mut">ถ่ายภาพโดย</span>${pgs.length ? pgs.map(x => `<a class="pg" href="#pg-${encodeURIComponent(x.email)}" title="ดูอัลบั้มทั้งหมดของ ${esc(x.name || x.email)}">${uAv(x)}${esc(x.name || x.email)}</a>`).join('') : '<span class="mut">ยังไม่ระบุช่างภาพ</span>'}</div>` : '';
  const body = S.dl && !S.edit ? dlGrid(list) : !S.edit ? photos(list) : list.length ? '<div class="grid">' + list.map((p, i) => `<div class="card pk${p.hidden ? ' hid' : ''}${S.pick.has(p.id) ? ' on' : ''}" data-n="${String(i + 1).padStart(2, '0')}" data-a="asel" data-pid="${p.id}" title="${esc(pday(p))}">${lazy(p.id)}<span class="ck" aria-hidden="true"></span></div>`).join('') + '</div>' : '<p class="mut c">ไม่พบภาพ</p>';
  main.innerHTML = bar(add) + hero(esc(a.name), albSub(a, day, list.length, hid), 1) + pgHtml + tools + tabs + ebar + subNav + '<div id="abody">' + body + '</div>' + (S.dl && !S.edit ? dlBar() : '');
  pills(); watch(); watchVid(); editStat(); dlStat(); if (fresh) fadeMain('fade');
  if (!S.user) { const lb = $('#l'); if (lb) lb.onclick = login; }
}
function albumSwap(h) {   // v25: กดแท็บวัน = แถบสีเลื่อนไปที่แท็บใหม่ + เปลี่ยนเฉพาะภาพกับตัวเลขใต้ชื่อ (ส่วนหัว/ช่างภาพ/แท็บอยู่กับที่ ไม่กระพริบ)
  if (!h.startsWith('act-') || !S.alb || S.edit || S.dl || !S.ph?.has(S.alb.a.id)) return false;
  const [id, day = ''] = h.slice(4).split('~'), { a, all } = S.alb, bar = main.querySelector('.dtabs'), body = $('#abody');
  if (id !== a.id || !bar || !body || a.subs?.length) return false;
  const links = [...bar.querySelectorAll(':scope>a')], to = links.findIndex(x => x.getAttribute('href') === '#act-' + a.id + (day ? '~' + day : '')), from = links.findIndex(x => x.classList.contains('on'));
  if (to < 0) return false;
  const vis = all.filter(shown), list = day ? vis.filter(p => pday(p) === day) : vis;
  S.alb.day = day; S.list = list; S.df = S.dt = ''; S.pick = new Set();
  links.forEach((x, i) => x.classList.toggle('on', i === to)); tabPill(bar, true);
  const sub = main.querySelector('.hero p'); if (sub) sub.textContent = albSub(a, day, list.length, 0);
  swapPane(body, photos(list), Math.sign(to - from)); watch(); watchVid();
  const top = bar.getBoundingClientRect().top, hh = (document.querySelector('header')?.offsetHeight || 0) + 8;
  if (top < hh) scrollBy(0, top - hh);   // เลื่อนลงมาลึกแล้ว: พาแท็บกลับมาอยู่ใต้แถบบน
  return true;
}
function editStat() {
  const c = $('#ecnt'); if (!c) return;
  const sel = S.alb.all.filter(p => S.pick.has(p.id)), nh = sel.filter(p => !p.hidden).length, ns = sel.length - nh;
  c.textContent = sel.length ? `เลือก ${sel.length} ภาพ` : 'ยังไม่ได้เลือกภาพ';
  const h = $('#ehide'), v = $('#eshow');
  h.textContent = `ซ่อนภาพที่เลือก (${nh})`; h.classList.toggle('hide', !nh);
  v.textContent = `แสดงภาพที่เลือกอีกครั้ง (${ns})`; v.classList.toggle('hide', !ns);
  const a = S.alb.a, one = sel.length === 1 ? sel[0] : null, okCover = !!one && one.type !== 'video' && !one.hidden, pk = one ? pday(one) : '';
  const inRange = okCover && rng(a) && pk >= a.date && pk <= a.dateEnd;   // ปกรายวัน: ภาพต้องอยู่ในวันหนึ่งของช่วงกิจกรรม
  $('#ecov').classList.toggle('hide', !okCover);
  const cd = $('#ecovd'); cd.classList.toggle('hide', !inRange); if (inRange) cd.textContent = `ตั้งเป็นปกของวันที่ ${dayNo(a, pk)}`;
  const n = sel.length;
  $('#emvd').classList.toggle('hide', !n || !rng(a)); $('#emvd').textContent = `ย้ายไปวันอื่น (${n})`;
  $('#emva').classList.toggle('hide', !n || S.acts.length < 2); $('#emva').textContent = `ย้ายไปอัลบั้มอื่น (${n})`;
  $('#edelp').classList.toggle('hide', !n); $('#edelp').textContent = `ลบภาพที่เลือก (${n})`;
}
function syncPick() { main.querySelectorAll('[data-pid]').forEach(c => c.classList.toggle('on', S.pick.has(c.dataset.pid))); editStat(); }
async function setHidden(v) {
  const ids = S.alb.all.filter(p => S.pick.has(p.id) && !!p.hidden !== v).map(p => p.id);
  if (!ids.length) return toast('เลือกภาพก่อน');
  try {
    for (let i = 0; i < ids.length; i += 400) { const wb = writeBatch(db); ids.slice(i, i + 400).forEach(id => wb.update(doc(db, 'photos', id), { hidden: v })); await wb.commit(); }
    S.alb.all.forEach(p => { if (ids.includes(p.id)) p.hidden = v; });
    toast(v ? `ซ่อน ${ids.length} ภาพแล้ว` : `แสดง ${ids.length} ภาพแล้ว`); S.pick = new Set(); album();
  } catch (e) { toast('บันทึกไม่สำเร็จ: ' + e.message); }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b || !S.alb || !S.admin) return; const k = b.dataset.a;
  if (k === 'aedit') { S.edit = !S.edit; S.dl = false; S.pick = new Set(); S.df = S.dt = ''; album(); }
  else if (!S.edit) return;
  else if (k === 'asel') { const id = b.dataset.pid; S.pick.has(id) ? S.pick.delete(id) : S.pick.add(id); b.classList.toggle('on'); editStat(); }
  else if (k === 'aall') { S.df = S.dt = ''; $('#df').value = $('#dt').value = ''; S.pick = new Set((subOf(S.alb.a, S.alb.day) ? S.list : S.alb.all).map(p => p.id)); syncPick(); }
  else if (k === 'anone') { S.df = S.dt = ''; $('#df').value = $('#dt').value = ''; S.pick = new Set(); syncPick(); }
  else if (k === 'ahide') setHidden(true);
  else if (k === 'ashow') setHidden(false);
});
main.addEventListener('change', e => {
  if (!S.edit || (e.target.id !== 'df' && e.target.id !== 'dt')) return;
  S.df = $('#df').value; S.dt = $('#dt').value;
  S.pick = new Set(S.df || S.dt ? (subOf(S.alb.a, S.alb.day) ? S.list : S.alb.all).filter(p => { const d = pday(p); return d && (!S.df || d >= S.df) && (!S.dt || d <= S.dt); }).map(p => p.id) : []);
  syncPick();
});

// ---------- ช่างภาพ: หน้ารวมอัลบั้มของช่างภาพคนหนึ่ง + หน้าต่างเลือกช่างภาพของกิจกรรม ----------
// รายชื่อช่างภาพทั้งหมด เป็นการ์ดใหญ่ รูปโปรไฟล์ + ชื่อ
const pgList = () => {   // ช่างภาพทั้งหมดที่ระบุไว้ในอัลบั้ม พร้อมจำนวนอัลบั้ม/ภาพ (ใช้ชื่อ/รูปที่ตั้งเองถ้ามี)
  const m = new Map();
  S.acts.forEach(a => (a.photographers || []).map(pf).forEach(x => {
    if (!x.email) return;
    const r = m.get(x.email) || { ...x, albums: 0, photos: 0 };
    if (!r.photo && x.photo) r.photo = x.photo;
    r.albums++; r.photos += a.count || 0; (r.last = r.last || []).push(a); m.set(x.email, r);
  }));
  return [...m.values()].sort((a, b) => b.albums - a.albums || (a.name || a.email).localeCompare(b.name || b.email, 'th'));
};
function photographers() {
  const L = pgList();
  main.innerHTML = hero('ช่างภาพ', L.length ? `${L.length} คน · เลือกเพื่อดูอัลบั้มทั้งหมดที่ช่างภาพถ่าย` : 'ยังไม่มีช่างภาพ', 1)
    + (L.length ? `<div class="pg-list">${L.map((u, i) => `<a class="pg-row" href="#pg-${encodeURIComponent(u.email)}"><span class="pg-n">${String(i + 1).padStart(2, '0')}</span><span class="pg-av">${uAv(u)}</span><span class="pg-t"><b>${esc(u.name || u.email.split('@')[0])}</b><small>ล่าสุด · ${esc([...u.last].sort(byNew).slice(0, 2).map(a => a.name).join(', '))}</small></span><span class="pg-c"><b>${(u.photos || 0).toLocaleString('th-TH')}</b><small>${u.albums} อัลบั้ม · ภาพ</small></span></a>`).join('')}</div>` : '<p class="mut c">ยังไม่มีการระบุช่างภาพในอัลบั้มใด ๆ</p>');   // v26: รายชื่อแบบสารบัญ ไม่ใช้การ์ดรูป
}
function photographer(raw) {
  let email = raw; try { email = decodeURIComponent(raw); } catch {}
  const L = S.acts.filter(a => (a.photographers || []).some(x => x.email === email)).sort(byNew);
  const p = pf(L.flatMap(a => a.photographers).find(x => x.email === email) || { email, name: email.split('@')[0] });
  const n = L.reduce((t, a) => t + (a.count || 0), 0);
  main.innerHTML = `<div class="bar"><a class="btn line" href="#photographers">← ช่างภาพทั้งหมด</a></div><section class="hero s pgh">${uAv(p)}<div><h2>${esc(p.name || p.email)}</h2><p>ช่างภาพ · ${L.length} อัลบั้ม · ${n} ภาพ</p></div></section>`
    + (L.length ? monthGroups(L) : '<p class="mut c">ยังไม่มีอัลบั้มของช่างภาพคนนี้</p>');
  watch();
}
function closePG() { const m = $('#pgm'); if (m) m.remove(); S.pgm = null; S.info = null; }
function renderPG() {
  const v = S.pgm, l = $('#pgl'); if (!v || !l) return;
  const L = v.list.filter(u => uMatch(u, v.q));
  l.innerHTML = L.map(u => { const on = v.sel.has(u.email); return uRow(u, `<button type="button" class="btn sm${on ? '' : ' line'}" data-a="pgt" data-id="${esc(u.email)}" aria-pressed="${on}">${on ? '✓ เลือกแล้ว' : 'เลือก'}</button>`); }).join('') || '<p class="mut">ไม่พบรายชื่อ</p>';
  $('#pgc').textContent = `เลือกแล้ว ${v.sel.size} คน`;
}
// v33: รายชื่อช่างภาพแคชไว้ในเครื่อง (แสดงทันที แล้วรีเฟรชเงียบๆ ถ้าเก่ากว่า 30 วินาที) · ร้องขอซ้อนกันรวมเป็นครั้งเดียว
const pgLoad = () => (S.pgP ||= call('listPhotographers')().then(r => { S.pgData = r.data.list; S.pgAt = Date.now(); return S.pgData; }).finally(() => { S.pgP = null; }));
async function openPG(id) {
  const a = S.acts.find(x => x.id === id); if (!a) return; closePG();
  const m = document.createElement('div'); m.id = 'pgm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'เลือกช่างภาพ');
  m.innerHTML = `<div class="pgm-b"><h3>เลือกช่างภาพ</h3><p class="mut">${esc(a.name)} · ช่างภาพทุกคนเป็นแอดมินของระบบ</p><div class="row"><input id="pgq" type="search" placeholder="ค้นหาชื่อหรืออีเมล" aria-label="ค้นหาช่างภาพ"></div><div class="ul scroll" id="pgl"><p class="mut">กำลังโหลดรายชื่อ...</p></div><div class="foot"><span class="mut" id="pgc"></span><span class="row"><button type="button" class="btn line" data-a="pgx">ยกเลิก</button><button type="button" class="btn" data-a="pgs">บันทึก</button></span></div></div>`;
  m.addEventListener('click', e => { if (e.target === m) closePG(); });
  document.body.appendChild(m);
  S.pgm = { id, sel: new Set((a.photographers || []).map(x => x.email)), list: [], q: '' };
  $('#pgq').oninput = e => { S.pgm.q = e.target.value; renderPG(); };
  const apply = pool => {
    if (!S.pgm || S.pgm.id !== id) return;
    const seen = new Set(pool.map(u => u.email));
    S.pgm.list = [...pool, ...(a.photographers || []).filter(x => !seen.has(x.email))].map(pf);
    renderPG();
  };
  if (S.pgData) apply(S.pgData);
  if (!S.pgData || Date.now() - S.pgAt > 3e4) {
    try { apply(await pgLoad()); }
    catch (er) { if (!S.pgData) { closePG(); toast(er.message); } }
  }
}
async function savePG() {   // v33: อัปเดตหน้าจอทันที แล้วบันทึกเบื้องหลัง · ถ้าไม่สำเร็จค่อยย้อนกลับ
  const v = S.pgm; if (!v) return;
  const a = S.acts.find(x => x.id === v.id), prev = a ? a.photographers : null, byE = new Map(v.list.map(u => [u.email, u])), emails = [...v.sel];
  const draw = () => {
    if (S.alb && S.alb.a.id === v.id) S.alb.a.photographers = a ? a.photographers : [];
    if (location.hash.startsWith('#act-') && S.alb) album(); else if (location.hash === '#manage' && S.step === 2 && S.sel === v.id) s2();
  };
  if (a) a.photographers = emails.map(e => { const u = byE.get(e); return { email: e, name: u?.name || e.split('@')[0], photo: u?.photo || '' }; });
  closePG(); draw();
  try {
    const r = (await call('setPhotographers')({ id: v.id, emails })).data;
    if (a) a.photographers = r.photographers;
    draw(); toast('บันทึกช่างภาพแล้ว');
  } catch (er) { if (a) a.photographers = prev; draw(); toast('บันทึกช่างภาพไม่สำเร็จ: ' + er.message); }
}
// v51 ---------- แชร์อัลบั้ม: หน้าต่างแสดงข้อความ + ตัวอย่างการ์ดลิงก์บนคอม/ไอแพด/มือถือ ----------
// ลิงก์ที่แชร์คือ /s/ID (ถ้าเปิดแท็บวันอยู่ จะเป็นลิงก์เฉพาะวันนั้น) · ผู้รับต้องล็อกอินด้วยบัญชีโรงเรียนจึงจะเห็นภาพ (ยกเว้นอัลบั้มสาธารณะ)
// shareMeta ต้องให้ผลตรงกับ exports.share ใน functions/index.js (ชื่อ/คำอธิบาย/ภาพปกที่แอปแชทอ่านไปแสดง)
function shareCoverId(a) {
  const L = albumPhotos(a.id).filter(p => p.type !== 'video' && !p.hidden);
  return L.some(p => p.id === a.coverId) ? a.coverId : (L[0]?.id || null);
}
function shareMeta(a) {
  const priv = a.access === 'private', pub = a.access === 'public';
  return {
    title: priv ? 'อัลบั้มส่วนตัว · ShutterBox' : a.name,
    desc: [priv ? '' : fmtR(a), pub ? '' : 'ต้องเข้าสู่ระบบเพื่อดูภาพ'].filter(Boolean).join(' · ') || 'ShutterBox',
    cover: pub ? shareCoverId(a) : (a.shareCover === true && !priv && a.coverId ? a.coverId : null)   // ไม่ใช่สาธารณะ: ใช้โลโก้ เว้นแต่แอดมินเปิด shareCover · v61: สาธารณะแต่ภาพปกใช้ไม่ได้ → ใช้ภาพแรกที่แสดงได้ (ตรงกับฝั่งเซิร์ฟเวอร์)
  };
}
function shareAlbum() {
  if (!S.alb) return;
  const { a, day } = S.alb, url = location.origin + '/s/' + a.id + (day ? '~' + day : ''), meta = shareMeta(a);
  const text0 = [a.name, fmtR(a)].filter(Boolean).join(' · ');   // ชื่อกิจกรรมอยู่บน ลิงก์อยู่ล่าง
  const coarse = matchMedia('(pointer: coarse)').matches, canNative = !!navigator.share && coarse;   // มือถือ/ไอแพดใช้เมนูแชร์ · คอมพิวเตอร์คัดลอกเอง
  const dev0 = innerWidth < 700 ? 'm' : coarse && innerWidth < 1200 ? 't' : 'd';
  closePG();
  const m = document.createElement('div'); m.id = 'pgm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'แชร์อัลบั้ม');
  const msg = () => { const t = $('#shmsg').value.trim(); return (t ? t + '\n' : '') + url; };
  const notesOf = () => { const meta = shareMeta(a); return [a.access !== 'public' ? 'ผู้รับต้องล็อกอินด้วยบัญชี' + (DOMAIN ? ' @' + DOMAIN : 'โรงเรียน') + ' จึงจะเห็นภาพ' : '', a.access === 'private' ? 'อัลบั้มส่วนตัวจะไม่แสดงชื่อและภาพปกในการ์ดลิงก์' : a.access !== 'public' ? (meta.cover ? 'ภาพปกในการ์ดลิงก์เปิดดูได้ทุกคนที่มีลิงก์' : 'ไม่แสดงภาพปกในการ์ดลิงก์') : ''].filter(Boolean); };
  m.innerHTML = `<div class="pgm-b shr"><h3>แชร์อัลบั้ม</h3><p class="mut">ข้อความที่จะส่งไป · แก้ไขได้ ลิงก์จะต่อท้ายให้เสมอ</p>`
    + `<textarea id="shmsg" rows="2" maxlength="300" aria-label="ข้อความที่จะแชร์">${esc(text0)}</textarea><div class="shurl">${esc(url)}</div>`
    + `<div class="shtabs" role="tablist" aria-label="ตัวอย่างบนอุปกรณ์">${[['d', 'คอมพิวเตอร์'], ['t', 'ไอแพด'], ['m', 'มือถือ']].map(([k, n]) => `<button type="button" role="tab" data-a="shdev" data-dev="${k}" aria-selected="${k === dev0}">${n}</button>`).join('')}</div>`
    + `<div class="shstage"><div class="shdev" id="shdev" data-dev="${dev0}"><div class="shbar"><i></i><i></i><i></i><span>แชท</span></div><div class="shchat"><div class="shbub"><div class="shtxt" id="shtxt"></div>`
    + `<div class="shcard"><div class="shimg"><img id="shimg" alt="" src="/icons/icon-192.png" class="ic"></div><div class="shmeta"><small>${esc(location.host)}</small><b>${esc(meta.title)}</b><span>${esc(meta.desc)}</span></div></div></div></div></div></div>`
    + `<p class="mut shnote">ตัวอย่างจำลอง หน้าตาจริงต่างกันเล็กน้อยตามแอป (LINE, Facebook, Messenger)<span id="shnotes"></span></p>`
    + (S.admin && a.access !== 'public' && a.access !== 'private' && a.coverId ? `<label class="shsw"><input type="checkbox" id="shcov"${a.shareCover ? ' checked' : ''}><span>แสดงภาพปกในการ์ดลิงก์ <small class="mut">ทุกคนที่มีลิงก์จะเห็นภาพปกใบนี้ (แอดมินตั้งค่า)</small></span></label>` : '')
    + `<div class="foot"><span></span><span class="row">${canNative ? '<button type="button" class="btn line" data-a="shnative">แชร์ผ่านแอป</button>' : ''}<button type="button" class="btn" data-a="shcopy">คัดลอกข้อความ</button><button type="button" class="btn line" data-a="aix">ปิด</button></span></div></div>`;
  m.addEventListener('click', async e => {
    if (e.target === m) return closePG();
    const b = e.target.closest('[data-a]'); if (!b) return;
    if (b.dataset.a === 'shdev') {
      $('#shdev').dataset.dev = b.dataset.dev;
      m.querySelectorAll('[data-a="shdev"]').forEach(x => x.setAttribute('aria-selected', x === b));
    } else if (b.dataset.a === 'shnative') {
      try { await navigator.share({ text: msg() }); closePG(); } catch (er) { if (er.name !== 'AbortError') toast('เปิดเมนูแชร์ไม่สำเร็จ ลองกดคัดลอกแทน'); }
    } else if (b.dataset.a === 'shcopy') {
      try { await navigator.clipboard.writeText(msg()); closePG(); toast('คัดลอกข้อความและลิงก์แล้ว' + (DOMAIN && a.access !== 'public' ? ' · เปิดได้เฉพาะบัญชี @' + DOMAIN : '')); }
      catch { prompt('คัดลอกข้อความนี้เพื่อแชร์', msg()); }
    }
  });
  m.addEventListener('keydown', e => { if (e.key === 'Escape') closePG(); });
  document.body.appendChild(m); S.pgm = 'share';
  const pv = () => { $('#shtxt').textContent = msg(); };
  $('#shmsg').oninput = pv; pv();
  $('[data-a="shcopy"]').focus();
  const paint = () => {   // ภาพปก + หมายเหตุ ตามสถานะล่าสุดของอัลบั้ม (เรียกซ้ำเมื่อแอดมินสลับสวิตช์)
    const c = shareMeta(a).cover, i = $('#shimg'); if (!i) return;
    $('#shnotes').textContent = notesOf().length ? ' · ' + notesOf().join(' · ') : '';
    if (!c) { i.src = '/icons/icon-192.png'; i.classList.add('ic'); return; }
    img(c, 'thumb').then(u => { if (i.isConnected) { i.src = u; i.classList.remove('ic'); } }).catch(() => {});   // โหลดไม่ได้ก็คงโลโก้ไว้
  };
  paint();
  const sw = $('#shcov');
  if (sw) sw.onchange = async () => {
    sw.disabled = true; const on = sw.checked;
    try { await call('setShareCover')({ id: a.id, on }); if (on) a.shareCover = true; else delete a.shareCover; paint(); toast(on ? 'เปิดแสดงภาพปกในลิงก์แล้ว' : 'ปิดแสดงภาพปกในลิงก์แล้ว (LINE/Facebook อาจแคชของเดิมไว้สักพัก)'); }
    catch (er) { sw.checked = !on; toast('บันทึกไม่สำเร็จ: ' + er.message); }
    sw.disabled = false;
  };
}
function openInfo(id) {
  const a = S.acts.find(x => x.id === id); if (!a) return; closePG();
  const m = document.createElement('div'); m.id = 'pgm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'แก้ไขอัลบั้ม');
  m.innerHTML = `<div class="pgm-b"><h3>แก้ชื่อ/วันที่อัลบั้ม</h3><p class="mut">ระบบจะเปลี่ยนชื่อโฟลเดอร์ใน Google Drive ให้ตรงกันด้วย</p><div class="fld"><label>ชื่ออัลบั้ม<input id="ein" maxlength="200" value="${esc(a.name)}"></label><label>วันที่จัดงาน${a.date ? '' : ' (ไม่บังคับ)'}<input type="date" id="eid" value="${esc(a.date || '')}"></label><label>ถึงวันที่ (เฉพาะกิจกรรมหลายวัน)<input type="date" id="eie" value="${esc(a.dateEnd || '')}"></label><p class="mut" id="eip"></p></div><div class="foot"><span></span><span class="row"><button type="button" class="btn line" data-a="aix">ยกเลิก</button><button type="button" class="btn" data-a="aisave">บันทึก</button></span></div></div>`;
  m.addEventListener('click', e => { if (e.target === m) closePG(); });
  document.body.appendChild(m); S.info = { id };
  const pv = () => { const d = $('#eid').value, e = $('#eie').value; $('#eip').textContent = d ? 'จะแสดงเป็น: ' + fmtR({ date: d, dateEnd: e > d ? e : null }) : ''; };
  ['#eid', '#eie'].forEach(i => $(i).oninput = pv); pv();
  $('#ein').onkeydown = e => { if (e.key === 'Enter') $('[data-a="aisave"]').click(); };
  $('#ein').focus();
}
async function saveInfo(btn) {
  const v = S.info, a = v && S.acts.find(x => x.id === v.id); if (!a) return;
  const name = $('#ein').value.replace(/\s+/g, ' ').trim(), date = $('#eid').value, end = $('#eie').value;
  if (!name) return toast('กรุณาใส่ชื่ออัลบั้ม');
  if (a.date && !date) return toast('กรุณาเลือกวันที่จัดงาน');
  if (date && end && end < date) return toast('วันที่สิ้นสุดต้องไม่ก่อนวันเริ่ม');
  const dEnd = date && end > date ? end : null;
  if (name === a.name && (date || '') === (a.date || '') && (dEnd || '') === (a.dateEnd || '')) return closePG();
  btn.disabled = true;
  try {
    const r = (await call('updateActivity')({ id: a.id, name, ...(date ? { date, dateEnd: dEnd } : {}) })).data;
    Object.assign(a, { name: r.name }, r.date ? { date: r.date, dateEnd: r.dateEnd } : {}, r.folderName ? { folderName: r.folderName } : {});
    if (r.dayStats) a.dayStats = r.dayStats; else if (r.date && !r.dateEnd) delete a.dayStats;
    closePG(); if (S.alb && S.alb.a.id === a.id) { S.alb.a = a; album(); }
    toast(r.renamed ? 'บันทึกแล้ว' : 'บันทึกในเว็บแล้ว แต่เปลี่ยนชื่อโฟลเดอร์ใน Drive ไม่ได้ (service account ต้องเป็น Content manager) ถ้ากด "ดึงรูปใหม่" ชื่ออาจกลับเป็นเดิม');
  } catch (er) { btn.disabled = false; toast('บันทึกไม่สำเร็จ: ' + er.message); }
}
function openAccess(id) {
  const a = S.acts.find(x => x.id === id); if (!a) return; closePG();
  const cur = a.access || 'members';
  const opts = [
    ['public',  '🌐', 'สาธารณะ',          'ทุกคนดูได้ ไม่ต้องล็อกอิน'],
    ['members', '🏫', 'บุคลากรโรงเรียน',  'เฉพาะคนในโดเมน @nongki.ac.th'],
    ['staff',   '🔒', 'เจ้าหน้าที่',       'เฉพาะแอดมินและเจ้าหน้าที่'],
    ['private', '👤', 'เฉพาะรายชื่อ',      'ระบุอีเมลที่อนุญาตด้านล่าง'],
  ];
  const m = document.createElement('div'); m.id = 'pgm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'ตั้งสิทธิ์การเข้าถึง');
  m.innerHTML = `<div class="pgm-b acx"><div class="acx-h"><h3>สิทธิ์การเข้าถึงอัลบั้ม</h3><p class="mut">${esc(a.name)}</p></div>
<div class="acx-sc">
<div class="acx-t">ใครดูอัลบั้มนี้ได้</div>
<div class="acx-grid">${opts.map(([v, ic, lbl, desc]) => `<label class="acc-opt${cur === v ? ' on' : ''}"><input type="radio" name="acc" value="${v}"${cur === v ? ' checked' : ''}><span class="acc-ic">${ic}</span><span><b>${lbl}</b><small>${desc}</small></span></label>`).join('')}</div>
<div class="acx-sec" id="acc-priv" style="${cur === 'private' ? '' : 'display:none'}"><label class="acx-t" for="acc-emails">อีเมลที่อนุญาต<small class="mut">หนึ่งอีเมลต่อบรรทัด</small></label><textarea id="acc-emails" class="acx-ta" rows="4" placeholder="someone@nongki.ac.th">${esc((a.allowedEmails || []).join('\n'))}</textarea><p class="mut acx-n">แอดมินและเจ้าหน้าที่เข้าถึงได้เสมอ ไม่ต้องระบุ</p></div>
<div class="acx-sec" id="acc-up" style="${cur === 'members' || cur === 'private' ? '' : 'display:none'}"><div class="acx-t">ใครเพิ่มรูปได้</div><label class="acx-sw"><span><b>ให้ผู้ที่ไม่ใช่แอดมินเพิ่มรูป/วิดีโอได้</b><small id="acc-upd"></small></span><input type="checkbox" id="acc-upchk" class="acx-chk"${a.memberUpload ? ' checked' : ''}><i aria-hidden="true"></i></label></div>
</div>
<div class="foot acx-f"><button type="button" class="btn line" data-a="aix">ยกเลิก</button><button type="button" class="btn" data-a="aasave">บันทึก</button></div></div>`;
  m.addEventListener('click', e => { if (e.target === m) closePG(); });
  document.body.appendChild(m); S.accId = id;
  // แสดง/ซ่อน textarea อีเมลเมื่อเลือก private
  m.querySelectorAll('input[name="acc"]').forEach(r => {
    r.addEventListener('change', () => {
      m.querySelectorAll('.acc-opt').forEach(o => o.classList.toggle('on', o.querySelector('input').checked));
      accSync(r.value);
    });
  });
  accSync(cur);
}
// แสดง/ซ่อนช่องอีเมลและตัวเลือก "เพิ่มภาพได้" ตามสิทธิ์ที่เลือก (ตัวเลือกเพิ่มภาพมีเฉพาะ บุคลากรโรงเรียน / เฉพาะรายชื่อ)
function accSync(v) {
  $('#acc-priv').style.display = v === 'private' ? '' : 'none';
  $('#acc-up').style.display = v === 'members' || v === 'private' ? '' : 'none';
  $('#acc-upd').textContent = v === 'private' ? 'เฉพาะอีเมลในรายชื่อ · เพิ่มได้อย่างเดียว ลบ/แก้ไขไม่ได้' : 'ทุกคนในโดเมน · เพิ่มได้อย่างเดียว ลบ/แก้ไขไม่ได้';
}
async function saveAccess(btn) {
  const id = S.accId, a = id && S.acts.find(x => x.id === id); if (!a) return;
  const access = document.querySelector('input[name="acc"]:checked')?.value; if (!access) return;
  const allowedEmails = access === 'private'
    ? ($('#acc-emails').value || '').split('\n').map(s => s.trim().toLowerCase()).filter(Boolean)
    : [];
  btn.disabled = true;
  try {
    const memberUpload = (access === 'members' || access === 'private') && $('#acc-upchk').checked;
    await call('setAccess')({ id, access, allowedEmails, memberUpload });
    a.access = access; a.allowedEmails = allowedEmails; if (memberUpload) a.memberUpload = true; else delete a.memberUpload;
    if (access === 'private' || access === 'public') delete a.shareCover;
    closePG(); if (S.alb && S.alb.a.id === id) { S.alb.a = a; album(); }
    const LABEL = { public: 'สาธารณะ', members: 'บุคลากรโรงเรียน', staff: 'เจ้าหน้าที่', private: 'เฉพาะรายชื่อ' };
    toast('ตั้งสิทธิ์เป็น: ' + LABEL[access] + (memberUpload ? ' · เพิ่มภาพได้' : ''));
  } catch (er) { btn.disabled = false; toast('บันทึกไม่สำเร็จ: ' + er.message); }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b) return; const k = b.dataset.a;
  if (k === 'ashare') shareAlbum();
  else if (k === 'aix') closePG();
  else if (S.admin && k === 'ainfo') openInfo(b.dataset.id);
  else if (S.admin && k === 'aisave') saveInfo(b);
  else if (S.admin && k === 'aaccess') openAccess(b.dataset.id);
  else if (S.admin && k === 'aasave') saveAccess(b);
});
// v38 ---------- จัดการภาพในอัลบั้ม: ตั้งปก · ลบภาพ · ย้ายไปวันอื่น/อัลบั้มอื่น (ใช้ในโหมด \"เลือกภาพ/ซ่อนภาพ\") ----------
const selPhotos = () => S.alb.all.filter(p => S.pick.has(p.id));
// เรียกฟังก์ชันเป็นชุดละ 100 ภาพ (กันหมดเวลา) แล้วรวมผล
async function photoBatch(fn, ids, extra, label) {
  const r = { ok: 0, failed: 0, error: '' };
  for (let i = 0; i < ids.length; i += 100) {
    if (ids.length > 100) toast(`${label} ${Math.min(i + 100, ids.length)} / ${ids.length}`);
    const d = (await call(fn)({ ids: ids.slice(i, i + 100), ...extra })).data;
    r.ok += d.deleted ?? d.moved ?? 0; r.failed += d.failed || 0; r.error = r.error || d.error || '';
  }
  return r;
}
async function reloadAlbum() {   // หลังลบ/ย้ายภาพ: โหลดข้อมูลอัลบั้มและภาพใหม่ให้ตรงกับเซิร์ฟเวอร์
  const id = S.alb.a.id; S.ph = new Map(); if (S.fx) S.fx.at = 0;
  await loadActs(true); const a = S.acts.find(x => x.id === id); if (!a) return go('activities');
  await loadAlbum(id, true); S.alb = { a, all: albumPhotos(id), day: S.alb.day }; S.pick = new Set(); album();
}
async function setCover(day) {
  const [p] = selPhotos(); if (!p) return; const a = S.alb.a;
  try {
    const r = (await call('setCover')({ id: a.id, photoId: p.id, ...(day ? { day: pday(p) } : {}) })).data;
    if (day) { a.dayStats = { ...(a.dayStats || {}), [r.day]: { ...(a.dayStats?.[r.day] || { count: 0 }), coverId: r.coverId } }; } else { a.coverId = r.coverId; a.coverCustom = true; }
    S.pick = new Set(); album(); toast(day ? `ตั้งเป็นปกของวันที่ ${dayNo(a, r.day)} แล้ว` : 'ตั้งเป็นปกอัลบั้มแล้ว');
  } catch (er) { toast(er.message); }
}
async function deleteSelected(btn) {
  const L = selPhotos(); if (!L.length) return toast('เลือกภาพก่อน');
  if (!confirm(`ลบ ${L.length} ภาพที่เลือก ?\n\nภาพจะหายจากเว็บและไฟล์ใน Google Drive จะถูกย้ายไปถังขยะ (กู้คืนได้จาก Drive เท่านั้น)\nการลบนี้ย้อนกลับในเว็บไม่ได้`)) return;
  btn.disabled = true;
  try {
    const r = await photoBatch('deletePhotos', L.map(p => p.id), {}, 'กำลังลบ');
    await reloadAlbum(); toast(r.failed ? `ลบแล้ว ${r.ok} ภาพ ลบไม่สำเร็จ ${r.failed} ภาพ: ${r.error}` : `ลบแล้ว ${r.ok} ภาพ`);
  } catch (er) { btn.disabled = false; toast(er.message); }
}
function openMove(mode) {
  const L = selPhotos(), a = S.alb.a; if (!L.length) return toast('เลือกภาพก่อน'); closePG();
  const m = document.createElement('div'); m.id = 'pgm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
  let body;
  if (mode === 'day') {
    const days = daysOf(a), opt = (v, t, sub) => `<button type="button" class="mv" data-a="mvday" data-v="${esc(v)}"><b>${esc(t)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
    body = `<h3>ย้ายไปวันอื่น</h3><p class="mut">ภาพที่เลือก ${L.length} ภาพ · เลือกวันที่ต้องการ</p><div class="ul scroll mvl">`
      + days.map((k, i) => opt(k, `วันที่ ${i + 1} · ${WDS[dow(k)]} ${sday(k)}`)).join('')
      + opt('all', 'รวมทั้งหมด (ไม่แยกวัน)', 'ภาพจะอยู่เฉพาะแท็บ "ทุกวัน"') + opt('', 'ตามเวลาที่อัปโหลดขึ้น Drive', 'กลับเป็นค่าเริ่มต้น') + '</div>';
  } else {
    body = `<h3>ย้ายไปอัลบั้มอื่น</h3><p class="mut">ภาพที่เลือก ${L.length} ภาพ · ไฟล์ใน Drive จะถูกย้ายไปโฟลเดอร์ปลายทาง วันของภาพจะนับตามเวลาที่อัปโหลด</p><div class="row"><input id="mvq" type="search" placeholder="ค้นหาชื่ออัลบั้มหรือวันที่" aria-label="ค้นหาอัลบั้มปลายทาง"></div><div class="ul scroll mvl" id="mvl"></div>`;
  }
  m.innerHTML = `<div class="pgm-b">${body}<div class="foot"><span></span><button type="button" class="btn line" data-a="aix">ยกเลิก</button></div></div>`;
  m.addEventListener('click', e => { if (e.target === m) closePG(); });
  document.body.appendChild(m);
  if (mode === 'album') {
    const draw = () => {
      const q = ($('#mvq').value || '').trim().toLowerCase();
      $('#mvl').innerHTML = S.acts.filter(x => x.id !== a.id && (!q || (x.name || '').toLowerCase().includes(q) || fmtR(x).toLowerCase().includes(q))).sort(byNew).slice(0, 60)
        .map(x => `<button type="button" class="mv" data-a="mvalb" data-id="${x.id}"><b>${esc(x.name)}</b><small>${esc([fmtR(x), (x.count || 0) + ' ภาพ'].filter(Boolean).join(' · '))}</small></button>`).join('') || '<p class="mut">ไม่พบอัลบั้ม</p>';
    };
    $('#mvq').oninput = draw; draw(); $('#mvq').focus();
  }
}
async function doMove(extra, okMsg) {
  const L = selPhotos(); if (!L.length) return closePG();
  closePG();
  try {
    const r = await photoBatch('movePhotos', L.map(p => p.id), extra, 'กำลังย้าย');
    await reloadAlbum(); toast(r.failed ? `ย้ายแล้ว ${r.ok} ภาพ ย้ายไม่สำเร็จ ${r.failed} ภาพ: ${r.error}` : okMsg(r.ok));
  } catch (er) { toast(er.message); }
}
// v54 ---------- ตรวจภาพซ้ำ/ใกล้เคียง: ซ้ำเป๊ะดูจาก md5 ของ Drive (ไม่โหลดรูป) · คล้ายกันใช้ dHash จากรูปย่อที่เบราว์เซอร์แคชไว้แล้ว · ย้ายที่เลือกไปถังขยะใน Drive ----------
// dup:start
const exifMs = t => { const m = String(t || '').match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null; };
const ham = (a, b) => { let n = 0; for (let i = 0; i < 64; i++) if (a[i] !== b[i]) n++; return n; };
const dupSize = f => (f.w && f.h ? `${f.w}×${f.h} · ` : '') + (f.s ? (f.s / 1048576).toFixed(1) + ' MB' : '');
function dupPairs(files) {   // จับคู่เฉพาะภาพที่ถ่ายห่างกันไม่เกิน 3 นาที (ไม่มีเวลาถ่าย: เทียบกับภาพชื่อติดกัน 4 ใบ) · ลดจำนวนรูปที่ต้องเปรียบเทียบ
  const A = files.filter(f => f.t != null).sort((x, y) => x.t - y.t), B = files.filter(f => f.t == null).sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true })), out = [];
  for (let i = 0; i < A.length; i++) for (let j = i + 1; j < A.length && j <= i + 12 && A[j].t - A[i].t <= 180000; j++) out.push([A[i].id, A[j].id]);
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length && j <= i + 4; j++) out.push([B[i].id, B[j].id]);
  return out;
}
function dupGroups(v) {
  const par = new Map(v.files.map(f => [f.id, f.id])), find = x => { while (par.get(x) !== x) { par.set(x, par.get(par.get(x))); x = par.get(x); } return x; };
  const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) par.set(a, b); };
  const byMd = new Map(); v.files.forEach(f => f.m && (byMd.get(f.m) || byMd.set(f.m, []).get(f.m)).push(f.id));
  byMd.forEach(L => L.slice(1).forEach(i => uni(L[0], i)));
  v.pairs.forEach(([a, b]) => { const x = v.hash.get(a), y = v.hash.get(b); if (x && y && ham(x, y) <= v.thr) uni(a, b); });
  const gs = new Map(); v.files.forEach(f => { const r = find(f.id); (gs.get(r) || gs.set(r, []).get(r)).push(f); });
  return [...gs.values()].filter(g => g.length > 1).map(fs => {
    const best = fs.reduce((b, f) => (f.w * f.h > b.w * b.h || (f.w * f.h === b.w * b.h && f.s > b.s) ? f : b), fs[0]);   // เก็บภาพความละเอียด/ขนาดไฟล์มากสุดไว้
    return { fs, best: best.id, exact: fs.every(f => f.m && f.m === fs[0].m) };
  }).sort((a, b) => (b.exact - a.exact) || b.fs.length - a.fs.length);
}
// dup:end
async function dHash(id) {
  const im = new Image(); im.src = await img(id, 'thumb', true); await im.decode();   // v65: ต้องใช้ไบต์จริงวาดลง canvas จึงไม่ใช้ลิงก์ตรง
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; return [c, x]; };
  const [c1, x1] = mk(72, 64), [, x2] = mk(9, 8); x1.drawImage(im, 0, 0, 72, 64); x2.drawImage(c1, 0, 0, 9, 8);   // ย่อสองขั้นกันภาพแตกเป็นเม็ด
  const d = x2.getImageData(0, 0, 9, 8).data, g = i => d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114; let h = '';
  for (let r = 0; r < 8; r++) for (let q = 0; q < 8; q++) h += g((r * 9 + q) * 4) > g((r * 9 + q + 1) * 4) ? '1' : '0';
  return h;
}
function dupSum() {
  const v = S.dup; if (!v) return; const L = [...v.trash].map(i => v.byId.get(i)).filter(Boolean), mb = L.reduce((n, f) => n + f.s, 0) / 1048576, go = $('#dpgo');
  $('#dpsum').textContent = L.length ? `เลือกแล้ว ${L.length} ภาพ · คืนพื้นที่ Drive ประมาณ ${mb.toFixed(1)} MB` : ''; go.disabled = !L.length; go.textContent = L.length ? `ย้ายไปถังขยะ (${L.length})` : 'ย้ายไปถังขยะ';
}
function dupRender(reset) {
  const v = S.dup, gs = dupGroups(v), box = $('#dpl'); if (!box) return;
  if (reset) v.trash = new Set(gs.flatMap(g => g.fs.filter(f => f.id !== g.best).map(f => f.id)));
  $('#dpst').textContent = gs.length ? `พบ ${gs.length} กลุ่ม (ซ้ำเป๊ะ ${gs.filter(g => g.exact).length} · คล้ายกัน ${gs.filter(g => !g.exact).length})` : '';
  box.innerHTML = gs.length ? gs.map((g, n) => `<div class="dg"><b>กลุ่ม ${n + 1} <i>${g.exact ? 'ซ้ำเป๊ะ' : 'คล้ายกัน'}</i><span class="mut">${g.fs.length} ภาพ</span></b><div class="dr">${g.fs.map(f =>
    `<label class="dt ${f.id === g.best ? 'best' : ''}"><img data-id="${f.id}" alt="${esc(f.name)}"><small>${esc(f.name)}</small><small>${esc(dupSize(f))}</small>${f.id === g.best ? '<small><b>แนะนำให้เก็บ</b></small>' : ''}<span><input type="checkbox" data-id="${f.id}" ${v.trash.has(f.id) ? 'checked' : ''}> ย้ายไปถังขยะ</span></label>`).join('')}</div></div>`).join('')
    : '<p class="mut">ไม่พบภาพซ้ำหรือใกล้เคียงในอัลบั้มนี้ · ลองเลือก "หลวม" เพื่อให้จับภาพที่ต่างกันเล็กน้อยด้วย</p>';
  box.querySelectorAll('img[data-id]').forEach(im => img(im.dataset.id, 'thumb').then(u => { im.src = u; }).catch(() => {}));
  dupSum();
}
async function openDup() {
  closePG(); const a = S.alb.a;
  const m = document.createElement('div'); m.id = 'pgm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'ตรวจภาพซ้ำ');
  m.innerHTML = `<div class="pgm-b dup"><h3>ตรวจภาพซ้ำ/ใกล้เคียง</h3><p class="mut">${esc(a.name)} · ไฟล์ที่ติ๊กจะถูกย้ายไปถังขยะใน Google Drive (กู้คืนได้จาก Drive)</p>
<div class="dtop"><label>ความคล้าย <select id="dpthr"><option value="3">เข้มงวด</option><option value="6" selected>ปกติ</option><option value="10">หลวม</option></select></label><span id="dpst" class="mut" role="status"></span></div>
<div class="dpl" id="dpl"></div><div class="foot"><span id="dpsum" class="mut"></span><span class="row"><button type="button" class="btn line" data-a="aix">ปิด</button><button type="button" class="btn danger" id="dpgo" data-a="dupgo" disabled>ย้ายไปถังขยะ</button></span></div></div>`;
  document.body.appendChild(m); S.pgm = 'dup';
  const v = S.dup = { thr: 6, trash: new Set(), hash: new Map(), pairs: [], files: [], byId: new Map() }, st = $('#dpst'), live = () => S.pgm === 'dup' && S.dup === v;
  $('#dpthr').onchange = e => { v.thr = +e.target.value; dupRender(true); };
  $('#dpl').onchange = e => { const i = e.target.dataset.id; if (!i) return; e.target.checked ? v.trash.add(i) : v.trash.delete(i); dupSum(); };
  try {
    st.textContent = 'กำลังอ่านข้อมูลไฟล์จาก Drive...';
    const mine = new Map(S.alb.all.filter(p => p.type !== 'video').map(p => [p.id, p]));
    const rows = (await call('dupInfo')({ id: a.id })).data.files.filter(f => mine.has(f.i)); if (!live()) return;
    v.files = rows.map(f => ({ id: f.i, m: f.m, t: exifMs(f.t), w: f.w, h: f.h, s: f.s, name: mine.get(f.i).name || f.i })); v.byId = new Map(v.files.map(f => [f.id, f]));
    v.pairs = dupPairs(v.files);
    const need = [...new Set(v.pairs.flat())], q = need.slice(); let n = 0;
    await Promise.all(Array.from({ length: 4 }, async () => { while (q.length && live()) { const id = q.shift(); try { v.hash.set(id, await dHash(id)); } catch {} st.textContent = `กำลังเปรียบเทียบภาพ ${++n} / ${need.length}`; } }));
    if (!live()) return; dupRender(true);
  } catch (er) { if (live()) st.textContent = er.message || 'ตรวจไม่สำเร็จ'; }
}
async function dupGo(btn) {
  const v = S.dup; if (!v || !v.trash.size) return; const gs = dupGroups(v);
  if (gs.some(g => g.fs.every(f => v.trash.has(f.id)))) return toast('มีกลุ่มที่ติ๊กทิ้งครบทุกภาพ ต้องเหลืออย่างน้อย 1 ภาพต่อกลุ่ม');
  const ids = gs.flatMap(g => g.fs.filter(f => v.trash.has(f.id)).map(f => f.id));
  if (!confirm(`ย้าย ${ids.length} ภาพไปถังขยะ ?\n\nภาพจะหายจากเว็บ และไฟล์ใน Google Drive จะถูกย้ายไปถังขยะ (กู้คืนได้จาก Drive เท่านั้น)`)) return;
  btn.disabled = true;
  try { const r = await photoBatch('deletePhotos', ids, {}, 'กำลังย้ายไปถังขยะ'); closePG(); S.dup = null; await reloadAlbum(); toast(r.failed ? `ย้ายแล้ว ${r.ok} ภาพ ไม่สำเร็จ ${r.failed} ภาพ: ${r.error}` : `ย้ายไปถังขยะแล้ว ${r.ok} ภาพ`); }
  catch (er) { btn.disabled = false; toast(er.message); }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b || !S.admin || !S.alb) return; const k = b.dataset.a;
  if (k === 'adup') openDup();
  else if (k === 'dupgo') dupGo(b);
  else if (k === 'acov') setCover(false);
  else if (k === 'acovd') setCover(true);
  else if (k === 'adelp') deleteSelected(b);
  else if (k === 'amvd') openMove('day');
  else if (k === 'amva') openMove('album');
  else if (k === 'mvday') doMove({ day: b.dataset.v }, n => `ย้าย ${n} ภาพแล้ว`);
  else if (k === 'mvalb') {
    const t = S.acts.find(x => x.id === b.dataset.id); if (!t) return;
    if (confirm(`ย้าย ${selPhotos().length} ภาพไปอัลบั้ม "${t.name}" ?`)) doMove({ to: t.id }, n => `ย้าย ${n} ภาพไปอัลบั้ม "${t.name}" แล้ว`);
  }
});
addEventListener('keydown', e => { if (e.key === 'Escape') { closePG(); faceSheetClose(); document.querySelectorAll('details.dd[open]').forEach(d => d.removeAttribute('open')); } });

// ---------- v43 · ดาวน์โหลดหลายภาพ / ทั้งอัลบั้ม (รวมเป็นไฟล์ ZIP · ภาพขนาดเต็ม · ไม่ต้องใช้ไลบรารีเสริม) ----------
const dlImgs = l => l.filter(p => p.type !== 'video');
function dlMenu(vis, list, day) {   // v55: ปุ่มดาวน์โหลดเมนูเดียว (เดิมแยก 3 ปุ่ม)
  const all = dlImgs(vis).length, one = day ? dlImgs(list).length : 0;
  if (S.dl) return `<button type="button" class="btn line" data-a="dlmode" aria-pressed="true">ยกเลิกการเลือก</button>`;
  return `<details class="dd"><summary class="btn line">ดาวน์โหลด ▾</summary><div class="ddm">`
    + (all ? `<button type="button" data-a="dlalbum">ดาวน์โหลดทั้งอัลบั้ม<small>${all} ภาพ</small></button>` : '')
    + (day && one && one !== all ? `<button type="button" data-a="dlday">ดาวน์โหลดเฉพาะ${day.startsWith('f-') ? 'อัลบั้มย่อยนี้' : 'วันนี้'}<small>${one} ภาพ</small></button>` : '')
    + `<button type="button" data-a="dlmode">เลือกภาพที่จะดาวน์โหลด<small>ติ๊กเฉพาะภาพที่ต้องการ</small></button></div></details>`;
}
document.addEventListener('click', e => { document.querySelectorAll('details.dd[open]').forEach(d => { if (!d.contains(e.target) || e.target.closest('.ddm button')) d.removeAttribute('open'); }); });
function dlGrid(list) {
  const L = dlImgs(list); if (!L.length) return '<p class="mut c">ไม่พบภาพ</p>';
  return '<div class="grid dlg">' + L.map((p, i) => `<div class="card pk${S.dpick.has(p.id) ? ' on' : ''}" data-n="${String(i + 1).padStart(2, '0')}" data-a="dlpick" data-pid="${p.id}">${lazy(p.id)}<span class="ck" aria-hidden="true"></span></div>`).join('') + '</div><div class="dlgap"></div>';
}
const dlBar = () => '<div class="dlbar" id="dlbar" role="toolbar" aria-label="ดาวน์โหลดภาพที่เลือก"><span id="dlc"></span><button type="button" class="btn line sm" data-a="dlsel">เลือกทั้งหมด</button><button type="button" class="btn line sm" data-a="dlnone">ล้าง</button><button type="button" class="btn sm" id="dlgo" data-a="dlgo">ดาวน์โหลด</button></div>';
const dlPicked = () => dlImgs(S.list || []).filter(p => S.dpick.has(p.id));
function dlStat() {
  const c = $('#dlc'); if (!c) return;
  const n = dlPicked().length; c.textContent = n ? `เลือก ${n} ภาพ` : 'แตะภาพเพื่อเลือก';
  const g = $('#dlgo'); g.disabled = !n; g.textContent = n ? `ดาวน์โหลด (${n})` : 'ดาวน์โหลด';
  main.querySelectorAll('[data-pid]').forEach(x => x.classList.toggle('on', S.dpick.has(x.dataset.pid)));
}
let DLBUSY = null;
const safeName = s => String(s || 'photo').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 100) || 'photo';
const saveBlob = (blob, name) => { const a = document.createElement('a'), u = URL.createObjectURL(blob); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 120000); };
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u => { let c = -1; for (let i = 0; i < u.length; i++) c = CRC_T[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
// ZIP แบบไม่บีบอัด (JPEG บีบซ้ำไม่ได้ผลอยู่แล้ว) ประกอบจาก Blob โดยตรง ไม่ต้องก๊อปข้อมูลซ้ำ
class ZipPart {
  constructor() { this.parts = []; this.cen = []; this.off = 0; this.n = 0; this.bytes = 0; const d = new Date(); this.tm = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1; this.dt = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate(); }
  add(name, blob, crc) {
    const nb = new TextEncoder().encode(name), h = new DataView(new ArrayBuffer(30)), sz = blob.size;
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(10, this.tm, true); h.setUint16(12, this.dt, true);
    h.setUint32(14, crc, true); h.setUint32(18, sz, true); h.setUint32(22, sz, true); h.setUint16(26, nb.length, true);
    this.parts.push(h.buffer, nb, blob); this.cen.push({ nb, crc, sz, off: this.off }); this.off += 30 + nb.length + sz; this.n++; this.bytes += sz;
  }
  blob() {
    const c = []; let cs = 0;
    this.cen.forEach(e => {
      const h = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x02014b50, true); h.setUint16(4, 20, true); h.setUint16(6, 20, true); h.setUint16(8, 0x0800, true); h.setUint16(12, this.tm, true); h.setUint16(14, this.dt, true);
      h.setUint32(16, e.crc, true); h.setUint32(20, e.sz, true); h.setUint32(24, e.sz, true); h.setUint16(28, e.nb.length, true); h.setUint32(42, e.off, true);
      c.push(h.buffer, e.nb); cs += 46 + e.nb.length;
    });
    const t = new DataView(new ArrayBuffer(22)); t.setUint32(0, 0x06054b50, true); t.setUint16(8, this.n, true); t.setUint16(10, this.n, true); t.setUint32(12, cs, true); t.setUint32(16, this.off, true);
    return new Blob([...this.parts, ...c, t.buffer], { type: 'application/zip' });
  }
}
// ดาวน์โหลด: แอดมินได้ต้นฉบับ · คนอื่นได้ภาพด้านยาว 2048px (ฝั่งเซิร์ฟเวอร์บังคับด้วย)
const dlSize = () => S.admin ? 'full' : 'large';
// โหลดตรงจาก Google Drive (ไม่ผ่าน Function/Hosting) · 'admin' = แอดมิน/เจ้าหน้าที่ · 'all' = ผู้ใช้ที่ล็อกอินทุกคน (ต้องเปิดสิทธิ์ใน Drive ก่อน) · '' = ปิด
const DRIVE_DL = 'teachers';   // 'teachers' = แอดมิน/เจ้าหน้าที่ + อีเมลที่ไม่ขึ้นต้นด้วยตัวเลขล้วน (นักเรียนใช้เลขประจำตัว เช่น 31079@) · ปรับเป็น 'all' เมื่อเพิ่มนักเรียนเข้า Drive แล้ว
const useDrive = () => !!auth.currentUser && (DRIVE_DL === 'all' || ((DRIVE_DL === 'admin' || DRIVE_DL === 'teachers') && S.admin) || (DRIVE_DL === 'teachers' && !/^\d+$/.test((auth.currentUser.email || '').split('@')[0])));
const driveOpen = url => { const x = document.createElement('a'); x.href = `${url}${url.includes('?') ? '&' : '?'}authuser=${encodeURIComponent(auth.currentUser.email)}`; x.target = '_blank'; x.rel = 'noopener'; document.body.appendChild(x); x.click(); x.remove(); };
const driveFile = id => driveOpen(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`);
const dlName = (p, b) => { const n = safeName(p.name || p.id + '.jpg'); return !S.admin && b.type === 'image/jpeg' && !/\.jpe?g$/i.test(n) ? n.replace(/\.[^.]*$/, '') + '.jpg' : n; };   // ย่อแล้วเป็น JPEG นามสกุลต้องตรง
async function dlFetch(id, sig) {   // (ไม่ผ่านแคชของหน้าจอ จะได้ไม่ดันภาพที่กำลังดูออก) ลองใหม่ได้ 2 ครั้ง
  for (let t = 0; ; t++) {
    try {
      const r = await fetch(`/api/image?id=${id}&size=${dlSize()}`, { headers: { Authorization: 'Bearer ' + await auth.currentUser.getIdToken() }, signal: sig });
      if (!r.ok) throw new Error(r.status);
      return await r.blob();
    } catch (e) { if (sig.aborted || t >= 2) throw e; await sleep(700 * (t + 1)); }
  }
}
async function dlRun(list, label) {
  const L = dlImgs(list); if (!L.length) return toast('ไม่มีภาพให้ดาวน์โหลด');
  if (L.length === 1 && useDrive()) return driveFile(L[0].id);
  if (DLBUSY) return toast('กำลังดาวน์โหลดอยู่ รอสักครู่นะ');
  const ac = DLBUSY = new AbortController(), sig = ac.signal;
  if (L.length === 1) {
    try { toast('กำลังโหลดภาพ...'); const b = await dlFetch(L[0].id, sig); saveBlob(b, dlName(L[0], b)); toast('ดาวน์โหลดแล้ว'); }
    catch { toast('ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง'); } finally { DLBUSY = null; }
    return;
  }
  const el = document.createElement('div'); el.className = 'dlp'; el.setAttribute('role', 'status');
  el.innerHTML = '<b></b><progress max="1" value="0"></progress><small>เก็บแท็บนี้ไว้จนกว่าจะเสร็จ · ไฟล์ใหญ่จะแบ่งเป็นหลายไฟล์ ZIP ให้อัตโนมัติ</small><button type="button" class="btn line sm" data-a="dlcancel">ยกเลิก</button>';
  document.body.appendChild(el);
  const tx = el.querySelector('b'), pb = el.querySelector('progress'), LIM = (matchMedia('(pointer:coarse)').matches ? 120 : 220) * 1048576;
  const base = safeName(label), used = new Map(); let cur = new ZipPart(), idx = 0, done = 0, fail = 0, parts = 0;
  const uniq = n => { const k = n.toLowerCase(), c = used.get(k) || 0; used.set(k, c + 1); if (!c) return n; const i = n.lastIndexOf('.'); return i > 0 ? `${n.slice(0, i)} (${c + 1})${n.slice(i)}` : `${n} (${c + 1})`; };
  const emit = async (z, last) => { if (!z.n) return; const nm = last && !parts ? `${base}.zip` : `${base}-ส่วนที่ ${++parts}.zip`; if (last && parts) parts++; saveBlob(z.blob(), nm); await sleep(500); };
  const upd = () => { tx.textContent = `กำลังเตรียมไฟล์ ${done}/${L.length} ภาพ`; pb.value = done / L.length; };
  upd();
  const worker = async () => {
    while (idx < L.length && !sig.aborted) {
      const p = L[idx++];
      try {
        const b = await dlFetch(p.id, sig), crc = crc32(new Uint8Array(await b.arrayBuffer()));
        cur.add(uniq(dlName(p, b)), b, crc);
        if ((cur.bytes >= LIM || cur.n >= 2000) && idx < L.length) { const z = cur; cur = new ZipPart(); await emit(z, false); }
      } catch { if (sig.aborted) return; fail++; }
      done++; upd();
    }
  };
  try {
    await Promise.all(Array.from({ length: 4 }, worker));
    if (sig.aborted) toast('ยกเลิกการดาวน์โหลดแล้ว');
    else if (done === fail) toast('ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง');
    else { await emit(cur, true); toast(`เตรียมไฟล์เสร็จแล้ว ${done - fail} ภาพ${fail ? ` (ไม่สำเร็จ ${fail})` : ''}${parts > 1 ? ` · แบ่งเป็น ${parts} ไฟล์` : ''}`); }
  } catch (e) { toast('ดาวน์โหลดไม่สำเร็จ: ' + (e.message || e)); }
  finally { el.remove(); DLBUSY = null; }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b) return; const k = b.dataset.a; if (!k.startsWith('dl')) return;
  if (k === 'dlcancel') return DLBUSY?.abort();
  if (!S.alb) return; const { a, all, day } = S.alb, vis = all.filter(shown);
  if (k === 'dlmode') { S.dl = !S.dl; S.dpick = new Set(); album(); }
  else if (k === 'dlpick') { const id = b.dataset.pid; S.dpick.has(id) ? S.dpick.delete(id) : S.dpick.add(id); dlStat(); }
  else if (k === 'dlsel') { dlImgs(S.list).forEach(p => S.dpick.add(p.id)); dlStat(); }
  else if (k === 'dlnone') { S.dpick = new Set(); dlStat(); }
  else if (k === 'dlgo') dlRun(dlPicked(), a.name + '-ภาพที่เลือก');
  else if (k === 'dlalbum') {   // อัลบั้มที่มีโฟลเดอร์อัปโหลดแยก (2 โฟลเดอร์) ยังรวม ZIP แบบเดิม เพื่อไม่ให้ภาพตกหล่น
    if (useDrive() && (!a.uploadFolderId || a.uploadFolderId === a.id)) driveOpen(`https://drive.google.com/drive/folders/${encodeURIComponent(a.id)}`);
    else dlRun(vis, a.name);
  }
  else if (k === 'dlday') dlRun(S.list, `${a.name}-${subOf(a, day) ? subOf(a, day).name : a.date && day >= a.date ? 'วันที่ ' + dayNo(a, day) : day}`);
});

// ---------- ดูภาพเต็ม ----------
async function lb(i, dir = 0) {
  const n = S.list.length; if (!n) return; S.li = (i + n) % n;
  const p = S.list[S.li], k = ++S.lk, im = $('#lbImg'), d = $('#dl'), box = $('#lb'), was = box.classList.contains('on');
  box.classList.add('on'); $('#lbn').textContent = `${S.li + 1} / ${n}`; d.href = '#';
  let shown = false;
  const put = u => {   // ใส่ภาพ + เล่นอนิเมชันเข้าครั้งเดียวต่อการเปลี่ยนภาพ (หลังภาพพร้อมแล้ว จึงไม่กระพริบภาพเก่า)
    im.src = u; im.style.opacity = '';
    if (shown) return; shown = true;
    if (was && !REDUCE.matches && im.animate) im.animate(dir ? [{ opacity: 0, transform: `translateX(${dir * 32}px) scale(.98)` }, { opacity: 1, transform: 'none' }] : [{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: 'cubic-bezier(.22,.8,.2,1)' });
  };
  const ready = async size => {   // โหลด + ถอดรหัสให้เสร็จก่อนค่อยสลับ
    const u = await img(p.id, size); if (k !== S.lk) return null;
    try { const t = new Image(); t.src = u; await t.decode(); } catch {}
    return k === S.lk ? u : null;
  };
  const th = fresh(p.id + 'thumb');
  if (th) put(th); else im.style.opacity = 0;   // มีภาพย่อในเครื่องแล้วโชว์ทันที ไม่งั้นซ่อนภาพเก่าไว้
  try {
    const m = await ready('mid'); if (!m) return; put(m);
    if (n > 1) { const q = S.list[(S.li + (dir < 0 ? -1 : 1) + n) % n]; if (q && q.id !== p.id) img(q.id, 'mid').catch(() => {}); }   // v58: โหลดล่วงหน้าแค่ภาพถัดไปตามทิศที่กด (เดิม 2 ภาพ)
    // v53: ไม่โหลดภาพเต็ม (full) อัตโนมัติอีกต่อไป เพื่อประหยัด Hosting bandwidth · โหลดเฉพาะตอนกดปุ่ม "ดาวน์โหลดภาพ"
  } catch {}
}
$('#dl').addEventListener('click', async e => {
  e.preventDefault(); const p = S.list[S.li], b = e.currentTarget; if (!p || b.dataset.busy) return;
  if (useDrive()) return driveFile(p.id);
  b.dataset.busy = 1; const t0 = b.textContent; b.textContent = 'กำลังโหลด...';
  try {
    const headers = {}; if (auth.currentUser) headers.Authorization = 'Bearer ' + await auth.currentUser.getIdToken();
    const r = await fetch(`/api/image?id=${p.id}&size=${dlSize()}`, { headers }); if (!r.ok) throw new Error(r.status);
    const f = await r.blob(); saveBlob(f, dlName(p, f));
  } catch { toast('ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง'); }
  finally { b.textContent = t0; delete b.dataset.busy; }
});
addEventListener('keydown', e => { if (!$('#lb').classList.contains('on')) return; if (e.key === 'ArrowLeft') lb(S.li - 1, -1); if (e.key === 'ArrowRight') lb(S.li + 1, 1); if (e.key === 'Escape') $('#lb').classList.remove('on'); });
let tx = 0, ty = 0; $('#lb').addEventListener('touchstart', e => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
$('#lb').addEventListener('touchend', e => { const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) lb(S.li + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1); });

// ---------- ค้นหาด้วยใบหน้า ----------
const FACE_JS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.12/dist/face-api.js';
let faceLib;
const loadFaceLib = () => window.faceapi ? Promise.resolve() : (faceLib ||= new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = FACE_JS; s.onload = ok;
  s.onerror = () => { faceLib = null; no(new Error('โหลดตัวค้นหาใบหน้าไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่')); };
  document.head.appendChild(s);
}));
async function loadModels() {
  if (S.models) return;
  await loadFaceLib();
  await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(MODELS), faceapi.nets.faceLandmark68Net.loadFromUri(MODELS), faceapi.nets.faceRecognitionNet.loadFromUri(MODELS)]);
  S.models = true;
}
const detect = el => faceapi.detectAllFaces(el, new faceapi.TinyFaceDetectorOptions({ inputSize: 512 })).withFaceLandmarks().withFaceDescriptors();
const dist = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0));
// เก็บเฉพาะใบหน้าที่คุณภาพพอ: ตรวจจับมั่นใจ ≥ 0.6 และสูง ≥ MIN_FACE พิกเซลในภาพที่วิเคราะห์ (ใบหน้าเล็ก/เบลอในภาพหมู่ทำให้จับคู่ผิดมาก)
const MIN_FACE = 60;
const descs = found => found.filter(x => x.detection.score >= 0.6 && x.detection.box.height >= MIN_FACE).map(x => ({ d: Array.from(x.descriptor).map(v => +v.toFixed(4)) }));
// ---------- ดัชนีใบหน้า (รายกิจกรรม · เก็บแบบ 8-bit ในคอลเลกชัน faceidx · แคชไว้ใน IndexedDB) ----------
const FX = 'faceidx', FQ = 254, FACE_MAYBE = 0.52, FMAX_FACES = 3000, FMAX_PHOTOS = 600, FPAGE = 60;
// <pure>
const q8 = d => { const o = new Int8Array(128); for (let i = 0; i < 128; i++) o[i] = Math.round(Math.max(-0.5, Math.min(0.5, d[i])) * FQ); return o; };
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function packParts(act, list) {   // list: [{id, faces:[Int8Array]}] -> เอกสารย่อยไม่เกิน ~FMAX_FACES ใบหน้า (ราว 0.5 MB) ต่อเอกสาร
  const parts = []; let cur = null;
  for (const e of list) {
    if (!cur || cur.ids.length >= FMAX_PHOTOS || (cur.ids.length && cur.fp.length + e.faces.length > FMAX_FACES)) { cur = { ids: [], fp: [], f: [] }; parts.push(cur); }
    e.faces.forEach(f => { cur.fp.push(cur.ids.length); cur.f.push(f); });
    cur.ids.push(e.id);
  }
  return parts.map((p, k) => { const u = new Int8Array(p.f.length * 128); p.f.forEach((f, i) => u.set(f, i * 128)); return { id: `${act}_${k}`, data: { v: 1, act, ids: p.ids, fp: p.fp, fd: b64(new Uint8Array(u.buffer)) } }; });
}
function partEntries(d) {   // เอกสารย่อย -> Map(photoId -> [Int8Array])
  const u = new Int8Array(d.fd ? unb64(d.fd).buffer : 0), m = new Map((d.ids || []).map(id => [id, []]));
  (d.fp || []).forEach((pi, i) => m.get(d.ids[pi]).push(u.slice(i * 128, i * 128 + 128)));
  return m;
}
function faceMatch(q, year) {   // คืน [{id, d}] เรียงใกล้ -> ไกล (ค่าต่ำสุดต่อภาพ) เฉพาะที่ d <= FACE_MAYBE
  const A = new Map(S.acts.map(a => [a.id, a])), lim = FACE_MAYBE * FACE_MAYBE, best = new Map();
  for (const p of S.fx.parts.values()) {
    const a = A.get(p.act); if (!a || (year && String(a.year) !== String(year))) continue;
    for (let i = 0, n = p.fp.length; i < n; i++) {
      let s = 0; const o = i * 128;
      for (let j = 0; j < 128 && s <= lim; j++) { const v = q[j] - p.u[o + j] / FQ; s += v * v; }
      if (s <= lim) { const id = p.ids[p.fp[i]], d = Math.sqrt(s); if (!(best.get(id) <= d)) best.set(id, d); }
    }
  }
  return [...best].map(([id, d]) => ({ id, d })).sort((x, y) => x.d - y.d);
}
// </pure>
const idb = () => (S.fdb ||= new Promise((ok, no) => { try { const r = indexedDB.open('sbx-face', 2); r.onupgradeneeded = () => { ['parts', 'meta', 'me'].forEach(n => r.result.objectStoreNames.contains(n) || r.result.createObjectStore(n)); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); } catch (e) { no(e); } }));
const idbTx = async (store, mode, fn) => { const d = await idb(); return new Promise((ok, no) => { const t = d.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error); }); };
function faceClear() {   // ออกจากระบบ: ล้างแคชใบหน้าในเครื่อง (เครื่องที่หลายคนใช้ร่วมกัน)
  S.fx = null; const p = S.fdb; S.fdb = null;
  Promise.resolve(p).then(d => d && d.close(), () => {}).finally(() => { try { indexedDB.deleteDatabase('sbx-face'); } catch {} });
}
// ---------- ใบหน้าที่จำไว้ในเครื่อง (เก็บเฉพาะเวกเตอร์ 128 ค่า ไม่เก็บรูป · ผูกกับอีเมล · อยู่ใน DB เดียวกับแคช จึงถูกล้างตอนออกจากระบบ) ----------
const meGet = async () => { try { const m = await idbTx('me', 'readonly', s => s.get('me')); return m && S.user && m.email === S.user.email && Array.isArray(m.d) && m.d.length === 128 ? m.d : null; } catch { return null; } };
const mePut = d => idbTx('me', 'readwrite', s => s.put({ email: S.user.email, d: Array.from(d).map(v => +v.toFixed(4)), t: Date.now() }, 'me'));
const meDel = () => idbTx('me', 'readwrite', s => s.delete('me'));
const meRefresh = async () => { S.me = !!(await meGet()); };
const isTouch = () => matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad/i.test(navigator.userAgent);
function faceSheetClose() { const s = $('#fs'); if (s) s.classList.remove('on'); }
function faceSheet() {   // เลือกวิธีค้นหา: ใบหน้าที่จำไว้ · ถ่ายรูปเดี๋ยวนี้ (มือถือ) · เลือกรูปจากเครื่อง
  let s = $('#fs'); if (!s) { s = document.createElement('div'); s.id = 'fs'; s.dataset.a = 'fsx'; s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-label', 'ค้นหาด้วยใบหน้า'); document.body.appendChild(s); }
  s.innerHTML = '<div class="fs-b"><b>ค้นหาภาพของฉันด้วยใบหน้า</b><p class="mut">รูปที่ใช้ค้นไม่ถูกส่งขึ้นเซิร์ฟเวอร์ วิเคราะห์ในเครื่องนี้เท่านั้น</p>'
    + (S.me ? '<button class="btn" data-a="fsaved">ค้นด้วยใบหน้าที่จำไว้</button>' : '')
    + (isTouch() ? `<button class="btn${S.me ? ' line' : ''}" data-a="fcam">ถ่ายรูปเดี๋ยวนี้</button>` : '')
    + `<button class="btn${S.me || isTouch() ? ' line' : ''}" data-a="ffile">เลือกรูปจากเครื่อง</button>`
    + (S.me ? '<button class="btn line sm" data-a="fforget">ลบใบหน้าที่จำไว้</button>' : '')
    + '<button class="btn line sm" data-a="fsx">ปิด</button></div>';
  requestAnimationFrame(() => { s.classList.add('on'); const f = s.querySelector('.btn'); if (f) f.focus({ preventScroll: true }); });
}
// ซิงก์เฉพาะส่วนที่เปลี่ยน: โหลดแคช แล้วอ่านเฉพาะเอกสารที่ upd ใหม่กว่าที่เคยเห็น (ครั้งแรกอ่านทั้งหมด หลังจากนั้นแทบไม่เสีย reads)
async function faceSync() {
  const fx = (S.fx ||= { parts: new Map(), since: [0, 0], at: 0, loaded: false });
  if (!fx.loaded) {
    fx.loaded = true;
    try { const all = await idbTx('parts', 'readonly', s => s.getAll()), m = await idbTx('meta', 'readonly', s => s.get('since')); (all || []).forEach(p => fx.parts.set(p.id, p)); if (m) fx.since = m; } catch (e) { console.warn(e); }
  }
  if (Date.now() - fx.at < 20000) return fx;
  const snap = await getDocs(query(collection(db, FX), where('upd', '>', new Timestamp(fx.since[0], fx.since[1])), orderBy('upd'))), put = [];
  snap.docs.forEach(d => {
    const x = d.data(), p = { id: d.id, act: x.act, ids: x.ids || [], fp: x.fp || [], u: x.fd ? new Int8Array(unb64(x.fd).buffer) : new Int8Array(0) };
    fx.parts.set(p.id, p); put.push(p);
    const s = x.upd.seconds, n = x.upd.nanoseconds; if (s > fx.since[0] || (s === fx.since[0] && n > fx.since[1])) fx.since = [s, n];
  });
  if (put.length) idbTx('parts', 'readwrite', s => put.forEach(p => s.put(p, p.id))).then(() => idbTx('meta', 'readwrite', s => s.put(fx.since, 'since'))).catch(e => console.warn(e));
  fx.at = Date.now();
  return fx;
}
const faceParts = act => getDocs(query(collection(db, FX), where('act', '==', act))).then(s => s.docs);
async function faceLoad(act) { const m = new Map(); (await faceParts(act)).forEach(s => partEntries(s.data()).forEach((v, k) => m.set(k, v))); return m; }
async function faceWrite(act, m) {   // เขียนดัชนีของกิจกรรมใหม่ทั้งชุด (ส่วนที่เหลือจากชุดเดิมเขียนทับเป็นว่าง เพื่อให้เครื่องอื่นซิงก์ลบตาม)
  const list = [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([id, faces]) => ({ id, faces })), old = await faceParts(act), parts = packParts(act, list), keep = new Set(parts.map(p => p.id));
  const ops = [...parts, ...old.filter(s => !keep.has(s.id)).map(s => ({ id: s.id, data: { v: 1, act, ids: [], fp: [], fd: '' } }))];
  for (let i = 0; i < ops.length; i += 200) { const b = writeBatch(db); ops.slice(i, i + 200).forEach(o => b.set(doc(db, FX, o.id), { ...o.data, upd: serverTimestamp() })); await b.commit(); }
  if (S.fx) S.fx.at = 0;
}
async function faceAdd(act, items) { const m = await faceLoad(act); items.forEach(x => m.set(x.id, x.faces.map(f => q8(f.d)))); await faceWrite(act, m); }
async function fxImg(id) {   // ภาพ mid (1024px · คุณภาพเดิม) ดึงตรง ๆ เพื่อวัดขนาดจริงมานับโควต้า ไม่ผ่านแคชหน้าจอ
  const r = await fetch(`/api/image?id=${id}&size=mid`, { headers: { Authorization: 'Bearer ' + await auth.currentUser.getIdToken() } });
  if (!r.ok) throw new Error(r.status);
  return r.blob();
}
async function faceBuild() {   // แอดมิน: สร้าง/เติมดัชนี (ภาพเก่าที่มี faces ในเอกสารภาพจะย้ายมาโดยไม่ต้องตรวจจับใหม่) · ทำอัลบั้มล่าสุดก่อน และหยุดเองเมื่อครบโควต้าวันนี้
  if (fxLeft().left <= 0) return toast('ครบโควต้าประมวลผลของวันนี้แล้ว กลับมากดต่อพรุ่งนี้ได้เลย');
  const plan = [], acts = [...S.acts].sort((x, y) => (y.date || '').localeCompare(x.date || '') || (y.year || '').toString().localeCompare((x.year || '').toString()));
  for (const a of acts) { const m = await faceLoad(a.id); if (m.size !== (a.count || 0)) plan.push({ a, m }); }
  if (!plan.length) return toast('ประมวลผลใบหน้าครบทุกภาพแล้ว');
  const use = fxUse(); let ready = false, stop = false, done = 0;
  const tick = () => idxUi(done, 0, true, { text: `กำลังประมวลผล · วันนี้ ${use.n} ภาพ · ใช้โควต้า ${mb(use.bytes)}/${FX_DAY_MB} MB`, pct: Math.min(100, use.bytes / FX_DAY * 100) });
  tick();
  for (const { a, m } of plan) {
    const P = await loadAlbum(a.id, true), ids = new Set(P.map(p => p.id)); [...m.keys()].forEach(id => ids.has(id) || m.delete(id));
    const legacy = []; let fresh = 0;
    for (const p of P.filter(p => !m.has(p.id))) {
      try {
        if (Array.isArray(p.faces)) { m.set(p.id, p.faces.map(f => q8(f.d))); legacy.push(p.id); }   // ย้ายของเดิม ไม่ดาวน์โหลดภาพ ไม่กินโควต้า
        else {
          if (use.bytes >= FX_DAY) { stop = true; break; }
          if (!ready) { await loadModels(); ready = true; }
          const blob = await fxImg(p.id); use.bytes += blob.size; use.n++; fxSaveUse(use);
          const u = URL.createObjectURL(blob);
          try { const el = new Image(); el.src = u; await el.decode(); m.set(p.id, descs(await detect(el)).map(f => q8(f.d))); fresh++; } finally { URL.revokeObjectURL(u); }
        }
      } catch (er) { console.warn(p.id, er); }
      done++; tick(); if (fresh >= 50) { await faceWrite(a.id, m); fresh = 0; }
    }
    await faceWrite(a.id, m);
    for (let i = 0; i < legacy.length; i += 400) { const b = writeBatch(db); legacy.slice(i, i + 400).forEach(id => b.update(doc(db, 'photos', id), { faces: deleteField() })); await b.commit().catch(e => console.warn(e)); }
    if (stop) break;
  }
  S.ph = new Map();
  toast(stop ? `ครบโควต้าวันนี้แล้ว (ประมวลผล ${use.n} ภาพ · ${mb(use.bytes)} MB) ความคืบหน้าบันทึกไว้ กลับมากดต่อพรุ่งนี้` : 'สร้างดัชนีใบหน้าเสร็จแล้ว');
}
const photoDocs = async ids => { const out = []; await Promise.all(ids.map(id => getDoc(doc(db, 'photos', id)).then(d => { if (d.exists()) out.push({ id: d.id, ...d.data() }); }).catch(() => {}))); return out; };   // อ่านทีละภาพ: rules ตรวจสิทธิ์รายอัลบั้ม (query แบบ documentId in ... ผ่านไม่ได้) · ภาพในอัลบั้มที่ไม่มีสิทธิ์จะถูกข้ามเงียบๆ
async function faceMore() { const v = S.fv, ids = v.items.slice(v.n, v.n + FPAGE).map(x => x.id); (await photoDocs(ids)).forEach(p => v.docs.set(p.id, p)); ids.forEach(id => v.docs.has(id) || v.docs.set(id, null)); v.n += ids.length; }
async function faceRun(q, keep) {   // keep: 'one' = รูปมีหน้าเดียว (เสนอให้จำไว้) · 'multi' = หลายหน้า · 'saved' = ใช้ใบหน้าที่จำไว้
  S.fv = { busy: 'กำลังโหลดดัชนีใบหน้า...' }; if (location.hash === '#face') faceView();
  await Promise.all([faceSync(), meRefresh()]);
  S.fv = { q, keep, items: faceMatch(q, S.fyear), docs: new Map(), n: 0 }; await faceMore();
}
// ตัวตรวจจับของรูปที่ใช้ค้น: SSD MobileNet แม่นกว่า Tiny (ใช้กับรูปค้นแค่ 1-5 รูป จึงไม่ช้า) · โหลดไม่ได้ก็ถอยไปใช้ Tiny
async function loadSsd() { if (S.ssd) return; try { await faceapi.nets.ssdMobilenetv1.loadFromUri(MODELS); S.ssd = 1; } catch (e) { console.warn(e); S.ssd = -1; } }
const detectQ = el => S.ssd === 1 ? faceapi.detectAllFaces(el, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.6 })).withFaceLandmarks().withFaceDescriptors() : detect(el);
const biggest = L => L.slice().sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
const avgDesc = L => { const o = new Array(128).fill(0); L.forEach(d => d.forEach((v, i) => { o[i] += v / L.length; })); return o; };
async function queryFace(file) {   // -> { d: เวกเตอร์ใบหน้าที่ใหญ่สุด (เฉลี่ยกับภาพกลับซ้ายขวา), n: จำนวนใบหน้าในรูป, h: ความสูงใบหน้า px }
  const img = await faceapi.bufferToImage(file), found = await detectQ(img); if (!found.length) return null;
  const f = biggest(found); let d = Array.from(f.descriptor);
  try {
    const c = document.createElement('canvas'); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
    const x = c.getContext('2d'); x.translate(c.width, 0); x.scale(-1, 1); x.drawImage(img, 0, 0);
    const g = await detectQ(c); if (g.length) { const h = Array.from(biggest(g).descriptor); if (dist(d, h) < 0.4) d = avgDesc([d, h]); }
  } catch (e) { console.warn(e); }
  return { d, n: found.length, h: f.detection.box.height };
}
async function faceSearch(files) {   // files: รูปเดียวหรือหลายรูป (สูงสุด 5) ของคนเดียวกัน · หลายรูป = เฉลี่ยเวกเตอร์ แม่นกว่ารูปเดียวมาก
  files = [].concat(files).slice(0, 5);
  S.fv = { busy: 'กำลังวิเคราะห์ใบหน้า...' }; location.hash === '#face' ? faceView() : go('face');
  try {
    await loadModels(); await loadSsd();
    const R = []; for (const f of files) { const r = await queryFace(f); if (r) R.push(r); }   // รูปไม่ถูกส่งขึ้นเซิร์ฟเวอร์
    if (!R.length) S.fv = { msg: 'ไม่พบใบหน้าในรูป ลองรูปที่เห็นหน้าชัดขึ้น' };
    else {
      const ok = R.filter(r => dist(r.d, R[0].d) <= 0.55);   // ตัดรูปที่ไม่ใช่คนเดียวกับรูปแรก
      if (Math.max(...ok.map(r => r.h)) < 70) S.fv = { msg: 'ใบหน้าในรูปเล็กเกินไป ลองรูปที่ถ่ายใกล้ขึ้น หรือครอบให้เห็นเฉพาะใบหน้า' };
      else await faceRun(ok.length > 1 ? avgDesc(ok.map(r => r.d)) : R[0].d, ok.length > 1 || R[0].n === 1 ? 'one' : 'multi');
    }
  } catch (e) { S.fv = { msg: 'วิเคราะห์ไม่สำเร็จ: ' + e.message }; }
  if (location.hash === '#face') faceView();
}
async function faceSaved() {   // กดปุ่มเดียว: ใช้ใบหน้าที่จำไว้ในเครื่อง ไม่ต้องโหลดโมเดลหรือเลือกรูป
  S.fv = { busy: 'กำลังค้นด้วยใบหน้าที่จำไว้...' }; location.hash === '#face' ? faceView() : go('face');
  try {
    const q = await meGet();
    if (!q) { S.me = false; S.fv = { msg: 'ไม่พบใบหน้าที่จำไว้ในเครื่องนี้ ลองถ่ายรูปหรือเลือกรูปใหม่' }; }
    else await faceRun(q, 'saved');
  } catch (e) { S.fv = { msg: 'ค้นหาไม่สำเร็จ: ' + e.message }; }
  if (location.hash === '#face') faceView();
}
function faceView() {
  const v = S.fv; if (!v) return home();
  const D = v.items ? v.items.slice(0, v.n).map(x => ({ x, p: v.docs.get(x.id) })).filter(o => o.p && shown(o.p)) : [], A = D.filter(o => o.x.d <= THRESHOLD), B = D.filter(o => o.x.d > THRESHOLD);
  S.list = [...A, ...B].map(o => o.p);
  const more = !!v.items && v.n < v.items.length, ys = [...new Set(S.acts.map(a => String(a.year || '')).filter(Boolean))].sort().reverse();
  const kp = !v.items ? '' : v.keep === 'saved' ? ['<button class="btn sm line" data-a="fforget">ลบใบหน้าที่จำไว้</button>', 'ใช้ใบหน้าที่จำไว้ในเครื่องนี้ ไม่ได้ส่งขึ้นเซิร์ฟเวอร์']
    : v.keep === 'one' ? [`<button class="btn sm line" data-a="fsave">${S.me ? 'เปลี่ยนเป็นใบหน้านี้' : 'จำใบหน้านี้ไว้'}</button>`, 'ครั้งหน้ากดปุ่มเดียวก็ค้นได้ เก็บเฉพาะในเครื่องนี้ ไม่ขึ้นเซิร์ฟเวอร์ ล้างเมื่อออกจากระบบ']
    : v.keep === 'multi' ? ['', 'รูปนี้มีหลายใบหน้า จึงไม่เสนอให้จำไว้ (ใช้รูปที่มีหน้าตัวเองคนเดียว)'] : null;
  const keepRow = kp ? `<div class="row" style="margin:0 0 14px;gap:8px 12px;flex-wrap:wrap;align-items:center">${kp[0]}<small class="mut">${kp[1]}</small></div>` : '';
  const sub = v.busy || v.msg || `พบ ${S.list.length}${more ? '+' : ''} ภาพ`;
  const chips = v.items && ys.length > 1 ? `<div class="row" style="margin:0 0 14px;gap:8px;flex-wrap:wrap"><button class="btn sm${S.fyear ? ' line' : ''}" data-a="fy" data-id="">ทุกปี</button>${ys.map(y => `<button class="btn sm${S.fyear === y ? '' : ' line'}" data-a="fy" data-id="${y}">${y}</button>`).join('')}</div>` : '';
  const grid = (L, off) => '<div class="grid">' + L.map((o, i) => `<div class="card" data-n="${String(i + off + 1).padStart(2, '0')}" data-a="lb" data-i="${i + off}">${lazy(o.p.id)}</div>`).join('') + '</div>';
  main.innerHTML = bar() + hero('ผลค้นหาด้วยใบหน้า', sub, 1) + keepRow + chips + (A.length ? grid(A, 0) : '')
    + (B.length ? '<p class="mut" style="margin:24px 0 10px">อาจใช่ (ความเหมือนต่ำกว่า)</p>' + grid(B, A.length) : '')
    + (v.items && !D.length && !more ? '<p class="mut c">ไม่พบภาพที่ตรง ลองรูปที่เห็นหน้าชัดขึ้น หรือเลือก "ทุกปี"</p>' : '')
    + (more ? '<div class="c" style="margin:20px 0"><button class="btn line" data-a="fmore">ดูเพิ่ม</button></div>' : ''); watch();
}
// โควต้าประมวลผลใบหน้าต่อวัน (นับจากขนาดภาพที่ดาวน์โหลดจริง) = งบ ~3 GB/เดือน ÷ 30 วัน · ปรับเลขนี้ได้ถ้างบเหลือมากหรือน้อยกว่านี้
const FX_DAY_MB = 40, FX_DAY = FX_DAY_MB * 1048576, FX_AVG = 150 * 1024;
const fxDate = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const fxUse = () => { const d = fxDate(); try { const u = JSON.parse(localStorage.getItem('fxday') || 'null'); if (u && u.d === d) return u; } catch {} return { d, bytes: 0, n: 0 }; };   // เก็บในเครื่องนี้ (เครื่องอื่นนับแยกกัน)
const fxSaveUse = u => { try { localStorage.setItem('fxday', JSON.stringify(u)); } catch {} };
const fxLeft = () => { const u = fxUse(), left = Math.max(0, FX_DAY - u.bytes); return { u, left, imgs: Math.floor(left / (u.n >= 20 ? u.bytes / u.n : FX_AVG)) }; };
const mb = x => (x / 1048576).toFixed(1);
function idxUi(d, n, run, day) {   // v34: การ์ด "เตรียมรูปให้ค้นด้วยใบหน้าได้" · state: todo / run / ok · day = ความคืบหน้าของโควต้าวันนี้ขณะทำงาน
  const t = $('#t-idx'); if (!t) return;
  const q = fxLeft(), full = !run && (!n || d >= n), cap = !run && !full && q.left <= 0, b = t.querySelector('button');
  t.dataset.state = run ? 'run' : full ? 'ok' : 'todo';
  $('#fl').textContent = run ? (day ? day.text : n ? `กำลังประมวลผล ${d}/${n} ภาพ` : 'กำลังตรวจรายการ...') : full ? `ค้นด้วยใบหน้าได้ครบทุกภาพแล้ว${n ? ` (${n})` : ''}` : `พร้อมค้นแล้ว ${d}/${n} ภาพ · เหลืออีก ${n - d} · วันนี้ใช้โควต้า ${mb(q.u.bytes)}/${FX_DAY_MB} MB`;
  $('#fpb').style.width = (run && day ? day.pct : n ? Math.min(100, d / n * 100) : full ? 100 : 0) + '%';
  b.textContent = run ? 'กำลังทำ...' : full ? 'ตรวจอีกครั้ง' : cap ? 'ครบโควต้าวันนี้ · กลับมาใหม่พรุ่งนี้' : `ประมวลผลวันนี้ (สูงสุด ≈${q.imgs} ภาพ)`; b.disabled = run || cap;
}
async function faceStat() {
  try {
    const fx = await faceSync(), l = $('#fl'); if (!l) return;
    const A = new Set(S.acts.map(a => a.id)), n = S.acts.reduce((t, a) => t + (a.count || 0), 0); let d = 0; fx.parts.forEach(p => { if (A.has(p.act)) d += p.ids.length; }); d = Math.min(d, n);
    idxUi(d, n, false);
  } catch {}
}

// ---------- แอดมิน: จัดการภาพ (อัปโหลด 3 ขั้นตอน) ----------
function manage() {
  if (!S.admin && !S.acts.some(canUp)) { main.innerHTML = hero('สำหรับผู้ที่ได้รับอนุญาต', 'บัญชีนี้ไม่มีสิทธิ์เพิ่มภาพ', 1); return; }
  if (S.sel && !canUp(S.acts.find(x => x.id === S.sel))) { S.sel = null; S.files = []; }
  if (!S.sel) S.step = 1;
  if (S.step === 3 && !S.run && S.files.length && S.files.every(x => x.st === 'ok')) { S.step = 1; S.sel = null; S.files = []; }   // งานก่อนเสร็จแล้ว กลับเข้าหน้านี้ให้เริ่มใหม่
  const st = ['เลือกกิจกรรม', 'เลือกรูป', 'อัปโหลด'];
  main.innerHTML = hero('จัดการภาพ', 'เพิ่มภาพเข้ากิจกรรมได้ใน 3 ขั้นตอน', 1)
    + `<ol class="steps">${st.map((t, i) => `<li class="${S.step === i + 1 ? 'on' : S.step > i + 1 ? 'done' : ''}"><i>${S.step > i + 1 ? '✓' : i + 1}</i>${t}</li>`).join('')}</ol><div class="panel" id="p"></div>
${S.admin ? `<section class="panel tools"><b>เครื่องมือเสริม</b><p class="mut">ใช้เมื่อรูปใหม่ยังไม่ขึ้น หรือค้นหาด้วยใบหน้าไม่เจอรูปที่เพิ่งอัปโหลด</p>
<div class="tgrid">
<div class="tool" id="t-sync"><span class="ti">${CLOUD}</span><div class="tt"><b>ดึงรูปใหม่จาก Google Drive</b><small class="mut">ใช้เมื่อมีคนนำรูปไปใส่ใน Drive เอง</small></div><button class="btn line sm" data-a="sync">ดึงรูปใหม่</button><button class="btn line sm" data-a="syncpick">เลือกซิงก์รายอัลบั้ม</button></div>
<div class="tool" id="t-idx" data-state="todo"><span class="ti">${FACE}</span><div class="tt"><b>เตรียมรูปให้ค้นด้วยใบหน้าได้</b><small class="mut" id="fl">กำลังตรวจสถานะ...</small><div class="tbar"><i id="fpb"></i></div></div><button class="btn line sm" data-a="idx">ประมวลผลที่เหลือ</button></div>
</div></section>` : ''}`;
  [s1, s2, s3][S.step - 1](); if (S.admin) faceStat();
}
function list() {
  const q = S.q.trim(), L = S.acts.filter(canUp).filter(a => ((a.year || '') + a.name).includes(q)).sort((a, b) => (b.folderCreated || '').localeCompare(a.folderCreated || '') || (b.year || '').localeCompare(a.year || '') || (b.date || '').localeCompare(a.date || ''));   // v57: โฟลเดอร์ที่สร้างล่าสุดอยู่บนสุด (ยังไม่มีข้อมูล = เรียงตามปี/วันที่เหมือนเดิม)
  $('#ls').innerHTML = L.map(a => `<button class="opt ${S.sel === a.id ? 'on' : ''}" data-a="pick" data-id="${a.id}"><span class="dot" style="background:hsl(${hue(a)} 40% 50%)"></span><b>${esc(a.name)}</b><small>${esc(fmtR(a) || a.year || '')} · ${a.count || 0} ภาพ</small></button>`).join('') || '<p class="mut">ไม่พบกิจกรรม ลองสร้างกิจกรรมใหม่</p>';
  $('#nx1').disabled = !S.sel;
}
function s1() {
  $('#p').innerHTML = `<div class="row"><input id="sq" type="search" placeholder="ค้นหากิจกรรมหรือปี" aria-label="ค้นหากิจกรรม" value="${esc(S.q)}">${S.admin ? '<button class="btn line" data-a="new">＋ กิจกรรมใหม่</button>' : ''}</div>
${S.nw ? `<div class="row" style="margin-top:10px"><input id="nt" placeholder="ชื่อกิจกรรม เช่น กีฬาสี"><button type="button" class="btn line" id="cdb" data-a="cal">${S.cal.sel ? fmtR({ date: S.cal.sel, dateEnd: S.cal.end }) : 'เลือกวันที่'}</button><button class="btn" data-a="mk">สร้างกิจกรรม</button></div><div id="calw" class="cal ${S.cal.open ? '' : 'hide'}">${calHtml()}</div>` : ''}
<div class="list" id="ls"></div><div class="foot"><span></span><button class="btn" id="nx1" data-a="to2">ถัดไป: เลือกรูป</button></div>`;
  list(); $('#sq').oninput = e => { S.q = e.target.value; list(); };
}
const addFiles = fs => { [...fs].forEach(f => { if (!f.type.startsWith('image/') && !f.type.startsWith('video/')) return; if (f.type.startsWith('image/') && f.size > 30 * 1048576) return toast(f.name + ' ใหญ่เกิน 30 MB'); S.files.push({ f, url: URL.createObjectURL(f), st: 'wait', p: 0 }); }); th(); };
function th() {
  $('#th').innerHTML = S.files.slice(0, 80).map((x, i) => `<div><img src="${x.url}" alt=""><button data-a="rm" data-id="${i}" aria-label="เอารูปออก">✕</button></div>`).join('');
  const n = S.files.length; $('#nx').disabled = !n; $('#nx').textContent = n ? `อัปโหลด ${n} รูป` : 'เลือกรูปก่อน';
  $('#sm').textContent = n ? `เลือกแล้ว ${n} รูป · ${kb(S.files.reduce((s, x) => s + x.f.size, 0))}` : '';
}
// เลือก "วันของภาพ" ตอนอัปโหลด (เฉพาะกิจกรรมหลายวัน): ตามวันที่อัปโหลด · ระบุวัน · รวมทั้งหมด
const daysOf = a => { const L = []; for (let d = new Date(a.date + 'T00:00:00'); L.length < 40; d.setDate(d.getDate() + 1)) { const k = ymd(d.getFullYear(), d.getMonth(), d.getDate()); if (k > a.dateEnd) break; L.push(k); } return L; };
function dayHint(a, v) {
  const n = k => a.dayStats?.[k]?.count || 0;
  return v === 'all' ? `ภาพจะอยู่ในอัลบั้มรวม ไม่ถูกแยกเป็นรายวัน · <a href=\"#act-${a.id}\">ดูอัลบั้มรวมทั้งหมด</a>`
    : v ? `ภาพที่อัปโหลดจะอยู่ใน <b>วันที่ ${dayNo(a, v)}</b> (${WDS[dow(v)]} ${sday(v)}) · <a href=\"#act-${a.id}~${v}\">ดูภาพวันนี้ (${n(v)} ภาพ)</a>`
    : `ระบบจัดภาพเข้าวันตามเวลาที่อัปโหลดจริง (เหมาะกับอัปโหลดในวันงาน) · <a href=\"#act-${a.id}\">ดูอัลบั้มทั้งหมด</a>`;
}
function dayPickHtml(a) {
  if (!rng(a)) { S.upDay = ''; return ''; }
  const D = daysOf(a), v = S.upDay = D.includes(S.upDay) || S.upDay === 'all' ? S.upDay : '', n = k => a.dayStats?.[k]?.count || 0;
  const chip = (k, t, c) => `<button type=\"button\" class=\"${v === k ? 'on' : ''}\" aria-pressed=\"${v === k}\" data-a=\"upday\" data-id=\"${k}\">${t}${c == null ? '' : `<small>${c}</small>`}</button>`;
  const hint = dayHint(a, v);
  return `<div class=\"dsel\" id=\"dsel\"><b>วันของภาพที่จะอัปโหลด</b><div class=\"dtabs\" role=\"group\" aria-label=\"เลือกวันของภาพ\">${chip('', 'ตามวันที่อัปโหลด')}${D.map(k => chip(k, `วันที่ ${dayNo(a, k)} · ${WDS[dow(k)]} ${sday(k)}`, n(k))).join('')}${chip('all', 'รวมทั้งหมด')}</div><p class=\"mut\">${hint}</p></div>`;
}
function s2() {
  const a = S.acts.find(x => x.id === S.sel), pn = (a.photographers || []).map(pf).map(x => x.name || x.email).join(', ') || 'ยังไม่ระบุ';
  $('#p').innerHTML = `<p style="margin:0">กิจกรรม: <b>${esc(a.name)}</b> <a href="#" data-a="to1">เปลี่ยน</a></p>
<p class="mut" style="margin:8px 0 0;font-size:14px">ช่างภาพ: <b>${esc(pn)}</b> · คุณจะถูกเพิ่มเป็นช่างภาพอัตโนมัติเมื่ออัปโหลด ${S.admin ? `<button type="button" class="btn line sm" data-a="pgm" data-id="${a.id}">เลือกช่างภาพ</button>` : ''}</p>
${dayPickHtml(a)}<label class="drop" id="dz"><input type="file" id="fi" accept="image/*,video/*" multiple hidden><b>ลากรูปหรือวิดีโอมาวางที่นี่</b><span>หรือกดเพื่อเลือกไฟล์ · รูป ≤30 MB · วิดีโอไม่จำกัดขนาด</span></label>
<p class="mut" id="sm" style="margin:10px 0 0"></p><div class="th" id="th"></div>
<div class="foot"><button class="btn line" data-a="to1">← ย้อนกลับ</button><button class="btn" id="nx" data-a="to3">เลือกรูปก่อน</button></div>`;
  pills($('#p')); const dz = $('#dz'); dz.ondragover = e => { e.preventDefault(); dz.classList.add('on'); }; dz.ondragleave = () => dz.classList.remove('on');
  dz.ondrop = e => { e.preventDefault(); dz.classList.remove('on'); addFiles(e.dataTransfer.files); };
  $('#fi').onchange = e => { addFiles(e.target.files); e.target.value = ''; }; th();
}
let sq = 0; const s3q = () => sq || (sq = requestAnimationFrame(() => { sq = 0; s3(); }));
// v34: หน้าอัปโหลดแบบมีชีวิต · วงแหวนความคืบหน้ารวม + แถวรูปทีละไฟล์ (รูปย่อ · เส้นสแกนตอนวิเคราะห์ใบหน้า · แถบส่งไฟล์ · เครื่องหมายถูกที่วาดขึ้น)
// โครงหน้าสร้างครั้งเดียว แล้วอัปเดตเฉพาะส่วนที่เปลี่ยน (ไม่วาดทั้งหน้าซ้ำ แอนิเมชันจึงไม่สะดุด)
const UPC = 2 * Math.PI * 52, CK = '<svg class="ck" viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const upRow = (x, i) => `<div class="fr2" id="r${i}" data-st="wait"><span class="th2"><img alt="" hidden></span><span class="nm"><b>${esc(x.f.name)}</b><small>${kb(x.f.size)} · <em>รอคิว</em></small></span><span class="rs"><i class="d"></i><i class="sp"></i>${CK}<b class="x">✕</b></span><i class="up-pb"></i></div>`;
function s3() {
  if (!$('#p') || S.step !== 3) return;
  const u = $('#up3');
  if (!u || +u.dataset.n !== S.files.length || u.dataset.act !== S.sel) {
    $('#p').innerHTML = `<div id="up3" class="up3" data-n="${S.files.length}" data-act="${esc(S.sel)}" data-state="idle" data-ft="">
<div class="up-top"><div class="ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="rg-b" cx="60" cy="60" r="52"/><circle class="rg-f" id="u-rf" cx="60" cy="60" r="52" style="stroke-dasharray:${UPC.toFixed(1)};stroke-dashoffset:${UPC.toFixed(1)}"/><circle class="rg-s" cx="60" cy="60" r="52"/></svg><div class="rc"><b class="up-pc" id="u-pc">0%</b><small id="u-n"></small><svg class="ckm" viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg></div></div>
<div class="up-tx"><small>${esc(S.acts.find(a => a.id === S.sel).name)}</small><b id="u-st" role="status" aria-live="polite"></b><span id="u-sub"></span><small id="u-hint">กรุณาเปิดหน้านี้ไว้จนเสร็จ อย่าสลับแอปหรือปิดจอ ระบบสร้างดัชนีใบหน้าให้เอง</small></div></div>
<div id="fls" class="upl">${S.files.map(upRow).join('')}</div><div class="foot" id="u-ft"></div></div>`;
    S.files.forEach(x => { x._k = null; }); S.upR = [...$('#fls').children];
    ['wheel', 'touchstart', 'pointerdown'].forEach(ev => $('#fls').addEventListener(ev, () => { S.upPause = true; }, { passive: true }));
  }
  s3u();
}
function s3u() {
  const F = S.files, n = F.length, ok = F.filter(x => x.st === 'ok').length, er = F.filter(x => x.st === 'err').length, cur = F.findIndex(x => x.st === 'up'), all = ok === n, fin = all && !S.run;
  const frac = n ? F.reduce((t, x) => t + (x.st === 'ok' ? 1 : x.st === 'up' && x.ph === 'send' ? (x.p || 0) / 100 : 0), 0) / n : 0;
  const state = fin ? 'done' : S.prep ? 'prep' : all ? 'save' : S.run ? 'run' : er ? 'err' : 'idle', u = $('#up3'); if (!u) return;
  u.dataset.state = state;
  $('#u-rf').style.strokeDashoffset = (UPC * (1 - (fin ? 1 : frac))).toFixed(1);
  $('#u-pc').textContent = Math.round(frac * 100) + '%'; $('#u-n').textContent = `${ok}/${n} รูป`;
  const c = cur >= 0 ? F[cur] : null;
  $('#u-st').textContent = { done: 'อัปโหลดครบแล้ว', save: 'กำลังบันทึกดัชนีใบหน้า...', prep: 'กำลังเตรียมระบบจดจำใบหน้า...', run: `กำลังอัปโหลดรูปที่ ${Math.min(n, Math.max(cur + 1, ok + er + 1))} จาก ${n}`, err: `อัปโหลดสำเร็จ ${ok}/${n} รูป`, idle: 'พร้อมอัปโหลด' }[state];
  $('#u-sub').textContent = { done: S.admin ? 'สร้างดัชนีใบหน้าให้อัตโนมัติแล้ว' : 'เจ้าหน้าที่จะประมวลผลค้นหาด้วยใบหน้าให้ภายหลัง', save: 'อีกครู่เดียว', prep: 'ครั้งแรกอาจใช้เวลาสักครู่', run: c ? `${c.ph === 'ana' ? 'วิเคราะห์ใบหน้า' : `ส่งขึ้นระบบ ${c.p || 0}%`} · ${c.f.name}` : '', err: `${er} รูปไม่สำเร็จ`, idle: '' }[state];
  F.forEach((x, i) => {
    const st = x.st === 'up' ? x.ph || 'send' : x.st === 'ok' || x.st === 'err' ? x.st : 'wait', k = `${st}|${x.p || 0}|${x.err || ''}`;
    if (x._k === k) return; const first = !x._k; x._k = k;
    const r = S.upR[i]; if (!r) return;
    r.dataset.st = st; r.style.setProperty('--p', (x.p || 0) + '%');
    r.querySelector('em').textContent = { wait: 'รอคิว', ana: 'วิเคราะห์ใบหน้า...', send: `กำลังส่ง ${x.p || 0}%`, ok: 'เสร็จแล้ว', err: `ล้มเหลว: ${String(x.err || 'ไม่ทราบสาเหตุ').slice(0, 70)}` }[st];
    r.title = st === 'err' ? x.err || '' : '';
    const im = r.querySelector('img'); if (st !== 'wait' && x.url && !im.src) { im.src = x.url; im.hidden = false; im.onerror = () => { im.hidden = true; }; }
    if (st === 'ana' && !S.upPause) { const fl = $('#fls'); fl.scrollTo({ top: Math.max(0, r.offsetTop - fl.clientHeight / 2 + r.offsetHeight / 2), behavior: first ? 'auto' : 'smooth' }); }
  });
  const ft = state === 'done' ? 'done' : state === 'err' ? 'err' + er : '';
  if (u.dataset.ft !== ft) {
    u.dataset.ft = ft;
    $('#u-ft').innerHTML = state === 'done' ? '<button class="btn line" data-a="newact">＋ สร้างกิจกรรมใหม่</button><button class="btn line" data-a="more">อัปโหลดเพิ่ม</button><a class="btn" href="#act-' + S.sel + (/^\d{4}-/.test(S.upDay || '') ? '~' + S.upDay : '') + '">ดูอัลบั้ม</a>'
      : state === 'err' ? `<span class="err">${er} รูปอัปโหลดไม่สำเร็จ (สาเหตุอยู่ใต้ชื่อไฟล์ของแถวที่ล้มเหลว)</span><button class="btn" data-a="retry">ลองใหม่เฉพาะรูปที่ล้มเหลว</button>` : '';
  }
}
async function post(x, onp) {
  const tk = await auth.currentUser.getIdToken();
  return new Promise((res, rej) => {
    const r = new XMLHttpRequest(); r.open('POST', `${UPLOAD_URL}?activityId=${S.sel}&day=${encodeURIComponent(S.upDay || '')}`);
    r.setRequestHeader('Authorization', 'Bearer ' + tk); r.setRequestHeader('Content-Type', 'application/octet-stream');
    r.setRequestHeader('X-File-Name', encodeURIComponent(x.f.name)); r.setRequestHeader('X-File-Type', x.f.type || 'image/jpeg');
    r.upload.onprogress = e => e.lengthComputable && onp(Math.round(e.loaded / e.total * 100));
    r.onload = () => r.status < 300 ? res(JSON.parse(r.responseText)) : rej(new Error(r.responseText || r.status));
    r.onerror = () => rej(new Error('เครือข่ายขัดข้อง')); r.send(x.f);
  });
}
// v35: วิดีโอส่งตรงเข้า Drive แบบ resumable (ไม่ผ่าน /upload จึงไม่ติดเพดาน 32 MB ของ Cloud Functions)
// แบ่งส่งทีละ 16 MB (Drive กำหนดให้ทุกก้อนยกเว้นก้อนสุดท้ายเป็นพหุคูณของ 256 KB) ก้อนไหนพลาดส่งซ้ำเฉพาะก้อนนั้น ไม่ต้องเริ่มทั้งไฟล์ใหม่
const CHUNK = 16 * 1048576;
function chunkReq(url, blob, range, onp) {   // PUT หนึ่งครั้ง (ส่งก้อนข้อมูล หรือถามสถานะด้วย bytes */total) · คืน {status, range, text} · เครือข่ายขัดข้อง = throw
  return new Promise((res, rej) => {
    const r = new XMLHttpRequest(); r.open('PUT', url); r.setRequestHeader('Content-Range', range);
    if (onp) r.upload.onprogress = e => e.lengthComputable && onp(e.loaded);
    r.onload = () => res({ status: r.status, range: r.getResponseHeader('Range'), text: r.responseText });
    r.onerror = r.ontimeout = () => rej(new Error('เครือข่ายขัดข้อง'));
    r.send(blob);
  });
}
const gotBytes = h => { const m = /bytes=0-(\d+)/.exec(h || ''); return m ? +m[1] + 1 : null; };   // จำนวนไบต์ที่ Drive รับแล้ว (header Range) · null = อ่านไม่ได้
async function putResumable(url, f, onp) {
  const total = f.size; let off = 0, fails = 0;
  for (;;) {
    const end = Math.min(off + CHUNK, total);
    try {
      const r = await chunkReq(url, f.slice(off, end), `bytes ${off}-${end - 1}/${total}`, l => onp(Math.round((off + l) / total * 100)));
      if (r.status === 200 || r.status === 201) return JSON.parse(r.text).id;
      if (r.status !== 308) throw Object.assign(new Error(`Drive ตอบ ${r.status} ${String(r.text).slice(0, 80)}`), { fatal: r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429 });
      const n = gotBytes(r.range) ?? end;   // อ่าน Range ไม่ได้ = ถือว่ารับทั้งก้อน
      if (n <= off) throw new Error('Drive ไม่รับข้อมูลเพิ่ม');
      off = n; fails = 0;
    } catch (e) {
      if (e.fatal || ++fails > 4) throw e;
      await sleep(1000 * 2 ** (fails - 1));
      try {   // ถาม Drive ว่าได้ไปถึงไหนแล้ว (ก้อนอาจไปถึงแต่คำตอบหาย) แล้วส่งต่อจากจุดนั้น
        const q = await chunkReq(url, new Blob([]), `bytes */${total}`);
        if (q.status === 200 || q.status === 201) return JSON.parse(q.text).id;
        if (q.status === 308) off = Math.max(off, gotBytes(q.range) ?? off);
      } catch {}
    }
  }
}
async function postVideo(x, onp) {
  if (!x.f.size) throw new Error('ไฟล์ว่างเปล่า');
  const act = S.sel, day = S.upDay || '';
  if (!x.vid) {   // ส่งเข้า Drive สำเร็จแล้วแต่บันทึกไม่สำเร็จ → กดลองใหม่จะไม่ส่งไฟล์ซ้ำ ทำแค่ขั้นบันทึก
    const { data } = await call('uploadVideoUrl')({ activityId: act, name: x.f.name, type: x.f.type, size: x.f.size });
    x.vid = await putResumable(data.url, x.f, onp);
    onp(100);   // ก้อนสุดท้ายอาจสำเร็จผ่านการถามสถานะ ไม่มี progress event ให้ดันขึ้น 100%
  }
  await call('registerVideo')({ activityId: act, fileId: x.vid, day });
  return { id: x.vid, name: x.f.name };
}
// กันหน้าจอดับระหว่างอัปโหลด (มือถือที่หน้าจอดับจะหยุดส่งไฟล์) · ใช้ได้เฉพาะเบราว์เซอร์ที่รองรับ
let wl = null;
const keepAwake = async () => { try { if (S.run && navigator.wakeLock && !wl) { wl = await navigator.wakeLock.request('screen'); wl.onrelease = () => { wl = null; }; } } catch { wl = null; } };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
async function run() {
  if (S.run) return; S.run = true; keepAwake(); S.run = true; S.prep = true; S.upPause = false; s3(); const upAct = S.sel, idxNew = [];
  if (S.admin) { try { await loadModels(); } catch (e) { console.warn(e); } } S.prep = false;   // ดัชนีใบหน้าสร้างได้เฉพาะแอดมิน/เจ้าหน้าที่
  for (const x of S.files) {
    if (x.st === 'ok') continue; x.st = 'up'; x.ph = 'ana'; x.p = 0; x.err = ''; s3();
    try {
      let faces = null;
      if (S.admin && x.f.type.startsWith('image/')) {   // วิดีโอข้ามการวิเคราะห์ใบหน้า
        try { faces = descs(await detect(await faceapi.bufferToImage(x.f))); } catch (e) { console.warn(e); }
      }
      x.ph = 'send'; s3();
      const { id } = await (x.f.type.startsWith('video/') ? postVideo : post)(x, p => { x.p = p; s3q(); });
      if (faces) idxNew.push({ id, faces });
      x.st = 'ok';
    } catch (e) { x.st = 'err'; x.err = e.message; }
    s3();
  }
  if (idxNew.length) { try { await faceAdd(upAct, idxNew); } catch (e) { console.warn(e); toast('บันทึกดัชนีใบหน้าไม่สำเร็จ กด "ประมวลผลที่เหลือ" ที่หน้าจัดการภายหลัง'); } }
  S.run = false; try { await wl?.release(); } catch {} wl = null; S.ph = new Map(); try { await loadActs(true); } catch {} s3();
}

addEventListener('beforeunload', e => { if (S.run) { e.preventDefault(); e.returnValue = ''; } });   // v34: กำลังอัปโหลดอยู่ ปิดหน้าแล้วงานค้าง ถามก่อน
const TM = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'], TD = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const ymd = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
function calHtml() {   // ปฏิทินคลิกเลือกวัน: แตะวันเริ่ม แล้วแตะวันสิ้นสุดถ้ากิจกรรมมีหลายวัน (แสดงปี พ.ศ. เก็บเป็น ค.ศ. ภายใน)
  const c = S.cal, n = new Date(c.y, c.m + 1, 0).getDate(), t = new Date(), now = ymd(t.getFullYear(), t.getMonth(), t.getDate());
  let cells = '<i></i>'.repeat(new Date(c.y, c.m, 1).getDay());
  for (let d = 1; d <= n; d++) { const v = ymd(c.y, c.m, d), k = v === c.sel || v === c.end ? 'on' : c.end && v > c.sel && v < c.end ? 'in' : v === now ? 'td' : ''; cells += `<button type="button" class="${k}" data-a="cd" data-v="${v}">${d}</button>`; }
  const nb = (d, l, t2) => `<button type="button" class="btn line sm" data-a="cm" data-d="${d}" aria-label="${t2}">${l}</button>`;
  const hint = !c.sel ? 'แตะวันที่จัดกิจกรรม' : !c.end ? 'วันเดียว: กด “ตกลง” · หลายวัน: แตะวันสุดท้าย' : 'เลือกช่วงแล้ว แตะวันใหม่เพื่อเริ่มเลือกอีกครั้ง';
  return `<div class="cal-h">${nb(-12, '«', 'ปีก่อน')}${nb(-1, '‹', 'เดือนก่อน')}<b>${TM[c.m]} ${c.y + 543}</b>${nb(1, '›', 'เดือนถัดไป')}${nb(12, '»', 'ปีถัดไป')}</div><div class="cal-g">${TD.map(x => `<span>${x}</span>`).join('')}${cells}</div><div class="cal-f"><span class="mut">${hint}</span><button type="button" class="btn sm" data-a="cok"${c.sel ? '' : ' disabled'}>ตกลง</button></div>`;
}
const uAv = u => u.photo ? `<img src="${esc(u.photo)}" alt="" referrerpolicy="no-referrer">` : `<i>${esc((u.name || u.email || '?')[0])}</i>`;
const uWhen = u => u.lastSeen ? u.lastSeen.toDate().toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '';
const uMatch = (u, q) => { q = q.trim().toLowerCase(); return !q || (u.name || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q); };
const uRow = (u0, extra, u = pf(u0)) => `<div class="ur">${uAv(u)}<span class="ut"><b>${esc(u.name || u.email)}</b><small class="mut">${esc(u.email)}${uWhen(u) ? ' · เข้าล่าสุด ' + uWhen(u) : ''}</small></span>${extra || ''}</div>`;
// ---------- โปรไฟล์ของฉัน (ชื่อที่แสดง + รูป) ----------
const loadImg = f => new Promise((ok, no) => { const u = URL.createObjectURL(f), i = new Image(); i.onload = () => { URL.revokeObjectURL(u); ok(i); }; i.onerror = () => { URL.revokeObjectURL(u); no(new Error('อ่านไฟล์รูปไม่ได้')); }; i.src = u; });
async function squarePhoto(f) {   // ตัดกลางเป็นสี่เหลี่ยมจัตุรัส 256px แล้วบีบเป็น JPEG ให้เล็กพอเก็บใน Firestore
  const i = await loadImg(f), s = Math.min(i.naturalWidth, i.naturalHeight), c = document.createElement('canvas'); c.width = c.height = 256;
  c.getContext('2d').drawImage(i, (i.naturalWidth - s) / 2, (i.naturalHeight - s) / 2, s, s, 0, 0, 256, 256);
  for (let q = .86; q >= .5; q -= .12) { const d = c.toDataURL('image/jpeg', q); if (d.length < 45000) return d; }
  return c.toDataURL('image/jpeg', .4);
}
function meHtml() {
  const m = S.me, u = S.user, gn = u.displayName || u.email.split('@')[0], shown = { email: u.email, name: m.name || gn, photo: m.photo || u.photoURL || '' };
  return `<section class="panel me" id="me"><b>โปรไฟล์ของฉัน</b><p class="mut" style="margin:4px 0 0">ชื่อและรูปนี้จะแสดงในการ์ดช่างภาพ หน้าอัลบั้ม และรายชื่อต่าง ๆ ของระบบ</p>`
    + `<div class="me-b"><span class="me-av">${uAv(shown)}</span><div class="me-f"><label>ชื่อที่แสดง<input id="mename" maxlength="60" placeholder="${esc(gn)}" value="${esc(m.name)}"></label>`
    + `<div class="row"><button type="button" class="btn line sm" data-a="mepick">เปลี่ยนรูป</button><button type="button" class="btn line sm${m.photo ? '' : ' hide'}" data-a="merm">ใช้รูปจาก Google</button><button type="button" class="btn sm" data-a="mesave">บันทึก</button></div>`
    + `<small class="mut">เว้นชื่อว่างไว้ = ใช้ชื่อจากบัญชี Google</small></div><input type="file" id="mefile" accept="image/*" hidden></div></section>`;
}
function meBind() {
  const n = $('#mename'), f = $('#mefile'); if (!n || !f) return;
  n.oninput = e => { S.me.name = e.target.value; };
  f.onchange = async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    if (!file.type.startsWith('image/')) return toast('เลือกไฟล์รูปภาพ');
    try { S.me.photo = await squarePhoto(file); const o = $('#me'); o.outerHTML = meHtml(); meBind(); }
    catch (er) { toast(er.message); }
  };
}
async function saveMe(b) {
  const name = S.me.name.trim().slice(0, 60), photo = S.me.photo || ''; b.disabled = true;
  try {
    await setDoc(doc(db, 'profiles', S.user.email), { name, photo, at: serverTimestamp() });
    S.prof.set(S.user.email, { name, photo }); try { const k = profKey(), o = JSON.parse(localStorage.getItem(k) || 'null'); if (o) { o.p = [...S.prof]; localStorage.setItem(k, JSON.stringify(o)); } } catch {} S.me.name = name; toast('บันทึกโปรไฟล์แล้ว'); if (location.hash === '#settings' && S.sd) settingsView();
  } catch (er) { b.disabled = false; toast(er.code === 'permission-denied' ? 'บันทึกไม่ได้: ต้อง deploy firestore rules เวอร์ชันใหม่ก่อน' : er.message); }
}
async function settings() {
  if (!S.admin) { main.innerHTML = hero('สำหรับเจ้าหน้าที่เท่านั้น', 'บัญชีนี้ไม่มีสิทธิ์เข้าหน้านี้', 1); return; }
  main.innerHTML = hero('ตั้งค่า', 'ผู้ใช้งาน เจ้าหน้าที่ และบัญชี', 1) + '<div class="sk" style="aspect-ratio:3/1"></div>';
  let us, st; try { [us, st] = await Promise.all([getDocs(collection(db, 'users')), getDocs(collection(db, 'staff'))]); } catch (e) { main.innerHTML += `<p class="err">โหลดไม่สำเร็จ: ${esc(e.message)}</p>`; return; }
  if (location.hash !== '#settings') return;
  const staff = new Map(); st.docs.forEach(d => staff.set(d.id, 0)); ADMINS.forEach(e => staff.set(e, 1));
  S.sd = { staff, U: us.docs.map(d => d.data()).filter(u => u.email).sort((a, b) => (b.lastSeen?.seconds || 0) - (a.lastSeen?.seconds || 0)) };
  const pr = S.prof.get(S.user.email) || {}; S.me = { name: pr.name || '', photo: pr.photo || '' };
  S.stab = 'users'; S.us = S.ps = ''; settingsView();
}
const userList = () => { const { U, staff } = S.sd, L = U.filter(u => uMatch(u, S.us)); return L.map(u => uRow(u, staff.has(u.email) ? '<small class="tag">เจ้าหน้าที่</small>' : '')).join('') || '<p class="mut">ไม่พบผู้ใช้งาน</p>'; };
const pickList = () => { const { U, staff } = S.sd, L = U.filter(u => !staff.has(u.email) && uMatch(u, S.ps)); return L.map(u => uRow(u, `<button class="btn sm" data-a="addstaff" data-id="${esc(u.email)}">ตั้งเป็นเจ้าหน้าที่</button>`)).join('') || `<p class="mut">${S.ps.trim() ? 'ไม่พบผู้ใช้งานที่ค้นหา' : 'ผู้ใช้งานทุกคนเป็นเจ้าหน้าที่แล้ว'}</p>`; };
function settingsPane() {
  const { U, staff } = S.sd, tab = S.stab, byMail = new Map(U.map(u => [u.email, u]));
  return tab === 'users'
    ? `<section class="panel"><b>ผู้ใช้งานทั้งหมด</b><div class="row" style="margin-top:12px"><input id="usq" type="search" placeholder="ค้นหาชื่อหรืออีเมล" aria-label="ค้นหาผู้ใช้งาน" value="${esc(S.us)}"></div><div class="ul scroll" id="ul">${userList()}</div></section>`
    : `<section class="panel"><b>เจ้าหน้าที่ปัจจุบัน</b><p class="mut" style="margin:4px 0 0">สร้างกิจกรรม อัปโหลดภาพ ซ่อนภาพ และเข้าหน้าตั้งค่าได้</p><div class="ul">${[...staff].map(([e, m]) => uRow(byMail.get(e) || { email: e }, m ? '<small class="mut">ผู้ดูแลหลัก</small>' : `<button class="btn line sm" data-a="rmstaff" data-id="${esc(e)}">ลบ</button>`)).join('')}</div></section>`
    + `<section class="panel"><b>เพิ่มเจ้าหน้าที่</b><p class="mut" style="margin:4px 0 0">เลือกจากรายชื่อผู้ใช้งานที่เคยเข้าสู่ระบบแล้ว</p><div class="row" style="margin-top:12px"><input id="psq" type="search" placeholder="ค้นหาชื่อหรืออีเมล" aria-label="ค้นหาผู้ใช้งาน" value="${esc(S.ps)}"></div><div class="ul scroll" id="pl">${pickList()}</div></section>`;
}
const STABS = ['users', 'staff'];
function settingsView() {
  const { U, staff } = S.sd, tab = S.stab, tabs = [['users', `ผู้ใช้งาน (${U.length})`], ['staff', `เจ้าหน้าที่ (${staff.size})`]];
  main.innerHTML = hero('ตั้งค่า', 'ผู้ใช้งาน เจ้าหน้าที่ และบัญชี', 1) + meHtml()
    + `<div class="row" style="margin:20px 0"><div class="seg" role="tablist" aria-label="หมวดการตั้งค่า">${tabs.map(([k, t]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-a="stab" data-id="${k}">${t}</button>`).join('')}</div></div>` + '<div id="spane">' + settingsPane() + '</div>'
    + `<section class="panel row"><span class="ut">บัญชีของคุณ<small class="mut">${esc(S.user.email)}</small></span><button class="btn line" data-a="logout">ออกจากระบบ</button></section>`;
  meBind(); pills(); bindPane();
}
function bindPane() {
  const a = $('#usq'), b = $('#psq');
  if (a) a.oninput = e => { S.us = e.target.value; $('#ul').innerHTML = userList(); };
  if (b) b.oninput = e => { S.ps = e.target.value; $('#pl').innerHTML = pickList(); };
}
// ---------- คลิกทั้งหมด ----------
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b) return; const k = b.dataset.a, id = b.dataset.id;
  if (k === 'face') { if (S.me || isTouch()) faceSheet(); else $('#file').click(); }   // เดสก์ท็อปที่ยังไม่เคยจำไว้ -> เปิดเลือกไฟล์ทันที
  else if (k === 'fsx') { if (b.id !== 'fs' || e.target === b) faceSheetClose(); }
  else if (k === 'fcam') { faceSheetClose(); $('#cam').click(); }
  else if (k === 'ffile') { faceSheetClose(); $('#file').click(); }
  else if (k === 'fsaved') { faceSheetClose(); faceSaved(); }
  else if (k === 'fsave') {
    const q = S.fv?.q; if (!q || !S.user) return;
    try { await mePut(q); S.me = true; toast('จำใบหน้าไว้ในเครื่องนี้แล้ว'); const y = scrollY; faceView(); scrollTo(0, y); } catch (er) { toast('บันทึกในเครื่องไม่สำเร็จ: ' + (er?.message || 'เบราว์เซอร์ไม่อนุญาต')); }
  }
  else if (k === 'fforget') {
    try { await meDel(); S.me = false; toast('ลบใบหน้าที่จำไว้แล้ว'); } catch (er) { toast('ลบไม่สำเร็จ: ' + (er?.message || '')); }
    faceSheetClose(); if (S.fv?.keep) S.fv.keep = null; if (location.hash === '#face' && S.fv?.items) { const y = scrollY; faceView(); scrollTo(0, y); }
  }
  else if (k === 'fmore') { const y = scrollY; await faceMore(); faceView(); scrollTo(0, y); }
  else if (k === 'fy') { S.fyear = id; const v = S.fv; if (v?.q) { v.items = faceMatch(v.q, S.fyear); v.n = 0; try { await faceMore(); } catch (er) { toast(er.message); } } faceView(); }
  else if (k === 'fyr' || k === 'fmo') {   // v41: เลือกปี/เดือน (สลับคลาสเฉพาะแถวที่กด ไม่วาดแถวใหม่ จะได้ไม่เด้งกลับต้นแถบ)
    if (k === 'fyr') { S.fy = id; S.fm = 0; } else S.fm = +id;
    b.parentElement.querySelectorAll('button').forEach(x => { const on = x.dataset.id === id; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
    if (k === 'fyr') ymMonths();
    grid($('#q') ? $('#q').value : ''); enter($('#g'), 0);
  }
  else if (k === 'sort') {
    S.sort = id; b.parentElement.querySelectorAll('button').forEach(x => { const on = x.dataset.id === id; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
    const h = $('.hero p'); if (h) h.textContent = id === 'az' ? 'ภาพทั้งหมด เรียงตามตัวอักษร' : 'ภาพทั้งหมด เรียงจากล่าสุด';
    grid($('#q') ? $('#q').value : ''); tabPill(b.parentElement, true); enter($('#g'), id === 'az' ? 1 : -1);
  }
  else if (k === 'gmore') { S.gn = (S.gn || PAGE_N) + PAGE_N; grid($('#q') ? $('#q').value : '', true); }
  else if (k === 'lb') lb(+b.dataset.i); else if (k === 'prev') lb(S.li - 1, -1); else if (k === 'next') lb(S.li + 1, 1);
  else if (k === 'lbx') $('#lb').classList.remove('on');
  else if (k === 'vplay') playVid(b);
  else if (k === 'add') { if (S.sel !== id) S.upDay = ''; S.sel = id; S.step = 2; S.files = []; go('manage'); }
  else if (k === 'upday') {   // v25: เลื่อนแถบสี + เปลี่ยนแค่คำอธิบายใต้แท็บ
    S.upDay = id; const a = S.acts.find(x => x.id === S.sel), bar = $('#dsel .dtabs');
    if (a && bar) { bar.querySelectorAll('button').forEach(x => { const on = x.dataset.id === id; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); }); tabPill(bar, true); const p = $('#dsel>p'); if (p) p.innerHTML = dayHint(a, id); }
  }
  else if (k === 'pick') { if (S.sel !== id) S.upDay = ''; S.sel = id; list(); boing($('#ls .opt.on')); }
  else if (k === 'new') { S.nw = !S.nw; s1(); }
  else if (k === 'mk') {
    const t = $('#nt').value.trim(), d = S.cal.sel, de = S.cal.end || null, y = d ? String(+d.slice(0, 4) + 543) : '';
    if (!t || !d) return toast('ใส่ชื่อกิจกรรมและเลือกวันที่ในปฏิทินก่อน');
    b.disabled = true;
    try { const r = (await call('createActivity')({ year: y, title: t, date: d, dateEnd: de })).data; await loadActs(true); S.sel = r.id; S.nw = false; S.q = ''; S.cal.sel = S.cal.end = ''; S.cal.open = false; s1(); toast('สร้างกิจกรรมแล้ว และเลือกไว้ให้เรียบร้อย'); }
    catch (er) { b.disabled = false; toast(er.message); }
  }
  else if (k === 'cal') { S.cal.open = !S.cal.open; $('#calw').classList.toggle('hide', !S.cal.open); }
  else if (k === 'cm') { const c = S.cal, d = new Date(c.y, c.m + +b.dataset.d, 1); c.y = d.getFullYear(); c.m = d.getMonth(); $('#calw').innerHTML = calHtml(); }
  else if (k === 'cd') {
    const c = S.cal, v = b.dataset.v;
    if (!c.sel || c.end) { c.sel = v; c.end = ''; }                       // เริ่มเลือกใหม่
    else if (v > c.sel) { c.end = v; c.open = false; }                    // วันสิ้นสุด -> ปิดปฏิทิน
    else if (v < c.sel) { c.end = c.sel; c.sel = v; c.open = false; }     // แตะวันก่อนหน้า สลับให้อัตโนมัติ
    else c.open = false;                                                  // แตะวันเดิมซ้ำ = กิจกรรมวันเดียว
    $('#cdb').textContent = fmtR({ date: c.sel, dateEnd: c.end }); $('#calw').classList.toggle('hide', !c.open); $('#calw').innerHTML = calHtml(); boing($(`#calw [data-v="${v}"]`));
  }
  else if (k === 'cok') { S.cal.open = false; $('#calw').classList.add('hide'); }
  else if (k === 'logout') signOut(auth);
  else if (k === 'stab') {   // v25: เลื่อนแถบสี + เปลี่ยนเฉพาะรายการด้านล่าง (ไม่วาดทั้งหน้า)
    if (S.stab === id || !$('#spane')) return; const dir = STABS.indexOf(id) - STABS.indexOf(S.stab); S.stab = id;
    b.parentElement.querySelectorAll('button').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', on); });
    tabPill(b.parentElement, true); swapPane($('#spane'), settingsPane(), dir); bindPane();
  }
  else if (k === 'addstaff') {
    const m = String(id || '').toLowerCase(), u = S.sd?.U.find(x => x.email === m);
    if (!u || (DOMAIN && !m.endsWith('@' + DOMAIN))) return toast('เลือกจากรายชื่อผู้ใช้งาน');
    if (!confirm(`ตั้ง ${u.name || m} เป็นเจ้าหน้าที่ ?\n(สร้างกิจกรรม อัปโหลดภาพ และซ่อนภาพได้)`)) return;
    b.disabled = true;
    try { await setDoc(doc(db, 'staff', m), { by: S.user.email, at: serverTimestamp() }); S.sd.staff.set(m, 0); toast('ตั้งเป็นเจ้าหน้าที่แล้ว'); settingsView(); } catch (er) { b.disabled = false; toast(er.message); }
  }
  else if (k === 'rmstaff') { if (!confirm('ลบสิทธิ์เจ้าหน้าที่ ' + id + ' ?')) return; try { await deleteDoc(doc(db, 'staff', id)); S.sd.staff.delete(id); toast('ลบแล้ว'); settingsView(); } catch (er) { toast(er.message); } }
  else if (k === 'mepick') $('#mefile')?.click();
  else if (k === 'merm') { S.me.photo = ''; $('#me').outerHTML = meHtml(); meBind(); }
  else if (k === 'mesave') saveMe(b);
  else if (k === 'pgm') openPG(id);
  else if (k === 'pgt') { const v = S.pgm; if (!v) return; v.sel.has(id) ? v.sel.delete(id) : v.sel.add(id); renderPG(); }
  else if (k === 'pgx') closePG();
  else if (k === 'pgs') savePG();
  else if (k === 'adel') {
    const a = S.acts.find(x => x.id === id); if (!a) return;
    if (!confirm(`ลบอัลบั้ม "${a.name}" ?\n\nภาพทั้งหมด ${a.count || 0} ภาพจะหายจากเว็บ และโฟลเดอร์ใน Google Drive จะถูกย้ายไปถังขยะ\nการลบนี้ย้อนกลับในเว็บไม่ได้`)) return;
    b.disabled = true;
    try {
      const r = (await call('deleteActivity')({ id })).data;
      S.ph = new Map(); S.alb = null; if (S.sel === id) { S.sel = null; S.step = 1; S.files = []; }
      await loadActs(true); toast(`ลบอัลบั้มแล้ว (${r.photos} ภาพ)`); go('activities');
    } catch (er) { b.disabled = false; toast(er.message); }
  }
  else if (k === 'to1') { e.preventDefault(); S.step = 1; manage(); }
  else if (k === 'to2') { S.step = 2; manage(); }
  else if (k === 'to3') { S.step = 3; manage(); run(); }
  else if (k === 'rm') { URL.revokeObjectURL(S.files[+id].url); S.files.splice(+id, 1); th(); }
  else if (k === 'retry') { S.files.forEach(f => f.st === 'err' && (f.st = 'wait')); run(); }
  else if (k === 'newact') { S.files = []; S.sel = null; S.step = 1; S.upDay = ''; S.q = ''; S.nw = !!S.admin; manage(); }
  else if (k === 'more') { S.files = []; S.step = 2; manage(); }
  else if (k === 'sync') {
    b.disabled = true; b.textContent = 'กำลังดึง...'; $('#t-sync')?.setAttribute('data-busy', '1'); toast('กำลังดึงรูปจาก Google Drive...');
    try { const r = (await call('syncDrive')()).data; S.ph = new Map(); await loadActs(true); toast(r.partial ? `ซิงก์แล้ว ${r.activities} กิจกรรม · ยังไม่ครบ กดซิงก์อีกครั้งเพื่อทำต่อ (ข้ามส่วนที่เสร็จแล้วให้)` : `เสร็จแล้ว: ${r.activities} กิจกรรม ${r.photos} ภาพ` + (r.removed ? ` (ลบรายการเก่า ${r.removed})` : '')); if (location.hash === '#manage') manage(); }
    catch (er) { toast(er.message); } b.disabled = false; b.textContent = 'ดึงรูปใหม่'; $('#t-sync')?.removeAttribute('data-busy');
  }
  else if (k === 'idx') {
    if (S.ix) return; S.ix = true; idxUi(0, 0, true);
    try { await faceBuild(); } catch (er) { toast(er.message); }
    S.ix = false; faceStat();
  }
});

// ---------- ซิงก์รายอัลบั้ม ----------
async function syncAlbums(ids, onStep) {   // ทีละอัลบั้ม · อัลบั้มที่ผิดพลาดไม่ทำให้อัลบั้มอื่นหยุด
  let ok = 0, photos = 0; const failed = [];
  for (let i = 0; i < ids.length; i++) {
    const name = S.acts.find(x => x.id === ids[i])?.name || ids[i];
    onStep?.(`กำลังซิงก์ ${i + 1} / ${ids.length} · ${name}`);
    try { const r = (await call('syncDrive')({ activityId: ids[i] })).data; ok++; photos += r.photos; }
    catch (e) { failed.push(`${name}: ${e.message}`); }
  }
  S.ph = new Map(); await loadActs(true);
  return failed.length ? `สำเร็จ ${ok} อัลบั้ม · ไม่สำเร็จ ${failed.length} (${failed[0]})` : `ซิงก์แล้ว ${ok} อัลบั้ม ${photos} ภาพ`;
}
function openSyncPick() {
  const m = document.createElement('div'), pick = new Set(); let busy = false;
  m.id = 'pgm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'เลือกซิงก์รายอัลบั้ม');
  m.innerHTML = `<div class="pgm-b"><h3>เลือกซิงก์รายอัลบั้ม</h3><p class="mut" id="syst">ติ๊กอัลบั้มที่ต้องการดึงรูปจาก Drive</p><div class="row"><input id="syq" type="search" placeholder="ค้นหาชื่ออัลบั้มหรือวันที่" aria-label="ค้นหาอัลบั้ม"></div><div class="ul scroll mvl" id="syl"></div><div class="foot"><button type="button" class="btn line" id="synew">ดึงเฉพาะอัลบั้มใหม่</button><span class="row"><button type="button" class="btn line" id="syx">ปิด</button><button type="button" class="btn" id="sygo" disabled>ซิงก์ที่เลือก</button></span></div></div>`;
  document.body.append(m);
  const q = m.querySelector('#syq'), box = m.querySelector('#syl'), go1 = m.querySelector('#sygo'), st = m.querySelector('#syst');
  const state = () => { go1.disabled = busy || !pick.size; go1.textContent = `ซิงก์ที่เลือก${pick.size ? ` (${pick.size})` : ''}`; m.querySelector('#synew').disabled = m.querySelector('#syx').disabled = busy; };
  const paint = () => {
    const t = q.value.trim();
    box.innerHTML = S.acts.filter(a => `${a.name} ${a.year || ''} ${fmtR(a)}`.includes(t)).sort((a, b) => (b.folderCreated || '').localeCompare(a.folderCreated || '') || (b.date || '').localeCompare(a.date || ''))
      .map(a => `<label class="mv syr"><input type="checkbox" value="${a.id}"${pick.has(a.id) ? ' checked' : ''}><span><b>${esc(a.name)}</b><small>${esc([fmtR(a), (a.count || 0) + ' ภาพ'].filter(Boolean).join(' · '))}</small></span></label>`).join('') || '<p class="mut">ไม่พบอัลบั้ม</p>';
  };
  const run = async job => {
    busy = true; state();
    try { st.textContent = await job(); pick.clear(); paint(); if (location.hash === '#manage') manage(); }
    catch (e) { st.textContent = e.message; }
    busy = false; state();
  };
  q.oninput = paint;
  box.onchange = e => { if (e.target.checked) pick.add(e.target.value); else pick.delete(e.target.value); state(); };
  go1.onclick = () => run(() => syncAlbums([...pick], t => { st.textContent = t; }));
  m.querySelector('#synew').onclick = () => run(async () => {
    st.textContent = 'กำลังหาอัลบั้มใหม่ใน Drive...';
    const r = (await call('syncDrive')({ onlyNew: true })).data; await loadActs(true);
    return `เพิ่มอัลบั้มใหม่ ${r.activities} อัลบั้ม ${r.photos} ภาพ${r.partial ? ' · ยังไม่ครบ กดอีกครั้ง' : ''}`;
  });
  m.onclick = e => { if (!busy && (e.target === m || e.target.id === 'syx')) m.remove(); };
  paint(); state();
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b || !S.admin) return;
  if (b.dataset.a === 'syncpick') openSyncPick();
  else if (b.dataset.a === 'syncone') {
    b.disabled = true; b.textContent = 'กำลังซิงก์...';
    try {
      const msg = await syncAlbums([b.dataset.id]);
      if (S.alb?.a.id === b.dataset.id && location.hash.startsWith('#act-' + b.dataset.id)) await reloadAlbum();
      toast(msg);
    } catch (er) { toast(er.message); }
    b.disabled = false; b.textContent = 'ซิงก์อัลบั้มนี้';
  }
});

// ---------- v27: พื้นหลังขยับ (ตามเมาส์/เลื่อนหน้า · กระเพื่อมตอนกด · ขยับตอนเปลี่ยนหน้า) ----------
(() => {
  const fx = document.getElementById('bgfx');
  if (!fx || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const blobs = [...fx.querySelectorAll('i')];
  const K = [1, -.8, .6, -1.1];            // แต่ละก้อนขยับไม่เท่ากัน ให้ดูมีมิติ
  let nx = 0, ny = 0, kx = 0, ky = 0, raf = 0, kt = 0;
  const apply = () => {
    raf = 0;
    const sy = Math.min(scrollY, 4000) * .05;      // เลื่อนหน้าแล้วพื้นหลังเลื่อนช้ากว่าเนื้อหา
    blobs.forEach((b, i) => {
      b.style.setProperty('--x', ((nx * 36 + kx) * K[i]).toFixed(1) + 'px');
      b.style.setProperty('--y', ((ny * 36 + ky) * K[i] - sy * K[i]).toFixed(1) + 'px');
    });
  };
  const ask = () => { if (!raf) raf = requestAnimationFrame(apply); };
  const kick = (x, y, power) => {                  // ผลักก้อนแสงไปทางจุดที่กด แล้วค่อยๆ คืนตัว
    kx = (x / innerWidth * 2 - 1) * power; ky = (y / innerHeight * 2 - 1) * power; ask();
    clearTimeout(kt); kt = setTimeout(() => { kx = ky = 0; ask(); }, 650);
  };
  addEventListener('pointermove', e => { if (e.pointerType === 'touch') return; nx = e.clientX / innerWidth * 2 - 1; ny = e.clientY / innerHeight * 2 - 1; ask(); }, { passive: true });
  addEventListener('scroll', ask, { passive: true });
  addEventListener('pointerdown', e => {
    kick(e.clientX, e.clientY, 150);
    const r = document.createElement('b'); r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px';
    fx.appendChild(r); r.addEventListener('animationend', () => r.remove());
  }, { passive: true });
  addEventListener('hashchange', () => kick(Math.random() * innerWidth, Math.random() * innerHeight, 170));
})();
