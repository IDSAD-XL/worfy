# 02 — «Copy settings»: test проверяет каждое имя `ENV_LEFT_BEHIND`

Type: task
Status: done 2026-12-13T03:48Z
PR: #2912
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H2

Кто: агент. Глубина review — `medium` (test охраняет секреты: token-ы и облачные ключи).

## Что происходит

На базовом коммите `9bd6ece6f` «Copy settings» (перенос настроек первого аккаунта Claude Code в новый) убирает из
`env` файла `settings.json` переменные входа и папок:

- `src/main/vendors/account-folders.ts:126-138` — список `ENV_LEFT_BEHIND`, 11 имён: `ANTHROPIC_API_KEY`,
  `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_FOUNDRY_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`,
  `AWS_BEARER_TOKEN_BEDROCK`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `CLAUDE_CONFIG_DIR`,
  `CODEX_HOME`.
- `:156` — `settingsToCopy` удаляет каждое из них; `copyAccountSettings` (`:170`) пишет результат в новую папку.
- `test/contract/vendor-account-folders.test.ts:196` кладёт в `env` только 6 имён из списка (и 2 переменные, которые
  должны остаться). Не проверены `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_FOUNDRY_API_KEY`, `AWS_ACCESS_KEY_ID`,
  `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`.

Выживший mutant: `'AWS_SESSION_TOKEN'` убран из списка (`:135`). Test-ы остаются зелёными. С таким кодом «Copy
settings» уносит облачный token первого аккаунта в новый, и человек об этом не узнаёт.

## Что делаем

Добавить новый test (существующий `:196` не трогать) в `test/contract/vendor-account-folders.test.ts`: `env` первого
аккаунта содержит все 11 имён с фиктивными значениями и одну переменную, которая должна остаться. После
`copyAccountSettings` в копии нет ни одного из 11 имён и ни одного фиктивного значения, а оставшаяся переменная на
месте.

Имена в test-е пишутся литералами, а не берутся из `ENV_LEFT_BEHIND`: иначе имя, убранное из списка, пропадёт и из
test-а, и mutant выживет. Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается
в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/vendor-account-folders.test.ts`: с mutant-ом «`'AWS_SESSION_TOKEN'` убран из
      `ENV_LEFT_BEHIND`» (`src/main/vendors/account-folders.ts:135`) он красный, без mutant-а — зелёный. Исполнитель
      ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/vendor-account-folders.test.ts`), снимает mutant (`git checkout`)
      и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-account-folders.test.ts` with the mutant (AWS_SESSION_TOKEN dropped from ENV_LEFT_BEHIND) exit 1, the new test red; without it exit 0 · mac - · 42f480966cb6d1c04bd61e41c3312dce53c06deb
  - evidence: review pass · PR #2912 · - - · 1137a2cd3c39261baad5899799473a60c68dd1da
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-account-folders.test.ts test/contract/vendors-accounts-ipc.test.ts test/contract/first-run-checks.test.ts` exit 0 (149 tests), no existing test changed · mac - · 42f480966cb6d1c04bd61e41c3312dce53c06deb
  - evidence: review pass · PR #2912 · - - · 1137a2cd3c39261baad5899799473a60c68dd1da
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49058252343/job/150909879517 · ci - · 1137a2cd3c39261baad5899799473a60c68dd1da

## Тесты

- `test/contract/vendor-account-folders.test.ts` — критерии 1 и 2 (extend: новый `it` в разделе «Copy settings from
  the first account», `:114`)

## Где в коде

- `src/main/vendors/account-folders.ts` — `ENV_LEFT_BEHIND` (`:126`), удаление (`:156`), `copyAccountSettings` (`:170`).
- `test/contract/vendor-account-folders.test.ts` — test `env` (`:196`).

## Итог

- Новый test «none of the sign-in and folder variables of env reaches the copy, each named on its own»
  (`test/contract/vendor-account-folders.test.ts:225`) кладёт в `env` первого аккаунта все 11 имён литералами с
  фиктивными значениями и `DISABLE_TELEMETRY`; в копии остаётся только `{ env: { DISABLE_TELEMETRY: '1' } }`, и в
  тексте копии нет слова `fake`.
- Код верен и сейчас: правки в `src/main/vendors/account-folders.ts` нет. Существующий test `env` (`:196`) не тронут.
- Mutant-ы в своём worktree: `'AWS_SESSION_TOKEN'` убран из `ENV_LEFT_BEHIND` — exit 1, новый test красный;
  `'ANTHROPIC_CUSTOM_HEADERS'` убран — exit 1, тот же test красный. Без mutant-а — exit 0.
