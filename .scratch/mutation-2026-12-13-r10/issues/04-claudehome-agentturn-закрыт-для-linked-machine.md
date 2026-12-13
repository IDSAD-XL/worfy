# 04 — `claudeHome.agentTurn` закрыт для Linked machine

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r10/04
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S13-M2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `2f3568507` IPC-канал `claudeHome.agentTurn` (`src/shared/ipc/claude-home.ts:553`) отдаёт старый ход
Session как готовую модель для вида Sequence. Его метка доступа — `'local'` (`:557`): канал открыт только окнам этой
Machine, Linked machine (другая Machine, связанная с этой через Link) его звать не может. Комментарий над каналом
(`:547`–`:552`) объясняет почему: для Session Codex ход читает короткий `codex app-server`, и spec Epic-а
worfy-agent-turn намеренно не включил Sequence Linked machine — размер ответа длинного хода по link не измерен.

Выживший mutant S13-M2: `'local'` → `'project', 'read'`. Ни `test/contract/link-access.test.ts`, ни
claude-home-registry, ни agent-turn-read не краснеют: test отказа `local`-каналов (`:495`) перечисляет другие каналы.
С mutant-ом Linked machine с доступом только на чтение может звать `claudeHome.agentTurn`: эта Machine стартует
`codex app-server` по чужому запросу и шлёт по link целые модели хода — то, что spec исключил.

## Что делаем

Добавить новый test в `test/contract/link-access.test.ts` рядом с test-ом «still refuses the `desktop` and `local`
channels» (`:495`; сам этот test не менять). Хелперы: `setAccess` (`:380`), `callB` (`:367`), `notOpen` (`:374`);
handler-ы `claudeHome.*` уже зарегистрированы (`:256`, registry `claudeHome`, `:175`).

1. Для `setAccess('read')` и `setAccess('all')`: `callB('claudeHome.agentTurn', { projectRoot, sessionId, turn: { at: 0 } })`
   (абсолютный путь Project-а B и валидный id Session) равно `notOpen('claudeHome.agentTurn')`.
2. Handler не запускался: `vi.spyOn(claudeHome, 'transcriptPath')` — ни одного вызова (handler зовёт его после
   `rootOf`, `src/main/ipc/claude-home.ts:679`–`:680`). Mutant убивает уже пункт 1; пункт 2 показывает, что отказ
   стоит до чтения файлов.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/link-access.test.ts`: с mutant-ом «`'local',` → `'project', 'read',`» в
      `claudeHomeAgentTurn` (`src/shared/ipc/claude-home.ts:557`) красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/link-access.test.ts`),
      снимает mutant (`git checkout -- src/shared/ipc/claude-home.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-access.test.ts` exit 0 without the mutant; exit 1 with the mutant local -> project, read (new test red at level read) · mac - · 4a2cf25f123bf3d3e37192c8fd11b2f303973005
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-access.test.ts` exit 0 (27 passed, 1 skipped); the diff only adds one test · mac - · 4a2cf25f123bf3d3e37192c8fd11b2f303973005
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/link-access.test.ts` — критерии 1 и 2 (extend: новый test рядом с `:495`; `callB`, `:367`; `notOpen`, `:374`; `setAccess`, `:380`)

## Где в коде

- `src/shared/ipc/claude-home.ts` — `claudeHomeAgentTurn` (`:553`, метка доступа на `:557`), комментарий `:547`–`:552`.
- `src/main/ipc/claude-home.ts` — handler `claudeHome.agentTurn` (`:678`–`:681`).
- `test/contract/link-access.test.ts` — регистрация handler-ов (`:256`), хелперы (`:367`–`:382`), test `local`-каналов (`:495`).

## Итог

Код не менялся: новый test зелёный на нынешнем коде, метка `'local'` канала `claudeHome.agentTurn`
(`src/shared/ipc/claude-home.ts:557`) уже закрывает его для Linked machine.

Новый test — `test/contract/link-access.test.ts:519`, сразу за test-ом `desktop`- и `local`-каналов. При доступе
`read` и `all` Machine A зовёт `claudeHome.agentTurn` на Machine B с валидным входом (путь Project-а B, id Session,
ход `{ at: 0 }`) и получает «not open to Linked machines». Spy на `claudeHome.transcriptPath` — ни одного вызова: отказ
стоит до handler-а и до чтения файлов.

Mutant-ы (ставились в своём worktree, снимались `git checkout`), команда
`node scripts/vitest-electron.mjs test/contract/link-access.test.ts`:

- `'local',` → `'project', 'read',` (S13-M2) — exit 1, красный только новый test: на уровне `read` ответ `ok: true`.
  Без mutant-а — exit 0, 27 passed, 1 skipped.
- `'local',` → `'project', 'write',` — exit 1, красный только новый test: на уровне `read` приходит отказ только-чтения.
- `'local',` → `'desktop',` — exit 0, выживает; для Linked machine он эквивалентен: `desktop`-каналы закрыты тем же
  текстом.

Не проверено: `ci-ok` на head PR — его ждёт Orchestrator. Gate fast не запускался: по брифу он на этом Mac зависает.
