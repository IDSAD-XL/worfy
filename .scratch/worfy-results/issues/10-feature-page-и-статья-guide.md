# 10: Feature page EN и RU, статья Guide

Type: task
Status: claimed 2026-12-07T14:29Z
Branch: worfy-results/10
Blocked by: 04, 06, 07, 08, 09, 12, 13
Source: [spec.md](../spec.md), «Ticket-ы», 10; «Решение»; «Решено советником»; «Волны», Wave 6

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Английские страницы Feature правят Ticket-ы своего поведения (ADR-0088); перевод в `docs/features/ru/` в PR с
  поведением не считается и отстаёт.
- Страницы о Results и Library нет. Evidence из commit-а меняет `docs/features/evidence.md`; Pinned Card —
  `docs/features/cards.md`.
- Guide — Topic-и в `src/renderer/guide/topics/<id>/`, реестр — `src/shared/guide/registry.ts`.
- Если Ticket 08 отпал (spike не подтвердил способ), страница говорит, что у прототипов рисованная плитка.

## Что строить

1. Feature page `docs/features/results.md` (имя — предложение) и перевод в `docs/features/ru/`: Results в панели,
   какие результаты плитками, строка Code stories, 7 дней тишины, Library (фильтр, поиск, дни, «Show older»), картинки
   Card-ов и прототипов и права страницы при снимке, Pinned Card и «+», Linked machine.
2. Поправить `docs/features/evidence.md` (файл из commit-а), `docs/features/cards.md` (картинка и Pinned Card), страницу
   панели Project-а Epic-а `worfy-project-panel` и их переводы; оглавление — `docs/features/README.md`.
3. Статья Guide о Results и Library: новый Topic или раздел Topic-а `cards` или `projects` — выбор в «Итог».

## Где в коде

- `docs/features/results.md`, `docs/features/ru/results.md` (новые)
- `docs/features/README.md`, `docs/features/evidence.md`, `docs/features/cards.md`, `docs/features/code-stories.md`,
  страница панели Project-а (Ticket 12 Epic-а `worfy-project-panel`) и их пары в `docs/features/ru/`
- `src/shared/guide/registry.ts`, `src/renderer/guide/topics/` (`cards`, `projects` или новый Topic)

## Готово, когда

- [ ] Страницы en и ru говорят одно и то же и называют права страницы при снимке; `node scripts/check-feature-docs.mjs`
      — exit 0.
- [ ] Страницы Evidence и Cards описывают новое поведение.
- [ ] Статья Guide есть в en и ru; test текстов Guide зелёный.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
