# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 2: qkd3/channel_model.py (Gamma-Gamma FSO & ánh xạ QBER)."""
import numpy as np
import pytest

from qkd3.channel_model import (
    ar1_gauss,
    gamma_gamma,
    gamma_gamma_tq,
    intensity_to_qber,
    qber_gamma_gamma_tq,
    si_ly_thuyet,
)
from qkd3.config import MUC, QBER_MAX_PCT, QKD_SNR0_BY_LEVEL


def test_gamma_gamma_mean_and_theoretical_si():
    for name, (a, b) in MUC.items():
        q = gamma_gamma(a, b, 100_000, rng=42)
        assert np.all(np.isfinite(q))
        assert np.all(q > 0.0)
        assert abs(float(np.mean(q)) - 1.0) < 0.03, f"Mean sai lệch ở mức {name}"
        si_emp = float(np.var(q) / (np.mean(q) ** 2))
        si_th = si_ly_thuyet(a, b)
        assert abs(si_emp - si_th) / si_th < 0.06, f"SI sai lệch ở mức {name}"


def test_ar1_gauss_lag1_autocorrelation():
    z = ar1_gauss(20_000, rho=0.9, rng=7)
    corr = float(np.corrcoef(z[:-1], z[1:])[0, 1])
    assert abs(corr - 0.9) < 0.02


def test_intensity_to_qber_monotonic_and_clamped():
    # Cường độ tăng -> QBER giảm đơn điệu; fade sâu -> kẹp tại 15.0%
    intensities = np.array([0.0, 0.1, 0.25, 0.5, 1.0, 2.0, 5.0])
    qber = intensity_to_qber(intensities, snr0=20.0, clamp_max=True)
    assert qber[0] == QBER_MAX_PCT
    assert np.all(np.diff(qber) <= 0.0)
    assert qber[-1] < 2.0


def test_qber_gamma_gamma_tq_bounds_and_reproducibility():
    a, b = MUC["vừa"]
    q1 = qber_gamma_gamma_tq(a, b, n=500, rho=0.9, snr0=QKD_SNR0_BY_LEVEL["vừa"], rng=2026)
    q2 = qber_gamma_gamma_tq(a, b, n=500, rho=0.9, snr0=QKD_SNR0_BY_LEVEL["vừa"], rng=2026)
    assert np.array_equal(q1, q2)
    assert np.all((q1 >= 0.0) & (q1 <= QBER_MAX_PCT))
    assert float(np.corrcoef(q1[:-1], q1[1:])[0, 1]) > 0.6


def test_invalid_inputs_raise():
    with pytest.raises(ValueError):
        gamma_gamma(-1.0, 2.0, 100)
    with pytest.raises(ValueError):
        ar1_gauss(100, rho=1.0)
    with pytest.raises(ValueError):
        intensity_to_qber(1.0, snr0=-5.0)
