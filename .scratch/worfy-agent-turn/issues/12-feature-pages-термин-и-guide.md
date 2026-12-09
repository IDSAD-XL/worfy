# 12: Feature pages EN и RU, термин глоссария, статья Guide

Type: task
Status: claimed 2026-12-09T14:11Z
Branch: worfy-agent-turn/12
Blocked by: 07, 08, 11
Source: [spec.md](../spec.md), «Ticket-ы», 12; «Слова»; «Решение»; «Решено советником»; «Не в этом Epic-е»; «Волны»,
Wave 6

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Английские страницы Feature правят Ticket-ы своего поведения (ADR-0088); перевод в `docs/features/ru/` в PR с
  поведением не считается и отстаёт.
- Страницы, которые меняет Epic: `docs/features/transcripts-and-usage.md` (Sequence, ход, разделы),
  `docs/features/sessions.md` (переключатель в Session view и view Subagent-а), `docs/features/flight-recorder.md`
  (вход из Links), `docs/features/work-track.md` (live Day и Week, «Open in Sequence»),
  `docs/features/storage-and-diagnostics.md` (папка `session-states`, 35 дней, без текста).
- Guide — Topic-и в `src/renderer/guide/topics/<id>/`, реестр — `src/shared/guide/registry.ts`; Topic `sessions` есть.

## Что строить

1. Пять английских страниц из «Что происходит» описывают поведение Epic-а так, как оно влито, и их переводы в
   `docs/features/ru/` говорят то же самое; оглавление — `docs/features/README.md`, если меняются названия разделов.
2. Что Epic не делает — словами раздела «Не в этом Epic-е» spec-а: Linked machine, Month без live, нет шагов Subagent-ов
   Codex в старых ходах.
3. `CONTEXT.md`: термин хода агента (Ход / Turn, раздел) и Sequence — с определениями из раздела «Слова» spec-а.
4. Статья Guide о Sequence и live Work track: раздел Topic-а `sessions` или новый Topic — выбор в «Итог»; en и ru.

## Где в коде

- `docs/features/transcripts-and-usage.md`, `docs/features/sessions.md`, `docs/features/flight-recorder.md`,
  `docs/features/work-track.md`, `docs/features/storage-and-diagnostics.md`, `docs/features/README.md` и их пары в
  `docs/features/ru/`
- `CONTEXT.md`
- `src/shared/guide/registry.ts`, `src/renderer/guide/topics/sessions/` (или новый Topic)
- `test/unit/guide.test.tsx`

## Готово, когда

- [ ] Страницы en и ru говорят одно и то же; `node scripts/check-feature-docs.mjs` — exit 0.
- [ ] Страница Storage and diagnostics называет папку `session-states`, срок 35 дней и что текста в журнале нет.
- [ ] В `CONTEXT.md` есть термины хода и Sequence.
- [ ] Статья Guide есть в en и ru; `test/unit/guide.test.tsx` зелёный.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
