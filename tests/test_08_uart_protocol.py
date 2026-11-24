# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 8: qkd3/uart_protocol.py (khung nhị phân 5 trạng thái QBER)."""
import pytest

from qkd3.config import (
    ALARM_WARNING,
    CTRL_MODE_HYSTERESIS,
    CTRL_MODE_SINGLE,
    ERR_CRC,
    MODE_3,
    MODE_4,
    MSG_CMD_CONFIG,
    MSG_CMD_RESET,
)
from qkd3.uart_protocol import (
    FrameDecoder,
    LogPayload,
    build_ack_frame,
    build_config_frame,
    build_err_frame,
    build_log_frame,
    build_reset_frame,
    build_sample_frame,
    corrupt_crc,
    crc8,
    parse_ack_payload,
    parse_config_payload,
    parse_err_payload,
    parse_log_frame,
    parse_sample_payload,
)


def test_crc8_known_vector_and_error_detection():
    assert crc8(b"123456789") == 0xF4
    msg = b"\x03\x01\x00\x02\x78\x00"
    orig = crc8(msg)
    for bit in range(8):
        mutated = bytearray(msg)
        mutated[2] ^= 1 << bit
        assert crc8(mutated) != orig


def test_roundtrip_all_frame_types():
    f_cfg = build_config_frame(1, CTRL_MODE_HYSTERESIS, 50)
    f_rst = build_reset_frame(2)
    f_smp = build_sample_frame(3, 187)
    f_ack = build_ack_frame(1, MSG_CMD_CONFIG, 0)
    log_obj = LogPayload(
        timestamp_ms=500, seq=3, q_idx=150, current_state=MODE_4, next_state=MODE_3,
        switch_flag=1, alarm_flag=ALARM_WARNING, switch_count=1, cpu_cycles=42, t_decide_us=1,
    )
    f_log = build_log_frame(log_obj)
    f_err = build_err_frame(9, ERR_CRC, 0)

    dec = FrameDecoder()
    stream = f_cfg + f_rst + f_smp + f_ack + f_log + f_err
    frames = []
    for i in range(0, len(stream), 3):
        got, errs = dec.feed(stream[i : i + 3])
        assert not errs
        frames.extend(got)

    assert len(frames) == 6
    assert parse_config_payload(frames[0].payload).tc_ms == 50
    assert frames[1].msg_type == MSG_CMD_RESET
    assert parse_sample_payload(frames[2].payload) == 187
    assert parse_ack_payload(frames[3].payload) == (MSG_CMD_CONFIG, 0)
    assert parse_log_frame(frames[4]) == log_obj
    assert parse_err_payload(frames[5].payload).err_code == ERR_CRC


def test_decoder_recovers_from_noise_corrupt_crc_and_truncation():
    good1 = build_sample_frame(10, 34)
    bad = corrupt_crc(build_sample_frame(11, 85))
    truncated = build_sample_frame(12, 136)[:4]
    good2 = build_sample_frame(13, 187)

    dec = FrameDecoder()
    frames, errs = dec.feed(b"\x00\x12\x34" + good1 + bad + truncated + good2)

    assert len(frames) == 2
    assert frames[0].seq == 10 and parse_sample_payload(frames[0].payload) == 34
    assert frames[1].seq == 13 and parse_sample_payload(frames[1].payload) == 187
    assert dec.crc_errors >= 1
    assert ERR_CRC in errs


def test_config_frame_rejects_invalid_tc_ms():
    with pytest.raises(ValueError):
        build_config_frame(0, CTRL_MODE_SINGLE, tc_ms=5)
    with pytest.raises(ValueError):
        build_config_frame(0, CTRL_MODE_SINGLE, tc_ms=150)
