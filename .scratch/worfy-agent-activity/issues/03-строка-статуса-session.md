# 03 — Строка статуса в Session view и на Session Node у каждой Session, Claude Code и Codex

Type: task
Status: done 2026-12-05T00:56Z
PR: #2632
Blocked by: 02
Source: [spec.md](../spec.md), «Ticket-ы», 3; «Решение», пункт 1; «Решения по test-ам», Seam 3; истории 1, 2, 3, 9, 10,
20, 21; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Session view во время хода показывает chip `busy`, после 10 минут без признаков жизни — `busy · quiet N min`
  (`docs/features/sessions.md`). Строка статуса есть только у Product Session.
- На Canvas у Session Node во время хода последний текст или `Working…` (`src/renderer/canvas/nodes/SessionNode.tsx`).

## Что строить

1. Пока идёт ход, строка статуса из модуля Ticket-а 02 стоит в конце transcript-а в Session view — у каждой Session,
   Claude Code и Codex.
2. На Session Node строка заменяет `Working…`. Строка короткая и обрезается по ширине Node.
3. Когда ход кончился, строки нет, и Session view и Node выглядят как сейчас.
4. Product Session: её строка и Live summary остаются как сейчас; второй строки у неё нет.

## Где в коде

- `src/renderer/session/Transcript.tsx` — конец transcript-а и строка статуса Product Session
- `src/renderer/canvas/nodes/SessionNode.tsx` — `Working…` на Session Node
- `src/renderer/canvas/overlays/SessionNodes.tsx` — Session Node-ы на Canvas
- `test/unit/session-nodes.test.tsx`, `test/unit/session-node-product.test.tsx` — component test-ы Session Node
- `test/e2e/session-view.spec.ts` — e2e Session view

## Готово, когда

- [ ] Component test: во время хода в Session view в конце transcript-а стоит строка статуса со временем шага; после
      конца хода строки нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-status-line.test.tsx` exit 0 (end of the transcript: line with the step time, Thinking…, Waiting for your permission; none once the turn ended) · mac - · e985232de
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <52 unit files of the touched modules>` exit 0 (after the rebase onto main, 1471 tests) · mac - · 46577885a
  - evidence: review pass · PR #2632 · - - · c1b2414bebe2c1d7648298857dee72ef038fd127
- [ ] Component test: Session Node показывает строку статуса вместо `Working…`; длинная строка обрезается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-product.test.tsx` exit 0 (describe «the status line of a running Session on its Node»: in place of Working…, cut to 48 and to the Node width) · mac - · e985232de
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-product.test.tsx` exit 0 (review r1: a window opened during a wait reads Waiting for your permission with no time; line above the answer; room kept under the line) · mac - · 46577885a
  - evidence: review pass · PR #2632 · - - · c1b2414bebe2c1d7648298857dee72ef038fd127
- [ ] Codex Session показывает строку по тем же правилам (test на событиях Codex).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-status-line.test.tsx test/unit/session-node-product.test.tsx` exit 0 (Codex commandExecution and fileChange items in the Session view and on the Node) · mac - · e985232de
  - evidence: review pass · PR #2632 · - - · c1b2414bebe2c1d7648298857dee72ef038fd127
- [ ] Product Session выглядит как до Ticket-а: одна строка статуса и Live summary.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-status-line.test.tsx test/unit/product-transcript.test.tsx test/unit/advisor-status.test.tsx` exit 0 (one product-status line and Live summary, no session-status-line) · mac - · e985232de
  - evidence: review pass · PR #2632 · - - · c1b2414bebe2c1d7648298857dee72ef038fd127
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47437411749/job/145416471608 · ci - · c1b2414bebe2c1d7648298857dee72ef038fd127

## Итог

Пока идёт ход Session, которую держит worfy, одна строка говорит, что агент делает сейчас и сколько идёт шаг:
`Reading notes.md · 12 s`, потом `· 6 min`. Это строка главного потока модуля Ticket-а 02 (`agent-status.ts`) — та же
функция `advisorLine`, что у Product Session: `Thinking…`, пока у хода нет шага. Вид и время — компонент Ticket-а 04
`SubagentStatusLine.tsx` и общий таймер окна; своего компонента и таймера Ticket не заводит. Строка стоит в двух
местах:

- **Session view** — последняя строка transcript-а, после всех строк (`Transcript.tsx`, `session-status-line`). Только у
  live Session: transcript из файла (Session вне worfy) строки не получает.
- **Session Node** — под строкой Vendor-а, на месте `Working…` (`SessionNode.tsx`, `session-node-line`). Одна строка,
  обрезана по ширине Node-а с многоточием, текст целиком в tooltip; аргумент команды по правилам модуля уже обрезан до
  48 знаков.

Ход кончился — строки нет, Session view и Node выглядят как до Ticket-а. Codex Session получает строку из своих
`commandExecution`, `fileChange`, `mcpToolCall` по тем же правилам. Product Session в Session view показывает только
свою строку и Live summary, второй строки нет.

Test-ы: `test/unit/session-status-line.test.tsx` (новый, Session view, 6 test-ов) и блок «the status line of a running
Session on its Node» в `test/unit/session-node-product.test.tsx` (5 test-ов). До правки красные 3 из 5 первых test-ов
Session view (зелёные два держат прежний вид: Session без хода вместе с transcript-ом из файла и Product Session) и все 5 test-ов
Node-а. Test ожидания permission в Session view написан после правки. Review r1: ещё два test-а Node-а — окно открыто во
время ожидания (пустой store, `needs_permission`) и место под строкой без ответа; до правки оба красные; test длинной
строки теперь проверяет, что строка стоит над ответом. Четыре mutant-а правки, каждый красный: нет строки ожидания без
события; строка без времени и при известном request-е; место под строкой с текстом `Working…`; строка под ответом.
Шесть mutant-ов первого раунда, каждый роняет test:
у Product Session вторая строка; ход в `needs_permission` без строки в Session view; строка в конце не стоит (первой
строкой log-а); строка Node-а переживает конец хода; на Node только `busy`, без `needs_permission`; `Working…`
остаётся рядом со строкой.

Решено по ходу, где Ticket молчит:

- **Node с последним ответом.** Ticket говорит «строка заменяет `Working…`», но `Working…` виден только у Node-а без
  ответа, а со второго хода ответ есть всегда. Поэтому строка стоит во время хода у любого Node-а: без ответа — на
  месте `Working…`, с ответом — над ним, ответ остаётся.
- **Ожидание permission request-а и вопроса** (история 9). Main в это время говорит `needs_permission`, а не `busy`.
  Строка остаётся и пишет `Waiting for your permission` или `Waiting for your answer` со временем от request-а; текст
  и время — из события открытого request-а. Есть ли строка, Node решает по состоянию main (`busy` или
  `needs_permission`), Session view — по `working` или открытому request-у в событиях: `SessionView.tsx` передаёт
  `working` только в `busy` (так показывается строка Product Session), и этот файл не в «Где в коде».
- **Окно открыто во время ожидания** (review r1). В store такого окна нет события request-а: открытые request-ы
  загружает только Session view (`open-requests.ts`). Тогда Node при `needs_permission` пишет `Waiting for your
  permission` без времени — когда спросили, неизвестно. Вопрос от permission request-а состояние main не отличает,
  поэтому текст всегда о permission. Следующее событие хода снова даёт обычную строку.
- **Место под строкой.** Во время хода без ответа Node оставляет пустое место `Working…` под строкой, чтобы строка
  ошибки и badges не прыгали (review r1, low).
- **Product Session на Canvas.** Её Node получает ту же одну строку, что любой Session Node: пункт 4 говорит о её
  строке и Live summary в Session view, на Node у неё строки не было.
- **Test-ы.** Test-ы Session view — в новом файле `test/unit/session-status-line.test.tsx`: в «Где в коде» нет test-а
  `Transcript.tsx`. Test-ы Node-а — в `session-node-product.test.tsx`, где уже есть mount Session Node с видом main;
  `session-nodes.test.tsx` проверяет план Node-ов и Node не рисует. e2e (`test/e2e/session-view.spec.ts`) не писался:
  «Готово, когда» его не требует, e2e Epic-а — Seam 4.
- **Feature page:** `docs/features/sessions.md`, раздел Session, «Status line», и строка в Implementation. Русский
  перевод не правился (ADR-0088).

Не проверено: `pnpm test` целиком и `ci-ok` (пункт 5) — по брифу полный набор гонит CI; gate fast не запускался (Mac
занят eval-ом). Как строка выглядит в приложении, не смотрелось: приложение не запускалось.
