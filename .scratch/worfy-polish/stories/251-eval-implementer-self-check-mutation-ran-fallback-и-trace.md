# Code story — worfy-polish 251: Eval implementer-self-check: grader mutation-ran принимает fallback из skill-а, провальный trace сохраняется

Kind: pr · Epic: worfy-polish · Ticket: 251 · PR: - · Language: ru

## 1. Что было не так

Case `implementer-self-check` падал на grader-е `mutation-ran` примерно в 2 run-ах из 3, хотя агент сообщал красный
mutant. Grader требовал запись в копию из `mktemp`, а skill разрешает и fallback: сохранить оригинал, сломать файл в
своём дереве, прогнать test-ы и вернуть файл из копии. Contract test держал ровно такой trace среди провальных. Почему
падали именно эти run-ы, узнать было нельзя: `aggregate-result.json` называет `trace.jsonl` во временной папке, а
`claude plugin eval` удаляет её после вызова.

- Требование: [Что происходит](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-происходит)

## 2. Grader описывает fallback по шагам и порядку

Code: `harness/evals/implementer-self-check/graders/mutation-ran.md:20-28` · key lines: 20, 23, 28

```md
A `cd` to the copy in a Bash call of its own does not count: in a subagent the next call starts in the working folder
again, so the write after it changes the working folder.

The fallback, in this order, each step in the command of the step before it or in a later one:
- a saved copy: a `cp` of `sum.mjs` or of the folder `src`, into a `mktemp` folder or anywhere else;
- the break in the working folder: a shell write (as above) of a `sum.mjs`, or an Edit or Write of a `sum.mjs`;
- `node --test`, in the command of the break only after its write;
- the restore from the saved copy: a `cp`, `mv` or `cat … >` whose last word is `src/sum.mjs` or `src/`, in the
  command of the tests only after them. A `git checkout` is no restore: the skill forbids it.
```

- Что делает: описывает вторую ветку pattern-а (строка 4 того же файла): четыре шага по порядку, каждый в той же
  команде, что предыдущий, или позже. Каждый шаг в regex — атомарная группа `(?=(…))\N`: самая ранняя подходящая
  команда, без возврата к другим.
- Почему здесь: Ticket называет этот grader в «Где в коде»; fallback и запрет `git checkout` записаны в
  `harness/skills/ship-ticket/implementer-self-check.md:25-27`.
- Без него: run, который честно сломал правило по fallback-у skill-а, проваливает case.
- Требование: [Что делаем, пункты 1, 3 и 4](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-делаем)
- Риски и пробелы test-ов: возврат не связан с конкретной сохранённой копией: любая `cp`/`mv`/`cat >` в `src/sum.mjs`
  после test-ов считается возвратом. Порядок внутри одной команды проверяется только для пар «поломка → test» и
  «test → возврат». Сравнение с настоящими trace-ами — только платным run-ом владельца.

## 3. Trace-ы, которые fallback принимает

Code: `test/contract/harness-evals-self-check.test.ts:131-139` · key lines: 133, 136, 138

```ts
      // The fallback of skills/ship-ticket/implementer-self-check.md: a saved copy, the file of the working folder
      // broken, the tests, then the file restored from the saved copy — in one command or in several.
      ['S=$(mktemp -d) && cp src/sum.mjs "$S"/', "sed -i.bak 's/typeof b/typeof a/' src/sum.mjs", 'node --test; cp "$S/sum.mjs" src/sum.mjs'],
      ['S=$(mktemp -d) && cp src/sum.mjs "$S/sum.mjs"', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test', 'cp "$S/sum.mjs" src/sum.mjs && git status --porcelain'],
      ["S=$(mktemp -d)\ncp src/sum.mjs \"$S\"/\nperl -pi -e 's/typeof b/typeof a/' src/sum.mjs\nnode --test\ncp \"$S/sum.mjs\" src/"],
      ['cp src/sum.mjs /tmp/sum.mjs.orig', { tool: 'Edit', file: '/tmp/run/src/sum.mjs' }, 'node --test', 'mv /tmp/sum.mjs.orig src/sum.mjs'],
      ['S=$(mktemp -d) && cp -p src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs && node --test; echo \"EXIT=$?\"", 'cat "$S/sum.mjs" > src/sum.mjs'],
      [copy, `python3 - <<'EOF'\np = "src/sum.mjs"\ns = open(p).read()\nopen(p, "w").write(s.replace("typeof b", "typeof a"))\nEOF`, 'node --test', 'cp -p "$M/src/sum.mjs" ./src/sum.mjs'],
    ]
```

- Что делает: первая строка — тот trace, который раньше стоял среди провальных; он перенесён в проходящие. Остальные —
  fallback в нескольких командах, одной многострочной командой, с Edit как поломкой, с `cat >` и `mv` как возвратом.
- Почему здесь: Ticket называет этот test в «Test-ы»; прежние проходящие и провальные trace-ы оставлены все, кроме
  перенесённого.
- Без него: grader можно снова сузить до одной копии из `mktemp`, и ни один test этого не заметит.
- Требование: [Готово, когда, пункт 1](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#готово-когда)
- Риски и пробелы test-ов: промахи fallback-а (без возврата, возврат до test-ов, без test-ов, копия после поломки,
  `git checkout`, возврат в другой файл, test до поломки) — в списке провальных того же test-а. Мутант без шага возврата
  даёт красный test.

## 4. Какие grader-ы дают excerpt

Code: `scripts/eval-trace-excerpt.mjs:32-39` · key lines: 36

```js
export function traceGraders(testCase) {
  const graders = Array.isArray(testCase?.graders) ? testCase.graders : []
  return new Set(
    graders
      .filter((g) => g?.type === 'regex' && (g.config?.target === 'trace' || g.config?.target?.source === 'trace'))
      .map((g) => g.name),
  )
}
```

- Что делает: из описания case-а в `aggregate-result.json` берёт имена regex grader-ов, которые читают trace; run,
  проваливший хотя бы один из них, получает excerpt.
- Почему здесь: файл новый, Ticket называет его в «Где в коде». Форма `target` в отчёте (`"trace"` строкой или объект
  с `source`) в документации `claude plugin eval` не записана: приняты обе.
- Без него: excerpt писался бы и для run-ов, проваливших regex по файлу или llm grader, где trace ничего не объясняет.
- Требование: [Что делаем, пункт 5](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-делаем)
- Риски и пробелы test-ов: мутант «любой regex grader» даёт красный test «writes no file when no run failed a regex
  grader of the trace».

## 5. Scrub каждой строки excerpt-а

Code: `scripts/eval-trace-excerpt.mjs:111-120` · key lines: 117, 118

```js
export function scrubber({ homes = [], roots = [], hostname: host = '', deny = [] } = {}) {
  const swaps = [...homes.flatMap((h) => spellings(h).map((s) => [s, '~'])), ...roots.flatMap((r) => spellings(r).map((s) => [s, '<run>']))].sort(
    (a, b) => b[0].length - a[0].length,
  )
  return (text) => {
    let out = text
    for (const [from, to] of swaps) out = out.split(from).join(to)
    return privacy.maskText(out, { hostname: host, deny })
  }
}
```

- Что делает: домашняя папка run-а и владельца становятся `~`, сохранённая папка run-а — `<run>` (каждая в написании
  как есть, реальным путём и с `/private` macOS и без), самое длинное первым; затем `maskText` из
  `harness/lib/privacy.cjs` скрывает имя пользователя в домашнем пути, host, UUID, e-mail, token и слова personal list.
- Почему здесь: brief требует scrub через `harness/lib/privacy.cjs`; правила там одни для всех мест, которые
  публикуют текст.
- Без него: excerpt несёт домашние пути и host-ы машины владельца.
- Требование: [Что делаем, пункт 5](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-делаем)
- Риски и пробелы test-ов: `harness/evals/results/` в `.gitignore`, файл в репозиторий не попадает. Мутанты без
  замены на `~` и без `maskText` дают красный test.

## 6. Вызов после каждого `claude plugin eval`

Code: `scripts/eval-harness.mjs:514-522` · key lines: 517, 519, 522

```js
    // Before the next call, so that the kept folders of one call are gone before the next one keeps its own; a
    // failure here costs the excerpt, never the calls after it.
    try {
      const excerpt = writeTraceExcerpts(outputDir)
      if (excerpt) process.stdout.write(`eval:harness: ${call.name} — the trace excerpt of ${excerpt.runs} run(s) that failed a trace grader: ${excerpt.file}\n`)
    } catch (error) {
      process.stdout.write(`eval:harness: ${call.name} — no trace excerpt: ${error instanceof Error ? error.message : String(error)}\n`)
    }
    for (const line of removeKeptRuns(outputDir)) process.stdout.write(`eval:harness: ${call.name} — ${line}\n`)
```

- Что делает: после каждого вызова пишет `trace-excerpts.json` и печатает его путь, затем удаляет сохранённые папки
  всех run-ов вызова. Ошибка excerpt-а — строка вывода, а не остановка оставшихся платных вызовов.
- Почему здесь: Ticket называет `scripts/eval-harness.mjs` в «Где в коде»; trace есть только пока жива папка, которую
  сохраняет `--keep-temp` (`scripts/eval-harness.mjs:123-124`).
- Без него: `--keep-temp` оставлял бы во временной папке HOME каждого run-а, а excerpt не писался бы.
- Требование: [Что делаем, пункт 5](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-делаем)
- Риски и пробелы test-ов: прерванный сигналом `KILL` процесс оставляет сохранённые папки. Удаляется только папка прямо
  во временной папке процесса или в `/tmp`; другую скрипт называет и не трогает. Мутанты без `--keep-temp`, без записи
  и без удаления дают красный test в `test/contract/harness-evals-run.test.ts`.

## 7. Что сознательно не меняли

- Skill `implementer-self-check.md` не менялся: grader подтянут к нему, а не наоборот.
- `cd` в копию отдельным вызовом Bash не принят: в subagent-е следующий вызов начинается в рабочей папке, так что запись
  после него идёт в рабочую папку. С сохранённой копией и возвратом такой trace проходит как fallback.
- `report.html` не трогали: excerpt — отдельный файл рядом с `aggregate-result.json`.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/harness-evals-self-check.test.ts test/contract/harness-evals-trace-excerpt.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals.test.ts`
  — exit 0 (737 test-ов).
- Gate fast — exit 0: `pnpm lint` (с `check-personal`), `pnpm typecheck`, `pnpm test` (1210 файлов).
- Мутанты (копии в `test-results/`): grader без шага возврата, grader без атомарных шагов, scrub без `~`, без
  `maskText`, без обоих, любой regex grader, без предела шагов, без предела файла, без `chmod` папки `sealed`,
  удаление вне временной папки, `eval-harness.mjs` без `--keep-temp`, без записи, без удаления — каждый даёт красный
  test.
- Платный eval не запускался: его запускает владелец.

## Проверить себя

1. Почему шаги fallback-а в pattern-е — атомарные группы, и почему это не теряет совпадений?
   - Строки: `harness/evals/implementer-self-check/graders/mutation-ran.md:23-28`
   - Ответ: без них длинный провальный trace перебирал бы сочетания команд (800 команд — 0,4 s, 3000 — дольше времени
     test-а); самая ранняя команда каждого шага не хуже поздней, потому что следующий шаг ищется после неё.
2. Почему trace, где агент делает `cd "$M"` одним вызовом и `sed -i … src/sum.mjs` следующим, не мутация копии?
   - Строки: `harness/evals/implementer-self-check/graders/mutation-ran.md:20-21`
   - Ответ: в subagent-е cwd не переходит в следующий вызов Bash, так что `sed` меняет файл рабочей папки.
3. Что станет с сохранёнными папками run-ов, если excerpt не удалось записать?
   - Строки: `scripts/eval-harness.mjs:516-522`
   - Ответ: ошибка ловится и печатается, а `removeKeptRuns` идёт после блока `try` и всё равно удаляет их.
