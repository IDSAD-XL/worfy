# 11 — Новый Topic Vendors: Claude Code и Codex

Type: task
Status: claimed 2026-12-13T14:09Z
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `harness` («uncovered: vendors.md»); находка `page-vendors` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`vendors.md` (322 строки) — функция Vendor: Session работает на агенте Claude Code или Codex. Ни один Topic не
называет её источником. Topic `sessions` упоминает Vendor-а одной строкой. Человек встречает функцию, когда
начинает Session и когда входит в Settings → Vendors.

Что на странице (строки на базовом commit-е):

- Два Vendor-а; Claude Code обязателен (`vendors.md:12`).
- «New session» открывает список «New session on»; Vendor по умолчанию — у Project-а (`vendors.md:17`).
- Orchestrator и Autopilot на Codex (`vendors.md:26`).
- Вход: Settings → Vendors, строка на Vendor (`vendors.md:35`); Vendor accounts — несколько аккаунтов одного Vendor-а
  (`:44`).
- Бейдж Vendor-а (`vendors.md:69`).
- Codex Session: чат (`:76`), запросы разрешений (`:105`), меню «/» (`:117`), Subagent-ы как отдельные threads
  (`:124`), Binding (`:141`), Harness в Codex (`:147`), чего у Codex Session нет — worfy ничего не эмулирует (`:153`).
- Limits по Vendor-ам (`vendors.md:159`); Codex Sessions на Canvas (`:163`); GitHub в Codex Session (`:168`); строка
  «Codex sign-in» в Health check (`:174`); MCP-серверы в Codex (`:187`); поиск по Codex threads (`:193`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/vendors/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts` (обе схемы, чтобы test мог их прочесть).
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец списка, прямо перед `skeleton`
   (spec, решение 4): `{ id: 'vendors', title: 'Vendors', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`). Ключ палитры не равен слову команды палитры и не отнимает у команды
   первое место (урок пилота).
3. **Простой уровень.** Что такое Vendor; выбор в «New session on» и Vendor по умолчанию у Project-а; вход в Settings
   → Vendors и Vendor accounts; бейдж; Orchestrator и Autopilot на Codex.
4. **Under the hood.** Одна граница (seam) для каждого агента в main; чего нет у Codex Session; Subagent-ы Codex;
   Limits по Vendor-ам; MCP и GitHub в Codex Session; строка Codex sign-in в Health check.
5. **Scene** — Project, Vendor по умолчанию, Session на Claude Code или Codex, вход в Settings → Vendors. **Flow** —
   путь «New session» с Vendor-ом до процесса агента. Цвета — существующие группы `scene-colours.ts`.
6. **`topic.json`.** Источник `vendors.md` — sha базы PR-а; `files` — главные файлы со страницы (раздел
   «Implementation», `vendors.md:253`).
7. Блок Map of worfy от Ticket-а 25 уже называет `vendors`: после этого PR он открывает Topic. Ссылки из Topic-а —
   только на Topic-и с origin/main (`sessions`, `harness`, `autopilot`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `vendors.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `vendors.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `vendors`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Vendors: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Vendors.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/vendors/`
- `src/shared/guide/registry.ts`
