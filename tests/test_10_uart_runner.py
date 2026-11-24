# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 10: qkd3/uart_runner.py (5 trạng thái QBER qua UART nhị phân)."""
import json
from pathlib import Path
import pandas as pd

from qkd3.config import CTRL_MODE_HYSTERESIS, DECISION_TIME_LIMIT_US
from qkd3.scenarios import generate_scenario
from qkd3.uart_runner import (
    SimulatedUartTransport,
    run_experiment,
    run_paired_experiment,
)


def test_run_paired_experiment_oscillating_2pct_reduces_switches(tmp_path: Path):
    df = generate_scenario("oscillating_2pct", n=400, seed=1)
    paths = run_paired_experiment(df, "oscillating_2pct", tmp_path, tc_ms=50)
    for p in paths.values():
        assert p.exists()

    s_dec = pd.read_csv(paths["single_decisions"])
    h_dec = pd.read_csv(paths["hyst_decisions"])
    h_trn = pd.read_csv(paths["hyst_transitions"])

    assert len(s_dec) == 400
    assert len(h_dec) == 400
    assert (h_dec["t_decide_us"] <= DECISION_TIME_LIMIT_US).all()
    assert len(h_trn) == int((h_dec["switch_flag"] == 1).sum())

    # Giảm >> 50% số lần chuyển chế độ
    sw_s = int((s_dec["switch_flag"] == 1).sum())
    sw_h = int((h_dec["switch_flag"] == 1).sum())
    assert sw_s > 100
    assert (sw_s - sw_h) / sw_s >= 0.90


def test_run_experiment_survives_uart_faults_without_deadlock():
    df = generate_scenario("uart_faults", n=150, seed=2)
    res = run_experiment(df, SimulatedUartTransport(), ctrl_mode=CTRL_MODE_HYSTERESIS, tc_ms=10)

    assert res.stats["ack_ok"] is True
    assert res.stats["crc_errors"] >= 2
    assert res.stats["seq_errors"] >= 1
    assert res.stats["range_errors"] >= 1
    assert res.stats["received_logs"] == res.stats["expected_valid_samples"]
    assert res.stats["missing_samples"] == 0


def test_run_paired_experiment_various_tc_periods(tmp_path: Path):
    df = generate_scenario("emergency_spike", n=120, seed=3)
    for tc in (10, 50, 100):
        paths = run_paired_experiment(df, f"spike_tc{tc}", tmp_path, tc_ms=tc)
        stats = json.loads(paths["stats"].read_text(encoding="utf-8"))
        assert stats["hyst"]["tc_ms"] == tc
        h_dec = pd.read_csv(paths["hyst_decisions"])
        diffs = h_dec["timestamp_ms"].diff().dropna().unique()
        assert list(diffs) == [tc]
