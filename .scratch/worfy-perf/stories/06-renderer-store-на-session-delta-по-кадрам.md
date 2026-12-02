# Code story — worfy-perf 06: Renderer: store на каждую Session, delta стриминга по кадрам анимации, раскладка Subagent-ов только изменившейся Session

Kind: pr · Epic: worfy-perf · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Каждый `delta` стриминга был отдельным обновлением store-а событий. `useSubagentTrees` и Find на Canvas подписывались на
логи всех Session, поэтому кусок текста одной Session заново собирал список деревьев и заново расставлял Node-ы
Subagent-ов всех Session, с `JSON.stringify` на каждый Node.

- Требование: [Что происходит](../issues/06-renderer-store-на-session-delta-по-кадрам.md#что-происходит)

## 2. Delta ждут кадра, и не дольше 100 ms

Code: `src/renderer/session/store.ts:168-205` · key lines: 173, 174, 175, 183, 188, 201

```ts
function hold(sessionId: string, event: DeltaEvent): void {
  const deltas = held.get(sessionId)
  const block = joined(deltas?.at(-1), event)
  if (deltas === undefined) held.set(sessionId, [event])
  else if (block === null) deltas.push(event)
  else deltas[deltas.length - 1] = block
  frame ??= requestAnimationFrame(applyHeld)
  timer ??= setTimeout(applyHeld, HOLD_DELTAS_MS)
}

/** `log` of the Session with its held deltas at the end; they are held no more. */
function withHeld(sessionId: string, log: SessionLog): SessionLog {
  const deltas = held.get(sessionId)
  if (deltas === undefined) return log
  held.delete(sessionId)
  return deltas.reduce<SessionLog>((each, event) => ({ ...each, ...append(each, event) }), log)
}

/** Gives up the frame and the timer once nothing is held. */
function rest(): void {
  if (held.size > 0) return
  if (frame !== null) cancelAnimationFrame(frame)
  if (timer !== null) clearTimeout(timer)
  frame = null
  timer = null
}

/** The frame, or the timer when no frame came: the held deltas of every Session, in one update. */
function applyHeld(): void {
  useSessionLogs.setState(({ logs }) => {
    const next: Record<string, SessionLog> = { ...logs }
    for (const sessionId of [...held.keys()]) {
      const log = logs[sessionId]
      if (log !== undefined) next[sessionId] = withHeld(sessionId, log)
    }
    return { logs: next }
  })
}
```

- Что делает: куски одного блока склеиваются сразу при приходе; кадр анимации (или timer, если кадра нет) применяет
  куски всех Session одним обновлением. Каждый кусок проходит через тот же `append`, что и раньше, поэтому предел 5000
  событий считается так же.
- Почему здесь: тикет называет `src/renderer/session/store.ts` и требует одно обновление на кадр. Timer нужен потому,
  что скрытое или закрытое другим окно кадров не рисует (бриф тикета); почему именно 100 ms — not recorded.
- Без него: 50 кусков за кадр — 50 обновлений store-а; без timer-а текст в скрытом окне не доходил бы до store-а, пока
  не придёт другое событие.
- Требование: [Что строить, пункт 2](../issues/06-renderer-store-на-session-delta-по-кадрам.md#что-строить)
- Риски и пробелы test-ов: в скрытом окне Chromium может задержать timer до секунды; поведение настоящего скрытого окна
  test не проверяет, только кадр, который не пришёл.

## 3. Остальные события идут сразу и забирают delta перед собой

Code: `src/renderer/session/store.ts:267-273` · key lines: 271

```ts
/** Changes the log of a Session, its held deltas applied first, in one update. */
function update(sessionId: string, change: (log: SessionLog) => SessionLog): void {
  useSessionLogs.setState(({ logs }) => {
    const log = logs[sessionId]
    return { logs: { ...logs, [sessionId]: change(log === undefined ? { ...EMPTY_LOG, opened: (openedLogs += 1) } : withHeld(sessionId, log)) } }
  })
}
```

- Что делает: любое изменение лога Session, кроме `delta`, сначала дописывает её ждущие куски, затем себя — в одном
  `setState`. `renamed` делает то же для обоих id.
- Почему здесь: через `update` идут все события, кроме `renamed`, и ответы main (`loadControls`, `loadMcp`, `pickUpMcp`).
- Без него: вопрос, разрешение или конец turn-а оказались бы в логе раньше текста, который пришёл до них.
- Требование: [Что строить, пункты 2 и 4](../issues/06-renderer-store-на-session-delta-по-кадрам.md#что-строить)
- Риски и пробелы test-ов: частые события, которые не `delta`, по-прежнему дают по обновлению каждое.

## 4. Подписчик одной Session не просыпается из-за другой

Code: `src/renderer/session/store.ts:211-216` · key lines: 213, 215

```ts
useSessionLogs.subscribe(({ logs }, { logs: before }) => {
  // The deltas of a Session whose log went away go with it.
  for (const sessionId of held.keys()) if (logs[sessionId] === undefined) held.delete(sessionId)
  rest()
  for (const [sessionId, listeners] of readers) if (logs[sessionId] !== before[sessionId]) for (const listener of listeners) listener()
})
```

- Что делает: у каждой Session свой набор слушателей; их зовут, только когда сменился объект её лога. Session, чей лог
  исчез (reset в test-е, `renamed`), теряет и ждущие куски, а кадр и timer снимаются.
- Почему здесь: тикет требует, чтобы подписчики брали свою Session по id. Общий объект логов оставлен: `renamed` меняет
  две Session одним обновлением, и куски нескольких Session за кадр — тоже одно обновление.
- Без него: каждый подписчик заново выполнял бы selector на каждое событие любой Session.
- Требование: [Что строить, пункт 1](../issues/06-renderer-store-на-session-delta-по-кадрам.md#что-строить)
- Риски и пробелы test-ов: на обновление store обходит все Session, у которых есть слушатели, и сравнивает ссылки.

## 5. Деревья: текст ничего не меняет

Code: `src/renderer/claude-home/subagents.ts:265-273` · key lines: 268, 270

```ts
function cachedTree(key: string, files: SessionFiles | undefined, events: readonly AgentEvent[] | undefined): readonly SubagentInfo[] {
  const last = trees.get(key)
  // Another Session's log changed, not this one's: nothing of it is read again.
  if (last && last.files === files && last.events === events) return last.tree
  const relevant = events ? relevantOf(events) : []
  const tree = last && last.files === files && sameEvents(last.relevant, relevant) ? last.tree : treeOf(files, events)
  trees.set(key, { files, events, relevant, tree })
  return tree
}
```

- Что делает: Session, у которой не сменились ни файлы, ни события, отдаёт прошлое дерево, не просматривая события. Если
  сменился только текст, дерево тоже прежнее; `useSubagentTrees` тогда отдаёт прежний `Map`, и компонент не рисуется.
- Почему здесь: тикет называет `useSubagentTrees` в этом файле.
- Без него: кусок текста Session A просматривал бы до 5000 событий Session B.
- Требование: [Что строить, пункт 3](../issues/06-renderer-store-на-session-delta-по-кадрам.md#что-строить)
- Риски и пробелы test-ов: события самой стримящей Session просматриваются раз в кадр.

## 6. Node-ы: считается только изменившаяся Session

Code: `src/renderer/canvas/sources/subagents.ts:319-325` · key lines: 321, 323, 325

```ts
    const around = taken.map((node) => ({ x: node.x - session.x, y: node.y - session.y, w: node.w, h: node.h }))
    const last = previous?.get(sessionId)
    const known = last && last.session === session.id && last.width === session.w && last.tree === tree && last.expanded === expanded ? last : undefined
    const places = known?.places ?? unshifted({ sessionId, sessionWidth: session.w, tree, expanded: (parentKey) => expanded[uiKey(projectId, sessionId, parentKey)] === true })
    const shift = known && sameRects(known.around, around) ? known.shift : shiftOf(places, around)
    let part: LaidOut
    if (known && known.shift.dx === shift.dx && known.shift.dy === shift.dy) part = { ...known, around }
```

- Что делает: места дерева без сдвига зависят только от самой Session; сдвиг — ещё и от прямоугольников вокруг. Если
  сдвиг прежний, Session отдаёт прежние Node-ы без `JSON.stringify`, даже когда выросло дерево соседней Session.
- Почему здесь: тикет называет `buildSubagentNodes`; правило сдвига от предыдущих деревьев — ADR-0038.
- Без него: один новый Subagent в Session A пересобирал бы Node-ы всех Session.
- Требование: [Готово, когда, пункт 3](../issues/06-renderer-store-на-session-delta-по-кадрам.md#готово-когда)
- Риски и пробелы test-ов: открытие любой строки «N done» меняет объект `expanded` и пересчитывает все Session Project-а
  (Node-ы без изменений остаются прежними объектами).

## 7. Что сознательно не меняли

Первый `delta` Session без лога применяется сразу: он открывает лог, а порядок открытия решает, чьи события старше при
`renamed`. E2e кадров и его файлы не правились. Файла `test/perf/known/06-frames-streaming.ts` на `main` не было.

## 8. Как проверено

Сначала красные: 13 test-ов `session-store`, 2 в `subagent-trees`, 2 в `subagent-nodes`. После правки — exit 0; unit и
contract test-ы модулей-подписчиков (67 файлов) — exit 0; `pnpm typecheck` и `pnpm lint` — exit 0. Пятнадцать mutant-ов
— красные; один сначала выжил (ширина Session Node-а), test исправлен. После ревью добавлены test-ы
на ещё 11 mutant-ов (слушатели, timer, чтение чужих событий, предел 5000, раскладка, Find) — все красные; код в `src/` не
менялся. Gate fast — красный, exit 2: один timeout в test-е main process; часть 16 ms кадров не проверена.

## Проверить себя

1. Окно worfy свёрнуто, Session стримит текст и не задаёт вопросов. Когда текст попадёт в store?
   - Ответ: когда сработает timer на 100 ms (в скрытом окне Chromium может сдвинуть его до секунды): кадра нет.
   - Строки: `src/renderer/session/store.ts:174-175`
2. За один кадр пришли два куска текста, потом вопрос. Сколько обновлений увидит подписчик этой Session и что в первом?
   - Ответ: одно: склеенный текст и вопрос вместе; кадр потом ничего не добавит.
   - Строки: `src/renderer/session/store.ts:267-273`
3. В Session A появился Subagent, и её дерево стало выше. Когда Node-ы Session B будут собраны заново?
   - Ответ: только если из-за этого сменился сдвиг дерева B; изменившихся прямоугольников вокруг для этого мало.
   - Строки: `src/renderer/canvas/sources/subagents.ts:319-325`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 (narrow) of review depth high, PR head bfc9822e5. Round 1 had three reviewers on bd5492d77: correctness VERIFIED; tests VERIFIED with five med test gaps; module boundaries REJECTED on one med — the source of the frame numbers of done item 5, named wrongly in the orchestrator's brief.
>
> - `src/` did not change after bd5492d77 (`git diff --quiet bd5492d77 cab18e3e4 -- src` exit 0); bfc9822e5 changes only the ticket text.
> - The test gaps are closed: the reviewer made its 11 mutants again at cab18e3e4, each red on its intended assertion (store.ts, claude-home/subagents.ts, canvas/sources/subagents.ts, CanvasFind.tsx).
> - Numbers: run 46832661572 (workflow_dispatch, the same tree as bd5492d77): streaming p95 33.4, p99 35.4, max 39.3 ms; empty Canvas p99 35.2–39.3 ms. The 200 ms bound holds. Streaming cannot be told from the empty Canvas on this runner, so it shows no gain and does not check 16 ms; the 16 ms part stays unverified until `pnpm test:frames` on a real display or the manual item. «Итог» says so.
> - Round 1 facts of the reviewers: a randomised comparison of the store with main's (400 seeds) and of the Subagent layout (150 seeds) found no difference; jsdom work per frame with 30 Sessions, 5 streaming: 1.5–1.9 ms against 5.8–6.2 ms.
>
> Low, not blocking: the remaining mutant survivors in the Subagent layout; `useSessionLogs` is still exported; caches of a closed Project are not dropped.
>
> The implementer's gate fast was red once on a timeout in test/contract/getting-started-state.test.ts (not in the diff); it was not rerun; ci-ok was green on the previous head.
>
> Review depth: high — the ticket's line
> Review tokens: 419573 for round 1 as the agents reported; round 2 not measured
