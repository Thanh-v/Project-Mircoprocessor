# -*- coding: utf-8 -*-
"""
Mục 10: uart_runner.py - Trình điều khiển thực nghiệm PC <-> STM32F411CEU6 qua khung nhị phân UART:
  1. Gửi lệnh CONFIG (SINGLE/HYSTERESIS, Tc 10..100 ms) và RESET, chờ ACK từ MCU.
  2. Nạp trước D = 8 mẫu q_idx vào FIFO của MCU (tín dụng ban đầu).
  3. Thu khung MSG_LOG mỗi chu kỳ và xuất song song 2 file CSV:
     - Log quyết định từng chu kỳ (*_decisions.csv)
     - Lịch sử chuyển chế độ (*_transitions.csv, chỉ khi switch_flag == 1)
Hỗ trợ cả phần cứng STM32 thật (pySerial) và chế độ mô phỏng SIL (--port để trống).
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import json
from pathlib import Path
import time
import pandas as pd

from qkd3.config import (
    CTRL_MODE_HYSTERESIS,
    CTRL_MODE_SINGLE,
    ERR_CRC,
    ERR_RANGE,
    ERR_SEQ,
    FIFO_CREDIT_D,
    MSG_ACK,
    MSG_ERR,
    MSG_LOG,
    TC_DEFAULT_MS,
    UART_BAUDRATE_DEFAULT,
)
from qkd3.mcu_simulator import STM32McuSimulator
from qkd3.scenarios import generate_scenario, load_scenario
from qkd3.uart_protocol import (
    FrameDecoder,
    UartFrame,
    build_config_frame,
    build_reset_frame,
    build_sample_frame,
    corrupt_crc,
    parse_ack_payload,
    parse_err_payload,
    parse_log_frame,
)


class UartTransport:
    """Giao diện truyền thông UART trừu tượng (dùng chung cho STM32 thật và SIL)."""

    def write(self, data: bytes) -> None:
        raise NotImplementedError

    def read_available(self, timeout_s: float = 0.05) -> bytes:
        raise NotImplementedError

    def step_if_simulated(self) -> None:
        pass

    def close(self) -> None:
        pass


class SimulatedUartTransport(UartTransport):
    """Kênh UART vòng lặp nội bộ nối thẳng tới STM32McuSimulator."""

    def __init__(self, mcu: STM32McuSimulator | None = None) -> None:
        self.mcu = STM32McuSimulator() if mcu is None else mcu
        self._rx_buf = bytearray()

    def write(self, data: bytes) -> None:
        resp = self.mcu.feed_bytes(data)
        if resp:
            self._rx_buf.extend(resp)

    def step_if_simulated(self) -> None:
        log_frame = self.mcu.tick()
        if log_frame:
            self._rx_buf.extend(log_frame)

    def read_available(self, timeout_s: float = 0.05) -> bytes:
        if not self._rx_buf and self.mcu.pending_samples() > 0:
            self.step_if_simulated()
        out = bytes(self._rx_buf)
        self._rx_buf.clear()
        return out


class SerialUartTransport(UartTransport):
    """Kênh UART thật qua pySerial kết nối trực tiếp tới STM32F411CEU6 (CP2102 / ST-Link VCP)."""

    def __init__(
        self,
        port: str,
        baudrate: int = UART_BAUDRATE_DEFAULT,
        timeout: float = 0.1,
    ) -> None:
        import serial

        self._ser = serial.Serial(port=port, baudrate=baudrate, timeout=timeout)
        self._ser.reset_input_buffer()
        self._ser.reset_output_buffer()

    def write(self, data: bytes) -> None:
        self._ser.write(data)
        self._ser.flush()

    def read_available(self, timeout_s: float = 0.05) -> bytes:
        deadline = time.monotonic() + timeout_s
        buf = bytearray()
        while time.monotonic() < deadline:
            waiting = self._ser.in_waiting
            chunk = self._ser.read(waiting if waiting > 0 else 1)
            if chunk:
                buf.extend(chunk)
                if self._ser.in_waiting == 0:
                    break
        return bytes(buf)

    def close(self) -> None:
        if self._ser.is_open:
            self._ser.close()


@dataclass
class ExperimentResult:
    decisions_df: pd.DataFrame
    transitions_df: pd.DataFrame
    stats: dict[str, int | float | bool]


def _encode_scenario_sample(seq: int, q_idx: int, fault: str) -> bytes:
    """Đóng gói mẫu q_idx từ kịch bản, hỗ trợ tiêm các loại lỗi UART chuẩn."""
    if fault == "BAD_CRC":
        return corrupt_crc(build_sample_frame(seq, q_idx))
    if fault == "BAD_SEQ":
        return build_sample_frame((seq + 10) & 0xFFFF, q_idx)
    if fault == "OUT_OF_RANGE":
        return build_sample_frame(seq, 300)
    if fault == "TRUNCATED":
        return build_sample_frame(seq, q_idx)[:4]
    return build_sample_frame(seq, q_idx)


def _drain_frames(
    transport: UartTransport,
    decoder: FrameDecoder,
    timeout_s: float = 0.05,
) -> list[UartFrame]:
    raw = transport.read_available(timeout_s=timeout_s)
    if not raw:
        return []
    frames, _ = decoder.feed(raw)
    return frames


def run_experiment(
    scenario_df: pd.DataFrame,
    transport: UartTransport,
    ctrl_mode: int = CTRL_MODE_HYSTERESIS,
    tc_ms: int = TC_DEFAULT_MS,
    credit_d: int = FIFO_CREDIT_D,
) -> ExperimentResult:
    """Chạy 1 lượt thực nghiệm hoàn chỉnh (CONFIG -> RESET -> nạp mẫu -> thu LOG CSV)."""
    decoder = FrameDecoder()

    transport.write(build_config_frame(0, ctrl_mode, tc_ms))
    transport.write(build_reset_frame(1))
    ack_count = 0
    for _ in range(10):
        for frame in _drain_frames(transport, decoder, timeout_s=0.05):
            if frame.msg_type == MSG_ACK:
                _, status = parse_ack_payload(frame.payload)
                if status == 0:
                    ack_count += 1
        if ack_count >= 2:
            break

    total_rows = len(scenario_df)
    qber_map = dict(zip(scenario_df["seq"].astype(int), scenario_df["qber_pct"].astype(float)))
    fault_map = dict(zip(scenario_df["seq"].astype(int), scenario_df["fault"].astype(str)))

    logs: list[dict[str, int | float | str]] = []
    err_counts = {"crc_errors": 0, "seq_errors": 0, "range_errors": 0, "other_errors": 0}

    send_idx = 0
    in_flight = 0

    def _send_next() -> None:
        nonlocal send_idx, in_flight
        row = scenario_df.iloc[send_idx]
        seq = int(row["seq"])
        q_idx = int(row["q_idx"])
        fault = str(row["fault"])
        transport.write(_encode_scenario_sample(seq, q_idx, fault))
        send_idx += 1
        if fault in ("OK", "BAD_SEQ"):
            in_flight += 1

    while send_idx < total_rows and in_flight < credit_d:
        _send_next()

    idle_rounds = 0
    while send_idx < total_rows or in_flight > 0:
        transport.step_if_simulated()
        frames = _drain_frames(transport, decoder, timeout_s=max(0.02, tc_ms / 1000.0))

        if not frames:
            idle_rounds += 1
            if send_idx < total_rows:
                _send_next()
                idle_rounds = 0
            elif idle_rounds >= 20:
                break
            continue

        idle_rounds = 0
        for frame in frames:
            if frame.msg_type == MSG_LOG:
                log_obj = parse_log_frame(frame)
                in_flight = max(0, in_flight - 1)
                logs.append({
                    "timestamp_ms": log_obj.timestamp_ms,
                    "seq": log_obj.seq,
                    "qber_pct": qber_map.get(log_obj.seq, float("nan")),
                    "q_idx": log_obj.q_idx,
                    "current_state": log_obj.current_state,
                    "next_state": log_obj.next_state,
                    "switch_flag": log_obj.switch_flag,
                    "alarm_flag": log_obj.alarm_flag,
                    "switch_count": log_obj.switch_count,
                    "cpu_cycles": log_obj.cpu_cycles,
                    "t_decide_us": log_obj.t_decide_us,
                    "fault": fault_map.get(log_obj.seq, "BAD_SEQ_INJECTED"),
                })
                while send_idx < total_rows and in_flight < credit_d:
                    _send_next()
            elif frame.msg_type == MSG_ERR:
                err_obj = parse_err_payload(frame.payload)
                if err_obj.err_code == ERR_CRC:
                    err_counts["crc_errors"] += 1
                elif err_obj.err_code == ERR_SEQ:
                    err_counts["seq_errors"] += 1
                elif err_obj.err_code == ERR_RANGE:
                    err_counts["range_errors"] += 1
                else:
                    err_counts["other_errors"] += 1

    log_cols = [
        "timestamp_ms", "seq", "qber_pct", "q_idx", "current_state", "next_state",
        "switch_flag", "alarm_flag", "switch_count", "cpu_cycles", "t_decide_us", "fault",
    ]
    decisions_df = pd.DataFrame(logs, columns=log_cols)
    transitions_df = decisions_df[decisions_df["switch_flag"] == 1].reset_index(drop=True)

    expected_ok_samples = int(scenario_df["fault"].isin(["OK", "BAD_SEQ"]).sum())
    stats: dict[str, int | float | bool] = {
        "ack_ok": ack_count >= 2,
        "ctrl_mode": ctrl_mode,
        "tc_ms": tc_ms,
        "sent_rows": total_rows,
        "expected_valid_samples": expected_ok_samples,
        "received_logs": len(decisions_df),
        "missing_samples": max(0, expected_ok_samples - len(decisions_df)),
        "transition_count": len(transitions_df),
        **err_counts,
    }
    return ExperimentResult(
        decisions_df=decisions_df,
        transitions_df=transitions_df,
        stats=stats,
    )


def run_paired_experiment(
    scenario_df: pd.DataFrame,
    scenario_name: str,
    output_dir: str | Path,
    tc_ms: int = TC_DEFAULT_MS,
    port: str | None = None,
    baudrate: int = UART_BAUDRATE_DEFAULT,
) -> dict[str, Path]:
    """Chạy cặp thực nghiệm (SINGLE vs HYSTERESIS 5 chế độ) trên cùng kịch bản và lưu CSV + JSON."""
    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)

    transport: UartTransport = (
        SimulatedUartTransport() if port is None else SerialUartTransport(port, baudrate=baudrate)
    )
    try:
        res_single = run_experiment(scenario_df, transport, ctrl_mode=CTRL_MODE_SINGLE, tc_ms=tc_ms)
        res_hyst = run_experiment(scenario_df, transport, ctrl_mode=CTRL_MODE_HYSTERESIS, tc_ms=tc_ms)
    finally:
        transport.close()

    paths = {
        "single_decisions": out / f"log_{scenario_name}_single_decisions.csv",
        "single_transitions": out / f"log_{scenario_name}_single_transitions.csv",
        "hyst_decisions": out / f"log_{scenario_name}_hyst_decisions.csv",
        "hyst_transitions": out / f"log_{scenario_name}_hyst_transitions.csv",
        "stats": out / f"log_{scenario_name}_uart_stats.json",
    }
    res_single.decisions_df.to_csv(paths["single_decisions"], index=False)
    res_single.transitions_df.to_csv(paths["single_transitions"], index=False)
    res_hyst.decisions_df.to_csv(paths["hyst_decisions"], index=False)
    res_hyst.transitions_df.to_csv(paths["hyst_transitions"], index=False)
    paths["stats"].write_text(
        json.dumps({"scenario": scenario_name, "single": res_single.stats, "hyst": res_hyst.stats}, indent=2),
        encoding="utf-8",
    )
    return paths


def main() -> None:
    parser = argparse.ArgumentParser(description="Trình chạy thực nghiệm UART QKD-3 (5 trạng thái QBER)")
    parser.add_argument("--scenario-csv", type=str, default=None, help="Đường dẫn file CSV kịch bản")
    parser.add_argument("--scenario-name", type=str, default="oscillating_2pct", help="Tên kịch bản sinh tự động")
    parser.add_argument("--output-dir", type=str, default="outputs/logs", help="Thư mục lưu CSV log")
    parser.add_argument("--tc", type=int, default=TC_DEFAULT_MS, help="Chu kỳ điều khiển Tc (10..100 ms)")
    parser.add_argument("--port", type=str, default=None, help="Cổng COM/ttyUSB (bỏ trống để chạy SIL)")
    parser.add_argument("--baud", type=int, default=UART_BAUDRATE_DEFAULT, help="Tốc độ baudrate UART")
    args = parser.parse_args()

    if args.scenario_csv:
        df = load_scenario(args.scenario_csv)
        name = Path(args.scenario_csv).stem
    else:
        df = generate_scenario(args.scenario_name)
        name = args.scenario_name

    paths = run_paired_experiment(
        df, name, args.output_dir, tc_ms=args.tc, port=args.port, baudrate=args.baud
    )
    stats = json.loads(paths["stats"].read_text(encoding="utf-8"))
    print(f"Hoàn tất thực nghiệm '{name}' (Tc={args.tc} ms, {'SIL' if args.port is None else args.port}):")
    print(f"  SINGLE     : logs={stats['single']['received_logs']}, transitions={stats['single']['transition_count']}")
    print(f"  HYSTERESIS : logs={stats['hyst']['received_logs']}, transitions={stats['hyst']['transition_count']}")


if __name__ == "__main__":
    main()
