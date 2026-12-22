# 293 — Остатки после #3262: комментарий status-block.ts и recipes без bin/verify

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
Branch: worfy-polish/278
Blocked by: —
Source: отчёт PR #3262 (worfy-polish/260), вне границ ticket-а, 2026-12-22

Кто: агент. Глубина review — `low`.

## Что делаем

1. Комментарий в начале `src/shared/agent/status-block.ts` (строки 9–10) описывает option-ы, которых больше нет.
2. Recipes с временной HOME в `harness/skills/epic-wave/step-2-dispatch.md` и `harness/agents/reviewer.md` говорят, как
   запускать gate, но не как получить verdict через `bin/verify`: добавить команду или ссылку на её описание.

## Готово, когда

- [ ] Комментарий называет то, что есть в коде.
  - evidence: commit pass · worfy-polish/293: the temporary HOME recipes ask bin/verify, the comment of status-block.ts says who reads the block · - - · db1e83a1ee4146991da4924c966c0af715cdc56b
- [ ] Оба recipe называют `bin/verify`; test текстов agents (`harness/bin/tests/agents-text.test.sh`) это держит.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · db1e83a1ee4146991da4924c966c0af715cdc56b
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3276 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `src/shared/agent/status-block.ts`
- `harness/skills/epic-wave/step-2-dispatch.md`, `harness/agents/reviewer.md`

## Итог

- **Recipe-ы** в `harness/skills/epic-wave/step-2-dispatch.md` и `harness/agents/reviewer.md` кончаются строкой `bin/verify`, той
  же, что у implementer-а (`implementer-temporary-home.md`). `agents-text.test.sh` сверяет блок целиком у трёх текстов,
  `epic-wave-ship-ticket.test.sh` его выполняет и ждёт ответ green и current.
- **Комментарий `status-block.ts`** говорит, что блок из ответа модели виден в Orchestrator Node, пока worfy не построит свой.
- Платные eval-ы изменённых текстов не запускались: их запускает Orchestrator.
