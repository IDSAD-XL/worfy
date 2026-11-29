# 08: Quarantine четырёх flaky-файлов и починка до срока

Type: task
Status: open
Blocked by: —
Risk: high
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 7; «Откуда», «Flaky test-ы»; «Ticket-ы», 08; «Риски»
(«Quarantine прячет настоящую поломку»)

Кто: агент. Глубина ревью — `high`, затем max-review (`Risk: high`: Quarantine меняет то, что держит `ci-ok`).
`test/quarantine/**` — путь проверки worfy (worfy-harness-guarantees, Q4 (а)): trail ниже его называет.

## Что сделать

Падения job-ов CI за месяц вне массовых поломок: `test/contract/harness-scripts-1.test.ts` — 27 на 17 несвязанных
ветках; `test/e2e/autopilot-faults.spec.ts` — 13 на 8; `test/e2e/limits-vendors.spec.ts` — 12 на 8 (и самый длинный
красный `main`, 23,6 h 2026-11-13); `test/e2e/evidence-capture.spec.ts` — 9 на 7, два раза flaky на той же SHA.

1. **Какие test-ы.** По log-ам упавших job-ов последних 30 дней (`gh run view --job <id> --log-failed`, фильтр по имени
   файла) — имена упавших test-ов каждого файла, платформа, текст падения; с последнего исправления test-а
   (`git log -- <файл>`) падения были? Test, который больше не падает после исправления, — в «Итог», без записи.
2. **Записи Quarantine** по правилам `test/quarantine.ts` (шапка `:1-40`): одна запись `test/quarantine/<id>.json` на
   test — `runner` (vitest или playwright), `file`, `test`, `platforms`, `reason` (run-ы, job-ы, текст падения,
   гипотезы), `owner: "worfy-dev-speed 08"`, `since` — сегодня, `until` ≤ 14 дней; объявление `quarantined('<id>')` вместо
   `it`/`test`. Предел — 15 записей вида quarantine (сейчас занята одна).
3. **Причина и исправление до `until`.** Для каждой записи — причина (timing, порядок, общий ресурс, нагрузка машины,
   окно до paint), исправление, запись снята. Timeout-ы не поднимать (единый множитель, `rules.md` Profile-а).
4. **Если test не поддаётся** (не меньше двух попыток или дня), покрыт в другом месте и не сторожит разрушающее
   действие — удалить по правилу проекта (решение владельца 2026-10-28) в этом же PR с review; что покрывает его
   поведение — в «Итог».
5. Сколько PR: записи — первым PR (чтобы CI перестал краснеть сразу), исправления — следующими PR того же Ticket-а;
   Ticket `done`, когда все записи сняты.

## Где в коде

- `test/quarantine/` (новые записи), `test/quarantine.ts`, `test/e2e/quarantine.ts` (только читать)
- `test/contract/harness-scripts-1.test.ts` и shell test-ы, которые он запускает (`harness/bin/tests/*.test.sh`,
  `harness/hooks/tests/*.test.sh` — какие именно, видно в log-ах)
- `test/e2e/autopilot-faults.spec.ts`, `test/e2e/limits-vendors.spec.ts`, `test/e2e/evidence-capture.spec.ts` и код, на
  котором они падают (найти при разборе)
- `test/unit/quarantine.test.ts` (пределы записей)

## Готово, когда

- [ ] Записи Quarantine для каждого упавшего test-а четырёх файлов проходят пределы: `pnpm test --
      test/unit/quarantine.test.ts` exit 0; таблица в «Итог»: test, платформа, число падений, run-ы.
- [ ] Для каждой записи — причина в «Итог» и исправление: vitest-test — 20 повторов подряд зелёные локально
      (`WORFY_QUARANTINE=only`, цикл с exit code каждого) и под нагрузкой полного `pnpm test`; e2e-test — зелёный на
      CI этого PR в каждом shard-е, где он идёт (локальный e2e запрещён владельцем).
- [ ] После снятия записей: 0 падений этих test-ов в push run-ах на `main` за 14 дней — число по `gh api` в «Итог»
      (последний PR Ticket-а) или в Ticket 09.
- [ ] Удалённый test (если был) — по правилу проекта, покрытие названо; ни одной записи этих файлов после `until`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head каждого PR, включая Windows verdict.

## Итог
