# Code story — worfy-perf 11: registry.sessions без git и ps на каждую запись; auto-archive проходит только изменившееся

Kind: pr · Epic: worfy-perf · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Каждый `registry.sessions` запускал `git worktree list`, `ps` на каждую живую Session и делал stat каждого transcript-а.
Папка registry опрашивалась каждые 250 ms на каждую подписку. Auto-archive раз в 10 минут заново читал каждый Project,
Layout которого держит main, даже когда там ничего не изменилось.

- Требование: [Что происходит](../issues/11-registry-sessions-без-git-и-ps-auto-archive-по-изменившемуся.md#что-происходит)

## 2. Список worktree-ов держится, пока не изменились файлы, из которых он следует

Code: `src/main/claude-home/worktree-lists.ts:57-68` · key lines: 59, 61, 62, 63, 64

```ts
export async function worktreesStamp(root: string): Promise<string | null> {
  try {
    const common = await commonGitDir(resolve(root))
    if (common === null) return 'no repository'
    const linked = join(common, 'worktrees')
    const names = ((await there(readdir(linked))) ?? []).sort()
    const paths = await Promise.all(names.map((name) => there(readFile(join(linked, name, 'gitdir'), 'utf8'))))
    return (paths.some((path) => path !== null) ? LINKED : '') + JSON.stringify([common, names, paths])
  } catch {
    return null
  }
}
```

- Что делает: читает общую папку git, имена в `worktrees/` и содержимое `gitdir` каждого. Пока ответ тот же и списку
  меньше 30 s, `git worktree list` не запускается; null (не прочиталось) значит «спросить git». Начало `linked ` говорит, что
  связанные worktree-ы есть: пустой список git тогда не держится.
- Почему здесь: тикет требует один запуск на Project, пока не изменилась папка `.git/worktrees`. Содержимое `gitdir`
  добавлено к этому: по комментарию в коде, `git worktree move` меняет только этот файл, а не папку.
- Без него: git запускался бы на каждый вызов, а с одним временем папки перемещённый worktree был бы не виден до 30 s.
- Требование: [Что строить, пункт 1](../issues/11-registry-sessions-без-git-и-ps-auto-archive-по-изменившемуся.md#что-строить)
- Риски и пробелы test-ов: то, чего в этих файлах нет (config, подменённая ссылка в пути), видно не позже чем через
  30 s. На Windows и Linux test-ы запускает CI.

## 3. Ответ `ps` держится по pid и времени старта

Code: `src/main/claude-home/registry.ts:325-341` · key lines: 326, 328, 331, 333

```ts
    if (procStart === undefined) return read(pid, procStart) // a signal 0 alone
    if (gone(pid)) {
      known.delete(pid)
      return 'gone'
    }
    const kept = known.get(pid)
    if (kept !== undefined && kept.procStart === procStart && now() - kept.at < PROCESS_START_CACHE_MS) return kept.state
    for (const [each, { at }] of known) if (now() - at >= PROCESS_START_CACHE_MS) known.delete(each)
    const asked = { procStart, at: now(), state: read(pid, procStart) }
    known.set(pid, asked)
    const forget = (): void => {
      if (known.get(pid) === asked) known.delete(pid)
    }
    asked.state.then((state) => {
      if (state === 'unknown') forget()
    }, forget)
    return asked.state
```

- Что делает: signal 0 посылается на каждый вызов; умерший pid забывается и сразу `gone`. Ответ о времени старта
  берётся из кэша, только если запись называет то же время старта и ответу меньше 30 s.
- Почему здесь: тикет требует один `ps` на процесс с ключом «номер и время старта». Граница 30 s добавлена: процесс,
  упавший без удаления своего файла, не меняет папку, и событие папки о нём не придёт.
- Без него: Session, чей pid достался другому процессу, осталась бы в списке живой навсегда либо `ps` запускался бы на
  каждый вызов.
- Требование: [Что строить, пункт 2](../issues/11-registry-sessions-без-git-и-ps-auto-archive-по-изменившемуся.md#что-строить)
- Риски и пробелы test-ов: на macOS и Linux Session с переиспользованным pid, смерть которой никто не увидел, может
  показываться живой до 30 s. Registry auto-archive этот кэш не использует.

## 4. Stat пропускается только для тихого transcript-а под watch-ем

Code: `src/main/claude-home/registry.ts:656-669` · key lines: 660, 662, 665

```ts
  async entry(dir: string, name: string, sessionId: string, watchedSince: number | undefined): Promise<HistoryRecord | undefined> {
    const path = join(dir, name)
    const last = this.dirs.get(dir)?.get(name)
    const checkedAt = this.now()
    if (last !== undefined && watchedSince !== undefined && last.checkedAt >= watchedSince && last.quiet && checkedAt - last.checkedAt < STAT_KEEP_MS && !this.changed.has(path)) return last.entry
    // Before the `stat`: a change reported from here on is one the next list asks about.
    this.changed.delete(path)
    let now: { size: number; mtimeMs: number }
    try {
      now = await stat(path)
    } catch {
      this.drop(dir, name)
      return undefined // removed since the listing
    }
```

- Что делает: прежняя запись возвращается, если watch папки готов с момента прошлого stat, событий о файле не было,
  файл тогда был тихим (2 s без записи) и stat не старше 30 s. Отметка о событии снимается до stat.
- Почему здесь: тикет требует stat только изменившихся по событию файла, а brief — сохранить поведение при пропущенном
  событии; граница 30 s ограничивает именно его.
- Без него: либо stat всех transcript-ов на каждый вызов, либо устаревшая запись навсегда после потерянного события.
- Требование: [Что строить, пункт 3](../issues/11-registry-sessions-без-git-и-ps-auto-archive-по-изменившемуся.md#что-строить)
- Риски и пробелы test-ов: правка тихого файла с потерянным событием видна в первом списке не позже чем через 30 s, а
  не в следующем же.

## 5. Один опрос на папку

Code: `src/main/claude-home/registry-poll.ts:25-37` · key lines: 27, 30, 31

```ts
    .then(
      (now) => {
        const changed = poll.stamp !== undefined && now !== poll.stamp
        poll.stamp = now
        if (!changed) return
        for (const { onChange } of [...poll.subscribers.values()]) {
          try {
            onChange()
          } catch (error) {
            console.error('[claude-home] a subscriber of the registry failed', error)
          }
        }
      },
```

- Что делает: одна проверка папки сообщает об изменении всем подписчикам; исключение одного пишется в лог и не мешает
  остальным.
- Почему здесь: тикет требует один опрос на папку; файл добавлен в «Где в коде» этим PR.
- Без него: таймер на каждую подписку, а с общим таймером без `try` ошибка одного окна оставила бы остальные без
  события.
- Требование: [Что строить, пункт 4](../issues/11-registry-sessions-без-git-и-ps-auto-archive-по-изменившемуся.md#что-строить)
- Риски и пробелы test-ов: опрос `pulse.ts` раз в секунду остался отдельным, он вне «Где в коде».

## 6. Когда Node подойдёт под правило по одному времени

Code: `src/main/layout/archive.ts:244-251` · key lines: 246, 248, 249, 250

```ts
  return finishedSessions(nodes, live, history).reduce((earliest, { node, sessionId, lastAt }) => {
    const since = lastAt ?? node.touchedAt ?? undefined
    if (since === undefined) return Number.NEGATIVE_INFINITY // its clock is yet to be started
    const untouched = node.touchedAt == null ? Number.NEGATIVE_INFINITY : node.touchedAt + threshold
    const byIdle = Math.max(since + threshold + 1, untouched)
    const byTicket = settings.ticketDone && !bindings.has(sessionId) ? Math.max(since + TICKET_DONE_GRACE_MS + 1, untouched) : byIdle
    return Math.min(earliest, byIdle, byTicket)
  }, Number.POSITIVE_INFINITY)
```

- Что делает: для каждого оставшегося законченного Node считает ближайшее время, когда правило сможет его взять: порог
  простоя или льготный срок «Ticket done». Node без часов — срок наступил сейчас.
- Почему здесь: пункт 6 тикета требует снимать те же Node-ы в то же время; «изменившееся» из пункта 5 само времени не
  учитывает.
- Без него: Project без изменений пропускался бы, и Session, которой исполнился порог, не ушла бы в Archive вовремя.
- Требование: [Что строить, пункт 6](../issues/11-registry-sessions-без-git-и-ps-auto-archive-по-изменившемуся.md#что-строить)
- Риски и пробелы test-ов: срок повторяет условия `archiveCandidates`; если правило изменят, менять надо оба места.
  Расхождение ловят случайные timeline в `archive-ticks.test.ts`.

## 7. Когда тик пропускает Project

Code: `src/main/layout/archive.ts:497-502` · key lines: 498, 499, 500, 501

```ts
  private holds(last: Walked, now: Pick<Walked, 'at' | 'held' | 'stamp'>, revision: number | undefined): boolean {
    if (now.at < last.at || now.at - last.at >= ARCHIVE_FULL_MS || this.now() >= last.due) return false
    if (revision !== last.revision || now.held !== last.held) return false
    if (now.stamp.sessions === null || now.stamp.sessions !== last.stamp.sessions) return false
    return !last.bindings || (now.stamp.bindings !== null && now.stamp.bindings === last.stamp.bindings)
  }
```

- Что делает: прошлый проход в силе, только если часы не ушли назад, прошло меньше часа, срок не наступил, Layout,
  Settings и запущенные Session те же, stamp Session прочитан и равен, а при прочитанных Binding-ах равен и их stamp.
- Почему здесь: тикет требует проходить Project-ы, где изменились Session-ы, Layout или Binding-и. Час
  (`ARCHIVE_FULL_MS`) добавлен как предел для того, чего stamp не видит.
- Без него: либо тик проходит всё, либо живая Session или новый Binding не учтены и решение другое.
- Требование: [Что строить, пункт 5](../issues/11-registry-sessions-без-git-и-ps-auto-archive-по-изменившемуся.md#что-строить)
- Риски и пробелы test-ов: дозапись в существующий transcript проход не запускает: она лишь отодвигает срок. Изменение,
  которого не видит ни один stamp, может ждать до часа.

## 8. Что сознательно не меняли

`pulse.ts`, `processState` и проверки registry auto-archive (решение о снятии Node-а не опирается на кэш `ps`), файлы
budget test-а. При «Never» stamps не берутся, и проход такой же, как раньше. Архиватор без `stamps` проходит всё: так работает сценарий «auto-archive» budget test-а.
Файлов этих двух сценариев в `test/perf/known/` не было.

## 9. Как проверено

Сначала красные: с `registry.ts` из main — 10 `git worktree list` на 10 вызовов, 4 таймера на 4 подписки; с `archive.ts`
из main — 18 test-ов `archive-ticks.test.ts`. После правки `claude-home-registry-processes`,
`claude-home-registry-watch-cost`, `archive-ticks` — exit 0. Отдельно сравнение с настоящими старыми файлами:
40 timeline по 400 тиков, Layout-ы равны, exit 0 (не в repo). 33 mutant-а раунда 1 — все красные; из 27 раунда 2 один зелёный показал лишнее условие, оно убрано. `pnpm test:perf -t
"registry-sessions|auto-archive"` — exit 0; `pnpm test:perf` целиком на занятой машине — exit 1 в других сценариях. Gate
fast — exit 0.

## Проверить себя

1. В Project-е ничего не изменилось, но Session Node-у за это время исполнился порог простоя. Почему тик его пройдёт?
   - Ответ: прошлый проход запомнил срок `due`; когда часы его достигли, `holds` отвечает false.
   - Строки: `src/main/layout/archive.ts:497-502`
2. Claude Code упал, не удалив свой файл registry, и его pid занял другой процесс, а смерть никто не увидел. Сколько
   Session может казаться живой и почему не дольше?
   - Ответ: до 30 s: после этого ответ `ps` не берётся из кэша и спрашивается снова.
   - Строки: `src/main/claude-home/registry.ts:325-341`
3. Worktree переместили через `git worktree move`. Почему новый путь виден в следующем ответе, хотя папка `worktrees/`
   не изменилась?
   - Ответ: stamp содержит текст файла `gitdir` каждого worktree, а он изменился.
   - Строки: `src/main/claude-home/worktree-lists.ts:57-68`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 (narrow) of review depth high, PR head 189db155c (code head 7a7c47580, after it only the ticket file), delta from be076fe5c. Round 1 had three reviewers: correctness VERIFIED (2 low); module boundaries REJECTED on one med ("Never" ticks started `ps` and git); tests REJECTED on three med (rules that keep a live Node on the Canvas were untested).
>
> Module boundaries, round 2 — VERIFIED:
> - "Never" without an archived Node: 0 processes, 0 file operations per tick (it was 10 `ps` and 100 readFile on the same fixture). Ordinary Project: from tick 3 no Project is walked; the rule for another Vendor's signals does not bring the old cost back.
> - Entries of removed Projects are dropped. The three docs pages match the code. merge-tree is clean with origin/main and with #2508.
>
> Correctness, round 2 — VERIFIED:
> - An empty worktree list is no longer kept: after PATH emptied, `.git/HEAD` renamed or `.git` moved away, the live Node stays once the fault is over (24 cases on real git).
> - Old against new code: 4 new seeds of 250 ticks with real git, Layouts equal after every tick, 562 walks against 2275. 9 mutants of the delta red.
>
> Tests, round 2 — VERIFIED:
> - The round 1 survivors are red in named tests. 50 mutants run, 42 red; none of the 8 survivors takes a live Node off.
> - 30 new seeds of 400 ticks with 4 Projects against the old code: equal Layouts. The git timeline has no clock race, by reading.
>
> Low, not blocking:
> - index.ts:409-436: the Vendor mark lives in the app's wiring; a "Archive finished sessions now" at the same time may delay one Project by one tick (10 min), never a wrong archive.
> - archive-ticks.test.ts:771: the shorter timeline never goes from "Never" back to a threshold.
>
> Not checked by the reviewers: Windows and Linux at run time (CI decides), `pnpm test:perf`, e2e, the manual item.
>
> Review depth: high — the ticket's line
> Review tokens: 607920 for round 2 as the agents reported; round 1 not measured
