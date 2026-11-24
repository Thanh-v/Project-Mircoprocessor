# -*- coding: utf-8 -*-
"""
Mục 2: channel_model.py - Mô hình kênh quang không dây (FSO) chịu nhiễu loạn khí quyển
Gamma-Gamma (độc lập & tương quan AR(1)) và ánh xạ vật lý cường độ quang I(t) -> QBER (%).
"""
from __future__ import annotations

import numpy as np
from scipy.stats import gamma as gm
from scipy.stats import norm

from qkd3.config import (
    MUC,
    N,
    QBER_MAX_PCT,
    QBER_MIN_PCT,
    QKD_E0,
    QKD_E_DET,
    QKD_SNR0_BY_LEVEL,
    QKD_SNR0_DEFAULT,
    RHO,
    SEED,
)


def _make_rng(rng: np.random.Generator | int | None = None) -> np.random.Generator:
    """Chuẩn hóa đối tượng sinh số ngẫu nhiên."""
    if isinstance(rng, np.random.Generator):
        return rng
    if isinstance(rng, (int, np.integer)):
        return np.random.default_rng(int(rng))
    return np.random.default_rng()


def si_ly_thuyet(alpha: float, beta: float) -> float:
    """Chỉ số nhấp nháy lý thuyết của phân bố Gamma-Gamma: SI = 1/alpha + 1/beta + 1/(alpha*beta)."""
    if alpha <= 0 or beta <= 0:
        raise ValueError("alpha và beta phải dương")
    return (1.0 / alpha) + (1.0 / beta) + (1.0 / (alpha * beta))


def gamma_gamma(
    alpha: float,
    beta: float,
    n: int,
    rng: np.random.Generator | int | None = None,
) -> np.ndarray:
    """Sinh n mẫu Gamma-Gamma độc lập: I = X * Y với E[X] = E[Y] = 1."""
    if alpha <= 0 or beta <= 0:
        raise ValueError("alpha và beta phải dương")
    if n <= 0:
        raise ValueError("Số mẫu n phải dương")
    gen = _make_rng(rng)
    x = gen.gamma(shape=alpha, scale=1.0 / alpha, size=n)
    y = gen.gamma(shape=beta, scale=1.0 / beta, size=n)
    return x * y


def ar1_gauss(
    n: int,
    rho: float = RHO,
    rng: np.random.Generator | int | None = None,
) -> np.ndarray:
    """Sinh chuỗi chuẩn tắc AR(1) có hệ số tương quan bậc 1 bằng rho."""
    if n <= 0:
        raise ValueError("Số mẫu n phải dương")
    if not (-1.0 < rho < 1.0):
        raise ValueError("Hệ số tương quan rho phải thuộc khoảng (-1, 1)")
    gen = _make_rng(rng)
    eps = gen.standard_normal(n)
    z = np.empty(n, dtype=np.float64)
    z[0] = eps[0]
    scale = np.sqrt(1.0 - rho * rho)
    for i in range(1, n):
        z[i] = rho * z[i - 1] + scale * eps[i]
    return z


def gamma_tq(
    alpha: float,
    n: int,
    rho: float = RHO,
    rng: np.random.Generator | int | None = None,
) -> np.ndarray:
    """Sinh chuỗi Gamma có tương quan thời gian bằng biến đổi Gaussian copula (AR(1) -> CDF -> PPF)."""
    if alpha <= 0:
        raise ValueError("alpha phải dương")
    gen = _make_rng(rng)
    u = norm.cdf(ar1_gauss(n, rho=rho, rng=gen))
    u = np.clip(u, 1e-12, 1.0 - 1e-12)
    return gm.ppf(u, a=alpha, scale=1.0 / alpha)


def gamma_gamma_tq(
    alpha: float,
    beta: float,
    n: int = N,
    rho: float = RHO,
    rng: np.random.Generator | int | None = None,
) -> np.ndarray:
    """Sinh chuỗi cường độ quang Gamma-Gamma có tương quan thời gian (gần kênh FSO thực)."""
    gen = _make_rng(rng)
    return gamma_tq(alpha, n, rho=rho, rng=gen) * gamma_tq(beta, n, rho=rho, rng=gen)


def intensity_to_qber(
    intensity: np.ndarray | float,
    snr0: float = QKD_SNR0_DEFAULT,
    e0: float = QKD_E0,
    e_det: float = QKD_E_DET,
    clamp_max: bool = True,
) -> np.ndarray:
    """Ánh xạ vật lý DV-QKD/FSO (BB84) từ cường độ quang chuẩn hóa I sang QBER (%):
        QBER(I) = 100 * (e0 + e_det * snr0 * I) / (1 + snr0 * I)
    Cường độ I càng lớn -> QBER tiến về e_det*100 (1%); khi fade sâu I -> 0 -> QBER tăng vọt.
    """
    if snr0 <= 0:
        raise ValueError("snr0 phải dương")
    arr = np.maximum(0.0, np.asarray(intensity, dtype=np.float64))
    qber_pct = 100.0 * (e0 + e_det * snr0 * arr) / (1.0 + snr0 * arr)
    if clamp_max:
        qber_pct = np.clip(qber_pct, QBER_MIN_PCT, QBER_MAX_PCT)
    return qber_pct


def qber_gamma_gamma_tq(
    alpha: float,
    beta: float,
    n: int = N,
    rho: float = RHO,
    snr0: float = QKD_SNR0_DEFAULT,
    rng: np.random.Generator | int | None = None,
) -> np.ndarray:
    """Sinh trực tiếp chuỗi QBER (%) trong [0%, 15%] từ kênh FSO Gamma-Gamma tương quan AR(1)."""
    intensity = gamma_gamma_tq(alpha, beta, n=n, rho=rho, rng=rng)
    return intensity_to_qber(intensity, snr0=snr0, clamp_max=True)


if __name__ == "__main__":
    for ten, (a, b) in MUC.items():
        qber = qber_gamma_gamma_tq(a, b, n=2000, rho=RHO, snr0=QKD_SNR0_BY_LEVEL[ten], rng=SEED)
        print(
            f"Mức '{ten:4s}' (alpha={a:.2f}, beta={b:.2f}, SNR0={QKD_SNR0_BY_LEVEL[ten]:.0f}): "
            f"QBER=[{qber.min():.2f}%, {qber.max():.2f}%] | median={np.median(qber):.2f}% | "
            f"P(QBER>=11%)={100.0 * np.mean(qber >= 11.0):.1f}%"
        )
