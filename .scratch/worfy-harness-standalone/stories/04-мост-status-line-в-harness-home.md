# Code story — worfy-harness-standalone 04: Мост status line в Harness home

Kind: pr · Epic: worfy-harness-standalone · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

`statusLine` Claude Code, который пишет worfy, запускал мост внутри приложения:
`<app>/Contents/Resources/statusline-bridge.sh '<команда пользователя>'`. После удаления приложения файла нет, и status
line терминала ломается. Этот Ticket кладёт мост в Harness home и направляет `statusLine` туда.

- Требование: [Что происходит](../issues/04-мост-status-line-в-harness-home.md#что-происходит)

## 2. Путь моста — Harness home, источник — Resources приложения

Code: `src/main/ipc/first-run.ts:197-198` · key lines: 197, 198

```ts
const limitsBridge = (): string | null => (app.isPackaged ? bridgeFile(process.platform, harnessHome()) : null)
const limitsBridgeSource = (): string | null => (app.isPackaged ? process.resourcesPath : null)
```

- Что делает: строка «Limits from terminal» и «Set up…» считают мостом файл в Harness home, а `Resources` приложения —
  только местом, откуда его копируют. Так же устроен `planOptions()` формы переноса в `src/main/ipc/harness-migration.ts`
  (`bridgeScript` и `bridgeSource`).
- Почему здесь: эти две функции — единственное место, где строится путь моста; самих файлов в «Где в коде» нет, путь
  моста (`src/main/harness/status-line.ts`) — есть.
- Без него: всё остальное оставалось бы как было: `statusLine` по-прежнему указывал бы внутрь приложения.
- Требование: [Что строить](../issues/04-мост-status-line-в-harness-home.md#что-строить), пункт 1
- Риски и пробелы test-ов: сам wiring не покрыт test-ом (он читает `app.isPackaged` Electron); test-ы передают те же
  значения руками.

## 3. Копия моста в Harness home

Code: `src/main/harness/status-line.ts:58-77` · key lines: 59, 63, 67, 68

```ts
export function placeBridge(source: string, home: string): void {
  const files = [BRIDGE_ENTRY, BRIDGE_SCRIPT].map((name) => ({ name, bytes: readFileSync(join(source, name)) }))
  mkdirSync(home, { recursive: true })
  for (const { name, bytes } of files) {
    const target = join(home, name)
    if (bytesOf(target)?.equals(bytes) === true) continue
    const tmp = join(home, `.${name}.${process.pid}`)
    try {
      writeFileSync(tmp, bytes)
      chmodSync(tmp, 0o755)
      renameSync(tmp, target)
    } catch (error) {
      try {
        unlinkSync(tmp)
      } catch {
        // Not written, or renamed already.
      }
      throw error
    }
  }
```

- Что делает: читает оба файла моста (sh-вход и Node-скрипт) до первой записи, кладёт их в Harness home исполняемыми
  через временный файл и rename; копию с теми же байтами не трогает.
- Почему здесь: путь моста — в `status-line.ts` по «Где в коде»; почему rename, а не прямая запись, — status line
  Claude Code может запустить мост в ту же секунду, и он не должен прочесть половину файла (тот же приём в
  `writeLimits` самого моста).
- Без него: `statusLine` указывал бы на файл, которого в Harness home нет.
- Требование: [Что строить](../issues/04-мост-status-line-в-harness-home.md#что-строить), пункт 1
- Риски и пробелы test-ов: на Windows rename поверх файла, который в этот момент держит запущенный node, может
  получить отказ — тогда действие падает с ошибкой и ничего не пишет в `settings.json`; test-а на это нет.

## 4. Строка «Limits from terminal» видит мост в Harness home

Code: `src/main/harness/status-line.ts:232-250` · key lines: 233, 234, 235, 245, 246, 247

```ts
  const found = current === null ? null : bridgeOf(current)
  const ours = bridge !== null && found !== null && samePath(platform, found.bridge, bridge)
  const placed = bridge !== null && exists(bridge)
  if (ours && placed) return { kind: 'bridged', command: current ?? '' }
  const detail =
    current === null
      ? 'no statusLine in settings.json'
      : found === null
        ? 'statusLine does not run the worfy bridge'
        : ours
          ? `statusLine runs ${bridge}, which is missing`
          : 'statusLine runs a bridge other than the one in the Harness home'
  if (bridge === null) return { kind: 'unavailable', detail, reason: 'A development build has no bridge of its own: the installed worfy offers it', current }
  if (!placed) {
    const from = source === null ? null : bridgeFile(platform, source)
    if (from === null || !exists(from)) return { kind: 'unavailable', detail, reason: `This build has no ${from ?? bridge}`, current }
  }
  return { kind: 'offer', detail, current, command: withBridge(platform, bridge, current) }
}
```

- Что делает: OK — только когда `statusLine` запускает мост в Harness home и его файл на месте. Мост внутри приложения
  или пропавший файл — предложение «Set up…», если мост можно скопировать из приложения.
- Почему здесь: `checks.ts` и «Set up…» читают одно состояние отсюда; строка названа в «Что строить», пункт 4.
- Без него: строка звала бы OK мост внутри приложения, который сломается после его удаления, или мост, чей файл уже
  пропал.
- Требование: [Что строить](../issues/04-мост-status-line-в-harness-home.md#что-строить), пункт 4
- Риски и пробелы test-ов: строка есть только на Windows (`windows: true`); на macOS путь меняет форма переноса.

## 5. Форма переноса предлагает переписать мост внутри приложения

Code: `src/main/harness/migrate/plan.ts:436-447` · key lines: 439, 440, 444

```ts
    if (found !== null) {
      const bridge = options.bridgeScript
      // The bridge in the Harness home, or the app's copy the move puts there.
      const sourceDir = options.bridgeSource ?? null
      const source = sourceDir === null ? null : bridgeFile(platform, sourceDir)
      const reason =
        bridge === null
          ? 'a development build: it has no status line bridge of its own'
          : existsSync(bridge) || (source !== null && existsSync(source))
            ? null
            : `this build has no ${source ?? bridge}`
      const command = bridge === null ? null : bridgeCommand(platform, bridge, found.rest)
```

- Что делает: мост внутри приложения теперь «мост другой сборки» (его путь не совпадает с мостом в Harness home), и
  строка status line предлагается, когда мост в Harness home уже есть или его можно скопировать из `Resources`.
  Команда без моста (`found === null`) строки не получает.
- Почему здесь: `plan.ts` назван в «Где в коде» как место переноса пути.
- Без него: на машине, где моста в Harness home ещё нет, строка была бы только «Keep» с пометкой «this build has no …».
- Требование: [Что строить](../issues/04-мост-status-line-в-harness-home.md#что-строить), пункт 3
- Риски и пробелы test-ов: проверяется наличие только файла этой платформы; второго файла может не быть — тогда шаг
  `settings` падает, и перенос откатывается через restore.

## 6. Перенос кладёт мост перед тем, как переписать путь

Code: `src/main/harness/migrate/apply.ts:422-428` · key lines: 425, 426

```ts
    await step('settings', () => {
      // The bridge goes into the Harness home before the status line names it (worfy-harness-standalone
      // ticket 04). A restore after a later failure leaves the copy: nothing runs it then.
      const bridgeSource = options.bridgeSource ?? null
      if (actions.statusLine !== null && bridgeSource !== null) placeBridge(bridgeSource, harnessHome)
      if (writeSettings(claudeHome, actions, () => touching('settings.json'))) left('settings.json')
    })
```

- Что делает: когда выбрана строка status line, мост копируется в Harness home до записи `settings.json`. «Set up…»
  делает то же самое в `src/main/first-run/actions.ts` перед `writeStatusLine`.
- Почему здесь: `apply.ts` назван в «Где в коде»; почему копия остаётся после отката — не записано.
- Без него: `settings.json` указывал бы на мост, которого нет.
- Требование: [Что строить](../issues/04-мост-status-line-в-harness-home.md#что-строить), пункты 1 и 3
- Риски и пробелы test-ов: откат после сбоя на поздних шагах не удаляет копию моста; test-а на это нет.

## 7. Что сознательно не меняли

- Installer Harness-а (`src/main/harness/install.ts`) мост не кладёт и не обновляет: файла нет в «Где в коде». После
  Update приложения с новой версией моста копия в Harness home остаётся прежней до следующего «Set up…» или переноса.
- Приложение по-прежнему везёт оба файла в `Resources` (`electron-builder.yml`): это источник копии, и `statusLine`
  прежних сборок указывает туда, пока форма переноса его не перепишет.

## 8. Как проверено

- До кода: `node scripts/vitest-electron.mjs test/unit/statusline-harness-home.test.ts test/contract/statusline-bridge.test.ts test/contract/harness-migrate.test.ts`
  — exit 1, 10 красных test-ов. После — exit 0.
- Все unit и contract test-ы модулей, которые правит PR (47 файлов) — exit 0; `pnpm typecheck` — exit 0; `pnpm lint`
  (с `check-personal` и `evidence-check --changed`) — exit 0.
- Мутанты, все красные: «bridged» без проверки файла; `placeBridge` без пропуска одинаковой копии; без `chmod 0o755`;
  строка переноса без источника; перенос без `placeBridge`; «Set up…» без `placeBridge`.

## Проверить себя

1. Почему строка «Limits from terminal» снова предлагает «Set up…», хотя `statusLine` уже указывает на мост в Harness
   home?
   - Ответ: OK требует и совпадения пути, и файла на месте; пропавший файл даёт предложение, пока мост можно
     скопировать из приложения.
   - Строки: `src/main/harness/status-line.ts:233-235`
2. Что случится, если в `Resources` есть sh-вход, но нет Node-скрипта?
   - Ответ: `placeBridge` читает оба файла до первой записи и бросает ошибку, ничего не записав.
   - Строки: `src/main/harness/status-line.ts:59-60`
3. Почему форма переноса не трогает `statusLine` с командой пользователя без моста?
   - Ответ: строка status line строится только при `found !== null`, то есть когда команда запускает мост.
   - Строки: `src/main/harness/migrate/plan.ts:436-447`
