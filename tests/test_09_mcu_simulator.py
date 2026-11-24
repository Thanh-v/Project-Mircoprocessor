# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 9: qkd3/mcu_simulator.py (STM32F411CEU6 5 trạng thái QBER)."""
from qkd3.config import (
    ALARM_CRITICAL_ABORT,
    CTRL_MODE_HYSTERESIS,
    CTRL_MODE_SINGLE,
    DECISION_TIME_LIMIT_US,
    ERR_CRC,
    ERR_RANGE,
    ERR_SEQ,
    FLASH_LUT_LIMIT_BYTES,
    MODE_0,
    MODE_3,
    MODE_4,
    MSG_CMD_CONFIG,
    MSG_CMD_RESET,
    MSG_ERR,
    MSG_LOG,
    RAM_LIMIT_BYTES,
)
from qkd3.controllers import quantize_qber
from qkd3.lut_generator import chay_lut_5mode, tao_hysteresis_lut_5mode
from qkd3.mcu_simulator import STM32McuSimulator
from qkd3.uart_protocol import (
    FrameDecoder,
    build_config_frame,
    build_reset_frame,
    build_sample_frame,
    corrupt_crc,
    parse_ack_payload,
    parse_err_payload,
    parse_log_frame,
)


def test_mcu_resource_budgets_and_failsafe_init():
    mcu = STM32McuSimulator()
    assert mcu.current_state == MODE_4
    assert mcu.alarm_flag == ALARM_CRITICAL_ABORT
    assert mcu.estimate_flash_lut_bytes() <= FLASH_LUT_LIMIT_BYTES
    assert mcu.estimate_ram_bytes() <= RAM_LIMIT_BYTES


def test_mcu_lut_matches_python_chay_lut_5mode_and_records_blackbox():
    mcu = STM32McuSimulator()
    dec = FrameDecoder()

    resp = mcu.feed_bytes(
        build_config_frame(0, CTRL_MODE_HYSTERESIS, 50) + build_reset_frame(1)
    )
    frames, errs = dec.feed(resp)
    assert not errs and len(frames) == 2
    assert parse_ack_payload(frames[0].payload) == (MSG_CMD_CONFIG, 0)
    assert parse_ack_payload(frames[1].payload) == (MSG_CMD_RESET, 0)

    # Khởi tạo MODE_4 -> 4 chu kỳ QBER=1.0% hồi phục về MODE_0 -> nhảy vọt 12.0% vào MODE_4 (ghi Blackbox!)
    qber_vals = [1.0, 1.0, 1.0, 1.0, 1.8, 12.0, 10.5]
    q_idxs = quantize_qber(qber_vals)

    mcu_states = []
    for seq, qi in enumerate(q_idxs):
        mcu.feed_bytes(build_sample_frame(seq, int(qi)))
        raw_log = mcu.tick()
        assert raw_log is not None
        lf, le = dec.feed(raw_log)
        assert not le and len(lf) == 1 and lf[0].msg_type == MSG_LOG
        log_obj = parse_log_frame(lf[0])
        assert log_obj.t_decide_us <= DECISION_TIME_LIMIT_US
        mcu_states.append(log_obj.next_state)

    expected_states, _, expected_sw = chay_lut_5mode(qber_vals, tao_hysteresis_lut_5mode())
    assert mcu_states == expected_states
    assert mcu_states[0] == MODE_3
    assert mcu_states[3] == MODE_0
    assert mcu_states[5] == MODE_4
    assert len(mcu.transition_history) == sum(expected_sw)
    assert len(mcu.blackbox_flash_log) == 1
    assert mcu.blackbox_flash_log[0].new_state == MODE_4


def test_mcu_handles_single_mode_and_uart_faults_safely():
    mcu = STM32McuSimulator()
    dec = FrameDecoder()
    mcu.feed_bytes(build_config_frame(0, CTRL_MODE_SINGLE, 10) + build_reset_frame(1))

    resp = mcu.feed_bytes(
        build_sample_frame(0, 20)
        + corrupt_crc(build_sample_frame(1, 50))
        + build_sample_frame(5, 200)
        + build_sample_frame(6, 300)
    )
    frames, _ = dec.feed(resp)
    err_codes = [parse_err_payload(f.payload).err_code for f in frames if f.msg_type == MSG_ERR]
    assert {ERR_CRC, ERR_SEQ, ERR_RANGE}.issubset(set(err_codes))
    assert mcu.pending_samples() == 2
    assert mcu.tick() is not None
    assert mcu.tick() is not None
    assert mcu.tick() is None
