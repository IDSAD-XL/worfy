# Code story — worfy-polish 504: Команда, которую никто не разрешал, при выходе и после падения; оборванная команда Codex

Kind: pr · Epic: worfy-polish · Ticket: 504 · PR: - · Language: ru

## 1. Что было не так

Команда Codex, посреди которой worfy упал, читалась после старта как законченная, и Session шла дальше сама. Команда, которая только ждала разрешения, наоборот, считалась начатой: выход держал из-за неё окно до 60 секунд, а после падения она называлась «may or may not have run».

- Требование: [Что происходит и что делаем](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#что-происходит-и-что-делаем)

## 2. Item без конца не получает результата

Code: `src/main/vendors/codex/history.ts:217-223` · key lines: 217, 219, 220

```ts
      const use = unfinished(item) ? toolUse(item) : null
      if (use !== null) {
        const runs = turn.status === 'inProgress' && index === turns.length - 1
        return [entry(item, use, item.startedAtMs), ...(runs ? [] : cutOffResult(item).map((event) => entry(item, event, item.completedAtMs ?? item.startedAtMs)))]
      }
      const events = items.take({ method: 'item/completed', params: { threadId: thread.id, turnId: turn.id, item, completedAtMs: 0 } })
      return events.map((event) => entry(item, event, event.type === 'tool_use' ? item.startedAtMs : (item.completedAtMs ?? item.startedAtMs)))
```

- Что делает: item со статусом `inProgress` даёт вызов. В последнем ходе, который ещё идёт, это всё; в остальных за вызовом следует конец с меткой `cutOff` и словами «Cut off before it had a result».
- Почему здесь: ticket называет `codexTranscript`: он подавал любой item как `item/completed`. Метка нужна, чтобы чат видел конец вызова, а `externalActions` не считал его результатом.
- Без него: `git push`, оборванный падением, выглядит законченным, и Session идёт дальше без вопроса.
- Требование: [Что происходит и что делаем](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: что настоящий Codex отдаёт после падения, не проверено. Вызовы, которыми Codex запускает и ждёт агентов, идут другой веткой и неизвестными не считаются.

## 3. Какой вызов ещё не начинался

Code: `src/main/agent/waiting-calls.ts:19-35` · key lines: 22, 30, 35

```ts
  take(event: AgentEvent): boolean {
    if (event.type === 'permission_request') {
      if (event.toolUseId === null || event.toolUseId === '') return false
      if (event.begun === true) this.started.add(event.toolUseId)
      else this.open.set(event.requestId, event.toolUseId)
      return true
    }
    if (event.type !== 'permission_resolved') return false
    const call = this.open.get(event.requestId)
    if (call === undefined) return false
    this.open.delete(event.requestId)
    this.started.add(call)
    return true
  }

  has(toolUseId: string): boolean {
    return !this.started.has(toolUseId) && [...this.open.values()].includes(toolUseId)
```

- Что делает: вызов ждёт, пока открыт его первый запрос. Любой конец запроса убирает его навсегда, повторный запрос не возвращает. Запрос из середины идущей команды (`begun`) сразу делает вызов начатым.
- Почему здесь: одно правило нужно и выходу, и записи Session, поэтому оно в отдельном файле. Порядок ошибок задан ticket-ом: лишний вопрос лучше потерянной команды.
- Без него: команда, которая после «да» спросила ещё раз, считалась бы неначатой, и worfy закрылся бы посреди неё.
- Требование: [Что происходит и что делаем](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: отклонённый вызов считается начатым до своего результата, то есть выход может его недолго подождать.

## 4. Codex спрашивает из середины команды

Code: `src/main/vendors/codex/approvals.ts:129-132` · key lines: 132

```ts
    const { kind, environmentId, approvalId, networkApprovalContext: network } = request.params
    const stdin = kind === 'writeStdin'
    // An older Codex names no kind of a command; a kind worfy does not know is read the safe way.
    const begun = ((kind as string | undefined) ?? 'command') !== 'command' || (network ?? null) !== null || (approvalId ?? null) !== null
```

- Что делает: ввод в идущую команду, доступ к сети, команда внутри команды и любой незнакомый `kind` помечаются `begun`.
- Почему здесь: id вызова у такого запроса тот же, что у идущей команды, и отличить их можно только по параметрам запроса.
- Без него: команда, ждущая ввода, считалась бы неначатой.
- Требование: [Что происходит и что делаем](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: поля взяты из типов протокола; на настоящем Codex не проверялось.

## 5. Выход не ждёт неначатое

Code: `src/main/quit-grace.ts:450-452` · key lines: 452

```ts
  private running(subagents: readonly OpenCall[]): OpenCall[] {
    const { calls } = this.deps
    return [...calls.open(), ...subagents.filter((call) => calls.waits?.(call.sessionId, call.toolUseId) !== true)]
```

- Что делает: окно и ожидание видят вызовы Session и Subagent-ов без тех, что ждут разрешения. Список пересчитывается при каждом событии, поэтому после «Allow» вызов сразу в нём.
- Почему здесь: вызовы Subagent-ов читаются из их transcript-ов, а запросы приходят событиями Session; здесь они встречаются.
- Без него: окно «Quitting worfy» закрывает карточку, которая ждёт ответа.
- Требование: [Что происходит и что делаем](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вызов `Agent`, внутри которого Subagent ждёт разрешения, сам начался, и его по-прежнему ждут.

## 6. После конца ожидания «да» ничего не запускает

Code: `src/main/quit-grace.ts:537-540` · key lines: 540

```ts
    halt: async () => {
      const { registry, live, autopilot, haltTurnMs } = parts()
      // First, and at once after the grace: a "yes" given later would start a command only to be cut off (worfy-polish ticket 504).
      registry?.refuseYes?.()
```

- Что делает: первым шагом остановки все Session начинают отклонять «да».
- Почему здесь: раз неначатый вызов выход не держит, карточка ещё открыта, когда Session уже останавливаются.
- Без него: «Allow» в этот момент запустил бы команду, которую через секунды убьют.
- Требование: [Что происходит и что делаем](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вызовы, которым разрешение не нужно, могут начаться во время остановки, как и раньше.

## 7. «Да» ждёт записи на диске

Code: `src/main/agent/permissions.ts:252-257` · key lines: 253, 254, 257

```ts
          const yes = picked !== null && request.options.find((option) => option.id === picked)?.kind !== 'deny'
          const before = yes ? this.beforeYes(request.toolUseId) : null
          if (before === null) return resolve(picked)
          before.then(
            // Withdrawn meanwhile by its Vendor: the answer comes too late, as one to a request that is gone.
            (may) => resolve(may && !signal.aborted ? picked : null),
```

- Что делает: событие о конце запроса уходит сразу, а ответ агенту только после `beforeYes`. «Нет» и отмена не ждут. Отказ или отозванный за это время запрос дают отмену.
- Почему здесь: через это место проходит каждый ответ на открытый запрос, у Claude Code и у Codex.
- Без него: падение сразу после «да» назвало бы начатую команду неначатой.
- Требование: [Что происходит и что делаем](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test держит ответ и читает файл в тот миг, когда поддельный агент его получает; настоящие агенты не запускались.

## 8. Когда файл больше не называет вызов

Code: `src/main/agent/live-sessions.ts:465-471` · key lines: 466, 469, 471

```ts
  beforeYes(toolUseId: string | null): Promise<boolean> | null {
    if (this.stopped) return Promise.resolve(false)
    if (toolUseId === null) return null
    const named = JSON.stringify(toolUseId)
    const slots = [...this.slots].filter(([, slot]) => [slot.written, slot.underWay].some((text) => text?.includes(named)))
    if (slots.length === 0) return null
    return Promise.all(slots.map(([projectId, slot]) => this.forgotten(projectId, slot, named))).then((all) => !this.stopped && all.every(Boolean))
```

- Что делает: ищет id вызова в том, что лежит на диске, и в том, что пишется сейчас. Нигде нет: ждать нечего. Есть: ответ после того, как он исчезнет. После `stop()` всегда отказ.
- Почему здесь: только этот класс знает, что записано и что ещё в пути.
- Без него: прежняя запись, которая ещё идёт, легла бы на диск после «да» и назвала бы вызов ждущим.
- Требование: [Что происходит и что делаем](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: файл не проталкивается через fsync; отключение питания сразу после «да» может вернуть прежнюю версию.

## 9. Диск отказывает

Code: `src/main/agent/live-sessions.ts:475-486` · key lines: 478, 479, 484

```ts
  private async forgotten(projectId: string, slot: Slot, named: string): Promise<boolean> {
    for (let write = 1; ; write++) {
      if (slot.writing !== null) await slot.writing
      if (slot.written?.includes(named) !== true) return true
      if (write === YES_WRITES) break
      await new Promise((done) => setTimeout(done, YES_WRITE_PAUSE_MS))
      slot.writing ??= this.drain(projectId, slot)
    }
    try {
      await this.fs.rm(join(this.deps.dirOf(projectId), LIVE_SESSIONS_FILE))
      // The next change writes the records again.
      slot.written = null
```

- Что делает: запись повторяется до трёх раз с паузой 100 мс, потом файл удаляется. Не удалось и это: «да» не передаётся.
- Почему здесь: ticket требует порядок «сначала диск, потом ответ» надёжно, а не при удаче.
- Без него: одна неудачная запись либо оставила бы неверный файл, либо навсегда заперла бы ответ.
- Требование: [Что происходит и что делаем](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: удалённый файл теряет запись о Session до следующего изменения; падение в эти мгновения не продолжит её само.

## 10. После старта неначатое не считается неизвестным

Code: `src/shared/agent/unknown-side-effects.ts:72-74` · key lines: 74

```ts
  const waiting = new Set(session.waitingCalls)
  /** The calls externalActions reports that have no result: the ones retryDecision refuses as `in-flight`; not those that never started. */
  const inFlight = (of: readonly AgentEvent[]): ExternalAction[] => externalActions(of).filter((action) => !action.done && !waiting.has(action.toolUseId))
```

- Что делает: из вызовов без результата убирает те, что запись назвала ждущими, у Session и у её Subagent-ов.
- Почему здесь: `continuity.ts` из ticket-а берёт список отсюда, поэтому сам не менялся.
- Без него: Session останавливается из-за команды, которой не было.
- Требование: [Что происходит и что делаем](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: файлы прежних версий без поля читаются как раньше. Scheduled run и Ticket-ы, которые держит Autopilot, поле не получают.

## 11. Как проверено

- 112 test-файлов тронутых модулей: exit 0. Изменённые файлы с `--repeats 9`: exit 0.
- 35 mutant-ов на новых правилах красные; один сначала выжил (файл удалён, а worfy помнит его записанным), test дополнен.
- Test-ы того, кто нашёл ошибки, все четыре: exit 0.
- `pnpm typecheck`, eslint изменённых файлов, `check-personal`: exit 0.

- Требование: [Готово, когда](../issues/504-commands-without-permission-and-cut-off-codex-commands.md#готово-когда)

## Проверить себя

### 1. Команду отклонили, а результата ещё нет. Почему выход её ждёт, хотя она не запустится?
Ответ: любой конец запроса убирает вызов из ждущих навсегда: лишнее ожидание безопасно, а принять начатую команду за неначатую нельзя.
Строки: `src/main/agent/waiting-calls.ts:19-35`

### 2. Почему мало посмотреть на последнюю удавшуюся запись, прежде чем отдать «да»?
Ответ: запись с этим вызовом может ещё идти и лечь на диск после «да»; падение после этого назвало бы идущую команду неначатой.
Строки: `src/main/agent/live-sessions.ts:465-471`

### 3. Зачем оборванному вызову Codex конец, если для рестарта он всё равно без результата?
Ответ: без конца чат показывал бы его идущим вечно; метка `cutOff` даёт конец чату и оставляет вызов неизвестным для рестарта.
Строки: `src/main/vendors/codex/history.ts:217-223`
