# Code story — mutation-2026-12-13-r12 03: Code story по кнопке: verdict-ы аккаунта Project-а, язык отчётов и регистр имени репозитория

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Код был верен, но три его места ничем не держались. `StoryMaker` (`src/main/stories/by-button.ts`) собирает Code story
по кнопке. Выжившие mutant-ы: S23-M3 берёт verdict-ы review у пользователя gh, а не у аккаунта Project-а
(`account ?? viewer` → `viewer ?? account`, `:368`); S23-M1 — `profileLanguage` всегда отвечает `en` (`:114`);
S23-M2 сравнивает slug репозитория с учётом регистра (`:179`). С каждым из них все test-ы файла были зелёные.

- Требование: [Что происходит](../issues/03-code-story-по-кнопке-verdict-ы-аккаунта-project-а-язык-и-регистр-repo.md#что-происходит)

## 2. Test: verdict-ы идут от аккаунта Project-а, а не от пользователя gh

Code: `test/contract/story-by-button.test.ts:288-308` · key lines: 294, 298, 299, 306, 307

```ts
  it("the gh user and the Project's account differ: the verdicts are the account's, not the gh user's", async () => {
    const botVerdict = 'VERIFIED\n\nThe Harness reviewer: the total is in whole cents.'
    const humanVerdict = 'REJECTED\n\nThe gh user: a word of the human, not of the Harness.'
    const world = deps({ author: 'dev-me', viewer: 'dev-me', heads: {} })
    const maker = new StoryMaker({
      ...world,
      account: () => Promise.resolve('worfy-bot'),
      pr: async (repo, number) => ({
        ...(await world.pr(repo, number)),
        comments: [
          { author: 'dev-me', body: humanVerdict },
          { author: 'worfy-bot', body: botVerdict },
        ],
      }),
    })
    const made = await make(maker, PR)
    expect(made.outcome.status).toBe('story')
    const { prompt } = requests[0]!
    expect(prompt).toContain(`=== Review verdict 1 ===\n${botVerdict}`)
    expect(prompt).not.toContain(humanVerdict)
  })
```

- Что делает: viewer gh — `dev-me`, аккаунт Project-а — `worfy-bot`; у каждого в PR комментарий с verdict-ом, тексты
  разные. Требует, чтобы в запрос попал verdict `worfy-bot`, а verdict `dev-me` — нет.
- Почему здесь: Ticket называет этот файл и блок «the story of a PR made by the button»; поле `account` переопределено
  так же, как test Epic-а переопределяет `language`.
- Без него: mutant S23-M3 выживает. Когда Harness пишет verdict-ы под своим аккаунтом, story берёт слова человека и
  теряет verdict-ы reviewer-ов.
- Требование: [Готово, когда, п. 1](../issues/03-code-story-по-кнопке-verdict-ы-аккаунта-project-а-язык-и-регистр-repo.md#готово-когда)
- Риски и пробелы test-ов: случай «аккаунт Project-а не прочитан, берётся viewer» (`account` → null) этот test не
  проверяет.

## 3. Test: язык story из `language.reports` Profile-а

Code: `test/contract/story-by-button.test.ts:310-314` · key lines: 311, 312, 313

```ts
  it('the language of the story is the Profile\'s `language.reports`: the object form and the bare string; `en` otherwise', () => {
    expect(profileLanguage('{"reports":"ru","team":"en"}')).toBe('ru')
    expect(profileLanguage('ru\n')).toBe('ru')
    expect(profileLanguage('{"reports":"en"}')).toBe('en')
  })
```

- Что делает: зовёт `profileLanguage` с обеими формами ответа `profile --field language` — объектом и голой строкой —
  и с контролем `en`.
- Почему здесь: Ticket называет `profileLanguage` и эти три входа; до этого test-а её не вызывал ни один test.
- Без него: mutant S23-M1 выживает, и Project с языком отчётов `ru` получает Code stories на английском.
- Требование: [Готово, когда, п. 2](../issues/03-code-story-по-кнопке-verdict-ы-аккаунта-project-а-язык-и-регистр-repo.md#готово-когда)
- Риски и пробелы test-ов: вызов из `src/main/ipc/stories.ts:239` (как ответ `profile` доходит до функции) test не
  проверяет.

## 4. Test: репозиторий находится при любом регистре

Code: `test/contract/story-by-button.test.ts:316-325` · key lines: 318, 322, 323

```ts
  it('the repository a PR is asked in is found whatever the case of its name or of its remote', async () => {
    // Asked with GitHub's case, the remote in lower case.
    const made = await make(new StoryMaker(deps({ author: 'dev-me', viewer: 'dev-me', heads: {} })), { kind: 'pr', repo: 'Shop/Demo-Cart', number: 212 })
    expect(made).toMatchObject({ key: 'shop/demo-cart#212', outcome: { status: 'story' } })
    // The remote with GitHub's case, asked in lower case.
    const upper = deps({ author: 'dev-me', viewer: 'dev-me', heads: {} })
    const again = await make(new StoryMaker({ ...upper, repos: () => Promise.resolve([{ ...REPO, slug: 'Shop/Demo-Cart', folder: join(base, 'project') }]) }), PR, 's2')
    expect(again).toMatchObject({ key: 'Shop/Demo-Cart#212', outcome: { status: 'story' } })
    expect(prRepos).toEqual(['shop/demo-cart', 'Shop/Demo-Cart'])
  })
```

- Что делает: первая половина — сценарий Ticket-а: запрос `Shop/Demo-Cart`, remote в нижнем регистре. Вторая — remote
  с регистром GitHub, запрос `shop/demo-cart`. Обе дают story, и PR читается в найденном репозитории.
- Почему здесь: сценарий Ticket-а mutant S23-M2 не ловит: `wanted` уже в нижнем регистре, и slug в нижнем регистре
  совпадает и с mutant-ом (проверено: exit 0). Mutant виден, только когда регистр есть у самого slug-а, — это вторая
  половина.
- Без него: mutant S23-M2 выживает, и story по PR репозитория, чей remote записан с заглавными буквами, падает с
  «… is not a repository of this Project».
- Требование: [Готово, когда, п. 3](../issues/03-code-story-по-кнопке-verdict-ы-аккаунта-project-а-язык-и-регистр-repo.md#готово-когда)
- Риски и пробелы test-ов: поиск по имени репозитория в Profile-е (`one.name`, вторая ветка `repoNamed`) этот test не
  проверяет.

## 5. Что сознательно не меняли

`src/main/stories/by-button.ts` не тронут: без mutant-ов все test-ы зелёные. Существующие test-ы файла не менялись;
в его import добавлен только `profileLanguage`.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/story-by-button.test.ts` — exit 1 с каждым из mutant-ов S23-M3,
  S23-M1, S23-M2 (красный только свой новый test), exit 0 без них (24 passed).
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0.

## Проверить себя

1. Почему сценарий из Ticket-а («запрос `Shop/Demo-Cart`, remote в нижнем регистре») не ловит mutant S23-M2?
   Ответ: запрос приводится к нижнему регистру до сравнения, а slug и так в нижнем регистре: `one.slug === wanted`
   верно и с mutant-ом. Mutant ломает только slug с заглавными буквами.
   Строки: `test/contract/story-by-button.test.ts:320-323`
2. Почему в test-е verdict-ов viewer и аккаунт Project-а разные?
   Ответ: когда они совпадают, `account ?? viewer` и `viewer ?? account` дают одного и того же автора, и разницы не
   видно; только разные логины показывают, чьи verdict-ы берутся.
   Строки: `test/contract/story-by-button.test.ts:291-299`
