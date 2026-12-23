# Trang mô phỏng QKD-3

Trang web tĩnh, không cần cài đặt hay build.

- `index.html`: bản cho học sinh (5 tầng: Hệ thống, Thuật toán, Vi điều khiển, Gói tin & bộ đệm, Bên trong CPU).
- `chuyen-sau/`: chế độ chuyên sâu (bản nhiều bảng, có tab Phần cứng).

`fwdata.js` chứa mã máy của firmware (biên dịch từ `fw/` bằng arm-none-eabi-gcc), chạy trên bộ giả lập Cortex-M4 + STM32F411 trong `emu.js`. `data.js` chứa 7 kịch bản × 3000 mẫu QBER.

Xem thử trên máy: mở `index.html` bằng trình duyệt.
