# 293 — Остатки после #3262: комментарий status-block.ts и recipes без bin/verify

Type: task
Status: claimed 2026-12-22T13:35Z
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
- [ ] Оба recipe называют `bin/verify`; test текстов agents (`harness/bin/tests/agents-text.test.sh`) это держит.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/agent/status-block.ts`
- `harness/skills/epic-wave/step-2-dispatch.md`, `harness/agents/reviewer.md`
