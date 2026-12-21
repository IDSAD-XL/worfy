# 02 — bridge Limits ставится в `settings.json` каждого аккаунта Claude Code, а не только первого

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S24-M1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `d2e77091b` действие first-run `limits-bridge` (`limitsBridge`, `src/main/first-run/actions.ts:331`)
направляет `statusLine` в `settings.json` на bridge Limits: так Limits из Claude Code в terminal доходят до worfy. Цели —
`settings.json` первого аккаунта и каждого другого аккаунта Claude Code (`limits.accounts`, `:81`; список целей `:334`);
для другого аккаунта команда bridge называет его аккаунт (`limitsBridgeState`, `src/main/harness/status-line.ts:285`). Один
диалог перечисляет все файлы (`:347`), после «Confirm» каждый файл получает свою команду:
`for (const offer of offers) writeStatusLine(…)` (`:360`).

Выживший mutant S24-M1: `offers` → `offers.slice(0, 1)`. Диалог по-прежнему называет оба файла, но bridge получает только
первый. Действие говорит «done», строка Health `limits` смотрит только на первый `settings.json`
(`src/main/first-run/checks.ts:527`, путь на `:530`) и становится OK, а Limits второго аккаунта из terminal в worfy не
приходят. Ни один test не передаёт `accounts` в `FirstRunActions`.

## Что делаем

Добавить test в `test/unit/first-run-windows.test.ts`, блок «Limits from terminal (Windows)» (`:562`), рядом с test-ом
«"Cancel" leaves settings.json byte for byte; "Confirm" changes only statusLine.command…» (его форма — образец). Helper
`actions` (`:636`) передаёт `limits` без `accounts`, поэтому test строит `FirstRunActions` сам, с теми же полями.

1. Второй `settings.json` (B) в отдельной папке аккаунта; оба файла — `statusLine` с `bash ~/.claude/statusline.sh`, как
   в образце.
2. `new FirstRunActions({ …как в actions(), confirm: () => Promise.resolve(true), limits: { settingsFile, bridge,
   platform: 'win32', accounts: [{ settingsFile: B, account: 'second' }] } }).run('limits-bridge')` → `outcome: 'done'`.
3. В первом файле `statusLine.command` — команда bridge без аккаунта, в B — команда, которую даёт
   `limitsBridgeState({ platform: 'win32', settingsFile: B, bridge, account: 'second', exists: existsSync })` для `offer`;
   после записи `limitsBridgeState(…)` для B — `bridged`.

С mutant-ом B остаётся с `bash ~/.claude/statusline.sh`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/first-run-windows.test.ts`: с mutant-ом «`for (const offer of offers)` →
      `for (const offer of offers.slice(0, 1))`» (`src/main/first-run/actions.ts:360`) красный, без mutant-а — зелёный.
      Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/first-run-windows.test.ts`), снимает mutant
      (`git checkout -- src/main/first-run/actions.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/first-run-windows.test.ts -t "second Claude Code account"` with mutant offers.slice(0, 1) at actions.ts:360 exit 1, without it exit 0 · mac - · 2eb94316b782ff08c703549c84c4fa02d56046ca
- [ ] Ни один существующий test не изменён; остальные test-ы файла и `test/contract/statusline-bridge.test.ts` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/first-run-windows.test.ts test/contract/statusline-bridge.test.ts` exit 0 (102 passed) · mac - · 2eb94316b782ff08c703549c84c4fa02d56046ca
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 2eb94316b782ff08c703549c84c4fa02d56046ca

## Тесты

- `test/unit/first-run-windows.test.ts` — критерий 1 (extend: блок «Limits from terminal (Windows)», `:562`; helper `actions`, `:636`)
- `test/contract/statusline-bridge.test.ts` — критерий 2 (без изменений)

## Где в коде

- `src/main/first-run/actions.ts` — `accounts` в `limits` (`:81`), `limitsBridge` (`:331`, цели `:334`, диалог `:347`, запись `:360`).
- `src/main/harness/status-line.ts` — `limitsBridgeState` (`:285`).
- `src/main/first-run/checks.ts` — строка `limits` (`:527`, первый `settings.json` на `:530`).
- `test/unit/first-run-windows.test.ts` — блок `:562`, helper `actions` (`:636`).

## Итог

- Test лёг в `test/unit/first-run-windows.test.ts`, блок «Limits from terminal (Windows)», сразу после образца
  «"Cancel" leaves settings.json byte for byte…» (`:672`). Helper `actions` не тронут: test строит `FirstRunActions` сам,
  с `limits.accounts: [{ settingsFile: B, account: 'second' }]`. Существующие test-ы не изменены.
- После «Confirm» первый `settings.json` получает команду bridge без аккаунта, B — ровно `offer.command` из
  `limitsBridgeState(… account: 'second')` (с `--worfy-account second`), и состояние B — `bridged`.
- Mutant S24-M1 (`offers` → `offers.slice(0, 1)`, `src/main/first-run/actions.ts:360`): exit 1, B остаётся
  с `bash ~/.claude/statusline.sh`. Второй mutant (`account: target.account` → `account: null`, `actions.ts:335`):
  exit 1, B получает bridge без `--worfy-account`. Без mutant-ов — exit 0.
- Код и сейчас верен: test зелёный на базе, `src/` не менялся.
