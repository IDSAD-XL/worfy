# Code story — worfy-harness-standalone 04: Мост status line в Harness home

Kind: pr · Epic: worfy-harness-standalone · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

`statusLine` Claude Code, который пишет worfy, запускал мост внутри приложения:
`<app>/Contents/Resources/statusline-bridge.sh '<команда пользователя>'`. После удаления приложения файла нет, и status
line терминала ломается. Этот Ticket кладёт мост в Harness home и направляет `statusLine` туда.

- Требование: [Что происходит](../issues/04-мост-status-line-в-harness-home.md#что-происходит)

## 2. Путь моста — Harness home, источник — Resources приложения

Code: `src/main/harness/status-line-app.ts:15-22` · key lines: 18, 19

```ts
export function limitsBridgeDeps(): { settingsFile: string; bridge: string | null; source: string | null; platform: NodeJS.Platform } {
  return {
    settingsFile: join(claudeHome(), 'settings.json'),
    bridge: app.isPackaged ? bridgeFile(process.platform, harnessHome()) : null,
    source: app.isPackaged ? process.resourcesPath : null,
    platform: process.platform,
  }
}
```

- Что делает: строка «Limits from terminal», «Set up…» и обновление при старте считают мостом файл в Harness home, а
  `Resources` приложения — только местом, откуда его копируют. Так же устроен `planOptions()` формы переноса в
  `src/main/ipc/harness-migration.ts` (`bridgeScript` и `bridgeSource`).
- Почему здесь: отдельный модуль без побочных действий при импорте — review, раунд 2: `src/main/index.ts` импортирует
  его до `setBuildKind`, а статический импорт `src/main/ipc/first-run.ts` в `pnpm dev` читал бы папку данных
  Stable-копии. Сам `src/main/ipc/first-run.ts` берёт путь отсюда. В «Где в коде» этих файлов нет, путь моста
  (`src/main/harness/status-line.ts`) — есть.
- Без него: всё остальное оставалось бы как было: `statusLine` по-прежнему указывал бы внутрь приложения.
- Требование: [Что строить](../issues/04-мост-status-line-в-harness-home.md#что-строить), пункт 1
- Риски и пробелы test-ов: contract test в `test/contract/harness-migrate.test.ts` вызывает настоящие `planOptions()` и
  `limitsBridgeDeps()` с mock-ом `electron` (`isPackaged: true`) и подменённым `process.resourcesPath`;
  `test/contract/main-status-line-wiring.test.ts` проверяет вызов при старте и порядок загрузки `ipc/first-run`. Что
  `src/main/ipc/first-run.ts` передаёт строке и действию именно `limitsBridgeDeps()`, test не проверяет.

## 3. Копия моста в Harness home

Code: `src/main/harness/status-line.ts:60-82` · key lines: 61, 66, 70, 71

```ts
export function placeBridge(source: string, home: string): number {
  const files = [BRIDGE_ENTRY, BRIDGE_SCRIPT].map((name) => ({ name, bytes: readFileSync(join(source, name)) }))
  mkdirSync(home, { recursive: true })
  let written = 0
  for (const { name, bytes } of files) {
    const target = join(home, name)
    if (bytesOf(target)?.equals(bytes) === true) continue
    const tmp = join(home, `.${name}.${process.pid}`)
    try {
      writeFileSync(tmp, bytes)
      chmodSync(tmp, 0o755)
      renameSync(tmp, target)
      written += 1
    } catch (error) {
      try {
        unlinkSync(tmp)
      } catch {
        // Not written, or renamed already.
      }
      throw error
    }
  }
  return written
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

## 4. Копия в Harness home догоняет приложение после Update

Code: `src/main/harness/status-line.ts:104-113` · key lines: 105, 108, 109

```ts
export function refreshBridge({ platform, settingsFile, bridge, source }: RefreshBridgeOptions): boolean {
  if (bridge === null || source === null) return false
  try {
    const found = bridgeOf(statusLineCommandOf(readFileSync(settingsFile, 'utf8')) ?? '')
    if (found === null || !samePath(platform, found.bridge, bridge) || bytesOf(bridge) === null) return false
    return placeBridge(source, (platform === 'win32' ? win32 : posix).dirname(bridge)) > 0
  } catch {
    return false
  }
}
```

- Что делает: при старте packaged-сборки (`refreshLimitsBridge()` в `src/main/harness/status-line-app.ts`, вызов в
  `src/main/index.ts`) копия моста, которую запускает `statusLine` пользователя, заменяется копией из `Resources`, если
  её байты отличаются. Чужой `statusLine` и мост внутри приложения не трогаются, новая копия не создаётся, ошибка не
  валит старт. Файлы заменяются по одному: сбой между ними оставит новый `.sh` со старым `.mjs` — `.sh` принимает от
  `.mjs` только `written`, иначе пишет Limits через jq, а следующий старт докопирует `.mjs`.
- Почему здесь: review, раунд 1 — без этого копия в Harness home навсегда оставалась бы от сборки, которая её положила;
  место (старт или installer) review оставил на выбор, выбран старт: он бывает после каждого Update.
- Без него: исправление моста в новой сборке не доходило бы до пользователей, у которых мост уже в Harness home.
- Требование: [Что строить](../issues/04-мост-status-line-в-harness-home.md#что-строить), пункт 1
- Риски и пробелы test-ов: между Update и стартом новой сборки работает старая копия; на Windows запущенный в этот
  момент node может не дать заменить файл — тогда копия обновится при следующем старте.

## 5. Строка «Limits from terminal» видит мост в Harness home

Code: `src/main/harness/status-line.ts:267-285` · key lines: 268, 269, 270, 280, 281, 282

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

## 6. Форма переноса предлагает переписать мост внутри приложения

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

## 7. Перенос кладёт мост перед тем, как переписать путь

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

## 8. Что сознательно не меняли

- Installer Harness-а (`src/main/harness/install.ts`) мост не кладёт и не обновляет: копию после Update обновляет старт
  packaged-сборки (шаг 4).
- Приложение по-прежнему везёт оба файла в `Resources` (`electron-builder.yml`): это источник копии, и `statusLine`
  прежних сборок указывает туда, пока форма переноса его не перепишет.

## 9. Как проверено

- До кода: `node scripts/vitest-electron.mjs test/unit/statusline-harness-home.test.ts test/contract/statusline-bridge.test.ts test/contract/harness-migrate.test.ts`
  — exit 1, 10 красных test-ов. После — exit 0.
- Review, раунд 1: test-ы `refreshBridge`, текста «already runs the bridge in the Harness home» и wiring-а IPC до кода —
  exit 1, 6 красных; после — exit 0.
- Все unit и contract test-ы модулей, которые правит PR — exit 0; `pnpm typecheck` — exit 0; `pnpm lint`
  (с `check-personal` и `evidence-check --changed`) — exit 0.
- Мутанты, все красные: «bridged» без проверки файла; `placeBridge` без пропуска одинаковой копии; без `chmod 0o755`;
  строка переноса без источника; перенос без `placeBridge`; «Set up…» без `placeBridge`. Раунд 1: мост в `Resources` в
  `src/main/ipc/first-run.ts` и в `src/main/ipc/harness-migration.ts`; `source: null` в `checks.ts`; `refreshBridge`
  без сравнения пути; `refreshBridge` без проверки, что копия есть. Раунд 2: без вызова `refreshLimitsBridge()` в
  `src/main/index.ts`; статический `import './ipc/first-run'` в `src/main/index.ts`; «Set up…» без `refreshBridge`.

## Проверить себя

1. Почему строка «Limits from terminal» снова предлагает «Set up…», хотя `statusLine` уже указывает на мост в Harness
   home?
   - Ответ: OK требует и совпадения пути, и файла на месте; пропавший файл даёт предложение, пока мост можно
     скопировать из приложения.
   - Строки: `src/main/harness/status-line.ts:268-270`
2. Что случится, если в `Resources` есть sh-вход, но нет Node-скрипта?
   - Ответ: `placeBridge` читает оба файла до первой записи и бросает ошибку, ничего не записав.
   - Строки: `src/main/harness/status-line.ts:61-62`
3. Почему обновление при старте не создаёт копию моста у пользователя, который её не ставил?
   - Ответ: `refreshBridge` выходит, если `statusLine` не запускает именно мост в Harness home или его файла нет.
   - Строки: `src/main/harness/status-line.ts:107-108`
4. Почему форма переноса не трогает `statusLine` с командой пользователя без моста?
   - Ответ: строка status line строится только при `found !== null`, то есть когда команда запускает мост.
   - Строки: `src/main/harness/migrate/plan.ts:436-447`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Round 3 of worfy-harness-standalone 04 (narrow, the delta 07c1cc67b..dff5c4ca0), two lenses (correctness, tests). Both round-2 findings are fixed: `limitsBridgeDeps` and `refreshLimitsBridge` moved to src/main/harness/status-line-app.ts, which computes no dataRoot() or path at import (its transitive imports — node:path, electron, storage/paths, ./status-line, node:os, src/shared/paths.ts — hold constants, regexes, a zod schema and `let currentBuildKind` only); index.ts imports only that module and calls it after registerIpc (:220); ipc/first-run.ts is lazy again (only `import.meta.glob` in registerIpc and a dynamic import in vendors/claude/account.ts:32). The new test/contract/main-status-line-wiring.test.ts (:100,:106) checks the copy is refreshed once after the IPC handlers are registered and that ipc/first-run is evaluated only after setBuildKind; the mutants «no start-up call» and «static import of ipc/first-run back» are red, the length of the recorded events catches zero or two calls. The round-2 low is closed too: a second «Set up…» brings a stale copy up to the app (statusline-bridge.test.ts, red without refreshBridge); the .sh/.mjs sentence in «Итог» and the story is now exact.
>
> Mutants: tests 3/3 red. Commands (reviewers, head dff5c4ca0): vitest-electron main-status-line-wiring, statusline-harness-home, statusline-bridge, harness-migrate, first-run-windows exit 0 (166 passed, 3 skipped); pnpm typecheck exit 0. Implementer: 51 unit+contract files exit 0 (1598 passed) incl. main-archive-wiring, main-ipc-wiring, startup-failure; pnpm lint exit 0; story-check exit 0.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 271070
