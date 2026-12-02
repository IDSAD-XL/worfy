# 186 — Code story, запущенная с другой машины через Link, падает по таймауту

Type: bug
Status: claimed 2026-12-02T21:46Z
Branch: worfy-polish/186
Blocked by: None — can start immediately
Source: владелец 2026-11-30: «если билдить код стори смотря с другого компа, то он видимо падает в таймаут».
Toast «Failed — stories.make: <machine> did not answer in time».

Кто: агент. Глубина review — `medium`.

## Что происходит

- Владелец смотрит Project другой машины (Linked machine, связь через Link) и жмёт сборку Code story.
- `stories.make` (`src/shared/ipc/stories.ts:309`, handler `src/main/ipc/stories.ts`, `StoryMaker.make` в
  `src/main/stories/by-button.ts`) держит один invoke всю сборку — это минуты.
- Вызов через Link ждёт ответа `CALL_TIMEOUT_MS = 30_000` (`src/main/link/connection.ts:13`);
  `RemoteCalls.call` (`src/main/link/remote-calls.ts:165`) не передаёт свой `timeoutMs`. Через 30 s вызов
  отвечает `stories.make: <machine> did not answer in time` (`remote-calls.ts:178`).
- Сборка на Linked machine идёт дальше и заканчивается. Окно же показывает ошибку
  (`src/renderer/stories/story-build.ts:160`, `make`) и не переходит на `follow` (`story-build.ts:167`), хотя
  `stories.running`, `stories.activity` и `stories.made` (worfy-polish 122) уже умеют показать идущую сборку.
- `stories.build` — та же форма вызова: проверь и его.

## Что строить

1. Окно, получив на `stories.make` (и `stories.build`, если он так же долог) ответ «did not answer in time» или
   «unreachable» при живой связи, не показывает ошибку, а идёт в `follow(target)`: спрашивает `stories.running` и
   показывает идущую сборку, её строки и итог по `stories.made`.
2. Если `stories.running` отвечает `null` (сборка не началась или уже кончилась) — окно показывает готовую story,
   если она сохранена, иначе ту же ошибку, что сейчас.
3. Таймаут Link не поднимается (правило проекта: timeout не поднимаем). Если окажется, что события `stories.*` с
   Linked machine не доходят до окна, — это находка в «Итог» и вопрос владельцу, а не правка таймаута.

## Где в коде

- `src/renderer/stories/story-build.ts` — `make`, `start`, `follow`, `begin`.
- `src/main/link/remote-calls.ts` — тексты `NO_ANSWER` и `unreachable`, которые видит окно.
- Test-ы: `test/unit/story-build-button.test.tsx`, `test/contract/stories-handler.test.ts`,
  `test/contract/remote-calls.test.ts`.

## Готово, когда

- [ ] Сначала красный test: `make` получает «<machine> did not answer in time», `stories.running` отдаёт идущую
  сборку — сейчас окно показывает ошибку. Test красный до правки — в «Итог».
- [ ] После правки окно показывает идущую сборку и потом её итог по `stories.made`: test.
- [ ] `stories.running` отвечает `null` — окно показывает сохранённую story или прежнюю ошибку: test.
- [ ] Обычная ошибка `stories.make` (не таймаут) показывается, как раньше: test.
- [ ] `pnpm lint`, `pnpm typecheck`, все unit и contract test-ы модулей `stories` и `link` — exit 0; `ci-ok` зелёный
  на head PR.
