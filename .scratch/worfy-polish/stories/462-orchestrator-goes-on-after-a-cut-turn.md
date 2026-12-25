# Code story — worfy-polish 462: Продолжение Epic-а после оборванного хода: пауза, падение, Masking

Kind: pr · Epic: worfy-polish · Ticket: 462 · PR: - · Language: ru

## 1. Что было не так

После перезапуска worfy шлёт Orchestrator-у сначала сообщение об оборванном ходе, потом «continue <epic>». Первое само считалось работой, которая занимает место Epic-а. Если между ними нажимали паузу или worfy падал, «continue <epic>» не уходило, и Epic стоял.
Упрощённая версия узнавала свои сообщения по тексту. Masking этот текст меняет, а человек может набрать такой же.

- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)

## 2. Session говорит, чьё это сообщение

Code: `src/main/agent/session.ts:1294-1300` · key lines: 1298

```ts
  private deliver(message: MaskedOutgoing, after: ReadonlySet<string> = new Set()): void {
    const { text, attachments } = message
    this.sentAfter = after
    if (this.stateValue === 'error' || this.run === null || this.renewed(this.run, message)) void this.begin()
    const own = (message.own === true || message.restored === true) && message.run === undefined && message.asked !== true
    // The row shows the text as typed and the attachments by name (worfy-ui ticket 28); placeholders stay.
    this.emit({ type: 'prompt', text: text.trim() === '' ? '' : text, attachments: shownAttachments(attachments), ...(own ? { own } : {}) })
```

- Что делает: событие `prompt` несёт `own`, когда worfy продолжает работу, которая у Session уже есть. Сообщение Autopilot Run-а и отпущенное человеком через «Send queued» его не несут.
- Почему здесь: ticket просит узнавать сообщение не по строке. Через `deliver` проходит каждое сообщение на обоих Vendor-ах, и метка на нём стоит с момента отправки или постановки в очередь.
- Без него: с Masking сообщение worfy считается чужим, а такой же текст человека — своим.
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `own` видят и окна, и Linked machine, они его не используют.

## 3. Очередь, возвращённая после перезапуска, получает свою метку

Code: `src/main/agent/continuity.ts:299-300` · key lines: 299, 300

```ts
    if (text !== null) session.send(text, [], { own: true })
    if (items.length > 0) session.adoptQueue({ items: items.map((item) => ({ ...item, restored: true })), paused: queue.paused })
```

- Что делает: сообщение о ходе уже было `own`, сообщения очереди получают `restored`.
- Почему здесь: здесь worfy возвращает и то и другое. Метка `own` очереди не подходит: сообщение worfy, ход которого не начался, при смерти процесса не возвращается, а сообщение человека пропасть не должно.
- Без него: очередь, ушедшая вслед за сообщением о ходе, отнимает место у «continue <epic>».
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после второго перезапуска вся очередь снова считается возвращённой, и то, что человек дописал в неё сам, тоже: запись их не различает.

## 4. Что занимает место Wave, а что нет

Code: `src/main/agent/app-orchestrators.ts:595-607` · key lines: 596, 598, 602, 605

```ts
    if (working) {
      if (event.type !== 'prompt' && finishing.has(projectId)) return
      worked.add(projectId)
      if (event.type === 'prompt' && carriesOn(projectId, event)) {
        finishing.add(projectId)
        return
      }
      if (ledElsewhere.has(projectId)) return
      ledElsewhere.add(projectId)
      // The Wave of a restart is not its to get any more, at a later start either.
      settleHeldWave(projectId)
    }
    // Back with a person, after a Run: a queue that waited for that goes back too.
```

- Что делает: любое сообщение значит, что Orchestrator работал (`worked`): по этому решается ожидание Limits. Место Wave (`ledElsewhere`) занимает только чужое, и тогда Wave снимается и в файле, для следующего старта.
- Почему здесь: файл назван в ticket-е. Раньше на оба вопроса отвечал один `worked`, а ответы разные.
- Без него: пауза, нажатая ещё раз, или падение worfy теряет «continue <epic>». Удержанная очередь ничего не отправляет, поэтому `worked` не ставит, и ожидание Limits начинается снова.
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ход, который начался без сообщения (отчёт фоновой задачи), после первого `own` место Wave не занимает.

## 5. Исключение: слово более нового Update

Code: `src/main/agent/app-orchestrators.ts:578-581` · key lines: 580

```ts
  const carriesOn = (projectId: string, { own, text }: Extract<AgentEvent, { type: 'prompt' }>): boolean => {
    const told = waveBoundaryVersion(text)
    return own === true && (told === null || heldWaves(updateStateFile()).some((held) => held.projectId === projectId && held.version === told))
  }
```

- Что делает: «Update <version> is ready: finish this Wave…» не мешает только Wave того же Update. Слово более нового её снимает.
- Почему здесь: это тоже сообщение worfy, но оно велит новую Wave не начинать, а «continue <epic>» велит начать.
- Без него: снятие паузы запускает новую Wave прямо перед перезапуском.
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: слово из списка Masking внутри этой строки делает её неузнаваемой, тогда старое продолжение не снимается. Test-а на это нет.

## 6. Новая Wave не наследует отказ старой

Code: `src/main/agent/app-orchestrators.ts:739-744` · key lines: 741

```ts
      .then(async () => {
        // What it did before its Wave was let go is no reason to keep it from going on.
        ledElsewhere.delete(projectId)
        finishing.add(projectId)
        report(await continuity.goOn(projectId))
      })
```

- Что делает: Update отпустил Wave, и то, что человек делал раньше, её уже не держит.
- Почему здесь: прежнее условие «если в Project-е ничего не ждёт» берегло `worked` для записи об оборванном ходе. Теперь у неё своё множество, и условие только теряло новую Wave.
- Без него: человек поработал на паузе, следующий Update отпустил Wave, и после снятия паузы не уходит ничего.
- Требование: [Что происходит и что делаем](../issues/462-orchestrator-goes-on-after-a-cut-turn.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: не записаны.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/app-orchestrators-pause.test.ts test/contract/masking-unreadable.test.ts test/unit/agent-queue.test.ts --repeats 9`: exit 0. На упрощённой версии красные 10 test-ов, на базе 9.
- 18 mutant-ов красные.
- 175 test-файлов вокруг изменённых модулей, typecheck, eslint изменённых файлов: exit 0.

## Проверить себя

### 1. Почему возвращённая очередь помечена `restored`, а не `own`?
Ответ: в ней сообщения человека, поэтому она не `own`. `restored` говорит только, что сейчас их отправляет worfy. Сообщение о ходе — слово самого worfy, оно `own`.
Строки: `src/main/agent/continuity.ts:299-300`

### 2. Orchestrator ждал Limits, его удержанную очередь вернули. Почему ожидание начинается снова?
Ответ: `worked` ставят только сообщение или ход. Удержанная очередь не отправляет ничего.
Строки: `src/main/agent/app-orchestrators.ts:595-607`

### 3. На паузе пришло «Update 0.8.0 is ready…», а ждёт Wave Update-а 0.6.0. Уйдёт ли она после снятия паузы?
Ответ: нет. Её версия другая, поэтому слово нового Update занимает место Wave, и она снимается.
Строки: `src/main/agent/app-orchestrators.ts:578-581`
