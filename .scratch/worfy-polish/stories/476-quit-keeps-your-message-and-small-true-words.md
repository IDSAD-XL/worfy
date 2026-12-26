# Code story — worfy-polish 476: Выход из worfy не теряет сообщение в Schedule, и окно говорит правду

Kind: pr · Epic: worfy-polish · Ticket: 476 · PR: - · Language: ru

## 1. Что было не так

Run Schedule кончался, Session отдавалась человеку, а его сообщение на это время лежало только в памяти: выход worfy его терял. Вопрос о незаписанном Canvas стоял и после удачной записи и держал Update. Toast говорил, что выход теряет правки, хотя выход спрашивает. Отказ сохранить token показывал имя внутреннего канала.

- Требование: [Что происходит и что делаем](../issues/476-quit-keeps-your-message-and-small-true-words.md#что-происходит-и-что-делаем)

## 2. Сообщение ждёт в очереди Session, а не в памяти

Code: `src/main/schedules/run.ts:1771-1779` · key lines: 1772, 1775, 1777

```ts
      const queue = session.handOverQueue()
      if (session.state !== 'closed') session.adoptQueue({ ...queue, paused: true })
      const answer = (async () => started.giveBack())()
      // Refused, or an agent that hangs: the Session is unattended still, and the messages stay, held for "Send queued".
      const given = await within(answer, GIVE_BACK_WAIT_MS)
      // Held for this wait alone, they go now; an Interrupt of the person meanwhile holds them on.
      if (given && !queue.paused && queue.items.length > 0 && session.state !== 'closed' && session.queued().interrupted !== true) session.adoptQueue({ items: session.handOverQueue().items, paused: false })
      // An answer after the limit gives the Session back all the same; the queue is there already, once.
      await answer
```

- Что делает: сразу возвращает взятую очередь в ту же Session удержанной и ждёт ответа агента. Ответил вовремя — удержание снимается, если его не было до передачи. Отказал или молчит — сообщения остаются удержанными.
- Почему здесь: ticket называет `giveBack` в `src/main/schedules/run.ts`; очередь самой Session уже умеет и держать, и попадать в запись для следующего старта.
- Без него: до 60 с текст человека есть только в переменной функции, чат показывает пустую очередь, и выход worfy его теряет.
- Требование: [Что происходит и что делаем](../issues/476-quit-keeps-your-message-and-small-true-words.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на долю секунды чат показывает сообщение удержанным и при обычной передаче. Зависший агент — stub ответа, а не настоящий процесс.

## 3. Запись живых Session-ов берёт отданную Session

Code: `src/main/agent/live-sessions.ts:532-536` · key lines: 536

```ts
      // An unattended Session on a Session Node is a scheduled run's from its first event, before the run can mark it
      // (the registry tells this watcher before the run's own sink): never a person's record, or a restart would continue
      // it as one, and its write would replace the file of the launch before (worfy-schedules ticket 16). One the run
      // gave to a person is theirs, also while its agent has not answered that (worfy-polish ticket 476).
      const ofRun = (this.deps.scheduled ?? isRunSession)(sessionId) || (owner.kind === 'session-node' && session?.unattended === true && !isRunSessionGiven(sessionId))
```

- Что делает: Session без присмотра на Session Node по-прежнему не записывается, кроме той, которую закончившийся run отдал человеку. Сообщения Session, которая ещё принадлежит run-у, с ticket-а 478 пишутся отдельно, в `runs`.
- Почему здесь: из этой записи `continuity.ts` возвращает очередь обычной Session; бриф просит взять этот же путь и не менять `session.ts` и `continuity.ts`.
- Без него: Session остаётся без присмотра, пока агент не ответил, и после отказа или 60 с тоже; её очередь в файл не попадает.
- Требование: [Что происходит и что делаем](../issues/476-quit-keeps-your-message-and-small-true-words.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test-ы проходят весь путь от выхода до следующего старта на поддельном агенте Claude Code; Codex на этом пути отдельно не проверен.

## 4. Вопрос о Canvas закрывается после записи

Code: `src/main/quit-grace.ts:319-324` · key lines: 323

```ts
  canvasesChanged(): void {
    const { question } = this
    if (question === null || this.checking) return
    const canvases = this.deps.stillUnsaved?.() ?? []
    if (canvases.length === 0) this.answer(false)
    else this.ofCanvases(question, canvases)
```

- Что делает: когда незаписанных Canvas-ов не осталось, отвечает на вопрос «нет»: окно закрывается, выход, «Restart now» и roll back не делаются.
- Почему здесь: `QuitGrace` держит вопрос всех трёх путей; `src/main/index.ts` зовёт метод, когда `LayoutStore` говорит, что запись прошла или Project ушёл.
- Без него: вопрос стоит, пока человек не нажмёт кнопку, `idle.ts` считает worfy занятым, и через 3 часа toast винит Wave.
- Требование: [Что происходит и что делаем](../issues/476-quit-keeps-your-message-and-small-true-words.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: связь в `index.ts` проверена чтением его текста. Обновление списка в вопросе добавил ticket 478.

## 5. Причина отказа без имени канала

Code: `src/renderer/integrations/model.ts:35-38` · key lines: 37

```ts
  for (const secret of ordered) {
    const result = await invoke('integrations.setSecret', { id, part: secret.part, value: secret.value })
    if (!result.ok) return { problem: integrationReason('integrations.setSecret', result.error) }
    status = result.value.status
```

- Что делает: пропускает отказ через тот же перевод, что соседние действия окна.
- Почему здесь: ticket называет `keepSecrets`; им пользуются и Add integration, и окно ввода token-а.
- Без него: человек читает «integrations.setSecret failed: …».
- Требование: [Что происходит и что делаем](../issues/476-quit-keeps-your-message-and-small-true-words.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test есть для Add integration; второе окно зовёт ту же функцию. Другие действия экрана всё ещё показывают имя канала, это записано в «Итоге».

## 6. Что сознательно не меняли

Слова «computer asleep» у Assistant-а уже верные с ticket-а 473, поэтому там правки нет; `words.ts` только перестал повторять общую функцию. Закрывшийся вопрос не считается согласием. ADR, `session.ts` и `continuity.ts` не менялись.

- Требование: [Что происходит и что делаем](../issues/476-quit-keeps-your-message-and-small-true-words.md#что-происходит-и-что-делаем)

## 7. Как проверено

- 115 test-файлов затронутых модулей: exit 0. Изменённые test-ы с `--repeats 9`: exit 0.
- Test-ы пунктов 1, 3 и 4 были красными до исправления; пункт 2 красный, если убрать закрытие вопроса.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`: exit 0. 15 mutant-ов красные.

- Требование: [Готово, когда](../issues/476-quit-keeps-your-message-and-small-true-words.md#готово-когда)

## Проверить себя

### 1. Агент не ответил на передачу Session, и worfy закрыли через час. Почему сообщение не пропало?
Ответ: оно осталось удержанным в очереди Session, а запись живых Session-ов берёт отданную Session, хотя присмотра у неё ещё нет.
Строки: `src/main/schedules/run.ts:1772`, `src/main/agent/live-sessions.ts:536`

### 2. Человек нажал Quit, ответил на вопрос молчанием, и Canvas записался. Почему worfy не закрывается?
Ответ: закрывшийся вопрос — это «нет ответа», то есть «нет»: worfy не делает того, на что человек не согласился.
Строки: `src/main/quit-grace.ts:323`

### 3. Прерванная человеком Session отдана ему с удержанным сообщением. Почему ответ агента его не отправляет?
Ответ: удержание снимается только тогда, когда до передачи его не было.
Строки: `src/main/schedules/run.ts:1777`
