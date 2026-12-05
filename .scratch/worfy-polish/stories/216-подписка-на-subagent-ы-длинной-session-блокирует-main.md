# Code story — worfy-polish 216: Подписка на Subagent-ы длинной Session блокирует главный поток на ~0,8 s каждые ~2 s: ввод и прокрутка статтерят

Kind: pr · Epic: worfy-polish · Ticket: 216 · PR: - · Language: ru

## 1. Что было не так

Открытый вид Session Orchestrator-а с тысячами Subagent-ов подписан на push `claudeHome.watchSubagents`. Session пишет
transcript каждые несколько секунд, и на каждую запись одно чтение push-а заново принимало из worker-а индекса всё дерево
(2400 файлов), заново обрезало каждый текст под лимиты окна, сравнивало весь ответ с прошлым и отсылало окну весь ответ —
40,9 MB на сгенерированной fixture. Всё это — одна задача главного потока: на fixture (2400 Subagent-ов) — 60–91 ms на
Mac, в приложении — 760–830 ms.

- Требование: [Что происходит](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-происходит)

## 2. Индекс отвечает на прошлую версию patch-ем

Code: `src/main/usage/transcript-index/agents.ts:295-310` · key lines: 300, 301, 305, 306, 307

```ts
  private versionedTree(path: string, used: readonly Kept[], known: string | null, make: () => SubagentTree): VersionedTree {
    const fingerprint = fingerprintOf(used)
    let kept = this.trees.get(path)
    if (kept === undefined || kept.fingerprint !== fingerprint) {
      const tree = make()
      if (kept !== undefined && sameItems(kept.tree.signals, tree.signals) && sameItems(kept.tree.files, tree.files)) kept = { ...kept, fingerprint }
      else kept = { fingerprint, version: `${this.epoch}.${++this.versions}`, tree, before: kept === undefined ? null : { version: kept.version, tree: kept.tree } }
      this.trees.set(path, kept)
    }
    const { version, tree, before } = kept
    if (version === known) return { version, answer: null }
    if (before !== null && before.version === known) {
      return { version, answer: null, patch: { since: known, signals: patchOf(before.tree.signals, tree.signals), files: patchOf(before.tree.files, tree.files) } }
    }
    return { version, answer: tree }
  }
```

- Что делает: дерево, все сигналы и файлы которого — те же объекты, что раньше, сохраняет версию: запись transcript-а
  Session без нового сигнала не даёт нового ответа. Иначе — новая версия, и прошлое дерево остаётся рядом. Вопрос с
  прошлой версией получает patch: изменившиеся элементы целиком, остальные — номером в копии спрашивающего
  (`patchOf`, теперь в `src/shared/push.ts`: тот же patch идёт и окну, шаг 7).
- Почему здесь: Ticket называет индекс Subagent-ов (`src/main/claude-home/`); после worfy-perf 04 он живёт в
  `src/main/usage/transcript-index/agents.ts`, в worker-е. Второй пункт «Что строить» требует не пересылать
  неизменившееся.
- Без него: worker на каждую запись шлёт в main всё дерево — на fixture 30–47 ms приёма в главном потоке.
- Требование: [Что строить](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-строить)
- Риски и пробелы test-ов: patch строится только против одной прошлой версии; спрашивающий, отставший на две, получает
  всё дерево. Worker держит два дерева на Session вместо одного.

## 3. Файл Subagent-а делается заново, только когда изменились его записи

Code: `src/main/usage/transcript-index/agents.ts:363-373` · key lines: 363, 365

```ts
    // Made again only when its meta or its transcript changed: the gens of both records are the key.
    return read.map(({ agentId, meta, transcript }) => () =>
      this.once(`${folder}\0${agentId}`, `${meta?.gen ?? '-'}:${transcript?.gen ?? '-'}`, () => {
        const hasMeta = meta !== null && isFile(meta)
        if (transcript === null || !isFile(transcript)) return hasMeta ? [emptySubagentFile(agentId, meta.meta)] : []
        const file: SubagentFile = { ...transcript.file, meta: emptySubagentFile(agentId, hasMeta ? meta.meta : null).meta }
        // When it last changed — the later of its mtime and its last record's time — tells a quiet Subagent (worfy-stuck-agents ticket 04).
        const changedAt = Math.max(Math.floor(transcript.stamp!.mtimeMs), file.lastAt ?? Number.NEGATIVE_INFINITY)
        return [Number.isFinite(changedAt) ? { ...file, changedAt } : file]
      }),
    )
```

- Что делает: файл Subagent-а кэшируется по gen-ам его двух записей (meta и transcript); gen меняется при любом
  изменении записи. Тот же приём для agent-ов workflow run-а — по gen-у journal-а (`inRuns`).
- Почему здесь: patch шага 2 узнаёт неизменившееся по ссылке на объект; раньше каждый ответ делал все 2400 файлов
  новыми объектами.
- Без него: в patch-е все файлы — новые объекты, и он не меньше всего дерева.
- Требование: [Что строить](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-строить)
- Риски и пробелы test-ов: значение, которое не зависит от этих gen-ов, в файл попасть не должно; сейчас всё берётся из
  записей. Mutant без gen-а transcript-а в ключе ловит `test/contract/subagents-tree-patch.test.ts`.

## 4. Main собирает дерево из своей копии и patch-а

Code: `src/main/usage/transcript-index/agents.ts:599-607` · key lines: 603, 604, 605, 606

```ts
function treeOf(reply: VersionedTree, known: { version: string; tree: SubagentTree } | undefined): SubagentTree | null {
  if (reply.answer !== null) return reply.answer
  if (known === undefined) return null
  if (reply.patch === undefined) return reply.version === known.version ? known.tree : null
  if (reply.patch.since !== known.version) return null
  const signals = patched(known.tree.signals, reply.patch.signals)
  const files = patched(known.tree.files, reply.patch.files)
  return signals === null || files === null ? null : { signals, files }
}
```

- Что делает: `KnownTrees` в `SubagentReader` берёт неизменившиеся элементы из своей копии по номеру, так что
  неизменившийся Subagent — тот же объект. Patch против другой версии или с номером вне копии не принимается: тогда
  спрашивается всё дерево.
- Почему здесь: `SubagentReader` (`src/main/claude-home/subagents.ts`) — тот, кто спрашивает индекс; Ticket называет
  этот файл.
- Без него: patch нечем применить, и после перезапуска worker-а с новой нумерацией версий номера указали бы не туда.
- Требование: [Что строить](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-строить)
- Риски и пробелы test-ов: не записано.

## 5. Обрезка для окна — один раз на объект

Code: `src/main/ipc/claude-home.ts:438-447` · key lines: 443, 444

```ts
function cutEach<T extends object>(items: readonly T[], shape: HistoryShape): T[] {
  let ofShape = cuts.get(shape)
  if (ofShape === undefined) cuts.set(shape, (ofShape = new WeakMap()))
  const kept = ofShape
  return items.map((item) => {
    let cut = kept.get(item) as T | undefined
    if (cut === undefined) kept.set(item, (cut = cutToLimits(item, shape)))
    return cut
  })
}
```

- Что делает: `maskedSubagents` для окна режет каждый сигнал и файл один раз, по объекту и форме. Ответ держит прошлые
  объекты везде, кроме изменившегося, и `isDeepStrictEqual` scheduler-а проходит их сравнением ссылок.
- Почему здесь: Ticket называет `subagentsPush` и `subagentsOf` этого файла; обрезка для окна делается здесь.
- Без него: 13–18 ms обрезки и 6–9 ms сравнения всего ответа на каждое чтение; и patch окну (шаг 7) не узнал бы
  неизменившиеся элементы.
- Требование: [Что строить](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-строить)
- Риски и пробелы test-ов: ответ Linked machine по-прежнему маскируется целиком на каждое чтение: маскирование зависит от
  таблицы Session, и кэш для него не делали.

## 6. Scheduler говорит каждой отправке, что у клиента уже есть

Code: `src/main/push/scheduler.ts:371-379` · key lines: 371, 373, 374, 379

```ts
      const given = subscriber.given
      // Until it is sent, what the client has is not known: a send that throws leaves it so.
      subscriber.given = null
      const fits = subscriber.send(update, out, given) !== false
      if (!fits) {
        // Said once, not at every change.
        if (!subscriber.tooLarge) console.error(`[push] ${entry.source.channel} for ${String(client.id)} failed: ${TOO_LARGE}`)
        if (subscriber.tooLarge || subscriber.send({ version: update.version, result: { ok: false, error: TOO_LARGE } }, out, null) === false) out()
      } else subscriber.given = update
```

- Что делает: у подписчика есть `given` — последнее update, которое он получил: ответом на свой вызов `watch…`
  (`open`) или отправкой. Отправка получает его третьим аргументом. Отправка, которая бросила исключение или не
  поместилась в соединение, оставляет `given` пустым: что есть у клиента, неизвестно.
- Почему здесь: только scheduler знает жизнь подписки: повторный `watch…` того же окна оставляет старую функцию
  отправки, а закрытие и перезагрузка окна убирают подписчика вместе с его `given`.
- Без него: канал не знает, против какого ответа строить patch.
- Требование: [Что строить](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-строить)
- Риски и пробелы test-ов: `given` держит ссылку на прошлый ответ, пока подписка открыта; тот же объект держит и сам
  ключ scheduler-а до следующего изменения.

## 7. Окну этой машины уходит patch, Linked machine — весь ответ

Code: `src/main/push/handlers.ts:51-56` · key lines: 54, 55

```ts
      const to: PushSend<T> = (update, out, given) => {
        if (client.deliver === undefined) {
          // A window of this Machine has the answer of `given`, and a newer one is ok too: what changed is enough.
          if (remote || patches === undefined || given?.result.ok !== true || !update.result.ok || given.version >= update.version) return send(client, input, update)
          return patches.send(client, input, { version: update.version, since: given.version, patch: patches.of(given.result.value, update.result.value) })
        }
```

- Что делает: канал с `patches` (сейчас только `claudeHome.watchSubagents`) шлёт окну `{version, since, patch}`
  вместо `{version, result}`, когда окно получило прошлый ответ и оба ответа — не ошибки. Patch Subagent-ов
  (`subagentsPatchOf`, `src/shared/ipc/claude-home.ts`): сигналы и файлы — patch-и массивов, остальные поля — целиком.
  Схема события `claudeHome.subagentsPushed` принимает обе формы. Linked machine получает весь ответ, как раньше: его
  режет и проверяет соединение (LINK_MAX_PAYLOAD).
- Почему здесь: `pushHandlers` строит функцию отправки каждого клиента и знает, окно это или Linked machine.
- Без него: каждое изменение одного Subagent-а — 40,9 MB сериализации и разбора в renderer-е.
- Требование: [Что строить](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-строить)
- Риски и пробелы test-ов: patch считается по ссылкам на объекты; если ответ окажется собран из новых объектов,
  patch будет размером со весь ответ, но останется верным.

## 8. Renderer применяет patch к своему ответу или подписывается заново

Code: `src/renderer/push.ts:226-231` · key lines: 228, 229, 230

```ts
        else if (patch !== null && patch.version > key.version) {
          // What changed since an answer this key may not have: the one it has, or else the answer whole.
          const value = key.version === patch.since && key.value !== undefined ? patched?.(key.value, patch.patch as never) : null
          if (value === null || value === undefined) void read(key)
          else takeUpdate(key, { version: patch.version, result: { ok: true, value } })
        }
```

- Что делает: ключ, у которого ответ той версии, против которой patch, собирает из него новый ответ
  (`patchedSubagents` в `src/renderer/claude-home/subagents.ts`). Ключ с другой версией или patch с номером вне ответа —
  повторный `watch…`, который отвечает целиком.
- Почему здесь: `pushedChannel` держит версию и ответ каждого ключа; Ticket называет `src/renderer/claude-home/subagents.ts`
  для смены формы push-а.
- Без него: окно не может разобрать patch.
- Требование: [Что строить](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-строить)
- Риски и пробелы test-ов: событие, обогнавшее ответ на `watch…`, даёт лишний повторный `watch…`, не неверное дерево.

## 9. Budget test: одно чтение push-а — не дольше 50 ms, и окну уходит меньше 1 %

Code: `test/contract/main-thread-budget.test.ts:830-848` · key lines: 837, 838, 841, 846, 848

```ts
    it('holds the main thread at most 50 ms in one read after a write of the Session or of one of its Subagents', async () => {
      const speeds = [speedMs]
      const runs: number[] = []
      let limit: number
      for (let n = 1; ; n++) {
        speeds.push(machineSpeedMs())
        // A write of the Session's own transcript changes no Subagent; one of a running Subagent changes that one.
        const ofSession = await onePush(() => appendToSession(session, n), false)
        const ofSubagent = await onePush(() => appendToSubagent(session, session.running[0]!, n), true)
        speeds.push(machineSpeedMs())
        runs.push(Math.max(ofSession.maxMs, ofSubagent.maxMs))
        limit = BUDGET.p99Ms * budgetScale(medianOf(speeds))
        console.info(`[perf] subagents push of a long Session${n === 1 ? '' : ` (run ${n})`}: one read after a write of the Session ${ofSession.maxMs} ms, of a Subagent ${ofSubagent.maxMs} ms (limit ${limit.toFixed(1)} ms, machine speed ${medianOf(speeds)} ms); sent ${counts.bytes} bytes of the whole ${counts.whole}`)
        // Another run only after a red one (ADR-0116, point 6).
        if (Math.min(...runs) <= limit || n >= SCENARIO_RUNS) break
      }
      expect(Math.min(...runs)).toBeLessThanOrEqual(limit)
      // The window is sent what changed: the one Subagent, the others by their index (src/main/push/handlers.ts).
      expect(counts.bytes).toBeLessThan(counts.whole / 100)
```

- Что делает: на fixture `test/contract/perf/long-session.ts` (2400 Subagent-ов) мерит самый длинный блок главного
  потока за одно чтение push-а — через настоящий handler, scheduler и окно, которое сериализует посланное, — после
  записи transcript-а Session и после записи одного Subagent-а. Предел — 50 ms ADR-0116 с множителем скорости машины;
  повтор только после красного, лучший из трёх. Посланное окну после записи Subagent-а — меньше 1 % всего ответа.
- Почему здесь: ADR-0116 — сценарии budget-а идут в этом файле, на Linux в CI и под `pnpm test:perf`.
- Без него: регрессию, вернувшую приём, обрезку или отправку всего дерева, ничто не видит.
- Требование: [Готово, когда](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#готово-когда)
- Риски и пробелы test-ов: отправку окну в test-е заменяет `v8.serialize`, не IPC Electron. Отчёты в fixture длиннее
  настоящих: с настоящими до правки test не был бы красным на быстром Mac. На обычном `pnpm test` test пропускается.

## 10. Test: окно собирает из patch-ей то же дерево, что при чтении с нуля

Code: `test/contract/subagents-tree-patch.test.ts:239-261` · key lines: 240, 249, 251, 253, 259, 260

```ts
    // The Session writes a record that is no signal of a Subagent: nothing is sent.
    expect(await onePush(() => appendToSession(session, 1))).toEqual([])

    for (const [what, write] of [
      ['a running Subagent writes', () => appendToSubagent(session, session.running[0]!, 2)],
      ['it writes again', () => appendToSubagent(session, session.running[0]!, 3)],
      ['the Session starts a Subagent', () => startSubagent(session, 'a216000000000100')],
      ['a task-notification ends a running Subagent', () => endSubagent(session, session.running[1]!)],
    ] as const) {
      const updates = await onePush(write)
      expect(updates, what).toHaveLength(1)
      const { payload, bytes } = updates[0]!
      expect(payload, what).toMatchObject({ ...input, since: shown.version })
      expect(payload.result, what).toBeUndefined()
      expect(bytes, what).toBeLessThan(whole / 100)
      const value = patchedSubagents(shown.value, payload.patch as SubagentsPatch)
      expect(value, what).not.toBeNull()
      shown = { version: payload.version as number, value: value! }
      // The answer the window has is the one a window that never asked before gets, and so is its tree.
      const scratch = await windowCall(session, readerOf(session.claudeHome).reader)()
      expect(shown.value, what).toEqual(scratch)
      expect(buildSubagentTree(shown.value), what).toEqual(buildSubagentTree(scratch))
    }
```

- Что делает: на Session из 200 Subagent-ов через настоящий worker индекса, handler и scheduler: запись transcript-а
  Session без нового сигнала не шлёт окну ничего; после записи Subagent-а, его повторной записи, нового Subagent-а и
  task-notification окну уходит один patch против версии, которая у него есть, меньше 1 % всего ответа, и ответ,
  собранный из patch-ей, равен ответу окну, которое спросило впервые, вместе с деревом.
- Почему здесь: рядом test-ы patch-а индекса и обрезки для окна этого же Ticket-а.
- Без него: верность patch-ей окну проверял бы только budget test, который на обычном `pnpm test` пропускается.
- Требование: [Готово, когда](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#готово-когда)
- Риски и пробелы test-ов: renderer здесь заменён прямым вызовом `patchedSubagents`; `pushedChannel` проверен отдельно
  в `test/unit/pushed-channel.test.tsx`.

## 11. Что сознательно не меняли

Маскирование и форму ответа для Linked machine: он по-прежнему получает весь ответ на каждое изменение, обрезанный под
LINK_MAX_PAYLOAD. Ответ на вызов `watch…` и на простой `claudeHome.subagents` — всегда целиком.

## 12. Как проверено

- `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t "Subagents push of a long Session"` —
  exit 1 до правки (лучший из трёх 64,3 ms), exit 0 после: 1,3 ms после записи Session, 6 ms после записи Subagent-а;
  окну ушло 75 144 байт вместо 40 851 919.
- `node scripts/vitest-electron.mjs test/contract/subagents-tree-patch.test.ts` — exit 0; push-channels, push-scheduler,
  pushed-channel — exit 0; пятнадцать mutant-ов кода правки красные.

## Проверить себя

1. Почему запись transcript-а Session без нового сигнала после правки не приходит в main вовсе?
   Ответ: файлы Subagent-ов остаются теми же объектами, сигналы тоже, и дерево сохраняет версию; вопрос с ней получает
   пустой ответ.
   Строки: `src/main/usage/transcript-index/agents.ts:300`
2. Что получит окно, если patch пришёл против версии, которой у него нет?
   Ответ: оно не применяет patch, а подписывается заново и получает весь ответ.
   Строки: `src/renderer/push.ts:228-229`
3. Почему Linked machine не получает patch-ей?
   Ответ: handler шлёт patch только окну этой машины; ответ Linked machine режет и проверяет соединение, и он идёт
   целиком.
   Строки: `src/main/push/handlers.ts:54`

## 13. Что нашёл review и что осталось

> VERIFIED
>
> Medium review, two lenses (correctness, perf), on 5875bb5bd.
>
> Correctness: the window never stays apart from main. A patch `{version, since, patch}` applies only on the exact `since` version, otherwise the window subscribes again and gets the whole answer (`src/renderer/push.ts:226-229`); `given` is cleared before a send, so a throwing send leads to a whole answer next time (`src/main/push/scheduler.ts:371-379`, `src/main/push/handlers.ts:156`); a rebuilt index gives a new version and a full tree (`src/main/usage/transcript-index/agents.ts:464-472`); `given` is freed with its subscriber (`scheduler.ts:221`); a Linked machine call always gets the whole answer through `masker.masked`; the union schema is checked by zod in `emit` (`src/main/ipc/index.ts:217`). 5 own mutants red (remote check, silent drop of a stale patch, `since` check, meta gen in the `once` key, `journal.gen` in `inRuns`).
>
> Perf: the budget test goes the real path (index worker, `claudeHomeHandlers`, `PushScheduler`, zod `emit`, `v8.serialize` for IPC) on 2400 Subagents: after a Session write 1.8 ms, after a Subagent write 11.1 ms (limit 80.7 ms); 75 144 bytes sent of 40 851 919. Mutants red: whole answer always sent (caught by the bytes check), no `once` cache, no `cutEach` cache.
>
> Noted (low):
> - `src/main/usage/transcript-index/agents.ts:385,390` the workflow-run agent cache is keyed by the journal's `gen`, so a write to one run's `journal.jsonl` rebuilds and re-sends all agents of that run; the fixture has no workflow run, so the budget test does not measure it.
> - Outside the diff: `src/renderer/claude-home/subagents.ts:208,227` the renderer still rebuilds the whole Subagent tree on every change; its cost on 2400 Subagents is not measured. The fix removes the 40 MB deserialisation per push and every push after a Session write with no new signal; whether tree rebuilds still cost frames is for the owner's check after the update.
>
> Checked: the 6 changed test files 127 passed exit 0, 21 neighbouring unit/contract tests 492 passed exit 0, `main-thread-budget` "Subagents push of a long Session" with `WORFY_PERF_BUDGET=full` exit 0, `subagents-tree-patch`, `push-channels`, `transcript-index-failed-reads`, `push-scheduler`, `pushed-channel` 108/108 exit 0.
>
> Review depth: medium — ticket header
> Review tokens: 252858

Code: `src/renderer/push.ts:226-229` · key lines: 226

```ts
        else if (patch !== null && patch.version > key.version) {
          // What changed since an answer this key may not have: the one it has, or else the answer whole.
          const value = key.version === patch.since && key.value !== undefined ? patched?.(key.value, patch.patch as never) : null
          if (value === null || value === undefined) void read(key)
```

Code: `src/main/push/scheduler.ts:371-379` · key lines: 371

```ts
      const given = subscriber.given
      // Until it is sent, what the client has is not known: a send that throws leaves it so.
      subscriber.given = null
      const fits = subscriber.send(update, out, given) !== false
      if (!fits) {
        // Said once, not at every change.
        if (!subscriber.tooLarge) console.error(`[push] ${entry.source.channel} for ${String(client.id)} failed: ${TOO_LARGE}`)
        if (subscriber.tooLarge || subscriber.send({ version: update.version, result: { ok: false, error: TOO_LARGE } }, out, null) === false) out()
      } else subscriber.given = update
```

Code: `src/main/usage/transcript-index/agents.ts:464-472` · key lines: 464

```ts
    return this.locked(meta, async () => {
      const stamp = await this.fs.stat(path)
      const same = sameStamp(meta.stamp, stamp)
      if (same && !meta.unread) return meta
      let value: unknown = null
      let unread = false
      if (stamp !== null && stamp.isFile && stamp.size <= META_MAX_BYTES) {
        try {
          value = JSON.parse(await this.readMeta(path)) as unknown
```

Code: `src/main/ipc/index.ts:217-217` · key lines: 217

```ts
  const parsed = definition.payload.safeParse(payload)
```

Code: `src/main/usage/transcript-index/agents.ts:385-385` · key lines: 385

```ts
        if (!seen.has(agentId) && AGENT_ID.test(agentId)) made.push(this.once(`${dir}\0${agentId}\0journal`, String(journal.gen), () => emptySubagentFile(agentId, null)))
```
