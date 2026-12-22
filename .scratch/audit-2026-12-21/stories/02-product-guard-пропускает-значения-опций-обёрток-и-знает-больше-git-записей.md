# Code story — audit-2026-12-21 02: Product guard и push guard scheduled run-а пропускают значения опций обёрток; больше команд записи git и gh

Kind: pr · Epic: audit-2026-12-21 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Guard искал программу команды так: первое слово, которое не флаг, не число и не обёртка. Флаг обёртки он пропускал, а
его значение — нет: в `env -u X git push` программой становился `X`, и ответ был «можно». Push guard scheduled run-а
читает команду той же функцией, поэтому такой push не ждал владельца. Кроме того, `git checkout`, `git pull`,
`git stash`, `gh pr close`, `gh api -X POST` в списках записи не стояли.

- Требование: [Что происходит](../issues/02-product-guard-пропускает-значения-опций-обёрток-и-знает-больше-git-записей.md#что-происходит)

## 2. Обёртка пропускается вместе со значениями своих опций

Code: `src/main/agent/product-guard.ts:439-453` · key lines: 446, 449

```ts
  let at = 0
  /** The last leading word passed: the options that come next are its own. */
  let leading = ''
  for (; at < words.length; at++) {
    const word = words[at] ?? ''
    if (leading === 'env') {
      // `env -S "git push"`: the value is the command itself, which env splits into words.
      const split = /^(?:-[0iv]*S|--split-string=?)(.*)$/s.exec(word)
      if (split !== null) return refusedIn([split[1] ?? '', ...words.slice(at + 1)].join(' '), shell, depth + 1, wanted)
    }
    if (LEADING_VALUE_OPTIONS[leading]?.test(word) === true) at++
    else if (LEADING_WORDS.has(programOf(word))) leading = programOf(word)
    else if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(word) && !word.startsWith('-') && !/^\d+(\.\d+)?[smhd]?$/.test(word)) break
  }
  if (at >= words.length) return null
```

- Что делает: идёт по словам до программы и помнит последнюю обёртку; если слово — её опция со значением
  (`LEADING_VALUE_OPTIONS`), следующее слово пропускается. Значение `env -S` читается как команда.
- Почему здесь: Ticket называет `refusedSimple` и таблицу опций по образцу Harness guard-а. `refusedCommand` и
  `pushCommand` приходят сюда обе, так что одна правка закрывает оба guard-а.
- Без него: `env -u X git push`, `timeout -s KILL 5 git push` и `xargs -I {} git push` проходят.
- Требование: [Что делаем](../issues/02-product-guard-пропускает-значения-опций-обёрток-и-знает-больше-git-записей.md#что-делаем)
- Риски и пробелы test-ов: Ticket перечисляет `-S` среди опций, чьё значение пропускается, но это значение и есть
  команда: пропуск открыл бы `env -S git push`, которую guard отказывал и раньше. `sudo -u` не разбирается: Ticket
  выносит её за границы.

## 3. Читающие формы новых команд остаются разрешены

Code: `src/main/agent/product-guard.ts:113-120` · key lines: 115, 117

```ts
const GIT_READS: Readonly<Record<string, (args: readonly string[]) => boolean>> = {
  apply: (args) => args.some((arg) => /^--(check|stat|numstat|summary)$/.test(arg)) && !args.includes('--apply'),
  branch: (args) => listsRefs(args, /^-[aiqrv]*l[ailqrv]*$/, /^-[aiqrv]+$/),
  clean: (args) => args.some((arg) => /^(--dry-run|-[dfiqxX]*n[dfinqxX]*)$/.test(arg)),
  stash: ([sub]) => sub === 'list' || sub === 'show',
  tag: (args) => listsRefs(args, /^-([il]*l[il]*|v|[il]*n\d*)$/, /^-i$/),
  worktree: ([sub]) => sub === 'list',
}
```

- Что делает: для команд, которые и пишут, и читают, говорит, читает ли данная форма. `listsRefs` пропускает
  `git branch` и `git tag`, когда все опции показывают список, а имя стоит только рядом с опцией списка.
- Почему здесь: рядом с `GIT_WRITES`, которую называет Ticket. Сам Ticket читающих форм не выделяет; их просил
  сохранить бриф Orchestrator-а.
- Без него: Product Session теряет `git branch -a`, `git stash list`, `git worktree list`, которые ничего не меняют.
- Требование: [Что делаем](../issues/02-product-guard-пропускает-значения-опций-обёрток-и-знает-больше-git-записей.md#что-делаем)
- Риски и пробелы test-ов: незнакомая опция `git branch` или `git tag` — отказ, даже если она читает. `git add -n`,
  `git rm -n` и `--help` после команды отдельно не выделены и отказываются.

## 4. Файл перенаправления — не слово команды

Code: `src/main/agent/product-guard.ts:583-587` · key lines: 585, 587

```ts
    } else if (c === '>') {
      // Neither the descriptor of an output redirection (`2>`) nor its file is a word of the command.
      if (/^\d+$/.test(word)) inWord = false
      endWord()
      output = true
```

- Что делает: `2>/dev/null` и `> файл` больше не попадают в слова команды.
- Почему здесь: `simpleCommands` раньше отдавала `2` и `/dev/null` словами; причина прежнего вида — не записано.
- Без него: `git branch -avv 2>/dev/null` выглядит как создание branch с именем `2` и отказывается, а в
  `> out git push` программой становится `out`.
- Требование: [Что делаем](../issues/02-product-guard-пропускает-значения-опций-обёрток-и-знает-больше-git-записей.md#что-делаем)
- Риски и пробелы test-ов: перенаправление ввода (`<`) читается по-прежнему, его файл остаётся словом.

## 5. `gh api`: что считается записью

Code: `src/main/agent/product-guard.ts:735-745` · key lines: 736, 744

```ts
function ghApiWrites(args: readonly string[]): boolean {
  if (args.includes('graphql')) return !args.some((arg) => /^(-i?[fF]|--(raw-)?field=)?query=\s*(query\b|\{)/.test(arg))
  let method: string | null = null
  let body = false
  for (const [i, arg] of args.entries()) {
    if (/^(-i?X|--method)$/.test(arg)) method = args[i + 1] ?? ''
    else if (/^(-i?X|--method=)/.test(arg)) method = arg.replace(/^(-i?X=?|--method=)/, '')
    else if (/^(-i?[fF]|--((raw-)?field|input)(=|$))/.test(arg)) body = true
  }
  return method === null ? body : method.toUpperCase() !== 'GET'
}
```

- Что делает: запись — method не `GET`, а без method — поле или `--input`, которые `gh` отправляет как `POST`. Для
  GraphQL смотрит на сам запрос.
- Почему здесь: Ticket требует считать записью `-X` не `GET` и `-f`/`-F`; `--input` добавлен, потому что `gh` и с ним
  шлёт `POST`.
- Без него: `gh api -X POST repos/o/r/issues` создаёт issue из Product Session.
- Требование: [Готово, когда, п. 3](../issues/02-product-guard-пропускает-значения-опций-обёрток-и-знает-больше-git-записей.md#готово-когда)
- Риски и пробелы test-ов: GraphQL-запрос из файла (`query=@q.graphql`) или начатый с `fragment` — отказ, даже если он
  только читает.

## 6. Contract test push guard-а

Code: `test/contract/schedule-claude-push.test.ts:134-149` · key lines: 137, 144, 148

```ts
  it('a push behind a wrapper with an option value, `env -u X git push`, waits for the owner and is refused on Deny', async () => {
    const scripts = join(scratch, 'agent-scripts')
    mkdirSync(scripts)
    writeFileSync(join(scripts, 'schedule-push.jsonl'), readFileSync(join(AGENT_SCRIPTS, 'schedule-push.jsonl'), 'utf8').replaceAll('git push -u origin HEAD', 'env -u X git push'))
    const h = setup(scripts)
    const approval = policy()
    const session = await canvasRunSessions(h.nodes)({ projectId: PROJECT, cwd: worktree, vendor: 'claude', model: 'claude-opus-5-5', launch: scheduleLaunch(approval), text: 'Audit.' })
    h.follow(session)

    await vi.waitFor(() => expect(h.requests()).toHaveLength(1), { timeout: WAIT_MS })
    expect(h.requests()[0]).toMatchObject({ toolName: 'Bash', parked: { rule: 'git-push' } })
    expect(approval.pushes).toEqual([expect.objectContaining({ input: expect.objectContaining({ command: 'env -u X git push' }) })])
    expect(h.answer(session, 0, 'deny')).toBe(true)
    await vi.waitFor(() => expect(h.permissions()).toHaveLength(1), { timeout: WAIT_MS })
    expect(h.permissions()[0]?.result).toMatchObject({ behavior: 'deny', message: expect.stringContaining(PUSH_DENIED_MESSAGE) })
  })
```

- Что делает: Session scheduled run-а на fake agent-е просит `env -u X git push`; push ждёт владельца, и после Deny
  Claude Code получает отказ.
- Почему здесь: Ticket называет этот файл. Скрипт agent-а — копия прежнего с другой командой, во временной папке.
- Без него: push guard мог бы снова пропускать обёртку, а unit test-ы говорят только о Product Session.
- Требование: [Готово, когда, п. 2](../issues/02-product-guard-пропускает-значения-опций-обёрток-и-знает-больше-git-записей.md#готово-когда)
- Риски и пробелы test-ов: одна форма обёртки; остальные держат unit test-ы той же функции.

## 7. Что сознательно не меняли

- Инструмент Monitor — ticket 25 этого же Epic-а.
- `gh pr checkout` и `< list xargs git add` проходят, как раньше: они записаны в ticket 25.
- `git fetch`, `git config`, `git remote add` Ticket не называет: они проходят, как раньше.

## 8. Как проверено

- До исправления `node scripts/vitest-electron.mjs test/unit/product-guard.test.ts test/contract/schedule-claude-push.test.ts`
  — exit 1, 60 красных: новые случаи «отказ» проходили guard, push не ждал владельца.
- После исправления эти два файла вместе с `test/unit/schedule-run-outcome.test.ts` и
  `test/unit/agent-options.test.ts` — exit 0, 402 test-а; `pnpm typecheck` — exit 0.
- CI повторяет изменённые test-ы в одном процессе. `--repeats 9` на `test/unit/product-guard.test.ts` был красным,
  exit 1: пять test-ов создавали файлы в общей папке из `beforeAll`. Теперь папка своя у каждого повтора — exit 0.
- 22 mutant-а правил guard-а — каждый красный.
- Разрешённые формы `git branch` и `git tag` прогнаны настоящим git во временном репозитории: ни одна не изменила refs.

## Проверить себя

1. Почему значение `env -S` не пропускается, как значение `env -u`?
   Ответ: оно само — команда, которую env разбивает на слова; guard читает её рекурсивно.
   Строки: `src/main/agent/product-guard.ts:445-448`
2. Почему `git branch -v new` — отказ, а `git branch --list new` проходит?
   Ответ: `-v` только показывает и не включает режим списка, поэтому имя создаёт branch; рядом с `--list` имя — образец.
   Строки: `src/main/agent/product-guard.ts:718-729`
3. Почему `gh api -X GET search/issues -f q=x` проходит, хотя в нём есть поле?
   Ответ: поле делает запрос `POST` только тогда, когда method не назван.
   Строки: `src/main/agent/product-guard.ts:738-744`
