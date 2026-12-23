/* app.js - Điều khiển chung: chọn tầng, kịch bản, chạy/tới/lùi, tốc độ, bài học, câu đố, khởi động. */
(function () {
'use strict';
const Q = window.Q, $ = Q.$, fmt = Q.fmt;
const MOD = { 1: Q.L1, 2: Q.L2, 3: Q.L3, 4: Q.L4, 5: Q.L5 };
const EMU = l => l >= 3;
const WI = {
  sun: '<circle cx="22" cy="17" r="9" fill="#f2b200"/><g stroke="#f2b200" stroke-width="3" stroke-linecap="round"><path d="M22 2v4M22 28v4M7 17h4M33 17h4M11 6l3 3M33 6l-3 3"/></g>',
  cloud1: '<circle cx="15" cy="13" r="8" fill="#f2b200"/><path d="M12 30h24a7 7 0 0 0 0-14 10 10 0 0 0-19 2 6 6 0 0 0-5 12z" fill="#b8c7d6"/>',
  rain: '<path d="M8 22h26a7 7 0 0 0 0-14 10 10 0 0 0-19 2 6 6 0 0 0-7 12z" fill="#8597aa"/><g stroke="#3b82f6" stroke-width="2.5" stroke-linecap="round"><path d="M14 26l-2 6M22 26l-2 6M30 26l-2 6"/></g>',
  storm: '<path d="M6 20h28a8 8 0 0 0 0-16 11 11 0 0 0-21 2 7 7 0 0 0-7 14z" fill="#556274"/><path d="M22 20l-5 8h5l-3 6 8-10h-5l3-4z" fill="#f2b200"/>',
  steps: '<path d="M4 30h9v-8h9v-12h9v8h9" fill="none" stroke="#e5322d" stroke-width="3.5" stroke-linejoin="round"/>',
  wind: '<g fill="none" stroke="#6b7f95" stroke-width="3" stroke-linecap="round"><path d="M4 12h22a5 5 0 1 0-5-5"/><path d="M4 20h30a5 5 0 1 1-5 5"/><path d="M4 28h14"/></g>',
  lost: '<g fill="none" stroke="#e5322d" stroke-width="3" stroke-linecap="round"><path d="M10 26a17 17 0 0 1 24 0M15 20a10 10 0 0 1 14 0"/><path d="M8 6l28 26"/></g><circle cx="22" cy="30" r="3" fill="#e5322d"/>',
  hand: '<rect x="8" y="14" width="30" height="6" rx="3" fill="#b8c7d6"/><circle cx="24" cy="17" r="7" fill="#ff7a1a"/>'
};
let say = null;   /* lời nhắn tạm thay cho giải thích của tầng */
Q.setSay = (t, p, m) => { say = [t, p, m || '']; showSay(); };
function showSay() {
  const s = say || (MOD[Q.lv].say ? MOD[Q.lv].say() : ['', '', '']);
  $('sayT').textContent = s[0]; $('sayP').textContent = s[1]; $('sayM').textContent = s[2] || ''; $('sayD').hidden = !s[2];
}
let toastT = 0;
Q.toast = msg => { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 5200); };

/* ---- câu đố ---- */
function quizL1() {
  const nx = Q.compute(Q.S.i);
  if (!nx) return '<h3>Thử đoán</h3><p>Hết kịch bản. Chọn kịch bản khác để chơi tiếp.</p>';
  const m = Q.S.cH.mode, alt = nx.rH.cand !== m ? nx.rH.cand : (m === 0 ? 1 : m - 1);
  const res = Q.quizRes ? `<div class="res ${Q.quizRes.ok ? 'ok' : 'no'}"><b>${Q.quizRes.ok ? 'Đúng!' : 'Chưa đúng.'}</b> ${Q.quizRes.t}</div>` : '';
  return `<h3>Thử đoán <span class="score">đúng ${Q.score[0]}/${Q.score[1]}</span></h3><p>Mẫu kế tiếp: ${nx.qb === null ? (nx.bad ? 'gói tin hỏng' : 'không có mẫu') : `QBER = <b>${fmt(nx.qb, 2)} %</b>`}. Đèn hysteresis đang ${Q.NMs[m]}, chu kỳ tới sẽ…</p><div class="opt">${[[m, `Giữ màu ${Q.NMs[m]}`], [alt, `Đổi sang ${Q.NMs[alt]}`]].map(([v, t]) => `<button data-v="${v}">${t}</button>`).join('')}</div>${res}`;
}
function quizL3() {
  return '<h3>Bạn có biết?</h3><p>Trong mỗi chu kỳ 10 ms, CPU chỉ thức khoảng 31 µs, tức 0,3 % thời gian. Phần còn lại nó ngủ ở lệnh WFI; DMA và bộ định thời vẫn làm việc mà không cần CPU.</p><p class="note">Bấm vào một chặng ở danh sách bên phải để nhảy tới đó.</p>';
}
function renderQuiz() {
  const q = $('quiz'), lv = Q.lv;
  q.innerHTML = lv === 1 ? quizL1() : lv === 3 ? quizL3() : MOD[lv].quiz ? MOD[lv].quiz() : '';
  q.querySelectorAll('.opt button').forEach(b => b.onclick = () => {
    Q.run = false; say = null;
    if (lv === 1) { const r = Q.compute(Q.S.i); Q.commit(r); const ok = r.cH.mode === +b.dataset.v; Q.score[1]++; if (ok) Q.score[0]++; Q.quizRes = { ok, t: Q.whyH(r) }; render(); }
    else MOD[lv].quizClick(b);
  });
  if (MOD[lv].bindQuiz) MOD[lv].bindQuiz(q);
}

/* ---- vẽ ---- */
let waitingCyc = false;
function render() {
  const lv = Q.lv;
  document.querySelectorAll('#lv button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.l === lv));
  document.querySelectorAll('#cards button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === Q.sc));
  document.querySelectorAll('#spd button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.s === Q.spd));
  $('spd2').textContent = lv === 5 ? 'Nhanh' : 'Thời gian thực';
  [1, 2, 3, 4, 5].forEach(l => $('L' + l).hidden = l !== lv);
  $('tay').hidden = Q.sc !== 'TAY';
  $('bRun').textContent = Q.run ? '⏸ Dừng' : '▶ Chạy';
  $('bHex').setAttribute('aria-pressed', Q.hex);
  let rd = `Chu kỳ <b>${Q.S.i}</b>${Q.sc === 'TAY' ? '' : ' / ' + Q.N} · t = <b>${fmt(Q.S.i / 100, 2)} s</b>`;
  if (EMU(lv) && !Q.cycReady()) {
    $('rd').innerHTML = rd; showWait();
    return;
  }
  $('wait').hidden = true;
  if (EMU(lv)) { const c = Q.cyc; rd += lv === 3 ? ` · chặng <b>${Q.k + 1}/${c.segs.length}</b>` : lv === 4 ? ` · bước <b>${Q.m + 1}/${c.events.length}</b>` : ` · lệnh <b>${Q.j}/${c.steps.length - 1}</b>`; }
  if (lv === 2) rd += ` · bước <b>${Q.ph + 1}/4</b>`;
  $('rd').innerHTML = rd;
  MOD[lv].render();
  showSay(); renderQuiz();
  Q.drawerFill();
  try { localStorage.setItem('qkd3full', JSON.stringify({ spd: Q.spd, hex: Q.hex })); } catch (e) {}
}
Q.render = render;
function showWait() {
  if (waitingCyc) return;
  waitingCyc = true;
  const far = Q.S.i - (Q.story ? Q.story.nLog : 0);
  $('wait').hidden = far < 40 && Q.story && Q.story.nLog <= Q.S.i;
  $('wN').textContent = Q.S.i; $('wP').style.width = '0%';
  Q.ensureCyc((p) => { $('wait').hidden = false; $('wP').style.width = (100 * p).toFixed(0) + '%'; }).then(ok => {
    waitingCyc = false; $('wait').hidden = true;
    if (!ok) { Q.run = false; Q.setSay('Hết kịch bản', 'Không còn mẫu nào để chạy. Chọn kịch bản khác hoặc nhấn Làm lại.', ''); }
    else if (!Q.cycReady()) { if (EMU(Q.lv)) return void setTimeout(render, 30); }
    else if (EMU(Q.lv)) { MOD[Q.lv].enter && MOD[Q.lv].enter(); if (pendingEnd) { pendingEnd = false; toEnd(); } }
    render();
  }, err => { waitingCyc = false; console.error(err); });
}
let pendingEnd = false;
function toEnd() {
  const lv = Q.lv, c = Q.cyc;
  if (lv === 3) { Q.k = c.segs.length - 1; Q.T = c.segs[Q.k].t0; }
  else if (lv === 4) { Q.m = c.events.length - 1; Q.T = Math.max(c.t0, c.events[Q.m].t); }
  else if (lv === 5) { Q.T = c.steps[c.steps.length - 1].t0; Q.L5.enter(); }
}

/* ---- điều khiển ---- */
const end = () => { Q.run = false; Q.setSay('Hết kịch bản', 'Đã chạy đủ 3000 mẫu (30 giây). Chọn kịch bản khác hoặc nhấn Làm lại.', ''); };
function fwd() {
  say = null; Q.quizRes = null;
  const lv = Q.lv;
  if (lv === 1) { if (!Q.fwd1()) end(); }
  else if (lv === 2) { if (!Q.L2.fwd()) end(); }
  else { if (!Q.cycReady()) return render(); if (!MOD[lv].fwd()) { if (!Q.nextCycle()) end(); else if (lv === 5) Q.L5.enter(); } }
  render();
}
function back() {
  Q.run = false; say = null; Q.quizRes = null;
  const lv = Q.lv;
  if (lv === 1) { if (Q.S.i > 0) Q.goto(Q.S.i - 1); }
  else if (lv === 2) Q.L2.back();
  else if (Q.cycReady() && !MOD[lv].back()) {
    if (Q.S.i === 0) return;
    Q.goto(Q.S.i - 1); if (Q.L5.invalidate) Q.L5.invalidate(); pendingEnd = true;
  }
  render();
}
const RATE = { 1: [2, 10, 100], 2: [[700], [250], 100], 3: [[1600], [700], 100], 4: [[1300], [450], 100], 5: [2, 10, 400] };
let lastT = 0, acc = 0;
function loop(t) {
  if (!Q.run) return;
  const dt = lastT ? Math.min(.25, (t - lastT) / 1000) : 0; lastT = t;
  const lv = Q.lv, r = RATE[lv][Q.spd];
  if (EMU(lv) && !Q.cycReady()) { render(); requestAnimationFrame(loop); return; }
  if (Array.isArray(r)) {                 /* đi từng bước con theo khoảng thời gian */
    acc += dt * 1000;
    if (acc >= r[0]) { acc = 0; fwd(); }
  } else {
    acc += dt * r; let n = Math.floor(acc); acc -= n;
    if (n) {
      say = null;
      if (lv === 1 || lv === 2) { for (; n > 0; n--) if (!Q.fwd1()) { end(); break; } Q.ph = 0; }
      else if (lv === 5) { for (; n > 0; n--) if (!Q.L5.fwd()) { if (!Q.nextCycle()) { end(); break; } Q.L5.enter(); } }
      else { for (; n > 0; n--) if (!Q.nextCycle()) { end(); break; } if (Q.cyc) { if (lv === 3) { Q.k = Math.max(0, Q.cyc.segs.findIndex(g => g.id === 'lut')); Q.T = Q.cyc.segs[Q.k].t0; } else { Q.m = Math.max(0, Q.cyc.events.findIndex(e => e.k === 'pop' || e.k === 'proc')); Q.T = Math.max(Q.cyc.t0, Q.cyc.events[Q.m].t); } } }
      render();
    }
  }
  if (lv === 1) Q.L1.photons(t);
  if (Q.run) requestAnimationFrame(loop);
}
function idle(t) { if (!Q.run && Q.lv === 1 && !Q.reduced()) Q.L1.photons(t); requestAnimationFrame(idle); }
function play() { Q.run = !Q.run; lastT = 0; acc = 0; Q.quizRes = null; say = null; if (Q.run) requestAnimationFrame(loop); render(); }
function setLv(l) {
  Q.run = false; say = null; Q.quizRes = null;
  if (Q.lv === 5 && Q.L5.leave) Q.L5.leave();
  Q.lv = l;
  if (EMU(l) && Q.cycReady() && MOD[l].enter) MOD[l].enter();
  render();
}
function setSc(k, n) {
  Q.run = false; say = null; Q.sc = k; Q.resetState(); Q.L2.reset(); if (Q.L5.invalidate) Q.L5.invalidate();
  $('unplug').checked = false; Q.F.unplug = false; Q.F.bad = false; Q.F.spike = false;
  const go = n ?? (k === 'TAY' ? 0 : k === 'S4_xau_roi_hoi' ? 700 : k === 'S7_mat_tin_hieu' ? 1180 : k === 'S2_quanh_5' ? 300 : 300);
  while (Q.S.i < go && Q.fwd1());
  render();
}
Q.setLv = setLv; Q.setSc = setSc; Q.fwd = fwd; Q.back = back;

/* ---- bài học ---- */
function lesson(sc, n, lv, t, p, m, after) { return () => { setSc(sc, n); if (after) after(); setLv(lv); Q.setSay(t, p, m); }; }
const LES = [
  { t: 'Vì sao đèn hysteresis ít nháy?', d: 'Tầng 1 · Mây mỏng', go: lesson('S2_quanh_5', 300, 1, 'Bài 1 · Vì sao đèn hysteresis ít nháy?', 'Kênh “Mây mỏng” có QBER lượn quanh 5 %. Nhấn ▶ Chạy và nhìn hai cột đèn: ngưỡng đơn nhảy liên tục mỗi khi QBER chạm 5 %, còn hysteresis gần như đứng yên.', 'Hysteresis có hai lớp chống nháy: vùng đệm (lên ở 5 %, xuống ở 4 %) và bộ đếm xác nhận (xấu 2 lần, tốt 5 lần). Ô “Ai đổi đèn nhiều hơn?” cho thấy kết quả.') },
  { t: 'Vào Đỏ thì ngay, về Xanh thì chậm', d: 'Tầng 2 · Bão đến rồi tan', go: lesson('S4_xau_roi_hoi', 0, 2, 'Bài 2 · Vào Đỏ thì ngay, về Xanh thì chậm', 'Cơn bão đang tan, QBER giảm dần. Nhấn ⏭ để đi từng bước: bộ đếm “tốt lên” phải đầy 5 ô liên tiếp mới cho đèn lên một bậc.', 'Ngược lại, khi QBER vượt 11 %, đèn chuyển Đỏ ngay trong 1 chu kỳ. An toàn được ưu tiên hơn tốc độ.', () => { let k = 0; while (k++ < 3000) { const r = Q.compute(Q.S.i); if (!r || (Q.S.i > 1500 && r.rH.k === 'waitb' && r.cH.cb === 1)) break; Q.commit(r); } }) },
  { t: 'Khi kênh mất tín hiệu', d: 'Tầng 1 · Rút cáp', go: () => { lesson('S1_on_dinh', 300, 1, 'Bài 3 · Khi kênh mất tín hiệu', 'Cáp vừa bị rút: máy tính không gửi mẫu nữa. Nhấn ⏭ 10 lần (100 ms) và xem cả hai cột đèn tự về Đỏ.', 'Đây là cơ chế “an toàn khi sự cố” (fail-safe). Bỏ chọn “Rút cáp” để cắm lại; hysteresis cần 5 mẫu tốt liên tiếp cho mỗi bậc đi lên.')(); $('unplug').checked = true; Q.F.unplug = true; Q.invalidateInputs(); } },
  { t: 'Một chu kỳ 10 ms bên trong chip', d: 'Tầng 3 · bấm thử các khối', go: lesson('S4_xau_roi_hoi', 700, 3, 'Bài 4 · Một chu kỳ 10 ms bên trong chip', 'Nhấn ⏭ để đi qua từng chặng. Khối và đường dữ liệu đang làm việc sáng màu cam. Bấm vào TIM2, DMA1, USART2 hoặc GPIO để xem nguyên lý của chúng.', 'Để ý thanh “10 ms của chu kỳ”: CPU chỉ thức một vạch rất mảnh ở đầu, phần còn lại là DMA làm việc.') },
  { t: 'Hành trình của một gói tin UART', d: 'Tầng 4 · ring buffer, CRC', go: lesson('S4_xau_roi_hoi', 700, 4, 'Bài 5 · Hành trình của một gói tin UART', 'Khung SAMPLE 7 byte đi vào bộ đệm vòng rx_dma, qua bộ tách khung từng byte một, được kiểm tra CRC rồi vào hàng đợi FIFO. Nhấn ⏭ và trả lời câu đố bên phải.', 'Cuối chu kỳ, khung LOG 13 byte đi ngược lại qua bộ đệm vòng tx_buf. Thử nút “Làm hỏng khung” để xem CRC bắt lỗi.') },
  { t: 'Một lệnh máy chạy thế nào?', d: 'Tầng 5 · thanh ghi, ALU', go: () => { lesson('S4_xau_roi_hoi', 700, 5, 'Bài 6 · Một lệnh máy chạy thế nào?', 'Mỗi lần ⏭ là một lệnh máy. Ô thanh ghi đổi giá trị sẽ sáng cam; ống lệnh cho thấy lệnh đang thực thi và hai lệnh đang chờ phía sau.', 'Bấm chặng “Tra bảng LUT trong Flash” ở hàng trên để nhảy tới lệnh LDRB đọc đúng 1 byte của Hysteresis_LUT.')(); } }
];
function lessons() {
  const l = $('lesson'); l.hidden = !l.hidden; if (l.hidden) return;
  l.innerHTML = `<button class="x" id="lX" aria-label="Đóng">×</button><h3>Bài học</h3><ol>${LES.map((x, j) => `<li><button class="l" data-j="${j}">${x.t}</button><span>${x.d}</span></li>`).join('')}</ol>`;
  $('lX').onclick = () => { l.hidden = true; };
  l.querySelectorAll('[data-j]').forEach(b => b.onclick = () => { l.hidden = true; LES[+b.dataset.j].go(); });
  $('lX').focus();
}

/* ---- gắn sự kiện ---- */
$('cards').innerHTML = Q.SC.map(s => `<button data-k="${s.k}"><svg viewBox="0 0 44 34" aria-hidden="true">${WI[s.w]}</svg><b>${s.n}</b><span>${s.d}</span></button>`).join('');
$('cards').querySelectorAll('button').forEach(b => b.onclick = () => setSc(b.dataset.k));
document.querySelectorAll('#lv button').forEach(b => b.onclick = () => setLv(+b.dataset.l));
document.querySelectorAll('#spd button').forEach(b => b.onclick = () => { Q.spd = +b.dataset.s; render(); });
$('bRun').onclick = play; $('bFwd').onclick = () => { Q.run = false; fwd(); }; $('bBack').onclick = back;
$('bReset').onclick = () => setSc(Q.sc, 0);
$('bLes').onclick = lessons;
$('bHex').onclick = () => { Q.hex = !Q.hex; render(); };
$('dX').onclick = Q.drawerClose;
$('qin').oninput = () => { $('qinV').textContent = fmt(+$('qin').value, 2) + ' %'; };
$('unplug').onchange = e => { Q.F.unplug = e.target.checked; const n = Q.invalidateInputs(); Q.setSay(Q.F.unplug ? 'Đã rút cáp' : 'Đã cắm lại cáp', Q.F.unplug ? `Từ mẫu số ${n}, máy tính không gửi gì nữa. Sau 100 ms không có mẫu, cả hai bộ sẽ về ĐỎ.` : `Từ mẫu số ${n}, mẫu lại tới bình thường. Hysteresis cần 5 lần liên tiếp tốt mới lên màu.`, ''); };
$('bSpike').onclick = () => { const n = Q.invalidateInputs(); Q.F.spike = true; Q.gen(n); Q.setSay('Gai nhiễu', `Mẫu số ${n} sẽ có QBER = 13,5 % trong đúng 1 chu kỳ. Nhấn ⏭ xem hai bộ phản ứng thế nào.`, 'Ngưỡng đơn sẽ nhảy lên Đỏ ngay. Hysteresis cũng vào Đỏ ngay (vì ≥ 11 % là nguy hiểm), nhưng sau đó phải chờ 5 mẫu tốt mới quay lại.'); };
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('drawer').hidden) Q.drawerClose(); else $('lesson').hidden = true; return; }
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); play(); }
  else if (e.key === 'ArrowRight') { Q.run = false; fwd(); } else if (e.key === 'ArrowLeft') back();
});
try { const u = JSON.parse(localStorage.getItem('qkd3full') || '{}'); if (u.spd != null) Q.spd = u.spd; if (u.hex != null) Q.hex = !!u.hex; } catch (e) {}
Q.resetState();
Q.L3.build();
const roH = new ResizeObserver(() => { if (Q.lv === 1) { Q.L1.render(); } }); roH.observe($('scene'));
new MutationObserver(() => render()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render());
window.claude?.hot?.snapshot?.(() => ({ sc: Q.sc, i: Q.S.i, lv: Q.lv }));
const boot = d => {
  const s = d && Q.SC.some(x => x.k === d.sc) ? d.sc : Q.sc;
  setSc(s, d && Number.isFinite(d.i) && s !== 'TAY' ? d.i : undefined);
  if (d && d.lv >= 1 && d.lv <= 5) setLv(d.lv);
  requestAnimationFrame(idle);
};
window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data ?? null);
})();
