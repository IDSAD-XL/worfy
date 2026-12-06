# Code story — worfy-polish 217: main шлёт view Session Node-а на каждое событие Session, даже когда изменилась только `version`

Kind: pr · Epic: worfy-polish · Ticket: 217 · PR: - · Language: ru

## 1. Что было не так

Каждое событие Session на Session Node-е проходит через `NodeSessions.apply` → `setView` → `publish`, каждая порция
текста тоже. `setView` всегда давал view следующую версию, хранил его и отсылал окнам `sessions.changed`. Почти всегда в
таком view менялась только `version`: на fixture из 2000 text delta main отослал 2006 view, то есть около 25 сообщений в
секунду при темпе Session из `frame-budget`. PR #2702 (ticket 214) научил renderer такие view не перерисовывать, но
каждое сообщение по-прежнему сериализуется в main и разбирается в renderer-е отдельной задачей.

- Требование: [Что происходит](../issues/217-main-шлёт-view-session-node-а-на-каждое-событие.md#что-происходит)

## 2. `setView` не хранит и не шлёт view без изменений

Code: `src/main/agent/node-sessions.ts:857-868` · key lines: 858, 859, 860

```ts
  private setView(view: Omit<SessionNodeView, 'version'>): void {
    const last = this.views.get(view.nodeId)
    if (last !== undefined && sameButVersion(last, view)) return
    this.version += 1
    const next: SessionNodeView = { ...view, version: this.version }
    this.views.set(view.nodeId, next)
    try {
      this.deps.publish(next)
    } catch (error) {
      console.warn('[sessions] could not send a view to the windows', error)
    }
  }
```

- Что делает: сравнивает новый view с последним, который хранит и уже отослал. Отличаются только версией — выходит до
  `this.version += 1`: view не хранится, не отсылается, и номер версии не тратится. Поэтому хранимый view всегда равен
  последнему отосланному, и ответ `sessions.views` (`list`) отдаёт версию, которая у окна уже есть.
- Почему здесь: ticket называет `apply`, `setView` и `publish` в разделе «Где в коде»; через `setView` идут все пути —
  событие Session, запуск, отказ запуска и метка перезапуска. Вариант «вовсе не слать версию» из пункта 2 «Что строить»
  выбран в «Итог» ticket-а: читатели версии (проверка опоздавших view в renderer-е) опираются только на то, что больший
  номер новее, а это сохраняется.
- Без него: 25 сообщений `sessions.changed` в секунду на каждую Session, которая пишет текст.
- Требование: [Что строить](../issues/217-main-шлёт-view-session-node-а-на-каждое-событие.md#что-строить)
- Риски и пробелы test-ов: изменение, которого нет в view, окно по `sessions.changed` больше не узнает; сейчас в view
  только состояние Session, её id, cwd, модель, ошибка, Vendor, kind и `restart` — Subagent-ы и текст идут событиями
  `agent.event`, их правка не трогает.

## 3. Сравнение — всех полей, кроме версии

Code: `src/main/agent/node-sessions.ts:180-190` · key lines: 185, 186, 190

```ts
/** Equal plain data: a view's fields are strings, numbers, null and plain objects of them (`restart`). */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => Object.hasOwn(b, key) && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

/** Whether two views of a Node differ in nothing but their version. */
const sameButVersion = (a: Omit<SessionNodeView, 'version'>, b: Omit<SessionNodeView, 'version'>): boolean => same({ ...a, version: 0 }, { ...b, version: 0 })
```

- Что делает: глубоко сравнивает простые данные; вложенный `restart` сравнивается по значению, а не по ссылке —
  `interrupted` каждый раз строит новый объект. Версия обнуляется в обоих view перед сравнением.
- Почему здесь: у Orchestrator-а такой же пропуск (`sameView` в `src/main/agent/orchestrator.ts`) перечисляет поля
  списком; здесь сравниваются все поля, чтобы новое поле view не терялось молча, если его забудут добавить в список.
- Без него: при сравнении по ссылке метка перезапуска с теми же значениями уходила бы снова; при «вложенные объекты
  всегда равны» новая метка не дошла бы до окна.
- Требование: [Что строить](../issues/217-main-шлёт-view-session-node-а-на-каждое-событие.md#что-строить)
- Риски и пробелы test-ов: проверку числа ключей (строка 185) ни один test не ловит: сейчас ни один путь не меняет
  только набор ключей view, `interrupted` и `launch` меняют и `sessionId`.

## 4. Test: поток текста не даёт view, смена состояния даёт ровно один

Code: `test/contract/node-sessions.test.ts:408-430` · key lines: 418, 419, 420, 423, 429

```ts
  it('a turn of text deltas sends no view for its deltas, text or result, and one for each change of state', async () => {
    const h = harness()
    const created = h.sessions.create(PROJECT)
    await h.until(created.nodeId, 'idle')
    const from = h.order.length
    const sent = h.published.length
    h.registry.get(h.view(created.nodeId).sessionId).send('hello')
    await vi.waitFor(() => expect(h.order.slice(from)).toContain('event:state:idle'), { timeout: ms(2000) })
    const turn = h.order.slice(from)
    expect(turn.filter((entry) => entry === 'event:delta')).toHaveLength(2)
    for (const quiet of ['event:prompt', 'event:delta', 'event:text', 'event:hook', 'event:result']) expect(viewsAt(turn, quiet), quiet).toBe(0)
    expect(viewsAt(turn, 'event:state:busy')).toBe(1)
    expect(viewsAt(turn, 'event:state:idle')).toBe(1)
    // busy, then the SDK session and model of system/init, then idle.
    const views = h.published.slice(sent)
    expect(views.map((view) => view.state)).toStrictEqual(['busy', 'busy', 'idle'])
    expect(views[1]).toMatchObject({ sdkSessionId: expect.any(String), model: 'claude-haiku-4-5-20251001' })
    // The version grows with each view sent, and `sessions.views` answers the last one sent.
    const versions = h.published.map((view) => view.version)
    expect(versions).toStrictEqual([...versions].sort((a, b) => a - b))
    expect(new Set(versions).size).toBe(versions.length)
    expect(h.view(created.nodeId)).toStrictEqual(h.published.at(-1))
  })
```

- Что делает: harness пишет события и view в один журнал `order` в том порядке, в каком main их отослал; view уходит
  прямо перед своим событием (`apply` раньше `send`). Test проверяет, что ни перед `delta`, ни перед другими событиями
  без изменений view нет, а перед `state:busy` и `state:idle` — ровно один.
- Почему здесь: ticket просит такой test в «Готово, когда»; `test/contract/node-sessions.test.ts` — test-ы этого модуля
  на настоящих `LayoutStore` и `SessionRegistry` с fake agent.
- Без него: возврат к отсылке на каждое событие ничем бы не ловился; до правки test красный (`event:prompt` давал view).
- Требование: [Готово, когда](../issues/217-main-шлёт-view-session-node-а-на-каждое-событие.md#готово-когда)
- Риски и пробелы test-ов: в script-е `turn` два delta, не поток в сотни; число сообщений на длинном потоке измерено
  отдельно (2006 до правки, 3 после), этот замер в репозиторий не входит.

## 5. Что сознательно не меняли

Renderer: путь «view отличается только версией» в `acceptSessionNodeView` остаётся — его шлёт Linked machine старой
сборки; правка только в комментарии. Форма сообщения и тип view в `src/shared/` не менялись. `frame-budget`, бюджет кадров
и timeout-ы не тронуты.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/node-sessions.test.ts -t "worfy-polish ticket 217"` — exit 1 до правки
  (оба test-а), exit 0 после.
- Все test-файлы модуля: тринадцать contract test-ов, которые импортируют `NodeSessions`, `terminal-wiring`,
  `session-node-views`, `asks-hub`, `live-sessions` — exit 0, 409 test-ов.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.
- Мутанты: view без изменений отсылается; хранится с новой версией без отсылки; вложенные поля по ссылке; вложенные
  объекты всегда равны — все красные. Без проверки числа ключей — выжил (шаг 3).

## Проверить себя

1. Почему пропуск стоит до `this.version += 1`, а не после?
   Ответ: иначе хранимый view получил бы версию, которой нет ни у одного окна, и `sessions.views` отвечал бы ею.
   Строки: `src/main/agent/node-sessions.ts:859-862`
2. Что увидит окно, если `interrupted` вызовут дважды с одной и той же меткой перезапуска?
   Ответ: один view: второй равен первому по значению, `restart` сравнивается глубоко, и он не отсылается.
   Строки: `src/main/agent/node-sessions.ts:180-190`
3. Почему проверка опоздавших view в renderer-е продолжает работать?
   Ответ: она отбрасывает view с номером не больше известного; номера по-прежнему растут на каждый отосланный view, их
   просто меньше.
   Строки: `src/main/agent/node-sessions.ts:860-861`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Round 1 of worfy-polish/217 on head 30eff29f586d527b5c2636804723f33efe810ef5. Two lenses: correctness and consumers.
>
> **Consumers.** `setView` now returns at `src/main/agent/node-sessions.ts:859`, before `publish`, for a view that differs only in `version`. So a text delta no longer causes:
> - `sessions.changed` to every window and every Link client;
> - a `live-sessions` write (zod `safeParse` + `JSON.stringify`, `src/main/agent/live-sessions.ts:201-211,324-338`);
> - a call to the asks hub listeners.
>
> No other channel carries the same view per delta: `orchestrator.changed` already drops unchanged views (`sameView`, `orchestrator.ts:1006`), and `agent.event` stays because it carries the text. The two `same` functions (main `:181-187`, renderer `:20-26`) match line by line.
>
> **Correctness.** The view has no field that depends on time or on the event stream (`src/shared/ipc/sessions.ts:100-126`), so no displayed field stops updating. `lastEventAt` comes from registry events, not from the view. Only the renderer's stale-view check reads `version`. A late `sessions.views` answer carries the same version and content, and the renderer drops it. A new window, a reload and a Link window all get the latest view.
>
> **Noted (low)**
> - `node-sessions.ts:185`: the mutant without the key-count check survives, and no code path produces the view pair it would get wrong. A unit test on `same({a:1},{a:1,b:2})` is optional.
> - `src/main/asks/app.ts:54` and `test/unit/session-node-views.test.tsx:2-3`: the comments still say a view is sent on every event.
> - «Итог», measurement: the fixture replaced `publish` with one `v8.serialize`, so the «before» cost per delta is understated.
>
> Commands: vitest on 18 files that import the module or read views: 503/503, exit 0. vitest on node-sessions, session-node-views, asks-hub and live-sessions: 85 tests, exit 0. Mutants: 2 red (exit 1), 1 survived (the key count, see above).
> Not verified: IPC delivery in Chromium and the `[frames]` lines (e2e, CI only).
>
> Review depth: medium — ticket header
> Review tokens: 190452

Code: `src/main/agent/node-sessions.ts:859-859` · key lines: 859

```ts
    if (last !== undefined && sameButVersion(last, view)) return
```

Code: `src/main/agent/live-sessions.ts:201-211` · key lines: 201

```ts
  private own(given: string | null, owner: Owner): void {
    const sessionId = given === null ? null : this.current(given)
    const before = this.nodeSessions.get(owner.nodeId)
    if (before !== undefined && before !== sessionId) this.owners.delete(before)
    if (sessionId === null) this.nodeSessions.delete(owner.nodeId)
    else {
      this.nodeSessions.set(owner.nodeId, sessionId)
      this.owners.set(sessionId, owner)
    }
    this.schedule(owner.projectId)
  }
```

Code: `src/shared/ipc/sessions.ts:100-126` · key lines: 100

```ts
export const sessionNodeViewSchema = z.object({
  projectId,
  nodeId,
  /** The Vendor whose agent runs the Session; Claude Code in a view of a build from before worfy-multi-vendor ticket 23. */
  vendor: vendorIdSchema.default('claude'),
  /** The SessionKind; absent on a plain Session. */
  kind: sessionKindSchema.optional(),
  /** The live Session's id for the `agent.*` channels: temporary until Claude Code reports its own. */
  sessionId: z.string().min(1),
  /** The SDK session: the one resumed, or the one Claude Code reported; null for a new one before its first turn. */
  sdkSessionId: z.string().min(1).nullable(),
  state: sessionState,
  /** Why the Session is in `error`. */
  error: z.string().nullable(),
  /** Where the Session runs: as asked, then as Claude Code reported it in system/init. */
  cwd: z.string().min(1),
  /** The model of the last system/init. */
  model: z.string().nullable(),
  /**
   * Set on a closed view while a restart of worfy cut the Session off and worfy did not continue it by itself
   * (worfy-continuity ticket 05, src/main/agent/continuity.ts): when worfy started again and why it did not continue.
   * The Node shows «Interrupted by restart» and Continue until the Session starts again.
   */
  restart: z.object({ at: z.number().int().nonnegative(), reason: z.string() }).optional(),
  /** Grows with every change of any view in this run of the app: of two views, the larger is newer. */
  version: z.number().int().nonnegative(),
})
```

Code: `src/main/asks/app.ts:54-54` · key lines: 54

```ts
 * A view is published at every event of its Session; only a change of what the hub reads of it tells (askNodeChanges),
```

Code: `test/unit/session-node-views.test.tsx:2-3` · key lines: 2

```tsx
// follow them see them (worfy-polish ticket 214). main sends `sessions.changed` on every event of a Node's Session —
// every text delta of a streaming answer — with the next version, mostly with nothing else changed. A view equal to
```
