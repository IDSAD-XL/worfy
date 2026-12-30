# Code story — worfy-polish 610: Limits другой модели или другого Vendor-а не держат Session

Kind: pr · Epic: worfy-polish · Ticket: 610 · PR: - · Language: ru

## 1. Что было не так

worfy не будил остановившегося Orchestrator-а, когда исчерпана неделя модели, на которой он не работает. Для Orchestrator-а на Codex он смотрел Limits Claude.
Кроме того, ожидание после Update забывало отклонённую попытку, слово о свободном месте стирала status line, а время сброса с Linked machine шло в её поясе.

- Требование: [Что строить](../issues/610-limits-чужой-модели-не-держат-ожидание.md#что-строить)

## 2. Окна, по которым идёт следующий turn

Code: `src/main/assistant/actions/app.ts:79-83` · key lines: 82

```ts
  const turnLimits = (sessionId: string): LimitsState => {
    const limits = sessionLimits(sessionId)
    const { vendor, model } = liveSession(sessionId, (session) => ({ vendor: vendorOf(session), model: session.model })) ?? { vendor: 'claude', model: null }
    return listsWindows(vendor) ? limitsOfWindows(limits.windowsOf(vendor) ?? []) : limitsOfModel(limits.snapshot(), model)
  }
```

- Что делает: отдаёт закрытому списку только те окна, которые расходует этот Orchestrator: у Codex — окна Codex, у Claude — без недели чужой модели. Неизвестные окна Codex — пустой список, он ничего не держит.
- Почему здесь: Ticket называет этот файл; `limitsCheck` не знает, кто спрашивает, а здесь известны и Session, и её аккаунт.
- Без него: исчерпанная неделя Opus держит Orchestrator-а на Sonnet до её сброса, а Limits Claude держат Orchestrator-а на Codex.
- Требование: [Что строить](../issues/610-limits-чужой-модели-не-держат-ожидание.md#что-строить)
- Риски и пробелы test-ов: настоящий отказ Codex не проверен. Купленные кредиты Codex не учитываются.

## 3. Одно пробуждение, пока ждёт другая модель

Code: `src/main/assistant/actions/closed-list.ts:166-169` · key lines: 168

```ts
  private heldForModel(sessionId: string, now: number): boolean {
    const until = this.restore().findLast((wake) => wake.sessionId === sessionId)?.modelsWaitUntil
    return until !== undefined && until > now && this.modelsWait(sessionId).length > 0
  }
```

- Что делает: не даёт повторить автоматическое пробуждение, пока не сбросилась неделя другой модели, на которой могут быть Subagent-ы. Время сброса записано в строке прошлого пробуждения.
- Почему здесь: закрытый список — единственная дверь для worfy и Assistant-а, и он же после перезапуска читает прошлые пробуждения из journal.
- Без него: Orchestrator просыпался до шести раз за сутки, его Subagent-ы снова получали отказ, а к сбросу пробуждений уже не оставалось.
- Требование: [Что получает человек](../issues/610-limits-чужой-модели-не-держат-ожидание.md#что-получает-человек)
- Риски и пробелы test-ов: worfy не знает, на какой модели Subagent-ы, поэтому до сброса не будит и по другой причине. Без времени сброса задержки нет.

## 4. Какая модель у Session

Code: `src/main/agent/session.ts:519-522` · key lines: 521

```ts
  get model(): string | null {
    const chosen = this.settingsValue.model
    return this.initModel !== null && chosen === this.chosenAtInit ? this.initModel : chosen
  }
```

- Что делает: называет модель последнего `init`, а если после него выбрали другую — выбранную.
- Почему здесь: Ticket требует держать только по окнам модели Orchestrator-а; `init` и выбор модели хранит сама Session.
- Без него: после смены модели решали бы окна прежней.
- Требование: [Что строить](../issues/610-limits-чужой-модели-не-держат-ожидание.md#что-строить)
- Риски и пробелы test-ов: до первого turn-а на модели по умолчанию, и после перезапуска worfy тоже, ответ — `null`, и считаются все окна, как раньше.

## 5. Попытка переживает Update

Code: `src/main/autopilot/limits-wait.ts:254-264` · key lines: 255

```ts
  restore(window: string | null, far: boolean, rateLimited = false, since: number | null = null, refusedAt = since, triedAt: number | null = null): void {
    this.triedAt = triedAt
    this.windowValue = window
    this.farValue = far
    this.rateLimitedValue = rateLimited
    this.recheck = false
    this.restoredRefusal = refusedAt
    if (since === null) return
    this.since = since
    this.refusedBy = { limits: !rateLimited, api: rateLimited }
  }
```

- Что делает: возвращает ожиданию время первой отклонённой попытки. Окно, о котором говорит одна status line, такое ожидание больше не кончает.
- Почему здесь: Ticket называет `limits-wait.ts` и просит хранить время попытки в записи ожидания.
- Без него: после перезапуска попытка уходит сразу и снова получает отказ.
- Требование: [Что строить](../issues/610-limits-чужой-модели-не-держат-ожидание.md#что-строить)
- Риски и пробелы test-ов: ожидание run-а Autopilot-а этого времени в journal не пишет, там всё как раньше.

## 6. Слово о свободном месте остаётся

Code: `src/shared/agent/limits.ts:503-507` · key lines: 506

```ts
function keepRoom(known: LimitWindowState | undefined, next: LimitWindowState): LimitWindowState {
  if (known === undefined || isLive(next) || known.resetsAt === null || next.resetsAt === null) return next
  const told = roomToldAt(known)
  return told === null || known.resetsAt * 1000 <= next.receivedAt || apart(known.resetsAt, next.resetsAt) ? next : { ...next, roomToldAt: told }
}
```

- Что делает: переносит под новую долю из status line время, когда агент или запрос usage последний раз сказал, что в этом окне есть место. То же правило работает, когда status line пришла раньше ответа usage.
- Почему здесь: Ticket называет этот файл; здесь одно обновление окна заменяет другое.
- Без него: терминал рисует прежнюю долю, слово агента стирается, и ожидание не кончается раньше срока.
- Требование: [Что строить](../issues/610-limits-чужой-модели-не-держат-ожидание.md#что-строить)
- Риски и пробелы test-ов: окно без времени сброса слова не переносит: по нему нельзя узнать, то ли это окно.

## 7. Время пишет тот, кто показывает

Code: `src/shared/clock-text.ts:21-24` · key lines: 23

```ts
export function byClockHere(text: string, time: NamedTime, now: number): string {
  const from = text.lastIndexOf(time.words)
  return from <= 0 ? text : text.slice(0, from) + clockText(time.at, now) + text.slice(from + time.words.length)
}
```

- Что делает: заменяет в готовом тексте слова о времени тем же моментом по часам этого окна.
- Почему здесь: правило уже работало для строк чата с 603; теперь оно общее и для ответа Assistant-а. Terminal AI передаёт `until` и пишет свою строку заново.
- Без него: на Linked machine в другом поясе показано время чужого компьютера.
- Требование: [Что строить](../issues/610-limits-чужой-модели-не-держат-ожидание.md#что-строить)
- Риски и пробелы test-ов: серая строка ответа на `# …` остаётся во времени Machine, где работает Terminal. Настоящий Link между поясами не проверен.

## 8. Что сознательно не меняли

Пункт 3 Ticket-а уже исправлен в 603, код не тронут. Пороги Project-а, budget и Schedules эти правила не читают. Terminal AI, проверки Slack и Jira и Summary по-прежнему считают неделю любой модели: они ждут лишнего, но ничего лишнего не начинают. `run.ts` не тронут: его меняют другие Ticket-ы.

## 9. Как проверено

- Новые test-ы на прежнем коде: exit 1, 16 failed, 572 passed; после review — ещё 9 failed в двух файлах.
- Mutant-ы по пунктам 1, 2, 4, 5 и 6 и по пробуждению при ждущей модели красные. Три выживших показали лишние проверки, они убраны.
- Проверка типов и eslint изменённых файлов: exit 0.
- Не запускались e2e, окно приложения, Windows и настоящий отказ Claude Code и Codex.

## Проверить себя

### 1. Что держит Orchestrator-а на Codex, когда worfy ничего не знает об окнах Codex?
Ответ: ничего: пустой список окон ни в чём не отказывает, а окна Claude сюда больше не попадают.
Строки: `src/main/assistant/actions/app.ts:79-83`

### 2. Почему слово о месте не переносится в окно с другим сбросом?
Ответ: это уже новое окно, и слово о прежнем ничего о нём не говорит.
Строки: `src/shared/agent/limits.ts:503-507`

### 3. Что покажет чат, если слов о времени в тексте нет?
Ответ: текст как есть: заменять нечего.
Строки: `src/shared/clock-text.ts:21-24`
