# 431 — PR review: комментарий ложится на показанную строку, а вытесненный run не делает PR красным

Type: task
Status: claimed 2026-12-25T04:17Z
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
- [x] Прежние test-ы review, PR-ов и main CI зелёные, mutant-ы красные. `docs/features/gate-and-github.md` и `human-review.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 65 test files of PRs, review, Changes and the main CI: exit 0; 25 mutants red, `pnpm lint` exit 0 · mac - · 5a0968257d5f44829f209732944b1fccd18e4faf
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/changes/github.ts`, `src/main/github/prs.ts`, `main-ci.ts`, `pr-review-submit.ts`, `src/renderer/pr-review/ReviewMode.tsx`
- test-ы scan-а: `scans/github/`

## Итог

- **Дефекты есть.** Пять test-ов scan-а красные на ee1f15a52, с исправлением зелёные.
- **Чужие строки.** `src/main/changes/github.ts` сверяет head по ссылке каждого файла (`blob_url`), без лишнего запроса. Проверено на живых ответах GitHub: файлы added, modified и renamed ссылаются на head, removed — на base. Файлы другого
  head не показываются и не запоминаются. Review mode пишет «The pull request moved · GitHub has the files of …», сразу перечитывает PR, а комментарии draft-а показывает списком. Submit на такие строки не уйдёт.
- **Два run-а одного check-а.** Считается начавшийся позже, по workflow и имени (`withoutSuperseded` в `src/main/github/prs.ts`). Check-и других App workflow не называют и не сливаются. Два с одним временем считаются оба.
- **Main.** То же правило с одной оговоркой: поздний run, который пропустили или отменили, упавший не вытесняет, иначе красный main стал бы зелёным от отменённого повтора. Время «red since» — первый отказ, а не последний повтор.
- **Start review.** Refresh повторяет отказанный запрос, notice уходит при успехе, второго Start review и второго Agent review нет. Напечатанный summary после такого отказа тоже не теряется.
- **Больше 300 файлов.** Файл, которого нет в обрезанном списке, не ошибка: решает GitHub. Строки перечисленных файлов проверяются, как раньше.

Что стоит знать:

- Вне списка файлов: `src/main/ipc/changes.ts` и `src/shared/ipc/changes.ts` (поле `otherHead` в ответе `changes.list`, необязательное для старой версии на Linked machine).
- `docs/features/human-review.md` об этом поведении не говорит ничего, править там нечего. Изменены `gate-and-github.md`, `pr-inbox.md`, `assistant.md`, `changes.md`.
- Пока повтор упавшего run-а на main идёт, commit ничего не говорит, и решает предыдущий.

Проверено: 17 новых test-ов красные на base, 25 mutant-ов красные, `pnpm typecheck`, `pnpm lint`. С `--repeats 9` шесть прежних test-ов `changes-pr.test.ts` красные и на base (общая память ответов GitHub), остальные зелёные. Не проверялись окно
Electron, e2e и Windows. gate fast не запускался: полный run делает CI.
