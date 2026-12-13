# 02 — Topic Harness: Codex, установка без приложения, четыре агента, guard

Type: task
Status: claimed 2026-12-13T13:53Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `harness`; находки `harness-*` и строка правил из `page-claude-memory` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `harness` (`src/renderer/guide/topics/harness/`) сверен с `harness.md` и `skills-agents-and-hooks.md` на
`1745e4bb`. С тех пор у страниц 44 и 49 commit-ов. Часть текста уже свежая: «version popover of the footer», «never
replaces a newer Harness».

**Что Topic говорит неверно.**

- `harness-S1`. `agentsNote` «the three roles», `subagentNote` «implementer, reviewer or scout», `step3` «three roles:
  implementer, reviewer and scout». Агентов четыре: ещё `worfy:critic`, opus/high. Critic пишет один файл review для
  Product Session (`skills-agents-and-hooks.md:169-180`, `:240-247`; `harness.md:510`).
- `harness-S2`. «Hooks … rules at the start, the Bash guard before a command, and the Gate when a task is completed» —
  неполно. Таблица hooks теперь — старт Session-а, compaction, ввод status line, журнал вызовов, удержание Stop, lock
  worktree (`skills-agents-and-hooks.md:282-305`). Правила делятся на виды: orchestrator, common, product, assistant
  (`skills-agents-and-hooks.md:314`).
- `harness-S3`. Текст называет только Orchestrator и Subagent-ов. Codex работает на том же плагине с тем же
  `hooks/hooks.json` (`harness.md:663-667`).

**Чего в Topic-е нет (high).**

- `harness-H1`. Установка в Codex: после части Claude Code, если на Machine есть Codex home
  (`harness.md:201-205`); пишет `.codex-plugin/plugin.json` (`:213`) и файлы агентов; своя строка Codex в version
  popover (`:238-249`). После каждой установки или обновления hooks в Codex выключены, пока человек не одобрит их в
  `/hooks`; без этого Autopilot отказывает run на Codex (`:251-256`).
- `harness-H2`. Harness без приложения, в терминале: две команды Claude Code (`harness.md:355-362`), затем
  `machine-check`, `qmd-install`, подключение Project-а и Wave-ы. Что остаётся только в приложении: Autopilot и
  Auto-continue, уведомления, Product Session с Mind map, Cards, Browser, Linked machines (`harness.md:437-439`).

**Чего нет (med).**

- `harness-M1`. Harness, установленный руками (с GitHub или из клона): версия — SHA commit-а, считается установленным,
  version chip показывает `Harness <SHA>` и предлагает Replace с подтверждением (`harness.md:130-147`).
- `harness-M2`. С Vendor accounts установка и каждое обновление идут ещё и в папку каждого аккаунта Claude Code
  (`harness.md:21-27`) и Codex (`:220-223`).
- `harness-M3`. Состояния version chip (Installed, Disabled, outdated, error, строка Codex) и цвет точки
  (`harness.md:30-60`); форма «Move old Harness…» (`:178`).
- `harness-M4`. Guard: защищённые области (`.git/hooks`, `.git/config` и другие, `skills-agents-and-hooks.md:412`,
  `:428`), merge только через `land` (`:433-443`), отказ `ticket mark` Subagent-у (`:397`). В Under the hood сейчас
  только «Bash guard».

**Строка из другой страницы.** Правила `orchestrator` говорят, что идёт в auto memory Claude Code и что никогда
(`skills-agents-and-hooks.md:314-317`). Одна строка в Under the hood. Settings → Claude memory описывает Topic
`sessions` (Ticket 01).

**Схема.** `harness-SC`: Codex — вторая цель установки рядом с «Installed plugin»; в ряду агентов — четвёртая роль,
critic, единственная, которую не запускает работа над кодом. На Flow — CLI плагина Codex и Codex home.

## Что делаем

1. **Простой уровень.** Summary: Harness ставится из приложения или в терминале двумя командами, в Claude Code и в
   Codex. Шаги: установка и version chip с его состояниями; Codex и одобрение hooks в `/hooks`; четыре агента;
   hooks и guard.
2. **Under the hood.** Установка руками (SHA, Replace); папки Vendor accounts; виды правил; guard: защищённые
   области, `land`, отказ `ticket mark` Subagent-у; одна строка о Claude memory из правил. Чисел skills и скриптов
   Topic не называет: страницы расходятся (`harness.md:511` против `skills-agents-and-hooks.md:13`).
3. **Scene и Flow** — по `harness-SC`. Цвета — существующие группы: Codex и Claude Code — `agents`, плагин — `harness`.
4. **`topic.json`.** Источники `harness.md`, `skills-agents-and-hooks.md` — sha базы PR-а.
5. Ссылки только на Topic-и с origin/main. Ссылку на `vendors` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med` и `scene` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `harness`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Harness: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Harness.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/harness/`
