# Code story — worfy-polish 468: Два подключения сразу не теряют поиск одного из Project-ов

Kind: pr · Epic: worfy-polish · Ticket: 468 · PR: - · Language: ru

## 1. Что было не так

`qmd-collections` читал `index.yml` в начале, потом клонировал копию репозитория, иногда минуты, и писал файл из старого текста. Project, подключённый за это время, пропадал из поиска. Повторный запуск не помогал: Profile уже называл collections, а в индексе их не было, и скрипт отказывал.

- Требование: [Что происходит и что делаем](../issues/468-two-qmd-set-ups-keep-both-projects.md#что-происходит-и-что-делаем)

## 2. Файл читается заново под lock-ом

Code: `harness/bin/qmd-collections:302-317` · key lines: 314, 315

```js
function editIndex(plan) {
    const read = () => {
        const index = readIndex()
        const lines = index.lines.slice()
        const done = plan(index, lines)
        const text = lines.join("\n")
        if (text !== index.text) refuseUnread(index)
        return { index, done, text }
    }
    const first = read()
    if (first.text === first.index.text) return { ...first.done, changed: false }
    return withLock(() => {
        const now = read()
        return { ...now.done, changed: writeIndex(now.index, now.text) }
    })
}
```

- Что делает: первое чтение отвечает, есть ли что менять. Если есть, скрипт берёт lock обновления индекса, читает файл ещё раз, применяет к нему ту же правку и переименовывает новый файл на место. Lock отпускается после этого.
- Почему здесь: ticket просит читать под lock-ом прямо перед записью и держать его до `rename`, а clone под lock не ставить. Через эту функцию идут обе записи скрипта: подключение и правка `update:`.
- Без него: запись вернула бы текст, прочитанный до clone, и стёрла чужие collections.
- Требование: [Что происходит и что делаем](../issues/468-two-qmd-set-ups-keep-both-projects.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сам qmd этого lock-а не знает, и его запись в миллисекунды между чтением и `rename` теряется. Когда обновление держит lock дольше 2 минут, подключение кончается отказом и ничего не записывает.

## 3. Отказ под lock-ом отпускает lock

Code: `harness/bin/qmd-collections:227-234` · key lines: 229, 234

```js
// Whether this process holds the lock: only then it may let go of it. A refusal under the lock ends the process at
// once (die), and no `finally` runs then.
let holding = false
const letGo = () => {
    if (holding) q.dropLock()
    holding = false
}
process.on("exit", letGo)
```

- Что делает: помнит, что lock держит этот процесс, и отпускает его при любом выходе.
- Почему здесь: отказы скрипта кончают процесс через `process.exit`, и `finally` тогда не выполняется. Теперь отказ возможен и под lock-ом.
- Без него: после отказа lock оставался бы лежать, и `qmd-refresh` не обновлял бы индекс.
- Требование: [Что происходит и что делаем](../issues/468-two-qmd-set-ups-keep-both-projects.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: убитый процесс lock не отпускает. Следующий `qmd-collections` видит, что его pid не живёт, и забирает lock; на это есть test.

## 4. Потерянные collections возвращаются

Code: `harness/bin/qmd-collections:432-437` · key lines: 434, 436

```js
// A connected project gets back only what index.yml lost of these three; the rest is as the person has it.
if (named.length > 0) {
    if (lost.some((n) => !wanted.some((w) => w.name === n)))
        die(1, `the profile names collections that ${INDEX_YML} does not have: ${lost.join(", ")} — nothing changed`)
    wanted = wanted.filter((w) => lost.includes(w.name))
}
```

- Что делает: у подключённого Project-а оставляет к записи только то, что Profile называет, а `index.yml` потерял. Недостающее имя, которое скрипт не умеет построить, — прежний отказ.
- Почему здесь: список трёх collections уже построен, а clone и запись ещё впереди, поэтому отказ ничего не меняет.
- Без него: оставалось бы править `index.yml` руками.
- Требование: [Что происходит и что делаем](../issues/468-two-qmd-set-ups-keep-both-projects.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: строка «qmd collections» в First run такой Project не показывает, скрипт для него запускают из терминала.

## 5. Непонятный файл не пишется

Code: `harness/bin/qmd-collections:292-298` · key lines: 293, 295

```js
function refuseUnread({ text, unread, kept }) {
    if (unread < 0 && kept >= 0)
        die(1, `line ${kept + 1} of ${INDEX_YML} begins a text that takes in the empty lines behind it or the end of the file, and a collection added there may change it: write it with \`|-\` and run qmd-collections again — nothing changed`)
    if (unread < 0) return
    const what = text.startsWith("\uFEFF") ? "begins with a byte order mark: save the file without it" : "is not in the form qmd writes: `collections:` at the start of its line, a collection as its name and a colon indented by two spaces, its fields by four"
    die(1, `line ${unread + 1} of ${INDEX_YML} ${what}, and run qmd-collections again — nothing changed`)
}
```

- Что делает: `readCollections` из `qmd-copy.cjs` разбирает файл по строкам и отмечает первую, которую не поняла (`unread`), и текст с `|+`, который новый блок мог бы изменить (`kept`). Если такие есть, запись не делается: exit 1 с номером строки.
- Почему здесь: `editIndex` зовёт эту проверку перед каждой записью, до lock-а и под ним, поэтому обойти её не может ни первое подключение, ни правка `update:`. Ещё раз она стоит до clone, чтобы не клонировать зря.
- Без него: в файле с BOM появлялся второй `collections:`, exit был 0, и qmd не видел collections остальных Project-ов.
- Требование: [Итог](../issues/468-two-qmd-set-ups-keep-both-projects.md#итог)
- Риски и пробелы test-ов: форму «файл понят» проверяет таблица из 39 файлов: каждый либо отвергнут и не изменён, либо после записи прочитан YAML parser-ом так же, как до неё. Parser в test-е — `js-yaml`, а не тот, что у qmd (`yaml`).

## 6. «Add project» не говорит «added» зря

Code: `harness/bin/project-connect:702-713` · key lines: 707, 708

```js
// Whether a failed qmd-collections had set the collections up: the profile names some, and index.yml has each of them.
// Not by a change of index.yml, which another project or qmd itself may have written meanwhile.
const collectionsSetUp = () => {
    try {
        const { qmd } = JSON.parse(fs.readFileSync(path.join(HARNESS_HOME, profileRel), "utf8"))
        const keys = fs.readFileSync(indexYml(), "utf8").split("\n").map((line) => /^\s+(["']?)([^:]+)\1\s*:/.exec(line)?.[2])
        return isObject(qmd) && Array.isArray(qmd.collections) && qmd.collections.length > 0 && qmd.collections.every((name) => keys.includes(name))
    } catch {
        return false
    }
}
// The qmd field qmd-collections wrote into profile.json joins the connection commit.
```

- Что делает: после отказа `qmd-collections` считает collections записанными, только когда Profile их называет и каждая есть в `index.yml`.
- Почему здесь: найдено на review. Окно worfy показывает замечание только при ответе «skipped», а его выбирает это место.
- Без него: файл, изменённый в это время другим Project-ом, читался бы как успех, и человек не узнал бы, что поиска нет.
- Риски и пробелы test-ов: в shell test-е вместо `qmd-collections` стоит stub, который отказывает и дописывает чужую collection; настоящие 2 минуты ожидания lock-а не ждали.
- Требование: [Итог](../issues/468-two-qmd-set-ups-keep-both-projects.md#итог)

## 7. Предел времени назван

Code: `src/main/harness/qmd.ts:494-497` · key lines: 496, 497

```ts
    const output = `${run.stdout}${run.stderr}`
    // No code and no signal: the runner itself ended it, and only the limit does that here (ProfileRun).
    const stopped = run.code === null && (run.signal ?? null) === null
    return { code: run.code, output, ...(stopped ? { stopped: pastLimit('qmd-collections', COLLECTIONS_TIMEOUT_MS) } : {}) }
```

- Что делает: отличает остановку по пределу от кода выхода и отдаёт готовую фразу с пределом. `actions.ts` показывает её вместо «exited null».
- Почему здесь: предел и образец фразы лежат в этом файле, ticket на него ссылается.
- Без него: человек видел «qmd-collections exited null».
- Требование: [Что происходит и что делаем](../issues/468-two-qmd-set-ups-keep-both-projects.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в test-е таймер на 30 минут срабатывает через 1,5 секунды, настоящие 30 минут не ждали.

## 8. Что сознательно не меняли

Lock нового вида не заведён, и clone пропавшей копии у подключённого Project-а, у которого все collections на месте, по-прежнему идёт под lock-ом. Имена и пути, которые человек поправил сам, остаются.

- Требование: [Итог](../issues/468-two-qmd-set-ups-keep-both-projects.md#итог)

## 9. Как проверено

- Без исправления красные 12 test-ов в `harness-qmd-copy.test.ts` и test предела в `first-run-checks.test.ts`.
- `node scripts/vitest-electron.mjs` на трёх файлах test-ов qmd и First run: exit 0. Новые test-ы с `--repeats 9`: exit 0.
- `bash harness/bin/tests/qmd-collections.test.sh`, `qmd.test.sh`, `project-connect.test.sh`, `plugin-neutral.test.sh`: exit 0.
- `pnpm typecheck`: exit 0; `eslint` на изменённых файлах: exit 0. 14 mutant-ов красные.
- После review: те же test-ы и shell test-ы ещё раз, exit 0. Ещё 10 mutant-ов красные.
- После второго review: таблица форм `index.yml`; на прежних скриптах красные 29 test-ов. Ещё 21 mutant красный.
- После третьего review: строка из одного nbsp, `update:` на двух строках, `qmd-refresh` на формах человека; 6 mutant-ов красные.

- Требование: [Готово, когда](../issues/468-two-qmd-set-ups-keep-both-projects.md#готово-когда)

## Проверить себя

### 1. Почему первое чтение в `editIndex` делается без lock-а?
Ответ: чтобы запуск, которому нечего менять, не ждал чужого обновления индекса, которое может держать lock минутами.
Строки: `harness/bin/qmd-collections:311-312`

### 2. Что останется после отказа под lock-ом, если убрать обработчик `exit`?
Ответ: папка lock-а. Отказ кончает процесс через `process.exit`, и `finally` не выполняется.
Строки: `harness/bin/qmd-collections:227-234`

### 3. Почему у подключённого Project-а не возвращаются все три collections?
Ответ: Profile мог назвать не все, а остальные человек убрал или поправил сам. Возвращается только названное и потерянное.
Строки: `harness/bin/qmd-collections:432-437`
