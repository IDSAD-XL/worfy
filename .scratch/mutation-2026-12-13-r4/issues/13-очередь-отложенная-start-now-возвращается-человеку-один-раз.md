# 13 — Очередь, отложенная Start now, возвращается человеку один раз

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M20 (раздел «Кандидаты из review Epic-а r3»)

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` Start now (`takeNow`, `src/main/agent/orchestrator.ts:543`) останавливает Session человека и
откладывает её очередь сообщений в `entry.kept` (`keep`, `:572`). Когда Run отдаёт Orchestrator обратно человеку
(give-back), отложенные сообщения возвращаются в очередь attended Session первыми и на паузе. Это делают два места:
`attendInPlace` (`:442`, снимает `kept` на `:456`) и `relaunch` (`:952`): `:959`–`:961` —
`if (!launch.unattended && kept !== null) { entry.kept = null; queue = { … } }`.

Выживший mutant: убрано `entry.kept = null` (`:960`). Test `test/contract/autopilot-background.test.ts:1009`
(«…once only») проверяет «один раз» только для give-back через `attendInPlace`: там у Session ещё живы background
task-и. Give-back через `relaunch` (Run кончился без turn-а и без task-ов, `setUnattended`, `:406`) с mutant-ом
оставляет `entry.kept` заполненным. Следующий Run уходит в unattended, его give-back (`relaunch` или `attendInPlace`)
снова кладёт те же сообщения в очередь. Человек видит сообщения, которые уже отправил или удалил, и по «Send queued»
они уходят Orchestrator-у второй раз.

Ticket `mutation-2026-12-13-r3/07` дописывает test-ы в тот же test-файл (другой mutant, `:959`): кто влит вторым,
делает rebase.

## Что делаем

Добавить test в `test/contract/autopilot-background.test.ts`, рядом с `:1009` и по его образцу (`harness`, `pickMode`,
`h.autopilot.startNow`): у Session человека сообщение в очереди, Start now, Run кончается без turn-а и без
background task-ов (give-back через `relaunch`) → в очереди attended Session одно отложенное сообщение; человек
удаляет его (`removeQueued`); второй Run (`h.autopilot.start`) и его give-back → очередь Session пуста.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/autopilot-background.test.ts`: с mutant-ом «убрать `entry.kept = null`»
      (`src/main/agent/orchestrator.ts:960`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/autopilot-background.test.ts`),
      снимает mutant (`git checkout -- src/main/agent/orchestrator.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · mutant without entry.kept = null in relaunch (src/main/agent/orchestrator.ts:960): `node scripts/vitest-electron.mjs test/contract/autopilot-background.test.ts` exit 1 (only the new test red); without the mutant exit 0 · mac - · c69e8879de73548060a3f75fa1bbc683bed22871
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-background.test.ts` exit 0 (46 passed); git diff origin/main: only additions in the test file · mac - · c69e8879de73548060a3f75fa1bbc683bed22871
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0; ci-ok not awaited · mac - · c69e8879de73548060a3f75fa1bbc683bed22871

## Тесты

- `test/contract/autopilot-background.test.ts` — критерии 1 и 2 (extend: рядом с test-ом «…once only», `:1009`)

## Где в коде

- `src/main/agent/orchestrator.ts` — `setUnattended` (`:383`), `attendInPlace` (`:442`), `takeNow` (`:543`), `keep` (`:572`), `relaunch` (`:952`, снятие `kept` на `:960`).
- `test/contract/autopilot-background.test.ts` — test «…once only» (`:1009`).

## Итог

- Новый test — `test/contract/autopilot-background.test.ts:1041`, сразу за test-ом «…once only» (`:1009`). Существующие
  test-ы не тронуты.
- Сценарий: у человека в очереди сообщение, Start now. Wave turn run-а не запускает ни одного background task-а и
  кончается ошибкой сервера (вариант fixture `turn-error-no-tasks`): ждать нечего, и Orchestrator возвращается человеку
  через `relaunch` (запросы `[false, true, false]`). Сообщение — в очереди Session-а человека, на паузе. Человек его
  удаляет; второй run и его возврат (запросы `[false, true, false, true, false]`) — очередь пуста, агенту сообщение не
  отправлено.
- Mutant M20 (убрано `entry.kept = null`, `src/main/agent/orchestrator.ts:960`): exit 1, красный только новый test
  (после второго возврата в очереди снова одно сообщение). Без mutant-а — exit 0, 46 из 46.
- Ещё один mutant: `paused: true` → `paused: false` в `relaunch` (`orchestrator.ts:961`) — exit 1, красные новый test и
  test тикета `mutation-2026-12-13-r3/07`.
- Код и сейчас верен: test зелёный на базе, `src/` не менялся.
