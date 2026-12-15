# 15 — Новый Topic Masking: плейсхолдеры вместо секретов и личных данных

Type: task
Status: claimed 2026-12-15T19:11Z
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `sessions` («uncovered: masking»); находка `page-masking` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`masking.md` (130 строк) — Masking заменяет конфиденциальные значения текста, который worfy даёт агенту,
плейсхолдерами вроде `‹API_KEY_1›`. Модель (Claude Code или Codex) видит плейсхолдер, настоящее значение остаётся на
этой Machine, чат worfy показывает его человеку (`masking.md:3-6`). Topic `projects` упоминает Masking одной строкой.

Что на странице (строки на базовом commit-е):

- Что скрывается: категории и уровни Off, Secrets, Secrets + contacts, All personal (`masking.md:12`, `:30`);
  значение по умолчанию (`:38`); Mask и Detect only (`:41`).
- Где маскирует: каждый текст, который worfy даёт агенту (`masking.md:44`); что worfy оставляет как есть (`:50`);
  строка для модели в первом сообщении (`:54`).
- В поле ввода (`masking.md:58`), подсказки границ (`:67`), в чате (`:72`), на Linked machine (`:77`).
- Настройки: «Masking» в «Project settings…» — уровень, категории, слова Project-а (`masking.md:81`;
  `projects.md:480`).
- Чего Masking не покрывает (`masking.md:84`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/masking/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'masking', title: 'Masking', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры.
3. **Простой уровень.** Текст → Masking → плейсхолдер у модели, настоящее значение у человека. Шаги: уровни; поле ввода
   (щит, «Send as is»); чат и «As the model saw it»; настройки Project-а.
4. **Under the hood.** Таблица плейсхолдеров Session-а на Machine; Mask и Detect only; строка для модели; чего Masking
   не покрывает — честно, отдельным пунктом limits.
5. **Scene** — человек, поле ввода, Masking на Machine, модель видит плейсхолдер. **Flow** — путь текста через main.
   Цвета — существующие группы.
6. **`topic.json`.** Источник `masking.md` — sha базы PR-а; `files` — из раздела «Implementation» (`masking.md:111`).
7. Блок Map от Ticket-а 25 уже называет `masking`. Ссылки — только на Topic-и с origin/main (`sessions`, `projects`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `masking.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `masking.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `masking`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Masking: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Masking.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/masking/`
- `src/shared/guide/registry.ts`
