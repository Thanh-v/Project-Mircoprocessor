# QKD-3 · Bộ điều khiển LUT[5][256] với hysteresis bất đối xứng

```
python/qkd5_sim.py      mô phỏng kênh → QBER, sinh lut5.h, chọn K, so sánh, xuất kịch bản
python/host.py          PC gửi kịch bản xuống MCU (thật hoặc ảo), thu log, tính % giảm
firmware/core/          lõi C dùng chung PC và STM32 (lut5.h, qkd_core, qkd_proto, qkd_app)
firmware/stm32/         lớp HAL cho F411 + hướng dẫn CubeIDE
firmware/pc_test/       test_core.c (kiểm thử), virtual_mcu.c (MCU ảo)
ket_qua/                bảng CSV, biểu đồ, lut5.h, kịch bản .bin + golden, log
```

## Chạy trên PC (Windows cần Python 3.12 và gcc của MinGW-w64/MSYS2)
```
pip install numpy scipy matplotlib pandas
cd python
python qkd5_sim.py
cd ../firmware/pc_test
gcc -O2 -std=c99 -I../core test_core.c ../core/qkd_app.c ../core/qkd_core.c ../core/qkd_proto.c -o test_core
test_core ../../ket_qua/kich_ban
gcc -O2 -std=c99 -I../core virtual_mcu.c ../core/qkd_app.c ../core/qkd_core.c ../core/qkd_proto.c -o virtual_mcu
cd ../../python
python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca
python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca --loi crc=0.01,mat=0.01,rac=0.005
python host.py --virtual ../firmware/pc_test/virtual_mcu --tat-ca --loi dut=1500:40
```
Kết quả đúng: `test_core` báo 53 đạt, 0 trượt; cột `sai_golden` bằng 0.

## Chạy trên kit
Làm theo `firmware/stm32/HUONG_DAN_CUBEIDE.md`, rồi chạy `python host.py --cong COMx --tat-ca` (cần `pip install pyserial`).

Không sửa `lut5.h` bằng tay. Đổi ngưỡng hoặc K thì sửa KHOI 0 trong `qkd5_sim.py` rồi chạy lại.
