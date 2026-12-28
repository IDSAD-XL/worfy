# Code story — worfy-polish 568: Новая Orchestrator Session не теряет сообщения очереди, и остатки 539

Kind: pr · Epic: worfy-polish · Ticket: 568 · PR: - · Language: ru

## 1. Что было не так

Сообщение, отправленное во время turn-а, ждёт в очереди Session. «New Orchestrator Session» и Close закрывали Session вместе с
этой очередью, и текст человека пропадал без слова. Рядом четыре остатка ticket-а 539: Wave из очереди после перезапуска
оставалась без Binding, вид Session не говорил, почему она не стартовала, `/clear` первым сообщением после Resume записывал прежнюю
стоимость второй раз, а вопрос о закрытии не помещался на маленьком Node.

- Требование: [Что делаем](../issues/568-новая-orchestrator-session-бережёт-очередь.md#что-делаем)

## 2. Новая Orchestrator Session забирает очередь прежней

Code: `src/main/agent/orchestrator.ts:451-467` · key lines: 455, 467

```ts
    const old = entry.run
    if (old) {
      // Kept aside before the close, so a quit, or a new Session that does not start, loses none of it.
      const queue = old.session?.handOverQueue() ?? { items: [], paused: false }
      this.keep(entry, { ...queue, items: personsOf(queue.items) })
      old.current = false
      old.session?.close()
    }
    // A new session is a start of the Orchestrator: it runs on the Project's Vendor and account as they are now. On
    // another Vendor or account the Node keeps the old session until the new one's first init.
    if (this.take(entry)) {
      this.letGo(entry)
      this.leaveSession(entry)
    } else this.forgetSession(entry)
    this.launch(entry, undefined, { model: null, statusBlock: null })
    const next = entry.run?.session ?? null
    if (next !== null) this.giveKept(entry, next)
```

- Что делает: до закрытия прежней Session её очередь откладывается (`keep`), из неё остаются только сообщения человека, а новая
  Session получает их придержанными (`giveKept`).
- Почему здесь: ticket называет это место; `keep` и `giveKept` уже передают очередь при запуске Autopilot и пишут её в запись на
  диске, поэтому второго хранилища нет.
- Без него: очередь закрылась бы вместе с Session. Если бы её откладывали после закрытия, выход из worfy между двумя шагами терял
  бы её.
- Требование: [Что делаем, п. 1](../issues/568-новая-orchestrator-session-бережёт-очередь.md#что-делаем)
- Риски и пробелы test-ов: порядок, вложения, Masking, неудачный старт и перезапуск проверены на поддельном агенте; с настоящими
  Claude Code и Codex не запускалось.

## 3. Close отдаёт очередь тому, кто её забирает

Code: `src/main/agent/node-sessions.ts:723-729` · key lines: 726, 728

```ts
  private takeWaiting(session: Session, take: (session: Session, waiting: QueueEntry[]) => ReturnedMessage[]): ReturnedMessage[] {
    const queue = session.handOverQueue()
    try {
      return take(session, personsOf(queue.items))
    } catch (error) {
      session.adoptQueue(queue)
      throw error
```

- Что делает: снимает очередь с Session и отдаёт сообщения человека вызвавшему. Если тот не может их показать, очередь
  возвращается на место, а Session не закрывается.
- Почему здесь: `close` этого класса — единственный путь закрытия Session Node; ticket требует вернуть текст в поле ввода.
- Без него: ошибка при подготовке ответа, например для Linked machine, оставила бы очередь снятой, и сообщения пропали бы.
- Требование: [Что делаем, п. 1](../issues/568-новая-orchestrator-session-бережёт-очередь.md#что-делаем)
- Риски и пробелы test-ов: возврат проверен в `session-close.test.ts`. Если link потеряет сам ответ, работает следующий шаг.

## 4. Сообщения возвращаются в поле Node-а, и ни одно не пропадает

Code: `src/renderer/session/drafts.ts:415-427` · key lines: 419, 424, 427

```ts
export function returnQueue(key: string, messages: readonly ReturnedToField[], lost = false): void {
  const queued = messages.map(({ text, chips }) => ({ text: lineFeeds(text), chips }))
  const back = new Map(queued.filter(({ text }) => text !== '').map(({ text }) => [text, backAlready(key, text)]))
  for (const { text: whole, chips } of queued) {
    const there = back.get(whole)?.shift()
    const text = there === undefined ? whole : ''
    if (text === '' && chips.length === 0) continue
    turns += 1
    const to = there ?? whereBack(key, text, false).key
    giveBack({ key: hasRoom(to, text, chips) ? to : nextApart(key), text: text !== '' }, { text, chips, turn: turns, lost, earlier: undefined })
  }
  // main has them no more: the storage does before the window may go.
  flushDrafts()
```

- Что делает: ставит сообщения перед набранным текстом в их порядке. Команда и сообщение, тексту или файлам которого в поле нет
  места, ждут рядом. Текст, который уже вернул прошлый Close с потерянным ответом, второй раз не ставится, а его файлы ставятся.
- Почему здесь: черновик поля живёт в этом файле, и отклонённые сообщения возвращаются через ту же `giveBack`.
- Без него: команда склеилась бы с соседним текстом, а второе нажатие Close при плохом link-е удвоило бы текст.
- Требование: [Что делаем, п. 1](../issues/568-новая-orchestrator-session-бережёт-очередь.md#что-делаем)
- Риски и пробелы test-ов: выбор «Send as is» не возвращается, значение остаётся placeholder-ом. Это записано в
  `docs/features/sessions.md`.

## 5. Wave узнаётся по отметке, а не по памяти о клике

Code: `src/main/actions/sent-waves.ts:128-131` · key lines: 130, 131

```ts
  private returned(sessionId: string, text: string, epic: string): void {
    const projectId = this.deps.projectOf(sessionId)
    if (projectId === undefined || this.waves.has(JSON.stringify([projectId, epic]))) return
    this.sent(projectId, epic, text, 'sent', { binds: true })
```

- Что делает: когда Orchestrator берёт из очереди сообщение с отметкой `wave`, а worfy о клике не помнит, Wave снова считается
  идущей, и её разговор получает Binding.
- Почему здесь: ticket называет `launch.ts` и `sent-waves.ts`. Отметку несёт само сообщение, потому что очередь уже переживает
  перезапуск.
- Без него: после перезапуска Wave шла бы без Binding, и второй клик отправил бы её ещё раз.
- Требование: [Что делаем, п. 2](../issues/568-новая-orchestrator-session-бережёт-очередь.md#что-делаем)
- Риски и пробелы test-ов: отметки «Process gate queue» после перезапуска нет.

## 6. `/clear` первым сообщением после Resume не удваивает стоимость

Code: `src/main/agent/session-states.ts:352-360` · key lines: 358

```ts
        // A temporary id is no conversation of its own: its lines are of the process, and go to the one it begins. The process
        // restored the total of the one it was to resume, `after`, whose file has it (worfy-polish ticket 568).
        if (event.newConversation === true && !event.from.startsWith('pending-')) {
          this.begins(sessionId, event.from, from, at)
          return
        }
        if (event.after !== undefined) this.kept.set(sessionId, { ...(from ?? this.keptOf(sessionId)), after: [event.after, ...(from?.after ?? [])] })
        else if (from !== undefined) this.kept.set(sessionId, from)
        this.queue(() => this.move(event.from, sessionId))
```

- Что делает: событие `renamed` называет разговор, который процесс должен был продолжить (`after`), и прежняя сумма берётся из его
  файла.
- Почему здесь: ticket называет `session-states.ts`; сумма процесса идёт дальше через `/clear`.
- Без него: новый разговор не знал бы прежней суммы и записал бы её всю как свою.
- Требование: [Что делаем, п. 4](../issues/568-новая-orchestrator-session-бережёт-очередь.md#что-делаем)
- Риски и пробелы test-ов: порядок событий взят из fixture поддельного агента; запись настоящего агента не сверялась.

## 7. Что сознательно не меняли

Смена аккаунта Project-а закрывает Orchestrator-а и о его очереди не говорит: этого пути в ticket-е нет. Закрытия, которые делает сам
worfy (Autopilot, Schedules, Remove project, Quit), вопросов не задают, как и прежде.

## 8. Как проверено

Каждую часть исправления убирали по одной: соответствующий test становился красным, с ней — exit 0. `types.sh` и eslint по
изменённым файлам — exit 0. Изменённые test-ы прошли по отдельности с `--repeats 9`. Вопрос на Node 240×140 и 240×120, поле с
возвращёнными сообщениями (300×120 и 240×140) и строка «did not start» сняты в обеих темах из HTML этих же компонентов. Настоящее окно и e2e не
запускались.

## Проверить себя

1. Почему новая Orchestrator Session получает сообщения придержанными, а не отправляет их сразу?
   - Ответ: они написаны для прежнего разговора, которого новая Session не знает, поэтому решает человек. Очередь для этого
     откладывается до закрытия прежней Session.
   - Строки: `src/main/agent/orchestrator.ts:451-467`
2. Link потерял ответ на Close, и человек нажал Close ещё раз. Почему сообщение не встанет в поле дважды?
   - Ответ: `backAlready` находит его в поле или рядом с пометкой «May have been sent» и считает, сколько раз он там стоит; столько
     же раз он пропускается.
   - Строки: `src/renderer/session/drafts.ts:415-427`
3. worfy перезапустился, пока Wave ждала в очереди. Откуда известно, какому Epic-у она принадлежит?
   - Ответ: Epic несёт само сообщение, и по нему Wave регистрируется в начале её turn-а.
   - Строки: `src/main/actions/sent-waves.ts:128-131`
