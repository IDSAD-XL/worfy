# 17 — Новый Topic Code stories: рассказ об изменении и Story view

Type: task
Status: claimed 2026-12-15T19:18Z
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `workflow` («uncovered: code-stories»); находка `page-code-stories` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`code-stories.md` (440 строк) — Code story: короткий рассказ о готовом изменении для человека, который отвечает за
код. Он из шагов: ключевой кусок diff, что код делает, зачем, что сломается без него, какому требованию отвечает, чего
не покрывают test-ы. Три вида: PR story (пишет implementer в свой PR), Epic story (пишет Subagent Orchestrator-а до
merge последнего PR Epic-а с кодом), story по кнопке (worfy строит по запросу). Всё показывает Story view
(`code-stories.md:3-9`). В Guide есть только слово в другом Topic-е.

Что на странице (строки на базовом commit-е):

- Файл story (`code-stories.md:20`); три вида (`:71`); проверка `story-check` (`:93`).
- Переключатель `code_stories.pr` и merge guard: с ним `land` не сливает PR Ticket-а, пока в head нет ровно одной его story с зелёным `story-check`
  (`code-stories.md:114`, `:122-124`);
  Epic story и `land` (`:152`).
- Story view: где открывается (`code-stories.md:226`), входы (`:232`), один шаг на экран (`:249`), story по кнопке
  (`:283`), вопрос о строках (`:314`), «Check yourself» (`:328`), отметки прочтения (`:333`), Linked machine (`:338`).
- Чего нет (`code-stories.md:428`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/code-stories/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'code-stories', title: 'Code stories', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры.
3. **Простой уровень.** Три вида story; где открыть (Ticket, рамка Epic-а, PR); один шаг на экран; вопрос о строках;
   «Check yourself» и отметки прочтения.
4. **Under the hood.** Файл story и `story-check`; переключатель `code_stories.pr` и merge guard в `land`; story по
   кнопке; чего нет.
5. **Scene** — implementer → PR story, Subagent → Epic story, кнопка → story; все в Story view. **Flow** — файл → watcher
   → Story view. Цвета — существующие группы.
6. **`topic.json`.** Источник `code-stories.md` — sha базы PR-а; `files` — из разделов «Implementation» (`code-stories.md:186`, `:375`).
7. Блок Map от Ticket-а 25 уже называет `code-stories`. Ссылки — только на Topic-и с origin/main (`workflow`,
   `gate-and-github`). Ссылку на будущий `pull-requests` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `code-stories.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `code-stories.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `code-stories`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Code stories: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Code stories.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/code-stories/`
- `src/shared/guide/registry.ts`
