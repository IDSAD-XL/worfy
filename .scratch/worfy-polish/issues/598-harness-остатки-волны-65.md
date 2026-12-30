# 598: Harness: второй заход при занятом файле, откат переименованного файла, долгий test

Type: task
Status: open
Blocked by: None — can start immediately
Source: замечания review Ticket-ов 594 и 596 (batch 67, PR #3666); gate на Mac 2026-12-30

Кто: агент. Глубина review — `medium`. Номера строк — по main `8d1f44428`.

## Что случилось

- На Windows файл, открытый другой программой, не даёт себя заменить. Ticket 596 дал второй заход шести местам, эти остались без него: `harness/bin/qmd-collections` (index.yml), `harness/bin/qmd-install:127`,
  `harness/bin/wave-brief:514`, `harness/lib/workflow-move.cjs:773`, `src/main/storage/json-file.ts`.
- `land`: файл переименован или удалён, а на старом месте появился новый — он считается уже лежащим в main; откат commit-а с нечитаемым SHA для переименованного и переписанного файла.
- `harness/skills/continuous-audit/SKILL.md:223` и `harness/skills/owner-check/SKILL.md:164` делают commit своими словами, хотя есть `harness/bin/workflow-commit`.
- `harness/bin/tests/profile-set-move-recover.test.sh` один идёт 122 секунды на Mac в Low Power Mode и под нагрузкой не укладывается в предел 360 секунд.

## Что делаем

1. Второй заход при EPERM, EACCES, EBUSY — той же функцией (`harness/lib/rename-busy.cjs`; в `src/` — та, что уже есть для этого). Где он уже есть или не нужен, назвать в «Итог» с доказательством.
2. Два случая `land` — сначала красный test, затем правка.
3. Два skill-а зовут `workflow-commit`.
4. Долгий test разделить по темам, как сделали с `profile.test.sh`, или убрать из него лишние запуски. Предел времени не поднимать, проверок не терять.

## Готово, когда

- [ ] На каждый пункт — test, красный без правки; mutant назван в «Итог».
  - evidence: test-run pass · new cases red on the old code: land-base 5, qmd-collections 2, qmd 1, wave-brief 1, profile-set-move-recover 3, skill-blocks 2, guard-skill-commands 2, json-file.test.ts 3, layout-store.test.ts 1; 15 mutants red · mac - · 14047ae79b16aaff510bb8607fd98c23419ca2ff
- [ ] `profile-set-move-recover` (все части) — каждая быстрее 70 секунд на Mac в одиночку; число проверок до и после — в «Итог».
  - evidence: test-run pass · five parts exit 0: person 59 s, system-files 52 s, refuse 45 s, recover 36 s, copies 30 s; checks 304 before, 311 after · mac - · 14047ae79b16aaff510bb8607fd98c23419ca2ff
- [ ] Все `*.test.sh`, которые называют изменённый файл, `start-context.test.sh`, `plugin-neutral.test.sh`, `skill-blocks.test.sh` — exit 0.
  - evidence: test-run pass · 48 .test.sh files of the Harness exit 0, start-context, plugin-neutral and skill-blocks among them; every land test again on the last code · mac - · 14047ae79b16aaff510bb8607fd98c23419ca2ff
- [ ] `ci-ok` зелёный на head PR.

## Где в коде

- `harness/bin/{land,qmd-collections,qmd-install,wave-brief}`, `harness/lib/{rename-busy,workflow-move}.cjs`, `src/main/storage/json-file.ts`, `harness/skills/{continuous-audit,owner-check}/SKILL.md`.

## Итог

- **До кода.** Один запрос qmd: `docs/features/harness.md` (повтор rename), ticket-ы 546 и worfy-pr-review/08. Запрета на решение ниже там нет.
- **Занятый файл, `harness/`.** Через `lib/rename-busy.cjs` теперь пишут `qmd-collections` (index.yml), `qmd-install` (файл ответа), `wave-brief --save` и marker
  перехода в `lib/workflow-move.cjs`. Profile в `qmd-collections` ждал уже после ticket-а 596. Rename папок и замков (`qmd-copy.cjs`, `write-lock.cjs`) не менялся: он не
  кладёт файл поверх читаемого.
- **Занятый файл, `src/`.** `json-file.ts` по умолчанию пишет и откладывает нечитаемый файл через `moveWhenFree`: до полусекунды на Windows, на других системах один
  вызов. Исключение — Layout: его запись повторяется сама, и после первой неудачи она по-прежнему не ждёт, чтобы main не стоял. Для этого `src/main/layout/store.ts` теперь называет
  `renameSync` сам; файла нет в «Где в коде», но без этой строки его поведение изменилось бы.
- **`land`, файл под прежним именем.** Подтвердилось: `LAND=green` на пропавшей работе, в том числе когда новый файл лёг тем же commit-ом или через rename. Теперь имя
  засчитывается, только если под ним тот же файл: прежний целиком или изменённый не больше чем наполовину. Удалили и вернули, переименовали и вернули, переписали на месте — засчитывается, как
  раньше.
- **`land`, revert с нечитаемым SHA.** Подтвердилось для файла, который был в основной ветке до PR-а. Файлы, добавленные в commit-е, где файл PR-а исчез, считаются возможным его
  продолжением: такой revert — «не проверено», а не merge.
- **Skill-ы.** `continuous-audit` и `owner-check` в Silent mode дают готовый блок с `workflow-commit`. Test запускает его в Silent Project-е и даёт настоящему guard-у.
- **Долгий test.** Пять частей по темам и общий `profile-set-move-world.sh`; fingerprint читается один раз на каждый текст Profile. До: 304 проверки, 172 с. После: 311 —
  все прежние по именам, три новые о занятом marker-е и проверка настоящего home в каждой части. Секунды на Mac в Low Power Mode под нагрузкой других агентов: `person` 59, `system-files` 52,
  `refuse` 45, `recover` 36, `copies` 30. Предел не менялся.
- **`coverage.json`.** Новых имён test-ов он не требует: `bin/tests/` в него не входит, `harness-evals.test.ts` зелёный. Добавлен `bin/wave-brief` к тем, кто зовёт `rename-busy.cjs`.
- **Mutant-ы, все красные.** `land`: без `replaced`; без `maybe`; `maybe` не следует за rename; без `-B`; «похож» всегда да и всегда нет; чужой файл поверх; правка делает чужой файл своим; без последнего
  содержимого; возврат поверх чужого не засчитан. Остальное: обычный rename в `qmd-collections`, `qmd-install`, `wave-brief`, `workflow-move.cjs`; временный файл остаётся. Для `src/` и skill-ов вместо
  mutant-а — test-ы, красные на прежнем коде.

Известные пределы:
- Файл меньше 400 байт, переименованный и заменённый другим в одном commit-е, git не показывает как rename, и `land` считает его тем же.
- Секунды новых частей в `test/harness-shell-tests.ts` — оценка, не замер.

Замечено, не сделано: свой rename без повтора остался в `src/main/window.ts`, `src/main/insights/outbox.ts`, `src/main/link/secrets.ts`, `src/main/harness/qmd.ts`, `src/main/ipc/first-run.ts` и ещё в нескольких местах `src/main`.

Не проверено: настоящая Windows, настоящий `gh`, e2e, `gate fast` (весь набор test-ов на этом Mac агентам запрещён), CI. Платный eval не запускался: `owner-check` держит case `owner-check-fail`,
`continuous-audit` — `continuous-audit-severity`; блок Silent mode не проверяет ни один из них.
