/* lv3.js - Tầng 3: Vi điều khiển. Sơ đồ khối chip, các chặng của một chu kỳ 10 ms chạy firmware thật. */
(function () {
'use strict';
const Q = window.Q, $ = Q.$, fmt = Q.fmt, NM = Q.NM;
const ST = Q.ST = {
  irq: { t: 'TIM2 báo thức', b: ['tim', 'nvic', 'cpu', 'flash'], f: ['f-tim', 'f-nvic', 'f-cb', 'f-bf'], s: ['code'] },
  rx: { t: 'Đọc khung UART trong SRAM', b: ['cpu', 'sram', 'flash', 'dma'], f: ['f-cb', 'f-bs', 'f-bf', 'f-bd'], s: ['code', 'rx', 'app'] },
  fifo: { t: 'Lấy mẫu khỏi hàng đợi', b: ['cpu', 'sram'], f: ['f-cb', 'f-bs'], s: ['app'] },
  quant: { t: 'Lượng tử hóa QBER', b: ['cpu', 'flash'], f: ['f-cb', 'f-bf'], s: ['code'], mac: 1 },
  lut: { t: 'Tra bảng LUT trong Flash', b: ['cpu', 'flash', 'sram'], f: ['f-cb', 'f-bf', 'f-bs'], s: ['lut', 'app'] },
  gpio: { t: 'Đổi đèn qua GPIO', b: ['cpu', 'gpio', 'led'], f: ['f-cb', 'f-bg', 'f-led'], s: [] },
  log: { t: 'Đóng gói khung LOG + CRC8', b: ['cpu', 'sram', 'flash'], f: ['f-cb', 'f-bs', 'f-bf'], s: ['code', 'stk'] },
  send: { t: 'Chép vào tx_buf, giao cho DMA', b: ['cpu', 'dma', 'sram'], f: ['f-cb', 'f-bd', 'f-bs'], s: ['tx'] },
  dmatx: { t: 'DMA gửi LOG về máy tính', b: ['dma', 'sram', 'usart', 'pc'], f: ['f-ds', 'f-du', 'f-tx'], s: ['tx'], ext: 1 },
  dmairq: { t: 'DMA báo đã gửi xong', b: ['dma', 'nvic', 'cpu'], f: ['f-dn', 'f-nvic', 'f-cb', 'f-bd'], s: [] },
  rxin: { t: 'Mẫu kế tiếp tới', b: ['pc', 'usart', 'dma', 'sram'], f: ['f-rx', 'f-du', 'f-ds'], s: ['rx'], ext: 1 }
};
const SH = { irq: 'ngắt', rx: 'đọc khung', fifo: 'FIFO', quant: 'q', lut: 'LUT', gpio: 'đèn', log: 'LOG + CRC', send: 'gửi', dmairq: 'DMA xong' };
function stageText(g, c) {
  const L = c.log, fr = c.frame, x = fr.length === 7 ? fr[4].b | fr[5].b << 8 : null;
  switch (g.id) {
    case 'irq': return ['Bộ định thời TIM2 đếm đủ 10 ms và bật cờ ngắt. NVIC đánh thức CPU: phần cứng tự cất 8 thanh ghi vào ngăn xếp rồi nhảy tới hàm TIM2_IRQHandler.', `Địa chỉ hàm đọc từ bảng vector trong Flash: 0x${Q.hx(g.irq ? g.irq.vec : 0)}. Vào ngắt mất khoảng 12 chu kỳ. Hàm chỉ tăng biến tick_pending rồi trả CPU về vòng lặp chính.`];
    case 'rx': return [`Trong lúc CPU ngủ, DMA đã chép sẵn khung SAMPLE vào bộ đệm vòng rx_dma. CPU đọc từng byte, kiểm tra CRC8${x !== null ? ` rồi lấy ra QBER = ${fmt(x / 100, 2)} %` : ''} và đẩy vào hàng đợi FIFO.`, 'Tầng 4 cho xem từng byte đi qua bộ tách khung và vào FIFO.'];
    case 'fifo': return ['Hàm qkd_app_tick lấy mẫu cũ nhất ra khỏi hàng đợi FIFO 16 ô và đọc bộ đếm chu kỳ DWT để đo thời gian xử lý.', 'Hàng đợi giúp phần nhận UART và phần xử lý không phải chờ nhau.'];
    case 'quant': return [`Bộ nhân MAC tính q_idx = (x·255 + 750) / 1500${L && L.q !== undefined ? ' = ' + L.q : ''}. Phép chia được thay bằng nhân với một hằng số rồi dịch bit, nên chỉ mất vài chu kỳ.`, 'Lệnh UMULL nhân hai số 32 bit ra kết quả 64 bit trong 1 chu kỳ.'];
    case 'lut': return g.lut ? [`CPU đọc đúng 1 byte trong Flash: Hysteresis_LUT[${g.lut.row}][${g.lut.q}] = ${g.lut.v}, tức ứng viên ${NM[g.lut.v]}. Sau đó so với bộ đếm xác nhận để quyết định đổi hay giữ đèn.`, `Hàng ${g.lut.row} là màu hiện tại (${NM[g.lut.row]}), cột ${g.lut.q} là q_idx. Địa chỉ byte: 0x${Q.hx(g.lut.a)}.`] : ['Không có mẫu nên CPU chạy qkd_core_hold(): giữ màu và tăng bộ đếm mất mẫu.', ''];
    case 'gpio': return [`Đèn đổi màu: CPU ghi thanh ghi GPIOA_BSRR và GPIOB_BSRR để tắt đèn cũ và bật đèn ${L ? NM[L.fl & 3] : ''}.`, 'Bấm vào khối GPIO để xem từng bit của BSRR.'];
    case 'log': return ['CPU ghép 8 byte kết quả thành khung LOG và tính CRC8. Đây là việc tốn nhiều lệnh nhất trong chu kỳ, vì CRC được tính từng bit một (8 vòng lặp cho mỗi byte).', L ? `Khung LOG báo: màu ${NM[L.fl & 3]}, q_idx ${L.q}, qkd_core_step mất ${L.cy} chu kỳ (đo bằng bộ đếm DWT).` : ''];
    case 'send': return ['CPU chép 13 byte khung LOG vào bộ đệm vòng tx_buf, cài DMA1 Stream6 rồi đi ngủ bằng lệnh WFI. Việc đẩy từng byte ra dây để DMA lo.', 'Nhờ DMA, CPU không phải chờ 1,1 ms cho 13 byte đi hết.'];
    case 'dmatx': return [`DMA lần lượt chuyển ${g.bytes.length} byte từ SRAM sang USART2, ra chân PA2 với tốc độ 115 200 bit/s, mất khoảng ${fmt((g.t1 - g.t0) / 1e5, 1)} ms. CPU vẫn ngủ suốt thời gian này.`, `Các byte: ${g.bytes.map(Q.h2).join(' ')}.`];
    case 'dmairq': return ['DMA chuyển xong byte cuối và gửi ngắt. CPU thức dậy khoảng 1 µs, cập nhật con trỏ tx_tail, thấy không còn gì để gửi thì ngủ tiếp.', 'Ngắt DMA có ưu tiên 1, cao hơn TIM2 (2), nên có thể chen vào giữa ngắt TIM2.'];
    case 'rxin': return g.miss ? ['Không có khung nào tới (cáp bị rút). Chu kỳ sau CPU sẽ thấy hàng đợi rỗng.', ''] : [`Máy tính gửi khung SAMPLE số ${g.info.i} (QBER ${fmt(g.info.x / 100, 2)} %) vào chân PA3. DMA1 Stream5 chép thẳng từng byte vào SRAM mà không đánh thức CPU.`, '7 byte × 86,8 µs ≈ 0,6 ms. Khung này sẽ được xử lý ở chu kỳ sau.'];
  }
  return ['', ''];
}
function bChip() {
  const blk = (id, x, y, w, h, t, s) => `<g class="blk" id="b-${id}" data-b="${id}" tabindex="0" role="button" aria-label="${t}: tìm hiểu"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/><text x="${x + 12}" y="${y + 22}">${t}</text>${s ? `<text class="s" x="${x + 12}" y="${y + 39}">${s}</text>` : ''}</g>`;
  const sub = (id, x, y, w, h, t) => `<rect class="sub" id="s-${id}" x="${x}" y="${y}" width="${w}" height="${h}" rx="4"/><text class="subt" id="st-${id}" x="${x + 6}" y="${y + h / 2 + 4}">${t}</text>`;
  const fl = (id, d, c) => `<path class="fl${c ? ' ' + c : ''}" id="${id}" d="${d}"/>`;
  $('chip').innerHTML = `<rect x="16" y="14" width="590" height="452" rx="18" fill="var(--die)"/>
  <text x="34" y="456" font-size="12.5" fill="#9fb0c3">STM32F411 · lõi Cortex-M4 100 MHz</text>
  ${fl('f-cb', 'M232 120H256')}${fl('f-bf', 'M256 340H232')}${fl('f-bs', 'M296 100H316')}${fl('f-bd', 'M296 196H316')}${fl('f-bg', 'M296 372H316')}
  ${fl('f-ds', 'M450 176V156')}${fl('f-du', 'M520 236V256')}${fl('f-nvic', 'M136 214V194', 'irqf')}${fl('f-tim', 'M376 256C376 238 270 244 232 236', 'irqf')}${fl('f-dn', 'M316 210C280 214 260 224 232 230', 'irqf')}
  ${fl('f-tx', 'M584 270H660')}${fl('f-rx', 'M660 292H584')}${fl('f-led', 'M584 380H690')}
  ${blk('cpu', 36, 34, 196, 160, 'CPU Cortex-M4', '')}
  <g font-size="12" fill="#e6edf5" pointer-events="none"><rect x="48" y="78" width="80" height="30" rx="5" fill="#ffffff18"/><text x="88" y="97" text-anchor="middle">Thanh ghi</text><rect class="cu" id="c-alu" x="140" y="78" width="80" height="30" rx="5"/><text x="180" y="97" text-anchor="middle">ALU</text>
  <rect x="48" y="116" width="80" height="30" rx="5" fill="#ffffff18"/><text x="88" y="135" text-anchor="middle">Ống lệnh</text><rect class="cu" id="c-mac" x="140" y="116" width="80" height="30" rx="5"/><text x="180" y="135" text-anchor="middle">MAC nhân</text>
  <text id="c-st" x="48" y="178" font-size="13" font-weight="600">đang ngủ (WFI)</text></g>
  ${blk('nvic', 36, 214, 196, 40, 'NVIC · ngắt', '')}
  ${blk('flash', 36, 270, 196, 166, 'Flash 512 KB', 'bộ nhớ chương trình')}
  ${sub('code', 48, 322, 172, 40, 'Mã máy 3,9 KB')}${sub('lut', 48, 370, 172, 40, 'Hysteresis_LUT 768 B')}
  <g class="blk bus" data-b="bus" tabindex="0" role="button" aria-label="Ma trận bus: tìm hiểu"><rect x="256" y="34" width="40" height="414" rx="8"/><text transform="translate(282 240) rotate(-90)" text-anchor="middle" font-size="13">Ma trận bus</text></g>
  ${blk('sram', 316, 34, 270, 122, 'SRAM 128 KB', 'bộ nhớ dữ liệu')}
  ${sub('rx', 328, 82, 120, 28, 'rx_dma (vòng)')}${sub('tx', 456, 82, 118, 28, 'tx_buf (vòng)')}${sub('app', 328, 116, 120, 28, 'biến, FIFO')}${sub('stk', 456, 116, 118, 28, 'ngăn xếp')}
  ${blk('dma', 316, 176, 270, 60, 'DMA1', 'chép dữ liệu thay CPU')}
  ${blk('tim', 316, 256, 120, 62, 'TIM2', 'nhịp 10 ms')}${blk('usart', 450, 256, 136, 62, 'USART2', '115 200 bit/s')}
  ${blk('gpio', 316, 338, 270, 62, 'GPIO', 'chân nối đèn')}
  ${blk('rcc', 316, 412, 270, 36, 'RCC · xung nhịp', '')}
  <g class="ext" id="b-pc" data-b="pc" tabindex="0" role="button" aria-label="Máy tính: tìm hiểu"><rect x="660" y="236" width="100" height="78" rx="10"/><text x="710" y="268" text-anchor="middle">Máy tính</text><text x="710" y="288" text-anchor="middle" font-size="12" font-weight="500">Python</text></g>
  <text class="pin" x="600" y="264">PA2</text><text class="pin" x="600" y="306">PA3</text><text class="pin" x="596" y="374">PA1 PA4 PB0</text>
  <g class="ext" id="b-led" data-b="led" tabindex="0" role="button" aria-label="Cột đèn: tìm hiểu"><rect x="690" y="340" width="56" height="112" rx="14"/><circle id="lR" cx="718" cy="364" r="12"/><circle id="lY" cx="718" cy="396" r="12"/><circle id="lG" cx="718" cy="428" r="12"/></g>`;
  Q.bindInfo($('chip'));
}
Q.chipLight = function (stId, mode) {
  const st = stId ? ST[stId] : null;
  $('chip').querySelectorAll('.on').forEach(e => e.classList.remove('on'));
  if (st) { st.b.forEach(b => $('b-' + b)?.classList.add('on')); st.f.forEach(f => $(f)?.classList.add('on')); st.s.forEach(s => { $('s-' + s)?.classList.add('on'); $('st-' + s)?.classList.add('on'); }); }
  $('b-cpu').classList.toggle('dim', !!(st && st.ext));
  $('c-alu').classList.toggle('on', !!(st && !st.ext && !st.mac && stId !== 'irq')); $('c-mac').classList.toggle('on', !!(st && st.mac));
  $('c-st').textContent = !st || st.ext ? 'đang ngủ (WFI)' : 'đang chạy lệnh';
  [['lG', 0], ['lY', 1], ['lR', 2]].forEach(([id, j]) => { $(id).setAttribute('fill', Q.HEX[j]); $(id).setAttribute('opacity', j === mode ? 1 : .18); });
};
function modeAt(k) { const c = Q.cyc; const gi = c.segs.findIndex(x => x.id === 'gpio'); return gi >= 0 && gi <= k && c.log ? c.log.fl & 3 : Q.S.cH.mode; }
function rSteps() {
  const c = Q.cyc, k = Q.k;
  $('steps').innerHTML = c.segs.map((g, j) => { const st = ST[g.id]; const d = st.ext ? `${fmt((g.t1 - g.t0) / 1e5, 2)} ms · CPU ngủ` : `${fmt(g.cy / 100, 1)} µs · ${g.n} lệnh`; return `<button data-j="${j}" class="${st.ext ? '' : 'cpu'}${j < k ? ' done' : ''}"${j === k ? ' aria-current="true"' : ''}><i>${j + 1}</i><b>${st.t}</b><span>${d}</span></button>`; }).join('');
  $('steps').querySelectorAll('button').forEach(b => b.onclick = () => { Q.run = false; Q.k = +b.dataset.j; Q.T = c.segs[Q.k].t0; Q.render(); });
  const r = Q.compute(Q.S.i), ok = c.log && r && (c.log.fl & 3) === r.cH.mode;
  $('badge').textContent = c.log ? (ok ? '✓ Firmware và thuật toán ở tầng 1–2 cho cùng màu đèn' : '✗ Firmware và thuật toán khác nhau') : '';
  $('badge').style.color = ok ? 'var(--G)' : 'var(--R)';
}
Q.timeline = function (hiId) {
  const c = Q.cyc, W = c.t1 - c.t0, pos = g => (g.t0 - c.t0) / W * 100, wd = g => Math.max(.35, (g.t1 - g.t0) / W * 100), k = Q.segAt(Q.T);
  $('tCpu').innerHTML = c.segs.map((g, j) => ST[g.id].ext ? '' : `<i style="left:${pos(g)}%;width:${Math.max(.35, g.cy / W * 100)}%" class="${j === k ? 'on' : ''}" title="${ST[g.id].t}"></i>`).join('') + `<b class="cur" style="left:${(Q.T - c.t0) / W * 100}%"></b>`;
  $('tDma').innerHTML = c.segs.map((g, j) => ST[g.id].ext ? `<i style="left:${pos(g)}%;width:${wd(g)}%" class="dma${j === k ? ' on' : ''}" title="${ST[g.id].t}"></i>` : '').join('');
  const cpu = c.segs.filter(g => !ST[g.id].ext && g.t0 - c.t0 < 100000), tot = cpu.reduce((a, g) => a + g.cy, 0);
  $('zm').innerHTML = cpu.map(g => `<i style="width:${g.cy / tot * 100}%" class="${c.segs[k] === g ? 'on' : ''}" title="${ST[g.id].t}">${g.cy / tot > .08 ? SH[g.id] : ''}</i>`).join('');
  $('zmT').textContent = fmt(tot / 100, 1) + ' µs';
};
Q.L3 = {
  build: bChip,
  render() { const c = Q.cyc; if (!c) return; const g = c.segs[Q.k]; Q.chipLight(g.id, modeAt(Q.k)); rSteps(); Q.timeline(); },
  say() {
    const c = Q.cyc; if (!c) return ['Đang chuẩn bị', 'Bộ giả lập đang chạy firmware tới đúng chu kỳ bạn đang xem.', ''];
    const g = c.segs[Q.k], [a, b] = stageText(g, c), st = ST[g.id], acc = g.acc;
    const bus = st.ext ? `DMA chuyển ${acc.DM || 0} byte, CPU không tham gia.` : `${g.n} lệnh máy, ${g.cy} chu kỳ xung nhịp. Nạp lệnh từ Flash ${acc.I || 0} lần, đọc hằng trong Flash ${acc.D || 0} lần, đọc ghi SRAM và ngoại vi ${acc.S || 0} lần.${g.fns ? ' Hàm: ' + [...g.fns].filter(Boolean).join(', ') + '.' : ''}`;
    return [`Chặng ${Q.k + 1}/${c.segs.length}: ${st.t}`, a, (b ? b + ' ' : '') + bus];
  },
  fwd() { const c = Q.cyc; if (Q.k < c.segs.length - 1) { Q.k++; Q.T = c.segs[Q.k].t0; return true; } return false; },
  back() { if (Q.k > 0) { Q.k--; Q.T = Q.cyc.segs[Q.k].t0; return true; } return false; },
  enter() { Q.k = Q.segAt(Q.T); }
};
})();
