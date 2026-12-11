/* test_core.c - Kiem thu firmware tren PC (gcc), truoc khi nap kit.
 *   1. Golden: 9 kich ban x 2 bo dieu khien, so voi Python tung mau.
 *   2. LUT: dung quy tac (xau di nhay thang, tot len 1 bac, vung tre).
 *   3. Loi UART: CRC sai, mat SEQ, mat mau -> giu, qua han -> MODE_2 (do),
 *      rac giua dong, FIFO tran, lenh CONFIG sai.
 * Bien dich: gcc -O2 -std=c99 -Wall -Wextra -I../core test_core.c ../core/qkd_app.c ../core/qkd_core.c ../core/qkd_proto.c -o test_core
 * Chay:      ./test_core ../../ket_qua/kich_ban
 */
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include "qkd_app.h"
#include "lut3.h"

static int g_fail, g_pass;
#define CHECK(c, msg) do { if (c) g_pass++; else { g_fail++; printf("  FAIL: %s (dong %d)\n", msg, __LINE__); } } while (0)

/* ---------- cong gia lap: gom moi khung LOG ---------- */
typedef struct { uint16_t tick, sseq; uint8_t q, flags, cnt, err; } logrec_t;
static logrec_t g_log[4000]; static int g_nlog;
static uint8_t g_ack_type, g_ack_status; static int g_nack;
static uint8_t g_led;
static qkd_parser_t g_px;

static void p_send(const uint8_t *b, uint16_t n)
{
    for (uint16_t i = 0; i < n; i++) {
        if (qkd_parser_feed(&g_px, b[i]) != QKD_P_FRAME) continue;
        const uint8_t *p = &g_px.buf[3];
        if (g_px.type == QKD_T_LOG && g_nlog < 4000) {
            logrec_t *r = &g_log[g_nlog++];
            r->tick = g_px.seq; r->sseq = (uint16_t)(p[0] | (p[1] << 8));
            r->q = p[2]; r->flags = p[3]; r->cnt = p[4]; r->err = p[5];
        } else if (g_px.type == QKD_T_ACK) {
            g_ack_type = p[0]; g_ack_status = p[1]; g_nack++;
        }
    }
}
static void p_mode(uint8_t m) { g_led = m; }
static void p_period(uint16_t ms) { (void)ms; }
static uint32_t p_cycles(void) { return 0; }
static const qkd_port_t PORT = { p_send, p_mode, p_period, p_cycles };

static void send_cmd(qkd_app_t *a, uint8_t type, uint16_t seq, const uint8_t *pl, uint8_t n)
{
    uint8_t f[QKD_MAX_FRAME];
    uint16_t len = qkd_build(f, type, seq, pl, n);
    qkd_app_rx(a, f, len);
}
static void send_sample(qkd_app_t *a, uint16_t seq, uint16_t qx100)
{
    uint8_t pl[2] = { (uint8_t)qx100, (uint8_t)(qx100 >> 8) };
    send_cmd(a, QKD_T_SAMPLE, seq, pl, 2);
}
static void start(qkd_app_t *a, uint8_t ctrl)
{
    uint8_t cfg[2] = { ctrl, 10 };
    g_nlog = 0; g_nack = 0; qkd_parser_init(&g_px);
    qkd_app_init(a, &PORT);
    send_cmd(a, QKD_T_CONFIG, 0, cfg, 2);
    send_cmd(a, QKD_T_RESET, 1, NULL, 0);
}

/* ---------- 1. golden ---------- */
static int run_golden(const char *dir, const char *name)
{
    char path[512], line[256];
    static uint16_t qx[4000]; static uint8_t qi[4000], ms[4000], mh[4000];
    int n = 0, bad[2] = { 0, 0 }, badq = 0;
    snprintf(path, sizeof path, "%s/%s_golden.csv", dir, name);
    FILE *f = fopen(path, "r");
    if (!f) { printf("  khong mo duoc %s\n", path); g_fail++; return 0; }
    if (!fgets(line, sizeof line, f)) { fclose(f); return 0; }   /* tieu de */
    while (n < 4000 && fgets(line, sizeof line, f)) {
        int s, a, b, c, d;
        if (sscanf(line, "%d,%d,%d,%d,%d", &s, &a, &b, &c, &d) == 5) {
            qx[n] = (uint16_t)a; qi[n] = (uint8_t)b; ms[n] = (uint8_t)c; mh[n] = (uint8_t)d; n++;
        }
    }
    fclose(f);
    for (int ctrl = 0; ctrl < 2; ctrl++) {
        static qkd_app_t a;
        start(&a, (uint8_t)ctrl);
        for (int k = 0; k < n; k++) { send_sample(&a, (uint16_t)k, qx[k]); qkd_app_tick(&a); }
        for (int k = 0; k < n; k++) {
            uint8_t m = g_log[k].flags & QKD_F_MODE_MASK;
            if (m != (ctrl ? mh[k] : ms[k])) bad[ctrl]++;
            if (ctrl == 0 && g_log[k].q != qi[k]) badq++;
        }
        CHECK(g_nlog == n, "so LOG = so mau");
    }
    printf("  %-18s %4d mau | sai q_idx %d | sai che do: nguong don %d, hysteresis %d\n",
           name, n, badq, bad[0], bad[1]);
    CHECK(badq == 0 && bad[0] == 0 && bad[1] == 0, name);
    return n;
}

/* ---------- 2. tinh chat cua LUT ---------- */
static void test_lut(void)
{
    int ok = 1;
    const int NB = QKD_NMODE - 1;                                       /* so ranh gioi */
    for (int m = 0; m < QKD_NMODE; m++)
        for (int q = 0; q < 256; q++) {
            int u = 0, d = 0, e;
            for (int k = 0; k < NB; k++) { u += q >= QKD_T_UP[k]; d += q > QKD_T_DN[k]; }
            e = (u > m) ? u : (d < m) ? m - 1 : m;
            if (Hysteresis_LUT[m][q] != e) ok = 0;
            if (q >= QKD_T_UP[NB - 1] && Hysteresis_LUT[m][q] != QKD_MODE_ABORT) ok = 0; /* >= 11 % luon do */
        }
    CHECK(ok, "LUT dung quy tac");
    for (int k = 0; k < NB; k++) CHECK(QKD_T_DN[k] < QKD_T_UP[k], "T_dn < T_up");
    CHECK(qkd_quantize(0) == 0 && qkd_quantize(1500) == 255 && qkd_quantize(10000) == 255, "luong tu bien");
    CHECK(qkd_quantize(500) == 85 && qkd_quantize(1100) == 187, "luong tu danh dinh");
}

/* ---------- 3. loi UART va an toan ---------- */
static void test_faults(void)
{
    static qkd_app_t a;
    uint8_t f[QKD_MAX_FRAME]; uint16_t n;

    /* chua RESET thi khong chay */
    g_nlog = 0; qkd_parser_init(&g_px); qkd_app_init(&a, &PORT);
    qkd_app_tick(&a);
    CHECK(g_nlog == 0, "chua RESET: khong tick");

    /* khoi dong o MODE_2 (do), kenh tot -> len dan MODE_0 (xanh) */
    start(&a, QKD_CTRL_HYST);
    CHECK(g_led == 2, "khoi dong MODE_2 do");
    for (int k = 0; k < 40; k++) { send_sample(&a, (uint16_t)k, 100); qkd_app_tick(&a); }
    CHECK((g_log[g_nlog - 1].flags & 7) == 0, "kenh 1 % -> MODE_0");
    CHECK(g_log[QKD_K_BETTER - 1].flags & QKD_F_SWITCHED, "tot len sau K_BETTER chu ky");
    CHECK(!(g_log[QKD_K_BETTER - 2].flags & QKD_F_SWITCHED), "chua du K_BETTER: giu");

    /* 1 mau 8 % (MODE_0 -> ung vien MODE_1): chua doi; K_WORSE mau lien tiep: doi */
    send_sample(&a, 40, 800); qkd_app_tick(&a);
    CHECK((g_log[g_nlog - 1].flags & 7) == 0, "1 mau xau don le: giu (K_WORSE)");
    send_sample(&a, 41, 100); qkd_app_tick(&a);
    CHECK((g_log[g_nlog - 1].flags & 7) == 0, "gai nhieu bi loc");
    for (int k = 0; k < QKD_K_WORSE; k++) { send_sample(&a, (uint16_t)(42 + k), 800); qkd_app_tick(&a); }
    CHECK((g_log[g_nlog - 1].flags & 7) == 1, "xau that K_WORSE chu ky: MODE_1 vang");

    /* 1 mau 12 % -> MODE_2 do ngay trong tick do */
    send_sample(&a, 50, 1200); qkd_app_tick(&a);
    CHECK((g_log[g_nlog - 1].flags & 7) == 2, "QBER 12 % -> do ngay");

    /* CRC sai: khung bi bo, co bao loi, tick do khong co mau */
    start(&a, QKD_CTRL_HYST);
    n = qkd_build(f, QKD_T_SAMPLE, 0, (const uint8_t[]){ 100, 0 }, 2);
    f[n - 1] ^= 0xFF; qkd_app_rx(&a, f, n); qkd_app_tick(&a);
    CHECK(g_log[0].err & QKD_E_CRC, "CRC sai -> co loi");
    CHECK(g_log[0].flags & QKD_F_HOLD, "CRC sai -> tick khong co mau");
    CHECK(a.crc_err == 1, "dem crc_err");

    /* mat SEQ */
    send_sample(&a, 1, 100); qkd_app_tick(&a);
    send_sample(&a, 3, 100); qkd_app_tick(&a);
    CHECK(g_log[2].err & QKD_E_SEQ, "nhay SEQ -> co loi");

    /* rac giua dong (co ca byte 0xA5) roi khung dung */
    { uint8_t junk[] = { 0x00, 0xA5, 0x77, 0xA5, 0x13, 0xFF };
      qkd_app_rx(&a, junk, sizeof junk); }
    send_sample(&a, 4, 100); qkd_app_tick(&a);
    CHECK(g_log[g_nlog - 1].sseq == 4, "dong bo lai sau rac");

    /* mat mau: giu che do, du 100 ms -> MODE_2 do */
    start(&a, QKD_CTRL_HYST);
    for (int k = 0; k < 30; k++) { send_sample(&a, (uint16_t)k, 300); qkd_app_tick(&a); }
    uint8_t before = g_log[g_nlog - 1].flags & 7;
    for (int k = 0; k < 9; k++) qkd_app_tick(&a);
    CHECK((g_log[g_nlog - 1].flags & 7) == before, "mat 90 ms: giu che do");
    qkd_app_tick(&a);
    CHECK((g_log[g_nlog - 1].flags & 7) == 2 && (g_log[g_nlog - 1].flags & QKD_F_FAILSAFE),
          "mat 100 ms: do fail-safe");
    for (int k = 30; k < 60; k++) { send_sample(&a, (uint16_t)k, 300); qkd_app_tick(&a); }
    CHECK((g_log[g_nlog - 1].flags & 7) == before, "co mau lai: hoi phuc");

    /* FIFO tran */
    start(&a, QKD_CTRL_HYST);
    for (int k = 0; k < 20; k++) send_sample(&a, (uint16_t)k, 100);
    qkd_app_tick(&a);
    CHECK(a.overflow == 20 - (QKD_FIFO_N - 1), "FIFO tran dem dung");

    /* CONFIG sai tham so */
    { uint8_t bad[2] = { 1, 5 }; send_cmd(&a, QKD_T_CONFIG, 9, bad, 2); }
    CHECK(g_ack_type == QKD_T_CONFIG && g_ack_status == 1, "CONFIG sai -> ACK loi");
}

int main(int argc, char **argv)
{
    const char *dir = (argc > 1) ? argv[1] : "../../ket_qua/kich_ban";
    const char *ds[] = { "S1_on_dinh", "S2_quanh_5", "S3_quanh_11", "S4_xau_roi_hoi",
                         "S5_dot_bien", "S6_nhieu_manh", "S7_mat_tin_hieu" };
    printf("1. Golden (so voi Python):\n");
    for (unsigned i = 0; i < sizeof ds / sizeof ds[0]; i++) run_golden(dir, ds[i]);
    printf("2. LUT:\n"); test_lut();
    printf("3. Loi UART va an toan:\n"); test_faults();
    printf("\nRAM loi: qkd_app_t = %u byte | Flash bang: LUT %u + nguong don %u byte\n",
           (unsigned)sizeof(qkd_app_t), (unsigned)sizeof Hysteresis_LUT, (unsigned)sizeof Single_LUT);
    printf("KET QUA: %d dat, %d truot\n", g_pass, g_fail);
    return g_fail ? 1 : 0;
}
