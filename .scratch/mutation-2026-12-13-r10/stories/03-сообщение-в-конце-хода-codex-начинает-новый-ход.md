# Code story — mutation-2026-12-13-r10 03: Сообщение, отправленное в конце хода Codex, начинает новый ход

Kind: pr · Epic: mutation-2026-12-13-r10 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Код был верен, но одно его условие ничем не держалось. Session Codex вливает сообщение человека в идущий ход запросом
`turn/steer`; если Codex отказал, потому что ход уже кончился (`turn/completed` дошёл раньше отказа), `steer` возвращает
false, и сообщение начинает новый ход. Mutant S12-H2 меняет этот `return false` на `return true`
(`src/main/vendors/codex/session.ts:605`): сообщение пропадает молча. Test-ы проверяли только принятый steer и отказ
во время идущего хода, и с mutant-ом все были зелёные.

- Требование: [Что происходит](../issues/03-сообщение-в-конце-хода-codex-начинает-новый-ход.md#что-происходит)

## 2. Fake: notify-шаг ждёт запроса worfy и оставляет его без ответа

Code: `test/fixtures/codex-app-server/fake-app-server.mjs:178-185` · key lines: 180, 182

```js
/** Waits until worfy has sent the request `method`, which stays among its messages; false once stdin is closed first. */
async function sent(method) {
  while (!incoming.some((message) => isRequest(message) && message.method === method)) {
    if (closed) return false
    await new Promise((resolve) => (wake = resolve))
  }
  return true
}
```

- Что делает: ждёт, пока среди сообщений worfy появится запрос с методом `method`, и не забирает его. `notify`-шаг с
  ключом `"after"` (`:428`) уходит только после этого; запрос получает ответ на следующем `expect`-шаге — fake отвечает
  ошибкой «waits for …», как на любой неожиданный запрос.
- Почему здесь: Ticket называет `fake-app-server.mjs` и разрешает новый вид шага, если нынешних не хватает для
  порядка «`turn/completed` раньше отказа `turn/steer`». Нынешних не хватало: `expect`-шаг отвечает сразу, а
  `notify`-шаг уходит, не дожидаясь worfy. Вариант из Ticket-а — отложенный ответ `expect`-шага с `error` — красный в
  `test/contract/codex-compat.test.ts`: отказа `turn/steer` нет в записях настоящего Codex, и понадобилось бы
  исключение в существующем test-е.
- Без него: порядок «ход кончился, пока сообщение шло» не сыграть без гонки со временем, и mutant S12-H2 не поймать.
- Требование: [Что делаем](../issues/03-сообщение-в-конце-хода-codex-начинает-новый-ход.md#что-делаем)
- Риски и пробелы test-ов: отдельного test-а самого шага `after` в `test/contract/codex-fake.test.ts` нет; его держит
  test шага 3 (fake без ожидания `after` даёт exit 1). Если worfy так и не пришлёт запрос, fake ждёт, пока worfy не
  закроет stdin.

## 3. Test: отказ после конца хода начинает новый ход

Code: `test/contract/codex-session.test.ts:433-449` · key lines: 440, 442, 444, 448

```ts
  it('a message whose turn/steer Codex refuses because that turn has just ended starts the next turn, without a notice', async () => {
    const at = fake('steer-after-turn-end')
    const session = await live(at)
    await session.handle.send(message('Fix the build'))
    await session.until(deltaOf('The build is fixed'), 'the first delta')
    // The fake ends turn_1 once this turn/steer reached it ("after"), and refuses the turn/steer only then,
    // waiting for the next turn/start: the turn ended while the message was on its way.
    await session.handle.send(message('Mind the tests'))
    expect(at.requests('turn/steer').map((request) => request.params)).toEqual([{ threadId: 'thr_fake_1', input: [text('Mind the tests')], expectedTurnId: 'turn_1' }])
    expect(at.requests('turn/start').map((request) => request.params)).toEqual([
      { threadId: 'thr_fake_1', input: [text('Fix the build')] },
      { threadId: 'thr_fake_1', input: [text('Mind the tests')] },
    ])
    await eventually(() => session.events.filter(isResult).length === 2, 'the result of the second turn')
    expect(session.events.some(deltaOf('The tests pass too.'))).toBe(true)
    expect(session.events.some((event) => event.type === 'notice' && event.text.startsWith('Codex did not take the message into the running turn'))).toBe(false)
  })
```

- Что делает: шлёт «Mind the tests» во время turn_1 по script-у `steer-after-turn-end`, где `turn/completed` turn_1
  уходит раньше отказа `turn/steer`. Ждёт конца `send` и требует steer с `expectedTurnId: 'turn_1'`, второй
  `turn/start` с этим текстом, результат второго хода и отсутствие notice об отказе.
- Почему здесь: Ticket называет этот файл и блок «a Codex Session: start and turns», рядом с test-ами steer.
- Без него: mutant S12-H2 выживает — сообщение в конце хода теряется, а test-ы зелёные.
- Требование: [Готово, когда, п. 1–2](../issues/03-сообщение-в-конце-хода-codex-начинает-новый-ход.md#готово-когда)
- Риски и пробелы test-ов: проверка `turn/start` стоит сразу после `await send`: `send` кончается, когда `turn/start`
  получил ответ, а fake пишет log до ответа — так test не ждёт по часам. Текст ошибки отказа test не проверяет: код от
  него не зависит.

## 4. Что сознательно не меняли

`src/main/vendors/codex/session.ts` не тронут: без mutant-а test зелёный. Существующие test-ы и список исключений
`test/contract/codex-compat.test.ts` не менялись.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/contract/codex-session.test.ts` — exit 1 с mutant-ом S12-H2 (красный только
  новый test), exit 0 без него; новый test отдельно — пять запусков подряд, exit 0.
- Ещё два mutant-а дают exit 1 на новом test-е: `turnEnded` не очищает `activeTurn` (`session.ts:700`); fake пропускает
  ожидание `after` (`fake-app-server.mjs:428`). Каждый снят.
- Все test-ы, которые запускают fake (19 contract, 4 unit), по одному — exit 0; среди них `codex-fake` и `codex-compat`.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0.

## Проверить себя

1. Почему отказ `turn/steer` в script-е даёт сам fake, а не шаг `expect` с `error`?
   Ответ: `codex-compat` требует, чтобы каждая форма сообщения из script-ов была в записях настоящего Codex; отказа
   `turn/steer` там нет, а ошибка «waits for …» — собственный ответ fake-а, не шаг script-а.
   Строки: `test/fixtures/codex-app-server/fake-app-server.mjs:427-428`
2. Почему test проверяет `turn/start` сразу после `await send`, без ожидания?
   Ответ: `send` кончается только после ответа на `turn/start` нового хода, а fake записывает запрос в log до ответа;
   с mutant-ом `send` кончается сразу после отказа, и второго `turn/start` в log нет.
   Строки: `test/contract/codex-session.test.ts:440-444`
