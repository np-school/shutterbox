/*! Shutterbox logo — วางไฟล์เดียวใช้ได้เลย
 * ใช้: <a class="sbx-logo" href="/" data-size="32"></a>  แล้วใส่ <script src="shutterbox-logo.js"></script>
 * ต้องโหลดฟอนต์ Kanit 600 (Google Fonts) ในหน้าเว็บด้วย
 * ตัวเลือก: data-size="32" (px) · data-anim="hover"|"play" (เล่นครบรอบอัตโนมัติ; ไม่ใส่ = กดแล้วค้างทีละสัดส่วน) · data-intro (เล่นตอนโหลดหน้า)
 * สี: ตั้ง --sbx-accent (ส้ม) และ --sbx-page-bg (ไม่ใช้แล้ว) · --sbx-dim (ความจางของตัวอักษรนอกกรอบ 0–1 ค่าเริ่มต้น .3)
 */
(function () {
  var css =
    ".sbx-logo{--sbx-accent:#ff4d2e;--_bg:var(--sbx-page-bg,#fff);display:inline-grid;place-items:center;position:relative;color:inherit;" +
    "font-family:'Kanit','Noto Sans Thai','Sarabun',system-ui,sans-serif;font-weight:600;font-size:var(--sbx-size,28px);line-height:1.15;" +
    "letter-spacing:-.01em;padding:.34em .62em;cursor:pointer;text-decoration:none;white-space:nowrap;-webkit-tap-highlight-color:transparent;user-select:none}" +
    "@media (prefers-color-scheme:dark){.sbx-logo{--_bg:var(--sbx-page-bg,#16161a)}}" +
    ".sbx-logo svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}" +
    ".sbx-logo .tx{opacity:var(--sbx-dim,.3)}" +
    ".sbx-logo .tn{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}" +
    ".sbx-logo .of{fill:none;stroke:currentColor;opacity:.3}" +
    ".sbx-logo .cn{fill:none;stroke:var(--sbx-accent);stroke-linecap:round;stroke-linejoin:round}";
  var st = document.createElement("style");
  st.textContent = css;
  document.head.appendChild(st);

  var RATIOS = [0, 4 / 3, 16 / 9, 1]; // 0 = เต็มกรอบ
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  function mount(el) {
    if (el.__sbx) return;
    el.__sbx = 1;
    if (el.dataset.size) el.style.setProperty("--sbx-size", el.dataset.size + "px");
    el.setAttribute("aria-label", "Shutterbox ชัตเตอร์บ็อกซ์");
    el.innerHTML = '<span class="tx" aria-hidden="true">ชัตเตอร์บ็อกซ์</span><span class="tn" aria-hidden="true">ชัตเตอร์บ็อกซ์</span><svg aria-hidden="true"></svg>';
    var tn = el.querySelector(".tn");
    var svg = el.querySelector("svg"), W = 0, H = 0, fs = 28, cur = [0, 0], busy = false, state = 0;

    function measure() {
      W = el.offsetWidth; H = el.offsetHeight;
      fs = parseFloat(getComputedStyle(el).fontSize) || 28;
    }
    function target(k) {
      var m = fs * 0.1, h = H - 2 * m, w = W - 2 * m, r = RATIOS[k];
      return r ? [Math.min(w, h * r), h] : [w, h];
    }
    function draw(f) {
      var x = (W - f[0]) / 2, y = (H - f[1]) / 2, w = f[0], h = f[1];
      var L = Math.min(fs * 0.34, w / 3, h / 3), sw = Math.max(fs * 0.085, 1.5);
      svg.setAttribute("viewBox", "0 0 " + W + " " + H);
      svg.innerHTML =
        '<rect class="of" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"/>' +
        '<path class="cn" stroke-width="' + sw + '" d="' +
        "M" + x + " " + (y + L) + "V" + y + "H" + (x + L) +
        "M" + (x + w - L) + " " + y + "H" + (x + w) + "V" + (y + L) +
        "M" + (x + w) + " " + (y + h - L) + "V" + (y + h) + "H" + (x + w - L) +
        "M" + (x + L) + " " + (y + h) + "H" + x + "V" + (y + h - L) + '"/>';
      // ข้อความนอกกรอบจางลง ในกรอบชัดเต็ม (ไม่มีพื้นหลังทึบ)
      tn.style.clipPath = "inset(" + y + "px " + (W - x - w) + "px " + (H - y - h) + "px " + x + "px)";
      cur = f;
    }
    function animate(to, ms) {
      return new Promise(function (res) {
        var from = cur.slice(), t0 = performance.now();
        (function f(n) {
          var p = Math.min((n - t0) / ms, 1), e = 1 - Math.pow(1 - p, 3);
          draw([from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e]);
          if (p < 1) requestAnimationFrame(f); else res();
        })(t0);
      });
    }
    async function play() {
      if (busy || reduce) return;
      busy = true;
      for (var k = 1; k <= 3; k++) { await animate(target(k), 240); await wait(240); }
      await animate(target(0), 300);
      busy = false;
    }
    // กดทีละครั้ง: เปลี่ยนสัดส่วนไปขั้นถัดไปแล้วค้างไว้ (เต็ม → 4:3 → 16:9 → 1:1 → เต็ม)
    async function step() {
      if (busy) return;
      state = (state + 1) % RATIOS.length;
      if (reduce) { draw(target(state)); return; }
      busy = true;
      await animate(target(state), 260);
      busy = false;
    }
    function init() { measure(); draw(target(el.dataset.intro !== undefined ? 3 : 0)); }

    init();
    if (el.dataset.intro !== undefined && !reduce) {
      (document.fonts ? document.fonts.ready : Promise.resolve()).then(function () {
        measure(); draw(target(3)); wait(250).then(function () { animate(target(0), 500); });
      });
    } else if (document.fonts) {
      document.fonts.ready.then(function () { if (!busy) init(); });
    }
    if (window.ResizeObserver) new ResizeObserver(function () { if (!busy) { measure(); draw(target(state)); } }).observe(el);
    var mode = el.dataset.anim; // ไม่ใส่ = กดแล้วค้างตามสัดส่วน · "hover"/"play" = เล่นครบรอบแล้วกลับเต็มกรอบ
    if (mode === "hover") el.addEventListener("mouseenter", play);
    else if (mode === "play") el.addEventListener("click", play);
    else el.addEventListener("click", step);
  }

  function scan() { document.querySelectorAll(".sbx-logo").forEach(mount); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scan); else scan();
  window.Shutterbox = { mount: mount, scan: scan };
})();
