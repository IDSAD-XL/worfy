# Code story — mutation-2026-12-13 09: Опрос limits второго аккаунта Codex без папки аккаунта не запускает app-server

Kind: pr · Epic: mutation-2026-12-13 · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

`codexAccountPoll` опрашивает limits одного аккаунта Codex и передаёт `codexLimitsPart` свой список папок — только
папку аккаунта. Прогон mutation testing убрал этот список, и все test-ы остались зелёными: test-ы `codexLimitsPart`
передают `codexHomes` сами, а `codexAccountPoll` не зовёт ни один. С таким кодом опрос аккаунта, папки которого ещё
нет, смотрит на папки Codex по умолчанию и запускает app-server с пустым `CODEX_HOME`.

- Требование: [Что происходит](../issues/09-опрос-limits-codex-без-папки-аккаунта-не-запускает-app-server.md#что-происходит)

## 2. Код, который test держит

Code: `src/main/vendors/codex/limits.ts:215-217` · key lines: 216

```ts
export function codexAccountPoll(folder: string, signal: AbortSignal): Promise<LimitWindow[] | null> {
  return codexLimitsPart({ start: accountCodexStarter(folder), codexHomes: async () => [folder] }).poll(signal)
}
```

- Что делает: опрос аккаунта проверяет только папку аккаунта; нет её — `poll` отвечает `null` и ничего не запускает.
- Почему здесь: Ticket называет `codexAccountPoll` (`:215`) и mutant на строке `:216`; код не менялся.
- Без него: опрос аккаунта без папки запускает лишний процесс Codex на каждый опрос.
- Требование: [Что происходит](../issues/09-опрос-limits-codex-без-папки-аккаунта-не-запускает-app-server.md#что-происходит)
- Риски и пробелы test-ов: ветка «папка есть, аккаунт вошёл» у `codexAccountPoll` по-прежнему без test-а; её
  покрывают test-ы `codexLimitsPart` со своим `start`.

## 3. Test: папки аккаунта нет, папка Codex по умолчанию есть

Code: `test/unit/codex-limits.test.ts:327-341` · key lines: 330, 331, 335, 336, 337

```ts
  it('the poll of a Codex account whose folder does not exist yet: null, and no app-server starts (mutation-2026-12-13 ticket 09)', async () => {
    // Codex's own folder exists (CODEX_HOME of a test run, WORFY_CLAUDE_HOME so no account store or shell is read),
    // so only the account's own folder can keep the poll from starting the app-server of the stand-in above.
    vi.stubEnv('WORFY_CLAUDE_HOME', home)
    vi.stubEnv('CODEX_HOME', home)
    started.options.length = 0
    started.made.length = 0
    try {
      await expect(codexAccountPoll(join(home, 'no-such-account-folder'), new AbortController().signal)).resolves.toBeNull()
      expect(started.made).toEqual([])
      expect(started.options).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })
```

- Что делает: зовёт `codexAccountPoll` с несуществующей папкой и требует `null`, ни одного `mkdirSync` и ни одного
  `CodexAppServer.start` — оба уже подменены в этом файле и пишут каждый вызов в `started`.
- Почему здесь: Ticket просит test рядом с test-ами `codexLimitsPart` (`:313`). Stub взят уже бывший (`vi.mock`
  модуля `./app-server`), а не новый `vi.mock` модуля `./account`: test-ы того же файла берут из `./account`
  настоящие `appCodexStarter`, `withCodex`, `useCodex`.
- Без него: mutant «свой `codexHomes` убран» выживает, как в прогоне.
- Требование: [Готово, когда, п. 1](../issues/09-опрос-limits-codex-без-папки-аккаунта-не-запускает-app-server.md#готово-когда)
- Риски и пробелы test-ов: `CODEX_HOME` и `WORFY_CLAUDE_HOME` ставит сам test: проект `node` их не изолирует. Без
  них на машине CI без `~/.codex` папки по умолчанию нет, и mutant ушёл бы в ту же ветку `null` — test был бы
  зелёным. `WORFY_CLAUDE_HOME` ещё и не даёт `codexHomes` читать хранилище аккаунтов и shell.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/unit/codex-limits.test.ts` без mutant-ов — exit 0, 57 test-ов.
- Mutant «свой `codexHomes` убран» (`limits.ts:216`) — exit 1, упал новый test.
- Mutant «папка аккаунта плюс папки Codex по умолчанию» (`[folder, ...(await codexHomes())]`) — exit 1, упал новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test сам ставит `CODEX_HOME` на существующую папку?
   Ответ: иначе при mutant-е папки Codex по умолчанию может не быть, `poll` вернёт `null` без запуска, и test не
   отличит mutant от верного кода.
   Строки: `test/unit/codex-limits.test.ts:331`
2. Чем test видит, что app-server не запускался, без подмены `codexAskStarter`?
   Ответ: `accountCodexStarter` сначала зовёт `mkdirSync`, потом `codexAskStarter` зовёт `CodexAppServer.start`; оба
   подменены в файле и пишут в `started`, и test требует, чтобы оба списка остались пустыми.
   Строки: `test/unit/codex-limits.test.ts:336-337`

## 5. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13 09 (polling limits of a second Codex account without its folder does not start app-server). Test-only: 17 added lines in `test/unit/codex-limits.test.ts`, none removed; no file under src/ changed. The test asserts behaviour: the result is `null`, and neither `mkdirSync` nor `CodexAppServer.start` is called. `CODEX_HOME` and `WORFY_CLAUDE_HOME` are set with `vi.stubEnv` and undone with `vi.unstubAllEnvs()` in `finally`; no other stubbed env in the file or the `node` project setup, and the whole file stays green after the new test.
>
> Mutants (`node scripts/vitest-electron.mjs test/unit/codex-limits.test.ts`): M7 (own `codexHomes` removed, `limits.ts:216`) → exit 1; reviewer's own (poll the parent folder via `slice`) → exit 1; clean → exit 0 (57/57). pnpm install --frozen-lockfile exit 0.
>
> Review depth: low — ticket mutation-2026-12-13 09
> Review tokens: 56852
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head 9cd6ce630, now de08b70fb.
