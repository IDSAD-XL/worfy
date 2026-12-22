# Code story — worfy-polish 291: Два test-а notify.test.ts красные при повторе в одном процессе

Kind: pr · Epic: worfy-polish · Ticket: 291 · PR: - · Language: ru

## 1. Что было не так

Два test-а `notify.test.ts` проходили один раз и падали при повторе в том же процессе. CI повторяет изменённый test
девять раз, поэтому любая правка этих test-ов делала PR красным.

- Требование: [Что происходит](../issues/291-notify-test-ы-красные-при-repeats.md#что-происходит)

## 2. Записи подставных hub-ов

Code: `test/unit/notify.test.ts:69-72` · key lines: 71

```ts
// A repeat of a test in one process starts with no opening of an earlier one.
beforeEach(() => {
  Object.assign(appHubs, { projects: [], workflowOpens: [], stageOpens: [], calls: { profile: 0, git: 0, gh: 0 } })
})
```

- Что делает: перед каждым test-ом создаёт заново списки открытий и счётчики процессов.
- Почему здесь: `appHubs` — подставные hub-ы этого файла; их список открытий рос от прохода к проходу.
- Без него: второй проход ждал одно открытие workflow hub-а, а видел два.
- Требование: [Готово, когда](../issues/291-notify-test-ы-красные-при-repeats.md#готово-когда)
- Риски и пробелы test-ов: другие подставные объекты файла (`electron`) каждый test возвращает сам.

## 3. Окно, которое закрылось и открыто снова

Code: `test/unit/notify.test.ts:793-808` · key lines: 806

```ts
  it('keeps the latest note of a window, and forgets it when the window goes away', () => {
    const pending = new PendingOpens()
    const loading = fakeWindow(3, { loading: true })
    electron.windows = [loading.window]
    openNote(note, pending, vi.fn() as never)
    openNote({ ...note, sessionId: 's2' }, pending, vi.fn() as never)
    loading.destroy()
    expect(pending.take(3)).toBeNull()

    openNote({ ...note, sessionId: 's3' }, pending, vi.fn() as never)
    openNote({ ...note, sessionId: 's4' }, pending, vi.fn() as never)
    expect(pending.take(3)).toEqual({ sessionId: 's4', projectRoot: null })
    // Gone again: main follows a window by its id until then, and would not follow the next one of the same id.
    loading.destroy()
    electron.windows = []
  })
```

- Что делает: в конце закрывает окно ещё раз.
- Почему здесь: после первого закрытия test снова открывает уведомление в том же окне, и `src/main/notify.ts` снова запоминает его id.
- Без него: во втором проходе новое окно с id 3 считалось уже отслеживаемым, и его уведомление не забывалось при закрытии.
- Требование: [Готово, когда](../issues/291-notify-test-ы-красные-при-repeats.md#готово-когда)
- Риски и пробелы test-ов: повтор id у настоящих окон не проверяется: Electron id не повторяет.

## 4. Что сознательно не меняли

- Код приложения, время и пороги test-ов.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/notify.test.ts --repeats 9`: до правки exit 1, два красных test-а; после — exit 0.

## Проверить себя

### 1. Почему одного нового окна в начале test-а мало, чтобы повтор был чистым?
Ответ: main помнит окно по id, а не по объекту. Пока окно с id 3 не закрыто, новое окно с тем же id считается прежним.
Строки: `test/unit/notify.test.ts:793-808`

### 2. Почему записи `appHubs` очищаются до test-а, а не в его конце?
Ответ: упавший test до своего конца не дойдёт, и его записи увидел бы следующий проход.
Строки: `test/unit/notify.test.ts:69-72`
