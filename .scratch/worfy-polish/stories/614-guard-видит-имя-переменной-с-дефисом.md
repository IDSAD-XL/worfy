# Code story — worfy-polish 614: Guard видит push за именем переменной с дефисом

Kind: pr · Epic: worfy-polish · Ticket: 614 · PR: - · Language: ru

## 1. Что было не так

`env` принимает переменную с любым именем и сам делит на слова текст опции `-S`. Guard-ы знали только часть этих правил. Простой `env A-B=x git push` они уже видели, а `env -S "A-B=x git push"`, `env A=/bin/nice B-C=x git push` и `sudo A-B=x git push` проходили мимо. Отдельно: когда push документов останавливал hook Project-а, `land` не говорил, чей это hook и что делать.

- Требование: [Что получает человек](../issues/614-guard-видит-имя-переменной-с-дефисом.md#что-получает-человек)

## 2. Слова после env читаются по правилам env

Code: `src/main/agent/env-words.ts:25-49` · key lines: 28, 31, 34

```ts
export function pastEnv(words: readonly string[]): string[] | null {
  // The words still to read, the next one last: a text of -S is put back in linear time.
  const left = [...words].reverse()
  if (!passOptions(left)) return null
  for (let word = left.at(-1); word !== undefined; word = left.at(-1)) {
    const putIn = isPutIn(word)
    if (!putIn && !word.includes('=')) break
    left.pop()
    // An option env does not have is passed here: it is one of the program that was put in (`env $PYTHON -m http.server`).
    if (putIn) passOptions(left)
  }
  return left.reverse()
}

/** Takes env's options off the end of `left`, up to one that cannot be read: false then. */
function passOptions(left: string[]): boolean {
  for (let word = left.at(-1); word?.startsWith('-') === true; word = left.at(-1)) {
    left.pop()
    if (word === '--') return true
    const split = readOption(word, left)
    if (split === null) return false
    for (const each of split.reverse()) left.push(each)
  }
  return true
}
```

- Что делает: сначала снимает опции со значениями; текст `-S` делит на слова и кладёт обратно, чтобы прочитать как свои. Потом снимает все слова с `=` и слова, которые подставляет shell (`$VARS`, `"${ENVS[@]}"`): за ними снова могут идти опции. Остаток — команда. `null` — прочитать нельзя.
- Почему здесь: ticket просит разбирать слова после `env` по правилам `env` и называет `-i`, `-u NAME`, `-S`, `--`. Функция одна на `product-guard.ts` и `auto-approve/policy.ts`, оба названы в ticket-е.
- Без него: запуск по Schedule отправляет commit-ы командой `env -S "A-B=x git push"`, хотя push ждёт человека.
- Требование: [Что строить](../issues/614-guard-видит-имя-переменной-с-дефисом.md#что-строить)
- Риски и пробелы test-ов: опции GNU `env` взяты из документации: на Mac, где писался код, есть только `env` из macOS.

## 3. Два env читают `--unset` по-разному

Code: `src/main/agent/env-words.ts:68-76` · key lines: 74, 75

```ts
const LONG_UNSET = /^--u(?:n(?:s(?:et?)?)?)?$/
/**
 * The readings of a command where the two families of env differ: macOS's knows no long option and takes `--unset` for
 * `-u nset`, so in `env --unset git push` it runs git. One reading for any other command.
 */
export function bothEnvs(words: readonly string[]): Array<readonly string[]> {
  if (!words.some((word) => LONG_UNSET.test(word)) || !words.some((word) => /(?:^|[\\/])env(?:\.exe)?$/i.test(word))) return [words]
  return [words, words.map((word) => (LONG_UNSET.test(word) ? word.slice(1) : word))]
}
```

- Что делает: для `env --unset git push` даёт два чтения. По GNU запускается `push`, по macOS — `git push`. Команда получает отказ, если его даёт хотя бы одно.
- Почему здесь: guard не знает, какой `env` стоит на машине, а ticket просит читать слова по правилам `env`. У остальных команд чтение одно.
- Без него: на Mac push проходит как `env --unset git push`.
- Требование: [Что строить](../issues/614-guard-видит-имя-переменной-с-дефисом.md#что-строить)
- Риски и пробелы test-ов: `--unset` внутри текста `-S` читается только по GNU.

## 4. Нечитаемая команда — отказ

Code: `src/main/agent/product-guard.ts:546-550` · key lines: 548, 549

```ts
    if (leading === 'env') {
      const run = pastEnv(words.slice(at))
      if (run === null) throw new Error('the words after env cannot be read')
      return refusedSimple(run, shell, depth + 1, walk, input)
    }
```

- Что делает: ошибка становится отказом: у Product Session с этими словами, у запуска по Schedule как «a command that could not be read». Прочитанная команда судится заново, на уровень глубже.
- Почему здесь: guard закрыт для всего, что не смог прочитать, это записано в заголовке файла. Auto-approval в том же случае ждёт владельца, как и раньше.
- Без него: `env -Z X git push` прошёл бы, потому что программой считалось бы слово `X`.
- Требование: [Что строить](../issues/614-guard-видит-имя-переменной-с-дефисом.md#что-строить)
- Риски и пробелы test-ов: новая опция будущего `env` даст отказ и безобидной команде, пока её не внесут в список.

## 5. То же в guard-е Harness-а

Code: `harness/hooks/guard.mjs:552-565` · key lines: 554, 559, 561

```js
    while (w.length && runs.test(programName(w[0]))) {
        const isEnv = programName(w[0]) === "env"
        const run = isEnv ? pastEnv(w.slice(1)) : null
        if (run) {
            w = run
            continue
        }
        if (isEnv && strict) throw new Error("the words after env cannot be read")
        const valued = VALUED[programName(w[0])] ?? /^$/
        const assigns = isEnv ? /=/ : ASSIGNMENT
        w = w.slice(1)
        while (w.length && (/^-/.test(w[0]) || assigns.test(w[0]) || /^\d+(\.\d+)?[smhd]?$/.test(w[0])))
            w = w.slice(valued.test(w[0]) ? 2 : 1)
    }
```

- Что делает: у guard-а своя копия `pastEnv`. Если слова прочитать нельзя, раздел о merge (`strict`) отвергает команду, похожую на merge, push или отметку. Остальные разделы пропускают опции по одному слову, как раньше, и судят то, что осталось.
- Почему здесь: ticket просит проверить hook-и теми же строками. Guard — отдельный script plugin-а и файлов приложения не читает.
- Без него: `env -S "gh pr merge 1 --admin"` идёт мимо `land`.
- Требование: [Что строить](../issues/614-guard-видит-имя-переменной-с-дефисом.md#что-строить)
- Риски и пробелы test-ов: правило записано дважды. Расхождение ловит только общий список `test/env-commands.ts`.

## 6. land называет hook, который, скорее всего, остановил push

Code: `harness/bin/land:1952-1965` · key lines: 1957, 1959, 1961

```js
function pushWithHooks(push, tree) {
    const r = run([GIT, []], push, tree)
    if (r.code === 0) return
    const said = `git ${push.join(" ")} (exit ${r.code})`
    const hook = git(["rev-parse", "--git-path", "hooks/pre-push"], tree)
    if (r.code !== 1 || /^ ! \[/m.test(r.err) || !fs.existsSync(path.resolve(tree, hook))) throw unread(`${said}: ${firstLine(r.err)}`)
    // what the hook said, on either stream; git ends its own words with a line that gives no reason
    const reason = firstLine(r.err.replace(/^error: failed to push some refs.*$/gm, "")) || firstLine(r.out) || "no reason was printed"
    throw unread(
        `the push of the documents was stopped: ${reason}. The project has its own pre-push hook (${hook}), which most likely did it: land runs it because a document goes through git-lfs, whose files that hook sends, ` +
            "and it runs in a new worktree with nothing installed. Run land --docs-flush again; if the push stops the same way, make the hook work there (husky 8 reads .husky/_/husky.sh, which only the install step makes) " +
            `or take the documents out of git-lfs. The command: ${said}`
    )
}
```

- Что делает: когда remote отказал сам, недоступен или файла hook-а нет, показывает только слова git. Иначе печатает первую строку причины, файл hook-а и что сделать.
- Почему здесь: ticket просит сказать, чей hook остановил, и сам hook не обходить. С 606 push без git-lfs идёт без hook-ов, поэтому случай остался один.
- Без него: человек видит только `husky.sh: No such file or directory` и не знает, что с этим делать.
- Требование: [Что строить](../issues/614-guard-видит-имя-переменной-с-дефисом.md#что-строить)
- Риски и пробелы test-ов: связь, которая оборвалась посреди push, даёт тот же exit code 1. Поэтому сказано «скорее всего» и предложено сначала повторить.

## 7. Что сознательно не меняли

Программа, имя которой подставляет shell (`env $(echo git) push`), не видна, как и без `env`. `env -S "command -v vitest"` при нехватке памяти получает отказ как тяжёлая проверка, хотя только ищет программу.

## 8. Как проверено

Общий список команд прошёл через product-guard, auto-approval, собранный модуль и guard. На старом коде красные 103 test-а в vitest, 8 в `guard-merge` и 4 в `land-docs-queue`. Shell test-ы Harness, 37 файлов, — exit code 0. Vitest, 49 файлов, — exit code 0; новые test-ы ещё и с `--repeats 9`. Проверка типов и eslint изменённых файлов — exit code 0. 45 mutant-ов красные. Список сверен с настоящим `env` macOS командой `echo`. Windows, e2e, весь `pnpm test` и `gate fast` не запускались.

- Требование: [Готово, когда](../issues/614-guard-видит-имя-переменной-с-дефисом.md#готово-когда)

## Проверить себя

1. Почему `env -S "echo a; git push"` теперь разрешён, а раньше получал отказ?
   - Ответ: текст `-S` делит на слова сам `env`, а не shell. `;` для него буква, и второй команды нет.
   - Строки: `src/main/agent/env-words.ts:39-49`
2. Что делает guard Harness-а с командой, у которой слова после `env` прочитать нельзя?
   - Ответ: раздел о merge отвергает её, если она похожа на merge, push или отметку. Остальные разделы пропускают опции и судят то, что осталось.
   - Строки: `harness/hooks/guard.mjs:559-564`
