# 21 — Новый Topic Updates: обновление Stable copy и откат

Type: task
Status: claimed 2026-12-15T19:34Z
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `window` («uncovered: updates.md»); находка `page-updates` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`updates.md` (335 строк) — Update заменяет Stable copy новой сборкой `main` вместе с её Harness. Topic `harness`
говорит «Update» только о Harness; слов «Roll back» в Guide нет.

Что на странице (строки на базовом commit-е):

- Где Update работает: только в Stable copy (`updates.md:11`).
- Проверка: через 10 секунд после старта, затем раз в час; Available update — commit `main` с зелёным `ci-ok`, который
  меняет код приложения или Harness (`updates.md:16-20`).
- Где видно: точка на version chip, Settings → General (строки «Updates», «Update automatically», «Roll back to
  previous version»), команда палитры «Update worfy» (`updates.md:36-44`, `:66`, `:76`); установка на границе Wave
  (`:86`).
- Сборка в своём clone (`updates.md:116`), пока идёт сборка (`:134`), рестарт (`:155`), Harness после Update (`:188`,
  `:193`).
- Откат (`updates.md:199`); если новая копия не стартует (`:211`); «What's new» (`:231`); Windows (`:240`); Linked
  machine (`:254`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/updates/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'updates', title: 'Updates', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`). Есть команда «Update worfy»: ключ не равен слову команды и не отнимает у
   неё первое место.
3. **Простой уровень.** Проверка → точка на version chip → сборка → «Restart» → новая копия; Update automatically;
   Roll back; What's new.
4. **Under the hood.** Только Stable copy; что считается Available update; сборка в своём clone в data folder; рестарт,
   когда нет работы; Harness после Update; что делает откат, если новая копия не стартует.
5. **Scene** — GitHub `main` и `ci-ok` → проверка → сборка → Stable copy, откат назад. **Flow** — шаги в main. Цвета —
   существующие группы.
6. **`topic.json`.** Источник `updates.md` — sha базы PR-а; `files` — из раздела «Implementation» (`updates.md:292`).
7. Блок Map от Ticket-а 25 уже называет `updates`. Ссылки — только на Topic-и с origin/main (`harness`,
   `the-window-and-your-data`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `updates.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `updates.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `updates`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Updates: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Updates.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/updates/`
- `src/shared/guide/registry.ts`
