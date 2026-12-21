# 17: `stage-lines.mjs` молчит у Orchestrator-а, чей блок статуса строит приложение

Type: task
Status: done 2026-12-18T15:59Z
PR: #3159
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
  - evidence: test-run pass · `bash harness/hooks/tests/session-hooks.test.sh` exit 0 (passed 81) · mac - · 7d7befdd12c9bb3f0e20f848b2ebee6ff30f726f
- [ ] Shell test: без переменной — прежний вывод (прежние проверки `:546-` зелёные).
  - evidence: test-run pass · `bash harness/hooks/tests/session-hooks.test.sh` exit 0 (passed 81) · mac - · 7d7befdd12c9bb3f0e20f848b2ebee6ff30f726f
- [ ] Mutant: проверка переменной убрана — test красный.
  - evidence: test-run pass · `HOOKS_DIR=<copy without the check> bash harness/hooks/tests/session-hooks.test.sh` exit 1, 2 FAIL · mac - · 7d7befdd12c9bb3f0e20f848b2ebee6ff30f726f
- [ ] `docs/features/skills-agents-and-hooks.md:298` называет условие.
  - evidence: commit pass · worfy-adaptive-rules/17: stage-lines.mjs keeps silent where worfy builds the status block · - - · 7d7befdd12c9bb3f0e20f848b2ebee6ff30f726f
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · ci-ok and lint-typecheck success on head 0910c8b of #3159 · linux - · 0910c8b928ab0cc9a8339195e3b64d8920666985

## Тесты

- `harness/hooks/tests/session-hooks.test.sh` — критерии 1–3.
- Брифу — `harness/hooks/tests/session-hooks.test.sh`, `harness/hooks/tests/hook-cost.test.sh`,
  `harness/hooks/tests/guard-cache.test.sh` (общий кэш Profile-я hook-ов), `test/contract/harness-hook-stdin.test.ts`.

## Где в коде

- `harness/hooks/stage-lines.mjs` — условия молчания (`:9-13`, `:175`)
- `harness/hooks/tests/session-hooks.test.sh` — раздел stage-lines (`:546`)
- `docs/features/skills-agents-and-hooks.md` — строка hook-а (`:298`)

## Итог

- `stage-lines.mjs:179`: при `WORFY_STATUS_BY_APP=1` (ровно `1`, как в `inject-rules.mjs` Ticket-а 16) hook молчит:
  ни stdout, ни stderr, exit 0, не запускает ни `bin/profile`, ни `epic-status`. Проверка стоит рядом с проверкой
  Product Session, после чтения stdin. Значения `0`, `true`, пустое — как без переменной. Шапка называет условие
  (`:11-13`).
- Codex: тот же `hooks.json` и тот же процесс hook-а, переменную Codex-процесс получает от приложения
  (`src/main/vendors/codex/session.ts`, Ticket 15). Test подаёт вход в форме Codex (`turn_id`, rollout-транскрипт):
  с переменной — молчание, без неё — те же строки.
- `session-hooks.test.sh:591-609`: значения `0`, `true`, пустое дают прежние строки и один `epic-status`; `1` — ничего,
  счётчики `epic-status` и `bin/profile` не растут (Claude Code и Codex). `sl_prompt` теперь снимает
  `WORFY_STATUS_BY_APP` по умолчанию: прогон внутри Orchestrator-а worfy проверяет то же, что везде.
- Файл вне «Где в коде»: `harness/hooks/after-compact.mjs` (`firstInPlay`, `:191-198`). Он спрашивает у
  `stage-lines.mjs` первый Epic в работе, когда нет `WORFY_EPIC` и Epic-а в имени ветки. Orchestrator, которого открыл
  человек, `WORFY_EPIC` не получает (`test/contract/orchestrator-wave-epic.test.ts`), а `WORFY_STATUS_BY_APP=1`
  получает: без правки после compaction он остался бы без `wave-brief`. Теперь дочерний `stage-lines.mjs` запускается
  без этой переменной. Test — `session-hooks.test.sh:341-345`.
- Mutants (копии `harness/` под `test-results/`, `HOOKS_DIR=<копия>`): проверка убрана — 2 FAIL; проверка
  «любое непустое значение» — 2 FAIL (`0`, `true`); `delete env.WORFY_STATUS_BY_APP` убрано в `after-compact.mjs` —
  1 FAIL. Тот же test на `stage-lines.mjs` из `origin/main` — 2 FAIL (red-first).
- Feature page: строка `stage-lines.mjs` в таблице hook-ов и абзац о блоке статуса
  (`docs/features/skills-agents-and-hooks.md:299`, `:337`).
- Пункт 5: `pnpm lint`, `pnpm typecheck` — exit 0 локально; `ci-ok` на head PR не ждал (его ждёт Orchestrator).
  gate fast не запускался: по брифу он виснет на этом Mac.
