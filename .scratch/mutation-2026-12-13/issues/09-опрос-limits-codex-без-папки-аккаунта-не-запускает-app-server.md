# 09 — Опрос limits второго аккаунта Codex без папки аккаунта не запускает app-server

Type: task
Status: done 2026-12-13T05:19Z
PR: #2920
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M7

Кто: агент. Глубина review — `low`.

## Что происходит

На базовом коммите `9bd6ece6f` worfy в фоне опрашивает limits (окна расхода подписки) каждого аккаунта Codex:

- `src/main/vendors/codex/limits.ts:215-217` — `codexAccountPoll(folder, signal)`: `codexLimitsPart` со своим
  `start` (`accountCodexStarter(folder)`, `:195`) и своим `codexHomes: async () => [folder]` (`:216`). Без папки
  аккаунта ответ `null`, и ничего не запускается (комментарий `:211-214`).
- Зовётся из `src/main/agent/limits-usage.ts:379` для каждого аккаунта Codex.

Выживший mutant: свой `codexHomes` убран (`:216`), остаются папки Codex по умолчанию. Test-ы остаются зелёными: test-ы
`codexLimitsPart` (`test/unit/codex-limits.test.ts:313-330`) передают `codexHomes` сами, а `codexAccountPoll` не
вызывает ни один. С таким кодом опрос аккаунта, папки которого ещё нет, запускает app-server Codex с пустым
`CODEX_HOME` — лишний процесс на каждый опрос.

## Что делаем

Добавить test в `test/unit/codex-limits.test.ts`: `codexAccountPoll` с папкой, которой нет. `start` подменён stub-ом
(через `vi.mock` модуля, из которого `accountCodexStarter` берёт `codexAskStarter`); test проверяет, что stub не
вызван и ответ `null`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/codex-limits.test.ts`: с mutant-ом «свой `codexHomes` убран»
      (`src/main/vendors/codex/limits.ts:216`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/codex-limits.test.ts`), снимает mutant
      (`git checkout`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-limits.test.ts` exit 1 with the mutant (own codexHomes removed at src/main/vendors/codex/limits.ts:216), exit 0 without it · mac - · 91a08a14ab589545421f178f087a2ac8df73c26b
  - evidence: review pass · PR #2920 · - - · de08b70fbd2af71f9388dab6e1bf63a613c0853b
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-limits.test.ts` exit 0 (57 passed; diff adds one test, changes none) · mac - · 91a08a14ab589545421f178f087a2ac8df73c26b
  - evidence: review pass · PR #2920 · - - · de08b70fbd2af71f9388dab6e1bf63a613c0853b
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49058269423/job/150906904870 · ci - · de08b70fbd2af71f9388dab6e1bf63a613c0853b

## Тесты

- `test/unit/codex-limits.test.ts` — критерии 1 и 2 (extend: рядом с test-ами `codexLimitsPart`, `:313`)

## Где в коде

- `src/main/vendors/codex/limits.ts` — `codexLimitsPart` (`:174`), `accountCodexStarter` (`:195`), `codexAccountPoll` (`:215`).
- `src/main/agent/limits-usage.ts` — вызов (`:379`).
- `test/unit/codex-limits.test.ts` — test-ы `codexLimitsPart` (`:313`).

## Итог

- Код верен: правки в `src/main/vendors/codex/limits.ts` нет, PR добавляет только test.
- Новый test `test/unit/codex-limits.test.ts:327-341` зовёт `codexAccountPoll` с папкой, которой нет, и ждёт `null`
  без единого запуска app-server-а. Stub — уже бывший в файле `vi.mock` модуля `./app-server` (его `CodexAppServer.start`
  и подменённый `mkdirSync` пишут каждый запуск в `started`), а не новый `vi.mock` модуля `./account`, как предлагал
  Ticket: test-ы того же файла берут из `./account` настоящие `appCodexStarter`, `withCodex`, `useCodex`, и подмена
  всего модуля их бы задела. Через stub `CodexAppServer.start` проходит и `codexAskStarter`, так что «stub не вызван»
  проверяется тем же.
- Test сам ставит `CODEX_HOME` и `WORFY_CLAUDE_HOME` на существующую папку (`vi.stubEnv`): проект `node` (`test/unit`)
  не изолирует `CODEX_HOME`, и без этого на машине без `~/.codex` папки Codex по умолчанию нет, mutant пустил бы опрос
  по той же ветке `null` и остался бы зелёным.
- Mutant-ы: «свой `codexHomes` убран» (`limits.ts:216`) — test красный, exit 1; «папка аккаунта плюс папки Codex по
  умолчанию» (`codexHomes: async () => [folder, ...(await codexHomes())]`) — красный, exit 1. Без mutant-ов — exit 0,
  57 test-ов.
