# 05 — Дерево Subagent-ов: строки sidechain и родитель без meta

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r6/05
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M5 и M6

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `b6e5df1a4` дерево Subagent-ов Session-а собирается из двух источников (`src/shared/transcript/subagents.ts`):

- сигналы своего transcript-а Session-а: `subagentSignalsOfLines` (`:308`). Строки, которые старый Claude Code писал за
  Subagent в файл Session-а, помечены `isSidechain` (`src/shared/transcript/parse.ts:87`). `:317` их пропускает:
  `recordEvents(record).filter((entry) => !entry.sidechain)`;
- файлы агентов: `buildSubagentTree` (`:681`) передаёт сигналы каждого файла в `gather` (`:694`) с id его агента, и
  вызов Agent из файла агента A помнит его в `callThread` (`:530`). `parentOf` (`:730`) ищет родителя: по Run-у
  workflow, по `meta.parentAgentId` (`:733`), а без него по `callThread` (`:735`).

Выжившие mutant-ы:

1. M5: убран фильтр `!entry.sidechain` на `:317`. Вложенные вызовы Agent из строк sidechain становятся Subagent-ами
   верхнего уровня Session-а.
2. M6: убрана строка `:735`. Вложенный Subagent без `meta.parentAgentId` встаёт в корень дерева, а не под агента,
   который его вызвал.

Test-ы остаются зелёными. В `test/unit/subagents.test.ts` вложенные Subagent-ы всегда имеют `parentAgentId` в meta
(`:376`, `:432`). Ни один test не подаёт в `subagentSignalsOfLines` строку sidechain с вызовом Agent.

## Что делаем

Добавить test-ы в `test/unit/subagents.test.ts`, в блок `summaryLine and the meta file` (`:327`), рядом с test-ом
`:373` («puts a nested Subagent under its parent by meta.parentAgentId»):

1. `subagentSignalsOfLines([строка assistant с isSidechain: true и tool_use Agent id 'toolu_side']).filter((s) => s.kind === 'call')`
   → `[]`; та же строка без `isSidechain` → один сигнал `call` с `toolUseId: 'toolu_side'`.
2. Файл родителя `subagentFile('p1', { toolUseId: 'toolu_p', agentType: 'implementer' }, [строки вызова Agent 'toolu_c'
   с ответом agentId 'c1', как helper launched, :403])` и файл ребёнка `subagentFile('c1', { toolUseId: 'toolu_c',
   agentType: 'scout' }, [])` без `parentAgentId` → в `buildSubagentTree` ребёнок `c1` стоит под `p1` с `depth: 2`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Test 1 в `test/unit/subagents.test.ts`: с mutant-ом M5 «убрать `.filter((entry) => !entry.sidechain)`»
      (`src/shared/transcript/subagents.ts:317`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/subagents.test.ts`), снимает mutant
      (`git checkout -- src/shared/transcript/subagents.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagents.test.ts` exit 1 with mutant M5 (sidechain filter removed), exit 0 without it · mac - · 5575b1b860980e757a628053bad53a2cb37e08bc
- [ ] Test 2 там же: с mutant-ом M6 «убрать строку `if (record.callThread) return index.byAgentId(record.callThread)`»
      (`:735`) он красный, без mutant-а — зелёный; оба exit code записаны как evidence тем же порядком.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagents.test.ts` exit 1 with mutant M6 (callThread parent line removed), exit 0 without it · mac - · 5575b1b860980e757a628053bad53a2cb37e08bc
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagents.test.ts` exit 0, 48 passed; diff only adds two tests · mac - · 5575b1b860980e757a628053bad53a2cb37e08bc
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/subagents.test.ts` — критерии 1–3 (extend: блок `summaryLine and the meta file`, `:327`; рядом с `:373`; helper `launched`, `:403`)

## Где в коде

- `src/shared/transcript/subagents.ts` — `subagentSignalsOfLines` (`:308`), фильтр sidechain (`:317`), `gather` (`:524`), `callThread` (`:530`), `buildSubagentTree` (`:681`), `parentOf` (`:730`), родитель по `callThread` (`:735`).
- `src/shared/transcript/parse.ts` — флаг `sidechain` из `isSidechain` (`:87`).
- `test/unit/subagents.test.ts` — блок (`:327`), test по meta (`:373`), helper `launched` (`:403`).

## Итог

- Код верен: оба новых test-а зелёные на текущем `subagents.ts`, правки кода нет.
- Два test-а в `test/unit/subagents.test.ts` (`:383`, `:397`), сразу за test-ом по `meta.parentAgentId`:
  строка assistant с `isSidechain: true` и вызовом Agent не даёт сигнала `call`, та же строка без флага даёт один;
  ребёнок `c1` без `parentAgentId` в meta встаёт под `p1` (`depth: 2`), потому что вызов Agent лежит в файле `p1`.
- Helper `launched` (`:403`) объявлен в другом блоке `describe` и в блоке `summaryLine and the meta file` не виден:
  его две строки повторены в test-е 2, сам helper не тронут.
- Mutant M5 (убран `.filter((entry) => !entry.sidechain)`, `subagents.ts:317`): красный test 1, exit 1; без него —
  48 из 48, exit 0.
- Mutant M6 (убрана строка `if (record.callThread) return index.byAgentId(record.callThread)`, `subagents.ts:735`):
  красный test 2, exit 1; без него — exit 0.
- Третий mutant: флаг `sidechain: false` вместо `record.isSidechain === true` (`parse.ts:86`) — красный test 1, exit 1.
- Существующие test-ы не тронуты.
