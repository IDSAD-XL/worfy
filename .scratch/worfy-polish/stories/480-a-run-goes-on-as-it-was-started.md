# Code story — worfy-polish 480: Запуск Schedule после перезапуска идёт дальше таким, каким начался, и четыре мелкие неправды

Kind: pr · Epic: worfy-polish · Ticket: 480 · PR: - · Language: ru

## 1. Что было не так

Vendor у Schedule можно сменить, пока запуск идёт. После перезапуска worfy такой запуск продолжался по новому Vendor-у, а не по тому, на котором начался. Рядом были ещё четыре неточности: Remove worktree не видел сообщение отданной Session, вторая метка перезапуска стирала первую вместе с очередью, строка Health при любой причине советовала чинить Profile, а Settings → Integrations показывал имена внутренних каналов.

- Требование: [Что происходит и что делаем](../issues/480-a-run-goes-on-as-it-was-started.md#что-происходит-и-что-делаем)

## 2. Schedule, каким его взял запуск

Code: `src/shared/schedules/schedule.ts:250-251` · key lines: 251

```ts
/** The Schedule as the run of `line` started: in its Project and on its Vendor, whatever the person gave the Schedule since. */
export const scheduleOfRun = (schedule: Schedule, line: Pick<ScheduledRun, 'projectId' | 'vendor'>): Schedule => ({ ...schedule, projectId: projectOfRun(schedule, line), vendor: line.vendor ?? schedule.vendor })
```

- Что делает: подставляет в Schedule Project и Vendor из строки истории. Нет Vendor-а в строке — остаётся Vendor Schedule.
- Почему здесь: файл назван в ticket-е, `projectOfRun` лежит тут же. Ticket просит необязательное поле и прежнее поведение для старых записей.
- Без него: Session одного Vendor-а продолжают как Session другого.
- Требование: [Что происходит и что делаем](../issues/480-a-run-goes-on-as-it-was-started.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: запуск, начатый прежней версией worfy, Vendor-а не хранит, и смена Vendor-а во время него по-прежнему собьёт его.

## 3. После перезапуска читают его, а не нынешний Schedule

Code: `src/main/schedules/run.ts:1056-1058` · key lines: 1057

```ts
    // The run goes on, or is put away, where it went and on its Vendor, whatever its Schedule has by now.
    const schedule = scheduleOfRun(this.deps.store.get(scheduleId), line)
    const project = this.deps.project(schedule.projectId)
```

- Что делает: всё, что `afterRestart` делает дальше, идёт по Project и Vendor-у запуска: правила разрешений, поиск процесса, skills, черновики review, подпись в уведомлении.
- Почему здесь: файл назван в ticket-е. Project раньше подставляли в этом же месте; то же делает `carryOn` в `scheduler.ts`.
- Без него: запуск Claude Code у Schedule, который перевели на Codex, остаётся без skills и черновиков review, а его процесс не ищут.
- Требование: [Что происходит и что делаем](../issues/480-a-run-goes-on-as-it-was-started.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: путь пройден на поддельных агентах; настоящие Claude Code и Codex не запускались.

## 4. Remove worktree видит сообщение отданной Session

Code: `src/main/agent/live-sessions.ts:374-378` · key lines: 376, 377

```ts
  /** Whether a message the run before left in a queue still waits for the Session of Node `nodeId`, by the records of waitingNodes. */
  messageWaits(projectId: string, nodeId: string): boolean {
    const waiting = [...this.before(projectId), ...this.runQueues(projectId), ...(this.held.get(projectId)?.values() ?? [])]
    return waiting.some((record) => record.nodeId === nodeId && record.queue.items.length > 0)
  }
```

- Что делает: ищет непустую очередь этого Node в записях `sessions`, `runs` и в тех, что ждут снятия паузы Project.
- Почему здесь: файла нет в списке ticket-а. Записи, которые ждут снятия паузы, — закрытое поле этого класса, поэтому вопрос задаёт он сам.
- Без него: worktree убирают, Continue открыть Session уже негде, и сообщение прочитать нечем.
- Требование: [Что происходит и что делаем](../issues/480-a-run-goes-on-as-it-was-started.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Session, прерванная посреди хода с пустой очередью, Remove worktree не останавливает.

## 5. Две метки одного Node отдают очереди вместе

Code: `src/main/agent/node-sessions.ts:321-334` · key lines: 326, 327

```ts
function joined(deliveries: readonly RestartDelivery[]): RestartDelivery {
  const queues = deliveries.map((delivery) => delivery.queue)
  return {
    text: deliveries.find((delivery) => delivery.text !== null)?.text ?? null,
    queue: {
      items: queues.flatMap((queue) => queue.items),
      paused: queues.some((queue) => queue.paused),
      ...(queues.some((queue) => queue.interrupted === true) ? { interrupted: true } : {}),
      lostImages: queues.reduce((count, queue) => count + queue.lostImages, 0),
    },
    before: deliveries.flatMap((delivery) => delivery.before),
    after: deliveries.flatMap((delivery) => delivery.after),
  }
}
```

- Что делает: складывает очереди меток в том порядке, в каком их хранит Node. Удержана одна — удержано всё.
- Почему здесь: файл назван в ticket-е; складывать очереди — его требование. Одна общая передача нужна потому, что `adoptQueue` ставит принятое впереди: две передачи подряд перевернули бы порядок.
- Без него: вторая метка стирает первую, и сообщение человека к запуску не доходит до Session.
- Требование: [Что происходит и что делаем](../issues/480-a-run-goes-on-as-it-was-started.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: chip на Node показывает причину последней метки; на экране это не смотрели.

## 6. Впереди очередь той Session, что работала давнее

Code: `src/main/agent/node-sessions.ts:511-517` · key lines: 512, 515

```ts
  private oldestFirst(projectId: string, nodeId: string, marks: readonly RestartMark[]): RestartMark[] {
    const age = (mark: RestartMark): number | null => this.deps.restartAge?.(projectId, nodeId, mark.run === true) ?? null
    return [...marks].sort((one, other) => {
      const [first, second] = [age(one), age(other)]
      return (first === null || second === null ? 0 : first - second) || Number(other.run === true) - Number(one.run === true)
    })
  }
```

- Что делает: ставит метки по времени последней работы их Session, которое хранит запись в `live-sessions.json`. Время неизвестно или одинаково — первой идёт метка запуска.
- Почему здесь: файл назван в ticket-е, порядок «первая раньше» — его требование. Порядок прихода меток о возрасте не говорит: он зависит от того, до чьей записи раньше дошли scheduler и `continuity.ts`.
- Без него: запуск ждёт в scheduler-е за другим запуском, и его более старое сообщение оказывается вторым.
- Требование: [Что происходит и что делаем](../issues/480-a-run-goes-on-as-it-was-started.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сравниваются очереди целиком. Если запуск получил сообщения и до, и после Session человека, они останутся вместе.

## 7. Метка, пришедшая после Continue, не теряется

Code: `src/main/agent/node-sessions.ts:465-484` · key lines: 466, 467, 476, 482

```ts
    const kept = this.marks.get(nodeId) ?? []
    const given = (run: boolean): boolean => this.settled.has(kindOf(nodeId, run))
    if (given(mark.run === true)) {
      // One still there is what its Session refused: it waits for the next start.
      if (!kept.some((each) => sameKind(each, mark))) this.deps.restartSettled?.(projectId, nodeId, false, mark.run === true)
      return
    }
    const live = this.runs.has(nodeId)
    // On its way to the Session that is starting (start()).
    if (live && kept.some((each) => sameKind(each, mark))) return
    // A person went on there since the restart: its message comes too late.
    const wentOn = live || given(mark.run !== true)
    const now = wentOn ? { ...mark, delivery: queueAlone(mark.delivery, mark.delivery.before) } : mark
    const marks = this.oldestFirst(projectId, nodeId, [...kept.filter((each) => !sameKind(each, mark)), now])
    if (live) {
      this.marks.set(nodeId, marks)
      // Beside what this Session refused, it waits for the next one too.
      if (!given(mark.run !== true) || kept.length === 0) this.deliverMark(projectId, nodeId)
      return
    }
```

- Что делает: помнит отданные метки отдельно для каждого рода. Поздняя метка другого рода отдаёт очередь открытой Session сразу, удержанной; закрытой — при следующем Continue. Вторая метка того же рода ничего не даёт.
- Почему здесь: файл назван в ticket-е; случай нашёл review этого PR. Сообщение о перезапуске не отправляется: человек уже продолжил Session сам.
- Без него: человек нажал Continue на chip запуска раньше, чем worfy дошла до записи Session. Метка отброшена, запись стёрта, сообщения нет ни в очереди, ни в файле.
- Требование: [Что происходит и что делаем](../issues/480-a-run-goes-on-as-it-was-started.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в открытой Session поздняя очередь встаёт впереди той, что там уже есть, даже если она младше.

## 8. Совет строки Health идёт от причины

Code: `src/main/workflow/profile.ts:749-757` · key lines: 751, 754, 756

```ts
export function unreadCause(reason: string): UnreadCause {
  if (reason.startsWith(PROJECT_FOLDER_NOT_FOUND)) return 'folder'
  if (reason.startsWith('the profile script did not answer within ')) return 'timeout'
  // 134: an abort where there is no signal for it, as in the Harness scripts row of Health check.
  if (/^the profile script (?:was ended by the signal |failed with exit code 134\b)/u.test(reason)) return 'signal'
  if (reason === `the profile script could not be run: ${NODE_NOT_FOUND}` || /^the profile script failed with exit code 12[67]\b/u.test(reason)) return 'node'
  if (reason.startsWith('the profile script could not be run: ')) return 'start'
  return CRASHED.test(reason) ? 'crash' : 'profile'
}
```

- Что делает: по началу текста отказа называет причину; `checks.ts` берёт по ней совет.
- Почему здесь: файла нет в списке ticket-а. Тексты отказа пишет он же, и `accountUnset` рядом уже разбирает их так.
- Без него: при ненайденном node или упавшем скрипте строка советует чинить исправный Profile.
- Требование: [Что происходит и что делаем](../issues/480-a-run-goes-on-as-it-was-started.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: разбор держится на тексте. Новый текст отказа попадёт в `profile`, то есть получит прежний совет.

## 9. Отказы в Settings без имён каналов

Code: `src/renderer/settings/IntegrationsSection.tsx:96-98` · key lines: 97

```tsx
  const changed = (channel: string, result: IpcResult<{ integration: Integration }>): void => {
    if (!result.ok) return setProblem(integrationReason(channel, result.error))
    setProblem(undefined)
```

- Что делает: снимает с отказа «integrations.… failed:»; то же сделано у остальных отказов этого окна.
- Почему здесь: ticket называет файл и `integrationReason`, через которую уже идут отказы второго окна Integrations.
- Без него: человек читает имя внутреннего канала вместо причины.
- Требование: [Что происходит и что делаем](../issues/480-a-run-goes-on-as-it-was-started.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверен текст в компоненте, а не вид окна.

## 10. Что сознательно не меняли

`continuity.ts` и `session.ts` не тронуты: их меняют ticket-ы 474 и 475. Такой же общий совет в `src/main/vendors/codex/session.ts` остался и записан в «Итоге». Половина пункта 1 про Project кода не потребовала: Project запуска подставляли и раньше.

- Требование: [Чего не делаем](../issues/480-a-run-goes-on-as-it-was-started.md#чего-не-делаем)

## 11. Как проверено

- Прежний код, пять из шести изменённых test-файлов: exit 1, 19 красных test-ов в пунктах 1, 2, 3 и 5. Пункт 4 показан mutant-ом: его test написан после исправления.
- Три замечания review: 13 красных test-ов до исправления, exit 1.
- Шесть изменённых test-файлов и `no-github-git` с `--repeats 9`: exit 0. 79 test-файлов затронутых модулей: exit 0. Девять mutant-ов красные.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`: exit 0.

- Требование: [Готово, когда](../issues/480-a-run-goes-on-as-it-was-started.md#готово-когда)

## Проверить себя

### 1. Запуск начался на Claude Code в прежней версии worfy, Schedule перевели на Codex, и worfy обновилась. На каком Vendor-е пойдёт запуск?
Ответ: на Codex. В строке истории Vendor-а нет, и берётся тот, что у Schedule сейчас.
Строки: `src/shared/schedules/schedule.ts:251`

### 2. Одна из двух меток несёт удержанную очередь, другая — нет. Почему удержано всё?
Ответ: очередь у Session одна, и `paused` у неё один. Отпусти её — и вместе с остальным само уйдёт сообщение, которое должно ждать человека.
Строки: `src/main/agent/node-sessions.ts:325-327`

### 3. Скрипт Profile начнёт отказывать новым текстом, которого `unreadCause` не знает. Что увидит человек?
Ответ: сам отказ и общий совет починить Profile, как до этого изменения.
Строки: `src/main/workflow/profile.ts:756`
