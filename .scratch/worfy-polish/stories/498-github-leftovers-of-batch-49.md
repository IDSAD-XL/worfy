# Code story — worfy-polish 498: Остатки GitHub: ссылки второго аккаунта, регистр букв в черновике ответов, отказы двух репозиториев

Kind: pr · Epic: worfy-polish · Ticket: 498 · PR: - · Language: ru

## 1. Что было не так

Origin второго аккаунта, `git@github.com-work:demo-org/api.git`, давал в Run history и в Ticket-е ссылки на `https://github.com-work/…`. `pr-reply-draft` отвергал черновик, начатый под именем репозитория в другом регистре. Удачный Submit или Send в одном репозитории Project-а убирал из Health check отказ другого. Закрытый вид Pull requests, чей поиск ещё шёл, продолжал повторять его.

- Требование: [Что происходит и что делаем](../issues/498-github-leftovers-of-batch-49.md#что-происходит-и-что-делаем)

## 2. Страница на настоящем хосте

Code: `src/main/github/ssh-host.ts:80-93` · key lines: 88, 89

```ts
export async function remotePageUrl(url: string, sshHost: SshHost = appSshHost): Promise<string | null> {
  const own = repoPageUrl(url)
  const name = own === null ? null : sshNameOf(url)
  if (own === null || name === null) return own
  const page = new URL(own)
  const named = page.hostname
  if (serverOf(named) !== 'github.com') {
    const host = serverOf(await sshHost(name))
    if (host === 'github.com' || !SERVER_NAME.test(named)) page.hostname = host
    if (page.hostname === named && named.includes('.') && !SERVER_NAME.test(named)) return null
  }
  page.hostname = serverOf(page.hostname)
  return page.href
}
```

- Что делает: берёт страницу из адреса origin. Имя, которое само может быть сервером, остаётся: `HostName` у него говорит, куда идёт ssh, а не где страницы. Alias получает хост, который назвал `ssh -G`; github.com подставляется за любым именем. Нет страницы только у имени, которого у сервера быть не может и которого ssh не знает.
- Почему здесь: ticket требует правило ticket-а 490 и оставляет `remote.ts` без import-ов и без запуска команд; поэтому функция стоит рядом с `remoteOnGithub`, а `reader.ts` берёт её отсюда.
- Без него: ссылки на PR и commit второго аккаунта открывают несуществующий адрес.
- Требование: [Что происходит и что делаем](../issues/498-github-leftovers-of-batch-49.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: alias, похожий на домен (`gitlab.work` → gitlab.com), остаётся в ссылке как есть, если за ним не github.com; alias из одного слова, которого ssh не знает, тоже: от сервера внутренней сети его не отличить. Настоящий `ssh` в test-ах не запускается.

## 3. Один черновик ответов

Code: `harness/bin/pr-reply-draft:128-136` · key lines: 135

```js
function draftFile(folder, name) {
    let names = []
    try {
        names = fs.readdirSync(folder)
    } catch {
        // No folder yet: the first draft of the project.
    }
    return path.join(folder, names.includes(name) ? name : (names.find((each) => sameCase(each, name)) ?? name))
}
```

- Что делает: находит файл черновика и под именем в другом регистре; точное имя важнее.
- Почему здесь: ticket называет этот script и правило ticket-а 489. Окно читает тот же файл по тому же правилу (`keptFile` в `pr-reply-send.ts`), иначе на диске, различающем регистр, оно не нашло бы черновик, который script дописал.
- Без него: на Mac script отвечает «is of Owner/Repo#N, not of owner/repo#N» и ничего не пишет, а на диске с регистром заводит второй файл.
- Требование: [Что происходит и что делаем](../issues/498-github-leftovers-of-batch-49.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: два файла, которые уже лежат под разными именами, не сливаются: берётся тот, чьё имя совпало точно.

## 4. Отказ репозитория и отказ аккаунта

Code: `src/main/github/github-health.ts:176-186` · key lines: 177, 179, 184

```ts
    failed: (root, reason, folder = root, at) => {
      if (isSignInFailure(reason)) report(root, reason, folderKey(folder), at)
    },
    signInFailed: (root, reason) => report(root, reason, ACCOUNT),
    answered: (root, folder = root) => {
      const project = options.project(root)
      if (project === undefined || !refused.has(project.id)) return
      const answered = folderKey(folder)
      over(project, (key) => key === answered || key === ACCOUNT)
      if (refused.has(project.id)) void forgetGone(project)
    },
```

- Что делает: отказ GitHub хранится по папке репозитория, а отказ самого аккаунта (нет `github.account`, нет входа gh) — без папки: его снимает ответ любого репозитория.
- Почему здесь: ticket требует, чтобы удачный Submit в одном репозитории не убирал отказ другого. Теперь Send и Submit называют папку, которую находит `repoFolder` в `inbox.ts`.
- Без него: строка GitHub access зелёная, хотя организация второго репозитория закрыла доступ. А без отдельного ключа аккаунта строка оставалась бы красной после удачного Send в Project-е, чей корень сам один из репозиториев.
- Требование: [Что происходит и что делаем](../issues/498-github-leftovers-of-batch-49.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после HTTP 401 строка ждёт ответа того же репозитория или повторной проверки строки, а не ответа любого. Так же ведут себя badge-и PR.

## 5. Раскладка, которая не знает репозиториев

Code: `src/main/github/github-health.ts:215-221` · key lines: 219

```ts
async function foldersOf({ id }: CheckProject): Promise<readonly string[] | null> {
  const { path } = projectStore().get(id)
  // A `reason` without `failed` is the Full-mode fallback: it lists no repositories, and there may be some.
  const { failed, reason, repos } = await projectLayouts().get(path)
  if (failed || reason !== null) return null
  return repos.length > 0 ? repos.map((repo) => repo.path) : [path]
}
```

- Что делает: говорит, какие папки у Project-а сейчас. Когда Harness вместо ответа дал причину, папки неизвестны.
- Почему здесь: ticket называет `foldersOf` и ответ `null`.
- Без него: раскладка без Profile читалась как «репозиторий один», и ответ любого репозитория снимал отказ остальных.
- Требование: [Что происходит и что делаем](../issues/498-github-leftovers-of-batch-49.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: нет.

## 6. Закрытый вид больше не ищет

Code: `src/renderer/pr-inbox/usePrInbox.ts:729-736` · key lines: 732

```ts
  // Closed, the view asks no more: a search still on its way would start its repeat after the unmount (worfy-polish 498).
  useEffect(
    () => () => {
      asked.current += 1
      wake()
    },
    [wake],
  )
```

- Что делает: после unmount ответ поиска считается устаревшим и не ставит timer повтора.
- Почему здесь: ticket называет этот hook и эту строку.
- Без него: поиск, шедший в момент закрытия, повторялся бы в конце каждой паузы rate limit, пока окно открыто.
- Требование: [Что происходит и что делаем](../issues/498-github-leftovers-of-batch-49.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сам вызов, уже ушедший в main, не отменяется: его ответ просто не читается.

## 7. Что сознательно не меняли

Старый хороший ответ `PrTracker`-а может снять более новый отказ общей папки Project-а: `forgetGone` убирает отказ любой папки, которая не репозиторий. Обычно это длится не дольше минуты: потом тот же репозиторий читается снова и получает отказ сам. После rate limit дольше: пауза между чтениями удваивается, до 32 минут. Исправление требует времени чтения в `PrRead`, в `answered` и в записи отказа, поэтому по условию ticket-а оно не сделано.

- Требование: [Что происходит и что делаем](../issues/498-github-leftovers-of-batch-49.md#что-происходит-и-что-делаем)

## Проверить себя

### 1. Ssh-конфиг отправляет `ghe.example.com` на `ssh.ghe.example.com`, а `github.com-work` на github.com. Какие хосты будут в ссылках и почему по-разному?
Ответ: `ghe.example.com` и github.com. Первое имя само может быть сервером, и `HostName` меняет только адрес для ssh. Последняя часть второго, `com-work`, доменом не бывает: это alias, и страницы лежат на хосте за ним.
Строки: `src/main/github/ssh-host.ts:80-93`

### 2. Почему отказ «нет входа gh» не записан за папкой репозитория, как HTTP 403?
Ответ: он об аккаунте, одном на Project. Удачный ответ любого репозитория доказывает, что вход есть, а об отказе организации другого репозитория он ничего не говорит.
Строки: `src/main/github/github-health.ts:176-186`
