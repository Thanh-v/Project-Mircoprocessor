/* qkd_app.h - Ung dung QKD-3: noi bo tach khung, FIFO mau, loi quyet dinh va log.
 * Phan cung chi can cung cap 4 ham trong qkd_port_t. */
#ifndef QKD_APP_H
#define QKD_APP_H
#include <stdint.h>
#include "qkd_core.h"
#include "qkd_proto.h"

#define QKD_FIFO_N  16u                        /* luy thua cua 2 */

typedef struct {
    void     (*send)(const uint8_t *buf, uint16_t n);   /* gui byte len UART (khong chan) */
    void     (*set_mode_out)(uint8_t mode);             /* LED / GPIO theo che do */
    void     (*set_period)(uint16_t period_ms);         /* doi chu ky timer */
    uint32_t (*cycles)(void);                           /* bo dem chu ky CPU (DWT) */
} qkd_port_t;

typedef struct {
    uint16_t seq, qx100;
} qkd_sample_t;

typedef struct {
    const qkd_port_t *port;
    qkd_parser_t parser;
    qkd_core_t   core;
    qkd_sample_t fifo[QKD_FIFO_N];
    volatile uint8_t head, tail;               /* 1 ben ghi, 1 ben doc */
    uint8_t  running;                          /* 0 cho den khi nhan RESET */
    uint8_t  err;                              /* co loi tu LOG truoc */
    uint16_t tick, expect_seq;
    uint8_t  have_seq;
    uint16_t crc_err, seq_gap, missing, overflow, max_cyc;
} qkd_app_t;

void qkd_app_init(qkd_app_t *a, const qkd_port_t *port);
void qkd_app_rx(qkd_app_t *a, const uint8_t *data, uint16_t n);  /* goi trong vong lap chinh */
void qkd_app_tick(qkd_app_t *a);                                 /* goi 1 lan moi tick */
#endif
