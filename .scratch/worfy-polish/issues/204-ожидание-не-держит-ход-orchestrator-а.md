# 204 — Ожидание CI не держит ход: долгая foreground-команда в главной Session отказывается

Type: bug
Status: open
Blocked by: 177
Source: владелец 2026-12-03: «подобные команды очень часто подвешивают сессию оркестратора» (screenshot: Bash «Wait up to
nine minutes for the CI run» идёт, комментарий владельца — «Waiting to send»).

Кто: агент. Глубина review — `medium`.

## Что происходит

- `harness/skills/ship-ticket/step-8-pr-and-ci.md` («Wait for CI with one long command») и тот же блок в `epic-wave` велят
  ждать CI одной командой с `timeout` 600000 в foreground и повторять её. Пока она идёт, ход занят: сообщение человека ждёт
  до 10 минут и дольше.
- В разделе 3 `epic-wave` сказано `run_in_background: true`, а сам блок команды говорит про `timeout` 600000 — тексты спорят.
- Guard (`harness/hooks/guard.mjs`, «8. An implementer waits for no CI», `ciPoll`) отказывает в таком ожидании только
  implementer-у; главной Session — нет.

## Что строить

1. Skill-ы: каждое ожидание главной Session (CI, lock, `land --watch`) — `run_in_background: true`, ход кончается, конец команды
   приходит уведомлением. Фраза «The Bash call has timeout 600000 … repeat the same command» уходит. Текст говорит, что
   делать, когда Session умерла во время ожидания (команда повторяется).
2. Guard, только Claude Code, только главная Session (любая роль), только вызов Bash без `run_in_background: true`:
   - `gh run watch`, `gh pr checks --watch`, `watch … gh …`, `land … --watch` — отказ;
   - цикл `while`, `until`, `for` с `sleep` внутри при `timeout` вызова больше 120000 — отказ.
   Сообщение называет правку: «run the same command with run_in_background: true and end the turn».
   Цикл без `sleep` (`for p in 1 2; do gh pr view …`), короткий `sleep` вне цикла, Subagent-ы, Codex — как раньше.
3. Headless-run без уведомлений (`claude -p`, eval-run-ы) не должен потерять ожидание: выяснить, приходит ли там уведомление о
   фоновой команде, и записать ответ; если нет — guard там молчит.

## Где в коде

- `harness/hooks/guard.mjs`, `harness/hooks/tests/guard-pipe.test.sh`
- `harness/skills/ship-ticket/step-8-pr-and-ci.md`, `harness/skills/ship-ticket/step-9-merge.md`
- `harness/skills/epic-wave/SKILL.md`, `harness/skills/epic-wave/step-4-local-merge-and-queue.md`,
  `harness/skills/epic-wave/step-3-verification-gate.md`, `harness/skills/epic-wave/step-4-push-run-and-batch-ci.md`
- `harness/skills/gate-queue/SKILL.md`, `harness/skills/orchestrator-rules/SKILL.md`
- `docs/features/harness.md`, `docs/features/gate-and-github.md`
- `.scratch/worfy-polish/issues/204-ожидание-не-держит-ход-orchestrator-а.md`
- `.scratch/worfy-polish/stories/204-ожидание-не-держит-ход-orchestrator-а.md`

## Готово, когда

- [ ] Сначала красные test-ы guard-а: четыре формы ожидания главной Session в foreground отказаны, с `run_in_background: true`
  проходят; обычные команды, циклы без `sleep`, Subagent-ы и Codex проходят как раньше.
- [ ] В skill-ах нет ожидания в foreground дольше двух минут: test на тексты.
- [ ] Ответ пункта 3 — в «Итог», с проверкой.
- [ ] Время hook-а на вызов не выросло заметно (число в «Итог»).
- [ ] `pnpm lint`, `pnpm typecheck`, shell test-ы `harness/hooks/tests/` и `harness/bin/tests/` затронутых модулей — exit 0;
  `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0; `ci-ok` зелёный на head PR.
