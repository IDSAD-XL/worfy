# Code story — worfy-harness-standalone 06: Installer приложения узнаёт чужой marketplace `worfy-harness`

Kind: pr · Epic: worfy-harness-standalone · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Installer приложения (`src/main/harness/install.ts`) не проверял, откуда Claude Code ставит marketplace
`worfy-harness`. После Ticket-а 01 (ADR-0122) у того же имени есть второй источник — канал GitHub, а разработчик
ставит Harness и из клона. Версия такого plugin-а — SHA commit-а, не версия сборки. С папкой приложения на месте
installer называл её ошибкой «worfy cannot compare», без папки — «not installed», а Install молча гнал
`plugin update` поверх чужого marketplace.

- Требование: [Что происходит](../issues/06-installer-узнаёт-чужой-marketplace.md#что-происходит)

## 2. Чтение источника, только когда версия — не версия сборки

Code: `src/main/harness/install.ts:852-870` · key lines: 856, 867, 868, 869, 870

```ts
  private async facts(always: boolean): Promise<Facts> {
    const bundled = manifestVersion(this.options.bundledDir)
    const folder = existsSync(this.pluginDir) ? manifestVersion(this.pluginDir) : undefined
    const setAside = folder === undefined ? this.setAside() : null
    if (folder === undefined && !always && !this.marketplaceRecorded()) {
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
    // A build version is worfy's own install; anything else may be a Harness installed by hand.
    if (entry === null || (entry.version !== null && HARNESS_VERSION.test(entry.version))) return facts
    const marketplaces = await this.marketplaces()
    const own = marketplaces.entries?.find(({ name }) => name === HARNESS_MARKETPLACE)
```

- Что делает: когда `plugin list` показывает `worfy@worfy-harness` с версией не вида `<semver>+<SHA>`, installer
  читает `claude plugin marketplace list --json` и через `foreignSourceOf` решает, своя ли это папка
  `<harnessHome>/plugin` или чужой источник (`GitHub IDSAD-XL/worfy`, `the folder <путь>`). Без папки приложения
  состояние запускает `claude` только тогда, когда запись Claude Code `plugins/known_marketplaces.json` в Claude home
  называет `worfy-harness` — чтение одного файла, без команды.
- Почему здесь: файл назван в «Где в коде» («проверка источника `worfy-harness`»). Формат ответа
  `marketplace list --json` (`source`, `repo`, `path`) взят из бинаря Claude Code пакета SDK 0.3.332; почему условие —
  версия, а не каждое чтение, не записано в Ticket-е: так состояние своей установки по-прежнему стоит одну команду
  (`plugin list`), и test-ы других модулей с точным списком команд не меняются.
- Без него: Harness с GitHub или из клона оставался бы ошибкой «worfy cannot compare» или «not installed», а у
  человека с каналом GitHub без папки приложения строка не узнала бы о нём.
- Требование: [Что строить](../issues/06-installer-узнаёт-чужой-marketplace.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: marketplace, переведённый на клон без `plugin update` (версия в списке ещё версия
  сборки), не узнаётся: такой plugin installer обновит из клона. Сломанный или непрочитанный
  `known_marketplaces.json` — прежнее поведение, «not installed» без команд; test-а на сломанный файл нет.

## 3. Состояние — installed с источником, не сломанная установка

Code: `src/main/harness/install.ts:1018-1023` · key lines: 1020, 1021, 1022

```ts
    if (entry !== null && foreign !== null) {
      // Installed by hand: its own dependencies are its own, and Claude Code reports a broken one in `errors`.
      this.logForeign(foreign, entry.version)
      if (entry.errors.length > 0) return { kind: 'error', step: 'install', reason: entry.errors.join('\n') }
      return { kind: 'installed', version: entry.version ?? '', enabled: entry.enabled, source: foreign }
    }
```

- Что делает: Harness, поставленный руками, — `installed` с полем `source` (`src/shared/ipc/harness.ts`); в log одна
  строка «Claude Code installs worfy@worfy-harness <SHA> from <источник>, not from worfy's copy … worfy does not
  replace it without asking» на каждое новое значение. Ошибку даёт только то, что Claude Code сам называет в
  `errors`. В `refusal()` (строка 977) plugin такой установки не сравнивается с версией сборки; копия в папке
  приложения — сравнивается, как раньше.
- Почему здесь: пункт 2 «Что строить» — версия не из сборки не считается сломанной установкой. Зависимости из
  `plugin.json` сборки к чужому plugin-у не относятся — так решено здесь, в Ticket-е не записано.
- Без него: SHA попадал бы в `refusal()` как версия, которую worfy не умеет сравнить, — строка `fail`.
- Требование: [Что строить](../issues/06-installer-узнаёт-чужой-marketplace.md#что-строить), пункт 2
- Риски и пробелы test-ов: `marketplace list`, который не читается (старый Claude Code), оставляет прежнее
  поведение — ошибку «cannot compare», но не замену; это держит test «a marketplace list worfy cannot read».

## 4. Replace — только после диалога, и выбор в log

Code: `src/main/harness/install.ts:698-703` · key lines: 698, 702

```ts
    const agreed = await confirm(plan)
    if (plan.foreign !== undefined) {
      // The user's choice about a Harness installed by hand goes into the log either way (worfy-harness-standalone ticket 06).
      const what = `${HARNESS_PLUGIN_ID}${plan.from === null ? '' : ` ${plan.from}`} from ${plan.foreign}`
      console.info(agreed ? `[harness] replacing ${what} with this build's ${plan.to}: the user chose Replace` : `[harness] kept ${what}: the user chose not to replace it`)
    }
```

- Что делает: план для такой установки (строки 1072-1076) — `claude plugin marketplace add <harnessHome>/plugin`
  (Claude Code переводит то же имя на новый источник, ADR-0122, пункт 1) и `claude plugin update worfy@worfy-harness
  --scope user`, плюс копия, если её нет. `confirmationText` для `plan.foreign` спрашивает «Replace the worfy Harness
  <SHA> from <источник> with this build's <версия>?» и говорит, что Cancel оставляет установку как есть. Ответ любой
  — строка в log; Cancel ничего не пишет.
- Почему здесь: пункт 1 «Что строить» — не перезаписывать молча, выбор — в log.
- Без него: Install переписал бы marketplace пользователя без вопроса, а log молчал бы о выборе.
- Требование: [Что строить](../issues/06-installer-узнаёт-чужой-marketplace.md#что-строить), пункты 1 и 3
- Риски и пробелы test-ов: что `marketplace add` и `update` настоящего Claude Code заменяют установку из клона,
  проверяет test с бинарём SDK (macOS и Windows); замену установки с GitHub по сети test-ы не делают.

## 5. Строка Harness в First run: ok, источник и Replace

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

- Что делает: строка «Harness plugin» — `ok`, текст «<SHA> from GitHub IDSAD-XL/worfy», подсказка с обоими путями
  (оставить или Replace) и кнопка Replace (`harness-install`, тот же installer и его диалог).
- Почему здесь: строку Harness строит `harness()` в `src/main/first-run/checks.ts`; в «Где в коде» этого файла нет —
  там `harness-claude.ts` (строки «Harness on Claude Code», contract set) и `harness-row.ts` (повторная проверка
  строки), которые выбор не показывают. Почему `ok`, а не `warn`, в Ticket-е не записано: ручная установка — законный
  выбор, и `warn` держал бы пункт в Waits после «оставить».
- Без него: строка показывала бы `fail` («error at copy») с кнопкой Retry.
- Требование: [Что строить](../issues/06-installer-узнаёт-чужой-marketplace.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: version chip в footer (renderer) показывает SHA как версию и источника не называет;
  кнопка там — та же, что для своей установки.

## 6. Что сознательно не меняли

- Отдельного канала IPC для выбора нет: «заменить» — это `harness.install` / `firstRun.run` с действием
  `harness-install` и диалог согласия, «оставить» — Cancel в нём. `src/main/ipc/harness.ts` не менялся.
- Выбор «оставить» не запоминается: строка остаётся `ok` с кнопкой Replace, пока установка ручная.
- Состояние без папки приложения и без записи `worfy-harness` в `known_marketplaces.json` по-прежнему не запускает
  `claude`.

## 7. Как проверено

- До кода: `node scripts/vitest-electron.mjs test/unit/harness-foreign-marketplace.test.ts test/contract/harness-install.test.ts`
  — exit 1, 10 красных test-ов. После — exit 0 (108 из 108, вместе с test-ом бинаря SDK на macOS).
- Все unit и contract test-ы модулей, которые правит PR, — exit 0; `pnpm typecheck` и `pnpm lint` — exit 0. Из
  `test/contract/getting-started-state.test.ts` прошла часть про First run (2 test-а); случай с workflow demo-Project-а
  на этой машине зависал и до своего конца не дошёл.
- Мутанты, все красные: `refusal()` сравнивает plugin ручной установки; план без `marketplace add`; Keep не пишется
  в log; нет чтения `known_marketplaces.json`; строка `fail` вместо `ok`; своя папка считается чужой.

## Проверить себя

1. Почему состояние своей установки (версия вида `0.4.0+abc1234`) не стало стоить второй команды `claude`?
   - Ответ: список marketplace читается, только если версия в `plugin list` не проходит `HARNESS_VERSION`.
   - Строки: `src/main/harness/install.ts:867-868`
2. Что делает Cancel в диалоге для Harness с GitHub?
   - Ответ: пишет в log «kept … the user chose not to replace it» и возвращает `declined` без единой записи.
   - Строки: `src/main/harness/install.ts:698-702`
3. Почему SHA канала GitHub больше не даёт строке Harness ошибку «cannot compare»?
   - Ответ: `refusal()` не берёт версию plugin-а, когда известен чужой источник, а `stateOf` отдаёт `installed` с `source`.
   - Строки: `src/main/harness/install.ts:977-977`
