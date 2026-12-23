/* info.js - Thẻ giới thiệu từng thành phần: vai trò, nguyên lý hoạt động, cách QKD-3 dùng nó,
 * hình minh họa nguyên lý và giá trị thật đọc từ bộ giả lập. */
(function () {
'use strict';
const Q = window.Q, $ = Q.$;
const T = (x, y, s, o = '') => `<text x="${x}" y="${y}" ${o}>${s}</text>`;
const box = (x, y, w, h, t, c = 'var(--soft)', tc = 'var(--ink)', s = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${c}" stroke="var(--line)" stroke-width="1.5"/>${T(x + w / 2, y + h / 2 + 5, t, `text-anchor="middle" fill="${tc}" font-size="13" font-weight="600" ${s}`)}`;
const arr = (x1, y1, x2, y2, c = 'var(--mut)') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="2.5" marker-end="url(#ah)"/>`;
const defs = `<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--mut)"/></marker></defs>`;
const svg = (h, body, lab) => `<svg viewBox="0 0 460 ${h}" role="img" aria-label="${lab}" class="fig">${defs}<g font-family="Be Vietnam Pro, sans-serif" font-size="12" fill="var(--ink)">${body}</g></svg>`;
const app = (E, n) => { const f = FW.fields.find(x => x[0] === n); return E.rdRaw(0x20000000 + f[1], f[2]); };
const sym = n => FW.sym.find(s => s[0] === n);

const INFO = {
  /* ---------- hệ thống ---------- */
  alice: { t: 'Trạm phát (Alice)', sub: 'Gửi khóa bí mật bằng từng hạt ánh sáng',
    role: 'Tạo ra các photon đơn lẻ, mỗi photon mang 1 bit của khóa bí mật, và gửi chúng qua sợi quang hoặc không khí tới trạm thu.',
    how: ['Theo giao thức BB84, Alice chọn ngẫu nhiên một bit (0 hoặc 1) và một “cơ sở” đo (thẳng + hoặc chéo ×), rồi mã hóa bit vào phân cực của photon.',
      'Vì là photon đơn lẻ, kẻ nghe lén không thể đọc mà không làm xáo trộn nó: mỗi lần đo sai cơ sở sẽ để lại dấu vết là bit lỗi.'],
    qkd: ['QKD-3 không điều khiển Alice trực tiếp. Bộ điều khiển chỉ nhìn tỉ lệ lỗi QBER mà hệ thống đo được và bật đèn Xanh, Vàng hoặc Đỏ để báo kênh còn dùng được không.'] },
  bob: { t: 'Trạm thu (Bob)', sub: 'Đo photon và tìm ra bit lỗi',
    role: 'Thu từng photon, đo phân cực với một cơ sở chọn ngẫu nhiên, rồi cùng Alice so sánh công khai để ước lượng tỉ lệ lỗi.',
    how: ['Sau khi đo, hai bên công bố cơ sở đã dùng (không công bố bit) và chỉ giữ lại các bit đo đúng cơ sở. Bước này gọi là sàng lọc.',
      'Họ hi sinh một phần bit đã sàng lọc để so sánh trực tiếp. Tỉ lệ bit khác nhau chính là QBER.'],
    qkd: ['Trong mô phỏng, máy tính (Python) đóng vai “hệ thống QKD”: mỗi 10 ms gửi cho kit STM32 một giá trị QBER từ file kịch bản.'] },
  channel: { t: 'Kênh lượng tử và QBER', sub: 'Tỉ lệ bit lỗi, “nhiệt kế” của kênh truyền',
    role: 'QBER (Quantum Bit Error Rate) là tỉ lệ bit sai trong khóa đã sàng lọc. QBER càng cao, kênh càng kém hoặc càng có khả năng bị nghe lén.',
    how: ['QBER = số bit sai ÷ số bit đem so sánh. Lỗi đến từ nhiễu, suy hao, thiết bị chưa hoàn hảo, và từ kẻ nghe lén (mỗi lần đo lén làm hỏng khoảng 25 % số bit nó chạm vào).',
      'Với BB84, khi QBER vượt khoảng 11 % thì không còn rút ra được khóa an toàn, nên phải ngừng phát khóa.'],
    qkd: ['Dưới 5 %: đèn Xanh. Từ 5 % tới dưới 11 %: Vàng (cảnh báo). Từ 11 %: Đỏ (ngắt kênh).', 'Hysteresis dùng thêm hai ngưỡng quay về (4 % và 9,8 %) và bộ đếm xác nhận để đèn không nháy khi QBER dao động quanh ngưỡng.'],
    fig: () => svg(150, (() => {
      let s = ''; for (let i = 0; i < 12; i++) { const x = 30 + i * 34, bad = i === 3 || i === 9; s += `<circle cx="${x}" cy="40" r="11" fill="${bad ? '#e5322d' : 'var(--soft)'}" stroke="var(--line)"/><path d="M${x - 7} ${40 + (i % 2 ? 7 : 0)}L${x + 7} ${40 - (i % 2 ? 7 : 0)}" stroke="${bad ? '#fff' : 'var(--ink)'}" stroke-width="2"/>`; }
      return s + T(30, 78, '12 bit so sánh, 2 bit sai (đỏ)', 'fill="var(--mut)"') + T(30, 118, 'QBER = 2 ÷ 12 ≈ 16,7 %  → vượt 11 %: đèn Đỏ', 'font-size="15" font-weight="700"');
    })(), 'Minh họa cách tính QBER') },
  kit: { t: 'Kit STM32F411', sub: 'Bộ não của QKD-3',
    role: 'Bo mạch chứa vi điều khiển STM32F411 (lõi ARM Cortex-M4 chạy 100 MHz), mạch nạp ST-LINK và cổng USB tới máy tính.',
    how: ['Máy tính gửi mẫu QBER qua USB. ST-LINK chuyển nó thành tín hiệu UART vào chân PA3 của chip. Kết quả đi ngược lại qua chân PA2.',
      'Chương trình C của nhóm được biên dịch thành mã máy (3,9 KB) và nạp vào Flash. Mỗi 10 ms chip đọc mẫu, tra bảng LUT, bật đèn và gửi khung LOG về máy tính.'],
    qkd: ['Xem tầng 3 để thấy bên trong chip, tầng 4 để theo dõi từng byte gói tin, tầng 5 để xem từng lệnh máy.'] },
  pc: { t: 'Máy tính (Python)', sub: 'Phát kịch bản và ghi lại kết quả',
    role: 'Đóng vai hệ thống QKD: đọc file kịch bản (3000 mẫu QBER), mỗi 10 ms gửi một khung SAMPLE, đồng thời nhận khung LOG để vẽ đồ thị.',
    how: ['Mỗi mẫu được đóng thành khung 7 byte: A5 | 01 | số thứ tự (2 byte) | QBER×100 (2 byte) | CRC8.', 'Khung LOG 13 byte từ kit cho biết màu đèn, q_idx, bộ đếm và số chu kỳ CPU đã dùng.'],
    qkd: ['Trước khi chạy, máy tính gửi khung RESET (A5 03 …) để kit xóa thống kê và bắt đầu ở Đỏ.'],
    live: E => [['Khung SAMPLE đã gửi', E.host.idx.toLocaleString('vi')], ['Byte đã nhận về', E.lines.tx.length.toLocaleString('vi')]] },
  led: { t: 'Cột đèn ba màu', sub: 'Báo trạng thái kênh cho người vận hành',
    role: 'Ba LED Xanh, Vàng, Đỏ nối vào ba chân GPIO. Mỗi lúc chỉ một đèn sáng.',
    how: ['Chân ra mức 1 (3,3 V) thì dòng chạy qua điện trở hạn dòng và LED sáng; mức 0 thì tắt.'],
    qkd: ['Xanh = PA1, Vàng = PA4, Đỏ = PB0. Hàm port_mode() ghi thanh ghi BSRR để đổi đèn trong một lệnh.'] },

  /* ---------- bên trong chip ---------- */
  cpu: { t: 'CPU Cortex-M4', sub: 'Đọc lệnh, tính toán, ra quyết định',
    role: 'Thực thi từng lệnh máy của chương trình: cộng trừ, so sánh, đọc ghi bộ nhớ, rẽ nhánh, gọi hàm.',
    how: ['Ống lệnh 3 tầng: trong khi lệnh 1 đang thực thi, lệnh 2 được giải mã và lệnh 3 được nạp từ Flash. Nhờ vậy gần như mỗi chu kỳ xung nhịp xong một lệnh.',
      '16 thanh ghi 32 bit (R0–R12, SP, LR, PC) là “bàn làm việc” của CPU. ALU làm phép tính trong 1 chu kỳ; bộ nhân MAC nhân 32×32 bit cũng trong 1 chu kỳ.',
      'Lệnh WFI cho lõi ngủ tới khi có ngắt, giúp tiết kiệm điện.'],
    qkd: ['Mỗi chu kỳ 10 ms, CPU chạy khoảng 1 900 lệnh trong khoảng 31 µs rồi ngủ. Việc tốn nhất là tính CRC8 cho khung LOG.'],
    live: E => { const busy = E.st.cyc - E.st.sleepCyc; return [['Lệnh đã chạy', E.st.ic.toLocaleString('vi')], ['Tỉ lệ thời gian thức', Q.fmt(100 * busy / Math.max(1, E.st.cyc), 2) + ' %'], ['PC (lệnh đang chạy)', '0x' + Q.hx(E.st.R[15])], ['SP (đỉnh ngăn xếp)', '0x' + Q.hx(E.st.R[13])]]; },
    fig: () => svg(140, (() => {
      const st = ['Nạp', 'Giải mã', 'Thực thi'], c = ['#7ab8e8', '#f2b200', '#ff7a1a']; let s = T(0, 14, 'chu kỳ →', 'fill="var(--mut)"');
      for (let t = 0; t < 5; t++) s += T(110 + t * 70, 14, String(t + 1), 'text-anchor="middle" fill="var(--mut)"');
      for (let i = 0; i < 3; i++) { s += T(0, 44 + i * 34, 'lệnh ' + (i + 1), 'fill="var(--mut)"'); for (let k = 0; k < 3; k++) s += `<rect x="${78 + (i + k) * 70}" y="${28 + i * 34}" width="64" height="26" rx="5" fill="${c[k]}"/>` + T(110 + (i + k) * 70, 45 + i * 34, st[k], 'text-anchor="middle" fill="#10223a" font-weight="600"'); }
      return s;
    })(), 'Ống lệnh 3 tầng chồng lên nhau') },
  nvic: { t: 'NVIC · bộ điều khiển ngắt', sub: 'Người gác cổng của các ngắt',
    role: 'Nhận yêu cầu ngắt từ ngoại vi (TIM2, DMA…), so mức ưu tiên và quyết định lúc nào cắt ngang CPU để chạy hàm phục vụ ngắt (ISR).',
    how: ['Khi ngoại vi báo sự kiện, NVIC đặt cờ “chờ” (pending). Nếu ngắt đã được bật và ưu tiên cao hơn việc đang chạy (số càng nhỏ càng ưu tiên), CPU sẽ bị ngắt.',
      'Phần cứng tự cất 8 thanh ghi xuống ngăn xếp, đọc địa chỉ ISR trong bảng vector ở đầu Flash rồi nhảy tới đó: khoảng 12 chu kỳ.',
      'Nếu ngắt khác đang chờ khi ISR vừa xong, NVIC nối đuôi (tail-chaining) vào luôn mà không cần lấy ra rồi cất lại thanh ghi.'],
    qkd: ['DMA1_Stream6 (IRQ 17) ưu tiên 1 > TIM2 (IRQ 28) ưu tiên 2. ISR của TIM2 chỉ có 2 việc: xóa cờ và tăng biến tick_pending, phần nặng để vòng lặp chính làm.'],
    live: E => [['TIM2 (IRQ 28)', `ưu tiên ${E.nv.pri[28] >> 4} · ${E.nv.en[28] ? 'đã bật' : 'tắt'}`], ['DMA1_Stream6 (IRQ 17)', `ưu tiên ${E.nv.pri[17] >> 4} · ${E.nv.en[17] ? 'đã bật' : 'tắt'}`], ['Số lần vào ngắt', (E.cnt.irq || 0).toLocaleString('vi')]],
    fig: () => svg(120, box(0, 10, 92, 40, 'TIM2 báo') + box(0, 66, 92, 40, 'DMA xong') + arr(94, 30, 128, 52) + arr(94, 86, 128, 64) + box(130, 36, 96, 44, 'NVIC: ưu tiên?', 'var(--accs)') + arr(228, 58, 252, 58) + box(254, 36, 96, 44, 'cất 8 thanh ghi') + arr(352, 58, 372, 58) + box(374, 36, 84, 44, 'chạy ISR', '#ff7a1a', '#fff'), 'Luồng xử lý ngắt') },
  flash: { t: 'Flash 512 KB + bộ tăng tốc ART', sub: 'Nơi cất chương trình, không mất khi tắt điện',
    role: 'Lưu mã máy của chương trình và các bảng hằng như Hysteresis_LUT. Nội dung giữ nguyên khi mất điện.',
    how: ['Flash chậm hơn CPU: ở 100 MHz mỗi lần đọc phải chờ thêm 3 chu kỳ (3 wait state, cài trong FLASH_ACR).',
      'Bộ tăng tốc ART có bộ đệm lệnh 64 dòng và bộ đệm dữ liệu 8 dòng, mỗi dòng 16 byte. Đọc trúng bộ đệm thì không phải chờ, nên vòng lặp chạy nhanh như đọc từ RAM.'],
    qkd: [`Mã máy 3,9 KB ở 0x0800 0000. Hysteresis_LUT (3 hàng × 256 byte) ở 0x${Q.hx(sym('Hysteresis_LUT')[1])}: mỗi chu kỳ CPU chỉ đọc đúng 1 byte LUT[màu hiện tại][q_idx].`],
    live: E => { const a = E.art, p = (h, m) => h + m ? Q.fmt(100 * h / (h + m), 1) + ' %' : '—'; return [['Trúng bộ đệm lệnh', p(a.ih, a.im)], ['Trúng bộ đệm dữ liệu', p(a.dh, a.dm)]]; },
    fig: () => svg(110, box(0, 34, 80, 40, 'CPU') + arr(82, 54, 120, 54) + box(122, 20, 140, 68, 'ART: bộ đệm', 'var(--accs)') + T(192, 76, 'trúng: 0 chờ', 'text-anchor="middle" fill="var(--mut)" font-size="11"') + arr(264, 54, 312, 54) + box(314, 34, 140, 40, 'Flash (3 wait state)') + T(288, 46, 'trượt', 'text-anchor="middle" fill="var(--mut)" font-size="11"'), 'Đường đọc lệnh qua bộ đệm ART') },
  sram: { t: 'SRAM 128 KB', sub: 'Bộ nhớ làm việc, mất khi tắt điện',
    role: 'Chứa biến, hàng đợi mẫu, các bộ đệm gửi/nhận UART và ngăn xếp. Đọc ghi rất nhanh, không phải chờ.',
    how: ['Mỗi byte có một địa chỉ từ 0x2000 0000 tới 0x2001 FFFF. Biến toàn cục nằm ở đầu, ngăn xếp nằm ở cuối và lớn dần xuống dưới.',
      'CPU và DMA dùng chung SRAM qua ma trận bus; DMA có thể ghi vào đây ngay cả khi CPU đang ngủ.'],
    qkd: ['Hình bên dưới là các vùng QKD-3 dùng (tổng khoảng 660 byte + ngăn xếp).'],
    live: E => [['core.mode', Q.NM[app(E, 'core.mode')]], ['Bộ đếm xấu đi / tốt lên', `${app(E, 'core.cnt_worse')} / ${app(E, 'core.cnt_better')}`], ['FIFO head / tail', `${app(E, 'head')} / ${app(E, 'tail')}`], ['Mẫu mất / khung sai CRC', `${app(E, 'missing')} / ${app(E, 'crc_err')}`]],
    fig: () => svg(150, (() => {
      const R = [['app (biến chương trình)', 0x20000000, 132, '#7ab8e8'], ['tick_pending, tx_*', 0x20000084, 12, '#b8c7d6'], ['tx_buf (vòng 256 B)', 0x20000090, 256, '#ff7a1a'], ['rx_rd', 0x20000190, 4, '#b8c7d6'], ['rx_dma (vòng 256 B)', 0x20000194, 256, '#16a34a']];
      let s = '', x = 0; const k = 440 / 660;
      R.forEach(([n, a, sz, c], i) => { const w = Math.max(6, sz * k); s += `<rect x="${x}" y="14" width="${w}" height="34" fill="${c}"/>` + (w > 40 ? T(x + 4, 66 + (i % 2) * 16, n, 'font-size="11"') + T(x + 4, 102 + (i % 2) * 14, '0x' + Q.hx(a), 'font-size="10" fill="var(--mut)"') : ''); x += w; });
      return s + T(0, 140, 'Ngăn xếp: từ 0x2002 0000 lớn dần xuống', 'font-size="11" fill="var(--mut)"');
    })(), 'Sơ đồ bộ nhớ SRAM QKD-3 dùng') },
  bus: { t: 'Ma trận bus AHB', sub: 'Ngã tư nhiều làn cho dữ liệu',
    role: 'Nối các “bên chủ” (CPU, DMA) với các “bên tớ” (Flash, SRAM, ngoại vi) để nhiều đường truyền chạy cùng lúc.',
    how: ['CPU có 3 cổng: I-bus nạp lệnh, D-bus đọc hằng trong Flash, S-bus cho SRAM và ngoại vi. DMA có cổng bộ nhớ và cổng ngoại vi riêng.',
      'Hai chủ tới hai tớ khác nhau thì chạy song song. Nếu cùng tới một tớ, bộ trọng tài cho từng bên đi lần lượt.'],
    qkd: ['Lúc CPU ngủ, DMA vẫn dùng ma trận bus để chép byte từ USART2 vào SRAM. Lúc CPU tra LUT, D-bus đọc Flash trong khi I-bus nạp lệnh.'],
    fig: () => svg(170, (() => {
      const M = ['I-bus CPU', 'D-bus CPU', 'S-bus CPU', 'DMA1 bộ nhớ', 'DMA1 ngoại vi'], S = ['Flash', 'SRAM', 'AHB1', 'APB1'], ok = [[1, 0, 0, 0], [1, 0, 0, 0], [0, 1, 1, 1], [0, 1, 0, 0], [0, 0, 0, 1]];
      let s = ''; S.forEach((n, j) => { s += T(170 + j * 72, 14, n, 'text-anchor="middle" font-weight="600"'); });
      M.forEach((n, i) => { s += T(0, 40 + i * 27, n); S.forEach((_, j) => { s += `<circle cx="${170 + j * 72}" cy="${35 + i * 27}" r="8" fill="${ok[i][j] ? '#ff7a1a' : 'var(--soft)'}" stroke="var(--line)"/>`; }); });
      return s;
    })(), 'Bảng nối chủ và tớ của ma trận bus') },
  dma: { t: 'DMA1 · bộ chép dữ liệu', sub: 'Người chuyển hàng thay CPU',
    role: 'Tự chép dữ liệu giữa ngoại vi và bộ nhớ mà không cần CPU làm từng byte.',
    how: ['Mỗi luồng (stream) được cài sẵn: địa chỉ ngoại vi (PAR), địa chỉ bộ nhớ (M0AR), số byte (NDTR), chiều chép, có tăng địa chỉ bộ nhớ không (MINC) và có quay vòng không (CIRC).',
      'Mỗi khi USART2 báo “có byte” hoặc “sẵn sàng gửi”, DMA chép 1 byte và giảm NDTR đi 1. Chế độ vòng: NDTR về 0 thì tự nạp lại 256 và quay về đầu bộ đệm.',
      'Khi chép xong, DMA bật cờ TC và có thể gọi ngắt.'],
    qkd: ['Stream5 (nhận): USART2_DR → rx_dma[256], vòng tròn, không ngắt. CPU tự xem NDTR để biết DMA đã ghi tới đâu (con trỏ ghi = 256 − NDTR).', 'Stream6 (gửi): tx_buf → USART2_DR, ngắt khi xong để gửi đoạn tiếp.'],
    live: E => [['Stream5 NDTR', `${E.dma.s[5].ndtr} → đang ghi ô ${(256 - E.dma.s[5].ndtr) & 255}`], ['Stream6', E.dma.s[6].cr & 1 ? `đang gửi, còn ${E.dma.s[6].ndtr} byte` : 'rảnh']],
    fig: () => svg(140, box(0, 12, 100, 40, 'USART2_DR') + arr(102, 32, 146, 32) + box(148, 12, 140, 40, 'Stream5 · NDTR−1', 'var(--accs)') + arr(290, 32, 334, 32) + box(336, 12, 122, 40, 'rx_dma[256]', '#16a34a', '#fff') +
      box(336, 78, 122, 40, 'tx_buf[256]', '#ff7a1a', '#fff') + arr(334, 98, 290, 98) + box(148, 78, 140, 40, 'Stream6 · NDTR−1', 'var(--accs)') + arr(146, 98, 102, 98) + box(0, 78, 100, 40, 'USART2_DR'), 'Hai luồng DMA nhận và gửi') },
  tim: { t: 'TIM2 · bộ định thời', sub: 'Cái đồng hồ gõ nhịp 10 ms',
    role: 'Đếm xung nhịp và báo ngắt đều đặn, để thuật toán chạy đúng mỗi 10 ms.',
    how: ['Xung 100 MHz đi qua bộ chia trước PSC + 1 = 10 000, còn 10 kHz: bộ đếm CNT tăng 1 sau mỗi 0,1 ms.',
      'CNT đếm 0, 1, … tới ARR = 99 rồi quay về 0. Lúc quay về, timer sinh “sự kiện cập nhật”, bật cờ UIF và (vì UIE = 1) gửi ngắt tới NVIC. 100 nhịp × 0,1 ms = 10 ms.'],
    qkd: ['Hàm TIM2_IRQHandler xóa cờ và tăng tick_pending. Vòng lặp chính thấy tick_pending > 0 thì gọi qkd_app_tick() một lần.'],
    live: E => { const t = E.tim; return [['PSC / ARR', `${t.pscS} / ${t.arr}`], ['CNT bây giờ', t.cnt], ['Thời gian tới lần ngắt sau', Q.fmt((t.arr - t.cnt) / 10, 1) + ' ms']]; },
    fig: E => svg(130, (() => {
      let d = 'M20 100'; for (let k = 0; k < 3; k++) { const x = 20 + k * 140; d += `L${x + 138} 20L${x + 138} 100`; }
      let s = `<path d="${d}" fill="none" stroke="#ff7a1a" stroke-width="2.5"/>` + T(0, 24, '99', 'font-size="10" fill="var(--mut)"') + T(4, 104, '0', 'font-size="10" fill="var(--mut)"');
      for (let k = 1; k <= 3; k++) s += `<path d="M${20 + k * 140 - 2} 108v12" stroke="var(--ink)" stroke-width="2"/>` + T(20 + k * 140 - 2, 128, 'ngắt', 'text-anchor="middle" font-size="11"');
      if (E) s += `<circle cx="${20 + E.tim.cnt / 99 * 138}" cy="${100 - E.tim.cnt / 99 * 80}" r="5" fill="var(--ink)"/>`;
      return s + T(90, 14, 'CNT tăng 0 → 99, mỗi nấc 0,1 ms', 'font-size="11" fill="var(--mut)"');
    })(), 'Bộ đếm răng cưa của TIM2') },
  usart: { t: 'USART2 · cổng nối tiếp', sub: 'Gửi nhận từng bit trên một sợi dây',
    role: 'Biến byte thành chuỗi bit trên dây TX (PA2) và ghép bit trên dây RX (PA3) thành byte.',
    how: ['Khi rảnh, dây ở mức 1. Mỗi byte gồm 1 bit start (0), 8 bit dữ liệu (bit thấp đi trước) và 1 bit stop (1): 10 bit.',
      'Tốc độ 115 200 bit/s nên mỗi bit dài 8,68 µs, mỗi byte 86,8 µs. Thanh ghi BRR = 0x1B2 chia xung 50 MHz của bus APB1 để ra đúng tốc độ này.',
      'Nhận đủ 1 byte thì USART2 bật cờ RXNE; ở đây cờ đó gọi DMA tới lấy byte thay vì gọi CPU.'],
    qkd: ['Khung SAMPLE 7 byte mất khoảng 0,6 ms trên dây; khung LOG 13 byte mất khoảng 1,1 ms.'],
    live: E => [['Byte nhận gần nhất', '0x' + Q.h2(E.usart.dr)], ['Đã nhận / đã gửi', `${E.lines.rx.filter(r => !r.miss).length.toLocaleString('vi')} / ${E.lines.tx.length.toLocaleString('vi')} byte`]],
    fig: () => svg(140, (() => {
      const bits = [1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1], lab = ['', 'start', 'b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'stop', ''];
      const w = 37; let d = `M0 ${bits[0] ? 30 : 80}`; bits.forEach((b, i) => { const y = b ? 30 : 80; d += `L${i * w} ${y}L${(i + 1) * w} ${y}`; });
      let s = `<path d="${d}" fill="none" stroke="#ff7a1a" stroke-width="3"/>`;
      bits.forEach((b, i) => { if (lab[i]) s += T(i * w + w / 2, 104, lab[i], 'text-anchor="middle" font-size="10.5" fill="var(--mut)"') + T(i * w + w / 2, 20, b, 'text-anchor="middle" font-size="11"'); });
      return s + T(0, 130, 'Byte 0xA5 = 1010 0101, bit thấp (b0) đi trước', 'font-size="12"');
    })(), 'Dạng sóng UART của byte A5') },
  gpio: { t: 'GPIO · chân vào ra', sub: 'Công tắc điện tử nối ra thế giới bên ngoài',
    role: 'Mỗi chân có thể là đầu vào, đầu ra, hoặc giao cho ngoại vi khác (chức năng thay thế, AF).',
    how: ['MODER chọn chế độ từng chân. ODR giữ mức ra hiện tại.',
      'BSRR là thanh ghi 32 bit đặc biệt: ghi 1 vào bit n (0–15) thì chân n lên 1, ghi 1 vào bit n + 16 thì chân n xuống 0. Chỉ một lệnh ghi, không phải đọc ra sửa rồi ghi lại, nên không sợ bị ngắt chen giữa.'],
    qkd: ['PA1 = Xanh, PA4 = Vàng, PB0 = Đỏ (đầu ra). PA2, PA3 ở chế độ AF7 để nhường cho USART2.'],
    live: E => [['PA1 (xanh)', E.per.ga.odr >> 1 & 1 ? 'bật' : 'tắt'], ['PA4 (vàng)', E.per.ga.odr >> 4 & 1 ? 'bật' : 'tắt'], ['PB0 (đỏ)', E.per.gb.odr & 1 ? 'bật' : 'tắt']],
    fig: E => svg(120, (() => {
      const m = E ? (E.per.gb.odr & 1 ? 2 : E.per.ga.odr >> 4 & 1 ? 1 : 0) : Q.S.cH.mode;
      const v = (m === 0 ? 1 << 1 : 1 << 17) | (m === 1 ? 1 << 4 : 1 << 20);
      let s = T(0, 12, `GPIOA_BSRR = 0x${Q.hx(v)} (màu ${Q.NMs[m]})`, 'font-size="12" font-weight="600"');
      for (let b = 31; b >= 0; b--) { const x = (31 - b) * 14 + (b < 16 ? 8 : 0), on = v >> b & 1; s += `<rect x="${x}" y="22" width="12" height="22" rx="2" fill="${on ? (b >= 16 ? '#53647a' : '#ff7a1a') : 'var(--soft)'}" stroke="var(--line)"/>`; }
      s += T(0, 62, 'bit 31…16: tắt chân', 'font-size="11" fill="var(--mut)"') + T(232, 62, 'bit 15…0: bật chân', 'font-size="11" fill="var(--mut)"');
      ['PA1', 'PA4', 'PB0'].forEach((p, k) => { s += `<circle cx="${60 + k * 140}" cy="92" r="12" fill="${Q.HEX[k]}" opacity="${k === m ? 1 : .2}"/>` + T(80 + k * 140, 97, p + ' ' + Q.NMs[k], 'font-size="12"'); });
      return s;
    })(), 'Các bit của thanh ghi BSRR') },
  rcc: { t: 'RCC · xung nhịp và nguồn', sub: 'Trái tim gõ nhịp cho cả chip',
    role: 'Tạo xung nhịp cho lõi và các bus, và bật hoặc tắt xung nhịp cho từng ngoại vi.',
    how: ['Bộ dao động trong 16 MHz qua vòng khóa pha PLL được nhân lên 100 MHz cho lõi và bus AHB. Bus APB1 chạy 50 MHz (chia 2); riêng timer trên APB1 được nhân đôi lại thành 100 MHz.',
      'Ngoại vi chưa được bật xung nhịp (bit trong AHB1ENR, APB1ENR) thì không hoạt động và không tốn điện.'],
    qkd: ['main() bật GPIOA, GPIOB, DMA1 (AHB1ENR) và TIM2, USART2 (APB1ENR). Bước cài PLL được bỏ qua trong mô phỏng: coi như chip đã chạy 100 MHz.'],
    fig: () => svg(110, box(0, 34, 84, 40, 'HSI 16 MHz') + arr(86, 54, 112, 54) + box(114, 34, 84, 40, 'PLL', 'var(--accs)') + arr(200, 54, 226, 54) + box(228, 10, 110, 34, 'AHB 100 MHz') + box(228, 66, 110, 34, 'APB1 50 MHz') + arr(340, 83, 362, 83) + box(364, 66, 94, 34, 'TIM2 ×2') + T(364, 30, 'CPU, DMA, GPIO', 'font-size="11" fill="var(--mut)"'), 'Cây xung nhịp') }
};
Q.INFO = INFO;

let open = null, lastR = 0;
Q.drawer = function (key) {
  const I = INFO[key]; if (!I) return;
  open = key; lastR = 0;
  const d = $('drawer');
  d.hidden = false; d.dataset.k = key;
  Q.drawerFill(true);
  $('dX').focus();
};
Q.drawerFill = function (force) {
  if (!open) return;
  const now = performance.now(); if (!force && now - lastR < 250) return; lastR = now;
  const I = INFO[open], E = Q.story && Q.story.E;
  const live = I.live && E ? `<h4>Giá trị thật lúc này</h4><table>${I.live(E).map(([a, v]) => `<tr><td>${a}</td><td>${v}</td></tr>`).join('')}</table>` : I.live ? '<p class="note">Mở tầng 3, 4 hoặc 5 để bộ giả lập chạy và hiện giá trị thật.</p>' : '';
  $('drawerB').innerHTML = `<p class="sub">${I.sub}</p><h4>Vai trò</h4><p>${I.role}</p><h4>Nguyên lý hoạt động</h4>${I.how.map(p => `<p>${p}</p>`).join('')}${I.fig ? I.fig(E) : ''}<h4>Trong QKD-3</h4>${I.qkd.map(p => `<p>${p}</p>`).join('')}${live}`;
  $('drawerT').textContent = I.t;
};
Q.drawerClose = () => { open = null; $('drawer').hidden = true; };
Q.bindInfo = root => root.querySelectorAll('[data-b]').forEach(e => { e.onclick = ev => { ev.stopPropagation(); Q.drawer(e.dataset.b); }; e.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); Q.drawer(e.dataset.b); } }; });
})();
