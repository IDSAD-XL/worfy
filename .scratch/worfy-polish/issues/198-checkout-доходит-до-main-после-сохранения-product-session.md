# 198 — После сохранения Product Session основной checkout доходит до main без ручной работы

Type: task
Status: claimed 2026-12-02T20:08Z
Branch: worfy-polish/198
Blocked by: None — can start immediately
Review depth: medium
Source: решение владельца 2026-12-02, тема `claude-projects-parity`, Q36 «принимаю»
([просьба](../../../docs/product/claude-projects-parity/для-orchestrator-а-checkout.md)), PR #2528.

## Что происходит

- Сигнал сохранения делает одно чтение, `git status --porcelain=v2 -- docs/product`, и шлёт Orchestrator-у список
  файлов с просьбой о docs PR (`src/main/product/save-signal.ts`). Шага после merge нет.
- После первого сохранения файлы в основном checkout неотслеживаемые, после второго — изменённые. `git checkout` на
  main отказывает в обоих случаях, даже когда содержимое уже равно main. 2026-12-02 checkout отставал на 182 коммита.
- Просьба называет и файлы, равные main: в PR #2528 из 33 названных отличались 5. Старая копия так может откатить
  правку, сделанную в main после прошлого сохранения.

## Что строить

- Просьба о сохранении называет только файлы, которые отличаются от main, по содержимому: у origin/main, а не у HEAD
  checkout-а. Список, равный main целиком, — сообщения нет. Main неизвестен (нет origin, чтение не удалось) — как сейчас,
  и сообщение говорит, что сравнить не удалось.
- Файл, который отстаёт от main (равен прежней его версии, а main с тех пор сменился), назван отдельно: «older than main,
  do not save».
- После merge docs PR основной checkout доходит до main, а правки Product Session, сделанные после сохранения, остаются.
  Где это делается (просьба к Orchestrator-у с точными шагами, worfy сам, скрипт Harness-а), решает исполнитель по
  правилам: ADR-0005 (что worfy пишет в репозиторий Project-а), Product Session не трогает git, worfy не удаляет чужие
  неотслеживаемые файлы. Копия, равная main побайтно, может уйти; отличающаяся — никогда.

## Где в коде

- `src/main/product/save-signal.ts`
- `test/contract/product-save-signal.test.ts`
- `docs/features/product-session.md`

## Готово, когда

- [ ] Test на временном репозитории: тема сохранена, PR влит, checkout переходит на main.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts` exit 0 · mac - · dc88d95a30fa9b06f6ad3f149fdc63706486475e
- [ ] Test: файл, который Product Session изменила после сохранения, остаётся с её правкой.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts` exit 0 · mac - · dc88d95a30fa9b06f6ad3f149fdc63706486475e
- [ ] Просьба о сохранении называет только файлы, которые отличаются от main; test с 33 файлами, из которых 5 отличаются.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts` exit 0 · mac - · dc88d95a30fa9b06f6ad3f149fdc63706486475e
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

**Что называет просьба** (`src/main/product/save-signal.ts`). Изменённые файлы по-прежнему даёт `git status`, но каждый
сравнивается с main-веткой Project-а по ADR-0107 (`resolveSource`): `git ls-tree` main-ветки против `git hash-object`
рабочей копии, то есть по hash-у самого git. CRLF при `core.autocrlf` отличием не считается. Равные main не названы; все
равны — сообщения нет. Файл, равный прежней версии main (`git log --raw --first-parent`), которую main с тех пор изменил
или удалил, назван отдельно: «Older than main, do not save». Main не разрешается или git упал — список как раньше, одна
строка «Could not compare these files with main: <причина>», команд нет. Fetch сигнал не делает: ADR-0107 п. 3
разрешает его только для Project-ов, которые показывает окно; main — та, что принёс последний fetch. Rename теперь —
удалённый и новый файл (`--no-renames`): раньше старый путь в просьбу не попадал.

**Checkout после merge.** Сообщение кончается командами для Orchestrator-а: `git fetch origin`; `git reset` записей
index-а файлов `docs/product`, которые отличаются от HEAD, на записи main; `git checkout --detach origin/main` (на ветке
main — `git merge --ff-only`). Файл, у которого запись в index-е уже такая, как в main, git при переходе не трогает.
Поэтому ничего не удаляется, не откладывается и не возвращается: равная копия становится чистой, правка и удаление после
сохранения остаются незакоммиченными. Мешает правка в другом месте — git отказывает, файлы целы.

**Почему так.** Предписанное «равные убрать, отличающиеся отложить и вернуть» требует удаления и временной копии, и сбой
между шагами теряет правку; через index файлы вообще не пишутся. Сам worfy этого не делает: ADR-0005. Скрипт Harness-а
дал бы то же самое за два git-вызова, но требует выпуска плагина и файлов вне следа; test запускает команды прямо из текста
сообщения. Amendment к ADR не нужен: main process только читает. `local-green` — сравнение с локальной main-веткой, без
команд.

**Ограничения.** Файл, которого никогда не было в HEAD checkout-а, сохранили и удалили до перехода на main, вернётся
вместе с main: `git status` такого удаления не видит. Намеренный возврат к прежней версии main назван как «older» — его
решает владелец. Project в подпапке репозитория: отпечаток файлов читает их не от корня репозитория, как и раньше.

**Проверено.** Test-ы до правки: 17 красных из 27. Команды в test-ах идут в bash (Git Bash на Windows), на Windows не
запускались. 11 мутантов красные. `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast — exit 2 дважды: первый раз
`no-rmsync.test.ts` на новом test-е (исправлено), второй раз при load average 29 упал один чужой test —
`test/contract/harness-evals-outcome.test.ts:1033` («says how long the failed script ran…», Ticket 196), зелёный в первом
run-е. По правилу он не повторялся, поэтому у пункта 4 строки evidence нет.
