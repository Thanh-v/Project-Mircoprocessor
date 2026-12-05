/* board.h - Chon kit va chan. Mac dinh: NUCLEO-F411RE.
 * Black Pill (STM32F411CEU6): them  #define BOARD_BLACKPILL  vao Project > Properties >
 * C/C++ Build > Settings > MCU GCC Compiler > Preprocessor. */
#ifndef BOARD_H
#define BOARD_H
#include "main.h"

#ifndef BOARD_BLACKPILL
/* ---- NUCLEO-F411RE: USART2 (PA2/PA3) di qua ST-LINK thanh cong COM ao ---- */
#define QKD_UART        huart2
#define QKD_UART_INST   USART2
/* Module den giao thong 3 LED: Xanh=A1(PA1), Vang=A2(PA4), Do=A3(PB0), GND chung */
#define LED_PORTS  { GPIOA, GPIOA, GPIOB }
#define LED_PINS   { GPIO_PIN_1, GPIO_PIN_4, GPIO_PIN_0 }
/* chan do thoi gian bang may hien song / logic analyzer: LD2 (PA5, chan D13) */
#define TP_PORT    GPIOA
#define TP_PIN     GPIO_PIN_5
#else
/* ---- Black Pill: USART1 (PA9 TX, PA10 RX) qua module CP2102 ---- */
#define QKD_UART        huart1
#define QKD_UART_INST   USART1
#define LED_PORTS  { GPIOB, GPIOB, GPIOB }
#define LED_PINS   { GPIO_PIN_12, GPIO_PIN_13, GPIO_PIN_14 }
#define TP_PORT    GPIOB
#define TP_PIN     GPIO_PIN_10
#endif

#define QKD_TIM         htim2          /* TIM2: PSC = 9999 -> 10 kHz, ARR = 10*Tc - 1 */
#endif
