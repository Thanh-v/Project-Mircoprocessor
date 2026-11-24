# -*- coding: utf-8 -*-
"""
Mục 3: controllers.py - Bộ điều khiển 5 chế độ theo QBER (%) cho hệ DV-QKD/FSO:
  - Lượng tử hóa 8-bit QBER [0%, 15%] -> q_idx [0..255]
  - Ngưỡng đơn 5 chế độ (Single-Threshold Baseline theo 4 mốc 2%, 5%, 8%, 11%)
  - Moore FSM 5 trạng thái có Hysteresis bất đối xứng (Phương án A: xấu đi nhảy đa bậc tức thời,
    hồi phục nâng từng bậc 1; khởi tạo Fail-Safe tại MODE_4)
"""
from __future__ import annotations

from typing import Iterable, Sequence
import numpy as np

from qkd3.config import (
    INIT_STATE,
    MODE_4,
    MODE_ALARM_FLAGS,
    NBIN,
    NMODES,
    QBER_DOWN_THRESHOLDS_PCT,
    QBER_MAX_PCT,
    QBER_UP_THRESHOLDS_PCT,
    Q_IDX_DOWN_THRESHOLDS,
    Q_IDX_UP_THRESHOLDS,
    TRANSITION_POLICY_ASYMMETRIC,
    TRANSITION_POLICY_DEFAULT,
    TRANSITION_POLICY_MULTI_STEP,
    TRANSITION_POLICY_SINGLE_STEP,
    quantize_qber_scalar,
)


def quantize_qber(qber_pct: Iterable[float] | np.ndarray) -> np.ndarray:
    """Lượng tử hóa mảng QBER (%) về uint8 (0..255): floor(QBER / 15.0 * 255 + 0.5) kẹp [0, 255]."""
    arr = np.asarray(
        qber_pct if isinstance(qber_pct, np.ndarray) else list(qber_pct),
        dtype=np.float64,
    )
    idx = np.floor((arr / QBER_MAX_PCT) * (NBIN - 1) + 0.5)
    return np.clip(idx, 0, NBIN - 1).astype(np.uint8)


def single_threshold_mode_idx(
    q_idx: int,
    up_idx: Sequence[int] = Q_IDX_UP_THRESHOLDS,
) -> int:
    """Xác định chế độ danh định (0..4) theo 4 mốc ngưỡng đơn [34, 85, 136, 187]."""
    qi = int(q_idx)
    mode = 0
    for th in up_idx:
        if qi >= int(th):
            mode += 1
        else:
            break
    return mode


def single_threshold_5mode(
    qber_seq: Iterable[float] | np.ndarray,
    up_pct: Sequence[float] = QBER_UP_THRESHOLDS_PCT,
) -> list[int]:
    """Bộ điều khiển ngưỡng đơn 5 chế độ (Baseline không có hysteresis)."""
    modes: list[int] = []
    for x in qber_seq:
        xv = float(x)
        m = 0
        for th in up_pct:
            if xv >= float(th):
                m += 1
            else:
                break
        modes.append(m)
    return modes


def next_state_5mode_idx(
    cur_state: int,
    q_idx: int,
    up_idx: Sequence[int] = Q_IDX_UP_THRESHOLDS,
    down_idx: Sequence[int] = Q_IDX_DOWN_THRESHOLDS,
    policy: str = TRANSITION_POLICY_DEFAULT,
) -> int:
    """Tính trạng thái kế tiếp (0..4) từ (cur_state, q_idx) theo quy tắc đã chọn:

    - 'asymmetric_step' (Phương án A - mặc định đã chốt):
        * Kênh xấu đi (nom > cur_state): nhảy đa bậc tức thời sang nom (bảo vệ khóa ngay lập tức).
        * Kênh hồi phục (cur_state > 0 và q_idx <= down_idx[cur_state - 1]): nâng từng bậc 1 (cur - 1).
        * Trong vùng danh định hoặc vùng trễ Deadband: giữ nguyên cur_state.
    - 'multi_step': nhảy đa bậc cả 2 chiều ngoài vùng deadband (giống ảnh image8).
    - 'single_step': chỉ đi từng bậc 1 ở cả 2 chiều, ngoại trừ ngắt khẩn cấp q_idx >= 187 -> MODE_4.
    """
    s = int(cur_state)
    qi = int(q_idx)
    if not (0 <= s < NMODES):
        raise ValueError(f"Trạng thái hiện tại không hợp lệ: {s}")
    if not (0 <= qi < NBIN):
        raise ValueError(f"Chỉ số q_idx ngoài dải 0..255: {qi}")

    # Mốc ngắt khẩn cấp Shor-Preskill (q_idx >= 187 -> MODE_4) áp dụng cho mọi phương án
    if qi >= int(up_idx[NMODES - 2]):
        return MODE_4

    nom = single_threshold_mode_idx(qi, up_idx=up_idx)

    if policy == TRANSITION_POLICY_ASYMMETRIC:
        if nom > s:
            return nom
        if s > 0 and qi <= int(down_idx[s - 1]):
            return s - 1
        return s

    if policy == TRANSITION_POLICY_SINGLE_STEP:
        if s < MODE_4 and qi >= int(up_idx[s]):
            return s + 1
        if s > 0 and qi <= int(down_idx[s - 1]):
            return s - 1
        return s

    if policy == TRANSITION_POLICY_MULTI_STEP:
        if nom > s:
            return nom
        target = s
        while target > 0 and qi <= int(down_idx[target - 1]):
            target -= 1
        return target

    raise ValueError(f"Quy tắc chuyển trạng thái không hợp lệ: '{policy}'")


def hysteresis_5mode(
    qber_seq: Iterable[float] | np.ndarray,
    init_state: int = INIT_STATE,
    up_pct: Sequence[float] = QBER_UP_THRESHOLDS_PCT,
    down_pct: Sequence[float] = QBER_DOWN_THRESHOLDS_PCT,
    policy: str = TRANSITION_POLICY_DEFAULT,
) -> tuple[list[int], list[int], list[int]]:
    """Chạy Moore FSM 5 trạng thái có Hysteresis bất đối xứng trên chuỗi QBER (%).
    Trả về (states, alarm_flags, switch_flags).
    """
    if len(up_pct) != NMODES - 1 or len(down_pct) != NMODES - 1:
        raise ValueError("Cần đúng 4 cặp ngưỡng cho hệ 5 trạng thái")
    for k in range(NMODES - 1):
        if down_pct[k] > up_pct[k]:
            raise ValueError(f"Ngưỡng dưới ({down_pct[k]}) phải <= ngưỡng trên ({up_pct[k]})")

    up_idx = tuple(quantize_qber_scalar(v) for v in up_pct)
    down_idx = tuple(quantize_qber_scalar(v) for v in down_pct)

    cur = int(init_state)
    states: list[int] = []
    alarms: list[int] = []
    switches: list[int] = []

    for qi in quantize_qber(qber_seq):
        nxt = next_state_5mode_idx(cur, int(qi), up_idx=up_idx, down_idx=down_idx, policy=policy)
        sw = 1 if nxt != cur else 0
        cur = nxt
        states.append(cur)
        alarms.append(MODE_ALARM_FLAGS[cur])
        switches.append(sw)

    return states, alarms, switches


class MooreFSM5Mode:
    """Bộ điều khiển Moore FSM 5 trạng thái chạy trực tuyến theo từng chu kỳ Timer."""

    def __init__(
        self,
        init_state: int = INIT_STATE,
        up_idx: Sequence[int] = Q_IDX_UP_THRESHOLDS,
        down_idx: Sequence[int] = Q_IDX_DOWN_THRESHOLDS,
        policy: str = TRANSITION_POLICY_DEFAULT,
    ) -> None:
        self.init_state = int(init_state)
        self.up_idx = tuple(int(v) for v in up_idx)
        self.down_idx = tuple(int(v) for v in down_idx)
        self.policy = policy
        self.current_state: int = self.init_state
        self.alarm_flag: int = MODE_ALARM_FLAGS[self.current_state]
        self.switch_count: int = 0

    def reset(self) -> None:
        self.current_state = self.init_state
        self.alarm_flag = MODE_ALARM_FLAGS[self.current_state]
        self.switch_count = 0

    def step_q_idx(self, q_idx: int) -> tuple[int, int, int]:
        """Xử lý 1 mẫu q_idx (0..255), trả về (next_state, alarm_flag, switch_flag)."""
        nxt = next_state_5mode_idx(
            self.current_state,
            q_idx,
            up_idx=self.up_idx,
            down_idx=self.down_idx,
            policy=self.policy,
        )
        sw = 1 if nxt != self.current_state else 0
        if sw:
            self.switch_count += 1
        self.current_state = nxt
        self.alarm_flag = MODE_ALARM_FLAGS[nxt]
        return nxt, self.alarm_flag, sw


if __name__ == "__main__":
    rng = np.random.default_rng(2026)
    q_osc = np.clip(2.0 + rng.normal(0.0, 0.35, 1000), 0.0, 15.0)
    m_single = single_threshold_5mode(q_osc)
    m_hyst, _, _ = hysteresis_5mode(q_osc, init_state=0)
    sw_s = sum(m_single[i] != m_single[i - 1] for i in range(1, len(m_single)))
    sw_h = sum(m_hyst[i] != m_hyst[i - 1] for i in range(1, len(m_hyst)))
    print(f"Dao động 2.0% ± 0.35% (1000 mẫu): Ngưỡng đơn={sw_s} lần | Hysteresis={sw_h} lần")
