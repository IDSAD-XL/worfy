# Code story — mutation-2026-12-13-r10 06: PR inbox: свои комментарии, resolved thread-ы и репозитории не с github.com

Kind: pr · Epic: mutation-2026-12-13-r10 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл трёх выживших mutant-ов в PR inbox (`src/main/github/inbox.ts`, список pull
request-ов, которые ждут человека). S12-M3 убирает из счёта новых комментариев строки условие «не автор — сам
человек»: свой ответ в PR показывается как новый. S12-M4 считает все thread-ы, а не только открытые: строка пишет
«N open threads» и для resolved. S12-M5 убирает проверку хоста `github.com` в `remoteRepos`: Project с origin на
другом сервере получает term `repo:owner/name` в поиске по github.com. Test-ы оставались зелёными: в них комментирует
только коллега, все thread-ы открыты, а папка без github.com — только папка без `origin`. Ticket — только test; код
верен, правки кода нет.

- Требование: [Что происходит](../issues/06-pr-inbox-свои-комментарии-resolved-thread-ы-и-репозитории-не-с-github-com.md#что-происходит)

## 2. Свой комментарий после последнего взгляда — не новый

Code: `test/contract/pr-inbox.test.ts:1618-1623` · key lines: 1621, 1622

```ts
  it("does not count the viewer's own comment after the last look as new; a colleague's one counts", () => {
    const mine = readPull({ comments: [note('C1', ME, '2026-11-10T08:30:00Z')] })
    const theirs = readPull({ comments: [note('C1', ANA, '2026-11-10T08:30:00Z')] })
    expect(rowOf(mine, false, ME, SEEN_AT).newSinceSeen).toBe(0)
    expect(rowOf(theirs, false, ME, SEEN_AT).newSinceSeen).toBe(1)
  })
```

- Что делает: два pull-а с одним комментарием позже `SEEN_AT` (08:00): от `ME` и от `ANA`. Строка для `ME` считает
  новым только комментарий `ANA`.
- Почему здесь: Ticket называет этот файл и просит звать экспортированный `rowOf` прямо; `ReadPull` собирает хелпер
  `readPull` блока, потому что `rowOf` принимает уже прочитанный pull, а не ответ GraphQL, как `stubPull`.
- Без него: mutant S12-M3 выживает — первый `expect` получает 1.
- Требование: [Что делаем, п. 1](../issues/06-pr-inbox-свои-комментарии-resolved-thread-ы-и-репозитории-не-с-github-com.md#что-делаем)
- Риски и пробелы test-ов: сравнение логина без учёта регистра (`same`) этим test-ом не проверено; комментарии
  thread-ов идут через тот же `commentsOf`, но отдельно не проверены.

## 3. Resolved thread не считается открытым

Code: `test/contract/pr-inbox.test.ts:1625-1628` · key lines: 1626, 1627

```ts
  it('counts only the open threads as unresolved', () => {
    const pull = readPull({ threads: [thread('T1', true), thread('T2', false)] })
    expect(rowOf(pull, false, null, null).unresolvedThreads).toBe(1)
  })
```

- Что делает: pull с одним resolved и одним открытым thread-ом; `unresolvedThreads` строки — 1.
- Почему здесь: Ticket называет этот файл и этот вход; почему счёт идёт только по `isResolved`, а не по
  `isOutdated`, — не записано.
- Без него: mutant S12-M4 выживает — счёт 2.
- Требование: [Что делаем, п. 2](../issues/06-pr-inbox-свои-комментарии-resolved-thread-ы-и-репозитории-не-с-github-com.md#что-делаем)
- Риски и пробелы test-ов: текст следующего шага («N open threads») этим test-ом не проверен — только число строки.

## 4. Origin не на github.com не попадает в поиск

Code: `test/contract/pr-inbox.test.ts:1630-1637` · key lines: 1634, 1635, 1636

```ts
  it('leaves out a folder whose origin is on another host than github.com', async () => {
    const gitWith =
      (url: string): GitRunner =>
      async (_cwd, args) =>
        args.join(' ') === 'remote get-url origin' ? { code: 0, stdout: `${url}\n` } : { code: 1, stdout: '' }
    expect(await remoteRepos(['/a'], gitWith('https://gitlab.com/o/r.git'))).toEqual([])
    expect(await remoteRepos(['/a'], gitWith('https://github.com/o/r.git'))).toEqual(['o/r'])
  })
```

- Что делает: stub `GitRunner` отвечает на `remote get-url origin` адресом; папка с origin на gitlab.com выпадает,
  та же на github.com даёт `o/r`.
- Почему здесь: Ticket называет тип `GitRunner` (`src/main/workflow/stages.ts`) и второй аргумент `remoteRepos`;
  stub не запускает git и не трогает сеть. Почему GitHub Enterprise пока оставлен в стороне — записано в комментарии
  `shortcut:` над `remoteRepos`: его вызовам `gh` нужен `--hostname`.
- Без него: mutant S12-M5 выживает — первый `expect` получает `['o/r']`.
- Требование: [Что делаем, п. 3](../issues/06-pr-inbox-свои-комментарии-resolved-thread-ы-и-репозитории-не-с-github-com.md#что-делаем)
- Риски и пробелы test-ов: SSH-адрес origin на другом хосте отдельно не проверен; его разбирает тот же
  `parseRemote`.

## 5. Как проверено

`node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts -t "row counts"`: с mutant-ом S12-M3 — exit 1,
красный только test шага 2; с S12-M4 — exit 1, красный только test шага 3; с S12-M5 — exit 1, красный только test
шага 4. Без mutant-ов весь файл — exit 0, 71 из 71. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему test шага 2 держит вторую проверку с комментарием `ANA`, если mutant ловит и первая?
   Ответ: без неё test остался бы зелёным и при коде, который не считает новым вообще ничего; комментарий коллеги
   показывает, что счёт работает, а свой — только исключён.
   Строки: `test/contract/pr-inbox.test.ts:1621-1622`
2. Чем опасен origin на другом хосте, если бы его не отбрасывали?
   Ответ: `remoteRepos` вернул бы `o/r`, и поиск по github.com искал бы чужой репозиторий с тем же именем или упал
   целиком; test ждёт `[]` для gitlab.com.
   Строки: `test/contract/pr-inbox.test.ts:1635`
