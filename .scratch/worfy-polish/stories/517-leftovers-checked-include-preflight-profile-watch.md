# Code story — worfy-polish 517: Остатки 511: старое сообщение после «Checked, include», полное имя ветки, Profile без перезапуска

Kind: pr · Epic: worfy-polish · Ticket: 517 · PR: - · Language: ru

## 1. Что было не так

После удачного «Checked, include» в статусе оставалось «Could not include Ticket 02» и закрывало текст ожидания. Изменённый Profile действовал только после перезапуска worfy. Preflight блокировал `worktree.base: refs/heads/develop`, хотя worfy читает его как `develop`. Проверка журнала I3 пропускала любое число повторов `claimed`.

- Требование: [Что делаем](../issues/517-leftovers-checked-include-preflight-profile-watch.md#что-делаем)

## 2. Взгляд на файл Profile-а

Code: `src/main/workflow/watch.ts:670-689` · key lines: 686

```ts
    const look = async (): Promise<boolean> => {
      const file = await fileState(path)
      if (this.closed) return false
      if (file === null) return true
      // Written between that ask and this look, it may be another one.
      if (read === null && file.changedAt < askedAt - FILE_CLOCK_MS) read = file.key
      if (file.key === read || (refused?.key === file.key && Date.now() < refused.until)) return true
      const next = await this.readLayout(undefined, () => undefined).catch((error: unknown) => failedLayout(this.options.root, error instanceof Error ? error.message : String(error)))
      if (this.closed) return false
      if (next.failed || next.profileFile === undefined) {
        const times = refused?.key === file.key ? refused.times + 1 : 0
        if (times === 0) console.warn(`[workflow] ${this.options.root}: the changed Profile does not answer, so the one before it holds: ${next.reason ?? 'no reason given'}`)
        refused = { key: file.key, times, until: Date.now() + this.layoutWait(times) }
        return true
      }
      read = file.key
      if (isDeepStrictEqual(next, layout)) return true
      onProfileChange()
      return false
    }
```

- Что делает: сравнивает состояние файла с тем, при котором Profile прочитан. Файл изменился — спрашивает Profile заново. Ответ другой — сообщает об этом и больше не смотрит; тот же — ничего не меняет; не ответил — остаётся прежний, а следующий вопрос будет после паузы или нового сохранения.
- Почему здесь: ticket называет `src/main/workflow/watch.ts` среди своих файлов. Взгляд по времени файла не держит handle: на Windows иначе нельзя переименовать папку Profile-а.
- Без него: новый `worktree.base`, `workflow.finish` или `tickets.root` ждал бы перезапуска, а файл, сохранённый наполовину, убрал бы список Ticket-ов с экрана.
- Требование: [Что делаем](../issues/517-leftovers-checked-include-preflight-profile-watch.md#что-делаем)
- Риски и пробелы test-ов: изменение реестра Harness-а без изменения `profile.json` не замечается. Удалённый Profile остаётся в силе до перезапуска. Test идёт с настоящими скриптами Harness-а, но на Windows здесь не запускался.

## 3. Новый watch для тех же подписчиков

Code: `src/main/workflow/watch.ts:1386-1392` · key lines: 1389

```ts
  private async profileChanged(key: string): Promise<void> {
    const project = this.projects.get(key)
    if (!project) return
    project.profileChanged = true
    const watchAgain = await this.hold(key)
    await watchAgain()
  }
```

- Что делает: закрывает watch Project-а и создаёт новый по изменённому Profile-у. Подписчики остаются, им уходит разница между прежней и новой моделью.
- Почему здесь: ticket требует перечитывать Profile при его изменении. `hold` уже делает это для переноса файлов workflow; второй способ перезапуска не понадобился.
- Без него: пришлось бы менять папку, ветку и fetch внутри работающего watch-а по отдельности.
- Требование: [Что делаем](../issues/517-leftovers-checked-include-preflight-profile-watch.md#что-делаем)
- Риски и пробелы test-ов: пока новый watch стартует, окно показывает прежний список.

## 4. Причина отказа отдельно от сообщения Run-а

Code: `src/main/autopilot/run.ts:1218-1226` · key lines: 1225

```ts
  refusal: IncludeRefusal | null = null
  private said: string | null = null
  get message(): string | null {
    return this.said
  }
  set message(text: string | null) {
    this.said = text
    if (text !== null) this.refusal = null
  }
```

- Что делает: хранит причину неудачного «Checked, include» рядом с сообщением Run-а. Новое сообщение убирает её, включение этого Ticket-а тоже.
- Почему здесь: ticket требует снимать причину при успехе и называет `src/main/autopilot/run.ts`. Раньше она записывалась поверх текста ожидания, и вернуть его было нечем.
- Без него: после второго, удачного нажатия человек видел бы, что Ticket не включён.
- Требование: [Что делаем](../issues/517-leftovers-checked-include-preflight-profile-watch.md#что-делаем)
- Риски и пробелы test-ов: если отказали два Ticket-а подряд, видна причина последнего; пометка первого остаётся на карточке.

## 5. Конец задачи меняет только число задач

Code: `src/main/autopilot/run.ts:5081-5082` · key lines: 5082

```ts
      // The count alone: a Ticket given back since the stop by Checked, include is not in `run` (worfy-polish ticket 517).
      this.last.set(run.projectId, { ...last, backgroundTasks: n })
```

- Что делает: в состоянии остановленного Run-а меняет только число фоновых задач.
- Почему здесь: не записано: дефект найден при работе над пунктом 1, в ticket-е его нет.
- Без него: состояние собиралось бы заново из остановленного Run-а: пометка возвращалась бы, а Ticket пропадал из `resumable`.
- Требование: [Что делаем](../issues/517-leftovers-checked-include-preflight-profile-watch.md#что-делаем)
- Риски и пробелы test-ов: test проверяет одну задачу, начатую человеком.

## 6. Полное имя ветки в preflight

Code: `harness/bin/preflight:457-459` · key lines: 459

```js
    // Written in full, `refs/heads/develop` is the branch develop and `refs/remotes/upstream/dev` the one of upstream, as worfy
    // reads them. The base is origin's branch, or a local one in a repository without origin (checkOrigin).
    BASE = BASE.replace(/^refs\/heads\/(?:origin\/)?/, "origin/").replace(/^refs\/remotes\//, "")
```

- Что делает: сводит полное имя к короткому: `refs/heads/develop` — ветка `develop` у `origin`, `refs/remotes/upstream/dev` — `dev` у `upstream`.
- Почему здесь: ticket требует понимать полное имя так же, как worfy, и называет `harness/bin/preflight`. Локальную ветку в репозитории без `origin` выбирает `checkOrigin`.
- Без него: preflight отвечал бы `BLOCKED: no ref refs/heads/develop`.
- Требование: [Что делаем](../issues/517-leftovers-checked-include-preflight-profile-watch.md#что-делаем)
- Риски и пробелы test-ов: `land` и guard полного имени не понимают; они вне этого ticket-а.

## 7. I3: один повтор на Ticket

Code: `test/autopilot-invariants.ts:180-185` · key lines: 183

```ts
    const next = events[index + 1]
    if (next?.kind === 'side-effects-checked' && next.ticket === event.ticket) return false
    const begun = events.slice(0, index).findLast((each) => each.kind !== 'ticket-status')?.kind
    if (repeated.has(event.ticket) || !(event.unread === true || begun === 'run-started' || begun === 'run-continued')) return true
    repeated.add(event.ticket)
    return false
```

- Что делает: пропускает строку прямо перед `side-effects-checked` этого Ticket-а и ещё одну на Ticket до следующей `run-continued` или `wave-started`. Остальные повторы — нарушение.
- Почему здесь: ticket называет `test/autopilot-invariants.ts` и требует разрешить один повтор на Ticket. Отсчёт заново с каждой Wave нужен потому, что непрочитанную ветку Run отмечает в конце каждой Wave.
- Без него: Run, который пишет одну и ту же строку при каждом чтении, прошёл бы проверку.
- Требование: [Что делаем](../issues/517-leftovers-checked-include-preflight-profile-watch.md#что-делаем)
- Риски и пробелы test-ов: правило работает и в e2e сценариях сбоев, а они здесь не запускались.

## Проверить себя

### 1. Человек сохранил Profile со сломанным JSON. Что покажет окно?
Ответ: Прежний список Ticket-ов. Прежний Profile действует, пока новый не ответит; следующее сохранение проверяется сразу.
Строки: `src/main/workflow/watch.ts:679-683`

### 2. Ticket 02 не удалось включить, потом Run начал ожидание со своим текстом. Что в статусе?
Ответ: Текст ожидания: любое новое сообщение Run-а убирает причину отказа.
Строки: `src/main/autopilot/run.ts:1223-1226`

### 3. Почему строка перед `side-effects-checked` не входит в счёт повторов?
Ответ: Её пишет каждое нажатие «Checked, include», даже сразу после `run-continued`, где уже есть свой повтор.
Строки: `test/autopilot-invariants.ts:180-181`
