# -*- coding: utf-8 -*-
"""
QKD-3 · Bo dieu khien 5 che do (LUT[5][256]) voi hysteresis bat doi xung.

KHOI 0  Tham so chung (doi o day neu nhom chot gia tri khac)
KHOI 1  Mo hinh kenh: Gamma-Gamma -> xac suat phat hien -> QBER do duoc
KHOI 2  Luong tu hoa QBER -> q_idx (0..255), giong het cong thuc C
KHOI 3  Quy tac chuyen che do -> sinh LUT[5][256] va lut5.h
KHOI 4  Hai bo dieu khien: nguong don va LUT hysteresis (+ dem xac nhan K)
KHOI 5  Thuoc do: so lan chuyen, chuyen khong can thiet, sai che do, do tre
KHOI 6  Kich ban kiem thu S1..S9
KHOI 7  Chon so chu ky xac nhan K_XAU, K_TOT (lop tre thoi gian)
KHOI 8  Danh gia, ghi bang, ve bieu do, ghi file kich ban .bin va golden

Chay:  python qkd5_sim.py           (tat ca, khoang 5 phut)
       python qkd5_sim.py --nhanh   (bo qua quet K, dung K_XAU, K_TOT da chot)
"""
import json, sys, hashlib, struct
from pathlib import Path
import numpy as np
from scipy.stats import norm, gamma as gamma_dist
from scipy.optimize import brentq

# ======================= KHOI 0: THAM SO =======================
OUT = Path(__file__).resolve().parent.parent / "ket_qua"
TC_MS = 10                  # chu ky dieu khien (ms)
R_XUNG = 1e9                # tan so phat xung (xung/s)
N_XUNG = int(R_XUNG * TC_MS / 1000)   # so xung trong 1 chu ky = 1e7
Y0 = 5e-5                   # xac suat dem nen (anh sang ban ngay) tren moi xung
E_DET = 0.005               # loi quang hoc cua he do (0.5 %)
MU = 0.5                    # so photon trung binh moi xung
TAU_C_MS = 2.0              # thoi gian tuong quan nhieu loan (ms)
M_CON = 10                  # so mau con trong 1 chu ky (1 ms/mau): QBER do tren ca cua so 10 ms
RHO = float(np.exp(-1.0 / TAU_C_MS))   # tuong quan giua 2 mau con lien tiep
NHIEU_YEU = (11.0, 10.0)    # alpha, beta - nhieu loan yeu (SI ~ 0.19)
NHIEU_VUA = (4.0, 2.0)      # alpha, beta - nhieu loan vua (SI ~ 0.88)
W_F = 10                    # cua so "chuyen khong can thiet" (chu ky) = 100 ms
W_LT = 25                   # cua so trung binh de tinh che do ly tuong
N_MAU = 3000                # do dai moi kich ban (30 s)
SO_SEED = 20                # so lan lap Monte Carlo khi danh gia
SEED = 2026

QBER_DANH_DINH = [2.0, 5.0, 8.0, 11.0]  # ranh gioi MODE_k | MODE_k+1 (%)
QMAX_X100 = 1500            # 15 % -> q_idx 255
TEN_MODE = ["MODE_0 High speed", "MODE_1 Standard", "MODE_2 Robust",
            "MODE_3 Critical", "MODE_4 Abort"]
KHOI_DONG = 100             # bo 100 chu ky dau (1 s) khi dem: khoi dong tu MODE_4
TY_LE_VUNG_TRE = 0.2        # do rong vung tre = 20 % do rong dai cua che do ben duoi
MUC_TIEU_GIAM = 0.65        # moi kich ban phai giam >= 65 % (du 15 diem so voi yeu cau 50 %)
NGUY_HIEM_MAX = 1.0         # thoi gian chay nhanh hon kenh cho phep <= 1 %
K_XAU = 2                   # so chu ky xac nhan khi XAU DI (tru MODE_4: luon ngay)
K_TOT = 5                   # so chu ky xac nhan khi TOT LEN (moi lan 1 bac)

# ======================= KHOI 1: KENH -> QBER =======================
def qber_ly_thuyet(x):
    """QBER (ty le, 0..0.5) khi tich eta*mu = x. Mo hinh BB84 chuan."""
    p_tin = 1 - np.exp(-x)
    p_det = Y0 + p_tin
    return (0.5 * Y0 + E_DET * p_tin) / p_det

def x_cho_qber(qber_phan_tram):
    """Nguoc lai: tim eta*mu de QBER trung binh (I = 1) bang gia tri cho truoc."""
    q = qber_phan_tram / 100
    return brentq(lambda x: qber_ly_thuyet(x) - q, 1e-9, 10.0)

def chuoi_ar1(n, rho, rng):
    """z[k] = rho*z[k-1] + sqrt(1-rho^2)*e[k], phuong sai 1."""
    from scipy.signal import lfilter
    e = rng.standard_normal(n) * np.sqrt(1 - rho ** 2)
    e[0] = rng.standard_normal()
    return lfilter([1.0], [1.0, -rho], e)

def cuong_do_gg(n, ab, rho, rng):
    """Cuong do Gamma-Gamma trung binh 1, tuong quan thoi gian (AR(1) + copula).
    Sinh M_CON mau con moi chu ky roi lay trung binh: QBER cua 1 chu ky
    duoc uoc luong tren toan cua so 10 ms nen nhieu nhanh bi lam min mot phan."""
    a, b = ab
    nn = n * M_CON
    x = gamma_dist.ppf(norm.cdf(chuoi_ar1(nn, rho, rng)), a, scale=1 / a)
    y = gamma_dist.ppf(norm.cdf(chuoi_ar1(nn, rho, rng)), b, scale=1 / b)
    return (x * y).reshape(n, M_CON).mean(axis=1)

def do_qber(x_tb, I, rng):
    """x_tb: mang eta*mu trung binh theo thoi gian; I: nhieu loan.
    Tra ve (QBER do duoc %, QBER that khong nhieu dem %)."""
    x = x_tb * I
    p_tin = 1 - np.exp(-x)
    p_det = Y0 + p_tin
    p_loi = (0.5 * Y0 + E_DET * p_tin) / p_det
    n_sift = rng.binomial(N_XUNG, p_det * 0.5)          # sifting giu 1/2
    n_loi = rng.binomial(n_sift, p_loi)
    with np.errstate(invalid="ignore", divide="ignore"):
        q_do = np.where(n_sift > 0, n_loi / np.maximum(n_sift, 1), 0.5)
    return q_do * 100, p_loi * 100

# ======================= KHOI 2: LUONG TU HOA =======================
def sang_x100(qber_pt):
    """QBER % -> so nguyen x100 (0..10000) gui qua UART."""
    return np.clip(np.rint(np.asarray(qber_pt) * 100), 0, 10000).astype(np.int64)

def luong_tu(qx100):
    """GIONG HET C: q_idx = min(255, (qx100*255 + 750) / 1500)  (chia nguyen)."""
    qx100 = np.asarray(qx100, dtype=np.int64)
    return np.minimum(255, (qx100 * 255 + QMAX_X100 // 2) // QMAX_X100)

def idx_cua(qber_pt):
    return int(luong_tu(sang_x100(qber_pt)))

T_UP = [idx_cua(v) for v in QBER_DANH_DINH]       # [34, 85, 136, 187]

# ======================= KHOI 3: QUY TAC -> LUT =======================
def che_do_ke_tiep(m, q, t_up, t_dn):
    """Quy tac duy nhat sinh ra LUT.
    u = so nguong len ma q da cham  -> che do toi thieu kenh doi hoi
    d = so nguong xuong ma q con vuot -> che do tot nhat duoc phep
    Xau di: nhay thang toi u (an toan, nhieu bac trong 1 chu ky).
    Tot len: chi len 1 bac moi chu ky va chi khi q da xuong duoi T_dn."""
    u = sum(q >= t for t in t_up)
    d = sum(q > t for t in t_dn)
    if u > m:
        return u
    if d < m:
        return m - 1
    return m

def tao_lut(t_up, t_dn):
    return np.array([[che_do_ke_tiep(m, q, t_up, t_dn) for q in range(256)]
                     for m in range(5)], dtype=np.uint8)

def ghi_lut_h(lut, t_up, t_dn, duong_dan):
    dong = []
    dong.append("/* lut5.h - SINH TU DONG boi qkd5_sim.py, KHONG SUA TAY */")
    dong.append("#ifndef LUT5_H\n#define LUT5_H\n#include <stdint.h>\n")
    dong.append("#define QKD_NMODE 5\n#define QKD_NBIN 256")
    dong.append("#define QKD_QMAX_X100 %d   /* 15.00 %% -> bin 255 */" % QMAX_X100)
    dong.append("#define QKD_K_WORSE  %d   /* chu ky xac nhan khi xau di (MODE_4: ngay) */" % K_XAU)
    dong.append("#define QKD_K_BETTER %d   /* chu ky xac nhan khi tot len (1 bac/lan) */" % K_TOT)
    for k in range(4):
        dong.append("/* ranh gioi %d|%d: T_up = %3d (%.2f %%), T_dn = %3d (%.2f %%) */"
                    % (k, k + 1, t_up[k], t_up[k] * 15 / 255, t_dn[k], t_dn[k] * 15 / 255))
    dong.append("static const uint8_t QKD_T_UP[4] = {%s};" % ", ".join(map(str, t_up)))
    dong.append("static const uint8_t QKD_T_DN[4] = {%s};" % ", ".join(map(str, t_dn)))
    dong.append("/* Hysteresis_LUT[che do hien tai][q_idx] -> che do ke tiep */")
    dong.append("static const uint8_t Hysteresis_LUT[QKD_NMODE][QKD_NBIN] = {")
    for m in range(5):
        dong.append("  { /* MODE_%d */" % m)
        for i in range(0, 256, 32):
            dong.append("    " + ",".join(str(v) for v in lut[m, i:i + 32]) + ",")
        dong.append("  },")
    dong.append("};")
    dong.append("/* Nguong don (so sanh): Single_LUT[q_idx] */")
    don = [sum(q >= t for t in t_up) for q in range(256)]
    dong.append("static const uint8_t Single_LUT[QKD_NBIN] = {")
    for i in range(0, 256, 32):
        dong.append("  " + ",".join(str(v) for v in don[i:i + 32]) + ",")
    dong.append("};\n#endif")
    Path(duong_dan).write_text("\n".join(dong) + "\n", encoding="utf-8")

# ======================= KHOI 4: HAI BO DIEU KHIEN =======================
def chay_lut(q_idx, lut, k_tot=None, k_xau=None, m0=4):
    """GIONG HET qkd_core.c.
    Lop 1 (tre bien do): ung vien uv = LUT[m][q].
    Lop 2 (tre thoi gian, bat doi xung):
      uv xau hon m : chap nhan khi lap lai K_XAU chu ky lien tiep; uv = MODE_4 thi ngay
      uv tot hon m : chap nhan khi lap lai K_TOT chu ky lien tiep (LUT chi cho len 1 bac)
      uv = m       : xoa ca hai bo dem"""
    k_tot = K_TOT if k_tot is None else k_tot
    k_xau = K_XAU if k_xau is None else k_xau
    m, d_tot, d_xau = m0, 0, 0
    out = np.empty(len(q_idx), dtype=np.int64)
    for k, q in enumerate(q_idx):
        uv = lut[m][q]
        if uv > m:
            d_tot = 0
            d_xau += 1
            if uv == 4 or d_xau >= k_xau:
                m, d_xau = uv, 0
        elif uv < m:
            d_xau = 0
            d_tot += 1
            if d_tot >= k_tot:
                m, d_tot = uv, 0
        else:
            d_tot = d_xau = 0
        out[k] = m
    return out

def chay_don(q_idx, t_up):
    q = np.asarray(q_idx)
    return sum((q >= t).astype(np.int64) for t in t_up)

# ======================= KHOI 5: THUOC DO =======================
def che_do_ly_tuong(qber_that):
    """Che do dung voi kenh 'that' (QBER khong nhieu dem, trung binh 25 chu ky)."""
    tb = np.convolve(qber_that, np.ones(W_LT) / W_LT, mode="same")
    return sum((tb >= v).astype(np.int64) for v in QBER_DANH_DINH)

def thuoc_do(m, ly_tuong):
    m, ly_tuong = m[KHOI_DONG:], ly_tuong[KHOI_DONG:]
    doi = np.flatnonzero(np.diff(m)) + 1          # chi so cac lan chuyen
    n = len(doi)
    khong_can = 0                                  # bi dao nguoc trong <= W_F chu ky
    for i in range(n - 1):
        if doi[i + 1] - doi[i] <= W_F and m[doi[i + 1]] == m[doi[i] - 1]:
            khong_can += 1
    b = W_LT // 2
    mm, lt = m[b:-b], ly_tuong[b:-b]
    phut = len(m) * TC_MS / 60000
    return dict(N=n, N_phut=n / phut, khong_can=khong_can,
                nguy_hiem=100 * np.mean(mm < lt),       # nhanh hon kenh cho phep
                bao_thu=100 * np.mean(mm > lt))         # cham hon can thiet

def do_tre(m, k_buoc, muc, huong):
    """So chu ky tu buoc nhay toi khi che do dat muc (huong +1: xau di, -1: tot len)."""
    sau = m[k_buoc:]
    ok = np.flatnonzero(sau >= muc) if huong > 0 else np.flatnonzero(sau <= muc)
    return int(ok[0]) if len(ok) else len(sau)

# ======================= KHOI 6: KICH BAN =======================
def ho_so(ten, n=N_MAU):
    """Tra ve (QBER trung binh theo thoi gian %, tham so nhieu, mo ta)."""
    t = np.arange(n)
    if ten == "S1_on_dinh":
        return np.full(n, 1.0), NHIEU_YEU, "Kenh tot on dinh, QBER 1 %"
    if ten == "S2_quanh_2":
        return np.full(n, 2.0), NHIEU_YEU, "Dao dong quanh 2 % (MODE_0|1)"
    if ten == "S3_quanh_5":
        return np.full(n, 5.0), NHIEU_YEU, "Dao dong quanh 5 % (MODE_1|2)"
    if ten == "S4_quanh_8":
        return np.full(n, 8.0), NHIEU_YEU, "Dao dong quanh 8 % (MODE_2|3)"
    if ten == "S5_quanh_11":
        return np.full(n, 11.0), NHIEU_YEU, "Dao dong quanh 11 % (MODE_3|4)"
    if ten == "S6_xau_roi_hoi":
        q = np.interp(t, [0, n * .1, n * .5, n * .9, n], [1, 1, 13, 1, 1])
        return q, NHIEU_YEU, "Xau dan 1 -> 13 % roi hoi phuc"
    if ten == "S7_dot_bien":
        q = np.select([t < n * .25, t < n * .5, t < n * .75], [1.0, 6.0, 12.0], 3.0)
        return q, NHIEU_YEU, "Buoc nhay 1 -> 6 -> 12 -> 3 %"
    if ten == "S8_nhieu_manh":
        return np.full(n, 3.5), NHIEU_VUA, "Nhieu loan vua (SI ~ 0.9), QBER 3.5 %"
    if ten == "S9_mat_tin_hieu":
        q = np.where((t >= n * .4) & (t < n * .45), 50.0, 3.0)
        return q, NHIEU_YEU, "Mat tin hieu 150 ms giua chung"
    raise ValueError(ten)

KICH_BAN = ["S1_on_dinh", "S2_quanh_2", "S3_quanh_5", "S4_quanh_8", "S5_quanh_11",
            "S6_xau_roi_hoi", "S7_dot_bien", "S8_nhieu_manh", "S9_mat_tin_hieu"]

def sinh_kich_ban(ten, seed, rho=RHO):
    rng = np.random.default_rng(seed)
    q_tb, ab, _ = ho_so(ten)
    x_tb = np.array([x_cho_qber(min(v, 49.9)) if v < 49 else 0.0 for v in q_tb])
    I = cuong_do_gg(len(q_tb), ab, rho, rng)
    q_do, q_that = do_qber(x_tb, I, rng)
    q_that = np.where(x_tb == 0, 50.0, q_that)
    return q_do, q_that

# ======================= KHOI 7: CHON K =======================
def nguong_xuong():
    """T_dn[k] = T_up[k] - 20 % do rong dai cua che do k."""
    w = [max(1, round(TY_LE_VUNG_TRE * (T_UP[k] - (T_UP[k - 1] if k else 0)))) for k in range(4)]
    return [t - x for t, x in zip(T_UP, w)], w

KB_DAO_DONG = ["S2_quanh_2", "S3_quanh_5", "S4_quanh_8", "S5_quanh_11", "S8_nhieu_manh"]

def quet_k(lut, ds_xau=(1, 2, 3), ds_tot=(2, 3, 4, 5, 6, 8), so_seed=8):
    """Chon cap (K_XAU, K_TOT) co tong K nho nhat (phan ung nhanh nhat) thoa ca 3 dieu kien:
      (a) moi kich ban giam >= MUC_TIEU_GIAM so lan chuyen (tau_c = 2 ms)
      (b) cac kich ban dao dong van giam >= MUC_TIEU_GIAM khi tau_c = 10 ms
      (c) thoi gian 'nhanh hon kenh cho phep' <= NGUY_HIEM_MAX % o moi kich ban (tau_c = 2 ms)
    Bo qua kich ban ma nguong don chuyen qua it (< 20 lan) vi ty le giam vo nghia."""
    du = []
    for ten in KICH_BAN:
        for i in range(so_seed):
            q_do, q_that = sinh_kich_ban(ten, SEED + 500 + i)
            du.append((ten, 2.0, luong_tu(sang_x100(q_do)), che_do_ly_tuong(q_that)))
    r10 = float(np.exp(-1.0 / 10.0))
    for ten in KB_DAO_DONG:
        for i in range(so_seed):
            q_do, q_that = sinh_kich_ban(ten, SEED + 700 + i, r10)
            du.append((ten, 10.0, luong_tu(sang_x100(q_do)), che_do_ly_tuong(q_that)))
    don = [thuoc_do(chay_don(q, T_UP), lt) for (_, _, q, lt) in du]
    bang, kha_thi = [], []
    for kx in ds_xau:
        for kt in ds_tot:
            hys = [thuoc_do(chay_lut(q, lut, k_tot=kt, k_xau=kx), lt) for (_, _, q, lt) in du]
            nhom = {}
            for (ten, tau, _, _), a, b in zip(du, hys, don):
                g = nhom.setdefault((ten, tau), [0, 0, []])
                g[0] += a["N"]; g[1] += b["N"]; g[2].append(a["nguy_hiem"])
            giam = {k: 1 - v[0] / v[1] for k, v in nhom.items() if v[1] >= 20 * so_seed}
            nguy = max(np.mean(v[2]) for k, v in nhom.items() if k[1] == 2.0)   # dieu kien danh dinh
            ok = min(giam.values()) >= MUC_TIEU_GIAM and nguy <= NGUY_HIEM_MAX
            ten_min = min(giam, key=giam.get)
            bang.append(dict(K_XAU=kx, K_TOT=kt, giam_min_pt=round(100 * min(giam.values()), 1),
                             kich_ban_kem_nhat="%s tau=%g" % ten_min, nguy_hiem_max_pt=round(nguy, 2),
                             dat="x" if ok else ""))
            print("  K_XAU %d  K_TOT %d  giam min %5.1f %% (%s)  nguy hiem max %.2f %%  %s"
                  % (kx, kt, 100 * min(giam.values()), bang[-1]["kich_ban_kem_nhat"], nguy, "DAT" if ok else ""))
            if ok:
                kha_thi.append((kx + kt, kx, kt))
    if not kha_thi:
        return K_XAU, K_TOT, bang
    _, kx, kt = min(kha_thi)
    return kx, kt, bang

# ======================= KHOI 8: DANH GIA VA XUAT FILE =======================
def danh_gia(lut, rho=RHO, so_seed=SO_SEED):
    hang = []
    for ten in KICH_BAN:
        acc = {"don": [], "hys": []}
        for s in range(so_seed):
            q_do, q_that = sinh_kich_ban(ten, SEED + 1000 * s, rho)
            q = luong_tu(sang_x100(q_do))
            lt = che_do_ly_tuong(q_that)
            acc["don"].append(thuoc_do(chay_don(q, T_UP), lt))
            acc["hys"].append(thuoc_do(chay_lut(q, lut), lt))
        tb = {k: {f: float(np.mean([d[f] for d in v])) for f in v[0]} for k, v in acc.items()}
        giam = 1 - tb["hys"]["N"] / tb["don"]["N"] if tb["don"]["N"] else float("nan")
        hang.append(dict(kich_ban=ten,
                         N_don=round(tb["don"]["N"], 1), N_hys=round(tb["hys"]["N"], 1),
                         giam_pt=round(100 * giam, 1),
                         lan_phut_don=round(tb["don"]["N_phut"], 1),
                         lan_phut_hys=round(tb["hys"]["N_phut"], 1),
                         khong_can_don=round(tb["don"]["khong_can"], 1),
                         khong_can_hys=round(tb["hys"]["khong_can"], 1),
                         nguy_hiem_don=round(tb["don"]["nguy_hiem"], 2),
                         nguy_hiem_hys=round(tb["hys"]["nguy_hiem"], 2),
                         bao_thu_don=round(tb["don"]["bao_thu"], 2),
                         bao_thu_hys=round(tb["hys"]["bao_thu"], 2)))
    return hang

def do_tre_buoc(lut, so_seed=SO_SEED):
    """Buoc nhay o tung ranh gioi: tu 1.3x -> 0.7x (tot len) va nguoc lai (xau di)."""
    hang = []
    for k, v in enumerate(QBER_DANH_DINH):
        for huong, (a, b) in (("xau_di", (0.7, 1.3)), ("tot_len", (1.3, 0.7))):
            td, th = [], []
            for s in range(so_seed):
                rng = np.random.default_rng(SEED + 7 * s + k)
                n = 400
                q_tb = np.where(np.arange(n) < 200, v * a, v * b)
                x_tb = np.array([x_cho_qber(z) for z in q_tb])
                q_do, _ = do_qber(x_tb, cuong_do_gg(n, NHIEU_YEU, RHO, rng), rng)
                q = luong_tu(sang_x100(q_do))
                m_d, m_h = chay_don(q, T_UP), chay_lut(q, lut)
                if huong == "xau_di":
                    td.append(do_tre(m_d, 200, k + 1, +1)); th.append(do_tre(m_h, 200, k + 1, +1))
                else:
                    td.append(do_tre(m_d, 200, k, -1)); th.append(do_tre(m_h, 200, k, -1))
            hang.append(dict(ranh_gioi=f"{k}|{k+1}", huong=huong,
                             tre_don_ms=round(np.median(td) * TC_MS, 0),
                             tre_hys_ms=round(np.median(th) * TC_MS, 0),
                             tre_hys_p95_ms=round(np.percentile(th, 95) * TC_MS, 0)))
    return hang

def ghi_csv(hang, duong_dan):
    import csv
    with open(duong_dan, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(hang[0].keys()))
        w.writeheader(); w.writerows(hang)

def xuat_kich_ban_va_golden(lut, thu_muc):
    """File .bin: chuoi uint16 LE qber_x100 (dung de PC gui qua UART).
    golden.csv: q_idx va che do mong doi cho ca hai bo dieu khien (de doi chieu C/MCU)."""
    thu_muc.mkdir(parents=True, exist_ok=True)
    mo_ta = {}
    for ten in KICH_BAN:
        q_do, _ = sinh_kich_ban(ten, SEED)
        x100 = sang_x100(q_do)
        q = luong_tu(x100)
        m_d, m_h = chay_don(q, T_UP), chay_lut(q, lut)
        raw = struct.pack("<%dH" % len(x100), *x100.tolist())
        (thu_muc / f"{ten}.bin").write_bytes(raw)
        with open(thu_muc / f"{ten}_golden.csv", "w", encoding="utf-8") as f:
            f.write("seq,qber_x100,q_idx,mode_single,mode_hyst\n")
            for i in range(len(q)):
                f.write(f"{i},{x100[i]},{q[i]},{m_d[i]},{m_h[i]}\n")
        mo_ta[ten] = dict(mo_ta=ho_so(ten)[2], so_mau=len(x100), seed=SEED,
                          sha256=hashlib.sha256(raw).hexdigest())
    (thu_muc / "kich_ban.json").write_text(json.dumps(mo_ta, indent=2, ensure_ascii=False),
                                          encoding="utf-8")

def ve(lut, thu_muc):
    import matplotlib; matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    ds = [("S3_quanh_5", "Dao động quanh 5 % (phóng to 5 s)", (10, 15)),
          ("S6_xau_roi_hoi", "Xấu dần 1 → 13 % rồi hồi phục", None),
          ("S7_dot_bien", "Bước nhảy 1 → 6 → 12 → 3 %", None)]
    fig, ax = plt.subplots(6, 1, figsize=(11, 11), gridspec_kw=dict(height_ratios=[1, 1.2] * 3))
    for i, (ten, tieu_de, cua_so) in enumerate(ds):
        q_do, _ = sinh_kich_ban(ten, SEED)
        q = luong_tu(sang_x100(q_do))
        t = np.arange(len(q)) * TC_MS / 1000
        a, b = ax[2 * i], ax[2 * i + 1]
        a.plot(t, q_do, color="0.45", lw=0.6)
        for v in QBER_DANH_DINH:
            a.axhline(v, color="tab:orange", ls=":", lw=0.8)
        a.set_ylim(0, 16); a.set_ylabel("QBER (%)"); a.set_title(tieu_de, fontsize=10, loc="left")
        b.step(t, chay_don(q, T_UP), where="post", color="tab:red", lw=0.7, alpha=0.55, label="Ngưỡng đơn")
        b.step(t, chay_lut(q, lut), where="post", color="tab:blue", lw=1.6, label="LUT hysteresis + xác nhận")
        b.set_ylim(-0.4, 4.4); b.set_yticks(range(5)); b.set_ylabel("MODE"); b.invert_yaxis()
        if cua_so:
            a.set_xlim(*cua_so); b.set_xlim(*cua_so)
        if i == 0:
            b.legend(loc="lower right", fontsize=8, ncol=2)
    ax[-1].set_xlabel("Thời gian (s)")
    fig.tight_layout(); fig.savefig(thu_muc / "bieu_do_che_do.png", dpi=120); plt.close(fig)

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    print("T_up (q_idx):", T_UP)
    global K_XAU, K_TOT
    t_dn, w = nguong_xuong()
    lut = tao_lut(T_UP, t_dn)
    if "--nhanh" not in sys.argv:
        print("KHOI 7: quet cap (K_XAU, K_TOT)")
        K_XAU, K_TOT, b = quet_k(lut); ghi_csv(b, OUT / "quet_K.csv")
    print("Chot: K_XAU = %d (%d ms), K_TOT = %d (%d ms)" % (K_XAU, K_XAU * TC_MS, K_TOT, K_TOT * TC_MS))
    ghi_lut_h(lut, T_UP, t_dn, OUT / "lut5.h")
    fw = OUT.parent / "firmware" / "core"          # chep thang vao firmware
    if fw.is_dir():
        ghi_lut_h(lut, T_UP, t_dn, fw / "lut5.h")
    np.savetxt(OUT / "lut5.csv", lut, fmt="%d", delimiter=",")
    json.dump(dict(T_up=T_UP, T_dn=t_dn, w=w, K_xau=K_XAU, K_tot=K_TOT, Tc_ms=TC_MS,
                   T_up_pt=[round(t * 15 / 255, 2) for t in T_UP],
                   T_dn_pt=[round(t * 15 / 255, 2) for t in t_dn]),
              open(OUT / "nguong_chot.json", "w"), indent=2)
    print("T_dn (q_idx):", t_dn)

    print("KHOI 8: danh gia %d kich ban x %d seed" % (len(KICH_BAN), SO_SEED))
    bang = danh_gia(lut); ghi_csv(bang, OUT / "so_sanh_kich_ban.csv")
    for h in bang:
        print("  %-16s N %7.1f -> %6.1f  giam %5.1f %%  khong can %6.1f -> %5.1f  nguy hiem %.2f -> %.2f %%"
              % (h["kich_ban"], h["N_don"], h["N_hys"], h["giam_pt"], h["khong_can_don"],
                 h["khong_can_hys"], h["nguy_hiem_don"], h["nguy_hiem_hys"]))
    tre = do_tre_buoc(lut); ghi_csv(tre, OUT / "do_tre_buoc.csv")
    for h in tre:
        print("  %s %-8s tre don %4.0f ms  hys %4.0f ms (p95 %4.0f)"
              % (h["ranh_gioi"], h["huong"], h["tre_don_ms"], h["tre_hys_ms"], h["tre_hys_p95_ms"]))
    for tau in (1.0, 10.0):
        r = float(np.exp(-1.0 / tau))
        b = danh_gia(lut, rho=r, so_seed=5)
        g = [h["giam_pt"] for h in b if h["kich_ban"].startswith(("S2", "S3", "S4", "S5"))]
        print("  do nhay tau_c = %.0f ms: giam o kich ban dao dong = %s" % (tau, g))
        ghi_csv(b, OUT / f"so_sanh_tau_{tau:.0f}ms.csv")
    xuat_kich_ban_va_golden(lut, OUT / "kich_ban")
    ve(lut, OUT)
    print("Xong. Ket qua trong", OUT)

if __name__ == "__main__":
    main()
