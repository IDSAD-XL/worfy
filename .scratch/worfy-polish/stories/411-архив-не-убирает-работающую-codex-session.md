# Code story — worfy-polish 411: Автоархив не убирает Codex Session, которая работала недавно

Kind: pr · Epic: worfy-polish · Ticket: 411 · PR: - · Language: ru

## 1. Что было не так

Архив знал время последней записи только у Claude Code. Session на Codex считалась законченной от последнего касания её Node-а, поэтому Node работающей Session уходил с Canvas и сам не возвращался.

- Требование: [Что происходит](../issues/411-архив-не-убирает-работающую-codex-session.md#что-происходит)

## 2. Когда каждый thread Codex менялся

Code: `src/main/vendors/codex/thread-times.ts:50-85` · key lines: 52, 56, 58, 80, 83

```ts
  const ask = async (closing: Promise<void>[]): Promise<CodexThreadTime[] | null> => {
    try {
      if (!(await known())) return null
      const folders = (await homes()).filter((folder) => existsSync(folder))
      const listOf = (folder: string): Promise<Thread[]> =>
        new Promise((resolve, reject) => {
          closing.push(withCodex(startIn(folder), undefined, async (codex) => resolve(await listCodexThreads(codex))).catch(reject))
        })
      const lists = await Promise.all(folders.map(listOf))
      failure = undefined
      // A thread two folders have counts from its later change.
      const latest = new Map<string, number | null>()
      for (const { id, updatedAt } of lists.flat()) {
        const at = typeof updatedAt === 'number' ? updatedAt * 1000 : null
        const before = latest.get(id) ?? null
        latest.set(id, at === null || (before !== null && before > at) ? before : at)
      }
      return [...latest].map(([sessionId, at]) => ({ sessionId, ...(at === null ? {} : { lastAt: new Date(at).toISOString() }) }))
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (failure !== reason) log('[codex] could not tell the archive when the Codex threads changed', error)
      failure = reason
      return null
    }
  }
  let asking: Promise<CodexThreadTime[] | null> | undefined
  return async () => {
    if (asking === undefined) {
      const closing: Promise<void>[] = []
      asking = ask(closing)
      void asking.then(() => Promise.allSettled(closing)).then(() => (asking = undefined))
    }
    const mine = asking
    return (await within(mine, waitMs)) ? mine : null
  }
}
```

- Что делает: спрашивает `thread/list` у Codex в каждой его папке на Machine и отдаёт время последнего изменения каждого thread-а. Одна папка не ответила, список папок неполный или прошло 10 секунд — ответ `null`. Ответ не ждёт закрытия процессов, а новый вопрос не начинается, пока не закрылся последний из них.
- Почему здесь: Vendor account хранит thread-ы в своей папке, а список Canvas читает только первую; этот файл назван в «Итог» ticket-а.
- Без него: Session другого account-а считалась бы от касания Node-а, а частичный ответ выдавал бы её за Session без thread-а.
- Требование: [Что делаем](../issues/411-архив-не-убирает-работающую-codex-session.md#что-делаем)
- Риски и пробелы test-ов: настоящий Codex не запускался, только fake app-server. Codex, который всегда отвечает дольше 10 секунд, для архива молчит всегда.

## 3. Одно чтение для всех трёх путей

Code: `src/main/layout/archive.ts:631-636` · key lines: 633, 634, 636

```ts
  private async read(project: ArchiveProject, settings: ArchiveSettings): Promise<RuleReads> {
    const failures = this.deps.worktreeFailures()
    const [claude, threads] = await Promise.all([this.deps.history(project), this.codexThreads(project.id, settings)])
    const codexTold = threads !== null
    if (codexTold) this.seeCodex(project, threads)
    const history = [...claude, ...(threads ?? [])]
```

- Что делает: читает транскрипты Claude Code и thread-ы Codex одновременно и складывает их в одну историю, по которой идёт правило. `codexTold` помнит, ответил ли Codex.
- Почему здесь: файл назван в ticket-е; через `read` идут и расписание, и первое чтение Layout, и «Archive finished sessions now».
- Без него: правило по-прежнему видит у Codex только `touchedAt`.
- Требование: [Что делаем](../issues/411-архив-не-убирает-работающую-codex-session.md#что-делаем)
- Риски и пробелы test-ов: пока Codex висит, Node-ы Claude Code ждут вместе с прогоном, но не дольше 10 секунд.

## 4. Когда Codex спрашивают

Code: `src/main/layout/archive.ts:653-663` · key lines: 655, 656, 658

```ts
  private async codexThreads(projectId: string, { idleMs }: ArchiveSettings): Promise<readonly HistoryLike[] | null> {
    const now = this.now()
    const due = finishedSessions(this.ruleNodes(projectId), this.liveOf(projectId), []).some(({ node }) => isCodexNode(node) && (node.touchedAt == null || (idleMs !== null && now - node.touchedAt >= idleMs)))
    if (!due) return null
    try {
      return (await this.deps.codexHistory?.()) ?? null
    } catch (error) {
      console.error('[archive] the Codex history could not be read', error)
      return null
    }
  }
```

- Что делает: спрашивает Codex, только если есть его Node, который правило могло бы взять сейчас. Отказ превращает в `null`.
- Почему здесь: каждый вопрос запускает процесс Codex; файл назван в ticket-е.
- Без него: Codex запускался бы на каждом прогоне любого Project-а.
- Требование: [Что делаем](../issues/411-архив-не-убирает-работающую-codex-session.md#что-делаем)
- Риски и пробелы test-ов: правило «Ticket done» и раньше заставляло читать Project с Codex каждые 10 минут; теперь к такому чтению добавляется короткий процесс Codex.

## 5. Без ответа Codex его Node-ы не видны правилу

Code: `src/main/layout/archive.ts:678-682` · key lines: 681

```ts
  private ruleNodes(projectId: string, codexTold = true): LayoutNode[] {
    const { nodes } = this.deps.store.get(projectId).layout
    const waiting = this.deps.waiting?.(projectId)
    return nodes.filter((node) => waiting?.has(node.id) !== true && (codexTold || !isCodexNode(node)))
  }
```

- Что делает: убирает из правила Node-ы Codex, когда Codex ничего не сказал: их нельзя ни архивировать, ни завести им часы.
- Почему здесь: через `ruleNodes` проходят и кандидаты, и часы, и выбор Binding-ов.
- Без него: молчащий Codex снова давал бы архиву повод считать Session от касания Node-а.
- Требование: [Что делаем](../issues/411-архив-не-убирает-работающую-codex-session.md#что-делаем)
- Риски и пробелы test-ов: Codex, который не отвечает никогда, оставляет свои Node-ы на Canvas, пока человек не нажмёт Archive.

## 6. Возврат работающей Session

Code: `src/main/layout/archive.ts:729-735` · key lines: 731, 732

```ts
  private seeCodex(project: ArchiveProject, threads: readonly HistoryLike[]): void {
    const lastAt = new Map(threads.map((thread) => [thread.sessionId, Date.parse(thread.lastAt ?? '')]))
    const back = archivedSessionNodes(this.deps.store.peek(project.id)?.layout.nodes ?? [])
      .filter((node) => isCodexNode(node) && (lastAt.get(sessionOf(node) ?? '') ?? Number.NaN) > (node.archived?.at ?? Number.POSITIVE_INFINITY))
      .map((node) => node.id)
    if (back.length > 0) this.deps.store.apply(project.id, { op: 'restore', ids: back }, null)
  }
```

- Что делает: возвращает убранный Node Codex, если его thread изменился позже момента архива. Layout, который никто не открывал, не читает.
- Почему здесь: Codex не называет живых Session, поэтому признак — время изменения; его приносят списки, которые окно и так читает, и прогоны самого архива.
- Без него: Session, продолженная в терминале, оставалась бы в архиве, пока человек не нажмёт Restore.
- Требование: [Что делаем](../issues/411-архив-не-убирает-работающую-codex-session.md#что-делаем)
- Риски и пробелы test-ов: thread в папке другого Vendor account-а в список окна не попадает. Node, убранный человеком, тоже вернётся, если Session работает дальше.

## 7. Что сознательно не меняли

- Список Codex Session на Canvas по-прежнему читает только папку первого account-а.
- Решение ADR-0076 прежнее: простой от последней записи; Amendment записывает, как это работает для Codex. Исключения архива (Keep, закреплённый Node, Product Session) те же.

## 8. Как проверено

- Изменённые test-ы с `--repeats 9` — exit 0; `main-archive-wiring.test.ts` с повторами не работает и на `main`, он запущен трижды целиком, его новый test — с повторами, exit 0.
- На коде `main` 9 новых test-ов архива красные. 17 mutant-ов красные, после review ещё 8. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Codex ответил в одной папке и отказал в другой. Почему архив не использует то, что узнал?
Ответ: thread, которого нет в полученной части, может лежать в другой папке. Частичный ответ выдал бы его за удалённый, и Node ушёл бы от времени касания.
Строки: `src/main/vendors/codex/thread-times.ts:54-72`

### 2. Что происходит с Node-ами Claude Code, пока Codex висит?
Ответ: прогон ждёт Codex не дольше 10 секунд, затем архивирует их как обычно; без ответа остаются только Node-ы Codex.
Строки: `src/main/vendors/codex/thread-times.ts:76-84`, `src/main/layout/archive.ts:631-636`

### 3. Почему возврат сравнивает время thread-а с временем архива, а не с порогом простоя?
Ответ: Codex не говорит, живая ли Session. Изменение после архива значит, что в ней работали уже после того, как Node убрали.
Строки: `src/main/layout/archive.ts:729-735`
