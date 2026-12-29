# Code story — worfy-polish 587: Terminal и предупреждение о памяти: точнее узнать, чья это команда

Kind: pr · Epic: worfy-polish · Ticket: 587 · PR: - · Language: ru

## 1. Что было не так

Процесс, который запускает `.zshrc`, worfy принимала за команду человека в двух случаях: после `exec zsh` и когда строку набрали раньше, чем `.zshrc` прочитан. Terminal с пустым prompt-ом спрашивал перед закрытием.
Предупреждение о памяти называло агентом чужую программу, у которой среди аргументов есть путь к `claude`, и брало имя из кода `node -e`.

- Требование: [Что случилось](../issues/587-имена-программ-в-terminal-и-предупреждении.md#что-случилось)

## 2. Job-ы первого prompt-а запустили startup-файлы

Code: `src/main/terminal/osc.ts:425-433` · key lines: 428

```ts
        if ('jobs' in signal) {
          this.jobList = signal.jobs.map((pid) => this.jobList.find((job) => job.pid === pid) ?? { pid, hidden: this.hidden })
          // One that ended is forgotten: its pid may come back as a job of the person.
          this.startupJobs = new Set(this.prompted ? signal.jobs.filter((pid) => this.startupJobs.has(pid)) : signal.jobs)
        } else {
          // Sent each time the prompt is made, and not when the line editor draws it again.
          this.cwd = signal.cwd
          this.enters = 0
        }
```

- Что делает: job-ы, о которых zsh сообщил до первого prompt-а, запоминает как job-ы startup-файлов. `jobs` их больше не отдаёт.
- Почему здесь: ticket просит считать команды человека с конца чтения startup-файлов. Первый prompt и есть этот конец: набранные заранее строки zsh выполняет только после него.
- Без него: строка набрана рано, helper из `.zshrc` моложе неё, и каждое закрытие Terminal-а спрашивает о нём.
- Требование: [Что делаем](../issues/587-имена-программ-в-terminal-и-предупреждении.md#что-делаем)
- Риски и пробелы test-ов: работает только для zsh с integration. В остальных shell-ах остаётся сравнение со временем первой строки.

## 3. После exec первая строка отсчитывается заново

Code: `src/main/terminal/osc.ts:449-450` · key lines: 450

```ts
        // More than the one Enter: a line waits for the new shell already. None: this line was sent before the prompt.
        this.execTypedAt = command !== null && LONE_EXEC.test(command) && this.enters === 1 ? Infinity : null
```

- Что делает: когда вся строка — один `exec`, начинает ждать первой строки, набранной уже в новом shell-е. `Infinity` значит «ещё ничего не набрали».
- Почему здесь: это место, где main узнаёт о начале команды и её строке; ticket просит ждать первой набранной строки заново.
- Без него: helper нового `.zshrc` моложе первой строки Terminal-а и считается командой.
- Требование: [Что делаем](../issues/587-имена-программ-в-terminal-и-предупреждении.md#что-делаем)
- Риски и пробелы test-ов: alias, вторая команда в строке, строка с пробела и ещё одна строка сразу за `exec` остаются неясными, и worfy спрашивает. Bash с `exec zsh` тоже: его строк main не видит.

## 4. Enter во время рисования prompt-а — сомнение

Code: `src/main/terminal/osc.ts:248-249` · key lines: 249

```ts
    // Sent while the prompt is still drawn, it may follow a line sent before: two, so it is not taken for the only one.
    this.enters += (data.match(/[\r\n]/g)?.length ?? 0) * (this.awaitingInput ? 1 : 2)
```

- Что делает: Enter, отправленный, пока shell не ждёт ввода, считает за два.
- Почему здесь: случай нашло review. Счёт начинается заново до того, как prompt нарисован, и при медленном prompt-е Enter следующей строки сходил за Enter самого `exec`.
- Без него: `exec zsh` набран заранее, `npm run dev &` — пока рисуется prompt. Job принят за helper нового shell-а, и Terminal закрывается без вопроса.
- Требование: [Что получает человек](../issues/587-имена-программ-в-terminal-и-предупреждении.md#что-получает-человек)
- Риски и пробелы test-ов: остаётся промежуток между готовым prompt-ом и началом `exec`, набранного заранее: столько, сколько работают hook-и preexec. Enter, попавший точно туда, считается за один.

## 5. Job, запущенный до exec, не теряется

Code: `src/main/terminal/running-command.ts:133-135` · key lines: 134

```ts
  const known = (row: Row): ShellJob | undefined => of.jobs?.find(({ pid }) => pid === row.pid)
  const job = children.find((row) => row.pgid !== shell.pgid && (known(row) !== undefined || ofThePerson(row, of, now)))
  return job === undefined ? IDLE : { state: 'background', command: known(job)?.hidden === true ? null : lineOf(rows, job, shell) }
```

- Что делает: процесс в фоне считается командой человека, если он моложе новой точки отсчёта или был среди job-ов прежнего zsh.
- Почему здесь: здесь решается, чей это процесс в фоне. Правило следует из предыдущего шага, отдельного требования в ticket-е нет.
- Без него: `server &`, затем `exec zsh` — и Terminal закрылся бы без вопроса, хотя раньше спрашивал.
- Требование: [Что получает человек](../issues/587-имена-программ-в-terminal-и-предупреждении.md#что-получает-человек)
- Риски и пробелы test-ов: job, отпущенный через `disown` до `exec`, не считается, как и раньше в prompt-е.

## 6. Имя агента — из его собственного пути

Code: `src/main/diagnostics/memory-watch.ts:189-195` · key lines: 191, 195

```ts
  const runtime = name !== null && RUNTIMES.has(name.toLowerCase())
  // `/opt/tools/git clone work/bin/claude` reads as a path with spaces too.
  if (name === null || (taken > 1 && !runtime && (!IN_BIN.test(path) || AGENT.test(path)))) return 'another program'
  if (!runtime) return name
  // A worker of vitest names itself: `node (vitest 3)`.
  const titled = /^\((\w+)/u.exec(words[taken] ?? '')?.[1]
  return titled ?? scriptOf(words.slice(taken)) ?? name
```

- Что делает: имя берёт у программы, а у `node` и `python` — у скрипта, который они запускают. Раньше строка до первой опции, которая кончалась на `/claude`, сразу давала «claude», а `node_modules` искался по всей строке.
- Почему здесь: ticket называет этот файл и требует имени только у самой программы.
- Без него: `git clone https://example.com/demo/claude` назван «claude».
- Требование: [Что делаем](../issues/587-имена-программ-в-terminal-и-предупреждении.md#что-делаем)
- Риски и пробелы test-ов: `ps` не ставит кавычек, поэтому путь с пробелом бывает не отличить от аргумента. Тогда имя — «another program».

## 7. Агент самой Session известен заранее

Code: `src/main/diagnostics/memory-watch.ts:222-229` · key lines: 223, 228, 229

```ts
  // `pids` are the agents themselves: their path is known whole, also where one of them starts itself again.
  const agents = pids.flatMap((pid) => agentStart(byPid.get(pid)?.command ?? '') ?? [])
  const programs = new Map<string, { count: number; usedKb: number }>()
  let usedKb = 0
  for (const row of under) {
    usedKb += row.rssKb
    const agent = agents.find((start) => row.command === start || row.command.startsWith(`${start} `))
    const name = (agent === undefined ? undefined : AGENT.exec(agent)?.[1]?.toLowerCase()) ?? programOf(row.command)
```

- Что делает: у процессов, которые запустила сама worfy, путь агента берёт целиком, с пробелами, и узнаёт его же у их дочерних процессов.
- Почему здесь: только здесь известно, какие pid-ы принадлежат агентам Session.
- Без него: агент из `Library/Application Support`, в том числе `codex app-server`, после шага 6 стал бы «another program».
- Требование: [Что получает человек](../issues/587-имена-программ-в-terminal-и-предупреждении.md#что-получает-человек)
- Риски и пробелы test-ов: проверено на придуманных строках, не на настоящем агенте.

## 8. Как проверено

- `test/contract/terminal-shell-integration.test.ts`, `terminal-running.test.ts`, `memory-watch-list.test.ts`, настоящие zsh, bash и `ps`: exit code 0. Новые test-ы с `--repeats 9`: exit code 0.
- До исправления красные: `exec zsh`, строка до `.zshrc`, оба test-а имён. Test на bash про startup-файлы был зелёным: процессы его startup-файлов остаются в группе shell-а.
- Пять правил сломаны (шаги 2, 3, 5 и 6): каждое сделало красным свой test. Test-ы шага 4 и имени Codex были красными до своего исправления.
- Не запускались: gate fast, e2e, живое приложение, Windows.

## Проверить себя

### 1. Почему job-ы первого prompt-а можно не сравнивать со временем набранной строки?
Ответ: zsh не выполняет набранных строк, пока не показал первый prompt. Значит, всё, что есть к этому моменту, запустили startup-файлы.
Строки: `src/main/terminal/osc.ts:425-428`

### 2. Почему после `exec` нужен ровно один Enter?
Ответ: два значат, что за `exec` уже ждёт ещё одна строка, и её job не отличить от helper-а нового shell-а. Ноль — что `exec` набрали до prompt-а. Enter, отправленный, пока prompt ещё рисуется, считается за два: перед ним мог уже стоять `exec`. Во всех этих случаях worfy оставляет прежний отсчёт и спрашивает.
Строки: `src/main/terminal/osc.ts:449-450`, `src/main/terminal/osc.ts:248-249`

### 3. Что случилось бы с `server &` перед `exec zsh`, если бы изменился только отсчёт?
Ответ: job старше новой первой строки, и Terminal закрылся бы без вопроса. Его спасает список job-ов прежнего zsh.
Строки: `src/main/terminal/running-command.ts:133-134`
