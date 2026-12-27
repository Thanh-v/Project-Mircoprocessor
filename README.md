# QKD-3 · Bộ điều khiển thích nghi 3 chế độ (`LUT[3][256]`) với Hysteresis bất đối xứng

Dự án **QKD-3** hiện thực bộ điều khiển chuyển chế độ theo **QBER (0–15%)** dùng bảng tra `Hysteresis_LUT[3][256]` kết hợp bộ đếm xác nhận bất đối xứng (`K_XAU = 2`, `K_TOT = 5`) cho vi điều khiển **STM32F411 (NUCLEO-F411RE / Black Pill)**.

## 1. Kiến trúc 3 chế độ hoạt động

| Chế độ | Đèn báo | Ngưỡng xấu đi (`T_up`) | Ngưỡng hồi phục (`T_dn`) | Ghi chú |
| :--- | :--- | :--- | :--- | :--- |
| `MODE_0` | **Xanh** | QBER `< 5.00 %` (`q_idx < 85`) | Hồi phục khi `q_idx <= 68` (`4.00 %`) | Tốc độ cao |
| `MODE_1` | **Vàng** | `5.00 % – 11.00 %` (`85 <= q_idx < 187`) | Hồi phục khi `q_idx <= 167` (`9.82 %`) | Chế độ bền vững |
| `MODE_2` | **Đỏ** | QBER `>= 11.00 %` (`q_idx >= 187`) | Ngắt kênh khẩn cấp (**Fail-Safe**) | Vào ngay lập tức (không chờ `K_XAU`), khởi động mặc định ở `MODE_2` |

- **Lớp 1 (Trễ biên độ):** `Hysteresis_LUT[3][256]` (768 byte Flash) và `Single_LUT[256]` (256 byte Flash để so sánh).
- **Lớp 2 (Trễ thời gian bất đối xứng):**
  - Xấu đi (`MODE_0 → MODE_1`): cần `K_XAU = 2` chu kỳ liên tiếp (`20 ms` với `Tc = 10 ms`).
  - Vào `MODE_2` (`QBER >= 11 %`): chuyển **ngay lập tức** trong chu kỳ hiện tại.
  - Hồi phục (`MODE_2 → MODE_1 → MODE_0`): nâng từng bậc một, mỗi bậc cần `K_TOT = 5` chu kỳ liên tiếp (`50 ms`).
- **An toàn mất dữ liệu (Fail-Safe):** mất mẫu liên tiếp `>= 100 ms` tự động chuyển về `MODE_2` (Đỏ).
- **Giao thức UART nhị phân (`115200 8N1`):** `SOF(0xA5) | TYPE(1B) | SEQ(2B LE) | PAYLOAD | CRC8(poly 0x07)`.

## 2. Cấu trúc thư mục

Dự án được tách rõ thành 2 phần mã nguồn độc lập ở thư mục gốc (`firmware/` và `python/`) cùng thư mục dữ liệu chung `ket_qua/`:

```text
.
├── firmware/           # Toàn bộ mã nguồn C/Arduino/STM32 và bộ kiểm thử trên PC
│   ├── README.md       # Hướng dẫn biên dịch, nạp kit và kiểm thử firmware
│   ├── core/           # Lõi C dùng chung (lut3.h, qkd_core, qkd_proto, qkd_app)
│   ├── qkd3_arduino/   # Sketch STM32duino cho NUCLEO-F411RE (nút B1, LED, UART PC)
│   ├── stm32/          # Lớp HAL cho STM32CubeIDE + sơ đồ chân (board.h)
│   └── pc_test/        # Kiểm thử trên PC: test_core.c và virtual_mcu.c
├── python/             # Toàn bộ mã nguồn Python (mô phỏng kênh, sinh LUT, host PC)
│   ├── README.md       # Hướng dẫn cài đặt, chạy mô phỏng và kiểm thử với MCU ảo/thật
│   ├── qkd3_sim.py     # Mô phỏng kênh Gamma-Gamma -> QBER, chọn K, sinh lut3.h & 7 kịch bản
│   ├── host.py         # Chương trình PC gửi kịch bản qua UART / virtual_mcu, vẽ đồ thị, thu log
│   └── tao_kich_ban_h.py  # Đóng gói 7 kịch bản vào kich_ban_data.h cho chế độ chạy độc lập
├── ket_qua/            # Dữ liệu kịch bản (.bin, kich_ban.json), lut3.h, nguong_chot.json, log đầu ra
└── nap_va_chay.ps1     # Script PowerShell biên dịch, nạp nhanh firmware Arduino lên NUCLEO-F411RE
```

## 3. Tài liệu chi tiết cho từng phần

- **Phần Firmware (C / STM32 / Arduino / PC Test):** xem [firmware/README.md](firmware/README.md)
- **Phần Code Python (Mô phỏng / Host PC / Kiểm thử toàn tuyến):** xem [python/README.md](python/README.md)

## 4. Chạy nhanh & kiểm thử toàn tuyến trên PC (không cần kit)

```bash
# 1. Cài đặt thư viện Python
pip install numpy scipy matplotlib pyserial

# 2. Chạy mô phỏng Python (sinh lut3.h, 7 kịch bản .bin và các file *_golden.csv)
cd python
python qkd3_sim.py --nhanh

# 3. Biên dịch & chạy bộ kiểm thử đơn vị C (kỳ vọng: 45 dat, 0 truot)
cd ../firmware/pc_test
gcc -O2 -std=c99 -I../core test_core.c ../core/qkd_app.c ../core/qkd_core.c ../core/qkd_proto.c -o test_core
./test_core ../../ket_qua/kich_ban

# 4. Biên dịch MCU ảo (chạy đúng lõi C firmware) và kiểm thử toàn tuyến với host.py
gcc -O2 -std=c99 -I../core virtual_mcu.c ../core/qkd_app.c ../core/qkd_core.c ../core/qkd_proto.c -o virtual_mcu
cd ../../python
python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca
```

Kết quả đạt chuẩn: `test_core` báo **`45 dat, 0 truot`** và `host.py` cho cột **`sai_golden = 0`** ở cả 7 kịch bản (`S1`–`S7`).

## 5. Nạp nhanh lên kit NUCLEO-F411RE (Windows PowerShell)

```powershell
# Biên dịch, nạp firmware và chạy độc lập bằng nút xanh B1 trên kit
.\nap_va_chay.ps1

# Nạp firmware rồi chạy demo từ PC (vẽ đồ thị trực tiếp, 100 ms/mẫu)
.\nap_va_chay.ps1 -Chay demo -Cong COM7

# Nạp firmware rồi chạy đủ 7 kịch bản lấy số liệu
.\nap_va_chay.ps1 -Chay day-du -Cong COM7
```

## 6. Kết quả đo trên kit (27/12/2026)

Mỗi kịch bản gồm 3000 mẫu, 10 ms/mẫu, chạy ngưỡng đơn rồi hysteresis trên cùng dữ liệu, bỏ 1 s khởi động. Cả 42 000 mẫu đều trùng với Python, không có lỗi truyền.

| Kịch bản | Số lần chuyển (ngưỡng đơn → hysteresis) | Giảm | Chuyển không cần thiết, lần/phút | Giảm |
| :--- | ---: | ---: | ---: | ---: |
| S1 Ổn định 1 % | 0 → 0 | – | 0 → 0 | – |
| S2 Quanh 5 % | 1359 → 2 | 99,9 % | 2795 → 2 | 99,9 % |
| S3 Quanh 11 % | 1338 → 8 | 99,4 % | 2757 → 8 | 99,7 % |
| S4 Xấu rồi hồi | 668 → 64 | 90,4 % | 1293 → 87 | 93,3 % |
| S5 Đột biến | 386 → 68 | 82,4 % | 666 → 91 | 86,3 % |
| S6 Nhiễu mạnh | 1102 → 175 | 84,1 % | 2067 → 134 | 93,5 % |
| S7 Mất tín hiệu | 108 → 3 | 97,2 % | 128 → 0 | 100 % |

*Chuyển không cần thiết: lần chuyển bị đảo về chế độ cũ trong vòng 10 chu kỳ (100 ms).*

| Yêu cầu của đề | Kết quả |
| :--- | :--- |
| Chu kỳ điều khiển 10–100 ms | 10 ms |
| Tính quyết định ≤ 5 ms/lần | Lớn nhất 5,61 µs (561 chu kỳ ở 100 MHz) |
| Bảng LUT ≤ 32 KB Flash | 1 024 byte (768 + 256) |
| RAM khi chạy ≤ 8 KB | 2 800 byte biến tĩnh; tối đa khoảng 3,94 KB khi cộng ngăn xếp xấu nhất (phân tích tĩnh) |
| Giảm ≥ 50 % số chuyển không cần thiết | Giảm 86,3–100 % |
| Thời gian đáp ứng | Kênh xấu đi: 10–20 ms. Kênh tốt lên: đỏ → vàng 40 ms, về xanh 140–220 ms |

- Toàn bộ firmware chiếm 43 088 byte Flash, trong đó 21 000 byte là 7 kịch bản chứa sẵn cho nút B1.
- Log quyết định từng chu kỳ (14 file): `ket_qua/log/`. Đồ thị 7 kịch bản: `ket_qua/do_thi_kit/`.
- Số liệu đo trên bản Arduino (`firmware/qkd3_arduino`, UART dùng ngắt). Bản CubeIDE (`firmware/stm32`, UART dùng DMA) biên dịch được nhưng chưa chạy trên kit.

![S3: QBER dao động quanh 11 %](ket_qua/do_thi_kit/S3_quanh_11.png)
