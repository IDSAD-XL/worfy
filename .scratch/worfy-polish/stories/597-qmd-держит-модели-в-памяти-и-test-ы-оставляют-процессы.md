# Code story — worfy-polish 597: qmd не держит гигабайты без дела, test-ы не оставляют процессов

Kind: pr · Epic: worfy-polish · Ticket: 597 · PR: - · Language: ru

## 1. Что было не так

На Mac нашлось 13 процессов `check.cjs` без родителя, старше суток: их оставили test-ы очереди тяжёлых проверок. `guard-silent.test.sh` шёл одним файлом больше трёх минут, и gate дважды обрывал его на 360 секундах. Сервер qmd одной Session после запроса занимал больше 5 GB, а каждая Session запускает свой.

- Требование: [Что случилось](../issues/597-qmd-держит-модели-в-памяти-и-test-ы-оставляют-процессы.md#что-случилось)

## 2. Проверка кончается вместе с test-ами

Code: `test/contract/harness-heavy-queue.test.ts:53-74` · key lines: 60

```ts
const checkScript = (owner: number): string => `const fs = require('fs'), path = require('path')
const [name, code] = process.argv.slice(2)
fs.writeFileSync(path.join(__dirname, name + '.tmp'), String(process.pid))
fs.renameSync(path.join(__dirname, name + '.tmp'), path.join(__dirname, name + '.started'))
setInterval(() => {
  if (fs.existsSync(path.join(__dirname, name + '.go'))) process.exit(Number(code))
  if (!fs.existsSync(__dirname)) process.exit(1)
  try { process.kill(${owner}, 0) } catch (e) { if (e.code === 'ESRCH') process.exit(1) }
}, 20)
`

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(realpathSync(tmpdir()), 'worfy-heavy-')))
  queue = join(root, 'queue')
  writeFileSync(join(root, 'check.cjs'), checkScript(process.pid))
})
afterEach(() => {
  for (const child of started.splice(0)) child.kill('SIGKILL')
  // The checks themselves, also one the test did not wait for: a killed holder leaves its check behind.
  for (const name of readdirSync(root).filter((each) => each.endsWith('.started'))) kill(pidOf(name))
  removeTestTree(root)
})
```

- Что делает: проверка каждые 20 мс смотрит, жив ли процесс test-ов и на месте ли её папка, и без них кончается. `afterEach` убивает все проверки, которые записали свой pid.
- Почему здесь: ticket называет этот файл; он требует, чтобы процессы кончались и тогда, когда test упал или его остановили.
- Без него: остановленный run не доходит до `afterEach`, и проверка ждёт файла `.go`, которого никто уже не напишет.
- Требование: [Что делаем, пункт 3](../issues/597-qmd-держит-модели-в-памяти-и-test-ы-оставляют-процессы.md#что-делаем)
- Риски и пробелы test-ов: смотреть на своего родителя проверка не может: один из test-ов нарочно убивает `heavy` и ждёт, что она живёт дальше. На Windows не запускалось.

## 3. Висящая замена silent-check уходит с guard-ом

Code: `harness/hooks/tests/guard-silent-check.test.sh:27-39` · key lines: 33

```bash
if (step === "sleep") {
    // Also until the guard is gone: a guard that was killed stops nothing.
    const guard = process.ppid, end = Date.now() + 120000
    while (Date.now() < end) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
        try {
            process.kill(guard, 0)
        } catch {
            break
        }
    }
    process.exit(0)
}
```

- Что делает: замена висит, пока её не остановит guard, но не дольше, чем живёт он сам.
- Почему здесь: ticket называет и `guard-silent.test.sh`; это единственный его процесс, который ждёт нарочно.
- Без него: после убитого guard-а замена оставалась до двух минут.
- Требование: [Что делаем, пункт 3](../issues/597-qmd-держит-модели-в-памяти-и-test-ы-оставляют-процессы.md#что-делаем)
- Риски и пробелы test-ов: постоянного test-а нет, проверено одним запуском: guard убит, из его группы процессов не осталось ни одного.

## 4. Шесть частей с одним концом

Code: `harness/hooks/tests/guard-silent-world.sh:78-86` · key lines: 85

```bash
# The last line of every part: the real home as it was, and the count.
finish() {
    local after
    after="$(real_home_snapshot "$REAL_HOME" "$T")"
    [ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
        || bad "the real home changed: $(diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") | head -5)"
    echo "passed $pass, failed $fail"
    [ "$fail" -eq 0 ]
}
```

- Что делает: общий файл создаёт временную домашнюю папку, реестр и репозитории, а `finish` сверяет настоящую домашнюю папку и отдаёт exit code части.
- Почему здесь: ticket просит разделить test по темам, как `profile.test.sh`, у которого общая часть тоже лежит в файле без `.test.sh`.
- Без него: каждая часть повторяла бы подготовку, а сверка домашней папки осталась бы только в одной.
- Требование: [Что делаем, пункт 4](../issues/597-qmd-держит-модели-в-памяти-и-test-ы-оставляют-процессы.md#что-делаем)
- Риски и пробелы test-ов: часть обязана кончаться вызовом `finish`; без него красная проверка не дала бы exit code 1. Сейчас так кончаются все шесть. Секунды частей для Windows — оценка.

## 5. Сервер qmd берёт втрое меньше памяти

Code: `harness/bin/qmd-mcp:72-83` · key lines: 78

```js
// The lock exists for `qmd update` (git checkout in the shared copy); `qmd embed` has its own lock.
if (process.env.QMD_MCP_NO_REFRESH !== "1" && q.takeLock()) q.startUpdate(qmd, "", false, env)

// The server opens one context of a model at a time. By default qmd opens as many as the memory takes: 5.4 GB at the
// peak against 1.8 GB, and the queries were as fast (measured on a real server). Set after the update has its
// environment: `qmd embed` works through many documents and keeps qmd's own number.
if (!process.env.QMD_EMBED_PARALLELISM?.trim()) env.QMD_EMBED_PARALLELISM = "1"

// node has no exec: the server is a child on this stdio, and this process ends with it. The client
// closes stdin to end the server, and qmd ends on that by itself.
const [command, args] = q.qmdCommand(qmd, ["mcp"])
const server = spawn(command, args, { stdio: "inherit", env, windowsHide: true })
```

- Что делает: сервер открывает по одному context-у модели. Число, которое задал пользователь, остаётся; пустая строка — не задано.
- Почему здесь: ticket называет этот файл, и сервер на всех системах запускается только отсюда. Строка стоит после запуска обновления индекса, поэтому `qmd embed` настройку не получает.
- Без него: после запроса сервер занимал бы 5,4 GB вместо 1,8 GB.
- Требование: [Итог, пункт 1](../issues/597-qmd-держит-модели-в-памяти-и-test-ы-оставляют-процессы.md#итог)
- Риски и пробелы test-ов: test-ы идут на подставном qmd и видят только переменную. Память и время запросов измерены один раз, на загруженном Mac; на Windows не измерялись.

## 6. Что сознательно не меняли

Сервер после покоя не перезапускается. Измерено, что примерно через пять минут без запросов он сам отдаёт память: 5,3 GB становятся 0,6 GB.

## 7. Как проверено

- `harness-qmd.test.ts`: exit code 0, новые случаи и с `--repeats 9`; три из четырёх красные до изменения, четвёртый проверяет, что число пользователя остаётся. `qmd.test.sh` — exit code 0.

- `harness-heavy-queue.test.ts`: exit code 0; оба новых test-а красные со старой проверкой. Run, убитый посередине тремя способами, не оставил ни одной проверки.
- Каждая часть `guard-silent` в одиночку: exit code 0, от 13 до 62 секунд. Строки `ok` сверены с прежним файлом: те же 620 и ещё пять сверок домашней папки.
- `plugin-neutral.test.sh`, `start-context.test.sh`, test-ы деления по job-ам CI, проверка типов и eslint: exit code 0.

## Проверить себя

### 1. Почему проверка следит за процессом test-ов, а не за своим родителем?
Ответ: Родитель — `heavy`, и один из test-ов нарочно убивает его, чтобы увидеть, что проверка работает дальше и держит место. Процесс test-ов в этот момент жив.
Строки: `test/contract/harness-heavy-queue.test.ts:53-62`

### 2. Чем опасна часть, в конце которой забыли `finish`?
Ответ: `bad` только считает неудачи, exit code 1 даёт последняя строка `finish`. Без неё часть с красной проверкой кончилась бы кодом последней команды, скорее всего 0.
Строки: `harness/hooks/tests/guard-silent-world.sh:78-86`

### 3. Что изменится, если поставить `QMD_EMBED_PARALLELISM` строкой выше, до `startUpdate`?
Ответ: Обновление индекса получит то же окружение, и `qmd embed` пойдёт по документам в один context. Его скорость с такой настройкой не измеряли, поэтому настройка дана только серверу.
Строки: `harness/bin/qmd-mcp:72-78`
