# 01: ADR-0119 — старт окна, панель Project-а, один расчёт просьб; термины глоссария

Type: task
Status: done 2026-12-04T19:28Z
PR: #2608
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
  - evidence: commit pass · worfy-project-panel/01: ADR-0119 window start and Project panel, ADR-0005 amendment, glossary terms · - - · 3e1bf4e9230d35c2e37e36ce600fef28e5858313
  - evidence: commit pass · worfy-project-panel/01: review r1 fixes in ADR-0119, the ADR-0005 amendment and CONTEXT.md · - - · 677b041a7249f92ca82eb6e4fd047212704ff183
  - evidence: review pass · PR #2608 · - - · fc5572eef1481c1616876c727ff11aa71f471b4e
- [ ] ADR-0005 несёт датированный Amendment о «Sent» и Dismiss.
  - evidence: commit pass · worfy-project-panel/01: ADR-0119 window start and Project panel, ADR-0005 amendment, glossary terms · - - · 3e1bf4e9230d35c2e37e36ce600fef28e5858313
  - evidence: commit pass · worfy-project-panel/01: review r1 fixes in ADR-0119, the ADR-0005 amendment and CONTEXT.md · - - · 677b041a7249f92ca82eb6e4fd047212704ff183
  - evidence: review pass · PR #2608 · - - · fc5572eef1481c1616876c727ff11aa71f471b4e
- [ ] В `CONTEXT.md` есть Project panel и Ask, и сказано, чем Needs you и In work панели отличаются от одноимённых слов
      Assistant-а и Acceptance.
  - evidence: commit pass · worfy-project-panel/01: ADR-0119 window start and Project panel, ADR-0005 amendment, glossary terms · - - · 3e1bf4e9230d35c2e37e36ce600fef28e5858313
  - evidence: commit pass · worfy-project-panel/01: review r1 fixes in ADR-0119, the ADR-0005 amendment and CONTEXT.md · - - · 677b041a7249f92ca82eb6e4fd047212704ff183
  - evidence: review pass · PR #2608 · - - · fc5572eef1481c1616876c727ff11aa71f471b4e
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47394240505/job/145260001850 · ci - · fc5572eef1481c1616876c727ff11aa71f471b4e

## Итог

Только документы, кода нет: красного test-а и mutant-ов нет, проверять нечего, кроме ссылок и формы документов.
Номер 0119 на `69e5ff431` был свободен: preflight — «next free 0119», в открытых PR файлов в `docs/adr/` нет.

- **ADR-0119** — `docs/adr/0119-window-start-and-project-panel.md`: пять решений «Что строить», 1 (старт и «Open worfy
  on»; Project panel только у Orchestrator-а; один расчёт просьб и граница с Assistant-ом; ответ на Ticket во время
  Run-а против Pass и Fail; где живёт состояние), что не меняется (Q6 Epic-а `worfy-acceptance`, ADR-0114, ADR-0066),
  последствия и рассмотренные варианты. Ссылки — на разделы spec-а и номера Q.
- **Amendment ADR-0005 от 2026-12-04** — две записи в `<Project data folder>`: «Sent» ответа на Ticket и Dismiss
  остановленного Run-а.
- **`CONTEXT.md`, раздел App** — Project panel и Ask; там же, чем Needs you панели отличается от «Needs you now»
  Assistant-а и In work панели — от группы In work вида Acceptance.

Решено по ходу, где Ticket и spec молчат:

- Запись «Sent» хранит `Status:` и `Blocked reason:` Ticket-а в момент отправки: иначе «пока не поменялись» не с чем
  сравнить. Слов владельца в ней нет, как в `acceptance-sent.json`.
- Имена файлов двух записей ADR-0005 не называет: их выберет Ticket 04 (hub просьб), который пишет код записи
  («Что строить», 3, и его contract test).

Ревью r1 (REJECTED) исправлено: отказ Pass и Fail во время Run-а — `OWNER_CHECK_AUTOPILOT_HINT`, а не
`AUTOPILOT_RUNNING_HINT`; записи «Sent» и Dismiss строит Ticket 04, а не 07 и 08; оговорка «до Ticket-ов 05 и 06
`worfy-schedules`» убрана — источник `schedule` в ядре внимания уже есть. Ещё: убран довод «Assistant опционален»,
отказ от расчёта в renderer назван доводом ADR, а не spec-а, «Needs you now» в `CONTEXT.md` — срочные пункты.
- Расчёт просьб из ядра внимания берёт только item-ы `schedule` (Q41), остальные Attention item-ы не читает — так в ADR
  сказано прямо, чтобы граница с Assistant-ом не зависела от толкования.
- Термины — в разделе App `CONTEXT.md`, рядом с Footer и Settings: панель — часть окна, а не Session.
- Feature pages не правились: поведение пока не изменилось, страницы — Ticket 12.
