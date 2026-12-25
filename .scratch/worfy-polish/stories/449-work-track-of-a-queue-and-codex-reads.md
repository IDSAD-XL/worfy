# Code story — worfy-polish 449: Work track: очередь Epic-ов, первый ход Wave и Codex, который один раз не ответил

Kind: pr · Epic: worfy-polish · Ticket: 449 · PR: - · Language: ru

## 1. Что было не так

Work track считал Run по очереди Epic-ов законченным, как только тот переходил ко второму Epic-у, и отдавал его часы первому. Первый ход Wave мог остаться без Epic-а. Одно неудачное чтение Codex thread запоминалось до перезапуска worfy. Счётчик «N busy» не видел Codex Session.

- Требование: [Что происходит и что делаем](../issues/449-work-track-of-a-queue-and-codex-reads.md#что-происходит-и-что-делаем)

## 2. Одно правило «Run идёт»

Code: `src/shared/flight-recorder/from-journal.ts:111-113` · key lines: 112

```ts
export function runGoesOn({ run, epics }: Pick<JournalFacts, 'run' | 'epics'>, newest: boolean, running: (epic: string) => boolean): boolean {
  return run.stoppedAt === null && newest && epics.some(running)
}
```

- Что делает: Run идёт, если в Journal нет остановки, он самый новый в Project-е, и Autopilot работает над любым Epic-ом его очереди.
- Почему здесь: ticket просит одно правило, а не третью копию. Run history, Work track и Limits ledger уже читают Journal через этот модуль.
- Без него: Work track спрашивал только про первый Epic, и идущий Run на втором был нарисован `stopped`.
- Требование: [Что происходит и что делаем](../issues/449-work-track-of-a-queue-and-codex-reads.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящий Autopilot с очередью не запускался, test даёт Journal и ответ `running`.

## 3. Epic Wave — из её строки в Journal

Code: `src/main/work-track/service.ts:712-723` · key lines: 713, 722

```ts
    const numbers = wave.tickets.map(ticketNumber)
    const waveEpic = wave.epic ?? epic
    const fact: WorkFact = {
      id: `wave:${run}:${wave.number}`,
      kind: 'wave',
      start: wave.startedAt,
      end,
      outcome: wave.finishedAt !== null ? 'ok' : end === null ? null : 'stopped',
      session: wave.session ?? null,
      parent: runId,
      epic: waveEpic,
      ...(numbers.length === 1 ? { ticket: numbers[0] } : {}),
```

- Что делает: берёт Epic, который назвала строка `wave-started`; у Run-а с одним Epic-ом — его. Ход Orchestrator-а внутри Wave получает Epic от неё.
- Почему здесь: файл назван в ticket-е. Epic строки, а не ключи Ticket-ов: Wave бывает и без Ticket-ов.
- Без него: часы второго Epic-а шли в первый, а marker Wave не узнавал её, и она была нарисована дважды.
- Требование: [Что происходит и что делаем](../issues/449-work-track-of-a-queue-and-codex-reads.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящая очередь не запускалась, Journal составлен в test-е.

## 4. Prompt раньше начала Wave

Code: `src/main/work-track/wave-parents.ts:25-32` · key lines: 26, 30

```ts
  // The latest first: the first that takes in a moment is the one meant.
  for (const list of bySession.values()) list.sort((a, b) => Date.parse(b.start) - Date.parse(a.start))
  return facts.map((fact) => {
    if ((fact.kind !== 'turn' && fact.kind !== 'subagent') || fact.session === null || fact.parent !== undefined || fact.epic !== undefined) return fact
    const at = Date.parse(fact.start)
    const wave = bySession.get(fact.session)?.find((candidate) => at >= Date.parse(candidate.start) - PROMPT_LEAD_MS && at <= Date.parse(candidate.end ?? now))
    return wave === undefined ? fact : { ...fact, parent: wave.id }
  })
```

- Что делает: ход, начатый не раньше чем за 5 секунд до `wave-started`, относит к этой Wave; из двух подходящих берёт более позднюю.
- Почему здесь: файл назван в ticket-е. Запас тот же, что у Run history, константа теперь общая.
- Без него: ход, чей prompt записан на 29 мс раньше строки Journal, лежал на дорожке «—».
- Требование: [Что происходит и что делаем](../issues/449-work-track-of-a-queue-and-codex-reads.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: работа, начатая в последние 5 секунд прежней Wave, отойдёт к следующей, если они идут вплотную.

## 5. Неудачное чтение Codex не хранится

Code: `src/main/work-track/transcripts.ts:893-913` · key lines: 896, 901, 902, 908, 911

```ts
  const read = async ({ id, updatedAt }: HistorySession): Promise<boolean> => {
    const parse = (): Promise<ThreadParse> => parseThread(id, root, history)
    try {
      parses.set(id, updatedAt === null ? await parse() : await cache.get(CODEX_THREADS, id, updatedAt, 0, parse))
      unread.delete(id)
      return true
    } catch {
      // Last in the order of the tries.
      unread.delete(id)
      unread.set(id, { updatedAt, failedAt: cache.now() })
      return false
    }
  }
  for (const thread of due.filter((each) => !again(each))) await read(thread)
  for (const thread of known) {
    if (cache.now() - cache.retriedAt < UNREAD_PAUSE_MS) break
    // Set before the read: another call meanwhile tries none.
    cache.retriedAt = cache.now()
    cache.retriedAt = (await read(thread)) ? -Infinity : cache.now()
  }
  return parses
```

- Что делает: неудача вылетает из `cache.get` ошибкой и в cache не попадает. Неудавшийся thread минуту не трогают, потом такие thread-ы повторяются по одному; новая неудача останавливает повторы ещё на минуту.
- Почему здесь: файл назван в ticket-е. Он просит не запускать `codex app-server` на каждый thread сразу.
- Без него: «Codex did not give this thread» оставалось до перезапуска worfy.
- Требование: [Что происходит и что делаем](../issues/449-work-track-of-a-queue-and-codex-reads.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящий Codex не запускался. Первое чтение при молчащем Codex пробует каждый thread.

## 6. То же для Run-а в Limits ledger

Code: `src/main/usage/service.ts:471-493` · key lines: 473, 479, 483, 487, 491

```ts
  private async askAgain(root: string, runs: readonly KeptRun[]): Promise<void> {
    const start = this.now()
    const failed = runs.filter((kept) => kept.unread.length > 0 && start - kept.failedAt >= UNREAD_PAUSE_MS).sort((a, b) => a.failedAt - b.failedAt)
    const codex = failed.length === 0 ? null : ((await this.options.codex?.()) ?? null)
    if (codex === null) return
    for (const kept of failed) {
      const [thread] = kept.unread
      if (thread === undefined) continue
      if (this.now() - this.retriedAt < UNREAD_PAUSE_MS) return
      // Set before the read: another read of the ledger meanwhile tries none.
      this.retriedAt = this.now()
      try {
        await codex.read(thread, root)
      } catch {
        kept.failedAt = this.retriedAt = this.now()
        // Last in the order of the tries.
        kept.unread = [...kept.unread.filter((id) => id !== thread), thread]
        return
      }
      this.retriedAt = -Infinity
      kept.run = null
    }
  }
```

- Что делает: спрашивает у Codex по одному непрочитанному thread-у Run-а. Ответил — Run читается заново, нет — остаётся прежний.
- Почему здесь: файл назван в ticket-е: Run, который закончился, хранится здесь.
- Без него: Run, прочитанный в момент сбоя, терял свои Wave и Subagent-ов до перезапуска.
- Требование: [Что происходит и что делаем](../issues/449-work-track-of-a-queue-and-codex-reads.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: thread, который Codex не отдаст никогда, стоит одной попытки в минуту, пока ledger читают. Id неудавшегося `spawnAgent` — не thread, его отсеивает `readHistoryTranscripts`.

## 7. Codex Session в счёте «N busy»

Code: `src/main/ipc/project-pulse.ts:81-86` · key lines: 83, 84

```ts
function busyWithNoFile(sessions: Pick<SessionRegistry, 'list' | 'find' | 'vendorOf'>): { cwd: string }[] {
  return sessions.list().flatMap(({ sessionId, cwd, state }) => {
    const session = state === 'busy' ? sessions.find(sessionId) : undefined
    return session === undefined || sessions.vendorOf(session) === 'claude' ? [] : [{ cwd }]
  })
}
```

- Что делает: отдаёт папки занятых Session самого worfy, кроме Session на Claude Code. Счётчик относит их к Project-у по папке.
- Почему здесь: файл назван в ticket-е. Codex не пишет файлов живых Session, а worfy свои Session знает.
- Без него: ход Codex Session не давал ни «1 busy» у Project-а, ни badge на кнопке Sessions.
- Требование: [Что происходит и что делаем](../issues/449-work-track-of-a-queue-and-codex-reads.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: окно приложения не проверялось. Codex, запущенный вне worfy, не считается.

## 8. Что сознательно не меняли

Сам Run по очереди подписан её первым Epic-ом: в часы он не входит. Codex Session входят в число, но не в список чужого Project-а: у записи этого списка должен быть pid.

- Требование: [Что происходит и что делаем](../issues/449-work-track-of-a-queue-and-codex-reads.md#что-происходит-и-что-делаем)

## 9. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9` на изменённых test-ах Work track, ledger-а и счётчика: exit 0; 10 test-ов пунктов 1–3 красные без исправления.
- `pnpm typecheck`: exit 0; eslint на изменённых файлах: exit 0. 18 mutant-ов красные; после review ещё 18 на новый код, тоже красные.
- `withWaveParents` на 10 000 ходов и 300 Wave: 38–40 мс до и после.

- Требование: [Готово, когда](../issues/449-work-track-of-a-queue-and-codex-reads.md#готово-когда)

## Проверить себя

### 1. Codex молчит, в периоде 40 thread-ов, которые уже не прочитались. Сколько попыток сделает чтение периода через минуту?
Ответ: одну: новая неудача останавливает повторы ещё на минуту. Чтение раньше минуты не сделает ни одной.
Строки: `src/main/work-track/transcripts.ts:907-912`

### 2. Почему неудавшийся thread удаляется из `unread` и тут же кладётся обратно?
Ответ: так он становится последним в очереди попыток, и thread, который не читается никогда, не держит остальные.
Строки: `src/main/work-track/transcripts.ts:900-902`

### 3. Почему Session на Claude Code, которую запустил сам worfy, не считается дважды?
Ответ: её вычёркивает проверка Vendor-а; считает её только файл в Claude home.
Строки: `src/main/ipc/project-pulse.ts:83-84`
