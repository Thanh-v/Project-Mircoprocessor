# -*- coding: utf-8 -*-
"""Kiểm thử tích hợp toàn tuyến cho run_all.py (5 trạng thái QBER, Phương án A)."""
from pathlib import Path

from run_all import (
    stage_analyze,
    stage_evaluate,
    stage_lut,
    stage_scenarios,
    stage_uart,
)


def test_full_end_to_end_pipeline_5mode(tmp_path: Path):
    stage_scenarios(tmp_path, n=250, seed=2026)
    df_eval, df_tradeoff = stage_evaluate(tmp_path, so_chuoi=12, tc_ms=50, seed=2026)
    lut_path, df_cases, df_cmp = stage_lut(tmp_path, so_chuoi=12, seed=2026)
    stage_uart(tmp_path, tc_ms=50, port=None)
    summary_df, report_path = stage_analyze(tmp_path)

    assert len(df_eval) > 0
    assert len(df_tradeoff) > 0
    assert lut_path.name == "lut.h" and lut_path.exists()
    assert df_cases["passed"].all()
    assert (df_cmp["lech_mau_pct"] == 0.0).all()
    assert len(summary_df) == 11
    assert report_path.exists()

    # Toàn bộ các kịch bản dao động quanh ngưỡng phải đạt giảm >= 50% và 0% vi phạm 11%
    for osc_name in ("oscillating_2pct", "oscillating_5pct", "oscillating_8pct", "oscillating_11pct"):
        row = summary_df[summary_df["scenario"] == osc_name].iloc[0]
        assert row["switch_reduction_pct"] >= 50.0, f"{osc_name} chưa đạt >=50%"
        assert bool(row["pass_decision_time_5ms"]) is True
        assert bool(row["pass_security_0pct"]) is True

    # Kịch bản lỗi UART phải phát hiện đủ lỗi và không mất mẫu hợp lệ
    fault_row = summary_df[summary_df["scenario"] == "uart_faults"].iloc[0]
    assert fault_row["crc_errors"] >= 2
    assert fault_row["seq_errors"] >= 1
    assert fault_row["range_errors"] >= 1
    assert fault_row["missing_samples"] == 0

    plots_dir = tmp_path / "plots"
    assert (plots_dir / "01_time_series_oscillating_2pct.png").exists()
    assert (plots_dir / "02_switch_comparison.png").exists()
    assert (plots_dir / "03_decision_time_histogram.png").exists()
    assert (plots_dir / "04_deadband_tradeoff.png").exists()
