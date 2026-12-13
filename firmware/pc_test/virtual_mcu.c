/* virtual_mcu.c - Chay DUNG code firmware (qkd_app/qkd_core/qkd_proto) tren PC.
 * Dau vao (stdin hoac file): chuoi ban ghi
 *     0x00 len_lo len_hi <len byte>   -> cac byte MCU nhan qua UART
 *     0x01                            -> mot tick timer
 * Dau ra (stdout hoac file): moi byte MCU gui ra UART.
 * host.py --virtual tao chuoi ban ghi nay, nen kiem thu duoc ca giao thuc
 * lan bo dieu khien ma chua can kit.
 *
 * Bien dich:  gcc -O2 -std=c99 -I../core virtual_mcu.c ../core/qkd_app.c ../core/qkd_core.c ../core/qkd_proto.c -o virtual_mcu
 * Chay:       ./virtual_mcu vao.rec ra.bin
 */
#include <stdio.h>
#include <stdlib.h>
#include "qkd_app.h"

static FILE *g_out;
static void p_send(const uint8_t *b, uint16_t n) { fwrite(b, 1, n, g_out); }
static void p_mode(uint8_t m) { (void)m; }
static void p_period(uint16_t ms) { (void)ms; }
static uint32_t g_cyc;
static uint32_t p_cycles(void) { return g_cyc += 7; }   /* PC khong do duoc chu ky ARM */

int main(int argc, char **argv)
{
    static const qkd_port_t port = { p_send, p_mode, p_period, p_cycles };
    static qkd_app_t app;
    static uint8_t buf[65536];
    FILE *in = (argc > 1) ? fopen(argv[1], "rb") : stdin;
    g_out = (argc > 2) ? fopen(argv[2], "wb") : stdout;
    if (!in || !g_out) { fprintf(stderr, "khong mo duoc file\n"); return 1; }

    qkd_app_init(&app, &port);
    for (;;) {
        int t = fgetc(in);
        if (t == EOF) break;
        if (t == 0x01) { qkd_app_tick(&app); continue; }
        if (t != 0x00) { fprintf(stderr, "ban ghi sai: %d\n", t); return 2; }
        int lo = fgetc(in), hi = fgetc(in);
        size_t n = (size_t)(lo | (hi << 8));
        if (fread(buf, 1, n, in) != n) { fprintf(stderr, "thieu du lieu\n"); return 3; }
        qkd_app_rx(&app, buf, (uint16_t)n);
    }
    fclose(g_out);
    return 0;
}
