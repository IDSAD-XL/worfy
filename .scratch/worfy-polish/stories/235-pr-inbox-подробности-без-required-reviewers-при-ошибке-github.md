# Code story — worfy-polish 235: PR inbox и PR search: подробности PR читаются, когда GitHub падает на required reviewers ruleset-а

Kind: pr · Epic: worfy-polish · Ticket: 235 · PR: - · Language: ru

## 1. Что было не так

GitHub отвечает на запрос подробностей PR внутренней ошибкой «Something went wrong while executing your query», если
в запросе есть `requiredReviewers` ruleset-а некоторых репозиториев. Поиск при этом отвечает. Из-за одного поля
падало всё чтение inbox Project-а: вид писал «The last read failed», backoff рос до 30 минут. PR search читает PR вне
inbox тем же запросом и падал так же.

- Требование: [Что происходит](../issues/235-pr-inbox-подробности-без-required-reviewers-при-ошибке-github.md#что-происходит)

## 2. Лёгкий запрос и признак внутренней ошибки

Code: `src/main/github/inbox.ts:107-118` · key lines: 107, 109, 118

```ts
export const PULL_FIELDS = pullFields(true)
/** PULL_FIELDS without the rulesets' required reviewers: the light query of a repository GitHub fails on them. */
export const PULL_FIELDS_LIGHT = pullFields(false)

/**
 * GitHub's internal error of a GraphQL query ("Something went wrong while executing your query on <time>. Please
 * include `<id>` …"). GitHub answers so, every time, for the required reviewers of the rulesets of some repositories
 * (worfy-polish 235): the details of their PRs are then read with PULL_FIELDS_LIGHT. GitHub's timeout starts with the
 * same words ("… This may be the result of a timeout, or it could be a GitHub bug.", with HTTP 502, 504 or 200): it
 * stays a timeout (failureOf), never this error.
 */
export const isGithubInternalError = (reason: string): boolean => /\bSomething went wrong while executing your query\b/u.test(reason) && failureOf(reason) !== 'timeout'
```

- Что делает: полный запрос (`PULL_FIELDS`) и лёгкий (`PULL_FIELDS_LIGHT`) собираются одной функцией `pullFields` и
  отличаются только `requiredReviewers { minimumApprovals }` в правилах ruleset-а. `isGithubInternalError` узнаёт
  внутреннюю ошибку GitHub по её тексту, но не timeout GitHub-а с теми же первыми словами: его `failureOf` считает
  timeout-ом (раунд 2 review), и страница делится пополам, как раньше.
- Почему здесь: тикет называет `PULL_FIELDS`/`BASE_RULES` в `src/main/github/inbox.ts`; PR search берёт запрос
  отсюда же (`detailsArgs`).
- Без него: нечем прочитать PR такого репозитория, и нечем отличить эту ошибку от любой другой.
- Требование: [Что строить, пункт 1](../issues/235-pr-inbox-подробности-без-required-reviewers-при-ошибке-github.md#что-строить)
- Риски и пробелы test-ов: текст ошибки взят из одного воспроизведения Orchestrator-а; GitHub может сменить
  формулировку, и тогда чтение снова упадёт целиком, как до тикета. Настоящий GitHub test-ы не спрашивают (только
  gh-stand-in).

## 3. Деление страницы и память о репозитории

Code: `src/main/github/inbox.ts:882-903` · key lines: 883, 895, 897, 899, 900

```ts
  private async readPage(page: readonly PullRef[], root: string, env: GhEnv, cache: AccountCache, repos: ReadonlyMap<string, string>, light = false): Promise<void> {
    const known = light ? [] : page.filter((ref) => cache.lightRepos.has(repoKeyOf(ref)))
    if (known.length > 0) {
      const whole = page.filter((ref) => !known.includes(ref))
      if (whole.length > 0) await this.readPage(whole, root, env, cache, repos)
      await this.readPage(known, root, env, cache, repos, true)
      return
    }
    let stdout: string
    try {
      stdout = await this.withRetries(() => this.options.run(detailsArgs(page, !light), root, env), (kind) => kind === 'unavailable' || page.length === 1)
    } catch (error) {
      const reason = messageOf(error)
      if (!light && isGithubInternalError(reason)) {
        const groups = byRepository(page, repoKeyOf)
        if (groups.length > 1) for (const group of groups) await this.readPage(group, root, env, cache, repos)
        else {
          await this.readPage(page, root, env, cache, repos, true)
          cache.lightRepos.add(repoKeyOf(page[0]!))
        }
        return
      }
```

- Что делает: страница из нескольких репозиториев после внутренней ошибки читается заново по репозиториям, каждый
  полным запросом. Страница одного репозитория — один раз лёгким. Ответил — репозиторий попадает в `lightRepos` кеша
  аккаунта, и следующие чтения отделяют его PR от страницы и сразу шлют лёгкий запрос. Лёгкий запрос упал — ошибка
  уходит наружу до `lightRepos.add`, и чтение падает, как раньше. Внутри лёгкого чтения (`light`) ветка не срабатывает
  второй раз.
- Почему здесь: тикет называет `readPage` и кеш аккаунта (`AccountCache`); способ деления страницы тикет оставил
  агенту.
- Без него: либо каждый PR из исправного репозитория терял бы свои required reviewers, либо каждое чтение раз в
  5 минут тратило бы лишний упавший вызов.
- Требование: [Что строить, пункты 3 и 5](../issues/235-pr-inbox-подробности-без-required-reviewers-при-ошибке-github.md#что-строить)
- Риски и пробелы test-ов: первое чтение страницы со смесью стоит одну упавшую страницу, по запросу на репозиторий и
  лёгкий запрос. Память живёт до рестарта worfy: если GitHub починит ruleset, PR репозитория так и будут читаться без
  required reviewers до рестарта (решение тикета). Внутренняя ошибка не из-за `requiredReviewers` тоже получает один
  лёгкий запрос; если он ответил, репозиторий запоминается как лёгкий.

## 4. Неизвестные required reviewers — решает GitHub

Code: `src/main/github/inbox.ts:309-309` · key lines: 309

```ts
    rules: reviewers ? rules : rules.map((rule) => ({ ...rule, moreRules: true })),
```

- Что делает: у PR, прочитанного лёгким запросом, каждое правило PULL_REQUEST получает `moreRules: true`, и
  `approvalsOf` берёт решение из `reviewDecision` GitHub-а (`decidedBy: 'github'`). Число одобрений считается как
  раньше.
- Почему здесь: тикет говорит, что `requiredReviewers` нужен только для `moreRules` и что
  `src/shared/github/approvals.ts` не меняется, если `moreRules` хватает.
- Без него: worfy счёл бы правило выполненным по своему счёту и показал бы зелёный там, где GitHub ещё ждёт
  required reviewer-а.
- Требование: [Что строить, пункт 2](../issues/235-pr-inbox-подробности-без-required-reviewers-при-ошибке-github.md#что-строить)
- Риски и пробелы test-ов: правило, где `requiredReviewers` на деле пуст, тоже уходит в «решает GitHub» — этого не
  узнать без поля.

## 5. PR search: ошибка в теле ответа

Code: `src/main/github/pr-search.ts:434-446` · key lines: 437, 438, 443, 444

```ts
    const answer = await this.call(pullArgs(refs, !light), root, env)
    const parsed = detailsSchema.safeParse(answer.json)
    const data = parsed.success ? parsed.data.data : null
    if (data == null && !light && isGithubInternalError(`${githubWords(answer)} ${answer.reason}`)) {
      const groups = byRepository(page, (each) => each.repo)
      if (groups.length > 1) {
        for (const group of groups) if (!(await this.read(group, root, env, account, viewer, notices))) return false
        return true
      }
      const read = await this.read(page, root, env, account, viewer, notices, true)
      if (read) this.lightRepos.set(account ?? '', lightRepos.add(page[0]!.repo.toLowerCase()))
      return read
    }
```

- Что делает: PR search читает с `-i`, и ответ без `data` с ошибкой в теле узнаётся по словам GitHub и причине `gh`.
  Дальше то же, что в inbox: деление по репозиториям, лёгкий запрос, память `lightRepos` по аккаунту в самом
  `PrSearch`.
- Почему здесь: тикет называет `pullArgs` и чтение подробностей в `src/main/github/pr-search.ts` и оставляет разбор
  агенту.
- Без него: PR вне inbox из такого репозитория показывался бы с уведомлением `failed`.
- Требование: [Что строить, пункт 4](../issues/235-pr-inbox-подробности-без-required-reviewers-при-ошибке-github.md#что-строить)
- Риски и пробелы test-ов: память PR search и память inbox раздельные: каждый из них один раз тратит упавший запрос
  на репозиторий после старта worfy.

## 6. Что сознательно не меняли

- `src/shared/github/approvals.ts`: `moreRules` хватает.
- Перевод `docs/features/ru/pr-inbox.md`: правится только английская страница (ADR-0088).

## 7. Как проверено

- `node scripts/vitest-electron.mjs` по 26 test-файлам, что импортируют `inbox.ts`, `pr-search.ts` или gh-stand-in —
  exit 0, 1163 test-а (раунд 2).
- Три новых test-а раунда 1 красные на коде `origin/main` (исходники `inbox.ts` и `pr-search.ts` временно
  возвращены). Два test-а раунда 2 с текстом timeout-а GitHub-а (inbox и PR search) красные на коде раунда 1.
- Mutant-ы, все красные: без `moreRules: true`; без `cache.lightRepos.add`; `isGithubInternalError`, узнающий и
  «Resource limits»; без записи `lightRepos` в PR search (выжил на первой версии test-а, test дописан). Раунд 2:
  без `failureOf(reason) !== 'timeout'` (это код раунда 1); без `!light` в `pr-search.ts` (зацикливается, test
  PR search «лёгкий запрос тоже падает» упирается в timeout).
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0 (в нём `evidence-check --changed`).

## Проверить себя

1. Почему после упавшего лёгкого запроса репозиторий не попадает в `lightRepos`?
   Ответ: ошибка лёгкого чтения выбрасывается из вложенного `readPage` раньше строки `cache.lightRepos.add`.
   Строки: `src/main/github/inbox.ts:899-900`
2. Почему ошибка «Resource limits for this query exceeded» не вызывает лёгкий запрос?
   Ответ: `isGithubInternalError` узнаёт только текст «Something went wrong while executing your query».
   Строки: `src/main/github/inbox.ts:118-118`
3. Откуда берётся решение «approved» для PR, прочитанного лёгким запросом?
   Ответ: из `reviewDecision` GitHub-а: правила получили `moreRules: true`, и свой счёт worfy не решает.
   Строки: `src/main/github/inbox.ts:309-309`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 delta d56966e32..e98ac23fb checked by the Orchestrator.
> - src/main/github/inbox.ts:118 — `isGithubInternalError` now excludes `failureOf(reason) === 'timeout'`, so GitHub's timeout answer ("… This may be the result of a timeout …", HTTP 502/504/200) goes the old way (halving in the inbox, the `failed` notice in the PR search); the PR search uses the same function. The answer seen on the real repositories ("… on <time>. Please include `<id>` when reporting this issue.", no HTTP 50x) still triggers the light query.
> - New tests: the timeout text in test/contract/pr-inbox.test.ts and test/contract/pr-search.test.ts; the PR search test where the light query fails too (kills the `!light` mutant at pr-search.ts:437).
> Commands: node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts test/contract/pr-search.test.ts test/contract/pr-inbox-approvals.test.ts exit 0 (107/107).
>
> Review depth: medium — ticket worfy-polish 235, narrow round on the rework delta
> Review tokens: not measured

Code: `src/main/github/inbox.ts:118-118` · key lines: 118

```ts
export const isGithubInternalError = (reason: string): boolean => /\bSomething went wrong while executing your query\b/u.test(reason) && failureOf(reason) !== 'timeout'
```
