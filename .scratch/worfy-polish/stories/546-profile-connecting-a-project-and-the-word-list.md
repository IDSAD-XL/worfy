# Code story — worfy-polish 546: Profile, подключение Project-а и личный список слов

Kind: pr · Epic: worfy-polish · Ticket: 546 · PR: - · Language: ru

## 1. Что было не так

Семь находок поиска ошибок. «Remove project…» закрывал Session и только потом отказывал. Перенос в Silent mode молча оставлял строки Claude в commit-ах. `privacy.json` с BOM или с опечаткой читался как пустой список. На Windows запись Ticket-а падала, пока файл кто-то читает, а `.claude.json` искался не в той папке. Форма Profile молчала о перезапуске и делила линзу с запятой, worktree считался вторым репозиторием. Node, удалённый во время Resume, оставлял идущую Session.

- Требование: [Что делаем](../issues/546-profile-connecting-a-project-and-the-word-list.md#что-делаем)

## 2. Прежняя Workflow folder видна до закрытия Session

Code: `src/main/projects/remove.ts:152-154` · key lines: 153

```ts
  if (profile.mode === 'silent' && inside) return { path: own, inside, holdsFiles: holdsAnything(own, true) }
  if (holdsAnything(own, true)) return { path: own, inside: true, holdsFiles: true, earlier: true }
  return profile.mode === 'silent' ? { path: chosen as string, inside, holdsFiles: holdsAnything(chosen as string, false) } : null
```

- Что делает: называет папку `workflow` внутри Profile, если в ней есть файлы или commit-ы, при любом режиме Project-а.
- Почему здесь: ticket называет `remove.ts`; `project-connect --remove` отказывает из-за этой папки, не глядя на режим.
- Без него: preview обещает удаление, Session закрываются, и после этого скрипт отказывает.
- Требование: [Что делаем](../issues/546-profile-connecting-a-project-and-the-word-list.md#что-делаем)
- Риски и пробелы test-ов: папку без прав на чтение preview пропускает, решает скрипт.

## 3. Строки Claude остаются, пока человек не попросил иначе

Code: `src/main/ipc/profile-edit.ts:404-407` · key lines: 405

```ts
    if (fields.attribution !== 'on') return { warning: null }
    if (!turnOff) return kept(null)
    const set = await profileSet([...field, '--expect', fingerprint, '--set', '-'], JSON.stringify({ attribution: 'off' }))
    if (set.code !== 0) return kept(reasonOf(set))
```

- Что делает: после переноса читает `attribution`; без согласия только сообщает, что строки остались, с согласием пишет `off`.
- Почему здесь: ticket требует не менять значение молча и ссылается на ADR-0061. Запись идёт после переноса, чтобы отказанный перенос не менял ничего.
- Без него: Project в Silent mode продолжал бы подписывать commit-ы, и человек об этом не узнал бы.
- Требование: [Что делаем](../issues/546-profile-connecting-a-project-and-the-word-list.md#что-делаем)
- Риски и пробелы test-ов: если вторая запись не удалась, файлы уже перенесены; ответ говорит об этом словами.

## 4. Битый личный список — ошибка, а не пустой список

Code: `harness/lib/privacy.cjs:250-256` · key lines: 251, 254, 256

```js
    try {
        data = JSON.parse(text.replace(/^\uFEFF/, ""))
    } catch {
        // The message of JSON.parse quotes the text: left out.
        throw broken("is not valid JSON in UTF-8")
    }
    if (!Array.isArray(data?.deny) || data.deny.some((w) => typeof w !== "string")) throw broken('has no list "deny" of texts')
```

- Что делает: пропускает BOM, а файл, который не разобрать, называет ошибкой с причиной.
- Почему здесь: ticket называет эту функцию; через неё список читают все проверки Harness.
- Без него: проверка на личные слова проходит зелёной, не проверив ни одного слова.
- Требование: [Что делаем](../issues/546-profile-connecting-a-project-and-the-word-list.md#что-делаем)
- Риски и пробелы test-ов: у кого файл был битым, у того проверка станет красной, пока он его не исправит.

## 5. Rename ждёт занятый файл

Code: `harness/lib/rename-busy.cjs:17-25` · key lines: 22, 23

```js
    for (let attempt = 1; ; attempt++) {
        try {
            fs.renameSync(from, to)
            return
        } catch (e) {
            if (!BUSY.has(e.code) || attempt >= TRIES) throw e
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS)
        }
    }
```

- Что делает: повторяет rename около половины секунды, если Windows отвечает, что файл занят; любую другую ошибку отдаёт сразу.
- Почему здесь: ticket называет `bin/ticket`; тем же способом пишут `land`, `wave-gate`, `profile-set` и `project-connect`, поэтому правило в `harness/lib`.
- Без него: статус Ticket-а не записывается, когда worfy в этот момент читает файл.
- Требование: [Что делаем](../issues/546-profile-connecting-a-project-and-the-word-list.md#что-делаем)
- Риски и пробелы test-ов: отказ изображён подменой `renameSync`; на настоящей Windows не запускалось.

## 6. Домашняя папка — та, что у процесса

Code: `src/main/agent/home-folder.ts:10-13` · key lines: 11

```ts
export function homedirIn(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform = process.platform): string {
  const own = platform === 'win32' ? Object.entries(env).find(([name]) => name.toUpperCase() === 'USERPROFILE')?.[1] : env.HOME
  return own || homedir()
}
```

- Что делает: отвечает то же, что `os.homedir()` в процессе с этим окружением.
- Почему здесь: ticket просит сначала найти решённое рядом; правило уже стояло в `src/main/harness/locate.ts` и стало общим для него и `project-mcp.ts`.
- Без него: у человека со своим `HOME` на Windows worfy не видит MCP server-ы Project-а из `.claude.json`.
- Требование: [Что делаем](../issues/546-profile-connecting-a-project-and-the-word-list.md#что-делаем)
- Риски и пробелы test-ов: Windows изображена параметром `platform`; чтение `.claude.json` самим Claude Code не наблюдалось.

## 7. Worktree — часть своего репозитория

Code: `src/main/projects/connect.ts:221-224` · key lines: 223

```ts
  const found = roots.filter((repo): repo is { name: string; path: string } => repo.path !== null)
  // A worktree is not a repository of its own: bin/profile takes it for the main one, so an entry for it would match nothing.
  const repos = found.filter((repo) => repo.path === realpathOrSelf(join(root, repo.name)))
  if (repos.length >= 2) return { ok: true, folder: { kind: 'multi-repo', root, repos, notice: null } }
```

- Что делает: оставляет только подпапки, которые сами — корень своего репозитория.
- Почему здесь: ticket требует не считать worktree вторым репозиторием; так же теперь отвечает `project-connect --facts`.
- Без него: репозиторий с worktree рядом предлагается как Project из двух репозиториев.
- Требование: [Что делаем](../issues/546-profile-connecting-a-project-and-the-word-list.md#что-делаем)
- Риски и пробелы test-ов: worktree репозитория без рабочей папки (bare) считается отдельным, как и раньше; test-а на это нет.

## 8. Линза с запятой остаётся целой

Code: `src/renderer/projects/profile-fields.ts:68-74` · key lines: 71

```ts
  const whole = known.filter((item) => item.includes(',')).sort((one, other) => other.length - one.length)
  const items: string[] = []
  for (let rest = input.trimStart(); rest !== ''; rest = rest.trimStart()) {
    const item = whole.find((each) => rest.startsWith(each) && /^\s*(?:,|$)/u.test(rest.slice(each.length))) ?? /^(?:\([^()]*\)|[^,])*/u.exec(rest)![0]
    if (item.trim() !== '') items.push(item.trim())
    rest = rest.slice(item.length).replace(/^\s*,/u, '')
  }
```

- Что делает: сначала ищет в строке элементы, которые в списке уже были, потом делит по запятым вне скобок.
- Почему здесь: ticket требует не делить линзу; список показан одной строкой, и границы элементов видны только из прежнего значения.
- Без него: добавленная рядом линза молча режет соседнюю на две.
- Требование: [Что делаем](../issues/546-profile-connecting-a-project-and-the-word-list.md#что-делаем)
- Риски и пробелы test-ов: если править саму линзу с запятой вне скобок, она разделится.

## 9. Resume берёт Node заново

Code: `src/main/agent/node-sessions.ts:785-787` · key lines: 785, 786

```ts
    const now = node && this.deps.layout.get(projectId).layout.nodes.find((each) => each.id === node.id)
    if (node && !now) throw new NodeGoneError(`${node.id} was removed from the Canvas before its Session resumed`)
    return this.launch(projectId, this.liveNode(projectId, now, sessionId, vendor, account), verdict.cwd, sessionId, vendor, account, kind)
```

- Что делает: после чтения истории спрашивает Layout ещё раз и отказывает, если Node уже нет.
- Почему здесь: ticket называет `resumeOn` и место перед запуском; дальше до запуска ожиданий нет.
- Без него: процесс агента стартует без Node, а повторный Resume отказан: Session считается открытой.
- Требование: [Что делаем](../issues/546-profile-connecting-a-project-and-the-word-list.md#что-делаем)
- Риски и пробелы test-ов: test держит чтение истории сам; сколько оно длится на большом Project-е, не измерялось.

## 10. Что сознательно не меняли

- Поля, которые worfy читает один раз, по-прежнему ждут перезапуска: форма теперь об этом говорит.
- Повтора rename нет в `code-map`, `worktree-lock`, `review-history`, `pr-reply-draft` и в записи нескольких hook-ов.
- `land` не менялся: `story-check` и `evidence-check` останавливают merge раньше, чем он сам читает список.

## 11. Как проверено

- Новые test-ы красные без исправления и зелёные с ним. 19 mutant-ов, все красные.
- Test-ы модулей, которые назвали изменённые файлы, проверка типов, весь eslint и скрипты `lint` — exit 0.
- Снимки трёх форм в обеих темах, в широком и узком окне. gate fast, e2e, окно Electron и настоящая Windows не запускались.

## Проверить себя

### 1. Почему `attribution` пишется отдельно и после переноса файлов?
Ответ: отказанный перенос тогда не меняет ничего; а если не удалась сама запись, ответ говорит, что строки остались.
Строки: `src/main/ipc/profile-edit.ts:404-407`

### 2. Что увидит человек с лишней запятой в `privacy.json`?
Ответ: проверка станет красной и назовёт файл и причину, но не слова из него. Раньше она была зелёной и не искала ни одного слова.
Строки: `harness/lib/privacy.cjs:250-256`

### 3. Человек передвинул read-only Node, пока шёл Resume. Где окажется живой Node?
Ответ: на новом месте: Node берётся из Layout заново, а не из копии, сделанной до чтения истории.
Строки: `src/main/agent/node-sessions.ts:785-787`
