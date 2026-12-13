# 05 — CODEX_HOME на Windows и отказ зависимости чужого marketplace

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M5 и M6

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `33e8393fb` установка Harness в Codex (`src/main/harness/codex-install.ts`) делает две вещи, которые test-ы
не проверяют.

- `withCodexHome` (`:149`) даёт окружение для команд codex с `CODEX_HOME` нужного account-а. На Windows имя переменной
  не зависит от регистра, поэтому прежнее значение убирается в любом написании: `:151` —
  `if (!(platform === 'win32' ? name.toUpperCase() === 'CODEX_HOME' : name === 'CODEX_HOME')) out[name] = value`.
  Функцию зовут для каждого account-а Codex (`:301`).
- `ownPlan` (`:425`) собирает команды установки зависимостей Harness. Зависимость не из marketplace
  `claude-plugins-official` (`DEPENDENCY_MARKETPLACE`, `src/main/harness/install.ts:91`) worfy не ставит и отказывает
  понятной ошибкой: `:437` отбирает такие, `:438` — `if (foreign.length > 0)`, `:439` бросает
  `CodexStepError('dependency add', …)`.

Два выживших mutant-а, test-ы остаются зелёными: у `withCodexHome` нет ни одного test-а (в
`test/contract/harness-codex-install.test.ts` её даже нет в импорте, `:15`), а bundle всех test-ов (`makeBundle`,
`:179`) называет одну зависимость из нужного marketplace (`DEP`, `:26`).

- M5 — сравнение без учёта регистра убрано (`:151` всегда сравнивает `name === 'CODEX_HOME'`): при `Codex_Home` в
  окружении Windows у процесса codex два написания одной переменной, и какое из них он прочтёт, не определено; Harness
  может встать в папку не того account-а.
- M6 — `if (foreign.length > 0)` → `if (false)` (`:438`): зависимость из чужого marketplace ставится через
  `codex plugin add` вместо отказа.

## Что делаем

Добавить test-ы в `test/contract/harness-codex-install.test.ts`:

1. В блок `the CODEX_HOME of each Codex account` (`:411`), `withCodexHome` (добавить в импорт, `:15`):
   `withCodexHome({ Codex_Home: 'a', PATH: 'p' }, 'b', 'win32')` → `{ PATH: 'p', CODEX_HOME: 'b' }`, ключа `Codex_Home`
   нет; с `'darwin'` ключ `Codex_Home` остаётся.
2. В блок `Install Harness in Codex` (`:264`): bundle из `makeBundle`, в чьём `.claude-plugin/plugin.json` зависимости
   переписаны на `['x@other']`; `codexHarness(bundle).plan()` (`:200`, `plan` — `src/main/harness/codex-install.ts:399`)
   отклоняется ошибкой `CodexStepError` со `step === 'dependency add'`, а в `codexCalls()` (`:233`) нет ни
   `plugin add`, ни `plugin marketplace add`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/contract/harness-codex-install.test.ts` убивают каждый свой mutant: «сравнение
      `name === 'CODEX_HOME'` на всех платформах» (`src/main/harness/codex-install.ts:151`) и «`if (foreign.length > 0)` →
      `if (false)`» (`:438`). Исполнитель ставит каждый mutant отдельно в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/harness-codex-install.test.ts`), снимает mutant
      (`git checkout -- src/main/harness/codex-install.ts`) и записывает exit code каждого из двух прогонов с mutant-ом
      (не 0) и прогона без mutant-а (0) как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-codex-install.test.ts` exit 1 with mutant M5 (line 151 compares name === CODEX_HOME on every platform), exit 1 with mutant M6 (line 438 if (false)), exit 0 without a mutant (28 of 28) · mac - · 968f1f57679105a2bc6e7c99a9aa3019bd778e44
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-codex-install.test.ts` exit 0, 28 of 28 passed; the diff only adds two it blocks and two imports · mac - · 968f1f57679105a2bc6e7c99a9aa3019bd778e44
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/harness-codex-install.test.ts` — критерии 1 и 2 (extend: блоки `:411` и `:264`; импорт `:15`)

## Где в коде

- `src/main/harness/codex-install.ts` — `withCodexHome` (`:149`), сравнение имени (`:151`), вызов для account-а (`:301`), `plan` (`:399`), `ownPlan` (`:425`), отказ чужой зависимости (`:437`–`:439`).
- `src/main/harness/install.ts` — `DEPENDENCY_MARKETPLACE` (`:91`).
- `test/contract/harness-codex-install.test.ts` — импорт (`:15`), `DEP` (`:26`), `makeBundle` (`:179`), `codexHarness` (`:200`), `codexCalls` (`:233`), блоки `:264` и `:411`.

## Итог

- В блок `Install Harness in Codex` добавлен test `a dependency from another marketplace is refused…`
  (`test/contract/harness-codex-install.test.ts:409`): bundle из `makeBundle`, зависимости в его
  `.claude-plugin/plugin.json` переписаны на `['x@other']`; `codexHarness(bundle).plan()` отклоняется `CodexStepError`
  со `step === 'dependency add'` и `x@other` в тексте, а в журнале stand-in-а codex нет ни `plugin add`, ни
  `plugin marketplace add`.
- В блок `the CODEX_HOME of each Codex account` добавлен test `the environment of an account names its CODEX_HOME
  once…` (`:495`): `withCodexHome({ Codex_Home: 'a', PATH: 'p' }, 'b', 'win32')` → `{ PATH: 'p', CODEX_HOME: 'b' }`
  без ключа `Codex_Home`; с `'darwin'` ключ `Codex_Home` остаётся, а прежний `CODEX_HOME` заменяется.
  В импорт (`:15`) добавлены `CodexStepError` и `withCodexHome`.
- Код верен и сейчас: без mutant-а test-файл зелёный (exit 0, 28 из 28). Код не менялся, существующие test-ы не
  менялись.
- Mutant M5 (`:151` сравнивает `name === 'CODEX_HOME'` на всех платформах) — exit 1, падает новый test `withCodexHome`.
- Mutant M6 (`:438` `if (foreign.length > 0)` → `if (false)`) — exit 1, падает новый test чужого marketplace.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Gate не запускался (по брифу); `ci-ok` на head PR не ждали.
