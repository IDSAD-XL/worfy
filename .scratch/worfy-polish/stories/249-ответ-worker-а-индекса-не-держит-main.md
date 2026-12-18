# Code story — worfy-polish 249: Ответ worker-а индекса транскриптов не держит main и виден watchdog-у

Kind: pr · Epic: worfy-polish · Ticket: 249 · PR: - · Language: ru

## 1. Что было не так

В `main-thread.log` владельца — блоки main с меткой `unknown` по 230–440 ms, около 8 в час. Ticket 247 свёл их к приёму
большого ответа worker-а индекса транскриптов. Опыт подтвердил: ответ из 400 000 мелких объектов, отправленный обычным
`postMessage`, держит main 95–103 ms, а самый долгий callback `async_hooks` за это время — 0,1 ms. Клон десериализуется
в native-коде Node до любого callback-а, поэтому watchdog не может дать ему метку. На fixture всё дерево Subagent-ов
долгой Session (2400 Subagent-ов, 196,6 MB) держало main 55–67 ms одним куском.

- Требование: [Что происходит](../issues/249-ответ-worker-а-индекса-не-держит-main.md#что-происходит)

## 2. Worker отправляет каждый ответ упакованным, буферы передаются, а не копируются

Code: `src/main/usage/transcript-index/protocol.ts:186-194` · key lines: 190, 191, 193

```ts
    if (request.method === 'refresh') return refresh(index, request.path)
    const answer = ask(answers, request)
    answer
      .then((value) => {
        const { packed, transfer } = pack(value)
        port.postMessage({ id: request.id, ok: true, packed }, transfer)
      })
      .catch((error: unknown) => port.postMessage({ id: request.id, ok: false, error: errorOf(error) }, []))
  })
```

- Что делает: ответ сериализуется в worker-е (`v8.serialize`, формат клона) и уходит байтами; их `ArrayBuffer`-ы стоят
  в списке transfer, так что main получает их без копии и без десериализации в native-коде. Ошибка упаковки (значение,
  которое нельзя сериализовать) уходит ошибкой вопроса.
- Почему здесь: Ticket называет `src/main/usage/transcript-index/` в «Где в коде»; `serve` — единственное место, где
  worker отправляет ответы (`worker.ts` вызывает его).
- Без него: main получает клон и тратит время на него до любого callback-а — блок `unknown`.
- Требование: [Что делаем, пункты 1 и 3](../issues/249-ответ-worker-а-индекса-не-держит-main.md#что-делаем)
- Риски и пробелы test-ов: ошибка упаковки (`v8.serialize` значения с функцией) ловится `.catch` и уходит ошибкой
  вопроса; при форме `then(ок, ошибка)` она роняла бы worker. Это держит test «that cannot be serialized is the error
  of its question» в `test/contract/transcript-index-answer-label.test.ts`.

## 3. Разбор по одному куску за шаг

Code: `src/main/usage/transcript-index/pack.ts:112-134` · key lines: 113, 120, 126, 131

```ts
export function* unpacking(packed: Packed): Generator<void, unknown, void> {
  if ('whole' in packed) return deserialize(packed.whole)
  if ('array' in packed) {
    const out: unknown[] = []
    for (const part of packed.array) {
      if ('many' in part) {
        for (const each of deserialize(part.many) as unknown[]) out.push(each)
      } else out.push(yield* unpacking(part.one))
      yield
    }
    return out
  }
  const out: Record<string, unknown> = {}
  // As the clone sets them: an own entry of each key, `__proto__` too, never the prototype.
  const set = (key: string, value: unknown): void => void Object.defineProperty(out, key, { value, writable: true, enumerable: true, configurable: true })
  for (const part of packed.object) {
    if ('many' in part) {
      for (const [key, value] of Object.entries(deserialize(part.many) as Record<string, unknown>)) set(key, value)
    } else set(part.key!, yield* unpacking(part.one))
    yield
  }
  return out
}
```

- Что делает: собирает значение из кусков, которые сделал `pack` (`pack.ts:58-106`): ответ до 1 MiB — один кусок и ни
  одного `yield`; больший — массив или объект из подряд идущих элементов и полей, каждый кусок до 1 MiB, после каждого
  куска — `yield`. Поля ставятся через `defineProperty`, как их ставит клон: поле `__proto__` остаётся полем.
- Почему здесь: файл новый, в папке, которую Ticket называет в «Где в коде»; он не грузит Electron, так что его берут и
  worker, и main.
- Без него: разбор большого ответа — один шаг, сколько бы он ни стоил.
- Требование: [Что делаем, пункт 3](../issues/249-ответ-worker-а-индекса-не-держит-main.md#что-делаем)
- Риски и пробелы test-ов: отличия от клона названы в комментарии в начале `pack.ts`: значение, на которое разрезанный
  ответ ссылается дважды, — две равные копии; дырка разрезанного массива — `undefined`, свойство массива не по индексу
  теряется; `Buffer` приходит как `Buffer`, а не `Uint8Array`. Ответы индекса сегодня — простые объекты и плотные
  массивы без `Buffer`. Сравнивает ли кто-то в main части одного ответа по идентичности, не проверялось.

## 4. Main берёт куски под меткой вопроса, срок вопроса кончается при ответе

Code: `src/main/usage/transcript-index/client.ts:122-135` · key lines: 130, 131, 133

```ts

  /**
   * The reply to a question: the question is answered, so its deadline ends here, and a worker that stops while its
   * answer is still being taken fails it no more. A packed answer is taken a piece at a time (take).
   */
  private settle(reply: IndexReply): void {
    const asked = this.waiting.get(reply.id)
    if (asked === undefined) return
    this.waiting.delete(reply.id)
    clearTimeout(asked.timer)
    if (!reply.ok) asked.reject(errorFrom(reply.error))
    else if ('packed' in reply) take(reply.packed, answerLabel(asked.method), asked.resolve, asked.reject)
    else asked.resolve(reply.answer)
  }
```

- Что делает: при ответе снимает вопрос из ожидающих и останавливает его срок, затем отдаёт упакованный ответ в `take`
  (`client.ts:33-48`): каждый шаг `unpacking` идёт в `runLabelled('transcriptIndex.<method>')`, между шагами —
  `setImmediate`. Ответ в старой форме (`answer`), как его шлют stand-in-ы worker-а в test-ах, принимается как раньше.
- Почему здесь: Ticket называет `client.ts` — «приём ответа worker-а»; метка — пункт 1 «Что делаем».
- Без него: без `runLabelled` watchdog пишет время разбора с меткой того, кто запустил worker, или `unknown`. Без
  `clearTimeout` здесь срок, истёкший посреди разбора большого ответа, остановил бы worker, который уже ответил.
- Требование: [Что делаем, пункт 1](../issues/249-ответ-worker-а-индекса-не-держит-main.md#что-делаем)
- Риски и пробелы test-ов: ответ из многих кусков может прийти к вызывающему позже маленького, заданного после него;
  `KnownTrees` и `KnownAnswers` сверяют версии, так что их это не ломает. Contract test-ы держат: ответ — своему вопросу,
  когда маленький обгоняет большой (мутант «первому ждущему» красный); worker, вышедший во время разбора, вопрос не
  роняет; после ответа и тройного срока worker не остановлен. Срок, истёкший именно посреди разбора, не воспроизведён.

## 5. Что сознательно не меняли

- Ответы не урезаны: какой метод даёт блоки у владельца, неизвестно, а урезание меняло бы, что получает вызывающий.
- `src/main/perf/watchdog.ts` не менялся: метку ставит `runLabelled`, который уже был.
- Ни один метод индекса не меняет содержание ответа.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/transcript-index-answer-label.test.ts` — до правки exit 1 («blocks under
  the label of the question: expected 0 to be greater than 0»), после — exit 0; `test/unit/transcript-index-pack.test.ts`
  — exit 0.
- `WORFY_MEASURE_INDEX_ANSWERS=1 node scripts/vitest-electron.mjs test/contract/transcript-index-answer-cost.test.ts` —
  до правки exit 1 (всё дерево долгой Session 55–67 ms), после — exit 0 при `WORFY_PERF_SCALE` 1 и 3, самый долгий блок
  9,7 ms. Цифры по методам — в «Итог» Ticket-а.
- `node scripts/vitest-electron.mjs` на 22 файлах test-ов, импортирующих `client`, `protocol`, `worker`, `app-index`
  индекса или `src/main/perf/watchdog.ts`, и `main-thread-budget.test.ts` (и под `WORFY_PERF_BUDGET=full`) — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался: в брифе он запрещён на этом Mac.
- Мутанты: без `runLabelled` в `take`, без разрезания (`limit` → `Infinity`), присваивание вместо `defineProperty`,
  ответ первому ждущему вопросу, без `this.waiting.delete` и без `clearTimeout` при приходе ответа, `then(ок, ошибка)`
  вместо `.catch` в `serve` — каждый даёт красный test.

## Проверить себя

1. Почему достаточно было бы обернуть в `runLabelled` прежний обработчик `message`, или нет?
   - Строки: `src/main/usage/transcript-index/protocol.ts:190-191`
   - Ответ: нет: клон десериализуется до вызова обработчика, в native-коде; метка достаётся только разбору, который идёт
     в JavaScript, — поэтому worker шлёт байты, а main разбирает их сам.
2. Почему срок вопроса останавливается в `settle`, а не когда ответ разобран?
   - Строки: `src/main/usage/transcript-index/client.ts:130-131`
   - Ответ: разбор идёт несколько шагов; срок, истёкший между ними, остановил бы worker и все его вопросы, хотя этот уже
     ответил.
3. Что main делает с ответом меньше 1 MiB?
   - Строки: `src/main/usage/transcript-index/pack.ts:113`
   - Ответ: один `deserialize` в том же callback-е, под меткой вопроса, без `setImmediate`.
