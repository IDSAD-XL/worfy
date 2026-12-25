# Code story — worfy-polish 440: Integrations: ошибка одного вызова не обрывает чужие, stdio-сервер не остаётся после выхода; Fix не стирает набранное

Kind: pr · Epic: worfy-polish · Ticket: 440 · PR: - · Language: ru

## 1. Что было не так

Три места теряли чужую работу. Ответ 429 или 500 на один вызов Integration закрывал общее соединение, и вызов другой Session падал с «Connection closed», хотя сервис мог его выполнить. Выход worfy не ждал stdio-серверов. Ответ Fix заменял строку, которую человек уже набирал.

- Требование: [Что происходит и что делаем](../issues/440-integrations-shared-connection-and-quit.md#что-происходит-и-что-делаем)

## 2. Соединение забывается, а не закрывается

Code: `src/main/integrations/proxy.ts:462-465` · key lines: 464

```ts
        // The calls still running on the connection end with their own answers, not with its close: the service may have
        // run them already, and an agent told «Connection closed» would ask for the same again.
        if (failure.kind !== 'service' && failure.kind !== 'call' && !(failure.kind === 'connection' && failure.refresh === true)) this.forget(id, live)
        if (failure.kind === 'expired' && attempt === 0) continue
```

- Что делает: после сбоя вызова соединение уходит из общего списка, и следующий вызов открывает новое. Закрывается оно после последнего идущего вызова.
- Почему здесь: файл назван в ticket-е, он же называет `forget` и `retire` образцом.
- Без него: чужой идущий вызов падает, агент повторяет его, и в Jira появляются две задачи.
- Требование: [Что происходит и что делаем](../issues/440-integrations-shared-connection-and-quit.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если сеть пропала совсем, чужой вызов ждёт своего предела в 10 минут, а не падает вместе с первым. Так уже было при отказе входа.

## 3. Чьи процессы добиваются

Code: `src/main/integrations/end-servers.ts:84-106` · key lines: 88, 90, 95, 92

```ts
export async function endServers(servers: readonly ChildProcess[], close: () => void, graceMs = END_GRACE_MS, list = listing): Promise<void> {
  const windows = process.platform === 'win32'
  const running = servers.filter(isRunning)
  const tree = windows || running.length === 0 ? [] : treeOf(await list(), running.flatMap((server) => server.pid ?? []))
  close()
  const gone = (): boolean => !running.some(isRunning) && !tree.some((each) => isThere(each.pid))
  if (await until(gone, graceMs)) return
  if (windows) {
    for (const server of running.filter(isRunning)) killTree(server)
  } else {
    const now = await list()
    const left = tree.filter((each) => now.some((other) => other.pid === each.pid && other.started === each.started))
    for (const { pid } of treeOf(now, left.map((each) => each.pid))) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // It ended meanwhile.
      }
    }
    // Also when `ps` answered nothing: the server itself is known without it.
    for (const server of running.filter(isRunning)) server.kill('SIGKILL')
  }
  if (!(await until(gone, KILLED_MS))) console.warn('[integrations] a stdio server, or a process it started, may be left running')
```

- Что делает: снимает список процессов под серверами, закрывает их stdin, ждёт и убивает оставшихся. На Windows дерево живого сервера убирает `taskkill /T`.
- Почему здесь: новый файл рядом с proxy; ticket просит добивать только свои процессы вместе с их детьми и на Windows тоже.
- Без него: сервер, который держит браузер или порт, остаётся после каждого Quit и «Restart now».
- Требование: [Что происходит и что делаем](../issues/440-integrations-shared-connection-and-quit.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ветка Windows проверяется только в CI. Процесс, чей сервер закончился ещё до выхода, не находится. Если `ps` не ответил, убивается только сам сервер.

## 4. Выход держится, пока серверы не закончатся

Code: `src/main/ipc/integrations.ts:735-752` · key lines: 739, 746, 748

```ts
export function endIntegrationsOnQuit(app: QuitApp, end: () => Promise<void> | undefined = endIntegrationConnections): void {
  let ending: Promise<void> | undefined
  let done = false
  app.on('will-quit', (event) => {
    if (done) return
    ending ??= end()
      ?.catch((error: unknown) => console.warn('[integrations] ending the stdio servers failed', error instanceof Error ? error.name : 'an error'))
      .then(() => {
        done = true
      })
    if (ending === undefined) return
    event.preventDefault()
    // On a later turn of the event loop: Electron ignores app.quit() until its `will-quit` dispatch has returned.
    void ending.then(() => setTimeout(() => app.quit(), 0))
  })
}

endIntegrationsOnQuit(app)
```

- Что делает: держит каждый `will-quit`, пока идёт ожидание, потом выходит снова. Без stdio-серверов выход не держится.
- Почему здесь: файл назван в ticket-е. Приём тот же, что у связи с другими машинами (`stopLinkOnQuit`).
- Без него: таймеры MCP SDK не успевают сработать, приложение уходит раньше.
- Требование: [Что происходит и что делаем](../issues/440-integrations-shared-connection-and-quit.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: выход Electron в test-е изображает модель, настоящее окно не запускалось.

## 5. Строку охраняет zsh

Code: `src/main/terminal/zsh/rc.d/50-fix.zsh:40-58` · key lines: 43, 44, 54

```zsh
_worfy_fix_line_changed() {
  builtin emulate -L zsh
  (( __worfy_fix_id && ! __worfy_fix_changed )) && [[ $BUFFER != "$__worfy_fix_line" ]] || builtin return 0
  __worfy_fix_changed=1
  _worfy_assist_send cancel $__worfy_fix_id
  builtin return 0
}
__worfy_assist_line_hooks+=(_worfy_fix_line_changed)

# fixed <id>. An id not known here: no `fix` of it got through, so nobody knows the line the button was
# pressed on, and only an empty one has nothing to lose.
_worfy_assist_on_fixed() {
  builtin emulate -L zsh
  if [[ $1 == <1-> ]] && (( $1 == __worfy_fix_id )); then
    [[ $BUFFER == "$__worfy_fix_line" ]] && (( ! __worfy_fix_changed )) && __worfy_fix_drop=0 || __worfy_fix_drop=1
  else
    [[ -z $BUFFER ]] && __worfy_fix_drop=0 || __worfy_fix_drop=1
  fi
  __worfy_fix_id=0 __worfy_fix_line=''
```

- Что делает: когда строка изменилась после нажатия Fix, посылает main номер отменённого запроса. Ответ, который разминулся с отменой, помечает к отбрасыванию.
- Почему здесь: ticket называет папку `rc.d/` и защиту в `40-command-request.zsh`. Строку видит только zsh.
- Без него: через полминуты набранная команда заменяется ответом, а Enter в этот миг запускает не то, что набрано.
- Требование: [Что происходит и что делаем](../issues/440-integrations-shared-connection-and-quit.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в редком случае, когда ответ и отмена разминулись, кнопка Fix уходит, хотя ответ не вставлен. Человек видит серую заметку в строке.

## 6. Как main узнаёт об отмене

Code: `src/main/terminal-ai/fix.ts:104-115` · key lines: 106, 112

```ts
  const { id } = context
  // While the link is closed for a moment nothing goes: the channel says it again after the shell's next hello.
  context.push(terminal, { type: 'fix', id })
  const answer = await (await context.assist()).request('fix', input, signal)
  if (!answer.ok) return { ok: false, message: refusalText(answer) ?? FIX_CANCELLED }
  // A new command started meanwhile, or the caller gave up: the answer is for a line that is gone.
  if (signal?.aborted === true || context.failed.get(terminal) !== failed) return { ok: false, message: FIX_CANCELLED }
  // The command lands in the line; Enter stays the user's.
  context.push(terminal, { type: 'fixed', id })
  if (!context.push(terminal, { type: 'insert', text: answer.command })) return { ok: false, message: 'The shell is gone' }
  context.failed.done(terminal, failed)
  return { ok: true }
```

- Что делает: сообщает shell-у о нажатии и помечает следующий `insert` как ответ на него. Отмена приходит через `ShellLink.onFixCancel` и обрывает запрос.
- Почему здесь: файл назван в ticket-е. Новые сообщения в `protocol.ts` и `shell-link.ts` разрешил Orchestrator.
- Без него: shell не отличил бы ответ Fix от вставки панели ⌘I, которая заменяет строку намеренно.
- Требование: [Что происходит и что делаем](../issues/440-integrations-shared-connection-and-quit.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: старый zsh незнакомые сообщения отбрасывает и работает как раньше; это проверено на zsh без новых обработчиков.

## 7. Что сознательно не меняли

Соединение после HTTP-ошибки не используется дальше: сервис, потерявший session, может отвечать 400 на каждый запрос. Повтор после 404 остался: такой вызов сервис не выполнял. Remove Integration-а процессы не добивает.

- Требование: [Что происходит и что делаем](../issues/440-integrations-shared-connection-and-quit.md#что-происходит-и-что-делаем)

## 8. Как проверено

- На базовом коммите красные: 6 test-ов соединения, test выхода и test Fix.
- `node scripts/vitest-electron.mjs` на новых и изменённых test-ах с `--repeats 9`: exit 0.
- `node scripts/vitest-electron.mjs` на 30 файлах test-ов Integrations, терминала и Terminal AI: зелёные. Один test Fix под нагрузкой ждал лишней записи в журнале, исправлен.
- `pnpm typecheck`: exit 0; `eslint` на изменённых файлах: exit 0. 27 mutant-ов красные.
- После review добавлены: строка, выбранная в открытом widget-е (fzf), считается изменением, и test-ы на порядок сообщений, закрытие старого соединения и выбор процессов.

- Требование: [Готово, когда](../issues/440-integrations-shared-connection-and-quit.md#готово-когда)

## Проверить себя

### 1. Почему после ответа 500 соединение не оставляют открытым, если чужие вызовы на нём живы?
Ответ: следующий вызов должен открыть новое: сервис мог потерять session. Старое доживает только ради идущих вызовов.
Строки: `src/main/integrations/proxy.ts:462-464`

### 2. Зачем список процессов снимают до закрытия stdin?
Ответ: когда сервер закончится, его дети перейдут к pid 1, и связь с ним пропадёт.
Строки: `src/main/integrations/end-servers.ts:87-88`

### 3. Что будет, если ответ Fix уже отправлен, а человек только что нажал клавишу?
Ответ: zsh видит, что строка другая, и следующий `insert` не берёт.
Строки: `src/main/terminal/zsh/rc.d/50-fix.zsh:51-54`
