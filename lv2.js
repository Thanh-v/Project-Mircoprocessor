/* lv2.js - Tầng 2: Thuật toán. Mỗi chu kỳ đi qua 4 bước: lượng tử hóa, tra LUT, đếm xác nhận, quyết định. */
(function () {
'use strict';
const Q = window.Q, $ = Q.$, fmt = Q.fmt, NM = Q.NM, NMs = Q.NMs;
const PH = ['Lượng tử hóa', 'Tra bảng LUT', 'So sánh và đếm', 'Quyết định'];
/* dòng C cần tô, tìm theo nội dung trong qkd_core.c thật */
const SRC = FW.src['qkd_core.c'] || [];
const find = (p, from = 0) => { for (let i = from; i < SRC.length; i++) if (SRC[i].includes(p)) return i; return -1; };
const F = {};
F.q0 = find('uint8_t qkd_quantize'); F.qv = find('uint32_t v =', F.q0); F.qr = find('return', F.qv);
F.s0 = find('uint8_t qkd_core_step'); F.miss = find('c->miss_run = 0', F.s0); F.single = find('if (c->ctrl == QKD_CTRL_SINGLE)', F.s0);
F.cand = find('cand = Hysteresis_LUT', F.s0); F.gt = find('if (cand > c->mode)', F.cand); F.gtr = find('c->cnt_better = 0;', F.gt); F.gtif = find('QKD_MODE_ABORT ||', F.gt);
F.gtc0 = find('c->cnt_worse = 0;', F.gtif); F.gtset = find('return set_mode', F.gtif); F.gtret = find('return 0;', F.gtset);
F.lt = find('if (cand < c->mode)', F.gtret); F.ltr = find('c->cnt_worse = 0;', F.lt); F.ltif = find('++c->cnt_better', F.lt); F.ltc0 = find('c->cnt_better = 0;', F.ltif); F.ltset = find('return set_mode', F.ltif); F.ltret = find('return 0;', F.ltset);
F.keep = find('c->cnt_better = c->cnt_worse = 0;', F.ltret); F.keepret = find('return 0;', F.keep);
F.h0 = find('uint8_t qkd_core_hold'); F.hm = find('miss_run++', F.h0); F.hc = find('c->cnt_better = c->cnt_worse = 0', F.h0); F.hif = find('QKD_TIMEOUT_MS', F.h0); F.hfs = find('failsafe = 1', F.hif); F.hset = find('return set_mode', F.hif); F.hret = find('return 0;', F.hset);
const endOf = s => { for (let i = s; i < SRC.length; i++) if (SRC[i].startsWith('}')) return i; return SRC.length - 1; };

function lines(r, ph) {
  const k = r.rH.k, hold = r.q === null;
  if (ph === 0) return { from: F.q0, to: endOf(F.q0), cur: hold ? [] : [F.qv, F.qr], done: [] };
  if (hold) {
    const cur = ph === 1 ? [] : ph === 2 ? [F.hm, F.hc, F.hif] : k === 'lost' ? [F.hfs, F.hset] : [F.hret];
    const done = ph === 3 ? [F.hm, F.hc, F.hif] : [];
    return { from: F.h0, to: endOf(F.h0), cur, done };
  }
  const P = [[], [F.miss, F.single, F.cand], k === 'red' || k === 'worse' || k === 'waitw' ? [F.gt, F.gtr, F.gtif] : k === 'better' || k === 'waitb' ? [F.gt, F.lt, F.ltr, F.ltif] : [F.gt, F.lt, F.keep],
    k === 'red' || k === 'worse' ? [F.gtc0, F.gtset] : k === 'waitw' ? [F.gtret] : k === 'better' ? [F.ltc0, F.ltset] : k === 'waitb' ? [F.ltret] : [F.keepret]];
  const done = []; for (let p = 1; p < ph; p++) done.push(...P[p]);
  return { from: F.s0, to: endOf(F.s0), cur: P[ph], done };
}
const KW = /\b(void|uint8_t|uint16_t|uint32_t|int|const|static|if|else|return|switch|case|break)\b/g;
const hlC = s => { const e = Q.esc(s); const i = e.indexOf('/*'); const a = i < 0 ? e : e.slice(0, i), b = i < 0 ? '' : e.slice(i); return a.replace(KW, '<b class="kw">$1</b>') + (b ? `<i class="cm">${b}</i>` : ''); };

let R = null;   /* kết quả chu kỳ đang tính (chưa ghi) */
const cur = () => { if (!R || R.i !== Q.S.i) R = Q.compute(Q.S.i); return R; };

function draw() {
  const r = cur(), ph = Q.ph, sv = $('algo');
  if (!r) { sv.innerHTML = ''; return; }
  const from = r.pre.mode, hold = r.q === null, q = r.q ?? 0, x0 = 150, cw = 3, LX = q2x => x0 + q2x * cw;
  const showQ = !hold, showRow = ph >= 1 && !hold;
  let s = '';
  /* dải bước */
  const val = [hold ? (r.bad ? 'gói hỏng' : 'không có mẫu') : `x = ${r.x} → q = ${r.q}`, hold ? 'bỏ qua' : `LUT[${from}][${r.q}] = ${r.rH.cand}`, hold ? `mất mẫu ${r.cH.miss}` : `xấu ${r.cH.cw}/2 · tốt ${r.cH.cb}/5`, r.cH.mode !== from ? `${NMs[from]} → ${NMs[r.cH.mode]}` : `giữ ${NMs[from]}`];
  PH.forEach((t, p) => {
    const x = p * 250, on = p === ph, done = p < ph;
    s += `<g class="phc${on ? ' on' : ''}${done ? ' done' : ''}" data-p="${p}" role="button" tabindex="0" aria-label="Bước ${p + 1}: ${t}"><rect x="${x + 2}" y="4" width="232" height="58" rx="12"/><text x="${x + 18}" y="27" class="pt">${p + 1}. ${t}</text><text x="${x + 18}" y="50" class="pv">${p <= ph ? val[p] : '?'}</text></g>${p < 3 ? `<path d="M${x + 236} 33h12" stroke="var(--line)" stroke-width="3"/>` : ''}`;
  });
  /* bảng LUT */
  const rows = [['đang Xanh', Q.LUT[0], 92], ['đang Vàng', Q.LUT[1], 128], ['đang Đỏ', Q.LUT[2], 164]];
  s += `<text x="0" y="86" class="lab">Hysteresis_LUT[màu đang có][q]</text>`;
  rows.forEach(([n, L, y], m) => {
    let k = 0; while (k < 256) { const v = L[k]; let e = k; while (e < 256 && L[e] === v) e++; s += `<rect x="${LX(k)}" y="${y}" width="${(e - k) * cw}" height="30" fill="${Q.HEX[v]}" opacity="${showRow && m !== from ? .35 : 1}"/>`; k = e; }
    s += `<text x="${x0 - 10}" y="${y + 20}" text-anchor="end" class="rl${showRow && m === from ? ' on' : ''}">${n}</text>`;
  });
  { let k = 0; const y = 214; while (k < 256) { const v = Q.SGL[k]; let e = k; while (e < 256 && Q.SGL[e] === v) e++; s += `<rect x="${LX(k)}" y="${y}" width="${(e - k) * cw}" height="18" fill="${Q.HEX[v]}" opacity=".55"/>`; k = e; } s += `<text x="${x0 - 10}" y="${y + 14}" text-anchor="end" class="rl sm2">ngưỡng đơn</text>`; }
  [[68, '4 %'], [85, '5 %'], [167, '9,8 %'], [187, '11 %'], [255, '15 %']].forEach(([qq, l]) => { s += `<line x1="${LX(qq)}" x2="${LX(qq)}" y1="88" y2="236" stroke="var(--ink)" stroke-opacity=".25"/><text x="${LX(qq)}" y="252" text-anchor="middle" class="tk">${qq} · ${l}</text>`; });
  if (showRow) s += `<rect x="${x0 - 4}" y="${rows[from][2] - 4}" width="${256 * cw + 8}" height="38" rx="6" fill="none" stroke="var(--ink)" stroke-width="3"/>`;
  if (showQ) {
    const xq = LX(q) + 1;
    s += `<line x1="${xq}" x2="${xq}" y1="80" y2="236" stroke="var(--acc)" stroke-width="3"/><path d="M${xq - 8} 70h16l-8 10z" fill="var(--acc)"/><text x="${xq + (xq > 860 ? -14 : 14)}" y="82" text-anchor="${xq > 860 ? 'end' : 'start'}" class="qv">q = ${q}</text>`;
    if (ph >= 1) { const y = rows[from][2] + 15, bx = Math.min(LX(q) + 14, 880); s += `<circle cx="${xq}" cy="${y}" r="9" fill="${Q.HEX[r.rH.cand]}" stroke="#fff" stroke-width="3"/><g transform="translate(${bx > 760 ? LX(q) - 186 : bx} ${y - 54})"><rect width="172" height="34" rx="8" fill="var(--ink)"/><text x="12" y="22" fill="var(--bg)" font-weight="700" font-size="14">ứng viên: ${NM[r.rH.cand]}</text></g>`; }
  }
  /* sơ đồ trạng thái */
  const NX = [110, 300, 490], NY = 410, sw = ph >= 3 && r.cH.mode !== from, to = r.cH.mode;
  const ed = (a, b, up, lab) => {
    const far = Math.abs(b - a) === 2, dir = b > a ? 1 : -1, hi = sw && a === from && b === to, mx = (NX[a] + NX[b]) / 2;
    const off = up ? (far ? 0 : 22) : 20, y = up ? NY - (far ? 42 : 36) : NY + 46, h = up ? (far ? -110 : -50) : 40;
    return `<path d="M${NX[a] + dir * off} ${y}Q${mx} ${y + h * 1.6} ${NX[b] - dir * off} ${y}" fill="none" stroke="${hi ? 'var(--acc)' : 'var(--mut)'}" stroke-width="${hi ? 5 : 2.5}" marker-end="url(#ah2${hi ? 'o' : ''})"/><text x="${mx}" y="${y + h * .8 + (up ? -6 : 16)}" text-anchor="middle" class="el${hi ? ' on' : ''}">${lab}</text>`;
  };
  s += `<defs><marker id="ah2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--mut)"/></marker><marker id="ah2o" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--acc)"/></marker></defs>`;
  s += `<text x="0" y="292" class="lab">Máy trạng thái 3 màu</text>`;
  s += ed(0, 1, true, 'xấu 2 lần') + ed(1, 2, true, '≥ 11 %: ngay') + ed(0, 2, true, '≥ 11 %: ngay') + ed(2, 1, false, 'tốt 5 lần') + ed(1, 0, false, 'tốt 5 lần');
  const now = ph >= 3 ? to : from;
  NX.forEach((x, m) => { s += `<circle cx="${x}" cy="${NY}" r="42" fill="${Q.HEX[m]}" opacity="${m === now ? 1 : .22}" stroke="${m === now ? 'var(--ink)' : 'none'}" stroke-width="4"/><text x="${x}" y="${NY + 6}" text-anchor="middle" class="nn${m === now ? ' on' : ''}">${NM[m]}</text>`; });
  /* bộ đếm */
  const cw2 = ph >= 2 ? r.cH.cw : r.pre.cw, cb2 = ph >= 2 ? r.cH.cb : r.pre.cb;
  const showHit = ph >= 2 && (r.rH.k === 'worse' || r.rH.k === 'better');
  s += `<text x="640" y="292" class="lab">Bộ đếm xác nhận</text>`;
  const ctr = (y, lab, n, v, c, full) => { let t = `<text x="640" y="${y}" class="cl">${lab}</text>`; for (let i = 0; i < n; i++) t += `<rect x="${640 + i * 52}" y="${y + 10}" width="44" height="44" rx="8" fill="${i < v || full ? c : 'var(--soft)'}" stroke="var(--line)" stroke-width="2"/>`; return t + `<text x="${640 + n * 52 + 6}" y="${y + 40}" class="cv">${full ? n : v}/${n}</text>`; };
  s += ctr(322, 'Xấu đi liên tiếp (cần 2)', 2, cw2, 'var(--R)', showHit && r.rH.k === 'worse') + ctr(408, 'Tốt lên liên tiếp (cần 5)', 5, cb2, 'var(--G)', showHit && r.rH.k === 'better');
  if (hold && ph >= 2) s += `<text x="640" y="478" class="cl">Mất mẫu liên tiếp: ${r.cH.miss}/10 (100 ms)</text>`;
  sv.innerHTML = s;
  sv.querySelectorAll('.phc').forEach(g => { const go = () => { Q.run = false; Q.ph = +g.dataset.p; Q.render(); }; g.onclick = go; g.onkeydown = e => { if (e.key === 'Enter') go(); }; });
  /* mã C */
  const L = lines(r, ph);
  let h = ''; for (let i = L.from; i <= L.to; i++) h += `<div class="${L.cur.includes(i) ? 'cur' : L.done.includes(i) ? 'done' : ''}"><span class="ln">${i + 1}</span>${hlC(SRC[i])}</div>`;
  $('code2').innerHTML = h; $('code2h').textContent = `qkd_core.c · ${ph === 0 ? 'qkd_quantize()' : hold ? 'qkd_core_hold()' : 'qkd_core_step()'}`;
  const c = $('code2').querySelector('.cur'); if (c) { const box = $('code2'); box.scrollTop = c.offsetTop - box.offsetTop - box.clientHeight / 3; }
}

function sayTxt() {
  const r = cur(), ph = Q.ph; if (!r) return ['Hết kịch bản', 'Chọn kịch bản khác hoặc nhấn Làm lại.', ''];
  const from = r.pre.mode, hold = r.q === null, k = r.rH.k;
  if (hold) {
    return [[`Bước 1: ${r.bad ? 'gói tin hỏng' : 'không có mẫu'}`, 'Bước 2: bỏ qua LUT', 'Bước 3: đếm mất mẫu', 'Bước 4: quyết định'][ph],
      [r.bad ? 'Gói tin mẫu này sai mã CRC nên bị bỏ. Chu kỳ này không có số QBER nào để tính.' : 'Chu kỳ này không có mẫu QBER nào tới.', 'Không có q_idx nên không tra bảng. Firmware gọi qkd_core_hold() thay cho qkd_core_step().', `Bộ đếm mất mẫu tăng lên ${r.cH.miss}; hai bộ đếm xác nhận bị xóa về 0 vì chuỗi mẫu đã đứt.`, Q.whyH(r)][ph], 'Ngưỡng 100 ms (10 chu kỳ) đảm bảo nếu cáp tuột hay máy tính treo, kênh tự về Đỏ.'];
  }
  const T = [
    [`Bước 1: QBER ${fmt(r.qb, 2)} % → q_idx ${r.q}`, `Firmware không dùng số thực. Nó đổi QBER×100 = ${r.x} thành chỉ số 0–255: q = (${r.x}·255 + 750) / 1500 = ${r.q}. Mỗi nấc q ứng với khoảng 0,059 %.`, 'Số 750 là một nửa của 1500, để phép chia làm tròn thay vì cắt bỏ. 15 % trở lên đều thành 255.'],
    [`Bước 2: tra LUT[${from}][${r.q}] = ${NM[r.rH.cand]}`, `Đèn đang ${NM[from]} nên chỉ nhìn hàng “đang ${NMs[from]}”. Ô số ${r.q} của hàng đó cho ứng viên ${NM[r.rH.cand]}. Để ý: ranh giới mỗi hàng nằm ở chỗ khác nhau, đó là vùng đệm (trễ biên độ).`, 'Cả bảng là 3 × 256 = 768 byte trong Flash. Tra bảng chỉ mất 1 lần đọc, nhanh và luôn cùng thời gian, dù quy tắc phức tạp thế nào.'],
    [`Bước 3: so ứng viên với màu đang có`, r.rH.cand > from ? (r.rH.cand === 2 ? 'Ứng viên là ĐỎ: QBER từ 11 % trở lên. Với trường hợp nguy hiểm này không cần đếm.' : `Ứng viên xấu hơn màu hiện tại. Bộ đếm “xấu đi” tăng lên, bộ đếm “tốt lên” bị xóa.`) : r.rH.cand < from ? 'Ứng viên tốt hơn màu hiện tại. Bộ đếm “tốt lên” tăng, bộ đếm “xấu đi” bị xóa.' : 'Ứng viên trùng màu hiện tại: cả hai bộ đếm về 0.', 'Đây là lớp chống nháy thứ hai (trễ thời gian): xấu đi cần 2 lần liên tiếp, tốt lên cần 5 lần. Bất đối xứng vì an toàn quan trọng hơn tốc độ.'],
    [r.cH.mode !== from ? `Bước 4: đổi ${NM[from]} → ${NM[r.cH.mode]}` : `Bước 4: giữ ${NM[from]}`, Q.whyH(r) + (r.rS.sw ? ` Còn ngưỡng đơn thì đổi sang ${NM[r.cS.mode]}.` : ''), k === 'better' ? 'Khi tốt lên, LUT chỉ cho lên đúng 1 bậc mỗi lần (Đỏ → Vàng → Xanh).' : 'Nhấn ⏭ để ghi kết quả và sang mẫu kế tiếp.']
  ];
  return T[ph];
}
function quiz() {
  const r = cur(); if (!r) return '<h3>Thử đoán</h3><p>Hết kịch bản.</p>';
  const from = r.pre.mode, ph = Q.ph, hold = r.q === null;
  const res = Q.quizRes ? `<div class="res ${Q.quizRes.ok ? 'ok' : 'no'}"><b>${Q.quizRes.ok ? 'Đúng!' : 'Chưa đúng.'}</b> ${Q.quizRes.t}</div>` : '';
  const sc = `<span class="score">đúng ${Q.score[0]}/${Q.score[1]}</span>`;
  if (ph === 0 && !hold) return `<h3>Thử đoán ${sc}</h3><p>Đèn đang ${NMs[from]}, q = ${r.q}. Ô LUT[${from}][${r.q}] cho ứng viên màu gì?</p><div class="opt">${[0, 1, 2].map(m => `<button data-q="c" data-v="${m}">${NMs[m]}</button>`).join('')}</div>${res}`;
  if (ph === 2) return `<h3>Thử đoán ${sc}</h3><p>Với bộ đếm như hình, đèn sẽ đổi hay giữ ${NMs[from]}?</p><div class="opt"><button data-q="s" data-v="0">Giữ ${NMs[from]}</button><button data-q="s" data-v="1">Đổi màu</button></div>${res}`;
  return `<h3>Thử đoán ${sc}</h3><p>Ở bước 1 và bước 3 sẽ có câu hỏi. Nhấn ⏭ để đi tiếp.</p>${res}`;
}
function quizClick(b) {
  const r = cur(), ok = b.dataset.q === 'c' ? +b.dataset.v === r.rH.cand : (+b.dataset.v === 1) === (r.cH.mode !== r.pre.mode);
  Q.score[1]++; if (ok) Q.score[0]++;
  Q.quizRes = { ok, t: b.dataset.q === 'c' ? `Hàng “đang ${NMs[r.pre.mode]}”, ô ${r.q} có màu ${NMs[r.rH.cand]}.` : Q.whyH(r) };
  Q.ph = b.dataset.q === 'c' ? 1 : 3; Q.render();
}
Q.L2 = {
  render: draw, say: sayTxt, quiz, quizClick,
  fwd() { const r = cur(); if (!r) return false; Q.quizRes = null; if (Q.ph < 3) { Q.ph++; if (r.q === null && Q.ph === 1) Q.ph = 2; return true; } Q.commit(r); Q.ph = 0; R = null; return true; },
  back() { Q.quizRes = null; if (Q.ph > 0) { Q.ph--; return true; } if (Q.S.i === 0) return false; Q.goto(Q.S.i - 1); Q.ph = 3; R = null; return true; },
  reset() { R = null; }
};
})();
