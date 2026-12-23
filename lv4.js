/* lv4.js - Tầng 4: Gói tin UART và bộ đệm vòng. Theo từng byte: DMA → rx_dma → bộ tách khung → FIFO → LOG → tx_buf → DMA → máy tính. */
(function () {
'use strict';
const Q = window.Q, $ = Q.$, fmt = Q.fmt, h2 = Q.h2, NM = Q.NM;
const TN = { 1: 'SAMPLE', 2: 'CONFIG', 3: 'RESET', 4: 'STATS', 5: 'STOP', 0x81: 'ACK', 0x82: 'LOG', 0x83: 'STATS' };
const FC = { sof: '#7c8a99', type: '#0e9f9a', seq: '#3b82f6', data: '#ff7a1a', crc: '#16a34a', q: '#d9a400', fl: '#db2777', cnt: '#0e9f9a', err: '#a16207', cyc: '#64748b', ack: '#ff7a1a' };
const u16 = (b, i) => b[i] | b[i + 1] << 8;
const FD = {
  sof: ['Đầu khung', 'Byte 0xA5 (1010 0101) báo “một khung bắt đầu từ đây”. Bộ tách khung bỏ qua mọi byte cho tới khi gặp A5, nên nếu lỡ mất vài byte nó vẫn bắt lại được ở khung sau.'],
  type: ['Loại khung', 'Cho biết khung chở gì và dài bao nhiêu: 01 SAMPLE (2 byte dữ liệu), 03 RESET (0), 81 ACK (2), 82 LOG (8). Vì độ dài cố định theo loại nên khung không cần trường “độ dài”.'],
  seq: ['Số thứ tự', 'Số 16 bit, byte thấp đi trước (little-endian). Bên nhận dùng nó để phát hiện mẫu bị mất hoặc bị lặp. Trong khung LOG, đây là số tick của kit.'],
  data: ['QBER × 100', 'Giá trị QBER nhân 100 để khỏi phải gửi số thực: 482 nghĩa là 4,82 %. Hai byte, byte thấp đi trước.'],
  crc: ['Mã CRC8', 'Mã kiểm tra (đa thức 0x07, giá trị đầu 0) tính trên mọi byte từ “loại” tới hết dữ liệu. Bên nhận tự tính lại; nếu khác byte này thì khung bị hỏng và bị bỏ.'],
  sseq: ['Mẫu đã xử lý', 'Số thứ tự của mẫu SAMPLE vừa được xử lý ở tick này. FFFF nghĩa là tick này không có mẫu (FIFO rỗng).'],
  q: ['q_idx', 'Chỉ số lượng tử 0–255 đã tính từ QBER, dùng làm cột tra bảng LUT.'],
  fl: ['Cờ trạng thái', 'Bit 0–2: màu đèn (0 Xanh, 1 Vàng, 2 Đỏ). Bit 3: vừa đổi màu. Bit 4: tick không có mẫu (HOLD). Bit 5: đang chạy hysteresis. Bit 6: Đỏ vì mất dữ liệu.'],
  cnt: ['Bộ đếm', '4 bit cao: bộ đếm xấu đi; 4 bit thấp: bộ đếm tốt lên.'],
  err: ['Lỗi và mức FIFO', 'Bit 0: có khung sai CRC; bit 1: hụt số thứ tự; bit 2: FIFO tràn; bit 3: loại khung lạ (tính từ LOG trước). 4 bit cao: số mẫu còn trong FIFO.'],
  cyc: ['Số chu kỳ CPU', 'Thời gian chạy phần quyết định (lượng tử hóa + LUT + đếm), đo bằng bộ đếm DWT_CYCCNT, đơn vị chu kỳ 10 ns.'],
  ack: ['Trả lời', 'Byte 1: loại lệnh được trả lời. Byte 2: trạng thái (0 = OK).']
};
/* chia khung thành các trường */
function fields(b) {
  const t = b[1], n = b.length, F = [['sof', 0, 1], ['type', 1, 1], ['seq', 2, 2]];
  if (t === 1) F.push(['data', 4, 2]);
  else if (t === 0x82) F.push(['sseq', 4, 2], ['q', 6, 1], ['fl', 7, 1], ['cnt', 8, 1], ['err', 9, 1], ['cyc', 10, 2]);
  else if (t === 0x81) F.push(['ack', 4, 2]);
  F.push(['crc', n - 1, 1]);
  return F.filter(f => f[1] + f[2] <= n);
}
function fieldVal(k, b, i) {
  switch (k) {
    case 'sof': return 'A5';
    case 'type': return TN[b[1]] || 'lạ';
    case 'seq': return String(u16(b, 2));
    case 'data': return fmt(u16(b, 4) / 100, 2) + ' %';
    case 'crc': return qkdCrc8(b.slice(1, b.length - 1)) === b[b.length - 1] ? 'đúng' : 'SAI';
    case 'sseq': return u16(b, 4) === 0xFFFF ? 'không có' : String(u16(b, 4));
    case 'q': return String(b[6]);
    case 'fl': { const f = b[7]; return NM[f & 7] + (f & 8 ? ', đổi' : '') + (f & 16 ? ', HOLD' : ''); }
    case 'cnt': return `xấu ${b[8] >> 4} · tốt ${b[8] & 15}`;
    case 'err': return `lỗi ${b[9] & 15} · FIFO ${b[9] >> 4}`;
    case 'cyc': return u16(b, 10) + ' ck';
    case 'ack': return (TN[b[4]] || b[4]) + (b[5] ? ' lỗi' : ' OK');
  }
  return '';
}
const KC = { sseq: 'seq', q: 'q', fl: 'fl', cnt: 'cnt', err: 'err', cyc: 'cyc' };

/* ---- dựng trạng thái tại sự kiện m ---- */
function state(m) {
  const c = Q.cyc, m0 = c.m0, ev = c.events;
  const st = { rx: m0.rx.slice(), blank: new Set(), wr: m0.rrd, rrd: m0.rrd, read: new Set(), ps: m0.ps, fifo: m0.fifo.map(f => ({ ...f })), head: m0.head, tail: m0.tail, tx: m0.tx.slice(), th: m0.th, tt: m0.tt, dma: null, sent: 0, newSlot: -1, popSlot: -1, txNew: new Set() };
  /* ô mà khung “sẽ tới” chiếm: để trống cho tới sự kiện arrive */
  ev.forEach(e => { if (e.k === 'arrive') e.pos.forEach(p => st.blank.add(p)); });
  let wr = m0.rrd; ev.forEach(e => { if (e.k === 'arrive' && e.pos.length) wr = (e.pos[e.pos.length - 1] + 1) & 255; });
  const wrEnd = wr; st.wr = m0.rrd;
  for (let i = 0; i <= m && i < ev.length; i++) {
    const e = ev[i];
    if (e.k === 'arrive') { e.pos.forEach(p => st.blank.delete(p)); st.wr = (e.pos[e.pos.length - 1] + 1) & 255; }
    else if (e.k === 'feed') { st.read.add(e.pos); st.ps = e.ps; }
    else if (e.k === 'rd') st.rrd = e.v;
    else if (e.k === 'push') { st.fifo[e.slot] = { seq: e.seq, qx: e.qx }; st.head = e.head; st.newSlot = e.slot; }
    else if (e.k === 'reset') { st.head = 0; st.tail = 0; }
    else if (e.k === 'pop') { st.tail = e.tail; st.popSlot = e.slot; }
    else if (e.k === 'txcopy') { e.bytes.forEach((b, k) => { st.tx[e.pos[k]] = b; st.txNew.add(e.pos[k]); }); st.th = e.head; }
    else if (e.k === 'kick') st.dma = { from: (e.addr - Q.story.A.txb) & 255, n: e.ndtr };
    else if (e.k === 'dmaout') st.sent = e.bytes.length;
    else if (e.k === 'tc') { st.tt = e.tail; st.dma = null; }
  }
  void wrEnd;
  return st;
}
/* khung đang được nói tới ở sự kiện m */
function focus(m) {
  const ev = Q.cyc.events, e = ev[m];
  const arr = ev.filter(x => x.k === 'arrive');
  const txIdx = ev.findIndex(x => x.k === 'build' || x.k === 'txcopy');
  if (e && ['build', 'txcopy', 'kick', 'dmaout', 'tc'].includes(e.k) || (txIdx >= 0 && m >= txIdx && e && e.k !== 'feed' && e.k !== 'push' && e.k !== 'rd' && e.k !== 'poll')) {
    let b = null; for (let i = Math.min(m, ev.length - 1); i >= 0; i--) if (ev[i].k === 'build' || ev[i].k === 'txcopy') { b = ev[i].bytes; break; }
    if (!b) for (const x of ev) if (x.k === 'build') { b = x.bytes; break; }
    return b ? { bytes: b, dir: 'tx', done: e && e.k === 'dmaout' ? b.length : 0 } : null;
  }
  if (!arr.length) return null;
  let fi = 0, nread = 0;
  for (let i = 0; i <= m; i++) { const x = ev[i]; if (x.k === 'feed') { if (x.role === 'sof' && nread) { fi++; nread = 0; } nread++; } }
  fi = Math.min(fi, arr.length - 1);
  const f = arr[fi]; const cur = e && e.k === 'feed' ? nread - 1 : -1;
  return { bytes: f.bytes, dir: 'rx', read: e && e.k === 'arrive' || e && e.k === 'wake' || e && e.k === 'poll' ? 0 : nread, cur, info: f.info, arrived: m >= ev.indexOf(f) };
}

let selF = null;
function strip(m) {
  const f = focus(m), box = $('pkt');
  if (!f) { box.innerHTML = '<div class="pkh"><b>Không có khung nào trong chu kỳ này</b><span>Máy tính không gửi gì (cáp đang rút). Thử bỏ chọn “Rút cáp” ở tầng 1.</span></div>'; $('pktx').innerHTML = ''; return; }
  const b = f.bytes, F = fields(b), t = TN[b[1]] || '?';
  const title = f.dir === 'rx' ? `Khung ${t}${b[1] === 1 ? ' số ' + u16(b, 2) : ''} · máy tính → kit · ${b.length} byte` : `Khung ${t} · kit → máy tính · ${b.length} byte`;
  let auto = null;
  const cells = F.map(([k, i, n]) => {
    const col = FC[KC[k] || k] || FC.data;
    const bs = b.slice(i, i + n).map((v, j) => {
      const idx = i + j, cls = f.dir === 'rx' ? (idx === f.cur ? 'cur' : idx < f.read ? 'rd' : '') : (f.done ? 'rd' : '');
      if (idx === f.cur) auto = k;
      return `<span class="${cls}"><b>${h2(v)}</b><small>${v}</small></span>`;
    }).join('');
    return `<button class="fld${selF === k ? ' sel' : ''}" data-f="${k}" style="--c:${col}"><div class="bs">${bs}</div><em>${FD[k][0]}</em><i>${fieldVal(k, b, i)}</i></button>`;
  }).join('');
  box.innerHTML = `<div class="pkh"><b>${title}</b><span>Bấm vào từng trường để xem ý nghĩa</span></div><div class="pkb">${cells}</div>`;
  box.querySelectorAll('.fld').forEach(x => x.onclick = () => { selF = selF === x.dataset.f ? null : x.dataset.f; strip(Q.m); });
  const k = selF || auto;
  $('pktx').innerHTML = k ? `<b style="color:${FC[KC[k] || k]}">${FD[k][0]}:</b> ${FD[k][1]}` : 'Khung = đầu khung A5 · loại · số thứ tự · dữ liệu · CRC8. Byte nào đang được đọc sẽ có viền cam.';
}

/* ---- vẽ vòng ---- */
const P = (cx, cy, r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
function sector(cx, cy, R, r, a0, a1, fill, cls) {
  const [x1, y1] = P(cx, cy, R, a0), [x2, y2] = P(cx, cy, R, a1), [x3, y3] = P(cx, cy, r, a1), [x4, y4] = P(cx, cy, r, a0), lg = a1 - a0 > Math.PI ? 1 : 0;
  return `<path${cls ? ` class="${cls}"` : ''} d="M${x1.toFixed(1)} ${y1.toFixed(1)}A${R} ${R} 0 ${lg} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}L${x3.toFixed(1)} ${y3.toFixed(1)}A${r} ${r} 0 ${lg} 0 ${x4.toFixed(1)} ${y4.toFixed(1)}z" fill="${fill}"/>`;
}
const ang = (i, n) => -Math.PI / 2 + i / n * 2 * Math.PI;
function pointer(cx, cy, r, i, n, lab, out, col) {
  const a = ang(i + .5, n), [x1, y1] = P(cx, cy, r + (out ? 24 : -18), a), [x2, y2] = P(cx, cy, r + (out ? 4 : -3), a);
  return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${col}" stroke-width="3.5" marker-end="url(#pt${col === 'var(--acc)' ? 'o' : 'k'})"><title>${lab}</title></line>`;
}
const legend = (x, y, rows, anchor) => rows.map(([col, t], k) => `<text x="${x}" y="${y + k * 18}" class="ptl" fill="${col}"${anchor ? ` text-anchor="${anchor}"` : ''}>${t}</text>`).join('');
function cellStrip(x0, y, start, n, val, cls, idxLab) {
  let s = '';
  for (let k = 0; k < n; k++) { const i = (start + k) & 255, c = cls(i); s += `<rect x="${x0 + k * 30}" y="${y}" width="28" height="30" rx="4" class="sc ${c}"/><text x="${x0 + k * 30 + 14}" y="${y + 20}" text-anchor="middle" class="sv ${c}">${val(i)}</text>` + (idxLab ? `<text x="${x0 + k * 30 + 14}" y="${y + 44}" text-anchor="middle" class="si">${i}</text>` : ''); }
  return s;
}
function draw() {
  const c = Q.cyc; if (!c) return;
  const m = Q.m, e = c.events[m], st = state(m), sv = $('rings');
  const inRange = (i, a, b) => ((i - a) & 255) < ((b - a) & 255);
  let s = `<defs><marker id="ptk" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--ink)"/></marker><marker id="pto" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--acc)"/></marker><marker id="fa" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--mut)"/></marker></defs>`;
  const k = e ? e.k : '';
  const lit = (ks) => ks.includes(k) ? ' on' : '';
  const flow = (d, ks) => `<path d="${d}" class="fa${lit(ks)}" marker-end="url(#fa)"/>`;
  /* hàng nhận */
  s += `<g class="pcb${lit(['arrive'])}"><rect x="8" y="118" width="96" height="74" rx="10"/><text x="56" y="150" text-anchor="middle">Máy tính</text><text x="56" y="170" text-anchor="middle" class="sm">gửi SAMPLE</text></g>`;
  s += flow('M106 155H140', ['arrive']) + `<text x="122" y="140" text-anchor="middle" class="tiny">DMA S5</text>`;
  const RX = 250, RY = 160;
  s += `<text x="${RX}" y="28" text-anchor="middle" class="rt">rx_dma · vòng 256 ô</text>`;
  for (let i = 0; i < 256; i++) {
    const cl = st.blank.has(i) ? 'var(--card)' : st.read.has(i) ? 'var(--G)' : inRange(i, st.rrd, st.wr) ? 'var(--acc)' : 'var(--line)';
    s += sector(RX, RY, 100, 72, ang(i, 256) + .004, ang(i + 1, 256) - .004, cl);
  }
  s += pointer(RX, RY, 100, (st.wr - 1) & 255, 256, 'DMA ghi', true, 'var(--acc)') + pointer(RX, RY, 72, st.rrd, 256, 'rx_rd', false, 'var(--ink)');
  s += legend(8, 222, [['var(--acc)', `↗ DMA ghi tới ô ${(st.wr - 1) & 255}`], ['var(--ink)', `↗ rx_rd = ô ${st.rrd}`]]);
  const nNew = (st.wr - st.rrd) & 255;
  s += `<text x="${RX}" y="${RY - 4}" text-anchor="middle" class="big">${nNew}</text><text x="${RX}" y="${RY + 16}" text-anchor="middle" class="sm">byte chưa đọc</text>`;
  const fpos = (c.events.find(x => x.k === 'arrive') || { pos: [st.rrd] }).pos;
  const s0 = (fpos[0] - 1) & 255;
  s += cellStrip(RX - 135, 286, s0, 9, i => st.blank.has(i) ? '' : h2(st.rx[i]), i => st.blank.has(i) ? 'em' : st.read.has(i) ? 'rd' : inRange(i, st.rrd, st.wr) ? 'new' : '', true);
  /* bộ tách khung */
  s += flow('M354 160H402', ['feed']);
  s += `<text x="560" y="28" text-anchor="middle" class="rt">Bộ tách khung (qkd_parser_feed)</text>`;
  ['Chờ A5', 'Nhận thân', 'Kiểm CRC'].forEach((t, i) => { const on = st.ps.st === i, just = k === 'feed' && e.before === i; s += `<g class="pst${on ? ' on' : ''}${just ? ' was' : ''}"><rect x="${410 + i * 102}" y="46" width="92" height="40" rx="20"/><text x="${456 + i * 102}" y="71" text-anchor="middle">${t}</text></g>` + (i < 2 ? `<path d="M${502 + i * 102} 66h8" stroke="var(--mut)" stroke-width="2.5"/>` : ''); });
  const need = st.ps.need || 0, got = st.ps.st === 0 && k !== 'feed' ? 0 : (k === 'feed' && e.role === 'crc' ? need : st.ps.got);
  s += `<text x="410" y="118" class="sm">buf[] (đã nhận ${Math.min(got, need)}/${need || '?'} byte thân khung)</text>`;
  for (let i = 0; i < Math.max(need, 5); i++) { const has = i < got; s += `<rect x="${410 + i * 40}" y="128" width="34" height="34" rx="5" class="sc ${has ? 'rd' : 'em'}"/><text x="${427 + i * 40}" y="150" text-anchor="middle" class="sv">${has && st.ps.buf ? h2(st.ps.buf[i]) : ''}</text>`; }
  if (k === 'feed' && e.role === 'crc') s += `<text x="410" y="196" class="crcl ${e.res === 1 ? 'ok' : 'bad'}">CRC tính lại ${h2(e.calc)}, nhận ${h2(e.b)} → ${e.res === 1 ? 'khớp, hợp lệ' : 'KHÁC: bỏ khung'}</text>`;
  else if (k === 'feed') s += `<text x="410" y="196" class="sm">vừa đọc rx_dma[${e.pos}] = ${h2(e.b)}</text>`;
  /* FIFO */
  s += flow('M716 160H756', ['push', 'reset']);
  const FX = 868, FY = 160, cnt = (st.head - st.tail) & 15;
  s += `<text x="${FX}" y="28" text-anchor="middle" class="rt">FIFO mẫu · vòng 16 ô</text>`;
  for (let i = 0; i < 16; i++) {
    const full = ((i - st.tail) & 15) < cnt, isNew = i === st.newSlot && k === 'push', isPop = i === st.popSlot && k === 'pop';
    s += sector(FX, FY, 100, 54, ang(i, 16) + .02, ang(i + 1, 16) - .02, isPop ? 'var(--ink)' : full ? (isNew ? 'var(--acc)' : '#ffb27a') : 'var(--card)', 'fs');
    const [tx, ty] = P(FX, FY, 77, ang(i + .5, 16)), f = st.fifo[i];
    s += `<text x="${tx}" y="${ty + 4}" text-anchor="middle" class="fsl${full || isPop ? ' on' : ''}">${full || isPop ? f.seq % 1000 : i}</text>`;
  }
  s += pointer(FX, FY, 100, st.head, 16, 'head', true, 'var(--acc)') + pointer(FX, FY, 54, st.tail, 16, 'tail', false, 'var(--ink)');
  s += legend(FX + 14, 300, [['var(--acc)', `↗ head = ô ${st.head}`], ['var(--ink)', `↗ tail = ô ${st.tail}`]]);
  s += `<text x="${FX}" y="${FY + 6}" text-anchor="middle" class="big">${cnt}</text><text x="${FX}" y="${FY + 24}" text-anchor="middle" class="sm">mẫu</text>`;
  /* hàng gửi */
  s += flow(`M${FX} 268V368`, ['pop', 'proc']);
  const L = c.log;
  s += `<g class="pcb${lit(['proc', 'pop', 'build'])}"><rect x="770" y="372" width="214" height="118" rx="12"/><text x="877" y="400" text-anchor="middle">CPU tính toán</text><text x="877" y="426" text-anchor="middle" class="sm">${L ? (L.fl & 16 ? 'không có mẫu: hold' : `q = ${L.q} → tra LUT`) : ''}</text><text x="877" y="450" text-anchor="middle" class="sm">${L ? 'đèn ' + NM[L.fl & 3] : ''}</text><text x="877" y="474" text-anchor="middle" class="sm">→ khung LOG 13 byte</text></g>`;
  s += flow('M766 450H632', ['txcopy']);
  const TX = 520, TY = 450;
  s += `<text x="${TX}" y="336" text-anchor="middle" class="rt">tx_buf · vòng 256 ô</text>`;
  const dmaR = st.dma ? [st.dma.from, (st.dma.from + st.dma.n) & 255] : null;
  for (let i = 0; i < 256; i++) {
    const pend = inRange(i, st.tt, st.th), sending = dmaR && inRange(i, dmaR[0], dmaR[1]);
    const cl = sending ? (k === 'dmaout' ? 'var(--G)' : 'var(--acc)') : pend ? 'var(--acc)' : st.txNew.has(i) ? '#ffb27a' : 'var(--line)';
    s += sector(TX, TY, 95, 68, ang(i, 256) + .004, ang(i + 1, 256) - .004, cl);
  }
  s += pointer(TX, TY, 95, (st.th - 1) & 255, 256, 'tx_head', true, 'var(--acc)') + pointer(TX, TY, 68, st.tt, 256, 'tx_tail', false, 'var(--ink)');
  s += legend(TX + 112, 520, [['var(--acc)', `↗ tx_head = ô ${st.th}`], ['var(--ink)', `↗ tx_tail = ô ${st.tt}`]]);
  s += `<text x="${TX}" y="${TY - 2}" text-anchor="middle" class="big">${(st.th - st.tt) & 255}</text><text x="${TX}" y="${TY + 18}" text-anchor="middle" class="sm">byte chờ gửi</text>`;
  const txe = c.events.find(x => x.k === 'txcopy' && x.bytes.length === 13) || c.events.find(x => x.k === 'txcopy');
  if (txe) s += cellStrip(TX - 225, 566, (txe.from - 1) & 255, 15, i => h2(st.tx[i]), i => (dmaR && inRange(i, dmaR[0], dmaR[1])) || inRange(i, st.tt, st.th) ? 'new' : st.txNew.has(i) ? 'rd' : '', false);
  s += flow('M412 450H236', ['dmaout', 'kick']) + `<text x="324" y="436" text-anchor="middle" class="tiny">DMA S6 → USART2</text>`;
  s += `<g class="pcb${lit(['dmaout'])}"><rect x="8" y="412" width="226" height="76" rx="10"/><text x="121" y="444" text-anchor="middle">Máy tính nhận LOG</text><text x="121" y="466" text-anchor="middle" class="sm">${k === 'dmaout' || k === 'tc' ? `${e.bytes ? e.bytes.length : 13} byte qua PA2` : 'chân PA2, 115 200 bit/s'}</text></g>`;
  sv.innerHTML = s;
}

function evLabel(e) {
  switch (e.k) {
    case 'arrive': return 'Khung tới'; case 'nothing': return 'Không có khung'; case 'wake': return 'TIM2 đánh thức'; case 'poll': return 'Đọc NDTR';
    case 'feed': return h2(e.b); case 'push': return 'Vào FIFO'; case 'reset': return 'RESET'; case 'rd': return 'rx_rd'; case 'pop': return 'Ra FIFO';
    case 'proc': return e.empty ? 'FIFO rỗng' : 'Tính toán'; case 'build': return 'Đóng khung'; case 'txcopy': return 'Vào tx_buf'; case 'kick': return 'Giao DMA'; case 'dmaout': return 'DMA gửi'; case 'tc': return 'Gửi xong';
  }
  return e.k;
}
const GRP = { arrive: 'Nhận', nothing: 'Nhận', wake: 'Tách khung', poll: 'Tách khung', feed: 'Tách khung', push: 'FIFO', reset: 'FIFO', rd: 'FIFO', pop: 'FIFO', proc: 'Xử lý', build: 'Gửi', txcopy: 'Gửi', kick: 'Gửi', dmaout: 'Gửi', tc: 'Gửi' };
function evList() {
  const c = Q.cyc, m = Q.m;
  let h = '', g = '';
  c.events.forEach((e, i) => {
    const gg = GRP[e.k] || '';
    if (gg !== g) { h += `${g ? '</div>' : ''}<div class="eg"><span>${gg}</span>`; g = gg; }
    h += `<button data-i="${i}" class="${i === m ? 'on' : i < m ? 'done' : ''}${e.k === 'feed' ? ' byte' : ''}${e.k === 'feed' && e.res === 2 ? ' bad' : ''}" aria-label="${evLabel(e)}">${evLabel(e)}</button>`;
  });
  $('evl').innerHTML = h + '</div>';
  $('evl').querySelectorAll('button').forEach(b => b.onclick = () => { Q.run = false; Q.m = +b.dataset.i; Q.T = Math.max(c.t0, c.events[Q.m].t); Q.quizRes = null; Q.render(); });
  /* không cuộn trang khi đang chạy */
}

const ROLE = { sof: 'đầu khung', type: 'loại khung', seqlo: 'số thứ tự (byte thấp)', seqhi: 'số thứ tự (byte cao)', pl0: 'dữ liệu (byte thấp)', pl1: 'dữ liệu (byte cao)', crc: 'mã CRC8', junk: 'byte rác' };
function sayTxt() {
  const c = Q.cyc; if (!c) return ['Đang chuẩn bị', 'Bộ giả lập đang chạy firmware tới đúng chu kỳ bạn đang xem.', ''];
  const e = c.events[Q.m], st = state(Q.m);
  switch (e.k) {
    case 'arrive': { const p0 = e.pos[0], p1 = e.pos[e.pos.length - 1], ago = (c.t0 - e.times[0]) / 1e5; return [`Khung ${e.info && e.info.k === 'SAMPLE' ? 'SAMPLE số ' + e.info.i : (e.info ? e.info.k : '')} đã tới`, `Lúc CPU còn ngủ (khoảng ${fmt(ago, 1)} ms trước tick này), máy tính gửi ${e.bytes.length} byte vào chân PA3. Mỗi byte tới, USART2 gọi DMA1 Stream5 chép nó vào ô kế tiếp của bộ đệm vòng rx_dma (ô ${p0}–${p1}). CPU không hề bị đánh thức.`, 'Bộ đệm vòng: tới ô 255, DMA tự quay về ô 0 (chế độ CIRC), nên 256 byte dùng mãi không hết. Ô cam là byte mới chưa ai đọc.'];
    }
    case 'nothing': return ['Không có khung nào tới', 'Máy tính không gửi mẫu cho chu kỳ này (cáp đang rút), nên rx_dma không có byte mới.', 'Firmware sẽ thấy FIFO rỗng và gọi qkd_core_hold().'];
    case 'wake': return ['TIM2 đánh thức CPU', 'Đủ 10 ms, ngắt TIM2 đánh thức CPU. Vòng lặp chính gọi poll_rx() để xem DMA đã ghi thêm byte nào vào rx_dma.', 'DMA không báo ngắt khi nhận byte: CPU chủ động hỏi mỗi lần thức dậy. Cách này gọi là “thăm dò” (polling).'];
    case 'poll': { const wr = (256 - e.ndtr) & 255, n = (wr - e.rrd) & 255; return ['CPU hỏi DMA: đã ghi tới đâu?', `CPU đọc thanh ghi NDTR = ${e.ndtr} (số ô DMA còn phải ghi trước khi quay vòng), suy ra con trỏ ghi wr = 256 − ${e.ndtr} = ${wr}. Con trỏ đọc rx_rd = ${e.rrd}. ` + (n ? `Có ${n} byte mới, từ ô ${e.rrd} tới ô ${(wr - 1) & 255}.` : 'Hai con trỏ trùng nhau: không có byte mới.'), 'Nếu wr nhỏ hơn rx_rd thì dữ liệu đã quay vòng qua ô 255: CPU đọc 2 đoạn, từ rx_rd tới 255 rồi từ 0 tới wr.'];
    }
    case 'feed': {
      const r = ROLE[e.role] || e.role;
      if (e.role === 'crc') return [`Byte ${h2(e.b)}: ${r}`, e.res === 1 ? `CPU tính lại CRC8 trên ${e.got} byte trong buf[] được ${h2(e.calc)}, trùng với byte vừa nhận. Khung hợp lệ: số thứ tự ${e.seq}${e.type === 1 ? `, QBER×100 = ${e.pl[0] | e.pl[1] << 8}` : ''}.` : `CPU tính lại được ${h2(e.calc)} nhưng byte nhận là ${h2(e.b)}: khung đã bị hỏng trên đường truyền. Khung bị bỏ đi và bộ đếm crc_err tăng 1.`, 'Bộ tách khung quay về trạng thái “Chờ A5” để đón khung sau.'];
      if (e.role === 'sof') return ['Byte A5: đầu khung', 'Bộ tách khung đang ở trạng thái “Chờ A5”. Gặp A5 nên chuyển sang “Nhận thân khung” và đặt got = 0.', 'Mỗi byte đi qua hàm qkd_parser_feed(); hàm này là một máy trạng thái 3 trạng thái, viết bằng câu lệnh switch.'];
      if (e.role === 'type') return [`Byte ${h2(e.b)}: loại khung ${TN[e.b] || 'lạ'}`, e.res === 3 ? 'Loại khung lạ: bộ tách khung bỏ khung này và quay lại tìm A5.' : `Loại ${TN[e.b]} có ${e.need - 3} byte dữ liệu, nên bộ tách khung biết thân khung dài need = ${e.need} byte (loại + 2 byte số thứ tự + dữ liệu), sau đó là CRC.`, 'Các byte thân khung được chép vào buf[] để lát nữa tính CRC.'];
      return [`Byte ${h2(e.b)}: ${r}`, `Bộ tách khung chép byte vào buf[${e.got}] (đã có ${e.got + 1}/${e.need} byte).${e.after === 2 ? ' Đủ thân khung, byte sau sẽ là CRC.' : ''}`, e.role.startsWith('seq') ? 'Số 16 bit gửi byte thấp trước: muốn ghép lại thì lấy byte thấp + byte cao × 256.' : 'QBER×100 cũng là số 16 bit, byte thấp trước.'];
    }
    case 'push': return ['Đẩy mẫu vào FIFO', `Khung SAMPLE hợp lệ: cặp {số ${e.seq}, QBER×100 = ${e.qx}} được ghi vào ô head = ${e.slot} của hàng đợi FIFO, rồi head tăng thành ${e.head}.`, 'FIFO là bộ đệm vòng 16 ô: head chỉ chỗ ghi tiếp theo, tail chỉ mẫu cũ nhất. Đầy khi head + 1 = tail (khi đó mẫu mới bị bỏ và overflow tăng). Chỉ số quay vòng bằng phép AND với 15.'];
    case 'reset': return ['Lệnh RESET', 'Khung RESET làm firmware xóa FIFO (head = tail = 0), xóa thống kê, về Đỏ và trả lời máy tính bằng khung ACK.', ''];
    case 'rd': return [`Cập nhật rx_rd = ${e.v}`, 'Đã đọc hết các byte mới, nên con trỏ đọc nhảy tới chỗ con trỏ ghi. Lần sau CPU chỉ đọc từ đây.', 'Chỉ CPU ghi rx_rd, chỉ DMA ghi vào rx_dma: mỗi con trỏ có đúng một người sửa nên không cần khóa.'];
    case 'pop': return ['Lấy mẫu ra khỏi FIFO', `qkd_app_tick() lấy mẫu ở ô tail = ${e.slot} (số ${e.seq}, QBER ${fmt(e.qx / 100, 2)} %) rồi tail tăng thành ${e.tail}. FIFO còn ${(st.head - st.tail) & 15} mẫu.`, 'Mẫu vào trước ra trước (First In First Out), nên dù có vài mẫu tới dồn, chúng vẫn được xử lý đúng thứ tự.'];
    case 'proc': return e.empty ? ['FIFO rỗng', 'tail = head: không có mẫu nào. Firmware gọi qkd_core_hold() để giữ màu và đếm số chu kỳ mất mẫu, rồi bật cờ HOLD trong khung LOG.', ''] : ['Lượng tử hóa và tra LUT', `CPU đổi QBER thành q_idx = ${c.log ? c.log.q : '?'}, tra Hysteresis_LUT và cập nhật bộ đếm. Kết quả: đèn ${c.log ? NM[c.log.fl & 3] : ''}.`, 'Tầng 2 cho xem từng bước của phần này.'];
    case 'build': return [`Đóng gói khung ${TN[e.bytes[1]] || ''}`, `${e.bytes.length - 5} byte kết quả được ghép thành khung ${e.bytes.length} byte trong một mảng trên ngăn xếp: A5, ${h2(e.bytes[1])}, số tick, dữ liệu, rồi CRC8 tính trên ${e.bytes.length - 2} byte giữa. Bấm từng trường ở trên để xem ý nghĩa.`, 'CRC8 được tính từng bit (8 vòng mỗi byte) nên đây là phần tốn lệnh nhất của cả chu kỳ.'];
    case 'txcopy': return ['Chép vào bộ đệm vòng tx_buf', `port_send() chép từng byte vào tx_buf, từ ô tx_head = ${e.from} tới ô ${e.pos[e.pos.length - 1]}, rồi tx_head = ${e.head}. Phần màu cam là dữ liệu đang chờ gửi (từ tx_tail tới tx_head).`, 'Nếu DMA còn đang gửi khung trước, khung mới cứ nằm chờ trong vòng; hàm không phải đứng đợi.'];
    case 'kick': return ['Giao việc cho DMA', `tx_kick(): DMA1 Stream6 được cài địa chỉ &tx_buf[${(e.addr - Q.story.A.txb) & 255}] và NDTR = ${e.ndtr} byte, rồi bật EN. CPU đi ngủ ngay sau đó.`, 'Đoạn gửi luôn liền một khúc; nếu dữ liệu vắt qua ô 255, phần còn lại được gửi ở lần tx_kick() sau.'];
    case 'dmaout': return [`DMA gửi ${e.bytes.length} byte về máy tính`, `Mỗi khi USART2 sẵn sàng, DMA lấy 1 byte từ tx_buf đưa vào USART2_DR. ${e.bytes.length} byte × 86,8 µs ≈ ${fmt((e.t1 - e.t) / 1e5, 2)} ms, trong lúc đó CPU vẫn ngủ.`, `Các byte: ${e.bytes.map(h2).join(' ')}.`];
    case 'tc': return [`Gửi xong: tx_tail = ${e.tail}`, `Ngắt DMA1_Stream6 báo đã gửi hết đoạn. Hàm phục vụ ngắt đẩy tx_tail lên ${e.tail}. Khi tx_tail = tx_head, bộ đệm vòng rỗng.`, 'Nếu trong lúc đó có khung mới vào tx_buf, hàm gọi tx_kick() để gửi tiếp.'];
  }
  return [e.k, '', ''];
}
function quiz() {
  const c = Q.cyc, res = Q.quizRes ? `<div class="res ${Q.quizRes.ok ? 'ok' : 'no'}"><b>${Q.quizRes.ok ? 'Đúng!' : 'Chưa đúng.'}</b> ${Q.quizRes.t}</div>` : '';
  const ff = Q.firstFree();
  const bad = `<div class="try2"><p><b>Thử làm hỏng gói tin.</b> Lật vài bit trong khung SAMPLE số ${ff} (chưa gửi) để xem CRC bắt lỗi thế nào.</p><button class="btn2" id="bBad">${Q.INP[ff] && Q.INP[ff].bad ? 'Đã đặt lỗi cho khung ' + ff : 'Làm hỏng khung ' + ff}</button></div>`;
  let q = '';
  if (c) {
    const e = c.events[Q.m], nx = c.events[Q.m + 1];
    if (e && nx && nx.k === 'feed' && nx.role !== 'junk') {
      const opts = [['sof', 'Đầu khung'], ['type', 'Loại khung'], ['seq', 'Số thứ tự'], ['pl', 'Dữ liệu'], ['crc', 'Mã CRC']];
      q = `<h3>Thử đoán <span class="score">đúng ${Q.score[0]}/${Q.score[1]}</span></h3><p>Byte kế tiếp là <b>${h2(nx.b)}</b>. Bộ tách khung sẽ hiểu nó là gì?</p><div class="opt opt2">${opts.map(([k, t]) => `<button data-v="${k}">${t}</button>`).join('')}</div>`;
    } else q = '<h3>Thử đoán</h3><p>Câu hỏi hiện ra mỗi khi sắp có byte mới vào bộ tách khung.</p>';
  }
  return q + res + bad;
}
function quizClick(b) {
  const nx = Q.cyc.events[Q.m + 1], v = b.dataset.v, role = nx.role.replace(/lo|hi|\d/g, '');
  const ok = v === role || (v === 'seq' && role === 'seq'); Q.score[1]++; if (ok) Q.score[0]++;
  Q.quizRes = { ok, t: `Byte ${h2(nx.b)} là ${ROLE[nx.role]}.` };
  Q.m++; Q.T = Math.max(Q.cyc.t0, nx.t); Q.render();
}
Q.L4 = {
  render() { if (!Q.cyc) return; strip(Q.m); draw(); evList(); },
  say: sayTxt, quiz, quizClick,
  bindQuiz(root) { const bb = root.querySelector('#bBad'); if (bb) bb.onclick = () => { const n = Q.invalidateInputs(); Q.F.bad = true; Q.gen(n); Q.toast(`Khung SAMPLE số ${n} sẽ bị lật bit khi gửi. Nó được xử lý ở chu kỳ ${n}: nhấn ⏭ để đi tới đó.`); Q.render(); }; },
  fwd() { const c = Q.cyc; if (Q.m < c.events.length - 1) { Q.m++; Q.T = Math.max(c.t0, c.events[Q.m].t); return true; } return false; },
  back() { if (Q.m > 0) { Q.m--; Q.T = Math.max(Q.cyc.t0, Q.cyc.events[Q.m].t); return true; } return false; },
  enter() { const c = Q.cyc; Q.m = Q.T <= c.t0 ? 0 : Q.evAt(Q.T); }
};
})();
