/* qkd_core.h - Loi quyet dinh QKD-3 (khong phu thuoc phan cung).
 * Dung chung cho STM32 va cho chuong trinh kiem thu tren PC. */
#ifndef QKD_CORE_H
#define QKD_CORE_H
#include <stdint.h>

#define QKD_MODE_ABORT    2u        /* MODE_2 (den do): ngat kenh, an toan khi su co */
#define QKD_CTRL_SINGLE   0u        /* nguong don (phuong an co so) */
#define QKD_CTRL_HYST     1u        /* LUT hysteresis + dem xac nhan 2 chieu */
#define QKD_TIMEOUT_MS    100u      /* mat mau lien tiep >= 100 ms -> MODE_2 */

typedef struct {
    uint8_t  ctrl;          /* QKD_CTRL_SINGLE hoac QKD_CTRL_HYST */
    uint8_t  mode;          /* che do hien tai 0..2 (xanh, vang, do) */
    uint8_t  cnt_better;    /* bo dem xac nhan khi tot len */
    uint8_t  cnt_worse;     /* bo dem xac nhan khi xau di */
    uint8_t  failsafe;      /* 1 neu dang o MODE_2 vi mat du lieu */
    uint16_t miss_run;      /* so chu ky lien tiep khong co mau */
    uint16_t period_ms;     /* chu ky dieu khien */
    uint32_t n_switch;      /* tong so lan chuyen che do */
} qkd_core_t;

/* QBER x100 (0..10000) -> q_idx 0..255. Khop tung bit voi Python luong_tu(). */
uint8_t qkd_quantize(uint16_t qber_x100);

void    qkd_core_reset(qkd_core_t *c, uint8_t ctrl, uint16_t period_ms);

/* Mot chu ky co mau: tra ve 1 neu che do doi. */
uint8_t qkd_core_step(qkd_core_t *c, uint8_t q_idx);

/* Mot chu ky KHONG co mau (FIFO rong): giu che do, qua han thi ve MODE_2. */
uint8_t qkd_core_hold(qkd_core_t *c);

#endif
