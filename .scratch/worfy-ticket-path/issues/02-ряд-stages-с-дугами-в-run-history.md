# 02 — Ряд Stages с дугами в Run history: Detail panel выбранного Ticket-а и вкладка Rounds

Type: task
Status: open
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 2; «Решение», пункт 5; «Решения по реализации» («Run history»); «Решения по
test-ам», Seam 3; истории 7, 10, 15; «Волны», Wave 2; [прототип](../../../docs/product/affectui/prototype-ticket-path.html),
вариант A

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- В Run history `Retries` и вкладка Rounds считают повторы работы агентов, CI и gate, а не возвраты Stage
  (`docs/features/flight-recorder.md`).
- Spans run-а уже посчитаны при открытии Run history (ADR-0092).

## Что строить

1. Ряд Stages с дугами в Detail panel выбранного Ticket-а и во вкладке Rounds: Stages в ряд с временем и попытками;
   одна дуга на пару «откуда → куда» со счётом возвратов; причины строкой под дугами. Вид — вариант A прототипа.
2. Ряд строится из уже посчитанных spans run-а через модель Ticket-а 01. Нового чтения нет.
3. Stages окрашены, как в Stepper-е; вид на токенах worfy. Stages и причины доступны screen reader-у текстом.

## Где в коде

- `src/renderer/flight-recorder/DetailPanel.tsx` — Detail panel Run history
- `src/renderer/flight-recorder/LimitsBlock.tsx` — вкладка Rounds
- `src/renderer/flight-recorder/RunHistoryView.tsx` — Run history
- `src/renderer/pipeline/Stepper.tsx` и `src/renderer/pipeline/stepper.css` — цвета Stages
- `test/unit/flight-recorder-detail.test.tsx` — component test-ы Detail panel
- `test/e2e/flight-recorder-detail.spec.ts` — e2e Detail panel

## Готово, когда

- [ ] Component test-ы: ряд Stages с дугами и счётом в Detail panel выбранного Ticket-а и во вкладке Rounds; причины
      под дугами; Ticket без возвратов — ряд без дуг.
- [ ] Test: ряд строится без нового чтения (ни git, ни `gh` при открытии ряда).
- [ ] axe без нарушений; Stages и причины есть текстом.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
