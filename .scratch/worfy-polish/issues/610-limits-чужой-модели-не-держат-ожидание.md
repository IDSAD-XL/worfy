# 610: Limits другой модели или другого Vendor-а не держат Session

Type: task
Status: open
Blocked by: None — can start immediately
Source: остатки worfy-polish 603 и 601 (review)

Кто: агент. Глубина review — `high`. Номера строк — по веткам Wave 67 (batch 69), места искать по словам.

## Что получает человек

Orchestrator просыпается и продолжает работу, когда его собственный лимит свободен, даже если исчерпан лимит другой модели или Claude, а сам он работает на Codex. Причина ожидания называет верное время.

## Что строить

1. `src/main/agent/limits-gate.ts`: неделя, которую отказали **любой** модели, держит пробуждение Orchestrator-а, работающего на другой. Держать только по окнам его модели и его Vendor-а, как это делает `limits-wait.ts` после 603.
2. `src/main/assistant/actions/app.ts` и закрытый список действий Assistant-а: для Orchestrator-а на Codex читаются Limits Claude. Брать Limits его Vendor-а; неизвестны — не держать.
3. `src/main/assistant/session/trouble.ts:60`: причина может назвать время сброса недели чужой модели.
4. `src/main/agent/limits-wait.ts:308`: у ожидания, восстановленного после перезапуска, нет `triedAt`; первая попытка идёт сразу. Хранить время последней попытки в записи ожидания.
5. `src/main/agent/limits.ts:167`: слово о свободном месте теряется, когда status line рисует прежнюю долю снова. Помнить время последнего живого слова.
6. `src/main/agent/no-answer.ts`, `command-request.ts`: время хранится строкой в поясе Machine; на Linked machine в другом поясе оно неверно. Передавать момент, а писать его там, где показывают.
7. `test/unit/continue-countdown.test.tsx:163` красный со второго повтора: меньшая revision во втором повторе.

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему, и код не меняется.

## Где в коде

- места из списка; `src/main/autopilot/resume-at.ts` — только читать, если правка там не нужна
- `docs/features/transcripts-and-usage.md`, `assistant.md` и русские страницы, если меняется сказанное там

## Готово, когда

- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
