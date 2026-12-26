# Code story — worfy-polish 486: Harness и Link: кусок файла в ошибке, ссылка в никуда после Move, строка Offline после Remove

Kind: pr · Epic: worfy-polish · Ticket: 486 · PR: - · Language: ru

## 1. Что было не так

Скрипты черновиков печатали кусок черновика в ошибке разбора. Относительная ссылка внутри Profile после «Move old Harness…» вела в никуда. Машина,
которую удалили, пока она не на связи, навсегда показывала этот компьютер как Offline. Перенос между Full и Silent mode мог оставить неотслеживаемые копии.

- Требование: [Что происходит и что делаем](../issues/486-harness-and-link-leftovers.md#что-происходит-и-что-делаем)

## 2. Ошибка называет место

Code: `harness/bin/pr-reply-draft:88-92` · key lines: 91

```js
    input = JSON.parse(text)
} catch {
    // The place, not the parser's own reason: it quotes the text, and this line stays in the transcript.
    const { line, column } = jsonPlace(text)
    die(2, `the replies on stdin are not JSON at line ${line}, column ${column}`)
```

- Что делает: вместо слов `JSON.parse` печатает строку и колонку, где текст перестаёт быть JSON. Их считает `harness/lib/json-place.cjs`.
- Почему здесь: ticket называет этот скрипт. Место считается отдельно: соседние скрипты называли только размер, а `JSON.parse` на частых ошибках места не сообщает.
- Без него: до десяти символов черновика человека остаются в transcript-е.
- Требование: [Что происходит и что делаем](../issues/486-harness-and-link-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: место сверено на 19 видах битого текста, в том числе с CRLF. Другие скрипты Harness-а не менялись.

## 3. Ссылка ведёт туда же с нового места

Code: `src/main/harness/migrate/apply.ts:602-612` · key lines: 602, 612

```ts
    const taken = [...actions.states, ...actions.profiles].flatMap(({ from, to }) => {
      const rest = within(from, at)
      return rest === null ? [] : [join(harnessHome, to, rest)]
    })[0]
    if (taken === undefined) continue
    // What lies further on this way is the business of the moved file itself.
    newTarget = taken
    break
  }
  if (resolve(dirname(newPath), text) === newTarget) return { text, type }
  return { text: isAbsolute(text) ? newTarget : relative(dirname(newPath), newTarget), type }
```

- Что делает: проходит путь ссылки, в том числе через чужие ссылки и в другом регистре букв. Если место на нём переезжает, берёт новое, иначе прежнее, и пишет текст ссылки от новой папки.
- Почему здесь: ticket называет этот файл. Место одно для Profile-ов и Gate registry: обе копии идут через `stateCopies`.
- Без него: папка на новом месте на уровень глубже, прежний текст ссылки ведёт мимо, а Move говорит done.
- Требование: [Что происходит и что делаем](../issues/486-harness-and-link-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ссылка на файл, который Move убирает, останавливает его до вопроса, это проверено. На Windows без права на symlink-и test-ы пропускаются.

## 4. Сервер ждёт следующего звонка удалённой машины

Code: `src/main/link/service.ts:922-929` · key lines: 926, 928

```ts
  private waitToRefuse(machineId: string): void {
    const record = this.store.get(machineId)
    if (record === undefined || this.stopped) return
    clearTimeout(this.refusing.get(machineId))
    const timeoutMs = this.options.refuseRemovedMs ?? REFUSE_REMOVED_MS
    const timer = setTimeout(() => this.endRefusing(machineId), timeoutMs)
    timer.unref()
    this.refusing.set(machineId, timer)
```

- Что делает: держит сервер открытым после Remove. `REFUSE_REMOVED_MS` сложен из чисел звонящего: самая длинная пауза, четыре адреса по два шага и повтор после первого 401.
- Почему здесь: ticket называет `revoke`. Время взято из кода другой стороны, потому что ticket просит не меньше того, что она может пробовать.
- Без него: сервер закрывается сразу, машина не получает 401 и держит строку Offline.
- Требование: [Что происходит и что делаем](../issues/486-harness-and-link-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: машина, выключенная дольше этого времени, по-прежнему показывает Offline; перезапуск worfy ожидание не продолжает. Две настоящие машины не проверялись.

## 5. В это время связаться нельзя

Code: `src/main/link/service.ts:431-433` · key lines: 432

```ts
  private listeningPort(): number | null {
    return [...this.reasons].some((reason) => reason !== 'refusing') ? (this.server?.port ?? null) : null
  }
```

- Что делает: порт есть, только если у сервера есть другая причина, кроме отказа. По нему окно показывает адреса, а Bonjour объявляет машину.
- Почему здесь: ticket просит, чтобы в это время не было новых связей. Token-а удалённой машины уже нет, а код pairing закрыт, поэтому серверу остаётся отказ.
- Без него: машину объявлял бы Bonjour, а попытка связаться с ней кончалась бы отказом.
- Требование: [Что происходит и что делаем](../issues/486-harness-and-link-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test стучится в оба endpoint-а и получает 403 и 401. Настоящий Bonjour не проверялся.

## 6. Файл, который git не смог удалить, отменяет перенос

Code: `harness/lib/workflow-move.cjs:610-612` · key lines: 611, 612

```js
            // git rm takes the files it can and exits 0: one it could not delete would stay behind, untracked.
            const stayed = files.filter((f) => atPlaceOf(plan.source, f) === f)
            if (stayed.length > 0) throw new Error(`git could not delete the moved files in ${plan.source} (${shown(stayed)}): the folder may not be written, or another program holds them`)
```

- Что делает: после `git rm` смотрит на диск. Остался хоть один файл переноса — ошибка, и откат возвращает обе стороны.
- Почему здесь: ticket называет этот файл. `git rm` выходит с кодом 0, если удалил хотя бы один файл, поэтому кода выхода мало.
- Без него: перенос говорит, что закончен, а часть файлов лежит в репозитории неотслеживаемой.
- Требование: [Что происходит и что делаем](../issues/486-harness-and-link-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: права на папку проверены на Mac; файл, занятый другой программой на Windows, не проверялся.

## 7. Откат убирает копии, которых git не взял

Code: `harness/lib/workflow-move.cjs:671-672` · key lines: 672

```js
    // Nothing staged: git took no copy (its index is locked, or may not be written) and need not give one back.
    if (targetOk && state.staged && state.copied.length > 0 && fs.existsSync(path.join(plan.target, ".git"))) {
```

- Что делает: снимает копии из index, только если git их туда взял. Иначе сразу удаляет их с диска.
- Почему здесь: ticket просит, чтобы копия убиралась. Отказ приходил на `git add`, а откат начинал с `git rm --cached` и падал на том же index.
- Без него: копии и marker незаконченного переноса остаются после отказа.
- Требование: [Что происходит и что делаем](../issues/486-harness-and-link-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: случай с чужим `index.lock` идёт на всех системах, с правами — там, где они действуют.

## 8. Что сознательно не меняли

- Ответ другой стороны на 401 и её паузы между звонками: старая версия worfy на той машине тоже узнаёт об удалении.
- `harness/bin/review-history`, `ticket` и `profile` по-прежнему повторяют слова `JSON.parse`: ticket их не называет.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на 94 файлах test-ов затронутых модулей и их вызывающих: exit 0. Новые test-ы с `--repeats 9`: exit 0.
- `bash harness/bin/tests/profile-set-move-recover.test.sh`: exit 0, 304 проверки; 20 красных без правки.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`, `check-personal`: exit 0. 25 mutant-ов красные.

## Проверить себя

### 1. Почему сервер после Remove ждёт почти две минуты, а не 30 секунд, самую длинную паузу между звонками?
Ответ: после паузы машина может сначала пробовать другие адреса, по два шага на каждый, и только потом этот.
Строки: `src/main/link/service.ts:272-272`

### 2. Почему переносу мало кода выхода `git rm`?
Ответ: git удаляет что может и выходит с 0, а неудалённый файл остаётся на диске без записи в index.
Строки: `harness/lib/workflow-move.cjs:611-612`
