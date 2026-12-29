# Code story — worfy-polish 581: Сообщения, вернувшиеся после Close: порядок, причина, файлы

Kind: pr · Epic: worfy-polish · Ticket: 581 · PR: - · Language: ru

## 1. Что было не так

Ticket 568 научил Close возвращать сообщения очереди в поле. В редких случаях человек видел не всё: на маленьком Node поле закрывало
причину «May have been sent»; короткое сообщение, равное абзацу длинного, пропадало; после перезагрузки окна порядок менялся;
строка «Attached files» оставалась рядом с chip-ом; потерянный ответ при неизвестной очереди ничего не говорил; смена аккаунта Project-а
теряла очередь; «Process gate queue» после перезапуска можно было отправить второй раз.

- Требование: [Что делаем](../issues/581-сообщения-после-close-мелочи.md#что-делаем)

## 2. Причина стоит над полем, и поле уступает ей место

Code: `src/renderer/canvas/nodes/SessionNode.tsx:939-944` · key lines: 941, 941

```tsx
      {/* Before the files and the field, which give way to it: a person reads why before they send the same again (ticket 581). */}
      {problems.length > 0 ? (
        <div className="nowheel" style={{ ...styles.error, ...styles.reason }} role="alert" title={problems.join('\n')} data-testid="session-node-error">
          {problems.join('\n')}
        </div>
      ) : null}
```

- Что делает: выводит причину своей строкой перед файлами и полем. Её стиль отдаёт место последним: сначала до одной строки ужимается поле, потом chip-ы.
- Почему здесь: ticket называет этот файл; порядок «причина первой, поле до строки» взят из него же.
- Без него: при трёх строках в поле или сообщении рядом «May have been sent» не видно, и человек отправляет то же второй раз.
- Требование: [Что делаем, п. 1](../issues/581-сообщения-после-close-мелочи.md#что-делаем)
- Риски и пробелы test-ов: jsdom не считает высоту: test держит место и стили, а высоты проверены снимками 300×120 и 240×140 в обеих темах. При причине, сообщении рядом и файлах сразу вместо chip-ов рядом с Send стоит «1 file».

## 3. Сообщение узнаётся по записи, а не по тексту

Code: `src/renderer/session/drafts.ts:549-565` · key lines: 551, 554, 562

```ts
export function returnQueue(key: string, messages: readonly ReturnedToField[], lost = false): void {
  const queued = messages.map(({ text, chips }) => ({ text: lineFeeds(text), chips }))
  const back = backAlready(key, queued)
  for (const [index, one] of queued.entries()) {
    const there = back.get(one)
    if (there?.message !== undefined) replaceBack(there.key, there.message, one.text)
    const { chips } = one
    const text = there === undefined ? one.text : ''
    if (text === '' && chips.length === 0) continue
    const to = there?.key ?? whereBack(key, text, false).key
    // It was sent before the next ones: with one of them back already, it goes before that one.
    const next = queued.slice(index + 1).map((each) => back.get(each)).find((each) => each?.key === to && each.message !== undefined)?.message
    const turn = next === undefined ? (turns += 1) : next.turn - 0.5
    giveBack({ key: hasRoom(to, text, chips) ? to : nextApart(key), text: text !== '' }, { text, chips, turn, lost, earlier: undefined })
  }
  // main has them no more: the storage does before the window may go.
  flushDrafts()
```

- Что делает: `backAlready` находит, что уже вернулось, по записи о местах сообщений рядом с черновиком. `replaceBack` убирает из текста строку «Attached files», когда пришёл сам файл. Остальное `giveBack` ставит по номеру, и этот номер переживает перезагрузку окна; сообщение, за которым уже стоит следующее из очереди, встаёт перед ним.
- Почему здесь: ticket называет `returnQueue`; черновик и пометка «May have been sent» уже живут в этом файле.
- Без него: сообщение, равное абзацу другого, сочтётся вернувшимся и пропадёт, а после перезагрузки третье встанет перед первым.
- Требование: [Что делаем, п. 2](../issues/581-сообщения-после-close-мелочи.md#что-делаем)
- Риски и пробелы test-ов: у черновика старой версии записи нет, он читается по тексту, длинные сообщения первыми. Если человек правил вернувшийся текст, он сравнивается так же.

## 4. Неизвестная очередь не молчит

Code: `src/renderer/session/drafts.ts:578-584` · key lines: 581, 582

```ts
export function queueClosed(key: string, { queue }: ClosingSession, told: readonly ReturnedMessage[] | undefined, lost: boolean): void {
  const chipsOf = ({ attachments }: ReturnedMessage) => attachments.map(({ attachment, ref }) => chipOf({ attachment, ref }))
  returnQueue(key, told?.map((message) => ({ text: message.text, chips: chipsOf(message) })) ?? personsQueued(queue).map(({ text }) => ({ text, chips: [] })), lost)
  if (told !== undefined || queue !== null) return
  queueLost.add(key)
  changed(key)
  flushDrafts()
```

- Что делает: один ответ на закрытие для Session Node и для смены аккаунта: вернуть то, что дал main, иначе то, что видело окно, а если окно очереди не знало, записать, что сообщения могли пропасть.
- Почему здесь: ticket требует сказать это под полем и вернуть очередь при смене аккаунта «тем же путём, что и Close»; путь один, поэтому и функция одна.
- Без него: поле осталось бы пустым без слова, когда Close нажат раньше ответа `agent.controls` и link потерял ответ.
- Требование: [Что делаем, п. 4](../issues/581-сообщения-после-close-мелочи.md#что-делаем)
- Риски и пробелы test-ов: строка уходит только со следующей отправкой: окно не может узнать, не была ли Session закрыта и продолжена под тем же id. Поэтому она остаётся и тогда, когда Close до main не дошёл.

## 5. Очереди снимаются все или ни одной

Code: `src/main/agent/returned-queue.ts:32-38` · key lines: 33, 37

```ts
export function takeQueues(sessions: readonly Session[], take: TakeQueue): ReturnedMessage[][] {
  const taken = sessions.map((session) => ({ session, queue: session.handOverQueue() }))
  try {
    return taken.map(({ session, queue }) => take(session, personsOf(queue.items)))
  } catch (error) {
    for (const { session, queue } of taken) session.adoptQueue(queue)
    throw error
```

- Что делает: снимает очереди всех останавливаемых Session-ов; если хотя бы одну нельзя показать вызвавшему, все возвращаются на место.
- Почему здесь: код вынесен из `node-sessions.ts`, где он работал для одной Session: смена аккаунта останавливает несколько.
- Без него: отказ на второй Session оставил бы первую без очереди.
- Требование: [Что делаем, п. 5](../issues/581-сообщения-после-close-мелочи.md#что-делаем)
- Риски и пробелы test-ов: проверено на настоящем registry с поддельным агентом и через канал Linked machine.

## 6. Смена аккаунта отказывает, если сообщения некому вернуть

Code: `src/main/projects/accounts.ts:176-187` · key lines: 177, 181, 186

```ts
    for (const { name, node, waiting = 0 } of running) {
      const refusal = take === undefined || node === undefined ? queueRefusal({ personsWaiting: waiting }) : null
      if (refusal !== null) throw new Error(`${name}: ${refusal}`)
    }
    if (running.length > 0) {
      const { returned, ended } = sessions.close(
        running.map((session) => session.sessionId),
        take,
      )
      const ending = this.waitFor(project.id, ended)
      if (take !== undefined) return { status: 'stopped', returned }
      await ending
```

- Что делает: до остановки смотрит, есть ли у каждой Session с сообщениями человека тот, кто их заберёт, и поле, куда их вернуть. Потом закрывает Session-ы и отдаёт сообщения сразу, ответом `stopped`, не ожидая их завершения. Аккаунт пишет второй вызов окна: он сначала ждёт `ending`.
- Почему здесь: ticket называет `src/main/projects/accounts.ts`; тот же отказ (`queueRefusal`) уже даёт Close.
- Без него: старое окно или Assistant остановили бы Orchestrator-а, и его очередь пропала бы. А ответ после завершения Session-ов держал бы сообщения только в незаконченном вызове до десяти секунд: Quit или закрытое окно потеряли бы их.
- Требование: [Что делаем, п. 5](../issues/581-сообщения-после-close-мелочи.md#что-делаем)
- Риски и пробелы test-ов: Linked machine со старой сборкой Node-ов не называет, поэтому с ней очередь теряется, как раньше. Отметка «Run wave» у возвращённого текста не сохраняется.

## 7. «Process gate queue» узнаётся по отметке

Code: `src/main/actions/sent-waves.ts:137-140` · key lines: 140

```ts
  private returned(sessionId: string, text: string, epic: string): void {
    const projectId = this.deps.projectOf(sessionId)
    if (projectId === undefined || this.waves.has(JSON.stringify([projectId, epic]))) return
    this.sent(projectId, epic, text, 'sent', epic === GATE_QUEUE ? { ownTurn: true } : { binds: true })
```

- Что делает: сообщение с отметкой `gateQueue`, о клике на которое worfy не помнит, снова считается идущим, но без Binding: Epic-а у него нет.
- Почему здесь: этот метод уже делает то же для Run wave; ticket требует «как Run wave».
- Без него: после перезапуска второй клик отправил бы шаблон ещё раз.
- Требование: [Что делаем, п. 6](../issues/581-сообщения-после-close-мелочи.md#что-делаем)
- Риски и пробелы test-ов: проверено на поддельном агенте; старая сборка поле пропускает и ведёт себя по-прежнему.

## 8. Что сознательно не меняли

Закрытия, которые делает сам worfy (Autopilot, Schedules, Remove project, Quit), вопросов не задают, как и прежде. Выбор «Send as is» у
возвращённого сообщения не сохраняется, как и в ticket-е 568.

## 9. Как проверено

Test на каждый из семи случаев был красным на прежнем коде и зелёный с исправлением. Новые правила ломали по одному: каждый раз
соответствующий test становился красным. `types.sh` и eslint по изменённым файлам — exit 0. Изменённые test-ы прошли по отдельности с
`--repeats 9`. Маленький Node снят до и после в обеих темах из HTML этих же компонентов. Настоящее окно и e2e не запускались.

## Проверить себя

1. Link потерял ответ на Close, в очереди были «сделай тесты» и длинное сообщение с таким же абзацем. Почему второй Close вернёт оба?
   - Ответ: рядом с черновиком записано, где стоит каждое вернувшееся сообщение. Абзац длинного лежит внутри его места и за короткое не
     принимается.
   - Строки: `src/renderer/session/drafts.ts:549-565`
2. Assistant просит сменить аккаунт, а в очереди Orchestrator-а ждут два сообщения. Что произойдёт?
   - Ответ: смена отклонится до остановки, потому что Assistant сообщений не забирает. Ни одна Session не остановится.
   - Строки: `src/main/projects/accounts.ts:176-187`
3. worfy перезапустился, пока «Process gate queue» ждал в очереди. Почему второй клик отклонится и почему Binding не появится?
   - Ответ: отметку несёт само сообщение, и по ней оно снова считается идущим; Epic-а у него нет, поэтому привязывать нечего.
   - Строки: `src/main/actions/sent-waves.ts:137-140`
