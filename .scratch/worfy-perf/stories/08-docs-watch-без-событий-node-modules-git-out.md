# Code story — worfy-perf 08: Docs watch без событий node_modules, .git и out в JS

Kind: pr · Epic: worfy-perf · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Docs watch ставил один рекурсивный `fs.watch` на корень Project-а. Каждая запись в `node_modules`, `.git` и `out` доходила
до обработчика событий в JS на main thread и только там отбрасывалась по имени. Contract test этого Ticket-а против
прежнего механизма: 10 000 файлов в эти три папки — 19 469 вызовов обработчика.

- Требование: [Что происходит](../issues/08-docs-watch-без-событий-node-modules-git-out.md#что-происходит)

## 2. Watch-ится только корень и папки, где лежат документы

Code: `src/main/docs/watch.ts:390-407` · key lines: 394, 396, 398, 402

```ts
    /** Watches each folder of `folders` at the top, and only those; `settle` reports a new one again later. */
    const look = (settle: boolean): void => {
      const now = new Set<string>()
      const rest = new Set<string>()
      for (const entry of list(root)) if (entry.folder) (wanted.has(entry.name.toLowerCase()) ? now : rest).add(entry.name)
      others = rest
      for (const name of [...below.keys()]) if (!now.has(name)) unwatch(name)
      for (const name of now) {
        if (below.has(name) || !watchBelow(name) || !settle) continue
        for (const delay of settleMs) {
          const timer = setTimeout(() => {
            timers.delete(timer)
            if (below.has(name)) report(name)
          }, delay)
          timers.add(timer)
        }
      }
    }
```

- Что делает: читает верх корня и держит рекурсивный watch ровно на тех папках первого уровня, которые названы в
  `folders` (без учёта регистра, но под именем с диска); папка, которой больше нет, теряет watch. Новая папка
  сообщается ещё раз через `settleMs`, потому что поток её watch-а стартует с задержкой.
- Почему здесь: Ticket называет `src/main/docs/watch.ts`; механизм Ticket выбирает сам («Что строить», пункт 1).
  Почему не рекурсивный watch на каждую папку первого уровня, кроме трёх: на macOS закрытие каждого watch-а
  перестраивает общий поток FSEvents libuv и ждёт этого на main thread — замер для Ticket-а: 21 watch закрываются за
  50–100 ms одним блоком (Итог Ticket-а).
- Без него: события всей папки, включая `node_modules`, снова шли бы в JS; без `settleMs` ADR, записанный в только что
  созданную `docs` в первые миллисекунды, был бы не виден до следующей правки.
- Требование: [Что строить, пункты 1 и 2](../issues/08-docs-watch-без-событий-node-modules-git-out.md#что-строить)
- Риски и пробелы test-ов: папка документов с другим регистром (`Docs`) watch-ится, но события `Docs/adr/...` прежний
  `isWatchedPath` не узнаёт — так было и до Ticket-а.

## 3. Watch корня: что приходит на верхнем уровне

Code: `src/main/docs/watch.ts:419-437` · key lines: 429, 430, 431

```ts
    const top = watch(
      root,
      false,
      (event, kind) => {
        if (closed) return
        if (event === null) {
          lookAgain()
          return report(null)
        }
        // The root itself, gone (Windows).
        if (namesTheFolder(event, paths.isAbsolute)) return report(event)
        if (skipped(event) || (kind === 'change' && others.has(event))) return
        if (kind !== 'change') lookAgain()
        report(event)
      },
      (error) => {
        if (!closed) onError(error)
      },
    )
```

- Что делает: watch корня без рекурсии. Полный путь (корень удалён на Windows) уходит в DocsWatcher как раньше.
  `change` папки, которая не watch-ится, и любое событие `node_modules`, `.git`, `out` отбрасываются сразу. Имя, которое
  появилось или ушло, заново читает верх корня.
- Почему здесь: Ticket, «Что строить», пункт 1: «неглубокий watch самого корня, который замечает новую папку первого
  уровня»; пункт 3 — Windows. На Windows такой watch, ожидается, сообщает `change` папки при записи прямо в неё (время
  записи папки) — не измерено, см. Итог.
- Без него: новая папка `docs` не получила бы watch; на Windows каждая запись в `node_modules` давала бы чтение верха
  корня.
- Требование: [Что строить, пункт 3](../issues/08-docs-watch-без-событий-node-modules-git-out.md#что-строить)
- Риски и пробелы test-ов: поведение Windows проверено только unit test-ом с `path.win32` и stand-in watch-ем; contract
  test на Windows впервые пройдёт в CI.

## 4. DocsWatcher называет свои папки

Code: `src/main/docs/watch.ts:785-789` · key lines: 787, 788

```ts
  /** The folders at the top of the root the documents live in: `docs` (the ADRs) and the first folder of the Product Session folder. */
  private folders(): string[] {
    const product = this.options.productDir?.[0]
    return product === undefined || product === ADR_PARTS[0] ? [ADR_PARTS[0]!] : [ADR_PARTS[0]!, product]
  }
```

- Что делает: `docs` всегда; `product` в Silent mode; в Full mode `docs/product` уже внутри `docs`.
- Почему здесь: обработчик DocsWatcher читает только `HANDOFF.md`, `docs/adr` и Product Session folder — остальные
  имена он отбрасывал и до Ticket-а.
- Без него: в Silent mode темы Product Session в `product/` перестали бы обновляться.
- Требование: [Что строить, пункт 2](../issues/08-docs-watch-без-событий-node-modules-git-out.md#что-строить)
- Риски и пробелы test-ов: новый вид документа вне этих папок потребует добавить его папку сюда.

## 5. Что сознательно не меняли

Обработчик событий DocsWatcher, правила удалённого корня (worfy-windows 27, 36, 38) и чтения после старта остались
прежними: новый watch отдаёт события с теми же именами относительно корня. Budget test и fixture Ticket-а 01 не
тронуты; файла `docs-watch` в `test/perf/known/` не было.

## 6. Как проверено

Сначала красный: contract test с прежним механизмом под новыми именами дал 19 469 вызовов вместо 0. После — 0 на macOS.
Mutant-ы: watch всех папок, кроме трёх, и watch всех папок вообще — красные в unit и contract test-ах; без отбрасывания
имён на корне и без нового просмотра верха — шесть красных test-ов. Test-ы модуля (17 файлов) — exit 0;
`pnpm test:perf -t docs-watch` — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему не взят пример из Ticket-а — рекурсивный watch на каждую папку первого уровня, кроме трёх?
   - Ответ: на macOS закрытие каждого watch-а перестраивает общий поток FSEvents на main thread (около 3 ms на watch), а
     документам нужны одна-две папки.
   - Строки: `src/main/docs/watch.ts:390-407`
2. На Windows агент создаёт файл прямо в `src/`. Что дойдёт до DocsWatcher?
   - Ответ: ничего: `change` папки `src`, которая есть в `others`, отбрасывается у watch-а корня.
   - Строки: `src/main/docs/watch.ts:429-431`
3. Папку `docs` удалили. Что станет с её рекурсивным watch-ем?
   - Ответ: событие `rename` корня заново читает верх; `docs` там нет, и её watch закрывается (`unwatch`).
   - Строки: `src/main/docs/watch.ts:394-396`
