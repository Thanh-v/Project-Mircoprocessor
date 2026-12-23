/* lv1.js - Tầng 1: Hệ thống. Cảnh hai trạm, đồng hồ QBER, so sánh hai bộ điều khiển. */
(function () {
'use strict';
const Q = window.Q, $ = Q.$, fmt = Q.fmt, NM = Q.NM;
const SKY = { light: [['#5cc0f0', '#c7ecfc'], ['#8ea6b8', '#d3dde5'], ['#425265', '#7c8a99']], dark: [['#0b2440', '#1d4a72'], ['#1d2a38', '#33475b'], ['#10161e', '#263240']] };
const mix = (a, b, t) => { const p = h => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16)); const A = p(a), B = p(b); return '#' + A.map((v, k) => Math.round(v + (B[k] - v) * t).toString(16).padStart(2, '0')).join(''); };
function skyCols(qb) { const P = SKY[Q.isDark() ? 'dark' : 'light'], t = Math.min(1, Math.max(0, (qb ?? 15) / 13)); const seg = t < .5 ? [P[0], P[1], t * 2] : [P[1], P[2], (t - .5) * 2]; return [mix(seg[0][0], seg[1][0], seg[2]), mix(seg[0][1], seg[1][1], seg[2])]; }
const lbl = (x, y, s, fs, cls) => `<text${cls ? ` class="${cls}"` : ''} x="${x}" y="${y}" text-anchor="middle" font-size="${fs}" font-weight="700" fill="#fff" stroke="#0006" stroke-width="3" paint-order="stroke">${s}</text>`;
function light(x, y, m, lab, n, fz) {
  return `<g transform="translate(${x} ${y})"><rect x="-4" y="78" width="8" height="${248 - y - 74}" fill="#3a4554"/><rect x="-30" y="-2" width="60" height="112" rx="16" fill="#1d2430"/>` +
    [0, 1, 2].map(j => { const k = 2 - j; return `<circle cx="0" cy="${22 + j * 34}" r="13" fill="${Q.HEX[k]}" opacity="${m === k ? 1 : .16}"${m === k ? ` filter="url(#gl${k})"` : ''}/>`; }).join('') +
    lbl(0, 262 - y, lab, 15 * fz) + `<text class="sm" x="0" y="${280 - y}" text-anchor="middle" font-size="13" fill="#fff" stroke="#0006" stroke-width="3" paint-order="stroke">đổi ${n} lần</text></g>`;
}
const hit = (k, x, y, w, h, l) => `<rect class="hit" data-b="${k}" tabindex="0" role="button" aria-label="${l}" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>`;
function scene() {
  const S = Q.S, sv = $('scene'), nar = sv.clientWidth < 600, fz = nar ? 2.1 : 1;
  const r = S.last, qb = r ? r.qb : null, [c1, c2] = skyCols(qb), cl = Math.min(1, Math.max(0, ((qb ?? 14) - 1.5) / 7)), rain = (qb ?? 0) >= 8, storm = (qb ?? 0) >= 11 || qb === null;
  const wname = qb === null ? (r && r.bad ? 'gói tin hỏng' : 'mất tín hiệu') : qb < 2 ? 'trời quang' : qb < 5 ? 'mây mỏng' : qb < 8 ? 'nhiều mây' : qb < 11 ? 'mưa' : 'bão';
  const dk = Q.isDark();
  const cloud = (x, y, s, o) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 40h120a26 26 0 0 0 0-52 38 38 0 0 0-72 6 24 24 0 0 0-48 46z" fill="${dk ? '#5d6b7c' : '#ffffff'}" opacity="${o}"/>`;
  sv.innerHTML = `<defs><linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
    ${[0, 1, 2].map(k => `<filter id="gl${k}" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`).join('')}</defs>
  <rect width="1000" height="330" fill="url(#sk)"/>
  <circle cx="880" cy="62" r="34" fill="${dk ? '#e8edf5' : '#ffd84d'}" opacity="${Math.max(0, 1 - cl * 1.4)}"/>
  ${cloud(60, 40, .9, cl * .9)}${cloud(300, 18, 1.2, cl)}${cloud(520, 52, .8, cl * .8)}${cloud(700, 26, 1.1, Math.max(0, cl - .2))}
  ${rain ? Array.from({ length: 46 }, (_, k) => `<path d="M${(k * 53) % 1000} ${(k * 37) % 150 + 60}l-6 16" stroke="${dk ? '#7fa6d6' : '#5b7fa8'}" stroke-width="2" opacity=".7"/>`).join('') : ''}
  ${storm && qb !== null ? '<path d="M420 70l-22 46h22l-14 38 40-54h-22l14-30z" fill="#ffd34d"/>' : ''}
  <path d="M0 250q180-40 360-6t360 0 280-10v96H0z" fill="${dk ? '#1d3b2a' : '#7cc47f'}"/><path d="M0 280q250-30 520 0t480-8v58H0z" fill="${dk ? '#173022' : '#5aa65e'}"/>
  <path d="M96 250l18-150h20l18 150z" fill="#4a5568"/><rect x="106" y="86" width="36" height="22" rx="4" fill="#2d3748"/><circle cx="142" cy="97" r="6" fill="#ff3b3b"/>${lbl(124, 275, 'Trạm phát', 15, 'sm')}
  <path d="M530 250l16-146h20l16 146z" fill="#4a5568"/><path d="M536 100a24 24 0 0 1 40 0z" fill="#2d3748"/>${lbl(556, 275, 'Trạm thu', 15, 'sm')}
  <line x1="148" y1="97" x2="544" y2="100" stroke="#ff3b3b" stroke-width="2" opacity="${qb === null ? .15 : .55}"/>
  <g id="ph"></g>
  <path d="M570 250v14h40" fill="none" stroke="#2d3748" stroke-width="4"/>
  <g transform="translate(610 206)"><rect width="104" height="58" rx="6" fill="#eef2f6" stroke="#9aa6b2"/><rect x="36" y="13" width="32" height="32" rx="3" fill="#1f2a37"/><text x="52" y="33" text-anchor="middle" font-size="9" fill="#cfd8e3">STM32</text>${lbl(52, 76, 'Kit điều khiển', 13, 'sm')}</g>
  <path d="M714 236h40" stroke="#2d3748" stroke-width="4"/>
  ${light(nar ? 770 : 800, 56, S.cS.mode, nar ? 'Đơn' : 'Ngưỡng đơn', S.cS.n, fz)}${light(nar ? 912 : 918, 56, S.cH.mode, nar ? 'Hyst.' : 'Hysteresis', S.cH.n, fz)}
  <g font-weight="800" fill="#fff" stroke="#0005" stroke-width="4" paint-order="stroke"><text x="24" y="${nar ? 78 : 44}" font-size="${34 * fz}">QBER ${qb === null ? '—' : fmt(qb, 2) + ' %'}</text><text x="24" y="${nar ? 120 : 70}" font-size="${17 * fz}" font-weight="600">${wname}</text></g>
  ${hit('alice', 86, 80, 80, 180, 'Trạm phát: tìm hiểu thêm')}${hit('channel', 180, 84, 330, 30, 'Kênh lượng tử và QBER: tìm hiểu thêm')}${hit('bob', 520, 92, 74, 170, 'Trạm thu: tìm hiểu thêm')}${hit('kit', 604, 200, 116, 84, 'Kit STM32: tìm hiểu thêm')}${hit('led', nar ? 730 : 760, 50, nar ? 230 : 200, 200, 'Cột đèn: tìm hiểu thêm')}`;
  Q.bindInfo(sv);
}
function photons(t) {
  const g = $('ph'); if (!g || Q.lv !== 1) return;
  const qb = Q.S.last ? Q.S.last.qb : null; if (qb === null) { g.innerHTML = ''; return; }
  const n = 18, html = [];
  for (let k = 0; k < n; k++) { const u = ((t / 2600) + k / n) % 1, x = 150 + u * 392, y = 97 + u * 3, bad = ((k * 7919 + Math.floor(t / 2600 + k / n) * 104729) % 1000) < qb * 10; html.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="${bad ? '#ff3b3b' : '#fff'}" stroke="${bad ? '#fff' : '#ff3b3b'}" stroke-width="1.5"/>`); }
  g.innerHTML = html.join('');
}
function gauge() {
  const S = Q.S, qb = S.last ? S.last.qb : null, cx = 130, cy = 132, R = 104, ang = v => Math.PI * (1 - Math.min(15, v) / 15);
  const pt = (v, r) => [cx + r * Math.cos(ang(v)), cy - r * Math.sin(ang(v))];
  const arc = (a, b, c) => { const [x1, y1] = pt(a, R), [x2, y2] = pt(b, R); return `<path d="M${x1} ${y1}A${R} ${R} 0 0 1 ${x2} ${y2}" stroke="${c}" stroke-width="22" fill="none"/>`; };
  const tick = (v, l, d) => { const [x1, y1] = pt(v, R - 14), [x2, y2] = pt(v, R + 16), [tx, ty] = pt(v, R + 26); return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--ink)" stroke-width="2"${d ? ' stroke-dasharray="3 3"' : ''}/><text x="${tx}" y="${ty}" font-size="11.5" text-anchor="middle" fill="var(--mut)">${l}</text>`; };
  const v = qb ?? 0, [nx, ny] = pt(v, R - 20);
  $('gauge').innerHTML = arc(0, 5, 'var(--G)') + arc(5, 11, 'var(--Y)') + arc(11, 15, 'var(--R)') + tick(5, '5', 0) + tick(11, '11', 0) + tick(4, '4', 1) + tick(9.82, '9,8', 1) +
    (qb === null ? '' : `<line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="var(--ink)" stroke-width="5" stroke-linecap="round"/>`) + `<circle cx="${cx}" cy="${cy}" r="9" fill="var(--ink)"/>` +
    `<text x="${cx}" y="${cy + 34}" text-anchor="middle" font-size="24" font-weight="800" fill="var(--ink)">${qb === null ? 'không có mẫu' : fmt(qb, 2) + ' %'}</text><text x="${cx}" y="${cy + 52}" text-anchor="middle" font-size="12.5" fill="var(--mut)">${S.last && S.last.q !== null ? 'q_idx ' + S.last.q + '/255' : ''}</text>`;
}
function counters() {
  const S = Q.S, a = S.cS.n, b = S.cH.n, mx = Math.max(1, a, b);
  $('nS').textContent = a; $('nH').textContent = b; $('bS').style.width = 100 * a / mx + '%'; $('bH').style.width = 100 * b / mx + '%';
  [['mS', S.cS.mode], ['mH', S.cH.mode]].forEach(([id, m]) => [...$(id).children].forEach((e, j) => e.classList.toggle('on', j === m)));
  $('red').innerHTML = a > 1 && b < a ? `Hysteresis đổi đèn ít hơn <b>${fmt(100 * (1 - b / a), 1)} %</b>` : 'Chạy thêm vài giây để so sánh.';
}
Q.hist = function () {
  const H = Q.H, sv = $('hist'), w = sv.clientWidth || 400, n = H.qb.length, L = 96, pw = w - L - 4, px = k => L + (k + (600 - n)) / 600 * pw;
  let d = '', on = false;
  H.qb.forEach((v, k) => { if (v === null) { on = false; return; } const y = 62 - Math.min(15, v) / 15 * 58; d += (on ? 'L' : 'M') + px(k).toFixed(1) + ' ' + y.toFixed(1); on = true; });
  const band = (a, y) => { let s = '', k = 0; while (k < n) { const m = a[k]; let e = k; while (e < n && a[e] === m) e++; s += `<rect x="${px(k)}" y="${y}" width="${(px(e) - px(k) + .5).toFixed(1)}" height="16" fill="${Q.MC[m]}"/>`; k = e; } return s; };
  const yv = v => 62 - v / 15 * 58;
  sv.innerHTML = `<text x="0" y="34" font-size="12.5" fill="var(--mut)">QBER</text><text x="0" y="88" font-size="12.5" fill="var(--mut)">Ngưỡng đơn</text><text x="0" y="114" font-size="12.5" fill="var(--mut)">Hysteresis</text>
   <line x1="${L}" x2="${w}" y1="${yv(5)}" y2="${yv(5)}" stroke="var(--G)" stroke-dasharray="4 3"/><line x1="${L}" x2="${w}" y1="${yv(11)}" y2="${yv(11)}" stroke="var(--R)" stroke-dasharray="4 3"/>
   <path d="${d}" fill="none" stroke="var(--ink)" stroke-width="1.6"/>${band(H.s, 76)}${band(H.h, 102)}`;
};
Q.whyH = function (r) {
  const h = r.rH, c = r.cH;
  switch (h.k) {
    case 'red': return 'QBER từ 11 % trở lên nên hysteresis chuyển sang ĐỎ ngay, vì để kênh chạy khi không an toàn là nguy hiểm.';
    case 'worse': return `Kênh xấu đi 2 lần liên tiếp nên hysteresis chuyển ${NM[h.from]} → ${NM[c.mode]}.`;
    case 'waitw': return `Hysteresis thấy kênh xấu đi nhưng mới ${c.cw}/2 lần, chờ thêm cho chắc đây không phải gai nhiễu.`;
    case 'better': return `Kênh tốt lên 5 lần liên tiếp nên hysteresis mới lên một bậc ${NM[h.from]} → ${NM[c.mode]}.`;
    case 'waitb': return `Kênh có vẻ tốt lên (${c.cb}/5 lần). Hysteresis chờ đủ 5 lần mới đổi, vì hồi phục phải thật chắc.`;
    case 'lost': return 'Không có mẫu hợp lệ suốt 100 ms nên cả hai bộ về ĐỎ để an toàn.';
    case 'hold': return `${r.bad ? 'Gói tin bị hỏng nên bị bỏ' : 'Không nhận được mẫu'} (${c.miss * 10} ms liên tiếp). Hysteresis giữ màu cũ và xóa bộ đếm.`;
    default: return 'QBER vẫn nằm trong vùng của màu hiện tại (hoặc vùng đệm giữa hai ngưỡng), nên hysteresis giữ nguyên.';
  }
};
Q.L1 = {
  render() { scene(); gauge(); counters(); Q.hist(); },
  photons,
  say() {
    const r = Q.S.last;
    if (!r) return ['Sẵn sàng', 'Hai bộ điều khiển khởi động ở ĐỎ cho an toàn. Nhấn ⏭ Tới để nhận mẫu QBER đầu tiên.', ''];
    const single = r.rS.sw ? `Ngưỡng đơn đổi ngay sang ${NM[r.cS.mode]}.` : `Ngưỡng đơn giữ ${NM[r.cS.mode]}.`;
    return [r.qb === null ? `Chu kỳ ${r.i}: ${r.bad ? 'gói tin hỏng' : 'không có mẫu'}` : `Chu kỳ ${r.i}: QBER ${fmt(r.qb, 2)} %`, single + ' ' + Q.whyH(r),
      r.q === null ? `miss_run = ${r.cH.miss}. Sau 10 chu kỳ (100 ms) không có mẫu hợp lệ thì về ĐỎ.` :
        `q_idx = min(255, (${r.x}·255 + 750) / 1500) = ${r.q}. Hysteresis tra Hysteresis_LUT[${r.rH.from}][${r.q}] = ${r.rH.cand} (${NM[r.rH.cand]}); bộ đếm xấu đi ${r.cH.cw}/2, tốt lên ${r.cH.cb}/5. Ngưỡng đơn tra Single_LUT[${r.q}] = ${r.rS.cand}. Xem tầng 2 để thấy từng bước.`];
  }
};
})();
