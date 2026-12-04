# Code story — worfy-ticket-path 06: Сводка Epic-а в шапке Epic frame: возвраты по Ticket-ам Epic-а, самые частые первыми

Kind: pr · Epic: worfy-ticket-path · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Сводки возвратов по Epic-у не было нигде: не видно, на какую Stage Ticket-ы Epic-а возвращаются чаще всего. Путь
одного Ticket-а уже читает reader Ticket-а 03, но сводка Epic-а из 28 Ticket-ов через него стоила бы 2 вызова `gh` на
Ticket. Владелец решил: сводка — по кнопке, вариант A прототипа (список по частоте), возвраты «новый commit · причина
неизвестна» — отдельной строкой.

- Требование: [Что происходит](../issues/06-сводка-epic-а.md#что-происходит)

## 2. Один поиск PR-ов на все ветки Epic-а

Code: `src/main/flight-recorder/github.ts:131-146` · key lines: 134, 135, 138, 144

```ts
      // The PRs of the branches under the prefix, by branch; null — no search, or a full page: each branch is looked up.
      let searched: Map<string, GithubPr[]> | null = null
      if (prefix !== null && branches.some((branch) => branch.startsWith(prefix))) {
        const found = prsOf(await gh(['pr', 'list', '--state', 'all', '--search', `head:${prefix}`, '--limit', String(PREFIX_SEARCH_LIMIT), '--json', PR_FIELDS]))
        if (found.length < PREFIX_SEARCH_LIMIT) {
          searched = new Map()
          // GitHub's search matches more than the prefix (words of a branch name): only the exact branches are kept.
          for (const pr of found) if (typeof pr.headRefName === 'string') searched.set(pr.headRefName, [...(searched.get(pr.headRefName) ?? []), pr])
        }
      }
      const prs: GithubPr[] = []
      for (const branch of branches) {
        const own =
          searched !== null && prefix !== null && branch.startsWith(prefix)
            ? (searched.get(branch) ?? []).slice(0, PRS_PER_BRANCH)
            : prsOf(await gh(['pr', 'list', '--state', 'all', '--head', branch, '--limit', String(PRS_PER_BRANCH), '--json', PR_FIELDS]))
```

- Что делает: с параметром `prefix` (`<epic>/`) PR-ы всех веток под ним берутся из одного
  `gh pr list --search head:<epic>/`, по точному имени ветки. Ветка вне префикса ищется прежним `--head`. Полная
  страница поиска (100 PR-ов) могла что-то потерять — тогда каждая ветка ищется отдельно.
- Почему здесь: Ticket просит взять поиск по префиксу ветки, если он даёт PR-ы Epic-а одним вызовом. Вызовы `gh` пути
  Ticket-а идут через `GithubReader` Flight Recorder-а, а не через `src/main/github/prs.ts`, который назван в Ticket-е.
- Без него: сводка Epic-а из 28 Ticket-ов стоила бы 56 вызовов `gh` вместо 29.
- Требование: [Что строить, пункт 2](../issues/06-сводка-epic-а.md#что-строить)
- Риски и пробелы test-ов: поиск проверен на настоящем GitHub один раз вручную; в test-ах отвечает stand-in. Индекс
  поиска GitHub может отставать: PR, открытый минуту назад, поиск может не найти, и сводка покажет такой Ticket без PR-а.

## 3. `readEpic`: пути всех Ticket-ов Epic-а по запросу

Code: `src/main/flight-recorder/ticket-path-reader.ts:205-231` · key lines: 207, 212, 217, 227

```ts
  async readEpic(projectId: string, epic: string): Promise<EpicTicketPath[]> {
    const root = this.options.projectRoot(projectId)
    const refs = (await this.options.tickets(root)).filter((ref) => ref.epic === epic).map(refOf)
    const kept = (ref: TicketRef): Entry | null => {
      const entry = this.entries.get(this.key(projectId, ref))
      return entry !== undefined && (entry.running !== null || (entry.state !== null && !this.stale(entry.state))) ? entry : null
    }
    const unread = refs.filter((ref) => kept(ref) === null)
    let shared: SharedRead | undefined
    if (unread.length > 0) {
      try {
        const profile = await this.options.profile(root)
        shared = { profile, github: asksGithub(profile) ? this.github.read(root, unread.map(branchOfTicket), { prefix: `${epic}/` }) : null }
      } catch {
        // Each Ticket's read asks the Profile again and fails with the reason.
      }
    }
    const paths: EpicTicketPath[] = []
    for (const ref of refs) {
      const entry = kept(ref)
      // The search holds the branches unread at the start only: a path forgotten by the poll, or failed and gone stale,
      // while this loop ran is read by its own branch.
      const own = unread.includes(ref) ? shared : undefined
      paths.push({ ticket: ticketIdOf(ref), state: await (entry?.running ?? entry?.state ?? this.fetch(projectId, ref, own)) })
    }
    return paths
  }
```

- Что делает: берёт только Ticket-ы этого Epic-а, по точному имени (Epic `ep2` в сводку `ep` не попадает). Пути,
  которые reader уже держит или читает, берутся как есть. Остальные читаются по одному, с одним чтением Profile и
  одним поиском GitHub на все их ветки, и остаются в памяти, как любой путь по запросу. Общий ответ поиска получают
  только Ticket-ы, непрочитанные в начале: путь, который опрос забыл или который успел устареть (`failed` старше 5
  минут), пока шёл цикл, читается по своей ветке. Опрос раз в 5 минут этот метод не вызывает.
- Почему здесь: Ticket требует читать пути через reader Ticket-а 03 один раз, по нажатию; spec — «сводка Epic-а
  строится по кнопке», на диске ничего.
- Без него: сводка либо читала бы каждый Ticket отдельно (2 вызова на Ticket), либо обходила бы кэш reader-а.
- Требование: [Что строить, пункт 2](../issues/06-сводка-epic-а.md#что-строить)
- Риски и пробелы test-ов: contract test считает вызовы на 28 Ticket-ах, второй вызов (0 новых), полную страницу,
  ветку вне префикса, Epic `ep2`, путь, забытый опросом во время чтения, и устаревший `failed` (review round 1: без
  исправления оба получали путь без PR-а). Если Profile не прочитан, каждый Ticket читает его ещё раз и получает
  `failed` — это не покрыто.

## 4. Подсчёт: пары по частоте, «причина неизвестна» отдельно

Code: `src/shared/flight-recorder/epic-returns.ts:74-83` · key lines: 76, 81, 82

```ts
export function epicReturns(paths: readonly Pick<TicketPath, 'ticket' | 'returns'>[]): EpicReturns {
  const all: Return[] = paths.flatMap((path) => path.returns.map((item) => ({ ...item, ticket: path.ticket })))
  const unknown = all.filter(isUnknown)
  return {
    tickets: paths.length,
    returns: all.length,
    pairs: pairsOf(all.filter((item) => !isUnknown(item))),
    unknown: { count: unknown.length, pairs: pairsOf(unknown), tickets: ticketsOf(unknown) },
  }
}
```

- Что делает: собирает возвраты путей всех Ticket-ов Epic-а. Возвраты с видимой причиной группирует по паре
  «откуда → куда», самые частые первыми, с причинами и номерами Ticket-ов. Возвраты «new commit · reason unknown» в
  пары не входят — они одна отдельная строка со своими парами и Ticket-ами.
- Почему здесь: решение владельца 2026-12-04, вопрос 2 spec-а — «сводка Epic-а считает такие возвраты отдельной
  строкой»; вопрос 3 — вариант A, список по частоте.
- Без него: возвраты без причины смешались бы с вердиктами Gate, и самая частая пара могла бы оказаться «новый commit».
- Требование: [Что строить, пункт 3](../issues/06-сводка-epic-а.md#что-строить)
- Риски и пробелы test-ов: равные по счёту пары идут в порядке, в каком встретились (по номерам Ticket-ов); unit test
  это проверяет.

## 5. «Returns» читает только при открытии

Code: `src/renderer/canvas/actions/EpicReturns.tsx:81-92` · key lines: 84, 87, 88

```tsx
  const onOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next)
      if (!next) return
      const call = ++asked.current
      setView({ kind: 'reading' })
      void invoke('epicReturns.read', { projectId, epic }).then((result) => {
        if (call === asked.current) setView(result.ok ? { kind: 'read', value: result.value } : { kind: 'failed', reason: result.error })
      })
    },
    [projectId, epic],
  )
```

- Что делает: popover спрашивает main (`epicReturns.read`, `project` и `read`) только когда открывается; пока ответа
  нет, показывает «Reading the paths of N Tickets…» с `role="status"`. Ответ прежнего открытия не показывается.
- Почему здесь: Ticket называет шапку Epic frame рядом с «N sessions» и «Code story»; действие встаёт туда через слот
  действий (`order = 47`), `EpicFrameNode.tsx` не меняется.
- Без него: сводка читалась бы при отрисовке frame-а — это чтение без нажатия, против решения владельца.
- Требование: [Что строить, пункт 1](../issues/06-сводка-epic-а.md#что-строить)
- Риски и пробелы test-ов: component test-ы на stand-in main; axe и открытие с клавиатуры в собранном приложении — e2e
  `test/e2e/epic-returns.spec.ts`, локально не запускался.

## 6. Что сознательно не меняли

- `src/shared/ipc/ticket-path.ts` не тронут: канал — в своём файле `src/shared/ipc/epic-returns.ts`.
- `src/main/github/prs.ts` и `EpicFrameNode.tsx` не менялись.
- Feature pages: сводку Epic-а описывает Ticket 07.

## 7. Как проверено

- `node scripts/vitest-electron.mjs` на test-ах затронутых модулей (сводка, действие, contract сводки, `link-access`,
  reader пути, канал `ticketPath`, GitHub Flight Recorder-а, возвраты night run-а, модель пути) — exit 0, 120 прошли;
  test-ы шапки Epic frame и Canvas (28 файлов) — exit 0; `main-thread-budget.test.ts` — exit 0.
- `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты 6 из 6 красные: полной странице поиска верят, поиск отвечает за ветку вне префикса, `readEpic` не передаёт
  общий поиск, новые commit-ы считаются в парах, редкие пары первыми, ответ прежнего открытия показывается.
- Review round 1: два новых contract test-а до исправления — exit 1 (путь `ep/02` без возвратов: прочитан против
  поиска без его ветки); после — exit 0. Мутанты 3 из 3 красные: Epic по префиксу имени (`startsWith`), общий поиск
  для всех Ticket-ов, `cause.kind: 'unknown'` в парах. Test-ы затронутых модулей (10 файлов, с бюджетом main thread) —
  exit 0, 143 прошли; `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему Ticket с веткой `feature/two` в Epic-е `ep` стоит лишний вызов `gh`, а остальные — нет?
   - Ответ: поиск `head:ep/` покрывает только ветки под префиксом; ветка вне него ищется своим `--head`.
   - Строки: `src/main/flight-recorder/github.ts:142-146`
2. Что будет, если поиск вернул ровно 100 PR-ов?
   - Ответ: страница полная и могла что-то потерять, поэтому результат не используется и каждая ветка ищется отдельно —
     для 28 Ticket-ов это 1 + 28 + 28 = 57 вызовов, всё ещё не больше 84.
   - Строки: `src/main/flight-recorder/github.ts:134-139`
3. Почему возврат, видимый только как новый commit, не попадает в пары «откуда → куда»?
   - Ответ: его причина неизвестна; по решению владельца он считается отдельной строкой, иначе смешался бы с вердиктами
     Gate.
   - Строки: `src/shared/flight-recorder/epic-returns.ts:75-82`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of worfy-ticket-path 06 (the Epic's returns summary in the Epic frame header), head 0cda18741 (rebased onto main with the merged red-main fix #2636), two lenses (correctness, tests), only the delta 3967cd839..0cda18741 on the three round-1 items.
>
> Checked and right:
> 1. The shared search answer goes only to Tickets unread at the start of the summary (src/main/flight-recorder/ticket-path-reader.ts:227-228; `unread` is taken from the same `refs` array, so the identity check holds). A Ticket the poll forgot mid-read and a `failed` path that went stale meanwhile are read by their own branch (`--head`). Mutant «shared for all» red: 2 new contract tests in test/contract/epic-returns.test.ts.
> 2. `ref.epic === epic` is pinned by an `ep2` Epic whose name starts with the Epic's: the round-1 mutant `ref.epic.startsWith(epic)` is red (6 tests, among them «gives the Tickets of the Epic only…»).
> 3. A return with `cause.kind: 'unknown'` goes to the «cause unknown» line, not to the pairs (test/unit/epic-returns.test.ts:83): the mutant without `'unknown'` in `isUnknown` (src/shared/flight-recorder/epic-returns.ts:36) is red.
>
> No new findings in the delta. The round-1 lows stay (not blocking): a second search when the popover is reopened during a read; «GitHub did not answer» paths kept in memory without a re-read; summaryOf with an unread Ticket and readEpic's failure paths untested; isUnknown/tally repeat ticket-path.ts.
>
> Ran (reviewers): vitest epic-returns ×3, ticket-path-reader, ticket-path-ipc, link-access, ci-scope-e2e: exit 0, 135 passed (both); pnpm typecheck exit 0 (both); 6 mutants, all red. Not run: e2e, axe and keyboard in the built app (CI).
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 226247

Code: `src/main/flight-recorder/ticket-path-reader.ts:227-228` · key lines: 227

```ts
      const own = unread.includes(ref) ? shared : undefined
      paths.push({ ticket: ticketIdOf(ref), state: await (entry?.running ?? entry?.state ?? this.fetch(projectId, ref, own)) })
```

Code: `test/unit/epic-returns.test.ts:83-83` · key lines: 83

```ts
  it('counts a return with no cause at all (a Run\'s Stage spans) on the unknown line too, never in the pairs', () => {
```

Code: `src/shared/flight-recorder/epic-returns.ts:36-36` · key lines: 36

```ts
const isUnknown = (item: PathReturn): boolean => item.cause.kind === 'new-commit' || item.cause.kind === 'unknown'
```
