# 598: Harness: второй заход при занятом файле, откат переименованного файла, долгий test

Type: task
Status: done 2026-12-30T12:19Z
PR: #3674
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
  - evidence: test-run pass · after the review: seven new cases of land-base and one of viewport-store.test.ts red before the fix; 16 mutants of land red · mac - · 2b67914224deff4491ba01f0ef6d1894b49a67ad
  - evidence: review pass · PR #3673 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] `profile-set-move-recover` (все части) — каждая быстрее 70 секунд на Mac в одиночку; число проверок до и после — в «Итог».
  - evidence: test-run pass · five parts exit 0: person 59 s, system-files 52 s, refuse 45 s, recover 36 s, copies 30 s; checks 304 before, 311 after · mac - · 14047ae79b16aaff510bb8607fd98c23419ca2ff
  - evidence: review pass · PR #3673 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Все `*.test.sh`, которые называют изменённый файл, `start-context.test.sh`, `plugin-neutral.test.sh`, `skill-blocks.test.sh` — exit 0.
  - evidence: test-run pass · 48 .test.sh files of the Harness exit 0, start-context, plugin-neutral and skill-blocks among them; every land test again on the last code · mac - · 14047ae79b16aaff510bb8607fd98c23419ca2ff
  - evidence: test-run pass · after the review: every land test, the changed shell tests, start-context, plugin-neutral and skill-blocks exit 0 · mac - · 2b67914224deff4491ba01f0ef6d1894b49a67ad
  - evidence: review pass · PR #3673 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3673 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b

## Где в коде

- `harness/bin/{land,qmd-collections,qmd-install,wave-brief}`, `harness/lib/{rename-busy,workflow-move}.cjs`, `src/main/storage/json-file.ts`, `harness/skills/{continuous-audit,owner-check}/SKILL.md`.

## Итог

- **До кода.** Один запрос qmd: `docs/features/harness.md` (повтор rename), ticket-ы 546 и worfy-pr-review/08. Запрета на решение ниже там нет.
- **Занятый файл, `harness/`.** Через `lib/rename-busy.cjs` теперь пишут `qmd-collections` (index.yml), `qmd-install` (файл ответа), `wave-brief --save` и marker
  перехода в `lib/workflow-move.cjs`. Profile в `qmd-collections` ждал уже после ticket-а 596. Rename папок и замков (`qmd-copy.cjs`, `write-lock.cjs`) не менялся: он не
  кладёт файл поверх читаемого.
- **Занятый файл, `src/`.** `json-file.ts` по умолчанию пишет и откладывает нечитаемый файл через `moveWhenFree`: до полусекунды на Windows, на других системах один
  вызов. Исключения — Layout и камера Canvas (`viewports.json`): их запись повторяется сама. Layout после первой неудачи, а камера всегда обходятся одним вызовом, как и раньше, чтобы main не стоял. Для этого `src/main/layout/store.ts` и
  `src/main/layout/viewports.ts` называют `renameSync` сами; этих файлов нет в «Где в коде», но без этих строк их поведение изменилось бы.
- **`land`, файл под прежним именем.** Подтвердилось: `LAND=green` на пропавшей работе, в том числе когда новый файл лёг тем же commit-ом или через rename. Теперь имя
  засчитывается, только если под ним тот же файл: в нём осталась хотя бы половина того, что было в файле PR-а в какой-либо момент, сколько бы нового в нём ни было. Удалили и вернули,
  переименовали и вернули, переписали на месте, дописали другой файл — засчитывается, как раньше.
- **`land`, revert с нечитаемым SHA.** Подтвердилось для файла, который был в основной ветке до PR-а. Файлы, добавленные в commit-е, где файл PR-а исчез, считаются возможным его
  продолжением: такой revert — «не проверено», а не merge.
- **Skill-ы.** `continuous-audit` и `owner-check` в Silent mode дают готовый блок с `workflow-commit`. Test запускает его в Silent Project-е и даёт настоящему guard-у.
- **Долгий test.** Пять частей по темам и общий `profile-set-move-world.sh`; fingerprint читается один раз на каждый текст Profile. До: 304 проверки, 172 с. После: 311 —
  все прежние по именам, три новые о занятом marker-е и проверка настоящего home в каждой части. Секунды на Mac в Low Power Mode под нагрузкой других агентов: `person` 59, `system-files` 52,
  `refuse` 45, `recover` 36, `copies` 30. Предел не менялся.
- **`coverage.json`.** Новых имён test-ов он не требует: `bin/tests/` в него не входит, `harness-evals.test.ts` зелёный. Добавлен `bin/wave-brief` к тем, кто зовёт `rename-busy.cjs`.
- **Mutant-ы, все красные.** `land`: без `replaced`; без `maybe`; `maybe` не следует за rename; без `-B`; «тот же файл» всегда да, всегда нет и от большего из двух; только последнее и только первое
  содержимое; содержимое не переходит с rename; чужой файл поверх; правка делает чужой файл своим; возврат поверх чужого не засчитан; пустые строки считаются; CR остаётся; длинная строка не режется. Остальное: обычный rename в `qmd-collections`, `qmd-install`, `wave-brief`, `workflow-move.cjs`; временный файл остаётся. Для `src/` и skill-ов вместо
  mutant-а — test-ы, красные на прежнем коде.

Известные пределы:
- Файл меньше 400 байт, переименованный и заменённый другим в одном commit-е, git не показывает как rename, и `land` считает его тем же. Так же, как раньше, засчитываются submodule,
  заменённый другим, и файл, который убрал сам merge commit, если потом его имя занял другой файл.
- История с merge-ами читается `land`-ом как одна линия. Если первый родитель merge-а — main, то файл, переименованный или переписанный в ветке и удалённый в main, может дать red, хотя работа в main.
  Это редко, и ошибка в сторону того, что посмотрит человек.
- Одна длинная строка режется на куски по 64 байта, как в git: новое значение другой длины в первой её половине сдвигает все куски после него, и файл, который удалили и вернули с ним, считается другим.
- Небольшой файл из частых строк (licence header, import-ы), на место которого лёг большой чужой с теми же строками, считается тем же файлом, как и до этого Ticket-а. В истории этого репозитория такого не было.
- Секунды новых частей в `test/harness-shell-tests.ts` — оценка, не замер.

Замечено, не сделано: свой rename без повтора остался в `src/main/window.ts`, `src/main/insights/outbox.ts`, `src/main/link/secrets.ts`, `src/main/harness/qmd.ts`, `src/main/ipc/first-run.ts` и ещё в нескольких местах `src/main`.

После первого review (одно замечание med, четыре low, исправлены все):
- `land` отвечал red, когда к файлу PR-а дописали файл больше него и удалили тот. Теперь сходство считается от прежнего файла, а не от большего из двух.
- Файл сравнивается со всем, что в нём было, начиная с содержимого PR-а, а не только с последним; содержимое переходит вместе с rename.
- Текст режется, как в git: без CR перед концом строки, длинная строка по 64 байта. Пустые строки в отличие от git не считаются: иначе файл, который однажды опустошили до пустой строки, был бы похож на любой.
- Камера Canvas не ждёт занятый файл; страница о хранении называет файлы, которые переименовываются одним вызовом.
- Копии трёх наборов историй reviewer-а (100 историй) прошли на трёх версиях `land`. Двенадцать историй, где работа цела, стали из red снова green; ни одна верно узнанная не изменилась.

Не проверено: настоящая Windows, настоящий `gh`, e2e, `gate fast` (весь набор test-ов на этом Mac агентам запрещён), CI. Платный eval не запускался: `owner-check` держит case `owner-check-fail`,
`continuous-audit` — `continuous-audit-severity`; блок Silent mode не проверяет ни один из них.
