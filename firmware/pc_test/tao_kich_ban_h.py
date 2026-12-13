# -*- coding: utf-8 -*-
"""tao_kich_ban_h.py - Dong goi 7 kich ban (q_idx) vao firmware de chay doc lap, khong can PC.
Chay sau qkd3_sim.py:  python tao_kich_ban_h.py
Ghi ra firmware/qkd3_arduino/kich_ban_data.h"""
import csv
from pathlib import Path
import numpy as np
import qkd3_sim as sim

lut = sim.tao_lut(sim.T_UP, sim.nguong_xuong()[0])

GOC = Path(__file__).resolve().parent.parent
KB = GOC / "ket_qua" / "kich_ban"
RA = GOC / "firmware" / "qkd3_arduino" / "kich_ban_data.h"
DS = [("S1_on_dinh", "S1 On dinh 1%"), ("S2_quanh_5", "S2 Quanh 5%"),
      ("S3_quanh_11", "S3 Quanh 11%"), ("S4_xau_roi_hoi", "S4 Xau roi hoi"),
      ("S5_dot_bien", "S5 Dot bien"), ("S6_nhieu_manh", "S6 Nhieu manh"),
      ("S7_mat_tin_hieu", "S7 Mat tin hieu")]
BUOC_CHAM = 10        # toc do cham: lay 1 trong 10 mau, 100 ms/mau -> van du hinh dang kich ban trong 30 s

def so_lan(modes, dau=2):  # dem lan chuyen, tinh tu che do khoi dong (do)
    n, m = 0, dau
    for x in modes:
        n += x != m; m = x
    return n

dong = ["/* kich_ban_data.h - SINH TU DONG boi tao_kich_ban_h.py, KHONG SUA TAY */",
        "#ifndef KICH_BAN_DATA_H\n#define KICH_BAN_DATA_H\n#include <stdint.h>",
        "#define KB_SO %d" % len(DS), "#define KB_BUOC_CHAM %d" % BUOC_CHAM]
bang = []
for i, (ten, nhan) in enumerate(DS):
    rows = list(csv.DictReader(open(KB / f"{ten}_golden.csv", encoding="utf-8")))
    q = [int(r["q_idx"]) for r in rows]
    ms = [int(r["mode_single"]) for r in rows]; mh = [int(r["mode_hyst"]) for r in rows]
    dong.append("static const uint8_t KB_Q%d[%d] = {" % (i, len(q)))
    for k in range(0, len(q), 40):
        dong.append("  " + ",".join(map(str, q[k:k + 40])) + ",")
    dong.append("};")
    qc = np.array(q[::BUOC_CHAM])                     # cung chuoi firmware dung o toc do cham
    mcd, mch = sim.chay_don(qc, sim.T_UP), sim.chay_lut(qc, lut)
    bang.append((nhan, i, len(q), so_lan(ms), so_lan(mh), so_lan(mcd), so_lan(mch)))
dong.append("typedef struct { const char *ten; const uint8_t *q; uint16_t n;")
dong.append("  uint16_t nd_full, nh_full, nd_cham, nh_cham; } kb_t;   /* so lan chuyen mong doi (golden) */")
dong.append("static const kb_t KB[KB_SO] = {")
for nhan, i, n, a, b, c, d in bang:
    dong.append('  { "%s", KB_Q%d, %d, %d, %d, %d, %d },' % (nhan, i, n, a, b, c, d))
dong.append("};\n#endif")
RA.write_text("\n".join(dong) + "\n", encoding="utf-8")
print("Da ghi", RA)
for r in bang:
    print("  %-16s n=%d  golden: day du %d->%d, cham %d->%d" % (r[0], r[2], r[3], r[4], r[5], r[6]))
