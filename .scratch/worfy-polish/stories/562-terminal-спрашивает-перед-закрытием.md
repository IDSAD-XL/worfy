# Code story — worfy-polish 562: Terminal спрашивает перед закрытием, когда в нём идёт команда

Kind: pr · Epic: worfy-polish · Ticket: 562 · PR: - · Language: ru

## 1. Что было не так

Закрыть Terminal или нажать ⌘Z после его создания значило завершить shell вместе с командой: dev server, миграцией, ssh. worfy не спрашивал.

- Требование: [Что делаем](../issues/562-terminal-спрашивает-перед-закрытием.md#что-делаем)

## 2. Main отвечает, идёт ли команда

Code: `src/main/terminal/pty.ts:531-536` · key lines: 532, 533, 536

```ts
  private async look({ pty, shell, tracker, startedBy, hangup }: Terminal): Promise<RunningCommand> {
    if (tracker !== null && tracker.running !== null) return { state: 'running', command: tracker.running.command }
    if (this.platform === 'win32') return (this.options.commandUnder ?? ((under: StartedShell) => commandUnderWindows(under)))({ pid: pty.pid, startedBy, hangup })
    const processes = this.options.processes ?? listProcesses
    if (tracker?.state.awaitingInput !== true) return commandInShell(await processes(), { pid: pty.pid, name: shell })
    return tracker.jobs.length === 0 ? { state: 'idle', command: null } : jobAmong(await processes(), tracker.jobs)
```

- Что делает: выбирает источник ответа: для zsh с integration её собственные сообщения, для Windows helper, для остальных список процессов. Ошибка любого из них наверху становится ответом «узнать нельзя».
- Почему здесь: ticket требует, чтобы решал main, и называет источник для каждого shell-а.
- Без него: окну не у кого спросить: оно не видит ни процессов, ни состояния shell-а.
- Требование: [Что делаем](../issues/562-terminal-спрашивает-перед-закрытием.md#что-делаем)
- Риски и пробелы test-ов: helper Windows проверяет только CI. Команду, которую shell кроме zsh выполняет сам, без процесса, список не показывает.

## 3. bash: чья группа процессов держит терминал

Code: `src/main/terminal/running-command.ts:64-72` · key lines: 64, 71

```ts
  if (shell.tpgid > 0 && shell.tpgid !== shell.pgid) {
    const group = rows.filter((row) => row.pgid === shell.tpgid)
    const first = group.find((row) => row.pid === row.pgid) ?? group[0]
    if (first !== undefined) return { state: 'running', command: first.args }
  }
  // `exec ssh host`: the program took the place of the shell.
  if (!isShell(shell.args, name)) return { state: 'running', command: shell.args }
  const job = rows.find((row) => row.ppid === pid && row.pgid !== shell.pgid && row.tty === shell.tty)
  return job === undefined ? IDLE : { state: 'background', command: job.args }
```

- Что делает: если терминал держит чужая группа процессов, это идущая команда. Процесс под shell-ом в своей группе на том же терминале — команда в фоне.
- Почему здесь: ticket предлагал сравнить имя процесса с shell-ом; группа отличает и `bash script.sh`, у которого имя то же.
- Без него: script на bash выглядел бы как пустой prompt, и Terminal закрылся бы вместе с ним.
- Требование: [Что делаем](../issues/562-terminal-спрашивает-перед-закрытием.md#что-делаем)
- Риски и пробелы test-ов: между fork и exec у процесса в фоне ещё имя shell-а: состояние верное, а в окне на мгновение другое имя.

## 4. zsh называет свои job-ы

Code: `src/main/terminal/zsh/integration.zsh:85-92` · key lines: 87, 92

```zsh
  for state in "${(@v)jobstates}"; do
    for part in "${(@s.:.)state}"; do
      [[ $part == <->=* ]] && pids+=("${part%%=*}")
    done
  done
  [[ ${(j:,:)pids} == "$__worfy_jobs" ]] && builtin return 0
  __worfy_jobs=${(j:,:)pids}
  __worfy_osc "P;Jobs=$__worfy_jobs"
```

- Что делает: в prompt-е собирает pid-ы фоновых и остановленных job-ов и печатает их, только если список изменился.
- Почему здесь: ticket просит считать `cmd &`, если это дёшево: здесь это несколько строк без нового процесса.
- Без него: `pnpm dev &` исчезал бы вместе с Terminal без вопроса.
- Требование: [Что делаем](../issues/562-terminal-спрашивает-перед-закрытием.md#что-делаем)
- Риски и пробелы test-ов: job, отпущенный через `&!` или `disown`, в список не входит. Job, который закончился в prompt-е, отсеивает main по списку процессов.

## 5. Вопрос и предел в 1 секунду

Code: `src/renderer/canvas/close-question.ts:74-85` · key lines: 75, 76, 78

```ts
  const mine = turn
  const looks = await Promise.all(nodeIds.map(async (nodeId) => ({ nodeId, ...(await lookAt(projectId, nodeId)) })))
  if (mine !== turn) return 'keep'
  const busy = looks.filter(({ state }) => state !== 'idle')
  if (busy.length === 0) return 'close'
  return new Promise((resolve) => {
    const answer = (given: CloseAnswer) => {
      if (useCloseQuestion.getState().question === question) useCloseQuestion.setState({ question: null })
      resolve(given)
    }
    const question: CloseQuestionView = { projectId, way, busy, answer }
    useCloseQuestion.setState({ question })
```

- Что делает: спрашивает main о каждом Terminal. Ничего не идёт — ответ «close» сразу. Иначе показывает одно окно на все и ждёт человека.
- Почему здесь: через эту функцию идут кнопка, Delete, ⌘Z и ⇧⌘Z, поэтому правило у них одно.
- Без него: каждый жест спрашивал бы по-своему, а вопрос о прошлом Project мог бы всплыть на новом Canvas.
- Требование: [Что делаем](../issues/562-terminal-спрашивает-перед-закрытием.md#что-делаем)
- Риски и пробелы test-ов: предел стоит в `lookAt` рядом: main молчит дольше секунды, и это «узнать нельзя». На медленной машине вопрос возможен и в пустом prompt-е.

## 6. Шаг истории остаётся после «Keep it»

Code: `src/renderer/canvas/history.ts:236-244` · key lines: 237, 238, 242

```ts
      const closes = step.stale?.() === true ? [] : (step.closes?.(direction) ?? [])
      if (closes.length > 0 && !(await this.mayClose(closes, direction))) {
        this.kept += 1
        return false
      }
      // Read again: a change that ended while the person was asked may stand above the step, or have dropped it.
      const at = stack().lastIndexOf(step)
      if (at === -1) return false
      stack().splice(at, 1)
```

- Что делает: сначала спрашивает и только потом снимает шаг со стека. Отказ оставляет шаг и отменяет нажатия, сделанные до него.
- Почему здесь: ticket требует, чтобы следующий ⌘Z спросил опять, а ⌘Z других шагов не сломался.
- Без него: «Keep it» терял бы шаг, а второе быстрое ⌘Z сразу задавало бы тот же вопрос снова.
- Требование: [Что делаем](../issues/562-terminal-спрашивает-перед-закрытием.md#что-делаем)
- Риски и пробелы test-ов: пока окно открыто, может закончиться новый жест, поэтому место шага ищется заново.

## 7. Assistant не завершает чужую команду

Code: `src/main/assistant/calls/present.ts:811-815` · key lines: 813, 815

```ts
  if (typeof nodeId !== 'string' || (await nodesOf(deps, projectId)).get(nodeId)?.kind !== TERMINAL_NODE_KIND) return
  const running = await read(deps, 'terminal.running', { projectId, nodeId })
  if (running?.state === 'idle') return
  const what = running === null || running.state === 'unknown' ? 'A command may be running' : 'A command runs'
  throw new CallRefused(`${what} in Terminal ${nodeId.slice(0, 8)} of ${await projectName(deps, projectId)}, and closing it would end it. Only the user closes such a Terminal: tell them.`)
```

- Что делает: отказывает в вызове, который завершил бы shell с командой, и называет причину. То же при «узнать нельзя».
- Почему здесь: ticket требует, чтобы tool ответил причиной. Среди canvas tools агента нет ни одного, который убирает Node; убрать может только вызов Assistant.
- Без него: карточка с «Accept» завершала бы команду без упоминания о ней.
- Требование: [Что делаем](../issues/562-terminal-спрашивает-перед-закрытием.md#что-делаем)
- Риски и пробелы test-ов: проверка стоит до карточки и повторяется при Accept. Команда, начатая между проверкой и закрытием, не замечена.

## 8. Что сознательно не меняли

- Удаление Project-а, выход из worfy и уход последнего окна завершают shell без вопроса, как раньше.
- Read-only экран ничего не закрывает, и вопроса там нет.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на test-ах Terminal, Canvas, истории и на тех, что называют изменённые файлы: exit code 0. bash и zsh в них настоящие. Новые test-ы ещё с `--repeats 9`: exit code 0.
- Типы и eslint: exit code 0.
- Одиннадцать правил сломаны по одному; три mutant-а сначала выжили, и для них добавлены test-ы. Теперь все красные.
- Dialog снят в обеих темах из его настоящих HTML и стилей.
- Не запускались: Windows, e2e, живое приложение.

## Проверить себя

### 1. Почему для bash сравнивается группа процессов, а не имя?
Ответ: у `bash script.sh` имя то же, что у shell-а, а группа, которая держит терминал, другая.
Строки: `src/main/terminal/running-command.ts:64-72`

### 2. Человек дважды быстро нажал ⌘Z и ответил «Keep it». Что сделает второе нажатие?
Ответ: ничего. Отказ увеличивает счётчик, и нажатия, сделанные до ответа, отбрасываются. Шаг остаётся в истории.
Строки: `src/renderer/canvas/history.ts:236-244`

### 3. Что увидит человек, если main не смог прочитать список процессов?
Ответ: вопрос «A command may be running.». Ошибка считается ответом «узнать нельзя», а не «ничего не идёт».
Строки: `src/main/terminal/pty.ts:522-528`
