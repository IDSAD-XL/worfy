# 14 — Новый Topic Assistant: агент Machine над всеми Project-ами

Type: task
Status: claimed 2026-12-15T19:08Z
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `sessions` («uncovered: assistant»); находка `page-assistant` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`assistant.md` (608 строк) — Assistant: собственный агент worfy, один на Machine, над всеми её Project-ами. Он
замечает работу, которая стоит или ждёт пользователя, говорит почему и готовит следующий шаг. Сам он делает только
короткий закрытый список внутренних действий worfy, остальное предлагает. Кода не пишет, Epic не ставит в очередь,
ничего не публикует вне worfy. Каждое пробуждение — новая Claude Code Session вне Project-ов, без Node на Canvas.
Выключен, пока пользователь не включит (`assistant.md:3-9`). Это не Orchestrator и не Terminal AI. Topic-и
`projects`, `browser` и `map-of-worfy` упоминают его мимоходом.

Что на странице (строки на базовом commit-е):

- Включение: переключатель в Settings → Assistant → General (`assistant.md:15`), предложение раз на Machine (`:25`),
  знакомство (`:42`).
- Раздел Assistant — первая секция rail (`assistant.md:83`); карточки Schedules (`:143`).
- Duties и Action modes (`assistant.md:257`, `:277`); что делают действия закрытого списка (`:290`); Settings →
  Assistant → Duties (`:310`); пауза после 5 проигнорированных предложений (`:317`); Memory (`:323`).
- Проверки источников (`assistant.md:350`): рабочие часы (`:380`), время (`:385`), сбои (`:390`).
- Пробуждения, дневной предел и расход (`assistant.md:429`, `:433`, `:446`, `:482`).
- Уведомления (`assistant.md:515`); чего Assistant никогда не делает (`:562`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/assistant/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'assistant', title: 'Assistant', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры.
3. **Простой уровень.** Что это и чем отличается от Orchestrator-а; включение; раздел в rail; Duties и Action modes;
   уведомления.
4. **Under the hood.** Пробуждение — новая Session без Project-а; закрытый список действий; проверки источников и
   рабочие часы; дневной предел пробуждений и оценка расхода; пауза после игнорирования; что он никогда не делает.
5. **Scene** — Machine, Project-ы, Assistant над ними, предложение → пользователь. **Flow** — событие → attention core в
   main → пробуждение → предложение. Цвета — существующие группы.
6. **`topic.json`.** Источник `assistant.md` — sha базы PR-а; `files` — из разделов «Implementation».
7. Блок Map от Ticket-а 25 уже называет `assistant`. Ссылки — только на Topic-и с origin/main. Ссылку на будущий
   `schedules` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `assistant.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `assistant.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `assistant`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Assistant: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Assistant.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/assistant/`
- `src/shared/guide/registry.ts`
