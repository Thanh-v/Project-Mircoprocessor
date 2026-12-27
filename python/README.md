# Mã nguồn Python QKD-3 (3 chế độ · Mô phỏng & Host PC)

Thư mục này chứa toàn bộ mã nguồn Python cho dự án **QKD-3** (3 chế độ: `MODE_0` Xanh `< 5 %`, `MODE_1` Vàng `5–11 %`, `MODE_2` Đỏ `>= 11 %`), bao gồm mô phỏng kênh quang FSO/QKD, sinh bảng tra `lut3.h`, tạo dữ liệu kịch bản và giao tiếp kiểm thử với MCU (ảo hoặc kit STM32 thật).

## 1. Cấu trúc thư mục

```text
python/
├── qkd3_sim.py        # Mô phỏng kênh Gamma-Gamma -> QBER, quét chọn (K_XAU, K_TOT),
│                      # sinh lut3.h, xuất bảng CSV/biểu đồ và 7 kịch bản (.bin + *_golden.csv)
├── tao_kich_ban_h.py  # Đóng gói 7 kịch bản từ *_golden.csv sang firmware/qkd3_arduino/kich_ban_data.h
│                      # kèm số lần chuyển mong đợi (golden) để kit chạy độc lập bằng nút B1
└── host.py            # Chương trình PC gửi kịch bản xuống MCU (ảo --virtual hoặc thật --cong),
                       # tiêm lỗi UART, thu log CSV, vẽ đồ thị trực tiếp và đối chiếu sai_golden
```

Các file dữ liệu dùng chung được đọc/ghi tự động ở thư mục anh em `../ket_qua/`:
- `../ket_qua/lut3.h`, `../ket_qua/nguong_chot.json`: bảng tra và ngưỡng chốt (`T_up = [85, 187]`, `T_dn = [68, 167]`, `K_xau = 2`, `K_tot = 5`, `Tc = 10 ms`).
- `../ket_qua/kich_ban/S1_on_dinh.bin` .. `S7_mat_tin_hieu.bin` & `kich_ban.json`: 7 kịch bản chuẩn (3000 mẫu `uint16 LE` QBER×100 mỗi kịch bản).
- `../ket_qua/log/` và `../ket_qua/do_thi_kit/`: log từng lượt chạy; ảnh đồ thị tự lưu mỗi khi chạy với kit (`--cong`).

## 2. Cài đặt môi trường

Yêu cầu **Python 3.10+** (khuyến nghị Python 3.12).

```bash
# Tạo môi trường ảo (tùy chọn nhưng khuyên dùng)
python3 -m venv .venv
source .venv/bin/activate          # Linux / macOS
# .\.venv\Scripts\Activate.ps1     # Windows PowerShell

# Cài các thư viện cần thiết
pip install numpy scipy matplotlib pyserial
```

*(Nếu chỉ chạy `host.py --virtual` không cần vẽ đồ thị và không kết nối cổng COM, chỉ cần `numpy`.)*

## 3. Cách chạy từng chương trình

### 3.1. Mô phỏng kênh, sinh `lut3.h` và 7 kịch bản (`qkd3_sim.py`)

```bash
cd python

# Chạy đầy đủ (gồm quét chọn cặp K_XAU, K_TOT và đánh giá 20 seed Monte Carlo, ~1 phút)
python qkd3_sim.py

# Chạy nhanh (bỏ qua bước quét K, dùng ngay K_XAU = 2, K_TOT = 5 đã chốt)
python qkd3_sim.py --nhanh
```

Đầu ra tự động sinh ra:
- `../ket_qua/lut3.h` và `../firmware/core/lut3.h` (bảng tra `Hysteresis_LUT[3][256]` và `Single_LUT[256]`)
- `../ket_qua/nguong_chot.json`, `../ket_qua/lut3.csv`
- `../ket_qua/so_sanh_kich_ban.csv`, `../ket_qua/do_tre_buoc.csv`, `../ket_qua/so_sanh_tau_1ms.csv`, `../ket_qua/so_sanh_tau_10ms.csv`
- `../ket_qua/bieu_do_che_do.png`
- `../ket_qua/kich_ban/S1_on_dinh.bin` .. `S7_mat_tin_hieu.bin`, `*_golden.csv` và `kich_ban.json`

### 3.2. Đóng gói 7 kịch bản vào firmware Arduino (`tao_kich_ban_h.py`)

Chạy sau `qkd3_sim.py` (cần các file `../ket_qua/kich_ban/*_golden.csv`):

```bash
cd python
python tao_kich_ban_h.py
```

File đầu ra: `../firmware/qkd3_arduino/kich_ban_data.h` (in ra bảng số lần chuyển golden ở chế độ đầy đủ và chế độ chậm 1/10 mẫu).

### 3.3. Gửi kịch bản, kiểm thử MCU và thu log (`host.py`)

`host.py` chạy lần lượt cả 2 bộ điều khiển (**Ngưỡng đơn** và **Hysteresis**) trên cùng kịch bản và cùng chuỗi lỗi tiêm vào, sau đó tính tỷ lệ giảm chuyển chế độ và đối chiếu từng mẫu với Python golden.

#### A. Chạy với MCU ảo trên PC (`--virtual`, không cần phần cứng)

Trước tiên biên dịch `virtual_mcu` theo hướng dẫn tại [../firmware/README.md](../firmware/README.md), sau đó chạy:

```bash
cd python

# Chạy 1 kịch bản cụ thể
python host.py --virtual ../firmware/pc_test/virtual_mcu --kich-ban ../ket_qua/kich_ban/S2_quanh_5.bin

# Chạy toàn bộ 7 kịch bản (S1..S7)
python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca

# Chạy chế độ rút gọn (1/10 mẫu, 100 ms/mẫu, đối chiếu golden tính lại bằng Python)
python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca --buoc 10 --chu-ky 100
```

#### B. Chạy với kit STM32 thật qua cổng UART (`--cong`)

*(Thay `COM7` bằng cổng COM thực tế của ST-LINK Virtual COM Port trên Windows, hoặc `/dev/ttyACM0` trên Linux.)*

```bash
cd python

# Chạy demo quan sát đèn + đồ thị trực tiếp (100 ms/mẫu, 300 mẫu ~ 30 s/lượt)
python host.py --cong COM7 --tat-ca --demo

# Chạy chậm nhất để nhìn đèn đổi màu (250 ms/mẫu, 150 mẫu ~ 38 s/lượt)
python host.py --cong COM7 --tat-ca --cham

# Chạy đầy đủ 7 kịch bản ở tốc độ chuẩn 10 ms/mẫu để lấy số liệu
python host.py --cong COM7 --tat-ca

# Chạy 1 kịch bản có vẽ đồ thị trực tiếp
python host.py --cong COM7 --kich-ban ../ket_qua/kich_ban/S4_xau_roi_hoi.bin --do-thi
```

## 4. Các bài kiểm thử bắt buộc & tiêu chí đạt

### 4.1. Kiểm thử toàn tuyến sạch (không lỗi đường truyền)
```bash
cd python
python qkd3_sim.py --nhanh
python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca
```
**Tiêu chí đạt:**
- Cột `sai_golden` bằng **`0`** ở cả 7 kịch bản (`S1_on_dinh` .. `S7_mat_tin_hieu`) — chứng minh firmware C khớp từng bit với mô phỏng Python.
- `hold = 0`, `failsafe = 0`, `log_loi = 0` trên toàn bộ 7 kịch bản.
- Ở các kịch bản dao động (`S2_quanh_5`, `S3_quanh_11`, `S6_nhieu_manh`), số lần chuyển giảm rõ rệt (mục tiêu `>= 65 %`).

### 4.2. Kiểm thử chịu lỗi UART (CRC sai, mất khung, nhiễu rác)
```bash
cd python
python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca --loi crc=0.01,mat=0.01,rac=0.005
```
**Tiêu chí đạt:**
- Chương trình chạy hết cả 7 kịch bản không treo, không lệch khung.
- Cột `log_loi > 0` (MCU phát hiện đúng lỗi CRC/SEQ/FRAME và tự đồng bộ lại).

### 4.3. Kiểm thử mất kết nối / rút cáp giữa chừng (`dut`)
```bash
cd python
python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca --loi dut=1500:40
```
*(Bỏ liên tiếp 40 khung từ mẫu 1500. MCU thiếu mẫu khoảng 14 chu kỳ, tức 140 ms, vượt hạn 100 ms.)*

**Tiêu chí đạt:**
- Cột `hold > 0` và `failsafe > 0` (MCU tự chuyển về `MODE_2` Đỏ an toàn khi quá hạn `100 ms`, rồi tự phục hồi khi có mẫu trở lại).

### 4.4. Kiểm tra cú pháp mã nguồn Python
```bash
python3 -m py_compile python/qkd3_sim.py python/host.py python/tao_kich_ban_h.py
```
**Tiêu chí đạt:** lệnh trả về mã thoát `0`, không có lỗi cú pháp.
