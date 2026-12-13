# Code story — mutation-2026-12-13-r3 14: Changes requested на первом из двух PR Ticket-а остаётся на badge

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 14 · PR: - · Language: ru

## 1. Что было не так

Badge review на карточке Ticket-а и Pipeline board берут сводку PR-ов Ticket-а из `reviewsByTicket`. У Ticket-а
может быть несколько PR; сводка должна помнить changes requested, если он есть хотя бы на одном. Mutation testing
показал: если заменить `reviews.changesRequested || pull.changesRequested` на `pull.changesRequested`, все test-ы
остаются зелёными — test-ы badge берут по одному PR на Ticket, а test про два PR проверяет только threads. С таким
кодом changes requested на первом PR пропадает с badge, если второй PR без него.

- Требование: [Что происходит](../issues/14-changes-requested-первого-из-двух-pr-остаётся-на-badge.md#что-происходит)

## 2. Сводка второго PR Ticket-а

Code: `src/renderer/canvas/badges/review-threads.ts:59-61` · key lines: 61

```ts
      const reviews = byTicket.get(keyOf(owner))
      if (reviews === undefined) byTicket.set(keyOf(owner), { pulls: [pull], threads: pull.threads, changesRequested: pull.changesRequested, short })
      else byTicket.set(keyOf(owner), { pulls: [...reviews.pulls, pull], threads: reviews.threads + pull.threads, changesRequested: reviews.changesRequested || pull.changesRequested, short: reviews.short ?? short })
```

- Что делает: первый PR Ticket-а заводит сводку; каждый следующий дописывается в `pulls`, его threads прибавляются, а
  `changesRequested` остаётся истинным, если он был у любого из PR. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет эту строку (`:61`) местом выжившего mutant-а.
- Без него: человек не видит на badge и на Pipeline board, что reviewer ждёт правок по первому PR.
- Требование: [Что происходит](../issues/14-changes-requested-первого-из-двух-pr-остаётся-на-badge.md#что-происходит)
- Риски и пробелы test-ов: поле `short` (первый PR, которому не хватает approvals) новым test-ом не проверяется.

## 3. Test: два PR, changes requested только на первом

Code: `test/unit/review-threads-badge.test.tsx:233-246` · key lines: 235, 242, 245

```tsx
  it('a Ticket with two PRs, changes requested only on the first: the Ticket still waits for changes, and both PRs are its', async () => {
    tickets = [ticket(12, { repos: ['web', 'api'], prs: [{ repo: 'web', number: 41 }, { repo: 'api', number: 7 }] })]
    inbox = snapshotOf({ 'needs-fix': [row(WEB, 41, { reviewDecision: 'CHANGES_REQUESTED' })], waiting: [row(API, 7)] })
    const { reviewsByTicket, default: ReviewThreads } = await load()
    const reviews = reviewsByTicket(inbox, tickets).get('shop/12')
    expect(reviews?.pulls.map((pull) => [pull.repo, pull.number, pull.changesRequested])).toEqual([
      [WEB, 41, true],
      [API, 7, false],
    ])
    expect(reviews?.changesRequested).toBe(true)
    render(<ReviewThreads subject={subject(12)} />)
    await screen.findByTestId('badge-review-threads')
    expect(screen.getByTestId('review-threads-changes').textContent).toBe('changes requested')
  })
```

- Что делает: кладёт PR с `CHANGES_REQUESTED` в группу `needs-fix`, а PR без решения — в `waiting`, которая идёт позже,
  так что PR без решения обходится последним. Требует оба PR в `pulls` по порядку, `changesRequested: true` у Ticket-а и
  чип «changes requested» на badge.
- Почему здесь: Ticket просит новый test в блоке `ReviewThreads on a Ticket` этого файла.
- Без него: сводка может помнить решение только последнего PR, и ни один test этого не заметит.
- Требование: [Готово, когда, п. 1](../issues/14-changes-requested-первого-из-двух-pr-остаётся-на-badge.md#готово-когда)
- Риски и пробелы test-ов: Pipeline board читает ту же сводку, но его отрисовку этот test не проверяет.

## 4. Как проверено

- Mutant «`reviews.changesRequested || pull.changesRequested` → `pull.changesRequested`»:
  `node scripts/vitest-electron.mjs test/unit/review-threads-badge.test.tsx` — exit 1, красный только новый test.
- Mutant «`||` → `&&`»: та же команда — exit 1, красный только новый test.
- Mutant «`[...reviews.pulls, pull]` → `[pull]`»: та же команда — exit 1, красны новый test и два прежних.
- Без mutant-а: та же команда — exit 0, 22 test-а; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему PR с changes requested лежит в группе `needs-fix`, а второй PR — в `waiting`, а не наоборот?
   Ответ: сводка обходит PR в порядке групп; выживший mutant помнит решение только последнего PR, поэтому PR с changes
   requested должен идти первым, иначе mutant остался бы зелёным.
   Строки: `test/unit/review-threads-badge.test.tsx:235`, `src/renderer/canvas/badges/review-threads.ts:61`
2. Зачем test кроме `changesRequested` сводки проверяет ещё и `pulls`?
   Ответ: Ticket требует, чтобы оба PR остались в `pulls`; без этой проверки сводка, потерявшая первый PR, но
   сохранившая флаг, прошла бы.
   Строки: `test/unit/review-threads-badge.test.tsx:238-241`
