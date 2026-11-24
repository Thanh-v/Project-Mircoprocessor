# -*- coding: utf-8 -*-
"""
Mục 7: lut_generator.py - Tạo bảng tra 2 chiều Hysteresis_LUT[5][256] (1280 byte Flash)
theo Phương án A (xấu đi nhảy đa bậc tức thời, hồi phục từng bậc 1),
kiểm chứng 6 trường hợp biên Tuần 5, đối chiếu 100% với Python và xuất file header C (lut.h).
"""
from __future__ import annotations

from pathlib import Path
from typing import Iterable, Sequence
import numpy as np
import pandas as pd

from qkd3.channel_model import qber_gamma_gamma_tq
from qkd3.config import (
    ALARM_CRITICAL_ABORT,
    ALARM_NORMAL,
    ALARM_WARNING,
    FLASH_LUT_LIMIT_BYTES,
    INIT_STATE,
    LUT_HEADER_FILENAME,
    MCU_CLOCK_HZ,
    MCU_NAME,
    MODE_0,
    MODE_1,
    MODE_2,
    MODE_3,
    MODE_4,
    MODE_ALARM_FLAGS,
    MODE_KEY_RATES_MBPS,
    MUC,
    N,
    NBIN,
    NMODES,
    QBER_DOWN_THRESHOLDS_PCT,
    QBER_MAX_PCT,
    QBER_UP_THRESHOLDS_PCT,
    QKD_SNR0_BY_LEVEL,
    Q_IDX_DOWN_THRESHOLDS,
    Q_IDX_UP_THRESHOLDS,
    RHO,
    SEED,
    TRANSITION_POLICY_DEFAULT,
)
from qkd3.controllers import (
    hysteresis_5mode,
    next_state_5mode_idx,
    quantize_qber,
    single_threshold_mode_idx,
)
from qkd3.metrics import dem_chuyen


def tao_hysteresis_lut_5mode(
    up_idx: Sequence[int] = Q_IDX_UP_THRESHOLDS,
    down_idx: Sequence[int] = Q_IDX_DOWN_THRESHOLDS,
    policy: str = TRANSITION_POLICY_DEFAULT,
) -> np.ndarray:
    """Sinh mảng 2 chiều Hysteresis_LUT[5][256] (uint8, 1280 byte Flash)."""
    lut = np.zeros((NMODES, NBIN), dtype=np.uint8)
    for cur in range(NMODES):
        for qi in range(NBIN):
            lut[cur, qi] = next_state_5mode_idx(
                cur, qi, up_idx=up_idx, down_idx=down_idx, policy=policy
            )
    return lut


def tao_single_threshold_lut(
    up_idx: Sequence[int] = Q_IDX_UP_THRESHOLDS,
) -> np.ndarray:
    """Sinh bảng ngưỡng đơn 5 chế độ Single_Threshold_LUT[256] (256 byte Flash) để đối chứng trên MCU."""
    lut = np.zeros(NBIN, dtype=np.uint8)
    for qi in range(NBIN):
        lut[qi] = single_threshold_mode_idx(qi, up_idx=up_idx)
    return lut


def chay_lut_5mode(
    qber_seq: Iterable[float] | np.ndarray,
    lut: np.ndarray,
    init_state: int = INIT_STATE,
) -> tuple[list[int], list[int], list[int]]:
    """Mô phỏng phép tra bảng O(1) trên MCU: next_state = Hysteresis_LUT[current_state][q_idx]."""
    cur = int(init_state)
    states: list[int] = []
    alarms: list[int] = []
    switches: list[int] = []

    for qi in quantize_qber(qber_seq):
        nxt = int(lut[cur, int(qi)])
        sw = 1 if nxt != cur else 0
        cur = nxt
        states.append(cur)
        alarms.append(MODE_ALARM_FLAGS[cur])
        switches.append(sw)

    return states, alarms, switches


def kiem_thu_truong_hop_bien(lut: np.ndarray) -> pd.DataFrame:
    """Kiểm thử 7 trường hợp biên (gồm 6 kịch bản Tuần 5 Mục 4.1 đã chuẩn hóa theo Phương án A
    + trường hợp nhảy đa bậc tức thời khi kênh xấu đi đột ngột)."""
    cases: list[tuple[str, int, int, int, int, int]] = [
        ("1. Khởi tạo Fail-Safe (Reset)", MODE_4, 187, MODE_4, 0, ALARM_CRITICAL_ABORT),
        ("2. Hồi phục 1 bậc từ MODE_4 khi kênh tốt (q=20)", MODE_4, 20, MODE_3, 1, ALARM_WARNING),
        ("3. Dao động trong Deadband 0<->1 (q=30)", MODE_1, 30, MODE_1, 0, ALARM_NORMAL),
        ("4. Kênh xấu đi chạm ngưỡng trên 5.0% (q=85)", MODE_1, 85, MODE_2, 1, ALARM_NORMAL),
        ("5. Kênh suy hao đột ngột vượt 11% (q=195)", MODE_0, 195, MODE_4, 1, ALARM_CRITICAL_ABORT),
        ("6. Kiểm tra biên cực đại uint8_t (q=255)", MODE_4, 255, MODE_4, 0, ALARM_CRITICAL_ABORT),
        ("7. Nhảy đa bậc bảo vệ khi xấu đột ngột (q=150)", MODE_0, 150, MODE_3, 1, ALARM_WARNING),
    ]
    rows: list[dict[str, object]] = []
    for desc, s_in, q_idx, s_exp, sw_exp, alarm_exp in cases:
        s_got = int(lut[s_in, q_idx])
        sw_got = 1 if s_got != s_in else 0
        alarm_got = MODE_ALARM_FLAGS[s_got]
        passed = (s_got == s_exp) and (sw_got == sw_exp) and (alarm_got == alarm_exp)
        rows.append({
            "kich_ban": desc,
            "st_in": s_in,
            "q_idx": q_idx,
            "st_expected": s_exp,
            "st_got": s_got,
            "switch_got": sw_got,
            "alarm_hex": f"0x{alarm_got:02X}",
            "passed": passed,
        })
    return pd.DataFrame(rows)


def so_sanh_lut_voi_python(
    lut: np.ndarray,
    so_chuoi: int = 30,
    seed: int = SEED + 500,
) -> pd.DataFrame:
    """Đối chiếu sai lệch giữa hàm hysteresis_5mode() và phép tra bảng Hysteresis_LUT[5][256]."""
    gen = np.random.default_rng(seed)
    rows: list[dict[str, object]] = []
    for ten, (a, b) in MUC.items():
        snr0 = QKD_SNR0_BY_LEVEL[ten]
        lech_list, sw_py_list, sw_lut_list = [], [], []
        for _ in range(so_chuoi):
            qber = qber_gamma_gamma_tq(a, b, n=N, rho=RHO, snr0=snr0, rng=gen)
            st_py, _, _ = hysteresis_5mode(qber, init_state=INIT_STATE)
            st_lut, _, _ = chay_lut_5mode(qber, lut, init_state=INIT_STATE)
            lech_list.append(float(np.mean(np.asarray(st_py) != np.asarray(st_lut))))
            sw_py_list.append(dem_chuyen(st_py))
            sw_lut_list.append(dem_chuyen(st_lut))
        rows.append({
            "muc_nhieu": ten,
            "lech_mau_pct": round(100.0 * float(np.mean(lech_list)), 4),
            "doi_python_tb": round(float(np.mean(sw_py_list)), 2),
            "doi_lut_tb": round(float(np.mean(sw_lut_list)), 2),
        })
    return pd.DataFrame(rows)


def ghi_lut_h(
    lut: np.ndarray,
    single_lut: np.ndarray | None = None,
    ten_file: str | Path = f"outputs/{LUT_HEADER_FILENAME}",
    policy: str = TRANSITION_POLICY_DEFAULT,
) -> Path:
    """Xuất file header C (lut.h) lưu bảng Hysteresis_LUT[5][256] trong Flash nội STM32F411CEU6."""
    if lut.shape != (NMODES, NBIN):
        raise ValueError(f"Kích thước LUT phải là ({NMODES}, {NBIN}), nhận {lut.shape}")
    s_lut = tao_single_threshold_lut() if single_lut is None else np.asarray(single_lut, dtype=np.uint8)
    total_bytes = int(lut.nbytes)
    if (total_bytes + int(s_lut.nbytes)) > FLASH_LUT_LIMIT_BYTES:
        raise ValueError(f"Tổng dung lượng LUT vượt giới hạn Flash ({FLASH_LUT_LIMIT_BYTES} B)")

    out_path = Path(ten_file)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    alarm_str = ",".join(f"0x{a:02X}U" for a in MODE_ALARM_FLAGS)
    rate_str = ",".join(f"{int(round(r * 10))}U" for r in MODE_KEY_RATES_MBPS)

    lines: list[str] = [
        "/* Auto-generated by qkd3/lut_generator.py - DO NOT EDIT MANUALLY */",
        "#ifndef QKD3_LUT_H",
        "#define QKD3_LUT_H",
        "",
        "#include <stdint.h>",
        "",
        f"#define QKD3_MCU_NAME          \"{MCU_NAME}\"",
        f"#define QKD3_MCU_CLOCK_HZ      {MCU_CLOCK_HZ}UL",
        f"#define QKD3_NMODES            {NMODES}U",
        f"#define NBIN                   {NBIN}U",
        f"#define QKD3_INIT_STATE        {INIT_STATE}U  /* MODE_4 Fail-Safe */",
        f"#define QKD3_LUT_SIZE_BYTES    {total_bytes}U  /* 5 x 256 = 1280 B (1.25 KB <= 32 KB) */",
        f"/* Policy: {policy} (fast multi-step degrade, 1-step safe recovery) */",
        f"/* Quantization: q_idx = clamp(floor(QBER / {QBER_MAX_PCT:.1f} * 255 + 0.5), 0, 255) */",
        f"/* T_up (%)   : {QBER_UP_THRESHOLDS_PCT} -> q_idx {Q_IDX_UP_THRESHOLDS} */",
        f"/* T_down (%) : {QBER_DOWN_THRESHOLDS_PCT} -> q_idx {Q_IDX_DOWN_THRESHOLDS} */",
        "",
        f"static const uint8_t Mode_Alarm_LUT[QKD3_NMODES] = {{{alarm_str}}};",
        f"static const uint8_t Mode_Rate_x10_LUT[QKD3_NMODES] = {{{rate_str}}};",
        "",
        "/* Single-threshold baseline LUT (256 B Flash) for on-MCU benchmark */",
        "static const uint8_t Single_Threshold_LUT[NBIN] = {",
        "  " + ",".join(str(int(v)) for v in s_lut),
        "};",
        "",
        "/* 5-state Asymmetric Hysteresis LUT: Hysteresis_LUT[current_state][q_idx] */",
        "static const uint8_t Hysteresis_LUT[QKD3_NMODES][NBIN] = {",
    ]
    for cur in range(NMODES):
        row_str = ",".join(str(int(v)) for v in lut[cur])
        lines.append(f"  /* MODE_{cur} */ {{{row_str}}},")
    lines.extend([
        "};",
        "",
        "static inline uint8_t qkd3_lut_next_state(uint8_t cur_state, uint8_t q_idx) {",
        "  uint8_t s = (cur_state < QKD3_NMODES) ? cur_state : QKD3_INIT_STATE;",
        "  return Hysteresis_LUT[s][q_idx];",
        "}",
        "",
        "static inline uint8_t qkd3_single_next_state(uint8_t q_idx) {",
        "  return Single_Threshold_LUT[q_idx];",
        "}",
        "",
        "static inline uint8_t qkd3_mode_alarm(uint8_t state) {",
        "  uint8_t s = (state < QKD3_NMODES) ? state : QKD3_INIT_STATE;",
        "  return Mode_Alarm_LUT[s];",
        "}",
        "",
        "#endif /* QKD3_LUT_H */",
        "",
    ])

    out_path.write_text("\n".join(lines), encoding="ascii")
    return out_path


if __name__ == "__main__":
    lut = tao_hysteresis_lut_5mode()
    print("=== KIỂM THỬ 7 TRƯỜNG HỢP BIÊN (PHƯƠNG ÁN A) ===")
    print(kiem_thu_truong_hop_bien(lut).to_string(index=False))
    print("\n=== ĐỐI CHIẾU PYTHON VS LUT ===")
    print(so_sanh_lut_voi_python(lut, so_chuoi=20).to_string(index=False))
    p = ghi_lut_h(lut)
    print(f"Đã xuất {p} ({lut.nbytes} bytes <= {FLASH_LUT_LIMIT_BYTES} bytes Flash)")
