/* qkd_proto.c - CRC8, bo tach khung theo may trang thai, dong goi khung. */
#include "qkd_proto.h"

uint8_t qkd_crc8(const uint8_t *p, uint16_t n)
{
    uint8_t c = 0x00u;
    while (n--) {
        c ^= *p++;
        for (uint8_t i = 0; i < 8u; i++)
            c = (c & 0x80u) ? (uint8_t)((c << 1) ^ 0x07u) : (uint8_t)(c << 1);
    }
    return c;
}

int qkd_payload_len(uint8_t t)
{
    switch (t) {
    case QKD_T_SAMPLE: return 2;
    case QKD_T_CONFIG: return 2;
    case QKD_T_RESET:  return 0;
    case QKD_T_STATS:  return 0;
    case QKD_T_STOP:   return 0;
    case QKD_T_ACK:    return 2;
    case QKD_T_LOG:    return 8;
    case QKD_T_STATSR: return 16;
    default:           return -1;
    }
}

enum { S_SOF = 0, S_BODY, S_CRC };

void qkd_parser_init(qkd_parser_t *p) { p->st = S_SOF; p->got = 0; }

qkd_pres_t qkd_parser_feed(qkd_parser_t *p, uint8_t b)
{
    switch (p->st) {
    case S_SOF:
        if (b == QKD_SOF) { p->st = S_BODY; p->got = 0; }
        return QKD_P_NONE;
    case S_BODY:
        if (p->got == 0) {                       /* byte dau la TYPE */
            int n = qkd_payload_len(b);
            if (n < 0) {                          /* TYPE la: tim lai SOF */
                p->st = (b == QKD_SOF) ? S_BODY : S_SOF;
                return QKD_P_TYPE_ERR;
            }
            p->type = b;
            p->need = (uint8_t)(3 + n);           /* TYPE + SEQ(2) + PAYLOAD */
        }
        p->buf[p->got++] = b;
        if (p->got >= p->need) p->st = S_CRC;
        return QKD_P_NONE;
    default: /* S_CRC */
        p->st = S_SOF;
        if (qkd_crc8(p->buf, p->need) != b) return QKD_P_CRC_ERR;
        p->seq = (uint16_t)(p->buf[1] | (p->buf[2] << 8));
        return QKD_P_FRAME;
    }
}

uint16_t qkd_build(uint8_t *o, uint8_t type, uint16_t seq, const uint8_t *pl, uint8_t n)
{
    o[0] = QKD_SOF;
    o[1] = type;
    o[2] = (uint8_t)(seq & 0xFFu);
    o[3] = (uint8_t)(seq >> 8);
    for (uint8_t i = 0; i < n; i++) o[4 + i] = pl[i];
    o[4 + n] = qkd_crc8(&o[1], (uint16_t)(3u + n));
    return (uint16_t)(5u + n);
}
