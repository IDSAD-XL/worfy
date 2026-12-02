# 06 — Feature page, ADR и термин Claude memory в глоссарии; ADR называет связь с `worfy-harness-guarantees/06`

Type: task
Status: done 2026-12-02T19:48Z
PR: #2526
Branch: worfy-memory/06
Blocked by: 02, 04
Source: [spec.md](../spec.md), «Ticket-ы», строка 6; «Решения владельца», Q14; «Решено советником» («Имя: Claude
memory, не Memory», граница guard-а с Bash); «Решения по реализации» («ADR»); «Не в этом Epic-е» («Guard защищённых
папок»); «Волны», Wave 3

Кто: агент.

## Что строить

1. **ADR** записывает:
   - auto memory в worfy включена по умолчанию;
   - guard в Autopilot и его границу с Bash: обход через переменные и `cd` шаблон не ловит;
   - раздел Claude memory.
2. **ADR называет Ticket 06 Epic-а `worfy-harness-guarantees`** (guard защищённых областей в любом режиме): исключение
   памяти в его guard-е защищённых папок действует только в Session с человеком, а для Session без человека память
   закрывает этот Epic (Q14).
3. **Feature page** описывает то, что влито Ticket-ами 01–05: раздел Claude memory, guard в Session без человека и
   правила Harness о памяти.
4. **Термин «Claude memory»** с определением — в глоссарии: файлы auto memory Claude Code, одна папка на
   git-репозиторий и машину. Термин отличает его от двух занятых значений слова Memory: память процесса в version
   popover и правила Assistant-а в Settings → Assistant → Memory.

## Где в коде

- `docs/adr/` — ADR.
- `docs/features/` — feature pages, оглавление `docs/features/README.md`; занятые значения слова Memory —
  `docs/features/app-shell.md` (version popover) и `docs/features/assistant.md` (Settings → Assistant → Memory).
- `CONTEXT.md` — глоссарий worfy.
- `.scratch/worfy-harness-guarantees/issues/06-guard-защищённые-области-в-любом-режиме.md` и
  `.scratch/worfy-harness-guarantees/spec.md` — Ticket и spec, которые называет ADR.
- `docs/adr/0117-claude-memory.md`
- `docs/adr/0005-worfy-own-state-inventory.md`
- `docs/features/claude-memory.md`
- `docs/features/ru/claude-memory.md`
- `docs/features/README.md`
- `docs/features/app-shell.md`

## Готово, когда

- [ ] ADR записывает: auto memory включена по умолчанию; guard в Autopilot и его граница с Bash (переменные и `cd`);
      раздел Claude memory.
  - evidence: commit pass · worfy-memory/06: ADR-0117, the Claude memory page (en, ru) and the glossary term · - - · b86326b7dde9348cb7ffe4d8f42511b8c7856b2b
  - evidence: review pass · PR #2526 · - - · 78ac26856edd17d47e3b7265ac386c4c6d62e3ee
- [ ] ADR называет `worfy-harness-guarantees/06`: исключение памяти в guard-е защищённых папок — только для Session с
      человеком; для Session без человека память закрывает `worfy-memory`.
  - evidence: commit pass · worfy-memory/06: ADR-0117, the Claude memory page (en, ru) and the glossary term · - - · b86326b7dde9348cb7ffe4d8f42511b8c7856b2b
  - evidence: review pass · PR #2526 · - - · 78ac26856edd17d47e3b7265ac386c4c6d62e3ee
- [ ] Feature page описывает раздел Claude memory, guard и правила Harness о памяти так, как они влиты Ticket-ами 01–05.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 and 24 test files on documents and Claude memory exit 0 · mac - · b86326b7dde9348cb7ffe4d8f42511b8c7856b2b
  - evidence: review pass · PR #2526 · - - · 78ac26856edd17d47e3b7265ac386c4c6d62e3ee
- [ ] `CONTEXT.md` определяет термин Claude memory и отличает его от Memory в version popover и от Settings →
      Assistant → Memory.
  - evidence: commit pass · worfy-memory/06: ADR-0117, the Claude memory page (en, ru) and the glossary term · - - · b86326b7dde9348cb7ffe4d8f42511b8c7856b2b
  - evidence: review pass · PR #2526 · - - · 78ac26856edd17d47e3b7265ac386c4c6d62e3ee
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46954671545/job/143727831105 · ci - · 78ac26856edd17d47e3b7265ac386c4c6d62e3ee

## Итог

Только документы. PR вливается после PR #2524 (Ticket 05): всё, что сказано о правке и удалении, сверено с веткой
`origin/worfy-memory/05` на `8cf3eed22`, а не с `main`.

- **ADR-0117** — `docs/adr/0117-claude-memory.md`: auto memory по умолчанию, hook в Session без человека и его граница с
  Bash, правила Harness, раздел и его запись, имя, связь с `worfy-harness-guarantees/06`. Чего spec не называл (какие
  папки пишутся, Trash, подтверждение, своя строка), решил Orchestrator в Ticket-е 05 — ADR так и говорит.
- **ADR-0005** — Amendment от 2026-12-02: файлы Claude memory пишутся по действию пользователя. Счётчика и указателя
  записей у ADR-0005 нет, править больше нечего.
- **Feature page** — `docs/features/claude-memory.md` и её первый перевод `docs/features/ru/claude-memory.md`
  (`same-pr`); строка в `docs/features/README.md`. `docs/features/ru/README.md` и прочие переводы не правились: так велит
  ADR-0088.
- **`docs/features/app-shell.md`** — строка Claude memory в таблице разделов Settings: без неё таблица была неполной.
  `assistant.md` не правилась: ни одна её фраза не стала неверной.
- **`CONTEXT.md`** — термин Claude memory, отличённый от Memory в popover-е версии и от Settings → Assistant → Memory.
- **Модули Ticket-а 05** названы на странице именем файла и папкой, а не путём: `scripts/check-feature-docs.mjs` требует,
  чтобы путь существовал, а до merge #2524 его нет.

Где сверено (`main` — `b52aafec1`, ветка — `8cf3eed22`):

- auto memory не включается и не выключается: `grep` по `src/main` — `autoMemory` и `DISABLE_AUTO_MEMORY` только в
  `src/main/claude-home/memory.ts`; preset и `settingSources` — `src/main/vendors/claude/options.ts:930-931`;
- hook, его папки и границы: `src/main/agent/memory-guard.ts` (шапка, `memoryToolDecision`, `claudeMemoryFolders`),
  `src/main/vendors/claude/options.ts:648`, `:958`, `src/main/vendors/claude/query.ts:317`, `:499`,
  `src/main/vendors/claude/session.ts:683`; test-ы — `test/unit/memory-guard.test.ts` (переменная и `cd`),
  `test/unit/agent-query-factory.test.ts:174`, `test/contract/orchestrator-relaunch.test.ts:285`; у Codex hook-а нет —
  `grep` по `src/main/vendors/codex`; что отказа нет в `WORFY_GUARD_LOG` — его пишет только guard Harness-а, а
  `memory-guard.ts` ничего не пишет. Фоновые агенты памяти, `CLAUDE_MEMORY_STORES` — из «Итог» Ticket-а 02, кодом worfy
  не проверяются;
- guard Harness-а: `harness/lib/protected-areas.cjs:146-149` (`openPlaces`, исключение безусловное),
  `harness/hooks/guard.mjs:2119`; Q14 — `.scratch/worfy-harness-guarantees/spec.md:608-614` и ADR-0115;
- правила: `harness/hooks/rules/orchestrator.md:150-163`; кто их получает — `forThisSession` в
  `harness/hooks/inject-rules.mjs` (Product Session и Assistant не получают), Subagent — `harness/hooks/hooks.json`
  (только `common`);
- чтение и раздел: `src/main/claude-home/memory.ts`, `src/shared/claude-memory.ts`, `src/main/ipc/claude-memory.ts`,
  `src/shared/ipc/claude-memory.ts` (каналы `local`), `src/renderer/claude-memory/ClaudeMemoryPanel.tsx`,
  `src/renderer/settings/ClaudeMemorySection.tsx` (order 46 после Assistant 45, группа Agents);
- правка и удаление, на ветке: `src/main/claude-home/memory-write.ts` (`entryOf`, `replace`, `saveMemoryFile`,
  `withoutEntry`, `planOf`, `deleteMemoryFile`), `memoryDirOfRepo` в `src/main/claude-home/memory.ts`, `writableDir` в
  `src/main/ipc/claude-memory.ts`, `EntryActions.tsx`, `drafts.ts`, `locks.ts`; тексты экрана — ещё и по
  `test/unit/settings-claude-memory-edit.test.tsx`.

Проверки: `pnpm lint` (в нём `node harness/bin/evidence-check --changed --root .scratch`) — exit 0; `pnpm typecheck` —
exit 0; 24 файла test-ов о документах и Claude memory — exit 0; `story-check` — exit 0; gate fast — exit 0 с «nothing
ran» (в diff только документы, это не зелёный). Полный `pnpm test` не гонялся: в нём contract test-ы запускают настоящий
Claude Code, а бриф это запрещает; его гонит CI. `git merge-tree` с веткой Ticket-а 05 — без конфликтов.

Что увидено при сверке, но не правилось: отказ guard-а памяти не попадает в журнал Run-а, хотя spec («Как поймём, что
работает») ждёт, что отказы видны, — они видны только в transcript-е; папку внутри репозитория Project-а, которую назвал
`settings.json` самого пользователя, worfy пишет по его действию (записано в Amendment).
