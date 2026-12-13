# Firmware QKD-3 (3 chế độ · `LUT[3][256]`)

Thư mục này chứa toàn bộ mã nguồn firmware viết bằng **C (C99)** và **Arduino/STM32duino** cho bộ điều khiển QKD-3 (3 chế độ: Xanh / Vàng / Đỏ) cùng bộ kiểm thử chạy trực tiếp trên PC trước khi nạp xuống kit STM32.

## 1. Cấu trúc thư mục

```text
firmware/
├── core/                  # Lõi C độc lập phần cứng (dùng chung cho PC, Arduino và STM32CubeIDE)
│   ├── lut3.h             # Bảng tra Hysteresis_LUT[3][256], Single_LUT[256], T_UP, T_DN, K_WORSE, K_BETTER
│   ├── qkd_core.h/.c      # Lượng tử hóa QBER -> q_idx (0..255), tra LUT, bộ đếm xác nhận 2 chiều, timeout fail-safe
│   ├── qkd_proto.h/.c     # Đóng gói & tách khung UART nhị phân (SOF 0xA5 + CRC8 0x07)
│   └── qkd_app.h/.c       # Máy trạng thái ứng dụng: FIFO 16 mẫu, xử lý lệnh CONFIG/RESET/STOP/STATS, xuất khung LOG
├── qkd3_arduino/          # Firmware STM32duino cho NUCLEO-F411RE (chạy độc lập bằng nút B1 + OLED + chế độ PC)
│   ├── qkd3_arduino.ino   # Chương trình chính Arduino IDE / arduino-cli
│   ├── kich_ban_data.h    # Dữ liệu 7 kịch bản (q_idx + số lần chuyển golden) nhúng trong Flash
│   ├── build_opt.h        # Mở rộng bộ đệm UART RX=256B, TX=1024B cho STM32duino
│   └── lut3.h, qkd_*.c/.h # Bản sao lõi C để Arduino IDE tự biên dịch cùng sketch
├── stm32/                 # Lớp phần cứng HAL cho STM32CubeIDE (NUCLEO-F411RE / Black Pill STM32F411CEU6)
│   ├── board.h            # Khai báo UART, TIM2, 3 chân LED và chân đo xung (TP_PIN)
│   ├── app_stm32.c        # Kiến trúc Foreground/Background (DMA UART RX/TX, TIM2 tick, DWT->CYCCNT, IWDG)
│   └── HUONG_DAN_CUBEIDE.md  # Hướng dẫn tạo project và cấu hình .ioc trong STM32CubeIDE
└── pc_test/               # Kiểm thử firmware trên PC (không cần kit)
    ├── test_core.c        # Bộ kiểm thử đơn vị C (đối chiếu Golden 7 kịch bản, tính chất LUT, lỗi UART & fail-safe)
    └── virtual_mcu.c      # Trình giả lập MCU ảo chạy đúng mã nguồn core/, giao tiếp với ../python/host.py
```

## 2. Sơ đồ chân phần cứng (NUCLEO-F411RE)

| Thiết bị | Chân trên NUCLEO-F411RE | Ý nghĩa |
| :--- | :--- | :--- |
| LED Xanh (`MODE_0`, QBER `< 5 %`) | `A1` (`PA1`) | Kênh tốt, tốc độ cao |
| LED Vàng (`MODE_1`, QBER `5–11 %`) | `A2` (`PA4`) | Kênh trung bình, chế độ bền vững |
| LED Đỏ (`MODE_2`, QBER `>= 11 %`) | `A3` (`PB0`) | Ngắt kênh an toàn (**Fail-Safe** khi khởi động / mất mẫu `>= 100 ms`) |
| LED trạng thái thuật toán (`LD2`) | `PA5` (`D13` / `LED_BUILTIN`) | Arduino: TẮT = Ngưỡng đơn, SÁNG = Hysteresis · CubeIDE: chân đo xung thời gian quyết định |
| Nút nhấn người dùng (`B1`) | `USER_BTN` (nút xanh trên kit) | Nhấn ngắn: chạy kịch bản tiếp (`S1 → S7`) · Giữ `> 1 s`: đổi tốc độ `10 ms/mẫu` ↔ `100 ms/mẫu` |
| Màn hình OLED SSD1306 I2C (tùy chọn) | `SDA = D14 (PB9)`, `SCL = D15 (PB8)`, `3V3`, `GND` | Mặc định `CO_OLED = 0`; bật bằng cờ `-Oled` trong `nap_va_chay.ps1` |
| UART giao tiếp PC | `USART2` (`PA2`/`PA3` qua ST-LINK VCP) | `115200 bps`, `8N1` |

## 3. Kiểm thử Firmware trên PC (GCC)

Yêu cầu: `gcc` (Linux/macOS có sẵn; Windows dùng MinGW-w64 / MSYS2) và đã sinh các file `*_golden.csv` trong `../ket_qua/kich_ban/` (bằng lệnh `python qkd3_sim.py --nhanh` trong thư mục `../python`).

### 3.1. Chạy bộ kiểm thử đơn vị `test_core`
Kiểm tra: (1) khớp từng mẫu với Python golden trên cả 7 kịch bản × 2 bộ điều khiển, (2) toàn bộ quy tắc bảng `Hysteresis_LUT[3][256]` và lượng tử hóa, (3) chịu lỗi UART (sai CRC, nhảy SEQ, nhiễu rác chứa `0xA5`, mất mẫu 90 ms giữ nguyên / 100 ms vào `MODE_2` fail-safe, tràn FIFO, từ chối `CONFIG` sai).

**Linux / macOS:**
```bash
cd firmware/pc_test
gcc -O2 -std=c99 -Wall -Wextra -I../core test_core.c ../core/qkd_app.c ../core/qkd_core.c ../core/qkd_proto.c -o test_core
./test_core ../../ket_qua/kich_ban
```

**Windows (PowerShell / CMD):**
```powershell
cd firmware\pc_test
gcc -O2 -std=c99 -Wall -Wextra -I../core test_core.c ../core/qkd_app.c ../core/qkd_core.c ../core/qkd_proto.c -o test_core.exe
.\test_core.exe ..\..\ket_qua\kich_ban
```

**Kết quả kỳ vọng:**
- Không có lỗi biên dịch.
- Tất cả 7 kịch bản (`S1_on_dinh` .. `S7_mat_tin_hieu`) báo `sai q_idx 0 | sai che do: nguong don 0, hysteresis 0`.
- Dòng tổng kết: **`KET QUA: 45 dat, 0 truot`**.

### 3.2. Biên dịch MCU ảo `virtual_mcu` để kiểm thử cùng `python/host.py`

**Linux / macOS:**
```bash
cd firmware/pc_test
gcc -O2 -std=c99 -Wall -Wextra -I../core virtual_mcu.c ../core/qkd_app.c ../core/qkd_core.c ../core/qkd_proto.c -o virtual_mcu
```

**Windows:**
```powershell
cd firmware\pc_test
gcc -O2 -std=c99 -Wall -Wextra -I../core virtual_mcu.c ../core/qkd_app.c ../core/qkd_core.c ../core/qkd_proto.c -o virtual_mcu.exe
```

Sau khi biên dịch, chạy kiểm thử giao thức và toàn bộ 7 kịch bản từ thư mục `python/` (xem chi tiết tại [../python/README.md](../python/README.md)):
```bash
cd ../../python
python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca
```

## 4. Biên dịch và nạp lên kit STM32

### Cách 1: Dùng Arduino IDE / `nap_va_chay.ps1` (khuyên dùng cho NUCLEO-F411RE)

**Yêu cầu trên Windows:**
- Arduino IDE 2.x (có sẵn `arduino-cli`) đã cài core **STM32 MCU based boards** (`STMicroelectronics:stm32`).
- STM32CubeProgrammer (`STM32_Programmer_CLI`).
- Nếu dùng màn hình OLED: thư viện `U8g2` (script tự cài khi truyền `-Oled`).

**Nạp nhanh bằng PowerShell (chạy từ thư mục gốc repo):**
```powershell
# Nạp firmware, chạy độc lập bằng nút B1 trên kit
.\nap_va_chay.ps1

# Nạp kèm bật màn hình OLED SSD1306
.\nap_va_chay.ps1 -Oled

# Nạp rồi chạy demo từ PC (100 ms/mẫu, vẽ đồ thị trực tiếp)
.\nap_va_chay.ps1 -Chay demo -Cong COM7

# Nạp rồi chạy đủ 7 kịch bản (10 ms/mẫu) để lấy số liệu
.\nap_va_chay.ps1 -Chay day-du -Cong COM7

# Chỉ chạy lại từ PC mà không nạp lại firmware
.\nap_va_chay.ps1 -KhongNap -Chay demo -Cong COM7
```

**Hoặc mở thủ công trong Arduino IDE:**
1. Mở file `firmware/qkd3_arduino/qkd3_arduino.ino`.
2. Chọn Board: **Nucleo-64**, Board part number: **Nucleo F411RE**, Upload method: **STM32CubeProgrammer (SWD)**.
3. Nhấn **Upload**. Sau khi nạp xong, chỉ đèn **Đỏ (`MODE_2`)** sáng (trạng thái Fail-Safe chờ lệnh).
4. Mở **Serial Monitor (`115200`)** và nhấn nút xanh **B1** để xem kết quả chạy độc lập từng kịch bản (`S1 → S7`), hoặc đóng Serial Monitor rồi chạy `python/host.py --cong COMx ...`.

### Cách 2: Dùng STM32CubeIDE (HAL thuần)

Xem hướng dẫn cấu hình `.ioc` và `main.c` tại [stm32/HUONG_DAN_CUBEIDE.md](stm32/HUONG_DAN_CUBEIDE.md). Lưu ý khi chép file vào project CubeIDE cho bản 3 chế độ hiện tại:
- Chép vào `Core/Src`: `core/qkd_core.c`, `core/qkd_proto.c`, `core/qkd_app.c`, `stm32/app_stm32.c`.
- Chép vào `Core/Inc`: `core/qkd_core.h`, `core/qkd_proto.h`, `core/qkd_app.h`, `core/lut3.h`, `stm32/board.h`.
- Khi chạy kiểm thử rút cáp bằng `host.py`, dùng kịch bản `../ket_qua/kich_ban/S5_dot_bien.bin` (hoặc `--tat-ca`).

## 5. Lưu ý quan trọng

- **Không sửa tay `lut3.h` hay `kich_ban_data.h`:** các file này được sinh tự động bởi `python/qkd3_sim.py` và `python/tao_kich_ban_h.py`.
- Nếu chạy lại `python/qkd3_sim.py` để đổi ngưỡng hoặc `K_XAU`/`K_TOT`, hãy nhớ chép `firmware/core/lut3.h` mới vào `firmware/qkd3_arduino/lut3.h` và chạy lại `python/tao_kich_ban_h.py` để đồng bộ bản Arduino.
