/* story.js - Chạy firmware thật (qkd3.elf) trên bộ giả lập emu.js, cắt từng chu kỳ 10 ms thành
 * các "chặng" (tầng 3), các sự kiện gói tin / bộ đệm vòng (tầng 4) và từng lệnh máy (tầng 5).
 * Dùng được trong trình duyệt và trong Node. */
(function (G) {
'use strict';
const FNST = {
  TIM2_IRQHandler: 'irq', DMA1_Stream6_IRQHandler: 'dmairq', qkd_app_rx: 'rx', qkd_parser_feed: 'rx',
  qkd_app_tick: 'fifo', port_cycles: '=', qkd_quantize: 'quant', qkd_core_step: 'lut', qkd_core_hold: 'lut',
  port_mode: 'gpio', send_frame: 'log', qkd_build: 'log', port_send: 'send', tx_kick: 'send'
};
const PLEN = { 1: 2, 2: 2, 3: 0, 4: 0, 5: 0, 0x81: 2, 0x82: 8, 0x83: 16 };
function crc8(a) { let c = 0; for (const b of a) { c ^= b; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 7) & 255 : (c << 1) & 255; } return c; }

/* máy trạng thái tách khung, chép đúng qkd_parser_feed */
function feed(p, b) {
  const before = p.st, got0 = p.got;
  let role = '', res = 0;
  if (p.st === 0) { role = b === 0xA5 ? 'sof' : 'junk'; if (b === 0xA5) { p.st = 1; p.got = 0; } }
  else if (p.st === 1) {
    if (p.got === 0) {
      const n = PLEN[b];
      if (n === undefined) { p.st = b === 0xA5 ? 1 : 0; return { before, after: p.st, role: 'type', res: 3, got: got0 }; }
      p.type = b; p.need = 3 + n;
    }
    role = p.got === 0 ? 'type' : p.got === 1 ? 'seqlo' : p.got === 2 ? 'seqhi' : 'pl' + (p.got - 3);
    p.buf[p.got++] = b;
    if (p.got >= p.need) p.st = 2;
  } else {
    role = 'crc'; p.st = 0;
    const c = crc8(p.buf.slice(0, p.need));
    res = c === b ? 1 : 2;
    return { before, after: 0, role, res, calc: c, got: got0, type: p.type, seq: p.buf[1] | p.buf[2] << 8, pl: p.buf.slice(3, p.need) };
  }
  return { before, after: p.st, role, res, got: got0, need: p.need, type: p.type };
}

function makeStory(FW, sample) {
  const dis = new Map(FW.dis.map(d => [d[0], d]));
  const sym = Object.fromEntries(FW.sym.map(s => [s[0], s]));
  const fo = Object.fromEntries(FW.fields.map(f => [f[0], f[1]]));
  const LUT0 = sym.Hysteresis_LUT[1], APP = sym.app[1];
  const A = { rxd: sym.rx_dma[1], rrd: sym.rx_rd[1], txb: sym.tx_buf[1], th: sym.tx_head[1], tt: sym.tx_tail[1], tl: sym.tx_len[1], fifo: APP + fo.fifo, head: APP + fo.head, tail: APP + fo.tail };
  const fnAt = pc => { const d = dis.get(pc); return d ? d[3] : ''; };
  let E, nLog, nLogs, last, cur = null, pos = -1;
  function reset() { E = G.makeEmu(FW, { sample, fnAt }); nLog = 0; nLogs = 0; last = null; cur = null; pos = -1; }
  function count() { if (E.logs.length !== nLogs) { for (let k = nLogs; k < E.logs.length; k++) if (E.logs[k].tick !== undefined) nLog++; nLogs = E.logs.length; } }
  function step() { const ex = E.step(); last = ex; count(); return ex; }
  function syncTo(n, budget) {
    finish();
    let k = 0;
    while (nLog < n && k < budget) { const ex = step(); k++; if (ex.halt) return true; }
    return nLog >= n;
  }
  /* vị trí trong chu kỳ đang xem: sau lệnh thứ j (j = 0 là lúc vào ngắt TIM2) */
  function seek(j) {
    if (!cur) return null;
    j = Math.max(0, Math.min(cur.steps.length - 1, j));
    if (pos < 0 || j < pos) { E.restore(cur.snap0); pos = 0; }
    let prevR = null;
    while (pos < j) { prevR = E.st.R.slice(); const ex = E.step(); pos++; if (ex.pc !== cur.steps[pos].x.pc) console.warn('seek lệch', pos); }
    return { ex: cur.steps[j].x, prevR };
  }
  function finish() {
    if (!cur || pos < 0) return;
    while (pos < cur.steps.length - 1) { E.step(); pos++; }
    const ex = E.step(); last = ex; nLogs = E.logs.length; pos = -1;
  }
  const rd = (a, n) => E.rdRaw(a, n);
  function memState() {
    const rx = [], tx = [], fifo = [];
    for (let i = 0; i < 256; i++) { rx.push(rd(A.rxd + i, 1)); tx.push(rd(A.txb + i, 1)); }
    for (let i = 0; i < 16; i++) fifo.push({ seq: rd(A.fifo + 4 * i, 2), qx: rd(A.fifo + 4 * i + 2, 2) });
    const pb = []; for (let i = 0; i < 19; i++) pb.push(rd(APP + fo['parser.buf'] + i, 1));
    return { rx, tx, fifo, rrd: rd(A.rrd, 2), th: rd(A.th, 2), tt: rd(A.tt, 2), head: rd(A.head, 1), tail: rd(A.tail, 1),
      ps: { st: rd(APP + fo['parser.st'], 1), type: rd(APP + fo['parser.type'], 1), need: rd(APP + fo['parser.need'], 1), got: rd(APP + fo['parser.got'], 1), buf: pb },
      mode: rd(APP + fo['core.mode'], 1), cw: rd(APP + fo['core.cnt_worse'], 1), cb: rd(APP + fo['core.cnt_better'], 1) };
  }

  function cycle() {
    finish();
    const steps = [];
    let ex = last && last.irq && last.irq.n === 28 ? last : null;
    while (!ex || !(ex.irq && ex.irq.n === 28)) { ex = step(); if (ex.halt) return null; }
    const snap0 = E.snap(), m0 = memState();
    const tStart = E.st.cyc - ((ex.cyc || 0) - (ex.slept || 0));
    const ln0 = { rx: E.lines.rx.length, tx: E.lines.tx.length, logs: E.logs.length };
    const pre = E.lines.rx.slice(Math.max(0, ln0.rx - 60));
    let prev = 'irq';
    const rec = (x) => {
      const fn = fnAt(x.pc);
      let st = x.irq ? (x.irq.n === 28 ? 'irq' : 'dmairq') : FNST[fn] || prev;
      if (fn === 'qkd_crc8' || fn === 'qkd_payload_len' || st === '=') st = prev;
      if (fn === 'main') st = x.wfi ? 'sleep' : (prev === 'irq' || prev === 'rx' ? 'rx' : prev === 'dmairq' ? 'dmairq' : prev);
      if (fn === 'TIM2_IRQHandler') st = 'irq';
      const t1 = E.st.cyc, cost = x.irq ? (x.cyc || 0) - (x.slept || 0) : x.cy || 1;
      steps.push({ x, st, fn, t0: t1 - cost, t1, cost });
      prev = st;
    };
    rec(ex);
    for (;;) { ex = step(); if (ex.halt) break; if (ex.irq && ex.irq.n === 28) break; rec(ex); }
    const tEnd = E.st.cyc - ((ex.cyc || 0) - (ex.slept || 0));

    /* ---- chặng (tầng 3) ---- */
    const segs = [];
    for (const s of steps) {
      let g = segs[segs.length - 1];
      if (s.st === 'sleep') { if (g && g.id !== 'sleep') g.t1 = Math.max(g.t1, s.t1); continue; }
      if (!g || g.id !== s.st) { g = { id: s.st, t0: s.t0, t1: s.t1, n: 0, cy: 0, acc: {}, mem: [], fns: new Set() }; segs.push(g); }
      g.t1 = s.t1; g.n += s.x.irq ? 0 : 1; g.cy += s.cost; g.fns.add(s.fn);
      for (const t of s.x.txs) g.acc[t.m] = (g.acc[t.m] || 0) + 1;
      if (s.x.mem && !s.x.skip) g.mem.push(s.x.mem);
      if (s.x.irq) g.irq = s.x.irq;
    }
    const rx = E.lines.rx.slice(ln0.rx), tx = E.lines.tx.slice(ln0.tx), logs = E.logs.slice(ln0.logs).filter(l => l.tick !== undefined);
    const log = logs[0] || null;
    if (tx.length) segs.push({ id: 'dmatx', t0: tx[0].t, t1: tx[tx.length - 1].t + E.BYTE, n: 0, cy: 0, acc: { DM: tx.length, DP: tx.length }, bytes: tx.map(b => b.b) });
    const rxb = rx.filter(r => !r.miss);
    if (rxb.length) segs.push({ id: 'rxin', t0: rxb[0].t - E.BYTE, t1: rxb[rxb.length - 1].t, n: 0, cy: 0, acc: { DM: rxb.length, DP: rxb.length }, bytes: rxb.map(b => b.b), info: rxb[0].info });
    else if (rx.some(r => r.miss)) { const r = rx.find(r => r.miss); segs.push({ id: 'rxin', t0: r.t, t1: r.t, n: 0, cy: 0, acc: {}, miss: 1 }); }
    const seen = new Set(), out = [];
    for (const g of segs) {
      if (g.id === 'fifo' && seen.has('quant')) g.id = 'log';
      if (g.id === 'send' && out.length && out[out.length - 1].id === 'dmairq') g.id = 'dmairq';
      if (g.id === 'dmairq' && out.length && out[out.length - 1].id === 'send' && seen.has('dmairq')) out[out.length - 1].id = 'dmairq';
      const p = out[out.length - 1];
      if (p && g.fns && p.fns && (p.id === g.id || (g.n < 10 && g.id !== 'irq' && g.id !== 'gpio' && g.id !== 'quant' && p.id !== 'irq'))) {
        p.t1 = Math.max(p.t1, g.t1); p.n += g.n; p.cy += g.cy; for (const k in g.acc) p.acc[k] = (p.acc[k] || 0) + g.acc[k]; p.mem.push(...g.mem); g.fns.forEach(f => p.fns.add(f)); continue;
      }
      out.push(g); seen.add(g.id);
    }
    segs.length = 0; segs.push(...out);
    segs.sort((a, b) => a.t0 - b.t0);
    for (const g of segs) {
      if (g.id === 'lut') { const m = g.mem.find(k => k.a >= LUT0 && k.a < LUT0 + 768); if (m) g.lut = { row: (m.a - LUT0) >> 8, q: (m.a - LUT0) & 255, v: m.v, a: m.a }; }
      if (g.id === 'gpio') g.bsrr = g.mem.filter(k => k.w && (k.a & 0xFFF) === 0x018).map(k => [k.a, k.v]);
    }
    /* chặng của từng lệnh */
    const cpuSegs = segs.map((g, i) => [g, i]).filter(([g]) => g.fns);
    steps.forEach(s => { let k = cpuSegs[0] ? cpuSegs[0][1] : 0; for (const [g, i] of cpuSegs) if (g.t0 <= s.t0) k = i; s.seg = k; });

    /* ---- sự kiện gói tin và bộ đệm vòng (tầng 4) ---- */
    const ev = [], ps = { st: m0.ps.st, type: m0.ps.type, need: m0.ps.need, got: m0.ps.got, buf: m0.ps.buf.slice() };
    const fifoSh = m0.fifo.map(f => ({ ...f }));
    let head = m0.head, tail = m0.tail, th = m0.th, txc = null, lastBuild = null, frames = [], fcur = null, ndtr = null, resetSeen = false;
    const flushTx = () => { if (txc) { if (lastBuild) ev.push({ k: 'build', j: lastBuild.j, t: lastBuild.t, bytes: txc.bytes.slice() }); ev.push(txc); txc = null; lastBuild = null; } };
    steps.forEach((s, j) => {
      if (j === 0) return;
      if (s.fn === 'qkd_build' && (j === 0 || steps[j - 1].fn !== 'qkd_build') && !lastBuild) lastBuild = { j, t: s.t0 };
      if ((s.fn === 'qkd_core_step' || s.fn === 'qkd_core_hold') && steps[j - 1].fn !== s.fn) ev.push({ k: 'proc', j, t: s.t0, hold: s.fn === 'qkd_core_hold' });
      for (const t of s.x.txs) {
        if (t.m !== 'S') continue;
        const a = t.a;
        if (!t.w && a >= A.rxd && a < A.rxd + 256) {
          const r = feed(ps, t.v);
          if (r.role === 'sof') { fcur = { bytes: [], pos: [] }; frames.push(fcur); }
          if (fcur) { fcur.bytes.push(t.v); fcur.pos.push(a - A.rxd); }
          ev.push({ k: 'feed', j, t: s.t1, pos: a - A.rxd, b: t.v, ...r, ps: { st: ps.st, got: ps.got, need: ps.need, buf: ps.buf.slice(0, ps.need || 19) } });
          if (r.role === 'crc' && fcur) { fcur.res = r.res; fcur.type = r.type; fcur = null; }
        } else if (!t.w && a === 0x4002608C) { ndtr = t.v; ev.push({ k: 'poll', j, t: s.t1, ndtr: t.v, rrd: null }); }
        else if (!t.w && a === A.rrd) { const p = ev[ev.length - 1]; if (p && p.k === 'poll' && p.rrd === null) p.rrd = t.v; }
        else if (t.w && a === A.rrd) { flushTx(); ev.push({ k: 'rd', j, t: s.t1, v: t.v }); }
        else if (t.w && a >= A.fifo && a < A.fifo + 64) {
          const o = a - A.fifo, i = o >> 2;
          for (let b = 0; b < t.sz; b++) { const oo = o + b, ii = oo >> 2, f = fifoSh[ii], sh = (oo & 1) * 8, v = (t.v >>> (8 * b)) & 255; if ((oo & 3) < 2) f.seq = (f.seq & ~(255 << sh)) | v << sh; else f.qx = (f.qx & ~(255 << sh)) | v << sh; }
          void i;
        } else if (t.w && a === A.head) {
          if (s.fn === 'qkd_app_tick') continue;
          if (t.v === 0 && (resetSeen || head !== 15)) { resetSeen = true; ev.push({ k: 'reset', j, t: s.t1 }); }
          else ev.push({ k: 'push', j, t: s.t1, slot: head, head: t.v, seq: fifoSh[head].seq, qx: fifoSh[head].qx });
          head = t.v;
        } else if (t.w && a === A.tail) {
          if (s.fn === 'qkd_app_tick') ev.push({ k: 'pop', j, t: s.t1, slot: tail, tail: t.v, seq: fifoSh[tail].seq, qx: fifoSh[tail].qx });
          tail = t.v;
        } else if (t.w && a >= A.txb && a < A.txb + 256) {
          if (!txc) txc = { k: 'txcopy', j, t: s.t1, from: th, bytes: [], pos: [] };
          txc.bytes.push(t.v & 255); txc.pos.push(a - A.txb);
        } else if (t.w && a === A.th) { th = t.v; if (txc) { txc.head = t.v; txc.t = s.t1; } }
        else if (t.w && a === A.tt) { flushTx(); ev.push({ k: 'tc', j, t: s.t1, tail: t.v }); }
      }
      for (const t of s.x.txs) if (t.w && (t.a === 0x400260A4 || t.a === 0x400260AC)) {
        flushTx();
        let p = ev[ev.length - 1]; if (!p || p.k !== 'kick' || p.j < j - 12) { p = { k: 'kick', j, t: s.t1 }; ev.push(p); }
        if (t.a === 0x400260A4) p.ndtr = t.v; else p.addr = t.v;
      }
    });
    flushTx();
    /* hold: tick không có mẫu */
    for (const e of ev) if (e.k === 'proc' && e.hold) e.empty = true;
    if (tx.length) ev.push({ k: 'dmaout', t: tx[0].t, t1: tx[tx.length - 1].t + E.BYTE, bytes: tx.map(b => b.b), times: tx.map(b => b.t) });
    /* khung đã tới từ trước (DMA chép vào rx_dma trong lúc CPU ngủ) */
    const groups = []; let g0 = null;
    for (const r of pre) { if (r.miss) continue; if (!g0 || g0.info !== r.info) { g0 = { info: r.info, bytes: [], t: [] }; groups.push(g0); } g0.bytes.push(r.b); g0.t.push(r.t); }
    const nFed = ev.filter(e => e.k === 'feed').length, arr = [];
    let need = nFed;
    for (let gi = groups.length - 1; gi >= 0 && need > 0; gi--) { arr.unshift(groups[gi]); need -= groups[gi].bytes.length; }
    const feeds = ev.filter(e => e.k === 'feed'); let fi = 0;
    const arrive = arr.map(gr => { const pos = []; for (let k = 0; k < gr.bytes.length && fi < feeds.length; k++) pos.push(feeds[fi++].pos); return { k: 'arrive', j: 0, t: tStart - 1, bytes: gr.bytes, times: gr.t, pos, info: gr.info }; });
    const missed = pre.filter(r => r.miss).slice(-1)[0];
    ev.sort((a, b) => a.t - b.t || (a.j || 0) - (b.j || 0));
    const events = [...arrive, { k: 'wake', j: 0, t: tStart, ndtr }, ...ev];
    if (!arrive.length && missed && missed.t > tStart - 1e6) events.unshift({ k: 'nothing', j: 0, t: tStart - 1, i: missed.i });

    const busy = steps.reduce((a, s) => a + s.cost, 0);
    const frame = pre.filter(r => !r.miss && r.info && r.info.k === 'SAMPLE').slice(-7);
    cur = { segs, log, frame, t0: tStart, t1: tEnd, busy, ninstr: steps.filter(s => !s.x.irq).length, steps, snap0, m0, events, frames, E };
    pos = -1;
    return cur;
  }
  reset();
  return { reset, syncTo, cycle, seek, finish, A, get E() { return E; }, get nLog() { return nLog; }, get pos() { return pos; }, get cur() { return cur; } };
}
G.makeStory = makeStory; G.qkdCrc8 = crc8; G.QKD_PLEN = PLEN;
})(typeof window !== 'undefined' ? window : globalThis);
