# 24 — Topic Terminal: Snippet terminals и закрытие на Windows

Type: task
Status: claimed 2026-12-13T14:08Z
Branch: worfy-guide-refresh/24
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `canvas` (Topic `terminal`); находки `terminal-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

По плану Orchestrator-а `terminal` шёл в одном Ticket-е с `cards` и `browser`. Он выделен в свой Ticket, чтобы на
PR была одна папка Topic-а (spec, «Отступления от плана»).

Topic `terminal` (`src/renderer/guide/topics/terminal/`) сверен с `terminal.md` на `d2ca34cf`. С тех пор у страницы 4
commit-а.

**Что Topic говорит неверно.**

- `terminal-S1`. `step2`: «Closing the Node ends the shell». На Windows закрытие Node-а завершает все процессы под
  shell-ом в дереве процессов, без запроса, и несохранённое в них теряется (`terminal.md:126-128`). На macOS — SIGHUP
  shell-у и его группе процессов, SIGKILL через секунду (`terminal.md:144`).

**Чего в Topic-е нет (high).**

- `terminal-H1`. Snippet terminals: Run на блоке команды в чате Session-а запускает текст блока в том же shell и том же
  registry, без Terminal AI, не больше пяти (`terminal.md:177-188`, `:153`; кнопка — `sessions.md:255`). Это
  отдельный путь запуска: окно передаёт текст для запуска, а не папку (`terminal.md:88`).

## Что делаем

1. **Простой уровень.** Summary и новый шаг — Snippet terminals. Шаг 2 — закрытие на macOS и Windows.
2. **Under the hood.** Snippet terminals в том же registry; предел пять; что закрывает их; путь, где окно передаёт
   текст.
3. **Scene** — второй вход в shell: блок команды чата → Snippet terminal. Flow — если меняется поток.
4. **`topic.json`.** Источник `terminal.md` — sha базы PR-а.
5. Ссылка на `sessions` — Topic есть на origin/main.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит его страница: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale` и `high` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет страницу с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `terminal`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Terminal: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Terminal.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/terminal/`
