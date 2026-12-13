# Code story — mutation-2026-12-13-r12 02: Поиск PR после смены аккаунта GitHub не отвечает из памяти прошлого аккаунта

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Поиск PR (`PrSearch.run`) помнит ответ GitHub 60 секунд. Ключ памяти включает аккаунт GitHub Project-а. Mutation
testing показал: если убрать аккаунт из ключа, все test-ы остаются зелёными. Тогда 60 s после смены аккаунта тот же
поиск отвечает строками и viewer-ом прошлого аккаунта. Прежний test памяти идёт под одним аккаунтом, а test двух
аккаунтов проверяет `pull`, не `run`.

- Требование: [Что происходит](../issues/02-поиск-pr-после-смены-аккаунта-github-не-отвечает-из-памяти.md#что-происходит)

## 2. Ключ памяти, который охраняет test

Code: `src/main/github/pr-search.ts:292-297` · key lines: 293, 294, 297

```ts
    const account = await this.options.account(project.root)
    const accountKey = account ?? ''
    const memoryKey = JSON.stringify([project.id, accountKey, built.queries, pages])
    for (const [key, kept] of this.memory) if (now - kept.at >= PR_SEARCH_MEMORY_MS) this.memory.delete(key)
    const kept = this.memory.get(memoryKey)
    if (kept !== undefined) return { ...kept.result, fromMemory: true }
```

- Что делает: читает аккаунт Project-а на каждом поиске и кладёт его в ключ памяти вместе с id Project-а, строками
  запроса и страницами; совпавший ключ моложе 60 s отвечает из памяти. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет `memoryKey` (`:294`) местом выжившего mutant-а S16-M2; почему аккаунт входит именно в
  ключ, а не сбрасывает память при смене, not recorded.
- Без него: после смены аккаунта человек 60 s видит PR, которые видит прошлый аккаунт, и не видит своих.
- Требование: [Что происходит](../issues/02-поиск-pr-после-смены-аккаунта-github-не-отвечает-из-памяти.md#что-происходит)
- Риски и пробелы test-ов: test не проверяет viewer ответа: stub `graphql.json` отдаёт один viewer на всех.

## 3. Test: смена аккаунта между двумя одинаковыми поисками

Code: `test/contract/pr-search.test.ts:230-246` · key lines: 236, 238, 241, 242, 243, 244

```ts
  it('the Project switched its GitHub account: the same search within 60 s asks GitHub again as the new account, not the memory of the old one (mutation-2026-12-13-r12 02)', async () => {
    const bench = setUp([stubPull(WEB, 5)])
    writeFileSync(join(bench.gh.dir, 'tokens.json'), JSON.stringify({ [ME]: 'tok-me', 'dev-other': 'tok-other' }))
    bench.answers([{ q: PROJECT_Q, nodes: [node(WEB, 5)] }])
    const accounts = { current: ME }
    const search = new PrSearch({ run: bench.gh.run, account: async () => accounts.current, repos: async () => [API, WEB], inboxRow: () => null, rates: bench.inbox, now: () => bench.clock.now })
    const ask = async (): Promise<PrSearchResult> => prSearchResultSchema.parse(await search.run(bench.project, { text: 'retry', scope: 'project', cursor: null }))
    const first = await ask()
    expect(first.fromMemory).toBe(false)
    accounts.current = 'dev-other'
    bench.clock.now += 30_000
    const switched = await ask()
    expect(switched.fromMemory).toBe(false)
    expect(bench.searchCalls()).toHaveLength(2)
    expect(bench.gh.calls().filter((args) => args[0] === 'auth').map((args) => args[3])).toEqual([ME, 'dev-other'])
    expectNoWrite(bench.gh)
  })
```

- Что делает: свой `PrSearch`, чей `account()` отвечает `dev-me`, а после первого поиска — `dev-other`; второй поиск
  через 30 s должен уйти в GitHub (`fromMemory: false`, два вызова search), и `gh auth token` спрошен для обоих login-ов.
- Почему здесь: Ticket просит test в блоке «prSearch.run: the rows» рядом с test-ом памяти, по образцу test-а двух
  аккаунтов (`tokens.json`, свой `PrSearch`).
- Без него: аккаунт можно убрать из ключа памяти, и ни один test этого не заметит.
- Требование: [Что делаем](../issues/02-поиск-pr-после-смены-аккаунта-github-не-отвечает-из-памяти.md#что-делаем)
- Риски и пробелы test-ов: test меняет аккаунт одного Project-а; смена id Project-а покрыта ключом, но отдельным test-ом не проверена.

## 4. Как проверено

- Mutant S16-M2 «`accountKey` убран из `memoryKey`»: `node scripts/vitest-electron.mjs test/contract/pr-search.test.ts`
  — exit 1, красный только новый test.
- Mutant «`accountKey` всегда `''`»: та же команда — exit 1, красный новый test.
- Без mutant-ов: та же команда — exit 0, 35 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test проверяет вызовы `gh auth token`, а не viewer второго ответа?
   Ответ: stub отдаёт один viewer на всех, так что viewer ответа не меняется со сменой аккаунта; то, что поиск ушёл под новым аккаунтом, видно по token-у, который спрошен для `dev-other`.
   Строки: `test/contract/pr-search.test.ts:244`
2. Почему часы сдвинуты на 30 s, а не на 61 s?
   Ответ: после 60 s память устаревает сама, и второй поиск ушёл бы в GitHub и с mutant-ом; внутри 60 s отличить новый аккаунт может только ключ.
   Строки: `test/contract/pr-search.test.ts:240`, `src/main/github/pr-search.ts:295`
