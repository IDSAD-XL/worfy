# Code story — mutation-2026-12-13 02: «Copy settings»: test проверяет каждое имя `ENV_LEFT_BEHIND`

Kind: pr · Epic: mutation-2026-12-13 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

«Copy settings» переносит `settings.json` первого аккаунта Claude Code в новый и убирает из его `env` переменные входа
и папок — 11 имён списка `ENV_LEFT_BEHIND`. Прежний test `env` клал в `env` только 6 из них. Mutation testing
показал: если убрать из списка `'AWS_SESSION_TOKEN'`, все test-ы остаются зелёными, а «Copy settings» уносит облачный
token в новый аккаунт. Так же не проверены `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_FOUNDRY_API_KEY`,
`AWS_ACCESS_KEY_ID` и `AWS_SECRET_ACCESS_KEY`.

- Требование: [Что происходит](../issues/02-copy-settings-проверено-каждое-имя-env-left-behind.md#что-происходит)

## 2. Список, который охраняет test

Code: `src/main/vendors/account-folders.ts:126-138` · key lines: 130, 134

```ts
export const ENV_LEFT_BEHIND = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_CUSTOM_HEADERS',
  'ANTHROPIC_FOUNDRY_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
] as const
```

- Что делает: перечисляет переменные `env`, которые остаются в первом аккаунте; `settingsToCopy` удаляет каждую из
  копии. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет этот список и строку `'AWS_SESSION_TOKEN'` как место выжившего mutant-а.
- Без него: token-ы, облачные ключи и папки первого аккаунта уходят в новый вместе с настройками.
- Требование: [Что происходит](../issues/02-copy-settings-проверено-каждое-имя-env-left-behind.md#что-происходит)
- Риски и пробелы test-ов: новое имя, добавленное в список позже, test не потребует — его надо дописать в test руками.

## 3. Test: каждое имя литералом

Code: `test/contract/vendor-account-folders.test.ts:223-253` · key lines: 240, 251, 252

```ts
  // Every name of the list, written out rather than read from ENV_LEFT_BEHIND: a name dropped from the list must turn
  // this test red, not vanish from it too (mutation-2026-12-13/02). The values are made up.
  it('none of the sign-in and folder variables of `env` reaches the copy, each named on its own', async () => {
    const root = tempRoot()
    const first = join(root, 'first-claude')
    write(
      join(first, 'settings.json'),
      JSON.stringify({
        env: {
          ANTHROPIC_API_KEY: 'fake-api-key',
          ANTHROPIC_AUTH_TOKEN: 'fake-auth-token',
          ANTHROPIC_CUSTOM_HEADERS: 'X-Fake: fake-header',
          ANTHROPIC_FOUNDRY_API_KEY: 'fake-foundry-key',
          CLAUDE_CODE_OAUTH_TOKEN: 'fake-oauth-token',
          AWS_BEARER_TOKEN_BEDROCK: 'fake-bedrock-token',
          AWS_ACCESS_KEY_ID: 'fake-access-key-id',
          AWS_SECRET_ACCESS_KEY: 'fake-secret-access-key',
          AWS_SESSION_TOKEN: 'fake-session-token',
          CLAUDE_CONFIG_DIR: 'fake-folder/.claude',
          CODEX_HOME: 'fake-folder/.codex',
          DISABLE_TELEMETRY: '1',
        },
      }),
    )
    const folder = join(root, '.claude-work')
    createAccountFolder('claude', folder)
    await copyAccountSettings('claude', first, folder)
    const copied = readFileSync(join(folder, 'settings.json'), 'utf8')
    expect(JSON.parse(copied)).toEqual({ env: { DISABLE_TELEMETRY: '1' } })
    expect(copied).not.toMatch(/fake/iu)
  })
```

- Что делает: кладёт в `env` все 11 имён с фиктивными значениями и `DISABLE_TELEMETRY`, которая должна остаться;
  после `copyAccountSettings` требует копию ровно `{ env: { DISABLE_TELEMETRY: '1' } }` и ни одного фиктивного значения
  в её тексте.
- Почему здесь: Ticket просит новый `it` в разделе «Copy settings from the first account» этого файла, а прежний test
  `env` не трогать. Имена записаны литералами, потому что имя, взятое из `ENV_LEFT_BEHIND`, пропало бы из test-а вместе
  со списком, и mutant выжил бы.
- Без него: любое из пяти непроверенных имён можно убрать из списка, и ни один test этого не заметит.
- Требование: [Готово, когда, п. 1](../issues/02-copy-settings-проверено-каждое-имя-env-left-behind.md#готово-когда)
- Риски и пробелы test-ов: test проверяет только Claude Code; у Codex `env` в `settings.json` нет, его `config.toml`
  проверяет отдельный test.

## 4. Как проверено

- Mutant «`'AWS_SESSION_TOKEN'` убран из `ENV_LEFT_BEHIND`»: `node scripts/vitest-electron.mjs test/contract/vendor-account-folders.test.ts`
  — exit 1, красный только новый test.
- Mutant «`'ANTHROPIC_CUSTOM_HEADERS'` убран из `ENV_LEFT_BEHIND`»: та же команда — exit 1, красный новый test.
- Без mutant-а: `node scripts/vitest-electron.mjs test/contract/vendor-account-folders.test.ts test/contract/vendors-accounts-ipc.test.ts test/contract/first-run-checks.test.ts`
  — exit 0, 149 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему имена в test-е не берутся из `ENV_LEFT_BEHIND`, хотя так короче?
   Ответ: имя, убранное из списка, исчезло бы и из входа test-а, и test остался бы зелёным — mutant выжил бы.
   Строки: `test/contract/vendor-account-folders.test.ts:223-224`
2. Зачем в `env` переменная `DISABLE_TELEMETRY`, если test про то, что не копируется?
   Ответ: она показывает, что `env` не выброшен целиком: пустой `env` код удаляет, и без неё test прошёл бы и у кода,
   который стирает весь `env`.
   Строки: `test/contract/vendor-account-folders.test.ts:243`, `test/contract/vendor-account-folders.test.ts:251`

## 5. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13 02 (Copy settings leaves every name of `ENV_LEFT_BEHIND` behind). Test-only: no file under src/ changed, no existing test changed (only new `it` blocks, imports and mocks). The new test asserts behaviour, mocks nothing under test, adds no sleep or timing bound, builds paths with `join`. The «Итог» line numbers match the tests; every evidence SHA is an ancestor of the branch.
>
> Mutants (`node scripts/vitest-electron.mjs <the PR's test file>`, each undone with git checkout): without `AWS_SESSION_TOKEN` → exit 1; reviewer's own without `CODEX_HOME` → exit 1; clean → exit 0 (12/12).
> pnpm install --frozen-lockfile exit 0.
>
> Review depth: medium — ticket mutation-2026-12-13 02 (one reviewer for six test-only PRs)
> Review tokens: 100449 for the six PRs together
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head d3fb34c40, now 1137a2cd3.
