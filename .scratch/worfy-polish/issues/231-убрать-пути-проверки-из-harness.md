# 231 — Убрать пути проверки (Verification paths) из Harness: land, guard, профиль, отметка `owner`

Type: task
Status: done 2026-12-07T12:03Z
PR: #2772
Blocked by: None — can start immediately
Source: owner decision 2026-12-07

Кто: агент. Глубина review — `high` (меняется условие merge в `land` и hook guard).

## Что происходит

Владелец 2026-12-07, по опыту тестеров и своему: «Allow verification change» не несёт пользы, функция убирается
целиком. Контроль над файлами проверок остаётся на совести и контроле пользователя: функция по большей части
раздражает, а хороший разработчик и так контролирует свой код.

Сейчас пути проверки ([ADR-0115](../../../docs/adr/0115-harness-guarantees-in-hook-and-land.md), п. 1) держат:

- `harness/bin/land`: PR ждёт, если меняет путь проверки вне trail своего Ticket-а, добавляет путь проверки в trail,
  не называет Ticket или его запись trail старше пути проверки, — пока на head нет commit status `owner`. Режим
  `land --verification <N>` печатает, о чём отметка.
- `harness/hooks/guard.mjs`, раздел 4: Subagent пишет путь проверки, только если его называет trail его Ticket-а
  (`verificationSection`, `trailEdit` и связанные helper-ы); раздел 6 отказывает агенту писать commit status `owner`.
- `harness/lib/verification-paths.cjs` (defaults) и поле Profile-а `verification.paths` (`bin/profile`,
  `profile-rules.cjs`, `profiles/README.md`, `draft.schema.json`); `profile-set` отказывает в полях `verification.*`.

Кнопку в приложении и чтение поля в приложении убирает ticket 232.

## Что строить

1. `land`: убрать проверку путей проверки целиком — ожидание статуса `owner`, `trailAdded`, `predates`, PR без
   Ticket-а, режим `--verification`, примечание `verification paths: …` в строках ready/merged и
   `prs[].result.verification`. Остальные условия merge (`review`, `ci-ok`, Check-и, Code story, красный main,
   documents only) не меняются. `ticketOfBranch` (нужен `--check`) остаётся — перенести его в
   `harness/lib/tickets-place.cjs` или оставить урезанный `ticket-trail.cjs`; что не используется — удалить.
2. guard: удалить раздел 4 в части путей проверки и правило записи trail (`verification-path`,
   `verification-path-no-ticket`, `verification-path-detached`, `ticket-trail-edit`) и `owner` в правиле status-marks
   (`MARK_CONTEXT`, ветка `ticket mark … owner`). Остаются: `ticket-mark-subagent`, `profile-set-merge-fields` (без
   `verification.*`), весь раздел 5 (защищённые области), отметки `review`/`check/*`.
3. Профиль: удалить `harness/lib/verification-paths.cjs`, поле `verification` из `bin/profile`, `profile-rules.cjs`,
   `profiles/README.md`, `draft.schema.json`. Профиль, в котором поле `verification.paths` ещё записано, читается
   без ошибки: поле молча пропускается (test на это).
4. Контракт Harness: удалить кейс `guard-verification-trail` (`src/main/harness/contract/cases.ts`) и его ожидание в
   `test/contract/harness-guarantees.test.ts`; поправить `test/contract/harness-codex-hooks.test.ts`.
5. Test-ы: удалить `harness/bin/tests/land-verification.test.sh`, `harness/hooks/tests/guard-verification.test.sh`,
   `test/unit/verification-paths.test.ts` (и `test/unit/ticket-trail.test.ts`, если модуль удалён; test-ы
   `ticketOfBranch` перенести). Поправить остальные, что их упоминают (раздел «Где в коде»).
6. Документы: термин «Verification path» из `CONTEXT.md`; абзацы о путях проверки в агентах, skill-ах `epic-wave`,
   README Harness и `docs/features` (en и ru). Каждому ADR, где правило записано, — датированный Amendment
   «отменено решением владельца 2026-12-07» (ADR-0115 — с перечнем, что убрано и что осталось; 0067, 0083, 0105,
   0107 — одна строка со ссылкой на Amendment ADR-0115). Тексты ADR выше Amendment не переписывать.

## Где в коде

- `harness/bin/land`
- `harness/hooks/guard.mjs`
- `harness/lib/verification-paths.cjs`
- `harness/lib/ticket-trail.cjs`
- `harness/lib/tickets-place.cjs`
- `harness/lib/profile-rules.cjs`
- `harness/lib/protected-areas.cjs` — только комментарий
- `harness/lib/README.md`
- `harness/bin/profile`
- `harness/bin/TICKETS.md`
- `harness/profiles/README.md`
- `harness/profiles/draft.schema.json`
- `harness/agents/implementer.md`
- `harness/agents/reviewer.md`
- `harness/README.md`
- `harness/skills/epic-wave/step-2-dispatch.md`
- `harness/skills/epic-wave/step-4-land.md`
- `harness/skills/epic-wave/step-4-land-run-and-set.md`
- `harness/skills/epic-wave/step-5-report.md`
- `harness/evals/lib/coverage.json`
- `harness/bin/tests/land-verification.test.sh` — удалить
- `harness/hooks/tests/guard-verification.test.sh` — удалить
- `harness/bin/tests/profile.test.sh`
- `harness/bin/tests/land-story.test.sh`
- `harness/bin/tests/land-world.sh`
- `harness/bin/tests/preflight.test.sh`
- `harness/hooks/tests/guard-cache.test.sh`
- `src/main/harness/contract/cases.ts`
- `test/contract/harness-guarantees.test.ts`
- `test/contract/harness-codex-hooks.test.ts`
- `test/unit/verification-paths.test.ts` — удалить
- `test/unit/ticket-trail.test.ts`
- `CONTEXT.md`
- `docs/features/gate-and-github.md`
- `docs/features/ru/gate-and-github.md`
- `docs/features/harness.md`
- `docs/features/ru/harness.md`
- `docs/features/skills-agents-and-hooks.md`
- `docs/adr/0115-harness-guarantees-in-hook-and-land.md`
- `docs/adr/0067-pipeline-in-profile-and-sha-bound-agent-marks.md`
- `docs/adr/0083-ci-ok-on-every-pr-is-the-merge-condition.md`
- `docs/adr/0105-pr-reply-only-on-the-users-click.md`
- `docs/adr/0107-workflow-read-from-main-branch.md`

## Готово, когда

- [ ] `land` больше не ждёт статуса `owner` и не проверяет пути проверки; режима `--verification` нет; остальные
  условия merge не изменились (test-ы `harness/bin/tests/land-*.test.sh`).
  - evidence: test-run pass · `bash harness/bin/tests/land-check.test.sh` exit 0, `land.test.sh`, `land-story.test.sh` and the other land-*.test.sh exit 0 · mac - · e6e623858c5870e475d8d5dae3f95638823f4f54
  - evidence: review pass · PR #2772 · - - · b3ff9824536e0055f64d5e76564f586c85494f29
- [ ] guard не отказывает Subagent-у в записи бывших путей проверки и не держит `owner` в status-marks; правила
  `ticket-mark-subagent`, `profile-set-merge-fields` и раздел 5 работают как раньше (test-ы `harness/hooks/tests`).
  - evidence: test-run pass · `bash harness/hooks/tests/guard-marks.test.sh` exit 0, guard-merge, guard-areas, guard-cache, guard-pipe, guard-silent exit 0 · mac - · e6e623858c5870e475d8d5dae3f95638823f4f54
  - evidence: review pass · PR #2772 · - - · b3ff9824536e0055f64d5e76564f586c85494f29
- [ ] Профиль со старым полем `verification.paths` читается без ошибки; поля нет в схеме и README профиля.
  - evidence: review pass · PR #2772 · - - · b3ff9824536e0055f64d5e76564f586c85494f29
- [ ] Ни одного упоминания `verification-paths.cjs`, `land --verification` и «Allow verification change» в
  `harness/`, `CONTEXT.md` и `docs/features` (grep); ADR-ы получили Amendment.
  - evidence: commit pass · worfy-polish/231: remove the verification paths from the Harness · - - · e6e623858c5870e475d8d5dae3f95638823f4f54
  - evidence: review pass · PR #2772 · - - · b3ff9824536e0055f64d5e76564f586c85494f29
- [ ] `pnpm lint`, `pnpm typecheck`, test-ы затронутых модулей и все `harness/**/tests/*.test.sh` — exit 0.
  - evidence: review pass · PR #2772 · - - · b3ff9824536e0055f64d5e76564f586c85494f29
- [ ] `ci-ok` зелёный на head PR, и push run `main` после merge зелёный.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47812043427/job/146614435201 · ci - · b3ff9824536e0055f64d5e76564f586c85494f29

## Итог

Код — ветка `worfy-polish/231`.

**Что изменилось.**
- **`land`.** Ожидание commit status `owner`, проверка путей проверки против trail-а Ticket-а, `trailAdded`, `predates`,
  ожидание PR без Ticket-а, режим `land --verification`, примечание `verification paths: …` в строках и
  `prs[].result.verification` удалены. Остальные условия merge (draft, `ci-ok`, `review`, Check-и, Code story, красный
  main, documents only) не тронуты. `ticketOfBranch` (его читает `land --check`) перенесён в
  `harness/lib/tickets-place.cjs`; `harness/lib/ticket-trail.cjs` и `harness/lib/verification-paths.cjs` удалены.
- **guard.** Раздел 4 держит только `ticket-mark-subagent` и `profile-set-merge-fields` (без `verification.*`); правила
  `verification-path*` и `ticket-trail-edit` удалены, файловый tool проходит только раздел 5. `owner` убран из
  `status-marks` (`MARK_CONTEXT`, ветка `ticket mark … owner`). Поле `ticket` строки журнала отказов осталось, всегда
  `null`. `shellTargets` потерял ветки, нужные только путям проверки (glob-источник, `symlink`, опция `areas`).
- **Профиль.** `bin/profile` молча выбрасывает поле `verification` с любым значением; `profile-rules.cjs`,
  `draft.schema.json` и `profiles/README.md` поле больше не знают.
- **Test-ы.** Из `land-verification.test.sh` случаи draft, CI check профиля, `land --check`, documents only, base branch
  и tickets root перенесены в новый `harness/bin/tests/land-check.test.sh`; случаи путей удалены вместе с файлом.
  `guard-verification.test.sh` заменён на `harness/hooks/tests/guard-marks.test.sh` (`ticket mark`, `profile-set`,
  журнал отказов; запись бывших путей проверки Subagent-ом разрешена). `guard-cache.test.sh` переписан на команды
  раздела 6 (`git push`, merge через `gh`). `test/unit/ticket-trail.test.ts` переименован в
  `test/unit/tickets-place.test.ts` (только `ticketOfBranch`). Кейс contract set-а `guard-verification-trail` удалён.
- **Документы.** Термин «Verification path» убран из `CONTEXT.md`; абзацы убраны из агентов, skill-ов `epic-wave`,
  README Harness и `docs/features` (en и ru). ADR-0115 получил Amendment 2026-12-07 с перечнем, ADR-0067, 0083, 0105 и
  0107 — по строке со ссылкой на него.

**Вне trail-а и почему.** Новые файлы `land-check.test.sh` и `guard-marks.test.sh` — чтобы не потерять test-ы, не
связанные с путями проверки. `guard-merge.test.sh` — его случаи `owner` теперь проверяют, что запись разрешена.
`harness/skills/ship-ticket/implementer-finish.md` — одно слово `owner`. В `docs/features/pr-inbox.md` и `projects.md`
(файлы Ticket-а 232) убраны только ссылки на удалённые файлы: иначе `check-feature-docs` красный.

**Не сделано здесь.** `cachedTree` в `harness/hooks/hook-cache.mjs` больше никто не вызывает; файл — путь проверки вне
trail-а, его правка — отдельным Ticket-ом. Два test-а `test/contract/profile-edit.test.ts` (файл Ticket-а 232) ждут от
`bin/profile` список путей проверки и красные, пока Ticket 232 не вольётся.
