# Code story — worfy-polish 456: Work track после полуночи, путь Ticket-а и Run history после «Back» не застывают на старом

Kind: pr · Epic: worfy-polish · Ticket: 456 · PR: - · Language: ru

## 1. Что было не так

Три вида показывали старое и сами этого не замечали. Work track после полуночи стоял на вчерашних дорожках под сегодняшней датой. Путь Ticket-а, прочитанный в Queued, оставался таким до перезапуска. Run history живого Run после «← Run history» больше не менялась.

- Требование: [Что происходит и что делаем](../issues/456-views-that-stand-still-midnight-ticket-path-run-history.md#что-происходит-и-что-делаем)

## 2. Work track замечает, что «сегодня» сменилось

Code: `src/renderer/work-track/store.ts:217-221` · key lines: 219, 220

```ts
export function catchUpPeriod(): void {
  const { projectId, period, day } = useWorkTrack.getState()
  if (projectId === null || askedStart === null || periodOf({ period, day }).start === askedStart) return
  void movePeriod({ period, day })
}
```

- Что делает: сравнивает начало периода на экране с началом последнего прочитанного; если они разные, читает заново. Вид зовёт это каждые 15 секунд, пока он на экране.
- Почему здесь: ticket требует читать заново, когда начало текущего периода отличается от начала показанного, и называет этот файл.
- Без него: подпись переходит на новый день, а дорожки и сводка остаются вчерашними.
- Требование: [Что происходит и что делаем](../issues/456-views-that-stand-still-midnight-ticket-path-run-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сон машины показан скачком часов в test-е, настоящий сон не проверялся. Новый период появляется с задержкой до 15 секунд.

## 3. Путь помнит, где стоял его Ticket

Code: `src/main/flight-recorder/ticket-path-reader.ts:412-424` · key lines: 413, 423

```ts
  private stale(entry: Entry, ref: TicketRef): boolean {
    if (entry.standing !== standingOf(ref)) return true
    return entry.state?.state === 'failed' && this.now() - entry.state.at >= POLL_INTERVAL_MS
  }

  /**
   * Whether the Ticket stands elsewhere than when its path was read. Then GitHub is asked at once: its answer of the last
   * minute (GITHUB_READ_INTERVAL_MS) may be older than the move, and the path made of it would be kept.
   */
  private moved(projectId: string, ref: TicketRef): boolean {
    const entry = this.entries.get(this.key(projectId, ref))
    return entry !== undefined && entry.state !== null && entry.standing !== standingOf(ref)
  }
```

- Что делает: сохранённый путь годится, только пока у Ticket-а те же `state` и `statusAt`. Если они сменились, путь читается заново, и GitHub спрашивают сразу, а не берут ответ за последнюю минуту.
- Почему здесь: ticket называет этот файл и просит сравнивать `state` и `statusAt` с моделью.
- Без него: «Returns» пишет, что возвратов не было, хотя Ticket прошёл всю работу.
- Требование: [Что происходит и что делаем](../issues/456-views-that-stand-still-midnight-ticket-path-run-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: GitHub и git в test-ах подставные. Число `↺N` на Card берётся из опроса и до открытия пути не меняется.

## 4. Смена во время чтения

Code: `src/main/flight-recorder/ticket-path-reader.ts:221-232` · key lines: 224, 227, 228

```ts
  private async settled(projectId: string, ref: TicketRef, shared?: SharedRead): Promise<Settled> {
    const entry = this.entries.get(this.key(projectId, ref))
    if (entry?.running) {
      if (entry.runningStanding === standingOf(ref)) return entry.running
      // The Ticket moved on while it is read: that read ends first, so one Ticket is never read twice at once.
      await entry.running
      const now = await this.current(projectId, ref)
      return this.settled(projectId, now, standingOf(now) === standingOf(ref) ? shared : undefined)
    }
    if (entry?.state && !this.stale(entry, ref)) return entry.state
    return this.fetch(projectId, ref, shared)
  }
```

- Что делает: если Ticket сменил статус, пока его читают, ждёт конца этого чтения, берёт Ticket из модели заново и читает ещё раз. Ответ общего поиска по Epic годится, только если за это время ничего не сменилось.
- Почему здесь: через этот метод идут и запрос одного Ticket-а, и «Returns» Epic-а.
- Без него: ответом стал бы путь, собранный до смены, или один Ticket читался бы дважды одновременно.
- Требование: [Что происходит и что делаем](../issues/456-views-that-stand-still-midnight-ticket-path-run-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Ticket берётся из модели, поэтому смена, которой модель ещё не видит, попадёт только в следующий запрос.

## 5. Run history открывает Run снова

Code: `src/renderer/flight-recorder/store.ts:198-213` · key lines: 203, 205, 208, 212

```ts
async function followAgain(view: RunView): Promise<void> {
  ensureSubscribed()
  const mine = { projectId: view.projectId, run: view.run }
  held = mine
  missed = -1
  const result = await invoke('runs.open', { ...mine, patches: true })
  // Left again, or another Run chosen, while main computed this one (openRun).
  if (held !== mine) return
  if (!result.ok) {
    held = null
    useRunHistory.setState((state) => (state.view?.run === view.run ? { view: { ...state.view, error: result.error } } : {}))
    return
  }
  // A change that came before this answer has asked for the whole view already (onPatched): a timeline is on screen.
  onChanged(result.value)
}
```

- Что делает: при возврате снова подписывается на Run и принимает ответ как обычное изменение. Поэтому выбранный ход, раскрытые строки и окно времени остаются.
- Почему здесь: ticket называет этот файл; `src/renderer/session/navigation.ts` не менялся, над ним работали другие ticket-ы.
- Без него: заголовок говорит «running», а новых Wave и остановки не видно.
- Требование: [Что происходит и что делаем](../issues/456-views-that-stand-still-midnight-ticket-path-run-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: список Run-ов перечитывается, только если Run на экране за это время остановился. Окно Electron не проверялось.

## 6. Что сознательно не меняли

Предел опроса, 30 вызовов `gh` за 5 минут, остался прежним. Чтение по запросу в него не входило и раньше.

- Требование: [Что происходит и что делаем](../issues/456-views-that-stand-still-midnight-ticket-path-run-history.md#что-происходит-и-что-делаем)

## 7. Как проверено

- `node scripts/vitest-electron.mjs` на четырёх изменённых файлах test-ов с `--repeats 9`: exit 0; 15 из 17 первых test-ов красные без исправления, после review добавлено ещё 13.
- `node scripts/vitest-electron.mjs` на 21 файле test-ов этих модулей и тех, кто ими пользуется: exit 0.
- `pnpm typecheck`: exit 0; eslint на изменённых файлах: exit 0. 31 mutant красный.

- Требование: [Готово, когда](../issues/456-views-that-stand-still-midnight-ticket-path-run-history.md#готово-когда)

## Проверить себя

### 1. Чтение нового периода после полуночи не удалось. Почему вид не повторяет его каждые 15 секунд?
Ответ: сравнивается начало последнего запрошенного периода, а не показанного. Он уже запрошен, и повторить чтение может Retry.
Строки: `src/renderer/work-track/store.ts:219`

### 2. Почему после смены статуса мало просто прочитать путь ещё раз?
Ответ: ответ GitHub хранится минуту и может быть старше смены. Путь из такого ответа сохранился бы с новым статусом, и его больше не перечитали бы.
Строки: `src/main/flight-recorder/ticket-path-reader.ts:418-424`

### 3. Человек вернулся в Run history и ушёл раньше, чем пришёл ответ. Что станет с ответом?
Ответ: он отбрасывается: Run уже отпущен, и `held` указывает не на этот запрос.
Строки: `src/renderer/flight-recorder/store.ts:204-205`
