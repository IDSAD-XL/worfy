# Code story — worfy-polish 490: GitHub: origin через SSH alias и строка GitHub access у Project-а из нескольких репозиториев

Kind: pr · Epic: worfy-polish · Ticket: 490 · PR: - · Language: ru

## 1. Что было не так

Origin второго аккаунта, `git@github.com-work:demo-org/api.git`, считался чужим хостом: Add project предлагал `local-green`,
PR inbox не показывал репозиторий. Строка GitHub access становилась зелёной, хотя GitHub отказывал: после ответа другого
репозитория, после Run-а без Ticket-ов, для которого gh не запускался, и при повторном отказе после «Check again».

- Требование: [Что происходит и что делаем](../issues/490-github-hosts-and-access-row.md#что-происходит-и-что-делаем)

## 2. Хост за именем ssh

Code: `src/main/github/ssh-host.ts:57-66` · key lines: 60, 64, 65

```ts
export async function remoteOnGithub(url: string, isGithub: (host: string) => boolean, sshHost: SshHost = appSshHost): Promise<RemoteRepo | null> {
  const remote = parseRemote(url)
  if (remote === null) return null
  const name = sshNameOf(url)
  if (name === null) return remote
  const named = serverOf(name)
  if (isGithub(named)) return { ...remote, host: named }
  const host = serverOf(await sshHost(name))
  return isGithub(host) ? { ...remote, host } : remote
}
```

- Что делает: для ssh-адреса с незнакомым именем спрашивает `ssh -G`, какой это хост. Если это GitHub, репозиторий записан на нём, иначе остаётся имя из адреса.
- Почему здесь: ticket требует одну общую функцию для `accounts.ts`, `inbox.ts` и `reach.ts`; https и уже известный хост `ssh` не запускают.
- Без него: Ticket-ы такого Project-а закрываются без PR, а его PR нет в PR inbox.
- Требование: [Что происходит и что делаем](../issues/490-github-hosts-and-access-row.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящий `ssh` в test-ах не запускается. Alias, который стоит только в файле из `core.sshCommand` (`ssh -F`), не раскрывается.

## 3. Когда отказ новый

Code: `src/main/github/github-health.ts:123-138` · key lines: 131, 134, 135

```ts
  const report = (root: string, reason: string, folder: string = root, at?: number): void => {
    const project = options.project(root)
    if (project === undefined) return
    const text = `${options.feature}: ${firstLine(reason)}`
    const folders = refused.get(project.id) ?? new Map<string, { text: string; at: number | undefined }>()
    refused.set(project.id, folders)
    const key = folderKey(folder)
    const last = folders.get(key)
    if (at !== undefined && last?.at === at && last.text === text) return
    const status = accessRow(options.reports.current(), project.id)?.status
    // The sign-in was good meanwhile (`warn`: gh works without a github.account): what was refused before is over.
    if (status === 'ok' || status === 'warn') folders.clear()
    const told = status !== 'unknown' && [...folders.values()].some((each) => each.text === text)
    folders.set(key, { text, at })
    if (!told) options.reports.reportFailure('github-access', project, text, stepOf(options.feature))
  }
```

- Что делает: хранит отказ по папке. Тот же текст считается повтором, только пока строка красная. Отказ с тем же временем запуска gh уже сообщён, и строку он не трогает.
- Почему здесь: ticket называет этот файл и правило «отказ — повтор, только пока строка красная». Время нужно потому, что `PrTracker` до следующего запуска gh отдаёт прежнюю ошибку.
- Без него: после «Check again» новый отказ не виден, а без времени прежняя ошибка красит уже исправленную строку.
- Требование: [Что происходит и что делаем](../issues/490-github-hosts-and-access-row.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если проверка строки даёт `ok`, а gh всё равно отказывает, строка краснеет при каждом новом запуске gh. Повторная проверка после этого идёт не чаще раза в минуту.

## 4. Когда строка снова зелёная

Code: `src/main/github/github-health.ts:140-154` · key lines: 144, 151, 153

```ts
  const over = (project: CheckProject, is: (key: string) => boolean): void => {
    const folders = refused.get(project.id)
    if (folders === undefined) return
    for (const key of [...folders.keys()]) if (is(key)) folders.delete(key)
    if (folders.size > 0) return
    refused.delete(project.id)
    options.reports.reportOk('github-access', project)
  }
  /** A repository taken out of the Project is read no more, so nothing else would end its refusal. */
  const forgetGone = async (project: CheckProject): Promise<void> => {
    const now = await options.folders?.(project).catch(() => null)
    if (now == null) return
    const known = new Set(now.map(folderKey))
    over(project, (key) => !known.has(key))
  }
```

- Что делает: ответ снимает отказ своей папки, и `reportOk` идёт, когда отказов не осталось. Отказ папки, которой в Project-е уже нет, снимает следующий ответ любой другой.
- Почему здесь: ticket требует, чтобы строка не застревала красной, когда репозиторий убран.
- Без него: `api` ответил, и строка зелёная, хотя `web` закрыт.
- Требование: [Что происходит и что делаем](../issues/490-github-hosts-and-access-row.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `foldersOf`, который берёт папки из layout-а приложения, своего test-а не имеет.

## 5. Что сознательно не меняли

`repoPageUrl` строит ссылки на страницы GitHub из адреса origin и alias не раскрывает: модуль не запускает программ, а файл в
ticket-е не назван. Submit review и Send читают GitHub от корня Project-а, поэтому репозитории там не различаются.

- Требование: [Где в коде](../issues/490-github-hosts-and-access-row.md#где-в-коде)

## Проверить себя

### 1. Зачем `PrRead` получил `failedAt`, если текст ошибки и так известен?
Ответ: между запусками gh трекер отдаёт ту же ошибку каждому чтению. Без времени она выглядела бы новым отказом и красила бы строку, которую только что вернула «Check again».
Строки: `src/main/github/github-health.ts:123-138`

### 2. Почему после `ok` прежние отказы забываются, а после `unknown` нет?
Ответ: `ok` значит, что проверка дошла до всех репозиториев Project-а. `unknown` значит, что она до GitHub не дошла и об отказе ничего не говорит.
Строки: `src/main/github/github-health.ts:123-138`
