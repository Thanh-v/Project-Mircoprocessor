/* qkd3_arduino.ino - QKD-3, 3 che do, NUCLEO-F411RE + Arduino IDE (STM32duino).
 *
 * Hai cach chay:
 *  1. DOC LAP (khong can PC): nhan nut xanh B1 tren kit.
 *       Nhan ngan : chay kich ban tiep theo (S1 -> S7 -> S1 ...). Moi kich ban chay
 *                   NGUONG DON roi HYSTERESIS, sau do hien ket qua va cho nhan tiep.
 *       Giu > 1 s : doi toc do  NHANH 10 ms/mau (3000 mau)  <->  CHAM 100 ms/mau (300 mau).
 *                   Ca hai deu mat ~30 s moi luot.
 *  2. QUA PC: python host.py --cong COM7 ... (giong ban truoc).
 *
 * Den (sang lien tuc): XANH A1 = MODE_0 (<5 %) | VANG A2 = MODE_1 (5-11 %) | DO A3 = MODE_2 (>=11 %)
 * LD2 (den xanh nho tren kit): TAT = nguong don, SANG = hysteresis.
 * Man OLED SSD1306 128x64 I2C: SDA = D14 (PB9), SCL = D15 (PB8), VCC = 3V3, GND.
 * Can thu vien U8g2 (Library Manager -> "U8g2" cua oliver).
 * CHUA CO MAN OLED: dat CO_OLED = 0 (khong can cai U8g2), chi dung den + nut B1. */
#define CO_OLED 0
#include <stdio.h>
#include <IWatchdog.h>
#if CO_OLED
#include <Wire.h>
#include <U8g2lib.h>
#endif
extern "C" {
#include "qkd_app.h"
}
#include "kich_ban_data.h"

static const uint8_t PIN_G = A1, PIN_Y = A2, PIN_R = A3, PIN_CTRL = LED_BUILTIN, PIN_NUT = USER_BTN;

#if CO_OLED
static U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE);
#endif
static HardwareTimer tim(TIM2);
static volatile uint16_t tick_pending = 0;
static qkd_app_t app;                       /* che do PC */

/* ---------------- che do doc lap ---------------- */
enum { DL_CHO = 0, DL_CHAY, DL_XONG };
static struct {
    uint8_t  trang_thai, kb, ctrl, cham;    /* cham: 1 = 100 ms/mau */
    uint16_t k, n, buoc;
    uint16_t nd, nh;                        /* so lan chuyen do duoc: nguong don, hysteresis */
    uint8_t  q;
    qkd_core_t core;
} dl = { DL_CHO, KB_SO - 1, 0, 0, 0, 0, 1, 0, 0, 0, {} };

static uint8_t mode_hien(void) { return dl.trang_thai == DL_CHAY ? dl.core.mode : app.core.mode; }
static uint8_t ctrl_hien(void) { return dl.trang_thai == DL_CHAY ? dl.core.ctrl : app.core.ctrl; }
static uint8_t dang_chay(void) { return dl.trang_thai == DL_CHAY || app.running; }

static void led_update(void)
{
    uint8_t m = mode_hien();
    digitalWrite(PIN_G, m == 0);
    digitalWrite(PIN_Y, m == 1);
    digitalWrite(PIN_R, m >= QKD_MODE_ABORT);
    digitalWrite(PIN_CTRL, dang_chay() && ctrl_hien() == QKD_CTRL_HYST);
}

static void tim_period(uint16_t ms)
{
    tim.pause();
    tim.setOverflow((uint32_t)ms * 1000u, MICROSEC_FORMAT);
    tim.setCount(0);
    tim.resume();
}

static void dl_bat_dau_luot(uint8_t ctrl)
{
    dl.ctrl = ctrl;
    dl.k = 0;
    dl.buoc = dl.cham ? KB_BUOC_CHAM : 1;
    dl.n = KB[dl.kb].n / dl.buoc;
    qkd_core_reset(&dl.core, ctrl, dl.cham ? 100 : 10);
    tim_period(dl.cham ? 100 : 10);
    dl.trang_thai = DL_CHAY;
    Serial.print("\r\n=== "); Serial.print(KB[dl.kb].ten);
    Serial.print(ctrl == QKD_CTRL_HYST ? " | HYSTERESIS (LD2 sang)" : " | NGUONG DON (LD2 tat)");
    Serial.println(dl.cham ? " | 100 ms/mau ===" : " | 10 ms/mau ===");
}

static void dl_in_ket_qua(void)                  /* in ra Serial Monitor (115200) */
{
    char s[96];
    uint16_t gd = dl.cham ? KB[dl.kb].nd_cham : KB[dl.kb].nd_full;
    uint16_t gh = dl.cham ? KB[dl.kb].nh_cham : KB[dl.kb].nh_full;
    uint16_t g10 = dl.nd ? (uint16_t)(1000u - (1000u * dl.nh + dl.nd / 2u) / dl.nd) : 0;
    snprintf(s, sizeof s, "KET QUA %s: nguong don %u lan, hysteresis %u lan, giam %u.%u %%, khop Python: %s\r\n",
             KB[dl.kb].ten, dl.nd, dl.nh, g10 / 10u, g10 % 10u, (dl.nd == gd && dl.nh == gh) ? "OK" : "SAI");
    Serial.print(s);
}

static void dl_tick(void)
{
    if (dl.trang_thai != DL_CHAY) return;
    dl.q = KB[dl.kb].q[(uint32_t)dl.k * dl.buoc];
    qkd_core_step(&dl.core, dl.q);
    if (++dl.k < dl.n) return;
    if (dl.ctrl == QKD_CTRL_SINGLE) {
        dl.nd = (uint16_t)dl.core.n_switch;
        dl_bat_dau_luot(QKD_CTRL_HYST);
    } else {
        dl.nh = (uint16_t)dl.core.n_switch;
        dl.trang_thai = DL_XONG;
        dl_in_ket_qua();
        tim_period(app.core.period_ms ? app.core.period_ms : 10);
    }
}

/* ---------------- OLED ---------------- */
#if !CO_OLED
static void oled_update(void) {}
#else
static void oled_update(void)
{
    char s[32];
    oled.clearBuffer();
    oled.setFont(u8g2_font_6x10_tr);
    if (dl.trang_thai == DL_CHO && !app.running) {
        oled.drawStr(0, 10, "QKD-3  3 che do");
        oled.drawStr(0, 24, "Nhan B1: chay kich ban");
        oled.drawStr(0, 36, "Giu B1 1s: doi toc do");
        snprintf(s, sizeof s, "Toc do: %s", dl.cham ? "CHAM 100ms" : "NHANH 10ms");
        oled.drawStr(0, 50, s);
        oled.drawStr(0, 62, "Hoac chay host.py tu PC");
    } else if (dl.trang_thai == DL_XONG && !app.running) {
        uint16_t gd = dl.cham ? KB[dl.kb].nd_cham : KB[dl.kb].nd_full;
        uint16_t gh = dl.cham ? KB[dl.kb].nh_cham : KB[dl.kb].nh_full;
        oled.drawStr(0, 10, KB[dl.kb].ten);
        oled.drawStr(0, 22, "KET QUA");
        snprintf(s, sizeof s, "Nguong don : %u lan", dl.nd);  oled.drawStr(0, 34, s);
        snprintf(s, sizeof s, "Hysteresis : %u lan", dl.nh);  oled.drawStr(0, 44, s);
        if (dl.nd >= 20u) {
            uint16_t g10 = (uint16_t)(1000u - (1000u * dl.nh + dl.nd / 2u) / dl.nd);
            snprintf(s, sizeof s, "Giam %u.%u %%", g10 / 10u, g10 % 10u);
        } else {
            snprintf(s, sizeof s, "Giam: qua it de so");
        }
        oled.drawStr(0, 54, s);
        oled.drawStr(0, 64, (dl.nd == gd && dl.nh == gh) ? "Khop Python: OK" : "Khop Python: SAI");
    } else {
        uint8_t q = dl.trang_thai == DL_CHAY ? dl.q : 0;
        static const char *TEN_DEN[3] = { "XANH", "VANG", "DO" };
        if (dl.trang_thai == DL_CHAY) {
            oled.drawStr(0, 10, KB[dl.kb].ten);
        } else {
            oled.drawStr(0, 10, "Chay tu PC (host.py)");
        }
        oled.setFont(u8g2_font_9x15B_tr);
        oled.drawStr(0, 27, ctrl_hien() == QKD_CTRL_HYST ? "HYSTERESIS" : "NGUONG DON");
        oled.setFont(u8g2_font_6x10_tr);
        if (dl.trang_thai == DL_CHAY) {
            uint16_t x = (uint16_t)(((uint32_t)q * 1500u + 127u) / 255u);
            snprintf(s, sizeof s, "QBER %u.%02u%%  q=%u", x / 100u, x % 100u, q);
            oled.drawStr(0, 40, s);
            snprintf(s, sizeof s, "Den: %s  chuyen %lu", TEN_DEN[mode_hien() > 2 ? 2 : mode_hien()],
                     (unsigned long)dl.core.n_switch);
            oled.drawStr(0, 52, s);
            snprintf(s, sizeof s, "%u/%u  %s", dl.k, dl.n, dl.cham ? "100ms/mau" : "10ms/mau");
            oled.drawStr(0, 63, s);
        } else {
            snprintf(s, sizeof s, "Den: %s", TEN_DEN[mode_hien() > 2 ? 2 : mode_hien()]);
            oled.drawStr(0, 44, s);
        }
    }
    oled.sendBuffer();
}
#endif

/* ---------------- nut B1 ---------------- */
static void nut_update(void)
{
    static uint8_t truoc = 1;
    static uint32_t t_nhan = 0;
    static uint8_t da_giu = 0;
    uint8_t nay = digitalRead(PIN_NUT);            /* B1 tich cuc muc thap */
    uint32_t t = millis();
    if (truoc && !nay) { t_nhan = t; da_giu = 0; }
    if (!nay && !da_giu && t - t_nhan > 1000u && dl.trang_thai != DL_CHAY) {
        dl.cham ^= 1u; da_giu = 1;                 /* giu > 1 s: doi toc do */
    }
    if (!truoc && nay && !da_giu && t - t_nhan > 30u && !app.running) {
        if (dl.trang_thai != DL_CHAY) {            /* nhan ngan: kich ban tiep theo */
            dl.kb = (uint8_t)((dl.kb + 1u) % KB_SO);
            dl_bat_dau_luot(QKD_CTRL_SINGLE);
        }
    }
    truoc = nay;
}

/* ---------------- cong cho che do PC ---------------- */
static void on_tick(void) { tick_pending++; }
static void port_send(const uint8_t *b, uint16_t n) { Serial.write(b, n); }
static void port_mode(uint8_t m) { (void)m; }
static void port_period(uint16_t ms) { if (dl.trang_thai != DL_CHAY) tim_period(ms); }
static uint32_t port_cycles(void) { return DWT->CYCCNT; }
static const qkd_port_t PORT = { port_send, port_mode, port_period, port_cycles };

void setup()
{
    pinMode(PIN_G, OUTPUT); pinMode(PIN_Y, OUTPUT); pinMode(PIN_R, OUTPUT);
    pinMode(PIN_CTRL, OUTPUT); pinMode(PIN_NUT, INPUT_PULLUP);
    Serial.begin(115200);
    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
    DWT->CYCCNT = 0;
    DWT->CTRL  |= DWT_CTRL_CYCCNTENA_Msk;

#if CO_OLED
    oled.begin();
    oled.setBusClock(400000);
#endif

    qkd_app_init(&app, &PORT);                     /* do, cho lenh tu PC */
    qkd_core_reset(&dl.core, QKD_CTRL_SINGLE, 10);

    tim.setOverflow(10000, MICROSEC_FORMAT);       /* 10 ms */
    tim.attachInterrupt(on_tick);
    tim.resume();
    IWatchdog.begin(1000000);                      /* 1 s */
}

void loop()
{
    uint8_t buf[64];
    int n = Serial.available();
    while (n > 0) {                                /* che do PC */
        int k = n > (int)sizeof(buf) ? (int)sizeof(buf) : n;
        k = Serial.readBytes(buf, k);
        if (k <= 0) break;
        if (dl.trang_thai != DL_CHAY) qkd_app_rx(&app, buf, (uint16_t)k);
        n = Serial.available();
    }

    while (tick_pending) {                         /* xu ly het tick (OLED co the lam tre vai ms) */
        noInterrupts(); tick_pending--; interrupts();
        if (dl.trang_thai == DL_CHAY) dl_tick();
        else qkd_app_tick(&app);
    }

    nut_update();
    led_update();
    static uint32_t t_oled = 0;
    if (millis() - t_oled >= 200u) { t_oled = millis(); oled_update(); }
    IWatchdog.reload();
}
