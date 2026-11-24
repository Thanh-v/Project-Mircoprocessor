# -*- coding: utf-8 -*-
"""
Mục 9: mcu_simulator.py - Bộ mô phỏng phần mềm trong vòng lặp (SIL) cho firmware STM32F411CEU6 (100 MHz):
  - Kiến trúc Foreground/Background (Timer ISR chỉ bật tick_flag; main super-loop tra LUT O(1))
  - Khởi tạo Fail-Safe tại MODE_4 (Alarm/Abort, alarm_flag = 0x02)
  - Đọc trực tiếp Hysteresis_LUT[5][256] (1280 B) hoặc Single_Threshold_LUT[256] (256 B) trong Flash
  - Đo chu kỳ CPU theo hiệu không dấu (DWT->CYCCNT - t0)
  - Ghi log 2 tầng: Transition History Ring Buffer (switch_flag == 1) & Flash Blackbox Log (MODE_4)
"""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass
import numpy as np

from qkd3.config import (
    CTRL_MODE_HYSTERESIS,
    CTRL_MODE_SINGLE,
    ERR_CRC,
    ERR_RANGE,
    ERR_SEQ,
    ERR_UNKNOWN_TYPE,
    INIT_STATE,
    MCU_CLOCK_HZ,
    MODE_4,
    MODE_ALARM_FLAGS,
    MSG_CMD_CONFIG,
    MSG_CMD_RESET,
    MSG_SAMPLE,
    NBIN,
    RAM_LIMIT_BYTES,
    TC_DEFAULT_MS,
)
from qkd3.lut_generator import tao_hysteresis_lut_5mode, tao_single_threshold_lut
from qkd3.uart_protocol import (
    FrameDecoder,
    LogPayload,
    UartFrame,
    build_ack_frame,
    build_err_frame,
    build_log_frame,
    parse_config_payload,
    parse_sample_payload,
)


@dataclass(frozen=True)
class TransitionRecord:
    """Bản ghi lịch sử chuyển chế độ (chỉ ghi khi switch_flag == 1)."""

    timestamp_ms: int
    seq: int
    q_idx: int
    prev_state: int
    new_state: int
    alarm_flag: int


class STM32McuSimulator:
    """Bộ mô phỏng chuẩn hành vi firmware C trên STM32F411CEU6 (100 MHz, 5 trạng thái QBER)."""

    def __init__(
        self,
        hyst_lut: np.ndarray | None = None,
        single_lut: np.ndarray | None = None,
        fifo_capacity: int = 32,
        clock_hz: int = MCU_CLOCK_HZ,
    ) -> None:
        self.hyst_lut = (
            tao_hysteresis_lut_5mode()
            if hyst_lut is None
            else np.asarray(hyst_lut, dtype=np.uint8)
        )
        self.single_lut = (
            tao_single_threshold_lut()
            if single_lut is None
            else np.asarray(single_lut, dtype=np.uint8)
        )
        self.fifo_capacity = int(fifo_capacity)
        self.clock_hz = int(clock_hz)

        self.decoder = FrameDecoder()
        self.ctrl_mode: int = CTRL_MODE_HYSTERESIS
        self.tc_ms: int = TC_DEFAULT_MS

        self._fifo: deque[tuple[int, int]] = deque(maxlen=self.fifo_capacity)
        self.current_state: int = INIT_STATE   # MODE_4 (Fail-Safe)
        self.alarm_flag: int = MODE_ALARM_FLAGS[self.current_state]
        self.switch_count: int = 0
        self.timestamp_ms: int = 0
        self.expected_sample_seq: int | None = None

        self.crc_errors: int = 0
        self.seq_errors: int = 0
        self.range_errors: int = 0
        self.unknown_type_errors: int = 0
        self.fifo_overflows: int = 0

        self.transition_history: deque[TransitionRecord] = deque(maxlen=128)
        self.blackbox_flash_log: list[TransitionRecord] = []
        self._rng = np.random.default_rng(2026)

    def reset_runtime_state(self) -> None:
        """Đặt lại FSM về MODE_4 (Fail-Safe), xóa FIFO và bộ đếm (giữ nguyên cấu hình)."""
        self._fifo.clear()
        self.current_state = INIT_STATE
        self.alarm_flag = MODE_ALARM_FLAGS[INIT_STATE]
        self.switch_count = 0
        self.timestamp_ms = 0
        self.expected_sample_seq = None
        self.crc_errors = 0
        self.seq_errors = 0
        self.range_errors = 0
        self.unknown_type_errors = 0
        self.fifo_overflows = 0
        self.transition_history.clear()
        self.blackbox_flash_log.clear()

    def estimate_ram_bytes(self) -> int:
        """Ước lượng tổng dung lượng SRAM tĩnh (bytes) trên STM32F411CEU6 (<= 8 KB)."""
        uart_rx_ring = 512
        uart_tx_ring = 1024
        sample_fifo = self.fifo_capacity * 4       # 32 x 4B = 128 B
        transition_ring = 128 * 12                 # 128 bản ghi x 12B = 1536 B
        fsm_and_stack = 1024                       # biến trạng thái + stack
        return uart_rx_ring + uart_tx_ring + sample_fifo + transition_ring + fsm_and_stack

    def estimate_flash_lut_bytes(self) -> int:
        """Tổng dung lượng các bảng LUT lưu trong Flash nội (Hysteresis 1280 B + Single 256 B + Alarm/Rate 10 B)."""
        return int(self.hyst_lut.nbytes + self.single_lut.nbytes + 10)

    def _handle_frame(self, frame: UartFrame) -> list[bytes]:
        responses: list[bytes] = []

        if frame.msg_type == MSG_CMD_CONFIG:
            cfg = parse_config_payload(frame.payload)
            self.ctrl_mode = cfg.ctrl_mode
            self.tc_ms = cfg.tc_ms
            responses.append(build_ack_frame(frame.seq, MSG_CMD_CONFIG, 0))
            return responses

        if frame.msg_type == MSG_CMD_RESET:
            self.reset_runtime_state()
            responses.append(build_ack_frame(frame.seq, MSG_CMD_RESET, 0))
            return responses

        if frame.msg_type == MSG_SAMPLE:
            q_raw = parse_sample_payload(frame.payload)
            if q_raw >= NBIN:
                self.range_errors += 1
                responses.append(build_err_frame(frame.seq, ERR_RANGE, min(255, q_raw - NBIN)))
                return responses

            if self.expected_sample_seq is not None and frame.seq != (self.expected_sample_seq & 0xFFFF):
                self.seq_errors += 1
                responses.append(build_err_frame(frame.seq, ERR_SEQ, 0))
                self.expected_sample_seq = (frame.seq + 1) & 0xFFFF
            else:
                self.expected_sample_seq = (frame.seq + 1) & 0xFFFF

            if len(self._fifo) >= self.fifo_capacity:
                self.fifo_overflows += 1
            self._fifo.append((frame.seq, q_raw))
            return responses

        self.unknown_type_errors += 1
        responses.append(build_err_frame(frame.seq, ERR_UNKNOWN_TYPE, frame.msg_type))
        return responses

    def feed_bytes(self, raw_bytes: bytes) -> bytes:
        """Nhận luồng byte UART từ PC, xử lý lệnh/mẫu, trả về luồng byte ACK/ERR."""
        frames, errs = self.decoder.feed(raw_bytes)
        out = bytearray()
        for err in errs:
            if err == ERR_CRC:
                self.crc_errors += 1
            out.extend(build_err_frame(0, err, 0))
        for frame in frames:
            for resp in self._handle_frame(frame):
                out.extend(resp)
        return bytes(out)

    def pending_samples(self) -> int:
        return len(self._fifo)

    def tick(self) -> bytes | None:
        """Thực thi 1 nhịp chu kỳ điều khiển (main loop khi tick_flag == 1):
        lấy 1 mẫu q_idx từ FIFO, đo DWT->CYCCNT delta, tra LUT O(1) và phát khung MSG_LOG."""
        if not self._fifo:
            return None

        seq, q_idx = self._fifo.popleft()
        self.timestamp_ms += self.tc_ms

        prev_state = self.current_state
        if self.ctrl_mode == CTRL_MODE_SINGLE:
            next_state = int(self.single_lut[q_idx])
            base_cycles = 28
        else:
            next_state = int(self.hyst_lut[prev_state, q_idx])
            base_cycles = 36

        # Mô phỏng DWT->CYCCNT delta trên STM32F411CEU6 100 MHz (tra bảng Flash 0-wait ART Accelerator)
        cpu_cycles = int(base_cycles + self._rng.integers(0, 12))
        t_decide_us = max(1, int(round((cpu_cycles * 1_000_000.0) / self.clock_hz)))

        switch_flag = 1 if next_state != prev_state else 0
        if switch_flag:
            self.switch_count += 1
        self.current_state = next_state
        self.alarm_flag = MODE_ALARM_FLAGS[next_state]

        if switch_flag:
            rec = TransitionRecord(
                timestamp_ms=self.timestamp_ms,
                seq=seq,
                q_idx=q_idx,
                prev_state=prev_state,
                new_state=next_state,
                alarm_flag=self.alarm_flag,
            )
            self.transition_history.append(rec)
            if next_state == MODE_4:
                self.blackbox_flash_log.append(rec)

        log = LogPayload(
            timestamp_ms=self.timestamp_ms,
            seq=seq,
            q_idx=q_idx,
            current_state=prev_state,
            next_state=next_state,
            switch_flag=switch_flag,
            alarm_flag=self.alarm_flag,
            switch_count=self.switch_count,
            cpu_cycles=cpu_cycles,
            t_decide_us=t_decide_us,
        )
        return build_log_frame(log)


if __name__ == "__main__":
    mcu = STM32McuSimulator()
    print(
        f"Ước lượng tài nguyên STM32F411CEU6: "
        f"Flash LUT = {mcu.estimate_flash_lut_bytes()} B (<= 32768 B) | "
        f"RAM = {mcu.estimate_ram_bytes()} B (<= {RAM_LIMIT_BYTES} B)"
    )
