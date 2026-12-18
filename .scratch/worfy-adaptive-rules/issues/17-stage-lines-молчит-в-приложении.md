# 17: `stage-lines.mjs` молчит у Orchestrator-а, чей блок статуса строит приложение

Type: task
Status: claimed 2026-12-18T15:29Z
Branch: worfy-adaptive-rules/17
Blocked by: 16
Source: [spec.md](../spec.md), «Решения владельца», 2 (B3); «Таблица решений», B3

Кто: агент. Глубина review — `low`.

## Что происходит

Номера строк — по main `7d0ffa795`.

- Hook `UserPromptSubmit` `harness/hooks/stage-lines.mjs` подаёт основной Session до трёх строк `epic-status` на
  каждый prompt, чтобы модель скопировала строку Stage в блок (`:1-5`). Он молчит в Product Session (`:175`) и для
  Subagent-а.
- После Ticket-а 16 Orchestrator в приложении (единственный, у кого есть `WORFY_STATUS_BY_APP=1`, Ticket 15) блок не
  пишет: строки Stage ему не нужны, а платит он за них на каждом prompt-е и ждёт `epic-status` до 2,5 с. Обычная
  Session и запуск по расписанию переменной не имеют и строки получают, как сейчас.
- Hook держит `harness/hooks/tests/session-hooks.test.sh:546-` («stage-lines.mjs: one epic-status per prompt»).
  Строка hook-а в таблице — `docs/features/skills-agents-and-hooks.md:298`.

## Что делаем

1. В `stage-lines.mjs`: при `WORFY_STATUS_BY_APP=1` — ничего на stdout, exit 0, `epic-status` не запускается. Рядом с
   проверкой Product Session (`:175`), тем же способом. Комментарий в шапке называет условие.
2. Без переменной — как сейчас (standalone, терминал).
3. **Feature page** — строка `stage-lines.mjs` (`:298`): «Nothing … when worfy builds the status block
   (`WORFY_STATUS_BY_APP=1`)».

## Готово, когда

- [ ] Shell test `session-hooks.test.sh`: с `WORFY_STATUS_BY_APP=1` вывода нет, поддельный `epic-status` не вызван.
- [ ] Shell test: без переменной — прежний вывод (прежние проверки `:546-` зелёные).
- [ ] Mutant: проверка переменной убрана — test красный.
- [ ] `docs/features/skills-agents-and-hooks.md:298` называет условие.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/hooks/tests/session-hooks.test.sh` — критерии 1–3.
- Брифу — `harness/hooks/tests/session-hooks.test.sh`, `harness/hooks/tests/hook-cost.test.sh`,
  `harness/hooks/tests/guard-cache.test.sh` (общий кэш Profile-я hook-ов), `test/contract/harness-hook-stdin.test.ts`.

## Где в коде

- `harness/hooks/stage-lines.mjs` — условия молчания (`:9-13`, `:175`)
- `harness/hooks/tests/session-hooks.test.sh` — раздел stage-lines (`:546`)
- `docs/features/skills-agents-and-hooks.md` — строка hook-а (`:298`)
