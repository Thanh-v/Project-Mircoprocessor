# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 5: qkd3/scenarios.py (11 kịch bản QBER 0..15%)."""
from pathlib import Path
import pytest

from qkd3.config import NBIN, NMODES, QBER_MAX_PCT
from qkd3.scenarios import (
    SCENARIO_NAMES,
    generate_all_scenarios,
    generate_scenario,
    load_scenario,
)


def test_all_scenarios_valid_schema_and_bounds():
    for name in SCENARIO_NAMES:
        df = generate_scenario(name, n=300, seed=42)
        assert list(df.columns) == ["seq", "qber_pct", "q_idx", "nominal_mode", "fault"]
        assert len(df) >= 300
        assert df["qber_pct"].between(0.0, QBER_MAX_PCT).all()
        assert df["q_idx"].between(0, NBIN - 1).all()
        assert df["nominal_mode"].between(0, NMODES - 1).all()


def test_scenarios_are_deterministic():
    df1 = generate_scenario("oscillating_2pct", n=200, seed=7)
    df2 = generate_scenario("oscillating_2pct", n=200, seed=7)
    assert df1.equals(df2)


def test_uart_faults_scenario_contains_all_fault_types():
    df = generate_scenario("uart_faults", n=200, seed=1)
    assert {"OK", "BAD_CRC", "BAD_SEQ", "OUT_OF_RANGE", "TRUNCATED"}.issubset(
        set(df["fault"].unique())
    )


def test_save_and_load_all_scenarios(tmp_path: Path):
    paths = generate_all_scenarios(tmp_path, n=150, seed=5)
    assert len(paths) == len(SCENARIO_NAMES)
    for csv_path in paths.values():
        assert csv_path.exists()
        df = load_scenario(csv_path)
        assert len(df) >= 150


def test_unknown_scenario_raises():
    with pytest.raises(ValueError):
        generate_scenario("khong_ton_tai")
