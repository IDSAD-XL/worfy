# 06: Вкладка Context — Instructions и Claude memory

Type: task
Status: done 2026-12-05T00:56Z
PR: #2633
Branch: worfy-project-panel/06
Blocked by: 03
Source: [spec.md](../spec.md), «Ticket-ы», 06; «Решение», 5; «Решено советником» («Context»); «Решения по реализации»
(«Модули» → список инструкций Project-а в main, «Права»); решения владельца Q53; истории 37, 38; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Claude memory показывает Settings → Claude memory: `src/renderer/settings/ClaudeMemorySection.tsx`, компонент
  `src/renderer/claude-memory/ClaudeMemoryPanel.tsx`, чтение в main — `src/main/claude-home/memory.ts`, канал
  `src/main/ipc/claude-memory.ts` (Epic `worfy-memory`).
- Списка файлов, которые читают агенты Project-а, в worfy нет.
- Files во вкладке Context нет (Q53).

## Что строить

1. Вкладка Context панели Project-а, два блока.
2. **Instructions** — список файлов, которые читают агенты Project-а: CLAUDE.md репозитория, личный CLAUDE.md, AGENTS.md,
   `rules.md` Profile-а, правила Harness-а. У каждого — откуда он, размер и Open. Список строит main; файлы только
   читаются.
3. **Claude memory** — компонент из Settings как есть.
4. Права: Claude memory и содержимое Instructions — только на своей Machine; окно Linked machine видит причину, почему
   их нет.

## Где в коде

- `src/main/projects/instructions.ts` (новый, имя-предложение), канал — в `src/shared/ipc/projects.ts` или свой новый
- `src/renderer/project-panel/` — вкладка Context (новый файл)
- `src/renderer/claude-memory/ClaudeMemoryPanel.tsx`, `src/renderer/settings/ClaudeMemorySection.tsx`
- `src/main/claude-home/memory.ts`, `src/main/ipc/claude-memory.ts`
- `test/unit/project-instructions.test.ts` (новый), `test/unit/project-panel-context.test.tsx` (новый)

## Готово, когда

- [ ] Unit test на fixture-Project: Instructions перечисляет CLAUDE.md, личный CLAUDE.md, AGENTS.md, `rules.md`
      Profile-а и правила Harness-а с источником и размером; отсутствующий файл не выдумывается; в папки Project-а и
      `~/.claude` ничего не записано.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-instructions.test.ts` exit 0 · mac - · 13759eec3152f2cfeedbeea9a34ad3aeb47af615
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-instructions.test.ts test/unit/project-instructions-app.test.ts` exit 0 · mac - · 35c6016586230ad76b081e101424c5b8d3ab24f4
  - evidence: review pass · PR #2633 · - - · 26b1b6f9d24b42644177cd4b34ef15471963466d
- [ ] Component test: вкладка Context показывает Instructions и Claude memory; Open открывает файл.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-context.test.tsx test/unit/project-panel.test.tsx` exit 0 · mac - · 13759eec3152f2cfeedbeea9a34ad3aeb47af615
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-context.test.tsx test/unit/project-panel.test.tsx test/unit/project-instructions-app.test.ts` exit 0 · mac - · 35c6016586230ad76b081e101424c5b8d3ab24f4
  - evidence: review pass · PR #2633 · - - · 26b1b6f9d24b42644177cd4b34ef15471963466d
- [ ] Component test: окно Linked machine — Claude memory и содержимое Instructions не показаны, причина видна.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-context.test.tsx` exit 0 · mac - · 13759eec3152f2cfeedbeea9a34ad3aeb47af615
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-context.test.tsx` exit 0 · mac - · 35c6016586230ad76b081e101424c5b8d3ab24f4
  - evidence: review pass · PR #2633 · - - · 26b1b6f9d24b42644177cd4b34ef15471963466d
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47454967271/job/145472289118 · ci - · 26b1b6f9d24b42644177cd4b34ef15471963466d

## Итог

Красные test-ы первыми: `test/unit/project-instructions.test.ts` и `test/unit/project-panel-context.test.tsx` упали до
кода (модулей не было, вкладки Context не было), потом 16 из 16 зелёные. Локально `pnpm lint` и `pnpm typecheck` —
exit 0, test-ы 16 файлов затронутых модулей (панель, Claude memory, каналы, `link-access`, contract `ipc`) — exit 0
(449 test-ов); весь `pnpm test` и gate fast не запускались — по брифу их гоняет CI.

- **Список в main** — `src/main/projects/instructions.ts`: CLAUDE.md каждого репозитория, личный CLAUDE.md папки
  конфигурации Claude Code (`claudeConfigDir`), AGENTS.md каждого репозитория, `rules.md` Profile-а и правила Harness-а.
  Только `stat`: файла нет или это папка — строки нет; ссылка — размер файла, на который она ведёт.
- **Канал** — свой домен `projectInstructions` (`src/shared/ipc/project-instructions.ts`, обработчик
  `src/main/ipc/project-instructions.ts`), оба канала `local`. Репозитории — как у Claude memory (`appRepos` из
  `src/main/ipc/claude-memory.ts`, теперь экспортирован), папка Profile-а — `bin/profile` (`readProfileFolder`), правила
  Harness-а — из папки плагина, который грузят Session-ы: `sessionHarnessPlugin(currentHarness().kind)` из
  `src/main/vendors/claude/options.ts` (копия этой сборки; `null` у старого Harness-а — строк нет), а не
  `<Harness home>/plugin`.
- **Open** — окно шлёт id файла, main строит список заново, находит файл, после `realpath` требует расширение `.md` и
  открывает `shell.openPath`. Отказ системы и чужой id — причина под списком.
- **Вкладка** — `src/renderer/project-panel/ContextTab.tsx`, между Work и Session (`ProjectPanel.tsx`, `tab.ts`), два
  блока: Instructions (имя, откуда, размер, Open) и Claude memory — `ClaudeMemoryPanel` без правок. Текст причины Linked
  machine для Claude memory вынесен в `CLAUDE_MEMORY_ELSEWHERE` и общий с Settings.
- Feature page-и (английские): `docs/features/sessions.md` — вкладки Work, Context, Session, абзац о Context и строка
  таблицы файлов; `docs/features/claude-memory.md` — та же панель во вкладке Context. Перевод в `docs/features/ru/` не
  правился (ADR-0088), полная страница — Ticket 12. Вне следа ещё `test/unit/project-panel.test.tsx`: список вкладок и
  проход стрелками теперь с Context.

Mutant-ы, все красные: папка считается файлом (`instructions.ts`, 1 test), Open без проверки `.md` (1), правила
Harness-а и у старого Harness-а (1), отказ `shell.openPath` проглочен (`project-instructions.ts`, 1), окно Linked
machine показывает данные (`ContextTab.tsx`, 1), Open шлёт путь вместо id (`ContextTab.tsx`, 1).

Решено по ходу, где Ticket и spec молчат:

- «Правила Harness-а» — то, что плагин отдаёт Session-ам: `hooks/rules/common.md` (всем агентам),
  `hooks/rules/orchestrator.md` (Orchestrator-у) и личный `user/rules.md` из папки Harness-а. Плагин — тот, что грузят
  Session-ы: копия этой сборки и при установленном плагине, и без Harness-а вовсе; у старого Harness-а Session-ы плагина
  не грузят, и строк Harness-а нет. `product.md`, `assistant.md`, `compaction.md` не показываются: их читают не агенты Project-а.
- Project из нескольких репозиториев — CLAUDE.md и AGENTS.md каждого, в порядке Profile-а, «Repository <имя>».
- Не показываются `CLAUDE.local.md`, `.claude/CLAUDE.md`, CLAUDE.md во вложенных папках и skills: spec называет пять
  видов файлов, не больше.
- Окно Linked machine не показывает и сам список файлов, не только содержимое: оба канала `local`, и окно main-у
  ничего не шлёт; в каждом блоке своя причина.
- `shell.openInEditor` не подошёл: он отказывает в пути вне Project-а, а личный CLAUDE.md, Profile и Harness лежат вне
  него.
- Размер — как у chip-ов вложений (`formatSize`: B, KB, MB).

### Раунд 2 (после REJECTED на PR #2633)

- Правила Harness-а брались из `<Harness home>/plugin/hooks/rules` и только при установленном плагине. Теперь — из папки
  `sessionHarnessPlugin`: без Harness-а строки есть (копия сборки), при установленном — правила копии сборки, а не
  установленной. Test-ы `none` и `legacy` в `test/unit/project-instructions.test.ts`.
- Новый `test/unit/project-instructions-app.test.ts` — default export обработчиков, как `claude-memory-app.test.ts`:
  store, layout, Electron, копия сборки, найденный Harness и `bin/profile` подменены; личный CLAUDE.md — из
  `CLAUDE_CONFIG_DIR`, а не из Claude home; `rules.md` Profile-а по корню Project-а; Open отдаёт найденный файл
  `shell.openPath`. HOME указывает в fixture.
- Вкладка: неудачное чтение списка — «Not read: …» (test); другой Project сбрасывает строки и причину прежнего сразу
  (`key` у блока Instructions, test).
- Mutant-ы раунда, все красные: правила из `<Harness home>/plugin` при `plugin` (app test, 2), `profileDir: null`
  (app test, 3), `claudeHome()` вместо `claudeConfigDir()` (app test, 1), проверка `pluginDir` обращена (unit, 4), без
  `key` (component, 1), ошибка списка как пустой список (component, 1).
- Проверено: test-ы 17 файлов затронутых модулей — exit 0 (459 test-ов), `pnpm typecheck` и `pnpm lint` — exit 0.
  Gate fast и весь `pnpm test` не запускались — их гоняет CI.
