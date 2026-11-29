# Code story — worfy-dev-speed 09: Quarantine четырёх flaky-файлов и починка до срока

Kind: pr · Epic: worfy-dev-speed · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

PR 1 этого Ticket-а (#2403) отправил в Quarantine четыре flaky e2e test-а на macOS. PR 2 исправляет то, у чего
причина видна в log-ах CI. Первое — оба test-а evidence-capture: после `BrowserWindow.destroy()` в сценарии main
выходил с кодом 70 из-за `TypeError: Object has been destroyed at BrowserWindow.visibilityChanged`. Второе —
`wave-gate-merge.test.sh` на Windows: при гонке двух проверок mkdir токена перехвата дал `EPERM`, и проверка упала с
ошибкой (job 141248674169).

- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)

## 2. wave-gate уступает при EPERM, только когда токен есть

Code: `harness/bin/wave-gate:324-336` · key lines: 324, 331, 332, 336

```js
            if (e.code !== "EEXIST" && e.code !== "EPERM") throw e
            let tokenStat = null
            try {
                tokenStat = fs.statSync(token)
            } catch {}
            // EPERM and no token: no other check holds it. The next attempt looks again; EPERM every time ends in
            // the error after the attempts, with its message.
            if (tokenStat === null && e.code === "EPERM") {
                refused = e.message
                continue
            }
            const old = tokenStat !== null && (Date.now() - tokenStat.mtimeMs) / 1000 > TAKEOVER_STALE_S
            if (!old) fail(`another wave-gate check is taking over ${file} at the same moment`)
```

- Что делает: `EPERM` при mkdir токена `<pid file>.takeover` разбирается по тому, есть ли токен. Токен есть — это
  то же, что `EEXIST`: свежий токен — exit 1 с «another wave-gate check is taking over», старый — удалить и
  попробовать снова. Токена нет — попытка повторяется. `EPERM` на всех пяти попытках кончается ошибкой «could not
  create <pid file>» с текстом `EPERM` (`:383`).
- Почему здесь: Orchestrator назвал `harness/bin/wave-gate:316-320` и попросил исправить. В Windows-log-е упала
  именно эта строка mkdir. Ветку без токена потребовал review PR #2405 (round 1): иначе при постоянном `EPERM`
  каждая проверка называла бы перехват, которого нет.
- Без него: на Windows одна из двух проверок, начавших одновременно, иногда кончается стеком `Error: EPERM` вместо
  понятного отказа. Shell test проходит только на retry CI.
- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)
- Риски и пробелы test-ов: условие не ограничено win32 (почему — в «Итог»). То, что Windows даёт именно `EPERM` на
  папке, которую удаляют, — гипотеза по одному log-у. Test подставляет `EPERM`, а не воспроизводит гонку.

## 3. Test подставляет EPERM

Code: `harness/bin/tests/fixtures/takeover-eperm.cjs:4-16` · key lines: 7, 9

```js
const fs = require("fs")
const real = fs.mkdirSync
fs.mkdirSync = function mkdirSync(target, ...rest) {
    if (String(target).endsWith(".takeover")) {
        const error = new Error(`EPERM: operation not permitted, mkdir '${target}'`)
        error.code = "EPERM"
        error.errno = -1
        error.syscall = "mkdir"
        error.path = String(target)
        throw error
    }
    return real.call(this, target, ...rest)
}
```

- Что делает: preload через `NODE_OPTIONS --require` подменяет `fs.mkdirSync` только для путей на `.takeover`.
  Новый случай `wave-gate-merge.test.sh` ждёт exit 1, сообщение, отсутствие строки `Error:`, ни одного запуска gate и
  нетронутый pid-файл.
- Почему здесь: Orchestrator просил test без опоры на тайминг Windows. Preload через `NODE_OPTIONS` уже есть в
  `evidence-check.test.sh` (`fixtures/fake-hostname.cjs`).
- Без него: исправление ничем не держится на Linux и macOS, а на Windows его проверяет только редкая гонка.
- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)
- Риски и пробелы test-ов: два случая — `EPERM` при токене и `EPERM` без токена. Первый красный до исправления
  («passed 58, failed 1»), второй красный на первой версии исправления («passed 59, failed 1»); сейчас 60 из 60.

## 4. Окно уничтожается без listener-а Electron

Code: `test/e2e/evidence-capture.spec.ts:62-77` · key lines: 70, 71, 75

```ts
async function destroyFirstWindow(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    if (window === undefined) return 0
    const emitter = window as unknown as NodeJS.EventEmitter
    let removed = 0
    for (const event of emitter.eventNames()) {
      for (const listener of emitter.listeners(event)) {
        if ((listener as { name?: string }).name !== 'visibilityChanged') continue
        emitter.removeListener(event, listener as (...args: unknown[]) => void)
        removed += 1
      }
    }
    window.destroy()
    return removed
  })
```

- Что делает: перед `destroy()` снимает с первого окна app все listener-ы с именем `visibilityChanged` и
  возвращает, сколько снято. Оба test-а recordClip с исчезнувшим окном зовут эту функцию, а их записи Quarantine
  удалены.
- Почему здесь: текст падения называет `BrowserWindow.visibilityChanged` из `node:electron/js2c/browser_init`. Своих
  listener-ов на show, hide, minimize, maximize и restore в `src/main` нет.
- Без него: событие окна, пришедшее после `destroy()`, роняет main с кодом 70, и test краснеет на проверке «an
  uncaught exception of main ended the app».
- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)
- Риски и пробелы test-ов: локально e2e не запускался. Доказательство — `macos-e2e` на CI этого PR. Случай «a frame
  of the sheet that cannot be taken» ждёт `removed > 0`, так что переименование listener-а в Electron станет
  красным test-ом.

## 5. Что сознательно не меняли

Записи двух test-ов autopilot-faults остаются: почему журнал пропадает сразу после SIGKILL, не установлено.
`src/main/integrations/auth/oauth.ts` тоже уничтожает показанное окно; его исправление — worfy-polish 184, заведённый в
этом PR.

## 6. Как проверено

`HOME=<mktemp> bash harness/bin/tests/wave-gate-merge.test.sh`: до исправления exit 1, после — exit 0.
`plugin-neutral.test.sh` — exit 0. `pnpm test -- test/unit/quarantine.test.ts`, `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему исправление wave-gate не проверено подменой платформы на win32?
   - Ответ: подмена `process.platform` переключила бы `e2e-lock.cjs` на чтение времени старта процесса через Windows.
     Поэтому условие сделано общим, а test подставляет только сам `EPERM`.
   - Строки: `harness/bin/wave-gate:324-336`
2. Что увидит CI, если Electron переименует свой listener?
   - Ответ: снято будет 0 listener-ов, и случай «a frame of the sheet that cannot be taken» упадёт на проверке
     `removed > 0`, а не будет снова flaky.
   - Строки: `test/e2e/evidence-capture.spec.ts:62-77`
