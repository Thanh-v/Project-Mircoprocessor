/* qkd_core.c - Loi quyet dinh: luong tu hoa + tra LUT + dem xac nhan 2 chieu.
 * Toan so nguyen, khong cap phat dong, thoi gian thuc thi co dinh O(1). */
#include "qkd_core.h"
#include "lut3.h"

uint8_t qkd_quantize(uint16_t qber_x100)
{
    uint32_t v = ((uint32_t)qber_x100 * 255u + QKD_QMAX_X100 / 2u) / QKD_QMAX_X100;
    return (v > 255u) ? 255u : (uint8_t)v;
}

void qkd_core_reset(qkd_core_t *c, uint8_t ctrl, uint16_t period_ms)
{
    c->ctrl      = ctrl;
    c->mode      = QKD_MODE_ABORT;   /* khoi dong an toan: chua co mau thi khong phat khoa */
    c->cnt_better = 0;
    c->cnt_worse = 0;
    c->failsafe  = 1;
    c->miss_run  = 0;
    c->period_ms = period_ms;
    c->n_switch  = 0;
}

static uint8_t set_mode(qkd_core_t *c, uint8_t m)
{
    if (m == c->mode) return 0;
    c->mode = m;
    c->n_switch++;
    return 1;
}

uint8_t qkd_core_step(qkd_core_t *c, uint8_t q)
{
    uint8_t cand;
    c->miss_run = 0;
    c->failsafe = 0;

    if (c->ctrl == QKD_CTRL_SINGLE) {          /* phuong an co so: 1 nguong moi ranh gioi */
        c->cnt_better = c->cnt_worse = 0;
        return set_mode(c, Single_LUT[q]);
    }

    /* Lop 1 - tre bien do: ung vien lay tu LUT[che do hien tai][q] */
    cand = Hysteresis_LUT[c->mode][q];

    /* Lop 2 - tre thoi gian bat doi xung */
    if (cand > c->mode) {                      /* kenh xau di */
        c->cnt_better = 0;
        if (cand == QKD_MODE_ABORT || ++c->cnt_worse >= QKD_K_WORSE) {
            c->cnt_worse = 0;                  /* QBER >= 11 %: MODE_2 do ngay, khong cho */
            return set_mode(c, cand);
        }
        return 0;
    }
    if (cand < c->mode) {                      /* kenh tot len: LUT chi cho len 1 bac */
        c->cnt_worse = 0;
        if (++c->cnt_better >= QKD_K_BETTER) {
            c->cnt_better = 0;
            return set_mode(c, cand);
        }
        return 0;
    }
    c->cnt_better = c->cnt_worse = 0;          /* nam trong vung tre: giu nguyen */
    return 0;
}

uint8_t qkd_core_hold(qkd_core_t *c)
{
    if (c->miss_run < 0xFFFFu) c->miss_run++;
    c->cnt_better = c->cnt_worse = 0;
    if ((uint32_t)c->miss_run * c->period_ms >= QKD_TIMEOUT_MS) {
        c->failsafe = 1;
        return set_mode(c, QKD_MODE_ABORT);
    }
    return 0;
}
