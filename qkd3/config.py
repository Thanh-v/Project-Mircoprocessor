# -*- coding: utf-8 -*-
"""
Mục 1: config.py - Toàn bộ hằng số, tham số tuyến quang FSO vật lý (Andrews-Phillips),
mô hình ánh xạ DV-QKD/FSO sang QBER (0..15%), đặc tả 5 trạng thái Moore FSM,
bộ ngưỡng Hysteresis bất đối xứng (Tuần 5), chỉ tiêu QKD-3 và giao thức UART nhị phân.

QUYẾT ĐỊNH KIẾN TRÚC ĐÃ CHỐT:
  1. Quy tắc chuyển trạng thái: Phương án A (Bất đối xứng cả bước nhảy):
     - Kênh xấu đi (QBER tăng): nhảy đa bậc tức thời sang chế độ an toàn hơn (kể cả MODE_4 khi >= 11%).
     - Kênh hồi phục (QBER giảm): nâng từng bậc 1 (MODE_4 -> MODE_3 -> MODE_2 -> MODE_1 -> MODE_0).
  2. File header C: lut.h (lưu Hysteresis_LUT[5][256] = 1280 byte Flash <= 32 KB).
  3. Vi điều khiển mặc định: STM32F411CEU6 (100 MHz, tương thích ngược STM32F103 72 MHz).
  4. Giao thức UART: Khung nhị phân SOF(0xA5) | TYPE | SEQ(2B) | LEN | PAYLOAD | CRC8(0x07).
"""
from __future__ import annotations

from dataclasses import dataclass
import math

# =====================================================================
# 1. THÔNG SỐ VẬT LÝ TUYẾN QUANG FSO (ANDREWS-PHILLIPS) & MÔ HÌNH QBER
# =====================================================================
FSO_WAVELENGTH_M: float = 1550e-9   # Bước sóng 1550 nm (suy hao thấp, an toàn mắt)
FSO_DISTANCE_M: float = 1000.0      # Cự ly tuyến FSO đô thị chuẩn L = 1 km

# Chỉ số cấu trúc chiết suất khí quyển Cn^2 (m^(-2/3)) cho 3 miền nhiễu loạn chuẩn:
#   - Yếu  : Cn^2 = 8.0e-15 -> sigma_R^2 = 0.159 (< 0.3, miền nhiễu yếu)
#   - Vừa  : Cn^2 = 5.0e-14 -> sigma_R^2 = 0.995 (miền nhiễu vừa [0.3, 5))
#   - Mạnh : Cn^2 = 3.0e-13 -> sigma_R^2 = 5.973 (>= 5.0, miền bão hòa nhiễu mạnh)
FSO_CN2: dict[str, float] = {
    "yếu": 8.0e-15,
    "vừa": 5.0e-14,
    "mạnh": 3.0e-13,
}


def tinh_rytov_variance(
    wavelength_m: float = FSO_WAVELENGTH_M,
    distance_m: float = FSO_DISTANCE_M,
    cn2: float = 5.0e-14,
) -> float:
    """Tính phương sai Rytov sóng phẳng: sigma_R^2 = 1.23 * Cn^2 * k^(7/6) * L^(11/6)."""
    if wavelength_m <= 0 or distance_m <= 0 or cn2 <= 0:
        raise ValueError("wavelength_m, distance_m và cn2 phải dương")
    k = 2.0 * math.pi / wavelength_m
    return 1.23 * cn2 * (k ** (7.0 / 6.0)) * (distance_m ** (11.0 / 6.0))


def tinh_alpha_beta_fso(
    wavelength_m: float = FSO_WAVELENGTH_M,
    distance_m: float = FSO_DISTANCE_M,
    cn2: float = 5.0e-14,
) -> tuple[float, float]:
    """Tính cặp hệ số Gamma-Gamma (alpha, beta) theo công thức sóng phẳng Andrews-Phillips."""
    sigma_r2 = tinh_rytov_variance(wavelength_m, distance_m, cn2)
    sigma_r = math.sqrt(sigma_r2)
    term_a = (0.49 * sigma_r2) / ((1.0 + 1.11 * (sigma_r ** (12.0 / 5.0))) ** (7.0 / 6.0))
    term_b = (0.51 * sigma_r2) / ((1.0 + 0.69 * (sigma_r ** (12.0 / 5.0))) ** (5.0 / 6.0))
    alpha = 1.0 / (math.exp(term_a) - 1.0)
    beta = 1.0 / (math.exp(term_b) - 1.0)
    return round(alpha, 4), round(beta, 4)


FSO_RYTOV_VAR: dict[str, float] = {
    ten: round(tinh_rytov_variance(FSO_WAVELENGTH_M, FSO_DISTANCE_M, cn2), 4)
    for ten, cn2 in FSO_CN2.items()
}
MUC: dict[str, tuple[float, float]] = {
    ten: tinh_alpha_beta_fso(FSO_WAVELENGTH_M, FSO_DISTANCE_M, cn2)
    for ten, cn2 in FSO_CN2.items()
}

# Mô hình vật lý DV-QKD/FSO (BB84) ánh xạ cường độ quang chuẩn hóa I -> QBER (%):
#   QBER(I) = 100 * (e0 + e_det * SNR0 * I) / (1 + SNR0 * I)
QKD_E0: float = 0.50            # Xác suất lỗi bit của nhiễu nền / dark count (50%)
QKD_E_DET: float = 0.01         # Lỗi quang học nội tại của hệ thu phát (1.0%)
QKD_SNR0_DEFAULT: float = 20.0  # Tỷ số tín hiệu/nhiễu nền danh định (I=1 -> QBER=3.33%)
QKD_SNR0_BY_LEVEL: dict[str, float] = {
    "yếu": 30.0,   # Kênh tốt hơn (I=1 -> QBER=2.58%, dao động chủ yếu MODE_0..MODE_1)
    "vừa": 20.0,   # Kênh trung bình (I=1 -> QBER=3.33%, phủ đều MODE_0..MODE_4)
    "mạnh": 14.0,  # Kênh khắc nghiệt (I=1 -> QBER=4.27%, thường xuyên fade vượt 11%)
}

# Tham số mô phỏng chuỗi thời gian
SEED: int = 2026
N: int = 1000                   # Số mẫu chuẩn mỗi kịch bản (theo Tuần 5 Mục 4.2: 1.000 mẫu)
RHO: float = 0.9                # Hệ số tương quan thời gian AR(1)

# =====================================================================
# 2. ĐẶC TẢ 5 TRẠNG THÁI MOORE FSM & LƯỢNG TỬ HÓA 8-BIT QBER (TUẦN 5)
# =====================================================================
QBER_MIN_PCT: float = 0.0
QBER_MAX_PCT: float = 15.0      # Bao trọn ngưỡng bảo mật Shor-Preskill (11%) + dự phòng
SHOR_PRESKILL_QBER_PCT: float = 11.0
NBIN: int = 256                 # Lượng tử hóa 8-bit uint8_t (0..255), delta_q = 0.0588%
QBER_STEP_PCT: float = QBER_MAX_PCT / (NBIN - 1)

NMODES: int = 5
MODE_0: int = 0   # High Speed  (10.0 Mbps, LDPC 4/5)
MODE_1: int = 1   # Standard    ( 5.0 Mbps, LDPC 2/3)
MODE_2: int = 2   # Robust      ( 2.0 Mbps, LDPC 1/2)
MODE_3: int = 3   # Critical    ( 0.5 Mbps, LDPC 1/3)
MODE_4: int = 4   # Alarm/Abort ( 0.0 Mbps, STOP)

INIT_STATE: int = MODE_4        # Khởi tạo Fail-Safe tại MODE_4 khi cấp nguồn / Reset

# Cờ cảnh báo an toàn (Alarm Flag) theo từng chế độ
ALARM_NORMAL: int = 0x00
ALARM_WARNING: int = 0x01
ALARM_CRITICAL_ABORT: int = 0x02

# Quy tắc chuyển trạng thái đã chốt (Phương án A)
TRANSITION_POLICY_ASYMMETRIC: str = "asymmetric_step"  # Xấu đi nhảy đa bậc, hồi phục từng bậc 1
TRANSITION_POLICY_MULTI_STEP: str = "multi_step"       # Nhảy đa bậc 2 chiều (image8)
TRANSITION_POLICY_SINGLE_STEP: str = "single_step"     # Từng bậc 1 + ngắt khẩn cấp MODE_4
TRANSITION_POLICY_DEFAULT: str = TRANSITION_POLICY_ASYMMETRIC


@dataclass(frozen=True)
class ModeSpec:
    mode_id: int
    name: str
    short_name: str
    key_rate_mbps: float
    ldpc_rate: str
    alarm_flag: int
    led_desc: str


MODE_SPECS: tuple[ModeSpec, ...] = (
    ModeSpec(MODE_0, "MODE_0 (High Speed)", "MODE_0", 10.0, "4/5", ALARM_NORMAL, "Xanh liên tục"),
    ModeSpec(MODE_1, "MODE_1 (Standard)", "MODE_1", 5.0, "2/3", ALARM_NORMAL, "Xanh nháy chậm"),
    ModeSpec(MODE_2, "MODE_2 (Robust)", "MODE_2", 2.0, "1/2", ALARM_NORMAL, "Xanh nháy nhanh"),
    ModeSpec(MODE_3, "MODE_3 (Critical)", "MODE_3", 0.5, "1/3", ALARM_WARNING, "Vàng liên tục"),
    ModeSpec(MODE_4, "MODE_4 (Alarm/Abort)", "MODE_4", 0.0, "STOP", ALARM_CRITICAL_ABORT, "Đỏ liên tục"),
)

MODE_ALARM_FLAGS: tuple[int, ...] = tuple(m.alarm_flag for m in MODE_SPECS)
MODE_KEY_RATES_MBPS: tuple[float, ...] = tuple(m.key_rate_mbps for m in MODE_SPECS)

# 4 mốc ngưỡng danh định (dùng cho Ngưỡng đơn 5 chế độ & ngưỡng trên T_up của Hysteresis)
# QBER (%): 2.0%, 5.0%, 8.0%, 11.0%  ->  q_idx: 34, 85, 136, 187
QBER_UP_THRESHOLDS_PCT: tuple[float, ...] = (2.0, 5.0, 8.0, 11.0)

# 4 ngưỡng dưới T_down để hồi phục (nâng tốc độ) -> tạo vùng trễ bất đối xứng W = 0.5%..1.0%
# QBER (%): 1.5%, 4.4%, 7.2%, 10.0%  ->  q_idx: 26, 75, 122, 170
QBER_DOWN_THRESHOLDS_PCT: tuple[float, ...] = (1.5, 4.4, 7.2, 10.0)


def quantize_qber_scalar(qber_pct: float) -> int:
    """Công thức lượng tử hóa 8-bit chuẩn Tuần 5: q_idx = clamp(floor(QBER / 15.0 * 255 + 0.5), 0, 255)."""
    idx = int(math.floor((float(qber_pct) / QBER_MAX_PCT) * (NBIN - 1) + 0.5))
    return max(0, min(NBIN - 1, idx))


Q_IDX_UP_THRESHOLDS: tuple[int, ...] = tuple(quantize_qber_scalar(v) for v in QBER_UP_THRESHOLDS_PCT)
Q_IDX_DOWN_THRESHOLDS: tuple[int, ...] = tuple(quantize_qber_scalar(v) for v in QBER_DOWN_THRESHOLDS_PCT)

# Tham số đánh giá thước đo
CUA_SO_LY_TUONG: int = 25
BIEN: int = CUA_SO_LY_TUONG // 2
UNNECESSARY_WINDOW_SAMPLES: int = 5   # Cửa sổ phát hiện dao động ping-pong (chu kỳ)

# =====================================================================
# 3. CHỈ TIÊU PHI CHỨC NĂNG ĐỀ TÀI QKD-3 & THAM SỐ MCU STM32F411CEU6
# =====================================================================
TC_MIN_MS: int = 10            # Chu kỳ điều khiển tối thiểu (ms)
TC_MAX_MS: int = 100           # Chu kỳ điều khiển tối đa (ms)
TC_DEFAULT_MS: int = 50        # Chu kỳ điều khiển mặc định (ms) (khớp Tuần 5 Mục 4.2)
DECISION_TIME_LIMIT_US: float = 5000.0   # Thời gian tính quyết định <= 5 ms
FLASH_LUT_LIMIT_BYTES: int = 32 * 1024   # LUT <= 32 KB Flash
RAM_LIMIT_BYTES: int = 8 * 1024          # RAM chạy <= 8 KB
SWITCH_REDUCTION_TARGET_PCT: float = 50.0  # Giảm >= 50% số chuyển chế độ không cần thiết
MCU_NAME: str = "STM32F411CEU6"
MCU_CLOCK_HZ: int = 100_000_000          # STM32F411CEU6 100 MHz
LUT_HEADER_FILENAME: str = "lut.h"       # Tên file header C đã chốt

# =====================================================================
# 4. THAM SỐ GIAO THỨC UART NHỊ PHÂN (CHỐT KHUNG SOF 0xA5 + CRC8)
# Khung: SOF(0xA5) | TYPE(1B) | SEQ(2B LE) | LEN(1B) | PAYLOAD(LEN B) | CRC8(1B)
# =====================================================================
UART_SOF: int = 0xA5
CRC8_POLY: int = 0x07
UART_BAUDRATE_DEFAULT: int = 115200
FIFO_CREDIT_D: int = 8         # Số mẫu nạp trước vào FIFO của MCU

# Mã loại bản tin (TYPE)
MSG_CMD_CONFIG: int = 0x01     # PC -> MCU: cấu hình thuật toán (SINGLE/HYSTERESIS), chu kỳ Tc
MSG_CMD_RESET: int = 0x02      # PC -> MCU: reset trạng thái FSM về MODE_4 (Fail-Safe)
MSG_SAMPLE: int = 0x03         # PC -> MCU: gửi mẫu q_idx (uint16 để phát hiện OUT_OF_RANGE > 255)
MSG_ACK: int = 0x10            # MCU -> PC: xác nhận lệnh cấu hình/reset
MSG_LOG: int = 0x11            # MCU -> PC: bản ghi log quyết định mỗi chu kỳ
MSG_ERR: int = 0x1F            # MCU -> PC: báo lỗi khung (CRC/SEQ/RANGE)

# Chế độ điều khiển cấu hình trên MCU
CTRL_MODE_SINGLE: int = 0      # Ngưỡng đơn 5 chế độ (baseline)
CTRL_MODE_HYSTERESIS: int = 1  # Hysteresis bất đối xứng 5 chế độ (Hysteresis_LUT[5][256])

# Mã lỗi khung UART
ERR_CRC: int = 1
ERR_SEQ: int = 2
ERR_RANGE: int = 3
ERR_UNKNOWN_TYPE: int = 4


@dataclass(frozen=True)
class SystemSpecs:
    """Bản ghi chỉ tiêu hệ thống QKD-3 dùng để kiểm chứng tự động."""

    tc_min_ms: int = TC_MIN_MS
    tc_max_ms: int = TC_MAX_MS
    decision_limit_us: float = DECISION_TIME_LIMIT_US
    flash_lut_limit_bytes: int = FLASH_LUT_LIMIT_BYTES
    ram_limit_bytes: int = RAM_LIMIT_BYTES
    switch_reduction_target_pct: float = SWITCH_REDUCTION_TARGET_PCT


def validate_config() -> None:
    """Kiểm tra tính nhất quán vật lý và kỹ thuật của toàn bộ tham số trong config.py."""
    assert NBIN == 256, "NBIN phải bằng 256 (lượng tử hóa 8-bit uint8_t)"
    assert NMODES == 5 and len(MODE_SPECS) == 5, "Hệ thống phải có đúng 5 chế độ MODE_0..MODE_4"
    assert INIT_STATE == MODE_4, "Trạng thái khởi tạo bắt buộc là MODE_4 (Fail-Safe)"
    assert QBER_MAX_PCT == 15.0, "Miền QBER phải là [0%, 15%]"
    assert TC_MIN_MS == 10 and TC_MAX_MS == 100, "Chu kỳ điều khiển phải nằm trong 10..100 ms"
    assert TC_MIN_MS <= TC_DEFAULT_MS <= TC_MAX_MS, "TC_DEFAULT_MS ngoài khoảng hợp lệ"

    # Kiểm chứng 3 chế độ nhiễu loạn vật lý theo phương sai Rytov chuẩn Andrews-Phillips
    assert FSO_RYTOV_VAR["yếu"] < 0.3, "Mức 'yếu' phải có sigma_R^2 < 0.3"
    assert 0.3 <= FSO_RYTOV_VAR["vừa"] < 5.0, "Mức 'vừa' phải có 0.3 <= sigma_R^2 < 5.0"
    assert FSO_RYTOV_VAR["mạnh"] >= 5.0, "Mức 'mạnh' phải có sigma_R^2 >= 5.0"

    # Kiểm chứng bộ ngưỡng bất đối xứng Tuần 5: T_down < T_up và tăng dần đơn điệu
    assert len(QBER_UP_THRESHOLDS_PCT) == NMODES - 1
    assert len(QBER_DOWN_THRESHOLDS_PCT) == NMODES - 1
    assert Q_IDX_UP_THRESHOLDS == (34, 85, 136, 187), f"Sai mốc q_idx lên: {Q_IDX_UP_THRESHOLDS}"
    assert Q_IDX_DOWN_THRESHOLDS == (26, 75, 122, 170), f"Sai mốc q_idx xuống: {Q_IDX_DOWN_THRESHOLDS}"
    for k in range(NMODES - 1):
        assert QBER_DOWN_THRESHOLDS_PCT[k] < QBER_UP_THRESHOLDS_PCT[k]
        assert Q_IDX_DOWN_THRESHOLDS[k] < Q_IDX_UP_THRESHOLDS[k]
        if k > 0:
            assert Q_IDX_UP_THRESHOLDS[k - 1] < Q_IDX_DOWN_THRESHOLDS[k], "Các vùng deadband bị chồng lấn"

    lut_bytes = NMODES * NBIN
    assert lut_bytes == 1280 and lut_bytes <= FLASH_LUT_LIMIT_BYTES
    assert FIFO_CREDIT_D >= 1
