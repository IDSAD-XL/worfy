# Code story — worfy-accounts 07: Limits по аккаунту — состояние, bridge status line, probe, ledger, ожидания, Plan preset

Kind: pr · Epic: worfy-accounts · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

У Machine было одно состояние Limits Claude — `limits.json` и `statusline-limits.json` в папке данных worfy. Туда
писали `rate_limit_event` любой Session, bridge status line и probe. Со вторым Vendor account окна двух подписок
смешались бы: ожидание Autopilot Project-а на аккаунте «Work» ждало бы сброса чужого окна, а порог Schedule-а мерил бы
чужую долю.

- Требование: [Что происходит](../issues/07-limits-по-аккаунту.md#что-происходит)

## 2. Файл на аккаунт, первый аккаунт — прежние файлы

Code: `src/main/agent/limits.ts:51-64` · key lines: 52, 55, 56, 61, 64

```ts
/** Whether `account` is the first account of a Vendor, or no account is named: either keeps the files of the Machine's one account. */
export const isFirstAccount = (account: string | null | undefined): boolean => account === null || account === undefined || VENDOR_IDS.some((vendor) => firstVendorAccountId(vendor) === account)

/** `account` as a part of a file name; throws for an id the Machine's store would never make (a `/`, a `..`). */
function fileId(account: string): string {
  if (!vendorAccountIdSchema.safeParse(account).success) throw new Error('a Vendor account id names no Limits file')
  return account
}

/** The file of the Limits of `account` in worfy's data folder: limits.json for the first account of a Vendor. */
export const limitsFileOf = (account?: string | null): string => (isFirstAccount(account) ? LIMITS_FILE : `limits-${fileId(account as string)}.json`)

/** The file the status line bridge run from the folder of `account` writes: statusline-limits.json for the first account. */
export const statuslineFileOf = (account?: string | null): string => (isFirstAccount(account) ? STATUSLINE_FILE : `statusline-limits-${fileId(account as string)}.json`)
```

- Что делает: даёт каждому аккаунту свои файлы в папке данных worfy. Первый аккаунт Vendor-а и «аккаунт не назван»
  остаются на прежних файлах. В имя файла идёт только id, прошедший `vendorAccountIdSchema`. `LimitsByAccount` держит
  по `LimitsTracker` на аккаунт над этими файлами.
- Почему здесь: Ticket называет `src/main/agent/limits.ts` и требует состояние «по паре (Vendor, аккаунт)». Прежние
  файлы для первого аккаунта нужны, чтобы Machine с одним аккаунтом ничего не заметила (п. 4 «Что строить»).
- Без него: два аккаунта писали бы в один `limits.json`, и более новое событие одного затирало бы окно другого.
- Требование: [Что строить, п. 1](../issues/07-limits-по-аккаунту.md#что-строить)
- Риски и пробелы test-ов: файлы удалённого из списка аккаунта остаются в папке данных. Их никто не читает, и worfy их
  не удаляет (ADR-0005, Amendment 2026-12-09).

## 3. Событие Session — в аккаунт Project-а, где она идёт

Code: `src/main/agent/limits.ts:486-497` · key lines: 488, 491

```ts
  observe(factory: QueryFactory, accountOf: (cwd: string) => string | null): QueryFactory {
    return async (request) => {
      const limits = this.of(accountOf(request.cwd))
      return observeMessages(await factory(request), (message) => {
        try {
          limits.recordSdkMessage(message)
        } catch (error) {
          console.warn('[limits] could not record an SDK message', error)
        }
      })
    }
  }
```

- Что делает: `rate_limit_event` Session-а записывается в tracker аккаунта, который называет Project её папки.
  Приложение передаёт сюда `appClaudeAccountOfCwd` (`src/main/agent/project-limits.ts`). Папка вне Project-ов идёт в
  первый аккаунт.
- Почему здесь: в запросе запуска Session-а нет env, а аккаунт Session-а ещё не запоминается (Ticket-ы 06 и 08). Папка
  — единственное, что связывает Session с Project-ом сейчас.
- Без него: событие Session-а Project-а на «Work» попало бы в окно первого аккаунта.
- Требование: [Что строить, п. 1](../issues/07-limits-по-аккаунту.md#что-строить)
- Риски и пробелы test-ов: пока Session не идёт в папке аккаунта (Ticket 08), она на деле работает под первым
  аккаунтом, а событие пишется в аккаунт Project-а. Расхождение уйдёт с Ticket-ом 08. Мутант `this.of(null)` ловит
  `test/contract/limits-accounts.test.ts` (красный).

## 4. Ожидание Autopilot читает окно аккаунта Project-а

Code: `src/main/autopilot/limits-wait.ts:193-200` · key lines: 196

```ts
  plan(hit: LimitsHit, farReset = false): ResumePlan {
    const now = this.now()
    this.since ??= now
    const plan = resumeAt({ hit, limits: this.deps.state(this.projectId), now, since: this.since, ...(farReset ? { farReset: 'wait' as const } : {}) })
    this.windowValue = plan.kind === 'at' ? plan.window : null
    this.farValue = plan.kind === 'at' && plan.far === true
    return plan
  }
```

- Что делает: `LimitsWait` знает Project run-а и спрашивает состояние его аккаунта. Так же `windows` и `usage.refresh`
  получают `projectId`. Приложение отвечает через `appProjectLimits` (`src/main/agent/project-limits.ts`), а тот читает
  `vendorAccounts` настроек Project-а через reader Ticket-а 05.
- Почему здесь: Ticket называет `src/main/autopilot/limits-wait.ts`. Решение владельца 9 spec-а Epic-а: ожидания — по
  окну аккаунта Project-а.
- Без него: run Project-а на «Work» ждал бы сброса окна первого аккаунта.
- Требование: [Что строить, п. 3](../issues/07-limits-по-аккаунту.md#что-строить)
- Риски и пробелы test-ов: мутант `this.deps.state()` без `projectId` ловит
  `test/contract/limits-accounts.test.ts:154` (красный). Порог Schedule-ов (`src/main/schedules/limits.ts`), Auto-continue
  Orchestrator-а и проверки Assistant-а идут тем же путём. Их test-ы проверяют только передачу `projectId`.

## 5. Bridge status line пишет файл названного аккаунта

Code: `scripts/statusline-bridge.mjs:224-228` · key lines: 225, 226, 227

```js
export function limitsFileOf(account) {
  if (account === undefined) return LIMITS_FILE
  if (!ACCOUNT_ID.test(account)) return null
  return account.endsWith('-first') ? LIMITS_FILE : `statusline-limits-${account}.json`
}
```

- Что делает: `--worfy-account <id>` сразу после пути скрипта выбирает файл. Не названо или первый аккаунт —
  `statusline-limits.json`. Другой аккаунт — свой файл. Id другой формы — ничего. Вход `.sh` проверяет то же
  правило своим `case`, буквы перечислены по одной, чтобы диапазон `a-z` не захватил заглавные в чужой locale.
- Почему здесь: Ticket называет `scripts/statusline-bridge.mjs`: «команда status line в `settings.json` каждой папки
  называет аккаунт». Скрипт не может импортировать код worfy, поэтому правило id повторено.
- Без него: status line папки «Work» писала бы в файл первого аккаунта.
- Требование: [Что строить, п. 1](../issues/07-limits-по-аккаунту.md#что-строить)
- Риски и пробелы test-ов: оба входа проверяет `test/contract/statusline-bridge.test.ts` (с аккаунтом, первый
  аккаунт, три неверных id). Путь `.sh` через `jq` без `node` с аккаунтом отдельно не проверен.

## 6. Ledger: в окне аккаунта — только папки аккаунта

Code: `src/main/usage/other-projects.ts:129-132` · key lines: 130, 131

```ts
  const sameFolder = (a: string, b: string): boolean => (platform === 'win32' || platform === 'darwin' ? rules.resolve(a).toLowerCase() === rules.resolve(b).toLowerCase() : rules.resolve(a) === rules.resolve(b))
  const wanted = input.homes
  for (const home of wanted === undefined ? homes : homes.filter((each) => wanted.some((other) => sameFolder(each, other)))) {
    const projects = join(home, 'projects')
```

- Что делает: когда вызывающий называет папки (`homes`), проход по другим Project-ам читает только их. `UsageService`
  называет папки аккаунта Project-а (`claudeHomeFolders` с фильтром по аккаунту). Без `homes` читаются все папки, как
  раньше.
- Почему здесь: Ticket называет `src/main/usage/other-projects.ts`: «Limits ledger делит окно аккаунта только на ответы
  его папки».
- Без него: ответы другого аккаунта занижали бы долю недели в окне этого.
- Требование: [Что строить, п. 2](../issues/07-limits-по-аккаунту.md#что-строить)
- Риски и пробелы test-ов: сравнение папок без учёта регистра на macOS и Windows. Случай двух папок проверяет
  `test/contract/usage-other-projects.test.ts`. Usage Assistant-а входит только в окно первого аккаунта.

## 7. Сервис ledger выбирает окно аккаунта Project-а

Code: `src/main/usage/service.ts:286-291` · key lines: 287, 289, 290

```ts
    const first = isFirstAccount(account)
    const homes = (await this.homeFolders()).filter((home) => home.account === (first ? null : account)).map((home) => home.folder)
    return {
      limits: readData<LimitsState>(join(data, limitsFileOf(account)), (value) => limitsStateSchema.safeParse(value)),
      assistant: first ? readData<UsageLedger>(join(data, USAGE_FILE), (value) => usageLedgerSchema.safeParse(value)) : Promise.resolve(null),
      homes,
```

- Что делает: для Project-а берёт файл Limits его аккаунта, папки Claude Code только этого аккаунта и usage
  Assistant-а только для первого аккаунта. Папки Machine с их аккаунтами даёт `homeFolders()`: по умолчанию
  `claudeHomeFolders(env)`, в test-е — опция `homes`. Тот же список уходит в проход по другим Project-ам (`folders`).
- Почему здесь: Ticket называет `src/main/usage/service.ts`. Assistant ходит через первый аккаунт, пока Ticket 09 не даст
  ему свой, поэтому его вызовы не тратят окно другого аккаунта.
- Без него: доля Project-а на «Work» считалась бы по окну первого аккаунта и по чужим Session-ам.
- Требование: [Что строить, п. 2](../issues/07-limits-по-аккаунту.md#что-строить)
- Риски и пробелы test-ов: в test-ах `WORFY_CLAUDE_HOME` даёт одну папку без аккаунта, поэтому две папки задаёт опция
  `homes`. Чтение `vendor-accounts.json` в `claudeHomeFolders` этот test не проходит. `test/contract/usage-service.test.ts`
  («the window of the Project Vendor account») краснеет на трёх мутантах: `filter(() => true)`,
  `limitsFileOf(null)` и Assistant в любом аккаунте.

## 8. Вид Limits: секция на аккаунт

Code: `src/shared/agent/limits.ts:550-553` · key lines: 550, 553

```ts
  if (accounts.length === 0) return single
  // A Vendor with two accounts or more: a section per account, in the Machine's order, where its one section stood. A
  // Vendor account of another Vendor signed out (no windows) still has its section: its label says whose Limits are unknown.
  const withAccounts = new Set(accounts.map((each) => each.vendor))
```

- Что делает: `accounts` в виде Limits есть только у Vendor-а с двумя аккаунтами и больше. Тогда его одна секция
  заменяется секциями аккаунтов с именем `Claude Code · <метка>`. Иначе — прежние секции. E-mail в вид не попадает:
  `LimitsByAccount.view` кладёт только id и метку.
- Почему здесь: решение владельца 9 — «Limits показываются по аккаунтам»; Ticket: «со вторым аккаунтом — строка на
  аккаунт; с одним — как сейчас».
- Без него: панель показывала бы одну секцию Claude Code с окнами первого аккаунта.
- Требование: [Что строить, п. 4](../issues/07-limits-по-аккаунту.md#что-строить)
- Риски и пробелы test-ов: мутант `accounts.length >= 0` ловят `test/unit/limits-meter-accounts.test.tsx` и
  `test/contract/limits-accounts.test.ts` (красные). Вид в живом приложении глазами не проверен.

## 9. Что сознательно не меняли

Terminal AI и Assistant остаются на окне первого аккаунта: их процесс один на Machine, свой аккаунт им даст Ticket 09.
Codex Session пишет окна в первый аккаунт, пока не идёт в `CODEX_HOME` аккаунта (Ticket 08). Auto-continue ручного хода
(`src/main/ipc/auto-continue.ts`) смотрит окна всей Machine. Строка «Limits from terminal» в Health check и форма
миграции Harness смотрят только папку первого аккаунта. Согласие Schedule-ов не тронуто. Бюджет Autopilot (вкл., резерв)
остаётся настройкой Machine: он — доля, а окно берётся у аккаунта Project-а.

## 10. Как проверено

- Сначала красный: `node scripts/vitest-electron.mjs test/contract/limits-accounts.test.ts` до реализации — exit 1
  (модуля `project-limits` не было); после — exit 0, 6 test-ов.
- Unit и contract test-ы затронутых модулей (163 файла, тремя прогонами `node scripts/vitest-electron.mjs`): второй и
  третий — exit 0; первый — все 54 файла отчитались, 1833 test-а зелёные и ни одного красного, но процесс worker-а
  повис в `fs.watch` (`uv_fs_event_start`) после последнего файла, и прогон остановлен.
- Новые unit-тесты `test/unit/limits-accounts.test.ts`, `test/unit/limits-meter-accounts.test.tsx` — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты: `observe` в первый аккаунт — красный 1; `LimitsWait.plan` без `projectId` — красный 1; `limitSections` без
  ветки аккаунтов — красные 3. После review: в `accountWindow` сервиса ledger `filter(() => true)` — красные 2,
  `limitsFileOf(null)` — красный 1, Assistant в любом аккаунте — красный 1.
- Путь `.sh` через `jq` без `node` с `--worfy-account` проверяет `test/contract/statusline-bridge.test.ts` (только папка
  данных test-а; пропускается там, где `jq` нет).

## Проверить себя

1. Почему Machine с одним аккаунтом не замечает изменения в файлах Limits?
   - Ответ: первый аккаунт Vendor-а и «аккаунт не назван» по `isFirstAccount` остаются на `limits.json` и
     `statusline-limits.json`; отдельные файлы получают только другие аккаунты.
   - Строки: `src/main/agent/limits.ts:52`, `src/main/agent/limits.ts:61`
2. Что сделает bridge, если в `--worfy-account` пришло `a@example.com`?
   - Ответ: id не проходит `ACCOUNT_ID`, `limitsFileOf` отвечает null, и скрипт не пишет ни одного файла, а
     пользовательская команда status line всё равно выполняется.
   - Строки: `scripts/statusline-bridge.mjs:226`
3. По какому окну ждёт run Autopilot Project-а на «Work», когда окно первого аккаунта свободно?
   - Ответ: по окну «Work»: `LimitsWait` передаёт `projectId` в `state`, и приложение отвечает состоянием аккаунта,
     который называют настройки Project-а.
   - Строки: `src/main/autopilot/limits-wait.ts:196`

## 11. Что нашёл review и что осталось

> VERIFIED
>
> PR #2833 (worfy-accounts 07), head 85000af76, CI-fix commit by the orchestrator on top of the r2-verified head f22a728ac.
> - CI on f22a728ac was red on one test, test/contract/test-timeout-scale.test.ts:91 (linux-tests 2/4, windows full-suite): test/contract/limits-accounts.test.ts:21 wrote the spawn limit as a bare `20_000`. Fixed by `ms(20_000)` (test/time-scale.ts); no other change. limits-accounts and test-timeout-scale: 13 passed, exit 0.
>
> Review depth: medium — ticket default (one-line CI fix)
> Review tokens: not measured

Code: `test/contract/test-timeout-scale.test.ts:91-91` · key lines: 91

```ts
  it('no file under test/ and no configuration of the run writes a limit as a bare number', () => {
```

Code: `test/contract/limits-accounts.test.ts:21-21` · key lines: 21

```ts
const MJS = join(__dirname, '..', '..', 'scripts', 'statusline-bridge.mjs')
```
