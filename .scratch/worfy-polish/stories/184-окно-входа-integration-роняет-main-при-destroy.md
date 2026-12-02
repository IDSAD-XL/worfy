# Code story — worfy-polish 184: Окно входа Integration: `destroy()` показанного окна может уронить main на macOS

Kind: pr · Epic: worfy-polish · Ticket: 184 · PR: - · Language: ru

## 1. Что было не так

Окно входа Integration открывается показанным, а `close()` уничтожал его показанным. На macOS окно после `destroy()`
иногда получает `hide`. Listener самого Electron на этом событии спрашивает окно, видимо ли оно, и бросает «Object has
been destroyed». Это uncaught exception main: модальное окно ошибки держит поток main, пока его не закроют.

- Требование: [Что происходит](../issues/184-окно-входа-integration-роняет-main-при-destroy.md#что-происходит)

## 2. Listener-ы Electron снимаются до `destroy()`

Code: `src/main/integrations/auth/oauth.ts:176-186` · key lines: 178, 184, 185

```ts
      close: () => {
        end(new Error('The sign-in was ended.'))
        if (win.isDestroyed()) return
        // On macOS a shown window may get `hide` after destroy(). Electron's own listener of that event asks the window
        // whether it is visible and throws «Object has been destroyed», an uncaught exception of main (worfy-polish
        // ticket 184). The window goes away here, so nobody needs these events any more: their listeners go first. Not
        // hide() and a wait for `hide`: on macOS that event tells a change of occlusion, and none may come for a window
        // already covered by another, which would then stay for good.
        for (const event of VISIBILITY_EVENTS) win.removeAllListeners(event)
        win.destroy()
      },
```

- Что делает: у окна, которое ещё есть, снимает listener-ы пяти событий видимости и уничтожает его. Окно, закрытое
  человеком, не трогает.
- Почему здесь: Ticket называет этот `close()` единственным местом, где код worfy уничтожает показанное окно.
- Без него: позднее `hide` снова доходит до listener-а Electron и роняет main.
- Требование: [Что строить](../issues/184-окно-входа-integration-роняет-main-при-destroy.md#что-строить)
- Риски и пробелы test-ов: список событий взят из Electron 44; новое событие того же рода test-ы на stand-in не увидят.
  Второй путь, ожидание `hide`, в живом приложении не проверялся.

## 3. Позднее событие воспроизведено без Electron

Code: `test/unit/integrations-oauth-redirect.test.ts:149-160` · key lines: 153, 155, 156

```ts
  it.each(VISIBILITY_EVENTS)('closed by worfy is destroyed once, and a late `%s` of the destroyed window throws nothing', (event) => {
    const fake = fakeElectron()
    const wait = open(fake)
    // While the sign-in goes on, Electron keeps its listener.
    expect(fake.window.listenerCount(event)).toBe(1)
    wait.close()
    expect(fake.state.destroyCalls).toBe(1)
    expect(() => fake.window.emit(event)).not.toThrow()
    // A second close finds no window.
    wait.close()
    expect(fake.state.destroyCalls).toBe(1)
  })
```

- Что делает: stand-in окна держит listener, как Electron, и кончает `destroy()` поздним `hide`; после `close()` ни одно из
  пяти событий не бросает.
- Почему здесь: Ticket разрешает проверить путь без Electron, если e2e не показывает гонку детерминированно; почему файл
  именно unit — не записано.
- Без него: снятие listener-ов после `destroy()` или не со всех событий осталось бы незамеченным.
- Требование: [Готово, когда](../issues/184-окно-входа-integration-роняет-main-при-destroy.md#готово-когда)
- Риски и пробелы test-ов: поведение Electron здесь описано, а не запущено; запускает его e2e.

## 4. То же в настоящем Electron

Code: `test/e2e/integrations.spec.ts:316-324` · key lines: 318, 321

```ts
        const destroy = signIn.destroy.bind(signIn)
        signIn.destroy = () => {
          destroy()
          seen.destroyed += 1
          setImmediate(() => {
            for (const name of ['show', 'hide', 'minimize', 'maximize', 'restore']) (signIn as unknown as NodeJS.EventEmitter).emit(name)
            seen.late += 1
          })
        }
```

- Что делает: после каждого `destroy()` окна входа test сам шлёт уничтоженному окну все пять событий.
- Почему здесь: Ticket называет этот spec местом e2e; сама macOS шлёт такое событие только иногда.
- Без него: снятие listener-ов настоящего Electron не проверяет ни один test.
- Требование: [Готово, когда](../issues/184-окно-входа-integration-роняет-main-при-destroy.md#готово-когда)
- Риски и пробелы test-ов: локально не запускался, его первый запуск — CI PR-а; без правки тоже не запускался.

## 5. Что сознательно не меняли

Окно, которое закрыл человек: его уничтожает Electron. Главное окно worfy через `destroy()` не закрывается.

## 6. Как проверено

`node scripts/vitest-electron.mjs test/unit/integrations-oauth-redirect.test.ts test/contract/integrations-oauth.test.ts` —
exit 0, без правки exit 1 (25 красных из 47). 25 файлов test-ов Integration-ов и соседних модулей — 506 из 506, exit 0.
Восемь мутантов красные. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему окно не прячут и не ждут `hide`?
   - Ответ: на macOS это событие сообщает о смене видимости; у окна, уже закрытого другим, его может не быть, и окно
     осталось бы навсегда.
   - Строки: `src/main/integrations/auth/oauth.ts:181-183`
2. Что было бы, если снять listener-ы после `destroy()`?
   - Ответ: `hide`, пришедшее во время `destroy()`, ещё застало бы listener Electron, и он бросил бы.
   - Строки: `src/main/integrations/auth/oauth.ts:184-185`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Head 286936a70. Two reviewers: correctness and tests with boundaries; both VERIFIED. In Electron 44.5.1 `visibilityChanged` hangs on exactly the five events the fix removes; nothing of worfy listens to them on the sign-in window; it is the only `destroy()` of a window in src/main. 47 tests of the two files green, 10 of 10 mutants red. The e2e spec first ran in the CI of this PR.
>
> Noted (low, no ticket): the e2e spec sends the same five event names as the code and does not check that Electron's listener was there, so a sixth event of a later Electron would go unseen.
> Not verified: the race in a live Electron on macOS.
>
> Review depth: medium — the ticket's line
> Review tokens: 325145
