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

## Итог

Приведены 26 страниц `docs/features/ru/`: 13, которые отстали после batch-а 48, и те, чьи английские страницы меняет batch 49 (в их заголовке `same-pr`). Агенты прочитали страницы целиком на обоих языках, Orchestrator прочитал изменённые строки. На `main` без batch-а 49 русские страницы говорят больше английских, поэтому PR вливается вместе с ним. С кодом русский текст сверялся только в неясных местах.
