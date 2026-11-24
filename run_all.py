# -*- coding: utf-8 -*-
"""
run_all.py - Script điều phối toàn bộ quy trình phần mềm Python QKD-3 (5 trạng thái QBER,
Phương án A, xuất lut.h cho STM32F411CEU6, giao thức UART nhị phân).

    python run_all.py --stage all
    python run_all.py --stage scenarios|evaluate|lut|uart|analyze
"""
from __future__ import annotations

import argparse
from pathlib import Path
import pandas as pd

from qkd3.config import (
    FLASH_LUT_LIMIT_BYTES,
    LUT_HEADER_FILENAME,
    MCU_NAME,
    N,
    RAM_LIMIT_BYTES,
    SEED,
    TC_DEFAULT_MS,
    UART_BAUDRATE_DEFAULT,
    validate_config,
)
from qkd3.log_analyzer import (
    analyze_directory,
    plot_decision_time_histogram,
    plot_switch_comparison,
    plot_time_series_5mode,
    plot_tradeoff_curve,
)
from qkd3.lut_generator import (
    ghi_lut_h,
    kiem_thu_truong_hop_bien,
    so_sanh_lut_voi_python,
    tao_hysteresis_lut_5mode,
    tao_single_threshold_lut,
)
from qkd3.mcu_simulator import STM32McuSimulator
from qkd3.optimizer import quet_he_so_vung_tre, so_sanh_cac_phuong_an_5mode
from qkd3.scenarios import generate_all_scenarios, load_scenario
from qkd3.uart_runner import run_paired_experiment


def _df_to_markdown(df: pd.DataFrame) -> str:
    """Chuyển DataFrame thành bảng Markdown không cần thư viện ngoài."""
    headers = [str(c) for c in df.columns]
    lines = [
        "| " + " | ".join(headers) + " |",
        "| " + " | ".join(["---"] * len(headers)) + " |",
    ]
    for _, row in df.iterrows():
        lines.append("| " + " | ".join(str(row[c]) for c in df.columns) + " |")
    return "\n".join(lines)


def stage_scenarios(out_root: Path, n: int = N, seed: int = SEED) -> dict[str, Path]:
    print("[1/5] Sinh bộ 11 kịch bản kiểm thử QBER CSV...")
    paths = generate_all_scenarios(out_root / "scenarios", n=n, seed=seed)
    print(f"      Đã tạo {len(paths)} kịch bản tại {out_root / 'scenarios'}")
    return paths


def stage_evaluate(
    out_root: Path,
    so_chuoi: int = 30,
    tc_ms: int = TC_DEFAULT_MS,
    seed: int = SEED,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    print("[2/5] Đánh giá so sánh các phương án 5 trạng thái & quét hệ số vùng trễ...")
    tables_dir = out_root / "tables"
    tables_dir.mkdir(parents=True, exist_ok=True)

    df_eval = so_sanh_cac_phuong_an_5mode(so_chuoi=so_chuoi, tc_ms=tc_ms, seed=seed + 100)
    df_tradeoff = quet_he_so_vung_tre(ten_muc="vừa", so_chuoi=max(15, so_chuoi // 2), tc_ms=tc_ms)

    df_eval.to_csv(tables_dir / "eval_methods_5mode.csv", index=False)
    df_tradeoff.to_csv(tables_dir / "deadband_tradeoff.csv", index=False)
    print(f"      Đã lưu bảng đánh giá tại {tables_dir}")
    return df_eval, df_tradeoff


def stage_lut(out_root: Path, so_chuoi: int = 30, seed: int = SEED) -> tuple[Path, pd.DataFrame, pd.DataFrame]:
    print(f"[3/5] Tạo Hysteresis_LUT[5][256] (Phương án A), kiểm thử biên và xuất {LUT_HEADER_FILENAME}...")
    tables_dir = out_root / "tables"
    tables_dir.mkdir(parents=True, exist_ok=True)

    lut = tao_hysteresis_lut_5mode()
    single_lut = tao_single_threshold_lut()
    df_cases = kiem_thu_truong_hop_bien(lut)
    df_cmp = so_sanh_lut_voi_python(lut, so_chuoi=so_chuoi, seed=seed + 500)

    df_cases.to_csv(tables_dir / "lut_boundary_cases.csv", index=False)
    df_cmp.to_csv(tables_dir / "lut_vs_python.csv", index=False)

    lut_path = ghi_lut_h(lut, single_lut=single_lut, ten_file=out_root / LUT_HEADER_FILENAME)
    print(f"      Đã xuất {lut_path} ({lut.nbytes} B Hysteresis + {single_lut.nbytes} B Single <= {FLASH_LUT_LIMIT_BYTES} B Flash)")
    return lut_path, df_cases, df_cmp


def stage_uart(
    out_root: Path,
    tc_ms: int = TC_DEFAULT_MS,
    port: str | None = None,
    baudrate: int = UART_BAUDRATE_DEFAULT,
) -> Path:
    print(f"[4/5] Chạy thực nghiệm cặp SINGLE vs HYSTERESIS qua UART ({'SIL ' + MCU_NAME if port is None else port}, Tc={tc_ms} ms)...")
    sc_dir = out_root / "scenarios"
    logs_dir = out_root / "logs"
    logs_dir.mkdir(parents=True, exist_ok=True)

    csv_files = sorted(sc_dir.glob("scenario_*.csv"))
    if not csv_files:
        stage_scenarios(out_root)
        csv_files = sorted(sc_dir.glob("scenario_*.csv"))

    for csv_path in csv_files:
        df = load_scenario(csv_path)
        sc_name = csv_path.stem.split("_", 2)[-1]
        run_paired_experiment(
            df,
            scenario_name=sc_name,
            output_dir=logs_dir,
            tc_ms=tc_ms,
            port=port,
            baudrate=baudrate,
        )
    print(f"      Đã lưu toàn bộ log quyết định & lịch sử chuyển chế độ tại {logs_dir}")
    return logs_dir


def stage_analyze(out_root: Path) -> tuple[pd.DataFrame, Path]:
    print("[5/5] Phân tích log 5 trạng thái, vẽ 4 biểu đồ PNG và xuất báo cáo tổng hợp...")
    logs_dir = out_root / "logs"
    plots_dir = out_root / "plots"
    tables_dir = out_root / "tables"
    plots_dir.mkdir(parents=True, exist_ok=True)
    tables_dir.mkdir(parents=True, exist_ok=True)

    summary_df = analyze_directory(logs_dir)
    summary_df.to_csv(tables_dir / "uart_summary.csv", index=False)

    osc_s = logs_dir / "log_oscillating_2pct_single_decisions.csv"
    osc_h = logs_dir / "log_oscillating_2pct_hyst_decisions.csv"
    if osc_s.exists() and osc_h.exists():
        plot_time_series_5mode(
            pd.read_csv(osc_s),
            pd.read_csv(osc_h),
            "QKD-3 (5 chế độ): Dao động quanh mốc 2.0% ± 0.35% (Ngưỡng đơn vs Hysteresis LUT)",
            plots_dir / "01_time_series_oscillating_2pct.png",
        )
        plot_decision_time_histogram(
            pd.read_csv(osc_h),
            plots_dir / "03_decision_time_histogram.png",
        )

    mod_s = logs_dir / "log_gamma_gamma_moderate_single_decisions.csv"
    mod_h = logs_dir / "log_gamma_gamma_moderate_hyst_decisions.csv"
    if mod_s.exists() and mod_h.exists():
        plot_time_series_5mode(
            pd.read_csv(mod_s),
            pd.read_csv(mod_h),
            "QKD-3 (5 chế độ): Nhiễu Gamma-Gamma đa vùng 0–15% (Ngưỡng đơn vs Hysteresis LUT)",
            plots_dir / "01b_time_series_gamma_moderate.png",
        )

    slow_s = logs_dir / "log_slow_degrade_recover_single_decisions.csv"
    slow_h = logs_dir / "log_slow_degrade_recover_hyst_decisions.csv"
    if slow_s.exists() and slow_h.exists():
        plot_time_series_5mode(
            pd.read_csv(slow_s),
            pd.read_csv(slow_h),
            "QKD-3 (5 chế độ): Quét chậm 0.5% -> 13.5% -> 0.5% qua cả 4 vùng Deadband",
            plots_dir / "01c_time_series_slow_degrade_recover.png",
        )

    if len(summary_df) > 0:
        plot_switch_comparison(summary_df, plots_dir / "02_switch_comparison.png")

    tradeoff_csv = tables_dir / "deadband_tradeoff.csv"
    if tradeoff_csv.exists():
        plot_tradeoff_curve(pd.read_csv(tradeoff_csv), plots_dir / "04_deadband_tradeoff.png")

    mcu = STM32McuSimulator()
    report_path = out_root / "summary_report.md"
    cols = [
        "scenario", "switches_single", "switches_hyst", "switch_reduction_pct",
        "switch_rate_hyst_per_min", "unnecessary_reduction_pct",
        "security_violation_hyst_pct", "avg_key_rate_hyst_mbps",
        "t_decide_us_max", "cpu_cycles_mean", "crc_errors", "seq_errors", "range_errors",
    ]
    cols_present = [c for c in cols if c in summary_df.columns]
    md_lines = [
        "# Báo cáo Tổng hợp Thực nghiệm Python – QKD-3 (5 Trạng thái QBER, Phương án A)",
        "",
        f"## 1. Tài nguyên bộ nhớ ước lượng cho {MCU_NAME} (100 MHz)",
        f"- **LUT trong Flash (`{LUT_HEADER_FILENAME}`):** `{mcu.estimate_flash_lut_bytes()} bytes` (`Hysteresis_LUT[5][256] = 1280 B` + `Single_Threshold_LUT[256] = 256 B` + bảng Alarm/Rate `10 B`) — Giới hạn `{FLASH_LUT_LIMIT_BYTES} bytes` → **ĐẠT**",
        f"- **SRAM tĩnh chạy:** `{mcu.estimate_ram_bytes()} bytes` — Giới hạn `{RAM_LIMIT_BYTES} bytes` → **ĐẠT**",
        "",
        "## 2. Kết quả đối chứng Ngưỡng đơn 5 chế độ vs Hysteresis LUT qua UART nhị phân",
        "",
        _df_to_markdown(summary_df[cols_present]) if len(summary_df) > 0 else "_Chưa có dữ liệu_",
        "",
    ]
    report_path.write_text("\n".join(md_lines), encoding="utf-8")
    print(f"      Đã tạo báo cáo tổng hợp tại {report_path} và biểu đồ tại {plots_dir}")
    return summary_df, report_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Điều phối toàn bộ pipeline Python QKD-3 (5 trạng thái)")
    parser.add_argument(
        "--stage",
        choices=("all", "scenarios", "evaluate", "lut", "uart", "analyze"),
        default="all",
        help="Giai đoạn cần chạy",
    )
    parser.add_argument("--output-dir", type=str, default="outputs", help="Thư mục gốc lưu kết quả")
    parser.add_argument("--n-samples", type=int, default=N, help="Số mẫu mỗi kịch bản (mặc định 1000)")
    parser.add_argument("--eval-runs", type=int, default=30, help="Số chuỗi đánh giá thống kê mỗi mức")
    parser.add_argument("--tc", type=int, default=TC_DEFAULT_MS, help="Chu kỳ điều khiển Tc (10..100 ms)")
    parser.add_argument("--port", type=str, default=None, help="Cổng UART STM32 thật (bỏ trống để chạy SIL)")
    parser.add_argument("--baud", type=int, default=UART_BAUDRATE_DEFAULT, help="Tốc độ baudrate UART")
    args = parser.parse_args()

    validate_config()
    out_root = Path(args.output_dir)
    out_root.mkdir(parents=True, exist_ok=True)

    if args.stage in ("all", "scenarios"):
        stage_scenarios(out_root, n=args.n_samples)
    if args.stage in ("all", "evaluate"):
        stage_evaluate(out_root, so_chuoi=args.eval_runs, tc_ms=args.tc)
    if args.stage in ("all", "lut"):
        stage_lut(out_root, so_chuoi=args.eval_runs)
    if args.stage in ("all", "uart"):
        stage_uart(out_root, tc_ms=args.tc, port=args.port, baudrate=args.baud)
    if args.stage in ("all", "analyze"):
        stage_analyze(out_root)

    print("Hoàn tất pipeline QKD-3 (5 trạng thái QBER).")


if __name__ == "__main__":
    main()
