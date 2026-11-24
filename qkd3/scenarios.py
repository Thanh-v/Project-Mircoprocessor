# -*- coding: utf-8 -*-
"""
Mục 5: scenarios.py - Bộ sinh 10 kịch bản kiểm thử chuẩn theo QBER [0%, 15%]
(khớp Tuần 5 Mục 4.2 & Diary mục 4.3.2), xuất/đọc CSV cố định seed cho cả Python và STM32.
"""
from __future__ import annotations

from pathlib import Path
import numpy as np
import pandas as pd

from qkd3.channel_model import qber_gamma_gamma_tq
from qkd3.config import MUC, N, QBER_MAX_PCT, QBER_MIN_PCT, QKD_SNR0_BY_LEVEL, RHO, SEED
from qkd3.controllers import quantize_qber, single_threshold_5mode

SCENARIO_NAMES: tuple[str, ...] = (
    "stable_ideal",
    "oscillating_2pct",
    "oscillating_5pct",
    "oscillating_8pct",
    "oscillating_11pct",
    "slow_degrade_recover",
    "emergency_spike",
    "gamma_gamma_weak",
    "gamma_gamma_moderate",
    "gamma_gamma_strong",
    "uart_faults",
)


def _build_df(
    qber_pct: np.ndarray,
    faults: list[str] | None = None,
) -> pd.DataFrame:
    q_arr = np.clip(np.asarray(qber_pct, dtype=np.float64), QBER_MIN_PCT, QBER_MAX_PCT)
    n_len = len(q_arr)
    q_idx = quantize_qber(q_arr).astype(int)
    nominal_mode = np.asarray(single_threshold_5mode(q_arr), dtype=int)
    fault_col = ["OK"] * n_len if faults is None else list(faults)
    return pd.DataFrame({
        "seq": np.arange(n_len, dtype=int),
        "qber_pct": np.round(q_arr, 4),
        "q_idx": q_idx,
        "nominal_mode": nominal_mode,
        "fault": fault_col,
    })


def generate_scenario(
    name: str,
    n: int = N,
    seed: int = SEED,
    rho: float = RHO,
) -> pd.DataFrame:
    """Sinh DataFrame kịch bản kiểm thử QBER (%) theo tên chuẩn, cố định seed."""
    rng = np.random.default_rng(seed)

    if name == "stable_ideal":
        q = 1.0 + rng.normal(0.0, 0.12, n)
        return _build_df(q)

    if name == "oscillating_2pct":
        # Kịch bản 1 Tuần 5: dao động quanh mốc 2.0% (±0.35%)
        q = 2.0 + rng.uniform(-0.35, 0.35, n)
        return _build_df(q)

    if name == "oscillating_5pct":
        # Dao động quanh mốc 5.0% (±0.40%) nằm trong vùng trễ [4.4%, 5.0%]
        q = 5.0 + rng.uniform(-0.40, 0.40, n)
        return _build_df(q)

    if name == "oscillating_8pct":
        # Dao động quanh mốc 8.0% (±0.50%) nằm trong vùng trễ [7.2%, 8.0%]
        q = 8.0 + rng.uniform(-0.50, 0.50, n)
        return _build_df(q)

    if name == "oscillating_11pct":
        # Dao động quanh ngưỡng bảo mật Shor-Preskill 11.0% (±0.60%)
        q = 11.0 + rng.uniform(-0.60, 0.60, n)
        return _build_df(q)

    if name == "slow_degrade_recover":
        # Quét chậm toàn dải 0.5% -> 13.5% -> 0.5% (kiểm chứng đủ cả 4 vùng deadband)
        half = n // 2
        ramp_up = np.linspace(0.5, 13.5, half)
        ramp_down = np.linspace(13.5, 0.5, n - half)
        q = np.concatenate([ramp_up, ramp_down]) + rng.normal(0.0, 0.12, n)
        return _build_df(q)

    if name == "emergency_spike":
        # Kênh lý tưởng (1.0%) -> sự cố đột ngột vượt 11% (13.0%) -> hồi phục về 1.0%
        n1 = n // 3
        n2 = n // 3
        n3 = n - n1 - n2
        q = np.concatenate([
            1.0 + rng.normal(0.0, 0.10, n1),
            13.0 + rng.normal(0.0, 0.25, n2),
            1.0 + rng.normal(0.0, 0.10, n3),
        ])
        return _build_df(q)

    if name == "gamma_gamma_weak":
        a, b = MUC["yếu"]
        q = qber_gamma_gamma_tq(a, b, n=n, rho=rho, snr0=QKD_SNR0_BY_LEVEL["yếu"], rng=rng)
        return _build_df(q)

    if name == "gamma_gamma_moderate":
        # Kịch bản 2 Tuần 5: nhiễu Gamma-Gamma đa vùng (0%..15%)
        a, b = MUC["vừa"]
        q = qber_gamma_gamma_tq(a, b, n=n, rho=rho, snr0=QKD_SNR0_BY_LEVEL["vừa"], rng=rng)
        return _build_df(q)

    if name == "gamma_gamma_strong":
        a, b = MUC["mạnh"]
        q = qber_gamma_gamma_tq(a, b, n=n, rho=rho, snr0=QKD_SNR0_BY_LEVEL["mạnh"], rng=rng)
        return _build_df(q)

    if name == "uart_faults":
        m = max(150, n)
        a, b = MUC["vừa"]
        q = qber_gamma_gamma_tq(a, b, n=m, rho=rho, snr0=QKD_SNR0_BY_LEVEL["vừa"], rng=rng)
        faults = ["OK"] * m
        faults[15] = "BAD_CRC"
        faults[35] = "BAD_SEQ"
        faults[55] = "OUT_OF_RANGE"
        faults[75] = "TRUNCATED"
        faults[95] = "BAD_CRC"
        return _build_df(q, faults=faults)

    raise ValueError(f"Tên kịch bản không hợp lệ: '{name}'. Chọn trong: {SCENARIO_NAMES}")


def generate_all_scenarios(
    output_dir: str | Path,
    n: int = N,
    seed: int = SEED,
) -> dict[str, Path]:
    """Sinh toàn bộ bộ kịch bản QBER chuẩn và xuất ra thư mục CSV."""
    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)
    paths: dict[str, Path] = {}
    for idx, name in enumerate(SCENARIO_NAMES):
        df = generate_scenario(name, n=n, seed=seed + idx)
        p = out / f"scenario_{idx + 1:02d}_{name}.csv"
        df.to_csv(p, index=False)
        paths[name] = p
    return paths


def load_scenario(csv_path: str | Path) -> pd.DataFrame:
    """Đọc file kịch bản CSV và kiểm tra đủ các cột bắt buộc."""
    df = pd.read_csv(csv_path)
    required = {"seq", "qber_pct", "q_idx", "nominal_mode", "fault"}
    missing = required - set(df.columns)
    if missing:
        raise ValueError(f"File kịch bản thiếu cột: {missing}")
    return df


if __name__ == "__main__":
    for idx, sc_name in enumerate(SCENARIO_NAMES, start=1):
        df_sc = generate_scenario(sc_name)
        n_faults = int((df_sc["fault"] != "OK").sum())
        print(
            f"[{idx:02d}] {sc_name:22s} | n={len(df_sc):4d} | "
            f"QBER=[{df_sc['qber_pct'].min():5.2f}%, {df_sc['qber_pct'].max():5.2f}%] | faults={n_faults}"
        )
