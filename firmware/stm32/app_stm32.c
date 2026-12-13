/* app_stm32.c - Lop phan cung STM32 (HAL) cho QKD-3.
 *
 * Kien truc foreground/background:
 *   ISR TIM2     : chi tang bien dem tick.
 *   DMA UART RX  : vong tron, khong ngat; vong lap chinh doc vi tri DMA.
 *   DMA UART TX  : gui tu bo dem vong; ngat TxCplt chi khoi dong doan tiep.
 *   Vong lap chinh: tach khung, FIFO mau, quyet dinh, ghi log, nap watchdog.
 *
 * Goi tu main.c do CubeMX sinh:
 *   USER CODE BEGIN 2      ->  app_stm32_init();
 *   USER CODE BEGIN WHILE  ->  while (1) { app_stm32_loop(); }   (thay vong lap rong)
 */
#include "board.h"
#include "qkd_app.h"

extern UART_HandleTypeDef QKD_UART;
extern TIM_HandleTypeDef  QKD_TIM;
#ifdef HAL_IWDG_MODULE_ENABLED
extern IWDG_HandleTypeDef hiwdg;
#endif

/* ---------------- UART RX: DMA vong tron ---------------- */
#define RX_N 256u
static uint8_t  rx_dma[RX_N];
static uint16_t rx_rd;

/* ---------------- UART TX: bo dem vong + DMA ---------------- */
#define TX_N 1024u                              /* luy thua cua 2 */
static uint8_t           tx_buf[TX_N];
static volatile uint16_t tx_head, tx_tail, tx_len;
static volatile uint8_t  tx_busy;
static uint32_t          tx_drop;               /* byte bi bo vi day (khong duoc xay ra) */

static void tx_kick(void)                       /* goi khi da tat ngat hoac tu ngat */
{
    if (tx_busy || tx_head == tx_tail) return;
    uint16_t n = (tx_head > tx_tail) ? (uint16_t)(tx_head - tx_tail) : (uint16_t)(TX_N - tx_tail);
    tx_len = n;
    tx_busy = 1;
    HAL_UART_Transmit_DMA(&QKD_UART, &tx_buf[tx_tail], n);
}

static void port_send(const uint8_t *b, uint16_t n)
{
    for (uint16_t i = 0; i < n; i++) {
        uint16_t nxt = (uint16_t)((tx_head + 1u) & (TX_N - 1u));
        if (nxt == tx_tail) { tx_drop += (uint32_t)(n - i); break; }
        tx_buf[tx_head] = b[i];
        tx_head = nxt;
    }
    __disable_irq();
    tx_kick();
    __enable_irq();
}

void HAL_UART_TxCpltCallback(UART_HandleTypeDef *h)
{
    if (h->Instance != QKD_UART_INST) return;
    tx_tail = (uint16_t)((tx_tail + tx_len) & (TX_N - 1u));
    tx_busy = 0;
    tx_kick();
}

void HAL_UART_ErrorCallback(UART_HandleTypeDef *h)  /* nhieu/ORE: khoi dong lai RX */
{
    if (h->Instance != QKD_UART_INST) return;
    HAL_UART_AbortReceive(h);
    rx_rd = 0;
    HAL_UART_Receive_DMA(h, rx_dma, RX_N);
}

/* ---------------- Timer tick ---------------- */
static volatile uint16_t tick_pending;
static uint32_t tick_overrun;                    /* vong lap chinh khong kip (khong duoc xay ra) */

void HAL_TIM_PeriodElapsedCallback(TIM_HandleTypeDef *h)
{
    if (h->Instance == TIM2) tick_pending++;
}

/* ---------------- Cac ham cong cho qkd_app ---------------- */
/* 3 LED: [0]=Xanh [1]=Vang [2]=Do.
 * MODE_0 xanh sang | MODE_1 xanh nhay cham (500 ms) | MODE_2 xanh nhay nhanh (125 ms)
 * MODE_3 vang | MODE_4 do */
static GPIO_TypeDef *const led_port[3] = LED_PORTS;
static const uint16_t      led_pin[3]  = LED_PINS;
static volatile uint8_t    cur_mode = 4u;

static void led_set(uint8_t i, uint8_t on)
{
    HAL_GPIO_WritePin(led_port[i], led_pin[i], on ? GPIO_PIN_SET : GPIO_PIN_RESET);
}

static void led_update(void)                     /* goi moi vong lap chinh */
{
    uint8_t m = cur_mode, g = 0;
    if (m == 0u)      g = 1u;
    else if (m == 1u) g = (uint8_t)((HAL_GetTick() / 500u) & 1u);
    else if (m == 2u) g = (uint8_t)((HAL_GetTick() / 125u) & 1u);
    led_set(0, g);
    led_set(1, m == 3u);
    led_set(2, m >= 4u);
}

static void port_mode(uint8_t m)
{
    cur_mode = m;
    led_update();
}

static void port_period(uint16_t ms)             /* PSC = 9999 -> 1 dem = 0.1 ms */
{
    __HAL_TIM_SET_AUTORELOAD(&QKD_TIM, (uint32_t)ms * 10u - 1u);
    __HAL_TIM_SET_COUNTER(&QKD_TIM, 0);
}

static uint32_t port_cycles(void) { return DWT->CYCCNT; }

static const qkd_port_t PORT = { port_send, port_mode, port_period, port_cycles };
static qkd_app_t app;

/* ---------------- Khoi tao va vong lap ---------------- */
void app_stm32_init(void)
{
    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;   /* bat bo dem chu ky DWT */
    DWT->CYCCNT = 0;
    DWT->CTRL  |= DWT_CTRL_CYCCNTENA_Msk;

    qkd_app_init(&app, &PORT);                         /* MODE_4, cho lenh RESET */
    rx_rd = 0;
    HAL_UART_Receive_DMA(&QKD_UART, rx_dma, RX_N);
    HAL_TIM_Base_Start_IT(&QKD_TIM);
}

static void poll_rx(void)
{
    uint16_t wr = (uint16_t)(RX_N - __HAL_DMA_GET_COUNTER(QKD_UART.hdmarx));
    if (wr == RX_N) wr = 0;
    if (wr == rx_rd) return;
    if (wr > rx_rd) {
        qkd_app_rx(&app, &rx_dma[rx_rd], (uint16_t)(wr - rx_rd));
    } else {                                           /* quay vong */
        qkd_app_rx(&app, &rx_dma[rx_rd], (uint16_t)(RX_N - rx_rd));
        if (wr) qkd_app_rx(&app, rx_dma, wr);
    }
    rx_rd = wr;
}

void app_stm32_loop(void)
{
    led_update();
    poll_rx();                                         /* nhan het byte truoc khi quyet dinh */
    if (tick_pending) {
        __disable_irq();
        uint16_t n = tick_pending;
        tick_pending = 0;
        __enable_irq();
        if (n > 1u) tick_overrun += (uint32_t)(n - 1u);
        HAL_GPIO_WritePin(TP_PORT, TP_PIN, GPIO_PIN_SET);    /* do bang may hien song */
        qkd_app_tick(&app);
        HAL_GPIO_WritePin(TP_PORT, TP_PIN, GPIO_PIN_RESET);
    }
#ifdef HAL_IWDG_MODULE_ENABLED
    HAL_IWDG_Refresh(&hiwdg);
#endif
}
