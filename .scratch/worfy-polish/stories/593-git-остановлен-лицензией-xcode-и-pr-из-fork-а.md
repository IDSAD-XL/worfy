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

Code: `src/main/git/xcode-license.ts:17-22` · key lines: 18

```ts
export function noteGit(error: Error | null): void {
  const now = error === null ? false : refusedByXcodeLicense(error.message) ? true : refused
  if (now === refused) return
  refused = now
  for (const listener of listeners) listener()
}
```

- Что делает: чтения, которые спрашивают git всё время, отдают сюда каждый ответ. Первый отказ из-за лицензии и первый удачный ответ после него слышат подписчики. Любая другая ошибка ничего не меняет.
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

Code: `src/main/github/own-pull.ts:40-40` · key lines: 40

```ts
export const isOwnFork = (owner: string | null | undefined, login: string | null): boolean => owner === undefined || (login !== null && same(owner, login))
```

- Что делает: PR не из fork-а свой. PR из fork-а свой, только когда владелец — аккаунт, под которым Project запускает gh. Если gh не сказал, чей fork, действует прежнее поведение; удалённый fork ничей.
- Почему здесь: одно правило на пять чтений, которые называет ticket: badges, строка Stable copy, Run history, Work track и Schedules.
- Без него: посторонний, назвав ветку `epic/07`, получал бы карточку Ticket-а 07 со своим PR и CI.
- Требование: [Решения](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#решения)
- Риски и пробелы test-ов: на GitHub Enterprise Server `gh api user` отвечает за github.com, и собственный fork там не узнаётся.

## 7. Свой PR позади чужого

Code: `src/main/github/prs.ts:664-665` · key lines: 665

```ts
          let found = await listOwn(['--head', branch], 1)
          if (found.foreign) found = await listOwn(['--head', branch], FORK_LOOKUP_LIMIT)
```

- Что делает: поиск ветки берёт один PR, самый новый. Если он из чужого fork-а, спрашивает ещё раз, до десяти.
- Почему здесь: ticket называет `prs.ts`; предел в один PR записан в этом файле с ticket-а 17.
- Без него: новый чужой PR прятал бы свой, и Ticket остался бы без PR.
- Требование: [Что получает человек](../issues/593-git-остановлен-лицензией-xcode-и-pr-из-fork-а.md#что-получает-человек)
- Риски и пробелы test-ов: больше десяти чужих PR с тем же именем ветки свой всё же закроют.

## 8. Что сознательно не меняли

`terminal-ai/git-branch.ts` и `agent/auto-approve/run-approval.ts` по-прежнему берут окружение как есть: им нужно именно окружение shell-а или агента. Привязка строки PR inbox к
Ticket-у (`src/shared/pr-inbox/rows.ts`) уже требует `PR:` для fork-а, это решение ticket-а 522.

## 9. Как проверено

Новые test-ы были красными на прежнем коде. Правила ломали по одному, и каждый раз краснел свой test. Test-ы ticket-а, test-ы, которые называют изменённые файлы,
eslint, `types.sh`, `check-feature-docs` и test-ы Harness — коды выхода в «Итог» ticket-а. Настоящая лицензия Xcode, настоящий GitHub, e2e и gate fast не запускались.

## Проверить себя

1. git ответил ошибкой «not a git repository» сразу после отказа из-за лицензии. Уйдёт ли сообщение?
   - Ответ: Нет. Чужая ошибка ничего не говорит о лицензии, и состояние остаётся прежним, пока git не ответит удачно.
   - Строки: `src/main/git/xcode-license.ts:17-22`
2. gh не смог сказать, под каким аккаунтом работает. Что станет с PR из собственного fork-а человека, и почему чтение не падает?
   - Ответ: В этом чтении он своим не считается, а остальные PR остаются: неизвестный логин — это null, и правило отсеивает только fork-и.
   - Строки: `src/main/github/own-pull.ts:40-40`
3. Почему список переменных git записан внутри текста script-а отката, а не передан окружением при запуске?
   - Ответ: Script запускает и сам человек из своего shell-а, где worfy окружение не готовит.
   - Строки: `src/main/harness/migrate/restore.ts:342-346`
