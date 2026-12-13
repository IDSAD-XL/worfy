# Code story — mutation-2026-12-13-r9 04: старый ответ `prInbox.get` не заменяет новый в Pull requests

Kind: pr · Epic: mutation-2026-12-13-r9 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Renderer держит одну копию PR inbox на Project. Каждый запрос `prInbox.get` получает номер, и ответ кладётся в копию,
только если он новейший из пришедших. Mutation testing нашёл выживший mutant M2: без проверки порядка запросов в
`newest` все test-ы оставались зелёными, хотя старый ответ, пришедший после нового, тогда заменяет свежий snapshot.
Test-ы чтения при открытии вида отвечали на обычный запрос сразу, и ответы всегда приходили по порядку.

- Требование: [Что происходит](../issues/04-старый-ответ-prinbox-get-не-заменяет-новый.md#что-происходит)

## 2. Правило, которое охраняет test

Code: `src/renderer/pr-inbox/usePrInbox.ts:52-56` · key lines: 53

```ts
function newest(projectId: string, request: number): boolean {
  if (!users.has(projectId) || (applied.get(projectId) ?? 0) > request) return false
  applied.set(projectId, request)
  return true
}
```

- Что делает: отбрасывает ответ, если копия Project-а уже держит ответ на запрос с большим номером; иначе запоминает
  номер этого запроса. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку 53 местом выжившего mutant-а M2.
- Без него: ответ на обычный запрос, пришедший после чтения при открытии вида, показывает устаревший список до
  следующего чтения.
- Требование: [Что происходит](../issues/04-старый-ответ-prinbox-get-не-заменяет-новый.md#что-происходит)
- Риски и пробелы test-ов: порядок ответов `prInbox.markSeen` против `prInbox.get` (та же `newest`) новый test не
  проверяет; Ticket этого не просит.

## 3. Новый test: ответы приходят не по порядку

Code: `test/unit/pr-inbox-view.test.tsx:1408-1440` · key lines: 1418, 1419, 1420, 1436, 1438, 1439

```tsx
  it('an earlier answer that comes after the read on opening does not replace its newer snapshot (mutation-2026-12-13-r9 ticket 04)', async () => {
    const older = snapshotOf('web-00000001', { groups: [{ group: 'ready', rows: [row(API, 120, { title: 'Old title' })] }] })
    const newer = snapshotOf('web-00000001', { groups: [{ group: 'ready', rows: [row(API, 120, { title: 'New title' })] }] })
    // The first, plain request is held until the test answers it; the read on opening answers at once.
    let answerFirst: (result: IpcResult<unknown>) => void = () => undefined
    preload({
      inbox: { 'web-00000001': older },
      models: { [WEB_ROOT]: WEB_MODEL },
      answers: {
        'prInbox.get': (input) =>
          (input as { opened?: boolean }).opened === true
            ? { ok: true, value: newer }
            : new Promise<IpcResult<unknown>>((resolve) => {
                answerFirst = resolve
              }),
      },
    })
    const { PullRequestsView } = await import('../../src/renderer/pr-inbox/PrInboxView')
    const { setView } = await import('../../src/renderer/session/navigation')
    render(<PullRequestsView />)
    await waitFor(() => expect(main.calls.filter((call) => call.channel === 'prInbox.get')).toHaveLength(1))

    await act(async () => setView('pull-requests'))
    await waitFor(() => expect(openReads()).toHaveLength(1))
    // The title shows in the row and in the pane of the selected PR.
    await waitFor(() => expect(screen.queryAllByText('New title').length).toBeGreaterThan(0))

    // The plain request asked before the read answers last, with the older snapshot: it is dropped.
    await act(async () => answerFirst({ ok: true, value: older }))
    await act(async () => Promise.resolve())
    expect(screen.queryAllByText('New title').length).toBeGreaterThan(0)
    expect(screen.queryAllByText('Old title')).toHaveLength(0)
  })
```

- Что делает: первый, обычный `prInbox.get` придержан на promise, который test отпускает сам; чтение с
  `opened: true` отвечает snapshot-ом «New title» сразу. Test ждёт, пока вид смонтирован и первый запрос ушёл, затем
  показывает вид, ждёт «New title», отпускает первый запрос со snapshot-ом «Old title» и проверяет, что список не
  сменился.
- Почему здесь: Ticket просит test в блоке «the read on opening the view (worfy-polish 125)» этого файла, с ответами
  через `answers` у `preload` и своим render, потому что `view()` ждёт строк, а первый ответ придержан.
- Без него: mutant M2 и ещё два (убрано `applied.set`; в `load` ответ кладётся без проверки `newest`) проходят
  незамеченными.
- Требование: [Готово, когда, п. 1](../issues/04-старый-ответ-prinbox-get-не-заменяет-новый.md#готово-когда)
- Риски и пробелы test-ов: `queryAllByText`, потому что заголовок выбранного PR виден и в строке, и в панели. Порядок
  ответов задают promise-ы test-а, не таймеры.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/pr-inbox-view.test.tsx` — exit 0, 100 passed.
- Mutant M2 (убрано `|| (applied.get(projectId) ?? 0) > request`): та же команда — exit 1, красный только новый test.
- Mutant «убрано `applied.set(projectId, request)`»: exit 1, красный только новый test.
- Mutant «в `load` вызов `newest` без `return`»: exit 1, красный только новый test.
- Остальные test-ы, которые импортируют `usePrInbox` (approvals-chip, pr-inbox-open, pr-search-view,
  review-threads-badge) — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему чтение при открытии вида отвечает раньше обычного запроса, хотя спрошено позже, и что тогда должно
   остаться в списке?
   Ответ: test придерживает первый, обычный запрос на своём promise; ответ чтения с большим номером запроса
   кладётся первым, а старый ответ с меньшим номером `newest` отбрасывает.
   Строки: `test/unit/pr-inbox-view.test.tsx:1418-1420`, `src/renderer/pr-inbox/usePrInbox.ts:53`
2. Почему test ждёт первого вызова `prInbox.get` до `setView('pull-requests')`?
   Ответ: `readPrInboxOnOpen` спрашивает main только для Project-а, который окно уже держит; до монтирования хука
   чтения при открытии не было бы, и порядок номеров запросов был бы другим.
   Строки: `test/unit/pr-inbox-view.test.tsx:1428`, `src/renderer/pr-inbox/usePrInbox.ts:130-132`
