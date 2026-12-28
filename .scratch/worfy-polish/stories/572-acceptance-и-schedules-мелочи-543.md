# Code story — worfy-polish 572: Acceptance говорит, что последнее чтение не удалось, и мелочи 543

Kind: pr · Epic: worfy-polish · Ticket: 572 · PR: - · Language: ru

## 1. Что было не так

После неудачного чтения Acceptance держал прежние проверки и молчал, что они могли устареть. Причина неудачи оставалась у Project-а,
который ушёл из списка. Обводка карточки Schedule возвращалась от любого щелчка по ней.

- Требование: [Что делаем](../issues/572-acceptance-и-schedules-мелочи-543.md#что-делаем)

## 2. Причина запоминается и после удачного чтения

Code: `src/main/acceptance/service.ts:421-428` · key lines: 426

```ts
    const take = (model: WorkflowModel): void => {
      if (model.error === null) {
        entry.model = model
        entry.gone = false
        this.unread.delete(project.id)
      } else this.unread.set(project.id, model.error.message)
      this.compute()
    }
```

- Что делает: удачное чтение заменяет модель и стирает причину, любое неудачное запоминает причину и модель не трогает. `compute` ставит рядом с причиной `kept`, когда модель есть, и вид выбирает слова по нему.
- Почему здесь: файл и это место названы в ticket-е.
- Без него: причина запоминалась только у Project-а без единого удачного чтения, а у остальных проверки выглядели свежими.
- Требование: [Что делаем](../issues/572-acceptance-и-schedules-мелочи-543.md#что-делаем)
- Риски и пробелы test-ов: старый worfy на Linked machine не знает `kept` и скажет «could not be read» рядом с проверками. Test-а на пару старой и новой версии нет.

## 3. Папки нет, а события не было

Code: `src/main/acceptance/service.ts:397-412` · key lines: 402, 407

```ts
  private lookForFolders(): void {
    for (const [id, entry] of this.followed) {
      if (entry.model === null || entry.looking) continue
      entry.looking = true
      const { model } = entry
      void stat(entry.root)
        .then((stats) => stats.isDirectory(), () => false)
        .then((there) => {
          entry.looking = false
          // Left the list meanwhile, or read well since the look began: the answer is an old one.
          if (this.followed.get(id) !== entry || entry.model !== model || entry.gone === !there) return
          entry.gone = !there
          this.compute()
        })
    }
  }
```

- Что делает: на каждом tick-е проверяет, есть ли папка у Project-а, который уже прочитан. Нет — `compute` называет причину «Project folder not found», есть снова — убирает.
- Почему здесь: ticket называет перенос папки и отключённый диск, а проба с настоящей папкой показала, что перенос не доходит до hub-а событием. Hub (`src/main/workflow/watch.ts`) в ticket-е не назван и не менялся.
- Без него: после переноса папки чтения не происходит, причины нет, и строка не появляется.
- Требование: [Что делаем](../issues/572-acceptance-и-schedules-мелочи-543.md#что-делаем)
- Риски и пробелы test-ов: строка приходит с задержкой до минуты. Слежение после возвращения диска здесь не возобновляется. Отключение настоящего диска не проверено, test переносит папку.

## 4. Причина ушедшего Project-а

Code: `src/main/acceptance/service.ts:369-375` · key lines: 373, 374

```ts
    let left = false
    // Not only of the Projects followed: one whose model could not be opened is not, and has a reason too.
    for (const id of [...this.unread.keys()]) {
      if (ids.has(id)) continue
      left = true
      this.unread.delete(id)
    }
```

- Что делает: стирает причину каждого Project-а не из списка и заставляет пересчитать очередь.
- Почему здесь: пункт 2 ticket-а называет это место.
- Без него: Project, чью модель открыть не удалось, в `followed` не лежит. Его причина не стиралась, и подписчики не получали очередь без него.
- Требование: [Что делаем](../issues/572-acceptance-и-schedules-мелочи-543.md#что-делаем)
- Риски и пробелы test-ов: пробелов не найдено.

## 5. Обводка уходит с фокусом

Code: `src/renderer/schedules/open.ts:17-19` · key lines: 18

```ts
export function leaveAsked(): void {
  useAskedSchedule.setState((asked) => (asked.waits || asked.id === null ? asked : { id: null }))
}
```

- Что делает: забывает, на каком Schedule открыт вид. Карточка зовёт её, когда фокус ушёл, а вид — когда скрыт. Просьба, которая ещё ждёт показа, остаётся.
- Почему здесь: файл назван в ticket-е.
- Без него: отметка держалась до следующего открытия, и щелчок по карточке снова давал ей обводку.
- Требование: [Что делаем](../issues/572-acceptance-и-schedules-мелочи-543.md#что-делаем)
- Риски и пробелы test-ов: потеря фокуса окном проверена в jsdom событием, не настоящим окном.

## 6. Что сознательно не меняли

Canvas и Needs you узнают о перенесённой папке, как раньше, только со следующим чтением: причина в `src/main/workflow/watch.ts`, вне ticket-а.

## 7. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9 -t "ticket 572" <4 файла>`: exit 0; каждый test был красным без своей правки.
- Свои mutants: восемь в правилах службы и обводки красные; два выживших показали лишние условия, условия убраны.
- `types.sh`, eslint по изменённым файлам, `node scripts/check-feature-docs.mjs`: exit 0.

## Проверить себя

### 1. Почему службе мало запомнить ошибку чтения, чтобы сказать о перенесённой папке?
Ответ: Перенос папки не даёт события, значит нет и чтения с ошибкой. Поэтому служба сама смотрит на папку.
Строки: `src/main/acceptance/service.ts:397-412`

### 2. Зачем после ответа `stat` сравнивать модель с той, что была до него?
Ответ: Пока ответ шёл, могло пройти удачное чтение. Тогда ответ старый, и верить ему нельзя.
Строки: `src/main/acceptance/service.ts:397-412`

### 3. Почему отметка Schedule не стирается, пока `waits` истинно?
Ответ: Вид ещё не показал карточку. Стереть её сейчас значит открыть вид ни на чём.
Строки: `src/renderer/schedules/open.ts:17-19`
