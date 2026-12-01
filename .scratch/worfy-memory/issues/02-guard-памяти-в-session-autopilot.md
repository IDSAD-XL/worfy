# 02 — Guard памяти в Session Autopilot: отказ на запись в папку памяти, «есть ли человек» на каждом вызове

Type: task
Status: done 2026-12-01T14:28Z
PR: #2481
Branch: worfy-memory/02
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 2; «Решение», часть 2; «Решения владельца», Q9 и Q12; «Решено
советником» («Guard — тот же механизм, что у Product Session»); «Решения по реализации» («Модули» → guard); «Решения
по test-ам», Seam 1; «Риски» («Обход guard-а через Bash»); истории 12, 13, 18, 21; «Волны», Wave 1

Кто: агент.

## Что строить

1. **Функция решения:** (tool, его вход, папки памяти, есть ли человек сейчас) → разрешить или отказать с текстом.
2. **PreToolUse hook** — тот же механизм, что guard Product Session. Он стоит в Session-ах, которые стартуют без
   человека; сейчас это Autopilot. Hook ловит:
   - Write, Edit, MultiEdit и NotebookEdit, если путь лежит в папке памяти;
   - Bash, если путь папки памяти есть в тексте команды.
3. **«Есть ли человек»** hook берёт из живого состояния Session на каждом вызове, а не при запуске (Q12).
   Остановленный Autopilot возвращает Session человеку в том же процессе, и после этого «запомни» снова работает. Так
   же устроена проверка разрешений Session: она читает тот же флаг на каждом вызове.
4. **Ответ агенту** — на английском (Harness и код English-only, ADR-0074): «Memory is written only in a Session with a
   person. Put the note into your report.»
5. Session с человеком пишет в память как раньше (история 18).
6. Обход через переменные и `cd` шаблон не ловит. Это известная граница; её записывает ADR (Ticket 06).

Папки памяти функция решения получает на входе. Путь к ним считает правило Ticket-а 01 (`projectDirName`, база из env);
второго правила пути spec не допускает («Своего второго правила не пишем»).

## Где в коде

- `src/main/agent/product-guard.ts` — `productToolDecision`, guard Product Session: образец функции решения.
- `src/main/vendors/claude/options.ts` — PreToolUse hooks Session (`productGuard`, его выбор по `input.kind` при старте
  `query()`); `permissionMode` `bypassPermissions` для Session без человека.
- `src/main/agent/session.ts` — `unattended`, который driver читает на каждом запросе разрешения; `becomeAttended`.
- `src/main/vendors/claude/session.ts` — `liveCanUseTool`: проверка разрешений, которая читает флаг на каждом вызове.
- `src/main/agent/orchestrator.ts` — остановленный Run возвращает Session человеку (`session.becomeAttended`).

## Готово, когда

- [ ] Unit test-ы функции решения: в Session без человека Write, Edit, MultiEdit, NotebookEdit с путём в папке памяти
      и Bash с путём папки памяти в тексте команды получают отказ с текстом «Memory is written only in a Session with
      a person. Put the note into your report.»
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/memory-guard.test.ts` exit 0 · mac - · e7f3673bc34217e1d6ffbe01159dbab0a173a20f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/memory-guard.test.ts test/unit/agent-query-factory.test.ts` exit 0 · mac - · 057adc86ee5f59118dc9c86a2383f859ff5764d3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/memory-guard.test.ts` exit 0 · mac - · 7acbf28c9597388435c6284afb75cdd6b1ae0b88
  - evidence: review pass · PR #2481 · - - · d70eb3c79d04814e24691bd1d718c5e880e12cd4
- [ ] Unit test: те же вызовы в Session с человеком разрешены.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/memory-guard.test.ts` exit 0 · mac - · e7f3673bc34217e1d6ffbe01159dbab0a173a20f
  - evidence: review pass · PR #2481 · - - · d70eb3c79d04814e24691bd1d718c5e880e12cd4
- [ ] Unit test: путь в чужой папке (не папке памяти) guard памяти не останавливает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/memory-guard.test.ts` exit 0 · mac - · e7f3673bc34217e1d6ffbe01159dbab0a173a20f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/memory-guard.test.ts test/unit/agent-query-factory.test.ts` exit 0 · mac - · 057adc86ee5f59118dc9c86a2383f859ff5764d3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/memory-guard.test.ts` exit 0 · mac - · 7acbf28c9597388435c6284afb75cdd6b1ae0b88
  - evidence: review pass · PR #2481 · - - · d70eb3c79d04814e24691bd1d718c5e880e12cd4
- [ ] Unit test (Q12): Session стартует без человека, её возвращают человеку в том же процессе — запись в память после
      этого проходит.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-query-factory.test.ts test/contract/orchestrator-relaunch.test.ts` exit 0 · mac - · e7f3673bc34217e1d6ffbe01159dbab0a173a20f
  - evidence: review pass · PR #2481 · - - · d70eb3c79d04814e24691bd1d718c5e880e12cd4
- [ ] Hook стоит в Session-ах, которые стартуют без человека (сейчас Autopilot), и читает «есть ли человек» из живого
      состояния Session на каждом вызове, а не значение, запомненное при запуске.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-query-factory.test.ts test/contract/orchestrator-relaunch.test.ts` exit 0 · mac - · e7f3673bc34217e1d6ffbe01159dbab0a173a20f
  - evidence: review pass · PR #2481 · - - · d70eb3c79d04814e24691bd1d718c5e880e12cd4
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46643623549/job/142659767562 · ci - · d70eb3c79d04814e24691bd1d718c5e880e12cd4

## Итог

Guard памяти — `src/main/agent/memory-guard.ts` (`memoryToolDecision`, `claudeMemoryFolders`). Его PreToolUse hook
ставит `src/main/vendors/claude/query.ts` в query, который стартует без человека. «Есть ли человек» hook читает на
каждом вызове через `QueryRequest.attended` (`src/main/vendors/claude/session.ts`). Папки памяти — все места, где
Claude Code может держать память: папка override и `<база>/projects/*/memory` для каждой возможной базы. Правило пути
Ticket-а 01 выбирает одну папку из этого набора, поэтому его порядок здесь не повторён.

Известные границы — для ADR Ticket-а 06:

- **Bash.** Путь ловится только по тексту команды. Проходят путь из переменной, относительный путь после `cd`, путь с
  `./`, `..` или glob-ом вместо имени и имя, разрезанное кавычками (`'.cla'"ude"`).
- **`autoMemoryDirectory`.** Setting не читается: память в такой папке guard не видит.
- **Фоновые агенты памяти Claude Code** (`extract_memories`, `auto_dream`) могут писать в память мимо PreToolUse hook-а
  SDK; guard их не останавливает.
- **`CLAUDE_MEMORY_STORES` и память уровня аккаунта** лежат вне `projects/*/memory`; guard их не знает.
- **Другая машина.** Путь, который guard не может разместить (share другой машины), получает отказ, только если в его
  именах есть хвост папки памяти (`.claude\projects\<x>\memory` или последнее имя папки override). Остальные такие
  пути проходят: Project может лежать на share. Имя, которое Windows переписывает, guard ищет только на местах
  `projects`, папки репозитория и `memory`. На настоящем диске Windows (8.3-имена, `\??\`, cwd на UNC) это не проверено.
