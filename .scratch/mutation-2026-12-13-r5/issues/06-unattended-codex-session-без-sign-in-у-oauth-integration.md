# 06 — Unattended Codex Session без Sign in у OAuth Integration

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M7

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `33e8393fb` строка MCP server-а Integration в Codex Session собирается в `codexIntegrationRow`
(`src/main/vendors/codex/mcp.ts:206`). Когда proxy получил отказ во входе, строка становится `needs-auth` и предлагает
Reconnect. Собственный Sign in worfy добавляется только OAuth Integration и только Session, за которой есть человек:
`:219` — `actions: refused && own?.oauth === true && own.attended ? ['sign-in', ...actions] : actions`. Вызывающий код
(`:497`) передаёт `attended = !request.unattended` (`:483`); unattended — Session Autopilot-а.

Выживший mutant: убрано `&& own.attended`. Test-ы остаются зелёными: блок `codexIntegrationRow: the row of an
Integration's server` (`test/unit/codex-mcp-row.test.ts:103`) ни разу не передаёт четвёртый аргумент `own`. С таким
кодом unattended Codex Session показывает «Sign in» у OAuth Integration: нажать его в Session Autopilot-а некому, а
вход посреди Волны не то, что ждёт Run.

## Что делаем

Добавить test в `test/unit/codex-mcp-row.test.ts`, в блок `:103`, со строкой `given` (`:105`) в состоянии `failed`:

1. `codexIntegrationRow(failed, 'L', 'err', { id: 'i', oauth: true, attended: false, note: null }).actions` →
   `['reconnect']`.
2. То же с `attended: true` → `['sign-in', 'reconnect']`; с `oauth: false, attended: true` → `['reconnect']`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/codex-mcp-row.test.ts`: с mutant-ом «убрать `&& own.attended`»
      (`src/main/vendors/codex/mcp.ts:219`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/codex-mcp-row.test.ts`), снимает mutant
      (`git checkout -- src/main/vendors/codex/mcp.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-mcp-row.test.ts` exit 0 clean; exit 1 with mutant "&& own.attended removed" (mcp.ts:219) · mac - · d924e0f9b3df735cc08de55d273b2ec2a2e149da
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-mcp-row.test.ts` exit 0, 14 of 14 tests · mac - · d924e0f9b3df735cc08de55d273b2ec2a2e149da
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/codex-mcp-row.test.ts` — критерии 1 и 2 (extend: блок `codexIntegrationRow`, `:103`)

## Где в коде

- `src/main/vendors/codex/mcp.ts` — `CodexIntegrationOwn` (`:191`), `codexIntegrationRow` (`:206`), Sign in только для человека (`:219`), `attended` (`:483`), вызов (`:497`).
- `test/unit/codex-mcp-row.test.ts` — импорт (`:7`), блок (`:103`), строка `given` (`:105`).

## Итог

- Код верен: правки в `src/main/vendors/codex/mcp.ts` нет, PR добавляет только test.
- Новый test `test/unit/codex-mcp-row.test.ts:130-135` в блоке `codexIntegrationRow` берёт строку `given` в состоянии
  `failed`, отказ во входе `'err'` и четвёртый аргумент `own`: OAuth без человека — `['reconnect']`, OAuth с человеком —
  `['sign-in', 'reconnect']`, не OAuth с человеком — `['reconnect']`.
- Mutant-ы в `mcp.ts:219`, каждый — exit 1 на `node scripts/vitest-electron.mjs test/unit/codex-mcp-row.test.ts`:
  «убрано `&& own.attended`» (находка M7), «`own?.oauth === true` заменено на `own !== undefined`», «Sign in после
  Reconnect» (`[...actions, 'sign-in']`). Без mutant-ов — exit 0, 14 test-ов из 14.
