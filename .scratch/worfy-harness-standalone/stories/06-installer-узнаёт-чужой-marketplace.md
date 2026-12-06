# Code story — worfy-harness-standalone 06: Installer приложения узнаёт чужой marketplace `worfy-harness`

Kind: pr · Epic: worfy-harness-standalone · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Installer приложения (`src/main/harness/install.ts`) не проверял, откуда Claude Code ставит marketplace
`worfy-harness`. После Ticket-а 01 (ADR-0122) у того же имени есть второй источник — канал GitHub, а разработчик
ставит Harness и из клона. Версия такого plugin-а — SHA commit-а, не версия сборки. С папкой приложения на месте
installer называл её ошибкой «worfy cannot compare», без папки — «not installed». Install молча запускал
`plugin update` поверх чужого marketplace, а если руками был добавлен только marketplace, — `marketplace add` своей
копии поверх него, в том числе при установке после Update.

- Требование: [Что происходит](../issues/06-installer-узнаёт-чужой-marketplace.md#что-происходит)

## 2. Когда installer читает источник

Code: `src/main/harness/install.ts:865-886` · key lines: 869, 870, 884, 885, 886

```ts
  private async facts(always: boolean): Promise<Facts> {
    const bundled = manifestVersion(this.options.bundledDir)
    const folder = existsSync(this.pluginDir) ? manifestVersion(this.pluginDir) : undefined
    const setAside = folder === undefined ? this.setAside() : null
    const recorded = this.marketplaceRecorded()
    if (folder === undefined && !always && !recorded) {
      return { bundled, folder, entry: null, setAside, dependencies: this.unchecked(), listed: new Set(), foreign: null }
    }
    const list = await this.listed()
    const dependencies = dependenciesOf(this.options.bundledDir).map((id): HarnessDependency => {
      // A dependency named without a marketplace is installed when any marketplace's plugin of that name is.
      const found = marketplaceOf(id) === null ? [...list].find(([listed]) => listed.startsWith(`${id}@`))?.[1] : list.get(id)
      return found === undefined ? { id, status: 'missing', version: null } : { id, status: 'installed', version: found.version }
    })
    const entry = list.get(HARNESS_PLUGIN_ID) ?? null
    const facts: Facts = { bundled, folder, entry, setAside, dependencies, listed: new Set(list.keys()), foreign: null }
    // A build version is worfy's own install; anything else may be a Harness installed by hand. Without the
    // plugin, a marketplace `worfy-harness` Claude Code records may be one added by hand too (`marketplace add`
    // of a clone or of GitHub, the plugin not installed yet): the install would point it at the copy.
    if (entry === null ? !recorded : entry.version !== null && HARNESS_VERSION.test(entry.version)) return facts
    const marketplaces = await this.marketplaces()
    const own = marketplaces.entries?.find(({ name }) => name === HARNESS_MARKETPLACE)
```

- Что делает: `claude plugin marketplace list --json` читается в двух случаях. Первый — `plugin list` показывает
  `worfy@worfy-harness` с версией не вида `<semver>+<SHA>`. Второй — plugin-а нет, а запись Claude Code
  `plugins/known_marketplaces.json` в Claude home называет `worfy-harness` (`marketplaceRecorded`, чтение одного
  файла). `foreignSourceOf` решает, своя ли это папка `<harnessHome>/plugin` или чужой источник
  (`GitHub IDSAD-XL/worfy`, `the folder <путь>`). Без папки приложения и без такой записи состояние по-прежнему не
  запускает `claude`.
- Почему здесь: файл назван в «Где в коде» («проверка источника `worfy-harness`»). Формат ответа
  `marketplace list --json` (`source`, `repo`, `path`) взят из бинаря Claude Code пакета SDK 0.3.332. Второй случай —
  review, раунд 1: без него marketplace, добавленный руками без plugin-а, Install молча переводил на свою копию
  (spec.md, «не перезаписывает молча»). Почему для своей установки список не читается, в Ticket-е не записано: так она
  по-прежнему стоит одну команду (`plugin list`).
- Без него: ручная установка оставалась бы ошибкой «worfy cannot compare» или «not installed», а marketplace,
  добавленный руками, переписывался бы без вопроса.
- Требование: [Что строить](../issues/06-installer-узнаёт-чужой-marketplace.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: marketplace, переведённый на клон без `plugin update` (версия в списке ещё версия
  сборки), не узнаётся. `known_marketplaces.json` читается из `claudeHome()`, а не из `CLAUDE_CONFIG_DIR`, — как и
  всё, что installer читает в Claude home.

## 3. Состояние: installed или not installed — с источником

Code: `src/main/harness/install.ts:1037-1044` · key lines: 1040, 1041, 1042, 1043

```ts
    if (foreign !== null) {
      // Installed by hand: its own dependencies are its own, and Claude Code reports a broken one in `errors`.
      // Only the marketplace added by hand: not installed, with the source the install would replace.
      this.logForeign(foreign, entry)
      if (entry === null) return { kind: 'not-installed', source: foreign }
      if (entry.errors.length > 0) return { kind: 'error', step: 'install', reason: entry.errors.join('\n') }
      return { kind: 'installed', version: entry.version ?? '', enabled: entry.enabled, source: foreign }
    }
```

- Что делает: ручная установка — `installed` с полем `source`, ручной marketplace без plugin-а — `not-installed` с
  `source` (`src/shared/ipc/harness.ts`). В log — одна строка на каждое новое значение («… worfy does not replace it
  without asking»). Ошибку даёт только то, что Claude Code сам называет в `errors`. В `refusal()` (строка 993) plugin
  ручной установки не сравнивается с версией сборки; копия в папке приложения — сравнивается, как раньше.
- Почему здесь: пункт 2 «Что строить» — версия не из сборки не считается сломанной установкой. Что зависимости из
  `plugin.json` сборки к чужому plugin-у не относятся, решено здесь, в Ticket-е не записано.
- Без него: SHA попадал бы в `refusal()` как версия, которую worfy не умеет сравнить, — строка `fail`.
- Требование: [Что строить](../issues/06-installer-узнаёт-чужой-marketplace.md#что-строить), пункт 2
- Риски и пробелы test-ов: `marketplace list`, который не читается (старый Claude Code), оставляет прежнее
  поведение: с папкой — ошибку «cannot compare», но не замену.

## 4. Replace — только после диалога, и выбор в log

Code: `src/main/harness/install.ts:710-716` · key lines: 710, 714, 715

```ts
    const agreed = await confirm(plan)
    if (plan.foreign !== undefined) {
      // The user's choice about a Harness installed by hand goes into the log either way (worfy-harness-standalone ticket 06).
      // A Cancel in the dialog, or an install that does not ask (after an Update), which never replaces it.
      const what = plan.from === null ? `the marketplace ${HARNESS_MARKETPLACE} from ${plan.foreign}` : `${HARNESS_PLUGIN_ID} ${plan.from} from ${plan.foreign}`
      console.info(agreed ? `[harness] replacing ${what} with this build's ${plan.to}: the user chose Replace` : `[harness] kept ${what}: not replaced without the user's consent`)
    }
```

- Что делает: план для ручной установки (строки 1093-1104) — `claude plugin marketplace add <harnessHome>/plugin`
  (Claude Code переводит то же имя на новый источник, ADR-0122, пункт 1), затем `plugin update`, а без plugin-а —
  `plugin install`; копия — если её нет. `plan.foreign` называет источник, и `confirmationText` спрашивает «Replace …
  from <источник> …?», говоря, что Cancel оставляет всё как есть. Любой ответ — строка в log; Cancel ничего не пишет.
- Почему здесь: пункт 1 «Что строить» — не перезаписывать молча, выбор — в log.
- Без него: Install переписал бы marketplace пользователя без вопроса, а log молчал бы о выборе.
- Требование: [Что строить](../issues/06-installer-узнаёт-чужой-marketplace.md#что-строить), пункты 1 и 3
- Риски и пробелы test-ов: что `marketplace add` и `update` настоящего Claude Code заменяют установку из клона,
  проверяет test с бинарём SDK (macOS и Windows); замену установки с GitHub по сети test-ы не делают.

## 5. Установка после Update не трогает ручной marketplace

Code: `src/main/update/harness-after-update.ts:99-116` · key lines: 100, 103, 111, 116

```ts
    const before = await installer.status()
    if (before.state.kind === 'error' && before.state.step === 'plugin list') {
      // Claude Code could not list its plugins: the Harness of this copy is not known to be there, and an
      // install would read the same list first. A failure, with its toast, as the install's own would be.
      outcome = 'failed'
      console.warn(`[update] the Harness of ${record.version} was not installed after the ${record.action}`, before.state)
    } else {
      if (before.state.kind !== 'outdated' && before.state.kind !== 'not-installed') return 'current'
      // A marketplace `worfy-harness` added by hand (worfy-harness-standalone ticket 06) is replaced only
      // through the dialog of an install the user starts: the press of the restart was no consent to that.
      if (before.state.kind === 'not-installed' && before.state.source !== undefined) {
        console.warn(`[update] the Harness of ${record.version} was not installed after the ${record.action}: the marketplace worfy-harness comes from ${before.state.source}, added by hand`)
        return 'kept'
      }
      // No dialog: the press of the restart was the consent (spec R5), except for a plan that would replace a
      // marketplace added by hand meanwhile (`foreign`). An install the version popover or the first-run screen
      // started meanwhile is joined: its answer, its dialog's included, is this one's.
      const result = await installer.install((plan) => Promise.resolve(plan.foreign === undefined))
```

- Что делает: установка Harness новой копии после Update или отката идёт без диалога. Над ручным marketplace она
  ничего не ставит (исход `kept`, строка в log). План с `foreign`, появившимся между чтением состояния и установкой,
  получает «нет». Если Claude Code не смог выдать список plugin-ов (ошибка на шаге `plugin list`), исход — `failed` с
  toast-ом: раньше такой случай уходил в `current` без сообщения (review, раунд 2).
- Почему здесь: review, раунд 1 — `installHarnessAfterUpdate` видел `not-installed` и ставил без диалога. Файла нет
  в «Где в коде».
- Без него: Update молча переводил бы ручной marketplace на копию приложения.
- Требование: [Что строить](../issues/06-installer-узнаёт-чужой-marketplace.md#что-строить), пункт 1
- Риски и пробелы test-ов: случаи проверены fake-installer-ом в `test/contract/update-harness.test.ts`, не
  настоящим installer-ом в песочнице.

## 6. Строка Harness в First run: ok, источник и Replace

Code: `src/main/first-run/checks.ts:810-818` · key lines: 813, 815, 817

```ts
    case 'installed': {
      // Installed by hand from GitHub or a clone (worfy-harness-standalone ticket 06): a commit's SHA is
      // no broken install; keeping it is a choice, and Replace is the other one.
      const version = state.source === undefined ? state.version : `${state.version} from ${state.source}`
      if (!state.enabled) return row('warn', `${version}, disabled`, 'Enable the plugin in Claude Code', 'claude plugin enable worfy@worfy-harness')
      if (state.source === undefined) return row('ok', version)
      const bundled = status.bundledVersion === null ? '' : ` (${status.bundledVersion})`
      return row('ok', version, `Installed outside worfy, so worfy leaves it alone. Keep it as it is, or Replace puts the Harness of this build${bundled} in its place${devRun}`, null, install('Replace'))
    }
```

- Что делает: строка «Harness plugin» ручной установки — `ok`, «<SHA> from GitHub IDSAD-XL/worfy», подсказка с
  обоими путями и кнопка Replace (`harness-install`, тот же installer и его диалог). Ручной marketplace без plugin-а —
  `fail`, «not installed, the marketplace from <источник>», команда установки из него и Replace (строки 819-830).
- Почему здесь: строку Harness строит `harness()` в `src/main/first-run/checks.ts`; в «Где в коде» этого файла нет —
  там `harness-claude.ts` и `harness-row.ts`, которые выбор не показывают. Почему `ok`, а не `warn`, в Ticket-е не
  записано: ручная установка — законный выбор, и `warn` держал бы пункт в Waits после «оставить».
- Без него: строка показывала бы `fail` («error at copy») с кнопкой Retry.
- Требование: [Что строить](../issues/06-installer-узнаёт-чужой-marketplace.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: version chip в footer показывает SHA как версию и источника не называет. Кнопка диалога
  First run — «Confirm», не «Replace».

## 7. Что сознательно не меняли

- Отдельного канала IPC для выбора нет: «заменить» — это `harness.install` / `firstRun.run` с действием
  `harness-install` и диалог согласия, «оставить» — Cancel в нём. `src/main/ipc/harness.ts` не менялся.
- Выбор «оставить» не запоминается: строка остаётся с кнопкой Replace, пока установка ручная.

## 8. Как проверено

- До кода: `node scripts/vitest-electron.mjs test/unit/harness-foreign-marketplace.test.ts test/contract/harness-install.test.ts`
  — exit 1, 10 красных test-ов. После — exit 0.
- Review, раунд 1: test-ы ручного marketplace без plugin-а (песочница и бинарь SDK), записи без `worfy-harness`,
  установки после Update, ссылки на папку копии и ошибки `errors` — после кода exit 0 (133 из 133 в трёх файлах).
- Все unit и contract test-ы модулей, которые правит PR, — exit 0; `pnpm typecheck` и `pnpm lint` — exit 0. Из
  `test/contract/getting-started-state.test.ts` прошла часть про First run; случай с workflow demo-Project-а на этой
  машине зависает и на `src/` origin/main (review, раунд 1).
- Мутанты, все красные. Раунд 0: `refusal()` сравнивает plugin ручной установки; план без `marketplace add`; Keep не
  пишется в log; нет чтения `known_marketplaces.json`; строка `fail` вместо `ok`; своя папка считается чужой. Раунд 1:
  без чтения списка при `entry === null`; `Object.hasOwn(...)` → `true`; без исхода `kept` после Update; согласие
  после Update на любой план; сравнение без realpath; `errors` ручной установки не проверяются. Раунд 2: ветка
  ошибки `plugin list` после Update не срабатывает.
- Review, раунд 2: test «Claude Code cannot list its plugins at the start» в `test/contract/update-harness.test.ts` —
  exit 0 вместе с `update-harness-wiring` и `harness-dependency-cleanup` (63 из 63).

## Проверить себя

1. Почему у пользователя, у которого в `known_marketplaces.json` есть только `claude-plugins-official`, состояние без
   папки приложения не запускает `claude`?
   - Ответ: `marketplaceRecorded` должен найти ключ `worfy-harness`; без него и без папки facts() возвращается до
     `plugin list`.
   - Строки: `src/main/harness/install.ts:869-872`
2. Что делает установка после Update, если marketplace `worfy-harness` добавлен руками и plugin не стоит?
   - Ответ: ничего не ставит, пишет предупреждение в log и возвращает `kept`.
   - Строки: `src/main/update/harness-after-update.ts:109-112`
3. Почему SHA канала GitHub больше не даёт строке Harness ошибку «cannot compare»?
   - Ответ: `refusal()` не берёт версию plugin-а, когда известен чужой источник, а состояние — `installed` с `source`.
   - Строки: `src/main/harness/install.ts:1037-1044`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 3, narrow (delta 103b60107..b6a2f81de). The med finding of round 2 is fixed: `docs/features/harness.md:137` quotes the line `src/main/harness/install.ts:715` writes (`kept … not replaced without the user's consent`). `src/main/update/harness-after-update.ts:100-104` changes one case only: a status `error` at step `plugin list` after an Update now returns `failed` with the toast (`:134`) instead of a silent `current`; the other outcomes go the old way (`:106-127`). The new case in `test/contract/update-harness.test.ts:260-271` checks `failed`, no install, the toast and restart.json marked used.
>
> Rounds 1-2 for the record: a foreign `worfy-harness` marketplace is never replaced silently (First run, Install, after an Update); claude runs without the app folder only when `known_marketplaces.json` names `worfy-harness`; all med mutants red.
>
> Commands on b6a2f81de: vitest on update-harness and update-harness-wiring — exit 0 (25/25); check-feature-docs — exit 0; story-check — exit 0.
>
> Review depth: medium — the ticket
> Review tokens: 126669

Code: `docs/features/harness.md:137-137` · key lines: 137

```md
  Replace` or `kept … not replaced without the user's consent`.
```

Code: `src/main/harness/install.ts:715-715` · key lines: 715

```ts
      console.info(agreed ? `[harness] replacing ${what} with this build's ${plan.to}: the user chose Replace` : `[harness] kept ${what}: not replaced without the user's consent`)
```

Code: `src/main/update/harness-after-update.ts:100-104` · key lines: 100

```ts
    if (before.state.kind === 'error' && before.state.step === 'plugin list') {
      // Claude Code could not list its plugins: the Harness of this copy is not known to be there, and an
      // install would read the same list first. A failure, with its toast, as the install's own would be.
      outcome = 'failed'
      console.warn(`[update] the Harness of ${record.version} was not installed after the ${record.action}`, before.state)
```

Code: `test/contract/update-harness.test.ts:260-271` · key lines: 260

```ts
  it('Claude Code cannot list its plugins at the start: failed with the toast, no install, restart.json taken', async () => {
    await installedBefore(VA)
    const record = restartRecord()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    sb.env.STUB_CLAUDE_FAIL = LIST
    const { install, outcome, onChange } = await startWith(makeBundle(VB), VB)
    expect(outcome).toBe('failed')
    expect(install).not.toHaveBeenCalled()
    expect(readUpdateState(stateFile()).harnessAfterUpdate).toBe('failed')
    expect(onChange).toHaveBeenCalled()
    expectTaken(record)
  })
```
