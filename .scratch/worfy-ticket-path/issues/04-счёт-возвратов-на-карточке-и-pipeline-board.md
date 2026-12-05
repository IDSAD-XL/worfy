# 04 — Счёт возвратов: `↺N` на карточке Ticket-а и `Rework ×N` на Pipeline board

Type: task
Status: done 2026-12-05T05:53Z
PR: #2637
Branch: worfy-ticket-path/04
Blocked by: 01, 03
Source: [spec.md](../spec.md), «Ticket-ы», 4; «Решение», пункт 2; «Решения по реализации» («Карточка»); «Решения по
test-ам», Seam 3; истории 1, 9, 15; «Волны», Wave 3; [записка для
Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-ticket-path.md), «Карточка, Ticket 4»

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Карточка показывает текущую Stage и флаг `↺` без счёта (`src/renderer/pipeline/Stepper.tsx`). В модели только
  `rework: boolean` (`src/shared/workflow/pipeline.ts`).
- Высоту карточки считает `src/renderer/canvas/ticket-card.ts`, функция `stepperHeight`: ширина флага `↺` без числа.
- Pipeline board показывает `Rework` без счёта (`src/renderer/pipeline/PipelineBoard.tsx`).

## Что строить

1. Флаг `↺` на карточке становится `↺N`, где N — число возвратов из пути (Ticket 01) по данным reader-а (Ticket 03).
2. На Pipeline board — `Rework ×N`.
3. `stepperHeight` учитывает ширину числа в `↺N`.
4. Пока reader не прочёл путь, карточка показывает `↺`, как сейчас.
5. Подпись для screen reader-а называет число возвратов словами.

## Где в коде

- `src/renderer/pipeline/Stepper.tsx` — флаг `↺`
- `src/renderer/canvas/ticket-card.ts` — `stepperHeight`, ширина флага
- `src/renderer/pipeline/PipelineBoard.tsx` — `Rework` на Pipeline board
- `src/shared/workflow/pipeline.ts` — `rework`
- `test/unit/ticket-card.test.tsx`, `test/unit/pipeline-board.test.tsx` — component test-ы

## Готово, когда

- [ ] Component test-ы: `↺N` на карточке с числом возвратов; `Rework ×N` на Pipeline board; до чтения пути — `↺`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-card.test.tsx test/unit/epic-layout.test.ts test/unit/epic-canvas.test.tsx test/unit/epics-ui.test.tsx test/unit/epic-node-memo.test.tsx test/unit/ticket-path.test.ts test/unit/pipeline-board.test.tsx test/unit/ticket-stepper.test.tsx test/unit/epic-returns.test.ts test/unit/epic-returns-action.test.tsx test/contract/ticket-path-ipc.test.ts test/contract/ticket-path-reader.test.ts test/contract/epic-returns.test.ts test/contract/flight-recorder-night-returns.test.ts test/contract/main-thread-budget.test.ts` exit 0 · mac - · a67bf697f0b5acaa0bfb1bfe95ba405abf12bd1a
  - evidence: review pass · PR #2637 · - - · b8a707a7742deb1d34362f940f739d07b9c0cb5c
- [ ] Test высоты: карточка с `↺12` не обрезает флаг и не меняет высоту у Ticket-а без возвратов.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-card.test.tsx test/unit/epic-layout.test.ts test/unit/epic-canvas.test.tsx test/unit/epics-ui.test.tsx test/unit/epic-node-memo.test.tsx test/unit/ticket-path.test.ts test/unit/pipeline-board.test.tsx test/unit/ticket-stepper.test.tsx test/unit/epic-returns.test.ts test/unit/epic-returns-action.test.tsx test/contract/ticket-path-ipc.test.ts test/contract/ticket-path-reader.test.ts test/contract/epic-returns.test.ts test/contract/flight-recorder-night-returns.test.ts test/contract/main-thread-budget.test.ts` exit 0 · mac - · a67bf697f0b5acaa0bfb1bfe95ba405abf12bd1a
  - evidence: review pass · PR #2637 · - - · b8a707a7742deb1d34362f940f739d07b9c0cb5c
- [ ] axe без нарушений; число возвратов есть в подписи.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-card.test.tsx test/unit/epic-layout.test.ts test/unit/epic-canvas.test.tsx test/unit/epics-ui.test.tsx test/unit/epic-node-memo.test.tsx test/unit/ticket-path.test.ts test/unit/pipeline-board.test.tsx test/unit/ticket-stepper.test.tsx test/unit/epic-returns.test.ts test/unit/epic-returns-action.test.tsx test/contract/ticket-path-ipc.test.ts test/contract/ticket-path-reader.test.ts test/contract/epic-returns.test.ts test/contract/flight-recorder-night-returns.test.ts test/contract/main-thread-budget.test.ts` exit 0 · mac - · a67bf697f0b5acaa0bfb1bfe95ba405abf12bd1a
  - evidence: review pass · PR #2637 · - - · b8a707a7742deb1d34362f940f739d07b9c0cb5c
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint && pnpm typecheck` exit 0 · mac - · a67bf697f0b5acaa0bfb1bfe95ba405abf12bd1a
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47464804541/job/145511832889 · ci - · b8a707a7742deb1d34362f940f739d07b9c0cb5c

## Итог

Счёт возвратов берётся из reader-а Ticket-а 03 через новый hook `useTicketReturns`
(`src/renderer/pipeline/useTicketReturns.ts`):

- Первый вид Project-а (Canvas — `useEpicNodes` и `TicketNode`, Pipeline board) открывает Project каналом
  `ticketPath.open` (`useTicketReturns.ts:68`) и слушает `ticketPath.changed` только своего Project-а
  (`useTicketReturns.ts:59`); последний ушедший закрывает его `ticketPath.close` (`useTicketReturns.ts:80`). Так main
  опрашивает Ticket-ы в работе раз в 5 минут в бюджете `gh` reader-а. `ticketPath.get` по Ticket-у hook не вызывает:
  такое чтение шло бы мимо бюджета опроса.
- `open` и `close` одного Project-а уходят по очереди, каждый после ответа main на предыдущий (`send`,
  `useTicketReturns.ts:87`): `close`, пришедший, пока main ещё создаёт reader, не нашёл бы что остановить, и опрос
  жил бы до закрытия окна.
- В копии окна — `returnCount` каждого прочитанного пути по ключу `<epic>/<num>`. `reading` ничего не меняет, `failed`
  убирает счёт (`useTicketReturns.ts:35`, `useTicketReturns.ts:39`): карточка снова показывает то, что говорит Stage.
- Счёт Project-а остаётся в памяти окна и после ухода последнего вида (`useTicketReturns.ts:67`). Reader снова
  опрашивает Project, открытый повторно, только через 5 минут после прошлого опроса и до того ничего не шлёт; без этого
  Project, показанный снова, до 5 минут показывал бы `↺` вместо `↺N`, а высоты карточек прыгали бы.
- Stepper (`Stepper.tsx:189`): при возвратах флаг `↺N` на любой Stage, подпись для screen reader-а и tooltip —
  «N returns to an earlier Stage» («1 return …» для одного); в общем tooltip Stepper-а — «N returns». Пока путь не
  прочитан — `↺`, как раньше, только при `rework` Stage.
- Pipeline board (`PipelineBoard.tsx:138`): `Rework ×N`, подпись «Rework, N returns to an earlier Stage».
- Высота карточки (`ticket-card.ts:306`–`308`): ширина флага считается по тексту `↺N`; Ticket без возвратов
  (`returns` 0 или нет) считается как раньше. Счёт доходит до высоты через `CardContext.returns`
  (`epic-layout.ts:167`, `epic-layout.ts:295`) из `useEpicNodes` (`epics.ts:810`). Счёт входит и в `cardsKey`
  (`epics.ts:434`): без него кэш frame-а Epic-а не перестраивался, и Node карточки не рос, когда приходил счёт.
- Ветка перенесена на main со строкой статуса агента на карточке (worfy-agent-activity 06): `CardContext`, `cardHeights`,
  `cardsKey` и контекст карточек в `useEpicNodes` несут и `agentLines`, и `returns`; строка агента — отдельное слагаемое
  `AGENT_LINE` высоты, `↺N` меняет только ширину флага Stepper-а. Без возвратов (`returns` 0 или нет) высота та же, что
  на main, поэтому ожидание `ship-ticket.spec.ts` (frame вырос ровно на `AGENT_LINE`) держится: в его fixture у Ticket-а
  нет возвратов. Без любого из двух в `cardsKey` падает свой test (`pipeline-board.test.tsx:1112`,
  `ticket-card.test.tsx:674`). Сводка возвратов Epic-а (`readEpic`, Ticket 06) у Project-а над несколькими
  репозиториями тоже не ищет PR в его корне (`test/contract/epic-returns.test.ts:200`).
- axe проверяется в component test-ах: `test/unit/jsdom-axe.tsx` берёт axe-core через `@axe-core/playwright` (своей
  зависимости у проекта нет), все правила по умолчанию, кроме контраста цветов: jsdom ничего не рисует.
- Feature page `docs/features/workflow.md`, таблица флагов: строка Returns. Русский перевод — Ticket 07.

CI на PR (Windows e2e) показал два следствия того, что Canvas теперь открывает Project для reader-а:

- У Project-а над несколькими репозиториями reader запускал `gh` в его корне — папке, которая хранит репозитории и
  сама репозиторием не является (`silent-project.spec.ts`: «gh только в двух репозиториях»). Теперь reader у такого
  Project-а не читает ни GitHub, ни marks, ни reflog: путь строится по истории строки `Status:`, в `problems` —
  `SEVERAL_REPOS` (`src/main/flight-recorder/ticket-path-reader.ts`, опция `severalRepos`; в app — `repos` из layout
  Project-а, `src/main/ipc/ticket-path.ts`). Чтение каждого репозитория Ticket-а — вне этого Ticket-а. Порог —
  функция `severalRepos` (`src/main/ipc/ticket-path.ts`): больше одного репозитория; Project без названных
  репозиториев и Project с одним читают GitHub, как раньше. Test на 0, 1 и 2 репозитория — в
  `test/contract/ticket-path-ipc.test.ts`; mutant `>= 1` его роняет.
- `checks-badges.spec.ts` проверял «ничего не записано» как «gh вызывался только с `pr list`». Reader законно читает и
  `run list --branch`; проверка теперь требует оба чтения (`run list --branch` ждёт: reader опрашивает Project при
  открытии, после чтения badge-ей) и по-прежнему падает на любой другой вызов `gh`.
  `flight-recorder-detail.spec.ts` не менялся: он считает `pr list --head … --limit 10`, такие же, как у reader-а, но
  reader опрашивает только при открытии Project-а и раз в 5 минут, а оба подсчёта идут позже и короче; в том же CI
  run этот spec прошёл.

Файлы вне «Где в коде», без которых счёт не доходит до карточки и board: `src/renderer/pipeline/useTicketReturns.ts`
(новый), `src/renderer/canvas/nodes/TicketNode.tsx`, `src/renderer/canvas/sources/epics.ts`,
`src/renderer/canvas/epic-layout.ts`, `test/unit/jsdom-axe.tsx` (новый), `docs/features/workflow.md`.
`src/shared/workflow/pipeline.ts` не менялся: счёт приходит из пути, а `rework` Stage остаётся флагом, по которому
карточка показывает `↺` до чтения пути.

Выбор, где Ticket молчит:

- `↺N` и `Rework ×N` видны на любой Stage, не только на Implementing, как в прототипе (`↺1` у карточки на третьей Stage,
  `Rework ×3` на Human review). Ticket с возвратами, который сейчас не в rework, тоже показывает счёт.
- Ticket, ушедший в Done, сохраняет последний пришедший счёт, пока окно открыто; reader его больше не опрашивает.
- Новое окно, открывшее Project в пределах 5 минут после прошлого опроса (другим окном), получает счёт со следующим
  опросом: до него — `↺` по Stage. Окно, которое уже получало счёт, держит его, даже если Project скрывали. Цена
  другого пути — `ticketPath.get` на каждую карточку: для пути, уже прочитанного reader-ом, он `gh` не вызывает, но для
  непрочитанного читает вне бюджета опроса.
- «Число словами» — подпись с числом и словом: «3 returns to an earlier Stage»; число цифрами, без прописи.
