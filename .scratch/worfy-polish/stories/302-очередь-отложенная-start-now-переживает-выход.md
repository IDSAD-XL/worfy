# Code story — worfy-polish 302: Очередь человека, отложенная Start now, переживает выход из приложения

Kind: pr · Epic: worfy-polish · Ticket: 302 · PR: - · Language: ru

## 1. Что было не так

Start now забирает очередь у остановленной Session человека и хранит её до конца Run-а только в памяти main. Выход из приложения
или Update посреди Run-а терял эти сообщения. Contract test это воспроизвёл: после перезапуска очередь пуста.

- Требование: [Что происходит](../issues/302-очередь-отложенная-start-now-переживает-выход.md#что-происходит)

## 2. Каждое изменение отложенной очереди сразу известно записи

Code: `src/main/agent/orchestrator.ts:645-651` · key lines: 648, 649, 650

```ts
  private keep(entry: Entry, queue: readonly QueueEntry[]): void {
    if (queue.length === 0) return
    const { projectId, nodeId, vendor, account, savedSessionId } = entry
    const aside: SetAside = { projectId, nodeId, vendor, account, sessionId: savedSessionId, items: [...(this.kept.get(projectId)?.items ?? []), ...queue] }
    this.kept.set(projectId, aside)
    this.deps.setAside?.(aside)
  }
```

- Что делает: добавляет очередь остановленной Session к отложенной и в том же синхронном шаге сообщает о ней; `forgetKept` ниже так же сообщает, что её больше нет.
- Почему здесь: Ticket называет в этом файле `entry.kept`; поле стало Map-ом по Project-у, потому что запись об открытом Orchestrator-е исчезает вместе с закрытой Session.
- Без него: очереди нет ни в одной Session, и записывать её некому.
- Требование: [Что делаем](../issues/302-очередь-отложенная-start-now-переживает-выход.md#что-делаем)
- Риски и пробелы test-ов: событие `queue` опустевшей Session приходит раньше, но файл пишется только после этого шага; test смотрит каждую записанную версию.

## 3. Единственная связь двух модулей в приложении

Code: `src/main/agent/app-orchestrators.ts:333-333` · key lines: 333

```ts
      setAside: (aside) => tellLiveSessions((live) => live.setAside(aside)),
```

- Что делает: передаёт отложенную очередь записи живых Session-ов.
- Почему здесь: файла нет в «Где в коде»; его разрешил Orchestrator. `orchestrator.ts` получает части приложения через `deps`, как и `publish` рядом.
- Без него: всё остальное работает только в unit test-ах, а в приложении очередь теряется.
- Требование: [Что делаем](../issues/302-очередь-отложенная-start-now-переживает-выход.md#что-делаем)
- Риски и пробелы test-ов: contract test идёт через сборку частей приложения, без этой строки он красный.

## 4. Запись — ждущая очередь, а не новый вид записи

Code: `src/main/agent/live-sessions.ts:223-240` · key lines: 224, 233, 234, 235, 238

```ts
  setAside({ projectId, nodeId, vendor, account, sessionId, items }: SetAside): void {
    const persons = items.filter((item) => item.own !== true)
    if (persons.length === 0) this.aside.delete(projectId)
    else {
      this.aside.set(projectId, {
        nodeId,
        kind: 'orchestrator',
        vendor,
        ...sessionAccountFields(account),
        vendorSessionId: sessionId,
        state: 'idle',
        queue: { items: persons.map((item) => recorded(messageText(item.text, item.attachments))), held: true },
        runId: null,
        lastEventAt: this.now(),
        continuedAt: [],
        paused: true,
      })
    }
```

- Что делает: строит запись Orchestrator-а, в которой ждёт одна очередь, на hold; собственные сообщения worfy не берёт.
- Почему здесь: Ticket называет этот файл и просит «ту же дорогу», что у очереди под Run-ом: такую запись `continuity.ts` возвращает сам.
- Без него: понадобился бы новый формат файла, и прежняя версия очередь потеряла бы.
- Требование: [Что делаем](../issues/302-очередь-отложенная-start-now-переживает-выход.md#что-делаем)
- Риски и пробелы test-ов: байты картинок и значение «Send as is» в файл не идут, как и у любой очереди.

## 5. На Node — одна ждущая запись

Code: `src/main/agent/live-sessions.ts:372-384` · key lines: 376, 383

```ts
  private waiting(projectId: string): LiveSession[] {
    const held = [...(this.held.get(projectId)?.values() ?? [])]
    const aside = this.aside.get(projectId)
    if (aside === undefined) return held
    const before = held.find((record) => record.nodeId === aside.nodeId)
    if (before === undefined) {
      // A run starts a new session with each Wave: the one its process runs now is the one to be gone at the next start.
      const now = this.nodeSessions.get(aside.nodeId)
      const running = now === undefined ? null : (this.deps.session(now)?.sdkId ?? null)
      return [...held, { ...aside, vendorSessionId: running ?? aside.vendorSessionId }]
    }
    return held.map((record) => (record === before ? { ...record, queue: { items: [...record.queue.items, ...aside.queue.items], held: true } } : record))
  }
```

- Что делает: ставит отложенную очередь в запись, которая ждёт с прежнего перезапуска, за её сообщениями; иначе добавляет отдельную.
- Почему здесь: Ticket требует порядка, в котором человек писал; чтение берёт первую ждущую запись Node, вторая пропала бы.
- Без него: одна из двух очередей теряется при следующем старте.
- Требование: [Что делаем](../issues/302-очередь-отложенная-start-now-переживает-выход.md#что-делаем)
- Риски и пробелы test-ов: слияние проверено на самом watcher-е, не на всём пути приложения.

## 6. Возврат человеку снимает запись

Code: `src/main/agent/orchestrator.ts:1098-1099` · key lines: 1098, 1099

```ts
    const kept = launch.unattended ? undefined : this.kept.get(entry.projectId)?.items
    if (kept !== undefined) queue = { items: [...kept, ...queue.items], paused: true }
```

- Что делает: ставит отложенную очередь первой в очередь Session, которую получает человек; из памяти и записи она уходит только после того, как Session её приняла (`forgetKept` ниже).
- Почему здесь: здесь очередь возвращалась и раньше; раньше она забывалась до запуска Session.
- Без него: при неудачном запуске очередь пропала бы, а без снятия записи следующий старт вернул бы её второй раз.
- Требование: [Готово, когда](../issues/302-очередь-отложенная-start-now-переживает-выход.md#готово-когда)
- Риски и пробелы test-ов: возврат Session на ходу идёт через `giveKept`; отказ Session принять очередь проверен на обоих путях.

## 7. Чтение не менялось

Code: `src/main/agent/continuity.ts:424-428` · key lines: 424, 427

```ts
    const waited = records.find((each) => queueOnly(each) && each.nodeId === record.nodeId)?.queue.items ?? []
    return [
      { ...record, queue: { items: [], held: false } },
      { ...record, runId: null, state: 'idle', paused: true, queue: { items: [...waited, ...record.queue.items], held: true } },
    ]
```

- Что делает: после перезапуска ставит очередь, набранную во время Run-а, за ждавшей и держит обе до конца Run-а.
- Почему здесь: этот код из Ticket-а 298; здесь в файле изменён только комментарий.
- Без него: порядок двух очередей был бы обратным.
- Требование: [Что делаем](../issues/302-очередь-отложенная-start-now-переживает-выход.md#что-делаем)
- Риски и пробелы test-ов: обратный порядок здесь делает красным новый contract test с двумя очередями.

## 8. Как проверено «один раз»

Code: `test/contract/app-orchestrators-set-aside.test.ts:201-205` · key lines: 202, 204

```ts
function alwaysOnce(text: string): void {
  const counts = versions.map((texts) => texts.filter((each) => each === text).length)
  expect(counts).toContain(1)
  expect(counts.slice(counts.indexOf(1)).filter((count) => count !== 1)).toEqual([])
}
```

- Что делает: требует, чтобы с первой записи сообщения каждая версия файла содержала его ровно один раз.
- Почему здесь: место test-а не задано Ticket-ом; причина отдельного файла: not recorded.
- Без него: двойная запись или пропуск между двумя шагами остались бы незаметны, если итог верен.
- Требование: [Готово, когда](../issues/302-очередь-отложенная-start-now-переживает-выход.md#готово-когда)
- Риски и пробелы test-ов: Run здесь заменён его действиями над Orchestrator-ом; настоящий Claude Code не запускается.

## 9. Что сознательно не меняли

- Формат `live-sessions.json`: прежняя версия читает новый файл, новая — прежний.
- Собственные сообщения worfy в очереди самой Session: ограничение из Ticket-а `audit-2026-12-21` 14.
- Start now, пока Session прошлого Run-а ждёт возврата: очередь человека оказывается на hold в Session нового Run-а, как на main.
- Project убран из списка: очередь забывается, но его папка данных уже недоступна, и файл остаётся. Если worfy выйдет до того, как Project вернётся и откроется, следующий старт вернёт очередь на hold. Обычная очередь на main ведёт себя так же.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/app-orchestrators-set-aside.test.ts` — exit 1 до правки (7 из 8), exit 0 после.
- `node scripts/vitest-electron.mjs test/contract/app-orchestrators-set-aside.test.ts test/unit/live-sessions.test.ts test/contract/continuity.test.ts --repeats 9` — exit 0.
- Test-ы модулей и их прямых пользователей (61 файл) — exit 0; `pnpm lint`, `pnpm typecheck` — exit 0.
- 19 mutant-ов, среди них «не пишется», «возвращается дважды», «порядок обратный», — все красные.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему формат файла не понадобилось менять?
Ответ: запись, в которой ждёт одна очередь Orchestrator-а, уже была; отложенная очередь пишется такой же.
Строки: `src/main/agent/live-sessions.ts:223-240`

### 2. Почему отложенная очередь не пишется второй записью рядом со ждущей?
Ответ: чтение берёт первую ждущую запись Node, сообщения второй пропали бы.
Строки: `src/main/agent/live-sessions.ts:372-384`

### 3. Почему очередь снимается с учёта после передачи Session, а не до?
Ответ: Session может не запуститься или отказать; тогда очередь остаётся и в памяти, и в файле.
Строки: `src/main/agent/orchestrator.ts:1098-1099`
