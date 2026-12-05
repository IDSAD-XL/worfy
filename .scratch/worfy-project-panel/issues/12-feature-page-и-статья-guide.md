# 12: Feature page EN и RU, статья Guide

Type: task
Status: claimed 2026-12-05T19:59Z
Branch: worfy-project-panel/12
Blocked by: 06, 09, 10, 11
Source: [spec.md](../spec.md), «Ticket-ы», 12; «Решение»; «Решено советником»; «Риски» («Число в sidebar меняет смысл»:
feature page говорит об этом прямо); «Волны», Wave 6

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Английские страницы Feature правят Ticket-ы своего поведения (ADR-0088); перевод в `docs/features/ru/` в PR с
  поведением не считается и отстаёт.
- Страницы о панели Project-а нет. Старт окна описан как старт на Canvas (`docs/features/app-shell.md`,
  `docs/features/canvas.md`).
- Guide — Topic-и в `src/renderer/guide/topics/<id>/` (`topic.json`, `en.json`, `ru.json`, `Scene.tsx`), реестр —
  `src/shared/guide/registry.ts`.

## Что строить

1. Feature page `docs/features/project-panel.md` (имя — предложение) и перевод в `docs/features/ru/`: старт на разговоре
   Orchestrator-а и «Open worfy on»; панель и её вкладки; Needs you — все виды просьб, порядок, «Sent» и «Not recorded
   yet», ответ на Ticket во время Run-а; In work; Context; место и узкое окно; Linked machine и Read only.
2. Прямо сказать, что «N need you» в sidebar заменил «N PR need you» и «N waits» и считает другое: ожидание команды в
   него не входит, точка Pipeline осталась.
3. Поправить страницы, которые описывают старт на Canvas, rail Session view, карточку Project-а и badge-и, и их
   переводы. Оглавление — `docs/features/README.md`.
4. Статья Guide о панели Project-а: новый Topic или раздел Topic-а `sessions` или `projects` — выбор в «Итог».

## Где в коде

- `docs/features/project-panel.md`, `docs/features/ru/project-panel.md` (новые)
- `docs/features/README.md`, `docs/features/app-shell.md`, `docs/features/canvas.md`, `docs/features/sessions.md`,
  `docs/features/projects.md`, `docs/features/acceptance.md`, `docs/features/autopilot.md` и их пары в
  `docs/features/ru/`
- `src/shared/guide/registry.ts`, `src/renderer/guide/topics/` (`sessions`, `projects` или новый Topic)

## Готово, когда

- [ ] Страницы en и ru говорят одно и то же и называют все виды просьб таблицы spec-а; `node scripts/check-feature-docs.mjs`
      — exit 0.
- [ ] Страницы о старте окна, rail-е, карточке Project-а и badge-ах описывают новое поведение; смена смысла «N need
      you» названа прямо.
- [ ] Статья Guide есть в en и ru; test текстов Guide зелёный.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
