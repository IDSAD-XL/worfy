# Code story — worfy-polish 317: Очередь Autopilot-а: исчезнувший Epic не «done», отложенный done не останавливает очередь

Kind: pr · Epic: worfy-polish · Ticket: 317 · PR: - · Language: ru

## 1. Что было не так

Когда у Epic-а очереди кончались Wave-ы, Run ошибался в двух случаях. Папку Epic-а переименовали, Ticket-ов нет — и journal
говорил `done` без единой Wave. Ticket-ы влиты, но их отметка done ещё ждала в docs queue `land` — и Run вставал, не начав
следующий Epic.

- Требование: [Что происходит](../issues/317-очередь-autopilot-исчезнувший-epic-и-отложенный-done.md#что-происходит)

## 2. Одно правило «сделан»

Code: `src/shared/workflow/waves.ts:74-75` · key lines: 75

```ts
export const isDone = (ticket: Pick<Ticket, 'state'> & Partial<Pick<Ticket, 'fromBranch' | 'donePending'>>): boolean =>
  (ticket.state === 'done' && !doneOnlyInBranch(ticket)) || donePending(ticket)
```

- Что делает: Ticket сделан, если он done в checkout-е или влит, а его отметка ждёт в docs queue. Done только в невлитой ветке — ещё нет.
- Почему здесь: Ticket называет `waves.ts` в разделе «Где в коде» и просит одно правило на три файла; готовая Wave уже считала так.
- Без него: очередь останавливалась с `no-ready-wave`, хотя готовая Wave и run по названным Ticket-ам считали те же Ticket-ы сделанными.
- Требование: [Готово, когда](../issues/317-очередь-autopilot-исчезнувший-epic-и-отложенный-done.md#готово-когда)
- Риски и пробелы test-ов: открытый Ticket с отметкой в docs queue готовая Wave по-прежнему берёт; случай не менялся.

## 3. Epic без Ticket-ов — свой исход

Code: `src/shared/autopilot/epic-queue.ts:102-105` · key lines: 103, 104

```ts
  const own = new Map(model.tickets.filter((ticket) => ticket.epic === epic).map((ticket) => [ticket.num, ticket]))
  if (own.size === 0) return showsWhatIsGone(model) ? { kind: 'next', outcome: 'no-tickets' } : { kind: 'stop' }
  const left = [...own.values()].filter((ticket) => !isDone(ticket))
  if (left.length === 0) return { kind: 'next', outcome: 'done' }
```

- Что делает: нет ни одного Ticket-а — исход `no-tickets`, и очередь идёт дальше. Но если в модели нет Ticket-ов вообще или читали рабочую папку вместо main, run останавливается. Остальное решает общее правило «сделан».
- Почему здесь: `epicOutcome` решает судьбу Epic-а, когда его Wave-ы кончились; Ticket называет его в «Где в коде».
- Без него: пустой список Ticket-ов давал «ничего не осталось», то есть `done`. А без проверки чтения одна пропавшая папка пропустила бы всю очередь: `epic-status` отвечает на неё пустым списком и exit 0.
- Требование: [Готово, когда](../issues/317-очередь-autopilot-исчезнувший-epic-и-отложенный-done.md#готово-когда)
- Риски и пробелы test-ов: Run, который продолжается после перезапуска, такой Epic не пропускает: он ждёт решения человека, как и раньше.

## 4. Человек видит причину

Code: `src/shared/ipc/autopilot.ts:449-455` · key lines: 455

```ts
const QUEUE_STATUS_WORDS: Record<QueueEpicStatus, string> = {
  done: 'done',
  running: 'running',
  next: 'next',
  'waits-owner': 'skipped: waits for the owner',
  elsewhere: 'skipped: runs on another Machine',
  'no-tickets': `skipped: ${NO_TICKETS_WORDS}`,
```

- Что делает: tooltip строки run-а говорит, что Ticket-ов не нашлось, и что проверить: переименован Epic или удалён.
- Почему здесь: рамки у исчезнувшего Epic-а может не быть, а tooltip стоит на рамке Epic-а, по которому идёт run. Файл вне списка Ticket-а взят с разрешения Orchestrator-а.
- Без него: в очереди остался бы один из старых статусов, и каждый был бы неправдой.
- Требование: [Готово, когда](../issues/317-очередь-autopilot-исчезнувший-epic-и-отложенный-done.md#готово-когда)
- Риски и пробелы test-ов: Linked machine с прежней версией worfy не принимает состояние с новым словом. В собранном приложении не проверено.

## 5. Отметка в Run history

Code: `src/shared/flight-recorder/from-journal.ts:201-201` · key lines: 201

```ts
const PASSED_OVER: Readonly<Record<EpicFinish, string | null>> = { done: null, 'waits-owner': 'waits for the owner', elsewhere: 'runs elsewhere', 'no-tickets': NO_TICKETS_WORDS, removed: null }
```

- Что делает: по исходу Epic-а говорит, ставить ли отметку в Run history и с какими словами.
- Почему здесь: это таблица по типу `EpicFinish`; новый исход без решения о его отметке не пройдёт typecheck.
- Без него: исчезнувший Epic в Run history выглядел бы как выполненный: без отметки.
- Требование: [Готово, когда](../issues/317-очередь-autopilot-исчезнувший-epic-и-отложенный-done.md#готово-когда)
- Риски и пробелы test-ов: исход из более новой сборки отметки не получает; на это есть test.

## 6. Что сознательно не меняли

- Run из одного Epic-а правило очереди не спрашивает: он останавливается с `no-ready-wave`, как раньше.
- Протокол Linked machines: версия не поднята, цена названа в «Итоге».

## 7. Как проверено

- Одиннадцать новых и изменённых test-ов были красными до правки, test пропавшей папки — тоже; с `--repeats 9` зелёные, exit 0.
- 13 mutant-ов красные.
- Полный gate локально не запускался: полный run — в CI.

## Проверить себя

### 1. Почему очередь не останавливается на исчезнувшем Epic-е, а идёт дальше?
Ответ: делать в нём нечего, а остальные Epic-и ни при чём. Причина остаётся в journal, в tooltip и в Run history, поэтому пропуск не выглядит как выполненная работа.
Строки: `src/shared/autopilot/epic-queue.ts:102-105`, `src/shared/ipc/autopilot.ts:449-455`

### 2. Чем влитый Ticket с отложенной отметкой отличается от Ticket-а, done только в своей ветке?
Ответ: код первого уже в main, не хватает лишь строки статуса. Код второго ещё не влит, поэтому он не сделан, и следующий Epic не начнётся.
Строки: `src/shared/workflow/waves.ts:74-75`
