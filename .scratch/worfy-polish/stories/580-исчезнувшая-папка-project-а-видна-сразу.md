# Code story — worfy-polish 580: Перенесённая папка Project-а или вынутый диск видны сразу

Kind: pr · Epic: worfy-polish · Ticket: 580 · PR: - · Language: ru

## 1. Что было не так

Папку Project-а перенесли целиком — система не присылает ни одного события, и worfy показывал прежние Ticket-ы до
случайного следующего чтения. На двух машинах один Project, чьи пункты не читаются, останавливал Assistant-а и для всех остальных.

- Требование: [Что случилось](../issues/580-исчезнувшая-папка-project-а-видна-сразу.md#что-случилось)

## 2. Раз в минуту — взгляд на саму папку

Code: `src/main/workflow/watch.ts:720-738` · key lines: 724, 727, 730, 731, 732

```ts
  private followFolder(): void {
    const { root, folderLookMs } = this.options
    if (folderLookMs === undefined) return
    const look = async (before?: string | null): Promise<void> => {
      const now = await folderIdentity(root)
      if (this.closed) return
      // Without a layout yet, the first read is still to come.
      if (before !== undefined && now !== before && this.layout !== null) {
        if (!this.layout.failed) {
          // The branches too: what is read from a commit is not read again for a change of the folder alone.
          this.schedule('checkout')
          this.schedule('branches')
        } else if (now !== null) this.retryFailedLayout()
      }
      this.folderTimer = setTimeout(() => void look(now), folderLookMs)
      this.folderTimer.unref?.()
    }
    void look()
  }
```

- Что делает: сравнивает папку с той, что была при прошлом взгляде. Пропала, вернулась или стала другой — просит обычное чтение Project-а. Если при старте папки не было, спрашивает Profile сразу, как только она появилась.
- Почему здесь: `watch.ts` назван в ticket-е, и он же требует сообщать тем же путём, что и о Workflow folder. Поэтому взгляд только просит чтение, а причину, поиск папки и новое слежение дают прежние `checkFolder` и `awaitTicketsRoot`.
- Без него: после переноса папки чтения нет, и причина не появляется. Диск, вставленный после старта, ждал бы повтора вопроса о Profile до 5 минут.
- Требование: [Что делаем](../issues/580-исчезнувшая-папка-project-а-видна-сразу.md#что-делаем)
- Риски и пробелы test-ов: test-ы переносят папку, а слежение в них молчит. Вынутый диск этот взгляд не спасает: см. шаг 5. Windows и сетевой диск не проверены.

## 3. Минута задаётся в hub-е

Code: `src/main/workflow/watch.ts:1344-1347` · key lines: 1345

```ts
    return WorkflowWatcher.start({
      folderLookMs: PROJECT_FOLDER_LOOK_MS,
      ...this.options,
      root: key,
```

- Что делает: каждый открытый Project получает взгляд раз в минуту; test передаёт свой промежуток.
- Почему здесь: на один Project — один watcher на всех подписчиков, значит и один `stat` в минуту. Отдельный взгляд Acceptance из ticket-а 572 поэтому убран: причину он получает из hub-а.
- Без него: взглядов нет, watcher сам их не начинает.
- Требование: [Что делаем](../issues/580-исчезнувшая-папка-project-а-видна-сразу.md#что-делаем)
- Риски и пробелы test-ов: пробелов не найдено.

## 4. Нечитаемый Project стоит только своих пунктов

Code: `src/main/ipc/assistant-home-acts.ts:76-84` · key lines: 82, 83

```ts
  // One Project that cannot be read costs its own items alone; `assistantHome.items` names it to the home (`notRead`).
  const reads = new ScopeReads()
  /** The items the home knows of: those of the Projects a Linked machine may see; `unread`: those of one cannot be read now. */
  const known = (): { items: AttentionItem[]; unread: boolean } => {
    const core = deps.core()
    if (core === null) throw new Error(NOT_READY)
    const read = deps.projects().flatMap((project) => (project.localOnly === true ? [] : [reads.items(core, project.id)]))
    return { items: read.flatMap((items) => items ?? []), unread: read.includes(null) }
  }
```

- Что делает: читает пункты каждого Project-а отдельно и помнит, что какой-то не прочитался. Ненайденный пункт тогда получает отказ «сейчас не читается», а не «уже нет».
- Почему здесь: `items()` этого файла назван в ticket-е, а `ScopeReads` уже делает то же в `assistant-home.ts`.
- Без него: исключение одного файла доходило до `serve` и `act`, и ни Duty, ни действия не принимались ни для одного Project-а.
- Требование: [Что делаем](../issues/580-исчезнувшая-папка-project-а-видна-сразу.md#что-делаем)
- Риски и пробелы test-ов: пока Project не читается, `serve` не переносит отметки счётчиков о его пунктах; они приходят со следующим `serve`. Test-а на это нет.

## 5. Что сознательно не меняли

Диск, вынутый на ходу, на Mac обрывает весь процесс worfy: libuv падает на слежении chokidar за одиночным файлом. Это старше правки, его
чинит worfy-polish 590. Поэтому страницы обещают только перенесённую папку.

Ответы `assistantHome.serve` и `assistantHome.act` не получили поля `notRead`: пропущенный Project home узнаёт из `assistantHome.items`, где это
поле уже есть. Needs you по-прежнему держит вопросы Ticket-ов из последнего удачного чтения (worfy-polish 428) и о папке не говорит.

## 6. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9 -t "no event tells" test/contract/project-folder-later.test.ts`: exit 0. Семь test-ов красные без правки; ещё два держат `close()` во время взгляда и `now !== null`, каждый красный на своём mutant-е.
- `node scripts/vitest-electron.mjs --repeats 9 -t "ticket 572" test/contract/acceptance-service.test.ts`: exit 0, теперь через настоящий hub.
- `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts`: exit 0; без правки новый test красный.
- `types.sh`, eslint по изменённым файлам, `node scripts/check-feature-docs.mjs`: exit 0.

## Проверить себя

### 1. Почему при пропаже папки просят и чтение веток, а не одних Ticket-ов?
Ответ: Когда Ticket-ы берутся из commit-а основной ветки, изменение папки само по себе их не перечитывает. Чтение веток спрашивает git, он не отвечает, и тогда читается папка, которой нет.
Строки: `src/main/workflow/watch.ts:720-738`

### 2. Кто после возврата папки ставит слежение заново?
Ответ: Не этот взгляд. Он только просит чтение; оно находит, что папки нет, и включает прежний поиск каждые 2 секунды, который и создаёт слежение.
Строки: `src/main/workflow/watch.ts:720-738`

### 3. Почему ненайденный пункт иногда не называют исчезнувшим?
Ответ: Он может принадлежать Project-у, чьи пункты сейчас не читаются. Сказать «уже нет» было бы неправдой.
Строки: `src/main/ipc/assistant-home-acts.ts:76-84`
