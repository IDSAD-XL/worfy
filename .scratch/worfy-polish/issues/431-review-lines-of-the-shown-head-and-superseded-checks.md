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

- [ ] Test-ы на каждый пункт, красные без исправления; для 2 также: re-run ещё идёт, оба run-а красные, одно имя в двух workflow.
- [ ] Прежние test-ы review, PR-ов и main CI зелёные, mutant-ы красные. `docs/features/gate-and-github.md` и `human-review.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/changes/github.ts`, `src/main/github/prs.ts`, `main-ci.ts`, `pr-review-submit.ts`, `src/renderer/pr-review/ReviewMode.tsx`
- test-ы scan-а: `scans/github/`
