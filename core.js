/* core.js - Trạng thái chung: dữ liệu kịch bản, lõi thuật toán (chép qkd_core.c), đầu vào dùng chung
 * cho thuật toán và firmware, đồng bộ bộ giả lập theo chu kỳ đang xem. */
(function () {
'use strict';
const Q = window.Q = {};
const $ = Q.$ = id => document.getElementById(id);
Q.N = 3000;
Q.NM = ['XANH', 'VÀNG', 'ĐỎ']; Q.NMs = ['Xanh', 'Vàng', 'Đỏ']; Q.MC = ['var(--G)', 'var(--Y)', 'var(--R)']; Q.HEX = ['#16a34a', '#f2b200', '#e5322d'];
Q.fmt = (v, d) => v.toLocaleString('vi', { minimumFractionDigits: d, maximumFractionDigits: d });
Q.h2 = v => (v & 255).toString(16).toUpperCase().padStart(2, '0');
Q.hx = (v, n) => (v >>> 0).toString(16).toUpperCase().padStart(n || 8, '0');
Q.esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
Q.isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
Q.reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

Q.SC = [
  { k: 'S1_on_dinh', n: 'Trời quang', d: 'QBER ổn định 1 %', w: 'sun' },
  { k: 'S2_quanh_5', n: 'Mây mỏng', d: 'Lượn quanh 5 %, ranh giới xanh/vàng', w: 'cloud1' },
  { k: 'S3_quanh_11', n: 'Mưa phùn', d: 'Lượn quanh 11 %, ranh giới vàng/đỏ', w: 'rain' },
  { k: 'S4_xau_roi_hoi', n: 'Bão đến rồi tan', d: 'Xấu dần 1 → 13 % rồi hồi phục', w: 'storm' },
  { k: 'S5_dot_bien', n: 'Đổi trời đột ngột', d: 'Nhảy bậc 1 → 8 → 13 → 3 %', w: 'steps' },
  { k: 'S6_nhieu_manh', n: 'Gió giật', d: 'Nhiễu mạnh quanh 3,5 %', w: 'wind' },
  { k: 'S7_mat_tin_hieu', n: 'Mất sóng', d: 'QBER vọt 50 % trong 1,5 s', w: 'lost' },
  { k: 'TAY', n: 'Tự điều khiển', d: 'Kéo thanh QBER bằng tay', w: 'hand' }];
Q.DATA = {};
for (const s of Q.SC) if (typeof BIN !== "undefined" && BIN[s.k]) { const b = atob(BIN[s.k]), a = new Uint16Array(b.length / 2); for (let i = 0; i < a.length; i++) a[i] = b.charCodeAt(2 * i) | b.charCodeAt(2 * i + 1) << 8; Q.DATA[s.k] = a; }

/* ---- lõi thuật toán, chép từ qkd_core.c + lut3.h ---- */
Q.quant = x => Math.min(255, Math.floor((x * 255 + 750) / 1500));
Q.LUT = [0, 1, 2].map(m => Array.from({ length: 256 }, (_, q) => m === 0 ? (q < 85 ? 0 : q < 187 ? 1 : 2) : m === 1 ? (q <= 68 ? 0 : q < 187 ? 1 : 2) : (q <= 167 ? 1 : 2)));
Q.SGL = Array.from({ length: 256 }, (_, q) => q < 85 ? 0 : q < 187 ? 1 : 2);
Q.q2p = q => q * 1500 / 255 / 100;   /* q_idx -> QBER % (giá trị giữa ô) */
const newCore = c => ({ c, mode: 2, cb: 0, cw: 0, miss: 0, n: 0 });
const setM = (c, m) => { if (m === c.mode) return 0; c.mode = m; c.n++; return 1; };
function step(c, q) {
  c.miss = 0; const from = c.mode;
  if (c.c === 0) { c.cb = c.cw = 0; const m = Q.SGL[q]; return { sw: setM(c, m), cand: m, from, k: m !== from ? 'single' : 'keep' }; }
  const cand = Q.LUT[from][q];
  if (cand > from) { c.cb = 0; if (cand === 2 || ++c.cw >= 2) { const cw = c.cw; c.cw = 0; return { sw: setM(c, cand), cand, from, k: cand === 2 ? 'red' : 'worse', cwHit: cw }; } return { sw: 0, cand, from, k: 'waitw' }; }
  if (cand < from) { c.cw = 0; if (++c.cb >= 5) { c.cb = 0; return { sw: setM(c, cand), cand, from, k: 'better' }; } return { sw: 0, cand, from, k: 'waitb' }; }
  c.cb = c.cw = 0; return { sw: 0, cand, from, k: 'keep' };
}
function hold(c) { const from = c.mode; if (c.miss < 65535) c.miss++; c.cb = c.cw = 0; if (c.miss * 10 >= 100) return { sw: setM(c, 2), cand: 2, from, k: 'lost' }; return { sw: 0, cand: from, from, k: 'hold' }; }

/* ---- trạng thái ---- */
Q.sc = 'S4_xau_roi_hoi'; Q.lv = 1; Q.spd = 1; Q.run = false; Q.hex = false;
Q.F = { unplug: false, spike: false, bad: false };
Q.score = [0, 0];
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
Q.gen = function (i) {                     /* đầu vào dùng chung cho thuật toán và firmware */
  if (Q.INP[i] !== undefined) return Q.INP[i];
  if (Q.sc !== 'TAY' && i >= Q.N) return undefined;
  let r;
  if (Q.F.unplug) r = { x: null };
  else {
    let x = Q.sc === 'TAY' ? Math.round(Math.max(0, +$('qin').value + gauss() * 0.35) * 100) : Q.DATA[Q.sc][i];
    if (Q.F.spike) { x = 1350; Q.F.spike = false; }
    r = { x };
    if (Q.F.bad) { r.bad = true; Q.F.bad = false; }
  }
  return Q.INP[i] = r;
};
/* mẫu đầu tiên còn đổi được (bộ giả lập có thể đã lấy trước 1-2 mẫu) */
Q.firstFree = () => Math.max(Q.S.i, Q.story ? Q.story.E.host.log.length : 0);
Q.invalidateInputs = () => { Q.INP.length = Math.min(Q.INP.length, Q.firstFree()); return Q.firstFree(); };
Q.resetState = function () {
  Q.S = { i: 0, cS: newCore(0), cH: newCore(1), last: null };
  Q.INP = []; Q.H = { qb: [], s: [], h: [] }; Q.quizRes = null;
  Q.story = null; Q.cyc = null; Q.T = 0; Q.ph = 0; Q.k = 0; Q.m = 0; Q.j = 0;
};
Q.compute = function (i) {
  const inp = Q.gen(i); if (!inp) return null;
  const cS = { ...Q.S.cS }, cH = { ...Q.S.cH };
  let q = null, rS, rH;
  const has = inp.x !== null && !inp.bad;
  if (has) { q = Q.quant(inp.x); rS = step(cS, q); rH = step(cH, q); } else { rS = hold(cS); rH = hold(cH); }
  return { i, qb: has ? inp.x / 100 : null, x: has ? inp.x : null, bad: !!inp.bad, q, cS, cH, rS, rH, pre: { ...Q.S.cH } };
};
Q.commit = function (r) {
  Q.S.cS = r.cS; Q.S.cH = r.cH; Q.S.i = r.i + 1; Q.S.last = r;
  Q.H.qb.push(r.qb); Q.H.s.push(r.cS.mode); Q.H.h.push(r.cH.mode);
  if (Q.H.qb.length > 600) { Q.H.qb.shift(); Q.H.s.shift(); Q.H.h.shift(); }
};
Q.fwd1 = () => { const r = Q.compute(Q.S.i); if (!r) return false; Q.commit(r); Q.ph = 0; return r; };
Q.goto = function (n) { const keepI = Q.INP.slice(), sc = Q.score; Q.resetState(); Q.INP = keepI; Q.score = sc; while (Q.S.i < n && Q.fwd1()); };

/* ---- bộ giả lập theo chu kỳ đang xem: Q.cyc xử lý mẫu số Q.S.i ---- */
let syncing = null;
Q.cycReady = () => Q.cyc && Q.cyc.n === Q.S.i && Q.story;
Q.ensureCyc = function (onProg) {
  if (Q.cycReady()) return Promise.resolve(true);
  if (syncing) return syncing;
  const pr = (async () => {
    {
      const t0 = performance.now();
      for (;;) {
        if (!Q.story || Q.story.nLog > Q.S.i || Q.story.sc !== Q.sc) { Q.story = makeStory(FW, i => Q.gen(i)); Q.story.sc = Q.sc; Q.cyc = null; }
        if (Q.story.syncTo(Q.S.i, 60000)) break;
        if (onProg) onProg(Q.story.nLog / Math.max(1, Q.S.i), performance.now() - t0);
        await new Promise(r => setTimeout(r, 0));
      }
      const c = Q.story.cycle();
      if (c) { c.n = Q.S.i; Q.cyc = c; Q.T = c.t0; Q.k = 0; Q.m = 0; Q.j = 0; }
      return !!c;
    }
  })();
  syncing = pr;
  pr.then(() => { if (syncing === pr) syncing = null; }, () => { if (syncing === pr) syncing = null; });
  return pr;
};
/* xong chu kỳ đang xem: thuật toán đi tiếp 1 bước và bộ giả lập lấy chu kỳ kế */
Q.nextCycle = function () {
  if (!Q.cycReady()) return false;
  const r = Q.compute(Q.S.i); if (!r) return false;
  Q.commit(r); Q.ph = 0;
  const c = Q.story.cycle(); if (!c) return false;
  c.n = Q.S.i; Q.cyc = c; Q.T = c.t0; Q.k = 0; Q.m = 0; Q.j = 0;
  return true;
};
/* chỉ số của từng tầng suy ra từ con trỏ thời gian T */
Q.segAt = T => { let k = 0; Q.cyc.segs.forEach((g, i) => { if (g.t0 <= T) k = i; }); return k; };
Q.evAt = T => { let m = 0; Q.cyc.events.forEach((e, i) => { if (e.t <= T) m = i; }); return m; };
Q.stepAt = T => { const st = Q.cyc.steps; let lo = 0, hi = st.length - 1; while (lo < hi) { const md = (lo + hi + 1) >> 1; if (st[md].t0 <= T) lo = md; else hi = md - 1; } return lo; };
})();
