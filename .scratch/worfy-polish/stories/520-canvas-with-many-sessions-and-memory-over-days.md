# Code story — worfy-polish 520: Canvas не замирает при многих Session, память не растёт днями

Kind: pr · Epic: worfy-polish · Ticket: 520 · PR: - · Language: ru

## 1. Что было не так

Дерево Subagent-ов сдвигается вправо и вниз, чтобы не лечь на Node. Прежний код строил все пары сдвигов, сортировал их и брал первую
свободную. Сдвиг одного Node запускал это почти для каждой Session: при 30 Session и 90 Card-ах выходило около двух миллионов
расстояний. Кроме того, окно и main держали log-и и деревья Session, которые давно закрыты.

- Требование: [Что делаем](../issues/520-canvas-with-many-sessions-and-memory-over-days.md#что-делаем)

## 2. Ближайшее место без списка всех пар

Code: `src/shared/layout/free-place.ts:398-422` · key lines: 399, 404, 420

```ts
    for (const dx of xs) {
      if (dx >= bestDistance) break
      let index = 0
      while (index < ys.length) {
        const dy = ys[index]!
        const distance = Math.hypot(dx, dy)
        if (!(distance < bestDistance)) break
        const stop = stopAt(dx, dy)
        if (stop === undefined) {
          best = { dx, dy }
          bestDistance = distance
          break
        }
        // The same obstacle stops every shift down until the rectangle has passed it.
        const { rect, other } = stop
        let low = index + 1
        let high = ys.length
        while (low < high) {
          const middle = (low + high) >> 1
          if (rect.y + ys[middle]! < other.y + other.h + gap) low = middle + 1
          else high = middle
        }
        index = low
      }
    }
```

- Что делает: для каждого сдвига вправо ищет первый свободный сдвиг вниз. Сдвиги, которые дальше уже найденного, не смотрит. Node, который стоит на пути, проходит сразу, двоичным поиском первого сдвига под ним.
- Почему здесь: рядом живёт `freeShift`, на него указывает ticket. Проверка «свободно ли» берёт ту же сетку препятствий.
- Без него: 1 980 030 расстояний на все деревья вместо 1 326.
- Требование: [Что делаем](../issues/520-canvas-with-many-sessions-and-memory-over-days.md#что-делаем)
- Риски и пробелы test-ов: места обязаны совпасть с прежними. Test сверяет их с прежним поиском до бита на 3000 раскладках, в том числе с равными расстояниями и дробными числами.

## 3. Дотягивается ли изменение до дерева

Code: `src/shared/layout/free-place.ts:433-445` · key lines: 436, 444

```ts
export function rightDownShiftHolds(moving: readonly Rect[], shift: Shift, changed: readonly Rect[], gap: number): boolean {
  if (moving.length === 0 || changed.length === 0) return true
  const { left, top } = cornerOf(moving)
  const reach = Math.hypot(shift.dx, shift.dy)
  const swept: Rect = {
    x: left,
    y: top,
    w: Math.max(...moving.map((rect) => rect.x + rect.w)) + reach - left,
    h: Math.max(...moving.map((rect) => rect.y + rect.h)) + reach - top,
  }
  const names = (candidate: number): boolean => candidate > 0 && candidate <= reach
  return !changed.some((other) => names(other.x + other.w + gap - left) || names(other.y + other.h + gap - top) || crowds(swept, other, gap + EPSILON, 0))
}
```

- Что делает: отвечает, верен ли прежний сдвиг. Изменившийся Node мешает, если даёт новый сдвиг не дальше прежнего или лежит на пути дерева к нему.
- Почему здесь: правило следует из того, как поиск выбирает сдвиги, и должно меняться вместе с ним.
- Без него: далёкий Card, сдвинутый на 10 px, снова запускал бы поиск для каждого дерева.
- Требование: [Что делаем](../issues/520-canvas-with-many-sessions-and-memory-over-days.md#что-делаем)
- Риски и пробелы test-ов: ответ «нет» бывает лишним, тогда идёт обычный поиск. Опасен только лишний ответ «да»: его ловит test на 1500 случайных изменений.

## 4. Прежний сдвиг остаётся

Code: `src/renderer/canvas/sources/subagents.ts:311-315` · key lines: 312, 313

```ts
    // A change too far off to matter to the tree leaves it where it is, without a search (worfy-polish ticket 520).
    const holds = known !== undefined && rightDownShiftHolds(places.filter(shifts), known.shift, changedRects(known.around, around), CLEARANCE)
    const shift = holds ? known.shift : shiftOf(places, around)
    let part: LaidOut
    if (known && known.shift.dx === shift.dx && known.shift.dy === shift.dy) part = { ...known, around }
```

- Что делает: сравнивает Node вокруг дерева с прошлым разом. Если изменения не мешают, берёт прошлый сдвиг, иначе ищет.
- Почему здесь: здесь уже хранилось прошлое дерево каждой Session. Созданные Node тоже переехали к нему из общего Map и уходят вместе с Session.
- Без него: функция из прошлого шага не работает, а Node закрытых Session копятся.
- Требование: [Что делаем](../issues/520-canvas-with-many-sessions-and-memory-over-days.md#что-делаем)
- Риски и пробелы test-ов: время кадра измеряет e2e, он здесь не запускался. Test считает расстояния: 30 вместо 1 980 158.

## 5. Log-и закрытых Session

Code: `src/renderer/session/store.ts:462-479` · key lines: 465, 467, 468

```ts
function dropEndedSoon(): void {
  if (dropAsked) return
  dropAsked = true
  queueMicrotask(() => {
    dropAsked = false
    const unread = [...endedSessions].filter((sessionId) => !readers.has(sessionId) && !isHeld(sessionId))
    const dropped = unread.slice(0, Math.max(0, unread.length - KEEP_ENDED_LOGS))
    if (dropped.length === 0) return
    useSessionLogs.setState(({ logs }) => {
      const left = { ...logs }
      for (const sessionId of dropped) {
        endedSessions.delete(sessionId)
        delete left[sessionId]
      }
      return { logs: left }
    })
  })
}
```

- Что делает: из закрытых Session, которые никто не читает, оставляет log-и у 10 последних. Остальные убирает одним изменением store.
- Почему здесь: store знает и читателей, и состояние Session. Вызов отложен до конца текущего кода: когда один view сменяет другой, читателя на миг нет.
- Без него: 300 закрытых Session держат 60 млн знаков, с ним — 2 млн.
- Требование: [Что делаем](../issues/520-canvas-with-many-sessions-and-memory-over-days.md#что-делаем)
- Риски и пробелы test-ов: открытая снова Session читает transcript, это проверяет test в `session-view.test.tsx`. Session без своего id не трогаем: transcript-а у неё нет.

## 6. Деревья в main

Code: `src/main/usage/transcript-index/agents.ts:636-645` · key lines: 639, 642

```ts
  get(key: string): V | undefined {
    const now = this.now()
    const entry = this.entries.get(key)
    if (entry !== undefined) entry.askedAt = now
    if (now - this.lookedOverAt >= KEEP_ASKED_MS) {
      this.lookedOverAt = now
      for (const [each, { askedAt }] of this.entries) if (now - askedAt >= KEEP_ASKED_MS) this.entries.delete(each)
    }
    return entry?.value
  }
```

- Что делает: помнит время последнего вопроса. Раз в 15 минут, на очередном вопросе, убирает то, о чём столько же не спрашивали.
- Почему здесь: этим классом пользуются и деревья Subagent-ов, и сигналы Binding-а рядом: они росли одинаково.
- Без него: за 60 дней в main остаётся 300 деревьев, с ним — ни одного.
- Требование: [Что делаем](../issues/520-canvas-with-many-sessions-and-memory-over-days.md#что-делаем)
- Риски и пробелы test-ов: вернувшийся вопрос не называет версию и получает дерево целиком. Время в test-е задано, а не настоящее.

## 7. Чужие сигналы не меняют Map

Code: `src/renderer/binding/store.ts:230-241` · key lines: 232

```ts
  // The Map stays the same while the signals of these Sessions do: those of another Session make no Binding anew.
  return useBindingsStore(
    useShallow(({ signals }) => {
      const map = new Map<string, SessionBindingSignals>()
      if (root === undefined) return map
      for (const sessionId of ids === '' ? [] : ids.split('\n')) {
        const found = signals[signalsKey(root, sessionId)]
        if (found) map.set(sessionId, found)
      }
      return map
    }),
  )
```

- Что делает: возвращает прежний Map, пока сигналы его Session те же.
- Почему здесь: это одно из подозрений Ticket-а. Счётчик показал новый Map при ответе о любой чужой Session.
- Без него: Binding-и всех Session считаются заново из-за одной чужой.
- Требование: [Что делаем](../issues/520-canvas-with-many-sessions-and-memory-over-days.md#что-делаем)
- Риски и пробелы test-ов: сравниваются сами объекты сигналов; новый объект с тем же содержимым даст новый Map.

## 8. Время событий без общего списка

Code: `src/renderer/claude-home/subagents.ts:70-80` · key lines: 75

```ts
export function liveSignals(events: readonly AgentEvent[], now = Date.now()): SubagentSignal[] {
  const seenAt = new Map<string, number>()
  return subagentSignals(
    relevantOf(events).map((event) => {
      const key = eventKey(event)
      const at = (key === null ? undefined : seenAt.get(key)) ?? event.at ?? now
      if (key !== null) seenAt.set(key, at)
      return { event, at }
    }),
  )
}
```

- Что делает: берёт время, которое store уже поставил событию. Повтор того же события оставляет первое время.
- Почему здесь: прежний общий Map `seenAt` запоминал каждый вызов tool и не чистился.
- Без него: Map растёт весь день, и время хранится дважды.
- Требование: [Что делаем](../issues/520-canvas-with-many-sessions-and-memory-over-days.md#что-делаем)
- Риски и пробелы test-ов: событие без времени получает «сейчас», как раньше. Store ставит время каждому.

## 9. Что сознательно не меняли

- `signals` в `binding/store.ts`: около 175 знаков на Session, нужны для открытия Project-а без мигания.
- `cache` в `epics.ts`: растёт с числом Epic-ов, а не со временем.
- `startedTurns` в `codex/items.ts`: живёт не дольше Session и нужен для позднего расхода turn-а.

## 10. Как проверено

- 221 test-файл затронутых модулей и проверок всего репозитория; новые test-ы с `--repeats 9`; проверка типов; eslint; `check-feature-docs`, `check-cyrillic`, `check-personal`: exit 0.
- 26 mutant-ов: в конце все красные. Для четырёх, которые выжили сначала, усилены или дописаны test-ы.
- Не запускались e2e с бюджетом кадров, окно приложения, Windows и gate fast.

## Проверить себя

### 1. Почему первый свободный сдвиг вниз можно не сравнивать со следующими сдвигами вниз?
Ответ: при том же сдвиге вправо каждый следующий сдвиг вниз дальше. Лучше может быть только другой сдвиг вправо.
Строки: `src/shared/layout/free-place.ts:398-422`

### 2. Чем опасен лишний ответ «да» в проверке прежнего сдвига?
Ответ: дерево останется на старом месте, хотя Node лёг на него или освободил место ближе. Лишнее «нет» стоит только одного поиска.
Строки: `src/shared/layout/free-place.ts:433-445`

### 3. Почему log-и убираются не сразу, когда ушёл последний читатель?
Ответ: при смене view один читатель уходит раньше, чем приходит другой. Без отсрочки log пропал бы у Session, которую человек видит.
Строки: `src/renderer/session/store.ts:462-479`
