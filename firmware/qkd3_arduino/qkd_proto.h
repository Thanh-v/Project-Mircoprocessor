/* qkd_proto.h - Khung UART QKD-3.
 *
 *   SOF(0xA5) | TYPE | SEQ (u16 LE) | PAYLOAD | CRC8
 *   CRC8: da thuc 0x07, gia tri dau 0x00, tinh tu TYPE den het PAYLOAD.
 *   Do dai PAYLOAD co dinh theo TYPE (khong can truong LEN).
 *
 * PC -> MCU
 *   0x01 SAMPLE  2 B : qber_x100 u16 (0..10000 = 0..100 %)
 *   0x02 CONFIG  2 B : ctrl u8 (0 SINGLE, 1 HYST), period_ms u8 (10..100)
 *   0x03 RESET   0 B : xoa FIFO, thong ke, ve MODE_2 do, bat dau chay
 *   0x04 STATS   0 B : xin bang thong ke
 *   0x05 STOP    0 B : dung tick (het kich ban)
 * MCU -> PC
 *   0x81 ACK     2 B : type lenh, trang thai (0 OK, 1 sai tham so)
 *   0x82 LOG     8 B : sample_seq u16, q_idx u8, flags u8, cnt u8 (xau<<4 | tot),
 *                      err u8 (bit 0-3 loi | bit 4-7 muc FIFO), cycles u16
 *                      (SEQ cua khung LOG = so tick)
 *   0x83 STATS  16 B : n_switch u32, crc_err u16, seq_gap u16, missing u16,
 *                      overflow u16, max_cycles u16, mode u8, ctrl u8
 */
#ifndef QKD_PROTO_H
#define QKD_PROTO_H
#include <stdint.h>

#define QKD_SOF          0xA5u
#define QKD_T_SAMPLE     0x01u
#define QKD_T_CONFIG     0x02u
#define QKD_T_RESET      0x03u
#define QKD_T_STATS      0x04u
#define QKD_T_STOP       0x05u
#define QKD_T_ACK        0x81u
#define QKD_T_LOG        0x82u
#define QKD_T_STATSR     0x83u
#define QKD_MAX_PAYLOAD  16u
#define QKD_MAX_FRAME    (1u + 1u + 2u + QKD_MAX_PAYLOAD + 1u)

/* flags trong LOG */
#define QKD_F_MODE_MASK  0x07u
#define QKD_F_SWITCHED   0x08u
#define QKD_F_HOLD       0x10u   /* chu ky nay khong co mau */
#define QKD_F_HYST       0x20u   /* dang chay bo dieu khien hysteresis */
#define QKD_F_FAILSAFE   0x40u   /* MODE_2 do vi mat du lieu */
/* err trong LOG (tu lan LOG truoc) */
#define QKD_E_CRC        0x01u
#define QKD_E_SEQ        0x02u
#define QKD_E_OVERFLOW   0x04u
#define QKD_E_FRAME      0x08u   /* TYPE la */

uint8_t qkd_crc8(const uint8_t *p, uint16_t n);
int     qkd_payload_len(uint8_t type);       /* -1 neu TYPE la */

typedef struct {
    uint8_t  st, type, need, got;
    uint16_t seq;
    uint8_t  buf[3u + QKD_MAX_PAYLOAD];      /* TYPE, SEQ lo, SEQ hi, PAYLOAD */
} qkd_parser_t;

typedef enum { QKD_P_NONE = 0, QKD_P_FRAME, QKD_P_CRC_ERR, QKD_P_TYPE_ERR } qkd_pres_t;

void       qkd_parser_init(qkd_parser_t *p);
/* Nap tung byte. Khi tra QKD_P_FRAME: p->type, p->seq, p->buf+3 la payload. */
qkd_pres_t qkd_parser_feed(qkd_parser_t *p, uint8_t b);

/* Dong goi khung vao out (>= QKD_MAX_FRAME byte); tra ve do dai. */
uint16_t   qkd_build(uint8_t *out, uint8_t type, uint16_t seq,
                     const uint8_t *payload, uint8_t n);
#endif
