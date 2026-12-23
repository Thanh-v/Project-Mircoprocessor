/* lv5.js - Tầng 5: Bên trong CPU. Từng lệnh máy: thanh ghi, ống lệnh, ALU, truy cập bộ nhớ, mã C tương ứng. */
(function () {
'use strict';
const Q = window.Q, $ = Q.$, hx = Q.hx, esc = Q.esc;
const RN = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11', 'r12', 'sp', 'lr', 'pc'];
const RNL = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'R12', 'SP', 'LR', 'PC'];
const RROLE = ['tham số 1, kq', 'tham số 2', 'tham số 3', 'tham số 4', 'biến cục bộ', 'biến cục bộ', 'biến cục bộ', 'biến cục bộ', 'biến cục bộ', 'biến cục bộ', 'biến cục bộ', 'biến cục bộ', 'tạm', 'đỉnh ngăn xếp', 'địa chỉ quay về', 'lệnh đang chạy'];
const IRQN = { 17: 'DMA1_Stream6', 28: 'TIM2' };
const DIS = new Map(), NEXT = new Map(), IDX = new Map();
FW.dis.forEach((d, k) => { DIS.set(d[0], d); IDX.set(d[0], k); const n = FW.dis[k + 1]; if (n) NEXT.set(d[0], n[0]); });
const SY = FW.sym.filter(s => s[2] > 0).sort((a, b) => a[1] - b[1]);
const fnAt = pc => { const d = DIS.get(pc); return d ? d[3] : ''; };
const REGN = {};
[[0x40000000, 'TIM2', { 0: 'CR1', 0xC: 'DIER', 0x10: 'SR', 0x14: 'EGR', 0x24: 'CNT', 0x28: 'PSC', 0x2C: 'ARR' }],
 [0x40004400, 'USART2', { 0: 'SR', 4: 'DR', 8: 'BRR', 0xC: 'CR1', 0x10: 'CR2', 0x14: 'CR3' }],
 [0x40026000, 'DMA1', { 0: 'LISR', 4: 'HISR', 8: 'LIFCR', 0xC: 'HIFCR', 0x88: 'S5CR', 0x8C: 'S5NDTR', 0x90: 'S5PAR', 0x94: 'S5M0AR', 0xA0: 'S6CR', 0xA4: 'S6NDTR', 0xA8: 'S6PAR', 0xAC: 'S6M0AR' }],
 [0x40020000, 'GPIOA', { 0: 'MODER', 0x14: 'ODR', 0x18: 'BSRR', 0x20: 'AFRL' }], [0x40020400, 'GPIOB', { 0: 'MODER', 0x14: 'ODR', 0x18: 'BSRR' }],
 [0x40023800, 'RCC', { 0x30: 'AHB1ENR', 0x40: 'APB1ENR' }], [0x40023C00, 'FLASH', { 0: 'ACR' }], [0xE000E100, 'NVIC', { 0: 'ISER0' }], [0xE0001000, 'DWT', { 0: 'CTRL', 4: 'CYCCNT' }]]
 .forEach(([b, p, m]) => { for (const o in m) REGN[b + +o] = p + '_' + m[o]; });
function fld(o) {
  for (const [n, off, sz] of FW.fields) if (o >= off && o < off + sz) {
    if (n === 'fifo') { const i = (o - off) >> 2; return `fifo[${i}].${(o - off) & 2 ? 'qx100' : 'seq'}`; }
    if (sz > 4) return `${n}[${o - off}]`;
    return n + (o > off ? '+' + (o - off) : '');
  }
  return '+' + o;
}
function symName(a) {
  a >>>= 0;
  if (REGN[a]) return REGN[a];
  for (const s of SY) if (a >= s[1] && a < s[1] + s[2]) {
    const o = a - s[1];
    if (s[0] === 'app') return 'app.' + fld(o);
    if (s[0] === 'Hysteresis_LUT') return `Hysteresis_LUT[${o >> 8}][${o & 255}]`;
    if (s[0] === 'Single_LUT') return `Single_LUT[${o}]`;
    if (s[0] === 'g_vectors') return `bảng vector[${o >> 2}]`;
    if (s[0] === 'PORT') return 'PORT.' + ['send', 'set_mode_out', 'set_period', 'cycles'][o >> 2];
    if (/[tT]/.test(s[3])) return s[0] + (o ? '+' + o : '');
    return s[0] + (s[2] > 2 ? `[${o}]` : o ? '+' + o : '');
  }
  if (a >= 0x2001F000 && a < 0x20020000) return 'ngăn xếp';
  return null;
}
const region = a => a < 0x20000000 ? 'flash' : a < 0x20020000 ? 'sram' : 'per';
const CN = { eq: 'bằng nhau (Z = 1)', ne: 'khác nhau (Z = 0)', cs: 'không nhỏ hơn, không dấu', hs: 'không nhỏ hơn, không dấu', cc: 'nhỏ hơn, không dấu', lo: 'nhỏ hơn, không dấu', mi: 'âm', pl: 'không âm', vs: 'tràn', vc: 'không tràn', hi: 'lớn hơn, không dấu', ls: 'nhỏ hơn hoặc bằng, không dấu', ge: 'lớn hơn hoặc bằng, có dấu', lt: 'nhỏ hơn, có dấu', gt: 'lớn hơn, có dấu', le: 'nhỏ hơn hoặc bằng, có dấu' };
const MN = {
  ldr: 'Nạp 1 word (4 byte) từ bộ nhớ vào thanh ghi.', ldrb: 'Nạp 1 byte từ bộ nhớ vào thanh ghi.', ldrh: 'Nạp 2 byte từ bộ nhớ vào thanh ghi.', ldrsb: 'Nạp 1 byte có dấu.', ldrsh: 'Nạp 2 byte có dấu.',
  str: 'Ghi 1 word (4 byte) từ thanh ghi ra bộ nhớ.', strb: 'Ghi 1 byte từ thanh ghi ra bộ nhớ.', strh: 'Ghi 2 byte từ thanh ghi ra bộ nhớ.',
  ldm: 'Nạp liên tiếp nhiều thanh ghi từ bộ nhớ.', ldmia: 'Nạp liên tiếp nhiều thanh ghi từ bộ nhớ.', stmia: 'Ghi liên tiếp nhiều thanh ghi ra bộ nhớ.', stmdb: 'Cất nhiều thanh ghi lên ngăn xếp.',
  push: 'Cất thanh ghi lên ngăn xếp (SP giảm 4 byte mỗi thanh ghi), để lát nữa trả lại nguyên vẹn.', pop: 'Lấy lại thanh ghi từ ngăn xếp. Nếu có PC trong danh sách thì đây là lệnh trở về.',
  mov: 'Chép một giá trị vào thanh ghi.', movw: 'Nạp hằng số 16 bit vào thanh ghi.', movt: 'Nạp hằng số 16 bit vào nửa cao của thanh ghi.', mvn: 'Chép giá trị đã đảo hết bit.',
  add: 'Cộng hai số trên ALU.', addw: 'Cộng với một hằng số.', adc: 'Cộng có nhớ.', sub: 'Trừ hai số trên ALU.', subw: 'Trừ một hằng số.', sbc: 'Trừ có mượn.', rsb: 'Trừ đảo (b − a).',
  cmp: 'So sánh: ALU tính a − b chỉ để bật các cờ N Z C V, không giữ kết quả.', cmn: 'So sánh với số đối, chỉ bật cờ.', tst: 'Kiểm tra bit: AND chỉ để bật cờ.', teq: 'XOR chỉ để bật cờ.',
  and: 'Phép AND từng bit.', orr: 'Phép OR từng bit (bật bit).', eor: 'Phép XOR từng bit. CRC8 dùng lệnh này rất nhiều.', bic: 'Xóa các bit được chọn.', orn: 'a OR (NOT b).',
  lsl: 'Dịch trái các bit (nhân với 2ⁿ).', lsr: 'Dịch phải các bit (chia cho 2ⁿ).', asr: 'Dịch phải giữ dấu.', ror: 'Xoay vòng các bit.',
  mul: 'Nhân hai số 32 bit trên bộ nhân phần cứng, 1 chu kỳ.', mla: 'Nhân rồi cộng (MAC).', mls: 'Nhân rồi trừ.',
  umull: 'Nhân hai số 32 bit ra kết quả 64 bit trên bộ MAC, 1 chu kỳ. Trình biên dịch dùng nó để chia cho 1500 bằng cách nhân với “nghịch đảo” rồi dịch phải.', smull: 'Nhân có dấu 32 × 32 → 64 bit.',
  udiv: 'Chia không dấu bằng phần cứng.', sdiv: 'Chia có dấu.',
  uxtb: 'Giữ 8 bit thấp (ép kiểu về uint8_t).', uxth: 'Giữ 16 bit thấp (ép kiểu về uint16_t).', sxtb: 'Mở rộng dấu 8 bit.', sxth: 'Mở rộng dấu 16 bit.', uxtah: 'Cộng với 16 bit thấp.',
  b: 'Nhảy tới địa chỉ khác.', bl: 'Gọi hàm: LR nhớ chỗ quay về, PC nhảy tới hàm.', blx: 'Gọi hàm qua con trỏ trong thanh ghi (ở đây là bảng hàm PORT, để lõi thuật toán không phụ thuộc phần cứng).', bx: 'Nhảy tới địa chỉ trong thanh ghi; “bx lr” là lệnh trở về.',
  cbz: 'Nhảy nếu thanh ghi bằng 0.', cbnz: 'Nhảy nếu thanh ghi khác 0.', tbb: 'Nhảy theo bảng: câu lệnh switch trong C được dịch thành lệnh này.', tbh: 'Nhảy theo bảng (2 byte).',
  it: 'If-Then: 1–4 lệnh sau chỉ chạy khi điều kiện đúng, nhờ vậy khỏi phải nhảy.', cpsid: 'Tạm chặn mọi ngắt (bắt đầu vùng găng).', cpsie: 'Cho phép ngắt trở lại.',
  wfi: 'Wait For Interrupt: CPU ngủ cho tới khi có ngắt.', nop: 'Không làm gì.'
};
function mnInfo(t) {
  let m = t.split(/\s/)[0].toLowerCase().replace(/\.(w|n)$/, '');
  if (m.startsWith('it')) return ['it', MN.it];
  if (MN[m]) return [m, MN[m]];
  const c = m.slice(-2), base = m.slice(0, -2);
  if (CN[c] && base === 'b') return ['b' + c, `Nhảy có điều kiện: chỉ nhảy nếu ${CN[c]} (theo cờ của lệnh so sánh trước).`];
  for (const bm of [base, m.replace(/s$/, ''), base.replace(/s$/, '')]) if (MN[bm]) return [bm, MN[bm] + (m.endsWith('s') && m !== bm ? ' Có hậu tố S nên cập nhật cờ.' : '') + (CN[c] && base.replace(/s$/, '') === bm ? ` Chỉ chạy khi ${CN[c]}.` : '')];
  return [m, ''];
}
const vfmt = (v, addr) => addr || Q.hex || (v >>> 0) >= 0x08000000 ? '0x' + hx(v) : String(v >>> 0);
const asm = t => t.split(' @')[0].replace(/\s*<([^>+]+)(\+0x[0-9a-f]+)?>/, ' → $1').replace(/\s+/g, ' ');
function explain(ex, E) {
  if (ex.halt) return ['Dừng', 'Hết kịch bản.', ''];
  if (ex.irq) {
    const q = ex.irq;
    return [`Vào ngắt ${q.name}`, (ex.wake ? `CPU vừa ngủ ${Math.round(ex.slept / 100)} µs và được đánh thức. ` : '') + (q.tail ? `Nối đuôi: ngắt trước vừa xong mà ${q.name} đang chờ, nên CPU vào thẳng hàm phục vụ.` : `Phần cứng tự cất 8 thanh ghi xuống ngăn xếp và nhảy tới hàm ${q.name}_IRQHandler.`),
      `Địa chỉ hàm lấy từ bảng vector ở 0x${hx(0x08000000 + 4 * (16 + q.n))} = 0x${hx(q.vec)}. LR = 0x${hx(q.lr)} là mã EXC_RETURN, báo cho CPU biết lát nữa phải lấy lại 8 thanh ghi. Mất khoảng 12 chu kỳ.`];
  }
  const d = DIS.get(ex.pc); if (!d) return ['?', '', ''];
  const [m, base] = mnInfo(d[2]);
  const L = [];
  if (ex.skip) L.push('Điều kiện của khối IT sai nên lệnh bị bỏ qua.');
  if (ex.alu && !ex.skip) { const a = ex.alu; L.push(a.op === 'UMULL' ? `Bộ MAC: ${a.a >>> 0} × ${a.b >>> 0}, lấy 32 bit cao → ${RN[a.d]} = ${a.r >>> 0}.` : `ALU ${a.op}: ${vfmt(a.a)} và ${vfmt(a.b)} → ${a.d >= 0 ? RNL[a.d] + ' = ' : ''}${vfmt(a.r)}.`); }
  if (ex.mem && !ex.skip) { const k = ex.mem, s = symName(k.a); L.push(`${k.w ? 'Ghi' : 'Đọc'} ${k.sz} byte ${k.w ? 'vào' : 'từ'} ${s || '0x' + hx(k.a)}: giá trị ${k.v} (0x${hx(k.v, k.sz * 2)}).`); }
  if (ex.stk) L.push(ex.stk.push ? `Cất {${ex.stk.push.join(', ')}} lên ngăn xếp.` : `Lấy lại {${ex.stk.pop.join(', ')}}.`);
  if (ex.br && !ex.ret) L.push(ex.br.taken ? `Nhảy tới ${fnAt(ex.br.to) || symName(ex.br.to) || '0x' + hx(ex.br.to)}. Ống lệnh bị xả và nạp lại từ đích.` : 'Điều kiện sai nên không nhảy.');
  if (ex.ret) L.push(`Trở về từ ngắt ${ex.ret.name}${ex.ret.tail ? `, nối đuôi sang ${ex.ret.tail}` : ': CPU tự lấy lại 8 thanh ghi'}.`);
  if (ex.wfi) L.push(E.st.sleeping ? 'Không còn ngắt nào chờ: CPU đi ngủ.' : 'Có ngắt đang chờ nên không ngủ.');
  const src = FW.src[d[4]] && d[5] ? FW.src[d[4]][d[5] - 1].trim() : '';
  const fe = ex.txs.find(t => t.m === 'I');
  return [asm(d[2]), base + ' ' + (L[0] || ''), L.slice(1).join(' ') + ` Lệnh này thuộc hàm ${d[3]}()${src ? `, dòng C “${src}”` : ''}. Tốn ${ex.cy} chu kỳ${fe && /miss/.test(fe.note) ? ' (phải chờ Flash vì bộ đệm ART chưa có dòng lệnh này)' : ''}.`];
}

let prevR = null, curEx = null;
function goJ(j) {
  const S = Q.story; if (!S || !Q.cyc) return;
  if (j > 0) { S.seek(j - 1); prevR = S.E.st.R.slice(); }
  else prevR = null;
  curEx = S.seek(j).ex; Q.j = j; Q.T = Q.cyc.steps[j].t0;
}
function draw() {
  const c = Q.cyc; if (!c) return;
  if (!curEx || Q.story.pos !== Q.j) goJ(Q.j);
  const E = Q.story.E, R = E.st.R, ex = curEx, d = DIS.get(ex.pc);
  /* các chặng */
  const segs = c.segs.map((g, i) => [g, i]).filter(([g]) => g.fns), sj = c.steps[Q.j].seg;
  $('stg5').innerHTML = segs.map(([g, i]) => `<button data-i="${i}" class="${i === sj ? 'on' : ''}">${(Q.ST[g.id] || { t: g.id }).t}</button>`).join('');
  $('stg5').querySelectorAll('button').forEach(b => b.onclick = () => { Q.run = false; const t0 = c.segs[+b.dataset.i].t0; goJ(Q.stepAt(t0)); Q.render(); });
  let s = `<defs><marker id="ar5" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--acc)"/></marker></defs>`;
  /* thanh ghi */
  s += `<text x="10" y="24" class="rt5">Thanh ghi (16 × 32 bit)</text>`;
  for (let i = 0; i < 16; i++) {
    const x = 10 + (i % 4) * 100, y = 36 + Math.floor(i / 4) * 70, ch = prevR && prevR[i] !== R[i], adr = i >= 13;
    s += `<g class="rg${ch ? ' on' : ''}"><rect x="${x}" y="${y}" width="94" height="62" rx="8"/><text x="${x + 8}" y="${y + 18}" class="rn">${RNL[i]}</text><text x="${x + 8}" y="${y + 38}" class="rv">${vfmt(R[i], adr)}</text><text x="${x + 8}" y="${y + 54}" class="rr">${RROLE[i]}</text></g>`;
  }
  const fl = [['N', E.st.N, 'âm'], ['Z', E.st.Z, 'bằng 0'], ['C', E.st.C, 'nhớ'], ['V', E.st.V, 'tràn']];
  s += fl.map(([n, v, t], k) => `<g class="fg${v ? ' on' : ''}"><rect x="${10 + k * 60}" y="326" width="54" height="44" rx="8"/><text x="${37 + k * 60}" y="346" text-anchor="middle" class="rn">${n} = ${v}</text><text x="${37 + k * 60}" y="362" text-anchor="middle" class="rr">${t}</text></g>`).join('');
  s += `<text x="258" y="344" class="rr">${E.st.IPSR ? 'Chế độ Handler (đang trong ngắt ' + (IRQN[E.st.IPSR - 16] || '') + ')' : 'Chế độ Thread (chương trình chính)'}</text><text x="258" y="362" class="rr">PRIMASK = ${E.st.PM} ${E.st.PM ? '(đang chặn ngắt)' : ''}</text>`;
  /* ống lệnh */
  const n1 = d ? DIS.get(NEXT.get(ex.pc)) : null, n2 = n1 ? DIS.get(NEXT.get(n1[0])) : null, flushed = ex.br && ex.br.taken;
  s += `<text x="440" y="24" class="rt5">Ống lệnh 3 tầng</text>`;
  [['Nạp', flushed ? '(xả, nạp lại từ đích nhảy)' : n2 ? asm(n2[2]) : ''], ['Giải mã', flushed ? '(xả)' : n1 ? asm(n1[2]) : ''], ['Thực thi', ex.irq ? 'vào ngắt ' + ex.irq.name : d ? asm(d[2]) : '']].forEach(([t, v], k) => {
    s += `<g class="pp${k === 2 ? ' on' : ''}"><rect x="440" y="${36 + k * 54}" width="290" height="44" rx="8"/><text x="452" y="${63 + k * 54}" class="rn">${t}</text><text x="530" y="${63 + k * 54}" class="code5">${esc(v).slice(0, 30)}</text></g>`;
  });
  /* ALU / MAC */
  const a = ex.alu && !ex.skip ? ex.alu : null, mac = a && /MUL|MLA|MLS/.test(a.op);
  s += `<g class="pp${a ? ' on' : ''}"><rect x="440" y="206" width="290" height="88" rx="8"/><text x="452" y="230" class="rn">${mac ? 'Bộ nhân MAC' : 'ALU'}</text>` +
    (a ? `<text x="452" y="256" class="code5">${a.op}: ${vfmt(a.a)} , ${vfmt(a.b)}</text><text x="452" y="280" class="code5">→ ${a.d >= 0 ? RNL[a.d] + ' = ' : ''}${vfmt(a.r)}${a.sf ? '  (bật cờ)' : ''}</text>` : `<text x="452" y="262" class="rr">lệnh này không dùng ALU</text>`) + '</g>';
  s += `<text x="440" y="326" class="rr">Chu kỳ xung nhịp của lệnh: ${ex.irq ? 12 : ex.cy} · đã chạy ${Q.j}/${c.steps.length - 1} lệnh của chu kỳ</text>`;
  /* bộ nhớ */
  const k = ex.mem && !ex.skip ? ex.mem : null, rg = k ? region(k.a) : null;
  s += `<text x="770" y="24" class="rt5">Bộ nhớ và ngoại vi</text>`;
  [['flash', 'Flash', 'mã máy, LUT'], ['sram', 'SRAM', 'biến, bộ đệm, ngăn xếp'], ['per', 'Ngoại vi', 'TIM2, DMA, GPIO…']].forEach(([id, t, sub], i) => {
    const y = 36 + i * 96, on = rg === id;
    s += `<g class="mb${on ? ' on' : ''}" data-b="${id === 'per' ? (k && /DMA/.test(symName(k.a) || '') ? 'dma' : k && /GPIO/.test(symName(k.a) || '') ? 'gpio' : k && /TIM2/.test(symName(k.a) || '') ? 'tim' : 'dma') : id}" tabindex="0" role="button" aria-label="${t}: tìm hiểu"><rect x="770" y="${y}" width="220" height="84" rx="10"/><text x="784" y="${y + 24}" class="rn">${t}</text><text x="784" y="${y + 42}" class="rr">${sub}</text>` +
      (on ? `<text x="784" y="${y + 62}" class="code5">${k.w ? 'ghi' : 'đọc'} ${esc(symName(k.a) || '0x' + hx(k.a)).slice(0, 24)}</text><text x="784" y="${y + 78}" class="code5">= ${k.v}${Q.hex ? ' (0x' + hx(k.v, k.sz * 2) + ')' : ''}</text>` : id === 'flash' && !ex.irq ? `<text x="784" y="${y + 66}" class="rr">nạp lệnh qua I-bus</text>` : '') + '</g>';
    if (on) s += `<path d="M732 ${k.w ? 250 : y + 42}C752 ${k.w ? 250 : y + 42} 750 ${y + 42} 766 ${y + 42}" fill="none" stroke="var(--acc)" stroke-width="4" marker-end="url(#ar5)"/>`;
  });
  $('cpu5').innerHTML = s;
  Q.bindInfo($('cpu5'));
  /* mã C và mã máy */
  if (d) {
    const src = FW.src[d[4]] || [], ln = d[5] || 1, a0 = Math.max(1, ln - 4), a1 = Math.min(src.length, ln + 4);
    let h = ''; for (let i = a0; i <= a1; i++) h += `<div class="${i === ln ? 'cur' : ''}"><span class="ln">${i}</span>${esc(src[i - 1] || '')}</div>`;
    $('c5').innerHTML = h; $('c5h').textContent = `${d[4]} · hàm ${d[3]}()`;
    const ix = IDX.get(ex.pc); let g = '';
    for (let i = Math.max(0, ix - 4); i <= Math.min(FW.dis.length - 1, ix + 5); i++) { const x = FW.dis[i]; g += `<div class="${i === ix ? 'cur' : ''}"><span class="ln">${hx(x[0], 8).slice(4)}</span>${esc(asm(x[2]))}</div>`; }
    $('a5').innerHTML = g; $('a5h').textContent = 'mã máy Thumb-2 (địa chỉ trong Flash)';
  } else { $('c5').innerHTML = '<div class="cur">// phần cứng đang xử lý vào ngắt</div>'; $('a5').innerHTML = ''; $('c5h').textContent = 'vào ngắt'; $('a5h').textContent = ''; }
}
Q.L5 = {
  render: draw,
  say() { if (!Q.cyc || !curEx) return ['Đang chuẩn bị', 'Bộ giả lập đang chạy firmware tới đúng chu kỳ bạn đang xem.', '']; return explain(curEx, Q.story.E); },
  quiz() {
    const c = Q.cyc; if (!c) return '';
    const n = c.ninstr, crc = c.steps.filter(s => s.fn === 'qkd_crc8').length;
    return `<h3>Bạn có biết?</h3><p>Chu kỳ này CPU chạy <b>${n.toLocaleString('vi')}</b> lệnh máy, trong đó <b>${Q.fmt(100 * crc / Math.max(1, n), 0)} %</b> là để tính mã CRC8 cho các gói tin. Phần quyết định đèn (lượng tử hóa + LUT + đếm) chỉ khoảng 40 lệnh.</p><p class="note">Nút ⏭ đi từng lệnh. Bấm tên chặng ở trên để nhảy nhanh.</p>`;
  },
  fwd() { const c = Q.cyc; if (Q.j < c.steps.length - 1) { goJ(Q.j + 1); return true; } return false; },
  back() { if (Q.j > 0) { goJ(Q.j - 1); return true; } return false; },
  enter() { goJ(Q.stepAt(Q.T)); },
  leave() { curEx = null; },
  invalidate() { curEx = null; }
};
})();
