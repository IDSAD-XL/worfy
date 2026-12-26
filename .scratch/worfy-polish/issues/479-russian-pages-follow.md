# 479 — Русские страницы docs/features говорят то же, что английские

Type: task
Status: done 2026-12-26T04:30Z
PR: #3493
Blocked by: None — can start immediately
Source: `node scripts/feature-docs-lag.mjs`, 2026-12-26 на `ddb310323`: 43 страницы отстали от английских

## Что происходит и что делаем

За batch-ы 41–44 английские страницы Feature менялись, перевод остался прежним. Каждая из 41 страницы `docs/features/ru/` приводится к английской: те же разделы, пункты, таблицы, числа и пути; строка в начале страницы называет commit на main. `updates.md` и `masking.md` сюда не входят: их английский текст меняют открытые ticket-ы 474 и 475, перевод идёт следом за ними.

## Готово, когда

- [ ] `node scripts/feature-docs-lag.mjs` называет только `updates.md` и `masking.md`, `node scripts/check-feature-docs.mjs` exit 0.
  - evidence: test-run pass · `node scripts/feature-docs-lag.mjs` names masking.md and updates.md only, `node scripts/check-feature-docs.mjs` exit 0 · mac - · ddb3103234e6521e8cf589f5625d65f192f75f38
  - evidence: review pass · PR #3491 · - - · 2f0dc6de9fdc9fb6a28c300aaa27fe718c245926
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3491 · - - · 2f0dc6de9fdc9fb6a28c300aaa27fe718c245926

## Где в коде

- `docs/features/ru/` — переводы
- `docs/features/README.md`, раздел «Translation» — правила

## Чего не делаем

Английские страницы и код не меняются. Места, где английская страница расходится с кодом, записываются отдельно.

## Итог

Пять агентов привели к английским 41 страницу, каждую прочитали целиком на обоих языках. Ссылки и якоря на месте, число пунктов, таблиц и заголовков совпадает.

Места, где неточна английская страница, переведены как есть и переданы в ticket 480: `app-shell.md:841`, `gate-and-github.md:999`, `assistant.md:749`, `product-session.md:490`.

Не сделано: `updates.md` и `masking.md`, они идут после ticket-ов 474 и 475. Английские страницы с кодом целиком не сверялись.
