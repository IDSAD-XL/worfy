# 01: ADR-0119 — старт окна, панель Project-а, один расчёт просьб; термины глоссария

Type: task
Status: claimed 2026-12-04T17:53Z
Branch: worfy-project-panel/01
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 01; «Решения по реализации» («ADR-0119», «Глоссарий», «Где живёт
состояние»); «Решения владельца», Q11, Q17, Q41–Q43, Q46, Q47, Q49; «Не в этом Epic-е»; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Окно worfy всегда открывается на Canvas (`src/renderer/session/navigation.ts:44`), настройки для этого нет.
- Правил «Ticket ждёт человека» два: карточка Project-а (`src/shared/ipc/project-pulse.ts:49-52`) и уведомления
  (`src/main/workflow/waits-notify.ts:51`). Ядро внимания Assistant-а считает свои item-ы
  (`src/main/assistant/core/attention-core.ts:195`).
- Решение Q6 Epic-а `worfy-acceptance` (2026-11-20): Pass и Fail во время Run-а неактивны. Ответ на Ticket группы
  Waits for you — другой случай (Q47): во время Run-а он сразу встаёт в очередь Orchestrator-а. Строка об этом в
  `.scratch/worfy-acceptance/spec.md` у Q6 уже дописана PR-ом, который завёл этот Epic.
- Последний занятый номер ADR на `25e426465` — 0118.

## Что строить

1. ADR (номер — следующий свободный при заведении; черновик называет 0119), по-русски, вторая строка «Дата: …
   Статус: принят.»:
   - старт окна на разговоре Orchestrator-а и настройка «Open worfy on» (Orchestrator по умолчанию или Canvas); смена
     Project-а вид не меняет (Q49);
   - панель Project-а только в разговоре Orchestrator-а, вкладки Work, Context, Session (Q43);
   - один расчёт просьб в main на каждый Project, источники, граница с Assistant-ом: Assistant напоминает по всем
     Project-ам, панель показывает открытое в одном; Dismiss у Assistant-а просьбу не прячет (Q41, Q42);
   - ответ на Ticket во время Run-а — в очередь Orchestrator-а, и чем он отличается от Pass и Fail (Q47; решение Q6
     Epic-а `worfy-acceptance` остаётся);
   - где живёт состояние: ширина, сложенность панели и стартовый вид — настройки Machine; «Sent» и Dismiss — папка
     данных Project-а; в репозиторий ничего не пишется.
2. Amendment ADR-0005 (собственное состояние worfy) — датированная строка: две новые записи, «Sent» ответа на Ticket и
   Dismiss остановленного Run-а, в папке данных Project-а.
3. `CONTEXT.md`: термины Project panel и Ask. Рядом — что «Needs you» панели не «Needs you now» Assistant-а, а «In work»
   панели не группа In work у Acceptance.

## Где в коде

- `docs/adr/0119-*.md` (новый; номер проверить при заведении)
- `docs/adr/0005-worfy-own-state-inventory.md`
- `CONTEXT.md`

## Готово, когда

- [ ] ADR принят по форме проекта и называет все пять решений из «Что строить», 1, со ссылками на spec.
- [ ] ADR-0005 несёт датированный Amendment о «Sent» и Dismiss.
- [ ] В `CONTEXT.md` есть Project panel и Ask, и сказано, чем Needs you и In work панели отличаются от одноимённых слов
      Assistant-а и Acceptance.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
