import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { getFirestore, collection, getDocs, getDoc, setDoc, deleteDoc, serverTimestamp, doc, updateDoc, writeBatch } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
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
const cache = new Map();
S.prof = new Map();   // โปรไฟล์ที่ตั้งเอง profiles/{อีเมล} = { name, photo } ใช้แทนชื่อ/รูปจาก Google ทุกที่ที่แสดงช่างภาพ
const pf = x => { const p = S.prof.get(x.email); return p && (p.name || p.photo) ? { ...x, name: p.name || x.name, photo: p.photo || x.photo } : x; };
const shown = p => !p.hidden;                                   // ภาพที่เจ้าหน้าที่ซ่อนไว้ ผู้ใช้ทั่วไปจะไม่เห็น
const pday = p => p.day === 'all' ? '' : p.day || (p.createdTime ? new Date(p.createdTime).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }) : '');   // p.day = วันที่ระบุเองตอนอัปโหลด ('all' = รวมทั้งหมด ไม่แยกวัน)

// ---------- อนิเมชันกดปุ่ม/สลับแท็บ แบบลูกบอลเด้งดึ๋ง ----------
const BOING = '.btn,.seg button,.nav-item,.hbtn,.opt,.roll,.cal-g button,.th button';
function boing(el) { if (!el) return; el.classList.remove('boing'); void el.offsetWidth; el.classList.add('boing'); }
document.addEventListener('click', e => { const t = e.target.closest(BOING); if (t && !t.disabled) boing(t); }, true);
document.addEventListener('animationend', e => { if (e.animationName === 'boing') e.target.classList.remove('boing'); }, true);
document.addEventListener('touchstart', () => {}, { passive: true });   // ให้ :active ทำงานบน iOS Safari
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
$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) faceSearch(f); };

onAuthStateChanged(auth, async u => {
  if (u && DOMAIN && !u.email.endsWith('@' + DOMAIN)) { main.innerHTML = '<p class="c">ต้องใช้บัญชีโรงเรียน</p>'; return signOut(auth); }
  S.user = u; S.admin = !!u && ADMINS.includes(u.email); S.photos = null;
  if (u && !S.admin) { try { S.admin = (await getDoc(doc(db, 'staff', u.email))).exists(); } catch {} }
  if (u) setDoc(doc(db, 'users', u.uid), { email: u.email, name: u.displayName || '', photo: u.photoURL || '', lastSeen: serverTimestamp() }, { merge: true }).catch(() => {});
  ['#homeBtn', '#actBtn', '#pgBtn'].forEach(i => $(i).classList.toggle('hide', !u)); ['#adm', '#set'].forEach(i => $(i).classList.toggle('hide', !S.admin)); $('#out').classList.toggle('hide', !u || S.admin);
  if (!u) return landing();
  main.innerHTML = '<div class="grid acts" style="margin-top:48px">' + '<div class="sk"></div>'.repeat(6) + '</div>';
  try { await loadActs(); } catch (e) { main.innerHTML = `<p class="c err">โหลดข้อมูลไม่สำเร็จ: ${esc(e.message)}</p>`; return; }
  route();
});
function landing() {
  main.innerHTML = hero('ภาพแห่งความทรงจำ<br>ของชาวหนองกี่พิทยาคม', 'เข้าสู่ระบบด้วยบัญชีโรงเรียนเพื่อดูและดาวน์โหลดภาพกิจกรรม') + '<div><button class="btn" id="l">เข้าสู่ระบบด้วย Google</button></div>';
  $('#l').onclick = login;
}
const loadActs = async () => {
  const [a, p] = await Promise.all([getDocs(collection(db, 'activities')), getDocs(collection(db, 'profiles')).catch(() => null)]);   // profiles อ่านไม่ได้ (ยังไม่ deploy rules) ก็ข้ามไป ไม่ให้แอปล้ม
  S.acts = a.docs.map(d => ({ id: d.id, ...d.data() })); if (p) S.prof = new Map(p.docs.map(d => [d.id, d.data()]));
};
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
const subPg = h => h.startsWith('act-') || h.startsWith('pg-') || h === 'face';   // หน้าย่อยที่ให้เมนู "กิจกรรม" ค้างไว้
function setNav() {
  const h = location.hash.slice(1) || 'home', r = h.startsWith('pg-') ? 'photographers' : subPg(h) ? 'activities' : h;
  nav.querySelectorAll('.nav-item[data-r]').forEach(b => b.classList.toggle('on', b.dataset.r === r));
  pillPlace(true);
}
let prevH = '';
function route() {
  const h = location.hash.slice(1) || 'home';
  const cls = subPg(h) ? 'view-fwd' : subPg(prevH) ? 'view-back' : 'view-up';
  prevH = h; setNav(); draw();
  main.classList.remove('view-up', 'view-fwd', 'view-back'); void main.offsetWidth; main.classList.add(cls);
}
function draw() {
  const h = location.hash.slice(1) || 'home'; scrollTo(0, 0);
  if (!S.user) return landing();
  return h === 'manage' ? manage() : h === 'settings' ? settings() : h === 'activities' ? activities() : h === 'photographers' ? photographers() : h === 'face' ? faceView() : h.startsWith('act-') ? act(h.slice(4)) : h.startsWith('pg-') ? photographer(h.slice(3)) : home();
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
// ---------- การ์ดกิจกรรมแบบไทม์ไลน์ (v10): รูปใหญ่ · วันที่เป็นป้ายเหลือง · กิจกรรมหลายวันแสดงแยกรายวัน ----------
const MF = ['', 'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const WD = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'], WDS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const PIC = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M4 16l4.5-4.5 3.5 3.5 2.5-2.5L20 17"/><circle cx="15.5" cy="8.8" r="1.2"/></svg>';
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
  return `<div class="pc-pg"><span class="pc-av" aria-hidden="true">${sh.map(uAv).join('')}</span><span class="pc-pn">${sh.map(x => `<a href="#pg-${encodeURIComponent(x.email)}" title="ดูอัลบั้มทั้งหมดของ ${esc(x.name || x.email)}">${esc(x.name || x.email.split('@')[0])}</a>`).join('<span class="sp">·</span>')}${more ? `<em>+${more}</em>` : ''}</span></div>`;
};
// ไทล์รายวัน (เฉพาะกิจกรรมหลายวันที่มีข้อมูล dayStats จากการซิงก์/อัปโหลด) กดแล้วเปิดภาพของวันนั้น
const pcDays = a => {
  const ds = a.dayStats; if (!rng(a) || !ds) return '';
  const L = Object.keys(ds).filter(k => k >= a.date && k <= a.dateEnd && ds[k].count).sort(); if (!L.length) return '';
  return `<div class="pc-days">${L.map(k => `<a href="#act-${a.id}~${k}"><span class="pw">${ds[k].coverId ? lazy(ds[k].coverId) : '<span class="ph"></span>'}</span><b>วันที่ ${dayNo(a, k)}</b><span>${WDS[dow(k)]} ${sday(k)}</span><i>${ds[k].count} ภาพ</i></a>`).join('')}</div>`;
};
const pcCard = (a, feat) => `<article class="pc${feat ? ' pc-feat' : ''}"><div class="pc-cv"><a class="pc-img" href="#act-${a.id}" aria-label="${esc(a.name)}">${cover(a.coverId)}</a>${pcWhen(a)}<span class="pc-cnt">${a.count || 0} ภาพ${rng(a) ? ' · ' + dayNo(a, a.dateEnd) + ' วัน' : ''}</span><div class="pc-ov">${feat ? '<span class="c-chip">ล่าสุด</span>' : ''}<span class="pc-dow">${ovDate(a)}</span><a class="pc-t" href="#act-${a.id}">${esc(a.name)}</a>${pcPgs(a)}</div></div>${pcDays(a)}</article>`;
const actList = L => `<div class="pc-list">${L.map(a => pcCard(a)).join('')}</div>`;
function monthGroups(L) {
  const g = new Map(); L.forEach(a => { const k = a.date ? a.date.slice(0, 7) : 'x'; if (!g.has(k)) g.set(k, []); g.get(k).push(a); });
  return [...g].map(([k, l]) => `<h2 class="c-mon">${k === 'x' ? 'ไม่ระบุวันที่' : MF[+k.slice(5)] + ' ' + (+k.slice(0, 4) + 543)}<small>${l.length} กิจกรรม</small></h2>` + actList(l)).join('');
}
function home() {
  const L = [...S.acts].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (a.name || '').localeCompare(b.name || '', 'th'));
  if (!L.length) { main.innerHTML = '<p class="mut c" style="margin-top:96px">ยังไม่มีกิจกรรม</p>'; return; }
  const f = L[0];
  main.innerHTML = `<section class="c-intro"><div><h1>กิจกรรมล่าสุด</h1><p>${L.length} กิจกรรม${f.date ? ' · อัปเดตล่าสุด ' + esc(fmtR(f)) : ''}</p></div><button class="btn line" data-a="face">${FACE}ค้นหาภาพของฉันด้วยใบหน้า</button></section>`
    + pcCard(f, 1)
    + monthGroups(L.slice(1, 13))
    + '<div class="c" style="margin:36px 0 40px"><a class="btn line" href="#activities">ดูกิจกรรมทั้งหมด</a></div>';
  watch();
}
const SORTS = [['new', 'ล่าสุดก่อน'], ['az', 'ตามตัวอักษร ก-ฮ']];
function activities() {
  S.sort = 'new';   // เปิดแท็บนี้ทุกครั้งให้เรียงวันที่ล่าสุดขึ้นก่อนเสมอ
  main.innerHTML = hero('กิจกรรม', 'ภาพทั้งหมด เรียงจากล่าสุด', 1)
    + '<div class="row" style="margin-bottom:16px"><button class="btn" data-a="face">ค้นหาภาพของฉันด้วยใบหน้า</button><input id="q" type="search" placeholder="ค้นหากิจกรรมหรือภาพ" aria-label="ค้นหา"></div>'
    + `<div class="row sortbar" style="margin-bottom:28px"><span class="mut">เรียงลำดับ</span><div class="seg" role="group" aria-label="เรียงลำดับอัลบั้ม">${SORTS.map(([k, t]) => `<button type="button" class="${S.sort === k ? 'on' : ''}" aria-pressed="${S.sort === k}" data-a="sort" data-id="${k}">${t}</button>`).join('')}</div></div><div id="g"></div>`;
  grid(''); $('#q').oninput = e => grid(e.target.value);
}
async function photoHits(q) {
  const k = S.gk = (S.gk || 0) + 1, ql = q.toLowerCase();
  const P = (await loadPhotos()).filter(shown).filter(p => (p.name || '').toLowerCase().includes(ql)).slice(0, 60);
  if (k !== S.gk || !$('#g')) return;
  S.list = P;
  if (P.length) { $('#g').insertAdjacentHTML('beforeend', `<section class="yr"><h3>ภาพ</h3>${photos(P)}</section>`); watch(); }
}
const byNew = (a, b) => (b.date || '').localeCompare(a.date || '') || (a.name || '').localeCompare(b.name || '', 'th');
const byAz = (a, b) => (a.name || '').localeCompare(b.name || '', 'th') || (b.date || '').localeCompare(a.date || '');
function grid(q) {
  q = q.trim(); S.gk = (S.gk || 0) + 1; const ql = q.toLowerCase(), L = S.acts.filter(a => !q || (a.name || '').toLowerCase().includes(ql) || (a.date || '').includes(q) || (a.dateEnd || '').includes(q) || fmtR(a).includes(q));
  $('#g').innerHTML = !L.length ? '<p class="mut c">ไม่พบกิจกรรม</p>'
    : S.sort === 'az' ? actList([...L].sort(byAz))   // เรียงตามตัวอักษร: รวมเป็นรายการเดียว
    : monthGroups([...L].sort(byNew));               // ค่าเริ่มต้น: เดือนล่าสุดก่อน และวันที่ล่าสุดก่อนในแต่ละเดือน
  watch(); if (q) photoHits(q);
}
const photos = list => list.length ? '<div class="grid">' + list.map((p, i) => `<div class="card" data-a="lb" data-i="${i}">${lazy(p.id)}</div>`).join('') + '</div>' : '<p class="mut c">ไม่พบภาพ</p>';
async function act(raw) {
  const [id, day = ''] = raw.split('~'), a = S.acts.find(x => x.id === id); if (!a) return go('home');   // #act-ID หรือ #act-ID~2026-11-04 (เฉพาะวันนั้น)
  S.edit = false; S.pick = new Set(); S.df = S.dt = '';
  main.innerHTML = bar() + hero(esc(a.name), [fmtR(a), 'กำลังโหลดภาพ...'].filter(Boolean).join(' · '), 1);
  const all = (await loadPhotos()).filter(p => p.activityId === id).sort((x, y) => (x.createdTime || '').localeCompare(y.createdTime || '') || (x.name || '').localeCompare(y.name || ''));
  if (location.hash !== '#act-' + raw) return;
  S.alb = { a, all, day }; album();
}
function album() {
  const { a, all, day } = S.alb, vis = S.edit ? all : all.filter(shown), list = day ? vis.filter(p => pday(p) === day) : vis; S.list = list;
  const dk = [...new Set(vis.map(pday).filter(Boolean))].sort();
  const tabs = rng(a) && dk.length > 1 ? `<nav class="dtabs" aria-label="เลือกวัน"><a href="#act-${a.id}" class="${day ? '' : 'on'}">ทุกวัน<small>${vis.length}</small></a>${dk.map(k => `<a href="#act-${a.id}~${k}" class="${day === k ? 'on' : ''}">${k >= a.date && k <= a.dateEnd ? 'วันที่ ' + dayNo(a, k) + ' · ' : ''}${WDS[dow(k)]} ${sday(k)}<small>${vis.filter(p => pday(p) === k).length}</small></a>`).join('')}</nav>` : '';
  const hid = all.filter(p => p.hidden).length, days = all.map(pday).filter(Boolean).sort(), lo = days[0] || '', hi = days[days.length - 1] || '';
  const add = S.admin ? `<span class="row"><button class="btn line" data-a="aedit">${S.edit ? 'เสร็จสิ้น' : 'แก้ไข'}</button><button class="btn" data-a="add" data-id="${a.id}">＋ เพิ่มภาพในกิจกรรมนี้</button><button class="btn line danger" data-a="adel" data-id="${a.id}">ลบอัลบั้ม</button></span>` : '';
  const ebar = S.edit ? `<div class="ebar"><div class="row"><label>จากวันที่<input type="date" id="df" value="${S.df}"></label><label>ถึงวันที่<input type="date" id="dt" value="${S.dt}"></label></div>`
    + `<p class="mut">${lo ? `เลือกช่วงวันที่ได้อิสระ รวมถึงวันที่ย้อนหลัง (ภาพในอัลบั้มนี้ถ่ายระหว่าง ${fmt(lo)} ถึง ${fmt(hi)}) หรือแตะที่ภาพเพื่อเลือกทีละภาพ` : 'แตะที่ภาพเพื่อเลือก'}</p>`
    + `<div class="row"><button class="btn line" data-a="aall">เลือกทั้งหมด</button><button class="btn line" data-a="anone">ล้างที่เลือก</button><span class="mut" id="ecnt"></span></div>`
    + `<div class="row"><button class="btn hide" id="ehide" data-a="ahide"></button><button class="btn line hide" id="eshow" data-a="ashow"></button></div></div>` : '';
  const pgs = (a.photographers || []).map(pf);
  const pgHtml = pgs.length || S.admin ? `<div class="pgs"><span class="mut">ถ่ายภาพโดย</span>${pgs.length ? pgs.map(x => `<a class="pg" href="#pg-${encodeURIComponent(x.email)}" title="ดูอัลบั้มทั้งหมดของ ${esc(x.name || x.email)}">${uAv(x)}${esc(x.name || x.email)}</a>`).join('') : '<span class="mut">ยังไม่ระบุช่างภาพ</span>'}${S.admin ? `<button class="btn line sm" data-a="pgm" data-id="${a.id}">เลือกช่างภาพ</button>` : ''}</div>` : '';
  const body = !S.edit ? photos(list) : list.length ? '<div class="grid">' + list.map(p => `<div class="card pk${p.hidden ? ' hid' : ''}${S.pick.has(p.id) ? ' on' : ''}" data-a="asel" data-pid="${p.id}" title="${esc(pday(p))}">${lazy(p.id)}<span class="ck" aria-hidden="true"></span></div>`).join('') + '</div>' : '<p class="mut c">ไม่พบภาพ</p>';
  main.innerHTML = bar(add) + hero(esc(a.name), [day ? `${a.date && day >= a.date && day <= (a.dateEnd || a.date) ? 'วันที่ ' + dayNo(a, day) + ' · ' : ''}${WDS[dow(day)]} ${sday(day)} ${pd(day).y}` : fmtR(a), list.length + ' ภาพ' + (S.edit && hid ? ` (ซ่อน ${hid})` : '')].filter(Boolean).join(' · '), 1) + pgHtml + tabs + ebar + body;
  watch(); editStat();
}
function editStat() {
  const c = $('#ecnt'); if (!c) return;
  const sel = S.alb.all.filter(p => S.pick.has(p.id)), nh = sel.filter(p => !p.hidden).length, ns = sel.length - nh;
  c.textContent = sel.length ? `เลือก ${sel.length} ภาพ` : 'ยังไม่ได้เลือกภาพ';
  const h = $('#ehide'), v = $('#eshow');
  h.textContent = `ซ่อนภาพที่เลือก (${nh})`; h.classList.toggle('hide', !nh);
  v.textContent = `แสดงภาพที่เลือกอีกครั้ง (${ns})`; v.classList.toggle('hide', !ns);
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
  if (k === 'aedit') { S.edit = !S.edit; S.pick = new Set(); S.df = S.dt = ''; album(); }
  else if (!S.edit) return;
  else if (k === 'asel') { const id = b.dataset.pid; S.pick.has(id) ? S.pick.delete(id) : S.pick.add(id); b.classList.toggle('on'); editStat(); }
  else if (k === 'aall') { S.df = S.dt = ''; $('#df').value = $('#dt').value = ''; S.pick = new Set(S.alb.all.map(p => p.id)); syncPick(); }
  else if (k === 'anone') { S.df = S.dt = ''; $('#df').value = $('#dt').value = ''; S.pick = new Set(); syncPick(); }
  else if (k === 'ahide') setHidden(true);
  else if (k === 'ashow') setHidden(false);
});
main.addEventListener('change', e => {
  if (!S.edit || (e.target.id !== 'df' && e.target.id !== 'dt')) return;
  S.df = $('#df').value; S.dt = $('#dt').value;
  S.pick = new Set(S.df || S.dt ? S.alb.all.filter(p => { const d = pday(p); return d && (!S.df || d >= S.df) && (!S.dt || d <= S.dt); }).map(p => p.id) : []);
  syncPick();
});

// ---------- ช่างภาพ: หน้ารวมอัลบั้มของช่างภาพคนหนึ่ง + หน้าต่างเลือกช่างภาพของกิจกรรม ----------
// รายชื่อช่างภาพทั้งหมด (รวมจากช่างภาพที่ระบุไว้ในแต่ละกิจกรรม) เป็นการ์ดใหญ่ รูปโปรไฟล์ + ชื่อ
function photographers() {
  const m = new Map();
  S.acts.forEach(a => (a.photographers || []).map(pf).forEach(x => {
    if (!x.email) return;
    const r = m.get(x.email) || { ...x, albums: 0, photos: 0 };
    if (!r.photo && x.photo) r.photo = x.photo;
    r.albums++; r.photos += a.count || 0; m.set(x.email, r);
  }));
  const L = [...m.values()].sort((a, b) => b.albums - a.albums || (a.name || a.email).localeCompare(b.name || b.email, 'th'));
  main.innerHTML = hero('ช่างภาพ', L.length ? `${L.length} คน · เลือกเพื่อดูอัลบั้มทั้งหมดที่ช่างภาพถ่าย` : 'ยังไม่มีช่างภาพ', 1)
    + (L.length ? `<div class="pg-grid">${L.map(u => `<a class="pg-card" href="#pg-${encodeURIComponent(u.email)}">${uAv(u)}<h3>${esc(u.name || u.email.split('@')[0])}</h3><p>${u.albums} อัลบั้ม · ${u.photos} ภาพ</p></a>`).join('')}</div>` : '<p class="mut c">ยังไม่มีการระบุช่างภาพในอัลบั้มใด ๆ</p>');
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
function closePG() { const m = $('#pgm'); if (m) m.remove(); S.pgm = null; }
function renderPG() {
  const v = S.pgm, l = $('#pgl'); if (!v || !l) return;
  const L = v.list.filter(u => uMatch(u, v.q));
  l.innerHTML = L.map(u => { const on = v.sel.has(u.email); return uRow(u, `<button type="button" class="btn sm${on ? '' : ' line'}" data-a="pgt" data-id="${esc(u.email)}" aria-pressed="${on}">${on ? '✓ เลือกแล้ว' : 'เลือก'}</button>`); }).join('') || '<p class="mut">ไม่พบรายชื่อ</p>';
  $('#pgc').textContent = `เลือกแล้ว ${v.sel.size} คน`;
}
async function openPG(id) {
  const a = S.acts.find(x => x.id === id); if (!a) return; closePG();
  const m = document.createElement('div'); m.id = 'pgm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'เลือกช่างภาพ');
  m.innerHTML = `<div class="pgm-b"><h3>เลือกช่างภาพ</h3><p class="mut">${esc(a.name)} · ช่างภาพทุกคนเป็นแอดมินของระบบ</p><div class="row"><input id="pgq" type="search" placeholder="ค้นหาชื่อหรืออีเมล" aria-label="ค้นหาช่างภาพ"></div><div class="ul scroll" id="pgl"><p class="mut">กำลังโหลดรายชื่อ...</p></div><div class="foot"><span class="mut" id="pgc"></span><span class="row"><button type="button" class="btn line" data-a="pgx">ยกเลิก</button><button type="button" class="btn" data-a="pgs">บันทึก</button></span></div></div>`;
  m.addEventListener('click', e => { if (e.target === m) closePG(); });
  document.body.appendChild(m);
  S.pgm = { id, sel: new Set((a.photographers || []).map(x => x.email)), list: [], q: '' };
  $('#pgq').oninput = e => { S.pgm.q = e.target.value; renderPG(); };
  try {
    const pool = (await call('listPhotographers')()).data.list;
    if (!S.pgm || S.pgm.id !== id) return;
    const seen = new Set(pool.map(u => u.email));
    S.pgm.list = [...pool, ...(a.photographers || []).filter(x => !seen.has(x.email))].map(pf);
    renderPG();
  } catch (er) { closePG(); toast(er.message); }
}
async function savePG(b) {
  const v = S.pgm; if (!v) return; b.disabled = true;
  try {
    const r = (await call('setPhotographers')({ id: v.id, emails: [...v.sel] })).data;
    const a = S.acts.find(x => x.id === v.id); if (a) a.photographers = r.photographers;
    if (S.alb && S.alb.a.id === v.id) S.alb.a.photographers = r.photographers;
    closePG(); toast('บันทึกช่างภาพแล้ว');
    if (location.hash.startsWith('#act-') && S.alb) album(); else if (location.hash === '#manage' && S.step === 2 && S.sel === v.id) s2();
  } catch (er) { b.disabled = false; toast(er.message); }
}
addEventListener('keydown', e => { if (e.key === 'Escape') closePG(); });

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
const descs = found => found.map(x => ({ d: Array.from(x.descriptor).map(v => +v.toFixed(4)) }));
async function faceSearch(file) {
  S.fv = { busy: 1 }; location.hash === '#face' ? faceView() : go('face');
  try {
    await loadModels();
    const found = await detect(await faceapi.bufferToImage(file));            // รูปไม่ถูกส่งขึ้นเซิร์ฟเวอร์
    if (!found.length) S.fv = { msg: 'ไม่พบใบหน้าในรูป ลองรูปที่เห็นหน้าชัดขึ้น' };
    else {
      const q = Array.from(found.sort((a, b) => b.detection.box.area - a.detection.box.area)[0].descriptor);
      S.fv = { list: (await loadPhotos()).filter(shown).map(p => ({ p, d: Math.min(...(p.faces || []).map(f => dist(q, f.d)), 9) })).filter(x => x.d < THRESHOLD).sort((a, b) => a.d - b.d).map(x => x.p) };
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
  $('#ls').innerHTML = L.map(a => `<button class="opt ${S.sel === a.id ? 'on' : ''}" data-a="pick" data-id="${a.id}"><span class="dot" style="background:hsl(${hue(a)} 40% 50%)"></span><b>${esc(a.name)}</b><small>${esc(fmtR(a) || a.year || '')} · ${a.count || 0} ภาพ</small></button>`).join('') || '<p class="mut">ไม่พบกิจกรรม ลองสร้างกิจกรรมใหม่</p>';
  $('#nx1').disabled = !S.sel;
}
function s1() {
  $('#p').innerHTML = `<div class="row"><input id="sq" type="search" placeholder="ค้นหากิจกรรมหรือปี" aria-label="ค้นหากิจกรรม" value="${esc(S.q)}"><button class="btn line" data-a="new">＋ กิจกรรมใหม่</button></div>
${S.nw ? `<div class="row" style="margin-top:10px"><input id="nt" placeholder="ชื่อกิจกรรม เช่น กีฬาสี"><button type="button" class="btn line" id="cdb" data-a="cal">${S.cal.sel ? fmtR({ date: S.cal.sel, dateEnd: S.cal.end }) : 'เลือกวันที่'}</button><button class="btn" data-a="mk">สร้างกิจกรรม</button></div><div id="calw" class="cal ${S.cal.open ? '' : 'hide'}">${calHtml()}</div>` : ''}
<div class="list" id="ls"></div><div class="foot"><span></span><button class="btn" id="nx1" data-a="to2">ถัดไป: เลือกรูป</button></div>`;
  list(); $('#sq').oninput = e => { S.q = e.target.value; list(); };
}
const addFiles = fs => { [...fs].forEach(f => { if (!f.type.startsWith('image/')) return; if (f.size > 30 * 1048576) return toast(f.name + ' ใหญ่เกิน 30 MB'); S.files.push({ f, url: URL.createObjectURL(f), st: 'wait', p: 0 }); }); th(); };
function th() {
  $('#th').innerHTML = S.files.slice(0, 80).map((x, i) => `<div><img src="${x.url}" alt=""><button data-a="rm" data-id="${i}" aria-label="เอารูปออก">✕</button></div>`).join('');
  const n = S.files.length; $('#nx').disabled = !n; $('#nx').textContent = n ? `อัปโหลด ${n} รูป` : 'เลือกรูปก่อน';
  $('#sm').textContent = n ? `เลือกแล้ว ${n} รูป · ${kb(S.files.reduce((s, x) => s + x.f.size, 0))}` : '';
}
// เลือก "วันของภาพ" ตอนอัปโหลด (เฉพาะกิจกรรมหลายวัน): ตามวันที่อัปโหลด · ระบุวัน · รวมทั้งหมด
const daysOf = a => { const L = []; for (let d = new Date(a.date + 'T00:00:00'); L.length < 40; d.setDate(d.getDate() + 1)) { const k = ymd(d.getFullYear(), d.getMonth(), d.getDate()); if (k > a.dateEnd) break; L.push(k); } return L; };
function dayPickHtml(a) {
  if (!rng(a)) { S.upDay = ''; return ''; }
  const D = daysOf(a), v = S.upDay = D.includes(S.upDay) || S.upDay === 'all' ? S.upDay : '', n = k => a.dayStats?.[k]?.count || 0;
  const chip = (k, t, c) => `<button type=\"button\" class=\"${v === k ? 'on' : ''}\" aria-pressed=\"${v === k}\" data-a=\"upday\" data-id=\"${k}\">${t}${c == null ? '' : `<small>${c}</small>`}</button>`;
  const hint = v === 'all' ? `ภาพจะอยู่ในอัลบั้มรวม ไม่ถูกแยกเป็นรายวัน · <a href=\"#act-${a.id}\">ดูอัลบั้มรวมทั้งหมด</a>`
    : v ? `ภาพที่อัปโหลดจะอยู่ใน <b>วันที่ ${dayNo(a, v)}</b> (${WDS[dow(v)]} ${sday(v)}) · <a href=\"#act-${a.id}~${v}\">ดูภาพวันนี้ (${n(v)} ภาพ)</a>`
    : `ระบบจัดภาพเข้าวันตามเวลาที่อัปโหลดจริง (เหมาะกับอัปโหลดในวันงาน) · <a href=\"#act-${a.id}\">ดูอัลบั้มทั้งหมด</a>`;
  return `<div class=\"dsel\" id=\"dsel\"><b>วันของภาพที่จะอัปโหลด</b><div class=\"dtabs\" role=\"group\" aria-label=\"เลือกวันของภาพ\">${chip('', 'ตามวันที่อัปโหลด')}${D.map(k => chip(k, `วันที่ ${dayNo(a, k)} · ${WDS[dow(k)]} ${sday(k)}`, n(k))).join('')}${chip('all', 'รวมทั้งหมด')}</div><p class=\"mut\">${hint}</p></div>`;
}
function s2() {
  const a = S.acts.find(x => x.id === S.sel), pn = (a.photographers || []).map(pf).map(x => x.name || x.email).join(', ') || 'ยังไม่ระบุ';
  $('#p').innerHTML = `<p style="margin:0">กิจกรรม: <b>${esc(a.name)}</b> <a href="#" data-a="to1">เปลี่ยน</a></p>
<p class="mut" style="margin:8px 0 0;font-size:14px">ช่างภาพ: <b>${esc(pn)}</b> · คุณจะถูกเพิ่มเป็นช่างภาพอัตโนมัติเมื่ออัปโหลด <button type="button" class="btn line sm" data-a="pgm" data-id="${a.id}">เลือกช่างภาพ</button></p>
${dayPickHtml(a)}<label class="drop" id="dz"><input type="file" id="fi" accept="image/*" multiple hidden><b>ลากรูปมาวางที่นี่</b><span>หรือกดเพื่อเลือกไฟล์ (ไม่เกิน 30 MB ต่อรูป)</span></label>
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
<div class="foot">${done ? '<button class="btn line" data-a="more">อัปโหลดเพิ่ม</button><a class="btn" href="#act-' + S.sel + (/^\d{4}-/.test(S.upDay || '') ? '~' + S.upDay : '') + '">ดูอัลบั้ม</a>' : er && !S.run ? `<span class="err">${er} รูปอัปโหลดไม่สำเร็จ (เอาเมาส์ชี้ที่ ✕ เพื่อดูสาเหตุ)</span><button class="btn" data-a="retry">ลองใหม่เฉพาะรูปที่ล้มเหลว</button>` : ''}</div>`;
  if (sc) $('#fls').scrollTop = sc;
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
    S.prof.set(S.user.email, { name, photo }); S.me.name = name; toast('บันทึกโปรไฟล์แล้ว'); if (location.hash === '#settings' && S.sd) settingsView();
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
function settingsView() {
  const { U, staff } = S.sd, tab = S.stab, byMail = new Map(U.map(u => [u.email, u]));
  const tabs = [['users', `ผู้ใช้งาน (${U.length})`], ['staff', `เจ้าหน้าที่ (${staff.size})`]];
  const pane = tab === 'users'
    ? `<section class="panel"><b>ผู้ใช้งานทั้งหมด</b><div class="row" style="margin-top:12px"><input id="usq" type="search" placeholder="ค้นหาชื่อหรืออีเมล" aria-label="ค้นหาผู้ใช้งาน" value="${esc(S.us)}"></div><div class="ul scroll" id="ul">${userList()}</div></section>`
    : `<section class="panel"><b>เจ้าหน้าที่ปัจจุบัน</b><p class="mut" style="margin:4px 0 0">สร้างกิจกรรม อัปโหลดภาพ ซ่อนภาพ และเข้าหน้าตั้งค่าได้</p><div class="ul">${[...staff].map(([e, m]) => uRow(byMail.get(e) || { email: e }, m ? '<small class="mut">ผู้ดูแลหลัก</small>' : `<button class="btn line sm" data-a="rmstaff" data-id="${esc(e)}">ลบ</button>`)).join('')}</div></section>`
    + `<section class="panel"><b>เพิ่มเจ้าหน้าที่</b><p class="mut" style="margin:4px 0 0">เลือกจากรายชื่อผู้ใช้งานที่เคยเข้าสู่ระบบแล้ว</p><div class="row" style="margin-top:12px"><input id="psq" type="search" placeholder="ค้นหาชื่อหรืออีเมล" aria-label="ค้นหาผู้ใช้งาน" value="${esc(S.ps)}"></div><div class="ul scroll" id="pl">${pickList()}</div></section>`;
  main.innerHTML = hero('ตั้งค่า', 'ผู้ใช้งาน เจ้าหน้าที่ และบัญชี', 1) + meHtml()
    + `<div class="row" style="margin:20px 0"><div class="seg" role="tablist" aria-label="หมวดการตั้งค่า">${tabs.map(([k, t]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-a="stab" data-id="${k}">${t}</button>`).join('')}</div></div>` + pane
    + `<section class="panel row"><span class="ut">บัญชีของคุณ<small class="mut">${esc(S.user.email)}</small></span><button class="btn line" data-a="logout">ออกจากระบบ</button></section>`;
  meBind();
  const a = $('#usq'), b = $('#psq');
  if (a) a.oninput = e => { S.us = e.target.value; $('#ul').innerHTML = userList(); };
  if (b) b.oninput = e => { S.ps = e.target.value; $('#pl').innerHTML = pickList(); };
}
// ---------- คลิกทั้งหมด ----------
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b) return; const k = b.dataset.a, id = b.dataset.id;
  if (k === 'face') $('#file').click();
  else if (k === 'sort') {
    S.sort = id; b.parentElement.querySelectorAll('button').forEach(x => { const on = x.dataset.id === id; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
    const h = $('.hero p'); if (h) h.textContent = id === 'az' ? 'ภาพทั้งหมด เรียงตามตัวอักษร' : 'ภาพทั้งหมด เรียงจากล่าสุด';
    grid($('#q') ? $('#q').value : '');
  }
  else if (k === 'lb') lb(+b.dataset.i); else if (k === 'prev') lb(S.li - 1); else if (k === 'next') lb(S.li + 1);
  else if (k === 'lbx') $('#lb').classList.remove('on');
  else if (k === 'add') { if (S.sel !== id) S.upDay = ''; S.sel = id; S.step = 2; S.files = []; go('manage'); }
  else if (k === 'upday') { S.upDay = id; const a = S.acts.find(x => x.id === S.sel); if (a && $('#dsel')) { $('#dsel').outerHTML = dayPickHtml(a); boing($('#dsel .on')); } }
  else if (k === 'pick') { if (S.sel !== id) S.upDay = ''; S.sel = id; list(); boing($('#ls .opt.on')); }
  else if (k === 'new') { S.nw = !S.nw; s1(); }
  else if (k === 'mk') {
    const t = $('#nt').value.trim(), d = S.cal.sel, de = S.cal.end || null, y = d ? String(+d.slice(0, 4) + 543) : '';
    if (!t || !d) return toast('ใส่ชื่อกิจกรรมและเลือกวันที่ในปฏิทินก่อน');
    b.disabled = true;
    try { const r = (await call('createActivity')({ year: y, title: t, date: d, dateEnd: de })).data; await loadActs(); S.sel = r.id; S.nw = false; S.q = ''; S.cal.sel = S.cal.end = ''; S.cal.open = false; s1(); toast('สร้างกิจกรรมแล้ว และเลือกไว้ให้เรียบร้อย'); }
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
  else if (k === 'stab') { S.stab = id; settingsView(); boing(main.querySelector('.seg .on')); }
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
  else if (k === 'pgs') savePG(b);
  else if (k === 'adel') {
    const a = S.acts.find(x => x.id === id); if (!a) return;
    if (!confirm(`ลบอัลบั้ม "${a.name}" ?\n\nภาพทั้งหมด ${a.count || 0} ภาพจะหายจากเว็บ และโฟลเดอร์ใน Google Drive จะถูกย้ายไปถังขยะ\nการลบนี้ย้อนกลับในเว็บไม่ได้`)) return;
    b.disabled = true;
    try {
      const r = (await call('deleteActivity')({ id })).data;
      S.photos = null; S.alb = null; if (S.sel === id) { S.sel = null; S.step = 1; S.files = []; }
      await loadActs(); toast(`ลบอัลบั้มแล้ว (${r.photos} ภาพ)`); go('activities');
    } catch (er) { b.disabled = false; toast(er.message); }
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
