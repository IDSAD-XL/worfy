# 12: `bin/verify --json` — один структурированный ответ о проверке текущего дерева

Type: task
Status: claimed 2026-12-18T00:49Z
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
- [ ] Shell test: зелёный прогон, правка незакоммиченного файла — `stale`, exit 3; откат правки — снова `green`.
- [ ] Shell test: зелёный прогон, затем прогон, убитый SIGINT после метки начала, — `interrupted`, exit 3, хотя
      прежний файл вердикта на месте.
- [ ] Shell test: красный — `red`, exit 2; нет файла — `missing`; `nothing ran` — `none`, exit 3.
- [ ] Shell test `gate-verdict.test.sh`: файл вердикта несёт `run` и `tree`, прежние поля и значения те же.
- [ ] Mutant: `verify` не сравнивает `tree` — test красный; не читает метку начала — test красный.
- [ ] `test/unit/gate-state.test.ts` зелёный (приложение читает файл с новыми полями).
- [ ] `docs/features/gate-and-github.md` называет `bin/verify`.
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
