# Dựng firmware trên STM32CubeIDE (NUCLEO-F411RE)

## 1. Tạo project
File > New > STM32 Project > Board Selector: **NUCLEO-F411RE** > Initialize all peripherals with default mode: **Yes**.

## 2. Cấu hình trong file .ioc
| Mục | Cài đặt |
|---|---|
| Clock Configuration | HCLK = **100 MHz** (APB1 = 50 MHz, nên clock của TIM2 = 100 MHz) |
| TIM2 | Clock Source: Internal Clock · Prescaler **9999** · Counter Period **99** · NVIC: **TIM2 global interrupt** ✔ |
| USART2 | Asynchronous · **115200** 8N1 · DMA Settings: **USART2_RX** Mode **Circular**, **USART2_TX** Mode Normal · NVIC: **USART2 global interrupt** ✔ |
| GPIO Output | PA1 (xanh), PA4 (vàng), PB0 (đỏ) — module đèn giao thông · PA5 (LD2, chân đo thời gian) |
| IWDG (nên bật) | Prescaler 32 · Reload 1000 (khoảng 1 s) |

Black Pill: chọn chip STM32F411CEUx, HSE 25 MHz → 100 MHz, dùng **USART1** (PA9/PA10) thay USART2, LED PB12 (xanh), PB13 (vàng), PB14 (đỏ), chân đo PB10, và thêm `BOARD_BLACKPILL` vào Preprocessor.

## 3. Thêm mã nguồn
Chép vào `Core/Src`: `qkd_core.c`, `qkd_proto.c`, `qkd_app.c`, `app_stm32.c`
Chép vào `Core/Inc`: `qkd_core.h`, `qkd_proto.h`, `qkd_app.h`, `lut5.h`, `board.h`

Sửa `main.c` (chỉ sửa trong các khối USER CODE):
```c
/* USER CODE BEGIN PFP */
void app_stm32_init(void);
void app_stm32_loop(void);
/* USER CODE END PFP */

/* USER CODE BEGIN 2 */
app_stm32_init();
/* USER CODE END 2 */

/* USER CODE BEGIN WHILE */
while (1)
{
  app_stm32_loop();
/* USER CODE END WHILE */
```

## 4. Build, nạp, kiểm tra
1. Build (Ctrl+B). Ghi lại dòng `text data bss` trong cửa sổ Console. Flash = text + data, RAM = data + bss.
2. Run (F11) để nạp qua ST-LINK. LED MODE_4 sáng (chế độ an toàn, chờ lệnh RESET).
3. Mở Device Manager, tìm `STMicroelectronics STLink Virtual COM Port (COMx)`.
4. Trên PC:
```
pip install pyserial numpy
python host.py --cong COMx --kich-ban ../ket_qua/kich_ban/S1_on_dinh.bin
python host.py --cong COMx --tat-ca
python host.py --cong COMx --tat-ca --loi crc=0.01,mat=0.01,rac=0.005
python host.py --cong COMx --kich-ban ../ket_qua/kich_ban/S7_dot_bien.bin --loi dut=1500:40
```
5. Cột `sai_golden` phải bằng **0**: kit cho kết quả giống hệt mô phỏng Python.
6. Thời gian quyết định nằm ở cột `cycles` trong log. Số µs = cycles / 100. Nếu có máy hiện sóng, đo thêm độ rộng xung trên PA5 (gồm cả phần đóng gói log).
