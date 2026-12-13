# Code story — mutation-2026-12-13-r2 03: `refresh` PR inbox: закрытый PR уходит, «Review requested» только для текущего пользователя, репозиторий без учёта регистра

Kind: pr · Epic: mutation-2026-12-13-r2 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

`refresh(repo, number)` в `src/main/github/inbox.ts` перечитывает один PR вне очереди поиска. Его единственный test
проверял открытый PR, review у текущего пользователя и то же написание репозитория. Три mutant-а в `refresh`
оставались зелёными: влитый PR не уходит (M2), «Review requested» по чужому запросу (M3), репозиторий сравнивается
с учётом регистра (M4). Код при этом верен: PR добавляет только test-ы.

- Требование: [Что происходит](../issues/03-refresh-pr-inbox-закрытый-pr-чужой-review-регистр-репозитория.md#что-происходит)

## 2. Влитый PR уходит из inbox сразу после `refresh`

Code: `test/contract/pr-inbox.test.ts:327-341` · key lines: 332, 339, 340

```ts
  it('refresh(repo, number) drops a PR that is merged now, before the next search', async () => {
    const gh = world([stubPull(API, 1), stubPull(API, 2)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    expect(inbox.snapshot('p1').search?.found).toEqual([`${API}#1`, `${API}#2`])
    gh.set([stubPull(API, 1, { pull: { state: 'MERGED' } }), stubPull(API, 2)])
    clock += MINUTE

    await inbox.refresh(API, 1)
    expect(searches(gh)).toHaveLength(1)
    expect(detailsAsked(gh).at(-1)).toEqual([`${API}#1`])
    const snapshot = inbox.snapshot('p1')
    expect(rowsOf(snapshot)).toEqual([`${API}#2`])
    expect(snapshot.search?.found).toEqual([`${API}#2`])
  })
```

- Что делает: после поиска stand-in GitHub отдаёт PR 1 как `MERGED`; после `refresh` его нет ни в группах, ни в
  `search.found` — списке ключей, которые Project держит в inbox.
- Почему здесь: Ticket просит test рядом с test-ом `refresh`. Строк групп одних мало: PR не в состоянии `OPEN`
  отсекает и `groupOf` (`src/main/github/inbox-groups.ts:113`), так что mutant M2 по строкам групп не виден. Виден он
  только по `search.found` (`src/main/github/inbox.ts:641`).
- Без него: влитый PR оставался бы в inbox до следующего поиска, и ни один test этого не заметил бы.
- Требование: [Что делаем, пункт 1](../issues/03-refresh-pr-inbox-закрытый-pr-чужой-review-регистр-репозитория.md#что-делаем)
- Риски и пробелы test-ов: проверен только `MERGED`; `CLOSED` идёт по той же ветке условия, отдельно не проверен.

## 3. Review, который ждут от коллеги, — не «Review requested»

Code: `test/contract/pr-inbox.test.ts:343-356` · key lines: 347, 353, 355

```ts
  it('refresh(repo, number) of a new PR whose review waits on a colleague puts it in the inbox, not in needs-review', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    gh.set([stubPull(API, 1), stubPull(API, 5, { author: ANA, requested: ['dev-bob'], updatedAt: '2026-11-10T09:01:00Z' })])
    clock += MINUTE

    await inbox.refresh(API, 5)
    expect(detailsAsked(gh).at(-1)).toEqual([`${API}#5`])
    const snapshot = inbox.snapshot('p1')
    expect(snapshot.search?.found).toEqual([`${API}#1`, `${API}#5`])
    const needsReview = snapshot.groups.find((group) => group.group === 'needs-review')!
    expect(needsReview.rows.map((row) => row.number)).not.toContain(5)
  })
```

- Что делает: новый PR Ana, review запрошен у `dev-bob`, не у `ME`. После `refresh` PR в inbox (`search.found`), но
  не в группе `needs-review`.
- Почему здесь: Ticket называет этот test (пункт 2) и место рядом с test-ом `refresh`; почему «Review requested»
  считается только по текущему пользователю — not recorded.
- Без него: mutant M3 (`reviewRequested` по любому запросу, `src/main/github/inbox.ts:607`) зелёный — PR коллеги
  попал бы в «Review requested» человека.
- Требование: [Что делаем, пункт 2](../issues/03-refresh-pr-inbox-закрытый-pr-чужой-review-регистр-репозитория.md#что-делаем)
- Риски и пробелы test-ов: запрос review у команды (`Team`) этот test не проверяет.

## 4. Репозиторий в другом регистре

Code: `test/contract/pr-inbox.test.ts:358-373` · key lines: 360, 364, 367, 370

```ts
  it('refresh(repo, number) matches the repository of the Project in any letter case', async () => {
    // GitHub spells the repository in capitals, as its notification names it; the Project reads it in lower case.
    const spelled = API.toUpperCase()
    const gh = world([stubPull(spelled, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    gh.set([stubPull(spelled, 1), stubPull(spelled, 4, { author: ANA, requested: [ME], updatedAt: '2026-11-10T09:01:00Z' })])
    clock += MINUTE

    await inbox.refresh(spelled, 4)
    expect(detailsAsked(gh).at(-1)).toEqual([`${spelled}#4`])
    const snapshot = inbox.snapshot('p1')
    expect(snapshot.search?.found).toContain(`${API}#4`)
    const needsReview = snapshot.groups.find((group) => group.group === 'needs-review')!
    expect(needsReview.rows.map((row) => row.number)).toEqual([4])
  })
```

- Что делает: Project читает `demo-org/api`, а `refresh` зовут с `DEMO-ORG/API`. PR прочитан, стоит в inbox под
  ключом в нижнем регистре и в группе `needs-review`.
- Почему здесь: Ticket просит `refresh` с именем в другом регистре. PR в stand-in заведён под заглавным написанием, а
  не под `API`, как в Ticket-е: stand-in (`test/fixtures/gh/gh-stub.mjs:334`) сравнивает имя репозитория с учётом
  регистра, и с PR под `API` запрос `DEMO-ORG/API#4` вернул бы «нет такого PR» и без mutant-а. Stand-in вне следа
  Ticket-а и не менялся.
- Без него: mutant M4 (сравнение с учётом регистра, `src/main/github/inbox.ts:590`) зелёный — PR из уведомления в
  другом регистре не обновлялся бы.
- Требование: [Что делаем, пункт 3](../issues/03-refresh-pr-inbox-закрытый-pr-чужой-review-регистр-репозитория.md#что-делаем)
- Риски и пробелы test-ов: настоящий GitHub находит репозиторий без учёта регистра, stand-in — нет; test закрывает
  это расхождение написанием PR, а не правкой stand-in.

## 5. Что сознательно не меняли

- `src/main/github/inbox.ts` и stand-in `test/fixtures/gh/gh-stub.mjs` — без изменений; существующие test-ы не
  тронуты.
- Feature pages: поведение не менялось, страницы не правились.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts` без mutant-ов — exit 0, 66 из 66.
- С каждым mutant-ом отдельно — exit 1, падает ровно свой test: M2 (убрано `pull.state !== 'OPEN'`, `:606`), M3
  (`reviewRequested: pull.reviewRequests.length > 0`, `:607`), M4 (`each === repo`, `:590`).
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему test влитого PR проверяет `search.found`, а не только строки групп?
   - Ответ: PR не в состоянии `OPEN` не попадает ни в одну группу и с mutant-ом — его отсекает `groupOf`; остаться в
     inbox он может только в `state.members`, а их видно в `search.found`.
   - Строки: `test/contract/pr-inbox.test.ts:339-340`
2. Почему PR в stand-in заведён под заглавным написанием репозитория?
   - Ответ: stand-in ищет PR по имени с учётом регистра; под нижним регистром запрос в верхнем вернул бы «нет такого
     PR», и test был бы красным без mutant-а.
   - Строки: `test/contract/pr-inbox.test.ts:358-364`
3. Где PR коллеги стоит после `refresh`, если review запрошен не у текущего пользователя?
   - Ответ: в inbox (`search.found`), но не в `needs-review`.
   - Строки: `test/contract/pr-inbox.test.ts:353-355`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13-r2 03 (PR inbox refresh: a closed PR leaves, review requested only for the current user, repo compared case-insensitively). Test-only: no file under src/ changed, no existing test changed (only new tests). No sleep or timing bound added. The «Итог» line numbers and exit codes match.
>
> Mutants (`node scripts/vitest-electron.mjs <the PR's test file>`, each undone with git checkout): M2 (`inbox.ts:606`), M3 (`:607`), M4 (`:590`) → each exit 1, exactly its own test red; clean → exit 0 (66/66). Registering the PR upper-case in the gh stand-in (which compares case-sensitively) does not bypass line 590: the Project reads the lower-case name and `refresh` is called upper-case.
>
> Low (does not block): `test/contract/pr-inbox.test.ts:373-374` — no blank line before `it('11 PRs…')`.
> pnpm install --frozen-lockfile exit 0.
>
> Review depth: low — ticket mutation-2026-12-13-r2 03 (one reviewer for five test-only PRs)
> Review tokens: 90587 for the five PRs together
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head c3bed432c, now 6087c368f.

Code: `test/contract/pr-inbox.test.ts:373-374` · key lines: 373

```ts
  })
  it('11 PRs: their details in pages of 10 and 1', async () => {
```
