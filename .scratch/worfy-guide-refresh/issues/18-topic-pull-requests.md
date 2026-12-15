# 18 — Новый Topic Pull requests: PR inbox, Review mode и вид Changes Ticket-а

Type: task
Status: claimed 2026-12-15T19:24Z
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `workflow` («uncovered: pr-inbox», «uncovered: changes»); находки `page-pr-inbox`, `page-changes` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Две страницы без Topic-а, обе про чтение изменений.

`pr-inbox.md` (510 строк) — PR inbox Project-а, в интерфейсе «Pull requests»: открытые PR пользователя и review
requests к нему, сгруппированные по тому, чей ход, с review threads. Публикует только две вещи и только по клику:
ответ, который набросала Session skill-ом `pr-reply` (на Send), и review чужого PR из Review mode (на Submit review)
(`pr-inbox.md:3-11`).

`changes.md` (456 строк) — Changes: что Ticket изменил в своих репозиториях — файлы, строки, commit-ы, прочитанные из
git; при чтении worfy ничего не пишет в репозиторий (`changes.md:3-5`). Topic `workflow` знает только кнопку Changes.

Что на страницах (строки на базовом commit-е):

- Вид Pull requests: где открывается (`pr-inbox.md:17`), две панели (`:29`), пять групп (`:32`), строка списка
  (`:45`), выбранный PR (`:88`), поиск (`:146`).
- Review mode: экран, черновик, комментарии к строкам, Finish review и Submit, Agent review (`pr-inbox.md:193`, `:200`,
  `:211`, `:219`, `:240`, `:279`).
- Draft replies и Send (`pr-inbox.md:290`, `:298`, `:326`); раздел sidebar и переключатель в Project settings
  (`:392`, `:398`); Linked machine (`:402`).
- Changes: что читается и от какой базы (`changes.md:11`, `:20`), области (`:34`), ничего не пишется (`:75`); вид
  Changes на всё окно, без View button, ← Canvas и Esc (`:122`, `:126`, `:138-139`, `:145`); комментарии к строкам (`:272`); PR (`:400`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/pull-requests/` по образцу `topics/terminal/`: `topic.json`,
   `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'pull-requests', title: 'Pull requests', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`). Есть View button и команда палитры «Pull requests»: ключ не равен слову
   команды и не отнимает у неё первое место (урок пилота).
3. **Простой уровень.** Группы по тому, чей ход; threads и ответ через `pr-reply` только на Send; Review mode и Submit
   review; вид Changes Ticket-а и комментарии к строкам.
4. **Under the hood.** Только два действия пишут в GitHub и только по клику (ADR-0105, ADR-0112); чтение при открытии;
   база и области Changes; ничего не пишется в репозиторий.
5. **Scene** — GitHub → PR inbox → группы → ответ или review (по клику) → GitHub; Ticket → Changes. **Flow** — gh/GitHub
   → main → вид. Цвета — существующие группы.
6. **`topic.json`.** Источники `pr-inbox.md`, `changes.md` — sha базы PR-а; `files` — из их разделов «Implementation».
7. Блок Map от Ticket-а 25 уже называет `pull-requests`. Ссылки — только на Topic-и с origin/main (`gate-and-github`,
   `workflow`). Ссылку на будущий `code-stories` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат `pr-inbox.md` и `changes.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `pull-requests`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Pull requests: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Pull requests.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/pull-requests/`
- `src/shared/guide/registry.ts`
