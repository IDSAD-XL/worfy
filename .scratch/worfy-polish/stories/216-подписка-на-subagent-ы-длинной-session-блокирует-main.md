# Code story — worfy-polish 216: Подписка на Subagent-ы длинной Session блокирует главный поток на ~0,8 s каждые ~2 s: ввод и прокрутка статтерят

Kind: pr · Epic: worfy-polish · Ticket: 216 · PR: - · Language: ru

## 1. Что было не так

Открытый вид Session Orchestrator-а с тысячами Subagent-ов подписан на push `claudeHome.watchSubagents`. Session пишет
transcript каждые несколько секунд, и на каждую запись одно чтение push-а заново принимало из worker-а индекса всё дерево
(2400 файлов), заново обрезало каждый текст под лимиты окна, сравнивало весь ответ с прошлым и отсылало его. Всё это —
одна задача главного потока: на сгенерированной fixture (2400 Subagent-ов) — 60–91 ms на Mac, в приложении — 760–830 ms.

- Требование: [Что происходит](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-происходит)

## 2. Индекс отвечает на прошлую версию patch-ем

Code: `src/main/usage/transcript-index/agents.ts:297-312` · key lines: 302, 303, 307, 308, 309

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
  прошлой версией получает patch: изменившиеся элементы целиком, остальные — номером в копии спрашивающего.
- Почему здесь: Ticket называет индекс Subagent-ов (`src/main/claude-home/`); после worfy-perf 04 он живёт в
  `src/main/usage/transcript-index/agents.ts`, в worker-е. Второй пункт «Что строить» требует не пересылать
  неизменившееся.
- Без него: worker на каждую запись шлёт в main всё дерево — на fixture 30–47 ms приёма в главном потоке.
- Требование: [Что строить](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-строить)
- Риски и пробелы test-ов: patch строится только против одной прошлой версии; спрашивающий, отставший на две, получает
  всё дерево. Worker держит два дерева на Session вместо одного.

## 3. Файл Subagent-а делается заново, только когда изменились его записи

Code: `src/main/usage/transcript-index/agents.ts:365-375` · key lines: 365, 367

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

Code: `src/main/usage/transcript-index/agents.ts:619-627` · key lines: 623, 624, 625, 626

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

Code: `src/main/ipc/claude-home.ts:436-445` · key lines: 441, 442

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
- Без него: 13–18 ms обрезки и 6–9 ms сравнения всего ответа на каждое чтение.
- Требование: [Что строить](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#что-строить)
- Риски и пробелы test-ов: ответ Linked machine по-прежнему маскируется целиком на каждое чтение: маскирование зависит от
  таблицы Session, и кэш для него не делали.

## 6. Budget test: одно чтение push-а — не дольше 50 ms

Code: `test/contract/main-thread-budget.test.ts:830-846` · key lines: 837, 838, 841, 845, 846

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
        console.info(`[perf] subagents push of a long Session${n === 1 ? '' : ` (run ${n})`}: one read after a write of the Session ${ofSession.maxMs} ms, of a Subagent ${ofSubagent.maxMs} ms (limit ${limit.toFixed(1)} ms, machine speed ${medianOf(speeds)} ms)`)
        // Another run only after a red one (ADR-0116, point 6).
        if (Math.min(...runs) <= limit || n >= SCENARIO_RUNS) break
      }
      expect(Math.min(...runs)).toBeLessThanOrEqual(limit)
```

- Что делает: на fixture `test/contract/perf/long-session.ts` (2400 Subagent-ов) мерит самый длинный блок главного
  потока за одно чтение push-а — через настоящий handler, scheduler и окно, которое сериализует посланное, — после
  записи transcript-а Session и после записи одного Subagent-а. Предел — 50 ms ADR-0116 с множителем скорости машины;
  повтор только после красного, лучший из трёх.
- Почему здесь: ADR-0116 — сценарии budget-а идут в этом файле, на Linux в CI и под `pnpm test:perf`.
- Без него: регрессию, вернувшую приём или обрезку всего дерева, ничто не видит.
- Требование: [Готово, когда](../issues/216-подписка-на-subagent-ы-длинной-session-блокирует-main.md#готово-когда)
- Риски и пробелы test-ов: отправку окну в test-е заменяет `v8.serialize`, не IPC Electron. Отчёты в fixture длиннее
  настоящих: с настоящими до правки test не был бы красным на быстром Mac. На обычном `pnpm test` test пропускается.

## 7. Что сознательно не меняли

Форму push-а для renderer-а и Linked machine: изменившийся ответ уходит окну целиком (40,9 MB на fixture, около 14 ms
сериализации), и renderer разбирает его целиком. Маскирование для Linked machine.

## 8. Как проверено

- `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t "Subagents push of a long Session"` —
  exit 1 до правки (лучший из трёх 64,3 ms), exit 0 после (2,3 и 19,3 ms).
- `node scripts/vitest-electron.mjs test/contract/subagents-tree-patch.test.ts` — exit 0; шесть mutant-ов кода правки
  красные.

## Проверить себя

1. Почему запись transcript-а Session без нового сигнала после правки не приходит в main вовсе?
   Ответ: файлы Subagent-ов остаются теми же объектами, сигналы тоже, и дерево сохраняет версию; вопрос с ней получает
   пустой ответ.
   Строки: `src/main/usage/transcript-index/agents.ts:302`
2. Что получит main, если worker перезапустился и нумерует версии заново?
   Ответ: patch против версии, которой у main нет, не принимается, и main спрашивает всё дерево без версии.
   Строки: `src/main/usage/transcript-index/agents.ts:623`
3. Почему сравнение в scheduler-е стало дешёвым, хотя код scheduler-а не менялся?
   Ответ: обрезанные элементы ответа — те же объекты, что в прошлом ответе, и сравнение останавливается на равенстве
   ссылок.
   Строки: `src/main/ipc/claude-home.ts:441-442`
