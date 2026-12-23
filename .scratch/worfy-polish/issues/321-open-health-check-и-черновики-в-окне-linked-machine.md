# 321 — Окно на Linked machine: «Open Health check» и черновики комментариев не начатой Session

Type: task
Status: done 2026-12-23T05:39Z
PR: #3318
Branch: worfy-polish/321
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

- [x] Test на каждое место с «Open Health check»: окно на Linked machine и окно на этой.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/checks-badges.test.tsx test/unit/pr-inbox-view.test.tsx test/unit/pr-search-view.test.tsx --repeats 9` exit 0 · mac - · 6daa838e641931933623f17658f96c9ea7efd177
- [x] Test на ключ черновика, или в «Итоге» сказано, почему он не бывает общим.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes-targets.test.ts --repeats 9` exit 0 · mac - · 6daa838e641931933623f17658f96c9ea7efd177
- [x] Страницы в `docs/features/` обновлены. Mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <the four changed test files>` over 11 mutants, each exit 1 · mac - · 6daa838e641931933623f17658f96c9ea7efd177
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3316 · - - · 7d33bc17c8a06006a8f8edc7f2920287b2b67f70

## Где в коде

- `src/renderer/settings/settings-window.ts` — `openHealthCheck` и места выше
- `src/renderer/session/quote-store.ts` — `quoteKey`

## Итог

**1. «Open Health check» в окне на Linked machine.** Воспроизведено тремя test-ами: в таком окне все три места показывали кнопку.
Теперь правило одно, в новом `src/renderer/settings/OpenHealthCheck.tsx`. В окне на этой Machine — прежняя кнопка. В окне на Linked
machine — строка «Check the gh sign-in on <имя>, in its Health check»; пока имя не пришло, вместо него «the Linked machine». Строка стоит в
карточке chip-а «GitHub sign-in», в статусе Pull requests и в сообщении поиска по PR.

**2. Черновики не начатой Session: ключ не бывает общим, код не менялся.**

- Без id Session в списке «To» может быть только Orchestrator: Session Node без id туда не попадает (`src/main/changes/targets.ts`).
- Id его Node-а — случайный UUID, его создаёт main своей Machine (`src/main/layout/store.ts`, операция `create` без id). Поэтому при одном id
  Project-а ключи `<Project>/<Node>/not-started` на двух Machine разные.
- Это показывает test в `test/contract/changes-targets.test.ts`: настоящие `Orchestrators` и `LayoutStore` в двух папках данных. С
  постоянным id Node-а он красный.
- Граница: папку данных worfy, скопированную руками на другую Machine, это не разводит. Сам worfy Layout между Machine не переносит.

Осталось: ещё две такие кнопки в `src/renderer/session/Transcript.tsx` — «Open Health check» и «Open Health» под notice-ом Session. В окне
на Linked machine они тоже открывают Health этой Machine. Ticket их не называет, файл занят Ticket-ами 310 и 311: нужен свой Ticket.

Mutant-ы, 11, все красные. Правило: всегда кнопка; всегда строка; нет имени; нет запасного имени; карточка не закрылась; Health не
открыт. Места: правило убрано по очереди из каждого из трёх. Ключ: один id на все Orchestrator Node-ы; Session без id в списке.

Не проверено: две настоящие Machine, собранное приложение и вид строки на экране. gate fast не запускался: полный run делает CI.
