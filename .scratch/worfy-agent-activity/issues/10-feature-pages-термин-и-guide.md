# 10 — Feature pages EN и RU (Sessions, Product Session, Epic frames), термины в глоссарии, статья Guide

Type: task
Status: claimed 2026-12-05T02:07Z
Branch: worfy-agent-activity/10
Blocked by: 03, 04, 05, 06, 08
Source: [spec.md](../spec.md), «Ticket-ы», 10; «Слова» (строка статуса, шаг, Context Map); «Решение»; «Решено
советником»; «Волны», Wave 5

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Feature pages описывают Session view с chip-ом `busy`, Session Node с `Working…`, Subagent-ов без строки статуса и
  context meter без Context Map. Строка статуса описана только у Product Session (`docs/features/product-session.md`).
- В `CONTEXT.md` строка статуса упомянута только в определении Live summary; терминов «Status line» и «Context Map»
  нет.

## Что строить

1. `docs/features/sessions.md` и `docs/features/ru/sessions.md`: строка статуса у Session и Subagent-ов, шаги
   работающего Subagent-а в Session view, Context Map, Codex (что видно без разбивки и без шагов), Linked machine.
2. `docs/features/product-session.md` и ru: строка Product Session идёт из общего модуля, вид прежний.
3. `docs/features/epic-frames.md` и ru: строка статуса на карточке Ticket-а через Binding в любом режиме, двое
   работающих — «+1».
4. `CONTEXT.md`: термины Status line (строка статуса) и Context Map с определениями из «Слова» spec-а.
5. Статья Guide: строка статуса и Context Map в теме Sessions, EN и RU.
6. Страницы описывают то, что влито Ticket-ами 01–08, с путями кода в How it works.

## Где в коде

- `docs/features/sessions.md`, `docs/features/ru/sessions.md`
- `docs/features/product-session.md`, `docs/features/ru/product-session.md`
- `docs/features/epic-frames.md`, `docs/features/ru/epic-frames.md`
- `CONTEXT.md`
- `src/renderer/guide/topics/sessions/en.json`, `src/renderer/guide/topics/sessions/ru.json` — тема Guide Sessions

## Готово, когда

- [ ] Страницы EN и RU говорят одно и то же: строка статуса у Session, Subagent-а и на карточке Ticket-а, шаги
      Subagent-а, Context Map, Codex, Linked machine.
- [ ] `CONTEXT.md` определяет Status line и Context Map.
- [ ] Тема Guide Sessions на EN и RU называет строку статуса и Context Map.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
