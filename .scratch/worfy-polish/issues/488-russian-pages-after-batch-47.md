# 488 — Русские страницы docs/features догоняют английские после batch-а 47

Type: task
Status: claimed 2026-12-26
Blocked by: None — can start immediately
Source: `node scripts/feature-docs-lag.mjs`, 2026-12-26 на `d6e58642a`: отстали пять страниц

## Что происходит и что делаем

1. Пять страниц `docs/features/ru/` приводятся к английским: `masking`, `sessions`, `storage-and-diagnostics`, `updates`, `vendors`.
2. В заголовках `app-shell`, `gate-and-github` и `schedules` вместо `same-pr` стоит настоящий commit.

## Готово, когда

- [ ] `node scripts/feature-docs-lag.mjs` не называет ни одной страницы, `node scripts/check-feature-docs.mjs` exit 0.
- [ ] CI PR-а зелёный.

## Где в коде

- `docs/features/ru/`

## Чего не делаем

Код и английские страницы не меняются. То, что изменят другие ticket-ы того же batch-а, переводится следующим.

## Итог

Агент прочитал пять страниц целиком на обоих языках. Orchestrator прочитал изменённые строки четырёх страниц и раздел о значениях и парах в `masking.md` рядом с английским текстом. Русский текст с кодом не сверялся, кроме двух неясных мест.
