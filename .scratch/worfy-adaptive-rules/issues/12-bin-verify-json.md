# 12: `bin/verify --json` — один структурированный ответ о проверке текущего дерева

Type: task
Status: done 2026-12-18T04:20Z
PR: #3147
Blocked by: —
Source: [spec.md](../spec.md), «Таблица решений», B2; «Решено при нарезке» (имя команды); «Что не трогается» (gate)

Кто: агент. Глубина review — `high` (вердикт gate: старый зелёный не должен стать зелёным нового прогона).

## Что происходит

Номера строк — по main `7d0ffa795`.

- Gate пишет файл вердикта `verdict-<tag>.json` (`harness/hooks/gate.mjs:43-61`, `writeVerdict` — `:359`): `outcome`
  `green | red | unverified | none`, `worktree`, `head`, `exit`, `at`, `steps`, `cached`. Отпечатка содержимого
  дерева и id прогона в файле нет: по нему нельзя сказать, о том ли дереве вердикт, включая незакоммиченные правки.
- Прерванный сигналом прогон не пишет ничего, и прежний файл остаётся (`gate.mjs:39-41`, `:116-119`). Модель видит
  зелёный файл и exit 130 и сама решает, что из этого следует. Правила объясняют ей коды 0 / 2 / 3 / 127 / 129+ в
  нескольких местах (`harness/hooks/rules/common.md:45-65`, `harness/skills/ship-ticket/step-6-gate-codes.md`,
  `harness/skills/ship-ticket/implementer-gate-codes.md`, `harness/skills/epic-wave/step-3-verification-gate.md:91-104`).
- Кэш зелёных прогонов уже считает отпечаток содержимого по пакету (`gate.mjs:540-560`).
- Файл вердикта читает и приложение (`src/main/gate/state.ts:155-166`, схема `.loose()`): новые поля его не ломают.

## Что делаем

1. **Gate дописывает в файл вердикта** (поля прежние, `version` тот же — добавка):
   - `run` — id прогона (случайный, как хвост имени временного файла, `:374`);
   - `tree` — отпечаток содержимого рабочего дерева на момент старта: HEAD плюс незакоммиченные и неотслеживаемые не
     игнорируемые файлы, тем же способом, что у кэша.
   И метку начала `started-<tag>.json` (`{run, at}`) в начале прогона, рядом с файлом вердикта.
2. **`harness/bin/verify`** (node, как `bin/epic-status`): `verify [--json] [-C <path>] [--profile fast|full]`. Ответ
   `--json`:
   `{"outcome": "green|red|unverified|none|interrupted|stale|missing", "current": bool, "run", "at", "head", "steps",
   "cached", "reason", "profile"}`.
   - `interrupted` — метка начала новее вердикта и её `run` другой: прогон начался и не дописал вердикт.
   - `stale` — `tree` вердикта не равен отпечатку дерева сейчас.
   - `missing` — файла нет. `current: true` только при совпадении worktree, `tree` и `run` метки.
   - Exit: 0 — `green` и `current`; 2 — `red`; 3 — всё остальное. Без `--json` — одна строка.
3. Старый зелёный после прерывания зелёным не становится никогда: `interrupted` и `stale` — не `green`.
4. События Claude Code и Codex не меняются: `stop.mjs` по-прежнему читает метки и строки `[gate] …`.
5. **Feature page** `docs/features/gate-and-github.md` (`:125`): поля `run`, `tree`, метка начала и команда
   `bin/verify`.

## Готово, когда

- [ ] Shell test `verify.test.sh`: зелёный прогон, потом `verify --json` — `green`, `current: true`, exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/verify.test.sh` exit 0 · mac - · 92379677f29f7c08c5decc85755a025589055e1d
- [ ] Shell test: зелёный прогон, правка незакоммиченного файла — `stale`, exit 3; откат правки — снова `green`.
  - evidence: test-run pass · `bash harness/bin/tests/verify.test.sh` exit 0 · mac - · 92379677f29f7c08c5decc85755a025589055e1d
- [ ] Shell test: зелёный прогон, затем прогон, убитый SIGINT после метки начала, — `interrupted`, exit 3, хотя
      прежний файл вердикта на месте.
  - evidence: test-run pass · `bash harness/bin/tests/verify.test.sh` exit 0 (SIGKILL keeps the old file, SIGINT removes it) · mac - · 92379677f29f7c08c5decc85755a025589055e1d
- [ ] Shell test: красный — `red`, exit 2; нет файла — `missing`; `nothing ran` — `none`, exit 3.
  - evidence: test-run pass · `bash harness/bin/tests/verify.test.sh` exit 0 · mac - · 92379677f29f7c08c5decc85755a025589055e1d
- [ ] Shell test `gate-verdict.test.sh`: файл вердикта несёт `run` и `tree`, прежние поля и значения те же.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-verdict.test.sh` exit 0 · mac - · 92379677f29f7c08c5decc85755a025589055e1d
- [ ] Mutant: `verify` не сравнивает `tree` — test красный; не читает метку начала — test красный.
  - evidence: test-run pass · `HARNESS_DIR=<mutant copy> bash harness/bin/tests/verify.test.sh` exit 1 for each of 3 mutants · mac - · 92379677f29f7c08c5decc85755a025589055e1d
- [ ] `test/unit/gate-state.test.ts` зелёный (приложение читает файл с новыми полями).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/gate-state.test.ts test/contract/gate-key-agreement.test.ts` exit 0 · mac - · 92379677f29f7c08c5decc85755a025589055e1d
- [ ] `docs/features/gate-and-github.md` называет `bin/verify`.
  - evidence: commit pass · worfy-adaptive-rules/12: bin/verify --json — one answer about the gate check of the worktree now · - - · 92379677f29f7c08c5decc85755a025589055e1d
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/verify.test.sh` (новый) — критерии 1–4, 6.
- `harness/hooks/tests/gate-verdict.test.sh` — критерий 5.
- Брифу — все test-ы gate и его читателей: `harness/hooks/tests/gate-verdict.test.sh`,
  `harness/hooks/tests/gate-verdict-signals.test.sh`, `harness/hooks/tests/gate-verdict-inside.test.sh`,
  `harness/hooks/tests/guard-cache.test.sh`, `harness/hooks/tests/stop-gate-cycle.test.sh`,
  `harness/bin/tests/verify.test.sh`, `test/unit/gate-state.test.ts`, `test/contract/gate-key-agreement.test.ts`.

## Где в коде

- `harness/hooks/gate.mjs` — `writeVerdict` (`:359`), заголовок (`:43-61`), метка начала
- `harness/bin/verify` (новый)
- `harness/bin/tests/verify.test.sh` (новый)
- `harness/hooks/tests/gate-verdict.test.sh`
- `docs/features/gate-and-github.md` — абзац файла вердикта (`:125`)

## Итог

Gate теперь оставляет след начала прогона, а `bin/verify` отвечает, о текущем ли дереве последний вердикт:

- `harness/hooks/gate.mjs` — как только известен worktree и стоят обработчики сигналов, прогон пишет метку
  `started-<tag>.json` (`{run, at}`, целиком через временный файл `.started-…` и rename; не записалась — старая метка
  удаляется), затем считает `tree`. В файл вердикта добавлены `run` (`<pid>-<8 hex>`) и `tree`; прежние поля, `version: 1`,
  строки `[gate] …`, коды выхода, маркеры и кэш не менялись. Заголовок описывает поля и метку.
- `harness/hooks/gate-paths.mjs` (вне «Где в коде») — `treeFingerprint(worktree)` и `startedFileName(tag)`. Отпечаток
  должен считаться одинаково в gate и в `bin/verify`, а `gate-paths.mjs` уже держит общее для них (тег, папка
  состояния). Способ — как у кэша (HEAD, `git diff HEAD`, неотслеживаемые не игнорируемые файлы с содержимым), но для
  всего дерева и строже: `--binary` (правка бинарного файла меняет отпечаток), без внешнего diff и textconv. Нет
  коммита — `null`, такой вердикт никогда не `current`. Аргументы git переставлены так, чтобы не совпасть с вызовами,
  которые держат test-ы сигналов (`rev-parse -q --verify HEAD`, `diff HEAD --`).
- `harness/bin/verify` (новый, node) — `verify [--json] [-C <path>] [--profile <profile>]`. Порядок решения: нет
  вердикта — `interrupted` при метке, иначе `missing`; метка другого `run` не старше вердикта (та же секунда считается
  новее) — `interrupted`; другой профиль, другой worktree, нет `tree`, `tree` ≠ отпечатку сейчас — `stale`; иначе исход
  вердикта, `current` — только при совпадении `run` метки. Exit 0 — `green` и `current`, 2 — `red`, 3 — остальное
  (ошибка аргументов тоже 3: 2 значит red). Ничего не пишет.
- `harness/bin/tests/verify.test.sh` (новый, 42 проверки) — gate на fixture-репозиториях мира
  `gate-verdict-world.sh` (временные реестр и папка состояния, подставной package manager), плюс подделанные файлы
  состояния: метка той же секунды, старая метка, вердикт без `run`/`tree`, чужой worktree, `tree: null`.
- `harness/hooks/tests/gate-verdict.test.sh` — раздел 1b: прежние ключи на месте, `run` и `tree` по формату, метка
  несёт `run` вердикта, то же содержимое — тот же `tree` и другой `run`, правка — другой `tree`; без коммита `tree: null`.
- Вне «Где в коде», потому что эти test-ы сравнивали папку состояния или файл вердикта целиком и покраснели от новой
  метки и полей: `gate-verdict-world.sh` (`finish` пропускает `started-*.json`), `gate-verdict-signals.test.sh`
  (`statesum` без меток; новый случай — сигнал в git diff отпечатка дерева), `gate-file-size.test.sh` и
  `gate-failures.test.sh` (сравнение вердиктов без `run`/`tree`), `gate-shim.test.sh` (gate.sh без node метку не пишет).
  `harness/evals/lib/coverage.json` — `bin/verify` в `uncovered`: `harness-evals-run.test.ts` требует запись для каждого
  нового скрипта, а skill-ов, которые его зовут, пока нет (Ticket 13).
- `docs/features/gate-and-github.md` — поля `run`, `tree`, метка начала, абзац про `bin/verify`, строки в таблице и
  в списке test-ов.

Расхождение с текстом Ticket-а: SIGINT (как и SIGTERM, SIGHUP) прежний файл вердикта не оставляет — обработчик gate
его удаляет, так было и до Ticket-а (заголовок gate.mjs). Файл остаётся на месте после SIGKILL. Test проверяет оба:
после SIGKILL — `interrupted` при зелёном файле на месте, после SIGINT — `interrupted` при метке и без файла.

Mutant-ы `bin/verify` (копия через `HARNESS_DIR`): без сравнения `tree` — 4 FAIL; без чтения метки — 17 FAIL; `>`
вместо `>=` для времени метки — 1 FAIL (метка той же секунды). Красный первым: `gate-verdict.test.sh` на gate.mjs до
правки — 4 FAIL раздела 1b.

Review, раунд 1: неотслеживаемая запись, которую нельзя прочитать как файл, входила в отпечаток одним именем. Это
вложенный git-репозиторий (git показывает его как `lib/`) или файл без права чтения. Правка внутри такой записи
оставляла ответ `green`, `current`. Теперь `treeFingerprint` возвращает `null`, и такой вердикт не бывает `current`.
Кэш зелёных прогонов этим не затронут: у него свой `fingerprint` в `gate.mjs`. В `verify.test.sh` добавлены три
проверки: вложенный репозиторий, файл с правами 000 (кроме Windows и root) и снова `green` после уборки. Без правки
обе первые проверки красные. Mutant «имя вместо `null`» тоже даёт 2 FAIL. Комментарий у записи логов в `gate.mjs`
теперь называет метку начала, которую оставляет остановленный прогон.

После этого правила битая неотслеживаемая ссылка давала бы `null` навсегда, и Session гоняла бы gate по кругу.
Поэтому символическая ссылка (`lstat`) входит в отпечаток своей целью (`readlink`), как её записывает git, и не
разыменовывается. `null` остаётся только для записи, которая не ссылка и не читается как файл. Новые проверки
(кроме Windows): битая ссылка — `green`, `current`; ссылка, перенаправленная после прогона, — не `current`, exit 3.
Без правки первая из них красная. Mutant «ссылка читается как файл» даёт 1 FAIL.

Остаётся: окно до записи метки (ожидание stdin до 2 с, первый вызов git) — прерванный там прогон следа не оставляет,
и `verify` читает прежний вердикт, но только пока совпадает `tree`. Два прогона в одном worktree одновременно дают
`interrupted` или `green, not current` (exit 3), но не ложный `current`. Токены не измерены.
