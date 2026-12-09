# 14: Документация — feature page EN и RU, термин в CONTEXT.md, статья Guide

Type: task
Status: claimed 2026-12-09T12:56Z
Branch: worfy-epic-overview/14
Blocked by: 06, 07, 08, 09, 11, 12, 13
Source: [spec.md](../spec.md), «Ticket-ы», 14; «Решение»; «Решено советником» («Имя»); «Волны», Wave 6

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Английские страницы Feature правят Ticket-ы своего поведения (ADR-0088); перевод в `docs/features/ru/` в PR с
  поведением не считается и отстаёт.
- Страницы об обзоре Epic-а нет. Ticket в focus mode описывает `docs/features/workflow.md`, рамку Epic-а —
  `docs/features/epic-frames.md`, Results и Library — `docs/features/results.md`, панель Project-а —
  `docs/features/project-panel.md`.
- Термина «Epic overview» в глоссарии `CONTEXT.md` нет.
- Guide — Topic-и в `src/renderer/guide/topics/<id>/`, реестр — `src/shared/guide/registry.ts`.

## Что строить

1. Feature page `docs/features/epic-overview.md` (имя — предложение) и перевод `docs/features/ru/epic-overview.md`: вид
   на всё окно, входы, вкладки, материалы и открытие на месте, прототип вживую и права его страницы, правка по
   разделам в Full mode («not in main yet», «Save» → docs PR) и в Silent mode (запись в Workflow folder со сверкой
   версии), «Undo», что только для чтения, Linked machine, большие Epic-и; оглавление — `docs/features/README.md`.
2. Поправить `docs/features/workflow.md`, `docs/features/epic-frames.md`, `docs/features/results.md` (фильтр Library по
   Epic-у, прототип из материалов), `docs/features/project-panel.md` и их пары в `docs/features/ru/`.
3. `CONTEXT.md`: термин Epic overview.
4. Статья Guide об обзоре Epic-а: новый Topic или раздел Topic-а `workflow` — выбор в «Итог».

## Где в коде

- `docs/features/epic-overview.md`, `docs/features/ru/epic-overview.md` (новые)
- `docs/features/README.md`, `docs/features/workflow.md`, `docs/features/epic-frames.md`, `docs/features/results.md`,
  `docs/features/project-panel.md` и их пары в `docs/features/ru/`
- `CONTEXT.md`
- `src/shared/guide/registry.ts`, `src/renderer/guide/topics/` (`workflow` или новый Topic)

## Test-ы

`node scripts/check-feature-docs.mjs` и test-ы Guide в `pnpm test` (`test/unit/check-feature-docs.test.ts`,
`test/unit/guide-content.test.tsx`, `test/unit/guide-lag.test.ts`).

## Готово, когда

- [ ] Страницы en и ru говорят одно и то же; `node scripts/check-feature-docs.mjs` — exit 0.
- [ ] Страницы Workflow, Epic frames, Results и Project panel описывают новые входы и связи.
- [ ] В `CONTEXT.md` есть Epic overview.
- [ ] Статья Guide есть в en и ru; test-ы Guide зелёные.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
