# Code story — audit-2026-12-21 12: `bin/ticket evidence` отказывает screenshot-у, файла которого нет

Kind: pr · Epic: audit-2026-12-21 · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

`ticket evidence … screenshot` записывал строку, даже когда по пути в `--ref` файла не было: отсутствие файла означало
«это команда или имя», и privacy check такой путь молча пропускал. Пункт `## Готово, когда` считался проверенным по
картинке, которую никто не может открыть.

- Требование: [Что происходит](../issues/12-ticket-evidence-отказывает-screenshot-у-без-файла.md#что-происходит)

## 2. Первый путь screenshot-а — настоящий файл

Code: `harness/bin/ticket:1025-1031` · key lines: 1027, 1028, 1029, 1030

```js
function screenshotFile(ref) {
    const m = /`([^`]+)`/.exec(ref)
    if (!m) return
    const kind = entryKind(path.resolve(path.dirname(target), m[1]))
    if (kind === "link") evUsage(`a screenshot is a file, not a symbolic link: ${m[1]}`)
    if (kind !== "file") evUsage(`no screenshot at ${m[1]}: the first path in backticks of --ref is its file, from the ticket's folder`)
}
```

- Что делает: берёт первый текст в обратных кавычках, строит путь от папки Ticket-а и отказывает с exit 2, если там symbolic link, папка или ничего нет. Ref без обратных кавычек пропускает.
- Почему здесь: п. 1 «Что делаем» требует именно первый путь и называет образец — `clipSheet` для video. Ref с URL принимает прежний случай `ticket-evidence.test.sh`, а его ожидания Ticket менять не разрешает.
- Без него: строка evidence ссылается на картинку, которой нет, и пункт получает `verified`.
- Требование: [Что делаем, п. 1](../issues/12-ticket-evidence-отказывает-screenshot-у-без-файла.md#что-делаем)
- Риски и пробелы test-ов: путь без обратных кавычек не проверяется. Второй путь в том же ref не проверяется на существование. Что файл — действительно картинка, `ticket` не смотрит.

## 3. Проверка идёт до записи и только для screenshot-а

Code: `harness/bin/ticket:1111-1113` · key lines: 1112

```js
    if (evLine.repo !== null) repoEvidence(evLine)
    if (evLine.fields.kind === "screenshot") screenshotFile(evLine.fields.ref)
    checkRefFiles(evLine.fields.ref, evLine.fields.kind === "video" ? [clipSheet(evLine.fields.ref)] : [])
```

- Что делает: зовёт проверку до privacy check и до записи строки, только когда вид evidence — `screenshot`.
- Почему здесь: п. 2 «Что делаем»: у других видов путь по-прежнему может быть командой или именем. Privacy check в Silent mode выходит сразу, поэтому проверка стоит отдельно от неё.
- Без него: либо отказа нет, либо `test-run` с командой в обратных кавычках тоже получает отказ.
- Требование: [Что делаем, п. 2](../issues/12-ticket-evidence-отказывает-screenshot-у-без-файла.md#что-делаем)
- Риски и пробелы test-ов: случай с `--repo` и screenshot-ом вместе отдельным test-ом не покрыт.

## 4. Test-ы отказов

Code: `harness/bin/tests/ticket-evidence.test.sh:253-261` · key lines: 253, 255, 257, 260

```bash
refuse "a screenshot that is not there" "no screenshot at ../evidence/01-none.png" \
    1 screenshot pass --ref '`../evidence/01-none.png`' --platform mac --copy dev --sha "$SHA1" --scrub 2026-11-04
refuse "a screenshot that is not there, a file after it" "no screenshot at ../evidence/01-none.png" \
    1 screenshot pass --ref '`../evidence/01-none.png` and `../evidence/01-canvas.png`' --platform mac --copy dev --sha "$SHA1" --scrub 2026-11-04
refuse "a screenshot that is a folder" "no screenshot at ../evidence" \
    1 screenshot pass --ref '`../evidence`' --platform mac --copy dev --sha "$SHA1" --scrub 2026-11-04
if ln -s "$EVD/01-canvas.png" "$EVD/01-link.png" 2>/dev/null && [ -L "$EVD/01-link.png" ]; then
    refuse "a screenshot that is a symbolic link" "a screenshot is a file, not a symbolic link: ../evidence/01-link.png" \
        1 screenshot pass --ref '`../evidence/01-link.png`' --platform mac --copy dev --sha "$SHA1" --scrub 2026-11-04
```

- Что делает: каждый случай требует exit 2, свой текст в stderr и нетронутый файл Ticket-а: файла нет; файла нет, а второй путь есть; вместо файла папка; symbolic link.
- Почему здесь: файл test-а и место рядом с прежними случаями screenshot-а названы в «Тесты».
- Без него: возврат к прежнему поведению никто бы не заметил.
- Требование: [Готово, когда](../issues/12-ticket-evidence-отказывает-screenshot-у-без-файла.md#готово-когда)
- Риски и пробелы test-ов: где symbolic link создать нельзя (Git Bash на Windows), этот случай пропускается со строкой `skip`.

## 5. Что сознательно не меняли

- Чтение строк: матрица, `ticket done` и `evidence-check` читают старые строки тем же кодом, новой проверки там нет.
- Правило `video`: `clipSheet` теперь зовёт общую `entryKind`, его отказы те же.

## 6. Как проверено

- `bash harness/bin/tests/ticket-evidence.test.sh` — exit 1 до правки (пять новых отказов), exit 0 после.
- Пять mutant-ов (без вызова, папка принята, symbolic link принят, отказ для ref без пути, проверка для всех видов) — каждый exit 1.
- Ответ `gate fast` — в описании PR: к моменту коммита gate ещё ждал очереди.

## Проверить себя

### 1. Почему существование файла не проверяется у `test-run`?
Ответ: у него в обратных кавычках обычно команда, например `pnpm test`; проверка отказала бы каждой такой строке. Поэтому она стоит под условием вида `screenshot`.
Строки: `harness/bin/ticket:1111-1113`

### 2. Что будет, если первым в обратных кавычках написать команду, а путь к картинке — вторым?
Ответ: отказ exit 2: проверяется только первый текст в кавычках, а файла с именем команды нет. Путь к картинке пишется первым.
Строки: `harness/bin/ticket:1025-1031`
