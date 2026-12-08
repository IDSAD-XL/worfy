# Code story — worfy-accounts 03: Vendor account — модель, хранение, отпечаток входа, метка первого аккаунта, `CONTEXT.md`

Kind: pr · Epic: worfy-accounts · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

worfy знает один вход на Vendor-а: Settings → Vendors показывает вход той папки, что видна в shell. Понятия «второй
аккаунт Claude Code или Codex» нет ни в модели, ни в хранилище, а запись Keychain входа зависит от строки пути папки:
другая строка того же пути — другая запись. Следующим Ticket-ам Epic-а (Settings, аккаунт Project-а, Session) нужна
модель Vendor account и список на Machine.

- Требование: [Что происходит](../issues/03-модель-vendor-account-хранение-context.md#что-происходит)

## 2. Папка — та же строка, без `~` и `/` на конце

Code: `src/shared/vendors/account.ts:54-65` · key lines: 55, 56, 57, 62

```ts
function folderProblem(folder: string): string | null {
  if (folder.startsWith('~')) return 'the folder of a Vendor account is written without ~'
  if (!folder.startsWith('/') && !isWindowsAbsolutePath(folder)) return 'the folder of a Vendor account is an absolute path'
  if (folder.endsWith('/') || folder.endsWith('\\')) return 'the folder of a Vendor account has no / at its end'
  return null
}

/** The folder of an added account: absolute, without `~` and without `/` at its end, kept as the string given. */
export const vendorAccountFolderSchema = z.string().superRefine((folder, context) => {
  const problem = folderProblem(folder)
  if (problem !== null) context.addIssue({ code: 'custom', message: problem })
})
```

- Что делает: отказывает пути с `~`, относительному пути и пути с `/` или `\` на конце; путь POSIX и путь Windows
  (буква диска, UNC) проходят. Схема ничего не меняет в строке: `superRefine`, не `transform`.
- Почему здесь: решение владельца 12 — «Путь — всегда одной строкой: абсолютный, без `~` и `/` на конце»; риск spec-а
  «Keychain по строке пути»: другая строка того же пути — другая запись Keychain.
- Без него: `~/.claude-work` и `/…/.claude-work/` попали бы в список и дали бы при запуске другую запись Keychain —
  аккаунт выглядел бы «не вошёл».
- Требование: [Что строить, п. 1](../issues/03-модель-vendor-account-хранение-context.md#что-строить)
- Риски и пробелы test-ов: путь не нормализуется намеренно (`/a/../a/.claude-work` хранится как есть); существование
  папки не проверяется — это Ticket 04 (Add account).

## 3. Метка уникальна на Machine, второй аккаунт требует метку первого

Code: `src/shared/vendors/account.ts:154-173` · key lines: 162, 164, 165, 169, 170, 172, 173

```ts
export function addVendorAccount(accounts: readonly VendorAccount[], input: NewVendorAccount, made: { id: string; addedAt: string }): VendorAccount[] {
  const label = vendorAccountLabelSchema.parse(input.label)
  const folder = vendorAccountFolderSchema.parse(input.folder)
  const id = vendorAccountIdSchema.parse(made.id)
  const firstId = firstVendorAccountId(input.vendor)
  const first = accounts.find((account) => account.id === firstId) ?? firstVendorAccount(input.vendor)
  let firstLabel: string | null = first.label
  if (firstLabel === null) {
    if (input.firstLabel === undefined) throw new FirstAccountLabelNeededError(input.vendor)
    const given = vendorAccountLabelSchema.parse(input.firstLabel)
    if (sameAccountLabel(given, label)) throw new AccountLabelTakenError(label, firstId)
    const holder = accounts.find((other) => other.id !== firstId && other.label !== null && sameAccountLabel(other.label, given))
    if (holder !== undefined) throw new AccountLabelTakenError(given, holder.id)
    firstLabel = given
  }
  const labelHolder = accounts.find((other) => other.label !== null && sameAccountLabel(other.label, label))
  if (labelHolder !== undefined) throw new AccountLabelTakenError(label, labelHolder.id)
  if (accounts.some((other) => other.id === id)) throw new Error(`a Vendor account ${id} is already on this Machine`)
  const folderHolder = accounts.find((other) => other.folder !== null && accountFolderKey(other.folder) === accountFolderKey(folder))
  if (folderHolder !== undefined) throw new AccountFolderTakenError(folder, folderHolder.id)
```

- Что делает: чистая функция над списком всех аккаунтов Machine. Пока у первого аккаунта Vendor-а нет метки, второй
  без `firstLabel` — отказ `FirstAccountLabelNeededError`; метки сравниваются `sameAccountLabel` (без регистра и
  пробелов по краям, `toLowerCase` без locale) со всеми аккаунтами Machine, обоих Vendor-ов. Папка сравнивается по
  `accountFolderKey`: `.`, `..`, двойные разделители и `//x` сводятся, у пути Windows — без регистра и с `/` как `\`;
  хранится же строка, как её дали. Ошибки `AccountLabelTakenError` и `AccountFolderTakenError` называют в тексте только
  id аккаунта, у которого метка или папка уже есть; метка и путь — поля ошибки, путь домашней папки несёт имя
  пользователя.
- Почему здесь: Ticket называет `src/shared/vendors/` для модели; правило метки первого — решение советника 7, «по
  умолчанию Default» — константа `DEFAULT_FIRST_ACCOUNT_LABEL`, которую подставит интерфейс. Отдельная чистая функция,
  а не код в хранилище, — чтобы правила проверялись unit test-ом без файлов; иная причина не записана.
- Без него: два аккаунта Vendor-а, один без метки, не различить в интерфейсе; две метки «Work» и «work» — тоже;
  `/x/.claude-work` и `/x/./.claude-work` стали бы двумя аккаунтами на одной папке.
- Требование: [Что строить, п. 1 и 3](../issues/03-модель-vendor-account-хранение-context.md#что-строить)
- Риски и пробелы test-ов: уникальность метки — на всю Machine, как сказано в spec-е, поэтому «Work» нельзя дать и
  Claude, и Codex; если владелец решит иначе, меняется одна строка. Rename и Remove — Ticket 04.

## 4. Аккаунт хранит вход — email и организацию, без log-ов

Code: `src/main/vendors/accounts-store.ts:101-108` · key lines: 102, 103, 107, 108

```ts
  setSignIn(id: string, signIn: VendorAccountSignIn | null): VendorAccount {
    const parsed = signIn === null ? null : vendorAccountSignInSchema.safeParse(signIn)
    if (parsed !== null && !parsed.success) throw new Error(`the sign-in of Vendor account ${id} has no e-mail`)
    const checked = parsed === null ? null : parsed.data
    const accounts = this.list()
    if (!accounts.some((account) => account.id === id)) throw new Error(`no Vendor account ${id} on this Machine`)
    const next = accounts.map((account) => (account.id === id ? { ...account, signIn: checked } : account))
    this.save(next)
```

- Что делает: записывает у аккаунта, кем он вошёл: email и организация (у Codex — workspace, `userId` — если Codex
  его отдаёт). Вход без email — отказ; текст ошибки называет только id аккаунта, не email и не организацию.
- Почему здесь: решение советника 6 — список хранит «email и организация»; риск «Личные данные в worfy» — они лежат в
  папке данных worfy, как сейчас их показывает Settings → Vendors, и не попадают в репозиторий.
- Без него: Settings → Vendors (Ticket 04) и сверка входа (Ticket 08) не знали бы, кем аккаунт был подтверждён.
- Требование: [Что строить, п. 1 и 2](../issues/03-модель-vendor-account-хранение-context.md#что-строить)
- Риски и пробелы test-ов: первый аккаунт без метки, но со входом, тоже пишется в файл — его держит test «keeps the
  sign-in of a first account that has no label». Test ловит email в console и stderr во время записи и в текстах ошибок; log-и других
  модулей, которые позже получат запись аккаунта, этим test-ом не покрыты.

## 5. Отпечаток входа для Session — хэш, без email

Code: `src/main/vendors/account.ts:20-23` · key lines: 21, 22

```ts
export function signInFingerprint(vendor: VendorId, identity: SignInIdentity): string {
  const parts = ['worfy-sign-in/1', vendor, identity.email.trim().toLowerCase(), identity.organization?.trim() ?? '']
  return `sha256:${createHash('sha256').update(parts.join('\0')).digest('hex')}`
}
```

- Что делает: sha256 от Vendor-а, email без регистра и пробелов по краям и организации (у Codex — workspace). Один
  email в двух организациях — два отпечатка. `claudeSignInOf` и `codexSignInOf` читают email и организацию из
  `accountInfo()` и `account/read`; схема `signInFingerprintSchema` пропускает только `sha256:` и 64 hex-цифры.
- Почему здесь: решение советника 6 — Session хранит «id аккаунта и отпечаток входа — хэш email и организации, а не
  сам email». Ticket называет `claude/account.ts` и `codex/account.ts` для отпечатка; записывать его у Session будет
  Ticket 06.
- Без него: Session пришлось бы хранить email, чтобы сверить вход перед `resume`.
- Требование: [Что строить, п. 1](../issues/03-модель-vendor-account-хранение-context.md#что-строить)
- Риски и пробелы test-ов: хэш без соли — знающий email может проверить совпадение; spec большего не требует.
  `userId` Codex в отпечаток не входит.

## 6. Хранилище — один файл в папке данных worfy

Code: `src/main/vendors/accounts-store.ts:62-79` · key lines: 64, 67, 77, 78

```ts
  list(): VendorAccount[] {
    const stored = this.stored()
    return VENDOR_IDS.flatMap((vendor) => {
      const first = firstVendorAccount(vendor)
      const ofVendor = stored.filter((account) => account.vendor === vendor)
      return [ofVendor.find((account) => account.id === first.id) ?? first, ...ofVendor.filter((account) => account.id !== first.id)]
    })
  }

  get(id: string): VendorAccount | undefined {
    return this.list().find((account) => account.id === id)
  }

  /** Keeps `accounts`, leaving out a first account nothing is known of yet. */
  private save(accounts: readonly VendorAccount[]): void {
    const known = accounts.filter((account) => account.folder !== null || account.label !== null || account.signIn !== null)
    writeJsonFile(this.file, vendorAccountsFileSchema, { version: 1, accounts: [...known] })
  }
```

- Что делает: `list()` всегда начинает каждого Vendor-а с первого аккаунта — из файла или пустого; чтение ничего не
  пишет. Файл — `<WORFY_DATA_DIR>/vendor-accounts.json` через `writeJsonFile` (временный файл и rename).
- Почему здесь: решение владельца 12 — первый аккаунт есть всегда; spec — список «в папке данных worfy, рядом со
  списком Integration-ов». Функция пути — в модуле хранилища, как `integrationsDir` у Integration-ов.
- Без него: пустой список значил бы «у Vendor-а нет аккаунтов», и Ticket-у Project-а пришлось бы выдумывать первый.
- Требование: [Что строить, п. 2](../issues/03-модель-vendor-account-хранение-context.md#что-строить)
- Риски и пробелы test-ов: файл другой версии `readJsonFile` откладывает в сторону и читает как пустой — как у
  Integration-ов; отдельного test-а на это здесь нет.

## 7. Что сознательно не меняли

Кнопки Add account нет (решение советника 10): канал `vendors.accounts` только читает и он `local`; email и
организацию он отдаёт окну для Settings → Vendors (Ticket 04). `src/main/storage/paths.ts` не тронут. Первый вариант
PR хранил в списке только отпечаток (ошибка брифа); по spec-у список хранит email и организацию, а отпечаток — для
Session.

## 8. Как проверено

- `node scripts/vitest-electron.mjs` по 20 файлам test-ов модулей Ticket-а (включая новые
  `test/unit/vendor-account-model.test.ts` и `test/contract/vendor-accounts-store.test.ts`) — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты: без отказа второму аккаунту без метки первого — красные 2 test-а; отпечаток без организации — красный 1;
  папка с `/` на конце пропускается — красный 1; вход в тексте ошибки `setSignIn` — красный 1; `save()` без
  `signIn !== null` — красный 1; папки сравниваются строкой — красный 1; путь в тексте `AccountFolderTakenError` —
  красный 1.

## Проверить себя

1. Почему схема папки не приводит путь к одной форме (`path.resolve`), а только отказывает?
   - Ответ: запись Keychain строится из строки пути как её передали; нормализация дала бы другую строку и другой вход,
     поэтому строка хранится как есть, а плохие формы отклоняются.
   - Строки: `src/shared/vendors/account.ts:62`
2. Где лежит email аккаунта и где его нет?
   - Ответ: только в `vendor-accounts.json` в папке данных worfy; Session получит лишь отпечаток-хэш, а ошибки
     хранилища называют только id аккаунта.
   - Строки: `src/main/vendors/accounts-store.ts:103`, `src/main/vendors/account.ts:22`
3. Почему у одного email два отпечатка, если организации разные?
   - Ответ: организация (или workspace) входит в хэш — по решению владельца 4 один email в двух организациях — два
     Vendor account.
   - Строки: `src/main/vendors/account.ts:21`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Rebase only (head 9a26bba09 on main, after land 822 found the PR CONFLICTING): git range-diff against the verified head 12eeac626 shows every commit identical except the first, where only the context of the ADR-0005 Amendment changed — the three 2026-12-08 Amendments stand in date order (worfy-epic-overview 03, worfy-agent-turn 02, worfy-accounts 03). The round 2 verdict (2807-r2) stands for the code.
> Implementer's runs on the new head: 20 test files of the touched modules (452 tests) exit 0; pnpm typecheck 0; pnpm lint 0; story-check 0; evidence-check --changed 0.
>
> Review depth: medium — the ticket's review depth; rebase checked by the orchestrator with git range-diff
> Review tokens: not measured
