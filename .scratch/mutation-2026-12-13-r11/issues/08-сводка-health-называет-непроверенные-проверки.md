# 08 — сводка Health называет проверки, которые не смогли пройти

Type: task
Status: done 2026-12-13T09:41Z
PR: #3039
Branch: mutation-2026-12-13-r11/08
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S19-M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7aa0b65d9` проверки окружения (First run в диалоге первого запуска и раздел Settings → Health) рисует
`FirstRunChecks` (`src/renderer/shell/FirstRunChecks.tsx:439`). Над строками стоит chip-сводка (`first-run-summary`,
`:638`). Счётчики — `failed`, `warned` и `unchecked` (статус `unknown`: проверка не смогла пройти) (`:613`–`:615`), а
сводка — «Everything is ready», только когда все три равны нулю:
`failed + warned + unchecked === 0 ? 'Everything is ready' : counts.filter(Boolean).join(' · ')` (`:617`).

Выживший mutant S19-M4: `failed + warned === 0`. Сводка пишет «Everything is ready», когда часть проверок не смогла
пройти (например, проверка доступа к GitHub без сети), и человек не видит, что их надо повторить. Test-ы
`test/unit/settings-health.test.tsx` проверяют сводку только при отчётах с `fail` и `warn` («3 failed · 2 warnings»,
`:170`); отчёта, где кроме `ok` есть только `unknown`, нет. Ни один test этот файл не импортирует: его проверяют test-ы,
которые рисуют FirstRun и HealthSection.

## Что делаем

Добавить test в `test/unit/settings-health.test.tsx`, блок «Settings → Health: the section» (`:134`). Проверка — через
то, что видит человек: текст chip-а сводки.

1. `handlers['firstRun.checks'] = () => ({ ok: true, value: { checkedAt: '2026-10-13T00:00:00.000Z', checks: [ok-строка, unknown-строка] } })`;
   строки — через `check` (`:41`), например `check('claude-login', 'Claude Code', 'Sign-in')` и
   `check('github-access', 'Projects', 'GitHub access', { status: 'unknown', detail: 'no network' })`.
2. `const health = await openHealth()` (`:108`).
3. `summaryOf(health)` (`:104`) равно `'1 not checked'`.

С mutant-ом сводка — `'Everything is ready'`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/settings-health.test.tsx`: с mutant-ом «`failed + warned + unchecked === 0` →
      `failed + warned === 0`» (`src/renderer/shell/FirstRunChecks.tsx:617`) красный, без mutant-а — зелёный.
      Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/settings-health.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/shell/FirstRunChecks.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/settings-health.test.tsx` exit 1 with mutant S19-M4 (failed + warned === 0, FirstRunChecks.tsx:617), exit 0 without it · mac - · e3068ce283505b11f10a84bf599a5a6a1a595518
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/settings-health.test.tsx` exit 0, 54 passed; the diff only adds a test · mac - · e3068ce283505b11f10a84bf599a5a6a1a595518
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · e3068ce283505b11f10a84bf599a5a6a1a595518

## Тесты

- `test/unit/settings-health.test.tsx` — критерий 1 (extend: блок «Settings → Health: the section», `:134`; `check`, `:41`; `summaryOf`, `:104`; `openHealth`, `:108`)

## Где в коде

- `src/renderer/shell/FirstRunChecks.tsx` — `FirstRunChecks` (`:439`), счётчики (`:613`–`:615`), сводка (`:617`), chip сводки (`:638`).
- `test/unit/settings-health.test.tsx` — `check` (`:41`), `report` (`:44`), `summaryOf` (`:104`), `openHealth` (`:108`), блок `:134`, сводка с `fail` и `warn` (`:170`).

## Итог

- Новый test в `test/unit/settings-health.test.tsx:195`, блок «Settings → Health: the section»: main отвечает
  отчётом из строки `ok` (Claude Code → Sign-in) и строки `unknown` (Projects → GitHub access, «no network»); на
  экране строки идут `unknown`, затем `ok`, а chip сводки — «1 not checked».
- Код верен и сейчас: правки в `src/renderer/shell/FirstRunChecks.tsx` нет. Существующие test-ы не тронуты; файл —
  54 passed.
- Mutant S19-M4 (`failed + warned + unchecked === 0` → `failed + warned === 0`, `FirstRunChecks.tsx:617`) — exit 1,
  красный только новый test («Everything is ready» вместо «1 not checked»). Второй mutant — счётчик `unchecked`
  убран из списка `counts` (`FirstRunChecks.tsx:616`) — exit 1, красные новый test и test порядка строк блока
  «the order, the level and Fix». Без mutant-ов — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.
