# 502 — Русские страницы docs/features догоняют английские после batch-а 50

Type: task
Status: claimed 2026-12-27T14:40Z
Blocked by: None — can start immediately
Source: batch 50 меняет английские страницы (ticket-ы 498–501), 2026-12-26

## Что происходит и что делаем

Страницы `docs/features/ru/`, которые называет `node scripts/feature-docs-lag.mjs`, приводятся к английским. Идёт последним в своей Wave: другие ticket-ы меняют английские страницы.

## Готово, когда

- [ ] `node scripts/feature-docs-lag.mjs` не называет ни одной страницы, `node scripts/check-feature-docs.mjs` exit 0.
- [ ] CI PR-а зелёный.

## Где в коде

- `docs/features/ru/`

## Чего не делаем

Код и английские страницы не меняются.
