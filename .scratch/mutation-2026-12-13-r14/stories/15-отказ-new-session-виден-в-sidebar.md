# Code story — mutation-2026-12-13-r14 15: Отказ main в «New session» виден в разделе Sessions sidebar

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 15 · PR: - · Language: ru

## 1. Что было не так

Кнопка «New session» раздела Sessions в sidebar зовёт `newSession`, а тот — `sessions.new`. Отказ main показывается
в разделе через `setProblem`. Ни один test этого не держал: test-ы файла проверяли отказ только у «New Product
Session», у которой свой обработчик. Mutant S27-M6 (`setProblem(result.error)` удалён) оставался зелёным.

- Требование: [Что происходит](../issues/15-отказ-new-session-виден-в-sidebar.md#что-происходит)

## 2. Отказ main попадает в раздел

Code: `src/renderer/shell/sidebar/SessionsSection.tsx:164-174` · key lines: 168, 169

```tsx
  const newSession = async (vendor: string | undefined) => {
    setVendorOpen(false)
    sayNothing()
    const result = await invoke('sessions.new', { projectId: project.id, ...(vendor === undefined ? {} : { vendor }) })
    if (!result.ok) {
      setProblem(result.error)
      return
    }
    setView('canvas')
    focusSessionNode(project.id, result.value.nodeId)
  }
```

- Что делает: при отказе `sessions.new` кладёт текст ошибки main в состояние раздела; раздел показывает его с role
  `alert`.
- Почему здесь: Ticket называет `newSession` и строки отказа `:168`–`:170`; почему ошибка показывается именно в
  разделе, а не в notice, — not recorded.
- Без него: человек жмёт «New session», Session не создаётся, и ничего видимого не происходит.
- Требование: [Что происходит](../issues/15-отказ-new-session-виден-в-sidebar.md#что-происходит)
- Риски и пробелы test-ов: строки не менялись, PR их только проверяет; отказ после выбора Vendor-а из списка (а не
  Vendor-а по умолчанию) новый test не проходит.

## 3. Test: клик и alert по роли

Code: `test/unit/sidebar-section.test.tsx:207-218` · key lines: 211, 214, 216, 217

```tsx
  // "New session" beside it has a handler of its own (newSession): main's refusal of `sessions.new`
  // shows in the section too, or the click would do nothing visible. With no Vendor list from main
  // (this preload refuses `sessions.vendors`), the menu starts the Session on the default Vendor at once.
  it("New session shows main's refusal in the section", async () => {
    const asked = preload({ ok: false, error: 'Codex is not signed in' })
    await draw()
    await act(async () => {
      fireEvent.click(screen.getByTestId('sidebar-new-session'))
    })
    expect((await screen.findByRole('alert')).textContent).toBe('Codex is not signed in')
    expect(asked.filter((each) => each.channel === 'sessions.new').map((each) => each.input)).toEqual([{ projectId: PROJECT_ID }])
  })
```

- Что делает: main из `preload` отказывает в `sessions.new` и в `sessions.vendors`. Клик по кнопке открывает меню,
  меню без списка сразу берёт Vendor по умолчанию, и test читает текст отказа из alert-а. Последняя проверка
  показывает, что спрошен именно `sessions.new` обычной Session: без `vendor` и без `kind`.
- Почему здесь: Ticket называет этот файл, блок `:129`, helper-ы `preload` и `draw` и test `:196` как образец.
- Без него: mutant S27-M6 остаётся зелёным.
- Требование: [Готово, когда](../issues/15-отказ-new-session-виден-в-sidebar.md#готово-когда)
- Риски и пробелы test-ов: test идёт через ветку Vendor-а по умолчанию из `NewSessionVendor.tsx`; ветку со списком
  Vendor-ов держат другие test-ы.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/unit/sidebar-section.test.tsx` — exit 0 без mutant-а (16 test-ов).
- Mutant S27-M6 «`setProblem(result.error)` удалён» (`SessionsSection.tsx:169`) — exit 1, красный только новый test.
- Mutant «`setProblem('Could not start the Session')` вместо ошибки main» (`:169`) — exit 1.
- Mutant «`pick.current(undefined)` удалён» (`NewSessionVendor.tsx:84`) — exit 1.
- Все 7 файлов test-ов, которые импортируют `SessionsSection`, — exit 0 (144 test-а); `pnpm typecheck` и
  `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test сравнивает текст alert-а с ошибкой main, а не просто ищет alert?
   Ответ: так он ловит и mutant, который показывает свой текст вместо ошибки main; человеку нужна причина отказа.
   Строки: `test/unit/sidebar-section.test.tsx:216`
2. Почему клик по «New session» доходит до `sessions.new`, хотя test не выбирает Vendor в меню?
   Ответ: `preload` отказывает в `sessions.vendors`, и меню при отказе сразу берёт Vendor по умолчанию; поэтому
   `sessions.new` спрошен без `vendor`.
   Строки: `test/unit/sidebar-section.test.tsx:211`, `test/unit/sidebar-section.test.tsx:217`
