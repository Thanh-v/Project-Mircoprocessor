# -*- coding: utf-8 -*-
"""
host.py - Chuong trinh phia PC: gui kich ban xuong MCU, thu log, so sanh.

Hai che do ket noi (cung mot code giao thuc va phan tich):
  --virtual DUONG_DAN   chay virtual_mcu (firmware C bien dich tren PC), chua can kit
  --cong COM5           kit that qua UART 115200 (can: pip install pyserial)

Vi du:
  python host.py --virtual ../firmware/pc_test/virtual_mcu --kich-ban ../ket_qua/kich_ban/S2_quanh_5.bin
  python host.py --cong COM5 --tat-ca
  python host.py --cong COM5 --kich-ban ../ket_qua/kich_ban/S5_dot_bien.bin --cham   (250 ms/mau, de nhin den)
  python host.py --cong COM5 --tat-ca --demo        (cham 10 lan, 1/10 mau, ve do thi truc tiep)
  python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca --loi crc=0.01,mat=0.01,rac=0.005
  python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca --loi dut=1500:40   (rut cap: mat 40 khung)

Moi lan chay ca hai bo dieu khien (SINGLE, HYST) tren CUNG file kich ban,
ghi log CSV, ghep theo sample_seq va tinh ty le giam.
"""
import argparse, csv, queue, struct, subprocess, sys, tempfile, time
from collections import deque
from pathlib import Path
import numpy as np

# ---------------- giao thuc (khop qkd_proto.h) ----------------
SOF = 0xA5
T_SAMPLE, T_CONFIG, T_RESET, T_STATS, T_STOP = 0x01, 0x02, 0x03, 0x04, 0x05
T_ACK, T_LOG, T_STATSR = 0x81, 0x82, 0x83
PL_LEN = {T_SAMPLE: 2, T_CONFIG: 2, T_RESET: 0, T_STATS: 0, T_STOP: 0,
          T_ACK: 2, T_LOG: 8, T_STATSR: 16}
D_TIN_DUNG = 8          # so mau gui truoc (tin dung)
CHO_TOI_DA = 12         # so mau toi da dang nam cho trong FIFO cua MCU (FIFO chua 15)
W_F = 10                # cua so "chuyen khong can thiet"
F_CPU_MHZ = 100         # STM32F411 chay 100 MHz

def crc8(data):
    c = 0
    for b in data:
        c ^= b
        for _ in range(8):
            c = ((c << 1) ^ 0x07) & 0xFF if c & 0x80 else (c << 1) & 0xFF
    return c

def khung(t, seq, payload=b""):
    body = bytes([t]) + struct.pack("<H", seq & 0xFFFF) + payload
    return bytes([SOF]) + body + bytes([crc8(body)])

class BoTach:
    """Tach khung tu dong byte (giong may trang thai trong C)."""
    def __init__(self):
        self.buf = bytearray()
    def nap(self, data):
        self.buf += data
        out = []
        while True:
            i = self.buf.find(SOF)
            if i < 0:
                self.buf.clear(); break
            del self.buf[:i]
            if len(self.buf) < 2:
                break
            n = PL_LEN.get(self.buf[1])
            if n is None:
                del self.buf[:1]; continue
            if len(self.buf) < 5 + n:
                break
            f = bytes(self.buf[:5 + n])
            if crc8(f[1:-1]) == f[-1]:
                out.append((f[1], struct.unpack("<H", f[2:4])[0], f[4:-1]))
                del self.buf[:5 + n]
            else:
                del self.buf[:1]
        return out

def giai_log(seq, p):
    sseq, q, fl, conf, err, cyc = struct.unpack("<HBBBBH", p)
    return dict(tick=seq, sample_seq=sseq if sseq != 0xFFFF else -1, q_idx=q, mode=fl & 7,
                switched=(fl >> 3) & 1, hold=(fl >> 4) & 1, hyst=(fl >> 5) & 1,
                failsafe=(fl >> 6) & 1, cnt_xau=conf >> 4, cnt_tot=conf & 15,
                err=err & 15, fifo=err >> 4, cycles=cyc)

# ---------------- tiem loi (de kiem thu) ----------------
class TiemLoi:
    """crc=p: doi byte CRC | mat=p: bo khung | rac=p: chen 4 byte rac
    dut=A:N: bo N khung lien tiep tu mau A (gia lap rut cap)."""
    def __init__(self, chuoi, seed):
        self.p = dict(crc=0.0, mat=0.0, rac=0.0)
        self.dut = (0, 0)
        for muc in filter(None, (chuoi or "").split(",")):
            k, v = muc.split("=")
            if k.strip() == "dut":
                a, n = v.split(":"); self.dut = (int(a), int(n))
            else:
                self.p[k.strip()] = float(v)
        self.rng = np.random.default_rng(seed)
    def ap(self, f, seq=-1):
        r = self.rng.random(3)
        if self.dut[0] <= seq < self.dut[0] + self.dut[1]:
            return b""
        if r[0] < self.p["mat"]:
            return b""
        if r[1] < self.p["crc"]:
            f = f[:-1] + bytes([f[-1] ^ 0x5A])
        if r[2] < self.p["rac"]:
            f = bytes(self.rng.integers(0, 256, 4, dtype=np.uint8)) + f
        return f

# ---------------- hai kieu ket noi ----------------
def so_can_gui(muc_fifo):
    """Moi LOG gui 1 mau; neu FIFO cua MCU con <= D/2 thi gui them 1 de bu mau bi mat."""
    return 2 if muc_fifo <= D_TIN_DUNG // 2 else 1

def chay_virtual(exe, mau, ctrl, chu_ky, loi):
    """Tao chuoi ban ghi (byte nhan / tick) giong luong tin dung that, chay virtual_mcu."""
    rec = bytearray()
    def rx(b):
        if b:
            rec.extend(b"\x00" + struct.pack("<H", len(b)) + b)
    rx(khung(T_CONFIG, 0, bytes([ctrl, chu_ky])))
    rx(khung(T_RESET, 1))
    n, da_gui, muc = len(mau), 0, 0           # muc: so mau dang nam trong FIFO cua MCU
    def gui():
        nonlocal da_gui, muc
        f = loi.ap(khung(T_SAMPLE, da_gui, struct.pack("<H", int(mau[da_gui]))), da_gui)
        rx(f); da_gui += 1
        if len(f) >= 7 and crc8(f[-6:-1]) == f[-1]:          # khung (co the sau rac) con nguyen
            muc = min(muc + 1, 15)
    while da_gui < min(D_TIN_DUNG, n):
        gui()
    k = 0
    while (da_gui < n or muc > 0) and k < 2 * n:             # dung khi moi mau da duoc dung
        rec.extend(b"\x01")                                  # tick k
        k += 1
        muc = max(muc - 1, 0)
        for _ in range(so_can_gui(muc)):                      # PC nhan LOG k -> gui tiep
            if da_gui < n:
                gui()
    rx(khung(T_STOP, 2))
    with tempfile.TemporaryDirectory() as d:
        fi, fo = Path(d) / "vao.rec", Path(d) / "ra.bin"
        fi.write_bytes(bytes(rec))
        subprocess.run([str(exe), str(fi), str(fo)], check=True)
        return BoTach().nap(fo.read_bytes())

MAU_LED = ["XANH", "VANG", "DO"]

def _dat_truc(a1, a2, dai):
    for y, c in ((5, "#BA7517"), (11, "#E24B4A")):
        a1.axhline(y, ls=":", lw=1, color=c)
        a1.text(dai, y, " %d %%" % y, va="center", fontsize=8, color=c)
    a1.set_ylim(0, 15.5); a1.set_ylabel("QBER (%)"); a1.grid(alpha=.25)
    a2.set_ylim(2.4, -0.4); a2.set_yticks([0, 1, 2]); a2.set_yticklabels(["Xanh", "Vàng", "Đỏ"])
    a2.set_xlim(0, dai); a2.set_xlabel("Thời gian (s)"); a2.set_ylabel("Đèn"); a2.grid(alpha=.25)
    for k, c in ((0, "#2E8B3D"), (1, "#EF9F27"), (2, "#E24B4A")):
        a2.axhspan(k - .4, k + .4, color=c, alpha=.08)

NET = ((dict(lw=.8, color="#E24B4A", alpha=.7), "Ngưỡng đơn"), (dict(lw=2.2, color="#185FA5"), "Hysteresis"))

def _cua_so(hang):
    """Tien trinh rieng chi de xem. Bi dung, bi chup, bi dong deu khong anh huong viec gui mau va luu anh."""
    try:
        import signal; signal.signal(signal.SIGINT, signal.SIG_IGN)
        import matplotlib.pyplot as plt
        plt.ion()
        fig, (a1, a2) = plt.subplots(2, 1, figsize=(11, 6.5), sharex=True, gridspec_kw=dict(height_ratios=[3, 2]))
        try: fig.canvas.manager.set_window_title("QKD-3 - chay tren kit")
        except Exception: pass
        ten, dt, bo, c, t, q, m, net, lq, het = "", .01, 0, 0, {}, {}, {}, {}, None, False
        while not het and plt.fignum_exists(fig.number):
            doi = False
            while True:
                try: tin = hang.get_nowait()
                except queue.Empty: break
                doi, loai = True, tin[0]
                if loai == "bat_dau":
                    _, ten, n, dt, bo = tin
                    a1.clear(); a2.clear(); _dat_truc(a1, a2, n * dt)
                    t, q, m = {0: [], 1: []}, {0: [], 1: []}, {0: [], 1: []}
                    lq, = a1.plot([], [], lw=.8, color="#555")
                    net = {k: a2.plot([], [], drawstyle="steps-post", label=NET[k][1], **NET[k][0])[0] for k in (0, 1)}
                    a2.legend(loc="lower right", bbox_to_anchor=(1, 1.0), ncol=2, fontsize=8, frameon=False)
                elif loai == "luot":
                    c = tin[1]; t[c], q[c], m[c] = [], [], []
                    fig.suptitle(ten + "  |  " + NET[c][1],                  # Nguong don / Hysteresis
                                 fontsize=12, color="#A32D2D" if c == 0 else "#185FA5")
                elif loai == "mau":
                    t[c].append(tin[1] * dt); q[c].append(tin[2] * 15 / 255); m[c].append(tin[3])
                elif loai == "het":
                    het = True
            if doi and lq is not None:
                lq.set_data(t[c], q[c])
                for k in (0, 1): net[k].set_data(t[k], m[k])
                if m[c]:
                    chuyen = sum(1 for i in range(bo + 1, len(m[c])) if m[c][i] != m[c][i - 1])
                    a1.set_title("QBER %.1f %%   |   Số lần chuyển: %d" % (q[c][-1], chuyen), fontsize=13, fontweight="bold")
                fig.canvas.draw_idle()
            plt.pause(0.1)
        if plt.fignum_exists(fig.number):
            plt.ioff(); plt.show()
    except Exception as e:                                   # loi cua so: bo qua, phep do van chay tiep
        print("(Cua so do thi da dong: %s. Viec do va luu anh van tiep tuc.)" % type(e).__name__, flush=True)

class DoThi:
    """Dau gui tin sang tien trinh cua so. Khong bao gio cho cua so."""
    def __init__(self):
        import multiprocessing as mp
        self.hang = mp.Queue()
        self.p = mp.Process(target=_cua_so, args=(self.hang,), daemon=True); self.p.start()
        self.hang.cancel_join_thread()
    def gui(self, *tin):
        if self.p.is_alive():
            self.hang.put(tin)
    def hien(self, seq, p):
        r = giai_log(seq, p)
        if r["sample_seq"] >= 0:
            self.gui("mau", r["sample_seq"], r["q_idx"], r["mode"])

def luu_anh(duong_dan, ten, logs, n, dt):
    """Ve anh tu du lieu log, khong dung cua so tren man hinh."""
    from matplotlib.figure import Figure
    from matplotlib.backends.backend_agg import FigureCanvasAgg
    fig = Figure(figsize=(11, 6.5)); FigureCanvasAgg(fig)
    a1, a2 = fig.subplots(2, 1, sharex=True, gridspec_kw=dict(height_ratios=[3, 2]))
    _dat_truc(a1, a2, n * dt)
    for k, ten_log in enumerate(("single", "hyst")):
        r = [x for x in logs[ten_log] if x["sample_seq"] >= 0]
        t = [x["sample_seq"] * dt for x in r]
        if k == 1:
            a1.plot(t, [x["q_idx"] * 15 / 255 for x in r], lw=.8, color="#555")
        a2.plot(t, [x["mode"] for x in r], drawstyle="steps-post", label=NET[k][1], **NET[k][0])
    a2.legend(loc="lower right", bbox_to_anchor=(1, 1.0), ncol=2, fontsize=8, frameon=False)
    fig.suptitle(ten, fontsize=12)
    fig.savefig(duong_dan, dpi=150, bbox_inches="tight")

def so_mau_mat(log, n):
    return n - len({r["sample_seq"] for r in log if 0 <= r["sample_seq"] < n})

def chay_serial(cong, mau, ctrl, chu_ky, loi, baud=115200, hien=None):
    import serial                                            # pip install pyserial
    s = serial.Serial(cong, baud, timeout=0.05)
    tach, khung_nhan = BoTach(), []
    def doc(cho=0.0):
        han = time.time() + cho
        while True:
            data = s.read(256)
            if data:
                khung_nhan_moi = tach.nap(data); khung_nhan.extend(khung_nhan_moi)
                yield from khung_nhan_moi
            elif time.time() >= han:
                return
    def cho_ack(t):
        for (ty, _, p) in doc(1.0):
            if ty == T_ACK and p[0] == t:
                return p[1]
        raise TimeoutError("khong nhan duoc ACK cho lenh 0x%02X" % t)
    s.reset_input_buffer()
    s.write(khung(T_CONFIG, 0, bytes([ctrl, chu_ky])))
    if cho_ack(T_CONFIG) != 0:
        sys.exit("MCU tu choi chu ky %d ms: firmware tren kit la ban cu, hay nap lai." % chu_ky if chu_ky > 100
                 else "MCU tu choi lenh CONFIG")
    s.write(khung(T_RESET, 1)); cho_ack(T_RESET)
    khung_nhan.clear()
    n = len(mau)
    da_gui, t_dung = 0, time.time()
    dang_cho = deque()                                       # seq cac khung nguyen ven da ghi ra cong, MCU chua dung
    def gui():
        nonlocal da_gui
        f = loi.ap(khung(T_SAMPLE, da_gui, struct.pack("<H", int(mau[da_gui]))), da_gui)
        s.write(f)
        if len(f) >= 7 and crc8(f[-6:-1]) == f[-1]:          # khung co y bo hoac lam hong thi khong cho
            dang_cho.append(da_gui)
        da_gui += 1
    try:
        while da_gui < min(D_TIN_DUNG, n):
            gui()
        xong, han = False, time.time() + 2 * n * chu_ky / 1000 + 5
        while not xong and time.time() < han:
            for (ty, seq, p) in doc(0.0):
                if ty != T_LOG:
                    continue
                if hien:
                    hien(seq, p)
                muc = p[5] >> 4                              # muc FIFO MCU bao ve
                sseq = giai_log(seq, p)["sample_seq"]
                if sseq >= 0:
                    t_dung = time.time()
                    while dang_cho and dang_cho[0] <= sseq:
                        dang_cho.popleft()
                elif time.time() - t_dung > 1.0:             # mau dang cho bi mat het: tinh lai tu dau
                    dang_cho.clear(); t_dung = time.time()
                if da_gui >= n and muc == 0 and not dang_cho:   # da gui het va MCU da dung het
                    xong = True; break
                for _ in range(so_can_gui(muc)):
                    if da_gui < n and len(dang_cho) < CHO_TOI_DA:   # khong gui don lam tran FIFO 16 mau
                        gui()
    finally:                                                 # ca khi bam Ctrl+C: cho kit dung han, nut B1 dung lai duoc
        try:
            s.write(khung(T_STOP, 2)); time.sleep(0.1); list(doc(0.2))
        except serial.SerialException:                       # cap da bi rut that
            pass
        s.close()
    return khung_nhan

# ---------------- phan tich ----------------
def lay_log(frames):
    return [giai_log(seq, p) for (t, seq, p) in frames if t == T_LOG]

def thong_ke(log, bo_dau=100):
    m = np.array([r["mode"] for r in log])[bo_dau:]
    doi = np.flatnonzero(np.diff(m)) + 1
    kcan = sum(1 for i in range(len(doi) - 1)
               if doi[i + 1] - doi[i] <= W_F and m[doi[i + 1]] == m[doi[i] - 1])
    cyc = np.array([r["cycles"] for r in log])
    return dict(N=len(doi), khong_can=kcan,
                hold=sum(r["hold"] for r in log), failsafe=sum(r["failsafe"] for r in log),
                loi=sum(1 for r in log if r["err"]),
                us_tb=cyc.mean() / F_CPU_MHZ, us_p99=np.percentile(cyc, 99) / F_CPU_MHZ,
                us_max=cyc.max() / F_CPU_MHZ)

def so_golden(log, golden_csv, cot):
    g = {}
    with open(golden_csv, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            g[int(r["seq"])] = (int(r["q_idx"]), int(r[cot]))
    sai = sum(1 for r in log if r["sample_seq"] in g and g[r["sample_seq"]] != (r["q_idx"], r["mode"]))
    return sai, sum(1 for r in log if r["sample_seq"] in g)

def so_golden_tinh(log, mau, ctrl):
    """Golden tinh lai bang thuat toan Python cho chuoi mau da rut gon."""
    import qkd3_sim as sim
    q = np.array([sim.luong_tu(int(x)) for x in mau])
    m = sim.chay_don(q, sim.T_UP) if ctrl == 0 else sim.chay_lut(q, sim.tao_lut(sim.T_UP, sim.nguong_xuong()[0]))
    sai = sum(1 for r in log if 0 <= r["sample_seq"] < len(q)
              and (q[r["sample_seq"]], m[r["sample_seq"]]) != (r["q_idx"], r["mode"]))
    return sai, sum(1 for r in log if 0 <= r["sample_seq"] < len(q))

def ghi_log(log, duong_dan):
    with open(duong_dan, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(log[0].keys())); w.writeheader(); w.writerows(log)

def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--virtual"); g.add_argument("--cong")
    ap.add_argument("--kich-ban", nargs="*", default=[])
    ap.add_argument("--tat-ca", action="store_true", help="chay moi file .bin trong ket_qua/kich_ban")
    ap.add_argument("--chu-ky", type=int, default=10)
    ap.add_argument("--loi", default="", help="vd: crc=0.01,mat=0.01,rac=0.005")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--so-mau", type=int, default=0, help="chi gui N mau dau cua moi kich ban")
    ap.add_argument("--buoc", type=int, default=1, help="lay 1 trong N mau (giu hinh dang kich ban)")
    ap.add_argument("--do-thi", action="store_true", help="mo cua so xem truc tiep (anh luon tu luu, khong can chup man hinh)")
    ap.add_argument("--demo", action="store_true",
                    help="che do quan sat: chu ky 100 ms, lay 1/10 mau (300 mau, 30 s/luot), ve do thi")
    ap.add_argument("--cham", action="store_true",
                    help="cham nhat, de nhin den doi mau: 250 ms/mau, lay 1/20 mau (150 mau, 38 s/luot)")
    a = ap.parse_args()
    if a.cham:
        a.chu_ky, a.buoc, a.do_thi = 250, 20, True
    elif a.demo:
        a.chu_ky, a.buoc, a.do_thi = 100, 10, True
    do_thi = DoThi() if (a.do_thi and a.cong) else None
    bo_dau = 12 if a.cham else max(1, 1000 // a.chu_ky)     # bo doan khoi dong (do -> vang -> xanh)

    goc = Path(__file__).resolve().parent.parent / "ket_qua"
    ds = [Path(p) for p in a.kich_ban]
    if a.tat_ca:
        ds = sorted((goc / "kich_ban").glob("*.bin"))
    if not ds:
        sys.exit("Chua chon kich ban (--kich-ban hoac --tat-ca)")
    thu_muc_log = goc / "log"; thu_muc_log.mkdir(parents=True, exist_ok=True)
    tong = []
    for kb in ds:
        mau = np.frombuffer(kb.read_bytes(), dtype="<u2")
        if a.buoc > 1:
            mau = mau[::a.buoc].copy()
        if a.so_mau:
            mau = mau[:a.so_mau]
        rut_gon = a.buoc > 1 or a.so_mau
        if do_thi:
            do_thi.gui("bat_dau", kb.stem, len(mau), a.chu_ky / 1000, bo_dau)
        kq, logs = {}, {}
        for ctrl, ten in ((0, "single"), (1, "hyst")):
            print("=== %s | %s | %d mau x %d ms = %.0f s ===" % (
                kb.stem, "NGUONG DON" if ctrl == 0 else "HYSTERESIS (LUT + xac nhan)",
                len(mau), a.chu_ky, len(mau) * a.chu_ky / 1000), flush=True)
            for lan in range(1, 4):                          # mat mau thi tu chay lai, toi da 3 lan
                loi = TiemLoi(a.loi, a.seed)                 # cung chuoi loi cho ca hai
                if do_thi:
                    do_thi.gui("luot", ctrl)
                if a.virtual:
                    frames = chay_virtual(a.virtual, mau, ctrl, a.chu_ky, loi)
                else:
                    frames = chay_serial(a.cong, mau, ctrl, a.chu_ky, loi, hien=do_thi.hien if do_thi else None)
                log = lay_log(frames)
                cuoi = [i for i, r in enumerate(log) if r["sample_seq"] == len(mau) - 1]
                if cuoi:
                    log = log[:cuoi[0] + 1]                  # bo cac tick sau mau cuoi cung
                if not log:
                    sys.exit("MCU khong gui log ve. Kiem tra firmware va cong COM.")
                tk = thong_ke(log, bo_dau)
                gold = kb.with_name(kb.stem + "_golden.csv")
                if not a.loi and rut_gon:
                    tk["sai_golden"], tk["so_mau"] = so_golden_tinh(log, mau, ctrl)
                elif not a.loi and gold.exists():
                    tk["sai_golden"], tk["so_mau"] = so_golden(log, gold, "mode_" + ("single" if ctrl == 0 else "hyst"))
                mat = so_mau_mat(log, len(mau))
                if a.loi or a.virtual or (mat == 0 and tk["loi"] == 0 and tk.get("sai_golden", 0) == 0):
                    break
                print("   Luot nay mat %d mau, loi %d, sai_golden %s -> %s" % (
                    mat, tk["loi"], tk.get("sai_golden", "-"),
                    "chay lai lan %d" % (lan + 1) if lan < 3 else "VAN LOI SAU 3 LAN, khong dung so lieu nay"), flush=True)
            duoi = ("_loi_" + "".join(c if c.isalnum() else "-" for c in a.loi)) if a.loi else ""
            duoi += ("_cham" if a.cham else "_demo") if rut_gon else ""
            ghi_log(log, thu_muc_log / f"{kb.stem}_{ten}{duoi}.csv")
            logs[ten] = log
            kq[ten] = tk
        giam = 100 * (1 - kq["hyst"]["N"] / kq["single"]["N"]) if kq["single"]["N"] else float("nan")
        h = dict(kich_ban=kb.stem, N_single=kq["single"]["N"], N_hyst=kq["hyst"]["N"],
                 giam_pt=round(giam, 1), khong_can_single=kq["single"]["khong_can"],
                 khong_can_hyst=kq["hyst"]["khong_can"], hold=kq["hyst"]["hold"],
                 failsafe=kq["hyst"]["failsafe"], log_loi=kq["hyst"]["loi"],
                 us_p99=round(kq["hyst"]["us_p99"], 2), us_max=round(kq["hyst"]["us_max"], 2),
                 sai_golden=(kq["single"]["sai_golden"] + kq["hyst"]["sai_golden"])
                 if "sai_golden" in kq["hyst"] else "")
        tong.append(h)
        if a.cong:
            (goc / "do_thi_kit").mkdir(exist_ok=True)
            luu_anh(goc / "do_thi_kit" / f"{kb.stem}{duoi}.png", kb.stem, logs, len(mau), a.chu_ky / 1000)
        print("%-16s N %5d -> %4d  giam %5.1f %%  hold %d  failsafe %d  log_loi %d  sai_golden %s"
              % (h["kich_ban"], h["N_single"], h["N_hyst"], h["giam_pt"], h["hold"],
                 h["failsafe"], h["log_loi"], h["sai_golden"]))
    nhan = "".join(c if c.isalnum() else "-" for c in a.loi)
    ten = "tong_hop_mcu" + ("_loi_" + nhan if a.loi else "") + (("_cham" if a.cham else "_demo") if (a.buoc > 1 or a.so_mau) else "") + ".csv"
    with open(goc / ten, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(tong[0].keys())); w.writeheader(); w.writerows(tong)
    print("Da ghi", goc / ten, "va log tung lan chay trong", thu_muc_log)
    if a.cong:
        print("Anh do thi tung kich ban:", goc / "do_thi_kit")
    if do_thi:
        do_thi.gui("het")
        if do_thi.p.is_alive():
            print("Dong cua so do thi de ket thuc.", flush=True)
            do_thi.p.join()

if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit("\nDa dung theo yeu cau (Ctrl+C).")
