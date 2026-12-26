# Code story — worfy-polish 495: Ответ человека и старт Autopilot-а с двух машин не теряются и не называют чужой Epic

Kind: pr · Epic: worfy-polish · Ticket: 495 · PR: - · Language: ru

## 1. Что было не так

Ответ, данный с одной машины, терялся из-за того, что делала другая. «Checked, include», нажатый во время старта, не доходил до нового Run-а. Новый вопрос Ticket-а читался «Sent». Отказ второго старта называл не тот Epic, который стартует. Файл Result-а с Linked machine не пришёл один раз, и окно больше не спрашивало и не говорило почему.

- Требование: [Что происходит и что делаем](../issues/495-answers-and-starts-from-two-machines.md#что-происходит-и-что-делаем)

## 2. «Checked, include» доходит до Run-а, который стартует

Code: `src/main/autopilot/run.ts:2944-2949` · key lines: 2945, 2947, 2948

```ts
  private includeInNext(projectId: string, epic: string, ticket: number): void {
    const next = this.starting.get(projectId)?.run ?? this.runs.get(projectId)
    if (next === undefined) return
    next.marks = next.marks.filter((mark) => mark.epic !== epic || mark.ticket !== ticket)
    if (next.epic === epic) next.cycle = step(next.cycle, { type: 'include', ticket }).state
  }
```

- Что делает: после записи в journal прежнего Run-а снимает метку и с Run-а, который стартует или уже пошёл, и даёт ему Ticket в следующую Wave.
- Почему здесь: ticket называет `run.ts` и требует, чтобы ответ дошёл до нового Run-а или человек прочитал отказ. Почему выбран первый путь — не записано.
- Без него: метка исчезла бы у прежнего Run-а и появилась снова у нового.
- Требование: [Что происходит и что делаем](../issues/495-answers-and-starts-from-two-machines.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если journal дописан уже после первой Wave нового Run-а, а Run остановлен раньше, чем взял Ticket в следующую, Ticket останется claimed без метки, и новый старт его не возьмёт. Хватает обычного Force stop, падение worfy не нужно. Test-а на это нет.

## 3. Отказ называет Epic, который стартует

Code: `src/main/autopilot/run.ts:1502-1503` · key lines: 1502, 1503

```ts
    const running = this.runningEpic(projectId)
    if (running !== null) throw new Error(alreadyRunning(running))
```

- Что делает: берёт Epic из старта, который идёт, а без него — из идущего Run-а.
- Почему здесь: ticket называет эту строку; то же правило у `startCheck` в этом файле.
- Без него: человек, который запускает `billing`, пока открывается `demo`, читал бы «already running (Epic billing)».
- Требование: [Что происходит и что делаем](../issues/495-answers-and-starts-from-two-machines.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сам старт с настоящей второй машины не проверялся.

## 4. Другой вопрос снимает «Sent»

Code: `src/shared/asks/asks.ts:312-317` · key lines: 314, 315

```ts
export function answerSent(sent: TicketAnswerSent | undefined, ticket: Pick<Ticket, 'state' | 'statusAt' | 'blockedReason' | 'question' | 'action'>, now: number): AskSent | null {
  if (sent === undefined) return null
  if (sent.state !== ticket.state || sent.statusAt !== (ticket.statusAt ?? null) || sent.blockedReason !== (ticket.blockedReason ?? null)) return null
  if (sent.asked !== undefined && sent.asked !== ticketAsked(ticket)) return null
  return { at: sent.at, state: now - sent.at >= ANSWER_RECORD_MS ? 'not-recorded' : 'sent' }
}
```

- Что делает: сравнивает вопрос или шаг, на который ответили, с тем, что Ticket спрашивает сейчас. Запись без этого поля сравнивается как раньше.
- Почему здесь: ticket называет `answerSent`; правило записано в Amendment ADR-0119 от 2026-12-26.
- Без него: новый вопрос до 24 часов стоял бы без поля ответа и вне «N need you».
- Требование: [Что происходит и что делаем](../issues/495-answers-and-starts-from-two-machines.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: перемена одних `Options:` при том же вопросе «Sent» не снимает.

## 5. Файл не пришёл: спросить ещё, но не без конца

Code: `src/renderer/project-panel/result-files.ts:59-64` · key lines: 59, 60, 62

```ts
  const mayCome = again && (status === 'missing' || status === 'unreachable' || status === 'ok')
  useAskAgain(mayCome && asked < FILE_RETRIES && !(status === 'ok' && reloaded) ? failure!.src : null, FILE_RETRY_MS, (answer) => {
    setAsked((count) => count + 1)
    if (answer === 'ok') setReloaded(true)
    setFailure((current) => (answer === 'ok' || current === null ? null : { ...current, status: answer }))
  })
```

- Что делает: спрашивает main о файле раз в 30 секунд, десять раз подряд, и рисует его, когда он появился. Файл больше 8 MB не спрашивается; тот, что пришёл и не рисуется, грузится ещё раз и всё, до возвращения человека в окно.
- Почему здесь: правило одно для плитки и для снимка поверх окна, а ticket называет оба файла. Повтор взят у Evidence matrix (ticket 485).
- Без него: плитка стояла бы с «Preview on the other Machine», пока её не нарисуют заново.
- Требование: [Что происходит и что делаем](../issues/495-answers-and-starts-from-two-machines.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: всё начинается заново, когда человек вернулся в окно; если он не уходил, после десяти раз плитка больше не спрашивает, а после двух коротких потерь связи остаётся с «File cannot be shown».

## 6. Что сознательно не меняли

- `continueRun`: продолженный Run держит метки сам, а встретить он может только второе продолжение того же Run-а, поэтому Epic в отказе верный. Оба случая держат test-ы, зелёные и до правки.
- Плитка этой машины: файл не загрузился — остаётся нарисованная плитка, main не спрашивают.

## 7. Как проверено

- На базе новые test-ы красные; с исправлением зелёные, по десять раз каждый (exit 0).
- Test-ы затронутых модулей и их вызывающих: contract 1375, unit 1757, exit 0. Typecheck, eslint изменённых файлов и `check-feature-docs` — exit 0.
- 20 mutant-ов до review и 6 после него, все красные. Gate fast, e2e и две настоящие машины не запускались.

## Проверить себя

### 1. Почему новому Run-у не нужна своя строка `side-effects-checked` в journal?
Ответ: journal-ы читаются по порядку, а строка есть в journal-е прежнего Run-а, который читается раньше.
Строки: `src/main/autopilot/run.ts:2937-2943`

### 2. Что будет с ответом, записанным прежней версией worfy, если у Ticket-а сменился только вопрос?
Ответ: в записи нет поля `asked`, вопрос не сравнивается, и строка остаётся «Sent», как раньше.
Строки: `src/shared/asks/asks.ts:315-316`

### 3. Почему файл, который main отдаёт, а окно не рисует, не грузится каждые 30 секунд?
Ответ: после первого повтора `reloaded` стоит, и вопросов больше нет, пока человек не вернётся в окно: иначе файл каждый раз шёл бы по связи целиком.
Строки: `src/renderer/project-panel/result-files.ts:59-62`
