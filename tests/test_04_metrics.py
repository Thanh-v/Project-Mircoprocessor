# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 4: qkd3/metrics.py (thước đo hệ 5 trạng thái QBER)."""
import numpy as np
import pytest

from qkd3.config import MODE_0, MODE_1, MODE_2, MODE_3, MODE_4
from qkd3.controllers import hysteresis_5mode, single_threshold_5mode
from qkd3.metrics import (
    dem_chuyen,
    dem_chuyen_chi_tiet,
    dem_chuyen_khong_can_thiet,
    do_tre_phan_ung_mau,
    thong_luong_trung_binh_mbps,
    tong_hop_chi_so_5mode,
    tre_dap_ung_ms,
    ty_le_chuyen_phut,
    ty_le_giam_chuyen,
    ty_le_vi_pham_bao_mat,
)


def test_switch_counting_and_rate_per_minute():
    # 600 mẫu với Tc = 100 ms -> đúng 1 phút
    modes = [MODE_0] * 600
    modes[100:200] = [MODE_2] * 100  # 1 hạ tốc độ, 1 nâng tốc độ
    modes[300:400] = [MODE_4] * 100  # 1 hạ tốc độ, 1 nâng tốc độ
    total, deg, rec = dem_chuyen_chi_tiet(modes)
    assert (total, deg, rec) == (4, 2, 2)
    assert dem_chuyen(modes) == 4
    assert abs(ty_le_chuyen_phut(modes, tc_ms=100.0) - 4.0) < 1e-9


def test_unnecessary_ping_pong_ignores_stepwise_recovery():
    # Hồi phục từng bậc MODE_4 -> MODE_3 -> MODE_2 -> MODE_1 -> MODE_0 cùng chiều: KHÔNG phải ping-pong
    recovery = [MODE_4, MODE_3, MODE_2, MODE_1, MODE_0] + [MODE_0] * 20
    assert dem_chuyen(recovery) == 4
    assert dem_chuyen_khong_can_thiet(recovery, cua_so=5) == 0

    # Dao động ngược chiều MODE_1 -> MODE_2 -> MODE_1 trong 2 chu kỳ: LÀ ping-pong
    ping_pong = [MODE_1] * 10 + [MODE_2, MODE_2] + [MODE_1] * 10
    assert dem_chuyen_khong_can_thiet(ping_pong, cua_so=5) == 1


def test_security_violation_zero_for_hysteresis_5mode():
    qber = [1.0, 3.0, 11.0, 12.5, 14.9, 6.0, 1.0]
    states, _, _ = hysteresis_5mode(qber, init_state=MODE_0)
    assert ty_le_vi_pham_bao_mat(qber, states) == 0.0

    # Nếu giả lập 1 mẫu QBER >= 11% mà vẫn ở MODE_3 -> phát hiện vi phạm ngay
    bad_states = list(states)
    bad_states[2] = MODE_3
    assert ty_le_vi_pham_bao_mat(qber, bad_states) > 0.0


def test_key_rate_and_latency():
    assert abs(thong_luong_trung_binh_mbps([MODE_0, MODE_4]) - 5.0) < 1e-9
    modes = [MODE_4, MODE_3, MODE_2, MODE_1, MODE_0]
    assert do_tre_phan_ung_mau(modes, MODE_0, start_idx=0) == 4
    assert abs(tre_dap_ung_ms(4, tc_ms=50.0) - 200.0) < 1e-9
    assert abs(ty_le_giam_chuyen(100, 10) - 90.0) < 1e-9


def test_tong_hop_chi_so_5mode_exceeds_50pct_reduction():
    rng = np.random.default_rng(2026)
    q_osc = 2.0 + rng.uniform(-0.35, 0.35, 1000)
    cd_don = single_threshold_5mode(q_osc)
    cd_hyst, _, _ = hysteresis_5mode(q_osc, init_state=MODE_0)
    res = tong_hop_chi_so_5mode(q_osc, cd_don, cd_hyst, tc_ms=50.0)
    assert res["switch_reduction_pct"] >= 50.0
    assert res["security_violation_hyst_pct"] == 0.0
    assert res["avg_key_rate_hyst_mbps"] > 0.0


def test_mismatched_lengths_raise():
    with pytest.raises(ValueError):
        ty_le_vi_pham_bao_mat([1.0, 2.0], [0])
