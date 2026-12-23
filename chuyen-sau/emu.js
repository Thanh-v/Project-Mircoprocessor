/* emu.js - Bo gia lap Cortex-M4 (Thumb-2) + ngoai vi STM32F411 cho QKD-3.
 * Chay ma may that (qkd3.elf) lay tu FW (fwdata.js). Thoi gian tinh theo xung nhip 100 MHz;
 * so xung moi lenh lay gan dung theo bang thoi gian lenh Cortex-M4 + wait state Flash/ART. */
(function (G) {
'use strict';
const HZ = 100e6, BYTE = 8681;                      /* 10 bit @ 115200 baud = 86.8 us */
const FB = 0x08000000, SB = 0x20000000, SN = 0x20000;
const IRQN = { 17: 'DMA1_Stream6', 28: 'TIM2', 16: 'DMA1_Stream5', 38: 'USART2' };
const RN = ['r0','r1','r2','r3','r4','r5','r6','r7','r8','r9','r10','r11','r12','sp','lr','pc'];
const crc8 = b => { let c = 0; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = c & 128 ? ((c << 1) ^ 7) & 255 : (c << 1) & 255; } return c; };
const frame = (t, seq, pl) => { const f = [0xA5, t, seq & 255, (seq >> 8) & 255, ...pl]; f.push(crc8(f.slice(1))); return f; };

function makeEmu(FW, opt) {
  opt = opt || {};
  const bin = typeof atob === 'function' ? atob(FW.flash) : Buffer.from(FW.flash, 'base64').toString('binary');
  const flash = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) flash[i] = bin.charCodeAt(i);
  const fnAt = opt.fnAt || (() => '');
  const sram = new Uint8Array(SN);
  let R, N, Z, C, V, IT, PM, IPSR, cyc, ic, sleeping, sleepCyc, ex, txs, dcache = new Map();
  let nv, per, tim, dma, usart, host, rxq, art, cnt, stackLab, lines, logs, ticks, lastTick, halted, pc0;

  /* ---------------- bo nho + bus ---------------- */
  const slaveOf = a => a < SB ? 'Flash' : a < SB + SN ? 'SRAM' : (a >= 0x40000000 && a < 0x40010000) ? 'APB1' : (a >= 0x40020000 && a < 0x40080000) ? 'AHB1' : a >= 0xE0000000 ? 'PPB' : '?';
  function log(m, a, sz, w, v, note) { cnt[m] = (cnt[m] || 0) + 1; const s = slaveOf(a); cnt['s' + s] = (cnt['s' + s] || 0) + 1; if (txs) txs.push({ m, a: a >>> 0, sz, w, v: v >>> 0, s, note: note || '' }); }
  function artLook(line, d) {                      /* ART: 64 dong lenh / 8 dong du lieu x 128 bit */
    const on = d ? per.acr & (1 << 10) : per.acr & (1 << 9), lat = per.acr & 7, L = d ? art.d : art.i, n = d ? 8 : 64;
    const k = L.indexOf(line);
    if (k >= 0) { L.splice(k, 1); L.push(line); d ? art.dh++ : art.ih++; return [0, 'ART hit']; }
    d ? art.dm++ : art.im++;
    if (on) { L.push(line); if (L.length > n) L.shift(); }
    return [lat, lat ? `ART miss +${lat} WS` : 'Flash 0 WS'];
  }
  const fl = o => o < flash.length ? flash[o] : 0xFF;
  function rdRaw(a, sz) {
    if (a < SB) { const o = a >= FB ? a - FB : a; return sz === 1 ? fl(o) : sz === 2 ? fl(o) | fl(o + 1) << 8 : (fl(o) | fl(o + 1) << 8 | fl(o + 2) << 16 | fl(o + 3) << 24) >>> 0; }
    if (a < SB + SN) { const o = a - SB; return sz === 1 ? sram[o] : sz === 2 ? sram[o] | sram[o + 1] << 8 : (sram[o] | sram[o + 1] << 8 | sram[o + 2] << 16 | sram[o + 3] << 24) >>> 0; }
    return pRead((a & ~3) >>> 0, sz, a) ;
  }
  function rd(a, sz, m) {
    a >>>= 0; let v, note = '', ws = 0;
    if (a < SB) { const r = artLook(a >>> 4, 1); ws = r[0]; note = r[1]; v = rdRaw(a, sz); log('D', a, sz, 0, v, note); }
    else if (a >= 0xE0000000) { v = pRead((a & ~3) >>> 0, sz, a); log('P', a, sz, 0, v); }
    else { v = rdRaw(a, sz); log(m || 'S', a, sz, 0, v); }
    ex.ws = (ex.ws || 0) + ws;
    return v;
  }
  function wrRaw(a, sz, v) {
    if (a >= SB && a < SB + SN) { const o = a - SB; sram[o] = v; if (sz > 1) sram[o + 1] = v >>> 8; if (sz > 2) { sram[o + 2] = v >>> 16; sram[o + 3] = v >>> 24; } return; }
    if (a >= 0x40000000) pWrite((a & ~3) >>> 0, sz, v, a);
  }
  function wr(a, sz, v, m) { a >>>= 0; v = sz === 1 ? v & 255 : sz === 2 ? v & 65535 : v >>> 0; wrRaw(a, sz, v); log(a >= 0xE0000000 ? 'P' : (m || 'S'), a, sz, 1, v); }
  function fetch16(a) { return rdRaw(a, 2); }

  /* ---------------- ngoai vi ---------------- */
  const reg = (o, k, d) => (o[k] === undefined ? d || 0 : o[k]);
  function timPeriod() { return (tim.psc + 1) * (tim.arr + 1); }
  function timCnt() { return tim.cr1 & 1 ? Math.floor((cyc - tim.base) / (tim.psc + 1)) % (tim.arr + 1) : tim.cnt0; }
  function pRead(a, sz, ab) {
    let v = 0;
    if (a >= 0x40023800 && a < 0x40023C00) v = reg(per.rcc, a - 0x40023800);
    else if (a === 0x40023C00) v = per.acr;
    else if ((a & 0xFFFFFC00) === 0x40020000 || (a & 0xFFFFFC00) === 0x40020400) {
      const g = a < 0x40020400 ? per.ga : per.gb, o = a & 0x3FF; v = o === 0x14 ? g.odr : o === 0x18 ? 0 : reg(g, o);
    } else if ((a & 0xFFFFFC00) === 0x40004400) {
      const o = a & 0x3FF;
      if (o === 0) v = usart.sr; else if (o === 4) { v = usart.dr; usart.sr &= ~0x20; } else v = reg(usart.r, o);
    } else if ((a & 0xFFFFFC00) === 0x40000000) {
      const o = a & 0x3FF;
      v = o === 0 ? tim.cr1 : o === 0xC ? tim.dier : o === 0x10 ? tim.sr : o === 0x24 ? timCnt() : o === 0x28 ? tim.pscS : o === 0x2C ? tim.arr : 0;
    } else if ((a & 0xFFFFFC00) === 0x40026000) {
      const o = a & 0x3FF;
      if (o === 0) v = dma.lisr; else if (o === 4) v = dma.hisr; else if (o >= 0x10) { const s = dma.s[Math.floor((o - 0x10) / 0x18)], k = (o - 0x10) % 0x18; v = s ? [s.cr, s.ndtr, s.par, s.m0ar, 0, 0][k / 4] : 0; }
    } else if (a >= 0xE000E100 && a < 0xE000E500) v = nvRead(a, sz, ab);
    else if (a === 0xE0001000) v = per.dwtc;
    else if (a === 0xE0001004) v = per.dwtc & 1 ? (cyc - per.cycBase) >>> 0 : per.cycHold;
    else if (a === 0xE000EDFC) v = per.demcr;
    if (sz < 4 && ab !== a) v = v >>> ((ab - a) * 8);
    return sz === 1 ? v & 255 : sz === 2 ? v & 65535 : v >>> 0;
  }
  function pWrite(a, sz, v, ab) {
    if (a >= 0x40023800 && a < 0x40023C00) per.rcc[a - 0x40023800] = v;
    else if (a === 0x40023C00) per.acr = v;
    else if ((a & 0xFFFFFC00) === 0x40020000 || (a & 0xFFFFFC00) === 0x40020400) {
      const g = a < 0x40020400 ? per.ga : per.gb, o = a & 0x3FF;
      if (o === 0x18) { g.odr = (g.odr | (v & 0xFFFF)) & ~(v >>> 16); per.gpioEv++; } else if (o === 0x14) g.odr = v & 0xFFFF; else g[o] = v;
    } else if ((a & 0xFFFFFC00) === 0x40004400) {
      const o = a & 0x3FF; if (o === 4) txByte(v & 255); else if (o === 0) usart.sr &= v | ~0x60; else usart.r[o] = v;
    } else if ((a & 0xFFFFFC00) === 0x40000000) {
      const o = a & 0x3FF;
      if (o === 0) { const was = tim.cr1 & 1; tim.cr1 = v; if (!was && v & 1) { tim.base = cyc - tim.cnt0 * (tim.psc + 1); tim.next = tim.base + timPeriod(); } }
      else if (o === 0xC) tim.dier = v;
      else if (o === 0x10) tim.sr &= v;
      else if (o === 0x14 && v & 1) { tim.psc = tim.pscS; tim.cnt0 = 0; tim.base = cyc; tim.next = cyc + timPeriod(); tim.sr |= 1; }
      else if (o === 0x24) { tim.cnt0 = v; tim.base = cyc - v * (tim.psc + 1); tim.next = tim.base + timPeriod(); }
      else if (o === 0x28) tim.pscS = v & 0xFFFF;
      else if (o === 0x2C) { tim.arr = v; tim.next = tim.base + timPeriod(); while (tim.next <= cyc) tim.next += timPeriod(); }
    } else if ((a & 0xFFFFFC00) === 0x40026000) {
      const o = a & 0x3FF;
      if (o === 8) dma.lisr &= ~v; else if (o === 0xC) dma.hisr &= ~v;
      else if (o >= 0x10) {
        const x = Math.floor((o - 0x10) / 0x18), k = (o - 0x10) % 0x18, s = dma.s[x]; if (!s) return;
        if (k === 0) { const was = s.cr & 1; s.cr = v; if (!was && v & 1) { s.n0 = s.ndtr; s.done = 0; if (x === 6) s.next = cyc + 4; } if (!(v & 1)) s.next = Infinity; }
        else if (k === 4) s.ndtr = v & 0xFFFF; else if (k === 8) s.par = v; else if (k === 12) s.m0ar = v;
      }
    } else if (a >= 0xE000E100 && a < 0xE000E500) nvWrite(a, sz, v, ab);
    else if (a === 0xE0001000) { if (!(per.dwtc & 1) && v & 1) per.cycBase = cyc - per.cycHold; if (per.dwtc & 1 && !(v & 1)) per.cycHold = (cyc - per.cycBase) >>> 0; per.dwtc = v; }
    else if (a === 0xE0001004) { per.cycHold = v; per.cycBase = cyc - v; }
    else if (a === 0xE000EDFC) per.demcr = v;
  }
  function nvRead(a, sz, ab) {
    const b = Math.floor(((a - 0xE000E100) % 0x80) / 4) * 32, grp = Math.floor((a - 0xE000E100) / 0x80), arr = [nv.en, nv.en, nv.pend, nv.pend, nv.act][grp];
    if (a >= 0xE000E400) { let v = 0; for (let i = 0; i < 4; i++) v |= nv.pri[a - 0xE000E400 + i] << (8 * i); return v; }
    let v = 0; if (arr) for (let i = 0; i < 32; i++) if (arr[b + i]) v |= 1 << i; return v >>> 0;
  }
  function nvWrite(a, sz, v, ab) {
    if (a >= 0xE000E400) { const o = ab - 0xE000E400; for (let i = 0; i < sz; i++) nv.pri[o + i] = (v >>> (8 * i)) & 0xF0; return; }
    const grp = Math.floor((a - 0xE000E100) / 0x80), b = Math.floor(((a - 0xE000E100) % 0x80) / 4) * 32;
    for (let i = 0; i < 32; i++) if (v >>> i & 1) { if (grp === 0) nv.en[b + i] = 1; else if (grp === 1) nv.en[b + i] = 0; else if (grp === 2) nv.pend[b + i] = 1; else if (grp === 3) nv.pend[b + i] = 0; }
  }
  function txByte(b) {                              /* USART2_DR <- byte: ra duong TX */
    lines.tx.push({ t: cyc, b }); usart.txn++;
    const p = usart.pp; p.push(b);
    if (p.length === 1 && b !== 0xA5) p.length = 0;
    if (p.length >= 2) {
      const n = { 0x81: 2, 0x82: 8, 0x83: 16 }[p[1]];
      if (n === undefined) p.length = 0;
      else if (p.length === 5 + n) {
        const ok = crc8(p.slice(1, 4 + n)) === p[4 + n], d = p.slice(4, 4 + n);
        if (p[1] === 0x82) logs.push({ t: cyc, tick: p[2] | p[3] << 8, seq: d[0] | d[1] << 8, q: d[2], fl: d[3], cnt: d[4], err: d[5], cy: d[6] | d[7] << 8, ok });
        else if (p[1] === 0x81) logs.push({ t: cyc, ack: d[0], st: d[1], ok });
        p.length = 0;
      }
    }
  }

  /* ---------------- su kien thoi gian ---------------- */
  function hostFrame() {                            /* PC gui 1 khung theo lich */
    let bytes, info;
    if (!host.resetSent) { bytes = frame(3, 0, []); info = { k: 'RESET' }; host.resetSent = 1; host.nextT = 200000; }
    else {
      const i = host.idx;
      let s = host.log[i];
      if (s === undefined) { s = opt.sample ? opt.sample(i) : null; if (s === undefined) { host.nextT = Infinity; return; } host.log[i] = s; }
      host.idx++; host.nextT = host.idx * 1e6 + 200000;
      if (!s || s.x === null) { lines.rx.push({ t: cyc, miss: 1, i }); return; }
      const x = Math.min(10000, s.x | 0);
      bytes = frame(1, i & 65535, [x & 255, x >> 8]); if (s.bad) bytes[4] ^= 0x5A; info = { k: 'SAMPLE', i, x, bad: !!s.bad };
    }
    bytes.forEach((b, k) => rxq.push({ t: cyc + 20 + (k + 1) * BYTE, b, k, n: bytes.length, info }));
  }
  function rxEvent(e) {                             /* byte vao USART2_DR; DMA1 Stream5 rut ra SRAM */
    if (usart.sr & 0x20) usart.ore++;
    usart.dr = e.b; usart.sr |= 0x20; lines.rx.push({ t: e.t, b: e.b, k: e.k, n: e.n, info: e.info });
    const s = dma.s[5];
    if (s.cr & 1 && reg(usart.r, 0x14) & 0x40) {
      const off = s.n0 - s.ndtr, ad = s.m0ar + off;
      usart.sr &= ~0x20; log('DP', 0x40004404, 1, 0, e.b, 'DMA1 cổng ngoại vi đọc USART2_DR');
      wrRaw(ad, 1, e.b); log('DM', ad, 1, 1, e.b, 'DMA1 cổng bộ nhớ ghi SRAM');
      s.ndtr--; if (s.ndtr === 0) { s.ndtr = s.n0; dma.hisr |= 1 << 11; }
    }
  }
  function dmaTx() {
    const s = dma.s[6], ad = s.m0ar + (s.n0 - s.ndtr), b = rdRaw(ad, 1);
    log('DM', ad, 1, 0, b, 'DMA1 cổng bộ nhớ đọc SRAM'); log('DP', 0x40004404, 1, 1, b, 'DMA1 cổng ngoại vi ghi USART2_DR');
    txByte(b); s.done++; s.ndtr--;
    if (s.ndtr === 0) { s.cr &= ~1; s.next = Infinity; dma.hisr |= 1 << 21; if (s.cr & 0x10) nv.pend[17] = 1; }
    else s.next = cyc + (s.done < 2 ? 4 : BYTE);
  }
  function timUpdate() {
    tim.sr |= 1; if (tim.dier & 1) nv.pend[28] = 1;
    tim.next += timPeriod();
    const k = { ...cnt }, d = {}; for (const x in k) d[x] = k[x] - (lastTick.c[x] || 0);
    ticks.push({ t: cyc, ic: ic - lastTick.ic, sl: sleepCyc - lastTick.sl, cy: cyc - lastTick.cyc, d });
    lastTick = { ic, sl: sleepCyc, cyc, c: k };
  }
  function nextEv() { return Math.min(host.nextT, rxq.length ? rxq[0].t : Infinity, tim.cr1 & 1 ? tim.next : Infinity, dma.s[6].next); }
  function events(upto) {
    for (;;) {
      const t = nextEv(); if (t > upto) return;
      const c0 = cyc; cyc = Math.max(cyc, t);
      if (t === host.nextT) hostFrame();
      else if (rxq.length && t === rxq[0].t) rxEvent(rxq.shift());
      else if (tim.cr1 & 1 && t === tim.next) timUpdate();
      else if (t === dma.s[6].next) dmaTx();
      cyc = Math.max(c0, cyc);
    }
  }

  /* ---------------- ngoai le / NVIC ---------------- */
  function execPri() { let p = 256; for (let i = 0; i < 96; i++) if (nv.act[i]) p = Math.min(p, nv.pri[i]); return p; }
  function eligible() {
    if (PM) return -1;
    const ep = execPri(); let best = -1;
    for (let i = 0; i < 96; i++) if (nv.en[i] && nv.pend[i] && nv.pri[i] < ep && (best < 0 || nv.pri[i] < nv.pri[best])) best = i;
    return best;
  }
  function anyPending() { for (let i = 0; i < 96; i++) if (nv.en[i] && nv.pend[i]) return true; return false; }
  const xpsr = () => ((N << 31) | (Z << 30) | (C << 29) | (V << 28) | (1 << 24) | ((IT & 3) << 25) | ((IT >> 2) << 10) | IPSR) >>> 0;
  function enter(n, tail) {
    const vec = rdRaw(FB + 4 * (16 + n), 4);
    log('I', FB + 4 * (16 + n), 4, 0, vec, 'đọc vector ngắt');
    if (!tail) {
      let sp = R[13], al = 0; if (sp & 4) { sp -= 4; al = 1; }
      sp -= 32; const fr = [R[0], R[1], R[2], R[3], R[12], R[14], R[15], xpsr() | (al << 9)];
      const nm = ['R0', 'R1', 'R2', 'R3', 'R12', 'LR', 'PC trở về', 'xPSR'];
      fr.forEach((v, k) => { wr(sp + 4 * k, 4, v); stackLab[sp + 4 * k] = 'khung ngắt ' + IRQN[n] + ': ' + nm[k]; });
      R[13] = sp >>> 0; R[14] = IPSR ? 0xFFFFFFF1 : 0xFFFFFFF9; cyc += 12;
    } else cyc += 6;
    nv.pend[n] = 0; nv.act[n] = 1; IPSR = 16 + n; IT = 0; R[15] = vec & ~1; cnt.irq = (cnt.irq || 0) + 1;
    ex.irq = { n, name: IRQN[n] || 'IRQ' + n, tail: !!tail, vec: vec & ~1, lr: R[14], sp: R[13] };
  }
  function excReturn(v) {
    const n = IPSR - 16; nv.act[n] = 0; ex.ret = { n, name: IRQN[n], v };
    const e = eligible();
    if (e >= 0) { enter(e, true); R[14] = v; ex.irq.lr = v; ex.ret.tail = IRQN[e]; return; }
    const sp = R[13], fr = []; for (let k = 0; k < 8; k++) fr.push(rd(sp + 4 * k, 4));
    [0, 1, 2, 3, 12, 14, 15].forEach((r, k) => { R[r] = fr[k]; }); R[15] &= ~1;
    const p = fr[7]; N = p >>> 31; Z = p >>> 30 & 1; C = p >>> 29 & 1; V = p >>> 28 & 1; IPSR = p & 0x1FF; IT = ((p >>> 25) & 3) | (((p >>> 10) & 0x3F) << 2);
    R[13] = (sp + 32 + (p & 0x200 ? 4 : 0)) >>> 0; cyc += 10;
  }
  function bxWrite(v) { v >>>= 0; if (IPSR && (v >>> 28) === 0xF) { excReturn(v); return; } R[15] = v & ~1; }

  /* ---------------- ALU ---------------- */
  function addc(a, b, ci) { const s = a + b + ci, r = s >>> 0; return [r, s > 0xFFFFFFFF ? 1 : 0, ((~(a ^ b) & (a ^ r)) >>> 31) & 1]; }
  function shc(v, t, n, ci) {                       /* Shift_C: 0 LSL 1 LSR 2 ASR 3 ROR 4 RRX */
    if (t === 4) return [((ci << 31) | (v >>> 1)) >>> 0, v & 1];
    if (n === 0) return [v >>> 0, ci];
    if (t === 0) return n >= 32 ? [0, n === 32 ? v & 1 : 0] : [(v << n) >>> 0, (v >>> (32 - n)) & 1];
    if (t === 1) return n >= 32 ? [0, n === 32 ? v >>> 31 : 0] : [v >>> n, (v >>> (n - 1)) & 1];
    if (t === 2) return n >= 32 ? [(v >> 31) >>> 0, v >>> 31] : [(v >> n) >>> 0, (v >> (n - 1)) & 1];
    n %= 32; const r = n ? ((v >>> n) | (v << (32 - n))) >>> 0 : v >>> 0; return [r, r >>> 31];
  }
  const decSh = (t, i) => t === 0 ? [0, i] : t === 1 ? [1, i || 32] : t === 2 ? [2, i || 32] : i ? [3, i] : [4, 1];
  const SHN = ['LSL', 'LSR', 'ASR', 'ROR', 'RRX'];
  function expImm(i12) {
    const b = i12 & 255;
    if (!(i12 >> 10)) { const t = (i12 >> 8) & 3; return [[b, (b << 16 | b) >>> 0, (b << 24 | b << 8) >>> 0, (b * 0x01010101) >>> 0][t], C]; }
    const u = 0x80 | (i12 & 0x7F), r = (i12 >> 7) & 31, v = ((u >>> r) | (u << (32 - r))) >>> 0; return [v, v >>> 31];
  }
  const nz = r => { N = r >>> 31; Z = r === 0 ? 1 : 0; };
  function cond(c) {
    switch (c) { case 0: return Z; case 1: return !Z; case 2: return C; case 3: return !C; case 4: return N; case 5: return !N; case 6: return V; case 7: return !V;
      case 8: return C && !Z; case 9: return !C || Z; case 10: return N === V; case 11: return N !== V; case 12: return !Z && N === V; case 13: return Z || N !== V; default: return true; }
  }
  /* phep toan xu ly du lieu chung (dung cho 16 va 32 bit) */
  function dp(op, d, a, b, sf, sc) {               /* op: AND BIC ORR ORN EOR ADD ADC SBC SUB RSB MOV MVN TST TEQ CMP CMN */
    let r, c = sc === undefined ? C : sc, v = V, w = true;
    switch (op) {
      case 'AND': r = (a & b) >>> 0; break; case 'TST': r = (a & b) >>> 0; w = false; break;
      case 'BIC': r = (a & ~b) >>> 0; break; case 'ORR': r = (a | b) >>> 0; break; case 'ORN': r = (a | ~b) >>> 0; break;
      case 'EOR': r = (a ^ b) >>> 0; break; case 'TEQ': r = (a ^ b) >>> 0; w = false; break;
      case 'MOV': r = b >>> 0; break; case 'MVN': r = (~b) >>> 0; break;
      case 'ADD': [r, c, v] = addc(a, b, 0); break; case 'CMN': [r, c, v] = addc(a, b, 0); w = false; break;
      case 'ADC': [r, c, v] = addc(a, b, C); break; case 'SBC': [r, c, v] = addc(a, (~b) >>> 0, C); break;
      case 'SUB': [r, c, v] = addc(a, (~b) >>> 0, 1); break; case 'CMP': [r, c, v] = addc(a, (~b) >>> 0, 1); w = false; break;
      case 'RSB': [r, c, v] = addc(b, (~a) >>> 0, 1); break;
    }
    if (w) { if (d === 15) bxWrite(r); else R[d] = r; }
    if (sf || !w) { nz(r); C = c; if (/ADD|ADC|SBC|SUB|RSB|CMP|CMN/.test(op)) V = v; }
    ex.alu = { op, a: a >>> 0, b: b >>> 0, r, sf: !!(sf || !w), d: w ? d : -1 };
    return r;
  }

  /* ---------------- giai ma + thuc thi ---------------- */
  const inIT = () => (IT & 15) !== 0;
  function decode(pc) {
    const h = fetch16(pc);
    if ((h >>> 11) >= 0x1D) return dec32(h, fetch16(pc + 2), pc);
    return dec16(h, pc);
  }
  function sx(v, b) { return (v << (32 - b)) >> (32 - b); }
  const ld = (rt, a, sz, sg) => { let v = rd(a, sz); if (sg) v = sz === 1 ? sx(v, 8) >>> 0 : sx(v, 16) >>> 0; ex.mem = { a: a >>> 0, sz, w: 0, v, rt }; if (rt === 15) bxWrite(v); else R[rt] = v; };
  const st = (rt, a, sz) => { const v = R[rt]; wr(a, sz, v); ex.mem = { a: a >>> 0, sz, w: 1, v: sz === 1 ? v & 255 : sz === 2 ? v & 65535 : v, rt }; if (((a >>> 0) & 0xFFFFF000) >= 0x2001F000) stackLab[a >>> 0] = 'biến cục bộ · ' + fnAt(pc0); };
  const PC4 = pc => (pc + 4) >>> 0, AL = pc => ((pc + 4) & ~3) >>> 0;
  function br(t) { ex.br = { to: t >>> 0, taken: 1 }; R[15] = t >>> 0; }
  function pushList(list, sp) {
    const regs = []; for (let i = 0; i < 16; i++) if (list >> i & 1) regs.push(i);
    let a = (sp - 4 * regs.length) >>> 0; const base = a;
    for (const r of regs) { wr(a, 4, R[r]); stackLab[a] = 'PUSH ' + RN[r] + ' · ' + fnAt(pc0); a += 4; }
    ex.stk = { push: regs.map(r => RN[r]), sp: base }; return [base, regs.length];
  }
  function popList(list, sp) {
    const regs = []; for (let i = 0; i < 16; i++) if (list >> i & 1) regs.push(i);
    let a = sp >>> 0, pcv = null;
    for (const r of regs) { const v = rd(a, 4); if (r === 15) pcv = v; else R[r] = v; a += 4; }
    ex.stk = { pop: regs.map(r => RN[r]), sp: a >>> 0 };
    return [a >>> 0, regs.length, pcv];
  }
  function dec16(h, pc) {
    const o5 = h >>> 11, rd3 = h & 7, rn3 = (h >> 3) & 7;
    let f, c = 1;
    if (o5 < 3) { const t = o5, i = (h >> 6) & 31, [ty, n] = decSh(t, i);
      f = () => { const [r, cc] = shc(R[rn3], ty, n, C); R[rd3] = r; if (!inIT()) { nz(r); C = cc; } ex.alu = { op: SHN[ty], a: R[rn3], b: n, r, sf: !inIT(), d: rd3, sh: 1 }; }; }
    else if (o5 === 3) { const im = (h >> 10) & 1, sub = (h >> 9) & 1, m = (h >> 6) & 7;
      f = () => dp(sub ? 'SUB' : 'ADD', rd3, R[rn3], im ? m : R[m], !inIT()); }
    else if (o5 < 8) { const op = (h >> 11) & 3, d = (h >> 8) & 7, i8 = h & 255;
      f = () => dp(['MOV', 'CMP', 'ADD', 'SUB'][op], d, R[d], i8, !inIT()); }
    else if ((h >> 10) === 0x10) { const op = (h >> 6) & 15, d = rd3, m = rn3;
      f = () => {
        const a = R[d], b = R[m], sf = !inIT();
        switch (op) {
          case 0: dp('AND', d, a, b, sf); break; case 1: dp('EOR', d, a, b, sf); break;
          case 2: case 3: case 4: case 7: { const ty = [0, 0, 0, 1, 2, 0, 0, 3][op], [r, cc] = shc(a, ty, b & 255, C); R[d] = r; if (sf) { nz(r); C = cc; } ex.alu = { op: SHN[ty], a, b: b & 255, r, sf, d, sh: 1 }; break; }
          case 5: dp('ADC', d, a, b, sf); break; case 6: dp('SBC', d, a, b, sf); break;
          case 8: dp('TST', d, a, b); break; case 9: dp('RSB', d, b, 0, sf); break;
          case 10: dp('CMP', d, a, b); break; case 11: dp('CMN', d, a, b); break;
          case 12: dp('ORR', d, a, b, sf); break;
          case 13: { const r = Math.imul(a, b) >>> 0; R[d] = r; if (sf) nz(r); ex.alu = { op: 'MUL', a, b, r, sf, d, mul: 1 }; break; }
          case 14: dp('BIC', d, a, b, sf); break; case 15: dp('MVN', d, 0, b, sf); break;
        } }; }
    else if ((h >> 10) === 0x11) { const op = (h >> 8) & 3, d = (h & 7) | ((h >> 4) & 8), m = (h >> 3) & 15;
      if (op === 0) f = () => { const r = (R[d] + (m === 15 ? PC4(pc) : R[m])) >>> 0; if (d === 15) { bxWrite(r); c = 3; } else R[d] = r; ex.alu = { op: 'ADD', a: R[d], b: R[m], r, d }; };
      else if (op === 1) f = () => dp('CMP', d, R[d], R[m]);
      else if (op === 2) f = () => { const v = m === 15 ? PC4(pc) : R[m]; if (d === 15) { bxWrite(v); c = 3; } else R[d] = v; ex.alu = { op: 'MOV', a: 0, b: v, r: v, d }; };
      else { const L = (h >> 7) & 1; f = () => { const t = R[m]; if (L) R[14] = (pc + 2) | 1; bxWrite(t); ex.br = { to: R[15], taken: 1, link: L, ret: t >>> 0 }; c = 3; }; } }
    else if ((h >> 11) === 9) { const d = (h >> 8) & 7, i = (h & 255) * 4; f = () => { ld(d, AL(pc) + i, 4); c = 2; }; }
    else if ((h >> 12) === 5) { const op = (h >> 9) & 7, m = (h >> 6) & 7;
      f = () => { const a = (R[rn3] + R[m]) >>> 0; c = 2;
        switch (op) { case 0: st(rd3, a, 4); break; case 1: st(rd3, a, 2); break; case 2: st(rd3, a, 1); break; case 3: ld(rd3, a, 1, 1); break;
          case 4: ld(rd3, a, 4); break; case 5: ld(rd3, a, 2); break; case 6: ld(rd3, a, 1); break; case 7: ld(rd3, a, 2, 1); break; } }; }
    else if ((h >> 13) === 3) { const B = (h >> 12) & 1, L = (h >> 11) & 1, i = (h >> 6) & 31, sz = B ? 1 : 4;
      f = () => { const a = (R[rn3] + i * sz) >>> 0; c = 2; L ? ld(rd3, a, sz) : st(rd3, a, sz); }; }
    else if ((h >> 12) === 8) { const L = (h >> 11) & 1, i = ((h >> 6) & 31) * 2; f = () => { const a = (R[rn3] + i) >>> 0; c = 2; L ? ld(rd3, a, 2) : st(rd3, a, 2); }; }
    else if ((h >> 12) === 9) { const L = (h >> 11) & 1, d = (h >> 8) & 7, i = (h & 255) * 4; f = () => { const a = (R[13] + i) >>> 0; c = 2; L ? ld(d, a, 4) : st(d, a, 4); }; }
    else if ((h >> 11) === 0x14) { const d = (h >> 8) & 7, i = (h & 255) * 4; f = () => { R[d] = (AL(pc) + i) >>> 0; }; }
    else if ((h >> 11) === 0x15) { const d = (h >> 8) & 7, i = (h & 255) * 4; f = () => { R[d] = (R[13] + i) >>> 0; ex.alu = { op: 'ADD', a: R[13], b: i, r: R[d], d }; }; }
    else if ((h >> 12) === 0xB) {
      if ((h & 0xFF00) === 0xB000) { const sub = (h >> 7) & 1, i = (h & 127) * 4; f = () => { const a = R[13]; R[13] = (sub ? a - i : a + i) >>> 0; ex.alu = { op: sub ? 'SUB' : 'ADD', a, b: i, r: R[13], d: 13 }; }; }
      else if ((h & 0xF500) === 0xB100) { const nz_ = (h >> 11) & 1, i = (((h >> 9) & 1) << 6) | (((h >> 3) & 31) << 1), n = h & 7;
        f = () => { const z = R[n] === 0; if (z !== !!nz_) { br(PC4(pc) + i); c = 3; } else ex.br = { to: PC4(pc) + i, taken: 0 }; }; }
      else if ((h & 0xFF00) === 0xB200) { const op = (h >> 6) & 3, m = rn3;
        f = () => { const a = R[m]; R[rd3] = [sx(a, 16) >>> 0, sx(a, 8) >>> 0, a & 0xFFFF, a & 255][op]; ex.alu = { op: ['SXTH', 'SXTB', 'UXTH', 'UXTB'][op], a, b: 0, r: R[rd3], d: rd3 }; }; }
      else if ((h & 0xFE00) === 0xB400) { const list = (h & 255) | ((h >> 8 & 1) << 14);
        f = () => { const [b, n] = pushList(list, R[13]); R[13] = b; c = 1 + n; }; }
      else if ((h & 0xFE00) === 0xBC00) { const list = (h & 255) | ((h >> 8 & 1) << 15);
        f = () => { const [a, n, pcv] = popList(list, R[13]); R[13] = a; c = 1 + n; if (pcv !== null) { bxWrite(pcv); c += 2; ex.br = { to: R[15], taken: 1, pop: 1 }; } }; }
      else if ((h & 0xFFEF) === 0xB662) { const dis = (h >> 4) & 1; f = () => { PM = dis; ex.cps = dis; }; }
      else if ((h & 0xFF00) === 0xBF00) {
        if (h & 15) { const v = h & 255; f = () => { IT = v; ex.it = v; }; return { sz: 2, f: () => { f(); return 1; }, it: 1 }; }
        const k = (h >> 4) & 15; f = k === 3 ? () => { ex.wfi = 1; } : () => {};
      } else f = null;
    }
    else if ((h >> 12) === 0xC) { const L = (h >> 11) & 1, n = (h >> 8) & 7, list = h & 255;
      f = () => { let a = R[n]; const regs = []; for (let i = 0; i < 8; i++) if (list >> i & 1) regs.push(i);
        for (const r of regs) { L ? (R[r] = rd(a, 4)) : wr(a, 4, R[r]); a += 4; } if (!(L && list >> n & 1)) R[n] = a >>> 0; c = 1 + regs.length; }; }
    else if ((h >> 12) === 0xD) { const cd = (h >> 8) & 15, i = sx(h & 255, 8) * 2;
      f = () => { if (cond(cd)) { br(PC4(pc) + i); c = 3; } else ex.br = { to: (PC4(pc) + i) >>> 0, taken: 0, cond: cd }; }; }
    else if ((h >> 11) === 0x1C) { const i = sx(h & 0x7FF, 11) * 2; f = () => { br(PC4(pc) + i); c = 3; }; }
    if (!f) throw new Error('Lệnh 16-bit chưa hỗ trợ ' + h.toString(16) + ' @' + pc.toString(16));
    return { sz: 2, f: () => { c = 1; f(); return c; } };
  }
  function dec32(h1, h2, pc) {
    let f, c = 1;
    if ((h1 & 0xFE00) === 0xE800 && !(h1 & 0x40)) {        /* LDM/STM */
      const op = (h1 >> 7) & 3, W = (h1 >> 5) & 1, L = (h1 >> 4) & 1, n = h1 & 15, list = h2;
      f = () => {
        if (op === 2 && !L) { const [b, k] = pushList(list, R[n]); if (W) R[n] = b; c = 1 + k; }
        else if (op === 1 && L) { const [a, k, pcv] = popList(list, R[n]); if (W && !(list >> n & 1)) R[n] = a; c = 1 + k; if (pcv !== null) { bxWrite(pcv); c += 2; } }
        else if (op === 1 && !L) { let a = R[n]; for (let i = 0; i < 16; i++) if (list >> i & 1) { wr(a, 4, R[i]); a += 4; } if (W) R[n] = a >>> 0; }
        else throw new Error('LDMDB');
      };
    } else if ((h1 & 0xFFF0) === 0xE8D0 && (h2 & 0xFFE0) === 0xF000) {   /* TBB/TBH */
      const n = h1 & 15, m = h2 & 15, H = (h2 >> 4) & 1;
      f = () => { const base = n === 15 ? PC4(pc) : R[n]; const off = H ? rd(base + 2 * R[m], 2) : rd(base + R[m], 1); br(PC4(pc) + 2 * off); c = 4; ex.tb = { idx: R[m], off }; };
    } else if ((h1 & 0xFE00) === 0xEA00) {                   /* xu ly du lieu, thanh ghi dich */
      const op = (h1 >> 5) & 15, S = (h1 >> 4) & 1, n = h1 & 15, d = (h2 >> 8) & 15, m = h2 & 15, [ty, am] = decSh((h2 >> 4) & 3, ((h2 >> 12) & 7) << 2 | ((h2 >> 6) & 3));
      const nm = { 0: d === 15 && S ? 'TST' : 'AND', 1: 'BIC', 2: n === 15 ? 'MOV' : 'ORR', 3: n === 15 ? 'MVN' : 'ORN', 4: d === 15 && S ? 'TEQ' : 'EOR', 8: d === 15 && S ? 'CMN' : 'ADD', 10: 'ADC', 11: 'SBC', 13: d === 15 && S ? 'CMP' : 'SUB', 14: 'RSB' }[op];
      f = () => { const [b, sc] = shc(R[m], ty, am, C); dp(nm, d, n === 15 ? 0 : R[n], b, S, sc); if (am && !(ty === 0 && am === 0)) ex.alu.sh = SHN[ty] + ' #' + am; };
    } else if ((h1 >> 11) === 0x1E && !(h2 & 0x8000)) {
      const i = (h1 >> 10) & 1, d = (h2 >> 8) & 15, n = h1 & 15, i12 = (i << 11) | (((h2 >> 12) & 7) << 8) | (h2 & 255);
      if (!(h1 & 0x200)) {                                   /* immediate da sua */
        const op = (h1 >> 5) & 15, S = (h1 >> 4) & 1;
        const nm = { 0: d === 15 && S ? 'TST' : 'AND', 1: 'BIC', 2: n === 15 ? 'MOV' : 'ORR', 3: n === 15 ? 'MVN' : 'ORN', 4: d === 15 && S ? 'TEQ' : 'EOR', 8: d === 15 && S ? 'CMN' : 'ADD', 10: 'ADC', 11: 'SBC', 13: d === 15 && S ? 'CMP' : 'SUB', 14: 'RSB' }[op];
        f = () => { const [im, cc] = expImm(i12); dp(nm, d, n === 15 ? 0 : R[n], im, S, cc); };
      } else {                                               /* immediate nhi phan thuan */
        const op = (h1 >> 4) & 31;
        if (op === 0) f = () => dp('ADD', d, n === 15 ? AL(pc) : R[n], i12, 0);
        else if (op === 10) f = () => dp('SUB', d, n === 15 ? AL(pc) : R[n], i12, 0);
        else if (op === 4) { const v = ((h1 & 15) << 12) | i12; f = () => { R[d] = v; ex.alu = { op: 'MOVW', a: 0, b: v, r: v, d }; }; }
        else if (op === 12) { const v = ((h1 & 15) << 12) | i12; f = () => { R[d] = ((R[d] & 0xFFFF) | (v << 16)) >>> 0; ex.alu = { op: 'MOVT', a: 0, b: v, r: R[d], d }; }; }
      }
    } else if ((h1 >> 11) === 0x1E && (h2 & 0x8000)) {       /* re nhanh */
      const op1 = (h2 >> 12) & 7, S = (h1 >> 10) & 1, J1 = (h2 >> 13) & 1, J2 = (h2 >> 11) & 1;
      if (!(op1 & 5)) { const cd = (h1 >> 6) & 15; if ((cd & 14) !== 14) { const im = sx((S << 20) | (J2 << 19) | (J1 << 18) | ((h1 & 63) << 12) | ((h2 & 0x7FF) << 1), 21);
          f = () => { if (cond(cd)) { br(PC4(pc) + im); c = 3; } else ex.br = { to: (PC4(pc) + im) >>> 0, taken: 0, cond: cd }; }; } }
      else { const I1 = (~(J1 ^ S)) & 1, I2 = (~(J2 ^ S)) & 1, im = sx((S << 24) | (I1 << 23) | (I2 << 22) | ((h1 & 0x3FF) << 12) | ((h2 & 0x7FF) << 1), 25);
        if (op1 & 4) f = () => { R[14] = (pc + 4) | 1; br(PC4(pc) + im); ex.br.link = 1; c = 4; };
        else f = () => { br(PC4(pc) + im); c = 3; }; }
    } else if ((h1 & 0xFE00) === 0xF800) {                   /* nap/cat don */
      const S = (h1 >> 8) & 1, A = (h1 >> 7) & 1, sz = [1, 2, 4, 4][(h1 >> 5) & 3], L = (h1 >> 4) & 1, n = h1 & 15, t = (h2 >> 12) & 15;
      const go = a => { c = 2; L ? ld(t, a, sz, S) : st(t, a, sz); };
      if (n === 15 && L) { const i = h2 & 0xFFF; f = () => go(A ? AL(pc) + i : AL(pc) - i); }
      else if (A) { const i = h2 & 0xFFF; f = () => go((R[n] + i) >>> 0); }
      else if (h2 & 0x800) { const P = (h2 >> 10) & 1, U = (h2 >> 9) & 1, W = (h2 >> 8) & 1, i = h2 & 255;
        f = () => { const off = U ? R[n] + i : R[n] - i, a = (P ? off : R[n]) >>> 0; go(a); if (W) R[n] = off >>> 0; }; }
      else if (!((h2 >> 6) & 63)) { const m = h2 & 15, s = (h2 >> 4) & 3; f = () => go((R[n] + (R[m] << s)) >>> 0); }
    } else if ((h1 & 0xFF80) === 0xFA00 && (h2 & 0xF0F0) === 0xF000) {     /* dich theo thanh ghi */
      const ty = (h1 >> 5) & 3, S = (h1 >> 4) & 1, n = h1 & 15, d = (h2 >> 8) & 15, m = h2 & 15;
      f = () => { const [r, cc] = shc(R[n], ty, R[m] & 255, C); R[d] = r; if (S) { nz(r); C = cc; } ex.alu = { op: SHN[ty], a: R[n], b: R[m] & 255, r, sf: !!S, d, sh: 1 }; };
    } else if ((h1 & 0xFF80) === 0xFA00 && (h2 & 0xF080) === 0xF080) {     /* mo rong (UXTB/UXTH/UXTAH...) */
      const op = (h1 >> 4) & 7, n = h1 & 15, d = (h2 >> 8) & 15, m = h2 & 15, rot = ((h2 >> 4) & 3) * 8;
      f = () => { const v = rot ? ((R[m] >>> rot) | (R[m] << (32 - rot))) >>> 0 : R[m];
        const e = [sx(v, 16) >>> 0, v & 0xFFFF, 0, 0, sx(v, 8) >>> 0, v & 255][op]; const r = (n === 15 ? e : R[n] + e) >>> 0; R[d] = r;
        ex.alu = { op: (n === 15 ? ['SXTH', 'UXTH', '', '', 'SXTB', 'UXTB'] : ['SXTAH', 'UXTAH', '', '', 'SXTAB', 'UXTAB'])[op], a: n === 15 ? 0 : R[n], b: e, r, d }; };
    } else if ((h1 & 0xFF80) === 0xFB00) {                   /* MUL/MLA/MLS */
      const op2 = (h2 >> 4) & 3, n = h1 & 15, a_ = (h2 >> 12) & 15, d = (h2 >> 8) & 15, m = h2 & 15;
      f = () => { const p = Math.imul(R[n], R[m]); const r = (a_ === 15 ? p : op2 ? R[a_] - p : R[a_] + p) >>> 0; R[d] = r; ex.alu = { op: a_ === 15 ? 'MUL' : op2 ? 'MLS' : 'MLA', a: R[n], b: R[m], r, d, mul: 1 }; c = 1; };
    } else if ((h1 & 0xFF80) === 0xFB80) {                   /* nhan dai / chia */
      const op1 = (h1 >> 4) & 7, n = h1 & 15, lo = (h2 >> 12) & 15, hi = (h2 >> 8) & 15, m = h2 & 15;
      if (op1 === 2 || op1 === 0) f = () => { const p = op1 === 2 ? BigInt(R[n]) * BigInt(R[m]) : BigInt(R[n] | 0) * BigInt(R[m] | 0), u = BigInt.asUintN(64, p);
        R[lo] = Number(u & 0xFFFFFFFFn); R[hi] = Number(u >> 32n); ex.alu = { op: op1 === 2 ? 'UMULL' : 'SMULL', a: R[n], b: R[m], r: R[hi], lo: R[lo], d: hi, mul: 1 }; c = 1; };
      else if (op1 === 3 || op1 === 1) { const d = hi; f = () => { const a = op1 === 3 ? R[n] : R[n] | 0, b = op1 === 3 ? R[m] : R[m] | 0; const r = b === 0 ? 0 : Math.trunc(a / b) >>> 0; R[d] = r; ex.alu = { op: op1 === 3 ? 'UDIV' : 'SDIV', a: R[n], b: R[m], r, d, mul: 1 }; c = 6; }; }
    } else if (h1 === 0xF3AF && h2 === 0x8000) f = () => {};
    if (!f) throw new Error('Lệnh 32-bit chưa hỗ trợ ' + h1.toString(16) + ' ' + h2.toString(16) + ' @' + pc.toString(16));
    return { sz: 4, f: () => { c = 1; f(); return c; } };
  }
  function getDec(pc) { let d = dcache.get(pc); if (!d) { d = decode(pc); dcache.set(pc, d); } return d; }

  /* ---------------- buoc ---------------- */
  function step() {
    ex = { ws: 0 }; txs = []; const c0 = cyc;
    if (halted) { ex.halt = 1; return ex; }
    if (sleeping) {
      let guard = 0; const sl0 = sleepCyc;
      while (eligible() < 0 && !anyPending()) { const t = nextEv(); if (t === Infinity || ++guard > 1e6) { halted = 1; ex.halt = 1; return ex; } sleepCyc += t - cyc; cyc = t; events(cyc); }
      sleeping = 0; ex.wake = 1; ex.slept = sleepCyc - sl0;
    }
    events(cyc);
    const e = eligible();
    if (e >= 0) { enter(e, false); ex.cyc = cyc - c0; ex.pc = R[15]; ex.txs = txs; events(cyc); return ex; }
    const pc = pc0 = R[15], d = getDec(pc);
    ex.pc = pc; ex.sz = d.sz;
    const ln = (pc >>> 4), r = artLook(ln, 0); let ws = r[0];
    if (d.sz === 4 && ((pc + 2) >>> 4) !== ln) ws += artLook((pc + 2) >>> 4, 0)[0];
    log('I', pc & ~3, 4, 0, rdRaw(pc & ~3, 4), r[1]);
    let run = true;
    if (!d.it && inIT()) { run = cond(IT >> 4); ex.itc = { cond: IT >> 4, run }; }
    const wasIT = !d.it && inIT();
    R[15] = (pc + d.sz) >>> 0;
    let cy = 1;
    if (run) cy = d.f(); else ex.skip = 1;
    if (wasIT) IT = (IT & 7) === 0 ? 0 : (IT & 0xE0) | ((IT << 1) & 0x1F);
    cy += ws + (ex.ws || 0); cyc += cy; ic++;
    ex.cy = cy; ex.cyc = cyc - c0; ex.txs = txs;
    if (ex.wfi && !anyPending()) { sleeping = 1; }
    events(cyc);
    return ex;
  }
  function reset(sampleFn) {
    opt.sample = sampleFn || opt.sample;
    sram.fill(0); R = new Array(16).fill(0); N = Z = C = V = 0; IT = 0; PM = 0; IPSR = 0; cyc = 0; ic = 0; sleeping = 0; sleepCyc = 0; halted = 0;
    nv = { en: new Uint8Array(96), pend: new Uint8Array(96), act: new Uint8Array(96), pri: new Uint8Array(96) };
    per = { rcc: {}, acr: 0, ga: { 0: 0x0C000000, odr: 0 }, gb: { 0: 0x280, odr: 0 }, dwtc: 0, cycBase: 0, cycHold: 0, demcr: 0, gpioEv: 0 };
    tim = { cr1: 0, dier: 0, sr: 0, psc: 0, pscS: 0, arr: 0xFFFFFFFF, base: 0, cnt0: 0, next: Infinity };
    dma = { lisr: 0, hisr: 0, s: { 5: { cr: 0, ndtr: 0, par: 0, m0ar: 0, n0: 0, done: 0, next: Infinity }, 6: { cr: 0, ndtr: 0, par: 0, m0ar: 0, n0: 0, done: 0, next: Infinity } } };
    usart = { sr: 0xC0, dr: 0, r: {}, pp: [], txn: 0, ore: 0 };
    host = { log: host && !sampleFn ? host.log : [], idx: 0, nextT: 100000, resetSent: 0 }; rxq = [];
    art = { i: [], d: [], ih: 0, im: 0, dh: 0, dm: 0 }; cnt = {}; stackLab = {}; lines = { rx: [], tx: [] }; logs = []; ticks = [];
    lastTick = { ic: 0, sl: 0, cyc: 0, c: {} };
    R[13] = rdRaw(FB, 4); R[15] = rdRaw(FB + 4, 4) & ~1; R[14] = 0xFFFFFFFF;
  }
  const clone = o => JSON.parse(JSON.stringify(o));
  function snap() {
    return { R: R.slice(), f: [N, Z, C, V, IT, PM, IPSR, cyc, ic, sleeping, sleepCyc, halted],
      nv: { en: nv.en.slice(), pend: nv.pend.slice(), act: nv.act.slice(), pri: nv.pri.slice() },
      per: clone(per), tim: { ...tim }, dma: clone({ ...dma, s: { 5: { ...dma.s[5], next: 0 }, 6: { ...dma.s[6], next: 0 } } }), dn: [dma.s[5].next, dma.s[6].next],
      usart: clone(usart), host: { idx: host.idx, nextT: host.nextT, resetSent: host.resetSent }, rxq: clone(rxq),
      art: clone(art), cnt: { ...cnt }, stackLab: { ...stackLab }, ln: [lines.rx.length, lines.tx.length, logs.length, ticks.length], lastTick: clone(lastTick),
      bss: sram.slice(0, 0x400), stk: sram.slice(SN - 0x800) };
  }
  function restore(s) {
    R = s.R.slice(); [N, Z, C, V, IT, PM, IPSR, cyc, ic, sleeping, sleepCyc, halted] = s.f;
    nv = { en: s.nv.en.slice(), pend: s.nv.pend.slice(), act: s.nv.act.slice(), pri: s.nv.pri.slice() };
    per = clone(s.per); tim = { ...s.tim }; if (tim.next === null) tim.next = Infinity;
    dma = clone(s.dma); dma.s[5].next = s.dn[0]; dma.s[6].next = s.dn[1];
    usart = clone(s.usart); host.idx = s.host.idx; host.nextT = s.host.nextT === null ? Infinity : s.host.nextT; host.resetSent = s.host.resetSent; rxq = clone(s.rxq);
    art = clone(s.art); cnt = { ...s.cnt }; stackLab = { ...s.stackLab };
    lines.rx.length = s.ln[0]; lines.tx.length = s.ln[1]; logs.length = s.ln[2]; ticks.length = s.ln[3]; lastTick = clone(s.lastTick);
    sram.fill(0); sram.set(s.bss, 0); sram.set(s.stk, SN - 0x800);
  }
  reset(opt.sample);
  return {
    step, reset, snap, restore, rdRaw, fetch16,
    get st() { return { R, N, Z, C, V, IT, PM, IPSR, cyc, ic, sleeping, sleepCyc, halted }; },
    get nv() { return nv; }, get per() { return per; }, get tim() { return { ...tim, cnt: timCnt() }; }, get dma() { return dma; }, get usart() { return usart; },
    get host() { return host; }, get art() { return art; }, get cnt() { return cnt; }, get stackLab() { return stackLab; }, get lines() { return lines; },
    get logs() { return logs; }, get ticks() { return ticks; }, get rxq() { return rxq; }, sram, flash, xpsr, IRQN, RN, HZ, BYTE, eligible
  };
}
G.makeEmu = makeEmu;
})(typeof window !== 'undefined' ? window : globalThis);
