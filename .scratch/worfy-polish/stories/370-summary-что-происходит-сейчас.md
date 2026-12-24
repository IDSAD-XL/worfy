# Code story — worfy-polish 370: Assistant: Summary рассказывает простыми словами, что происходит в worfy сейчас

Kind: pr · Epic: worfy-polish · Ticket: 370 · PR: - · Language: ru

## 1. Что было не так

Текст Summary Assistant писал раз в рабочий день, утром, и он висел до следующего утра. В три часа ночи владелец читал «доброе утро» и просьбы о решениях, которые уже принял.

- Требование: [Что происходит](../issues/370-summary-что-происходит-сейчас.md#что-происходит)

## 2. Когда идёт запрос

Code: `src/main/assistant/summary/teller.ts:167-188` · key lines: 167, 174, 175, 177, 182

```ts
    if (!this.stale(marks, now)) {
      this.unplan()
      this.failed = null
      this.problem = null
      return
    }
    if (marks.length === 0) return this.nothing()
    if (this.out !== null) return
    if (this.failed !== null && !marksChanged(this.failed, marks, now)) return this.unplan()
    if (!this.allowed(false, marks)) return this.unplan()
    this.writing = true
    if (this.plan !== null && !marksChanged(this.plan.marks, marks, now)) return
    const since = this.plan?.since ?? now
    this.unplan()
    // A start past `now` (the clock went back) counts as `now`.
    const due = Math.max(Math.min(now + SUMMARY_PAUSE_MS, since + SUMMARY_WAIT_MS), Math.min(now, this.lastStart) + SUMMARY_EVERY_MS)
    const timer = setTimeout(() => {
      this.plan = null
      this.request(false)
      this.tell()
    }, Math.max(0, due - now))
    this.plan = { timer, since, marks }
```

- Что делает: сравнивает состояние с тем, о котором написан текст. Изменилось — сразу «Updating…» и один запрос после паузы; пока запрос идёт, второй не ставится; для состояния, на котором запрос не удался, нового нет.
- Почему здесь: правило из ticket-а — одно место решает и о пометке, и о запросе. Паузы 3, 15 и 20 секунд выбрал исполнитель.
- Без него: каждое изменение было бы запросом, а сбой повторялся бы по кругу.
- Требование: [Что делаем](../issues/370-summary-что-происходит-сейчас.md#что-делаем)
- Риски и пробелы test-ов: часы в test-ах поддельные; на настоящей модели порядок не проверен.

## 3. Вопрос, на который уже ответили

Code: `src/main/assistant/summary/sessions.ts:142-147` · key lines: 144, 146

```ts
      case 'question_resolved': {
        const note = this.of(id)
        const mine = event.outcome === 'cancelled' ? [] : note.open.filter((each) => each.id === event.requestId)
        const done = mine.map((each): AnsweredNote => ({ question: each.text, answer: event.outcome === 'declined' ? null : kept(answerOf(event.answers, each.text)), at }))
        return change({ open: note.open.filter((each) => each.id !== event.requestId), answered: [...note.answered, ...done].slice(-ANSWERED_KEEP) })
      }
```

- Что делает: переносит вопрос из ждущих в отвеченные вместе с ответом; снятый вопрос отвеченным не считается.
- Почему здесь: ticket требует назвать отвеченный вопрос отвеченным. Заметки о Session-ах main собирает из их событий, transcript-ы не читаются.
- Без него: модель видела бы вопрос в тексте агента и снова просила бы решения.
- Требование: [Что делаем](../issues/370-summary-что-происходит-сейчас.md#что-делаем)
- Риски и пробелы test-ов: заметки живут в памяти: после restart-а worfy знает о Session-е только то, что услышал с тех пор.

## 4. Masking сводки

Code: `src/main/assistant/summary/masks.ts:61-79` · key lines: 66, 69, 74, 76

```ts
  private make(owner: EntryOwner): ((text: string) => string) | null {
    if (owner.kind === 'machine') return (text) => maskText(withoutPlaceholders(text), DEFAULT_MASKING, this.table).text
    const { sessions } = this
    if (!masks(sessions)) return withoutPlaceholders
    const path = this.pathOf(owner.projectId)
    if (path === undefined) return null
    const whose: TextOwner = owner.kind === 'session' ? { id: owner.id, cwd: owner.cwd ?? path } : { id: null, cwd: path }
    try {
      const masker = maskerOf(sessions, whose)
      return (text) =>
        masker.text(text).replace(PLACEHOLDER, (placeholder) => {
          const type = parsePlaceholder(placeholder)?.type
          const value = masker.valueOf(placeholder)
          return type === undefined || value === undefined ? HIDDEN_VALUE : this.table.placeholderFor(type, value)
        })
    } catch {
      return null
    }
  }
```

- Что делает: прячет текст таблицей его Session-а и категориями Project-а, потом даёт каждому значению одно имя на всю сводку. Для текста, о котором нельзя сказать, что прятать, маски нет.
- Почему здесь: Masking действует на сводку так же, как на сообщение Session; `‹EMAIL_1›` двух Session-ов — разные значения, а сводка одна.
- Без него: ключи и адреса уходили бы в запрос, а имена двух Session-ов путались бы в ответе.
- Требование: [Что делаем](../issues/370-summary-что-происходит-сейчас.md#что-делаем)
- Риски и пробелы test-ов: настройки «не отправлять» у Masking нет. Не читаются настройки Project-а — он не входит в сводку целиком.

## 5. Размер сводки

Code: `src/main/assistant/summary/digest.ts:327-344` · key lines: 329, 333, 338

```ts
  for (const entry of entries) {
    const mask = maskOf(entry.owner)
    if (mask === null) continue
    const say: Say = (text, cut = DIGEST_TEXT_MAX) => {
      if (text === null || text === undefined || text.trim() === '') return undefined
      const masked = mask(text).replace(/\s+/gu, ' ').trim()
      return masked.length > cut ? `${cutMasked(masked, cut - 1)}…` : masked
    }
    const record = entry.record(say)
    // The name of a Project may hold a word it hides, as any other text of it.
    const line = JSON.stringify('project' in record ? { ...record, project: say(String(record['project'] ?? ''), DIGEST_LINE_MAX) } : record)
    if (size + line.length + 1 > max) {
      leftOut += 1
      continue
    }
    lines.push(line)
    size += line.length + 1
  }
```

- Что делает: маскирует и режет каждый текст, кладёт записи по важности, пока они помещаются в 16 000 знаков, и считает, сколько не вошло.
- Почему здесь: размер ограничен по ticket-у; число 16 000 выбрал исполнитель.
- Без него: много Session-ов дали бы запрос без предела.
- Требование: [Что делаем](../issues/370-summary-что-происходит-сейчас.md#что-делаем)
- Риски и пробелы test-ов: длинное сообщение видно модели только началом, 400 знаков.

## 6. Расход и предел

Code: `src/main/assistant/budget/wake-gate.ts:59-65` · key lines: 60, 62, 63

```ts
export function assistantSummaryGate({ limits, byHand, wakesToday, requestsToday, limit = ASSISTANT_DAILY_WAKE_LIMIT, now }: SummaryCheck): WakeVerdict {
  const verdict = limitsCheck(limits, byHand ? 'on-demand' : 'automatic', now)
  if (!verdict.ok) return { ...verdict, reason: 'limits' }
  const used = Math.floor(wakesToday + requestsToday / SUMMARY_REQUESTS_PER_WAKE)
  if (!byHand && used >= limit) return { ok: false, reason: 'daily-limit', wakes: used, limit, until: nextLocalMidnight(now) }
  return { ok: true }
}
```

- Что делает: спрашивает Limits; десять запросов считает за одно пробуждение дневного предела. Кнопку человека предел не держит.
- Почему здесь: ticket требует, чтобы расход входил в предел Assistant-а. Почему десять: выбор исполнителя, записан в Amendment ADR-0114.
- Без него: открытая вкладка тратила бы токены без предела.
- Требование: [Что делаем](../issues/370-summary-что-происходит-сейчас.md#что-делаем)
- Риски и пробелы test-ов: настоящая цена запроса не измерена.

## 7. Утро без пунктов не будит модель

Code: `src/main/assistant/wake/planner.ts:199-203` · key lines: 200, 202

```ts
  private morningDue(pending: readonly AttentionItem[], now: number, hours: WorkHours): boolean {
    if (this.morningDayOf(now, hours) === this.state.morningDay) return false
    const start = workWindowStartOf(now, hours) ?? now
    return pending.some((item) => (this.state.pendingSince[item.id] ?? item.updatedAt) < start)
  }
```

- Что делает: утреннее пробуждение нужно, только если какой-то пункт начал ждать до начала рабочих часов этого дня.
- Почему здесь: `planner.ts` назван в «Где в коде».
- Без него: модель просыпалась бы каждое утро, даже когда говорить не о чем.
- Требование: [Что делаем](../issues/370-summary-что-происходит-сейчас.md#что-делаем)
- Риски и пробелы test-ов: пункт, пришедший после начала рабочих часов, ждёт обычной пачки.

## 8. Что видит человек

Code: `src/renderer/assistant/SummaryText.tsx:54-74` · key lines: 55, 59, 64, 70

```tsx
      <div className="w-asst-now__state">
        <span role="status">
          {writing ? (
            <>
              <Icon name="clock" size={12} />
              Updating…
            </>
          ) : old ? (
            <>
              <Icon name="info" size={12} />
              {shown === null ? null : `Not updated since ${momentText(shown.at)}. `}
              {reasonText(problem)}
            </>
          ) : null}
        </span>
        {old && problem.kind !== 'off' ? (
          <button type="button" className="w-asst-button" data-action="update-summary" onClick={() => void updateSummary()}>
            Update now
          </button>
        ) : null}
      </div>
```

- Что делает: ставит над текстом «Updating…» или «Not updated since …» с причиной и кнопкой; объявляет это программе чтения с экрана.
- Почему здесь: пометка стоит над текстом: снимок показал, что под длинным текстом она уходит за край панели.
- Без него: старый текст выглядел бы как верный.
- Требование: [Что делаем](../issues/370-summary-что-происходит-сейчас.md#что-делаем)
- Риски и пробелы test-ов: вид проверен снимками в Chromium, не в Electron.

## 9. Что сознательно не меняли

- Числа, «By Project» и «What to take first» по-прежнему считает worfy без модели.
- Чат и Session Assistant-а: в `runner.ts` изменена одна строка — причина утреннего пробуждения. Чат меняет ticket 371.
- `harness/hooks/rules/assistant.md` ещё говорит «the morning summary»: папка принадлежит ticket-у 373.

## 10. Как проверено

- Test-ы модуля и его прямых пользователей: 111 файлов, exit 0. Изменённые — с `--repeats 9`, exit 0. `pnpm lint` и `pnpm typecheck` — exit 0.
- 27 mutant-ов красные; два одиночных guard-а в `teller.ts` повторяют друг друга, и красным test становится, когда сняты оба. gate fast не запускался: полный run — CI. Настоящих запросов к модели не было.

## Проверить себя

### 1. Запрос не удался, вкладка открыта, ничего не меняется. Когда будет следующий?
Ответ: сам — никогда. Состояние сбоя запомнено, и запрос идёт только после другого изменения или по кнопке.
Строки: `src/main/assistant/summary/teller.ts:167-188`

### 2. Два Session-а прячут разные адреса под именем `‹EMAIL_1›`. Почему в тексте Summary они не путаются?
Ответ: сводка открывает значение таблицей своего Session-а и даёт ему имя в собственной таблице, одной на запрос.
Строки: `src/main/assistant/summary/masks.ts:61-79`

### 3. Дневной предел исчерпан, а человек нажал Update now. Что будет?
Ответ: запрос уйдёт. Предел держит только запросы, которые worfy делает сам; кнопку останавливает лишь отказ Limits.
Строки: `src/main/assistant/budget/wake-gate.ts:59-65`
