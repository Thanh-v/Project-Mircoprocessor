# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 11: qkd3/log_analyzer.py (phân tích log & 4 biểu đồ 5 trạng thái QBER)."""
from pathlib import Path
import pandas as pd

from qkd3.log_analyzer import (
    analyze_directory,
    analyze_paired_logs,
    plot_decision_time_histogram,
    plot_switch_comparison,
    plot_time_series_5mode,
    plot_tradeoff_curve,
)
from qkd3.optimizer import quet_he_so_vung_tre
from qkd3.scenarios import generate_scenario
from qkd3.uart_runner import run_paired_experiment


def test_analyze_paired_logs_and_plots(tmp_path: Path):
    logs_dir = tmp_path / "logs"
    plots_dir = tmp_path / "plots"

    df_osc = generate_scenario("oscillating_2pct", n=300, seed=1)
    paths_osc = run_paired_experiment(df_osc, "oscillating_2pct", logs_dir, tc_ms=50)
    df_mod = generate_scenario("gamma_gamma_moderate", n=300, seed=2)
    run_paired_experiment(df_mod, "gamma_gamma_moderate", logs_dir, tc_ms=50)

    res_osc = analyze_paired_logs(
        paths_osc["single_decisions"],
        paths_osc["hyst_decisions"],
        paths_osc["stats"],
        scenario_name="oscillating_2pct",
    )
    assert res_osc["switch_reduction_pct"] >= 50.0
    assert res_osc["pass_decision_time_5ms"] is True
    assert res_osc["pass_security_0pct"] is True

    summary_df = analyze_directory(logs_dir)
    assert len(summary_df) == 2

    p1 = plot_time_series_5mode(
        pd.read_csv(paths_osc["single_decisions"]),
        pd.read_csv(paths_osc["hyst_decisions"]),
        "Dao động quanh mốc 2.0%",
        plots_dir / "ts.png",
    )
    p2 = plot_switch_comparison(summary_df, plots_dir / "cmp.png")
    p3 = plot_decision_time_histogram(
        pd.read_csv(paths_osc["hyst_decisions"]), plots_dir / "hist.png"
    )
    tradeoff_df = quet_he_so_vung_tre(ten_muc="vừa", scales=(0.0, 1.0, 2.0), so_chuoi=10, n=250, seed=12)
    p4 = plot_tradeoff_curve(tradeoff_df, plots_dir / "tradeoff.png")

    for p in (p1, p2, p3, p4):
        assert p.exists() and p.stat().st_size > 1000
