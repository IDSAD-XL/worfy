# 216 — Подписка на Subagent-ы длинной Session блокирует главный поток на ~0,8 s каждые ~2 s: ввод и прокрутка статтерят

Type: bug
Status: done 2026-12-05T21:53Z
PR: #2700
Blocked by: —
Source: жалоба владельца 2026-12-05 («интерфейс сильно лагает, особенно при скролле в сайдбаре и при вводе текста»);
журнал блокировок главного потока worfy (`diagnostics/main-thread.log` в папке данных) на 0.4.0+3a285f0.

Кто: агент. Глубина review — `medium`.

## Что происходит

- В журнале блокировок главного потока с 2026-12-05 ~17:00Z — 1300+ строк `claudeHome.watchSubagents` по 760–830 ms,
  одна каждые ~2 s. До этого строк этого канала почти нет.
- Главный процесс Electron держит UI-поток окна: пока он занят, окно не получает ни клавиш, ни прокрутки. Отсюда статтер
  при вводе и при скролле сайдбара.
- Открыт вид Session Orchestrator-а, который работает с утра: transcript ~250 MB, папка `subagents/` — ~2400 файлов.
  Session пишет transcript каждые несколько секунд, и на каждую запись push `claudeHome.watchSubagents`
  (`src/main/ipc/claude-home.ts`, `subagentsPush`) заново собирает и отсылает весь ответ: `SubagentReader.session`
  (`src/main/claude-home/subagents.ts`), маскирование `maskedSubagents`, сериализация в IPC.
- Какая часть из трёх стоит дорого, не измерено.

## Что строить

1. Сначала измерить: fixture Session с ~2400 Subagent-ами и длинным transcript-ом (сгенерированный, без настоящих
   данных), время каждой части одного чтения push-а — индекс файлов, маскирование, сборка и отправка ответа. Числа — в
   «Итог».
2. Убрать работу, которая повторяется без изменений: повторное чтение после записи одного файла не перечитывает,
   не маскирует и не пересылает то, что не изменилось (кэш по файлу, или push только изменившихся Subagent-ов, или
   ответ, собранный один раз на изменение, — выбор в «Итог»).
3. Одно чтение push-а на такой fixture держит главный поток не дольше бюджета ADR-0116 (50 ms на задачу главного
   потока); если целиком не укладывается — работа делится на части или уходит из главного потока.
4. Дерево Subagent-ов на Canvas и в rail вида Session показывает то же, что раньше.

## Где в коде

- `src/main/ipc/claude-home.ts` — `subagentsPush`, `subagentsOf`
- `src/main/claude-home/subagents.ts`, `src/main/claude-home/` (индекс Subagent-ов)
- `src/main/push/handlers.ts` — `pushHandlers`
- `src/renderer/claude-home/subagents.ts` — если меняется форма push-а
- `test/unit/`, `test/contract/` — test-ы этих модулей; heavy-user fixture и `pnpm test:perf` из ADR-0116 — сценарий с длинной Session

## Готово, когда

- [ ] Измерение до правки: время одного чтения push-а на fixture ~2400 Subagent-ов по частям — в «Итог».
  - evidence: test-run pass · `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t "Subagents push of a long Session"` exit 0; parts and bytes sent to the window before and after in the result section · mac - · bf646f221ff083184e0be2b9e6e3c623eee41c40
  - evidence: review pass · PR #2700 · - - · 5875bb5bdde91ed1ddec84833953261dd04883dc
- [ ] Test: повторное чтение после записи одного файла Session на этой fixture укладывается в 50 ms главного потока
      (или работа вне главного потока), красный до правки.
  - evidence: test-run pass · `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t "Subagents push of a long Session"` exit 0 (red before the fix: exit 1, best of 3 runs 64.3 ms over 50 ms) · mac - · bf646f221ff083184e0be2b9e6e3c623eee41c40
  - evidence: review pass · PR #2700 · - - · 5875bb5bdde91ed1ddec84833953261dd04883dc
- [ ] Test: дерево Subagent-ов после записи одного Subagent-а то же, что при чтении с нуля.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/subagents-tree-patch.test.ts` exit 0 · mac - · bf646f221ff083184e0be2b9e6e3c623eee41c40
  - evidence: review pass · PR #2700 · - - · 5875bb5bdde91ed1ddec84833953261dd04883dc
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47566492814/job/145824043071 · ci - · 5875bb5bdde91ed1ddec84833953261dd04883dc

## Итог

**Fixture.** `test/contract/perf/long-session.ts` пишет во временную папку test-а сгенерированную Session: 2400
Subagent-ов (5 идущих), у каждого вызов Agent, запуск и task-notification в transcript-е, `agent-<id>.jsonl` и
`agent-<id>.meta.json`; отчёты и последние ответы — 12–30 тысяч символов по-русски. Это больше настоящих отчётов: с
отчётами в 3–7 тысяч символов одно чтение до правки держало главный поток 29–58 ms, у самого предела, и test не был бы
красным до правки на быстрой машине (в приложении — 760–830 ms). Transcript — 99,7 MB (8 MB начала из
`test/big-transcript.ts` плюс вызовы Agent и task-notification-ы), `subagents/` — 124,5 MB. Ответ `claudeHome.subagents`
для окна — 9595 сигналов и 2400 файлов, 40,9 MB после сериализации. Настоящих данных нет.

**Замер до правки** (Mac, скорость машины 10,4–10,8 ms по `machineSpeedMs`; index — в worker-е, как в приложении; окно
сериализует то, что ему послано, как IPC Electron). Части одного чтения push-а, время главного потока:
- индекс: приём ответа worker-а (весь ответ, 2400 файлов) — 30–47 ms, из них сборка мусора 14–21 ms;
- обрезка под лимиты для окна (`cutToLimits`) — 13–18 ms;
- сравнение с прошлым ответом в scheduler-е (`isDeepStrictEqual`) — 6–9 ms;
- сборка и отправка ответа окну (сериализация 40,9 MB) — 14–16 ms.

Всё это — одна задача главного потока: самый длинный блок на одно чтение — 60–64 ms после записи transcript-а Session
(ничего не изменилось, отправки нет) и 70–91 ms после записи одного идущего Subagent-а. Budget test того же сценария
(`measureBlocks`, разрешение 10 ms): 38,6–73,2 и 42,7–68,9 ms, лучший из трёх прогонов 64,3 ms — красный при пределе 50 ms.

**Правка — кэш по файлу и push только изменившихся Subagent-ов окну.** Форма ответа для Linked machine не меняется.
- Индекс (`src/main/usage/transcript-index/agents.ts`) делает файл Subagent-а заново, только когда изменилась запись
  его meta или transcript-а (`once`, ключ — gen записей), и agent-а workflow run-а — только при изменении journal-а
  (`inRuns`). Дерево, где все сигналы и файлы — те же объекты, сохраняет свою версию: запись transcript-а Session без
  нового сигнала не даёт нового ответа. На вопрос с прошлой версией индекс отвечает patch-ем: изменившиеся элементы
  целиком, остальные — номером в копии спрашивающего (`patchOf`).
- Main (`KnownTrees`, `src/main/claude-home/subagents.ts`) собирает дерево из своей копии и patch-а: неизменившиеся
  Subagent-ы — те же объекты. Patch против другой версии или с номером вне копии не принимается — спрашивается всё
  дерево.
- `claudeHome.subagents` для окна обрезает каждый сигнал и файл один раз, по объекту (`cutEach`,
  `src/main/ipc/claude-home.ts`); ответ держит прошлые объекты везде, кроме изменившегося, и `isDeepStrictEqual`
  scheduler-а проходит их сравнением ссылок.
- Окну этой машины push шлёт только то, что изменилось с ответа, который у окна уже есть. Scheduler
  (`src/main/push/scheduler.ts`) помнит для каждого подписчика последнее отданное ему update (ответом на `watch…` или
  отправкой) и передаёт его отправке. `pushHandlers` (`src/main/push/handlers.ts`) шлёт окну `{version, since, patch}`:
  изменившиеся сигналы и файлы целиком, остальные номером (тот же `patchOf`, теперь в `src/shared/push.ts`), прочие
  поля ответа целиком. Renderer (`src/renderer/push.ts`, `patched` в `src/renderer/claude-home/subagents.ts`) собирает
  новый ответ из своего; если у него другая версия или номер вне ответа — подписывается заново и получает ответ
  целиком. Весь ответ уходит на первый `watch…`, после ошибки и когда неизвестно, что есть у окна. Linked machine
  получает весь ответ, как раньше: у его соединения свой предел (LINK_MAX_PAYLOAD), и общий путь там не тривиален.

**Замер после правки**, та же fixture и машина: приём ответа индекса — 0,9–1,2 ms; чтение после записи transcript-а
Session — самый длинный блок 4,6–8,2 ms (по budget test-у 1,3–2,3 ms), ничего не отправляется. После записи одного
Subagent-а с кэшем по файлу, но с ответом окну целиком — 18–30 ms (по budget test-у 19,3–24,4 ms), из них около 14 ms —
сериализация ответа окну; с patch-ем окну — 6 ms по budget test-у.

**Размер посланного окну на одно изменение** (budget test, `v8.serialize` посланного): до правки — весь ответ,
40 851 919 байт; после — patch, 75 144 байт после записи одного идущего Subagent-а (0,18 % всего ответа). После записи
transcript-а Session без нового сигнала окну не посылается ничего.

**Что осталось.** Ответ Linked machine маскируется и режется целиком на каждое чтение и уходит целиком, как раньше: кэш
маскирования зависит от таблицы Session, это не трогал. Почему в приложении было 760–830 ms при 60–90 ms на fixture,
замер не показывает: вероятно, больший объём данных, IPC Electron и сборка мусора большой кучи main; правка убирает
приём, обрезку, сравнение и отправку всего дерева на каждую запись.

Test-ы: `test/contract/main-thread-budget.test.ts`, «the Subagents push of a long Session» (CI на Linux и `pnpm test:perf`),
и `test/contract/subagents-tree-patch.test.ts` — patch индекса, обрезка для окна, дерево после каждого вида записи против
чтения с нуля и patch-и окну через настоящий scheduler: меньше 1 % ответа, ничего после записи одной Session, ответ из
patch-ей равен ответу с нуля (везде). `test/contract/transcript-index-failed-reads.test.ts` собирает patch так же, как
`KnownTrees`; `test/unit/push-scheduler.test.ts` и `test/unit/pushed-channel.test.tsx` — `given` scheduler-а и patch в
renderer-е.
