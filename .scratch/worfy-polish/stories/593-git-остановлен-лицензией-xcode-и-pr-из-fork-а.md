# Code story — worfy-polish 593: git остановлен лицензией Xcode, и PR из fork-а не принимается за свой

Kind: pr · Epic: worfy-polish · Ticket: 593 · PR: - · Language: ru

## 1. Что было не так

Три независимых случая. Xcode обновился сам, и git отвечал отказом на каждый вызов, а worfy советовал его переустановить. Часть вызовов git получала
окружение worfy целиком, и `GIT_DIR` из shell-а человека уводил их в чужой репозиторий. PR искали по имени ветки, и ветка с таким же именем в чужом fork-е
считалась веткой Ticket-а.

- Требование: [Что случилось](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#что-случилось)

## 2. git всегда работает в том репозитории, о котором его спросили

Code: `src/main/harness/migrate/restore.ts:342-346` · key lines: 342, 344

```ts
const LOCATION = ${JSON.stringify(GIT_LOCATION_VARS)}
function git(dir, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !LOCATION.includes(name.toUpperCase())))
  return spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env })
}
```

- Что делает: script отката убирает из окружения переменные, которые указывают git на другой репозиторий, и только потом запускает git.
- Почему здесь: ticket называет `restore.ts`; это script, записанный текстом. Его запускает человек (`node restore.mjs`) или импортирует `apply.ts`, оба раза на `process.env`, поэтому фильтр внутри текста, а список берётся из `main-ref.ts`.
- Без него: с `GIT_DIR` в shell-е человека откат делал бы `git revert` в чужом репозитории.
- Требование: [Что случилось](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#что-случилось)
- Риски и пробелы test-ов: остальные места ticket-а и найденные рядом получают то же через `gitEnv`; у каждого есть test с `GIT_DIR` чужого репозитория, кроме сборки Update, где проверено окружение, а не сама сборка.

## 3. Отказ из-за лицензии узнаётся по словам git

Code: `src/main/git/xcode-license.ts:18-23` · key lines: 19

```ts
export function noteGit(error: Error | null): void {
  const now = error === null ? false : refusedByXcodeLicense(error.message) ? true : refused
  if (now === refused) return
  refused = now
  for (const listener of listeners) listener()
}
```

- Что делает: чтения, которые спрашивают git всё время, отдают сюда каждый ответ. Первый отказ из-за лицензии и первый удачный ответ после него слышат подписчики. Любая другая ошибка ничего не меняет. fetch отдаёт сюда только отказы: он идёт по PATH терминала, где git может быть другой, и его удача ничего не говорит о git этих чтений.
- Почему здесь: ticket требует одно сообщение, а не по одному на экран; откуда взять сигнал, решено здесь: из чтений, которые и так идут, без своего таймера.
- Без него: Setup check узнал бы о лицензии только при следующей полной проверке.
- Требование: [Что получает человек](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#что-получает-человек)
- Риски и пробелы test-ов: узнаётся по словам `xcodebuild -license`, а не по коду 69. Настоящий git Xcode не запускался: отвечает подставной, словами из ticket-а.

## 4. Две строки git проверяются заново

Code: `src/main/first-run/git-row.ts:17-28` · key lines: 22, 25

```ts
export function followGitRows(health: Pick<HealthReports, 'registerRecheck' | 'recheckNow' | 'current'>, check: (id: GitRowId) => Promise<Check>, onLicense: (listener: () => void) => () => void): { focus: () => void } {
  for (const id of ROWS) health.registerRecheck(id, () => check(id))
  const again = (): void => {
    for (const id of ROWS) void health.recheckNow(id, undefined)
  }
  onLicense(again)
  return {
    focus: () => {
      if (health.current()?.checks.some(saysXcodeLicense) === true) again()
    },
  }
}
```

- Что делает: по сигналу спрашивает git ещё раз и обновляет строки git и git identity. Пока строка говорит о лицензии, то же делает каждый фокус окна.
- Почему здесь: ticket требует, чтобы сообщение ушло само; команду человек выполняет вне worfy, и фокус — первый момент, когда это видно.
- Без него: сообщение висело бы до «Check again» или до пяти минут.
- Требование: [Решения](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#решения)
- Риски и пробелы test-ов: подключение к настоящему событию фокуса Electron test-ом не проверено.

## 5. Одно сообщение на окно

Code: `src/renderer/shell/xcode-license-toast.ts:30-39` · key lines: 33, 36

```ts
    const row = report.checks.find((check) => check.id === 'git')
    // A row that could not be checked says nothing about the license.
    if (row === undefined || row.status === 'unknown') return
    if (!saysXcodeLicense(row)) {
      told = false
      dismissToast(XCODE_LICENSE_TOAST_KEY)
    } else if (!told) {
      told = true
      show()
    }
```

- Что делает: показывает один toast, пока строка git говорит о лицензии, и убирает его, когда git снова отвечает. Закрытый человеком не возвращается, пока git в промежутке не заработал.
- Почему здесь: ticket требует одно сообщение на окно; отчёт Health приходит в каждое окно.
- Без него: причину знал бы только Setup check, а другие экраны показывали бы пустые данные.
- Требование: [Решения](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#решения)
- Риски и пробелы test-ов: снимки в обеих темах сделаны в браузере, не в окне Electron.

## 6. Чей это PR

Code: `src/main/github/own-pull.ts:44-44` · key lines: 44

```ts
export const isOwnFork = (owner: string | null | undefined, login: string | null): boolean => owner === undefined || (login !== null && same(owner, login))
```

- Что делает: PR не из fork-а свой. PR из fork-а свой, только когда владелец — аккаунт, под которым Project запускает gh. Если gh не сказал, чей fork, действует прежнее поведение; удалённый fork ничей.
- Почему здесь: одно правило на пять чтений, которые называет ticket: badges, строка Stable copy, Run history, Work track и Schedules.
- Без него: посторонний, назвав ветку `epic/07`, получал бы карточку Ticket-а 07 со своим PR и CI.
- Требование: [Решения](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#решения)
- Риски и пробелы test-ов: на GitHub Enterprise Server `gh api user` отвечает за github.com, и собственный fork там не узнаётся.

## 7. Отказ не стирает известный логин

Code: `src/main/github/own-pull.ts:61-75` · key lines: 63, 68, 74

```ts
  private async ask(root: string, gh: (args: readonly string[]) => Promise<string>): Promise<LoginAnswer> {
    const before = this.known.get(root)
    if (before !== undefined && this.now() - before.at < LOGIN_INTERVAL_MS) return { name: before.name }
    let reason = 'it printed nothing'
    try {
      const name = (await gh(LOGIN_ARGS)).trim()
      if (name !== '') {
        this.known.set(root, { name, at: this.now() })
        return { name }
      }
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error)
    }
    return before === undefined ? { name: null, refused: `gh api user did not say which account gh runs as: ${reason}` } : { name: before.name }
  }
```

- Что делает: спрашивает gh, под каким аккаунтом он запущен. Ответ держится 5 минут; отказ оставляет логин, известный раньше. Если логина не было никогда, возвращается причина; её получает только ветка, на которой нет своего PR, а PR остальных веток остаются. `forRead` рядом даёт одному чтению один вопрос, сколько бы веток в нём ни было.
- Почему здесь: review показал, что первый же отказ REST (лимит запросов) убирал с карточки PR человека из его собственного fork-а, без причины на экране; 10 веток давали 20 вызовов. Второй review показал, что один чужой PR отнимал GitHub у всего Run-а.
- Без него: PR и CI пропадали бы молча до первого удачного ответа.
- Требование: [Решения](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#решения)
- Риски и пробелы test-ов: причину показывают доска Pipeline (`branchErrors`), Run history, Work track и строка Stable copy; на карточке без доски PR просто нет. В Run history причина стоит в «Source note» полосы CI, без кнопки Retry: она есть, только когда GitHub не ответил всему Run-у.

## 8. Чужой fork, который Ticket называет сам

Code: `src/shared/ipc/checks.ts:253-257` · key lines: 254

```ts
export function pullOfTicket(snapshot: ChecksSnapshot, ticket: TicketLike): PullRequest | null {
  const pulls = snapshot.pulls.filter((pull) => (pull.foreignFork ? ticketNaming({ repo: repoOfPullUrl(pull.url), number: pull.number }, [ticket]) !== undefined : sameTicket(ticket, pull.branch)))
  pulls.sort((a, b) => PR_STATE_RANK[a.state] - PR_STATE_RANK[b.state] || b.number - a.number)
  return pulls[0] ?? null
}
```

- Что делает: PR из чужого fork-а приходит с отметкой `foreignFork`. Имя ветки его к Ticket-у не привязывает, а строка `PR:` привязывает, как бы ветка ни называлась.
- Почему здесь: в PR inbox это правило уже было (ticket 522); проверка строки вынесена в общую `ticketNaming` из `src/shared/pr-inbox/rows.ts`, ею же пользуются Run history и Work track.
- Без него: команда, которая работает из fork-ов, не видела бы на карточках ни PR, ни CI, даже написав `PR: #12`.
- Требование: [Решения](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#решения)
- Риски и пробелы test-ов: Run history ищет PR по ветке Ticket-а, и чужой PR с другим именем ветки туда не попадёт. Linked machine со старой сборкой отметку не знает и показывает PR по-прежнему, по ветке.

## 9. Свой PR позади чужого

Code: `src/main/github/prs.ts:676-677` · key lines: 677

```ts
          let found = await list(['--head', branch], 1)
          if (found.some((each) => !isOwn(state, each))) found = await list(['--head', branch], FORK_LOOKUP_LIMIT)
```

- Что делает: поиск ветки берёт один PR, самый новый. Если он из чужого fork-а, спрашивает ещё раз, до десяти.
- Почему здесь: ticket называет `prs.ts`; предел в один PR записан в этом файле с ticket-а 17.
- Без него: новый чужой PR прятал бы свой, и Ticket остался бы без PR.
- Требование: [Что получает человек](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#что-получает-человек)
- Риски и пробелы test-ов: больше десяти чужих PR с тем же именем ветки свой всё же закроют.

## 10. Что сознательно не меняли

`terminal-ai/git-branch.ts` и `agent/auto-approve/run-approval.ts` по-прежнему берут окружение как есть: им нужно именно окружение shell-а или агента. Поведение строк PR inbox
осталось прежним. Удалённый fork — ничей, даже если PR был своим: gh не говорит, чей он был.

## 11. Как проверено

Новые test-ы были красными на прежнем коде. Правила ломали по одному, и каждый раз краснел свой test. Test-ы ticket-а, test-ы, которые называют изменённые файлы,
eslint, `types.sh`, `check-feature-docs` и test-ы Harness — коды выхода в «Итог» ticket-а. Настоящая лицензия Xcode, настоящий GitHub, e2e и gate fast не запускались.

## Проверить себя

1. git ответил ошибкой «not a git repository» сразу после отказа из-за лицензии. Уйдёт ли сообщение?
   - Ответ: Нет. Чужая ошибка ничего не говорит о лицензии, и состояние остаётся прежним, пока git не ответит удачно.
   - Строки: `src/main/git/xcode-license.ts:18-23`
2. gh отказался сказать, под каким аккаунтом работает. Что станет с PR из собственного fork-а человека?
   - Ответ: Если логин был известен раньше, ничего: остаётся прежний. Если не был никогда, PR своим не считается, а экран называет причину; следующее чтение спросит снова.
   - Строки: `src/main/github/own-pull.ts:61-75`
3. Почему список переменных git записан внутри текста script-а отката, а не передан окружением при запуске?
   - Ответ: Script запускает и сам человек из своего shell-а, где worfy окружение не готовит.
   - Строки: `src/main/harness/migrate/restore.ts:342-346`
