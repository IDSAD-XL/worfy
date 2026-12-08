# 03: Vendor account — модель, хранение, отпечаток входа, метка первого аккаунта, `CONTEXT.md`

Type: task
Status: done 2026-12-08T23:31Z
PR: #2807
Branch: worfy-accounts/03
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 3a; «Решения владельца», 4, 5, 12; «Решения советника без владельца», 6, 7,
10; «Решения по реализации» («Модель и хранение»); «Риски» («Keychain по строке пути», «Личные данные в worfy»);
«Волны», Wave 1; критик, возражение 3

Кто: агент. Глубина review — `medium`.

## Что происходит

- worfy знает один вход на Vendor-а: Settings → Vendors показывает вход той папки, что видна в shell
  (`src/renderer/settings/VendorsSection.tsx`, каналы `src/shared/ipc/vendors.ts`, `src/main/ipc/vendors.ts`).
- Образец списка на Machine — Integration-ы (ADR-0111): список в папке данных worfy (`src/main/integrations/store.ts`),
  метка уникальна на Machine, каналы добавления — `local`.
- `accountInfo()` отдаёт email и организацию без id (`src/main/vendors/claude/account.ts`); у Codex — `account/read`
  (email и workspace, с Codex 0.169 — ещё `userId`).
- Запись Keychain входа зависит от строки пути папки: другая строка того же пути — другая запись.

## Что строить

1. **Модель Vendor account** в `src/shared`: id, Vendor, метка (уникальна на Machine без учёта регистра и пробелов по
   краям), путь папки — одной строкой, абсолютный, без `~` и `/` на конце, отпечаток входа (email и организация или
   workspace), время добавления. Первый аккаунт Vendor-а существует всегда и своей переменной папки не имеет (решение
   владельца 12). Отпечаток Session — хэш email и организации, а не сам email (решение советника 6).
2. **Хранилище** — список Vendor account в папке данных worfy, рядом со списком Integration-ов; в репозиторий и в
   `~/.claude` ничего не пишется.
3. **Метка первого аккаунта.** Когда добавляется второй аккаунт Vendor-а, модель требует назвать и первый (по
   умолчанию «Default», решение советника 7).
4. **ADR.** Датированный Amendment ADR-0005 (собственное состояние worfy): новое хранилище — список Vendor account в
   папке данных worfy.
5. **`CONTEXT.md`.** Новое слово **Vendor account**: определение — решение владельца 4 («один вход в Vendor-а на этой
   Machine, у каждого своя папка. У Claude Code — login вместе с организацией, у Codex — вход ChatGPT вместе с
   workspace. Один email в двух организациях — два Vendor account»); _Avoid_ — аккаунт без уточнения, профиль, Profile,
   Browser profile, login, identity (раздел «Модель и хранение» spec-а).
6. **Ничего наполовину на main** (решение советника 10): кнопки Add account в интерфейсе нет; модель, хранилище и
   каналы чтения работают.

## Где в коде

- `src/shared/vendors/` — тип Vendor account (имя файла — предложение агента)
- `src/main/vendors/` — хранилище списка (по образцу `src/main/integrations/store.ts`)
- `src/main/storage/paths.ts` — путь файла в папке данных worfy
- `src/shared/ipc/vendors.ts`, `src/main/ipc/vendors.ts` — канал чтения списка (`local`)
- `src/main/vendors/claude/account.ts`, `src/main/vendors/codex/account.ts` — отпечаток из `accountInfo()` и
  `account/read`
- `CONTEXT.md` — слово Vendor account
- `docs/adr/0005-worfy-own-state-inventory.md` — датированный Amendment
- `test/unit/` и `test/contract/` — новые test-ы модели и хранилища (имена — предложение агента)

## Test-ы

- Unit: метка уникальна без учёта регистра и пробелов; путь хранится той же строкой и отказ на `~` и `/` на конце;
  отпечаток — хэш, email в нём не виден; второй аккаунт без метки первого — отказ.
- Contract: хранилище пишет только в папку данных worfy (fixture `WORFY_DATA_DIR`), ничего — в fixture-папку Claude Code.
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Unit test-ы модели: метка, путь одной строкой, отпечаток-хэш, метка первого при втором аккаунте.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/vendor-account-model.test.ts` exit 0 · mac - · c72cb53d28d465af3ee0beff9eac56d9bb1e0f9e
  - evidence: review pass · PR #2807 · - - · 9a26bba099ff983e65b6c91b3df88946655371a5
- [ ] Contract test хранилища: пишет только в папку данных worfy.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-accounts-store.test.ts test/contract/vendors-ipc.test.ts` exit 0 · mac - · c72cb53d28d465af3ee0beff9eac56d9bb1e0f9e
  - evidence: review pass · PR #2807 · - - · 9a26bba099ff983e65b6c91b3df88946655371a5
- [ ] Слово Vendor account в `CONTEXT.md`; датированный Amendment ADR-0005 влит.
  - evidence: commit pass · worfy-accounts/03: the account list keeps the e-mail and organisation, the fingerprint is the Session's · - - · 2f719daeba65a0627caccb13c75c3438840b0c7a
  - evidence: review pass · PR #2807 · - - · 9a26bba099ff983e65b6c91b3df88946655371a5
- [ ] Кнопки Add account в интерфейсе нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/settings-vendors.test.tsx` exit 0 · mac - · c72cb53d28d465af3ee0beff9eac56d9bb1e0f9e
  - evidence: review pass · PR #2807 · - - · 9a26bba099ff983e65b6c91b3df88946655371a5
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48180573618/job/147900594663 · ci - · 9a26bba099ff983e65b6c91b3df88946655371a5

## Итог

- **Модель** — `src/shared/vendors/account.ts`: запись Vendor account (id, Vendor, метка, папка, вход — email и
  организация или workspace, `userId` Codex, если он есть, — время добавления), `firstVendorAccount` (первый аккаунт: id `<vendor>-first`, без папки и без метки, пока он один),
  `sameAccountLabel` (без учёта регистра и пробелов по краям), `vendorAccountFolderSchema` (абсолютный путь POSIX или
  Windows, без `~`, без `/` и `\` на конце; строка не нормализуется) и чистая функция `addVendorAccount`: метка
  уникальна на Machine (на всех Vendor-ах, как сказано в spec-е), папка — не чужая и в другом написании (`accountFolderKey`: `.`, `..`, двойные разделители; у Windows — без регистра),
  ошибки называют только id аккаунта, а метку и путь несут полями; второй аккаунт без метки первого —
  `FirstAccountLabelNeededError`. `DEFAULT_FIRST_ACCOUNT_LABEL` — «Default», его подставит интерфейс Ticket-а 04.
- **Отпечаток входа для Session** — `signInFingerprint` в `src/main/vendors/account.ts` (его запишет у Session Ticket 06): `sha256:` от Vendor-а, email без учёта
  регистра и пробелов и организации (у Codex — workspace). Кто вошёл, читают `claudeSignInOf` (email и организация из
  `accountInfo()`) и `codexSignInOf` (email и `workspaceName` из `account/read`).
- **Хранилище** — `src/main/vendors/accounts-store.ts`, файл `<WORFY_DATA_DIR>/vendor-accounts.json` (функция пути —
  в самом модуле, как `integrationsDir` у Integration-ов, а не в `src/main/storage/paths.ts`). Email и организация
  лежат только здесь; ни хранилище, ни его ошибки их не пишут в log. Первый аккаунт попадает в файл, только когда у
  него есть метка или вход. Методы — `list`, `get`, `add`, `setSignIn`;
  Rename и Remove — за Ticket-ом 04.
- **Канал** `vendors.accounts` (`local`) отдаёт список вместе с email и организацией — для Settings → Vendors
  (Ticket 04). Кнопки Add account нет.
- `CONTEXT.md` — слово Vendor account; ADR-0005 — Amendment 2026-12-08.
- По spec-у (решение советника 6, риск «Личные данные в worfy»): список хранит email и организацию; только Session
  хранит отпечаток. Первый вариант PR хранил один отпечаток по ошибке брифа — исправлено в той же ветке.
