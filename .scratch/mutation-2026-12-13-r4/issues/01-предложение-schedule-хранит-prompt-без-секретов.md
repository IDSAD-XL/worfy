# 01 — Предложение Schedule хранит prompt без секретов

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `7e9837745` инструмент Assistant-а `schedule_propose` (`src/main/mcp/app-server.ts:800`) делает карточку
предложения новой Schedule. Поля Schedule проходят `scheduleFieldsSchema`, и prompt перед этим очищается от секретов:
`:805` — `prompt: redactSecrets(schedule.prompt)`. Карточку хранит `deps.proposals.create` (`:807`); после Accept
человека из неё делается Schedule.

Выживший mutant: `redactSecrets(schedule.prompt)` → `schedule.prompt`. Test-ы остаются зелёными: ответ агенту и так
проходит `redactSecrets` (`:264`), а test-ы `schedule_propose` (`test/unit/assistant-schedule-tools.test.ts:124`) дают
prompt без секретов. С таким кодом token, который агент вставил в prompt, сохраняется в предложении, а после Accept —
в Schedule, и каждый её запуск отдаёт его агенту.

## Что делаем

Добавить test в `test/unit/assistant-schedule-tools.test.ts`, в блок `schedule_propose` (`:124`): `schedule_propose`
с prompt, в котором есть строка вида GitHub token-а (собрать в test-е по частям, например
`` `ghp_${'a1B2'.repeat(9)}` ``, чтобы файл не держал token целиком). У предложения в `proposals.list()` поле
`schedule.fields.prompt` не содержит этой строки и содержит `[redacted]`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/assistant-schedule-tools.test.ts`: с mutant-ом «`redactSecrets(schedule.prompt)` →
      `schedule.prompt`» (`src/main/mcp/app-server.ts:805`) он красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/assistant-schedule-tools.test.ts`),
      снимает mutant (`git checkout -- src/main/mcp/app-server.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-schedule-tools.test.ts` exit 1 with mutant redactSecrets(schedule.prompt) to schedule.prompt at src/main/mcp/app-server.ts:805, exit 0 without it · mac - · 7c684624a30f862dc9c244c3fd6e637c8a3667a4
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-schedule-tools.test.ts test/unit/assistant-session.test.ts test/contract/assistant-two-machines.test.ts test/contract/worfy-app-tools.test.ts test/contract/assistant-session-claude.test.ts` exit 0 (116 tests); only an it block added · mac - · 7c684624a30f862dc9c244c3fd6e637c8a3667a4
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/assistant-schedule-tools.test.ts` — критерии 1 и 2 (extend: блок `schedule_propose`, `:124`)

## Где в коде

- `src/main/mcp/app-server.ts` — `schedule_propose` (`:800`), очистка prompt (`:805`), `proposals.create` (`:807`).
- `test/unit/assistant-schedule-tools.test.ts` — `world()` (`:65`), блок `schedule_propose` (`:124`).

## Итог

- Новый test «keeps the prompt of the card with its secrets hidden: a token the Assistant put in never reaches the
  proposal» (`test/unit/assistant-schedule-tools.test.ts:140`) вызывает `schedule_propose` с prompt, в котором стоит
  строка вида GitHub token-а, собранная по частям (`:143`). У предложения в `proposals.list()` поле
  `schedule.fields.prompt` не содержит этой строки и равно `Audit the modules with [redacted] as the key.` (`:148`).
- Код верен и сейчас: правки в `src/main/mcp/app-server.ts` нет. Существующие test-ы файла не тронуты — добавлен
  только новый `it`.
- Mutant-ы в своём worktree: «`redactSecrets(schedule.prompt)` → `schedule.prompt`» (`src/main/mcp/app-server.ts:805`)
  — exit 1, красный только новый test; «`prompt: redactSecrets(…)` перед `...schedule`» (spread затирает очищенный
  prompt исходным) — exit 1, тот же test красный. Без mutant-а — exit 0.
