# -*- coding: utf-8 -*-
"""
Mục 4: metrics.py - Toàn bộ thước đo đánh giá bộ điều khiển QKD-3 (5 trạng thái QBER):
  - Tổng số lần chuyển chế độ (hạ tốc độ/an toàn, nâng tốc độ/hồi phục) và tỷ lệ chuyển (lần/phút)
  - Số lần chuyển không cần thiết (ping-pong trong cửa sổ ngắn) & % giảm so với ngưỡng đơn 5 chế độ
  - Chế độ lý tưởng 5 mức & tỷ lệ sai chế độ (%)
  - Tỷ lệ vi phạm bảo mật Shor-Preskill (QBER >= 11% nhưng không ở MODE_4 -> bắt buộc 0%)
  - Thông lượng sinh khóa trung bình (Mbps) và độ trễ đáp ứng (mẫu & ms)
"""
from __future__ import annotations

from typing import Sequence
import numpy as np

from qkd3.config import (
    BIEN,
    CUA_SO_LY_TUONG,
    MODE_4,
    MODE_KEY_RATES_MBPS,
    QBER_UP_THRESHOLDS_PCT,
    SHOR_PRESKILL_QBER_PCT,
    TC_DEFAULT_MS,
    UNNECESSARY_WINDOW_SAMPLES,
)
from qkd3.controllers import single_threshold_5mode


def dem_chuyen(che_do: Sequence[int]) -> int:
    """Đếm tổng số lần trạng thái thay đổi giữa hai chu kỳ liên tiếp."""
    return sum(1 for i in range(1, len(che_do)) if che_do[i] != che_do[i - 1])


def dem_chuyen_chi_tiet(che_do: Sequence[int]) -> tuple[int, int, int]:
    """Trả về (tong_chuyen, ha_toc_do_tang_mode, nang_toc_do_giam_mode)."""
    degrade = 0
    recover = 0
    for i in range(1, len(che_do)):
        if che_do[i] > che_do[i - 1]:
            degrade += 1
        elif che_do[i] < che_do[i - 1]:
            recover += 1
    return degrade + recover, degrade, recover


def ty_le_chuyen_phut(che_do: Sequence[int], tc_ms: float = TC_DEFAULT_MS) -> float:
    """Tính tỷ lệ chuyển chế độ (lần/phút) dựa trên số mẫu và chu kỳ điều khiển tc_ms."""
    if tc_ms <= 0:
        raise ValueError("tc_ms phải dương")
    if len(che_do) <= 1:
        return 0.0
    duration_min = (len(che_do) * tc_ms) / 60_000.0
    return dem_chuyen(che_do) / duration_min


def dem_chuyen_khong_can_thiet(
    che_do: Sequence[int],
    cua_so: int = UNNECESSARY_WINDOW_SAMPLES,
) -> int:
    """Đếm số lần chuyển không cần thiết (ping-pong): chuyển chế độ rồi quay ngược hướng
    trong vòng <= cua_so chu kỳ (ví dụ S1 -> S2 -> S1 trong <= 5 chu kỳ)."""
    if cua_so < 1:
        raise ValueError("cua_so phải >= 1")
    events: list[tuple[int, int]] = []
    for i in range(1, len(che_do)):
        if che_do[i] != che_do[i - 1]:
            direction = 1 if che_do[i] > che_do[i - 1] else -1
            events.append((i, direction))
    unnecessary = 0
    for k in range(1, len(events)):
        idx_prev, dir_prev = events[k - 1]
        idx_cur, dir_cur = events[k]
        if dir_cur == -dir_prev and (idx_cur - idx_prev) <= cua_so:
            unnecessary += 1
    return unnecessary


def ty_le_chuyen_khong_can_thiet_phut(
    che_do: Sequence[int],
    tc_ms: float = TC_DEFAULT_MS,
    cua_so: int = UNNECESSARY_WINDOW_SAMPLES,
) -> float:
    """Tỷ lệ chuyển không cần thiết tính theo đơn vị lần/phút."""
    if tc_ms <= 0:
        raise ValueError("tc_ms phải dương")
    if len(che_do) <= 1:
        return 0.0
    duration_min = (len(che_do) * tc_ms) / 60_000.0
    return dem_chuyen_khong_can_thiet(che_do, cua_so=cua_so) / duration_min


def ty_le_giam_chuyen(n_don: float, n_hyst: float) -> float:
    """Tính % giảm số chuyển chế độ: (n_don - n_hyst) / n_don * 100."""
    if n_don <= 0:
        return 0.0 if n_hyst <= 0 else -100.0
    return float((n_don - n_hyst) / n_don * 100.0)


def che_do_ly_tuong_5mode(
    qber_seq: Sequence[float] | np.ndarray,
    cua_so: int = CUA_SO_LY_TUONG,
    up_pct: Sequence[float] = QBER_UP_THRESHOLDS_PCT,
) -> np.ndarray:
    """Chế độ lý tưởng 5 mức: làm mượt QBER bằng trung bình trượt rồi phân vùng theo 4 mốc danh định."""
    arr = np.asarray(qber_seq, dtype=np.float64)
    kernel = np.ones(cua_so, dtype=np.float64) / cua_so
    smoothed = np.convolve(arr, kernel, mode="same")
    return np.asarray(single_threshold_5mode(smoothed, up_pct=up_pct), dtype=int)


def ty_le_sai(
    che_do: Sequence[int] | np.ndarray,
    ly_tuong: Sequence[int] | np.ndarray,
    bien: int = BIEN,
) -> float:
    """Tỷ lệ mẫu sai chế độ so với chế độ lý tưởng (bỏ 'bien' mẫu hai đầu do hiệu ứng biên)."""
    cd = np.asarray(che_do, dtype=int)
    lt = np.asarray(ly_tuong, dtype=int)
    if len(cd) != len(lt):
        raise ValueError("che_do và ly_tuong phải có cùng độ dài")
    if len(cd) <= 2 * bien:
        return float(np.mean(cd != lt))
    return float(np.mean(cd[bien:-bien] != lt[bien:-bien]))


def ty_le_vi_pham_bao_mat(
    qber_seq: Sequence[float] | np.ndarray,
    che_do: Sequence[int] | np.ndarray,
    shor_preskill_pct: float = SHOR_PRESKILL_QBER_PCT,
) -> float:
    """Tỷ lệ (%) các mẫu có QBER >= 11% (vượt giới hạn Shor-Preskill) nhưng hệ thống không ở MODE_4."""
    q_arr = np.asarray(qber_seq, dtype=np.float64)
    m_arr = np.asarray(che_do, dtype=int)
    if len(q_arr) != len(m_arr):
        raise ValueError("qber_seq và che_do phải có cùng độ dài")
    danger_mask = q_arr >= shor_preskill_pct
    if not np.any(danger_mask):
        return 0.0
    violations = np.sum(danger_mask & (m_arr != MODE_4))
    return float(100.0 * violations / np.sum(danger_mask))


def thong_luong_trung_binh_mbps(che_do: Sequence[int]) -> float:
    """Tính tốc độ sinh khóa lượng tử trung bình (Mbps) theo 5 chế độ (10, 5, 2, 0.5, 0 Mbps)."""
    if len(che_do) == 0:
        return 0.0
    rates = [MODE_KEY_RATES_MBPS[int(m)] for m in che_do]
    return float(np.mean(rates))


def do_tre_phan_ung_mau(
    che_do: Sequence[int],
    target_mode: int,
    start_idx: int,
    max_samples: int = 50,
) -> int:
    """Đếm số chu kỳ kể từ start_idx cho đến khi hệ thống đạt trạng thái target_mode."""
    for offset in range(min(max_samples, len(che_do) - start_idx)):
        if int(che_do[start_idx + offset]) == int(target_mode):
            return offset
    return max_samples


def tre_dap_ung_ms(tre_mau: float, tc_ms: float = TC_DEFAULT_MS) -> float:
    """Quy đổi độ trễ đáp ứng từ số chu kỳ sang mili-giây (ms)."""
    if tc_ms <= 0:
        raise ValueError("tc_ms phải dương")
    return float(tre_mau * tc_ms)


def tong_hop_chi_so_5mode(
    qber_seq: Sequence[float] | np.ndarray,
    che_do_don: Sequence[int],
    che_do_hyst: Sequence[int],
    tc_ms: float = TC_DEFAULT_MS,
) -> dict[str, float]:
    """Tổng hợp đầy đủ các thước đo QKD-3 so sánh Ngưỡng đơn 5 mức vs Hysteresis 5 mức."""
    lt = che_do_ly_tuong_5mode(qber_seq)
    sw_don, deg_don, rec_don = dem_chuyen_chi_tiet(che_do_don)
    sw_hyst, deg_hyst, rec_hyst = dem_chuyen_chi_tiet(che_do_hyst)
    unnec_don = dem_chuyen_khong_can_thiet(che_do_don)
    unnec_hyst = dem_chuyen_khong_can_thiet(che_do_hyst)

    return {
        "n_samples": float(len(qber_seq)),
        "tc_ms": float(tc_ms),
        "switches_single": float(sw_don),
        "switches_single_degrade": float(deg_don),
        "switches_single_recover": float(rec_don),
        "switches_hyst": float(sw_hyst),
        "switches_hyst_degrade": float(deg_hyst),
        "switches_hyst_recover": float(rec_hyst),
        "switch_rate_single_per_min": ty_le_chuyen_phut(che_do_don, tc_ms),
        "switch_rate_hyst_per_min": ty_le_chuyen_phut(che_do_hyst, tc_ms),
        "switch_reduction_pct": ty_le_giam_chuyen(sw_don, sw_hyst),
        "unnecessary_single": float(unnec_don),
        "unnecessary_hyst": float(unnec_hyst),
        "unnecessary_rate_single_per_min": ty_le_chuyen_khong_can_thiet_phut(che_do_don, tc_ms),
        "unnecessary_rate_hyst_per_min": ty_le_chuyen_khong_can_thiet_phut(che_do_hyst, tc_ms),
        "unnecessary_reduction_pct": ty_le_giam_chuyen(unnec_don, unnec_hyst),
        "mode_error_single_pct": 100.0 * ty_le_sai(che_do_don, lt),
        "mode_error_hyst_pct": 100.0 * ty_le_sai(che_do_hyst, lt),
        "security_violation_single_pct": ty_le_vi_pham_bao_mat(qber_seq, che_do_don),
        "security_violation_hyst_pct": ty_le_vi_pham_bao_mat(qber_seq, che_do_hyst),
        "avg_key_rate_single_mbps": thong_luong_trung_binh_mbps(che_do_don),
        "avg_key_rate_hyst_mbps": thong_luong_trung_binh_mbps(che_do_hyst),
    }


if __name__ == "__main__":
    from qkd3.controllers import hysteresis_5mode

    rng = np.random.default_rng(2026)
    q_demo = 2.0 + rng.uniform(-0.35, 0.35, 1000)
    cd_don = single_threshold_5mode(q_demo)
    cd_hyst, _, _ = hysteresis_5mode(q_demo, init_state=0)
    res = tong_hop_chi_so_5mode(q_demo, cd_don, cd_hyst, tc_ms=50.0)
    for k, v in res.items():
        print(f"  {k}: {v:.2f}")
