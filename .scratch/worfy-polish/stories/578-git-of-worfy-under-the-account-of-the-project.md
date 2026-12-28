# Code story — worfy-polish 578: git worfy ходит на GitHub под аккаунтом Project-а

Kind: pr · Epic: worfy-polish · Ticket: 578 · PR: - · Language: ru

## 1. Что было не так

Profile Project-а называет аккаунт GitHub, а `gh` на компьютере держит активным другой. git, который worfy запускает сам, спрашивал token у `gh` и получал token активного аккаунта.
GitHub отвечал «Repository not found», и Schedule кончался за две секунды без Session. Фоновый fetch и поиск релиза ломались так же, но молча.

- Требование: [Готово, когда](../issues/578-git-of-worfy-under-the-account-of-the-project.md#готово-когда)

## 2. Кому token можно отдать

Code: `src/main/github/account-git.ts:66-71` · key lines: 67, 70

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

Code: `src/main/github/account-git.ts:84-99` · key lines: 85, 90, 91, 97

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

## 4. Отказ называет аккаунт и шаг

Code: `src/main/github/account-git.ts:144-151` · key lines: 145, 148, 149

```ts
      refusal: (stderr) => {
        if (!REFUSED.test(stderr)) return Promise.resolve(null)
        return Promise.resolve(
          BAD_TOKEN.test(stderr)
            ? `${server} did not accept the token gh keeps for ${login}: run ${signIn} and sign in as ${login}`
            : `${server} did not show ${repo} to ${login}: check the account of the Project (Edit profile, GitHub account)`,
        )
      },
```

- Что делает: узнаёт отказ сервера по словам git и отвечает, под каким аккаунтом worfy спрашивала. Если сервер не принял сам token, даёт команду входа, иначе просит проверить аккаунт Project-а.
- Почему здесь: ticket просит, чтобы человек видел аккаунт и что сделать.
- Без него: человек видел бы только «Repository not found» и не знал бы, что дело в аккаунте.
- Требование: [Что сделать](../issues/578-git-of-worfy-under-the-account-of-the-project.md#что-сделать)
- Риски и пробелы test-ов: отказ узнаётся по тексту. Неизвестная формулировка сервера даст прежнее сообщение git, без подсказки.

## 5. Запуск по расписанию берёт этот доступ

Code: `src/main/schedules/run.ts:207-215` · key lines: 208, 210, 214

```ts
  return async (cwd, args, limitMs = GIT_TIMEOUT_MS, remote) => {
    if (access === undefined || remote === undefined) return run(cwd, args, limitMs)
    // The address git goes to, after `url.<base>.insteadOf`.
    const url = await run(cwd, ['remote', 'get-url', remote], GIT_TIMEOUT_MS).then(
      (answer) => answer.split(/\r?\n/u)[0] ?? null,
      () => null,
    )
    return run(cwd, args, limitMs, await access(cwd, url, environment))
  }
```

- Что делает: команда, которая называет remote, сначала узнаёт адрес после `url.<…>.insteadOf`, потом получает окружение для него. Остальные команды git идут как раньше.
- Почему здесь: ticket называет `gitRun` среди своих мест.
- Без него: при `insteadOf` на другой сервер worfy решала бы по адресу, на который git не идёт.
- Требование: [Что сделать](../issues/578-git-of-worfy-under-the-account-of-the-project.md#что-сделать)
- Риски и пробелы test-ов: test идёт против git-сервера на этой машине; настоящий GitHub не проверялся.

## 6. После отказа сервер больше не спрашивают

Code: `src/main/schedules/run.ts:443-451` · key lines: 448

```ts
    try {
      await fetch(remote, `+${local}:${tracking}`)
      return { base: await commitOf(tracking), offline: false, branch, remote }
    } catch (error) {
      // Nothing more to ask a server that said no to the account: the next question gets the same answer.
      if (error instanceof GitFailed && error.refused) throw error
      log(`[schedules] git fetch of ${branch} failed; its server is asked what it has`, error)
      failure = error
    }
```

- Что делает: отказ аккаунту сразу кончает подготовку worktree. Другие ошибки идут прежним путём: worfy спрашивает сервер, какие ветки у него есть.
- Почему здесь: здесь после любой ошибки fetch начинались новые вопросы к серверу.
- Без него: запуск задавал бы второй вопрос с тем же ответом, а сообщение об аккаунте тонуло бы в тексте о ветке.
- Требование: [Что сделать](../issues/578-git-of-worfy-under-the-account-of-the-project.md#что-сделать)
- Риски и пробелы test-ов: без аккаунта Project-а этот признак не ставится, и поведение прежнее; на это есть контрольный test.

## 7. Под таким запуском нет «Session not found»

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

## 8. Что сознательно не меняли

- git в самих Session: Claude Code и Codex уже получают `GH_TOKEN` аккаунта Project-а. На GitHub Enterprise Server Session идёт под активным аккаунтом `gh`, как и раньше.
- Update worfy ходит в собственный repository без token-ов.
- Если у `gh` нет логина аккаунта, git всё равно пробует прежним путём: публичному repository этого хватает.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/git-under-project-account.test.ts test/unit/account-git.test.ts`: exit 0, 44 test-а.
- 208 файлов test-ов вокруг правки одним запуском: exit 1, 4 красных из 6828. Три из них отдельно прошли с exit 0 (`pr-review-agent`, `terminal-snippet`): Mac был под нагрузкой. Четвёртый, `terminal-ai-fix`, чинит ticket 577, его исправление уже в main.
- `test/unit/process-gone.test.ts` импортирует весь `src/main/index.ts`: exit 0 с пределом времени, увеличенным до 12 раз; с обычным он под нагрузкой не успевает.
- Типы и eslint: exit 0.
- 12 намеренных поломок по одной: каждая даёт красный test.

## Проверить себя

1. Repository переехал, и сервер отвечает redirect-ом на другой host. Почему token туда не уйдёт?
   - Ответ: helper записан в настройке с адресом прежнего host-а. Для другого host-а git его не спрашивает и идёт по helper-ам человека.
   - Строки: `src/main/github/account-git.ts:84-99`
2. Зачем перед helper-ом worfy стоит такой же ключ с пустым значением?
   - Ответ: он отбрасывает helper-ы человека для этого host-а. Иначе первым ответил бы `gh` с активным аккаунтом, а keychain мог бы сохранить token.
   - Строки: `src/main/github/account-git.ts:89-91`
3. Почему после отказа аккаунту запуск не спрашивает сервер о ветках?
   - Ответ: ответ будет тем же отказом. Ошибка уже называет аккаунт и шаг, и она должна дойти до человека как есть.
   - Строки: `src/main/schedules/run.ts:446-450`
