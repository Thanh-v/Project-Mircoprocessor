/* qkd_app.c - Xu ly lenh, FIFO mau va chu ky dieu khien. */
#include "qkd_app.h"

static void wr16(uint8_t *p, uint16_t v) { p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); }

static void send_frame(qkd_app_t *a, uint8_t type, uint16_t seq, const uint8_t *pl, uint8_t n)
{
    uint8_t f[QKD_MAX_FRAME];
    uint16_t len = qkd_build(f, type, seq, pl, n);
    a->port->send(f, len);
}

static void ack(qkd_app_t *a, uint8_t type, uint16_t seq, uint8_t status)
{
    uint8_t pl[2] = { type, status };
    send_frame(a, QKD_T_ACK, seq, pl, 2);
}

static void do_reset(qkd_app_t *a)
{
    qkd_core_reset(&a->core, a->core.ctrl, a->core.period_ms);
    a->head = a->tail = 0;
    a->tick = 0; a->have_seq = 0; a->err = 0;
    a->crc_err = a->seq_gap = a->missing = a->overflow = a->max_cyc = 0;
    a->running = 1;
    a->port->set_mode_out(a->core.mode);
}

void qkd_app_init(qkd_app_t *a, const qkd_port_t *port)
{
    a->port = port;
    qkd_parser_init(&a->parser);
    qkd_core_reset(&a->core, QKD_CTRL_HYST, 10);
    a->head = a->tail = 0;
    a->running = 0;
    a->err = 0; a->tick = 0; a->have_seq = 0;
    a->crc_err = a->seq_gap = a->missing = a->overflow = a->max_cyc = 0;
    port->set_mode_out(a->core.mode);
}

static void push_sample(qkd_app_t *a, uint16_t seq, uint16_t qx100)
{
    uint8_t nxt = (uint8_t)((a->head + 1u) & (QKD_FIFO_N - 1u));
    if (a->have_seq && seq != a->expect_seq) { a->seq_gap++; a->err |= QKD_E_SEQ; }
    a->expect_seq = (uint16_t)(seq + 1u);
    a->have_seq = 1;
    if (nxt == a->tail) { a->overflow++; a->err |= QKD_E_OVERFLOW; return; }   /* day: bo mau moi */
    a->fifo[a->head].seq = seq;
    a->fifo[a->head].qx100 = qx100;
    a->head = nxt;
}

static void on_frame(qkd_app_t *a)
{
    const uint8_t *pl = &a->parser.buf[3];
    uint16_t seq = a->parser.seq;
    switch (a->parser.type) {
    case QKD_T_SAMPLE:
        if (a->running) push_sample(a, seq, (uint16_t)(pl[0] | (pl[1] << 8)));
        break;
    case QKD_T_CONFIG: {
        uint8_t ctrl = pl[0], per = pl[1];
        if (ctrl > QKD_CTRL_HYST || per < 10u || per > 100u) { ack(a, QKD_T_CONFIG, seq, 1); break; }
        a->core.ctrl = ctrl;
        a->core.period_ms = per;
        a->port->set_period(per);
        ack(a, QKD_T_CONFIG, seq, 0);
        break; }
    case QKD_T_RESET:
        do_reset(a);
        ack(a, QKD_T_RESET, seq, 0);
        break;
    case QKD_T_STOP:
        a->running = 0;
        ack(a, QKD_T_STOP, seq, 0);
        break;
    case QKD_T_STATS: {
        uint8_t s[16];
        uint32_t n = a->core.n_switch;
        s[0] = (uint8_t)n; s[1] = (uint8_t)(n >> 8); s[2] = (uint8_t)(n >> 16); s[3] = (uint8_t)(n >> 24);
        wr16(&s[4], a->crc_err); wr16(&s[6], a->seq_gap); wr16(&s[8], a->missing);
        wr16(&s[10], a->overflow); wr16(&s[12], a->max_cyc);
        s[14] = a->core.mode; s[15] = a->core.ctrl;
        send_frame(a, QKD_T_STATSR, seq, s, 16);
        break; }
    default:
        break;                                     /* khung MCU->PC bi doi lai: bo qua */
    }
}

void qkd_app_rx(qkd_app_t *a, const uint8_t *d, uint16_t n)
{
    for (uint16_t i = 0; i < n; i++) {
        qkd_pres_t r = qkd_parser_feed(&a->parser, d[i]);
        if (r == QKD_P_FRAME) on_frame(a);
        else if (r == QKD_P_CRC_ERR) { a->crc_err++; a->err |= QKD_E_CRC; }
        else if (r == QKD_P_TYPE_ERR) { a->err |= QKD_E_FRAME; }
    }
}

void qkd_app_tick(qkd_app_t *a)
{
    uint8_t pl[8], flags, sw, q = 0;
    uint16_t sseq = 0xFFFFu, cyc;
    uint32_t t0;

    if (!a->running) return;

    t0 = a->port->cycles();                        /* do thoi gian quyet dinh */
    if (a->tail != a->head) {
        qkd_sample_t s = a->fifo[a->tail];
        a->tail = (uint8_t)((a->tail + 1u) & (QKD_FIFO_N - 1u));
        sseq = s.seq;
        q = qkd_quantize(s.qx100);
        sw = qkd_core_step(&a->core, q);
        flags = 0;
    } else {
        a->missing++;
        sw = qkd_core_hold(&a->core);
        flags = QKD_F_HOLD;
    }
    {
        uint32_t d = a->port->cycles() - t0;
        cyc = (d > 0xFFFFu) ? 0xFFFFu : (uint16_t)d;
    }
    if (cyc > a->max_cyc) a->max_cyc = cyc;

    if (sw) a->port->set_mode_out(a->core.mode);

    flags |= (uint8_t)(a->core.mode & QKD_F_MODE_MASK);
    if (sw) flags |= QKD_F_SWITCHED;
    if (a->core.ctrl == QKD_CTRL_HYST) flags |= QKD_F_HYST;
    if (a->core.failsafe) flags |= QKD_F_FAILSAFE;

    wr16(&pl[0], sseq);
    pl[2] = q;
    pl[3] = flags;
    pl[4] = (uint8_t)((a->core.cnt_worse << 4) | (a->core.cnt_better & 0x0Fu));
    pl[5] = (uint8_t)(a->err | (((a->head - a->tail) & (QKD_FIFO_N - 1u)) << 4));  /* muc FIFO */
    wr16(&pl[6], cyc);
    a->err = 0;
    send_frame(a, QKD_T_LOG, a->tick, pl, 8);
    a->tick++;
}
