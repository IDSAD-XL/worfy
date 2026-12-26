# 494 — Русские страницы docs/features догоняют английские после batch-а 48

Type: task
Status: open
Blocked by: None — can start immediately
Source: `node scripts/feature-docs-lag.mjs`, 2026-12-26 на ветке batch-а 48: отстали 13 страниц

## Что происходит и что делаем

Страницы `docs/features/ru/`, которые называет `node scripts/feature-docs-lag.mjs`, приводятся к английским. Идёт последним в своей Wave: другие ticket-ы меняют английские страницы.

## Готово, когда

- [ ] `node scripts/feature-docs-lag.mjs` не называет ни одной страницы, `node scripts/check-feature-docs.mjs` exit 0.
- [ ] CI PR-а зелёный.

## Где в коде

- `docs/features/ru/`

## Чего не делаем

Код и английские страницы не меняются.
