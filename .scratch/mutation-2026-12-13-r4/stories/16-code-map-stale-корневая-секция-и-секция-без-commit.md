# Code story — mutation-2026-12-13-r4 16: code-map stale: корневая секция и секция без commit

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 16 · PR: - · Language: ru

## 1. Что было не так

`harness/bin/code-map` хранит карту кода проекта: по секции на папку, со строкой `commit:` и описанием. `code-map
stale` печатает папки, описание которых устарело. Два правила этого списка не держал ни один test: test-ы брали только
папки `src/a`, `src/ab`, `src/b`, и у каждой секции была строка `commit:`. Mutation testing показал: без
`s.folder === "."` описание корня проекта не устаревает никогда, а секция без строки `commit:` навсегда остаётся
«свежей» — и `code-map.test.sh` в обоих случаях зелёный.

- Требование: [Что происходит](../issues/16-code-map-stale-корневая-секция-и-секция-без-commit.md#что-происходит)

## 2. Правила, которые охраняют новые test-ы

Code: `harness/bin/code-map:169-181` · key lines: 173, 180

```js
    const stale = []
    for (const s of map.sections) {
        if (!s.commit) {
            err(`code-map: section ${s.folder} has no commit line — describe it again`)
            stale.push(s.folder)
            continue
        }
        const files = changed(s.commit)
        if (files === null) {
            err(`code-map: commit ${s.commit} of ${s.folder} is not in this repository — describe it again`)
            stale.push(s.folder)
        } else if (files.some((f) => s.folder === "." || f === s.folder || f.startsWith(s.folder + "/"))) stale.push(s.folder)
    }
```

- Что делает: секция без commit попадает в список и называется на stderr; корневая секция `.` устаревает, как только
  после её commit-а изменился любой файл. Код не менялся: новые test-ы на нём зелёные.
- Почему здесь: Ticket называет строки `:172` и `:180` этого файла как места двух выживших mutant-ов.
- Без него: Scout и агенты читают старое описание корня или испорченную секцию как верные.
- Требование: [Что происходит](../issues/16-code-map-stale-корневая-секция-и-секция-без-commit.md#что-происходит)
- Риски и пробелы test-ов: сообщение stderr для секции без commit test проверяет по подстроке `section src has no
  commit line`, остальной текст сообщения не проверен.

## 3. Test: корневая секция `.`

Code: `harness/bin/tests/code-map.test.sh:113-127` · key lines: 115, 121, 123, 124, 127

```bash
# --- 4a. The root section and a section with no commit line ------------------------------------------
# Both change the map, so it is put back afterwards: the sections below count on src/a, src/ab, src/b.
cp "$MAP" "$T/map-before-4a"
# `put .` describes the whole repository: a change of any file makes it stale, also of a file in a
# folder the map has no section for (docs/).
put_desc . 'The root: the whole sample repository.'
[ "$rc" -eq 0 ] && [ "$(grep -cx '## \.' "$MAP")" = 1 ] && ok "put .: exit 0, the section . is written" \
    || bad "put .: exit $rc; stderr: $(cat "$T/err")"
stale_is "right after put . the root is not stale" "src/a
src/ab"
change docs/readme.txt 'docs, changed for the root'
stale_is "a commit in docs/ makes the root section . stale, in map order" ".
src/a
src/ab"
cp "$T/map-before-4a" "$MAP"
```

- Что делает: описывает корень через `put .`; сразу после этого корень не в списке; commit в `docs/`, у которой нет
  своей секции, делает устаревшим только корень, и `stale` печатает `.` первым, в порядке карты. В конце карта
  возвращается как была.
- Почему здесь: Ticket просит test-ы после раздела 4 этого файла, на helpers `put_desc`, `change`, `stale_is`.
  Карта сохраняется и возвращается, потому что разделы 5–11 считают ровно три секции, а существующие test-ы менять
  нельзя.
- Без него: mutant «убрать `s.folder === "."`» выживает. Проверка «сразу после `put .` корень не устаревший» ловит
  и обратную ошибку — корень, который устарел всегда.
- Требование: [Что делаем, п. 1](../issues/16-code-map-stale-корневая-секция-и-секция-без-commit.md#что-делаем)
- Риски и пробелы test-ов: commit в `docs/` остаётся в истории test-репозитория; следующие разделы смотрят только на
  секции `src/*`, на них он не влияет.

## 4. Test: секция без строки `commit:`

Code: `harness/bin/tests/code-map.test.sh:128-135` · key lines: 129, 130, 133

```bash
# A section written by hand, or damaged, with no commit line cannot say when it was described: stale.
printf '\n## src\n\nWritten by hand, with no commit line.\n' >>"$MAP"
stale_is "a section with no commit line is stale" "src/a
src/ab
src"
grep -qF 'section src has no commit line' "$T/err" && ok "a section with no commit line is named on stderr" \
    || bad "stderr does not name the section with no commit line: $(cat "$T/err")"
cp "$T/map-before-4a" "$MAP"
```

- Что делает: дописывает в карту секцию `## src` без строки `commit:`; `stale` печатает её последней (она последняя в
  файле), stderr её называет. Потом карта возвращается.
- Почему здесь: Ticket просит именно секцию `## src` без строки `commit:` и сообщение «has no commit line».
- Без него: mutant «не добавлять секцию без commit в список» выживает.
- Требование: [Что делаем, п. 2](../issues/16-code-map-stale-корневая-секция-и-секция-без-commit.md#что-делаем)
- Риски и пробелы test-ов: секция стоит в конце файла; секцию без commit в середине карты test не проверяет.

## 5. Как проверено

- Mutant M15, убрано `s.folder === "."` (`code-map:180`): `bash harness/bin/tests/code-map.test.sh` — exit 1, красный
  только «a commit in docs/ makes the root section . stale».
- Mutant M16, убрано `stale.push(s.folder)` у секции без commit (`code-map:173`): та же команда — exit 1, красный
  только «a section with no commit line is stale».
- Третий mutant, корень устаревший всегда: exit 1, красный «right after put . the root is not stale».
- Без mutant-а: та же команда — exit 0, passed 48, failed 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем раздел 4a сохраняет карту в начале и возвращает её дважды?
   Ответ: разделы 5–11 ждут ровно три секции `src/a`, `src/ab`, `src/b` и их устаревание; секции `.` или `src` сделали
   бы их вывод другим, а существующие test-ы менять нельзя.
   Строки: `harness/bin/tests/code-map.test.sh:114-115`, `harness/bin/tests/code-map.test.sh:127`, `harness/bin/tests/code-map.test.sh:135`
2. Почему изменённый файл для корня взят из `docs/`, а не из `src/a`?
   Ответ: у `docs/` нет своей секции, поэтому корень может попасть в список только по правилу `s.folder === "."`;
   с файлом из `src/a` вывод тоже содержал бы `.`, но не показывал бы, что годится файл любой папки.
   Строки: `harness/bin/tests/code-map.test.sh:116-117`, `harness/bin/tests/code-map.test.sh:123-126`
