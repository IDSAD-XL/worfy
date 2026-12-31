# Code story — worfy-guided-acceptance 02: Формат recipe, `check-recipe` и строка `check:`

Kind: pr · Epic: worfy-guided-acceptance · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Ручной пункт говорит, что владельцу сделать и что он должен увидеть, но не где это найти. Открыть за него нужное место worfy не могла: сказать ей об этом было нечем. Теперь это говорит Check recipe — небольшой JSON-файл рядом с Ticket-ом. На экране пока ничего не меняется.

- Требование: [Что получает человек](../issues/02-формат-recipe.md#что-получает-человек)

## 2. Строка `check:` не трогает доказательство

Code: `src/shared/workflow/evidence.ts:221-241` · key lines: 224, 225, 231, 233

```ts
      const owner = items[items.length - 1]
      const evidence = EVIDENCE.exec(line)
      const needs = evidence ? null : NEEDS.exec(line)
      const check = evidence || needs ? null : CHECK.exec(line)
      if ((evidence || needs || check) && owner) {
        current = null
        if (evidence) {
          const read = parseEvidenceLine(evidence[1]!)
          if ('error' in read) owner.errors.push(`line ${no}: ${read.error}`)
          else owner.evidence.push({ ...read.fields, line: no })
        } else if (check) {
          const named = check[1]!.trim()
          if (owner.check === undefined && RECIPE_PATH.test(named)) owner.check = named
        } else {
          const read = parseNeeds(needs![1]!)
          if ('error' in read) owner.errors.push(`line ${no}: ${read.error}`)
          else if (owner.needs !== null) owner.errors.push(`line ${no}: a second needs line`)
          else owner.needs = read.needs
        }
        return
      }
```

- Что делает: берёт у пункта первую строку `check:`, которая называет recipe. Неверная строка и вторая такая строка молча пропускаются, в `errors` они не попадают.
- Почему здесь: Ticket называет этот разбор и его копию в `harness/lib/evidence.cjs`. О плохой строке говорит `check-recipe`: копия Harness-а складывает её в `checkProblems`.
- Без него: строка приклеилась бы к тексту пункта или сделала бы доказанный пункт «unreadable evidence line».
- Требование: [2. Строка `- check: ../checks/11-2.json`](../issues/02-формат-recipe.md#2-строка---check-checks11-2json)
- Риски и пробелы test-ов: старую worfy на другой машине изображает схема без поля `check`; настоящая старая сборка не запускалась.

## 3. Один ответ на весь файл

Code: `src/shared/acceptance/recipe.ts:189-201` · key lines: 190, 191, 193, 194, 199

```ts
  // Another version has other fields: nothing more can be said of it.
  if (raw['version'] !== 1) return broken(later('version', raw['version']))
  if (has('cannot') && has('place')) return broken(form('cannot', 'a recipe has place or cannot, not both'))
  const place = raw['place']
  if (typeof place === 'string' && (RECIPE_PLACES_LATER as readonly string[]).includes(place)) return broken(later('place', place))
  const schema = has('cannot') ? cannotRecipe : place === 'text' ? textRecipe : place === 'pictures' ? picturesRecipe : place === 'app' ? appRecipe : null
  if (schema === null) {
    const why = has('place') ? oneOf(RECIPE_PLACES)(place) : `${MISSING}: a recipe has place or cannot`
    return broken(form('place', why ?? ''), ...problemsOf(anyRecipe, raw))
  }
  const problems = problemsOf(schema, raw)
  return problems.length > 0 ? broken(...problems) : { ok: true, recipe: raw as Recipe }
}
```

- Что делает: сначала отделяет «ещё не поддерживается» от поломки, затем выбирает схему по `place` и отдаёт все ошибки сразу, по порядку полей. Схемы строгие: незнакомое поле — ошибка.
- Почему здесь: Ticket называет этот файл и вторую копию, `harness/lib/recipe.cjs`. Общие случаи `harness/bin/tests/fixtures/recipe/cases.json` требуют от обеих одного ответа слово в слово.
- Без него: опечатка в `not_real` прошла бы молча, и владелец не узнал бы, что видит не настоящее; recipe будущей версии выглядел бы сломанным.
- Требование: [1. Файл](../issues/02-формат-recipe.md#1-файл)
- Риски и пробелы test-ов: случай, которого нет в общем файле, копии могут прочитать по-разному. Смысл `do` и `see` не проверяет ничто.

## 4. Чей это recipe

Code: `harness/bin/check-recipe:221-230` · key lines: 224, 225, 227

```js
    const isRecipeOf = (named, ticket, index) => {
        let at = { ticket: ticket.num, item: index }
        const seen = new Set()
        while (at && !seen.has(at.ticket)) {
            if (at.ticket === named.ticket && at.item === named.item) return true
            seen.add(at.ticket)
            at = tickets.find((t) => t.num === at.ticket)?.rework
        }
        return false
    }
```

- Что делает: имя файла должно назвать тот пункт, под которым стоит строка. Исключение одно: Ticket доработки может назвать recipe пункта, который он дорабатывает, и так по цепочке. `seen` не даёт кругу стать бесконечным.
- Почему здесь: находка «связь» записана в Ticket-е для этой команды, а Ticket 04 переносит `check:` в rework.
- Без него: либо чужой recipe прошёл бы молча, либо каждая доработка требовала бы копию файла.
- Требование: [3. `harness/bin/check-recipe`](../issues/02-формат-recipe.md#3-harnessbincheck-recipe)
- Риски и пробелы test-ов: доработка узнаётся по строке `Source: owner-check fail …`. Написанная иначе, она получит находку.

## 5. Снимок, который есть только на этом диске

Code: `harness/bin/check-recipe:137-154` · key lines: 141, 145, 147, 152

```js
function gitHas(root) {
    let known = null
    return (files, folder, beside = "the recipe") => {
        if (known === null) {
            const listed = git(root, ["ls-files", "-z"])
            if (!listed.ok) die(`git ls-files failed: ${listed.err}`)
            known = new Set(listed.out.split("\0").map((rel) => rel.normalize()))
        }
        const lacking = files.filter((rel) => !known.has(rel.normalize()))
        if (!lacking.length) return null
        const ignored = git(root, ["check-ignore", "-q", "--", ...lacking]).ok
        const one = lacking.length === 1
        const which = one ? `${lacking[0]} is` : `${folder} holds ${lacking.length} files that are`
        const first = one ? "" : `, the first is ${lacking[0].slice(folder.length + 1)}`
        const them = one ? "it" : "them"
        return `${which} on this disk alone${first}${ignored ? ", git ignores it" : ""}: \`git add${ignored ? " -f" : ""}\` ${them} and commit ${them} with ${beside}`
    }
}
```

- Что делает: спрашивает git, есть ли у него снимок или файлы данных recipe, и одной строкой говорит, что сделать. Добавленный, но ещё не сохранённый в commit файл считается своим.
- Почему здесь: это нашёл review: recipe проходил проверку у автора, а в clone его снимка не было. Вопрос задаётся только репозиторию, который хранит Ticket-ы; в Silent mode — только если Workflow folder сам репозиторий.
- Без него: владелец увидел бы пустое место вместо снимка, а проверка до PR была бы зелёной.
- Требование: [После review](../issues/02-формат-recipe.md#после-review)
- Риски и пробелы test-ов: сам файл recipe, который не добавлен в git, отдельно не назван. Файл, добавленный через `git add`, но забытый в commit-е, проверка не заметит.

## 6. Что задела ветка

Code: `harness/bin/check-recipe:382-389` · key lines: 382, 386, 389

```js
    if (changed && top === null) process.stderr.write("check-recipe: --changed: the tickets root is outside the repository, every recipe is checked\n")
    else if (changed) touched = changedFiles(top, baseArg, profile)
    const uses = (file) => {
        const own = sameCase(file)
        return touched.some((t) => t === own || t.startsWith(own + path.sep))
    }

    const parts = (epic === null ? epics : [epic]).flatMap((name) => epicParts(place, name)).filter((part) => touched === null || part.uses.some(uses))
```

- Что делает: с `--changed` оставляет recipe, если ветка тронула его самого или то, на чём он стоит: Ticket, документ раздела, снимок, папку данных. Без ветки проверяет все и говорит об этом в stderr.
- Почему здесь: Ticket просит брать файлы ветки, как `evidence-check --changed`; Silent mode держит Tickets root вне репозитория.
- Без него: заголовок, переименованный в spec-е, сломал бы recipe, а PR остался бы чистым.
- Требование: [3. `harness/bin/check-recipe`](../issues/02-формат-recipe.md#3-harnessbincheck-recipe)
- Риски и пробелы test-ов: на Windows сравнение путей идёт без регистра букв; это проверит только CI.

## 7. Что сознательно не меняли

- Вид Acceptance recipe-ы не открывает: это Ticket 03, а вид `app` — Ticket 06.
- `check-recipe` не стоит в CI отдельным job: его запускает implementer.
- `docs/features/acceptance.md` и skill `owner-check` не тронуты.
- Папка `trial/` осталась как была; переписанные recipe-ы лежат в `test/fixtures/recipe-trial/`.

## 8. Как проверено

- Test-ы обеих копий, десяти recipe-ов и старой формы пункта, по десять раз каждый — exit 0.
- `bash harness/bin/tests/check-recipe.test.sh` — exit 0; `bash harness/bin/tests/plugin-neutral.test.sh` и `skill-blocks.test.sh` — exit 0.
- Четыре проекта TypeScript и eslint изменённых файлов — exit 0.
- 18 нарочных поломок, все красные; список — в «Итоге» Ticket-а.

## Проверить себя

### 1. Под доказанным пунктом стоит вторая строка `check:`. Почему пункт остаётся доказанным, и кто скажет об ошибке?
Ответ: такая строка не идёт в `errors`, а только они отнимают состояние «verified». О ней скажет `check-recipe`.
Строки: `src/shared/workflow/evidence.ts:231-233`

### 2. Recipe с `"version": 2` и незнакомыми полями. Почему ошибка одна?
Ответ: у другой версии другие поля, судить о них по правилам первой нельзя. Ответ — «ещё не поддерживается», а не список поломок.
Строки: `src/shared/acceptance/recipe.ts:189-190`

### 3. Ветка переименовала раздел в spec-е и не тронула ни одного recipe. Почему `check-recipe --changed` всё же найдёт сломанный?
Ответ: документ раздела входит в то, на чём стоит recipe, поэтому recipe проверяется вместе с ним.
Строки: `harness/bin/check-recipe:384-389`
