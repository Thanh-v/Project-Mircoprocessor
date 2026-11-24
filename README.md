# QKD-3 – Bộ điều khiển thích nghi theo bảng tra (LUT) với trễ bất đối xứng (5 Trạng thái QBER)

Mã nguồn Python cho dự án **QKD-3** (Nhóm 2 – Lớp 176032), thiết kế theo chuẩn **Tuần 5 (5 trạng thái Moore FSM theo QBER 0–15%)**, tách thành từng module độc lập kèm kiểm thử riêng cho từng file.

## 1. Các quyết định kiến trúc đã chốt

1. **5 chế độ hoạt động (`MODE_0..MODE_4`) theo QBER ∈ [0%, 15%]:**
   * `MODE_0` (High Speed, `10.0 Mbps`, LDPC `4/5`, `0x00`): `< 2.0%` (`q_idx < 34`)
   * `MODE_1` (Standard, `5.0 Mbps`, LDPC `2/3`, `0x00`): `2.0%–5.0%`, hồi phục `≤ 1.5%` (`26`)
   * `MODE_2` (Robust, `2.0 Mbps`, LDPC `1/2`, `0x00`): `5.0%–8.0%`, hồi phục `≤ 4.4%` (`75`)
   * `MODE_3` (Critical, `0.5 Mbps`, LDPC `1/3`, `0x01`): `8.0%–11.0%`, hồi phục `≤ 7.2%` (`122`)
   * `MODE_4` (Alarm/Abort, `0.0 Mbps`, STOP, `0x02`, **Fail-Safe Init**): `≥ 11.0%` (`187`), hồi phục `≤ 10.0%` (`170`)
2. **Quy tắc chuyển trạng thái – Phương án A (Bất đối xứng cả bước nhảy):**
   * Kênh xấu đi (QBER tăng): **nhảy đa bậc tức thời** sang chế độ an toàn hơn (bảo vệ khóa lượng tử ngay lập tức, 0% vi phạm mốc Shor-Preskill `11%`).
   * Kênh hồi phục (QBER giảm): **nâng từng bậc 1** (`MODE_4 → MODE_3 → MODE_2 → MODE_1 → MODE_0`).
3. **File header C & Phần cứng mục tiêu:** Xuất **`lut.h`** (`Hysteresis_LUT[5][256] = 1280 B` Flash ≤ 32 KB) cho **STM32F411CEU6 (`100 MHz`)**.
4. **Giao thức UART:** Khung nhị phân `SOF(0xA5) | TYPE(1B) | SEQ(2B LE) | LEN(1B) | PAYLOAD | CRC8(0x07)` có FIFO tín dụng `D = 8`, hỗ trợ chuyển đổi `SINGLE`/`HYSTERESIS` và `Tc (10–100 ms)` trên cùng binary STM32.

## 2. Cấu trúc mã nguồn

| Mục | File mã nguồn | File kiểm thử | Nhiệm vụ chính |
| :---: | :--- | :--- | :--- |
| 1 | `qkd3/config.py` | `tests/test_01_config.py` | Tham số vật lý FSO Andrews–Phillips, đặc tả 5 chế độ QBER, ngưỡng Tuần 5, hằng số UART/MCU |
| 2 | `qkd3/channel_model.py` | `tests/test_02_channel_model.py` | Kênh Gamma-Gamma (độc lập & AR(1)) và ánh xạ vật lý BB84 `I(t) → QBER (%)` |
| 3 | `qkd3/controllers.py` | `tests/test_03_controllers.py` | Lượng tử hóa 8-bit, Ngưỡng đơn 5 chế độ, Moore FSM 5 trạng thái (Phương án A) |
| 4 | `qkd3/metrics.py` | `tests/test_04_metrics.py` | Thước đo QKD-3: lần/phút, ping-pong, % giảm, sai chế độ, vi phạm 11%, thông lượng Mbps, trễ ms |
| 5 | `qkd3/scenarios.py` | `tests/test_05_scenarios.py` | Sinh 11 kịch bản QBER chuẩn CSV (dao động quanh 4 mốc, quét chậm, sự cố 11%, Gamma-Gamma, lỗi UART) |
| 6 | `qkd3/optimizer.py` | `tests/test_06_optimizer.py` | So sánh Ngưỡng đơn vs Đối xứng vs Phương án A/B/C và quét đánh đổi bề rộng vùng trễ |
| 7 | `qkd3/lut_generator.py` | `tests/test_07_lut_generator.py` | Sinh `Hysteresis_LUT[5][256]` (1280 B), kiểm thử 7 case biên, xuất `lut.h` & biên dịch kiểm chứng `gcc` |
| 8 | `qkd3/uart_protocol.py` | `tests/test_08_uart_protocol.py` | Đóng gói/giải mã khung nhị phân `0xA5` + `CRC-8 (0x07)`, tự đồng bộ khi có nhiễu/cắt cụt |
| 9 | `qkd3/mcu_simulator.py` | `tests/test_09_mcu_simulator.py` | Mô phỏng SIL STM32F411CEU6 (Foreground/Background, `DWT->CYCCNT` delta, Blackbox MODE_4, RAM ≤ 8 KB) |
| 10 | `qkd3/uart_runner.py` | `tests/test_10_uart_runner.py` | Trình chạy PC ↔ STM32 (thật qua `pySerial` hoặc SIL), lưu 2 CSV: log quyết định & lịch sử chuyển |
| 11 | `qkd3/log_analyzer.py` | `tests/test_11_log_analyzer.py` | Ghép log `SINGLE` vs `HYSTERESIS`, tổng hợp chỉ số QKD-3 & vẽ 4 biểu đồ PNG |
| 12 | `run_all.py` | `tests/test_12_run_all.py` | Điều phối toàn bộ pipeline và xuất báo cáo `outputs/summary_report.md` |

## 3. Cài đặt, Kiểm thử & Chạy thực nghiệm

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# Kiểm thử toàn bộ 12 bộ test
.venv/bin/pytest -v

# Chạy toàn tuyến (mô phỏng SIL STM32F411CEU6, 1000 mẫu, Tc = 50 ms)
.venv/bin/python run_all.py --stage all --tc 50 --n-samples 1000

# Chạy với kit STM32F411CEU6 thật qua USB-UART
.venv/bin/python run_all.py --stage uart --port /dev/ttyUSB0 --baud 115200 --tc 50
```
