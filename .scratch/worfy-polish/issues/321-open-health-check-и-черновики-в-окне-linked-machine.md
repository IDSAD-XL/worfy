# 321 — Окно на Linked machine: «Open Health check» и черновики комментариев не начатой Session

Type: task
Status: open
Blocked by: 309, 319
Source: замечания implementer-ов тикетов 318 и 320, 2026-12-23; найдено чтением кода, не воспроизведено

Кто: агент. Глубина review — `low`.

## Что происходит

1. В окне на Linked machine GitHub отказал: `checks.*` и `prInbox.get` идут на ту Machine, отказ её `gh`. Кнопка
   «Open Health check» (`src/renderer/canvas/badges/ChecksBadges.tsx`, `src/renderer/pr-inbox/PrInboxView.tsx`,
   `src/renderer/pr-inbox/SearchResults.tsx`) открывает Health этой Machine, где вход может быть исправен.
2. Один репозиторий лежит по одному пути на двух Machine: id Project-а одинаков. Неотправленные комментарии Session,
   которая ещё не назвала свой id, лежат под `<Project>/<Node>/not-started` (`src/renderer/changes/line-comments.tsx`,
   `src/renderer/session/quote-store.ts`) без Machine. Если id Node-а тоже совпал, комментарий одной Machine виден на другой.

## Что делаем

1. В окне на Linked machine вместо кнопки — строка: проверить вход `gh` на той Machine, в её Health check, с её именем.
   Одно правило на все места.
2. Сначала показать test-ом, что ключ бывает общим. Если да — ключ называет Machine, как `ticketKey`
   (`src/renderer/changes/ticket-key.ts`); прежние записи остаются видны на этой Machine. Если нет — сказать в «Итоге».

## Готово, когда

- [ ] Test на каждое место с «Open Health check»: окно на Linked machine и окно на этой.
- [ ] Test на ключ черновика, или в «Итоге» сказано, почему он не бывает общим.
- [ ] Страницы в `docs/features/` обновлены. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/settings/settings-window.ts` — `openHealthCheck` и места выше
- `src/renderer/session/quote-store.ts` — `quoteKey`
