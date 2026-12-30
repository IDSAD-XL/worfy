# Code story — worfy-polish 598: Harness: второй заход при занятом файле, откат переименованного файла, долгий test

Kind: pr · Epic: worfy-polish · Ticket: 598 · PR: - · Language: ru

## 1. Что было не так

Пять мест записывали файл через rename с одной попытки: на Windows его срывает любой читатель. `land` в двух случаях неверно решал, попала ли работа PR-а из stack-а в основную ветку. Два skill-а описывали commit в Workflow folder командой, которой guard отказывает. Один shell test шёл 172 секунды, 122 по Ticket-у.

- Требование: [Что случилось](../issues/598-harness-остатки-волны-65.md#что-случилось)

## 2. Файл с тем же именем — не обязательно тот же файл

Code: `harness/bin/land:638-650` · key lines: 647

```js
        for (const l of commit) {
            if (moved.includes(l) || l.status === "D") continue
            if (l.from !== l.path) next.delete(l.path)
            const blobs = had.get(l.path)
            if (!blobs) continue
            if (next.has(l.path) || [...blobs].some((each) => keeps(st, read, each, l.blob))) {
                blobs.add(l.blob)
                next.add(l.path)
                replaced.delete(l.path)
            } else replaced.add(l.path)
        }
        if (gone.some((l) => here.has(l.from) || maybe.has(l.from))) for (const l of commit) if (l.status === "A") maybe.add(l.path)
        for (const l of commit) if (l.from !== l.path && maybe.has(l.from)) maybe.add(l.path)
```

- Что делает: `land` идёт по commit-ам от изменения до head-а и помнит в `had` всё, что было в файле PR-а под каждым его именем. На это место лёг другой файл — имя попадает в `replaced` и больше не доказывает, что работа в основной ветке. Осталась хотя бы половина чего-то из прежнего, сколько бы нового ни добавилось, — имя снова его: так узнаётся и модуль, к которому дописали другой. Последние две строки собирают `maybe`: файлы, добавленные в том же commit-е, где файл PR-а исчез.
- Почему здесь: список имён файла уже собирался в этой функции, ticket называет `land` среди файлов.
- Без него: файл PR-а удалили, под его именем появился другой, `land` отвечал `LAND=green` и закрывал Ticket, работы которого в основной ветке нет.
- Требование: [Что делаем](../issues/598-harness-остатки-волны-65.md#что-делаем)
- Риски и пробелы test-ов: файл меньше 400 байт, который переименовали и заменили другим в одном commit-е, git так не показывает, и он считается тем же. Файл из прежней версии, который удалили и ничем не заменили, засчитывается, как и раньше. История с merge-ами читается как одна линия, и изредка это даёт лишний red.

## 3. Revert с нечитаемым SHA рядом с переписанным файлом

Code: `harness/bin/land:600-603` · key lines: 602

```js
        if (!unknown) continue
        const { names, maybe } = filesOf(st, sha, head)
        if (known || changedFiles(st, `${commit}^`, commit).some((f) => names.has(f) || maybe.has(f)))
            throw unread(`whether a change merged into another branch is on ${st.branch} cannot be told: the commit ${short(commit)} reverts ${unknown}, which cannot be read here, and may take the change back — look at ${st.branch}, and when the change is there, close the ticket by hand`)
```

- Что делает: revert называет commit, который не прочитать. Раньше сравнивались только известные имена файла PR-а; теперь и файлы из `maybe`. Совпало — PR ждёт, а человек смотрит сам.
- Почему здесь: ticket 594 записал этот случай как известный предел, ticket 598 просит его закрыть.
- Без него: файл переименовали и в том же commit-е почти целиком переписали, потом сняли revert-ом, а `land` закрывал Ticket.
- Требование: [Что случилось](../issues/598-harness-остатки-волны-65.md#что-случилось)
- Риски и пробелы test-ов: ответ осторожный. Любой файл, добавленный в commit-е, где исчез файл PR-а, может остановить merge, если его трогает revert с нечитаемым SHA.

## 4. Файлы состояния worfy ждут занятый файл

Code: `src/main/storage/json-file.ts:178-180` · key lines: 179

```ts
    writeFileSync(temporary, `${JSON.stringify(parsed.data, null, options.compact ? undefined : 2)}\n`)
    const rename = options.rename ?? moveWhenFree
    rename(temporary, file)
```

- Что делает: без своего `rename` запись идёт через `moveWhenFree`: на Windows до пяти повторов через 100 мс при EPERM, EACCES, EBUSY. Так же откладывается нечитаемый файл. На других системах это по-прежнему один вызов.
- Почему здесь: ticket называет `json-file.ts` и просит взять функцию, которая в `src/` уже есть.
- Без него: антивирус, открывший файл на мгновение, срывает сохранение настроек или запуск.
- Требование: [Что делаем](../issues/598-harness-остатки-волны-65.md#что-делаем)
- Риски и пробелы test-ов: пока файл занят, main стоит до половины секунды. Поэтому запись Layout-а после первой неудачи (`src/main/layout/store.ts:134-135`) и запись камеры Canvas по-прежнему не ждут: они повторяются сами. На настоящей Windows не запускалось, занятый файл заменён отказом rename.

## 5. Marker перехода между Full mode и Silent mode

Code: `harness/lib/workflow-move.cjs:771-774` · key lines: 774

```js
function saveMarker(marker, profileDir) {
    const file = markerPath(profileDir)
    fs.writeFileSync(`${file}.tmp-${process.pid}`, JSON.stringify(marker, null, 2) + "\n", { flush: true })
    renameBusy(`${file}.tmp-${process.pid}`, file)
```

- Что делает: marker перехода пишется через общий повтор `harness/lib/rename-busy.cjs`: до 50 попыток через 10 мс. Так же теперь пишут `qmd-collections` (index.yml), `qmd-install` и `wave-brief`.
- Почему здесь: ticket называет это место.
- Без него: переход Project-а срывался бы из-за процесса, который читает папку Profile.
- Требование: [Что делаем](../issues/598-harness-остатки-волны-65.md#что-делаем)
- Риски и пробелы test-ов: после неудачи временный файл marker-а остаётся, как и раньше.

## 6. Два skill-а зовут script

Code: `harness/bin/tests/skill-blocks.test.sh:228-236` · key lines: 234

```bash
# The same commit at the end of an audit and of an owner's check.
for name in continuous-audit owner-check; do
    c="$(SKILL="$SKILLS/$name/SKILL.md" blockf 'bin/workflow-commit"')"
    [ -n "$c" ] || { bad "Workflow folder commit block not found in $name"; continue; }
    for sh in "${SHELLS[@]}"; do
        echo "$name $sh" >"$SW/new.md"; other="$(git -C "$SR" rev-parse HEAD)"
        got="$(cd "$SH" && "${SENV[@]}" $sh -c "$(sub "$c")" 2>&1)"
        [[ "$got" == "committed "*"EXIT=0"* ]] && [ -z "$(git -C "$SW" status --porcelain)" ] && [[ "$(git -C "$SW" log -1 --format=%s)" == *"pay-flow"* ]] \
            && [ "$(git -C "$SR" rev-parse HEAD)" = "$other" ] && ok "$sh: $name commits in the Workflow folder" || bad "$sh: $name, Workflow folder commit: [$got]"
```

- Что делает: test вырезает блок из текста каждого skill-а и запускает его в Silent Project-е: commit появился в Workflow folder, репозиторий Project-а не тронут. Второй test даёт те же блоки настоящему guard-у.
- Почему здесь: рядом так же проверяется блок `epic-wave`.
- Без него: агент писал бы `git -C <папка> commit` сам, и guard отказывал бы.
- Требование: [Что делаем](../issues/598-harness-остатки-волны-65.md#что-делаем)
- Риски и пробелы test-ов: script берёт в commit всё, что лежит в Workflow folder, а не только файлы Ticket-ов. Как модель читает новый текст, показал бы платный eval, он не запускался.

## 7. Долгий test стал пятью

Code: `harness/bin/tests/profile-set-move-world.sh:100-103` · key lines: 102

```bash
fp() {
    local known="$T/fp-$(cksum <"$PJ" | tr -d ' ')"
    [ -s "$known" ] || run "$SET" -C "$R" --field mode --field workflow.folder --read | json_get fingerprint >"$known"
    cat "$known"
```

- Что делает: fingerprint зависит только от текста Profile, поэтому читается один раз на каждый его вид, а не перед каждым переходом: это экономит по три процесса node. Остальное — деление по темам, с общим миром в этом файле.
- Почему здесь: ticket просит разделить test, как `profile.test.sh`, или убрать лишние запуски; здесь сделано и то и другое.
- Без него: одна часть шла бы дольше, чем просит ticket.
- Требование: [Что делаем](../issues/598-harness-остатки-волны-65.md#что-делаем)
- Риски и пробелы test-ов: секунды новых частей в `test/harness-shell-tests.ts` — оценка, на Windows они не измерены.

## 8. Как проверено

Shell test-ы Harness, которые называют изменённый файл, и ещё несколько — 48 файлов, exit code 0. Vitest: 255 файлов, которые называют изменённый файл или сканируют репозиторий, exit code 0 с `WORFY_TEST_TIMEOUT_SCALE=6`; три из них на Mac пропускаются целиком. После review ещё раз прошли все test-ы `land`, изменённые test-ы (vitest — с `--repeats 9`) и сканы репозитория, а также проверка типов и eslint: exit code 0. Копии ста историй reviewer-а сверены на трёх версиях `land`. Новые проверки, которые держат правку, на прежнем коде красные. 21 mutant красный. Windows, платный eval, e2e и `gate fast` не запускались.

- Требование: [Готово, когда](../issues/598-harness-остатки-волны-65.md#готово-когда)

## Проверить себя

### 1. Файл PR-а удалили, а потом revert-ом вернули. Почему `land` не примет его за чужой?
Ответ: Такое содержимое уже было в файле PR-а под этим именем, оно лежит в `had`, поэтому имя снова принадлежит ему.
Строки: `harness/bin/land:638-650`

### 2. Почему запись Layout-а не взяла новое поведение по умолчанию?
Ответ: Она повторяет попытку сама. Если бы каждая ждала, main стоял бы по половине секунды раз за разом, пока файл занят.
Строки: `src/main/layout/store.ts:134-135`

### 3. Почему `maybe` ведёт к ожиданию, а не к отказу?
Ответ: По переписанному файлу нельзя узнать, тот ли он. `land` не говорит ни «да», ни «нет», а просит человека посмотреть основную ветку.
Строки: `harness/bin/land:600-603`
