# 07 — На полосе Run-ов Work track только ожидания `restart`

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S16-M6

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `171ecb27b` Work track (лента работы Project-а по времени) строит факты Run-а Autopilot из его journal
(`journalRunFacts`, `src/main/work-track/service.ts:682`). Из ожиданий Run-а на полосу Run-ов идёт только законченное
ожидание `restart` (Run, продолженный после перезапуска worfy): `if (wait.cause !== 'restart' || wait.end === null)
continue` (`:709`), заголовок — `restart` или `restart (<detail>)`.

Выживший mutant S16-M6: `wait.cause !== 'restart' ||` убрано. Каждое законченное ожидание Run-а (Limits, фоновые
задачи, другая Machine) появляется на полосе Run-ов как ожидание `restart`: человек видит перезапуски, которых не было.
Test «gives the Wait `restart` of a continued Run as a fact of that Run»
(`test/contract/work-track-service.test.ts:236`) берёт Run только с ожиданием `restart`.

## Что делаем

Добавить test в `test/contract/work-track-service.test.ts`, блок «the Work track of a Project» (`:179`), рядом с
`:236` и по его образцу.

1. Journal Run-а, как в `:239`–`:246`, и в нём ещё законченное ожидание Limits: строки `limits-hit`, `waiting-until`,
   `resumed`. Их читает в ожидание `limits` тот же разбор journal (`journalFacts`,
   `src/shared/flight-recorder/from-journal.ts`, импорт на `service.ts:48`); образец строк —
   `test/unit/flight-recorder-journal.test.ts:69`.
2. `service().read(PROJECT, WEEK, { wait: true })` (`service`, `:156`).
3. Факты `wait` (`brief`, `:177`) — ровно один, `restart (update)`; факта `wait` со временем ожидания Limits нет.

С mutant-ом там второй факт `wait` с заголовком `restart (…)` на время ожидания Limits.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/work-track-service.test.ts`: с mutant-ом «`wait.cause !== 'restart' ||` убрано»
      (`src/main/work-track/service.ts:709`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/work-track-service.test.ts`), снимает
      mutant (`git checkout -- src/main/work-track/service.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/work-track-service.test.ts` with mutant S16-M6 (wait.cause !== restart removed) exit 1, without it exit 0 · mac - · 838550254049456ac8449549f965e4a257e34502
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/work-track-service.test.ts` exit 0 (27 passed, only the new test added) · mac - · 838550254049456ac8449549f965e4a257e34502
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/work-track-service.test.ts` — критерий 1 (extend: блок «the Work track of a Project», `:179`; образец `:236`)

## Где в коде

- `src/main/work-track/service.ts` — `journalRunFacts` (`:682`), фильтр ожиданий (`:709`).
- `test/contract/work-track-service.test.ts` — `service` (`:156`), `brief` (`:177`), test ожидания `restart` (`:236`).

## Итог

- Новый test `test/contract/work-track-service.test.ts:266` («puts only the Waits `restart` of a Run on the lane of
  Runs…»): journal Run-а с законченным ожиданием Limits (`limits-hit`, `waiting-until`, `resumed`, 14:10–14:20) и
  ожиданием `restart` после update (14:30–14:33). Фактов `wait` ровно один — `restart (update)`; факта `wait` с началом
  14:10 нет.
- Код верен и сейчас: test без mutant-а зелёный (exit 0, 27 test-ов файла), код не менялся.
- Mutant S16-M6 «`wait.cause !== 'restart' ||` убрано» (`src/main/work-track/service.ts:709`) — exit 1, красный только
  новый test: появляется второй факт `restart (five_hour, until …)` на 14:10–14:20.
- Mutant «`||` → `&&`» (`:709`, `wait.cause !== 'restart' && wait.end === null`) — exit 1, красный только новый test.
- Существующие test-ы не менялись; `pnpm typecheck` и `pnpm lint` — exit 0.
