# Code story — worfy-results 03: Список результатов в main — время и происхождение

Kind: pr · Epic: worfy-results · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Общего списка того, что сделала работа Project-а, не было: Card-ы лежат на Canvas, скриншоты и клипы — в Evidence
Ticket-ов, прототипы — в папках тем, Code stories — у Ticket-а. ADR-0120 решил, что считается результатом, какое у
него время и откуда он; списка в main, который это считает, не было.

- Требование: [Что происходит](../issues/03-список-результатов-в-main.md#что-происходит)

## 2. Время прототипа: commit, если main знал эту версию, иначе диск

Code: `src/shared/results/rules.ts:48-51` · key lines: 49, 50

```ts
export function prototypeTime(file: { blob: string | null; mtimeMs: number; versions: ReadonlyMap<string, number> | null }): { at: number; from: 'commit' | 'disk' } {
  const committed = file.blob === null ? undefined : file.versions?.get(file.blob)
  return committed === undefined ? { at: file.mtimeMs, from: 'disk' } : { at: committed, from: 'commit' }
}
```

- Что делает: ищет blob файла на диске среди версий, которые файл имел на main-ветке; нашёл — время commit-а, который
  сделал файл таким; нет (файл отличается от всех версий main или main-ветки нет, как в Silent mode) — время на диске.
- Почему здесь: правило времени прототипа — пункт 3 ADR-0120 и пункт 3 «Что строить»; Ticket называет
  `src/shared/results/` для чистых функций.
- Без него: прототип в папке, отставшей от main, встал бы по времени checkout-а, а не по времени, когда его влили.
- Требование: [Что строить](../issues/03-список-результатов-в-main.md#что-строить), пункт 3
- Риски и пробелы test-ов: blob файла на диске даёт `git hash-object` отдельным процессом
  (`src/main/results/sources.ts`, `hashPrototypes`): git переводит переносы строк по своим настройкам, как при
  сравнении с commit-ом, поэтому файл с CRLF при `core.autocrlf` остаётся версией main — contract test с autocrlf.
  Файл больше 8 MB не хешируется и всегда встаёт по диску.

## 3. Две темы одного экрана — один скриншот

Code: `src/shared/results/rules.ts:134-147` · key lines: 135, 140, 141

```ts
      const themed = found.kind === 'screenshot' ? themeOf(found.path) : null
      const screen = themed?.screen ?? found.path
      const kept = byScreen.get(screen)
      if (kept !== undefined) {
        // The other theme of a screen already met: the light shot is the one named first, the dark one beside it.
        if (themed !== null && kept.image.path !== found.path && kept.image.darkPath !== found.path) {
          const [light, dark] = themed.theme === 'dark' ? [kept.image.path, found.path] : [found.path, kept.image.path]
          kept.image = { ...kept.image, path: light, darkPath: dark }
          kept.id = `${found.kind}:${light}`
          kept.open = { kind: 'evidence', path: light }
          if (iso(at) > kept.at) kept.at = iso(at)
        }
        continue
      }
```

- Что делает: файлы `<имя>-light.<ext>` и `<имя>-dark.<ext>` одного Ticket-а складываются в один результат; светлый —
  `path`, тёмный — `darkPath`, окно показывает снимок своей темы. Тот же файл второй строкой Evidence не даёт второго
  результата.
- Почему здесь: «светлая и тёмная тема — один скриншот» — пункт 1 «Что строить» и пункт 2 ADR-0120. Что тему узнают
  по суффиксу имени файла — выбор этого Ticket-а (так называют снимки e2e-помощники), записан в «Итог».
- Без него: каждый экран стоял бы в списке дважды, а плитка «+N» считала бы обе темы.
- Требование: [Что строить](../issues/03-список-результатов-в-main.md#что-строить), пункт 1
- Риски и пробелы test-ов: снимок с другим суффиксом темы (`-night`) не сольётся; test-а на такое имя нет.

## 4. Не чаще раза в секунду на Project

Code: `src/main/results/hub.ts:106-118` · key lines: 108, 112

```ts
  private schedule(projectId: string, project: Followed): void {
    if (this.projects.get(projectId) !== project || project.timer !== null) return
    if (project.running !== null) {
      project.dirty = true
      return
    }
    const wait = Math.max(0, project.readAt + this.timing.gapMs - this.timing.now())
    project.timer = setTimeout(() => {
      project.timer = null
      void this.read(projectId, project)
    }, wait)
    project.timer.unref?.()
  }
```

- Что делает: событие любого источника ставит одно чтение — не раньше, чем через `gapMs` (1 с) после начала прошлого;
  события, пришедшие, пока чтение ждёт или идёт, складываются в него или в одно следующее.
- Почему здесь: «не чаще раза в секунду на Project» — пункт 5 «Что строить»; Ticket называет `src/main/results/`.
- Без него: пачка записей в файлы Card-а или серия движений main читала бы все источники и запускала бы `git log` на
  каждое событие.
- Требование: [Что строить](../issues/03-список-результатов-в-main.md#что-строить), пункт 5
- Риски и пробелы test-ов: интервал проверен unit test-ом на fake timers (`test/unit/results.test.ts`, «the hub reads a
  Project at most once a second»); mutant без ожидания сначала выжил в contract test-е и пойман только этим test-ом.

## 5. Одинаковый список второй раз не отправляется

Code: `src/main/results/hub.ts:138-142` · key lines: 139, 142

```ts
      const seen = JSON.stringify(results)
      if (seen === project.seen) return
      project.seen = seen
      // The first list is the answer of the subscribe that asked for it.
      if (first) return
```

- Что делает: сравнивает новый список с последним отправленным; равный не уходит никому. Первый список не шлётся
  событием — его получает ответ `results.get`.
- Почему здесь: «одинаковый ответ второй раз не отправляется» — пункт 5 «Что строить».
- Без него: движение main без новых результатов (docs PR о другом) гнало бы окну тот же список.
- Требование: [Что строить](../issues/03-список-результатов-в-main.md#что-строить), пункт 5
- Риски и пробелы test-ов: сравнение — по JSON всего списка; на сотнях результатов это строка в сотни KB на каждое
  чтение. Сценарий бюджета `results-list` (около 800 результатов) держит p99 7,6 мс на Mac, на Linux CI не мерился
  локально.

## 6. `git log` — только когда main на другом commit-е

Code: `src/main/results/sources.ts:240-247` · key lines: 241, 243, 244

```ts
  private commitTimes(projectId: string, ref: MainRef, productRel: string | null): Promise<CommitTimes> {
    const key = `${ref.sha}\n${ref.top}\n${ref.ticketsRel}\n${productRel ?? ''}`
    const kept = this.times.get(projectId)
    if (kept !== undefined && kept.key === key) return kept.times
    const times = readCommitTimes(ref, productRel, this.git)
    this.times.set(projectId, { key, times })
    return times
  }
```

- Что делает: времена из истории main (добавления файлов под корнем Ticket-ов, версии прототипов) читаются двумя
  `git log` в `readCommitTimes` — каждый отдельным процессом — и хранятся по commit-у main; новый commit — новое
  чтение. Подписчика нет — Project не читается вовсе, и хранилище чистится.
- Почему здесь: «`git log` — отдельным процессом, только когда main сдвинулся, а список кому-то нужен» — пункт 3
  «Что строить» и пункт 3 ADR-0120.
- Без него: каждое событие Card-а или темы запускало бы `git log` по всей истории.
- Требование: [Что строить](../issues/03-список-результатов-в-main.md#что-строить), пункт 3
- Риски и пробелы test-ов: разбор ответа git идёт в main thread; сценарий бюджета меряет его на длине истории
  fixture-а, не на истории в десятки тысяч commit-ов.

## 7. Окну Linked machine — список без картинок

Code: `src/main/ipc/results.ts:30-34` · key lines: 30, 32, 34

```ts
      const shown = isRemoteCall(event) ? withoutImages : (results: Result[]) => results
      const results = await hub().subscribe(projectId, client.id, (next) => {
        if (!client.isDestroyed()) emit(client, resultsChanged, { projectId, results: shown(next) })
      })
      return { projectId, results: shown(results) }
```

- Что делает: вызов через Link получает тот же список, но каждая картинка заменена на `other-machine`; так же — каждое
  событие после ответа.
- Почему здесь: «окно Linked machine его видит» — пункт 6 «Что строить»; placeholder вместо картинок — пункт 6
  ADR-0120 и решение Ticket-а 01 о картинках Evidence.
- Без него: окно Linked machine получило бы пути файлов Evidence своей Machine.
- Требование: [Что строить](../issues/03-список-результатов-в-main.md#что-строить), пункт 6
- Риски и пробелы test-ов: Project, который держится только на этой Machine (`localOnly`), отсекает адаптер Link по
  `projectId` вызова и события; в этом test-е это не проверено.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/results.test.ts` — 27 test-ов, exit 0; `test/contract/results-list.test.ts`
  — 16 test-ов, exit 0 (настоящие Card store, папки тем, git-репозиторий с `origin/main`, store stories; только модель
  workflow — заглушка). Среди них: первая Card у Project-а без Card-ов, `git log` только при движении main (git
  считается), опрос тем останавливается после `results.close` и ухода окна, `core.autocrlf` с CRLF на диске, прототип
  с именем в заглавных, Silent mode (время на диске, нет файла — нет результата, ссылка из корня Ticket-ов — нет
  результата).
- Сценарий бюджета: `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t
  results-list` — exit 0, p99 7,6 мс, самая долгая остановка 9,5 мс.
- Test-ы затронутых модулей (evidence, stories, Card store, link-access, heavy-user, ipc, linked-ipc, project-pulse и
  другие) — 24 файла, exit 0. `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался по брифу.
- Mutant-ы первого круга: обратный порядок, время прототипа без сверки blob-а, отправка без сравнения, картинки окну
  Linked machine, плитки без группировки, кэш stories по кнопке без сброса — красные сразу; без ожидания `gapMs` —
  выжил, после нового unit test-а hub-а красный. Второго круга (по одному, каждый красный): Card store не наблюдается
  из `follow`, `hash-object --no-filters`, кэш времён по commit-у выключен, `clearInterval` убран, проверка «файл внутри
  корня Ticket-ов» убрана, ветка чтения из папки отвечает null, отказ от `\` и `:` в ref убран, pathspec без `icase`.

## Проверить себя

1. Папка Project-а отстаёт от main, и в ней старая версия прототипа, которая когда-то была в main. Какое время у
   прототипа?
   - Ответ: время commit-а, который сделал файл той старой версией: её blob есть среди версий main, поэтому берётся
     commit, а не время на диске.
   - Строки: `src/shared/results/rules.ts:49`, `src/shared/results/rules.ts:50`
2. За полсекунды пришло двадцать событий движения main. Сколько раз список будет прочитан и сколько раз отправлен,
   если результаты не изменились?
   - Ответ: один раз прочитан — после того как пройдёт секунда от прошлого чтения; ни разу не отправлен, потому что
     список равен последнему.
   - Строки: `src/main/results/hub.ts:112`, `src/main/results/hub.ts:139`
3. Почему `git log` не запускается на изменение файла Card-а?
   - Ответ: времена из истории хранятся по commit-у main; пока main на том же commit-е, берутся сохранённые.
   - Строки: `src/main/results/sources.ts:241`, `src/main/results/sources.ts:243`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Narrow check of a main update (not a review round), head 6307c6c88: a merge of main (209280b98, which carries the macOS Epic header fix #2646) into the round-4 head c8c0fe0b3. The merge changes none of the PR's own files (git diff c8c0fe0b3 6307c6c88 on the PR's file list is empty). The round-4 verdict stands; the red of land 670 (epic-frame.spec.ts:858, node-kinds.spec.ts:109 on macOS) came from main and is fixed there by #2646.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: not measured
