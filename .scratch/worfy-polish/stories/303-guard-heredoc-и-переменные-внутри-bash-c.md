# Code story — worfy-polish 303: Guard: heredoc и переменные внутри `bash -c`

Kind: pr · Epic: worfy-polish · Ticket: 303 · PR: - · Language: ru

## 1. Что было не так

В Silent mode guard читал script из `bash -c "…"` вместе с телами heredoc. Запись файла получала отказ, а commit с текстом из
heredoc проходил без проверки. Переменная из script-а оставалась после него, и файл следующего commit-а искался не там.

- Требование: [Что происходит](../issues/303-guard-heredoc-и-переменные-внутри-bash-c.md#что-происходит)

## 2. Heredoc в script-е читается как в самой команде

Code: `harness/hooks/guard.mjs:877-881` · key lines: 878, 879

```js
    const read = (src, dir, earlier, depth, outer) => {
        const { flat, bodies: own } = flattenHeredocs(src)
        const bodies = [...outer, ...own]
        for (const words of lex(flat)) {
            const before = { text: earlier + flat.slice(0, words.at), paths: new Set(named) }
```

- Что делает: вынимает тела heredoc из каждого читаемого текста; commit и PR видят тела своего script-а и команд вокруг него.
- Почему здесь: Ticket называет `silentCheck` и `flattenHeredocs`; раньше тела вынимались один раз, из всей команды.
- Без него: `bash -c "cat > body.md <<'EOF' …"` судится как команды, а `git commit -F -` в script-е не проверяется.
- Требование: [Готово, когда](../issues/303-guard-heredoc-и-переменные-внутри-bash-c.md#готово-когда)
- Риски и пробелы test-ов: тела относятся ко всем commit-ам script-а, как и на верхнем уровне; заметка со следом рядом с чистым commit-ом даёт отказ.

## 3. Shell внутри script-а: heredoc на входе — команды, переменные свои

Code: `harness/hooks/guard.mjs:896-906` · key lines: 899, 904

```js
            else if (depth < 4 && AREA_SHELLS.test(prog)) {
                const script = scriptOf(w)
                // Inside a script, a shell with no script of its own runs what the heredocs feed it: commands, not data.
                const fed = script === null && depth > 0 && !givesFile(w)
                const vars = { ...shellVars }
                for (const text of fed ? own : [script ?? ""]) {
                    read(text, dir, before.text + "\n", depth + 1, fed ? outer : bodies)
                    // another process: a variable it sets ends with it
                    setOnly(vars)
                }
            }
```

- Что делает: shell без script-а и без файла внутри script-а исполняет heredoc, его тела читаются как команды. После script-а возвращаются прежние переменные.
- Почему здесь: Ticket называет `setShellVar`; script shell-а — другой процесс, сказано в комментарии.
- Без него: `bash -c 'bash <<EOF …'` со следом начал бы проходить, а `T=<dir>; bash -c 'T=/nowhere'; git commit -F $T/msg.txt` молчал бы.
- Требование: [Готово, когда](../issues/303-guard-heredoc-и-переменные-внутри-bash-c.md#готово-когда)
- Риски и пробелы test-ов: `bash <<EOF` на верхнем уровне и `eval` раздел не читает, как и раньше.

## 4. Следующие разделы видят прежние переменные

Code: `harness/hooks/guard.mjs:909-912` · key lines: 912

```js
    read(cmd, base, "", 0, [])
    // section 6 expands the paths of the whole command, its scripts included, by the variables left here
    setOnly({})
    sets.forEach(setShellVar)
```

- Что делает: ещё раз задаёт все переменные команды по порядку, как их оставлял прежний код.
- Почему здесь: по этим переменным merge guard раскрывает путь `cd $M`; это сказано в комментарии.
- Без него: `bash -c 'M=<repo>; cd $M && gh pr merge 1'` проходит мимо merge guard-а.
- Требование: [Готово, когда](../issues/303-guard-heredoc-и-переменные-внутри-bash-c.md#готово-когда)
- Риски и пробелы test-ов: merge guard по-прежнему путает переменную script-а с переменной после него; это вне Ticket-а.

## 5. Как проверено

- Семь `guard*.test.sh` — exit 0; `guard-silent.test.sh` и на bash 5.2.
- Старый и новый guard на 1459 командах этих test-ов: решение изменилось у 17, все — новые случаи.
- 8 mutant-ов красные. `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему heredoc у `bash x.sh <<EOF` внутри script-а — данные, а у `bash <<EOF` там же — команды?
Ответ: Без файла и без `-c` shell исполняет свой вход; с файлом вход читает script из файла.
Строки: `harness/hooks/guard.mjs:896-906`

### 2. Зачем переменные задаются ещё раз после чтения команды?
Ответ: Их читает merge guard, у которого своего учёта для путей нет; без них `cd $M` в script-е никуда не ведёт.
Строки: `harness/hooks/guard.mjs:909-912`
