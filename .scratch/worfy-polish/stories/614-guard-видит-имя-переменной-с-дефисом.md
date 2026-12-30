# Code story — worfy-polish 614: Guard видит push за именем переменной с дефисом

Kind: pr · Epic: worfy-polish · Ticket: 614 · PR: - · Language: ru

## 1. Что было не так

`env` принимает переменную с любым именем и сам делит на слова текст опции `-S`. Guard-ы знали только часть этих правил. Простой `env A-B=x git push` они уже видели, а `env -S "A-B=x git push"` и `env A=/bin/nice B-C=x git push` проходили мимо. Отдельно: когда push документов останавливал hook Project-а, `land` не говорил, чей это hook и что делать.

- Требование: [Что получает человек](../issues/614-guard-видит-имя-переменной-с-дефисом.md#что-получает-человек)

## 2. Слова после env читаются по правилам env

Code: `src/main/agent/env-words.ts:20-46` · key lines: 30, 36, 44

```ts
export function pastEnv(words: readonly string[]): string[] | null {
  // The words still to read, the next one last: a text of -S is put back in linear time.
  const left = [...words].reverse()
  for (let word = left.at(-1); word?.startsWith('-') === true; word = left.at(-1)) {
    left.pop()
    if (word === '--') break
    let text: string | null = null
    if (word.startsWith('--')) {
      const [given = '', value] = word.slice(2).split(/=(.*)/s)
      const names = LONG_OPTIONS.filter((each) => each.startsWith(given))
      if (names.length !== 1) return null
      const taken = value ?? (LONG_VALUED.includes(names[0] ?? '') ? left.pop() ?? '' : '')
      if (names[0] === 'split-string') text = taken
    } else {
      const [, valued = '', rest = ''] = /^-[0iv]*([aCPSu]?)(.*)$/s.exec(word) ?? []
      if (valued === '' && rest !== '') return null
      const taken = valued !== '' && rest === '' ? left.pop() ?? '' : rest
      if (valued === 'S') text = taken
    }
    if (text === null) continue
    const split = splitText(text)
    if (split === null) return null
    for (const each of split.reverse()) left.push(each)
  }
  for (let word = left.at(-1); word !== undefined && (word.includes('=') || isPutIn(word)); word = left.at(-1)) left.pop()
  return left.reverse()
}
```

- Что делает: сначала снимает опции со значениями; текст `-S` делит на слова и кладёт обратно, чтобы прочитать как свои. Потом снимает все слова с `=` и слова, которые подставляет shell. Остаток — команда. `null` — прочитать нельзя.
- Почему здесь: ticket просит разбирать слова после `env` по правилам `env` и называет `-i`, `-u NAME`, `-S`, `--`. Функция одна на `product-guard.ts` и `auto-approve/policy.ts`, оба названы в ticket-е.
- Без него: запуск по Schedule отправляет commit-ы командой `env -S "A-B=x git push"`, хотя push ждёт человека.
- Требование: [Что строить](../issues/614-guard-видит-имя-переменной-с-дефисом.md#что-строить)
- Риски и пробелы test-ов: опции GNU `env` взяты из документации: на Mac, где писался код, есть только `env` из macOS.

## 3. Нечитаемая команда — отказ

Code: `src/main/agent/product-guard.ts:543-547` · key lines: 545, 546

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

## 4. То же в guard-е Harness-а

Code: `harness/hooks/guard.mjs:526-532` · key lines: 528, 529

```js
    while (w.length && runs.test(programName(w[0]))) {
        if (programName(w[0]) === "env") {
            const run = pastEnv(w.slice(1))
            if (run === null) return w
            w = run
            continue
        }
```

- Что делает: у guard-а своя копия `pastEnv`. Если слова прочитать нельзя, первым остаётся `env`; раздел о merge видит это и отвергает команду, похожую на merge, push или отметку. Остальные разделы её пропускают.
- Почему здесь: ticket просит проверить hook-и теми же строками. Guard — отдельный script plugin-а и файлов приложения не читает.
- Без него: `env -S "gh pr merge 1 --admin"` идёт мимо `land`.
- Требование: [Что строить](../issues/614-guard-видит-имя-переменной-с-дефисом.md#что-строить)
- Риски и пробелы test-ов: правило записано дважды. Расхождение ловит только общий список `test/env-commands.ts`.

## 5. land называет hook, который остановил push

Code: `harness/bin/land:1951-1960` · key lines: 1955, 1956

```js
function pushWithHooks(push, tree) {
    const r = run([GIT, []], push, tree)
    if (r.code === 0) return
    const said = `git ${push.join(" ")} (exit ${r.code}): ${firstLine(r.err)}`
    const hook = path.resolve(tree, git(["rev-parse", "--git-path", "hooks/pre-push"], tree))
    if (r.code !== 1 || /^ ! \[/m.test(r.err) || !fs.existsSync(hook)) throw unread(said)
    throw unread(
        `the project's own pre-push hook (${hook}) stopped the push of the documents: ${firstLine(r.err) || "it printed nothing"}. land runs it because a document goes through git-lfs, whose files that hook sends, ` +
            "and it runs in a new worktree with nothing installed. Make the hook work there (husky 8 reads .husky/_/husky.sh, which only the install step makes) or take the documents out of git-lfs, then run land --docs-flush again"
    )
```

- Что делает: отличает отказ hook-а от отказа remote и от обрыва связи. Для hook-а печатает его файл, первую строку его вывода и что сделать.
- Почему здесь: ticket просит сказать, чей hook остановил, и сам hook не обходить. С 606 push без git-lfs идёт без hook-ов, поэтому случай остался один.
- Без него: человек видит только `husky.sh: No such file or directory` и не знает, что с этим делать.
- Требование: [Что строить](../issues/614-guard-видит-имя-переменной-с-дефисом.md#что-строить)
- Риски и пробелы test-ов: отказ remote узнаётся по строке ` ! [`, которую печатает git.

## 6. Что сознательно не меняли

`sudo A-B=x git push` проходит по-прежнему: `sudo` тоже берёт слова с `=`, но ticket о другом. Программа, имя которой подставляет shell, не видна, как и без `env`.

## 7. Как проверено

Общий список команд прошёл через product-guard, auto-approval, собранный модуль и guard; до правки 65 test-ов были красными. Shell test-ы Harness, 37 файлов, — exit code 0. Vitest, 49 файлов, — exit code 0; новые test-ы ещё и с `--repeats 9`. Проверка типов и eslint изменённых файлов — exit code 0. 23 mutant-а красные. Список сверен с настоящим `env` macOS командой `echo`. Windows, e2e, весь `pnpm test` и `gate fast` не запускались.

- Требование: [Готово, когда](../issues/614-guard-видит-имя-переменной-с-дефисом.md#готово-когда)

## Проверить себя

1. Почему `env -S "echo a; git push"` теперь разрешён, а раньше получал отказ?
   - Ответ: текст `-S` делит на слова сам `env`, а не shell. `;` для него буква, и второй команды нет.
   - Строки: `src/main/agent/env-words.ts:39-42`
2. Что делает guard Harness-а с командой, у которой слова после `env` прочитать нельзя?
   - Ответ: оставляет `env` первым словом. Раздел о merge отвергает её, если она похожа на merge, push или отметку; остальные разделы пропускают.
   - Строки: `harness/hooks/guard.mjs:527-530`
