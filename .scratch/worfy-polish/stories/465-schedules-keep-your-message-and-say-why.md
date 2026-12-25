# Code story — worfy-polish 465: Schedules: сообщение в Session run-а не пропадает, а History называет настоящую причину

Kind: pr · Epic: worfy-polish · Ticket: 465 · PR: - · Language: ru

## 1. Что было не так

Человек писал в Session run-а, агент зависал, и сообщение исчезало из очереди. Git, который молча простоял до предела, оставлял в History свою командную строку вместо причины. На Windows пропущенная дата называлась «Mac asleep». После смены Project-а у Schedule старые строки истории искали Session и worktree не в том Project-е.

- Требование: [Что происходит и что делаем](../issues/465-schedules-keep-your-message-and-say-why.md#что-происходит-и-что-делаем)

## 2. Очередь возвращается в срок

Code: `src/main/schedules/run.ts:1732-1744` · key lines: 1733, 1737, 1740, 1743

```ts
    giveBack: async () => {
      const waiting = session.handOverQueue()
      const answer = (async () => started.giveBack())()
      let given = false
      try {
        given = await within(answer, GIVE_BACK_WAIT_MS)
      } finally {
        // Refused, or an agent that hangs: the Session is unattended still, and the messages stay, held for "Send queued".
        if (session.state !== 'closed') session.adoptQueue({ items: waiting.items, paused: waiting.paused || !given })
      }
      // An answer after the limit gives the Session back all the same; the queue is there already, once.
      await answer
    },
```

- Что делает: забирает очередь на время передачи и ждёт ответа агента не дольше `GIVE_BACK_WAIT_MS`. Отказ или молчание возвращают сообщения удержанными; поздний ответ только отдаёт Session.
- Почему здесь: ticket называет `giveBack` и просит не менять `session.ts`; предел тот же, которым уже ограничен конец run-а.
- Без него: зависший процесс не отвечает никогда, `finally` не выполняется, и текст человека живёт только в памяти до выхода worfy.
- Требование: [Что происходит и что делаем](../issues/465-schedules-keep-your-message-and-say-why.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пока идут эти 60 с, очередь в чате пуста, и выход worfy в эту минуту сообщение теряет. Зависание изображает stub ответа, а не настоящий процесс.

## 3. Причина вместо командной строки

Code: `src/main/schedules/run.ts:161-169` · key lines: 164, 165, 168

```ts
export function silentGit(args: readonly string[], limitMs: number): string {
  // The options before the command are pairs: `-c <name>=<value>`.
  let at = 0
  while (args[at] === '-c') at += 2
  const step = args.slice(at, args[at] === 'worktree' ? at + 2 : at + 1).join(' ')
  const seconds = Math.max(1, Math.round(limitMs / 1000))
  const limit = seconds >= 120 ? `${Math.round(seconds / 60)} minutes` : `${seconds} second${seconds === 1 ? '' : 's'}`
  return `git ${step} did not answer in ${limit} and was stopped (it may have waited for a credential helper or a key)`
}
```

- Что делает: из команды, остановленной по сроку, берёт только имя шага (`fetch`, `worktree add`) и говорит, сколько worfy ждал.
- Почему здесь: ticket называет `gitRun` в `run.ts`; аргументы не берутся, потому что в них бывает адрес с token-ом.
- Без него: в History и в уведомлении стоит «Command failed: git -c …», а три таких отказа ставят Schedule на паузу без понятной причины.
- Требование: [Что происходит и что делаем](../issues/465-schedules-keep-your-message-and-say-why.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ждал ли git credential helper, worfy не знает и пишет «may have». Если git успел что-то написать, показаны его слова, а срок не назван.

## 4. Project строки

Code: `src/shared/schedules/schedule.ts:242-243` · key lines: 243

```ts
/** The Project whose Canvas, repository and PRs the run of a line belongs to: its own, or that of its Schedule when the line names none. */
export const projectOfRun = (schedule: Pick<Schedule, 'projectId'>, line: Pick<ScheduledRun, 'projectId'>): string => line.projectId ?? schedule.projectId
```

- Что делает: отвечает, какому Project-у принадлежит строка истории: записанному в ней, а у старой строки нынешнему Project-у Schedule.
- Почему здесь: ticket просит записывать Project в строку и читать старые строки как сейчас; одно правило нужно окну и main process.
- Без него: каждое место решало бы само, и после смены Project-а Open Session и Remove worktree шли бы в разные места.
- Требование: [Что происходит и что делаем](../issues/465-schedules-keep-your-message-and-say-why.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: строки, записанные до этой сборки, после смены Project-а ведут туда же, куда раньше.

## 5. Remove worktree в своём Project-е

Code: `src/main/schedules/run.ts:1817-1821` · key lines: 1818, 1821

```ts
  // Where the run went: its Schedule may have another Project by now.
  const project = deps.project(projectOfRun(schedule, line))
  if (project === null) throw new Error('Project not found: worfy does not know the repository of this worktree')
  // Only what a run makes (runWorktreePath, runBranch): ADR-0005 lets worfy touch no other worktree or branch.
  if (!isRunWorktree(project.root, line.worktree)) throw new Error(`${line.worktree} is not a worktree of a scheduled run: it stays`)
```

- Что делает: берёт Project строки и сверяет папку с его `.claude/worktrees/schedule-…`.
- Почему здесь: ticket просит проверять `isRunWorktree` против Project-а строки, чтобы чужой worktree по-прежнему не удалялся.
- Без него: «is not a worktree of a scheduled run», и worktree остаётся на диске.
- Требование: [Что происходит и что делаем](../issues/465-schedules-keep-your-message-and-say-why.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Project, которого в worfy больше нет, даёт отказ «Project not found», как раньше.

## 6. PR ветки ищется по Project-у run-а

Code: `src/main/schedules/run.ts:1841-1850` · key lines: 1843, 1844, 1847

```ts
function runsIn(store: Pick<ScheduleStore, 'list' | 'history'>, projectId: string): { scheduleId: string; line: ScheduledRun }[] {
  return store.list().flatMap((schedule) => {
    try {
      return store.history(schedule.id).flatMap((line) => (projectOfRun(schedule, line) === projectId ? [{ scheduleId: schedule.id, line }] : []))
    } catch (error) {
      console.warn(`[schedules] the history of ${schedule.id} could not be read`, error)
      return []
    }
  })
}
```

- Что делает: собирает строки run-ов одного Project-а из историй всех Schedule; историю, которая не читается, пропускает.
- Почему здесь: строка может лежать у Schedule, который уже переехал, поэтому смотрятся все; ticket этого места не называет, оно следует из записи Project-а в строку.
- Без него: PR старой ветки не попал бы на строку, а одна нечитаемая история лишала бы PR-ов чужой Project.
- Требование: [Что происходит и что делаем](../issues/465-schedules-keep-your-message-and-say-why.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: при изменении PR inbox читаются истории всех Schedule, не только своих; их не больше 50 строк в каждой.

## 7. Linked machine не видит чужой run

Code: `src/main/ipc/schedules.ts:80-83` · key lines: 81, 82

```ts
  const runsSeenBy = (event: { readonly sender?: unknown }, schedule: Schedule): ScheduledRun[] => {
    const sees = projectsSeenBy(event)
    return store().history(schedule.id).filter((run) => sees(projectOfRun(schedule, run)))
  }
```

- Что делает: отдаёт Linked machine только run-ы Project-ов, которые она видит.
- Почему здесь: `docs/features/schedules.md` обещает, что Schedule Project-а, открытого только на своей машине, на Linked machine не показывается; строка теперь называет такой Project.
- Без него: id закрытого Project-а уходил бы на другую машину вместе со строкой.
- Требование: [Что происходит и что делаем](../issues/465-schedules-keep-your-message-and-say-why.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: старая строка без Project-а идёт по Project-у Schedule, как раньше. То же правило в Needs you (`src/main/asks/sources.ts`) и в Summary Assistant-а (`src/main/assistant/summary/install.ts`): причина run-а из другого Project-а туда не идёт, и в окне на своей машине тоже.

## 8. Что сознательно не меняли

Значение «Mac asleep» в файле истории прежнее: старые строки и Linked machine другой версии его читают, меняются только слова в окне. Считать ли молчащий git сбоем сервера, решено в ticket-е 430. `session.ts` не менялся. ADR не менялись.

- Требование: [Что происходит и что делаем](../issues/465-schedules-keep-your-message-and-say-why.md#что-происходит-и-что-делаем)

## 9. Как проверено

- Test-ы модуля: 48 файлов, exit 0. Из новых и изменённых test-ов 17 были красными до исправления.
- Изменённые test-ы с `--repeats 9`: exit 0; `schedules-view.test.tsx` повторён по именам изменённых test-ов, целиком он при повторах кончает память и на main.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`: exit 0. 35 mutant-ов красные, 8 из них на правки после review.

- Требование: [Готово, когда](../issues/465-schedules-keep-your-message-and-say-why.md#готово-когда)

## Проверить себя

### 1. Почему после позднего ответа агента сообщение не уходит само?
Ответ: очередь вернулась удержанной ещё на пределе, а поздний ответ её не трогает. Отправляет только человек через «Send queued», поэтому второй отправки нет.
Строки: `src/main/schedules/run.ts:1743`

### 2. Почему шаг git назван одним словом, а не всей командой?
Ответ: в аргументах бывает адрес с token-ом, а строка истории идёт в уведомление и на Linked machine.
Строки: `src/main/schedules/run.ts:165`

### 3. Schedule переехал в другой Project во время run-а, и worfy перезапустился. Где продолжится run?
Ответ: в том Project-е, где он начался: Schedule на время продолжения берёт Project строки.
Строки: `src/main/schedules/run.ts:1048`
