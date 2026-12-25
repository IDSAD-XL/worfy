# Code story — worfy-polish 442: Auto-approval судит программу, а не каждое слово; push человека на Codex; Project в облачной папке

Kind: pr · Epic: worfy-polish · Ticket: 442 · PR: - · Language: ru

## 1. Что было не так

Политика запрещала обычные команды из-за одного слова (`gh issue edit 12 --add-label security`) и любую программу после `curl … |`. Session, которую человек забрал у scheduled run, продолжала отвечать «A scheduled run does not push». Project в облачной папке нельзя было править, а «Always allow» для файла в корне открывал весь репозиторий.

- Требование: [Что происходит и что делаем](../issues/442-approvals-judge-the-program-not-every-word.md#что-происходит-и-что-делаем)

## 2. Какие программы запускает команда

Code: `src/main/agent/auto-approve/policy.ts:552-568` · key lines: 553, 561, 566

```ts
function programRuns(words: readonly string[], parsed = false, depth = 0): ProgramRun[] {
  const [program, ...args] = pastRunners(words)
  if (program === undefined) return []
  const name = programName(program)
  const wrapped = args.length + 1 < words.length
  const own = { name, args, wrapped }
  if (name === 'find') {
    if (depth >= SCRIPT_DEPTH) return [own]
    const given = args.flatMap((word, n) => (/^-(exec|ok)(dir)?$/.test(word) ? [args.slice(n + 1)] : []))
    // The words of a find inside this one are among `args`: each -exec is read once, here.
    const run = given.flatMap((each) => (programName(pastRunners(each)[0] ?? '') === 'find' ? [] : programRuns(each, false, depth + 1)))
    return [own, ...run.map((each) => ({ ...each, wrapped: true }))]
  }
  if (depth >= SCRIPT_DEPTH) return [own]
  const script = scriptOf(name, args).flatMap((line) => programRuns(line, false, depth + 1))
  return [own, ...(parsed && !wrapped && SHELLS.has(name) ? script.filter((run) => FETCHES.has(run.name)) : script)]
}
```

- Что делает: убирает обёртки (`env`, `nohup`, `xargs`…) и отдаёт саму программу, программы из `find -exec` и команды из script-а shell-а. `wrapped` говорит, что программу запустила обёртка.
- Почему здесь: ticket просит судить программу, как `pastRunners` в hook-е; список обёрток тот же, его сверяет parity test.
- Без него: policy сверяла со списком системных программ каждое слово, и `grep -rn sudo docs` получал отказ без вопроса.
- Требование: [Что происходит и что делаем](../issues/442-approvals-judge-the-program-not-every-word.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: программа за обёрткой, которой нет в списке (`setsid`, `ssh host sudo …`), ждёт владельца, а не получает hard deny.

## 3. Загрузка опасна, когда её исполняют

Code: `src/main/agent/auto-approve/policy.ts:626-632` · key lines: 630, 631

```ts
  const carries = new Set<number>()
  for (const [n, action] of actions.entries()) {
    const from = action.stdinFrom
    const fed = from !== null && carries.has(from)
    if (fed || (action.network && action.git?.push === undefined) || runs[n]?.some((run) => FETCHES.has(run.name))) carries.add(n)
    if (fed && runs[n]?.some((run) => runsInput(run.name))) return 'run-download'
  }
```

- Что делает: помечает команды pipe, через которые идёт загрузка, и отказывает, когда её получает shell или интерпретатор.
- Почему здесь: решение записано в ticket: hard deny только для shell-а и интерпретатора, остальное решает владелец; `git push` не загрузка.
- Без него: `curl … | jq .name` и push с `| grep` получали отказ, который никто не может снять.
- Требование: [Что происходит и что делаем](../issues/442-approvals-judge-the-program-not-every-word.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `curl … | python3 -c` остаётся запрещён, хотя guard его пропускает: ticket велит не ослаблять интерпретаторы. Разница записана в parity test.

## 4. Первое сообщение человека идёт новому процессу

Code: `src/main/agent/session.ts:1360-1372` · key lines: 1361, 1362, 1369

```ts
  private renewed(run: Run, message: MaskedOutgoing): boolean {
    if (run.handle === null || !this.outlivesItsRun(run, message)) return false
    if (this.workLives()) {
      if (!run.limitsTold) this.notice(limitsStay(this.vendor, this.liveTaskList.length > 0))
      run.limitsTold = true
      return false
    }
    this.run = null
    this.dropReport(run)
    this.closeHandle(run.handle)
    this.resetTasks()
    return true
  }
```

- Что делает: закрывает процесс run-а перед сообщением человека; `begin()` продолжает ту же беседу новым процессом, когда старый вышел. Живые фоновые задачи и открытый вопрос Subagent-а оставляют старый процесс, chat говорит об этом один раз.
- Почему здесь: переменные лежат в окружении процесса, поменять их у живого процесса нельзя; ticket просит resume той же беседы.
- Без него: guard видит `WORFY_SCHEDULED_RUN` и отказывает в push, о котором просит сам человек.
- Требование: [Что происходит и что делаем](../issues/442-approvals-judge-the-program-not-every-word.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: о Subagent-е Codex, который работает после хода, worfy не знает: он кончается вместе с процессом, как при Restart.

## 5. Отчёт кончившейся задачи доходит раньше

Code: `src/main/agent/session.ts:1325-1345` · key lines: 1328, 1329, 1334

```ts
  private awaitsReport(message: Pick<MaskedOutgoing, 'own' | 'asked'>): boolean {
    const run = this.run
    const report = run?.report ?? null
    if (run === null || report === null || run.handle === null || !this.outlivesItsRun(run, message) || this.workLives()) return false
    const left = Math.min(REPORT_WAIT_MS, report.since + REPORT_WAIT_MS - Date.now())
    if (left <= 0) {
      this.dropReport(run)
      return false
    }
    if (!report.told) this.notice(this.queue.paused ? REPORT_COMING_PAST_HELD : REPORT_COMING)
    report.told = true
    if (report.timer === null) {
      report.timer = setTimeout(() => {
        report.timer = null
        if (this.run === run && this.stateValue === 'idle') this.next()
      }, left)
      // The wait never keeps the app (or a test) running.
      report.timer.unref?.()
    }
    return true
  }
```

- Что делает: держит сообщение человека в очереди, пока агент не ответил на отчёт задачи, которая только что кончилась; если отчёта нет, 30 с. Удержанные сообщения остаются в очереди, это идёт мимо них. Chat говорит об этом один раз.
- Почему здесь: Claude Code хранит отчёт в очереди своего процесса и сам начинает с него ход; `renewed()` закрыл бы процесс вместе с отчётом.
- Без него: результат фоновой задачи пропадал, когда человек писал сразу после её конца.
- Требование: [Что происходит и что делаем](../issues/442-approvals-judge-the-program-not-every-word.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: задача, чей результат агент прочёл в том же ходе, отчёта не даёт: сообщение тогда ждёт все 30 с. Метка «held» в окне одна на всю очередь, что уйдёт само, говорит строка в chat.

## 6. Передача, пока процесс ещё стартует

Code: `src/main/agent/session.ts:1640-1645` · key lines: 1640, 1642, 1643

```ts
      if (run.waiting.some((message) => this.outlivesItsRun(run, message))) {
        this.closeHandle(handle)
        void this.begin()
        this.run?.waiting.push(...run.waiting.splice(0))
        return
      }
```

- Что делает: процесс, который успел стартовать с переменными run-а, закрывается, и сообщение человека получает следующий.
- Почему здесь: сообщение в этот момент ждёт в `run.waiting`, и только здесь процесс уже есть, а сообщение ему ещё не отдано.
- Без него: сообщение ушло бы процессу с запретами run-а.
- Требование: [Что происходит и что делаем](../issues/442-approvals-judge-the-program-not-every-word.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверено на обоих Vendor-ах с задержанным стартом.

## 7. Project в облачной папке открыт

Code: `harness/hooks/guard.mjs:2160-2162` · key lines: 2161

```js
            let area = areaOf(p, areas, open, at)
            if (area?.id === "library") area = areaOf(p, areas, open, { ...at, project: project() })
            if (area) return refuseArea(`${what(t.abs, t.link)}, in ${shown(area.path)}, a protected area (${area.id})`, area.id)
```

- Что делает: когда путь попал в `~/Library`, проверяет его ещё раз с папками Project-а, в котором стартовала Session.
- Почему здесь: ticket называет эту проверку в `guard.mjs`; снимается только область `library`, прочие действуют и внутри Project-а.
- Без него: каждая правка в Project-е из iCloud Drive или Dropbox считалась записью в защищённую область.
- Требование: [Что происходит и что делаем](../issues/442-approvals-judge-the-program-not-every-word.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: папка берётся из `CLAUDE_PROJECT_DIR`, на Codex из `cwd` вызова. Реальные облачные папки не проверялись, только временные с тем же устройством.

## 8. Когда «Always allow» открыл бы всё

Code: `src/main/agent/product-guard.ts:282-286` · key lines: 284, 285

```ts
function holdsRepository(folder: string, projectDir: string | undefined, spell: Spelling, fsys: FileSystem): boolean {
  const project = projectDir === undefined ? null : spell.real(projectDir)
  if (project !== null && (project === folder || strictlyBelow(project, folder, spell.win))) return true
  return fsys.lstat(`${folder.replace(/[\\/]+$/, '')}${spell.win ? '\\' : '/'}.git`) !== null
}
```

- Что делает: узнаёт папку Project-а, папку над ней и верх любого репозитория; для них остаются «Allow once» и «Deny».
- Почему здесь: ticket называет `product-guard.ts`; обещание «not the whole repository» записано в `product-session.md`.
- Без него: один ответ на файл `README.md` разрешал Product Session писать во весь репозиторий.
- Требование: [Что происходит и что делаем](../issues/442-approvals-judge-the-program-not-every-word.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: папка, которая уже стоит в списке Project-а, остаётся там: её снимает владелец в Project settings.

## 9. Что сознательно не меняли

Пока у Session нет человека, переменные и запреты прежние. Передача сама ничего не перезапускает. ADR не менялись.

- Требование: [Что происходит и что делаем](../issues/442-approvals-judge-the-program-not-every-word.md#что-происходит-и-что-делаем)

## 10. Как проверено

- Test-ы модулей (auto-approve, schedule, session, codex, orchestrator, autopilot, product): 235 файлов, exit 0.
- Изменённые test-ы с `--repeats 9`: exit 0. Shell test-ы guard-а (`guard-*.test.sh`) и `plugin-neutral.test.sh`: exit 0.
- `pnpm typecheck` и eslint изменённых файлов: exit 0. 85 mutant-ов красные, среди них каждый пункт без исправления.

- Требование: [Готово, когда](../issues/442-approvals-judge-the-program-not-every-word.md#готово-когда)

## Проверить себя

### 1. Почему `env schtasks /query` запрещён, а `schtasks /query` нет?
Ответ: программа за обёрткой может получить больше слов, чем видно в команде, поэтому там чтение не считается безопасным.
Строки: `src/main/agent/auto-approve/policy.ts:616`

### 2. Почему процесс не меняют сразу при передаче?
Ответ: в этот момент могут идти ход и фоновые задачи, а закрытый процесс их оборвал бы. Поэтому процесс меняется на первом сообщении человека, когда задач нет.
Строки: `src/main/agent/session.ts:1362`

### 3. Остаётся ли закрыт `.git/hooks` в Project-е из облачной папки?
Ответ: да. Снимается только область `library`, а эта проверка идёт отдельно следующей строкой.
Строки: `harness/hooks/guard.mjs:2163`
