# -*- coding: utf-8 -*-
"""
Mục 11: log_analyzer.py - Phân tích CSV log thu từ STM32F411CEU6 / SIL cho hệ 5 trạng thái QBER,
tổng hợp đủ thước đo QKD-3 (lần/phút, % giảm, vi phạm Shor-Preskill, thông lượng Mbps, chu kỳ CPU)
và xuất bộ 4 biểu đồ PNG chuẩn báo cáo.
"""
from __future__ import annotations

import json
from pathlib import Path
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from qkd3.config import (
    DECISION_TIME_LIMIT_US,
    QBER_DOWN_THRESHOLDS_PCT,
    QBER_UP_THRESHOLDS_PCT,
    SWITCH_REDUCTION_TARGET_PCT,
    TC_DEFAULT_MS,
)
from qkd3.metrics import tong_hop_chi_so_5mode


def _infer_tc_ms(df: pd.DataFrame) -> float:
    if len(df) >= 2 and "timestamp_ms" in df.columns:
        diffs = df["timestamp_ms"].diff().dropna()
        pos = diffs[diffs > 0]
        if len(pos) > 0:
            return float(pos.median())
    return float(TC_DEFAULT_MS)


def analyze_paired_logs(
    single_csv: str | Path,
    hyst_csv: str | Path,
    stats_json: str | Path | None = None,
    scenario_name: str | None = None,
) -> dict[str, object]:
    """Ghép cặp log SINGLE và HYSTERESIS (5 chế độ) theo seq, tính đủ thước đo QKD-3."""
    df_s = pd.read_csv(single_csv)
    df_h = pd.read_csv(hyst_csv)

    merged = pd.merge(
        df_s[["seq", "timestamp_ms", "qber_pct", "next_state", "switch_flag", "cpu_cycles", "t_decide_us"]],
        df_h[["seq", "timestamp_ms", "qber_pct", "next_state", "switch_flag", "alarm_flag", "cpu_cycles", "t_decide_us"]],
        on="seq",
        suffixes=("_single", "_hyst"),
        how="inner",
    ).sort_values("seq")

    if len(merged) == 0:
        raise ValueError(f"Không có mẫu chung theo seq giữa {single_csv} và {hyst_csv}")

    tc_ms = _infer_tc_ms(df_h)
    qber = merged["qber_pct_hyst"].fillna(merged["qber_pct_single"]).to_numpy(dtype=float)
    cd_s = merged["next_state_single"].astype(int).tolist()
    cd_h = merged["next_state_hyst"].astype(int).tolist()

    metrics = tong_hop_chi_so_5mode(qber, cd_s, cd_h, tc_ms=tc_ms)
    t_us = df_h["t_decide_us"].to_numpy(dtype=float)
    cyc = df_h["cpu_cycles"].to_numpy(dtype=float)

    row: dict[str, object] = {
        "scenario": scenario_name or Path(hyst_csv).stem,
        **{k: round(v, 2) for k, v in metrics.items()},
        "t_decide_us_mean": round(float(np.mean(t_us)), 2),
        "t_decide_us_p95": round(float(np.percentile(t_us, 95)), 2),
        "t_decide_us_p99": round(float(np.percentile(t_us, 99)), 2),
        "t_decide_us_max": round(float(np.max(t_us)), 2),
        "cpu_cycles_mean": round(float(np.mean(cyc)), 1),
        "cpu_cycles_max": int(np.max(cyc)),
        "pass_decision_time_5ms": bool(float(np.max(t_us)) <= DECISION_TIME_LIMIT_US),
        "pass_security_0pct": bool(metrics["security_violation_hyst_pct"] == 0.0),
        "pass_reduction_50pct": bool(
            metrics["switches_single"] == 0
            or metrics["switch_reduction_pct"] >= SWITCH_REDUCTION_TARGET_PCT
        ),
    }

    if stats_json is not None and Path(stats_json).exists():
        st = json.loads(Path(stats_json).read_text(encoding="utf-8"))
        h_st = st.get("hyst", {})
        row["missing_samples"] = int(h_st.get("missing_samples", 0))
        row["crc_errors"] = int(h_st.get("crc_errors", 0))
        row["seq_errors"] = int(h_st.get("seq_errors", 0))
        row["range_errors"] = int(h_st.get("range_errors", 0))
    else:
        row["missing_samples"] = 0
        row["crc_errors"] = 0
        row["seq_errors"] = 0
        row["range_errors"] = 0

    return row


def analyze_directory(logs_dir: str | Path) -> pd.DataFrame:
    """Quét toàn bộ cặp log trong logs_dir và trả về bảng tổng hợp DataFrame."""
    base = Path(logs_dir)
    rows: list[dict[str, object]] = []
    for hyst_path in sorted(base.glob("log_*_hyst_decisions.csv")):
        sc_name = hyst_path.name[len("log_") : -len("_hyst_decisions.csv")]
        single_path = base / f"log_{sc_name}_single_decisions.csv"
        stats_path = base / f"log_{sc_name}_uart_stats.json"
        if not single_path.exists():
            continue
        rows.append(
            analyze_paired_logs(
                single_csv=single_path,
                hyst_csv=hyst_path,
                stats_json=stats_path if stats_path.exists() else None,
                scenario_name=sc_name,
            )
        )
    return pd.DataFrame(rows)


def plot_time_series_5mode(
    single_df: pd.DataFrame,
    hyst_df: pd.DataFrame,
    title: str,
    out_path: str | Path,
) -> Path:
    """Biểu đồ 1: Diễn biến QBER (%) kèm 4 vùng trễ Deadband và đường bậc thang MODE_0..MODE_4."""
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(10.5, 6.2), sharex=True, gridspec_kw={"height_ratios": [2, 1.3]})
    t_h = hyst_df["timestamp_ms"].to_numpy(dtype=float) / 1000.0
    ax1.plot(t_h, hyst_df["qber_pct"], color="#1f77b4", lw=1.0, label="QBER (%)")

    for idx, (t_dn, t_up) in enumerate(zip(QBER_DOWN_THRESHOLDS_PCT, QBER_UP_THRESHOLDS_PCT)):
        ax1.axhspan(t_dn, t_up, color="#ffd54f", alpha=0.25, label="Vùng trễ Deadband" if idx == 0 else None)
        ax1.axhline(t_up, color="#d62728" if idx == 3 else "#666666", ls="--", lw=0.9)

    ax1.set_ylabel("QBER (%)")
    ax1.set_title(title)
    ax1.legend(loc="upper right", fontsize=8)
    ax1.grid(True, alpha=0.3)

    t_s = single_df["timestamp_ms"].to_numpy(dtype=float) / 1000.0
    ax2.step(t_s, single_df["next_state"], where="post", color="#ff7f0e", alpha=0.65, lw=1.0, label="Ngưỡng đơn 5 chế độ")
    ax2.step(t_h, hyst_df["next_state"], where="post", color="#1f77b4", lw=1.6, label="Hysteresis LUT (Phương án A)")
    ax2.set_yticks([0, 1, 2, 3, 4])
    ax2.set_yticklabels(["MODE_0 (10M)", "MODE_1 (5M)", "MODE_2 (2M)", "MODE_3 (0.5M)", "MODE_4 (STOP)"], fontsize=8)
    ax2.set_xlabel("Thời gian (s)")
    ax2.set_ylabel("Chế độ FSM")
    ax2.legend(loc="upper right", fontsize=8)
    ax2.grid(True, alpha=0.3)

    fig.tight_layout()
    fig.savefig(out, dpi=150)
    plt.close(fig)
    return out


def plot_switch_comparison(summary_df: pd.DataFrame, out_path: str | Path) -> Path:
    """Biểu đồ 2: So sánh số lần chuyển chế độ giữa Ngưỡng đơn 5 mức và Hysteresis LUT."""
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    labels = summary_df["scenario"].astype(str).tolist()
    x = np.arange(len(labels))
    width = 0.36

    fig, ax = plt.subplots(figsize=(max(9.5, len(labels) * 1.0), 5))
    ax.bar(x - width / 2, summary_df["switches_single"], width, label="Ngưỡng đơn 5 chế độ", color="#ff7f0e")
    b2 = ax.bar(x + width / 2, summary_df["switches_hyst"], width, label="Hysteresis LUT (Phương án A)", color="#1f77b4")

    for rect, red_pct in zip(b2, summary_df["switch_reduction_pct"]):
        h = rect.get_height()
        label_txt = f"-{red_pct:.0f}%" if red_pct >= 0 else f"+{-red_pct:.0f}%"
        ax.annotate(
            label_txt,
            xy=(rect.get_x() + rect.get_width() / 2, h),
            xytext=(0, 3),
            textcoords="offset points",
            ha="center",
            va="bottom",
            fontsize=8,
            fontweight="bold",
            color="#1f77b4" if red_pct >= 0 else "#d62728",
        )

    ax.set_xticks(x)
    ax.set_xticklabels(labels, rotation=30, ha="right", fontsize=8)
    ax.set_ylabel("Số lần chuyển chế độ")
    ax.set_title("So sánh số lần chuyển chế độ (5 trạng thái QBER): Ngưỡng đơn vs Hysteresis LUT")
    ax.legend()
    ax.grid(True, axis="y", alpha=0.3)
    fig.tight_layout()
    fig.savefig(out, dpi=150)
    plt.close(fig)
    return out


def plot_decision_time_histogram(hyst_df: pd.DataFrame, out_path: str | Path) -> Path:
    """Biểu đồ 3: Histogram thời gian quyết định kèm mốc giới hạn 5 ms (5000 us)."""
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    t_us = hyst_df["t_decide_us"].to_numpy(dtype=float)
    cyc = hyst_df["cpu_cycles"].to_numpy(dtype=float)

    fig, ax = plt.subplots(figsize=(8, 4.5))
    ax.hist(t_us, bins=15, color="#2ca02c", alpha=0.8, edgecolor="black", label="t_decide (µs)")
    ax.axvline(DECISION_TIME_LIMIT_US, color="red", ls="--", lw=1.5, label="Giới hạn QKD-3 = 5000 µs (5 ms)")
    ax.set_xscale("log")
    ax.set_xlabel("Thời gian tính quyết định (µs, thang log)")
    ax.set_ylabel("Số chu kỳ")
    ax.set_title(
        f"Phân bố thời gian quyết định STM32F411CEU6 | max={t_us.max():.1f} µs, "
        f"CPU cycles TB={cyc.mean():.1f}"
    )
    ax.legend()
    ax.grid(True, alpha=0.3)
    fig.tight_layout()
    fig.savefig(out, dpi=150)
    plt.close(fig)
    return out


def plot_tradeoff_curve(tradeoff_df: pd.DataFrame, out_path: str | Path) -> Path:
    """Biểu đồ 4: Đánh đổi giữa số chuyển chế độ và thông lượng sinh khóa theo hệ số vùng trễ."""
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    fig, ax1 = plt.subplots(figsize=(8, 4.5))
    sc = tradeoff_df["deadband_scale"]

    c1 = "#1f77b4"
    ax1.plot(sc, tradeoff_df["switches_mean"], "o-", color=c1, label="Số lần chuyển TB")
    ax1.set_xlabel("Hệ số co giãn vùng trễ (1.0 = chuẩn Tuần 5)")
    ax1.set_ylabel("Số lần chuyển chế độ TB", color=c1)
    ax1.tick_params(axis="y", labelcolor=c1)
    ax1.grid(True, alpha=0.3)

    ax2 = ax1.twinx()
    c2 = "#2ca02c"
    ax2.plot(sc, tradeoff_df["avg_key_rate_mbps"], "s--", color=c2, label="Thông lượng sinh khóa TB (Mbps)")
    ax2.set_ylabel("Thông lượng sinh khóa TB (Mbps)", color=c2)
    ax2.tick_params(axis="y", labelcolor=c2)

    ax1.set_title("Đánh đổi độ ổn định (số chuyển) và thông lượng sinh khóa theo vùng trễ")
    l1, lb1 = ax1.get_legend_handles_labels()
    l2, lb2 = ax2.get_legend_handles_labels()
    ax1.legend(l1 + l2, lb1 + lb2, loc="upper right", fontsize=8)
    fig.tight_layout()
    fig.savefig(out, dpi=150)
    plt.close(fig)
    return out
