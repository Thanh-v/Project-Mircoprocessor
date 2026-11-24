# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 3: qkd3/controllers.py (Moore FSM 5 trạng thái, Phương án A)."""
import numpy as np
import pytest

from qkd3.config import (
    ALARM_CRITICAL_ABORT,
    ALARM_NORMAL,
    ALARM_WARNING,
    INIT_STATE,
    MODE_0,
    MODE_1,
    MODE_2,
    MODE_3,
    MODE_4,
    TRANSITION_POLICY_ASYMMETRIC,
    TRANSITION_POLICY_MULTI_STEP,
    TRANSITION_POLICY_SINGLE_STEP,
)
from qkd3.controllers import (
    MooreFSM5Mode,
    hysteresis_5mode,
    next_state_5mode_idx,
    quantize_qber,
    single_threshold_5mode,
)


def test_quantize_qber_exact_week5_boundaries():
    qbers = [0.0, 1.5, 2.0, 4.4, 5.0, 7.2, 8.0, 10.0, 11.0, 15.0, 20.0]
    got = list(quantize_qber(qbers))
    assert got == [0, 26, 34, 75, 85, 122, 136, 170, 187, 255, 255]


def test_asymmetric_step_policy_fast_degrade_and_stepwise_recovery():
    # Kênh xấu đi đột ngột -> nhảy đa bậc tức thời
    assert next_state_5mode_idx(MODE_0, 150, policy=TRANSITION_POLICY_ASYMMETRIC) == MODE_3
    assert next_state_5mode_idx(MODE_0, 195, policy=TRANSITION_POLICY_ASYMMETRIC) == MODE_4
    assert next_state_5mode_idx(MODE_1, 140, policy=TRANSITION_POLICY_ASYMMETRIC) == MODE_3

    # Kênh hồi phục từ MODE_4 với q_idx=20 (1.18%) -> lên từng bậc 1 qua 4 chu kỳ
    fsm = MooreFSM5Mode(init_state=INIT_STATE, policy=TRANSITION_POLICY_ASYMMETRIC)
    assert fsm.current_state == MODE_4
    assert fsm.alarm_flag == ALARM_CRITICAL_ABORT

    seq_states = []
    for _ in range(5):
        st, alarm, _ = fsm.step_q_idx(20)
        seq_states.append((st, alarm))
    assert seq_states == [
        (MODE_3, ALARM_WARNING),
        (MODE_2, ALARM_NORMAL),
        (MODE_1, ALARM_NORMAL),
        (MODE_0, ALARM_NORMAL),
        (MODE_0, ALARM_NORMAL),
    ]
    assert fsm.switch_count == 4


def test_deadband_holds_state_across_all_four_boundaries():
    # Deadband 0<->1: [27..33]
    assert next_state_5mode_idx(MODE_1, 30) == MODE_1
    assert next_state_5mode_idx(MODE_0, 30) == MODE_0
    # Deadband 1<->2: [76..84]
    assert next_state_5mode_idx(MODE_2, 80) == MODE_2
    assert next_state_5mode_idx(MODE_1, 80) == MODE_1
    # Deadband 2<->3: [123..135]
    assert next_state_5mode_idx(MODE_3, 130) == MODE_3
    assert next_state_5mode_idx(MODE_2, 130) == MODE_2
    # Deadband 3<->4: [171..186]
    assert next_state_5mode_idx(MODE_4, 175) == MODE_4
    assert next_state_5mode_idx(MODE_3, 175) == MODE_3


def test_alternative_policies_match_their_specs():
    # multi_step (image8): MODE_4 với q_idx=20 nhảy thẳng MODE_0
    assert next_state_5mode_idx(MODE_4, 20, policy=TRANSITION_POLICY_MULTI_STEP) == MODE_0
    # single_step: MODE_0 với q_idx=150 chỉ xuống MODE_1, nhưng >= 187 vẫn nhảy thẳng MODE_4
    assert next_state_5mode_idx(MODE_0, 150, policy=TRANSITION_POLICY_SINGLE_STEP) == MODE_1
    assert next_state_5mode_idx(MODE_0, 187, policy=TRANSITION_POLICY_SINGLE_STEP) == MODE_4


def test_hysteresis_5mode_suppresses_chattering_around_2pct():
    rng = np.random.default_rng(2026)
    # 1. Dao động biên độ ±0.35% quanh mốc 2.0% (khớp Kịch bản 1 Tuần 5) -> giảm > 90%
    q_bounded = 2.0 + rng.uniform(-0.35, 0.35, 1000)
    m_single_b = single_threshold_5mode(q_bounded)
    m_hyst_b, _, _ = hysteresis_5mode(q_bounded, init_state=MODE_0)
    sw_sb = sum(m_single_b[i] != m_single_b[i - 1] for i in range(1, len(m_single_b)))
    sw_hb = sum(m_hyst_b[i] != m_hyst_b[i - 1] for i in range(1, len(m_hyst_b)))
    assert sw_sb > 200
    assert (sw_sb - sw_hb) / sw_sb >= 0.90

    # 2. Nhiễu Gauss biên độ mạnh hơn (sigma = 0.35%) vẫn giảm >= 50%
    q_gauss = np.clip(2.0 + rng.normal(0.0, 0.35, 1000), 0.0, 15.0)
    m_single_g = single_threshold_5mode(q_gauss)
    m_hyst_g, _, _ = hysteresis_5mode(q_gauss, init_state=MODE_0)
    sw_sg = sum(m_single_g[i] != m_single_g[i - 1] for i in range(1, len(m_single_g)))
    sw_hg = sum(m_hyst_g[i] != m_hyst_g[i - 1] for i in range(1, len(m_hyst_g)))
    assert (sw_sg - sw_hg) / sw_sg >= 0.50


def test_invalid_state_or_qidx_raises():
    with pytest.raises(ValueError):
        next_state_5mode_idx(5, 10)
    with pytest.raises(ValueError):
        next_state_5mode_idx(0, 300)
    with pytest.raises(ValueError):
        next_state_5mode_idx(0, 10, policy="invalid")
