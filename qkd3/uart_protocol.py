# -*- coding: utf-8 -*-
"""
Mục 8: uart_protocol.py - Giao thức khung truyền nhị phân UART giữa PC và STM32F411CEU6:
    SOF (0xA5, 1B) | TYPE (1B) | SEQ (2B LE) | LEN (1B) | PAYLOAD (LEN B) | CRC8 (1B)
Trong đó CRC-8 (đa thức 0x07) tính trên TYPE..PAYLOAD.
Khớp đầy đủ các biến hệ thống Tuần 5: q_idx, current_state, next_state, switch_flag,
alarm_flag, switch_count, timestamp_ms, cpu_cycles, t_decide_us.
"""
from __future__ import annotations

from dataclasses import dataclass
import struct

from qkd3.config import (
    CRC8_POLY,
    CTRL_MODE_HYSTERESIS,
    CTRL_MODE_SINGLE,
    ERR_CRC,
    MSG_ACK,
    MSG_CMD_CONFIG,
    MSG_CMD_RESET,
    MSG_ERR,
    MSG_LOG,
    MSG_SAMPLE,
    TC_MAX_MS,
    TC_MIN_MS,
    UART_SOF,
)

HEADER_FMT = "<BBHB"   # SOF(1), TYPE(1), SEQ(2), LEN(1)
HEADER_SIZE = struct.calcsize(HEADER_FMT)
MAX_PAYLOAD_LEN = 64

CONFIG_PAYLOAD_FMT = "<BH"          # ctrl_mode(1), tc_ms(2)
SAMPLE_PAYLOAD_FMT = "<H"           # q_idx_raw(2) -> hỗ trợ phát hiện lỗi OUT_OF_RANGE (>255)
ACK_PAYLOAD_FMT = "<BB"             # acked_type(1), status(1)
LOG_PAYLOAD_FMT = "<IBBBBBIIH"      # timestamp_ms, q_idx, current_state, next_state, switch_flag, alarm_flag, switch_count, cpu_cycles, t_decide_us
ERR_PAYLOAD_FMT = "<BB"             # err_code(1), detail(1)


def crc8(data: bytes | bytearray, poly: int = CRC8_POLY, init: int = 0x00) -> int:
    """Tính mã kiểm tra CRC-8 (đa thức 0x07, MSB-first)."""
    crc = init & 0xFF
    for byte in data:
        crc ^= byte
        for _ in range(8):
            if crc & 0x80:
                crc = ((crc << 1) ^ poly) & 0xFF
            else:
                crc = (crc << 1) & 0xFF
    return crc


@dataclass(frozen=True)
class UartFrame:
    msg_type: int
    seq: int
    payload: bytes


@dataclass(frozen=True)
class ConfigPayload:
    ctrl_mode: int
    tc_ms: int


@dataclass(frozen=True)
class LogPayload:
    timestamp_ms: int
    seq: int
    q_idx: int
    current_state: int
    next_state: int
    switch_flag: int
    alarm_flag: int
    switch_count: int
    cpu_cycles: int
    t_decide_us: int


@dataclass(frozen=True)
class ErrorPayload:
    err_code: int
    detail: int


def encode_frame(msg_type: int, seq: int, payload: bytes = b"") -> bytes:
    """Đóng gói khung UART đầy đủ kèm SOF và CRC-8."""
    if len(payload) > MAX_PAYLOAD_LEN:
        raise ValueError(f"Payload quá dài ({len(payload)} > {MAX_PAYLOAD_LEN})")
    header = struct.pack(HEADER_FMT, UART_SOF, msg_type & 0xFF, seq & 0xFFFF, len(payload))
    checksum = crc8(header[1:] + payload)
    return header + payload + bytes([checksum])


def build_config_frame(seq: int, ctrl_mode: int, tc_ms: int) -> bytes:
    if ctrl_mode not in (CTRL_MODE_SINGLE, CTRL_MODE_HYSTERESIS):
        raise ValueError("ctrl_mode không hợp lệ")
    if not (TC_MIN_MS <= tc_ms <= TC_MAX_MS):
        raise ValueError(f"tc_ms ({tc_ms}) phải thuộc [{TC_MIN_MS}, {TC_MAX_MS}]")
    payload = struct.pack(CONFIG_PAYLOAD_FMT, ctrl_mode, tc_ms)
    return encode_frame(MSG_CMD_CONFIG, seq, payload)


def parse_config_payload(payload: bytes) -> ConfigPayload:
    if len(payload) != struct.calcsize(CONFIG_PAYLOAD_FMT):
        raise ValueError("Độ dài payload CONFIG không khớp")
    ctrl_mode, tc_ms = struct.unpack(CONFIG_PAYLOAD_FMT, payload)
    return ConfigPayload(ctrl_mode=int(ctrl_mode), tc_ms=int(tc_ms))


def build_reset_frame(seq: int) -> bytes:
    return encode_frame(MSG_CMD_RESET, seq, b"")


def build_sample_frame(seq: int, q_idx_raw: int) -> bytes:
    if not (0 <= q_idx_raw <= 0xFFFF):
        raise ValueError("q_idx_raw phải nằm trong phạm vi uint16")
    return encode_frame(MSG_SAMPLE, seq, struct.pack(SAMPLE_PAYLOAD_FMT, q_idx_raw))


def parse_sample_payload(payload: bytes) -> int:
    if len(payload) != struct.calcsize(SAMPLE_PAYLOAD_FMT):
        raise ValueError("Độ dài payload SAMPLE không khớp")
    return int(struct.unpack(SAMPLE_PAYLOAD_FMT, payload)[0])


def build_ack_frame(seq: int, acked_type: int, status: int = 0) -> bytes:
    return encode_frame(MSG_ACK, seq, struct.pack(ACK_PAYLOAD_FMT, acked_type & 0xFF, status & 0xFF))


def parse_ack_payload(payload: bytes) -> tuple[int, int]:
    if len(payload) != struct.calcsize(ACK_PAYLOAD_FMT):
        raise ValueError("Độ dài payload ACK không khớp")
    acked_type, status = struct.unpack(ACK_PAYLOAD_FMT, payload)
    return int(acked_type), int(status)


def build_log_frame(log: LogPayload) -> bytes:
    payload = struct.pack(
        LOG_PAYLOAD_FMT,
        log.timestamp_ms & 0xFFFFFFFF,
        log.q_idx & 0xFF,
        log.current_state & 0xFF,
        log.next_state & 0xFF,
        log.switch_flag & 0xFF,
        log.alarm_flag & 0xFF,
        log.switch_count & 0xFFFFFFFF,
        log.cpu_cycles & 0xFFFFFFFF,
        min(0xFFFF, max(0, log.t_decide_us)),
    )
    return encode_frame(MSG_LOG, log.seq, payload)


def parse_log_frame(frame: UartFrame) -> LogPayload:
    if frame.msg_type != MSG_LOG:
        raise ValueError("Không phải khung MSG_LOG")
    if len(frame.payload) != struct.calcsize(LOG_PAYLOAD_FMT):
        raise ValueError("Độ dài payload LOG không khớp")
    ts, qi, cs, ns, sw, al, swc, cyc, tus = struct.unpack(LOG_PAYLOAD_FMT, frame.payload)
    return LogPayload(
        timestamp_ms=int(ts),
        seq=int(frame.seq),
        q_idx=int(qi),
        current_state=int(cs),
        next_state=int(ns),
        switch_flag=int(sw),
        alarm_flag=int(al),
        switch_count=int(swc),
        cpu_cycles=int(cyc),
        t_decide_us=int(tus),
    )


def build_err_frame(seq: int, err_code: int, detail: int = 0) -> bytes:
    return encode_frame(MSG_ERR, seq, struct.pack(ERR_PAYLOAD_FMT, err_code & 0xFF, detail & 0xFF))


def parse_err_payload(payload: bytes) -> ErrorPayload:
    if len(payload) != struct.calcsize(ERR_PAYLOAD_FMT):
        raise ValueError("Độ dài payload ERR không khớp")
    code, detail = struct.unpack(ERR_PAYLOAD_FMT, payload)
    return ErrorPayload(err_code=int(code), detail=int(detail))


def corrupt_crc(frame: bytes) -> bytes:
    """Làm hỏng byte CRC cuối cùng để phục vụ kiểm thử tiêm lỗi."""
    if not frame:
        return frame
    return frame[:-1] + bytes([frame[-1] ^ 0xFF])


class FrameDecoder:
    """Bộ giải mã luồng byte UART chịu nhiễu (tự đồng bộ SOF và đếm lỗi CRC)."""

    def __init__(self) -> None:
        self._buf = bytearray()
        self.crc_errors: int = 0
        self.sync_drops: int = 0

    def reset(self) -> None:
        self._buf.clear()
        self.crc_errors = 0
        self.sync_drops = 0

    def feed(self, data: bytes | bytearray) -> tuple[list[UartFrame], list[int]]:
        """Nạp thêm byte từ UART, trả về (danh_sach_khung_hop_le, danh_sach_ma_loi)."""
        self._buf.extend(data)
        frames: list[UartFrame] = []
        errors: list[int] = []

        while True:
            sof_idx = self._buf.find(bytes([UART_SOF]))
            if sof_idx == -1:
                self.sync_drops += len(self._buf)
                self._buf.clear()
                break
            if sof_idx > 0:
                self.sync_drops += sof_idx
                del self._buf[:sof_idx]

            if len(self._buf) < HEADER_SIZE:
                break

            _, msg_type, seq, plen = struct.unpack(HEADER_FMT, self._buf[:HEADER_SIZE])
            if plen > MAX_PAYLOAD_LEN:
                self.sync_drops += 1
                del self._buf[:1]
                continue

            total_len = HEADER_SIZE + plen + 1
            if len(self._buf) < total_len:
                break

            raw_frame = bytes(self._buf[:total_len])
            if crc8(raw_frame[1:-1]) != raw_frame[-1]:
                self.crc_errors += 1
                errors.append(ERR_CRC)
                del self._buf[:1]
                continue

            del self._buf[:total_len]
            frames.append(UartFrame(msg_type=msg_type, seq=seq, payload=raw_frame[HEADER_SIZE:-1]))

        return frames, errors
