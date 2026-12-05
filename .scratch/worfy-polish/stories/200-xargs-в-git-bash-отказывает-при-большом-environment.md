# Code story — worfy-polish 200: Команды «привести checkout к main» на Windows отказывают: xargs и большой environment

Kind: pr · Epic: worfy-polish · Ticket: 200 · PR: - · Language: ru

## 1. Что было не так

Script из сообщения о сохранении передавал список файлов через `xargs`. `xargs` в Git Bash вычитает environment из своих
32000 bytes и при большом environment не запускает ничего. Script отвечал «Not moved: git refused».

- Требование: [Что происходит](../issues/200-xargs-в-git-bash-отказывает-при-большом-environment.md#что-происходит)

## 2. Список читает сам git

Code: `src/main/product/save-signal.ts:252-254` · key lines: 253

```ts
      `{ { printf '%s\\0' ${list}; git diff -z --name-only --no-renames --relative HEAD -- ${PRODUCT_PATH}; git ls-files -z --others -- ${PRODUCT_PATH}; } |`,
      `  git --literal-pathspecs reset -q --pathspec-from-file=- --pathspec-file-nul ${ref} -- &&`,
      `  git merge -q --ff-only --no-squash --no-autostash --no-overwrite-ignore ${ref} || { git reset -q -- ${PRODUCT_PATH}; not_moved "git refused"; }; }`,
```

- Что делает: `git reset` берёт имена из stdin, разделённые NUL; `--literal-pathspecs` по-прежнему читает их дословно.
- Почему здесь: это единственное место, где список шёл через `xargs`.
- Без него: на Windows с большим environment checkout не приводится к main.
- Требование: [Что строить](../issues/200-xargs-в-git-bash-отказывает-при-большом-environment.md#что-строить)
- Риски и пробелы test-ов: git старше 2.25 опции не знает; тогда script отказывает и возвращает index.

## 3. Test с большим environment

Code: `test/contract/product-save-signal.test.ts:640-650` · key lines: 646

```ts
  // xargs of Git Bash counts the environment against its 32000 bytes and ran no git at all (worfy-polish 200).
  it('a large environment of the shell does not stop the commands', async () => {
    const { merge } = withOrigin()
    write(`${TOPIC}/map.md`, '# map\n')
    const text = await messageNow()
    merge({ [`${TOPIC}/map.md`]: '# map\n' })
    expect(runScript(text, repo, { WORFY_TEST_FILLER_A: 'x'.repeat(16_000), WORFY_TEST_FILLER_B: 'x'.repeat(16_000) })).toMatchObject({ ok: true })
    expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/main'))
    expect(git('status', '--porcelain')).toBe('')
  })

```

- Что делает: запускает script с двумя переменными по 16 000 знаков и ждёт, что checkout на main.
- Почему здесь: без него CI видит дефект, только когда список test-файлов shard-а достаточно длинный.
- Без него: возврат `xargs` снова прошёл бы на части head-ов.
- Требование: [Готово, когда](../issues/200-xargs-в-git-bash-отказывает-при-большом-environment.md#готово-когда)
- Риски и пробелы test-ов: на mac и Linux предел больше, там test зелёный и без правки.

## 4. Что сознательно не меняли

Проверки script-а до `reset`, слияние и возврат index не менялись; имя несуществующего файла в начале списка осталось: пустой
список сбросил бы весь index.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts test/contract/product-watch.test.ts` — exit 0, 64 passed (mac).
- Windows: job-ы CI этого PR.

## Проверить себя

1. Почему script возвращал index правильно, хотя `xargs` отказал?
   - Ответ: отказ любой команды цепочки ведёт к `git reset -q -- docs/product`.
   - Строки: `src/main/product/save-signal.ts:254`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Head cdbe5b582. One reviewer (correctness and tests). The old and the new form give the same index and `git status` byte for byte on a set of names (spaces, quotes, newline, CR, Cyrillic, `[a]`, `*`, a leading `:`, `-`, `!`, `#`), in a subfolder too; an unknown option or a busy index goes to the refusal branch. 53 tests green, 2 of 2 mutants red. Fixes main red on Windows since #2534 (red windows 2/3 of #2537 and #2540).
>
> Not verified: Windows by hand (the CI jobs cover it); a git older than 2.25.
>
> Review depth: low — the ticket's line
> Review tokens: 71061
