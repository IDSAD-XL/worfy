# 431 — PR review: комментарий ложится на показанную строку, а вытесненный run не делает PR красным

Type: task
Status: done 2026-12-25T16:08Z
PR: #3468
Branch: worfy-polish/431
Blocked by: —
Source: scan github, 2026-12-25; пункты 1–4 показаны красными test-ами на ee1f15a52

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. Автор сделал push, о котором worfy ещё не знает. Start review читает diff с GitHub, на экране строки нового head, а черновик записан на старый: Submit ставит комментарий под чужую строку. `src/main/changes/github.ts:177-181`: `pulls/{n}/files` всегда отдаёт текущий head, ответ хранится под `headOid` запроса (`:226-227`). Проверь, что прочитанные файлы относятся к `headOid`; если нет, не показывай их под старым head, а перечитай PR и скажи об этом. Уже написанные комментарии не теряются.
2. На одном commit-е два run-а одного check-а: первый отменён, второй зелёный (GitHub отдаёт оба, проверено на PR #114). `ciOf` и `checksOf` в `src/main/github/prs.ts` считают PR красным, `main-ci.ts` так же оставляет main красным после повтора run-а. Из check-ов с одним workflow и именем считается самый новый по `startedAt`; для main так же. Отменённый run, который никто не сменил, остаётся failing, как сейчас. Два разных job-а с одним именем в разных workflow не сливаются. Check без времени не вытесняет check со временем.
3. Start review один раз отказал (Profile не ответил за 15 с), и Refresh его больше не запускает: `ReviewMode.tsx` ставит `started.current = true` до ответа. После отказа Refresh повторяет запрос, при успехе notice уходит. Двойного старта и второго Agent review нет.
4. В PR больше 300 файлов, во время review пришёл push: `offLines` в `pr-review-submit.ts` отказывает верному комментарию, потому что `compare` отдаёт не больше 300 файлов. При обрезанном ответе отсутствующий файл не ошибка, решает GitHub.

Test не даёт gh и git дойти до github.com.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; для 2 также: re-run ещё идёт, оба run-а красные, одно имя в двух workflow.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 6 changed test files: exit 0; 17 new tests red on the base · mac - · 5a0968257d5f44829f209732944b1fccd18e4faf
  - evidence: test-run pass · round 1: 19 tests of the run rule red on the round 0 code; 6 changed test files 323 of 324 green, the one 15 s timeout under load (review-comments.test.tsx) green on a rerun of its file · mac - · 3befb813924ab246d2037a563d0a28c7276306fe
  - evidence: test-run pass · round 2: five tests of the time condition red on the code of round 1; github-prs and assistant-main-ci-check with --repeats 9: 159 passed, exit 0 · mac - · 01b80ad5a10299cdf44bc91be2af020dfde68cf0
- [x] Прежние test-ы review, PR-ов и main CI зелёные, mutant-ы красные. `docs/features/gate-and-github.md` и `human-review.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 65 test files of PRs, review, Changes and the main CI: exit 0; 25 mutants red, `pnpm lint` exit 0 · mac - · 5a0968257d5f44829f209732944b1fccd18e4faf
  - evidence: test-run pass · round 1: 27 test files of the change and its neighbours exit 0 on b746c650c, 24 mutants red, pnpm lint exit 0 · mac - · 3befb813924ab246d2037a563d0a28c7276306fe
  - evidence: test-run pass · round 2: 15 test files of both readers and their neighbours: 420 passed, exit 0; 17 mutants red; typecheck and lint exit 0 · mac - · 01b80ad5a10299cdf44bc91be2af020dfde68cf0
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3434 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/changes/github.ts`, `src/main/github/prs.ts`, `main-ci.ts`, `pr-review-submit.ts`, `src/renderer/pr-review/ReviewMode.tsx`
- test-ы scan-а: `scans/github/`

## Итог

- **Дефекты есть.** Пять test-ов scan-а красные на ee1f15a52. С исправлением зелёные четыре. Пятый (отменённый и зелёный run PR-а) остаётся красным: в его fixture у двух run-ов один run id, а check-и одного run-а правило не сливает. Та же форма с разными run id, как отдаёт GitHub, зелёная в `github-prs.test.ts`.
- **Чужие строки.** `src/main/changes/github.ts` сверяет head по ссылке каждого файла (`blob_url`), без лишнего запроса. Проверено на живых ответах GitHub: файлы added, modified и renamed ссылаются на head, removed — на base. Файлы другого
  head не показываются и не запоминаются. Review mode пишет «The pull request moved · GitHub has the files of …», сразу читает PR на GitHub (`prReview.readPull`, без паузы Inbox-а в 30 секунд), а комментарии draft-а показывает списком. Submit на такие строки не уйдёт. Если отстаёт сам GitHub, файлы спрашиваются ещё раз через 5 секунд, один раз на head.
- **Какой run не считается (PR).** Только отменённый: в нём есть CANCELLED, а своего отказа нет. Он уходит целиком, если на том же commit-е есть более новый run того же workflow, который начался не раньше, чем закончились CANCELLED check-и первого. Условие времени нужно потому, что job, остановленный по `timeout-minutes`,
  GitHub тоже отдаёт как CANCELLED: run, который шёл рядом, его не прячет. Run берётся из `detailsUrl`, поэтому уходят и имя нераскрытой
  matrix, и красный `ci-ok`. `ci-ok` узнаётся так: единственный отказ в run-е, и начался после конца всех остальных check-ов. Любой другой отказ оставляет run. Упавший run не прячет никто: `gh` не называет событие. Check без run id, имени
  workflow или времени не прячет и не прячется.
- **Main.** То же правило плюс прежнее: из check-ов с одним именем в двух run-ах считается поздний, если его run начался не раньше, чем закончился прежний check; пропущенный или отменённый упавший не вытесняет. Время «red since» — первый отказ, а не последний повтор.
- **Start review.** Refresh повторяет отказанный запрос, notice уходит при успехе, второго Start review и второго Agent review нет. Напечатанный summary после такого отказа тоже не теряется.
- **Больше 300 файлов.** Файл, которого нет в обрезанном списке, не ошибка: решает GitHub. Строки перечисленных файлов проверяются, как раньше.

Что стоит знать:

- Вне списка файлов: `src/shared/ipc/pr-review.ts`, `src/main/ipc/pr-review.ts`, `src/main/ipc/pr-search.ts` (новый канал `prReview.readPull`), `src/main/ipc/changes.ts` и `src/shared/ipc/changes.ts` (поле `otherHead` в ответе `changes.list`, необязательное для старой версии на Linked machine).
- `docs/features/human-review.md` об этом поведении не говорит ничего, править там нечего. Изменены `gate-and-github.md`, `pr-inbox.md`, `assistant.md`, `changes.md`.
- Настоящий test, который один упал и начался после отмены всех остальных check-ов run-а, неотличим от `ci-ok`: такой run уйдёт.
- Run с test-ом, зависшим до `timeout-minutes`, уйдёт, если другой run того же workflow начался после его остановки.
- На main повтор, запущенный раньше, чем закончился красный `ci-ok` прежнего run-а, его не снимет: main останется красным до следующего зелёного commit-а.
- PR различает workflow по имени (id `gh` не отдаёт): два файла с одним `name` для него один workflow.
- Упавший run PR-а остаётся красным и после зелёного нового run-а, как до ticket-а.
- Пока повтор упавшего run-а на main идёт, commit ничего не говорит, и решает предыдущий.

Проверено: 17 новых test-ов красные на base, 25 mutant-ов красные, `pnpm typecheck`, `pnpm lint`. С `--repeats 9` шесть прежних test-ов `changes-pr.test.ts` красные и на base (общая память ответов GitHub), остальные зелёные. Не проверялись окно
Electron, e2e и Windows. gate fast не запускался: полный run делает CI.

Review, round 1: четыре замечания, все закрыты. Правило «считается поздний check с тем же именем» прятало отказы PR-а и не видело имён отменённой matrix; вместо него правило про отменённый run целиком. 19 новых и изменённых test-ов были
красными до исправления, 24 mutant-а красные. Test `j / k` в `review-mode.test.tsx` иногда падал под нагрузкой и на base: он нажимал клавишу раньше, чем экран отдал ей файлы; теперь ждёт (90 повторов зелёные с `--testTimeout 90000`; со штатными 15 с при load около 95 отдельные повторы не успевают, на base тоже).

Последний run 6 изменённых файлов: 323 из 324 зелёные, один test `review-comments.test.tsx` не успел за 15 с при load около 50; повтор файла зелёный, на base этот test не быстрее. Test-ы экрана для замечаний 3 и 4 на старом коде не запускались, их проверяют mutant-ы.

Review, round 2: одно замечание, закрыто. Test, зависший до `timeout-minutes` (форма run-а 46869624041), прятался за run-ом, который начался через 2 секунды и прошёл; то же условие времени добавлено на main и для check-ов с одним именем. Пять
test-ов красные на коде round 1, 17 mutant-ов красные.
