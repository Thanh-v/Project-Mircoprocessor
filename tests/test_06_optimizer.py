# -*- coding: utf-8 -*-
"""Kiểm thử riêng cho Mục 6: qkd3/optimizer.py (so sánh 5 trạng thái & quét vùng trễ)."""
from qkd3.optimizer import quet_he_so_vung_tre, so_sanh_cac_phuong_an_5mode


def test_so_sanh_phuong_an_5mode_meets_qkd3_targets():
    df = so_sanh_cac_phuong_an_5mode(so_chuoi=15, n=400, tc_ms=50.0, seed=101)
    chot_rows = df[df["phuong_an"] == "Tuần 5 - Phương án A (Chốt)"]
    single_rows = df[df["phuong_an"] == "Ngưỡng đơn 5 mức"]
    assert len(chot_rows) == 3  # yếu, vừa, mạnh

    # Mức yếu đạt giảm > 50% cả tổng số chuyển lẫn ping-pong
    weak_row = chot_rows[chot_rows["muc_nhieu"] == "yếu"].iloc[0]
    assert weak_row["giam_pct"] >= 50.0
    assert weak_row["ping_pong_giam_pct"] >= 65.0

    # Ở mọi mức nhiễu: 0% vi phạm bảo mật 11%, ít chuyển hơn và sai chế độ thấp hơn ngưỡng đơn
    assert (chot_rows["vi_pham_11pct"] == 0.0).all()
    for muc in ("yếu", "vừa", "mạnh"):
        c = chot_rows[chot_rows["muc_nhieu"] == muc].iloc[0]
        s = single_rows[single_rows["muc_nhieu"] == muc].iloc[0]
        assert c["chuyen_tb"] < s["chuyen_tb"]
        assert c["ping_pong_tb"] < s["ping_pong_tb"]
        assert c["sai_che_do_pct"] < s["sai_che_do_pct"]

    # Đối xứng ±0.3% tại mức mạnh vi phạm ngưỡng bảo mật 11% vì T_up = 11.3% > 11%
    sym_strong = df[(df["muc_nhieu"] == "mạnh") & (df["phuong_an"] == "Đối xứng ±0.3%")].iloc[0]
    assert sym_strong["vi_pham_11pct"] > 0.0


def test_quet_he_so_vung_tre_monotonic_switch_reduction():
    df = quet_he_so_vung_tre(ten_muc="vừa", scales=(0.0, 1.0, 2.0), so_chuoi=15, n=400, seed=202)
    assert len(df) == 3
    assert df.iloc[2]["switches_mean"] < df.iloc[1]["switches_mean"] < df.iloc[0]["switches_mean"]
