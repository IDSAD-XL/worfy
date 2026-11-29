# Code story — worfy-dev-speed 09: Quarantine четырёх flaky-файлов и починка до срока

Kind: pr · Epic: worfy-dev-speed · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

PR 1 этого Ticket-а (#2403) отправил в Quarantine четыре flaky e2e test-а на macOS. PR 2 исправляет то, у чего
причина видна в log-ах CI. Первое — оба test-а evidence-capture: после `BrowserWindow.destroy()` в сценарии main
выходил с кодом 70 из-за `TypeError: Object has been destroyed at BrowserWindow.visibilityChanged`. Второе —
`wave-gate-merge.test.sh` на Windows: при гонке двух проверок mkdir токена перехвата дал `EPERM`, и проверка упала с
ошибкой (job 141248674169).

- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)

## 2. wave-gate уступает и при EPERM

Code: `harness/bin/wave-gate:316-322` · key lines: 322

```js
        const token = `${file}.takeover`
        try {
            fs.mkdirSync(token)
        } catch (e) {
            // On Windows a folder another check is removing at this moment stays "delete pending", and mkdir of
            // its name fails with EPERM, not EEXIST: that check is taking the file over too.
            if (e.code !== "EEXIST" && e.code !== "EPERM") throw e
```

- Что делает: если mkdir токена `<pid file>.takeover` отказал с `EPERM`, это значит то же, что `EEXIST`: другая
  проверка перехватывает pid-файл. Дальше всё идёт по прежнему пути: свежий токен — exit 1 с «another wave-gate check
  is taking over», старый — удалить и попробовать снова.
- Почему здесь: Orchestrator назвал `harness/bin/wave-gate:316-320` и попросил исправить. В Windows-log-е упала
  именно эта строка mkdir.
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
- Риски и пробелы test-ов: до исправления случай красный (exit 1, «passed 58, failed 1»), после — зелёный (59 из 59).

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
`src/main/integrations/auth/oauth.ts` тоже уничтожает окно, но его не трогали — это вне Ticket-а.

## 6. Как проверено

`HOME=<mktemp> bash harness/bin/tests/wave-gate-merge.test.sh`: до исправления exit 1, после — exit 0.
`plugin-neutral.test.sh` — exit 0. `pnpm test -- test/unit/quarantine.test.ts`, `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему исправление wave-gate не проверено подменой платформы на win32?
   - Ответ: подмена `process.platform` переключила бы `e2e-lock.cjs` на чтение времени старта процесса через Windows.
     Поэтому условие сделано общим, а test подставляет только сам `EPERM`.
   - Строки: `harness/bin/wave-gate:322`
2. Что увидит CI, если Electron переименует свой listener?
   - Ответ: снято будет 0 listener-ов, и случай «a frame of the sheet that cannot be taken» упадёт на проверке
     `removed > 0`, а не будет снова flaky.
   - Строки: `test/e2e/evidence-capture.spec.ts:62-77`
