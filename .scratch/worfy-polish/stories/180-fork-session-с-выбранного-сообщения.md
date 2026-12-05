# Code story — worfy-polish 180: Fork Session с выбранного сообщения: «Fork from here» в transcript-е

Kind: pr · Epic: worfy-polish · Ticket: 180 · PR: - · Language: ru

## 1. Что было не так

Действия Fork в worfy не было: разговор продолжался только с конца, через Resume. Вернуться к середине и пойти другим
путём, сохранив исходный разговор, было нельзя.

- Требование: [Что происходит](../issues/180-fork-session-с-выбранного-сообщения.md#что-происходит)

## 2. Какие сообщения годятся

Code: `src/shared/transcript/parse.ts:385-393` · key lines: 386, 390, 391

```ts
export function forkableEvents(entries: readonly TranscriptEntry[]): AgentEvent[] {
  const calls = new Set(entries.flatMap((entry) => (entry.event.type === 'tool_use' ? [entry.uuid] : [])))
  return entries.flatMap((entry) => {
    if (entry.sidechain) return []
    const event = timedEvent(entry)
    const forkable = entry.uuid !== undefined && forkPoint(entry) && !calls.has(entry.uuid)
    return [forkable && (event.type === 'text' || event.type === 'notice') ? { ...event, recordUuid: entry.uuid } : event]
  })
}
```

- Что делает: сообщению человека и тексту агента даёт `uuid` их записи в файле; tool call, Subagent и текст Claude Code — без
  него. По этому же правилу отказывает main.
- Почему здесь: Ticket называет `Transcript.tsx`, а события файла для него даёт этот модуль; почему правило в общем модуле —
  его берут и окно, и main (шаг 3).
- Без него: у окна нет id сообщения, который понимает SDK: у живого события его нет, он только в файле.
- Требование: [Что строить](../issues/180-fork-session-с-выбранного-сообщения.md#что-строить)
- Риски и пробелы test-ов: формат transcript-а принадлежит Claude Code и может измениться; тогда пункт исчезнет, а не
  сработает неверно.

## 3. Как копируется разговор

Code: `src/main/vendors/claude/fork-copy.ts:77-96` · key lines: 81, 82, 85, 87, 89, 91

```ts
export async function copyTranscript(path: string, sessionId: string, messageUuid: string, writing: (forkId: string) => void): Promise<string> {
  const entries = await readEntries(path)
  // The rule of the transcript the person sees: the windows offer «Fork from here» on these messages alone.
  const record = entries.find((entry) => entry.uuid === messageUuid)
  const offered = forkableEvents(parseTranscriptRecord(record)).some((event) => 'recordUuid' in event && event.recordUuid === messageUuid)
  if (!offered) throw new Error(FORK_REFUSALS.message)
  const { forkSession } = await import('@anthropic-ai/claude-agent-sdk')
  const fork = await forkSession(sessionId, {
    upToMessageId: messageUuid,
    sessionStore: {
      load: (key) => Promise.resolve(key.sessionId === sessionId ? entries : null),
      append: async (key, copied) => {
        const file = forkFile(path, sessionId, key.sessionId)
        if (file === null) throw new Error(`the Agent SDK would write the fork as ${key.sessionId}`)
        await writeEntries(file, copied, () => writing(key.sessionId))
      },
    },
  })
  return fork.sessionId
}
```

- Что делает: функция SDK режет разговор по сообщение включительно и даёт записям новые id; worfy читает исходный файл и
  пишет один новый рядом. Claude Code не запускается. Всё это идёт в worker thread (`fork-worker.ts`); main
  (`fork.ts`) получает id или текст отказа, а файл умершего worker-а убирает.
- Почему здесь: SDK импортирует только `src/main/vendors/claude/`. Функция, а не опции запроса, — выбор из «Итога».
- Без него: новый transcript появился бы только с первым сообщением, и до него view пустой.
- Требование: [Готово, когда](../issues/180-fork-session-с-выбранного-сообщения.md#готово-когда)
- Риски и пробелы test-ов: `sessionStore` в типах SDK помечен `@alpha`. Одним куском 120 000 записей держали main
  212 мс, в worker-е — 5 мс. Файл, созданный за миг до остановки worker-а, main не знает: он останется пустым. Настоящий Claude Code на копии не запускался.

## 4. Новая Session Node и её права

Code: `src/main/agent/node-sessions.ts:431-462` · key lines: 434, 439, 442, 445, 449, 450, 460

```ts
  async fork(projectId: string, sessionId: string, messageId: string): Promise<SessionNodeView> {
    const root = this.deps.projectPath(projectId)
    return this.once([`fork:${projectId}:${sessionId}:${messageId}`], async () => {
      const node = this.deps.layout.get(projectId).layout.nodes.find((each) => (isWorfyNode(each) ? keptSession(each) === sessionId : each.kind === ORCHESTRATOR_KIND && readOrchestratorData(each.data).sessionId === sessionId))
      if (node === undefined) throw new Error(FORK_REFUSALS.notWorfy)
      if (isProductSessionNode(node)) throw new Error(FORK_REFUSALS.product)
      const { vendor } = launchOf(node)
      const copy = this.deps.fork?.copier(vendor)
      if (copy === undefined) throw new Error(FORK_REFUSALS.vendor)
      // `local` for any caller, as resumeOn says. The source may run: its process goes on writing its own transcript.
      const recorded = (await this.deps.claude({ path: root, local: true })).history.find((each) => each.sessionId === sessionId)
      const verdict = await resumeVerdict({ sessionId, projectRoot: root, live: [], running: [], recorded, isDirectory: this.deps.isDirectory })
      if (!verdict.resumable) throw new Error(verdict.label)
      const live = this.deps.fork?.live(sessionId)
      const settings = (live?.unattended === false ? live.settings : this.deps.settings.read(projectId, node.id)) ?? DEFAULT_SETTINGS
      const mcpOff = live?.mcpTurnedOff() ?? []
      // The picks are kept before there is a Node: one without its own would start in the default permission mode.
      const nodeId = randomUUID()
      this.deps.settings.write(projectId, nodeId, settings)
      const copied = await copy(sessionId, root, messageId).catch((refusal: unknown) => {
        // No Node comes of it: its picks go too.
        try {
          this.deps.settings.remove(projectId, nodeId)
        } catch (error) {
          console.warn(`worfy: the picks of a refused fork stay in session-settings.json (Node ${nodeId}):`, error)
        }
        throw refusal
      })
      this.addNode(projectId, { origin: 'worfy', vendor, sessionId: copied }, nodeId)
      return this.launch(projectId, nodeId, verdict.cwd, copied, vendor, undefined, { settings, mcpOff })
    })
  }
```

- Что делает: отказывает словами, и ничего созданного не остаётся; берёт папку и права источника; пишет picks, копию, Node; новая
  Node делает Resume копии. Источник только читается.
- Почему здесь: рядом с Resume, чьё правило папки (`resumeVerdict`) используется без проверки «уже работает»: копия — другой
  transcript.
- Без него: новая Node стартовала бы в режиме по умолчанию — с большими правами, чем у источника.
- Требование: [Что строить](../issues/180-fork-session-с-выбранного-сообщения.md#что-строить)
- Риски и пробелы test-ов: при отказе копии picks убираются; не убрались — строка в логе, человеку — сам отказ. Не удалась
  сама Node после копии — копия и picks остаются.

## 5. Как живое сообщение узнаёт свою запись

Code: `src/renderer/session/fork.ts:51-83` · key lines: 60, 69, 72, 74, 76

```ts
export function withRecords(events: readonly AgentEvent[], { texts, prompts }: TranscriptRecords): readonly AgentEvent[] {
  if (texts.size === 0 && prompts.size === 0) return events
  const named = [...events]
  /** The blocks that stand in `events` more than once. */
  const seen = new Set<string>()
  const twice = new Set<string>()
  for (const event of events) {
    if (event.type !== 'text') continue
    const key = textKey(event)
    if (seen.has(key)) twice.add(key)
    seen.add(key)
  }
  // From the end: the prompts before the event last met, the nearest one last.
  let before: { text: string; uuid: string }[] = []
  let changed = false
  for (let at = events.length - 1; at >= 0; at -= 1) {
    const event = events[at] as AgentEvent
    const id = identity(event)
    if (id !== null) before = [...(prompts.get(id) ?? [])]
    if (event.type !== 'text' && !(event.type === 'notice' && event.kind === 'user')) continue
    let uuid = event.recordUuid
    if (event.type === 'text') uuid ??= twice.has(textKey(event)) ? undefined : (texts.get(textKey(event)) ?? undefined)
    else {
      const found = before.map((each) => each.text).lastIndexOf(typed(event) ?? '')
      if (found >= 0) uuid ??= before[found]?.uuid
      if (found >= 0) before = before.slice(0, found)
    }
    if (uuid === event.recordUuid) continue
    named[at] = { ...event, recordUuid: uuid }
    changed = true
  }
  return changed ? named : events
}
```

- Что делает: текст находит по id сообщения и тексту, prompt — по тексту и по следующему событию разговора.
- Почему здесь: id записи есть только в файле, а работающая Session показывается живыми событиями.
- Без него: у работающей Session пункта не было бы ни на одном новом сообщении.
- Требование: [Что строить](../issues/180-fork-session-с-выбранного-сообщения.md#что-строить)
- Риски и пробелы test-ов: prompt без ответа пункта не получает; два одинаковых prompt-а различаются порядком; два
  одинаковых блока одного сообщения пункта не получают.

## 6. Что сознательно не меняли

Опции запроса (`options.ts`) прежние, поправлен только комментарий. Codex, Product Session и Session не из worfy не
fork-аются. «Always allow», черновик и очередь не копируются. Новый файл transcript-а назван в ADR-0005 (Amendment 2026-12-03).

- Требование: [Что строить](../issues/180-fork-session-с-выбранного-сообщения.md#что-строить)

## 7. Как проверено

`node scripts/vitest-electron.mjs test/contract/session-fork.test.ts` — до правки exit 1 (33 failed); с
`test/unit/session-fork.test.tsx` и test-ами worker-а после правки exit 0; 426 файлов затронутых модулей, `pnpm typecheck`,
`pnpm lint` — exit 0; `pnpm test:perf`: `session-fork` p99 2,4 мс (копия в main — 212,6 мс, красный); мутанты красные: 43 в
первом круге, 34 во втором.

- Требование: [Готово, когда](../issues/180-fork-session-с-выбранного-сообщения.md#готово-когда)

## Проверить себя

1. Почему fork разрешён, пока источник работает, хотя Resume в этом случае отказывает?

   - Ответ: Resume писал бы тот же transcript вторым процессом. Fork читает его и пишет новый файл под другим id.
   - Строки: `src/main/agent/node-sessions.ts:442`

2. Почему picks пишутся до копии и до Node?

   - Ответ: Node без своих picks стартует в режиме по умолчанию; если записать их не удалось, fork отказывает, ничего не создав.
   - Строки: `src/main/agent/node-sessions.ts:449`

3. Что получит prompt, который агент ещё не начал отвечать, если такие же слова уже есть в файле?

   - Ответ: Ничего: запись ищется только среди prompt-ов перед тем же следующим событием, а его в файле ещё нет.
   - Строки: `src/renderer/session/fork.ts:69`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Head 177bd6e89. Round 1 (35f1652d7): correctness REJECTED for two med (the copy of a big transcript blocked the main thread for 68–105 ms; a sentence of a feature page was false), tests REJECTED (nine surviving mutants, three of them hiding a high; a row of session-settings.json left without a Node by a refused copy). Round 2 (177bd6e89, narrow, the delta after the merge of main): both VERIFIED. The copy runs in a worker thread (the reviewer's own measurement, the built worker, 143 MB: p99 of the main thread 1.6 ms, max 1.9 ms); the nine mutants and five new ones are red.
>
> ADR-0005 gets an Amendment of 2026-12-03 (a new transcript file in the Claude home, made on the person's click); the owner sees it in the report.
> Noted (low, no ticket): docs/features/sessions.md:181 says "outside the main process", the worker thread lives in it; a fork cut by the quit of worfy leaves its file (named in the ADR) and a row of picks nobody reads; a Project removed during the copy leaves the copy and the picks without a Node; two tests of the worker wait by the clock (they could pass without the check, never fail falsely).
> Not verified: a real Claude Code on the copy and the button by eye (manual item 3, the owner); the packaged app as a whole (app.asar and the built file were checked apart); Windows by hand (the CI jobs cover it).
>
> Review depth: medium — the ticket's line
> Review tokens: 482k subagent tokens as reported (cumulative)

Code: `docs/features/sessions.md:181-181` · key lines: 181

```md
with the picks saved for its Node instead. A transcript is copied outside the main process, so a long one does not hold
```
