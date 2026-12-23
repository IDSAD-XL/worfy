# Code story — worfy-polish 320: «Sign in…» в Health check входит в gh на той Machine, которую проверила строка

Kind: pr · Epic: worfy-polish · Ticket: 320 · PR: - · Language: ru

## 1. Что было не так

Health check проверяет эту Machine в любом окне. Но Terminal для входа создавался на Canvas окна. Если окно показывало
Linked machine, `gh auth login` запускался там, хотя строка говорила про вход здесь.

- Требование: [Что происходит](../issues/320-sign-in-в-health-check-на-своей-machine.md#что-происходит)

## 2. Одно правило: есть ли в этом окне место для Terminal-а

Code: `src/renderer/settings/sign-in-terminal.ts:15-30` · key lines: 20, 21, 26, 27

```ts
/**
 * Why this window cannot show the Terminal of a sign-in of this Machine, or undefined when it can (worfy-polish ticket
 * 320). A window on a Linked machine has only that Machine's Canvas: a Terminal made on it would be a shell there.
 */
export function signInTerminalRefusal(): string | undefined {
  if (windowMachine() === null) return undefined
  return "Open a Project of this Machine first: this sign-in is this Machine's, and its Terminal opens on that Project's Canvas."
}

/** Opens the Terminal of `accountId`'s sign-in on the active Project's Canvas and shows it; answers why not, or undefined. */
export async function openAccountSignInTerminal(accountId: string): Promise<string | undefined> {
  const refusal = signInTerminalRefusal()
  if (refusal !== undefined) return refusal
  const project = activeProject(projectsNow())
  if (project === undefined) return 'Open a Project first: the Terminal of the sign-in opens on its Canvas.'
  const projectId = project.id
```

- Что делает: `signInTerminalRefusal` отвечает текстом отказа, когда окно показывает Linked machine. `openAccountSignInTerminal` спрашивает её до первого действия, поэтому ни Node, ни shell не появляются.
- Почему здесь: Ticket просит проверить и строки Vendor-ов. Через эту функцию открывают вход и Health check, и Settings → Vendors.
- Без него: «Sign in again» создавал бы Terminal Node на Canvas другой Machine.
- Требование: [Что делаем](../issues/320-sign-in-в-health-check-на-своей-machine.md#что-делаем)
- Риски и пробелы test-ов: проверено на поддельном preload, без двух настоящих Machine.

## 3. Вход в gh отказывает до вопроса

Code: `src/renderer/shell/FirstRunChecks.tsx:573-579` · key lines: 574, 575, 576

```tsx
    // "Sign in…" of GitHub accounts in a window on a Linked machine: nothing is asked and nothing starts.
    const refusal = action === 'gh-login' ? signInTerminalRefusal() : undefined
    if (refusal !== undefined) {
      setMessage({ error: true, text: refusal })
      return
    }
    startAction(action, row)
```

- Что делает: для `gh-login` в таком окне показывает причину и выходит до `startAction` и `firstRun.run`.
- Почему здесь: Ticket требует, чтобы кнопка говорила, что делать, и ничего не запускала. Диалог main с «Confirm» обещал бы Terminal, которого не будет.
- Без него: после «Confirm» на Linked machine уходят `layout.apply` и `terminal.open`.
- Требование: [Что делаем](../issues/320-sign-in-в-health-check-на-своей-machine.md#что-делаем)
- Риски и пробелы test-ов: вход в настоящий `gh` не запускался.

## 4. Кнопка видна и без Project-а другой Machine

Code: `src/renderer/shell/FirstRunChecks.tsx:253-258` · key lines: 254, 256

```tsx
  // In a window on a Linked machine the active Project is that Machine's and says nothing of this one's.
  const refusal = signInTerminalRefusal()
  // Without a Project the sign-in has no Canvas to open a Terminal on: the command is copied instead.
  const noProject = refusal === undefined && projectName === undefined
  const actions = check.actions.filter((action) => action.id !== 'gh-login' || !noProject)
  const noCanvas = noProject && check.actions.some((action) => action.id === 'gh-login')
```

- Что делает: прячет кнопку и пишет «No Project is connected yet» только в окне на своей Machine.
- Почему здесь: в окне на Linked machine активный Project — той Machine, и о Project-ах этой он ничего не говорит.
- Без него: в таком окне без Project-а строка утверждала бы, что Project-ов нет, хотя здесь они могут быть.
- Требование: [Что делаем](../issues/320-sign-in-в-health-check-на-своей-machine.md#что-делаем)
- Риски и пробелы test-ов: нет известных.

## 5. Integration входит на этой Machine

Code: `src/renderer/shell/FirstRunChecks.tsx:540-552` · key lines: 545

```tsx
    if (action === 'integration-sign-in') {
      const integration = check.actions.find((each) => each.id === 'integration-sign-in')?.integration
      const target = check.project
      if (integration === undefined || target === undefined) return
      setMessage({ error: false, text: 'Sign in in the window worfy opened' })
      const result = await invokeOn(null, 'integrations.signIn', { projectId: target.id, id: integration })
      if (!result.ok) setMessage({ error: true, text: failureReason('integrations.signIn', result.error) })
      else {
        setMessage(null)
        void checkAgain()
      }
      return
    }
```

- Что делает: `invokeOn(null, …)` шлёт вызов в main этой Machine, какую бы Machine ни показывало окно.
- Почему здесь: строка и её Project — этой Machine. Окну входа Canvas не нужен, поэтому отказывать незачем.
- Без него: канал `integrations.signIn` идёт на Machine окна, где такой Integration нет.
- Требование: [Что делаем](../issues/320-sign-in-в-health-check-на-своей-machine.md#что-делаем)
- Риски и пробелы test-ов: настоящее окно входа не открывалось.

## 6. Settings → Integrations: три действия над этой Machine

Code: `src/renderer/settings/IntegrationsSection.tsx:93-94` · key lines: 93, 94

```tsx
  const setOnIn = async (id: string, onIn: IntegrationOnIn): Promise<void> => changed(await invokeOn(null, 'integrations.setOnIn', { id, onIn }))
  const setAllowed = async (id: string, vendor: VendorId, allowed: IntegrationAccounts): Promise<void> => changed(await invokeOn(null, 'integrations.setAccounts', { id, vendor, accounts: allowed }))
```

- Что делает: «On in» и «Accounts» меняются на этой Machine. Так же исправлен «Sign in» в этом файле.
- Почему здесь: добавлено в PR по слову Orchestrator-а. Список раздела читается с этой Machine, а каналы этих трёх действий имеют доступ `project` и следуют за окном.
- Без него: в окне на Linked machine «On in» и «Accounts» ушли бы на неё, хотя список показан свой.
- Требование: [Что делаем](../issues/320-sign-in-в-health-check-на-своей-machine.md#что-делаем)
- Риски и пробелы test-ов: test нажимает все шесть действий раздела и проверяет, что на другую Machine не ушло ничего.

## 7. Test: на другую Machine не ушло ничего

Code: `test/unit/settings-health.test.tsx:1363-1378` · key lines: 1372, 1373, 1374

```tsx
  ])('Sign in… of GitHub accounts opens no Terminal there, asks nothing and says to open a Project of this Machine: $name', async ({ shown }) => {
    await onLinkedMachine(shown)
    renderApp()
    const health = await openHealth()
    const accounts = rowOf(health, 'gh-auth')
    const button = within(accounts).getByRole('button', { name: 'Sign in…' })
    fireEvent.click(button)
    await flush()
    await flush()
    expect(writesThere()).toEqual([])
    expect(callsOf('firstRun.run')).toEqual([])
    expect(within(health).getByRole('alert').textContent).toBe(OPEN_HERE)
    expect(button.title).toBe(OPEN_HERE)
    expect(accounts.textContent).not.toContain('No Project is connected yet')
    expect(isInactive(button)).toBe(false)
  })
```

- Что делает: нажимает «Sign in…» в окне на Linked machine, с её Project-ом и без него, и проверяет, что туда ушло только чтение списка, а человек видит, что делать.
- Почему здесь: это первый пункт «Готово, когда»; до правки test был красный на `layout.apply` и `terminal.open`.
- Без него: возврат ошибки заметил бы только человек с двумя Machine.
- Требование: [Готово, когда](../issues/320-sign-in-в-health-check-на-своей-machine.md#готово-когда)
- Риски и пробелы test-ов: e2e с двумя Machine нет.

## 8. Что сознательно не меняли

- Окно само не переключается на Project этой Machine: Ticket просит сказать, что сделать.
- Раздел Integrations в настройках Project-а не тронут: он и должен следовать за Machine Project-а.
- Вход в Codex не тронут: он идёт через канал этой Machine и открывается в браузере.

## 9. Как проверено

- Четыре изменённых файла test-ов с `--repeats 9` — exit 0. Test-ы First run, Health check и Settings → Vendors — exit 0.
- 11 mutant-ов, по одному на правило, — каждый красный.
- `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему вход Vendor account-а отказывает, а вход Integration в том же окне работает?
Ответ: первому нужен Terminal на Canvas, а Canvas в окне чужой. Второй открывает своё окно, и вызов идёт прямо в main этой Machine.
Строки: `src/renderer/shell/FirstRunChecks.tsx:540-552`

### 2. Почему отказ для gh стоит до `firstRun.run`, а не после «Confirm»?
Ответ: иначе main спросил бы согласие на Terminal, который в этом окне открыть негде.
Строки: `src/renderer/shell/FirstRunChecks.tsx:573-579`
