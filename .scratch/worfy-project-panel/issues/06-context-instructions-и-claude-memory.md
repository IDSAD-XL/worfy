# 06: Вкладка Context — Instructions и Claude memory

Type: task
Status: claimed 2026-12-04T21:57Z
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
- [ ] Component test: вкладка Context показывает Instructions и Claude memory; Open открывает файл.
- [ ] Component test: окно Linked machine — Claude memory и содержимое Instructions не показаны, причина видна.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
