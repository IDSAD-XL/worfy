# Code story — worfy-polish 473: Окно не повторяет слова, не ведёт на чужой PR и не теряет место

Kind: pr · Epic: worfy-polish · Ticket: 473 · PR: - · Language: ru

## 1. Что было не так

Семь мелочей одного рода: окно говорило «Couldn't check: Couldn't check: …», вело `PR: #N` на PR чужого репозитория, убирало сводку на время чтения, теряло focus и закрывало лишнее одним Esc. Самая дорогая — в Command palette: человек выбирал «Update worfy» ради проверки, а Enter мог перезапустить worfy.

- Требование: [Что происходит и что делаем](../issues/473-window-says-it-once-and-opens-the-right-page.md#что-происходит-и-что-делаем)

## 2. Слова говорятся один раз

Code: `src/shared/ipc/first-run.ts:211-214` · key lines: 212, 213

```ts
export function uncheckedText({ detail }: Pick<Check, 'detail'>): string {
  const reason = detail.replace(/^Couldn't check:/u, '').trim()
  return `Couldn't check: ${reason === '' ? 'no answer' : reason}`
}
```

- Что делает: возвращает причину с «Couldn't check:» ровно один раз, как бы main её ни прислал.
- Почему здесь: ticket просит, чтобы слова говорило одно место и чтобы причина в обеих формах не давала повтора. Функцию берут Health и tooltip значка.
- Без него: строка читалась бы «Couldn't check: Couldn't check: gh did not answer…».
- Требование: [Что происходит и что делаем](../issues/473-window-says-it-once-and-opens-the-right-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: main по-прежнему присылает слова сам; если он сменит их написание, повтор вернётся.

## 3. Проверка ещё идёт — это не неудача

Code: `src/shared/health/severity.ts:93-98` · key lines: 97, 98

```ts
export function worstLevel(report: { readonly checks: readonly Pick<Check, 'status' | 'severity' | 'running'>[] } | null, checking = false): HealthLevel {
  if (report === null || checking) return 'pending'
  const open = report.checks.filter((check) => check.status !== 'ok')
  if (open.some((check) => check.status !== 'unknown' && check.severity === 'critical')) return 'critical'
  if (open.some((check) => check.running !== true)) return 'non-critical'
  return open.length > 0 ? 'pending' : 'ok'
```

- Что делает: жёлтая точка — только когда есть строка не в порядке, которая уже проверена. Если остались лишь строки с `running`, точка — серое кольцо.
- Почему здесь: ticket просит не выдавать строку «running the checks…» за неудачу; цвет значка решает эта функция.
- Без него: после каждого обновления Claude Code значок желтел бы, пока идут проверки.
- Требование: [Что происходит и что делаем](../issues/473-window-says-it-once-and-opens-the-right-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: main другой версии поля `running` не пришлёт: строка будет как раньше.

## 4. Чей PR без имени репозитория

Code: `src/renderer/workflow/pr-url.ts:62-64` · key lines: 63

```ts
export function ticketPrUrl(ticket: Pick<Ticket, 'repo' | 'repos'>, pr: TicketPr, repoUrl: string | null | undefined, project: ProjectRepositories | undefined): string | null {
  if (pr.repo === null) return prUrl(pr, evidenceRepoOf(ticket, repoUrl, project).repoUrl)
  return project === undefined ? null : prUrl(pr, repoUrl, project)
```

- Что делает: PR без имени берёт адрес оттуда же, откуда Evidence Ticket-а; у Ticket-а с несколькими `Repo:` адреса нет. PR с именем решает `prUrl`, когда известны репозитории Project-а.
- Почему здесь: ticket называет `pr-url.ts` и правило `evidenceRepoOf`; функцию берут вкладки Tickets и Work и Acceptance.
- Без него: `PR: #40` открывал бы PR 40 корня, хотя он может быть из `lib`.
- Требование: [Что происходит и что делаем](../issues/473-window-says-it-once-and-opens-the-right-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Ticket без `Repo:` в Project-е из нескольких репозиториев считается Ticket-ом корня, как и раньше.

## 5. Прежняя сводка остаётся

Code: `src/renderer/canvas/actions/EpicReturns.tsx:92-98` · key lines: 94, 96

```tsx
  const read = useCallback(() => {
    const call = ++asked.current
    setView((before) => ({ value: before.value, reading: true, failed: null }))
    void invoke('epicReturns.read', { projectId, epic }).then((result) => {
      if (call === asked.current) setView((before) => ({ value: result.ok ? result.value : before.value, reading: false, failed: result.ok ? null : result.error }))
    })
  }, [projectId, epic])
```

- Что делает: новое чтение не убирает прежний ответ; неудача тоже его оставляет и добавляет причину.
- Почему здесь: ticket называет `EpicReturns.tsx`; чтение у вкладки Work и popover-а общее.
- Без него: сводка исчезала бы на всё время чтения.
- Требование: [Что происходит и что делаем](../issues/473-window-says-it-once-and-opens-the-right-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сводка сдвигается на строку вниз, пока идёт чтение.

## 6. Focus остаётся в popover-е

Code: `src/renderer/pipeline/TicketPath.tsx:225-228` · key lines: 227

```tsx
  const retried = useRef(false)
  useLayoutEffect(() => {
    if (retried.current && document.activeElement === document.body) heading.current?.closest<HTMLElement>('[role="dialog"]')?.focus()
  }, [view])
```

- Что делает: если после Retry кнопка ушла и focus оказался на странице, отдаёт его самому popover-у.
- Почему здесь: ticket называет `TicketPath.tsx`; кнопка исчезает вместе с причиной.
- Без него: клавиатура и screen reader оказывались бы в начале страницы.
- Требование: [Что происходит и что делаем](../issues/473-window-says-it-once-and-opens-the-right-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в настоящем Chromium не проверялось: только jsdom.

## 7. Слова для Assistant-а

Code: `src/shared/schedules/schedule.ts:177-177` · key lines: 177

```ts
export const missedReasonWords = (reason: string): string => (reason === 'Mac asleep' ? 'computer asleep' : reason)
```

- Что делает: переводит причину пропуска из истории в слова окна.
- Почему здесь: ticket просит переводить на выходе и не трогать историю. Функцию берут `lastRunsOf` и `scheduleNote`.
- Без него: на Windows Assistant говорил бы человеку «Mac asleep».
- Требование: [Что происходит и что делаем](../issues/473-window-says-it-once-and-opens-the-right-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: окно переводит само, своим кодом ticket-а 465: два места с одним переводом.

## 8. Разные действия — разные id

Code: `src/renderer/palette/commands.ts:754-755` · key lines: 755

```ts
      // An id per action: the row selected for a check must not become a restart under the person's Enter.
      id: `update-${step.kind}`,
```

- Что делает: даёт строке id по действию: проверка, сборка, перезапуск.
- Почему здесь: ticket называет `commands.ts`. Command palette держит выбор по id, поэтому выбор снимается, когда действие сменилось.
- Без него: строка под Enter могла стать перезапуском между взглядом и нажатием.
- Требование: [Что происходит и что делаем](../issues/473-window-says-it-once-and-opens-the-right-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: версия новой сборки в id не входит: выбранная сборка может стать более новой.

## 9. Что сознательно не меняли

- Тексты main со словами «Couldn't check:»: их показывает и скрипт проверки машины.
- Файл истории Schedule-ов и `src/main/schedules/`.
- Acceptance без известного репозитория не показывает Open PR, как и раньше.

## 10. Как проверено

- На базе новые test-ы красные; с исправлением зелёные, по десять раз каждый. Команды с exit code — в разделе «Готово, когда» ticket-а.
- 20 mutant-ов, все красные. typecheck, eslint изменённых файлов и `check-feature-docs` — exit 0.
- gate fast, e2e и окно Electron не запускались.

## Проверить себя

### 1. Почему у `PR: #40` Ticket-а с `Repo: shop` и `Repo: lib` нет ссылки, хотя shop — корень?
Ответ: строка не говорит, в каком из двух репозиториев этот PR. Ссылка могла бы открыть чужой.
Строки: `src/renderer/workflow/pr-url.ts:62-64`

### 2. Что сделает Enter, если проверка обновлений под выбранной строкой успела стать перезапуском?
Ответ: ничего. У нового действия другой id, выбор снят, и под списком сказано, какая строка ушла.
Строки: `src/renderer/palette/commands.ts:754-755`

### 3. Почему значок Health не жёлтый, когда единственная строка не в порядке ещё проверяется?
Ответ: её `unknown` — это «ещё не знаем», а не неудача; функция отдаёт `pending`, серое кольцо.
Строки: `src/shared/health/severity.ts:93-98`
