# 502 — Русские страницы docs/features догоняют английские после batch-а 50

Type: task
Status: done 2026-12-27T14:43Z
PR: #3533
Blocked by: None — can start immediately
Source: batch 50 меняет английские страницы (ticket-ы 498–501), 2026-12-26

## Что происходит и что делаем

Страницы `docs/features/ru/`, которые называет `node scripts/feature-docs-lag.mjs`, приводятся к английским. Идёт последним в своей Wave: другие ticket-ы меняют английские страницы.

## Готово, когда

- [ ] `node scripts/feature-docs-lag.mjs` не называет ни одной страницы, `node scripts/check-feature-docs.mjs` exit 0.
  - evidence: review pass · PR #3532 · - - · e26c94c09de040047babd602d1a333a4e925412c
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3532 · - - · e26c94c09de040047babd602d1a333a4e925412c

## Где в коде

- `docs/features/ru/`

## Чего не делаем

Код и английские страницы не меняются.
