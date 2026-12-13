# Code story — mutation-2026-12-13-r5 05: CODEX_HOME на Windows и отказ зависимости чужого marketplace

Kind: pr · Epic: mutation-2026-12-13-r5 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Установка Harness в Codex делает две вещи, которые test-ы не держали. `withCodexHome` на Windows убирает прежний
`CODEX_HOME` в любом написании, но test-а у функции не было вовсе. `ownPlan` отказывает зависимости из чужого
marketplace, но все bundle-ы test-ов называли только зависимость из `claude-plugins-official`. Два mutant-а этих строк
выживали: test-ы оставались зелёными.

- Требование: [Что происходит](../issues/05-codex-home-на-windows-и-отказ-зависимости-чужого-marketplace.md#что-происходит)

## 2. Правило: одно написание CODEX_HOME на Windows

Code: `src/main/harness/codex-install.ts:149-153` · key lines: 151

```ts
export function withCodexHome(env: Env, folder: string, platform: NodeJS.Platform = process.platform): Env {
  const out: Record<string, string | undefined> = {}
  for (const [name, value] of Object.entries(env)) if (!(platform === 'win32' ? name.toUpperCase() === 'CODEX_HOME' : name === 'CODEX_HOME')) out[name] = value
  return { ...out, CODEX_HOME: folder }
}
```

- Что делает: копирует окружение без прежнего `CODEX_HOME` (на win32 — в любом регистре) и ставит папку account-а.
- Почему здесь: Ticket называет `withCodexHome` (`:149`) и сравнение (`:151`) в разделе файлов; код не менялся, его
  держит новый test.
- Без него: при `Codex_Home` в окружении Windows у процесса codex два написания одной переменной, какое он прочтёт —
  не определено, и Harness может встать в папку не того account-а.
- Требование: [Что происходит](../issues/05-codex-home-на-windows-и-отказ-зависимости-чужого-marketplace.md#что-происходит)
- Риски и пробелы test-ов: test зовёт функцию напрямую; что вызов для account-а (`:301`) передаёт ей платформу
  процесса, не проверено.

## 3. Правило: зависимость чужого marketplace — отказ

Code: `src/main/harness/codex-install.ts:437-440` · key lines: 438, 439

```ts
      const foreign = missing.filter((id) => !id.endsWith(`@${DEPENDENCY_MARKETPLACE}`))
      if (foreign.length > 0) {
        throw new CodexStepError('dependency add', `the Harness needs ${foreign.join(', ')}, and worfy installs dependencies only from the marketplace ${DEPENDENCY_MARKETPLACE}: install ${foreign.length === 1 ? 'it' : 'them'} in Codex yourself, then try again`)
      }
```

- Что делает: отбирает недостающие зависимости не из `DEPENDENCY_MARKETPLACE` и бросает `CodexStepError` с шагом
  `dependency add`, пока ни одна команда codex не собрана.
- Почему здесь: Ticket называет `ownPlan` и строки `:437`–`:439` в разделе файлов; код не менялся.
- Без него: зависимость из чужого marketplace ставится через `codex plugin add` вместо понятного отказа.
- Требование: [Что происходит](../issues/05-codex-home-на-windows-и-отказ-зависимости-чужого-marketplace.md#что-происходит)
- Риски и пробелы test-ов: смесь из зависимости нужного и чужого marketplace не взята; текст ошибки проверен только
  на имя зависимости.

## 4. Test: CODEX_HOME account-а одно на Windows

Code: `test/contract/harness-codex-install.test.ts:495-501` · key lines: 496, 498, 499

```ts
  it('the environment of an account names its CODEX_HOME once, in any letter case on Windows', () => {
    const onWindows = withCodexHome({ Codex_Home: 'a', PATH: 'p' }, 'b', 'win32')
    expect(onWindows).toEqual({ PATH: 'p', CODEX_HOME: 'b' })
    expect(onWindows).not.toHaveProperty('Codex_Home')
    expect(withCodexHome({ Codex_Home: 'a', PATH: 'p' }, 'b', 'darwin')).toEqual({ Codex_Home: 'a', PATH: 'p', CODEX_HOME: 'b' })
    expect(withCodexHome({ CODEX_HOME: 'a', PATH: 'p' }, 'b', 'darwin')).toEqual({ PATH: 'p', CODEX_HOME: 'b' })
  })
```

- Что делает: на `win32` требует, чтобы `Codex_Home` исчез, а `CODEX_HOME` стал `'b'`; на `darwin` — чтобы
  `Codex_Home` остался, а прежний `CODEX_HOME` заменился.
- Почему здесь: Ticket просит test в блоке `the CODEX_HOME of each Codex account` и `withCodexHome` в импорте.
- Без него: mutant «сравнение `name === 'CODEX_HOME'` на всех платформах» выживает.
- Требование: [Готово, когда, п. 1](../issues/05-codex-home-на-windows-и-отказ-зависимости-чужого-marketplace.md#готово-когда)
- Риски и пробелы test-ов: платформа передаётся аргументом, на настоящей Windows test-файл гоняет CI job Windows.

## 5. Test: чужой marketplace — отказ без команд codex

Code: `test/contract/harness-codex-install.test.ts:409-426` · key lines: 413, 415, 422, 423, 425

```ts
  it('a dependency from another marketplace is refused with the dependency add step, and no codex add command runs', async () => {
    const bundle = makeBundle('foreign', V1)
    const manifestPath = join(bundle, '.claude-plugin', 'plugin.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
    writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, dependencies: ['x@other'] }, null, 2)}\n`)

    const failure: unknown = await codexHarness(bundle)
      .plan()
      .then(
        () => null,
        (error: unknown) => error,
      )

    expect(failure).toBeInstanceOf(CodexStepError)
    expect((failure as CodexStepError).step).toBe('dependency add')
    expect((failure as CodexStepError).message).toContain('x@other')
    expect(codexCalls().filter((line) => line.includes('plugin add') || line.includes('plugin marketplace add'))).toEqual([])
  })
```

- Что делает: переписывает зависимости bundle-а на `x@other`, зовёт `plan()` через stand-in codex и требует
  `CodexStepError` с шагом `dependency add`, без единой команды `plugin add` или `plugin marketplace add`.
- Почему здесь: Ticket просит test в блоке `Install Harness in Codex` с bundle-ом из `makeBundle`.
- Без него: mutant «`if (foreign.length > 0)` → `if (false)`» выживает.
- Требование: [Готово, когда, п. 1](../issues/05-codex-home-на-windows-и-отказ-зависимости-чужого-marketplace.md#готово-когда)
- Риски и пробелы test-ов: проверен `plan()`, не полный `install()` через `HarnessInstaller`.

## 6. Как проверено

- Без mutant-а `node scripts/vitest-electron.mjs test/contract/harness-codex-install.test.ts` — exit 0, 28 test-ов.
- Mutant M5 (`codex-install.ts:151` сравнивает `name === 'CODEX_HOME'` на всех платформах) — exit 1.
- Mutant M6 (`codex-install.ts:438` `if (false)`) — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Gate не запускался.

## Проверить себя

1. Почему test `withCodexHome` проверяет и `darwin`, а не только `win32`?
   Ответ: вне Windows регистр имени значим, и `Codex_Home` — другая переменная; test держит, что её не трогают.
   Строки: `test/contract/harness-codex-install.test.ts:499`
2. Почему с mutant-ом M6 test падает, хотя `plan()` сам ничего не ставит?
   Ответ: с mutant-ом `plan()` не бросает, а возвращает план с командами `plugin add`, и проверка на `CodexStepError` не
   проходит.
   Строки: `test/contract/harness-codex-install.test.ts:422`
