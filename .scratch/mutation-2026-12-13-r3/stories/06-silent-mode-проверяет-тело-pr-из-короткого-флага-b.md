# Code story — mutation-2026-12-13-r3 06: В проекте Silent mode guard проверяет тело PR, переданное коротким флагом `-b`

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Раздел 3 hook-а guard («Traces of the workflow») в проекте Silent mode отказывает командам `gh pr …`, чей текст несёт
имена Epic-ов, номера Ticket-ов и ADR. Test-ы писали тело PR только длинным флагом `--body`. Mutation testing нашёл
выживший mutant: если убрать `-b` из списка флагов текста, все test-ы остаются зелёными, а
`gh pr comment 5 -b "<epic>/03"` проходит, и след workflow уходит в комментарий PR.

- Требование: [Что происходит](../issues/06-silent-mode-проверяет-тело-pr-из-короткого-флага-b.md#что-происходит)

## 2. Правило, которое охраняют test-ы

Code: `harness/hooks/guard.mjs:1236-1246` · key lines: 1243

```js
    if (w[0] !== "pr" || !["create", "edit", "comment", "review", "merge"].includes(w[1])) return
    const texts = []
    const args = w.slice(2)
    for (let k = 0; k < args.length; k++) {
        const a = args[k]
        const m = a.match(/^(--title|--body|--subject|--body-file)=(.*)$/s)
        if (m) texts.push(...(m[1] === "--body-file" ? fileText(m[2], dir) : [m[2]]))
        else if (["-t", "--title", "-b", "--body", "--subject"].includes(a)) texts.push(args[++k] ?? "")
        else if (a === "-F" || a === "--body-file") texts.push(...fileText(args[++k], dir))
    }
    if (texts.length) checks.push({ dir, what: `This PR text (gh pr ${w[1]})`, command: `gh pr ${w[1]}`, texts: [...texts, ...bodies], diff: [] })
```

- Что делает: строка 1243 берёт как текст PR значение после `-t`, `--title`, `-b`, `--body` и `--subject`; собранные
  тексты уходят в проверку следов workflow. Код не менялся: новые test-ы на нём зелёные.
- Почему здесь: Ticket называет строку 1243 местом выжившего mutant-а M13.
- Без него: тело PR, переданное `-b`, не проверяется, и имя Epic-а или номер ADR публикуется в проекте, который
  просил их не показывать.
- Требование: [Что происходит](../issues/06-silent-mode-проверяет-тело-pr-из-короткого-флага-b.md#что-происходит)
- Риски и пробелы test-ов: короткий `-t` для заголовка по-прежнему без своего test-а; Ticket его не просит.

## 3. Два новых test-а

Code: `harness/hooks/tests/guard-silent.test.sh:82-84` · key lines: 83, 84

```bash
# The short flag -b carries a PR body the same way --body does.
expect "silent: gh pr comment -b with <epic>/03 -> deny" deny "$R" 'gh pr comment 5 -b "checkout-flow/03"' 'epic/NN "checkout-flow/03"'
expect "silent: gh pr create -b with ADR-0042 -> deny" deny "$R" 'gh pr create --title "Fix" -b "Follows ADR-0042"' 'ADR number'
```

- Что делает: через helper `expect` подаёт guard-у две команды в проекте Silent mode `$R` и требует отказ с частью
  причины: `epic/NN "checkout-flow/03"` и `ADR number`.
- Почему здесь: Ticket просит test-ы рядом с `gh pr comment --body` этого файла. Во второй команде заголовок `Fix`
  чистый, поэтому отказ может прийти только из тела после `-b`.
- Без него: mutant «убрать `-b`» проходит незамеченным.
- Требование: [Готово, когда](../issues/06-silent-mode-проверяет-тело-pr-из-короткого-флага-b.md#готово-когда)
- Риски и пробелы test-ов: проверены `gh pr comment` и `gh pr create`; `edit`, `review` и `merge` с `-b` идут по той
  же строке, но своего test-а не имеют.

## 4. Как проверено

- Без mutant-а: `bash harness/hooks/tests/guard-silent.test.sh` — exit 0, 207 passed, 0 failed.
- Mutant 1 (убран `-b` из списка на строке 1243): та же команда — exit 1, красные оба новых test-а.
- Mutant 2 (`-b` перенесён в ветку файла `-F`/`--body-file`): та же команда — exit 1, красные оба новых test-а.
- `node scripts/vitest-electron.mjs test/contract/codex-parity.test.ts` — exit 0; `pnpm typecheck` — exit 0;
  `pnpm lint` — exit 0.

## Проверить себя

1. Почему во втором test-е заголовок `Fix` без следов workflow?
   Ответ: иначе отказ пришёл бы из заголовка через `--title`, и test остался бы зелёным с mutant-ом, который
   перестаёт читать `-b`.
   Строки: `harness/hooks/tests/guard-silent.test.sh:84`
2. Что guard делает со значением после `-b` и чем это отличается от `-F`?
   Ответ: значение после `-b` само является текстом PR и идёт в проверку как есть; после `-F` стоит путь к файлу,
   и проверяется содержимое файла.
   Строки: `harness/hooks/guard.mjs:1243-1244`
