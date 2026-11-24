# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 7: qkd3/lut_generator.py (Hysteresis_LUT[5][256] + biên dịch thật gcc)."""
import shutil
import subprocess
from pathlib import Path
import pytest

from qkd3.config import FLASH_LUT_LIMIT_BYTES, NBIN, NMODES
from qkd3.lut_generator import (
    ghi_lut_h,
    kiem_thu_truong_hop_bien,
    so_sanh_lut_voi_python,
    tao_hysteresis_lut_5mode,
    tao_single_threshold_lut,
)


def test_lut_shape_size_and_boundary_cases():
    lut = tao_hysteresis_lut_5mode()
    assert lut.shape == (NMODES, NBIN)
    assert lut.nbytes == 1280
    assert lut.nbytes <= FLASH_LUT_LIMIT_BYTES

    df_cases = kiem_thu_truong_hop_bien(lut)
    assert df_cases["passed"].all(), f"Có test case biên thất bại:\n{df_cases}"


def test_lut_matches_python_zero_mismatch():
    lut = tao_hysteresis_lut_5mode()
    df = so_sanh_lut_voi_python(lut, so_chuoi=15, seed=505)
    assert len(df) == 3
    assert (df["lech_mau_pct"] == 0.0).all()


def test_ghi_lut_h_compiles_with_gcc_and_matches_all_1280_entries(tmp_path: Path):
    lut = tao_hysteresis_lut_5mode()
    s_lut = tao_single_threshold_lut()
    header_path = ghi_lut_h(lut, single_lut=s_lut, ten_file=tmp_path / "lut.h")
    assert header_path.exists()
    header_path.read_text(encoding="ascii")

    if shutil.which("gcc") is None:
        pytest.skip("gcc không có sẵn trên máy")

    c_test = tmp_path / "verify_lut.c"
    c_test.write_text(
        """
#include <stdio.h>
#include "lut.h"

int main(void) {
    if (sizeof(Hysteresis_LUT) != 1280U || sizeof(Hysteresis_LUT) > 32768U) {
        return 2;
    }
    if (sizeof(Single_Threshold_LUT) != 256U) {
        return 3;
    }
    for (uint8_t s = 0; s < QKD3_NMODES; ++s) {
        for (unsigned q = 0; q < NBIN; ++q) {
            printf("%u\\n", (unsigned)qkd3_lut_next_state(s, (uint8_t)q));
        }
    }
    for (unsigned q = 0; q < NBIN; ++q) {
        printf("%u\\n", (unsigned)qkd3_single_next_state((uint8_t)q));
    }
    return 0;
}
""",
        encoding="ascii",
    )
    exe = tmp_path / "verify_lut"
    res = subprocess.run(
        ["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-I", str(tmp_path), str(c_test), "-o", str(exe)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, f"Lỗi biên dịch C:\n{res.stderr}"

    run_res = subprocess.run([str(exe)], capture_output=True, text=True, check=True)
    c_vals = [int(line) for line in run_res.stdout.strip().splitlines()]
    py_vals = [int(v) for v in lut.ravel()] + [int(v) for v in s_lut.ravel()]
    assert c_vals == py_vals
