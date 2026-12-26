# 483 — Русские страницы docs/features догоняют английские после batch-ей 44–46

Type: task
Status: done 2026-12-26T09:10Z
PR: #3498
Blocked by: None — can start immediately
Source: `node scripts/feature-docs-lag.mjs`, 2026-12-26 на `c0b23c1c7`: отстали семь страниц

## Что происходит и что делаем

1. Шесть страниц `docs/features/ru/` приводятся к английским: `updates`, `schedules`, `app-shell`, `assistant`, `gate-and-github`, `product-session`. `masking.md` сюда не входит: английскую страницу меняет ticket 482, перевод идёт следом.
2. Три неточных места исправляются на обоих языках: путь «Settings → Assistant → General → Notifications» в `app-shell.md`; заголовок колонки в таблице chip-ов `gate-and-github.md` (в ней стоит, где виден chip, а не когда); фраза в `schedules.md` о Session, открытой до возврата сообщения.

## Готово, когда

- [ ] `node scripts/feature-docs-lag.mjs` называет только `masking.md`, `node scripts/check-feature-docs.mjs` exit 0.
  - evidence: review pass · PR #3495 · - - · e6775b562e1597c72e10661110126c1ba624ceba
- [ ] CI PR-а зелёный.

## Где в коде

- `docs/features/`, `docs/features/ru/`

## Чего не делаем

Код не меняется.

## Итог

Агент прочитал шесть страниц целиком на обоих языках, Orchestrator прочитал каждую изменённую строку. Путь в Settings сверен с `src/renderer/settings/AssistantSection.tsx`. Остальной английский текст с кодом не сверялся.
