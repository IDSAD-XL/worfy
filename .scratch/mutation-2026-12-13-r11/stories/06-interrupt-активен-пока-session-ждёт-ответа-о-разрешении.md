# Code story — mutation-2026-12-13-r11 06: Interrupt активен, пока Session ждёт ответа о разрешении

Kind: pr · Epic: mutation-2026-12-13-r11 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Код был верен, но одно его условие ничем не держалось. Шапка Session view включает кнопку Interrupt, пока ход идёт, а
ход, который ждёт ответа о разрешении, тоже идёт: `busy` включает состояние `needs_permission`. Mutant S19-M1 оставляет
в `busy` только `state === 'busy'`: пока Session ждёт ответа, Interrupt выключен, хотя alert в чате предлагает именно
его. Test-ы `needs_permission` проверяли alert и карточку запроса, а test Interrupt шёл в состоянии `busy`, и с
mutant-ом все 10 test-файлов SessionView были зелёные.

- Требование: [Что происходит](../issues/06-interrupt-активен-пока-session-ждёт-ответа-о-разрешении.md#что-происходит)

## 2. Test: Interrupt шапки включён и шлёт запрос, пока Session ждёт ответа

Code: `test/unit/session-view.test.tsx:1024-1034` · key lines: 1025, 1031, 1033

```tsx
  it('interrupts from the header while the Session waits for a permission answer this window cannot show', async () => {
    answers['orchestrator.view'] = () => ({ view: view({ state: 'needs_permission' }) })
    answers['agent.requests'] = () => ({ requests: [] })
    await mountPanel()
    await vi.waitFor(() => expect(screen.getByTestId('session-request-unseen').textContent).toBe('The Session waits for an answer this window cannot show. Interrupt refuses the request.'))
    const interrupt = screen.getByTestId('session-interrupt') as HTMLButtonElement
    expect(interrupt.textContent).toMatch(/^Interrupt/u)
    expect(interrupt.disabled).toBe(false)
    fireEvent.click(interrupt)
    expect(asked).toContainEqual({ channel: 'agent.interrupt', input: { sessionId: 'pending-1' } })
  })
```

- Что делает: открывает Session panel над Session в состоянии `needs_permission`, чей запрос окно не видело (main
  отвечает пустым списком запросов). Ждёт alert, который предлагает Interrupt, требует, чтобы кнопка Interrupt шапки
  была включена, нажимает её и требует запрос `agent.interrupt` для этой Session.
- Почему здесь: Ticket называет этот файл и блок «SessionPanel», рядом с test-ом «interrupts the running turn from the
  header».
- Без него: mutant S19-M1 выживает — человек не может остановить ход, который ждёт ответа, а test-ы зелёные.
- Требование: [Готово, когда, п. 1–2](../issues/06-interrupt-активен-пока-session-ждёт-ответа-о-разрешении.md#готово-когда)
- Риски и пробелы test-ов: test проверяет только случай, когда окно не видит запроса; Interrupt при видимой карточке
  запроса держит то же условие `busy`, отдельного test-а для него нет. Кнопку test берёт по `data-testid`, как
  соседний test Interrupt, и проверяет её текст.

## 3. Что сознательно не меняли

`src/renderer/session/SessionView.tsx` не тронут: без mutant-а test зелёный. Существующие test-ы не менялись.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx` — exit 1 с mutant-ом S19-M1
  (`busy = state === 'busy'`, красный только новый test), exit 0 без него (101 passed).
- Второй mutant — `disabled={state !== 'busy'}` у Interrupt шапки (`SessionView.tsx:556`) — тоже exit 1 на новом
  test-е. Оба сняты.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0.

## Проверить себя

1. Почему Interrupt должен быть включён, когда ход ждёт ответа о разрешении, а не только когда модель отвечает?
   Ответ: ход, который ждёт ответа, всё ещё идёт, и Interrupt отказывает запрос и останавливает ход; alert чата прямо
   отсылает к Interrupt, когда окно не может показать запрос.
   Строки: `src/renderer/session/SessionView.tsx:270-271`
2. Зачем test отвечает на `agent.requests` пустым списком?
   Ответ: так у окна нет ни одного запроса этой Session, и чат показывает alert, который отсылает к Interrupt; это тот
   случай, где Interrupt — единственный путь остановить ход.
   Строки: `test/unit/session-view.test.tsx:1025-1028`
