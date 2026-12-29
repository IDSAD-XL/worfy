# 06 — Renderer: store на каждую Session, delta стриминга по кадрам анимации, раскладка Subagent-ов только изменившейся Session

Type: task
Status: done 2026-12-02T08:22Z
PR: #2507
Branch: worfy-perf/06
Blocked by: 02
Source: [spec.md](../spec.md), «Ticket-ы», строка 6; «Решения владельца», Q1 (часть 4) и Q2 (кадр ≤ 16 ms); «Решения по
реализации» («Модули» → renderer); «Решения по test-ам», Seam 2 и Seam 3; истории 3, 17; «Волны», Wave 3

Кто: агент.

Глубина ревью: high (store, через который идут все события агентов в renderer).

## Что происходит

- Каждое `agent.event`, и каждый `delta` стриминга тоже, заменяет весь объект `logs` и копирует массив событий до
  5000 (`src/renderer/session/store.ts:127`). Просыпаются все подписчики, и `CanvasFind` тоже
  (`src/renderer/find/CanvasFind.tsx`).
- `useSubagentTrees` подписан на все `logs` (`src/renderer/claude-home/subagents.ts:288`): на каждый кусок стриминга он
  строит деревья всех Session заново. `buildSubagentNodes` заново расставляет Node-ы всех Session, с `JSON.stringify`
  на каждый Node, и публикует прямоугольники плоскостей (`src/renderer/canvas/sources/subagents.ts:351`). Это главный
  источник рывков Canvas.
- Ни main (`src/main/broadcast.ts`), ни renderer не копят `agent.event`.
- E2e Ticket-а 02 меряет кадры при стриминге; его baseline — в «Итог» Ticket-а 02.

## Что строить

1. **Store на каждую Session.** Событие одной Session меняет только её запись; подписчик другой Session не
   просыпается. Подписчики берут свою Session по id.
2. **Delta стриминга копятся до кадра анимации:** все `delta` одного кадра применяются одним обновлением store-а.
   Остальные события (конец turn-а, ошибка, вопрос, разрешение) применяются сразу, в своём порядке относительно delta.
3. **Раскладка Subagent-ов — только изменившейся Session.** Деревья и Node-ы других Session берутся из прошлого расчёта
   без копий и без `JSON.stringify`.
4. **Порядок и полнота событий те же:** Transcript, вопросы, разрешения, Context meter, Quiet turn и Find показывают
   то же, что раньше.
5. **Budget** (Q2): e2e кадров Ticket-а 02 — кадр ≤ 16 ms при стриминге на heavy-user fixture (в CI — порог из
   «Итог» Ticket-а 02). Файл `test/perf/known/06-frames-streaming.ts` удалён.

## Где в коде

- `src/renderer/session/store.ts` — store событий Session.
- `src/renderer/session/SessionView.tsx`, `src/renderer/session/Transcript.tsx`, `src/renderer/session/QuestionCard.tsx`,
  `src/renderer/session/PermissionCard.tsx`, `src/renderer/session/McpChip.tsx`,
  `src/renderer/session/SessionStateChip.tsx`, `src/renderer/session/open-requests.ts`,
  `src/renderer/session/cache-lines.ts` — подписчики store-а.
- `src/renderer/session/composer/QuietTurn.tsx`, `src/renderer/session/composer/Pickers.tsx`,
  `src/renderer/session/composer/Queue.tsx`, `src/renderer/session/composer/ContextMeter.tsx` — подписчики store-а.
- `src/renderer/canvas/nodes/SessionNode.tsx`, `src/renderer/integrations/ClaudeServers.tsx`,
  `src/renderer/find/CanvasFind.tsx` — подписчики store-а вне папки Session.
- `src/renderer/claude-home/subagents.ts` — `useSubagentTrees`.
- `src/renderer/canvas/sources/subagents.ts` — `buildSubagentNodes`.
- `test/unit/subagent-trees.test.tsx`, `test/unit/subagent-nodes.test.tsx` — test-ы деревьев и Node-ов.
- `test/unit/session-store.test.tsx` — test store-а (новый; `.tsx`, чтобы он шёл в проекте jsdom, как соседние).
- `test/unit/canvas-find-transcripts.test.tsx` — Find по live transcript-ам (новый; добавлен в раунде 2 по ревью).
- `test/unit/session-view.test.tsx` — одно ожидание кадра в test-е склейки delta (добавлено исполнителем).
- `test/perf/known/06-frames-streaming.ts` — удалить.
- `docs/features/sessions.md` — если страница описывает, как события доходят до Session view.
- Read only: `test/e2e/frame-budget.spec.ts`, `src/main/broadcast.ts`, `src/renderer/canvas/nodes/OrchestratorNode.tsx`.

## Test-ы

- Unit test store-а: событие Session A не будит подписчика Session B; 50 delta за один кадр — одно обновление; конец
  turn-а после delta применяется после них.
- Unit test деревьев: delta Session A не пересчитывает дерево и Node-ы Session B (те же объекты).
- E2e кадров Ticket-а 02.

## Готово, когда

- [ ] Unit test: событие одной Session не будит подписчиков другой Session.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-store.test.tsx` exit 0 · mac - · 1a2ed4e5e917b590cf538f4b2e92ec37e95b2470
  - evidence: review pass · PR #2507 · - - · bfc9822e5949088856ee234d45f6a2816fbdb818
- [ ] Unit test: все `delta` одного кадра анимации применяются одним обновлением; событие конца turn-а, вопрос и
      разрешение идут сразу и после delta, пришедших раньше них.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-store.test.tsx` exit 0 · mac - · 1a2ed4e5e917b590cf538f4b2e92ec37e95b2470
  - evidence: review pass · PR #2507 · - - · bfc9822e5949088856ee234d45f6a2816fbdb818
- [ ] Unit test: delta Session A оставляет деревья и Node-ы Subagent-ов Session B теми же объектами, без пересчёта.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-trees.test.tsx test/unit/subagent-nodes.test.tsx` exit 0 · mac - · 1a2ed4e5e917b590cf538f4b2e92ec37e95b2470
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-trees.test.tsx test/unit/subagent-nodes.test.tsx` exit 0 · mac - · be815ce51d296591f8d4924964b036e0a611f749
  - evidence: review pass · PR #2507 · - - · bfc9822e5949088856ee234d45f6a2816fbdb818
- [ ] Transcript, вопросы, разрешения, Context meter, Quiet turn и Find показывают то же, что раньше; их test-ы зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 67 test files of the readers, exit 0 · mac - · 1a2ed4e5e917b590cf538f4b2e92ec37e95b2470
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/canvas-find-transcripts.test.tsx` exit 0 · mac - · be815ce51d296591f8d4924964b036e0a611f749
  - evidence: review pass · PR #2507 · - - · bfc9822e5949088856ee234d45f6a2816fbdb818
- [ ] E2e кадров Ticket-а 02 на heavy-user fixture: кадр ≤ 16 ms при стриминге (в CI — порог из «Итог» Ticket-а 02);
      файл `test/perf/known/06-frames-streaming.ts` удалён; числа до и после — в «Итог».
  - evidence: review pass · PR #2507 · - - · bfc9822e5949088856ee234d45f6a2816fbdb818
- [x] (вручную) Сделай: в Stable worfy открой большой Project с несколькими Session-ами и деревьями Subagent-ов, запусти
      длинный ответ в одной Session и двигай Canvas, пока она стримит → Должно быть: Canvas двигается без рывков, текст
      ответа идёт плавно, деревья других Session не мигают.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46838486396/job/143318455013 · ci - · bfc9822e5949088856ee234d45f6a2816fbdb818

## Итог

- **Подписчики по Session** (`src/renderer/session/store.ts`). У каждой Session свой набор слушателей
  (`subscribeSessions`, `useSessions`): их зовут, только когда сменился объект лога этой Session. Объект, где лежат логи
  всех Session, остался один: `renamed` меняет две Session одним обновлением, и delta нескольких Session за кадр — тоже
  одно обновление. Прямых подписок на весь `logs` в renderer больше нет: Find на Canvas читает Session-ы своего Canvas
  (`useSessionLogsOf`), деревья Subagent-ов — свой список.
- **Delta по кадрам.** `delta` ждёт кадра анимации; куски всех Session за кадр — одно обновление. Любое другое событие той
  же Session применяется сразу, одним обновлением вместе с delta, которые пришли до него; `renamed` забирает delta обоих
  id. Скрытое или закрытое другим окно кадров не рисует, поэтому рядом с кадром стоит timer на 100 ms
  (`HOLD_DELTAS_MS`): что сработает первым, то и применяет, второе снимается. В скрытом окне Chromium может сдвинуть
  timer до секунды; в настоящем скрытом окне не измерено. Session, чей лог исчез, теряет и ждущие delta; кадр и timer
  снимаются. Предел 5000 событий считается тем же `append`. Первый `delta` Session без лога применяется сразу: он
  открывает лог, а порядок открытия решает, чьи события старше при `renamed`.
- **Деревья и Node-ы.** Session, у которой не сменились файлы и события, отдаёт прошлое дерево без просмотра событий; на
  текст `useSubagentTrees` отдаёт прежний `Map`, и компонент не рисуется. `buildSubagentNodes` хранит часть каждой
  Session: места без сдвига зависят только от неё самой, сдвиг — ещё от прямоугольников вокруг. При том же сдвиге
  Session отдаёт прежние Node-ы без `JSON.stringify`, даже когда выросло дерево соседней. Дерево без скрытых Subagent-ов
  (`visibleTree`) тоже остаётся тем же объектом.
- **Подписчики, которые не правились:** `SessionView.tsx`, `Transcript.tsx`, `QuestionCard.tsx`, `PermissionCard.tsx`,
  `McpChip.tsx`, `SessionStateChip.tsx`, `open-requests.ts`, `Pickers.tsx`, `Queue.tsx`, `ContextMeter.tsx`,
  `SessionNode.tsx`, `ClaudeServers.tsx` берут Session по id через hook-и store-а; hook-и сменились под ними.
- **`test/perf/known/06-frames-streaming.ts`** на `main` (8cfa6e832) нет, как и `test/perf/known/frames/`: Ticket 02 его
  не завёл (его «Итог»). Удалять нечего, эта часть пункта 5 верна и так.
- **Правка прежнего test-а** — одна: `test/unit/session-view.test.tsx`, «joins deltas…» читал store сразу после двух
  delta; теперь ждёт кадра. Ожидаемые события те же.
- **Проверки** (1a2ed4e5e, macOS). Сначала красные: 13 test-ов `session-store`, 2 в `subagent-trees`, 2 в
  `subagent-nodes`. После правки: 67 файлов unit и contract test-ов store-а, деревьев, Node-ов и подписчиков — exit 0
  (два запуска: 1004 и 705 test-ов); `pnpm typecheck` — exit 0; `pnpm lint` — exit 0; story-check — exit 0. Пятнадцать
  mutant-ов (слушатели чужой Session, delta сразу, событие без delta перед ним, `renamed` без delta, без timer-а, reset
  с ждущими delta, кадр не снят, первый delta, дерево на текст, шесть в раскладке и скрытых) — красные; mutant ширины
  Session Node-а сначала выжил, test исправлен.
- **Gate fast — красный**, exit 2: lint и typecheck прошли, из 23 196 test-ов упал один, по timeout-у 45 s —
  `test/contract/getting-started-state.test.ts:285` (main process; ни test, ни код под ним не импортируют renderer).
  Вероятно, нагрузка машины (load average 11–21, три исполнителя параллельно); не измерено, test не перезапускался
  (правило Wave). Решает CI.
- **67 файлов** — test-файлы, которые называют модуль store-а, деревьев, Node-ов или подписчика (на bd5492d77); команда,
  которая их печатает:

  ```
  git grep -lE "session/(store|SessionView|Transcript|QuestionCard|PermissionCard|McpChip|SessionStateChip|open-requests|cache-lines|composer/)|nodes/SessionNode|nodes/OrchestratorNode|ClaudeServers|find/|claude-home/subagents|sources/subagents|canvas/tidy|SubagentsRail|ProductSessionPanel|ExternalSessionPanel" bd5492d77 -- "test/unit/*.test.ts" "test/unit/*.test.tsx" "test/contract/*.test.ts" "test/contract/*.test.tsx" | grep -v "main-thread-budget\|transcript-index-worker"
  ```

  Два исключённых файла совпадают по имени модуля main process (`src/main/claude-home/subagents.ts`).
- **Числа кадров: источник.** Job macos-e2e на PR гоняет только spec-файлы, которые просит его diff; spec кадров
  (`test/e2e/frame-budget.spec.ts`) идёт на каждый push в `main`. Числа этого PR — из run-а 46832661572
  (`workflow_dispatch`, job full-macos, временная ветка с тем же деревом, что bd5492d77). Он может показать только границу
  200 ms: у пустого Canvas на runner-е p99 35–41 ms. Часть 16 ms не проверена до `pnpm test:frames` на настоящем экране
  или до ручного пункта.
- **Числа кадров.** До — «Итог» Ticket-а 02 (run 46738202788): streaming p95 34 ms, p99 38,5 ms, максимум 41,2 ms. После
  (run 46832661572) — streaming p95 33,4 ms, p99 35,4 ms,
  максимум 39,3 ms, медиана 17,4 ms (457 кадров за 9264 ms); пустой Canvas p99 35,2–39,3 ms, скорость машины 44,6 ms,
  обновление экрана 18,4 ms. Граница 200 ms выполнена. Для сравнения main после слияния Ticket-а 02 (run 46755502825):
  streaming p95 33,2, p99 37,3, максимум 39,7 ms, скорость 28,2 ms. Разница в пределах шума: p99 стриминга не отличить от
  p99 пустого Canvas, поэтому выигрыш Ticket-а этот runner не показывает и 16 ms не проверяет.
- **Ревью, раунд 1** (отклонено по источнику чисел кадров; поведение не менялось, `src/` не правился).
  - Test-ы: второй слушатель Session слышит после ухода первого; слушатель нескольких Session просыпается от каждой; timer
    на 100 ms не начинается заново от следующих delta; delta Session A не читает ни одного события Session B (чтения
    сосчитаны); у предела 5000 событий новый Subagent виден, хотя старый выпал и число событий то же; не изменившееся
    дерево занимает своё место; дерево уходит от Card того же размера, сдвинутой по x или по y; Node-ы висят на
    нынешнем Node-е Session; Find ищет в live transcript-ах двух Session Node-ов
    (`test/unit/canvas-find-transcripts.test.tsx`).
  - 11 mutant-ов, все красные: `listeners?.clear()`; `readers.delete` без проверки
    размера; слушать только первый id; timer заново на каждый delta; без быстрого пути `cachedTree`; сравнение числа
    событий вместо объектов; переиспользованная часть не в `taken`; без x; без y; без id Session Node-а;
    `useSessionLogsOf([])`.
  - Слушатели в `Set` на одно обновление (по желанию) не сделано: слушателя, снятого во время обхода, тогда позвали бы
    ещё раз — это другой контракт.
