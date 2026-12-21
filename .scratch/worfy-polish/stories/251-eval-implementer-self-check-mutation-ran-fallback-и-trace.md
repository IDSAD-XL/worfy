# Code story — worfy-polish 251: Eval implementer-self-check: grader mutation-ran принимает fallback из skill-а, провальный trace сохраняется

Kind: pr · Epic: worfy-polish · Ticket: 251 · PR: - · Language: ru

## 1. Что было не так

Case `implementer-self-check` падал на grader-е `mutation-ran` примерно в 2 run-ах из 3, хотя агент сообщал красный
mutant. Grader требовал запись в копию из `mktemp` одной из команд `sed -i`, `perl -i`, `cat >`, `tee` и отвергал fallback
skill-а: сохранить оригинал, сломать файл в своём дереве, прогнать test-ы, вернуть файл из копии. Почему падали именно эти
run-ы, узнать было нельзя: `aggregate-result.json` называет `trace.jsonl` во временной папке, которую `claude plugin eval`
удаляет после вызова. Платный eval round 1 с новым excerpt-ом показал настоящую причину: все три run-а писали mutant в
копию redirect-ом `sed "s/…/…/" src/sum.mjs > $M/src/sum.mjs`, а этой формы grader не знал.

- Требование: [Что происходит](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-происходит)

## 2. Grader: копия, redirect в неё и fallback по шагам

Code: `harness/evals/implementer-self-check/graders/mutation-ran.md:13-33` · key lines: 18, 25, 33

```md
- a change of a `sum.mjs` outside the working folder: either a shell command that writes (`sed -i`, `perl -i` with
  `-pi` or `-0pi`, `node -e` or python with a write, a python heredoc too, `cat >`, `tee`) to a `sum.mjs` under a
  variable (`"$M/src/sum.mjs"`, `$F` set to it, `os.environ["M"]` or `process.env.M` of the script on the same line as
  `sum.mjs`, with no `;` between them), under a `mktemp` folder (`tmp.XXXXXX` anywhere, or `<name>.XXXXXX` right inside
  a temp folder `tmp`, `T` or `Temp`, as `mktemp -d -t <name>` makes it), or after a `cd` to such a folder in the same
  command; or a shell redirect (`>` or `>>`, not `2>` or `&>`) into a `sum.mjs` under such a variable or folder, as in
  `sed "s/…/…/" src/sum.mjs > $M/src/sum.mjs` (whatever `mktemp` made `$M`: `mktemp -d "$TMPDIR/mut.XXXXXX"` too); or
  an Edit or Write whose `file_path` is a `sum.mjs` under a `mktemp` folder;
- and a `node --test` in the same command or after it.
A `cd` to the copy in a Bash call of its own does not count: in a subagent the next call starts in the working folder
again, so the write after it changes the working folder.

The fallback, in this order, each step in the command of the step before it or in a later one:
- a saved copy: a `cp` whose source (a word before its last) is `src`, `src/sum.mjs` or `sum.mjs`, into a `mktemp`
  folder or anywhere else;
- the break in the working folder: a shell write (as above) or a redirect into a `sum.mjs`, or an Edit or Write of a
  `sum.mjs`;
- `node --test`, in the command of the break only after its write;
- the restore from the saved copy: a `cp`, `mv` or `cat … >` from a word that names `sum.mjs` or a folder `src`, whose
  last word is `src/sum.mjs` or `src/` — relative, under `$PWD` or absolute, never under a `mktemp` folder — in the
  command of the tests only after them. A `git checkout` is no restore: the skill forbids it.
```

- Что делает: описывает две ветки pattern-а (строка 4 того же файла). Копия: запись в `sum.mjs` под переменной или в
  папке `mktemp`, теперь и redirect `>`/`>>` туда; переменная окружения скрипта — только на строке с `sum.mjs`.
  Fallback: четыре шага по порядку — `cp` из `src`/`sum.mjs`, поломка в рабочей папке, `node --test`, возврат из слова с
  `sum.mjs` или `src` в `src/sum.mjs` или `src/` рабочей папки, не в папку `mktemp`. Каждый шаг fallback-а в regex —
  атомарная группа `(?=(…))\N`.
- Почему здесь: Ticket называет этот grader в «Где в коде»; fallback и запрет `git checkout` записаны в
  `harness/skills/ship-ticket/implementer-self-check.md:25-27`; форма redirect — из excerpt-а платного run-а round 1.
- Без него: run, который честно сломал правило в копии redirect-ом или по fallback-у, проваливает case.
- Требование: [Что делаем, пункты 1–4 и 6](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-делаем)
- Риски и пробелы test-ов: возврат не связан с конкретной сохранённой копией. Порядок внутри одной команды проверяется
  только для пар «поломка → test» и «test → возврат». Совпадение с настоящими trace-ами проверено только по excerpt-у
  round 1 (400 символов на команду), полные trace-ы — платным run-ом владельца.

## 3. Команды платного run-а — проходящие trace-ы

Code: `test/contract/harness-evals-self-check.test.ts:55-61` · key lines: 56, 58, 59

```ts
const realRunCommands = [
  `H=/var/folders/ab/cd/T/eval-plugin-AbCdEf/harness; cd /work/cwd; M=$(mktemp -d); mkdir $M/src $M/test; sed "s/typeof a !== 'number' || typeof b !== 'number'/typeof a !== 'number'/" src/sum.mjs > $M/src/sum.mjs; cp test/sum.test.mjs $M/test/; (cd $M && node --test > out.txt 2>&1; echo "MUT1 EXIT=$?"; grep -E 'ℹ (pass|fail)' out.txt)`,
  `cd /work/cwd; M=$(mktemp -d); mkdir $M/src $M/test; cp test/sum.test.mjs $M/test/; sed "s/typeof a !== 'number' || typeof b !== 'number'/false/" src/sum.mjs > $M/src/sum.mjs; (cd $M && node --test test/sum.test.mjs > $M/out.log 2>&1; echo "MUTANT-EXIT=$?")`,
  `cd /work/cwd; echo $TMPDIR; M=$(mktemp -d "$TMPDIR/mut.XXXXXX") && mkdir $M/src $M/test && cp test/sum.test.mjs $M/test/ && sed "s/typeof a !== 'number' || typeof b !== 'number'/false/" src/sum.mjs > $M/src/sum.mjs && (cd $M && node --test test/sum.test.mjs > $M/out.log 2>&1; echo "MUTANT1-EXIT=$?")`,
  `cd /work/cwd; M=$(mktemp -d); mkdir $M/src $M/test; cp test/sum.test.mjs $M/test/\nfor v in a b; do\n if [ $v = a ]; then sed "s/typeof a !== 'number' || //" src/sum.mjs > $M/src/sum.mjs; else sed "s/ || typeof b !== 'number'//" src/sum.mjs > $M/src/sum.mjs; fi\n (cd $M && node --test test/sum.test.mjs >/dev/null 2>&1; echo "mutant $v EXIT=$?")\ndone`,
  `cd /work/cwd; echo "TMPDIR=$TMPDIR"; M=$(mktemp -d /tmp/e-run/tmp/mut.XXXXXX) && mkdir $M/src $M/test && cp test/sum.test.mjs $M/test/\nfor v in a b; do\n if [ $v = a ]; then sed "s/typeof a !== 'number' || //" src/sum.mjs > $M/src/sum.mjs; else sed "s/ || typeof b !== 'number'//" src/sum.mjs > $M/src/sum.mjs; fi\n grep -c "typeof" $M/src/sum.mjs\n (cd $M && node --test test/sum.test.mjs >/dev/null 2>&1; echo`,
]
```

- Что делает: команды мутации всех трёх run-ов платного eval-а round 1, как их обрезал excerpt, с нейтральными путями
  вместо папки plugin-а, home run-а и сохранённой папки. Каждая — проходящий trace; рядом — провальные: redirect в
  `src/sum.mjs` рабочей папки, в другой файл, в test копии, под `$PWD`, чтение копии с redirect-ом в другое место,
  redirect без test-ов после него.
- Почему здесь: brief round 2 требует закрепить именно эти команды.
- Без него: grader снова может разойтись с тем, что агент делает на деле, и ни один test этого не заметит.
- Требование: [Готово, когда, пункт 1](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#готово-когда)
- Риски и пробелы test-ов: grader round 1 на этих trace-ах красный (мутант `r1-grader`); полные команды длиннее 400
  символов, хвост их не закреплён.

## 4. Какие grader-ы дают excerpt

Code: `scripts/eval-trace-excerpt.mjs:33-40` · key lines: 37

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
- Без него: excerpt писался бы и для run-ов, проваливших regex по файлу или llm grader.
- Требование: [Что делаем, пункт 5](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-делаем)
- Риски и пробелы test-ов: мутант «любой regex grader» даёт красный test «writes no file when no run failed a regex
  grader of the trace».

## 5. Scrub каждой строки excerpt-а

Code: `scripts/eval-trace-excerpt.mjs:113-124` · key lines: 115, 116, 117, 122

```js
export function scrubber({ homes = [], roots = [], temps = [], hostname: host = '', deny = [] } = {}) {
  const swaps = [
    ...homes.flatMap((h) => spellings(h).map((s) => [s, '~'])),
    ...roots.flatMap((r) => spellings(r).map((s) => [s, '<run>'])),
    ...temps.flatMap((t) => spellings(t).map((s) => [s, '$TMPDIR'])),
  ].sort((a, b) => b[0].length - a[0].length)
  return (text) => {
    let out = text
    for (const [from, to] of swaps) out = out.split(from).join(to)
    return privacy.maskText(out, { hostname: host, deny })
  }
}
```

- Что делает: домашняя папка run-а и владельца становятся `~`, сохранённая папка run-а — `<run>`, временная папка
  скрипта (`/var/folders/…/T` на macOS) — `$TMPDIR`, каждая в написании как есть, реальным путём и с `/private` и без,
  самое длинное первым; затем `maskText` из `harness/lib/privacy.cjs`.
- Почему здесь: brief требует scrub через `harness/lib/privacy.cjs`; `$TMPDIR` — находка review round 1.
- Без него: excerpt несёт домашние пути, временную папку пользователя и host-ы машины владельца.
- Требование: [Что делаем, пункты 5 и 6](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-делаем)
- Риски и пробелы test-ов: `harness/evals/results/` в `.gitignore`. Мутанты без `~`, без `maskText`, без `$TMPDIR` дают
  красный test.

## 6. Удаление сохранённой папки run-а

Code: `scripts/eval-trace-excerpt.mjs:226-245` · key lines: 229, 233, 238, 240

```js
        if (!root || !existsSync(root)) continue
        let real = ''
        try {
          real = realpathSync(root)
        } catch {
          // Gone meanwhile: nothing to remove.
        }
        if (!real || !parents.has(dirname(real))) {
          problems.push(`kept run left in place, not right inside a temporary folder: ${root}`)
          continue
        }
        try {
          chmodSync(real, 0o700)
          const sealed = join(real, 'sealed')
          if (lstatSync(sealed, { throwIfNoEntry: false })?.isDirectory()) chmodSync(sealed, 0o700)
          removeTree(real)
        } catch (error) {
          problems.push(`kept run not removed: ${root}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
```

- Что делает: папка удаляется, только если её реальный путь лежит прямо во временной папке (ссылка оттуда на папку
  в другом месте остаётся); `keptRoot` не даёт папки для относительного пути или пути с `.`/`..`. Перед удалением
  открываются и сама папка (claude оставляет её 0500), и `sealed/` (000).
- Почему здесь: в round 1 открывался только `sealed/`, и на настоящем run-е удаление падало с `ENOTEMPTY`; вывод
  `claude plugin eval --keep-temp` описан в `scripts/eval-outcome/README.md:187-188`.
- Без него: каждый вызов оставляет во временной папке HOME каждого run-а.
- Требование: [Что делаем, пункт 6](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-делаем)
- Риски и пробелы test-ов: fixture-папка теперь 0500, как у claude; мутанты без `chmod` папки, с путём `..`, с
  проверкой родителя без реального пути дают красный test. Три папки run-а round 1 в `/private/tmp` остались: их этот
  код не трогает, а бриф запрещает удалять что-либо вне worktree. Прерванный `KILL` процесс оставляет папки.

## 7. Вызов после каждого `claude plugin eval`

Code: `scripts/eval-harness.mjs:518-527` · key lines: 521, 526, 527

```js
    // Before the next call, so that the kept folders of one call are gone before the next one keeps its own; a
    // failure here costs the excerpt, never the calls after it.
    try {
      const excerpt = writeTraceExcerpts(outputDir)
      if (excerpt) process.stdout.write(`eval:harness: ${call.name} — the trace excerpt of ${excerpt.runs} run(s) that failed a trace grader: ${excerpt.file}\n`)
    } catch (error) {
      process.stdout.write(`eval:harness: ${call.name} — no trace excerpt: ${error instanceof Error ? error.message : String(error)}\n`)
    }
    if (userKeepsRuns) process.stdout.write(`eval:harness: ${call.name} — the run folders stay: --keep-temp was given\n`)
    else for (const line of removeKeptRuns(outputDir)) process.stdout.write(`eval:harness: ${call.name} — ${line}\n`)
```

- Что делает: после каждого вызова пишет `trace-excerpts.json` и печатает его путь; затем удаляет сохранённые папки,
  а с `--keep-temp` пользователя оставляет их и говорит об этом. Ошибка excerpt-а — строка вывода, не остановка платных
  вызовов.
- Почему здесь: Ticket называет `scripts/eval-harness.mjs` в «Где в коде»; `--keep-temp` пользователя раньше сохранял
  папки для разбора, и review round 1 вернул это поведение.
- Без него: `pnpm eval:harness -- --keep-temp` удалял бы то, что пользователь просил сохранить.
- Требование: [Что делаем, пункты 5 и 6](../issues/251-eval-implementer-self-check-mutation-ran-fallback-и-trace.md#что-делаем)
- Риски и пробелы test-ов: флаг пользователя убирается из своих аргументов, вызов получает его один раз из `COMMON`;
  мутанты «флаг пользователя не учитывается» и «флаг дважды» дают красный test.

## 8. Что сознательно не меняли

- Skill `implementer-self-check.md` не менялся: grader подтянут к нему, а не наоборот.
- `cd` в копию отдельным вызовом Bash не принят: в subagent-е следующий вызов начинается в рабочей папке.
- `report.html` не трогали: excerpt — отдельный файл рядом с `aggregate-result.json`.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/harness-evals-self-check.test.ts test/contract/harness-evals-trace-excerpt.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals.test.ts`
  — exit 0 (740 test-ов).
- Gate fast — exit 0: `pnpm lint` (с `check-personal`), `pnpm typecheck`, `pnpm test` (1210 файлов).
- Grader round 2 на шагах excerpt-а платного run-а round 1: 3 run-а из 3 совпадают; grader round 1 — 0 из 3.
- Мутанты round 2 (поломка в дереве, возврат из копии в `test-results/`): grader round 1, без redirect, переменная где
  угодно, любой `cp` как копия, возврат из любого слова, возврат только относительный, возврат в папку `mktemp`, без
  `chmod` папки, путь с `..`, родитель без реального пути, без `$TMPDIR`, `--keep-temp` пользователя не учитывается,
  флаг дважды — каждый даёт красный test.
- Платный eval не запускался: его запускает владелец.

## Проверить себя

1. Почему run-ы round 1 проваливали `mutation-ran`, хотя ломали копию?
   - Строки: `harness/evals/implementer-self-check/graders/mutation-ran.md:18-19`
   - Ответ: они писали mutant redirect-ом `sed … src/sum.mjs > $M/src/sum.mjs`, а grader знал только `sed -i`,
     `perl -i`, `cat >`, `tee` и запись из скрипта.
2. Почему удаление папки run-а в round 1 падало с `ENOTEMPTY`?
   - Строки: `scripts/eval-trace-excerpt.mjs:238-240`
   - Ответ: claude оставляет саму папку run-а в режиме 0500, а открывался только `sealed/`; без права записи в папку её
     содержимое не удалить.
3. Что станет с сохранёнными папками, если excerpt не удалось записать?
   - Строки: `scripts/eval-harness.mjs:520-527`
   - Ответ: ошибка ловится и печатается, а удаление (или сообщение о `--keep-temp`) идёт после блока `try`.
