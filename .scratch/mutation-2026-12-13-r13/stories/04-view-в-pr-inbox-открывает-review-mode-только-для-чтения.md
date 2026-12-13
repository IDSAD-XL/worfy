# Code story — mutation-2026-12-13-r13 04: «View» в PR Inbox открывает Review mode только для чтения; resolved thread не считается в дереве файлов

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Кнопка «View» строки PR Inbox открывает Review mode только для чтения: `openReviewMode(…, 'myself', true)` кладёт
`readOnly: true` в store. Ни один test не открывал Review mode так на своей Machine, где prop `readOnly` — `null`:
read-only test-ы передавали строку причины. Поэтому mutant S22-M1 (`local = readOnly === null`) выживал, хотя с ним
«View» создаёт черновик review через `prReview.start`. Второй выживший mutant, S22-M2, убирает `!thread.isResolved &&`
из счётчика дерева файлов: фикстура давала только открытый thread, и resolved thread-ы, посчитанные как открытые, никто
не замечал. Код не менялся: оба новых test-а на нём зелёные.

- Требование: [Что происходит](../issues/04-view-в-pr-inbox-открывает-review-mode-только-для-чтения.md#что-происходит)

## 2. Где Review mode решает, можно ли править

Code: `src/renderer/pr-review/ReviewMode.tsx:82-82` · key lines: 82

```tsx
  const local = readOnly === null && open?.readOnly !== true
```

- Что делает: Review mode правит черновик только когда нет причины «только чтение» в prop-е и store не открыт как
  read only; иначе в шапке chip «Read only», черновик не читается и не создаётся.
- Почему здесь: Ticket называет эту строку местом mutant-а S22-M1; почему «View» открывает именно read only — not
  recorded.
- Без него: «View» на своей Machine создаёт черновик review, хотя человек просил только посмотреть.
- Требование: [Что происходит](../issues/04-view-в-pr-inbox-открывает-review-mode-только-для-чтения.md#что-происходит)
- Риски и пробелы test-ов: кнопка «View» в `PrInboxView.tsx` сама не нажимается в test-е; test открывает Review mode
  тем же вызовом `openReviewMode(…, true)`, который она делает.

## 3. Счётчик thread-ов в дереве файлов

Code: `src/renderer/pr-review/ReviewMode.tsx:375-375` · key lines: 375

```tsx
  const threadsOf = (path: string): number => row.threads.filter((thread) => !thread.isResolved && thread.path === path).length
```

- Что делает: считает у файла только открытые thread-ы GitHub; к ним прибавляются комментарии черновика, и сумма
  стоит в `pr-review-tree-count`.
- Почему здесь: Ticket называет эту строку местом mutant-а S22-M2; почему resolved не считаются — not recorded.
- Без него: у файла, где все обсуждения решены, стоит число, и человек ищет несуществующий открытый thread.
- Требование: [Что происходит](../issues/04-view-в-pr-inbox-открывает-review-mode-только-для-чтения.md#что-происходит)
- Риски и пробелы test-ов: смесь resolved и открытых thread-ов на одном файле отдельным test-ом не проверена.

## 4. Два новых test-а

Code: `test/unit/review-mode.test.tsx:504-523` · key lines: 507, 508, 511, 512, 518, 522

```tsx
  it('View on this Machine (opened read only, no read-only reason): «Read only», no draft started (mutation-2026-12-13-r13 04)', async () => {
    preload()
    const mode = { ...(await import('../../src/renderer/pr-review/ReviewMode')), ...(await import('../../src/renderer/pr-review/review-store')) }
    mode.openReviewMode({ projectId: PROJECT, repo: REPO, number: NUMBER }, 'myself', true)
    render(<mode.ReviewMode projectId={PROJECT} row={row()} readOnly={null} onRefresh={vi.fn()} />)
    await waitFor(() => expect(screen.getAllByTestId('changes-tree-file')).toHaveLength(2))
    await waitFor(() => expect(screen.getAllByTestId('changes-hunk').length).toBeGreaterThan(0))
    expect(screen.getByTestId('pr-review-read-only').textContent).toBe('Read only')
    expect(calls('prReview.start')).toEqual([])
    expect(calls('prReview.draft')).toEqual([])
  })

  it('a resolved thread is not counted in the tree: the file whose threads are all resolved has no number (mutation-2026-12-13-r13 04)', async () => {
    preload()
    const open = row().threads[0]!
    await mountReview({ row: row({ threads: [{ ...open, isResolved: true }] }) })
    await waitFor(() => expect(calls('prReview.start')).toHaveLength(1))
    await waitFor(() => expect(screen.getAllByTestId('changes-hunk').length).toBeGreaterThan(0))
    expect(within(treeFile('src/net/retry.ts')).queryByTestId('pr-review-tree-count')).toBeNull()
  })
```

- Что делает: первый test открывает Review mode как «View» (store `readOnly: true`, prop `readOnly` — `null`) и
  требует chip «Read only» и ни одного `prReview.start` и `prReview.draft`; второй даёт фикстурный thread с
  `isResolved: true` и требует, чтобы у `src/net/retry.ts` в дереве не было числа.
- Почему здесь: Ticket просит test-ы в блоке «Review mode» этого файла и запрещает менять `mountReview`, поэтому
  первый test открывает Review mode сам. Ожидание hunk-ов стоит перед проверками, чтобы эффекты после загрузки файлов
  (где Review mode зовёт `prReview.start`) успели отработать; во втором test-е ожидание `prReview.start` значит, что
  черновик прочитан и комментарии черновика уже учтены в счётчике.
- Без него: любой из двух mutant-ов проходит незамеченным.
- Требование: [Готово, когда](../issues/04-view-в-pr-inbox-открывает-review-mode-только-для-чтения.md#готово-когда)
- Риски и пробелы test-ов: проверено только отсутствие числа; что resolved thread всё ещё виден в diff — не проверено.

## 5. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/review-mode.test.tsx test/unit/review-comments.test.tsx` —
  exit 0, 51 passed.
- Mutant S22-M1 (`local = readOnly === null`): `node scripts/vitest-electron.mjs test/unit/review-mode.test.tsx` —
  exit 1, красный только test «View on this Machine».
- Mutant S22-M2 (`!thread.isResolved &&` убрано): та же команда — exit 1, красный только test resolved thread-а.
- Ещё один mutant: условие chip-а `!local` → `readOnly !== null` — exit 1, красный test «View on this Machine».
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему первый test передаёт `readOnly={null}`, а не строку причины, как прежний read-only test?
   Ответ: со строкой `local` ложен уже по первой половине условия, и вторая половина (`open?.readOnly !== true`),
   которую убирает mutant, не проверяется; «View» на своей Machine даёт именно `null`.
   Строки: `src/renderer/pr-review/ReviewMode.tsx:82`, `test/unit/review-mode.test.tsx:507-508`
2. Зачем второй test ждёт `prReview.start` до проверки числа у файла?
   Ответ: счётчик складывает thread-ы GitHub и комментарии черновика; проверка до прочтения черновика могла бы пройти
   раньше, чем дерево получит окончательное число.
   Строки: `src/renderer/pr-review/ReviewMode.tsx:375`, `test/unit/review-mode.test.tsx:520-522`
