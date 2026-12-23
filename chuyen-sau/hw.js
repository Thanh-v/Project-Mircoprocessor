/* hw.js - Tab "Phần cứng": chạy mã máy thật (qkd3.elf) trên bộ giả lập Cortex-M4 + STM32F411 (emu.js). */
(function () {
'use strict';
const Q = window.__qkd, $ = id => document.getElementById(id), FWD = window.FW;
const N = 3000, SNAP = 4000;
const hx = (v, n) => (v >>> 0).toString(16).toUpperCase().padStart(n || 8, '0');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const RN = ['r0','r1','r2','r3','r4','r5','r6','r7','r8','r9','r10','r11','r12','sp','lr','pc'];
const IRQN = { 16: 'DMA1_Stream5', 17: 'DMA1_Stream6', 28: 'TIM2', 38: 'USART2' };
const NMm = ['XANH', 'VÀNG', 'ĐỎ'];

/* ---------- bảng tra từ ELF ---------- */
const DIS = new Map(), FN = {}, NEXT = new Map();
FWD.dis.forEach((d, k) => { DIS.set(d[0], d); (FN[d[3]] = FN[d[3]] || []).push(d); const n = FWD.dis[k + 1]; if (n) NEXT.set(d[0], n[0]); });
const SY = FWD.sym.filter(s => s[2] > 0).sort((a, b) => a[1] - b[1]);
const SYM = Object.fromEntries(FWD.sym.map(s => [s[0], s]));
const fnAt = pc => { const d = DIS.get(pc); return d ? d[3] : ''; };
const REGN = {};
[[0x40000000, 'TIM2', { 0: 'CR1', 0xC: 'DIER', 0x10: 'SR', 0x14: 'EGR', 0x24: 'CNT', 0x28: 'PSC', 0x2C: 'ARR' }],
 [0x40004400, 'USART2', { 0: 'SR', 4: 'DR', 8: 'BRR', 0xC: 'CR1', 0x10: 'CR2', 0x14: 'CR3' }],
 [0x40026000, 'DMA1', { 0: 'LISR', 4: 'HISR', 8: 'LIFCR', 0xC: 'HIFCR', 0x88: 'S5CR', 0x8C: 'S5NDTR', 0x90: 'S5PAR', 0x94: 'S5M0AR', 0xA0: 'S6CR', 0xA4: 'S6NDTR', 0xA8: 'S6PAR', 0xAC: 'S6M0AR' }],
 [0x40020000, 'GPIOA', { 0: 'MODER', 0x14: 'ODR', 0x18: 'BSRR', 0x20: 'AFRL' }],
 [0x40020400, 'GPIOB', { 0: 'MODER', 0x14: 'ODR', 0x18: 'BSRR' }],
 [0x40023800, 'RCC', { 0x30: 'AHB1ENR', 0x40: 'APB1ENR' }],
 [0x40023C00, 'FLASH', { 0: 'ACR' }],
 [0xE000E100, 'NVIC', { 0: 'ISER0' }],
 [0xE0001000, 'DWT', { 0: 'CTRL', 4: 'CYCCNT' }],
 [0xE000ED00, 'SCB', { 0xFC: 'DEMCR' }]].forEach(([b, p, m]) => { for (const o in m) REGN[b + +o] = p + '_' + m[o]; });
const VEC = ['SP ban đầu', 'Reset', 'NMI', 'HardFault', 'MemManage', 'BusFault', 'UsageFault', '', '', '', '', 'SVCall', 'DebugMon', '', 'PendSV', 'SysTick'];
function fld(o) {
  for (const [n, off, sz] of FWD.fields) if (o >= off && o < off + sz) {
    if (n === 'fifo') { const i = (o - off) >> 2; return `fifo[${i}].${(o - off) & 2 ? 'qx100' : 'seq'}`; }
    if (sz > 4) return `${n}[${o - off}]`;
    return n + (o > off ? '+' + (o - off) : '');
  }
  return '+' + o;
}
function symName(a) {
  a >>>= 0;
  if (REGN[a]) return REGN[a];
  if (a >= 0xE000E400 && a < 0xE000E460) return `NVIC_IPR[${a - 0xE000E400}]`;
  for (const s of SY) if (a >= s[1] && a < s[1] + s[2]) {
    const o = a - s[1];
    if (s[0] === 'app') return 'app.' + fld(o);
    if (s[0] === 'Hysteresis_LUT') return `Hysteresis_LUT[${o >> 8}][${o & 255}]`;
    if (s[0] === 'Single_LUT') return `Single_LUT[${o}]`;
    if (s[0] === 'g_vectors') { const k = o >> 2; return `vector[${k}] ${k < 16 ? VEC[k] : (IRQN[k - 16] || 'IRQ' + (k - 16))}`; }
    if (s[0] === 'PORT') return 'PORT.' + ['send', 'set_mode_out', 'set_period', 'cycles'][o >> 2];
    if (/[tT]/.test(s[3])) return s[0] + (o ? '+' + o : '');
    return s[0] + (s[2] > 2 ? `[${o}]` : o ? '+' + o : '');
  }
  if (a >= 0x2001F000 && a < 0x20020000) return 'ngăn xếp';
  return null;
}
const region = a => a < 0x20000000 ? 'Flash' : a < 0x20020000 ? 'SRAM' : a >= 0xE0000000 ? 'PPB' : a < 0x40010000 ? 'APB1' : 'AHB1';

/* ---------- trạng thái ---------- */
let E = null, hs = 0, snapK = [], snaps = new Map(), bTick = [], bIrq = [], bEv = [], trace = [], last = null, nLog = 0, nLogs = 0;
let lvl = 'insn', run = false, acc = 0, lastT = 0, mv = 'app', hoverTick = null;
let A = { pairs: {}, bytes: new Map(), n: 0 };
const F = { unplug: false, spike: false, crc: false };
try { const u = JSON.parse(localStorage.getItem('qkd3hw') || '{}'); if (u.lvl) lvl = u.lvl; if (u.mv) mv = u.mv; } catch (e) {}
const saveUI = () => { try { localStorage.setItem('qkd3hw', JSON.stringify({ lvl, mv })); } catch (e) {} };
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
function sample(i) {
  const sc = Q.sc;
  if (sc !== 'TAY' && i >= N) return undefined;
  if (F.unplug) return { x: null };
  let x = sc === 'TAY' ? Math.round(Math.max(0, +$('qin').value + ($('noise').checked ? gauss() * 0.35 : 0)) * 100) : Q.DATA[sc][i];
  if (F.spike) { x = 1350; F.spike = false; }
  const bad = F.crc; F.crc = false;
  return { x, bad };
}
function create() {
  E = window.makeEmu(FWD, { sample, fnAt });
  hs = 0; snapK = [0]; snaps = new Map([[0, E.snap()]]); bTick = []; bIrq = []; bEv = []; trace = []; last = null; nLog = 0; nLogs = 0;
}
const odr = () => (E.per.ga.odr & 0x12) | ((E.per.gb.odr & 1) << 8);
function doStep() {
  const R0 = E.st.R.slice(), o0 = odr();
  const ex = E.step(); hs++;
  ex.R0 = R0;
  if (ex.irq || ex.ret) bIrq.push(hs);
  if (ex.irq && ex.irq.n === 28) bTick.push(hs);
  if (odr() !== o0) bEv.push(hs);
  if (E.logs.length !== nLogs) { for (let k = nLogs; k < E.logs.length; k++) if (E.logs[k].tick !== undefined) nLog++; nLogs = E.logs.length; }
  if (hs % SNAP === 0 && !snaps.has(hs)) { snaps.set(hs, E.snap()); snapK.push(hs); }
  trace.push(ex); if (trace.length > 12) trace.shift();
  for (const t of ex.txs) {
    const k = pathOf(t).join('-'); A.pairs[k] = (A.pairs[k] || 0) + 1;
    if (t.m !== 'I' && A.bytes.size < 4000) for (let j = 0; j < t.sz; j++) A.bytes.set((t.a + j) >>> 0, t.w ? 'w' : 'r');
  }
  A.n++;
  last = ex; return ex;
}
function resetAcc() { A = { pairs: {}, bytes: new Map(), n: 0 }; }
function goTo(target) {
  target = Math.max(0, target);
  if (target < hs) {
    let k = 0; for (const s of snapK) if (s <= target && s > k) k = s;
    E.restore(snaps.get(k)); hs = k;
    const cut = a => { while (a.length && a[a.length - 1] > k) a.pop(); };
    cut(bTick); cut(bIrq); cut(bEv); trace = []; last = null;
    nLogs = E.logs.length; nLog = E.logs.filter(l => l.tick !== undefined).length;
  }
  resetAcc();
  const quietTo = target - 1;
  while (hs < quietTo) { doStep(); if (hs < quietTo - 1) resetAcc(); }
  while (hs < target) doStep();
}
const isEnd = () => Q.sc !== 'TAY' && nLog >= N;
function fwd() {
  resetAcc();
  const b0 = { t: bTick.length, i: bIrq.length, e: bEv.length };
  const lim = lvl === 'insn' ? 1 : lvl === 'ev' ? 700000 : 3000000;
  for (let n = 0; n < lim; n++) {
    const ex = doStep();
    if (ex.halt || isEnd()) return 'end';
    if (lvl === 'insn') return true;
    if (lvl === 'irq' && bIrq.length > b0.i) { if (A.n > 1) { /* giữ lại truy cập của bước cuối */ } return true; }
    if (lvl === 'tick' && bTick.length > b0.t) return true;
    if (lvl === 'ev' && bEv.length > b0.e) return true;
    if (n < lim - 2 && A.n > 2) resetAcc();
  }
  return lvl === 'ev' ? 'noev' : true;
}
function back() {
  if (hs === 0) return false;
  const pick = a => { for (let k = a.length - 1; k >= 0; k--) if (a[k] < hs) return a[k]; return 0; };
  const t = lvl === 'insn' ? hs - 1 : pick(lvl === 'irq' ? bIrq : lvl === 'tick' ? bTick : bEv);
  goTo(t); return true;
}

/* ---------- giải thích lệnh ---------- */
const CN = { eq: 'bằng nhau (Z = 1)', ne: 'khác nhau (Z = 0)', cs: 'không nhỏ hơn, không dấu (C = 1)', hs: 'không nhỏ hơn, không dấu (C = 1)', cc: 'nhỏ hơn, không dấu (C = 0)', lo: 'nhỏ hơn, không dấu (C = 0)', mi: 'âm (N = 1)', pl: 'không âm (N = 0)', vs: 'tràn (V = 1)', vc: 'không tràn', hi: 'lớn hơn, không dấu (C = 1 và Z = 0)', ls: 'nhỏ hơn hoặc bằng, không dấu', ge: 'lớn hơn hoặc bằng, có dấu', lt: 'nhỏ hơn, có dấu', gt: 'lớn hơn, có dấu', le: 'nhỏ hơn hoặc bằng, có dấu' };
const MN = {
  ldr: 'LDR: nạp 1 word (32 bit) từ bộ nhớ vào thanh ghi.', ldrb: 'LDRB: nạp 1 byte từ bộ nhớ, các bit cao điền 0.', ldrh: 'LDRH: nạp nửa word (16 bit), bit cao điền 0.', ldrsb: 'LDRSB: nạp 1 byte có dấu.', ldrsh: 'LDRSH: nạp nửa word có dấu.',
  str: 'STR: ghi 1 word (32 bit) từ thanh ghi ra bộ nhớ.', strb: 'STRB: ghi 1 byte thấp của thanh ghi ra bộ nhớ.', strh: 'STRH: ghi nửa word thấp ra bộ nhớ.',
  ldmia: 'LDM: nạp liên tiếp nhiều thanh ghi từ bộ nhớ.', ldm: 'LDM: nạp liên tiếp nhiều thanh ghi từ bộ nhớ.', stmia: 'STM: ghi liên tiếp nhiều thanh ghi.', stmdb: 'STMDB: ghi nhiều thanh ghi, địa chỉ giảm dần (chính là PUSH).',
  push: 'PUSH: cất thanh ghi lên ngăn xếp, mỗi thanh ghi làm SP giảm 4 byte. Đầu hàm cất r4–r11 và LR để trả lại nguyên vẹn cho hàm gọi.',
  pop: 'POP: lấy lại thanh ghi từ ngăn xếp. Nếu danh sách có PC thì đây chính là lệnh trở về.',
  mov: 'MOV: chép giá trị vào thanh ghi.', movw: 'MOVW: nạp hằng 16 bit vào thanh ghi.', movt: 'MOVT: nạp hằng 16 bit vào nửa cao thanh ghi.', mvn: 'MVN: chép giá trị đảo bit.',
  add: 'ADD: cộng trên ALU.', addw: 'ADDW: cộng với hằng 12 bit.', adc: 'ADC: cộng có nhớ.', sub: 'SUB: trừ trên ALU.', subw: 'SUBW: trừ hằng 12 bit.', sbc: 'SBC: trừ có mượn.', rsb: 'RSB: trừ đảo (b − a).',
  cmp: 'CMP: so sánh. ALU tính a − b chỉ để cập nhật cờ N Z C V, không ghi kết quả.', cmn: 'CMN: so sánh với số đối (a + b), chỉ cập nhật cờ.', tst: 'TST: AND hai toán hạng chỉ để lấy cờ (kiểm tra bit).', teq: 'TEQ: XOR chỉ để lấy cờ.',
  and: 'AND: phép AND từng bit.', orr: 'ORR: phép OR từng bit (bật bit).', eor: 'EOR: phép XOR từng bit (CRC8 dùng nhiều).', bic: 'BIC: xóa các bit được chọn (a AND NOT b).', orn: 'ORN: a OR NOT b.',
  lsl: 'LSL: dịch trái trên bộ dịch (barrel shifter).', lsr: 'LSR: dịch phải logic trên bộ dịch.', asr: 'ASR: dịch phải số học (giữ dấu).', ror: 'ROR: xoay phải.',
  mul: 'MUL: nhân 32 × 32 → 32 bit trên bộ nhân phần cứng, 1 chu kỳ.', mla: 'MLA: nhân rồi cộng (MAC).', mls: 'MLS: nhân rồi trừ.',
  umull: 'UMULL: nhân 32 × 32 → 64 bit không dấu trên bộ MAC, 1 chu kỳ. qkd_quantize dùng nó để chia cho 1500 bằng cách nhân với nghịch đảo rồi dịch phải, nhanh hơn lệnh chia.', smull: 'SMULL: nhân có dấu 32 × 32 → 64 bit.',
  udiv: 'UDIV: chia không dấu bằng phần cứng (2–12 chu kỳ).', sdiv: 'SDIV: chia có dấu.',
  uxtb: 'UXTB: lấy 8 bit thấp, điền 0 (ép kiểu sang uint8_t).', uxth: 'UXTH: lấy 16 bit thấp (ép kiểu sang uint16_t).', sxtb: 'SXTB: mở rộng dấu 8 bit.', sxth: 'SXTH: mở rộng dấu 16 bit.', uxtah: 'UXTAH: cộng với 16 bit thấp của thanh ghi kia.',
  b: 'B: rẽ nhánh không điều kiện.', bl: 'BL: gọi hàm. LR nhận địa chỉ trở về, PC nhảy tới hàm.', blx: 'BLX: gọi hàm qua con trỏ trong thanh ghi. Ở đây là con trỏ hàm trong qkd_port_t: lõi thuật toán không biết gì về phần cứng, chỉ gọi qua bảng PORT.', bx: 'BX: nhảy tới địa chỉ trong thanh ghi. bx lr là lệnh trở về từ hàm.',
  cbz: 'CBZ: so sánh với 0 và rẽ nhánh nếu bằng 0 (gộp CMP + BEQ trong 1 lệnh 16 bit).', cbnz: 'CBNZ: rẽ nhánh nếu khác 0.',
  tbb: 'TBB: rẽ nhánh theo bảng byte. Trình biên dịch dịch câu lệnh switch (máy trạng thái tách khung UART) thành bảng nhảy này.', tbh: 'TBH: rẽ nhánh theo bảng nửa word.',
  it: 'IT (If-Then): 1–4 lệnh sau chỉ thực hiện khi điều kiện đúng. Tránh được rẽ nhánh nên không xả pipeline.',
  cpsid: 'CPSID i: đặt PRIMASK = 1, chặn mọi ngắt có thể che. Bắt đầu vùng găng (critical section).', cpsie: 'CPSIE i: PRIMASK = 0, cho phép ngắt trở lại. Ngắt nào đang chờ sẽ được phục vụ ngay sau lệnh này.',
  wfi: 'WFI (Wait For Interrupt): lõi tắt xung nhịp và ngủ cho tới khi có ngắt. QKD-3 dành hơn 99 % thời gian ở đây.', nop: 'NOP: không làm gì.'
};
function mnInfo(t) {
  let m = t.split(/\s/)[0].toLowerCase().replace(/\.(w|n)$/, '');
  if (m.startsWith('it')) return ['it', MN.it];
  if (MN[m]) return [m, MN[m]];
  const c = m.slice(-2), base = m.slice(0, -2);
  if (CN[c] && base === 'b') return ['b' + c, `B${c.toUpperCase()}: rẽ nhánh có điều kiện, nhảy nếu ${CN[c]} theo cờ của lệnh so sánh trước đó.`];
  for (const bm of [base, m.replace(/s$/, ''), base.replace(/s$/, '')]) if (MN[bm]) {
    const cd = CN[c] && base.replace(/s$/, '') === bm.replace(/s$/, '') && m !== bm + 's' ? c : null;
    return [bm, MN[bm] + (m.length > bm.length && m.endsWith('s') && !cd ? ' Hậu tố S: cập nhật cờ N Z C V.' : '') + (cd ? ` Hậu tố ${cd.toUpperCase()}: chỉ thực hiện khi ${CN[cd]} (nằm trong khối IT).` : '')];
  }
  return [m, ''];
}
function busTxt(t) {
  const s = symName(t.a), adr = '0x' + hx(t.a);
  const p = t.m === 'D' ? 'D-bus → Flash (qua bộ đệm ART)' : t.m === 'P' ? 'bus riêng PPB của lõi' : t.s === 'SRAM' ? 'S-bus → ma trận bus → SRAM1' : t.s === 'APB1' ? 'S-bus → ma trận bus → AHB1 → cầu → APB1' : t.s === 'AHB1' ? 'S-bus → ma trận bus → AHB1' : t.s;
  return `${t.w ? 'ghi' : 'đọc'} ${t.sz} B tại ${adr}${s ? ' (' + s + ')' : ''} qua ${p}${t.note ? ', ' + t.note : ''}`;
}
function explain(ex) {
  if (!ex) return ['—', 'Chưa chạy lệnh nào. Chọn mức rồi nhấn ⏭ Tới.'];
  if (ex.halt) return ['Dừng', 'Không còn sự kiện nào để đánh thức CPU (hết kịch bản).'];
  const wake = ex.wake ? `CPU vừa ngủ ${(ex.slept / 100).toFixed(0)} µs ở WFI và được đánh thức. ` : '';
  if (ex.irq) {
    const q = ex.irq, pri = E.nv.pri[q.n] >> 4;
    return [`Vào ngắt ${q.name} (IRQ ${q.n})`, wake + (q.tail
      ? `Nối đuôi (tail-chaining): ngắt trước vừa xong mà ${q.name} đang chờ, nên NVIC đưa CPU thẳng vào hàm phục vụ, không lấy ra rồi cất lại 8 thanh ghi (khoảng 6 chu kỳ thay vì 12 + 10).`
      : `NVIC thấy ${q.name} đã bật (ISER), đang chờ (pending), có mức ưu tiên ${pri} cao hơn mức đang chạy và PRIMASK = 0. Phần cứng tự cất 8 thanh ghi R0–R3, R12, LR, PC, xPSR xuống ngăn xếp (SP = 0x${hx(q.sp)}), đọc địa chỉ hàm ở bảng vector 0x${hx(0x08000000 + 4 * (16 + q.n))} = 0x${hx(q.vec)}, gán LR = 0x${hx(q.lr)} (EXC_RETURN: báo “trở về Thread mode, dùng MSP”) rồi chuyển sang Handler mode. Mất khoảng 12 chu kỳ.`)];
  }
  const d = DIS.get(ex.pc); if (!d) return ['?', ''];
  const [m, base] = mnInfo(d[2]);
  const L = [base];
  if (ex.skip) L.push(`Điều kiện của khối IT sai nên lệnh bị bỏ qua (vẫn tốn 1 chu kỳ).`);
  if (ex.itc && !ex.skip) L.push(`Trong khối IT, điều kiện đúng nên lệnh được thực hiện.`);
  if (ex.alu && !ex.skip) { const a = ex.alu; L.push(a.op === 'UMULL' ? `MAC: 0x${hx(a.a)} × 0x${hx(a.b)} = 0x${hx(a.r)}_${hx(a.lo)} (64 bit) → ${RN[a.d]} = phần cao.` : `ALU ${a.op}: a = 0x${hx(a.a)}, b = 0x${hx(a.b)} → ${a.d >= 0 ? RN[a.d] + ' = ' : 'kết quả '}0x${hx(a.r)}${a.sh ? ' (toán hạng b đi qua bộ dịch ' + a.sh + ')' : ''}.${a.sf ? ` Cờ sau lệnh: N=${E.st.N} Z=${E.st.Z} C=${E.st.C} V=${E.st.V}.` : ''}`); }
  if (ex.mem && !ex.skip) { const k = ex.mem, s = symName(k.a); L.push(`${k.w ? 'Ghi' : 'Đọc'} ${k.sz} byte tại 0x${hx(k.a)}${s ? ' = ' + s : ''}: ${k.w ? RN[k.rt] + ' → bộ nhớ' : 'bộ nhớ → ' + RN[k.rt]}, giá trị 0x${hx(k.v, k.sz * 2)} (${k.v}).`); }
  if (ex.stk) L.push(ex.stk.push ? `Cất {${ex.stk.push.join(', ')}}; SP mới = 0x${hx(ex.stk.sp)}.` : `Lấy lại {${ex.stk.pop.join(', ')}}; SP mới = 0x${hx(ex.stk.sp)}.`);
  if (ex.tb) L.push(`Chỉ số switch = ${ex.tb.idx}; bảng cho độ lệch ${ex.tb.off} nửa word.`);
  if (ex.br && !ex.ret) { const b = ex.br; L.push(b.taken ? `Nhảy tới 0x${hx(b.to)} (${fnAt(b.to) || symName(b.to) || '?'})${b.link || m === 'bl' || m === 'blx' ? `, LR = 0x${hx(E.st.R[14])}` : ''}. Pipeline bị xả và nạp lại từ địa chỉ đích.` : `Điều kiện sai nên không nhảy, chạy tiếp lệnh kế.`); }
  if (ex.ret) L.push(`Giá trị nạp vào PC là 0x${hx(ex.ret.v)} (EXC_RETURN), nên phần cứng hiểu là trở về từ ngắt ${ex.ret.name}.` + (ex.ret.tail ? ` Còn ${ex.ret.tail} đang chờ nên nối đuôi vào luôn.` : ` CPU tự lấy lại 8 thanh ghi từ ngăn xếp, về Thread mode tại 0x${hx(E.st.R[15])} (${fnAt(E.st.R[15])}).`));
  if (ex.cps !== undefined && m.startsWith('cps')) L.push(`PRIMASK = ${ex.cps}.`);
  if (ex.wfi) L.push(E.st.sleeping ? 'Không có ngắt nào đang chờ, lõi đi ngủ. Bước kế tiếp sẽ tua nhanh tới sự kiện phần cứng đầu tiên đánh thức nó.' : 'Có ngắt đang chờ nên WFI không ngủ.');
  const bus = ex.txs.filter(t => t.m !== 'I');
  if (bus.length) L.push('Bus: ' + bus.slice(0, 4).map(busTxt).join('; ') + '.');
  const fe = ex.txs.find(t => t.m === 'I');
  L.push(`Tốn khoảng ${ex.cy} chu kỳ (${(ex.cy * 10).toFixed(0)} ns)${fe && /miss/.test(fe.note) ? ', có wait state vì ART chưa có dòng lệnh này' : ''}.`);
  const src = FWD.src[d[4]] && d[5] ? FWD.src[d[4]][d[5] - 1].trim() : '';
  return [`${d[2].split(' @')[0]}  ·  ${d[3]}()`, wake + L.filter(Boolean).join(' ') + (src ? `  Dòng C (${d[4]}:${d[5]}): ${src}` : '')];
}

/* ---------- dựng giao diện ---------- */
const KW = /\b(void|uint8_t|uint16_t|uint32_t|int|unsigned|const|static|volatile|if|else|while|for|return|switch|case|break|default|struct|typedef|sizeof|define|include)\b/g;
function hlC(s) {
  const e = esc(s); let i = e.indexOf('/*'); if (i < 0) i = e.indexOf('//'); if (/^\s*\*/.test(e)) i = 0;
  const a = i < 0 ? e : e.slice(0, i), b = i < 0 ? '' : e.slice(i);
  return a.replace(KW, '<span class="k">$1</span>').replace(/\b(0x[0-9A-Fa-f]+u?|\d+u?)\b/g, '<span class="n">$1</span>') + (b ? `<span class="cm">${b}</span>` : '');
}
let curFile = '', curFn = '';
function rSrc() {
  const st = E.st, pc = last && !last.irq && !last.halt ? last.pc : st.R[15], nx = st.R[15], d = DIS.get(pc) || DIS.get(nx);
  if (!d) return;
  if (d[4] && d[4] !== curFile) { curFile = d[4]; $('hC').innerHTML = FWD.src[curFile].map((l, i) => `<div id="hc${i + 1}"><span>${i + 1}</span><span>${hlC(l) || ' '}</span></div>`).join(''); }
  if (d[3] !== curFn) { curFn = d[3]; $('hA').innerHTML = FN[curFn].map(x => `<div id="ha${x[0]}" title="${esc(x[4] + ':' + x[5])}"><span>${hx(x[0], 8)}</span><span class="hb">${x[1]}</span><span>${esc(x[2].split(' @')[0])}</span></div>`).join(''); }
  $('hFn').textContent = `· ${d[3]}() · ${d[4]}:${d[5]}`;
  $('hC').querySelectorAll('.c,.p').forEach(e => e.className = '');
  $('hA').querySelectorAll('.c,.p').forEach(e => e.className = '');
  const lc = $('hc' + d[5]); if (lc) lc.className = 'c';
  const dn = DIS.get(nx); if (dn && dn[4] === curFile && dn[5] !== d[5]) { const e = $('hc' + dn[5]); if (e) e.className = 'p'; }
  const ac = $('ha' + pc); if (ac) ac.className = 'c';
  const an = $('ha' + nx); if (an && nx !== pc) an.className = 'p';
  if (!run || A.n < 200) { scrollIn($('hC'), lc); scrollIn($('hA'), ac || an); }
}
function scrollIn(box, el) { if (!el) return; const t = el.offsetTop - box.offsetTop; if (t < box.scrollTop + 10 || t > box.scrollTop + box.clientHeight - 40) box.scrollTop = t - box.clientHeight / 3; }
const RTIP = { r0: 'R0–R3: tham số và giá trị trả về của hàm (quy ước AAPCS); hàm được gọi có thể làm hỏng.', r12: 'R12 (IP): thanh ghi tạm cho trình liên kết.', sp: 'SP (R13): con trỏ ngăn xếp MSP. Ngăn xếp mọc xuống từ 0x20020000.', lr: 'LR (R14): địa chỉ trở về. Trong ngắt, LR chứa EXC_RETURN (0xFFFFFFF9).', pc: 'PC (R15): địa chỉ lệnh kế tiếp sẽ thực thi.', r4: 'R4–R11: thanh ghi “cất bởi hàm được gọi”: hàm nào dùng phải PUSH đầu hàm và POP cuối hàm.' };
function rCpu() {
  const st = E.st, R = st.R, R0 = last && last.R0;
  $('hR').innerHTML = R.map((v, i) => { const ch = R0 && R0[i] !== v && i !== 15; const tip = RTIP[RN[i]] || (i < 4 ? RTIP.r0 : i < 12 ? RTIP.r4 : ''); return `<div class="rg${ch ? ' ch' : ''}" data-tip="${tip}"><b>${RN[i].toUpperCase()}</b><span>${hx(v)}</span></div>`; }).join('');
  const it = st.IT & 15 ? `IT ${hx(st.IT, 2)}` : 'IT —';
  const mode = st.IPSR ? `Handler · ${IRQN[st.IPSR - 16] || 'IRQ' + (st.IPSR - 16)}` : 'Thread';
  $('hF').innerHTML = ['N', 'Z', 'C', 'V'].map(f => `<span class="fl${st[f] ? ' on' : ''}" data-tip="Cờ ${f}: ${{ N: 'kết quả âm (bit 31 = 1)', Z: 'kết quả bằng 0', C: 'có nhớ / không mượn', V: 'tràn có dấu' }[f]}">${f}</span>`).join('') +
    `<span class="fl2" data-tip="Trạng thái khối IT (If-Then) trong xPSR.">${it}</span><span class="fl2${st.PM ? ' warn' : ''}" data-tip="PRIMASK = 1: chặn ngắt (vùng găng).">PRIMASK ${st.PM}</span><span class="fl2" data-tip="Thread mode: chương trình chính. Handler mode: đang trong hàm phục vụ ngắt (IPSR = số ngoại lệ).">${mode}</span><span class="fl2${st.sleeping ? ' slp' : ''}">${st.sleeping ? '💤 ngủ (WFI)' : 'đang chạy'}</span>`;
  /* pipeline */
  const ln = a => { const d = DIS.get(a); return d ? `<code>${hx(a, 8)}</code> ${esc(d[2].split(' @')[0])}` : '—'; };
  const nx = R[15], nn = NEXT.get(nx), flush = last && ((last.br && last.br.taken) || last.irq || last.ret);
  const eTxt = !last ? '—' : last.irq ? `vào ngắt ${last.irq.name}: cất khung ngăn xếp` : last.halt ? '—' : ln(last.pc) + (last.skip ? ' <i>(bỏ qua)</i>' : '');
  $('hP').innerHTML = `<div class="ps" data-tip="Nạp (Fetch): lấy lệnh từ Flash qua I-bus vào bộ đệm nạp trước (3 word)."><b>F · Nạp</b>${st.sleeping ? 'dừng (ngủ)' : ln(nn)}${flush ? '<em>vừa nạp lại</em>' : ''}</div>
  <div class="ps" data-tip="Giải mã (Decode): tách mã lệnh, đọc thanh ghi nguồn."><b>D · Giải mã</b>${st.sleeping ? 'dừng (ngủ)' : ln(nx)}${flush ? '<em>vừa nạp lại</em>' : ''}</div>
  <div class="ps ex" data-tip="Thực thi (Execute): ALU, bộ dịch, bộ nhân, truy cập bộ nhớ. Đây là lệnh vừa chạy."><b>E · Thực thi</b>${eTxt}</div>`;
  /* ALU */
  let u = '<span class="mut">Không dùng ALU</span>';
  if (last && last.alu && !last.skip) { const a = last.alu; u = `<b>${a.mul ? 'MAC' : a.sh ? 'Bộ dịch' : 'ALU'} · ${a.op}</b> <code>a=${hx(a.a)}</code> <code>b=${hx(a.b)}</code> → <code>${a.op === 'UMULL' ? hx(a.r) + '_' + hx(a.lo) : hx(a.r)}</code>${a.d >= 0 ? ' → ' + RN[a.d] : ' (chỉ lấy cờ)'}`; }
  else if (last && last.mem && !last.skip) { const k = last.mem; u = `<b>AGU · ${k.w ? 'ghi' : 'đọc'}</b> địa chỉ <code>${hx(k.a)}</code> ${esc(symName(k.a) || '')} · ${k.sz} B = <code>${hx(k.v, k.sz * 2)}</code>`; }
  else if (last && last.br) u = `<b>Rẽ nhánh</b> ${last.br.taken ? '→ ' + hx(last.br.to) + ' ' + esc(fnAt(last.br.to)) : 'không nhảy'}`;
  $('hU').innerHTML = u;
  const tm = st.cyc / 1e8, busy = st.cyc - st.sleepCyc;
  $('hK2').innerHTML = `<span data-tip="Tổng số chu kỳ xung nhịp 100 MHz từ lúc reset.">chu kỳ <b>${st.cyc.toLocaleString('vi')}</b></span><span>t <b>${(tm * 1000).toFixed(3)} ms</b></span><span data-tip="Số lệnh đã thực thi.">lệnh <b>${st.ic.toLocaleString('vi')}</b></span><span data-tip="Tỉ lệ thời gian CPU thức (không ở WFI).">CPU bận <b>${st.cyc ? (100 * busy / st.cyc).toFixed(2) : 0} %</b></span><span data-tip="Số chu kỳ trung bình mỗi lệnh khi thức (CPI), gồm wait state Flash và chi phí ngắt.">CPI <b>${st.ic ? (busy / st.ic).toFixed(2) : '—'}</b></span>`;
  $('hT').innerHTML = trace.slice().reverse().map(x => { const d = DIS.get(x.pc); return `<div${x === last ? ' class="c"' : ''}><span>${x.irq ? '⚡' : hx(x.pc, 8)}</span><span>${x.irq ? 'vào ngắt ' + x.irq.name : x.halt ? '—' : esc(d ? d[2].split(' @')[0] : '?')}${x.skip ? ' (bỏ)' : ''}${x.slept ? ` · ngủ ${(x.slept / 100).toFixed(0)} µs rồi thức` : ''}</span><span>${x.slept ? '' : x.cy || x.cyc || ''}</span></div>`; }).join('');
}
function rStk() {
  const sp = E.st.R[13], top = 0x20020000, from = Math.max(sp - 16, top - 4 * 26), lab = E.stackLab;
  let h = '';
  for (let a = top - 4; a >= from; a -= 4) {
    const v = E.rdRaw(a, 4), live = a >= sp, l = live ? lab[a] || '' : '', fr = /khung/.test(l);
    h += `<tr class="${live ? '' : 'dead'}${fr ? ' fr' : ''}${A.bytes.has(a) ? ' hit' : ''}"><td class="mono">${hx(a, 8)}</td><td class="mono">${live ? hx(v) : '········'}</td><td>${a === sp ? '<b class="spm">◀ SP</b> ' : ''}${esc(l)}</td></tr>`;
  }
  $('hS').innerHTML = h;
  $('hSs').textContent = `Đang dùng ${top - sp} byte · đỉnh 0x20020000`;
}
function rNvic() {
  const nv = E.nv, st = E.st;
  $('hN').innerHTML = [17, 28, 16, 38].map(n => `<tr${nv.act[n] ? ' class="act"' : nv.pend[n] ? ' class="pend"' : ''}><td class="mono">${n}</td><td>${IRQN[n]}</td><td>${nv.en[n] ? '✔' : '·'}</td><td>${nv.pend[n] ? '●' : '·'}</td><td>${nv.act[n] ? '▶' : '·'}</td><td class="mono">${nv.pri[n] >> 4}</td></tr>`).join('');
  let ep = 256; for (let i = 0; i < 96; i++) if (nv.act[i]) ep = Math.min(ep, nv.pri[i]);
  const li = [...trace].reverse().find(x => x.irq || x.ret);
  $('hNs').innerHTML = `PRIMASK <b>${st.PM}</b> · mức ưu tiên đang chạy <b>${ep > 255 ? 'Thread (thấp nhất)' : ep >> 4}</b> · IPSR <b>${st.IPSR}</b>` +
    (li ? `<br>Gần nhất: ${li.irq ? (li.irq.tail ? 'nối đuôi vào ' : 'vào ') + li.irq.name + `, LR = 0x${hx(li.irq.lr)}` : 'trở về từ ' + li.ret.name + (li.ret.tail ? ', nối đuôi ' + li.ret.tail : '')}` : '');
}
/* ma trận bus */
const MCOL = { I: 70, D: 130, S: 190, DM: 280, D2M: 350, D2P: 410 }, SROW = { FI: 100, FD: 132, SR: 164, AHB: 196, AHB2: 228 };
const NODES = [['I', 'FI'], ['D', 'FD'], ['S', 'SR'], ['S', 'AHB'], ['S', 'AHB2'], ['DM', 'FD'], ['DM', 'SR'], ['D2M', 'FD'], ['D2M', 'SR'], ['D2M', 'AHB'], ['D2M', 'AHB2'], ['D2P', 'SR'], ['D2P', 'AHB'], ['D2P', 'AHB2']];
function pathOf(t) { return t.m === 'I' ? ['I', 'FI'] : t.m === 'D' ? ['D', 'FD'] : t.m === 'DM' ? ['DM', 'SR'] : t.m === 'DP' ? ['DP', 'APB'] : t.m === 'P' ? ['P', 'PPB'] : t.s === 'SRAM' ? ['S', 'SR'] : t.s === 'APB1' ? ['S', 'APB'] : ['S', 'AHB']; }
const PATHN = { 'I-FI': 'I-bus → Flash ICODE (nạp lệnh)', 'D-FD': 'D-bus → Flash DCODE (hằng, LUT)', 'S-SR': 'S-bus → SRAM1 (biến, ngăn xếp)', 'S-AHB': 'S-bus → AHB1 (GPIO, DMA, RCC)', 'S-APB': 'S-bus → AHB1 → cầu → APB1 (TIM2, USART2)', 'DM-SR': 'DMA1 cổng bộ nhớ → SRAM1', 'DP-APB': 'DMA1 cổng ngoại vi → APB1 (USART2_DR)', 'P-PPB': 'Lõi → PPB (NVIC, DWT)' };
function bBus() {
  const v = (id, x, t) => `<line id="${id}" class="bl" x1="${x}" y1="52" x2="${x}" y2="244"/><text x="${x}" y="64" text-anchor="middle" class="bt">${t}</text>`;
  const hr = (id, y, t) => `<line id="${id}" class="bl" x1="40" y1="${y}" x2="${id === 'h-FI' || id === 'h-FD' ? 455 : 545}" y2="${y}"/>`;
  let s = `<defs><marker id="ahB" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--mut)"/></marker></defs>`;
  s += `<g id="bx-cpu" class="bx"><rect x="40" y="8" width="185" height="36" rx="6"/><text x="132" y="31" text-anchor="middle">Lõi Cortex-M4 · 100 MHz</text></g>`;
  s += `<g id="bx-dma1" class="bx"><rect x="248" y="8" width="70" height="36" rx="6"/><text x="283" y="31" text-anchor="middle">DMA1</text></g>`;
  s += `<g class="bx off"><rect x="330" y="8" width="100" height="36" rx="6"/><text x="380" y="31" text-anchor="middle">DMA2 (rảnh)</text></g>`;
  s += v('v-I', 70, 'I-bus') + v('v-D', 130, 'D-bus') + v('v-S', 190, 'S-bus') + v('v-DM', 280, 'MEM') + v('v-D2M', 350, 'MEM') + v('v-D2P', 410, 'P');
  s += hr('h-FI', 100) + hr('h-FD', 132) + hr('h-SR', 164) + hr('h-AHB', 196) + hr('h-AHB2', 228);
  s += `<rect x="30" y="74" width="420" height="172" rx="8" class="mx"/><text x="36" y="258" class="bt">Ma trận bus AHB (rút gọn từ RM0383)</text>`;
  s += `<g id="bx-art" class="bx"><rect x="455" y="86" width="72" height="60" rx="6"/><text x="491" y="112" text-anchor="middle">ART</text><text x="491" y="128" text-anchor="middle" class="bt" id="artT">3 WS</text></g><line class="bl" x1="527" y1="100" x2="545" y2="100"/><line class="bl" x1="527" y1="132" x2="545" y2="132"/>`;
  const sb = (id, y, t) => `<g id="bx-${id}" class="bx"><rect x="545" y="${y - 13}" width="110" height="26" rx="5"/><text x="600" y="${y + 4}" text-anchor="middle">${t}</text></g>`;
  s += sb('FI', 100, 'Flash · ICODE') + sb('FD', 132, 'Flash · DCODE') + sb('SR', 164, 'SRAM1 128 KB') + sb('AHB', 196, 'AHB1 ngoại vi') + sb('AHB2', 228, 'AHB2 (USB)');
  s += `<path id="l-br" class="bl" d="M600 209 V280" marker-end="url(#ahB)"/><text x="606" y="262" class="bt">cầu</text>`;
  s += `<path id="l-dp" class="bl dash" d="M300 44 V280" marker-end="url(#ahB)"/><text x="306" y="270" class="bt">DMA1 cổng P → thẳng APB1</text>`;
  s += `<g id="bx-APB" class="bx"><rect x="290" y="282" width="365" height="40" rx="6"/><text x="472" y="300" text-anchor="middle">APB1 50 MHz</text><text x="472" y="315" text-anchor="middle" class="bt">TIM2 · USART2</text></g>`;
  s += `<path id="l-ppb" class="bl" d="M40 26 H18 V300 H38" marker-end="url(#ahB)"/><g id="bx-PPB" class="bx"><rect x="40" y="282" width="200" height="40" rx="6"/><text x="140" y="300" text-anchor="middle">PPB (bus riêng của lõi)</text><text x="140" y="315" text-anchor="middle" class="bt">NVIC · DWT · SCB</text></g>`;
  s += NODES.map(([m, r]) => `<circle id="n-${m}-${r}" class="nd" cx="${MCOL[m]}" cy="${SROW[r]}" r="6"/>`).join('');
  $('hB').innerHTML = s;
}
function rBus() {
  $('hB').querySelectorAll('.on').forEach(e => e.classList.remove('on'));
  const on = id => { const e = $(id); if (e) e.classList.add('on'); };
  for (const k in A.pairs) {
    const [m, r] = k.split('-');
    if (r === 'APB') { if (m === 'DP') { on('l-dp'); on('bx-dma1'); } else { on('v-S'); on('h-AHB'); on('n-S-AHB'); on('bx-AHB'); on('l-br'); on('bx-cpu'); } on('bx-APB'); continue; }
    if (r === 'PPB') { on('l-ppb'); on('bx-PPB'); on('bx-cpu'); continue; }
    on('v-' + m); on('h-' + r); on(`n-${m}-${r}`); on('bx-' + r); on(m === 'DM' ? 'bx-dma1' : 'bx-cpu'); if (r === 'FI' || r === 'FD') on('bx-art');
  }
  const ar = E.art, ip = ar.ih + ar.im ? 100 * ar.ih / (ar.ih + ar.im) : 0, dp = ar.dh + ar.dm ? 100 * ar.dh / (ar.dh + ar.dm) : 0;
  $('artT').textContent = `${ip.toFixed(0)} % hit`;
  const ks = Object.keys(A.pairs);
  let h = '';
  if (A.n === 1 && last) h = last.txs.map(t => `<tr><td>${PATHN[pathOf(t).join('-')]}</td><td>${t.w ? 'ghi' : 'đọc'}</td><td class="mono">${hx(t.a)}</td><td>${esc(symName(t.a) || region(t.a))}</td><td class="mono">${hx(t.v, t.sz * 2)}</td><td>${esc(t.note)}</td></tr>`).join('');
  else h = ks.map(k => `<tr><td>${PATHN[k]}</td><td colspan="5">${A.pairs[k].toLocaleString('vi')} lần truy cập trong ${A.n.toLocaleString('vi')} bước vừa chạy</td></tr>`).join('');
  $('hBt').innerHTML = h || `<tr><td colspan="6">${E.st.sleeping ? 'Lõi đang ngủ: không có truy cập bus. Chỉ DMA và ngoại vi còn chạy.' : 'Chưa có truy cập.'}</td></tr>`;
  $('hBs').textContent = `ART: lệnh ${ar.ih.toLocaleString('vi')} hit / ${ar.im.toLocaleString('vi')} miss (${ip.toFixed(1)} %) · dữ liệu ${ar.dh.toLocaleString('vi')} hit / ${ar.dm.toLocaleString('vi')} miss (${dp.toFixed(1)} %). Mỗi miss tốn thêm 3 wait state (Flash 100 MHz cần LATENCY = 3).`;
}
/* bộ nhớ */
const MV = [['app', 'Biến app (SRAM .bss) theo trường'], ['bss', 'SRAM .bss dạng hex'], ['txb', 'tx_buf: vòng đệm gửi'], ['rxb', 'rx_dma: DMA ghi byte nhận'], ['stk', 'SRAM: đỉnh ngăn xếp'], ['lut', 'Flash: Hysteresis_LUT[3][256]'], ['vec', 'Flash: bảng vector ngắt'], ['text', 'Flash: mã máy quanh PC']];
function memRange() {
  const s = n => SYM[n];
  switch (mv) {
    case 'bss': return [0x20000000, FWD.bss[1] - FWD.bss[0]];
    case 'txb': return [s('tx_buf')[1], 256]; case 'rxb': return [s('rx_dma')[1], 256];
    case 'stk': return [0x20020000 - 256, 256]; case 'lut': return [s('Hysteresis_LUT')[1], 768];
    case 'vec': return [0x08000000, 16 * 4 + 32 * 4]; case 'text': return [((E.st.R[15] & ~15) - 96) >>> 0, 224];
  }
}
function rMem() {
  if (mv === 'app') {
    const b = SYM.app[1];
    const rows = FWD.fields.filter(f => f[0] !== 'fifo' && f[0] !== 'parser.buf').map(([n, o, sz]) => {
      const a = b + o, v = E.rdRaw(a, sz), hit = [...Array(sz).keys()].some(j => A.bytes.has(a + j)) ? A.bytes.get(a) || A.bytes.get(a + 1) || 'r' : '';
      let show = n === 'port' ? `0x${hx(v)} → PORT` : n === 'core.mode' ? `${v} · ${NMm[v] || '?'}` : String(v);
      return `<tr class="${hit ? 'hit ' + hit : ''}"><td class="mono">${hx(a, 8)}</td><td class="mono">${n}</td><td class="mono">${sz}</td><td class="mono">${show}</td></tr>`;
    });
    const hd = E.rdRaw(b + 112, 1), tl = E.rdRaw(b + 113, 1);
    const ff = Array.from({ length: 16 }, (_, i) => { const a = b + 48 + 4 * i, sq = E.rdRaw(a, 2), q = E.rdRaw(a + 2, 2), hit = A.bytes.has(a) || A.bytes.has(a + 2); return `<span class="ff${hit ? ' hit' : ''}${i === (tl & 15) ? ' tl' : ''}${i === (hd & 15) ? ' hd' : ''}" title="fifo[${i}] tại 0x${hx(a)}: seq ${sq}, qx100 ${q}">${i}<br><b>${q}</b></span>`; }).join('');
    const ex = ['tick_pending', 'tx_head', 'tx_tail', 'tx_busy', 'rx_rd'].map(n => { const s = SYM[n], v = E.rdRaw(s[1], s[2]); return `<tr class="${A.bytes.has(s[1]) ? 'hit ' + A.bytes.get(s[1]) : ''}"><td class="mono">${hx(s[1], 8)}</td><td class="mono">${n}</td><td class="mono">${s[2]}</td><td class="mono">${v}</td></tr>`; }).join('');
    $('hM').innerHTML = `<table class="t mt"><thead><tr><th>Địa chỉ</th><th>Biến</th><th>B</th><th>Giá trị</th></tr></thead><tbody>${rows.join('')}${ex}</tbody></table><p class="note">FIFO mẫu app.fifo[16] (số dưới là qx100; viền xanh = tail, sẽ đọc; viền cam = head, sẽ ghi):</p><div class="ffw">${ff}</div>`;
    return;
  }
  const [base, len] = memRange();
  let h = '<div class="hexd">', tgt = null;
  for (let r = 0; r < len; r += 16) {
    const a0 = base + r, s = symName(a0);
    h += `<div><span class="ha">${hx(a0, 8)}</span>`;
    for (let j = 0; j < 16; j++) { const a = a0 + j, v = E.rdRaw(a, 1), k = A.bytes.get(a); if (k && tgt === null) tgt = r; const pcb = mv === 'text' && a >= E.st.R[15] && a < E.st.R[15] + 2; h += `<i class="${k ? 'hit ' + k : ''}${pcb ? ' pcb' : ''}" title="0x${hx(a)}${symName(a) ? ' · ' + esc(symName(a)) : ''}">${hx(v, 2)}</i>`; }
    const lab = mv === 'lut' ? `mode ${r >> 8} · q ${r & 255}–${(r & 255) + 15}` : s ? s.replace(/\[\d+\]$/, '') : '';
    h += `<span class="hs">${esc(lab)}</span></div>`;
  }
  $('hM').innerHTML = h + '</div>';
  if (tgt !== null) { const box = $('hM'); box.scrollTop = Math.max(0, tgt / 16 * 21 - 60); }
}
/* ngoại vi */
const bit = (v, b) => (v >>> b) & 1;
function rPer() {
  const t = E.tim, u = E.usart, d5 = E.dma.s[5], d6 = E.dma.s[6], p = E.per, hisr = E.dma.hisr;
  const ur = k => u.r[k] || 0;
  const cyc = p.dwtc & 1 ? (E.st.cyc - p.cycBase) >>> 0 : p.cycHold;
  const row = (n, a, v, note) => `<tr><td class="mono">${n}</td><td class="mono mut">${a ? hx(a, 8) : ''}</td><td class="mono">${hx(v)}</td><td>${note}</td></tr>`;
  const pct = t.cr1 & 1 ? (t.cnt / (t.arr + 1)) * 100 : 0;
  const tg = (on, txt) => `<span class="tg${on ? ' on' : ''}">${txt}</span>`;
  const G = t => `</tbody></table><div class="pg">${t}</div><table class="t pr"><tbody>`;
  $('hPer').innerHTML = `<div class="pg">TIM2 · APB1 · tạo nhịp 10 ms</div><table class="t pr"><tbody>
  ${row('CR1', 0x40000000, t.cr1, tg(t.cr1 & 1, 'CEN chạy'))}${row('DIER', 0x4000000C, t.dier, tg(t.dier & 1, 'UIE cho phép ngắt'))}${row('SR', 0x40000010, t.sr, tg(t.sr & 1, 'UIF cờ tràn'))}
  ${row('PSC / ARR', 0, (t.pscS << 16 | (t.arr & 0xFFFF)) >>> 0, `${t.pscS} / ${t.arr}: 100 MHz ÷ ${t.pscS + 1} = ${(100e6 / (t.pscS + 1) / 1000).toFixed(0)} kHz, đếm ${t.arr + 1}`)}
  <tr><td class="mono">CNT</td><td class="mono mut">40000024</td><td class="mono">${hx(t.cnt)}</td><td><span class="pbar"><i style="width:${pct}%"></i></span> ${t.cnt}/${t.arr + 1}</td></tr>
  ${G('USART2 · 115200 8N1 · PA2/PA3')}
  ${row('SR', 0x40004400, u.sr, tg(bit(u.sr, 5), 'RXNE') + tg(bit(u.sr, 6), 'TC') + tg(bit(u.sr, 7), 'TXE'))}${row('DR', 0x40004404, u.dr, 'byte nhận gần nhất ' + hx(u.dr, 2))}
  ${row('BRR', 0x40004408, ur(8), ur(8) ? `${(50e6 / ur(8)).toFixed(0)} baud (PCLK1 50 MHz)` : '')}${row('CR3', 0x40004414, ur(0x14), tg(bit(ur(0x14), 6), 'DMAR') + tg(bit(ur(0x14), 7), 'DMAT'))}
  ${G('DMA1 · Stream5 nhận (vòng) · Stream6 gửi')}
  ${row('S5CR', 0x40026088, d5.cr, tg(d5.cr & 1, 'EN') + tg(bit(d5.cr, 8), 'CIRC') + tg(bit(d5.cr, 10), 'MINC') + ' kênh ' + ((d5.cr >>> 25) & 7))}
  ${row('S5NDTR', 0x4002608C, d5.ndtr, `còn ${d5.ndtr}; byte kế ghi vào rx_dma[${(d5.n0 - d5.ndtr) & 255}]`)}
  ${row('S6CR', 0x400260A0, d6.cr, tg(d6.cr & 1, 'EN đang gửi') + tg(bit(d6.cr, 6), 'DIR M→P') + tg(bit(d6.cr, 4), 'TCIE'))}
  ${row('S6NDTR', 0x400260A4, d6.ndtr, d6.cr & 1 ? `còn ${d6.ndtr} byte, đọc từ 0x${hx(d6.m0ar + d6.n0 - d6.ndtr)}` : 'rảnh')}
  ${row('HISR', 0x40026004, hisr, tg(bit(hisr, 21), 'TCIF6') + tg(bit(hisr, 11), 'TCIF5'))}
  ${G('GPIO · Flash · DWT')}
  ${row('GPIOA_ODR', 0x40020014, p.ga.odr, tg(bit(p.ga.odr, 1), 'PA1 xanh') + tg(bit(p.ga.odr, 4), 'PA4 vàng'))}${row('GPIOB_ODR', 0x40020414, p.gb.odr, tg(bit(p.gb.odr, 0), 'PB0 đỏ'))}
  ${row('FLASH_ACR', 0x40023C00, p.acr, `LATENCY ${p.acr & 7} WS ` + tg(bit(p.acr, 8), 'PRFTEN') + tg(bit(p.acr, 9), 'ICEN') + tg(bit(p.acr, 10), 'DCEN'))}
  ${row('DWT_CYCCNT', 0xE0001004, cyc, 'bộ đếm chu kỳ, firmware dùng để đo thời gian xử lý')}
  </tbody></table>`;
  const m = bit(p.gb.odr, 0) ? 2 : bit(p.ga.odr, 4) ? 1 : bit(p.ga.odr, 1) ? 0 : -1;
  [...$('tlHW').children].forEach((e, j) => e.classList.toggle('on', (2 - j) === m));
}
function rLine() {
  const L = E.lines, t2 = c => (c / 1e5).toFixed(3);
  const rx = L.rx.slice(-18).reverse().map(r => r.miss ? `<tr><td class="mono">${t2(r.t)}</td><td colspan="3" class="warn">mẫu ${r.i}: không có khung (rút cáp)</td></tr>` : `<tr><td class="mono">${t2(r.t)}</td><td class="mono"><b>${hx(r.b, 2)}</b></td><td>${r.k + 1}/${r.n}</td><td>${r.info.k}${r.info.i !== undefined ? ' #' + r.info.i : ''}${r.k === 0 && r.info.x !== undefined ? ' · x=' + r.info.x : ''}${r.info.bad ? ' · CRC hỏng' : ''}</td></tr>`).join('');
  const tx = L.tx.slice(-18).reverse().map(r => `<tr><td class="mono">${t2(r.t)}</td><td class="mono"><b>${hx(r.b, 2)}</b></td></tr>`).join('');
  const lg = E.logs.filter(l => l.tick !== undefined).slice(-6).reverse().map(l => `<tr><td class="mono">${l.tick}</td><td><span class="chipm m${l.fl & 3}">${NMm[l.fl & 3]}</span>${l.fl & 8 ? ' ĐỔI' : ''}${l.fl & 16 ? ' · hold' : ''}</td><td class="mono">q=${l.q}</td><td class="mono">${l.cy} ck</td></tr>`).join('');
  $('hL').innerHTML = `<div class="lw"><div><h4>PC → MCU (RX, chân PA3)</h4><table class="t"><thead><tr><th>t (ms)</th><th>Byte</th><th>#</th><th>Khung</th></tr></thead><tbody>${rx || '<tr><td colspan="4">—</td></tr>'}</tbody></table></div>
  <div><h4>MCU → PC (TX, chân PA2)</h4><table class="t"><thead><tr><th>t (ms)</th><th>Byte</th></tr></thead><tbody>${tx || '<tr><td colspan="2">—</td></tr>'}</tbody></table><h4>Khung LOG giải mã</h4><table class="t"><tbody>${lg || '<tr><td>—</td></tr>'}</tbody></table></div></div>`;
}
function rTick() {
  const cv = $('hK'), [x, w, h] = Q.fitCanvas(cv, 170), tk = E.ticks, LG = E.logs.filter(l => l.tick !== undefined);
  const n = tk.length, W = Math.min(200, Math.max(40, n)), s0 = Math.max(0, n - W), L = 96, pw = w - L - 8, px = k => L + (k - s0) / W * pw;
  const col = Q.MC(), mut = Q.cssv('--mut'), ac = Q.cssv('--ac'), ln = Q.cssv('--ln');
  x.clearRect(0, 0, w, h); x.font = '12px Inter,sans-serif';
  x.fillStyle = mut; x.fillText('Đèn (LOG)', 6, 24); x.fillText('CPU bận (µs)', 6, 80); x.fillText('Truy cập bus', 6, 138);
  for (let k = s0; k < n; k++) { const l = LG[k]; if (l) { x.fillStyle = col[l.fl & 3]; x.fillRect(px(k), 12, pw / W + .5, 18); } }
  let mx = 1; for (let k = s0; k < n; k++) mx = Math.max(mx, tk[k].cy - tk[k].sl);
  for (let k = s0; k < n; k++) { const b = (tk[k].cy - tk[k].sl) / mx * 50; x.fillStyle = hoverTick === k ? Q.cssv('--ink') : ac; x.fillRect(px(k), 100 - b, Math.max(1, pw / W - 1), b); }
  x.fillStyle = mut; x.fillText((mx / 100).toFixed(1), L - 32, 54); x.fillRect(L, 100, pw, 1);
  for (let k = s0; k < n; k++) { const d = tk[k].d, tot = (d.I || 0) + (d.D || 0) + (d.S || 0) + (d.DM || 0) + (d.DP || 0) + (d.P || 0); let y = 160; const sc = 40 / 6000;
    for (const [key, c] of [['I', ac], ['S', col[0]], ['D', col[1]], ['DM', col[2]]]) { const hh = (d[key] || 0) * sc; x.fillStyle = c; x.fillRect(px(k), y - hh, Math.max(1, pw / W - 1), hh); y -= hh; } }
  x.fillStyle = ln; x.fillRect(L, 160, pw, 1);
  cv._g = { s0, W, L, pw };
  const k = hoverTick !== null && hoverTick < n ? hoverTick : n - 1;
  if (k >= 0) { const t = tk[k], d = t.d, busy = t.cy - t.sl, l = LG[k];
    $('hKs').innerHTML = `<b>Tick ${k + 1}</b>${hoverTick !== null ? ' (đang chỉ chuột)' : ' (vừa xong)'} · ${t.ic.toLocaleString('vi')} lệnh · bận ${busy.toLocaleString('vi')} chu kỳ = ${(busy / 100).toFixed(1)} µs / 10 000 µs → <b>tải CPU ${(busy / t.cy * 100).toFixed(2)} %</b>, ngủ ${(t.sl / t.cy * 100).toFixed(2)} % · ngắt ${d.irq || 0} lần · bus: nạp lệnh ${d.I || 0}, Flash dữ liệu ${d.D || 0}, SRAM/ngoại vi ${d.S || 0}, PPB ${d.P || 0}, DMA ${(d.DM || 0) + (d.DP || 0)}${l ? ` · LOG: ${NMm[l.fl & 3]}, q=${l.q}, qkd_core_step đo bằng DWT = ${l.cy} chu kỳ` : ''}. <span class="lg"><i style="background:${ac}"></i>nạp lệnh <i style="background:${col[0]}"></i>S-bus <i style="background:${col[1]}"></i>D-bus <i style="background:${col[2]}"></i>DMA</span>`; }
  else $('hKs').textContent = 'Chưa có tick nào hoàn tất.';
}
function nextEvTxt() {
  const t = E.tim, c = E.st.cyc, ev = [];
  if (t.cr1 & 1) ev.push(['TIM2 tràn (ngắt IRQ 28)', t.next]);
  if (E.rxq.length) ev.push([`byte UART ${hx(E.rxq[0].b, 2)} tới USART2 → DMA1 S5`, E.rxq[0].t]);
  if (E.dma.s[6].next < Infinity) ev.push(['DMA1 S6 đẩy byte kế ra USART2_DR', E.dma.s[6].next]);
  if (E.host.nextT < Infinity) ev.push([E.host.resetSent ? `PC bắt đầu gửi khung SAMPLE #${E.host.idx}` : 'PC gửi khung RESET', E.host.nextT]);
  ev.sort((a, b) => a[1] - b[1]);
  return ev.slice(0, 3).map(([s, tt]) => `${s} sau ${((tt - c) / 100).toFixed(1)} µs`).join(' · ') || '—';
}
function render() {
  if (!E) return;
  rSrc(); rCpu(); rStk(); rNvic(); rBus(); rMem(); rPer(); rLine(); rTick();
  const [a, b] = explain(last); $('phT').textContent = a; $('phD').textContent = b;
  $('nx').textContent = nextEvTxt(); $('nxH').textContent = 'SỰ KIỆN PHẦN CỨNG KẾ TIẾP';
  const st = E.st, d = DIS.get(last && !last.irq ? last.pc : st.R[15]);
  $('stDot').textContent = run ? 'đang chạy' : isEnd() ? 'hết kịch bản' : 'tạm dừng';
  $('stDot').style.color = run ? 'var(--G)' : isEnd() ? 'var(--R)' : 'var(--ac)';
  $('stTxt').textContent = `PC 0x${hx(st.R[15])} · ${d ? d[3] + '() · ' + d[4] + ':' + d[5] : ''} · ${st.IPSR ? 'Handler ' + (IRQN[st.IPSR - 16] || '') : 'Thread'}${st.sleeping ? ' · ngủ' : ''}`;
  $('stT').textContent = (st.cyc / 1e8).toFixed(5) + ' s'; $('stI').textContent = Math.max(0, nLog); $('stN').textContent = Q.sc === 'TAY' ? '∞' : N;
  $('bRun').textContent = run ? '⏸ Dừng' : '▶ Chạy'; $('bRun').classList.toggle('on', run);
  $('hStep').textContent = `bước ${hs.toLocaleString('vi')}`;
}

/* ---------- điều khiển ---------- */
const ips = () => Math.max(1, Math.round(Math.pow(10, +$('spd').value / 100 * 5.5)));
function showSpd() { const v = ips(); $('spdV').textContent = v.toLocaleString('vi') + ' lệnh/s' + (v > 150000 && v < 260000 ? ' · ≈ thời gian thực' : ''); }
function loop(t) {
  if (!run) return;
  const dt = lastT ? Math.min(.25, (t - lastT) / 1000) : 0; lastT = t; acc += dt * ips();
  let n = Math.min(120000, Math.floor(acc)); acc -= n; resetAcc();
  const e0 = bEv.length; let stop = '';
  while (n-- > 0) { const ex = doStep(); if (ex.halt || isEnd()) { stop = 'end'; break; } if (lvl === 'ev' && bEv.length > e0) { stop = 'ev'; break; } if (n > 3 && A.n > 400) resetAcc(); }
  if (stop) { run = false; if (stop === 'end') Q.msg('Hết kịch bản: MCU đã xử lý đủ 3000 mẫu.'); else Q.msg('Dừng tại lần đổi đèn (GPIO thay đổi).'); }
  render(); if (run) requestAnimationFrame(loop);
}
function play(on) { run = on ?? !run; lastT = 0; acc = 0; if (run) { if (isEnd()) { create(); } requestAnimationFrame(loop); } render(); }
const LV = { insn: 'Mỗi bước là một lệnh máy (hoặc một lần vào ngắt).', irq: 'Nhảy tới lần vào hoặc ra khỏi ngắt kế tiếp.', tick: 'Nhảy tới lần ngắt TIM2 kế tiếp, tức đầu chu kỳ 10 ms sau.', ev: 'Nhảy tới lần GPIO đổi đèn kế tiếp.' };
function setLvl() { document.querySelectorAll('#lvlH .btn').forEach(b => b.setAttribute('aria-pressed', b.dataset.l === lvl)); }
document.querySelectorAll('#lvlH .btn').forEach(b => b.onclick = () => { lvl = b.dataset.l; setLvl(); saveUI(); Q.msg(LV[lvl]); });
$('hMv').innerHTML = MV.map(([k, t]) => `<option value="${k}">${t}</option>`).join('');
$('hMv').value = mv; $('hMv').onchange = e => { mv = e.target.value; saveUI(); rMem(); };
$('hUnplug').onchange = e => { F.unplug = e.target.checked; Q.msg(F.unplug ? 'Rút cáp: từ mẫu kế tiếp PC không gửi khung nào. MCU vẫn ngắt TIM2 đều đặn và gọi qkd_core_hold().' : 'Đã cắm lại cáp.'); };
$('hSpike').onclick = () => { F.spike = true; Q.msg('Khung SAMPLE kế tiếp mang QBER = 13,50 %.'); };
$('hCrc').onclick = () => { F.crc = true; Q.msg('Khung SAMPLE kế tiếp bị đổi 1 byte: bộ tách khung sẽ thấy CRC8 sai.'); };
$('hK').onmousemove = e => { const g = $('hK')._g; if (!g) return; const r = $('hK').getBoundingClientRect(), k = Math.floor(g.s0 + (e.clientX - r.left - g.L) / g.pw * g.W); hoverTick = k >= 0 && k < E.ticks.length ? k : null; rTick(); };
$('hK').onmouseleave = () => { hoverTick = null; rTick(); };
$('hC').onmouseover = e => { const r = e.target.closest('#hC>div'); if (r) Q.hov(`${curFile}:${r.id.slice(2)} — dòng C. Dòng tô vàng là dòng của lệnh máy vừa chạy; dòng xanh là dòng của lệnh kế tiếp.`); };
$('hA').onmouseover = e => { const r = e.target.closest('#hA>div'); if (!r) return; const d = DIS.get(+r.id.slice(2)); if (d) { const [m, t] = mnInfo(d[2]); Q.hov(`0x${hx(d[0])}: ${d[2]} — ${t || m} (mã ${d[1].length * 4} bit: ${d[1]}; dòng C ${d[4]}:${d[5]})`); } };
$('hM').onmouseover = e => { if (e.target.title) Q.hov(e.target.title); };

let ready = false;
window.HW = {
  open(st) {
    if (!ready) { bBus(); ready = true; }
    if (!E) { create(); if (st && st.hs) goTo(Math.min(st.hs, 400000)); else { lvl0(); } }
    setLvl(); showSpd(); render();
  },
  reset() { run = false; create(); lvl0(); render(); },
  fwd() { run = false; const v = fwd(); if (v === 'end') Q.msg('Hết kịch bản.'); else if (v === 'noev') Q.msg('Chưa thấy đổi đèn trong khoảng 3 giây mô phỏng vừa chạy.'); render(); },
  back() { run = false; if (!back()) Q.msg('Đang ở lúc vừa reset, không lùi được nữa.'); render(); },
  play, showSpd, render, stop() { run = false; },
  get hs() { return hs; }, get E() { return E; }, goTo, doStep, explain
};
function lvl0() { /* chạy sẵn tới đầu tick 3: CPU dừng ngay tại lúc vào ngắt TIM2 */ for (let k = 0; k < 400000 && bTick.length < 3; k++) doStep(); resetAcc(); if (last) for (const t of last.txs) { const k = pathOf(t).join('-'); A.pairs[k] = 1; } A.n = 1; }
})();
