# 03 — Reader жизни Ticket-а: источники Flight Recorder и история `Status:`, кэш в памяти, опрос Ticket-ов в работе раз в 5 минут, бюджет вызовов

Type: task
Status: claimed 2026-12-04T20:42Z
Branch: worfy-ticket-path/03
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 3; «Решение», пункт 1; «Решения владельца», 2026-12-04, ответ на вопрос 1
(«Все да»); «Решено советником» («Чтение и квота GitHub»); «Решения по реализации» («Reader жизни Ticket-а»); «Решения
по test-ам», Seam 2; истории 5, 6, 12, 13, 14, 16; «Риски» (квота GitHub, main thread); «Волны», Wave 2; [записка для
Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-ticket-path.md), «Квота GitHub, Ticket 3»

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Источники пути у Flight Recorder: GitHub по ветке Ticket-а, marks file, reflog для Ticket-а без PR. Историю строки
  `Status:` из git читает Work track. Источников Work track мало: в них нет отметок, push-ей, approval и открытых PR.
- Полный путь одного Ticket-а стоит до 3 вызовов `gh` и 2 `git log`. Квота GitHub общая на всю работу worfy: PR inbox,
  CI, Flight Recorder.
- ADR-0092: шкала вычисляется при открытии, на диск ничего не пишется.

## Что строить

1. Reader жизни Ticket-а в main: GitHub по ветке Ticket-а (`<epic>/<NN>`), marks file, reflog, история строки
   `Status:`. Отдаёт события модели Ticket-а 01.
2. Кэш в памяти, пока worfy открыт; на диск ничего не пишется.
3. Ticket-ы в работе (не Queued и не Done) пересчитываются раз в 5 минут: до 30 вызовов `gh` за пересчёт, около 360 в
   час.
4. Путь Ticket-а в Done и любого другого не в работе читается по запросу (при открытии popover-а) и держится в кэше.
   Пока идёт чтение, отдаётся состояние «читается», а не пустой путь.
5. Сводка Epic-а (Ticket 06) читает через этот reader только по запросу.
6. Чтение и разбор асинхронны и не держат main thread дольше бюджета.
7. Linked machine получает путь так же, как основная машина.
8. Если reader упрётся в ADR-0092, Ticket называет это в «Итог»; Amendment оформляет Orchestrator по правилам ADR.

## Где в коде

- `src/main/flight-recorder/github.ts` — чтение GitHub у Flight Recorder
- `src/main/flight-recorder/local-verdicts.ts` — reflog и вердикты без PR
- `src/main/workflow/marks.ts` — marks file
- `src/main/work-track/ticket-status.ts` — история строки `Status:` в git
- `src/main/flight-recorder/service.ts` — сервис Flight Recorder в main
- `src/main/github/prs.ts` — вызовы `gh` для PR
- `test/contract/flight-recorder-github.test.ts` — образец contract test-а на чтение GitHub
- `test/contract/main-thread-budget.test.ts` — бюджет main thread (`test:perf`)
- новый reader и его contract test — новые файлы; PR называет их

## Готово, когда

- [ ] Contract test-ы на fake `gh` и git: число вызовов на Ticket (до 3 `gh` и 2 `git log`); кэш — второй запрос того
      же Ticket-а без вызовов; опрос только Ticket-ов в работе, раз в 5 минут; Ticket в Done — только по запросу.
- [ ] Contract test считает вызовы `gh` за час на Epic-е с 10 Ticket-ами в работе: не больше 360.
- [ ] Contract test: пока идёт чтение, reader отдаёт состояние «читается».
- [ ] Test: reader ничего не пишет ни в репозиторий проекта, ни в папку данных worfy (ADR-0005, ADR-0092).
- [ ] `pnpm test:perf` — exit 0.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
