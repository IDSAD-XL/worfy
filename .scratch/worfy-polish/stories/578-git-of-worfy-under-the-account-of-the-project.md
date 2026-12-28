# Code story — worfy-polish 578: git worfy ходит на GitHub под аккаунтом Project-а

Kind: pr · Epic: worfy-polish · Ticket: 578 · PR: - · Language: ru

## 1. Что было не так

Profile Project-а называет аккаунт GitHub, а `gh` на компьютере держит активным другой. git, который worfy запускает сам, спрашивал token у `gh` и получал token активного аккаунта.
GitHub отвечал «Repository not found», и Schedule кончался за две секунды без Session. Фоновый fetch и поиск релиза ломались так же, но молча.

- Требование: [Готово, когда](../issues/578-git-of-worfy-under-the-account-of-the-project.md#готово-когда)

## 2. Кому token можно отдать

Code: `src/main/github/account-git.ts:53-58` · key lines: 54, 57

```ts
function githubAddress(url: string): { host: string; repo: string } | null {
  if (!/^https:\/\//iu.test(url) || !URL.canParse(url)) return null
  const { port, password } = new URL(url)
  const remote = parseRemote(url)
  return port !== '' || password !== '' || remote === null ? null : { host: remote.host, repo: `${remote.owner}/${remote.repo}` }
}
```

- Что делает: пропускает только адрес https на обычном порту и без пароля внутри. Для остальных ответ null, и git запускается в прежнем окружении.
- Почему здесь: ticket просит одно место для всех вызовов git по сети и оставить ssh и другие серверы как есть.
- Без него: token ушёл бы по http открытым текстом или на чужой порт того же host-а.
- Требование: [Что сделать](../issues/578-git-of-worfy-under-the-account-of-the-project.md#что-сделать)
- Риски и пробелы test-ов: host, которого `gh` не знает, отсекается позже: у `gh` нет логина аккаунта на нём, и token взять негде.

## 3. Token живёт в окружении одной команды

Code: `src/main/github/account-git.ts:79-94` · key lines: 80, 85, 86, 92

```ts
function withToken(env: Env, host: string, token: string): Env {
  const quiet = Object.fromEntries(Object.entries(env).filter(([name]) => !TRACE.test(name)))
  const helper = `credential.https://${host}.helper`
  return {
    ...withSettings(quiet, [
      // The empty one first: it drops the helpers of the person's configuration for this host.
      [helper, ''],
      [helper, HELPER],
      ['core.hooksPath', '/dev/null'],
      ['core.fsmonitor', 'false'],
      ['gc.auto', '0'],
      ['maintenance.auto', 'false'],
    ]),
    [GIT_TOKEN_VARIABLE]: token,
  }
}
```

- Что делает: кладёт token в переменную, а в настройки команды ставит credential helper, который печатает её по имени. Пустой helper перед ним отключает helper-ы человека для этого host-а. Переменные трассировки убраны, hooks и фоновое обслуживание git выключены.
- Почему здесь: ticket требует, чтобы token жил только в окружении одного дочернего процесса; настройка с адресом host-а не действует после redirect и для submodule на другом сервере.
- Без него: token оказался бы в аргументах или в config, keychain человека сохранил бы его, а `GIT_TRACE_CURL` записал бы в файл.
- Требование: [Что сделать](../issues/578-git-of-worfy-under-the-account-of-the-project.md#что-сделать)
- Риски и пробелы test-ов: запись того же host-а в `~/.netrc` и `http.extraHeader` человека идут раньше helper-а. Это записано в коде и в документации, test-а нет.

## 4. После отказа та же команда идёт под логином человека

Code: `src/main/github/git-access.ts:62-72` · key lines: 65, 66, 67, 69

```ts
export async function withAccess<T extends GitTry>(as: GitAccess, limitMs: number, attempt: (env: Env, limitMs: number) => Promise<T>, ready: () => Promise<boolean> = () => Promise.resolve(true)): Promise<{ run: T; refusal: string | null; byOwn: boolean }> {
  const started = performance.now()
  const run = await attempt(as.env, limitMs)
  if (run.ok || !REFUSED.test(run.stderr)) return { run, refusal: null, byOwn: false }
  if (as.own !== null && (await ready())) {
    const left = Math.round(limitMs - (performance.now() - started))
    const second = left > 0 ? await attempt(secondEnv(as.own, run.stderr), left) : null
    if (second !== null && (second.ok || !(second.stopped || REFUSED.test(second.stderr)))) return { run: second, refusal: null, byOwn: true }
  }
  return { run, refusal: await as.refusal(run.stderr), byOwn: false }
}
```

- Что делает: если сервер отказал token-у аккаунта, запускает ту же команду ещё раз в окружении человека, за остаток того же предела. Её успех считается успехом. Если отказано и там, остаётся первый отказ с причиной.
- Почему здесь: review нашёл, что Project, который сегодня открывается логином человека, переставал работать: token отозван, repository другого владельца, submodule.
- Без него: Schedule с отозванным token-ом кончался бы ошибкой, хотя keychain открывает repository.
- Требование: [Итог](../issues/578-git-of-worfy-under-the-account-of-the-project.md#итог)
- Риски и пробелы test-ов: вторая попытка зовёт helper-ы человека, в том числе те, что ждут ответа: их останавливает предел времени. Ошибки сети и диска не повторяются, на это есть test-ы.

## 5. Отказ называет аккаунт и шаг

Code: `src/main/github/account-git.ts:145-154` · key lines: 146, 148, 151, 152

```ts
      refusal: (stderr) => {
        const refused = REFUSED.test(stderr) ? refusedRepository(clean(stderr), address) : undefined
        // Another server never got the token: git's own words name it.
        if (refused === undefined || (refused !== null && refused.host !== host)) return Promise.resolve(null)
        return Promise.resolve(
          BAD_TOKEN.test(stderr)
            ? `${server} did not accept the token gh keeps for ${login}: run ${signIn} and sign in as ${login}`
            : `${server} did not show ${refused?.repo ?? 'a submodule'} to ${login}: check the account of the Project (Edit profile, GitHub account)`,
        )
      },
```

- Что делает: узнаёт отказ сервера по словам git и отвечает, под каким аккаунтом worfy спрашивала. Repository берётся из адреса, который назвал git: это может быть submodule. Отказ другого сервера остаётся словами git. Если сервер не принял сам token, даёт команду входа, иначе просит проверить аккаунт Project-а.
- Почему здесь: ticket просит, чтобы человек видел аккаунт и что сделать.
- Без него: человек видел бы только «Repository not found» и не знал бы, что дело в аккаунте.
- Требование: [Что сделать](../issues/578-git-of-worfy-under-the-account-of-the-project.md#что-сделать)
- Риски и пробелы test-ов: отказ узнаётся по тексту. Неизвестная формулировка сервера даст прежнее сообщение git, без подсказки.

## 6. Запуск по расписанию берёт этот доступ

Code: `src/main/schedules/run.ts:222-239` · key lines: 229, 232, 233, 234

```ts
  return async (cwd, args, limitMs = GIT_TIMEOUT_MS, network) => {
    if (access === undefined || network === undefined) {
      const { ok, stdout, stderr, words } = await attempt(cwd, args, limitMs)
      if (ok) return stdout
      throw new GitFailed(words(), serverFails(stderr))
    }
    // The address git goes to, after `url.<base>.insteadOf`.
    const named = await attempt(cwd, ['remote', 'get-url', network.remote], GIT_TIMEOUT_MS)
    const as = await access(cwd, named.ok ? (named.stdout.split(/\r?\n/u)[0] ?? null) : null, environment)
    const { login } = network
    const first = login?.own === true && as.own !== null ? { ...as, env: as.own, own: null } : as
    const { run, refusal, byOwn } = await withAccess(first, network.limit?.() ?? limitMs, (each, left) => attempt(cwd, args, left, each), network.again)
    if (run.ok && byOwn && login !== undefined) login.own = true
    if (run.ok) return run.stdout
    const words = run.words(as.clean)
    const server = serverFails(run.stderr)
    throw server || refusal === null ? new GitFailed(words, server) : new GitFailed(`${refusal}. git said: ${words}`, server, !failedInSubmodule(run.stderr))
  }
```

- Что делает: команда, которая называет remote, сначала узнаёт адрес после `url.<…>.insteadOf`, потом получает окружение для него. Предел времени берётся уже после вопроса Profile и `gh`. Если remote открыл логин человека, следующие команды этого запуска к нему начинают с него. Остальные команды git идут как раньше.
- Почему здесь: ticket называет `gitRun` среди своих мест.
- Без него: при `insteadOf` на другой сервер worfy решала бы по адресу, на который git не идёт.
- Требование: [Что сделать](../issues/578-git-of-worfy-under-the-account-of-the-project.md#что-сделать)
- Риски и пробелы test-ов: test идёт против git-сервера на этой машине; настоящий GitHub не проверялся.

## 7. После обоих отказов сервер больше не спрашивают

Code: `src/main/schedules/run.ts:491-499` · key lines: 496

```ts
    try {
      await fetch(remote, `+${local}:${tracking}`)
      return { base: await commitOf(tracking), offline: false, branch, remote, login }
    } catch (error) {
      // Nothing more to ask a server that said no to the account and to the person: the next question gets the same answer.
      if (error instanceof GitFailed && error.refused) throw error
      log(`[schedules] git fetch of ${branch} failed; its server is asked what it has`, error)
      failure = error
    }
```

- Что делает: отказ и аккаунту, и человеку сразу кончает подготовку worktree. Submodule, который не виден никому, сюда не входит: его отказ, как и другие ошибки, идёт прежним путём: worfy спрашивает сервер, какие ветки у него есть.
- Почему здесь: здесь после любой ошибки fetch начинались новые вопросы к серверу.
- Без него: запуск задавал бы второй вопрос с тем же ответом, а сообщение об аккаунте тонуло бы в тексте о ветке.
- Требование: [Что сделать](../issues/578-git-of-worfy-under-the-account-of-the-project.md#что-сделать)
- Риски и пробелы test-ов: без аккаунта Project-а этот признак не ставится, и поведение прежнее; на это есть контрольный test.

## 8. Под таким запуском нет «Session not found»

Code: `src/renderer/schedules/ScheduleHistory.tsx:73-81` · key lines: 76

```tsx
function sessionOf(run: ScheduledRun, projectId: string, projectKnown: boolean): OpenedSession | 'missing' | 'none' | null {
  if (run.startedAt === null) return null
  const running = run.outcome === null
  if (!running && run.sessionId === null && run.nodeId === null) return 'none'
  if (!projectKnown || (run.sessionId === null && !running)) return 'missing'
  if (running && run.nodeId !== null) return { nodeId: run.nodeId, projectId }
  if (run.sessionId === null) return null
  return { nodeId: run.nodeId ?? sessionNodeId(run.sessionId), projectId, external: { sessionId: run.sessionId } }
}
```

- Что делает: запуск, который кончился без id Session и без Node, получает строку «No Session was started».
- Почему здесь: ticket называет историю запусков в `src/renderer/schedules/`.
- Без него: человек искал бы Session, которой не было.
- Требование: [Что сделать](../issues/578-git-of-worfy-under-the-account-of-the-project.md#что-сделать)
- Риски и пробелы test-ов: старая строка истории, потерявшая и Session, и Node, получит тот же текст.

## 9. Что сознательно не меняли

- git в самих Session: Claude Code и Codex уже получают `GH_TOKEN` аккаунта Project-а. На GitHub Enterprise Server Session идёт под активным аккаунтом `gh`, как и раньше.
- Update worfy ходит в собственный repository без token-ов.
- Если у `gh` нет логина аккаунта, git всё равно пробует прежним путём: публичному repository этого хватает.

## 10. Как проверено

- `test/unit/account-git.test.ts` и `test/contract/git-under-project-account.test.ts` целиком: exit 0, 85 test-ов. Изменённые test-ы второго файла с `--repeats 9`: exit 0.
- Test-ы Schedules и fetch Workflow и все test-ы, которые подменяют `node:fs` или `node:child_process`, одним запуском: exit 0.
- Типы и eslint: exit 0.
- 28 намеренных поломок по одной (12 до review, 16 после): каждая даёт красный test.

## Проверить себя

1. Repository переехал, и сервер отвечает redirect-ом на другой host. Почему token туда не уйдёт?
   - Ответ: helper записан в настройке с адресом прежнего host-а. Для другого host-а git его не спрашивает и идёт по helper-ам человека.
   - Строки: `src/main/github/account-git.ts:79-94`
2. Зачем перед helper-ом worfy стоит такой же ключ с пустым значением?
   - Ответ: он отбрасывает helper-ы человека для этого host-а. Иначе первым ответил бы `gh` с активным аккаунтом, а keychain мог бы сохранить token.
   - Строки: `src/main/github/account-git.ts:84-86`
3. Почему после отказа обоим логинам запуск не спрашивает сервер о ветках?
   - Ответ: ответ будет тем же отказом. Ошибка уже называет аккаунт и шаг, и она должна дойти до человека как есть.
   - Строки: `src/main/schedules/run.ts:494-498`
