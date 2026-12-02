# 182 — Модели по ролям в Edit profile: модель и effort для implementer, reviewer, scout и verifier

Type: task
Status: done 2026-12-02T23:53Z
PR: #2547
Branch: worfy-polish/182
Blocked by: None — can start immediately
Source: решение владельца 2026-11-28 (тема claude-projects-parity, Q5, пункт 5д: «все да») —
[просьба Product Session](../../../docs/product/claude-projects-parity/для-orchestrator-а-polish.md), раздел 3;
[заметка темы](../../../docs/product/claude-projects-parity/research-что-уже-есть-разговор-library-удобства.md),
раздел C, строка C16.

Кто: агент. Глубина review — `medium`.

## Что происходит

- В Profile поля модели и effort ролей Harness есть: `agents` с ролями implementer, reviewer, scout и verifier,
  модель `sonnet` или `opus`, effort `low`, `medium` или `high` (`harness/profiles/draft.schema.json:135-143`).
- В UI эти поля пишет только Eco mode: Sonnet с effort medium для каждой роли (`docs/features/orchestrator-modes.md:30-31`).
- В форме «Edit profile…» их нет (`docs/features/projects.md:434-441`; в `src/renderer/projects/EditProfile.tsx` нет
  `agents`).

## Что строить

1. В форме Edit profile — поля модели и effort для ролей implementer, reviewer, scout и verifier.
2. Значения — те, что допускает схема Profile; правку проверяет Harness по схеме, как остальные поля формы
   (`docs/features/projects.md:434-441`).
3. Feature page `docs/features/projects.md` (абзац об «Edit profile…») называет новые поля.

## Где в коде

- `src/renderer/projects/EditProfile.tsx` — форма Edit profile.
- `harness/profiles/draft.schema.json` — поле `agents`.
- `docs/features/projects.md`, `docs/features/orchestrator-modes.md`.

## Готово, когда

- [ ] В Edit profile есть модель и effort для implementer, reviewer, scout и verifier; сохранённое значение попадает в
  `agents.<role>.model` и `agents.<role>.effort` Profile-а. Test на это, красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx test/contract/profile-edit.test.ts` exit 0 (51 passed; red before the change: 6 failed) · mac - · 523928102353be1e4a721a6014bd62ed5e7df3ee
  - evidence: review pass · PR #2547 · - - · ff060bbeaa4ff273ae2edb15cb9d7715eabb1b48
- [ ] Правку проверяет Harness по схеме Profile; отказ виден под полем, как у других полей формы.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx test/contract/profile-edit.test.ts` exit 0 (51 passed; red before the change: 6 failed) · mac - · 523928102353be1e4a721a6014bd62ed5e7df3ee
  - evidence: review pass · PR #2547 · - - · ff060bbeaa4ff273ae2edb15cb9d7715eabb1b48
- [ ] Feature page называет новые поля Edit profile.
  - evidence: commit pass · worfy-polish/182: model and effort of each agent role in Edit profile · - - · 523928102353be1e4a721a6014bd62ed5e7df3ee
  - evidence: review pass · PR #2547 · - - · ff060bbeaa4ff273ae2edb15cb9d7715eabb1b48
- [ ] (вручную) Владелец смотрит форму «Edit profile…» в Stable copy: поля моделей по ролям выглядят и стоят, как
  остальные поля формы.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46990184665/job/143868847549 · ci - · ff060bbeaa4ff273ae2edb15cb9d7715eabb1b48

## Итог

В форме «Edit profile…» появился раздел «Agent roles»: модель и effort для implementer, reviewer, scout и verifier, восемь
списков выбора с «default» первым. Каждое значение — отдельное поле Profile-а (`agents.<role>.model`,
`agents.<role>.effort`), его проверяет и пишет `bin/profile-set`, как остальные поля формы; отказ виден под полем.
«default» — значения в Profile нет. Роль, которую не трогали, остаётся как была.

Выбор там, где ticket молчит:
- Прежние значения Eco mode не хранит: on пишет Sonnet/medium всем ролям, off удаляет `agents` и `workflow.agents` — решение
  владельца Q12 (worfy-throughput 60). Это не менялось. Молча друг друга форма и Eco mode не отменяют: оба пишут только при
  том fingerprint, который прочитали. Eco mode переключили при открытой форме — Save отказан («The profile changed since you
  opened it»); роли сохранили после чтения меню — щелчок Eco mode ничего не пишет и показывает toast. Что on заменяет, а off
  очищает значения ролей, говорит строка под полями формы и tooltip Eco mode (`src/renderer/session/modes/eco-mode.ts`, файл
  вне раздела «Где в коде»: правка по слову брифа).
- Save при включённом Eco mode меняет только выбранную роль; Eco mode остаётся включённым (он смотрит на `workflow.agents`).
- Списки выбора — константы `AGENT_MODELS` и `AGENT_EFFORTS` в `src/shared/agent/plan-preset.ts`, рядом с ролями; test
  сверяет их с `harness/profiles/draft.schema.json`. `fable` и effort `max` схема не допускает, их в форме нет.
- Очищенная роль оставляет в Profile пустой объект (`"scout": {}`): это делает `bin/profile-set`, по схеме это то же, что
  отсутствие. Явный `null` (`"model": null`), написанный руками, Save убирает, как и у остальных полей формы.
- Русская страница не менялась: ticket называет только английскую.

Проверки:
- красный test сначала: `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx test/contract/profile-edit.test.ts`
  — exit 1, 6 failed; после правки — exit 0, 51 passed.
- Test-ы модулей renderer/projects, renderer/session/modes, shared/ipc и main/ipc: 18 файлов — exit 0, 514 passed; 12
  файлов — exit 0, 287 passed; 13 файлов — exit 0, 366 passed, 1 skipped.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0. `pnpm test` и gate fast не запускались
  (слово брифа: Mac занят eval-ом, полный набор идёт в CI).
- 9 мутантов — все красные: effort не поле; `agents` одним полем; полей нет; в списке haiku; нет effort high; нет «default»;
  нет verifier; список effort пишет модель; нет строки об Eco mode.
- Пункт «вручную» (mac stable) и вид в обеих темах — за владельцем; `ci-ok` на head PR ждёт Orchestrator.
