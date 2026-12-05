# Code story — worfy-ticket-path 04: Счёт возвратов: `↺N` на карточке Ticket-а и `Rework ×N` на Pipeline board

Kind: pr · Epic: worfy-ticket-path · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Карточка Ticket-а показывала флаг `↺` без счёта, и только на Implementing после отметки `failure`; Pipeline board —
`Rework` без счёта. Reader Ticket-а 03 уже считает путь и число возвратов в main, но в renderer этот счёт никто не
читал. Высота карточки считалась по ширине `↺` без числа.

- Требование: [Что происходит](../issues/04-счёт-возвратов-на-карточке-и-pipeline-board.md#что-происходит)

## 2. Счёт из reader-а: открыть Project, слушать его пути

Code: `src/renderer/pipeline/useTicketReturns.ts:51-81` · key lines: 60, 67, 68, 74, 80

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
  // The counts known from an earlier showing stay.
  useReturnsStore.setState(({ byProject }) => (byProject[projectId] === undefined ? { byProject: { ...byProject, [projectId]: NONE } } : {}))
  send(projectId, 'ticketPath.open')
}

function release(projectId: string): void {
  const held = users.get(projectId)
  if (held === undefined) return
  if (held.count > 1) {
    held.count -= 1
    return
  }
  users.delete(projectId)
  held.unsubscribe()
  send(projectId, 'ticketPath.close')
}
```

- Что делает: первый вид Project-а в окне (Canvas или Pipeline board) подписывается на `ticketPath.changed` и открывает
  Project каналом `ticketPath.open`; следующие только увеличивают счётчик. Только последний ушедший снимает подписку и
  вызывает `ticketPath.close`. Пути другого Project-а отбрасываются. Счёт Project-а не стирается при уходе: открытый
  снова, он показывает прежние `↺N`. `send` отправляет `open` и `close` по очереди, каждый после ответа на предыдущий.
- Почему здесь: Ticket требует «число возвратов из пути по данным reader-а (Ticket 03)»; spec ограничивает чтение
  Ticket-ами в работе раз в 5 минут («Решено советником», вопрос 1). `ticketPath.get` по каждой карточке читал бы
  мимо бюджета опроса, поэтому hook его не вызывает. Счёт хранится после ухода по вердикту ревью round 1: reader снова
  опрашивает Project только через 5 минут после прошлого опроса и до того событий не шлёт
  (`src/main/flight-recorder/ticket-path-reader.ts`, `watch`). Очередь `open`/`close` — тоже из ревью: `close`, пока
  main ещё создаёт reader, отвечает `closed: false`, и опрос живёт до закрытия окна.
- Без него: счёт не доходит до renderer-а; Project, показанный снова, до 5 минут показывал бы `↺`, а высоты карточек
  прыгали бы; первая ушедшая карточка (свёрнутый Done) закрыла бы Project для остальных.
- Требование: [Что строить, пункт 1](../issues/04-счёт-возвратов-на-карточке-и-pipeline-board.md#что-строить)
- Риски и пробелы test-ов: новое окно, открывшее Project в пределах 5 минут после прошлого опроса другого окна,
  получает счёт только со следующим опросом — до него `↺`; это названо в «Итог». Mutant-ы красные: без фильтра по
  Project-у, без `ticketPath.close`, стирание счёта при уходе, `close` при уходе первого из двух видов, `close` без
  очереди.

## 3. Что приходит: прочитан, читается, не прочитан

Code: `src/renderer/pipeline/useTicketReturns.ts:33-46` · key lines: 35, 39, 42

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
- Риски и пробелы test-ов: Ticket, ушедший в Done, держит последний счёт, пока окно открыто: reader его больше не
  опрашивает и событий не шлёт. Ветку `reading` main сейчас не шлёт (он сообщает только законченные чтения); она
  оставлена на случай такого события.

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
  ловит axe (`nested-interactive`). Счёт входит в `shapeOf` Stepper-а, так что `↺` → `↺12` меряется заново; test с
  заданными прямоугольниками в `ticket-stepper.test.tsx` красный, если счёт из `shapeOf` убрать.

## 5. Высота карточки по ширине `↺N`

Code: `src/renderer/canvas/ticket-card.ts:304-309` · key lines: 304, 307, 308

```ts
  const flagOf = (text: string): Item => ({ width: 8 + textWidth(text, { size: 11, weight: 700 }), height: () => STEPPER_LINE })
  const flag = flagOf('↺')
  // The rework flag: `↺N` on any Stage once the path has returns (worfy-ticket-path ticket 04), else `↺` while in work.
  const returns = card.returns ?? 0
  const rework = returns > 0 ? [flagOf(`↺${returns}`)] : card.state === 'work' || card.state === 'blocked' ? [flag] : []
  const flags = [...rework, ...(card.state === 'blocked' ? [flag] : [])]
```

- Что делает: ширина флага считается по тексту `↺N`; без счёта — как раньше, `↺` у Ticket-а в работе. Счёт приходит
  в `CardInput.returns` через `CardContext.returns` (`epic-layout.ts:295`) из `useEpicNodes` (`epics.ts:810`).
- Почему здесь: Ticket называет `stepperHeight` в `ticket-card.ts`; карточка ничего не режет «…» (worfy-canvas
  ticket 18), поэтому лишняя ширина должна дать строку высоты.
- Без него: `↺12` переносил бы часть строки Stepper-а за высоту карточки, и соседние Node-ы перекрывали бы её.
- Требование: [Что строить, пункт 3](../issues/04-счёт-возвратов-на-карточке-и-pipeline-board.md#что-строить)
- Риски и пробелы test-ов: ширина `↺N` считается по таблице ширин символов, как у прочих частей карточки; на экране она
  проверяется e2e «nine Stages on a 240 px Card» только для `↺` без счёта. Mutant-ы красные: «ширина `↺` вместо `↺N`»;
  флаг `↺0` у каждой прочитанной карточки (`returns >= 0`) — его ловит проверка `returns: 0` на длинных строках Waits и
  Stage.

## 6. Счёт в ключе кэша frame-а

Code: `src/renderer/canvas/sources/epics.ts:432-434` · key lines: 434

```ts
/** The card context as one string, to tell a new one from the same. */
const cardsKey = (cards: CardContext | undefined): string =>
  JSON.stringify([cards?.stages ?? null, cards?.severalRepos ?? null, cards?.repoNames ?? null, cards?.reviewChips ?? null, cards?.sideEffects ?? null, cards?.limits ?? null, cards?.agentLines ?? null, cards?.returns ?? null])
```

- Что делает: frame Epic-а строится заново, когда меняется что-то из контекста карточек; теперь и счёт возвратов, рядом со строкой агента (`agentLines`, worfy-agent-activity 06).
- Почему здесь: ревью round 1 просило component test через `useEpicNodes`; он показал, что после `ticketPath.changed`
  высота Node не менялась: кэш frame-а сравнивает входы по этому ключу, а счёта в нём не было.
- Без него: `↺12` приходит, но Node карточки на Canvas остаётся прежней высоты до другой перемены Epic-а.
- Требование: [Что строить, пункт 3](../issues/04-счёт-возвратов-на-карточке-и-pipeline-board.md#что-строить)
- Риски и пробелы test-ов: test «the Canvas: a card of the Epic source grows by the line ↺12 needs» в
  `pipeline-board.test.tsx` красный без этого ключа и с mutant-ом `returns: undefined` в `cards` у `useEpicNodes`.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/ticket-card.test.tsx test/unit/pipeline-board.test.tsx` — до кода
  4 test-а красные, после — exit 0. Round 1: test через `useEpicNodes` красный до правки `cardsKey` (162 вместо 178).
- `node scripts/vitest-electron.mjs` на 33 файла unit test-ов модулей, которые правит PR (Stepper, карточка, board,
  `epic-layout`, `epics.ts`, `TicketNode`) — exit 0, 766 test-ов.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты, все красные: `↺` без числа, ширина `↺` вместо `↺N`, `Rework ×N` только при `rework`, без фильтра по
  Project-у, без `ticketPath.close`, `role="button"` у флага board-а; round 1 — счёт вне `shapeOf`, `returns: undefined`
  в `cards` у `useEpicNodes`, флаг `↺0` у каждой прочитанной карточки, стирание счёта при уходе, `close` при уходе
  первого из двух видов, `close` без очереди.
- Gate fast и e2e локально не запускались (бриф: Mac занят eval-ом, e2e только в CI).

## Проверить себя

1. Почему карточка не спрашивает путь своего Ticket-а через `ticketPath.get`?
   - Ответ: `get` читает Ticket мимо бюджета `gh` опроса; hook только открывает Project, и счёт приходит событиями
     опроса Ticket-ов в работе.
   - Строки: `src/renderer/pipeline/useTicketReturns.ts:51-81`
2. Что видит карточка Ticket-а в rework, если reader ответил `failed`?
   - Ответ: счёт убирается, и Stepper снова рисует `↺` по `rework` Stage.
   - Строки: `src/renderer/pipeline/useTicketReturns.ts:33-46`
3. Почему Project, скрытый и показанный снова через минуту, сразу показывает `↺N`?
   - Ответ: счёт при уходе последнего вида не стирается, а reader повторно опросит Project только через 5 минут после
     прошлого опроса.
   - Строки: `src/renderer/pipeline/useTicketReturns.ts:51-81`
4. Почему высота Ticket-а без возвратов не меняется?
   - Ответ: при `returns` 0 или без счёта флаг считается по `↺` и только для Ticket-а в работе, как раньше.
   - Строки: `src/renderer/canvas/ticket-card.ts:304-309`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Narrow check of a rebase (not a review round), head b8a707a77. #2642 (worfy-agent-activity 06, the agent status line on a Ticket's card) merged first and touched the same files. `git range-diff` of the old and new branch: commits 2, 4, 6, 7 identical; commits 1, 3, 5 changed by the conflict resolution; three new commits (a board test fix, evidence/result, Code story).
>
> - Conflicts resolved keeping both features: `CardContext` carries `agentLines` and `returns`; `cardHeights` passes `agentLine` and `returns`; the frame cache key `cardsKey` in sources/epics.ts holds both (without `returns` pipeline-board.test.tsx:1112 goes red, without `agentLines` ticket-card.test.tsx:674); AGENT_LINE stays a separate term of the card height, ↺N changes only the stepper flag width.
> - Main now has an Epic returns summary (`readEpic` in src/main/flight-recorder/ticket-path-reader.ts) that searched GitHub once in the Project root. The rebase extends this PR's round-3 rule (no gh in the root of a Project over several repositories) to that shared read: `SharedRead.several`, no `github.read` when several; a new test test/contract/epic-returns.test.ts:200 goes red on the mutant without the check.
> - test/unit/pipeline-board.test.tsx: its fake main answers `sessions.views` with `{ views: [] }` (the cards ask for the Project's Sessions since #2642).
> - test/e2e/ship-ticket.spec.ts:374 (frame height + AGENT_LINE after Ship ticket) still holds by the code: its fixture Ticket has no PR and no history, so no returns.
>
> Implementer's checks on the rebased head: 15 unit and contract test files exit 0 (330 passed, 14 skipped); pnpm typecheck exit 0; pnpm lint exit 0; evidence-check exit 0; story-check exit 0. Round 4 VERIFIED stands for the rest of the diff.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: not measured

Code: `test/contract/epic-returns.test.ts:200-200` · key lines: 200

```ts
  it('a Project over several repositories: the summary runs no search and no gh in its root, each path says why', async () => {
```

Code: `test/e2e/ship-ticket.spec.ts:374-374` · key lines: 374

```ts
    // The column did not move (ADR-0032): the Session is outside its band. A move would follow the
```
