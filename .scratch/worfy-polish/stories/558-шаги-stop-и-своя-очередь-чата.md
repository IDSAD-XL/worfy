# Code story — worfy-polish 558: Чат Assistant-а показывает, что делает, останавливается и не держит остальное

Kind: pr · Epic: worfy-polish · Ticket: 558 · PR: - · Language: ru

## 1. Что было не так

С полной свободой чат работает дольше минуты, а человек видел только три точки. Через 15 минут Session закрывалась, даже если работа шла,
и всё это время пробуждения Assistant-а стояли за ней в одной очереди. Остановить ответ было нечем.

- Требование: [Что делаем](../issues/558-шаги-stop-и-своя-очередь-чата.md#что-делаем)

## 2. У чата и пробуждений разные очереди

Code: `src/main/assistant/session/runner.ts:134-138` · key lines: 135, 136, 138

```ts
    this.timeLimitMs = options.timeLimitMs ?? ASSISTANT_SESSION_TIME_LIMIT_MS
    this.wakes = new SessionLane(this.log)
    this.messages = new SessionLane(this.log)
    this.chat = new AssistantChat({
      lane: this.messages,
```

- Что делает: создаёт две очереди. В одной идут пробуждения, в другой сообщения чата и сжатие беседы.
- Почему здесь: Ticket называет `runner.ts` среди своих файлов и требует, чтобы чат и пробуждения не ждали друг друга.
- Без него: срочное пробуждение ждёт конца длинного ответа.
- Требование: [Что делаем](../issues/558-шаги-stop-и-своя-очередь-чата.md#что-делаем)
- Риски и пробелы test-ов: теперь память и Journal пишут двое. Test в `assistant-chat.test.ts` проводит пробуждение внутри длинного ответа и сверяет записи обоих. С настоящим Claude Code одновременная работа не проверялась.

## 3. Предел тишины вместо предела времени

Code: `src/main/assistant/session/silence.ts:25-31` · key lines: 26, 27, 30

```ts
    this.timer = setInterval(() => {
      this.quiet = this.waits() ? 0 : this.quiet + 1
      if (this.quiet < LOOKS) return
      this.end()
      onLate()
      this.late.abort(SILENT)
    }, limitMs / LOOKS)
```

- Что делает: пятнадцать раз за предел смотрит, было ли что-нибудь. Каждый шаг обнуляет счёт, открытый вопрос тоже. На пятнадцатом пустом взгляде ответ закрывается.
- Почему здесь: Ticket заменяет 15 минут на весь ответ пятнадцатью минутами без шага. Открытый вопрос Claude Code тишиной не считается. Карточка с Accept счёт не останавливает: её вызов уже ответил.
- Без него: ответ, который работает 16 минут, обрывается, а зависший не закрывается никогда.
- Требование: [Что делаем](../issues/558-шаги-stop-и-своя-очередь-чата.md#что-делаем)
- Риски и пробелы test-ов: точность — одна минута. Одна команда, которая молчит дольше 15 минут, закрывает ответ, потому что `tool_progress` шагом не считается.

## 4. Stop и сообщение, которое ждёт

Code: `src/main/assistant/window/view.ts:1211-1216` · key lines: 1213, 1214

```ts
  stopAnswer(id: string): boolean {
    const open = [...this.open.values()].find(({ answer }) => answer === id)
    if (open === undefined || !this.load().conversation.some((message) => message.id === id && message.state === 'pending')) return false
    open.stop.abort()
    return true
  }
```

- Что делает: обрывает ровно тот ответ, над которым нажали Stop. Ответ, который уже кончился, не трогает.
- Почему здесь: Ticket называет `view.ts` среди своих файлов. Окно передаёт id ответа, поэтому запоздалый щелчок не попадает в следующий ответ.
- Без него: кнопка есть, а Claude Code работает дальше.
- Требование: [Что делаем](../issues/558-шаги-stop-и-своя-очередь-чата.md#что-делаем)
- Риски и пробелы test-ов: то, что команда успела сделать, остаётся сделанным, worfy это не отменяет. Ответ говорит об этом словами.

## 5. Следующий ответ ждёт конца прежнего процесса

Code: `src/main/assistant/session/lane.ts:220-225` · key lines: 220, 221, 224, 225

```ts
      const interrupted = async (): Promise<unknown> => query.interrupt?.().then(() => ended)
      await within(wasCut ? Promise.race([ended, interrupted().catch(() => undefined)]) : ended, exitMs)
      this.current = null
    }
    query.close()
    await query.exited?.()
```

- Что делает: прерывает оборванный ответ, даёт ему 5 секунд кончиться самому, закрывает и ждёт настоящего выхода процесса.
- Почему здесь: Ticket требует, чтобы беседа шла дальше после Stop, и называет `lane.ts` среди своих файлов. Следующий Claude Code читает transcript, который пишет прежний.
- Без него: на Windows прежний процесс живёт ещё 7 секунд и пишет в тот же transcript, а команда, которую остановили, работает дальше.
- Требование: [Что делаем](../issues/558-шаги-stop-и-своя-очередь-чата.md#что-делаем)
- Риски и пробелы test-ов: test-ы идут с подставным процессом. У ожидания есть предел: процесс, который пережил SIGKILL, оставляют со строкой в log-е, и конец его transcript-а может пропасть.

## 6. Модель узнаёт, что её оборвали

Code: `src/main/assistant/session/chat.ts:337-340` · key lines: 338, 339

```ts
    // What it did stays in the transcript, unfinished: without a word the next message would have the model go on with it.
    if (last.began && last.played.end === 'dropped') this.change(talk, { cut: 'user' })
    if (last.began && last.played.end === 'timed-out') this.change(talk, { cut: 'silence' })
    return last
```

- Что делает: помечает беседу оборванной, и следующее сообщение один раз говорит об этом модели.
- Почему здесь: беседа по Ticket-у идёт дальше после Stop, а незаконченная работа остаётся в её transcript.
- Без него: на «спасибо» модель может вернуться к тому, что человек остановил.
- Требование: [Готово, когда](../issues/558-шаги-stop-и-своя-очередь-чата.md#готово-когда)
- Риски и пробелы test-ов: послушается ли модель, test не проверяет, он сверяет только текст сообщения.

## 7. Шаги пишутся сразу и без секретов

Code: `src/main/assistant/window/steps.ts:201-211` · key lines: 203, 204, 207

```ts
  add(id: string, events: readonly StepEvent[]): void {
    if (this.under?.id !== id) this.under = { id, events: [], strip: null }
    const now = events.map(keptEvent)
    this.under.events.push(...now)
    this.under.strip = null
    try {
      this.store.append(id, now)
    } catch (error) {
      // They show until worfy ends.
      this.log('[assistant] the steps of an answer in the chat were not kept', error)
    }
```

- Что делает: вырезает секреты, кладёт событие в память и дописывает в файл этого ответа.
- Почему здесь: Ticket требует, чтобы полоса оставалась после перезапуска, а секреты были скрыты. В окно и в файл попадает уже очищенное.
- Без него: после перезапуска или падения worfy над ответом пусто, а token из вывода команды виден на экране.
- Требование: [Что делаем](../issues/558-шаги-stop-и-своя-очередь-чата.md#что-делаем)
- Риски и пробелы test-ов: секрет незнакомого вида остаётся, как и в обычной Session. Файл доступен только владельцу и удаляется вместе с ответом.

## 8. Полоса та же, что в Session

Code: `src/renderer/assistant/ChatSteps.tsx:30-39` · key lines: 31, 35, 36

```ts
function partsOf({ events, first }: Pick<ChatStrip, 'events' | 'first'>, live: boolean): WorkPart[] {
  const parts = allParts(foldTranscript(events, undefined, first))
  if (live) return parts
  for (const { call } of parts) {
    if (call === undefined) continue
    call.result ??= { content: CUT_OFF, isError: true }
    if (call.subagent !== null) call.subagent.status ??= 'stopped'
  }
  return parts
}
```

- Что делает: складывает события чата тем же fold, что и Session. Вызов, который не успел ответить до конца, показывает как оборванный.
- Почему здесь: по Ticket-у компонент один на оба места, своих видов строк у чата нет.
- Без него: после Stop последний значок крутится вечно.
- Требование: [Что делаем](../issues/558-шаги-stop-и-своя-очередь-чата.md#что-делаем)
- Риски и пробелы test-ов: у ответа длиннее 600 событий первые шаги значков не имеют.

## 9. Что сознательно не меняли

- У пробуждений прежние 40 ходов, 15 минут и дневной лимит.
- Расход чата показан там же, где раньше.
- Сам компонент полосы и вид шагов в Session.

## 10. Как проверено

- Test-ы Assistant-а, transcript-а, таблиц стилей и сканеров репозитория через `node scripts/vitest-electron.mjs`: exit 0.
- Изменённые файлы с test-ами с `--repeats 9`, types, eslint, `check-feature-docs`: exit 0.
- 27 mutant-ов, все красные: одна очередь на двоих, Stop без сигнала, секреты в шагах, следующий ответ без ожидания процесса, команды на второй Machine и другие.
- Снимки семи состояний в обеих темах при 320, 440 и 900 px в headless Chrome с настоящими стилями.
- Не запускались e2e, окно приложения, gate fast, Windows и test-ы с настоящим Claude Code.

## Проверить себя

### 1. Почему тишина считается взглядами, а не разницей часов?
Ответ: Mac, который спал, не делал ответ тихим. Пока он спит, взглядов нет, и сон в счёт не попадает.
Строки: `src/main/assistant/session/silence.ts:25-31`

### 2. Почему Stop получает id ответа, а не просто «останови чат»?
Ответ: пока щелчок шёл, ответ мог кончиться, и началось следующее сообщение. С id такой щелчок ничего не обрывает.
Строки: `src/main/assistant/window/view.ts:1211-1216`

### 3. Зачем беседе пометка `cut`, если transcript и так цел?
Ответ: в transcript осталась незаконченная работа. Без пометки модель может продолжить её по следующему сообщению.
Строки: `src/main/assistant/session/chat.ts:337-340`
