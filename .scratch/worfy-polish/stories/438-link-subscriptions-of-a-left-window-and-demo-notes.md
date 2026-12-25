# Code story — worfy-polish 438: Linked machine не следит за окном, которого уже нет, и не получает уведомлений Demo project

Kind: pr · Epic: worfy-polish · Ticket: 438 · PR: - · Language: ru

## 1. Что было не так

Окно, которое показывало Project другой Machine и загрузило новую страницу, не снимало там пять подписок: пути Ticket-ов, Results, Run, Work track, Epic overview. Они жили до конца связи. Кроме того, Linked machine получала уведомления Demo project, которого для неё не существует.

- Требование: [Что происходит и что делаем](../issues/438-link-subscriptions-of-a-left-window-and-demo-notes.md#что-происходит-и-что-делаем)

## 2. Пять подписок в общем списке

Code: `src/main/ipc/linked.ts:149-154` · key lines: 151, 153, 154

```ts
  'ticketPath.open': { close: 'ticketPath.close', key: 'projectId', spelling: 'as-sent' },
  'results.get': { close: 'results.close', key: 'projectId', spelling: 'as-sent' },
  'runs.open': { close: 'runs.close', key: ['projectId', 'run'], spelling: 'as-sent' },
  // One period of a Project at a time, whichever it is: its close names the Project alone.
  'workTrack.watch': { close: 'workTrack.unwatch', key: 'projectId', spelling: 'as-sent' },
  'epic.watch': { close: 'epic.unwatch', key: ['projectId', 'epic'], spelling: 'as-sent' },
```

- Что делает: по этому списку main считает окна на каждой подписке и сам закрывает её на Linked machine, когда ушло последнее.
- Почему здесь: ticket называет этот список и пять пропущенных каналов.
- Без него: подписка ушедшего окна живёт до конца связи, а закрытие в одном окне снимает её и у второго.
- Требование: [Что происходит и что делаем](../issues/438-link-subscriptions-of-a-left-window-and-demo-notes.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сервисы Linked machine в test-ах — замены, настоящих чтений GitHub нет. Подписку без закрывающего вызова test списка не увидит.

## 3. Подписка, названная двумя полями

Code: `src/main/ipc/linked.ts:194-199` · key lines: 195, 198

```ts
  if (typeof rule.key !== 'string') {
    const named = rule.key.map((key) => [key, fields[key]] as const)
    if (named.some(([, value]) => typeof value !== 'string')) return undefined
    const root = JSON.stringify(named)
    return { id: `${machine}\0${rule.close}\0${root}`, root, close: Object.fromEntries(named) }
  }
```

- Что делает: берёт из ввода только поля, которыми подписку называют и открытие, и закрытие, и собирает из них ввод закрытия.
- Почему здесь: `runs.open` несёт ещё `patches`, а `runs.close` — нет, поэтому сравнить весь ввод целиком нельзя.
- Без него: закрытие Run не нашло бы свою подписку, или два Run одного Project считались бы одной.
- Требование: [Что происходит и что делаем](../issues/438-link-subscriptions-of-a-left-window-and-demo-notes.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ввод без нужного поля не считается; такой вызов отклонит схема канала, отдельного test-а нет.

## 4. Уведомление Session из Demo project остаётся на своей Machine

Code: `src/main/notify.ts:474-476` · key lines: 476

```ts
    this.display.show({ title: here(title), body: clip(here(body)), ...rest, ...(review === undefined ? {} : { review }) })
    const { link } = this
    if (link === undefined || localProjectIn('note', { sessionId: rest.sessionId, cwd, root: rest.projectRoot }) !== null) return
```

- Что делает: показывает уведомление у себя, а на Linked machine не посылает, если папка Session, её cwd или корень Project-а лежат в Project-е только для этой Machine.
- Почему здесь: ticket просит менять в `notify.ts` только отправку на link и называет готовую проверку в `caller.ts`.
- Без него: Linked machine показывала имя папки Demo project и текст агента, а клик отклонялся.
- Требование: [Что происходит и что делаем](../issues/438-link-subscriptions-of-a-left-window-and-demo-notes.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Demo project в test-е задан папкой, которой нет на диске; две настоящие машины не проверялись.

## 5. То же для Ticket-а Demo project

Code: `src/main/notify.ts:573-576` · key lines: 576

```ts
    if (project?.id === undefined) return true
    const { id, name } = project
    // A Project local to this Machine does not exist for a Linked machine, as in Notifier.notify.
    if (localProjectIn('ticket-note', { projectId: id }) !== null) return true
```

- Что делает: не посылает на Linked machine уведомление о Ticket-е, который ждёт человека или машину, если его Project — только для этой Machine.
- Почему здесь: это вторая отправка уведомлений на link в этом файле. Review считал её закрытой, test показал обратное.
- Без него: Ticket Demo project с `Waits: owner` показывался на каждой Linked machine с именем Project-а.
- Требование: [Что происходит и что делаем](../issues/438-link-subscriptions-of-a-left-window-and-demo-notes.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящий шаблон Demo project в test-е не создаётся, его ключ собран так же, как у репозитория без `origin`.

## 6. Что сознательно не меняли

`asks.get`, `projectPulse.get` и `acceptance.get` закрывающего вызова не имеют: одна подписка на Linked machine до конца связи. Два окна с разными периодами Work track одного Project получают изменения последнего открытого.

- Требование: [Итог](../issues/438-link-subscriptions-of-a-left-window-and-demo-notes.md#итог)

## 7. Как проверено

- `node scripts/vitest-electron.mjs` на двух изменённых файлах test-ов с `--repeats 9`: exit 0; 17 новых test-ов красные без исправления.
- `node scripts/vitest-electron.mjs` на 24 файлах test-ов link и уведомлений: exit 0.
- `pnpm typecheck`: exit 0; eslint на изменённых файлах: exit 0. Из 10 mutant-ов 9 красные, десятый ничего не меняет.

- Требование: [Готово, когда](../issues/438-link-subscriptions-of-a-left-window-and-demo-notes.md#готово-когда)

## Проверить себя

### 1. Почему Work track назван только Project-ом, хотя открытие несёт и период?
Ответ: закрытие называет только Project, а на той стороне окно следит за одним периодом Project-а.
Строки: `src/main/ipc/linked.ts:152-153`

### 2. Два окна смотрят один Run, одно закрылось. Что уйдёт на Linked machine?
Ответ: ничего: закрытие уходит, только когда ушло последнее окно.
Строки: `src/main/ipc/linked.ts:221-223`

### 3. Почему проверке уведомления мало одного cwd?
Ответ: до init cwd неизвестен, и он может уйти из папки Project-а; тогда отвечают папка Session из registry или корень Project-а.
Строки: `src/main/notify.ts:476`
