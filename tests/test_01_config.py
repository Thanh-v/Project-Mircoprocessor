# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 1: qkd3/config.py (5 trạng thái QBER & vật lý Andrews-Phillips)."""
import pytest

from qkd3 import config


def test_validate_config_passes():
    config.validate_config()


def test_physical_fso_turbulence_regimes_match_andrews_phillips():
    assert config.FSO_RYTOV_VAR["yếu"] < 0.3
    assert 0.3 <= config.FSO_RYTOV_VAR["vừa"] < 5.0
    assert config.FSO_RYTOV_VAR["mạnh"] >= 5.0

    b_weak = config.MUC["yếu"][1]
    b_mod = config.MUC["vừa"][1]
    b_strong = config.MUC["mạnh"][1]
    assert b_weak > b_mod > b_strong > 1.0

    with pytest.raises(ValueError):
        config.tinh_rytov_variance(wavelength_m=-1.0)


def test_five_modes_and_week5_thresholds_exact():
    assert config.NMODES == 5
    assert config.INIT_STATE == config.MODE_4
    assert config.Q_IDX_UP_THRESHOLDS == (34, 85, 136, 187)
    assert config.Q_IDX_DOWN_THRESHOLDS == (26, 75, 122, 170)
    assert config.MODE_ALARM_FLAGS == (0x00, 0x00, 0x00, 0x01, 0x02)
    assert config.MODE_KEY_RATES_MBPS == (10.0, 5.0, 2.0, 0.5, 0.0)


def test_lut_size_and_locked_decisions():
    assert config.NMODES * config.NBIN == 1280
    assert config.NMODES * config.NBIN <= config.FLASH_LUT_LIMIT_BYTES
    assert config.TRANSITION_POLICY_DEFAULT == config.TRANSITION_POLICY_ASYMMETRIC
    assert config.LUT_HEADER_FILENAME == "lut.h"
    assert config.MCU_NAME == "STM32F411CEU6"
    assert config.MCU_CLOCK_HZ == 100_000_000


def test_qkd3_specs_match_requirements():
    specs = config.SystemSpecs()
    assert specs.tc_min_ms == 10
    assert specs.tc_max_ms == 100
    assert specs.decision_limit_us == 5000.0
    assert specs.flash_lut_limit_bytes == 32768
    assert specs.ram_limit_bytes == 8192
    assert specs.switch_reduction_target_pct == 50.0
