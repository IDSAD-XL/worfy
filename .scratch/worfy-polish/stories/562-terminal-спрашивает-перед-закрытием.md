# Code story — worfy-polish 562: Terminal спрашивает перед закрытием, когда в нём идёт команда

Kind: pr · Epic: worfy-polish · Ticket: 562 · PR: - · Language: ru

## 1. Что было не так

Закрыть Terminal или нажать ⌘Z после его создания значило завершить shell вместе с командой: dev server, миграцией, ssh. worfy не спрашивал.

- Требование: [Что делаем](../issues/562-terminal-спрашивает-перед-закрытием.md#что-делаем)

## 2. Main отвечает, идёт ли команда

Code: `src/main/terminal/pty.ts:539-547` · key lines: 543, 547

```ts
    const running = tracker?.running ?? null
    if (running !== null) {
      // `exec zsh` never ends for the tracker: the new shell runs without the integration, and only the processes know it.
      const list = await processes().catch(() => null)
      if (list === null || !(/^\s*exec\b/.test(running.command ?? '') || isReplaced(list, pty.pid, line))) return { state: 'running', command: running.command }
      const now = await commandInShell(list, of)
      return running.command === null ? { ...now, command: null } : now
    }
    return tracker?.state.awaitingInput === true ? commandAtPrompt(await processes(), of, tracker.jobs) : commandInShell(await processes(), of)
```

- Что делает: для zsh верит её собственному слову, что команда идёт. Если строка начинается с `exec` или на месте shell-а уже другой процесс, спрашивает список процессов. В prompt-е смотрит job-ы и то, кто держит терминал.
- Почему здесь: ticket требует, чтобы решал main, и называет источник для каждого shell-а. Случай `exec` нашло review.
- Без него: после `exec zsh` каждое закрытие спрашивало бы, пока жив новый shell: конец строки `exec` не приходит никогда.
- Требование: [Что делаем](../issues/562-terminal-спрашивает-перед-закрытием.md#что-делаем)
- Риски и пробелы test-ов: если `ps` не ответил, пока команда идёт, остаётся слово zsh; в prompt-е это «узнать нельзя». Alias, который делает `exec` той же программы с теми же аргументами, не распознаётся: окно спросит лишний раз.

## 3. bash: чья группа процессов держит терминал

Code: `src/main/terminal/running-command.ts:127-131` · key lines: 129, 130

```ts
  const children = rows.filter((row) => row.ppid === shell.pid && row.tty === shell.tty)
  const inside = children.find((row) => row.pgid === shell.pgid)
  if (inside !== undefined && !(await reads(shell.tty))) return { state: 'running', command: lineOf(rows, inside, shell) }
  const job = children.find((row) => row.pgid !== shell.pgid && ofThePerson(row, of, now))
  return job === undefined ? IDLE : { state: 'background', command: lineOf(rows, job, shell) }
```

- Что делает: процесс в группе самого shell-а — команда из `$(...)`, если shell сейчас не читает клавиши сам. Процесс в своей группе — команда в фоне, если он не старше первой набранной строки. Чужую группу в foreground строкой выше ловит `inForeground`.
- Почему здесь: ticket предлагал сравнить имя процесса с shell-ом; группа отличает и `bash script.sh`, у которого имя то же. Случай `$(...)` нашло review.
- Без него: при `out=$(bash build.sh)` Terminal закрылся бы вместе со script-ом, как в пустом prompt-е. А без проверки режима тема prompt-а с вспомогательным процессом заставляла бы спрашивать каждый раз.
- Требование: [Что делаем](../issues/562-terminal-спрашивает-перед-закрытием.md#что-делаем)
- Риски и пробелы test-ов: режим терминала читает `stty`; не прочитал — считаем, что команда идёт. `dash` не читает клавиши сам, и вспомогательный процесс в нём считается командой.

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
- Риски и пробелы test-ов: job, отпущенный через `&!` или `disown`, в список не входит. Job, который закончился в prompt-е, отсеивает main: процесс должен ещё стоять под этим shell-ом.

## 5. Вопрос и предел в 1 секунду

Code: `src/renderer/canvas/close-question.ts:88-97` · key lines: 88, 92, 95

```ts
  for (const each of asking) if (each.projectId === projectId && each.nodeIds.some((id) => nodeIds.includes(id))) each.late = true
  const mine: Asking = { projectId, nodeIds, late: false }
  asking.add(mine)
  try {
    const looks = await Promise.all(nodeIds.map(async (nodeId) => ({ nodeId, ...(await lookAt(projectId, nodeId)) })))
    const busy = looks.filter(({ state }) => state !== 'idle')
    // Looked at again after each wait: of two gestures that waited, the first shows its question.
    while (busy.length > 0 && useCloseQuestion.getState().question !== null) await questionLeft()
    if (mine.late) return 'keep'
    if (busy.length === 0) return 'close'
```

- Что делает: отменяет прежний жест, только если он о том же Terminal. Спрашивает main о каждом Terminal; ничего не идёт — ответ «close» сразу. Иначе ждёт, пока уйдёт прежний вопрос, и показывает свой.
- Почему здесь: через эту функцию идут кнопка, Delete, ⌘Z и ⇧⌘Z, поэтому правило у них одно. Что жесты на разных Terminal не должны мешать друг другу, нашло review.
- Без него: второе из двух быстрых закрытий отменяло бы первое, и пустой Terminal оставался бы без единого слова.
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
- Двадцать восемь правил сломаны по одному; четыре mutant-а сначала выжили, и для них добавлены test-ы. Теперь все красные.
- Dialog снят в обеих темах из его настоящих HTML и стилей.
- Не запускались: Windows, e2e, живое приложение.

## Проверить себя

### 1. Почему для bash сравнивается группа процессов, а не имя?
Ответ: у `bash script.sh` имя то же, что у shell-а, а группа, которая держит терминал, другая.
Строки: `src/main/terminal/running-command.ts:102-106`

### 2. Человек дважды быстро нажал ⌘Z и ответил «Keep it». Что сделает второе нажатие?
Ответ: ничего. Отказ увеличивает счётчик, и нажатия, сделанные до ответа, отбрасываются. Шаг остаётся в истории.
Строки: `src/renderer/canvas/history.ts:236-244`

### 3. Под bash живёт процесс в его же группе. Как worfy узнаёт, команда это или процесс темы prompt-а?
Ответ: по режиму терминала. В prompt-е shell читает клавиши сам, значит процесс вспомогательный. Пока shell ждёт `$(...)`, клавиши он не читает, и это команда.
Строки: `src/main/terminal/running-command.ts:127-131`

### 4. Что увидит человек, если main не смог прочитать список процессов?
Ответ: вопрос «A command may be running.». Ошибка считается ответом «узнать нельзя», а не «ничего не идёт».
Строки: `src/main/terminal/pty.ts:527-531`
