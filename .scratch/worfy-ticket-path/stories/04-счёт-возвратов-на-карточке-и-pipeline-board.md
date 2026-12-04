# Code story — worfy-ticket-path 04: Счёт возвратов: `↺N` на карточке Ticket-а и `Rework ×N` на Pipeline board

Kind: pr · Epic: worfy-ticket-path · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Карточка Ticket-а показывала флаг `↺` без счёта, и только на Implementing после отметки `failure`; Pipeline board —
`Rework` без счёта. Reader Ticket-а 03 уже считает путь и число возвратов в main, но в renderer этот счёт никто не
читал. Высота карточки считалась по ширине `↺` без числа.

- Требование: [Что происходит](../issues/04-счёт-возвратов-на-карточке-и-pipeline-board.md#что-происходит)

## 2. Счёт из reader-а: открыть Project, слушать его пути

Code: `src/renderer/pipeline/useTicketReturns.ts:46-65` · key lines: 54, 55, 61, 62

```ts
function acquire(projectId: string): void {
  const held = users.get(projectId)
  if (held !== undefined) {
    held.count += 1
    return
  }
  let unsubscribe: () => void = () => undefined
  try {
    unsubscribe = subscribe('ticketPath.changed', (event) => {
      if (event.projectId === projectId) onChanged(projectId, event.ticket, event.state)
    })
  } catch (error) {
    console.error('ticketPath.changed: cannot subscribe', error)
  }
  users.set(projectId, { count: 1, unsubscribe })
  useReturnsStore.setState(({ byProject }) => ({ byProject: { ...byProject, [projectId]: NONE } }))
  void invoke('ticketPath.open', { projectId }).then((result) => {
    if (!result.ok) console.error(`ticketPath.open ${projectId} failed:`, result.error)
  })
}
```

- Что делает: первый вид Project-а в окне (Canvas или Pipeline board) подписывается на `ticketPath.changed` и открывает
  Project каналом `ticketPath.open`; следующие только увеличивают счётчик. Последний ушедший снимает подписку и
  вызывает `ticketPath.close`. Пути другого Project-а отбрасываются.
- Почему здесь: Ticket требует «число возвратов из пути по данным reader-а (Ticket 03)»; spec ограничивает чтение
  Ticket-ами в работе раз в 5 минут («Решено советником», вопрос 1). `ticketPath.get` по каждой карточке читал бы
  мимо бюджета опроса, поэтому hook его не вызывает. Почему подписка своя у каждого Project-а, а не одна на модуль, —
  не записано.
- Без него: счёт не доходит до renderer-а, карточка навсегда остаётся с `↺`.
- Требование: [Что строить, пункт 1](../issues/04-счёт-возвратов-на-карточке-и-pipeline-board.md#что-строить)
- Риски и пробелы test-ов: окно, открывшее Project в пределах 5 минут после прошлого опроса другого окна, получает
  счёт только со следующим опросом — до него `↺`; это названо в «Итог». Mutant без фильтра по Project-у и mutant без
  `ticketPath.close` — красные.

## 3. Что приходит: прочитан, читается, не прочитан

Code: `src/renderer/pipeline/useTicketReturns.ts:28-41` · key lines: 30, 34, 37

```ts
  const key = keyOf(ticket)
  // A first read: whatever was known stays until it ends.
  if (key === null || state.state === 'reading') return
  useReturnsStore.setState(({ byProject }) => {
    const known = byProject[projectId]
    if (known === undefined) return {}
    const count = state.state === 'read' ? state.path.returnCount : undefined
    if (known[key] === count) return {}
    const next = { ...known }
    if (count === undefined) delete next[key]
    else next[key] = count
    return { byProject: { ...byProject, [projectId]: next } }
  })
}
```

- Что делает: `read` кладёт `returnCount` пути под ключом `<epic>/<num>` (reader шлёт `<epic>/<NN>`); `reading`
  ничего не меняет; `failed` убирает счёт, и карточка снова показывает то, что говорит Stage. Тот же счёт — новый
  объект не создаётся, высоты не пересчитываются.
- Почему здесь: пункт 4 Ticket-а — «пока reader не прочёл путь, карточка показывает `↺`, как сейчас».
- Без него: Ticket, чей путь не прочитан или прочитан с ошибкой, показывал бы пустой или устаревший счёт.
- Требование: [Что строить, пункт 4](../issues/04-счёт-возвратов-на-карточке-и-pipeline-board.md#что-строить)
- Риски и пробелы test-ов: Ticket, ушедший в Done, держит последний счёт, пока Project открыт: reader его больше не
  опрашивает и событий не шлёт.

## 4. `↺N` на Stepper-е и его подпись

Code: `src/renderer/pipeline/Stepper.tsx:189-198` · key lines: 189, 191, 192, 194

```tsx
      {returns > 0 ? (
        // The count of the path's returns, its words for a screen reader and in the tooltip.
        <span className="w-stepper__flag w-stepper__flag--rework" data-testid="stepper-rework" data-returns={returns} role="img" aria-label={`${returnsText(returns)} to an earlier Stage`} title={`${returnsText(returns)} to an earlier Stage`}>
          ↺{returns}
        </span>
      ) : stage.rework ? (
        // A mark like blocked's, so the Stage's name keeps the room; the tooltip says the word.
        <span className="w-stepper__flag w-stepper__flag--rework" data-testid="stepper-rework" role="img" aria-label="rework" title="rework: Implementing again after a failed mark">
          ↺
        </span>
```

- Что делает: при возвратах флаг — `↺N` на любой Stage, подпись «N returns to an earlier Stage»; без счёта — прежний
  `↺` только при `rework`. Pipeline board делает то же словами: `Rework ×N` с подписью «Rework, N returns to an
  earlier Stage» (`PipelineBoard.tsx:138`).
- Почему здесь: Ticket называет `Stepper.tsx` и `PipelineBoard.tsx` в «Где в коде». Счёт на любой Stage — как в
  прототипе варианта A (`↺1` у карточки на третьей Stage, `Rework ×3` на Human review).
- Без него: человек не видит, сколько раз Ticket возвращался, а screen reader читает только «rework».
- Требование: [Что строить, пункты 1, 2 и 5](../issues/04-счёт-возвратов-на-карточке-и-pipeline-board.md#что-строить)
- Риски и пробелы test-ов: axe проверяет карточку и board в jsdom без контраста цветов; контраст и вид в обеих темах
  проверит e2e Ticket-а 05. Mutant «Stepper рисует `↺` без числа» — красный; mutant `role="button"` у флага board-а
  ловит axe (`nested-interactive`).

## 5. Высота карточки по ширине `↺N`

Code: `src/renderer/canvas/ticket-card.ts:297-302` · key lines: 297, 300, 301

```ts
  const flagOf = (text: string): Item => ({ width: 8 + textWidth(text, { size: 11, weight: 700 }), height: () => STEPPER_LINE })
  const flag = flagOf('↺')
  // The rework flag: `↺N` on any Stage once the path has returns (worfy-ticket-path ticket 04), else `↺` while in work.
  const returns = card.returns ?? 0
  const rework = returns > 0 ? [flagOf(`↺${returns}`)] : card.state === 'work' || card.state === 'blocked' ? [flag] : []
  const flags = [...rework, ...(card.state === 'blocked' ? [flag] : [])]
```

- Что делает: ширина флага считается по тексту `↺N`; без счёта — как раньше, `↺` у Ticket-а в работе. Счёт приходит
  в `CardInput.returns` через `CardContext.returns` (`epic-layout.ts:289`) из `useEpicNodes` (`epics.ts:805`).
- Почему здесь: Ticket называет `stepperHeight` в `ticket-card.ts`; карточка ничего не режет «…» (worfy-canvas
  ticket 18), поэтому лишняя ширина должна дать строку высоты.
- Без него: `↺12` переносил бы часть строки Stepper-а за высоту карточки, и соседние Node-ы перекрывали бы её.
- Требование: [Что строить, пункт 3](../issues/04-счёт-возвратов-на-карточке-и-pipeline-board.md#что-строить)
- Риски и пробелы test-ов: ширина `↺N` считается по таблице ширин символов, как у прочих частей карточки; на экране она
  проверяется e2e «nine Stages on a 240 px Card» только для `↺` без счёта. Mutant «ширина `↺` вместо `↺N`» — красный.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/ticket-card.test.tsx test/unit/pipeline-board.test.tsx` — до кода
  4 test-а красные, после — exit 0.
- `node scripts/vitest-electron.mjs` на 33 файла unit test-ов модулей, которые правит PR (Stepper, карточка, board,
  `epic-layout`, `epics.ts`, `TicketNode`) — exit 0, 761 test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты: `↺` без числа, ширина `↺` вместо `↺N`, `Rework ×N` только при `rework`, без фильтра по Project-у, без
  `ticketPath.close`, `role="button"` у флага board-а — все красные.
- Gate fast и e2e локально не запускались (бриф: Mac занят eval-ом, e2e только в CI).

## Проверить себя

1. Почему карточка не спрашивает путь своего Ticket-а через `ticketPath.get`?
   - Ответ: `get` читает Ticket мимо бюджета `gh` опроса; hook только открывает Project, и счёт приходит событиями
     опроса Ticket-ов в работе.
   - Строки: `src/renderer/pipeline/useTicketReturns.ts:46-65`
2. Что видит карточка Ticket-а в rework, если reader ответил `failed`?
   - Ответ: счёт убирается, и Stepper снова рисует `↺` по `rework` Stage.
   - Строки: `src/renderer/pipeline/useTicketReturns.ts:28-41`
3. Почему высота Ticket-а без возвратов не меняется?
   - Ответ: при `returns` 0 или без счёта флаг считается по `↺` и только для Ticket-а в работе, как раньше.
   - Строки: `src/renderer/canvas/ticket-card.ts:297-302`
