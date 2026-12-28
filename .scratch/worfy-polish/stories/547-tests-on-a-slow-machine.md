# Code story — worfy-polish 547: Tests, которые иногда падают на медленной машине

Kind: pr · Epic: worfy-polish · Ticket: 547 · PR: - · Language: ru

## 1. Что было не так

Несколько test-ов сравнивали работу кода с настоящими часами. Когда машина останавливалась на секунду, test падал, хотя код был верный.
Простого «дать больше времени» мало: в трёх местах больший предел пропустил бы ошибку, которую test ловит.

- Требование: [Что делаем](../issues/547-tests-on-a-slow-machine.md#что-делаем)

## 2. Время обрыва двигает сам test

Code: `test/contract/link-short-drop.test.ts:309-319` · key lines: 310, 314, 317

```ts
    // The time a drop may take goes by hand on both sides: a machine that stands still for a second does not use it up.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await cutByEvents(pair)
    await pair.a.service.connect(pair.bId)
    expect(await watch(pair)).toBe(client)
    vi.advanceTimersByTime(withinMs / 2)
    await cutByEvents(pair)
    // Past the time of the first drop, within that of the second.
    vi.advanceTimersByTime(withinMs / 2 + 50)
    await pair.a.service.connect(pair.bId)
    expect(await watch(pair)).toBe(client)
```

- Что делает: заменяет `setTimeout` управляемым. Второй обрыв начинается на половине окна, новая связь приходит на 50 ms позже конца первого окна.
- Почему здесь: ticket просит ждать состояния, а не времени; это второе место отчёта.
- Без него: на обрыв и новое соединение оставалась половина окна по настоящим часам, и остановка машины её съедала.
- Требование: [Что делаем](../issues/547-tests-on-a-slow-machine.md#что-делаем)
- Риски и пробелы test-ов: конец самого окна здесь не проверяется, только то, что второй обрыв получает его целиком.

## 3. Закрытие отличается от обрыва

Code: `test/contract/link-server.test.ts:412-419` · key lines: 414, 419

```ts
    // A cuts a connection whose close was not answered after a second (LinkConnection.close): without that cut only the
    // close itself ends it, however slow the machine is.
    const cut = vi.spyOn(WebSocket.prototype, 'terminate').mockImplementation(() => undefined)
    const started = Date.now()
    a.service.revoke(bId)
    await closed
    cut.mockRestore()
    expect(Date.now() - started).toBeLessThan(ms(1000))
```

- Что делает: на время отзыва выключает принудительный обрыв и ждёт, что связь закроется сама.
- Почему здесь: `LinkConnection.close` обрывает незакрытую связь через секунду, а предел test-а с множителем стал 3 секунды.
- Без него: связь, которую закрыл только запасной обрыв, прошла бы проверку.
- Требование: [Что делаем](../issues/547-tests-on-a-slow-machine.md#что-делаем)
- Риски и пробелы test-ов: если связь не закроется, test падает по общему пределу времени, а не с понятным сравнением.

## 4. Отказы guard ждут файла

Code: `test/unit/autopilot-run.test.ts:3242-3246` · key lines: 3244, 3245

```ts
  /** Waits until the run has read `count` refusals from the real file, then goes on as settle(): one more would show. */
  const read = async (s: StandIn, count: number): Promise<void> => {
    await vi.waitFor(() => expect(denials(s).length).toBeGreaterThanOrEqual(count), { timeout: ms(5_000) })
    await settle()
  }
```

- Что делает: ждёт нужного числа отказов в журнале run-а, затем даёт ещё несколько оборотов цикла.
- Почему здесь: в этих test-ах run читает настоящий файл, остальные данные подставные.
- Без него: на занятом диске чтение не успевало за 20 оборотов, и список был пуст.
- Требование: [Что делаем](../issues/547-tests-on-a-slow-machine.md#что-делаем)
- Риски и пробелы test-ов: лишняя строка, пришедшая позже этих оборотов, останется незамеченной, как и раньше.

## 5. Что сознательно не меняли

- `src/`: ни одной строки.
- Общий множитель времени и пределы test-ов в `vitest.config.ts`.
- Test-ы из раздела «Подозрения» отчёта: в ticket они не входят.

## 6. Как проверено

- Изменённые test-ы по десять раз, так же как это делает CI: exit code 0. Каждый из десяти файлов целиком: exit code 0.
- Код сломан в девяти местах по одному: каждый раз изменённый test красный.
- Типы, eslint, `test-timeout-scale.test.ts`: exit code 0.
- Не запускались: весь набор, gate fast, e2e, Windows.

## Проверить себя

### 1. Почему в test-е отзыва мало поднять предел до 3 секунд?
Ответ: через секунду worfy сама обрывает связь, которая не закрылась. С пределом 3 секунды test не отличил бы этот обрыв от закрытия.
Строки: `test/contract/link-server.test.ts:412-419`

### 2. Почему второй обрыв приходит с управляемым временем, а не с большим окном?
Ответ: большое окно только уменьшает вероятность падения и удлиняет test. С управляемым временем остановка машины на исход не влияет.
Строки: `test/contract/link-short-drop.test.ts:309-319`
