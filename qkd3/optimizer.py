# -*- coding: utf-8 -*-
"""
Mục 6: optimizer.py - Đánh giá thống kê và so sánh các phương án điều khiển 5 trạng thái QBER:
  - Ngưỡng đơn 5 chế độ (Baseline)
  - Hysteresis đối xứng (±0.3% quanh mốc danh định)
  - Hysteresis bất đối xứng Tuần 5 theo Phương án A (xấu đi nhảy đa bậc, hồi phục từng bậc)
  - So sánh với Phương án B (đa bậc 2 chiều) và Phương án C (từng bậc 1)
  - Quét hệ số co giãn bề rộng vùng trễ để vẽ đường cong đánh đổi (ổn định vs thông lượng/trễ)
"""
from __future__ import annotations

from typing import Sequence
import numpy as np
import pandas as pd

from qkd3.channel_model import qber_gamma_gamma_tq
from qkd3.config import (
    INIT_STATE,
    MUC,
    N,
    QBER_DOWN_THRESHOLDS_PCT,
    QBER_UP_THRESHOLDS_PCT,
    QKD_SNR0_BY_LEVEL,
    RHO,
    SEED,
    TC_DEFAULT_MS,
    TRANSITION_POLICY_ASYMMETRIC,
    TRANSITION_POLICY_MULTI_STEP,
    TRANSITION_POLICY_SINGLE_STEP,
)
from qkd3.controllers import hysteresis_5mode, single_threshold_5mode
from qkd3.metrics import (
    che_do_ly_tuong_5mode,
    dem_chuyen,
    dem_chuyen_khong_can_thiet,
    thong_luong_trung_binh_mbps,
    ty_le_chuyen_phut,
    ty_le_giam_chuyen,
    ty_le_sai,
    ty_le_vi_pham_bao_mat,
)


def so_sanh_cac_phuong_an_5mode(
    so_chuoi: int = 40,
    n: int = N,
    tc_ms: float = TC_DEFAULT_MS,
    seed: int = SEED + 100,
) -> pd.DataFrame:
    """So sánh thống kê các phương án điều khiển 5 chế độ trên tập chuỗi Gamma-Gamma mới."""
    gen = np.random.default_rng(seed)
    rows: list[dict[str, object]] = []

    sym_up = tuple(t + 0.3 for t in QBER_UP_THRESHOLDS_PCT)
    sym_dn = tuple(t - 0.3 for t in QBER_UP_THRESHOLDS_PCT)

    for ten_muc, (a, b) in MUC.items():
        snr0 = QKD_SNR0_BY_LEVEL[ten_muc]
        seqs = [qber_gamma_gamma_tq(a, b, n=n, rho=RHO, snr0=snr0, rng=gen) for _ in range(so_chuoi)]
        lts = [che_do_ly_tuong_5mode(q) for q in seqs]

        configs: list[tuple[str, tuple[float, ...], tuple[float, ...], str | None]] = [
            ("Ngưỡng đơn 5 mức", QBER_UP_THRESHOLDS_PCT, QBER_UP_THRESHOLDS_PCT, None),
            ("Đối xứng ±0.3%", sym_up, sym_dn, TRANSITION_POLICY_ASYMMETRIC),
            ("Tuần 5 - Phương án A (Chốt)", QBER_UP_THRESHOLDS_PCT, QBER_DOWN_THRESHOLDS_PCT, TRANSITION_POLICY_ASYMMETRIC),
            ("Tuần 5 - Đa bậc 2 chiều (B)", QBER_UP_THRESHOLDS_PCT, QBER_DOWN_THRESHOLDS_PCT, TRANSITION_POLICY_MULTI_STEP),
            ("Tuần 5 - Từng bậc 1 (C)", QBER_UP_THRESHOLDS_PCT, QBER_DOWN_THRESHOLDS_PCT, TRANSITION_POLICY_SINGLE_STEP),
        ]

        sw_single_mean = 0.0
        pp_single_mean = 0.0
        for label, up_t, dn_t, policy in configs:
            sw_list, rate_list, unnec_list, err_list, viol_list, kbps_list = [], [], [], [], [], []
            for q, lt in zip(seqs, lts):
                if policy is None:
                    cd = single_threshold_5mode(q, up_pct=up_t)
                else:
                    cd, _, _ = hysteresis_5mode(
                        q, init_state=INIT_STATE, up_pct=up_t, down_pct=dn_t, policy=policy
                    )
                sw_list.append(dem_chuyen(cd))
                rate_list.append(ty_le_chuyen_phut(cd, tc_ms))
                unnec_list.append(dem_chuyen_khong_can_thiet(cd))
                err_list.append(100.0 * ty_le_sai(cd, lt))
                viol_list.append(ty_le_vi_pham_bao_mat(q, cd))
                kbps_list.append(thong_luong_trung_binh_mbps(cd))

            sw_mean = float(np.mean(sw_list))
            pp_mean = float(np.mean(unnec_list))
            if policy is None:
                sw_single_mean = sw_mean
                pp_single_mean = pp_mean

            rows.append({
                "muc_nhieu": ten_muc,
                "phuong_an": label,
                "chuyen_tb": round(sw_mean, 2),
                "lan_phut": round(float(np.mean(rate_list)), 2),
                "giam_pct": round(ty_le_giam_chuyen(sw_single_mean, sw_mean), 2),
                "ping_pong_tb": round(pp_mean, 2),
                "ping_pong_giam_pct": round(ty_le_giam_chuyen(pp_single_mean, pp_mean), 2),
                "sai_che_do_pct": round(float(np.mean(err_list)), 2),
                "vi_pham_11pct": round(float(np.mean(viol_list)), 2),
                "key_rate_mbps": round(float(np.mean(kbps_list)), 2),
            })

    return pd.DataFrame(rows)


def quet_he_so_vung_tre(
    ten_muc: str = "vừa",
    scales: Sequence[float] = (0.0, 0.5, 1.0, 1.5, 2.0),
    so_chuoi: int = 30,
    n: int = N,
    tc_ms: float = TC_DEFAULT_MS,
    seed: int = SEED + 200,
) -> pd.DataFrame:
    """Quét hệ số co giãn bề rộng vùng trễ bất đối xứng (0.0 = ngưỡng đơn, 1.0 = chuẩn Tuần 5)
    để khảo sát đánh đổi giữa số lần chuyển chế độ, thông lượng sinh khóa và độ sai chế độ."""
    gen = np.random.default_rng(seed)
    a, b = MUC[ten_muc]
    snr0 = QKD_SNR0_BY_LEVEL[ten_muc]
    seqs = [qber_gamma_gamma_tq(a, b, n=n, rho=RHO, snr0=snr0, rng=gen) for _ in range(so_chuoi)]
    lts = [che_do_ly_tuong_5mode(q) for q in seqs]

    base_widths = [u - d for u, d in zip(QBER_UP_THRESHOLDS_PCT, QBER_DOWN_THRESHOLDS_PCT)]
    rows: list[dict[str, float]] = []

    for sc in scales:
        down_t = tuple(max(0.1, u - float(sc) * w) for u, w in zip(QBER_UP_THRESHOLDS_PCT, base_widths))
        sw_list, err_list, rate_list = [], [], []
        for q, lt in zip(seqs, lts):
            if sc == 0.0:
                cd = single_threshold_5mode(q)
            else:
                cd, _, _ = hysteresis_5mode(
                    q,
                    init_state=INIT_STATE,
                    up_pct=QBER_UP_THRESHOLDS_PCT,
                    down_pct=down_t,
                    policy=TRANSITION_POLICY_ASYMMETRIC,
                )
            sw_list.append(dem_chuyen(cd))
            err_list.append(100.0 * ty_le_sai(cd, lt))
            rate_list.append(thong_luong_trung_binh_mbps(cd))

        rows.append({
            "deadband_scale": float(sc),
            "avg_deadband_pct": round(float(sc) * float(np.mean(base_widths)), 3),
            "switches_mean": round(float(np.mean(sw_list)), 2),
            "switch_rate_per_min": round(float(np.mean(sw_list)) / ((n * tc_ms) / 60_000.0), 2),
            "mode_error_pct": round(float(np.mean(err_list)), 2),
            "avg_key_rate_mbps": round(float(np.mean(rate_list)), 2),
        })

    return pd.DataFrame(rows)


if __name__ == "__main__":
    df_cmp = so_sanh_cac_phuong_an_5mode(so_chuoi=30)
    print("=== SO SÁNH CÁC PHƯƠNG ÁN 5 TRẠNG THÁI (30 chuỗi/mức) ===")
    print(df_cmp.to_string(index=False))
    print("\n=== QUÉT HỆ SỐ VÙNG TRỄ (MỨC VỪA) ===")
    print(quet_he_so_vung_tre(so_chuoi=20).to_string(index=False))
